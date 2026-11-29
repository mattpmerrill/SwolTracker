import { formatCyclePosition, resolveCyclePosition } from '../../shared/program-cycle';
import { formatWeekRangeCompact, getWeekDates } from './date';

/**
 * The one place that names a program week for display. The database counts weeks up forever
 * ("Week 44"), which tells a lifter nothing about where they are, so the running number is never
 * returned: a week inside a program is "Week 2 of 4", any other week is its date range.
 *
 * @returns {{ title: string, programName: string|null, dateRange: string,
 *   position: import('../../shared/program-cycle').CyclePosition }}
 */
export function describeProgramWeek({ week, cycles, programStartDate }) {
  const position = resolveCyclePosition(cycles ?? [], week);
  const insideProgram = position.status === 'active' || position.status === 'final_week';
  const dateRange = weekDateRange(programStartDate, week);
  return {
    title: insideProgram ? formatCyclePosition(position) : dateRange,
    programName: insideProgram ? position.cycle.name : null,
    dateRange,
    position,
  };
}

/**
 * 'Nov 23 – 29' for one week, or the first Monday to the last Sunday of a run of weeks
 * ('Sep 7 – Nov 29'). '' when the start date or the weeks cannot be turned into a calendar range.
 */
export function weekDateRange(programStartDate, firstWeek, lastWeek = firstWeek) {
  const valid = (n) => Number.isInteger(n) && n >= 1;
  if (!programStartDate || !valid(firstWeek) || !valid(lastWeek) || lastWeek < firstWeek) return '';
  const { start } = getWeekDates(programStartDate, firstWeek);
  const { end } = getWeekDates(programStartDate, lastWeek);
  // An unparsable start date yields Invalid Date; "NaN" or "undefined" must never reach the screen.
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return '';
  return formatWeekRangeCompact(start, end);
}
