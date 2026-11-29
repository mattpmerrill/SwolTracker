import { cycleEndWeek } from '../../shared/program-cycle';
import { weekDateRange } from '../utils/programWeekLabel';
import { isLateInWeek } from './programContinuity';
import { countWeek } from './programOverview';

/**
 * When a finished (or finishing) program gets its own moment: the wrap-up card in the last week
 * and the "Program complete" state afterwards. Pure; the screen only lays the result out.
 */

export const WRAP_UP = Object.freeze({
  NONE: 'none',
  DUE: 'wrap_up_due',
  COMPLETE: 'program_complete',
});

const NO_WRAP_UP = Object.freeze({ kind: WRAP_UP.NONE, cycle: null, unreviewed: false });

/**
 * Decides whether to offer the program wrap-up for the actual current week.
 *
 * - `wrap_up_due`: the lifter is in the program's FINAL week and either every planned day is done
 *   or skipped, or it is Thursday or later (the same days the weekly "plan one more week" prompt
 *   used, so the wrap-up takes over exactly when that prompt would have appeared).
 * - `program_complete`: the most recent program has ended, no later program exists, and this
 *   week has no workouts planned.
 * - `none` otherwise, and always when the cycles read failed: "unknown" must not turn into a claim
 *   that a program ended.
 *
 * Members get the same answer as owners; only what the UI offers differs (no planning button).
 * "A later program exists" and `reviewedAt` come from the position itself (`position.next`,
 * `position.cycle.reviewedAt`), so they cannot disagree with it.
 *
 * @param {object} input
 * @param {boolean} input.cyclesLoaded false after a failed cycles read
 * @param {import('../../shared/program-cycle').CyclePosition} input.position for the actual current week
 * @param {object|null} input.weekSummary summarizeWeekTraining() of the actual current week, or null
 *   when that week has no program row
 * @param {string} input.todayDayName the lifter's own day name ('Thursday')
 * @returns {{ kind: 'none'|'wrap_up_due'|'program_complete', cycle: object|null, unreviewed: boolean }}
 *   `unreviewed` is true while the cycle's `reviewedAt` is empty, so the card can be quieter once
 *   the review has been opened.
 */
export function decideProgramWrapUp({ cyclesLoaded, position, weekSummary, todayDayName }) {
  if (!cyclesLoaded || !position?.cycle) return NO_WRAP_UP;
  const unreviewed = !position.cycle.reviewedAt;

  if (position.status === 'final_week') {
    const due = weekSummary?.allAccounted === true || isLateInWeek(todayDayName);
    return due ? { kind: WRAP_UP.DUE, cycle: position.cycle, unreviewed } : NO_WRAP_UP;
  }

  if (position.status === 'ended' && !position.next) {
    const plannedThisWeek = weekSummary?.scheduledDays?.length ?? 0;
    return plannedThisWeek === 0
      ? { kind: WRAP_UP.COMPLETE, cycle: position.cycle, unreviewed }
      : NO_WRAP_UP;
  }
  return NO_WRAP_UP;
}

/**
 * The program's last week has started or passed, so the lifter can sum it up and, as owner, plan
 * what comes next. Before that, a review (opened from the overview) is a look at "so far".
 */
export function hasReachedFinalWeek(cycle, actualCurrentWeek) {
  return Boolean(cycle) && Number.isInteger(actualCurrentWeek) && actualCurrentWeek >= cycleEndWeek(cycle);
}

/**
 * What the review sheet offers at the bottom. The owner gets the planning button once the final
 * week is here: before that the review is a look at "so far", and offering to replace a program
 * that is still running would be premature. A member sees who decides instead of a button.
 */
export function describeReviewActions({ cycle, actualCurrentWeek, isOwner }) {
  return {
    planNext: isOwner === true && hasReachedFinalWeek(cycle, actualCurrentWeek),
    memberNote: isOwner === true ? '' : MEMBER_NEXT_PROGRAM_NOTE,
  };
}

/** Opening the review of a program whose final week is here marks it reviewed, once, for its owner. */
export function shouldMarkReviewed({ cycle, actualCurrentWeek, isOwner }) {
  return isOwner === true && Boolean(cycle) && !cycle.reviewedAt && hasReachedFinalWeek(cycle, actualCurrentWeek);
}

/**
 * First week to plan for the next program. Normally the week after the program; when the
 * program ended some weeks ago that week is already past, so planning starts this week.
 */
export function nextProgramStartWeek({ cycle, actualCurrentWeek }) {
  return Math.max(cycleEndWeek(cycle) + 1, Number.isInteger(actualCurrentWeek) ? actualCurrentWeek : 1);
}

/** Sessions planned and done across a program's weeks so far, from data already in memory. */
export function summarizeCycleSessions({ cycle, actualCurrentWeek, workoutProgram, isDayDone }) {
  const last = Math.min(cycleEndWeek(cycle), actualCurrentWeek);
  let planned = 0;
  let done = 0;
  for (let week = cycle.startWeek; week <= last; week += 1) {
    const counts = countWeek(workoutProgram, week, isDayDone);
    planned += counts.planned;
    done += counts.done;
  }
  return { planned, done };
}

/** Members follow the leader's program, so only the leader picks the next one. */
export const MEMBER_NEXT_PROGRAM_NOTE = 'Your group leader chooses the next program.';

/**
 * Text and flags for the wrap-up card on the workout screen. `quiet` is a reviewed program: the
 * card shrinks to one row instead of vanishing, so the review stays one tap away.
 */
export function describeWrapUpCard({ decision, isOwner }) {
  const cycle = decision.cycle;
  const quiet = !decision.unreviewed;
  let body = '';
  if (!quiet) {
    body = isOwner
      ? 'This is the last week. See how it went, then choose what comes next.'
      : 'This is the last week. See how your training went.';
  }
  return {
    eyebrow: 'Program wrap-up',
    programName: cycle.name,
    badge: 'Final week',
    body,
    buttonLabel: 'Review your program',
    quiet,
  };
}

function endedAgo(weeksAgo) {
  if (weeksAgo === 1) return 'Finished last week';
  if (weeksAgo > 1) return `Finished ${weeksAgo} weeks ago`;
  return 'Finished';
}

/**
 * Text for the "Program complete" state. The result line comes from completions already in memory
 * (no request), and says so plainly when there is nothing to count.
 */
export function describeProgramComplete({ decision, position, sessions, programStartDate, isOwner }) {
  const cycle = decision.cycle;
  const range = weekDateRange(programStartDate, cycle.startWeek, cycleEndWeek(cycle));
  const resultLine = sessions && sessions.planned > 0
    ? `${sessions.done} of ${sessions.planned} sessions done`
    : 'This program has ended.';
  return {
    title: 'Program complete',
    programName: cycle.name,
    detail: [endedAgo(position?.weeksSinceEnd), range].filter(Boolean).join(' \u00b7 '),
    resultLine,
    canPlanNext: isOwner === true,
    memberNote: isOwner === true ? '' : MEMBER_NEXT_PROGRAM_NOTE,
  };
}
