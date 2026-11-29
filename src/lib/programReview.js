import { cycleEndWeek } from '../../shared/program-cycle';
import { DAYS_OF_WEEK } from '../constants';
import { getWeekDates } from '../utils/date';
import { buildStrengthTrends } from '../utils/e1rm';
import { describeProgramWeek, weekDateRange } from '../utils/programWeekLabel';
import { compareBlockScores, formatBlockScore } from '../utils/workoutBlocks';
import { summarizeWeekTraining } from './programContinuity';

/**
 * The program review as one plain model. Pure: the data read (db.getProgramReviewData) and the
 * lazy sheet sit on either side of it, so every number and sentence is decided, and tested, here.
 * Imported only by the review sheet's chunk.
 *
 * Wording rule: say what the numbers say and no more. A review of a program that is still running
 * says "so far"; a program with no logged sessions says so instead of finding something to praise.
 */

const MAX_LIFTS = 6;
const MAX_BLOCK_SCORES = 6;

function plural(count, word) {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

function isWholeWeek(week) {
  return Number.isInteger(week) && week >= 1;
}

// The order of every list of lifts in the review.
const byLiftName = (a, b) => a.lift.localeCompare(b.lift);

/**
 * The weeks a review covers and whether it is a review "so far". The program counts as running
 * through its final week (the lifter can still train in it), so only a week after it is `complete`.
 * Weeks that have not happened yet are never covered.
 */
export function programReviewRange({ startWeek, weekCount, actualCurrentWeek }) {
  const lastWeek = startWeek + weekCount - 1;
  const toWeek = Math.max(startWeek, Math.min(lastWeek, actualCurrentWeek));
  return { fromWeek: startWeek, toWeek, scope: actualCurrentWeek <= lastWeek ? 'so_far' : 'complete' };
}

/**
 * What the sheet's header shows before (and while) the data loads: it needs nothing but the program.
 * `scopeLabel` is the "so far" mark for a program that is still running.
 */
export function describeReviewHeader({ cycle, programStartDate, actualCurrentWeek }) {
  const { scope } = programReviewRange({
    startWeek: cycle.startWeek,
    weekCount: cycle.weekCount,
    actualCurrentWeek,
  });
  return {
    title: 'Program review',
    programName: cycle.name,
    goal: cycle.goal || null,
    dateRange: weekDateRange(programStartDate, cycle.startWeek, cycleEndWeek(cycle)),
    scope,
    scopeLabel: scope === 'so_far' ? 'Program so far' : '',
  };
}

/**
 * ISO timestamps for the start of the first week's Monday and the last instant of the last week's
 * Sunday, for bounding user_maxes by recorded_at. Same calendar convention as the week labels (the
 * device's local midnight). null when the start date or the weeks cannot make a range.
 */
export function programDateBounds(programStartDate, fromWeek, toWeek) {
  if (!programStartDate || !isWholeWeek(fromWeek) || !isWholeWeek(toWeek) || toWeek < fromWeek) return null;
  const { start } = getWeekDates(programStartDate, fromWeek);
  const { end } = getWeekDates(programStartDate, toWeek);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
  const lastInstant = new Date(end);
  lastInstant.setHours(23, 59, 59, 999);
  return { fromDate: start.toISOString(), toDate: lastInstant.toISOString() };
}

/**
 * A run of weeks that belong to no program (planned one at a time), shaped as far as a review
 * needs: a name, the first week and the length. Not a ProgramCycle: it has no id, is never stored
 * and never reaches a cycle list. The review reads and counts it like a program, so the next-program
 * builder can review what the lifter trained most recently.
 */
export function programFromWeekRange({ name, startWeek, weekCount }) {
  return { name, goal: null, startWeek, weekCount };
}

/**
 * The arguments of `db.getProgramReviewData` for one program: the weeks its review covers and the
 * dates they span. One owner, so the review sheet and the next-program builder (which feeds a
 * review to the model) read the same rows.
 */
export function reviewReadArgs({ cycle, programStartDate, actualCurrentWeek }) {
  const { fromWeek, toWeek } = programReviewRange({ startWeek: cycle.startWeek, weekCount: cycle.weekCount, actualCurrentWeek });
  const bounds = programDateBounds(programStartDate, fromWeek, toWeek);
  return { fromWeek, toWeek, fromDate: bounds?.fromDate ?? null, toDate: bounds?.toDate ?? null };
}

/**
 * Net max changes per lift inside the program: the value before the first change (null when the
 * lift had no earlier max) and the value after the last one. A lift that ended where it started
 * is not a change.
 *
 * @param {Array<{exercise_name: string, weight_lbs: number, recorded_at: string}>} rows in the date range
 * @param {Array<{exercise_name: string, weight_lbs: number}>} baselineRows recorded before the range, newest first
 * @returns {Array<{lift: string, from: number|null, to: number}>} sorted by lift name
 */
export function deriveMaxChanges(rows, baselineRows) {
  const before = new Map();
  for (const row of baselineRows ?? []) {
    if (!before.has(row.exercise_name)) before.set(row.exercise_name, Number(row.weight_lbs));
  }
  const latest = new Map();
  const ordered = [...(rows ?? [])].sort((a, b) => Date.parse(a.recorded_at) - Date.parse(b.recorded_at));
  for (const row of ordered) latest.set(row.exercise_name, Number(row.weight_lbs));

  const changes = [];
  for (const [lift, to] of latest) {
    const from = before.has(lift) ? before.get(lift) : null;
    if (Number.isFinite(to) && from !== to) changes.push({ lift, from, to });
  }
  return changes.sort(byLiftName);
}

/**
 * Best estimated 1RM per tracked lift in the first and the last week it was trained, from the
 * actual logged weight and reps. This reuses buildStrengthTrends, the owner of the Progress
 * screen's trend (best Epley estimate per week, grouped under the lift's recorded max, rounded to
 * 5 lb), so the review and Progress cannot disagree. That function reads the client's exercise
 * log, so each logged set becomes one entry of that shape. A lift with fewer than two weeks of
 * estimable sets is left out rather than given a trend.
 */
function buildLiftTrends(weekRows, maxes) {
  const user = 'review';
  const exerciseLog = {};
  weekRows.forEach((row) => {
    (row.sets ?? []).forEach((set, index) => {
      exerciseLog[`${user}-${row.week_number}-${set.day_name}-${index}-0`] = {
        completed: true,
        exerciseName: set.exercise_name,
        actualWeight: set.actual_weight,
        actualReps: set.actual_reps,
      };
    });
  });
  return buildStrengthTrends(exerciseLog, user, maxes, { minWeeks: 2, limit: MAX_LIFTS });
}

function cleanReason(reason) {
  return typeof reason === 'string' && reason.trim() ? reason.trim() : null;
}

/** The weekday skipped most (at least twice) with the most common reason given for it. */
function mostSkippedDay(skips) {
  const byDay = new Map();
  for (const skip of skips) {
    if (!byDay.has(skip.day)) byDay.set(skip.day, []);
    byDay.get(skip.day).push(skip.reason);
  }
  let top = null;
  for (const day of DAYS_OF_WEEK) {
    const reasons = byDay.get(day);
    if (reasons && reasons.length >= 2 && (top === null || reasons.length > top.count)) {
      top = { day, count: reasons.length, reasons };
    }
  }
  if (!top) return null;

  const tally = new Map();
  for (const reason of top.reasons.filter(Boolean)) {
    const key = reason.toLowerCase();
    const entry = tally.get(key) ?? { reason, count: 0 };
    entry.count += 1;
    tally.set(key, entry);
  }
  // The first reason seen wins a tie, so the order the weeks were read in decides, not chance.
  const bestReason = [...tally.values()].reduce((best, entry) => (best && best.count >= entry.count ? best : entry), null);
  const text = `You skipped ${top.day} ${plural(top.count, 'time')}, more than any other day.`;
  return {
    day: top.day,
    count: top.count,
    reason: bestReason ? bestReason.reason : null,
    reasonCount: bestReason ? bestReason.count : 0,
    text,
    reasonText: bestReason ? `Most common reason: ${bestReason.reason} (${plural(bestReason.count, 'time')}).` : '',
  };
}

function titleFromSlug(slug) {
  return String(slug)
    .split('-')
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(' ');
}

const BLOCK_TYPE_LABEL = { amrap: 'AMRAP', for_time: 'For Time' };

/** Best score per benchmark (or per block when it has none) and type; mixed types never compete. */
function buildBlockScoreRows(scores, weekTitle) {
  const best = new Map();
  for (const score of scores ?? []) {
    const key = `${score.benchmark || score.block_id}|${score.score_type}`;
    const entry = best.get(key);
    if (!entry) best.set(key, { best: score, attempts: 1 });
    else {
      entry.attempts += 1;
      if (compareBlockScores(score, entry.best) > 0) entry.best = score;
    }
  }
  return [...best.values()]
    .map(({ best: score, attempts }) => ({
      key: `${score.benchmark || score.block_id}|${score.score_type}`,
      label: titleFromSlug(score.benchmark || score.block_id),
      type: BLOCK_TYPE_LABEL[score.score_type] ?? score.score_type,
      score: formatBlockScore(score),
      weekLabel: weekTitle(score.week_number),
      attempts,
    }))
    .sort((a, b) => a.label.localeCompare(b.label))
    .slice(0, MAX_BLOCK_SCORES);
}

function describeSessions({ scope, sessions }) {
  const { planned, done, skipped, unaccounted, adherencePct } = sessions;
  const soFar = scope === 'so_far';
  if (planned === 0) {
    return {
      headline: soFar ? 'No workouts are planned in this program yet' : 'No workouts were planned in this program',
      line: '',
    };
  }
  if (done === 0) {
    return {
      headline: soFar ? 'No sessions logged in this program yet' : 'No sessions were logged in this program',
      line: skipped > 0 ? `${plural(skipped, 'planned session')} ${skipped === 1 ? 'was' : 'were'} skipped.` : '',
    };
  }
  const parts = [];
  if (skipped > 0) parts.push(`${skipped} skipped`);
  if (unaccounted > 0) parts.push(`${unaccounted} ${soFar ? 'still open' : 'not logged'}`);
  const lead = `That is ${adherencePct}% of the sessions planned${soFar ? ' so far' : ''}`;
  return {
    headline: `${done} of ${planned} ${planned === 1 ? 'session' : 'sessions'} done${soFar ? ' so far' : ''}`,
    line: parts.length ? `${lead}; ${parts.join(', ')}.` : `${lead}.`,
  };
}

/** One sentence about strength: the lift that moved most, else how many maxes were updated. */
function describeStrength({ lifts, maxChanges }) {
  if (lifts.length > 0) {
    const top = lifts.reduce((best, lift) => (Math.abs(lift.change) > Math.abs(best.change) ? lift : best), lifts[0]);
    if (top.change > 0) return `${top.lift} estimated 1RM is up ${top.change} lb, from ${top.firstE1rm} to ${top.lastE1rm} lb.`;
    if (top.change < 0) return `${top.lift} estimated 1RM is down ${-top.change} lb, from ${top.firstE1rm} to ${top.lastE1rm} lb.`;
    return `${top.lift} estimated 1RM held at ${top.lastE1rm} lb.`;
  }
  if (maxChanges.length > 0) {
    return `${maxChanges.length} ${maxChanges.length === 1 ? 'max was' : 'maxes were'} updated during this program.`;
  }
  return '';
}

/**
 * @param {object} input
 * @param {object} input.cycle the program (ProgramCycle)
 * @param {object} input.data result of db.getProgramReviewData: { weeks, maxes, maxRows, baselineMaxRows, blockScores, truncated }
 * @param {object} input.workoutProgram { [weekNumber]: weekData }, the planned days
 * @param {string} input.programStartDate
 * @param {number} input.actualCurrentWeek
 * @returns {{
 *   scope: 'so_far'|'complete', scopeLabel: string, title: string, programName: string, goal: string|null, dateRange: string,
 *   headline: string, lines: string[], notes: string[],
 *   sessions: { planned, done, skipped, unaccounted, adherencePct: number|null },
 *   unaccountedLabel: string,
 *   weeks: Array<{ week, label, dateRange, planned, done, skipped, fraction, hasProgram }>,
 *   lifts: Array<{ lift, firstLabel, firstE1rm, lastLabel, lastE1rm, change }>,
 *   liftsExplanation: string,
 *   liftsNote: string,
 *   maxChanges: Array<{ lift, from: number|null, to: number }>,
 *   blockScores: Array<{ key, label, type, score, weekLabel, attempts }>,
 *   skippedDay: { day, count, reason: string|null, reasonCount, text, reasonText } | null,
 * }}
 */
export function buildProgramReview({ cycle, data, workoutProgram, programStartDate, actualCurrentWeek }) {
  const { fromWeek, toWeek, scope } = programReviewRange({
    startWeek: cycle.startWeek,
    weekCount: cycle.weekCount,
    actualCurrentWeek,
  });
  const describeWeek = (week) => describeProgramWeek({ week, cycles: [cycle], programStartDate });
  const weekTitle = (week) => describeWeek(week).title;
  const rowsByWeek = new Map((data?.weeks ?? []).map((row) => [row.week_number, row]));

  const weeks = [];
  const skips = [];
  const totals = { planned: 0, done: 0, skipped: 0, unaccounted: 0 };
  for (let week = fromWeek; week <= toWeek; week += 1) {
    const row = rowsByWeek.get(week);
    const completed = new Set(row?.completed_days ?? []);
    const missed = new Map((row?.missed_days ?? []).map((entry) => [entry.day_name, cleanReason(entry.reason)]));
    // The same counter the strip and the weekly prompt use; only the lookups differ (rows just read).
    const summary = summarizeWeekTraining({
      weekProgram: workoutProgram?.[week],
      weekNumber: week,
      isWorkoutComplete: (_week, day) => completed.has(day),
      isWorkoutMissed: (_week, day) => missed.has(day),
    });
    summary.missedDays.forEach((day) => skips.push({ day, reason: missed.get(day) }));

    const planned = summary.scheduledDays.length;
    totals.planned += planned;
    totals.done += summary.completedDays.length;
    totals.skipped += summary.missedDays.length;
    totals.unaccounted += summary.remainingDays.length;
    const label = describeWeek(week);
    weeks.push({
      week,
      label: label.title,
      dateRange: label.dateRange,
      planned,
      done: summary.completedDays.length,
      skipped: summary.missedDays.length,
      fraction: planned > 0 ? summary.completedDays.length / planned : 0,
      hasProgram: workoutProgram?.[week] !== undefined,
    });
  }

  const sessions = {
    ...totals,
    adherencePct: totals.planned > 0 ? Math.round((totals.done / totals.planned) * 100) : null,
  };

  // One order for both lift cards (estimates here, recorded maxes below), by name: the trend order
  // is by how much was logged, which put the same lifts in a different order from the max list.
  const lifts = buildLiftTrends(
    (data?.weeks ?? []).filter((row) => row.week_number >= fromWeek && row.week_number <= toWeek),
    data?.maxes ?? {},
  ).map((trend) => {
    const first = trend.points[0];
    const last = trend.points[trend.points.length - 1];
    return {
      lift: trend.lift,
      firstLabel: weekTitle(first.week),
      firstE1rm: first.e1rm,
      lastLabel: weekTitle(last.week),
      lastE1rm: last.e1rm,
      change: last.e1rm - first.e1rm,
    };
  }).sort(byLiftName);

  const maxChanges = deriveMaxChanges(data?.maxRows, data?.baselineMaxRows);
  const { headline, line } = describeSessions({ scope, sessions });
  const strength = describeStrength({ lifts, maxChanges });

  const notes = [];
  if (data?.truncated) notes.push('Some logged sets were not loaded, so the lift numbers may be incomplete.');
  if (data && data.blockScores === null) notes.push('Scores for timed blocks could not be loaded, so they are left out.');

  return {
    ...describeReviewHeader({ cycle, programStartDate, actualCurrentWeek }),
    headline,
    lines: [line, strength].filter(Boolean),
    notes,
    sessions,
    unaccountedLabel: scope === 'so_far' ? 'Still open' : 'Not logged',
    weeks,
    lifts,
    // The estimate comes from working sets, so it sits below a max the lifter recorded after a heavier
    // single; without this line the two cards seem to disagree about the same lift.
    liftsExplanation: lifts.length > 0
      ? `Estimated from the weights and reps you logged, so it can read lower than a max you recorded.${maxChanges.length > 0 ? ' Recorded maxes are listed below.' : ''}`
      : '',
    // Said only when there were sessions to learn from; an empty program needs no list of what is missing.
    liftsNote: lifts.length === 0 && sessions.done > 0
      ? 'No lift with a recorded max has two weeks of logged sets in this program, so there is no strength trend to show.'
      : '',
    maxChanges,
    blockScores: buildBlockScoreRows(data?.blockScores, weekTitle),
    skippedDay: mostSkippedDay(skips),
  };
}

const MAX_REVIEW_LINES = 6;
const MAX_LIFT_LINES = 3;

/**
 * The review as plain sentences for the next program's prompt (context.reviewLines): what was
 * planned and done, the lifts whose estimated 1RM moved most, and the day skipped most with its
 * reason. At most 6 lines, and fewer when the review has less to say: nothing is made up to reach a
 * count. An empty list for a null review (the builder was not opened from one).
 * @param {object|null} review the model from buildProgramReview
 * @returns {string[]}
 */
export function reviewLinesFor(review) {
  if (!review) return [];
  const lines = [`Last program: ${review.programName}${review.goal ? `, goal: ${review.goal}` : ''}.`];

  const { planned, done, skipped } = review.sessions;
  if (planned === 0) {
    lines.push('No workouts were planned in it.');
  } else {
    const soFar = review.scope === 'so_far' ? ' so far' : '';
    lines.push(`${done} of ${plural(planned, 'planned session')} done${soFar}${skipped > 0 ? `, ${skipped} skipped` : ''}.`);
  }

  const moved = review.lifts
    .filter((lift) => lift.change !== 0)
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change))
    .slice(0, MAX_LIFT_LINES);
  for (const lift of moved) {
    const direction = lift.change > 0 ? 'rose' : 'fell';
    lines.push(`${lift.lift} estimated 1RM ${direction} from ${lift.firstE1rm} to ${lift.lastE1rm} lb (${lift.change > 0 ? '+' : '-'}${Math.abs(lift.change)} lb).`);
  }
  if (moved.length === 0 && review.lifts.length > 0) lines.push('The estimated 1RM of every main lift held steady.');

  if (review.skippedDay) {
    lines.push([review.skippedDay.text, review.skippedDay.reasonText].filter(Boolean).join(' '));
  }
  return lines.slice(0, MAX_REVIEW_LINES);
}
