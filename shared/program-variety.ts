import { PROGRAM_DAYS } from "./checkin-contract.js";
import { exerciseIdentityKey } from "./exercises.js";

/**
 * How different a proposed program is from the last one, and whether a week is just last week
 * again. Pure and tolerant: the inputs are stored program weeks and model output, so a week that is
 * not an object, an `exercises` that is not an array or an exercise without a name is skipped,
 * never thrown on. Exercises are compared by `exerciseIdentityKey` (exact: case, punctuation, a
 * plural last word and exact aliases), so "bench press" and "Barbell Bench Press" are the same
 * movement but "Goblet Squat" and "Trap Bar Deadlift" are not "Barbell Back Squat" and "Deadlift".
 * The fuzzy `normalizeExerciseName` is not used: it maps near names onto one lift on purpose.
 *
 * The rule behind it (owner's): never present the same program week after week. Keep the main
 * lifts, rotate the rest, copy nothing forward automatically.
 */

/** Below this share of new accessory exercises a program counts as a repeat of the last one. */
export const VARIETY_LOW_SHARE = 1 / 3;

export interface ProgramExercise {
  /** `exerciseIdentityKey` of the name: what two exercises are compared by. */
  key: string;
  /** The name as first written (trimmed), for showing to the lifter. */
  name: string;
}

export interface VarietyScore {
  /** False when the previous weeks hold no exercises: there is nothing to compare with. */
  hasPrevious: boolean;
  /** Distinct exercises in the next weeks. */
  total: number;
  newExercises: string[];
  repeatedExercises: string[];
  /** 0 to 1 over all distinct exercises in next; 0 when next is empty. */
  newShare: number;
  /** Distinct next exercises that are not main lifts. */
  accessoryTotal: number;
  accessoryNew: number;
  /** Same as newShare over accessories only; null when every exercise is a main lift. */
  accessoryNewShare: number | null;
  /** Main lifts that were in the previous weeks and are still in the next. */
  keptMainLifts: string[];
  /** Main lifts that were in the previous weeks and are not in the next. */
  droppedMainLifts: string[];
}

