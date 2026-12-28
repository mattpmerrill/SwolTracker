/**
 * View rules for the workout session: the heading, the set ledger, which exercise is open, the
 * day row and the program row. No React; the components only lay these out.
 */

import { formatCalendarDate, getWeekDates, parseCalendarDate, todayInZone } from '../../shared/week-math';
import { DAYS_OF_WEEK } from '../constants';
import { getTodayDayName, isValidTimeZone } from './date';

const FOCUS_WITH_DETAIL = /^([^()]*[^()\s])\s*\(([^()]+)\)$/;

/** "Upper Body (Pull Focus)" is a title and a detail. Anything less plain is left as written. */
export function splitFocus(focus) {
  const text = String(focus ?? '').trim();
  const match = FOCUS_WITH_DETAIL.exec(text);
  if (!match || !match[2].trim()) return { title: text, detail: '' };
  // Sentence case the detail; a word with a second capital (RDL, AMRAP) is left alone.
  const detail = match[2].trim().split(/\s+/)
    .map((word, i) => (i > 0 && /^[A-Z][a-z]+$/.test(word) ? word.toLowerCase() : word))
    .join(' ');
  return { title: match[1], detail };
}

/** The first of these exercise indexes with a set still to log, or null. */
export function currentExerciseIndex(indexes, exercises, isSetLogged) {
  const found = indexes.find((i) => {
    for (let s = 0; s < (exercises[i]?.sets ?? 0); s += 1) if (!isSetLogged(i, s)) return true;
    return false;
  });
  return found ?? null;
}

const LEDGER_WIDTH = 320; // 360 px screen less the 20 px margins: the narrowest supported
const GROUP_GAP = 9;
const TICK_GAP = 2;
const MIN_TICK = 3;

/**
 * One tick per set, grouped by exercise: done, next (only one) or to do. When the ticks would be
 * under 3 px on the narrowest screen it becomes one bar (`merged`), as a fraction done.
 */
export function buildLedger(exercises, isSetLogged, currentIndex = null) {
  const list = Array.isArray(exercises) ? exercises : [];
  let done = 0;
  let total = 0;
  let nextUsed = false;
  const groups = list.map((exercise, i) => {
    const ticks = [];
    for (let s = 0; s < (exercise?.sets ?? 0); s += 1) {
      total += 1;
      let state = 'todo';
      if (isSetLogged(i, s)) {
        state = 'done';
        done += 1;
      } else if (!nextUsed && (currentIndex === null || currentIndex === i)) {
        state = 'next';
        nextUsed = true;
      }
      ticks.push(state);
    }
    return { index: i, ticks };
  }).filter((group) => group.ticks.length > 0);
  const gaps = GROUP_GAP * Math.max(0, groups.length - 1) + TICK_GAP * Math.max(0, total - groups.length);
  const merged = total > 0 && (LEDGER_WIDTH - gaps) / total < MIN_TICK;
  return { groups, done, total, merged, fraction: total > 0 ? done / total : 0 };
}

export function setCountLabel({ done, total }) {
  return `${done} of ${total} ${total === 1 ? 'set' : 'sets'}`;
}

/**
 * The accordion. A manual tap (`manual[index]`) wins; otherwise only the current exercise is open,
 * and nothing on a completed day. A pending swap suggestion keeps its exercise open.
 */
export function isExerciseOpen({ index, currentIndex, manual = {}, dayComplete = false, hasAlternative = false }) {
  if (hasAlternative) return true;
  if (manual[index] !== undefined) return manual[index];
  return !dayComplete && index === currentIndex;
}

/** Finishing an exercise is newer than the tap that opened it, so it closes and the next one opens. */
export function withoutOverride(manual, index) {
  if (manual[index] === undefined) return manual;
  const next = { ...manual };
  delete next[index];
  return next;
}

/**
 * How far to scroll (px, positive is down) so the next set sits between the header and whatever is
 * docked at the bottom. 0 when it already does, or while a weight or reps editor is open: a scroll
 * would pull the field out from under the thumb. `headTop` is the top of a newly opened exercise;
 * when its name through the set fits, the scroll keeps the name on screen too.
 */
