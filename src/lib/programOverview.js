import { cycleEndWeek, summarizeCycleWeeks } from '../../shared/program-cycle';
import { describeProgramWeek, weekDateRange } from '../utils/programWeekLabel';
import { summarizeWeekTraining } from './programContinuity';

/**
 * Pure builders for the program views: the compact strip on the workout screen (here) and the
 * overview sheet (programOverviewSheet.js, which only the lazy sheet imports so it stays out of
 * the entry chunk). No React; completion lookups are injected so the logic stays testable and
 * the screen controls when a model is rebuilt.
 */

/**
 * Planned and done training-day counts for one week, counted the way the rest of the app counts.
 * Exported because the sheet builder and the status builder must count sessions identically.
 */
export function countWeek(workoutProgram, week, isDayDone) {
  const summary = summarizeWeekTraining({
    weekProgram: workoutProgram?.[week],
    weekNumber: week,
    isWorkoutComplete: (weekNumber, day) => isDayDone?.(weekNumber, day) === true,
    isWorkoutMissed: () => false,
  });
  return { planned: summary.scheduledDays.length, done: summary.completedDays.length };
}

const PLAN_PROGRAM_HINT = 'Plan a program';

/** Small uppercase line above the label; '' when there is nothing honest to say. */
function describeEyebrow({ kind, cyclesLoaded, position, actualCurrentWeek, programName }) {
  if (kind === 'in_program') return position.status === 'final_week' ? `${programName} \u00b7 Final week` : programName;
  if (kind === 'no_program') return cyclesLoaded ? 'No program' : '';
  if (position.status === 'upcoming') return 'Before your first program';
  // A later program exists, so "last program finished" would be wrong for this week.
  if (position.next) return 'Between programs';
  const weeksAgo = actualCurrentWeek - cycleEndWeek(position.cycle);
  if (weeksAgo === 1) return 'Last program finished last week';
  if (weeksAgo > 1) return `Last program finished ${weeksAgo} weeks ago`;
  return 'Last program finished';
}

function describeWeekSummary({ planned, done }) {
  return planned === 0 ? 'Nothing planned' : `${done} of ${planned} sessions done`;
}

/**
 * Everything the strip renders, so the component only lays it out.
 *
 * `viewedDay` / `isViewingToday` are optional: they only feed `viewingLabel`.
 *
 * @returns {{
 *   kind: 'in_program' | 'between' | 'no_program',
 *   eyebrow: string,          // small uppercase line ('' = hide)
 *   topLine: string,          // eyebrow, then the viewed day last so a long line loses the day first
 *   title: string,            // bold main label: 'Week 2 of 4' or the date range
 *   detail: string,           // secondary text: the date range; '' when the title already is the range
 *   dateRange: string,
 *   programName: string|null,
 *   viewingLabel: string|null, // 'Viewing Monday' when not viewing today
 *   planHint: string,         // 'Plan a program' for an owner whose current week is in no program; '' otherwise
 *   isCurrentWeek: boolean,
 *   position: object,
 *   weekSummary: { planned: number, done: number },
 *   weekSummaryLabel: string, // '1 of 3 sessions done' or 'Nothing planned'
 *   segments: Array<{ week, weekInCycle, planned, done, state, fraction: number, isViewed: boolean, isCurrent: boolean }>,
 *   segmentsLabel: string,    // accessible name for the segment group; '' when there are none
 * }}
 */
export function buildProgramStrip({
  week,
  actualCurrentWeek,
  cycles,
  cyclesLoaded,
  programStartDate,
  workoutProgram,
  isDayDone,
  viewedDay = null,
  isViewingToday = true,
  isOwner = false,
}) {
  const safeCycles = cyclesLoaded && Array.isArray(cycles) ? cycles : [];
  const { title, programName, dateRange, position } = describeProgramWeek({
    week,
    cycles: safeCycles,
    programStartDate,
  });
  const inProgram = position.status === 'active' || position.status === 'final_week';

  let kind = 'no_program';
  if (inProgram) kind = 'in_program';
  else if (position.status === 'ended' || position.status === 'upcoming') kind = 'between';

  const weekSummary = countWeek(workoutProgram, week, isDayDone);

  let segments = [];
  if (inProgram) {
    const plannedByWeek = {};
    const doneByWeek = {};
    for (let w = position.cycle.startWeek; w <= cycleEndWeek(position.cycle); w += 1) {
      const counts = w === week ? weekSummary : countWeek(workoutProgram, w, isDayDone);
      plannedByWeek[w] = counts.planned;
      doneByWeek[w] = counts.done;
    }
    segments = summarizeCycleWeeks(position.cycle, {
      currentWeek: actualCurrentWeek,
      plannedByWeek,
      doneByWeek,
    }).map((segment) => ({
      ...segment,
      fraction: segment.planned > 0 ? segment.done / segment.planned : 0,
      isViewed: segment.week === week,
      isCurrent: segment.week === actualCurrentWeek,
    }));
  }

  // The title already is the date range outside a program; saying it twice is noise.
  const detail = inProgram ? dateRange : '';

  const eyebrow = describeEyebrow({ kind, cyclesLoaded, position, actualCurrentWeek, programName });
  const viewingLabel = viewedDay && !isViewingToday ? `Viewing ${viewedDay}` : null;

  return {
    kind,
    eyebrow,
    // One line that truncates at its end, so the part that matters most goes first. That is the
    // program name: the day being viewed is already named by the workout title card below, and a
    // line that opened with "Viewing Saturday" cut the program name off on a phone.
    topLine: [eyebrow, viewingLabel].filter(Boolean).join(' \u00b7 '),
    title,
    detail,
    dateRange,
    programName,
    viewingLabel,
    // Only the owner can plan a program, and only a current week outside a program (with the programs
    // read) has something to say: the strip must not claim "no program" while that is unknown.
    // Not while another day is viewed: the "Today" pill takes the end of the row then.
    planHint: isOwner === true && cyclesLoaded && !inProgram && week === actualCurrentWeek && isViewingToday ? PLAN_PROGRAM_HINT : '',
    isCurrentWeek: week === actualCurrentWeek,
    position,
    weekSummary,
    segments,
    weekSummaryLabel: describeWeekSummary(weekSummary),
    segmentsLabel: inProgram ? `${title}, ${describeWeekSummary(weekSummary).toLowerCase()} this week` : '',
  };
}

