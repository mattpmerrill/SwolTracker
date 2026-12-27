import { cycleEndWeek, formatCyclePosition, groupWeeksByCycle, resolveCyclePosition } from '../../shared/program-cycle';
import { DAYS_OF_WEEK } from '../constants';
import { getTodayDayName } from '../utils/date';
import { describeProgramWeek, weekDateRange } from '../utils/programWeekLabel';
import { dayStatus, programToday } from '../utils/sessionView';
import { countWeek } from './programOverview';
import { MEMBER_NEXT_PROGRAM_NOTE } from './programWrapUp';

/**
 * Pure builder for the overview sheet. Its own module so the strip, which loads with the workout
 * screen, does not carry code only the lazily loaded sheet uses.
 */

// A cycle is at most 12 weeks; showing a newest group open is only kind while it stays about that size.
const OPEN_BY_DEFAULT_MAX_WEEKS = 12;

function plural(count, word) {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

function describeDays(weekProgram, week, { actualCurrentWeek, programStartDate, todayDayName, todayDate, isDayDone, isDayMissed, isDayPartial, hasDayLogs }) {
  return DAYS_OF_WEEK.map((day) => {
    const workout = weekProgram?.[day];
    const state = dayStatus({
      week,
      day,
      programStartDate,
      todayDate,
      workout,
      isDone: Boolean(isDayDone?.(week, day)),
      isPartial: Boolean(isDayPartial?.(week, day)),
      isMissed: Boolean(isDayMissed?.(week, day)),
      hasLogs: Boolean(hasDayLogs?.(week, day)),
    });
    const isToday = week === actualCurrentWeek && day === todayDayName;
    return { day, focus: workout?.focus ?? '', state, ...(isToday && { isToday: true }) };
  });
}

/**
 * The sheet's way to plan a whole program, offered at any time: the owner gets one action, a member
 * the note that their group leader chooses (members follow the leader's program).
 * - No program now (none running, none ahead): "Plan a program", prominent and at the top: this is
 *   why the lifter opens the sheet. Inside a program: "Plan your next program", quiet and below the
 *   list, so a lifter mid-program is not nagged.
 * - A week between programs that has one ahead still reads "Plan your next program".
 * - When the programs could not be read the sheet cannot say whether one is running, so the action
 *   stays quiet and at the bottom.
 * @returns {{ action: { label: string, prominent: boolean } | null, note: string, placement: 'top' | 'bottom' }}
 */
export function describePlanProgramAction({ isOwner, cycles, cyclesLoaded, actualCurrentWeek }) {
  const usable = cyclesLoaded && Array.isArray(cycles)
    ? cycles.filter((cycle) => cycle && Number.isInteger(cycle.startWeek) && Number.isInteger(cycle.weekCount))
    : [];
  const insideProgram = usable.some((cycle) => cycle.startWeek <= actualCurrentWeek && cycleEndWeek(cycle) >= actualCurrentWeek);
  const placement = insideProgram || !cyclesLoaded ? 'bottom' : 'top';
  if (isOwner !== true) return { action: null, note: MEMBER_NEXT_PROGRAM_NOTE, placement };
  const oneAhead = usable.some((cycle) => cycleEndWeek(cycle) >= actualCurrentWeek);
  return {
    action: { label: oneAhead ? 'Plan your next program' : 'Plan a program', prominent: placement === 'top' },
    note: '',
    placement,
  };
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
 *   canReview: boolean,     // the program has started, so it can be reviewed
 *   hasWorkouts: boolean,   // false when none of the weeks has a program row yet (a declared but unwritten program)
 *   weeks: Array<{ week, label, dateRange, isCurrent, hasProgram, planned, done,
 *     days: Array<{ day: string, focus: string, state: 'done'|'partial'|'missed'|'unlogged'|'planned'|'rest', isToday?: true }> }>
 * }>}
 */
export function buildProgramOverview({
  workoutProgram,
  cycles,
  actualCurrentWeek,
  programStartDate,
  isDayDone,
  isDayMissed,
  isDayPartial,
  hasDayLogs,
  todayDayName = getTodayDayName(),
  todayDate = programToday(),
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
  const lookups = { actualCurrentWeek, programStartDate, todayDayName, todayDate, isDayDone, isDayMissed, isDayPartial, hasDayLogs };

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
        days: weekProgram === undefined
          ? []
          : describeDays(weekProgram, week, lookups),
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
      // A program that has not started has nothing to look back on.
      canReview: group.cycle !== null && group.cycle.startWeek <= actualCurrentWeek,
      sessionsDone: weeks.reduce((sum, w) => sum + w.done, 0),
      sessionsPlanned: weeks.reduce((sum, w) => sum + w.planned, 0),
      hasWorkouts: weeks.some((w) => w.hasProgram),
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

const DAY_WORD = { done: 'done', partial: 'part done', unlogged: 'not logged', missed: 'skipped', planned: 'planned' };

/** A week row of the grid in words, for readers that cannot see the marks. */
export function describeWeekRow(week) {
  const name = [week.label, week.dateRange !== week.label && week.dateRange, week.isCurrent && 'this week']
    .filter(Boolean).join(', ');
  if (!week.hasProgram) return `${name}. Not planned yet.`;
  const days = week.days
    .filter((day) => day.state !== 'rest')
    .map((day) => `${day.day}${day.isToday ? ' (today)' : ''} ${day.focus}: ${DAY_WORD[day.state]}`.replace('  ', ' '));
  return [`${name}. ${week.done} of ${week.planned} sessions done.`, ...days].join(' ').trim();
}