export function revealScroll({ top, bottom, headTop = null, viewTop, viewBottom, editorOpen = false }) {
  if (editorOpen || (top >= viewTop && bottom <= viewBottom)) return 0;
  const start = headTop !== null && bottom - headTop <= viewBottom - viewTop ? headTop : top;
  // Below the dock: just enough to clear it, never so far that the row slides under the header.
  if (bottom > viewBottom) return Math.min(bottom - viewBottom, start - viewTop);
  return start - viewTop;
}

/** Today's day name on the lifter's program clock: the profile zone, as the week number uses. */
export function programDayName(timeZone, now = new Date()) {
  return getTodayDayName(timeZone && isValidTimeZone(timeZone) ? { timeZone, now } : { now });
}

/** Today's calendar date (YYYY-MM-DD) on the same clock. */
export function programToday(timeZone, now = new Date()) {
  return formatCalendarDate(timeZone && isValidTimeZone(timeZone) ? todayInZone(timeZone, now) : now);
}

/**
 * Whether this day of this program week could have been trained and is over: on or after the program's
 * start date and before today, as calendar dates. The week number alone cannot say: it is clamped to 1
 * before a program starts, and week 1 opens on the Monday before a midweek start.
 */
function isOverdue({ programStartDate, week, day, todayDate }) {
  if (!programStartDate || !todayDate) return false;
  const date = getWeekDates(programStartDate, week).start;
  date.setDate(date.getDate() + DAYS_OF_WEEK.indexOf(day));
  const key = formatCalendarDate(date);
  return key >= formatCalendarDate(parseCalendarDate(programStartDate)) && key < todayDate;
}

/**
 * What one day of one program week is. A training day that is overdue and was never finished or skipped
 * is `unlogged`; one with some sets logged is `partial`, since calling it not logged would be false.
 * Today, the future and days before the program started are `planned`.
 */
export function dayStatus({
  week, day, programStartDate, todayDate, workout,
  isDone = false, isPartial = false, isMissed = false, hasLogs = false,
}) {
  if (!workout?.exercises?.length || workout.focus === 'Rest Day') return 'rest';
  if (isDone) return isPartial ? 'partial' : 'done';
  if (isMissed) return 'missed';
  if (!isOverdue({ programStartDate, week, day, todayDate })) return 'planned';
  return hasLogs ? 'partial' : 'unlogged';
}

/** How long after a log tap the next one is suspect. */
export const LOG_TAP_HOLD_MS = 800;
const SAME_SPOT_PX = 40;

function isSameSpot(last, tap) {
  return tap.x != null && last.x != null && Math.hypot(tap.x - last.x, tap.y - last.y) <= SAME_SPOT_PX;
}

/** Where and when a click happened. A keyboard click (detail 0) has no place on screen. */
export function pressOf({ detail, timeStamp, clientX, clientY }) {
  const keyboard = detail === 0;
  return { at: timeStamp, keyboard, x: keyboard ? null : clientX, y: keyboard ? null : clientY };
}

/**
 * True for the second half of a double tap, which must never write a set. For a moment after a log tap
 * (`last`) a press is stray when that log changed the open card, when it is on the same set again, or
 * when it lands on the same spot but another set: the page moved under the finger. After a card closes
 * even an aimed press can land on a set that just moved there, so it is dropped: a missing tick is seen
 * and tapped again, a wrong set is not. A keyboard press has no spot (`x` is null). A card opened by hand
 * is not a log tap, so it holds nothing back.
 */
export function isStrayLogTap(last, tap) {
  if (!last) return false;
  const since = tap.at - last.at;
  if (!(since >= 0 && since < LOG_TAP_HOLD_MS)) return false;
  return last.closesCard || tap.setKey === last.setKey || isSameSpot(last, tap);
}

/**
 * True for the second half of a double tap on "Finish workout", which moves up under the finger when the
 * last card closes. A press aimed elsewhere on the button counts, and so does the keyboard.
 */
export function isStrayFinishTap(last, tap) {
  if (!last) return false;
  const since = tap.at - last.at;
  return since >= 0 && since < LOG_TAP_HOLD_MS && isSameSpot(last, tap);
}