// The count stops at the current week, so the weeks are named: beside "Week 4 of 8" a bare
// "13 of 16" reads as the whole program's sessions.
function describeSessionsSoFar({ planned, done }, weeks) {
  if (planned === 0) return 'No sessions planned yet';
  return `${done} of ${planned} sessions done in ${weeks > 1 ? `weeks 1\u2013${weeks}` : 'week 1'}`;
}

/**
 * Where the lifter stands in their program, for the surfaces that are not the workout screen
 * (Progress card, Settings, profile). One decision, so they cannot word the same state three ways.
 * Always about `week`, normally the actual current week.
 *
 * `kind`:
 *  - in_program: `headline` 'Week 4 of 12', `subline` the program name.
 *  - finished: the last program is over and none follows: 'Finished' / 'Last program: <name>'.
 *  - none: cycles loaded and this week is in no program: 'No program' / the week's date range.
 *  - unknown: cycles could not be loaded. Never claims 'No program': the date range / 'This week'.
 * A week between two programs, or before the first, counts as none: calling it 'Finished' would be wrong.
 *
 * Outside a program the headline can be '' only when the start date is unusable and nothing
 * honest remains; callers then show `subline` alone.
 *
 * @returns {{
 *   kind: 'in_program' | 'finished' | 'none' | 'unknown',
 *   headline: string, subline: string,
 *   programName: string|null, goal: string|null,
 *   programRange: string,       // first Monday to last Sunday of the program; '' outside one
 *   weekLabel: string,          // 'This week: Week 4 of 12' or 'This week: Nov 23 – 29'; '' if unnamed
 *   sessions: { planned: number, done: number } | null, // program weeks up to and including `week`
 *   sessionsLabel: string,      // '9 of 12 sessions done in weeks 1\u20133'; '' outside a program
 * }}
 */
export function buildProgramStatus({
  week,
  cycles,
  cyclesLoaded,
  programStartDate,
  workoutProgram,
  isDayDone,
}) {
  const safeCycles = cyclesLoaded && Array.isArray(cycles) ? cycles : [];
  const { title, programName, dateRange, position } = describeProgramWeek({
    week,
    cycles: safeCycles,
    programStartDate,
  });
  const weekLabel = title ? `This week: ${title}` : '';
  const base = {
    programName: null,
    goal: null,
    programRange: '',
    weekLabel,
    sessions: null,
    sessionsLabel: '',
  };

  if (!cyclesLoaded) {
    return { ...base, kind: 'unknown', headline: dateRange || 'This week', subline: dateRange ? 'This week' : '' };
  }

  if (position.status === 'active' || position.status === 'final_week') {
    const cycle = position.cycle;
    const totals = { planned: 0, done: 0 };
    for (let w = cycle.startWeek; w <= week; w += 1) {
      const counts = countWeek(workoutProgram, w, isDayDone);
      totals.planned += counts.planned;
      totals.done += counts.done;
    }
    return {
      ...base,
      kind: 'in_program',
      headline: title,
      subline: programName,
      programName,
      goal: cycle.goal || null,
      programRange: weekDateRange(programStartDate, cycle.startWeek, cycleEndWeek(cycle)),
      sessions: totals,
      sessionsLabel: describeSessionsSoFar(totals, week - cycle.startWeek + 1),
    };
  }

  if (position.status === 'ended' && !position.next) {
    return { ...base, kind: 'finished', headline: 'Finished', subline: `Last program: ${position.cycle.name}` };
  }
  return { ...base, kind: 'none', headline: 'No program', subline: dateRange };
}
