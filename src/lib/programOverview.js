import { cycleEndWeek, summarizeCycleWeeks } from '../../shared/program-cycle';
import { describeProgramWeek } from '../utils/programWeekLabel';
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
 *   title: string,            // bold main label: 'Week 2 of 4' or the date range
 *   detail: string,           // secondary text: the date range; '' when the title already is the range
 *   dateRange: string,
 *   programName: string|null,
 *   viewingLabel: string|null, // 'Viewing Monday' when not viewing today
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

  return {
    kind,
    eyebrow: describeEyebrow({ kind, cyclesLoaded, position, actualCurrentWeek, programName }),
    title,
    detail,
    dateRange,
    programName,
    viewingLabel: viewedDay && !isViewingToday ? `Viewing ${viewedDay}` : null,
    isCurrentWeek: week === actualCurrentWeek,
    position,
    weekSummary,
    segments,
    weekSummaryLabel: describeWeekSummary(weekSummary),
    segmentsLabel: inProgram ? `${title}, ${describeWeekSummary(weekSummary).toLowerCase()} this week` : '',
  };
}
