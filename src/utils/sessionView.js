/**
 * View rules for the workout session: the heading, the set ledger, which exercise is open, the
 * day row and the program row. No React; the components only lay these out.
 */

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

/** True when the top of the next exercise is above the screen or too low to show a set. */
export function needsScroll(top, viewportHeight) {
  return top < 0 || top > viewportHeight * 0.6;
}

/** What the day row says about a day, by word and by marker shape. */
export function dayState({ weekPlanned, hasWorkout, isDone, isPartial, isMissed, isToday }) {
  let marker = null;
  if (hasWorkout && isDone) marker = isPartial ? 'partial' : 'done';
  else if (hasWorkout && isMissed) marker = 'skipped';
  const rest = weekPlanned && !hasWorkout;
  const words = [
    isToday && 'today',
    marker === 'partial' ? 'partly done' : marker,
    rest && 'rest day',
  ].filter(Boolean);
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
