// Week/date math now lives in shared/ so the web and the MCP coach can't drift
// (the calendar-date bug has been fixed twice). This module keeps the display
// helpers and re-exports the shared math under the web's original names.
export {
  parseCalendarDate,
  formatCalendarDate,
  calculateCurrentWeek,
  getTodayDayName,
  getWeekDates,
  formatWeekRangeCompact,
  isValidTimeZone,
} from '../../shared/week-math'

import { parseCalendarDate } from '../../shared/week-math'

/** Format a date to "Mon DD" format */
export const formatDate = (date) => {
  return parseCalendarDate(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
};
