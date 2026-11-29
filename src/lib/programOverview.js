import {
  cycleEndWeek,
  formatCyclePosition,
  groupWeeksByCycle,
  resolveCyclePosition,
  summarizeCycleWeeks,
} from '../../shared/program-cycle';
import { DAYS_OF_WEEK } from '../constants';
import { describeProgramWeek, weekDateRange } from '../utils/programWeekLabel';
import { getScheduledTrainingDays, summarizeWeekTraining } from './programContinuity';

/**
 * Pure builders for the two program views on the workout screen: the compact strip and the
 * overview sheet. No React; completion lookups are injected so the logic stays testable and the
 * screen controls when a model is rebuilt.
 */

// A cycle is at most 12 weeks; showing a newest group open is only kind while it stays about that size.
const OPEN_BY_DEFAULT_MAX_WEEKS = 12;

/** Planned and done training-day counts for one week, counted the way the rest of the app counts. */
function countWeek(workoutProgram, week, isDayDone) {
  const summary = summarizeWeekTraining({
    weekProgram: workoutProgram?.[week],
    weekNumber: week,
    isWorkoutComplete: (weekNumber, day) => isDayDone?.(weekNumber, day) === true,
    isWorkoutMissed: () => false,
  });
  return { planned: summary.scheduledDays.length, done: summary.completedDays.length };
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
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

function describeDays(weekProgram, week, { isDayDone, isDayMissed }) {
  const training = new Set(getScheduledTrainingDays(weekProgram));
  return DAYS_OF_WEEK.map((day) => {
    const focus = weekProgram?.[day]?.focus ?? '';
    let state = 'rest';
    if (training.has(day)) {
      if (isDayDone?.(week, day)) state = 'done';
      else if (isDayMissed?.(week, day)) state = 'missed';
      else state = 'planned';
    }
    return { day, focus, state };
  });
}

function groupTitle(group, firstCycleStart) {
  if (group.cycle) return group.cycle.name;
  return firstCycleStart !== null && group.weeks[group.weeks.length - 1] < firstCycleStart
    ? 'Earlier training'
    : 'Other weeks';
}

/**
 * Groups for the overview sheet, newest first, weeks ascending inside a group. Every week of every
 * cycle is listed even when it has no program row yet (`hasProgram: false`).
 *
 * @returns {Array<{
 *   key: string, cycle: object|null, title: string, progressLabel: string, dateRange: string,
 *   isCurrent: boolean, defaultOpen: boolean, sessionsDone: number, sessionsPlanned: number,
 *   weeks: Array<{ week, label, dateRange, isCurrent, hasProgram, planned, done,
 *     days: Array<{ day: string, focus: string, state: 'done'|'missed'|'planned'|'rest' }> }>
 * }>}
 */
export function buildProgramOverview({
  workoutProgram,
  cycles,
  actualCurrentWeek,
  programStartDate,
  isDayDone,
  isDayMissed,
}) {
  const usableCycles = Array.isArray(cycles) ? cycles : [];
  const weekNumbers = new Set(
    Object.keys(workoutProgram || {}).map(Number).filter((n) => Number.isInteger(n) && n >= 1),
  );
  for (const cycle of usableCycles) {
    for (let w = cycle.startWeek; w <= cycleEndWeek(cycle); w += 1) weekNumbers.add(w);
  }

  const firstCycleStart = usableCycles.length > 0
    ? Math.min(...usableCycles.map((c) => c.startWeek))
    : null;
  const lookups = { isDayDone, isDayMissed };

  const groups = groupWeeksByCycle([...weekNumbers], usableCycles).map((group) => {
    const weeks = group.weeks.map((week) => {
      const label = describeProgramWeek({ week, cycles: usableCycles, programStartDate });
      const weekProgram = workoutProgram?.[week];
      const { planned, done } = countWeek(workoutProgram, week, isDayDone);
      return {
        week,
        label: label.title,
        dateRange: label.dateRange,
        isCurrent: week === actualCurrentWeek,
        hasProgram: weekProgram !== undefined,
        planned,
        done,
        days: weekProgram === undefined ? [] : describeDays(weekProgram, week, lookups),
      };
    });
    const firstWeek = group.weeks[0];
    const lastWeek = group.weeks[group.weeks.length - 1];
    const isCurrent = group.weeks.includes(actualCurrentWeek);
    const position = group.cycle && isCurrent ? resolveCyclePosition(usableCycles, actualCurrentWeek) : null;
    return {
      key: group.cycle ? group.cycle.id : `weeks-${firstWeek}`,
      cycle: group.cycle,
      title: groupTitle(group, firstCycleStart),
      progressLabel: position ? formatCyclePosition(position) : plural(group.weeks.length, 'week'),
      dateRange: weekDateRange(programStartDate, firstWeek, lastWeek),
      isCurrent,
      defaultOpen: isCurrent,
      sessionsDone: weeks.reduce((sum, w) => sum + w.done, 0),
      sessionsPlanned: weeks.reduce((sum, w) => sum + w.planned, 0),
      weeks,
    };
  });

  groups.reverse();
  // Without a current program, open the newest group so the sheet is not a wall of closed rows,
  // but only when it is small: a 44-week run of unlabelled weeks stays closed.
  if (groups.length > 0 && !groups.some((g) => g.isCurrent) && groups[0].weeks.length <= OPEN_BY_DEFAULT_MAX_WEEKS) {
    groups[0].defaultOpen = true;
  }
  return groups;
}
