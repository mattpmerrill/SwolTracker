/**
 * View rules for one exercise: its muscle line, its closed-row prescription, the coaching line, the
 * percent-of-max label and what the rest timer says comes next. No React.
 */

const REPS_VISIBLE_MAX = 16;

/** A reps string is free text from a program or a model, so cap what a row shows. */
export function clipReps(reps) {
  const text = reps == null ? '' : String(reps);
  return text.length > REPS_VISIBLE_MAX ? `${text.slice(0, REPS_VISIBLE_MAX - 1)}…` : text;
}

const capitalise = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/** "chest, shoulders, triceps" → the prime mover and the rest. */
export function splitMuscles(muscleGroups) {
  const text = String(muscleGroups ?? '').trim();
  if (!text) return { primary: '', secondary: '' };
  const comma = text.indexOf(',');
  if (comma < 0) return { primary: capitalise(text), secondary: '' };
  return { primary: capitalise(text.slice(0, comma).trim()), secondary: capitalise(text.slice(comma + 1).trim()) };
}

/** "4 × 6 at 90 lb", a range when the sets differ, and no weight when there is none. */
export function prescriptionLine({ sets, reps, weights = [] }) {
  const base = [sets, clipReps(reps)].filter((part) => part !== '' && part != null).join(' × ');
  const known = weights.filter((weight) => weight > 0);
  if (!known.length) return base;
  const low = Math.min(...known);
  const high = Math.max(...known);
  return `${base} at ${low === high ? low : `${low} to ${high}`} lb`;
}

const SESSIONS = 'prescribed reps for (\\d+) straight sessions\\.';
const COACHING = [
  [new RegExp(`^hit ${SESSIONS} Add (\\d+) (lbs|reps) next time\\.$`), (m) => [
    `Add ${m[2]} ${m[3] === 'lbs' ? 'lb' : 'reps'} next time.`, `You hit every rep ${m[1]} sessions running.`,
  ]],
  [new RegExp(`^has missed ${SESSIONS} Consider a deload or form check\\.$`), (m) => [
    'Deload or check your form.', `You missed reps ${m[1]} sessions running.`,
  ]],
  [new RegExp(`^has missed ${SESSIONS} Consider fewer reps or an easier variation\\.$`), (m) => [
    'Try fewer reps or an easier variation.', `You missed reps ${m[1]} sessions running.`,
  ]],
  [/^has not been logged in (\d+) weeks\.$/, (m) => [`Not logged in ${m[1]} weeks.`, '']],
];

/**
 * An overload recommendation said once: a short instruction and the reason. A message in any other
 * shape is shown whole under its status label, so nothing the server says is lost.
 */
export function coachingLine(recommendation) {
  if (!recommendation) return null;
  const full = recommendation.message || '';
  const tone = recommendation.type === 'deload' ? 'down' : 'plain';
  const label = recommendation.status_label || recommendation.type || '';
  const prefix = `${recommendation.exercise_name} `;
  if (recommendation.exercise_name && full.startsWith(prefix)) {
    const rest = full.slice(prefix.length);
    for (const [pattern, say] of COACHING) {
      const match = pattern.exec(rest);
      if (match) {
        const [instruction, reason] = say(match);
        return { instruction, reason, full, tone };
      }
    }
  }
  return { instruction: full ? `${label}.` : label, reason: full, full, tone };
}

/** Percent of max: on the set to do now, and on any set that has no weight to show instead. */
export function showsPercent({ percentage, isActive, hasWeight }) {
  return percentage != null && (isActive || !hasWeight);
}

/** The next set of the same exercise, for the rest timer. '' when this exercise has none left. */
export function nextSetLabel({ index, weight, reps }) {
  if (index == null || index < 0) return '';
  const repsText = clipReps(reps);
  const load = [weight > 0 ? `${weight} lb` : '', repsText && (weight > 0 ? `× ${repsText}` : `${repsText} reps`)]
    .filter(Boolean)
    .join(' ');
  // Free text such as "AMRAP" or "30s" is not a rep count.
  const text = weight > 0 || /^\d+(\s*-\s*\d+)?$/.test(repsText) ? load : repsText;
  return `Then set ${index + 1}${text ? `, ${text}` : ''}`;
}