export interface VarietyDescription {
  level: "first" | "good" | "low";
  headline: string;
  detail: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

// Sorted outputs: a stable order for a UI and for tests, independent of week order.
const byName = (a: string, b: string): number => a.localeCompare(b, "en");

function exerciseKey(name: unknown): ProgramExercise | null {
  if (typeof name !== "string") return null;
  const trimmed = name.trim();
  // A blank name has no identity; a name of only punctuation cleans to a blank key too.
  const key = exerciseIdentityKey(trimmed);
  if (!key) return null;
  return { key, name: trimmed };
}

/** The exercise objects of every day of every week, in week and day order. */
function* eachExercise(weeks: unknown): Generator<Record<string, unknown>> {
  if (!Array.isArray(weeks)) return;
  for (const week of weeks) {
    if (!isRecord(week)) continue;
    for (const dayName of PROGRAM_DAYS) {
      const day = week[dayName];
      if (!isRecord(day) || !Array.isArray(day.exercises)) continue;
      for (const exercise of day.exercises) {
        if (isRecord(exercise)) yield exercise;
      }
    }
  }
}

/**
 * The distinct exercises used anywhere in the given weeks, in first-seen order, each with the name
 * it was first written with. Rest days and days without exercises add nothing.
 */
export function collectProgramExercises(weeks: unknown): ProgramExercise[] {
  const seen = new Map<string, ProgramExercise>();
  for (const exercise of eachExercise(weeks)) {
    const found = exerciseKey(exercise.name);
    if (found && !seen.has(found.key)) seen.set(found.key, found);
  }
  return [...seen.values()];
}

/** Main lifts keyed like exercises, deduplicated, blank and non-text entries dropped. */
function mainLiftMap(mainLifts: unknown): Map<string, string> {
  const map = new Map<string, string>();
  if (!Array.isArray(mainLifts)) return map;
  for (const lift of mainLifts) {
    const found = exerciseKey(lift);
    if (found && !map.has(found.key)) map.set(found.key, found.name);
  }
  return map;
}

/**
 * Compare a proposed program with the last one. `mainLifts` are the lifts the lifter tracks a max
 * for: keeping them is intended, so the headline share is computed over the accessories only.
 * With no previous exercises everything in `next` counts as new, but `hasPrevious` is false and
 * `describeVariety` does not show a percentage. Name lists are sorted.
 */
export function scoreProgramVariety(input: {
  previousWeeks: unknown;
  nextWeeks: unknown;
  mainLifts?: unknown;
}): VarietyScore {
  const previous = collectProgramExercises(input.previousWeeks);
  const next = collectProgramExercises(input.nextWeeks);
  const mains = mainLiftMap(input.mainLifts);
  const previousKeys = new Set(previous.map((e) => e.key));
  const nextKeys = new Set(next.map((e) => e.key));

  const newExercises = next.filter((e) => !previousKeys.has(e.key));
  const accessories = next.filter((e) => !mains.has(e.key));
  const accessoryNew = accessories.filter((e) => !previousKeys.has(e.key));

  // Main lifts are shown under the lifter's own name for them, not the program's spelling.
  const mainEntries = [...mains.entries()];
  return {
    hasPrevious: previous.length > 0,
    total: next.length,
    newExercises: newExercises.map((e) => e.name).sort(byName),
    repeatedExercises: next
      .filter((e) => previousKeys.has(e.key))
      .map((e) => e.name)
      .sort(byName),
    newShare: next.length === 0 ? 0 : newExercises.length / next.length,
    accessoryTotal: accessories.length,
    accessoryNew: accessoryNew.length,
    accessoryNewShare: accessories.length === 0 ? null : accessoryNew.length / accessories.length,
    keptMainLifts: mainEntries
      .filter(([key]) => previousKeys.has(key) && nextKeys.has(key))
      .map(([, name]) => name)
      .sort(byName),
    droppedMainLifts: mainEntries
      .filter(([key]) => previousKeys.has(key) && !nextKeys.has(key))
      .map(([, name]) => name)
      .sort(byName),
  };
}

/** Words for a score: no colors, no UI. `low` is decided on the raw share, not the rounded percent. */
export function describeVariety(score: VarietyScore): VarietyDescription {
  if (!score.hasPrevious) {
    return {
      level: "first",
      headline: "Your first program here",
      detail: "There is no earlier program to compare this one with.",
    };
  }

  const onAccessories = score.accessoryNewShare !== null;
  const share = score.accessoryNewShare ?? score.newShare;
  const headline = `${Math.round(share * 100)}% new compared with your last program`;
  const dropped =
    score.droppedMainLifts.length > 0 ? ` Not in the new program: ${score.droppedMainLifts.join(", ")}.` : "";

  if (score.total === 0) {
    return { level: "low", headline, detail: `The new program has no exercises.${dropped}` };
  }

  const total = onAccessories ? score.accessoryTotal : score.total;
  const added = onAccessories ? score.accessoryNew : score.newExercises.length;
  const noun = onAccessories ? "accessory exercise" : "exercise";
  const subject = `${total} ${noun}${total === 1 ? "" : "s"}`;

  if (share < VARIETY_LOW_SHARE) {
    const repeated = total - added;
    return {
      level: "low",
      headline,
      detail: `${repeated} of ${subject} ${total === 1 ? "repeats" : "repeat"} from your last program. Swapping a few keeps training fresh.${dropped}`,
    };
  }
  return {
    level: "good",
    headline,
    detail: `${added} of ${subject} ${total === 1 ? "is" : "are"} new.${dropped}`,
  };
}

/**
 * One week as a comparable string: per day, the ordered exercises with name, sets, reps and
 * percentages. Loads (percentages) are in on purpose: a week that adds weight or reps is normal
 * progression, not a copy. Notes, focus, muscle groups and coach notes are left out.
 * Null when the week has no exercises at all.
 */
function weekSignature(week: unknown): string | null {
  if (!isRecord(week)) return null;
  let any = false;
  const days = PROGRAM_DAYS.map((dayName) => {
    const day = week[dayName];
    if (!isRecord(day) || !Array.isArray(day.exercises)) return [];
    return day.exercises.filter(isRecord).map((e) => {
      any = true;
      const found = exerciseKey(e.name);
      return [found ? found.key : null, e.sets ?? null, e.reps ?? null, Array.isArray(e.percentages) ? e.percentages : null];
    });
  });
  return any ? JSON.stringify(days) : null;
}

/**
 * 0-based indexes of weeks that repeat the week before them exactly. The first week is never a
 * copy; three identical weeks give [1, 2]. A week without exercises is never reported, and a
 * week is compared only with its direct predecessor.
 */
export function findCopiedWeeks(weeks: unknown): number[] {
  if (!Array.isArray(weeks)) return [];
  const signatures = weeks.map(weekSignature);
  const copies: number[] = [];
  for (let i = 1; i < signatures.length; i++) {
    if (signatures[i] !== null && signatures[i] === signatures[i - 1]) copies.push(i);
  }
  return copies;
}
