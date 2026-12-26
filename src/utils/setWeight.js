import { calculateWeight, findMaxKey } from './workout';

// A program does not say "bodyweight" in a field, so the screen has to decide. The rule leans toward
// showing a weight field: an unknown movement that gets a field the lifter ignores costs one line of
// text, while a loaded lift with no field cannot record the weight that was lifted.
//
// A name is bodyweight only when it is clearly an unloaded movement, in two steps:
//  1. A load word anywhere in the name wins (belt, cable, rope, machine, band, weighted, dumbbell,
//     vest, chains, sled, assisted, a number of lbs or kg ...). "Cable Crunch" and "Dip Belt" are
//     loaded. The whole name is read, "(...)" asides included, because that is where a program
//     puts the load: "Pull-Ups (25 lb)", "Dips (weighted)".
//  2. Otherwise the name has to END with a bodyweight movement. The movement is the last word
//     because a qualifier before it is fine ("Diamond Push-Ups", "Ring Dips", "Side Plank") while
//     a lift after it makes a different, loaded exercise ("Plank Row", "Push-Up to Row").
// Anything else, including every name this does not know, gets a field.
//
// This only chooses how a row LOOKS by default. It never decides whether a weight CAN be recorded:
// a bodyweight row still offers "+ weight" (canAddWeight below), because a program can list plain
// "Pull-Ups" and the lifter wear a belt.
const LOAD_WORD = /\b(weighted|loaded|assisted|belt|cable|machine|bands?|banded|barbell|dumbbells?|kettlebells?|db|kb|plates?|vest|chains?|ez bar|trap bar|sled|landmine|smith)\b|\d\s*(lbs?|kgs?)\b/;
// A rope is a load (battle ropes, rope pushdown) unless it is a jump or skipping rope. Written as a
// per-match check on the text before the word, not a regex lookbehind: Safari before 16.4 throws a
// SyntaxError on a lookbehind when the bundle loads, which blanks the app (see noLookbehind.test.js).
const ROPE_WORD = /\bropes?\b/g;
const SKIPPING_BEFORE = /\b(jump|skipping)\s$/;
const hasRopeLoad = (lowerName) => {
  for (const match of lowerName.matchAll(ROPE_WORD)) {
    if (!SKIPPING_BEFORE.test(lowerName.slice(0, match.index))) return true;
  }
  return false;
};
const BODYWEIGHT_MOVEMENT = /\b(pull ?ups?|chin ?ups?|push ?ups?|dips?|planks?|sit ?ups?|crunch(es)?|burpees?|air squats?|jumping jacks?|mountain climbers?|hollow (body )?holds?|l ?sits?|handstand holds?|bear crawls?|jump rope|skipping( rope)?)$/;
const BODYWEIGHT_NOTE = /\b(bodyweight|body weight|bw|no weight|unweighted)\b/i;

const positiveNumber = (value) => {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null;
};

// Lower case, hyphens and underscores as spaces, a "(...)" aside dropped, spacing collapsed. Used for
// the "ends with a bodyweight movement" test only; the load words are read before this.
const normalizeName = (name) => String(name ?? '')
  .toLowerCase()
  .replace(/\([^)]*\)/g, ' ')
  .replace(/[-_]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

/**
 * The load a set row prescribes, or null when nothing does.
 *  1. A percentage row with a recorded max: percentage of that max (rounded to 5 lbs).
 *  2. The program's own prescribed load, exercise.weight_lbs.
 *  3. For a row with no percentage, the recorded max for that lift.
 */
export function resolvePrescribedWeight(exercise, setIndex, maxes) {
  const percentage = exercise?.percentages?.[setIndex];
  const safeMaxes = maxes || {};
  if (percentage) {
    const fromMax = calculateWeight(percentage, safeMaxes, exercise.name);
    if (fromMax != null) return fromMax;
  }
  const prescribed = positiveNumber(exercise?.weight_lbs);
  if (prescribed != null) return prescribed;
  if (percentage) return null;
  const key = findMaxKey(exercise?.name, safeMaxes);
  const recorded = key ? safeMaxes[key] : safeMaxes[exercise?.name];
  return recorded ?? null;
}

/**
 * True for a movement that is done without added load. Only the lift's name and note decide this.
 * What the lifter logged last time must not: one tap on a blank row logs a set with no weight, and
 * history would then take the weight field away from a loaded lift for good.
 */
export function isBodyweightMovement(exercise) {
  if (!exercise) return false;
  const hasPercentage = (exercise.percentages || []).some((p) => positiveNumber(p) != null);
  if (hasPercentage || positiveNumber(exercise.weight_lbs) != null) return false;
  // Load words are read from the whole lower-cased name, asides included, before any aside is dropped.
  const lowerName = String(exercise.name ?? '').toLowerCase();
  if (LOAD_WORD.test(lowerName) || hasRopeLoad(lowerName)) return false;
  const name = normalizeName(exercise.name);
  return BODYWEIGHT_MOVEMENT.test(name) || BODYWEIGHT_NOTE.test(String(exercise.note ?? ''));
}

/**
 * What the weight column of one set row shows.
 *  kind 'weight' : a number to tap and adjust (prescribed, or what the lifter typed)
 *  kind 'blank'  : a loaded row with no number yet; reads "Add weight" and is tappable
 *  kind 'none'   : a bodyweight row; the column shows a hint and the whole row logs
 *  showAddMax    : a percentage row with no max behind it; offer to record the max in place
 *  canAddWeight  : a 'none' row; the hint stays and a quiet "+ weight" opens the weight editor.
 *                  Once a weight is entered the row is kind 'weight' like any other.
 */
export function setWeightFieldState({ prescribedWeight, weightOverride, bodyweight, percentage = null }) {
  const hasWeight = prescribedWeight != null || weightOverride != null;
  const showAddMax = Boolean(percentage) && prescribedWeight == null;
  if (hasWeight) return { kind: 'weight', showAddMax, canAddWeight: false };
  if (bodyweight && !percentage) return { kind: 'none', showAddMax: false, canAddWeight: true };
  return { kind: 'blank', showAddMax, canAddWeight: false };
}

/**
 * Keeps the maxes a workout day was prescribed from, but lets in a lift the lifter records during
 * the session (the in-place Add Max). A lift already in the snapshot is never changed: accepting an
 * estimated PR mid-workout must not re-prescribe heavier weights for sets not done yet.
 */
export function mergeNewMaxes(sessionMaxes, liveMaxes) {
  const snapshot = sessionMaxes || {};
  const added = Object.keys(liveMaxes || {}).filter((lift) => !(lift in snapshot));
  if (added.length === 0) return sessionMaxes || snapshot;
  const next = { ...snapshot };
  for (const lift of added) next[lift] = liveMaxes[lift];
  return next;
}
