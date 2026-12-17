import { calculateWeight, findMaxKey } from './workout';

// A program does not say "bodyweight" in a field, so the screen has to decide. The rule leans toward
// showing a weight field: an unknown movement that gets a field the lifter ignores costs one line of
// text, while a loaded lift with no field cannot record the weight that was lifted.
const BODYWEIGHT_NAME = /\b(pull[- ]?ups?|chin[- ]?ups?|push[- ]?ups?|dips?|planks?|sit[- ]?ups?|crunch(es)?|burpees?|air squats?|jumping jacks?|mountain climbers?|hollow (body )?holds?|l[- ]sits?|handstand|bear crawls?|jump rope|skipping)\b/i;
const LOADED_NAME = /\b(weighted|loaded|barbell|dumbbell|kettlebell|db|kb)\b/i;
const BODYWEIGHT_NOTE = /\b(bodyweight|body weight|bw|no weight|unweighted)\b/i;

const positiveNumber = (value) => {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null;
};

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
  const name = String(exercise.name ?? '');
  if (LOADED_NAME.test(name)) return false;
  return BODYWEIGHT_NAME.test(name) || BODYWEIGHT_NOTE.test(String(exercise.note ?? ''));
}

/**
 * What the weight column of one set row shows.
 *  kind 'weight' : a number to tap and adjust (prescribed, or what the lifter typed)
 *  kind 'blank'  : a loaded row with no number yet; reads "Add weight" and is tappable
 *  kind 'none'   : a bodyweight row; the column shows a hint and the whole row logs
 *  showAddMax    : a percentage row with no max behind it; offer to record the max in place
 */
export function setWeightFieldState({ prescribedWeight, weightOverride, bodyweight, percentage = null }) {
  const hasWeight = prescribedWeight != null || weightOverride != null;
  const showAddMax = Boolean(percentage) && prescribedWeight == null;
  if (hasWeight) return { kind: 'weight', showAddMax };
  if (bodyweight && !percentage) return { kind: 'none', showAddMax: false };
  return { kind: 'blank', showAddMax };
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