/** How long the two halves of a double tap can be apart. */
const DOUBLE_TAP_MS = 500;

/**
 * Whether this event shows the lifter did something else after the tap at `last`: scrolled (a wheel,
 * or a touch the browser took over, which cancels the pointer), or put the finger or mouse somewhere
 * else. The page scrolling itself is none of these.
 */
export function movedOnFrom(last, { type, clientX, clientY }) {
  return type === 'wheel' || type === 'pointercancel' || !isSameSpot(last, { x: clientX, y: clientY });
}

/**
 * The same for the entries below the session, which write no training data: only a real double tap is
 * dropped, so the second press must be quick, in the same spot and with nothing done in between.
 */
export function isStrayEntryTap(last, tap, movedOn) {
  return !movedOn && isStrayFinishTap(last, tap) && tap.at - last.at < DOUBLE_TAP_MS;
}

/**
 * What closing a weight or reps editor saves: undefined to write nothing (empty, invalid, or the value
 * already on the row), null to go back to the prescription, else the number. `draft` is null until the
 * lifter types or steps.
 */
export function editorSave({ draft, shown, prescribed, whole = false }) {
  const typed = Number(draft);
  const value = whole ? Math.trunc(typed) : typed;
  if (!Number.isFinite(value) || value <= 0 || value === Number(shown)) return undefined;
  return value === prescribed ? null : value;
}

/**
 * Which exercise header takes keyboard focus after its card opened or closed: the same one, or after
 * the last set (`finished`) the exercise that opens next, if there is one.
 */
export function headerToFocus({ index, finished = false }, currentIndex) {
  return finished && currentIndex !== null ? currentIndex : index;
}

const MARKERS = { done: 'done', partial: 'partial', missed: 'skipped', unlogged: 'unlogged' };
const MARKER_WORDS = { done: 'done', partial: 'partly done', skipped: 'skipped', unlogged: 'not logged' };

/** What the day row says about a day, by word and by marker shape. `status` is from dayStatus. */
export function dayState({ weekPlanned, status, isToday }) {
  const marker = MARKERS[status] ?? null;
  const rest = weekPlanned && status === 'rest';
  const words = [isToday && 'today', MARKER_WORDS[marker], rest && 'rest day'].filter(Boolean);
  return { marker, rest, label: words.map((word) => `, ${word}`).join('') };
}

/** The closed program row from the strip model: bold label, grey detail and, if needed, a note line. */
export function programRow(strip) {
  const inProgram = strip.kind === 'in_program';
  const finalWeek = inProgram && strip.position?.status === 'final_week';
  return {
    title: strip.title,
    detail: strip.detail,
    // Outside a program the model's line ("No program", "Between programs") is the news. It and the
    // final week get their own line, so neither is cut off beside the dates.
    note: inProgram ? (finalWeek ? 'Final week' : '') : strip.eyebrow,
  };
}

/** True when every other set of the day is logged, so this one ends the session. */
export function isLastOpenSet(exercises, isLogged, { exerciseIndex, setIndex }) {
  return exercises.every((exercise, index) => {
    const sets = Number(exercise?.sets) || 0;
    for (let set = 0; set < sets; set += 1) {
      if (!(index === exerciseIndex && set === setIndex) && !isLogged(index, set)) return false;
    }
    return true;
  });
}

/** The line under "Workout complete": what was done, and where that leaves the week. */
export function finishSummary({ ledger, weekDone = 0, weekPlanned = 0 }) {
  const sets = ledger.total > 0 ? `${ledger.done} ${ledger.done === 1 ? 'set' : 'sets'}` : '';
  let week = '';
  if (weekPlanned > 1 && weekDone >= weekPlanned) week = `all ${weekPlanned} sessions this week`;
  else if (weekPlanned > 1 && weekDone > 0) week = `${weekDone} of ${weekPlanned} sessions this week`;
  const line = [sets, week].filter(Boolean).join(', ');
  return line ? `${line[0].toUpperCase()}${line.slice(1)}.` : '';
}
