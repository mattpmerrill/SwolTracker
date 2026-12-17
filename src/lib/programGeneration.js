import { z } from 'zod'
import { PROGRAM_DAYS } from '../../shared/checkin-contract'
import { exerciseIdentityKey } from '../../shared/exercises'
import { collectProgramExercises } from '../../shared/program-variety'
import { FIELD_LIMITS, parseJsonObject, restDay } from './programSchema'
import { PROGRAM_GOAL_MAX, SHORT_PROGRAM_MAX_WEEKS } from './programBrief'
import { stripWeekReferences } from './weekReferences'

/**
 * What the model is told, and how its outline is read. Pure: no network, no React, no database.
 *
 * Why prompts live here and not in the `prompt_templates` table: the old template had no place for
 * the lifter's goals, training days, history or overload recommendations, so that data never reached
 * the model, and nothing noticed. Prompts in code are covered by tests that pin every input to the
 * text (programGeneration.test.js), and a change to them goes through review.
 *
 * Two prompts: an outline of the whole program (small, one request) and one week at a time (each
 * reply is 1,500 to 3,000 tokens, far under the budget). The pipeline that sends them is
 * programBuilder.js.
 */

// The program name and goal end up in program_cycles (name 1..80, goal at most 200: migration 045).
export const OUTLINE_LIMITS = Object.freeze({
  nameChars: 80,
  goalChars: PROGRAM_GOAL_MAX,
  focusChars: 80,
  themeChars: 80,
  loadingChars: 160,
  notesChars: 200,
  accessoryChars: 100,
  accessories: 40,
})

// Bounds on free text and lists that come from the database or the lifter, so one huge value cannot
// push the prompt past the server's 80,000-byte limit. Normal values are far below these.
const CLIP = Object.freeze({
  historyChars: 2500,
  lineChars: 300,
  lines: 20,
  equipment: 60,
  exerciseNames: 150,
  loadingLines: 14,
  noteInTemplateChars: 120,
})

const FALLBACK_GOAL = 'General strength and fitness'

// ---------------------------------------------------------------------------------------------
// Context: the lifter data the caller gathers
// ---------------------------------------------------------------------------------------------

const canonicalDay = (value) => {
  if (typeof value !== 'string') return null
  const wanted = value.trim().toLowerCase()
  return PROGRAM_DAYS.find((day) => day.toLowerCase() === wanted) ?? null
}

// Blank entries and padding are dropped here so no later step has to care.
const textList = z
  .array(z.string())
  .default([])
  .transform((items) => items.map((item) => item.trim()).filter(Boolean))

const trainingDaysSchema = z
  .array(z.string())
  .default([])
  .transform((days) => {
    const wanted = new Set(days.map(canonicalDay).filter(Boolean))
    return PROGRAM_DAYS.filter((day) => wanted.has(day))
  })

/**
 * Everything the caller knows about the lifter. `athletes` holds every member of a workout group
 * (members follow the leader's program, and a percentage applies to each lifter's own 1RM).
 * `previousProgram.weeks` are stored program weeks as they are; they are only read for exercise
 * names and the last week's loading, so their shape is not enforced here.
 * `reviewLines` are plain sentences from the end-of-program review.
 */
export const programContextSchema = z.object({
  profileName: z.string().trim().default('Athlete'),
  goals: textList,
  trainingDays: trainingDaysSchema,
  equipment: textList,
  athletes: z
    .array(z.object({ name: z.string().trim().min(1), maxes: z.record(z.string(), z.unknown()).default({}) }))
    .default([]),
  previousProgram: z
    .object({
      name: z.string().trim().default(''),
      goal: z.string().trim().default(''),
      weeks: z.array(z.unknown()).default([]),
    })
    .nullable()
    .default(null),
  trainingHistorySummary: z.string().trim().default(''),
  overloadRecommendations: textList,
  reviewLines: textList,
})

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const clip = (text, max) => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`)
const positiveNumber = (value) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null)

/** The goal the program is written for: the brief's, else the last program's, else the profile's. */
export function resolveGoal(brief, context) {
  const goal = brief.goal || context.previousProgram?.goal || context.goals.join(', ') || FALLBACK_GOAL
  return clip(goal, OUTLINE_LIMITS.goalChars)
}

/** The lifts at least one athlete has a recorded max for, in first-seen order, one entry per movement. */
export function trackedLifts(context) {
  const seen = new Map()
  for (const athlete of context.athletes) {
    for (const [name, value] of Object.entries(athlete.maxes)) {
      const key = exerciseIdentityKey(name)
      if (key && positiveNumber(value) !== null && !seen.has(key)) seen.set(key, name.trim())
    }
  }
  return [...seen.values()]
}

/** A 1- or 2-week request is planned without an outline request (see buildShortOutline). */
export const isShortProgram = (brief) => brief.weekCount <= SHORT_PROGRAM_MAX_WEEKS

// ---------------------------------------------------------------------------------------------
// The outline
// ---------------------------------------------------------------------------------------------

const shortText = (max) => z.string().trim().min(1).max(max)

const dayName = z.preprocess((value) => canonicalDay(value) ?? value, z.enum(PROGRAM_DAYS))

export const outlineSchema = z.object({
  name: shortText(OUTLINE_LIMITS.nameChars),
  goal: shortText(OUTLINE_LIMITS.goalChars),
  // Empty only for a short program, which is planned in code (buildShortOutline). parseOutline
  // requires one entry per training day for everything a model writes.
  split: z.array(z.object({ day: dayName, focus: shortText(OUTLINE_LIMITS.focusChars) })).max(7),
  weeks: z
    .array(
      z.object({
        theme: shortText(OUTLINE_LIMITS.themeChars),
        loading: shortText(OUTLINE_LIMITS.loadingChars),
        deload: z.boolean().default(false),
        notes: z.string().trim().max(OUTLINE_LIMITS.notesChars).optional(),
      }),
    )
    .min(1)
    .max(12),
  accessories: z.array(shortText(OUTLINE_LIMITS.accessoryChars)).max(OUTLINE_LIMITS.accessories).default([]),
})

const MAX_ISSUES = 5

const issueLines = (issues) => issues.slice(0, MAX_ISSUES).map((i) => `${i.path.join('.') || '<root>'}: ${i.message}`)

/**
 * The checks on an outline object that a schema cannot make: how many weeks, and which days.
 * `weekCount` and `trainingDays` come from the brief and the profile. Returns `null` when fine.
 */
function outlineProblem(outline, { weekCount, trainingDays = [], direction }) {
  if (outline.weeks.length !== weekCount) {
    return {
      reason: 'wrong_week_count',
      issues: [`weeks: has ${outline.weeks.length} entries but the program has exactly ${weekCount} weeks`],
    }
  }

  const issues = []
  const used = outline.split.map((entry) => entry.day)
  const duplicates = used.filter((day, i) => used.indexOf(day) !== i)
  if (duplicates.length > 0) issues.push(`split: ${[...new Set(duplicates)].join(', ')} listed more than once`)
  if (trainingDays.length > 0) {
    const missing = trainingDays.filter((day) => !used.includes(day))
    const extra = [...new Set(used.filter((day) => !trainingDays.includes(day)))]
    if (missing.length > 0) issues.push(`split: missing ${missing.join(', ')}, which the lifter trains on`)
    if (extra.length > 0) issues.push(`split: ${extra.join(', ')} is not a training day; the lifter trains on ${trainingDays.join(', ')}`)
  } else if (used.length === 0) {
    issues.push('split: must list the training days')
  }
  if (issues.length > 0) return { reason: 'wrong_training_days', issues }

  if (direction === 'deload_first' && !outline.weeks[0].deload) {
    return { reason: 'invalid', issues: ['weeks.0.deload: week 1 must be the deload week (deload: true)'] }
  }
  return null
}

// A name or goal the model wrote with a running week in it ("...: Weeks 13-16") is cleaned, not
// rejected: a retry costs a request from the 20 a day, and the rest of the outline is fine. A text
// that was empty to begin with is left for the schema to reject, so the model is asked again.
function cleanTitle(value, fallback) {
  if (typeof value !== 'string' || value.trim() === '') return value
  const cleaned = stripWeekReferences(value)
  return cleaned === '' ? fallback : cleaned
}

function withoutWeekReferences(value, { weekCount, fallbackGoal }) {
  if (!isRecord(value)) return value
  return {
    ...value,
    name: cleanTitle(value.name, `${weekCount}-week program`),
    goal: cleanTitle(value.goal, clip(fallbackGoal || FALLBACK_GOAL, OUTLINE_LIMITS.goalChars)),
  }
}

/**
 * Check an outline object (one parsed here, or one handed back for a resume). The name and the goal
 * lose any running-week reference first (see weekReferences.js); `options.fallbackGoal` is the goal
 * used when nothing else is left of the model's.
 * @returns {{ ok: true, outline: object } | { ok: false, reason: string, issues: string[] }}
 */
export function validateOutline(value, options) {
  const result = outlineSchema.safeParse(withoutWeekReferences(value, options))
  if (!result.success) return { ok: false, reason: 'invalid', issues: issueLines(result.error.issues) }
  const problem = outlineProblem(result.data, options)
  return problem ? { ok: false, ...problem } : { ok: true, outline: result.data }
}

/**
 * Turn a model reply into a validated outline. Never throws.
 * `options`: `weekCount` (the outline must have exactly this many weeks), `trainingDays` (the split
 * must use exactly these days), `direction` ('deload_first' needs week 1 marked as the deload) and
 * `fallbackGoal` (optional; see validateOutline).
 * @returns {{ ok: true, outline: object } | { ok: false, reason: 'empty' | 'not_json' | 'invalid' | 'wrong_week_count' | 'wrong_training_days', issues: string[] }}
 */
export function parseOutline(text, options) {
  const extracted = parseJsonObject(text)
  if (extracted.error) return { ok: false, reason: extracted.error, issues: extracted.issues }
  return validateOutline(extracted.value, options)
}

/**
 * The outline for a 1- or 2-week request, made in code: such a request is "plan my next week", and
 * a request that costs a call from the 20 a day to say "week 1 is a week" buys nothing. The split
 * and the accessories stay empty, so the week prompt asks the model to choose them.
 */
export function buildShortOutline(brief, context) {
  const deloadFirst = brief.direction === 'deload_first'
  const weeks = Array.from({ length: brief.weekCount }, (_, i) => {
    const deload = deloadFirst && i === 0
    return {
      theme: deload ? 'Deload' : brief.weekCount === 1 ? 'Next week' : `Week ${i + 1}`,
      loading: deload
        ? 'Deload: about 60% of 1RM, about a third fewer sets than usual'
        : 'Continue from the last logged loads with a small step up',
      deload,
    }
  })
  return {
    // No running week number in the name: the app never shows one to the lifter (a program week is
    // "Week 2 of 4" or a date range), and a name like "Week 45 plan" would be the one place it did.
    name: brief.weekCount === 1 ? 'One-week plan' : 'Two-week plan',
    goal: resolveGoal(brief, context),
    split: [],
    weeks,
    accessories: [],
  }
}

// ---------------------------------------------------------------------------------------------
// Prompt pieces
// ---------------------------------------------------------------------------------------------

const PERSONA =
  'You are an elite strength and conditioning coach with 15+ years of experience training clients of all levels. ' +
  'You write periodized, progressive programs that are challenging yet achievable, with smart exercise selection and proper recovery built in.'

const PROGRESSION_GUIDE = `## Progressive overload structure
- Base every decision on the lifter's recent training data and overload recommendations: if they consistently hit or exceeded the prescribed reps, raise the intensity slightly; if they struggled, hold or slightly reduce.
- A typical 4-week wave: Week 1 Foundation (moderate intensity, 60-70% of 1RM), Week 2 Build (a little more volume or intensity, 65-75%), Week 3 Peak (highest intensity or volume of the cycle, 70-80%), Week 4 Deload or Consolidation (less volume, technique, 60-65%). Longer programs repeat or stretch this wave, with a deload every 4th week or sooner when the data shows fatigue.
- When the previous program's last-week loading is given, the new main-lift loading starts from it, not from the generic numbers above.`

const BALANCE_GUIDE = `## Movement balance (per week)
- Push movements (horizontal and vertical), pull movements (horizontal and vertical), hip hinge patterns, squat patterns, core and stability work, and carries or functional movements if time permits.

## Recovery
- Do not train the same muscle groups on consecutive days.
- Include proper warm-up movements (2-3 exercises).`

const LOADING_GUIDE = `## Weight prescription
When to use percentage-based loading (the percentages array):
- Main compound lifts: Squat, Deadlift, Bench Press, Overhead Press, Rows, Olympic lifts.
- Heavy accessory movements: Front Squat, Romanian Deadlift, Incline Press, Incline Dumbbell Press, Dumbbell Bench Press and similar.
- Any exercise the athlete has a logged 1RM for must get a percentages array, never null. This includes dumbbell variants when the athlete has a dedicated dumbbell 1RM.
- One percentage per set, for example [65, 70, 75] for 3 sets, or [70, 75, 80] for a strength focus.

When to use bodyweight or fixed weight (percentages: null):
- Bodyweight exercises (Pull-Ups, Push-Ups, Dips, Planks, unweighted Lunges), conditioning (Rowing, Biking, Running, Jump Rope) and isolation work (Lateral Raises, Curls, Tricep Extensions).
- For these use the "note" field to suggest the weight or effort, for example "Bodyweight", "Light-moderate DB", "50-60% effort".

Which 1RM an exercise uses:
- Incline Bench Press uses the Incline Bench Press 1RM if there is one, otherwise the Bench Press 1RM (typically 80-85% of flat bench).
- Incline Dumbbell Press and Dumbbell Bench Press use their own 1RM if there is one; those are per dumbbell, so prescribe per-dumbbell working weights.
- Close-Grip Bench uses the Bench Press 1RM (typically 85-90%).
- Front Squat uses the Back Squat 1RM (typically 80-85%).
- Romanian Deadlift uses the Deadlift 1RM (typically 60-70%).
- Push Press uses the Overhead Press 1RM (typically 110-120%).
- Barbell Rows use their own 1RM, or the Deadlift 1RM as the reference.`

const L = FIELD_LIMITS

const weekJsonRules = () => `## Reply format
Reply with ONLY one valid JSON object: the week. No markdown code blocks, no explanation, no text before or after, and no "week1" wrapper.
The object has exactly these seven keys, spelled like this: ${PROGRAM_DAYS.join(', ')}. Every key is present.
A training day:
{"focus": "Upper Push", "exercises": [{"name": "Barbell Bench Press", "sets": 4, "reps": "6", "percentages": [70, 72, 75, 75], "muscleGroups": "Chest, triceps", "note": "Pause on the chest"}]}
A rest day is written exactly like this: ${JSON.stringify(restDay())}

Rules the server enforces. A reply that breaks one is rejected and has to be written again:
- "focus": a short description of the day, 2-5 words, at most ${L.focusChars} characters.
- "name": the full exercise name, at most ${L.nameChars} characters. At most ${L.exercisesPerDay} exercises a day; 5 to 8 is typical.
- "sets": a whole number from 1 to ${L.setsMax}, written as a number, not a string.
- "reps": a SHORT string of at most ${L.repsChars} characters. Valid: "8-10", "12", "AMRAP", "5/side", "30s", "5 min". Invalid: anything longer, warm-up schemes ("5 warmup, 3 warmup, then 1 rep"), coaching cues, sentences, set progressions with commas or "then". Warm-up schemes, set-by-set progressions and form cues go in "note"; "note" is for the human, "reps" is for the table.
- "percentages": an array of whole numbers from ${L.percentMin} to ${L.percentMax}, one per set, or null for bodyweight and conditioning work.
- "muscleGroups": the primary muscles worked, at most ${L.muscleGroupsChars} characters (optional).
- "note": optional but good for compound lifts. At most ${L.noteChars} characters; keep it under 200.`

const outlineJsonRules = (weekCount) => `## Reply format
Reply with ONLY one valid JSON object. No markdown code blocks, no explanation, no text before or after.
{
  "name": "<program name, at most ${OUTLINE_LIMITS.nameChars} characters>",
  "goal": "<what the program is for, at most ${OUTLINE_LIMITS.goalChars} characters>",
  "split": [{"day": "<a training day>", "focus": "<what that day trains, at most ${OUTLINE_LIMITS.focusChars} characters>"}],
  "weeks": [{"theme": "<short theme>", "loading": "<main-lift loading scheme, for example 4x6 at 72 to 75%>", "deload": false, "notes": "<optional: what rotates or changes this week>"}],
  "accessories": ["<accessory exercise name>"]
}
- The name and the goal must not contain week numbers or dates (no "Weeks 3-6", no "Week 9", no months or years): the app shows the lifter the weeks and dates itself. "Winter Strength Block" is the kind of name wanted.
- "split" has exactly one entry per training day, using exactly the lifter's training days (spelled like ${PROGRAM_DAYS[0]}).
- "weeks" has exactly ${weekCount} entries, in order. "deload" is true for a deload week.
- "accessories" lists up to ${OUTLINE_LIMITS.accessories} accessory exercises chosen for the whole program: the lifts that are NOT main lifts. Names only.
- Keep it compact; this is an outline, not the workouts.`

// ---------------------------------------------------------------------------------------------
// Rendering the lifter's data
// ---------------------------------------------------------------------------------------------

const bulletList = (items, empty) => (items.length === 0 ? empty : items.map((item) => `- ${item}`).join('\n'))

function describeLoading(exercise) {
  const sets = exercise.sets ?? '?'
  const reps = exercise.reps ?? '?'
  const percentages = Array.isArray(exercise.percentages) && exercise.percentages.length > 0
  return `${sets}x${reps}${percentages ? ` at ${exercise.percentages.join('/')}%` : ''}`
}

/** [day, exercise] pairs of one stored week, in day order; tolerant of anything that is not a week. */
function weekExercises(week) {
  if (!isRecord(week)) return []
  const pairs = []
  for (const day of PROGRAM_DAYS) {
    const exercises = isRecord(week[day]) && Array.isArray(week[day].exercises) ? week[day].exercises : []
    for (const exercise of exercises) {
      if (isRecord(exercise) && typeof exercise.name === 'string' && exercise.name.trim()) pairs.push([day, exercise])
    }
  }
  return pairs
}

function previousProgramBlock(context) {
  const previous = context.previousProgram
  if (!previous || previous.weeks.length === 0) return 'None. The lifter has no earlier program on record, so there is nothing to vary from.'

  const exercises = collectProgramExercises(previous.weeks)
  const names = exercises.slice(0, CLIP.exerciseNames).map((e) => e.name)
  const tracked = new Set(trackedLifts(context).map(exerciseIdentityKey))
  const loading = weekExercises(previous.weeks[previous.weeks.length - 1])
    .filter(([, exercise]) => tracked.has(exerciseIdentityKey(exercise.name)))
    .slice(0, CLIP.loadingLines)
    .map(([day, exercise]) => `${day}: ${exercise.name.trim()} ${describeLoading(exercise)}`)

  const lines = [
    `${previous.name || 'Unnamed program'}, ${previous.weeks.length} week${previous.weeks.length === 1 ? '' : 's'}${previous.goal ? `, goal: ${previous.goal}` : ''}.`,
    `Exercises it used (names only): ${names.join('; ') || 'none'}`,
    loading.length > 0 ? `Main-lift loading in its last week:\n${loading.map((line) => `  ${line}`).join('\n')}` : 'Main-lift loading in its last week: not available.',
  ]
  return lines.join('\n')
}

function mainLiftsBlock(context) {
  const tracked = trackedLifts(context)
  if (tracked.length === 0) return 'The lifter has no recorded maxes. Use fixed weights and effort notes (percentages: null) and choose the main lifts yourself.'
  const previousKeys = new Set(collectProgramExercises(context.previousProgram?.weeks ?? []).map((e) => e.key))
  const kept = tracked.filter((lift) => previousKeys.has(exerciseIdentityKey(lift)))
  const others = tracked.filter((lift) => !kept.includes(lift))
  const lines = []
  if (kept.length > 0) lines.push(`Main lifts to keep (tracked and trained in the previous program): ${kept.join(', ')}`)
  if (others.length > 0) lines.push(`Other tracked lifts (use where they fit the goal): ${others.join(', ')}`)
  return lines.join('\n')
}

function athletesBlock(context) {
  if (context.athletes.length === 0) return 'None on record.'
  const lines = context.athletes.map((athlete) => {
    const maxes = Object.entries(athlete.maxes)
      .filter(([, value]) => positiveNumber(value) !== null)
      .map(([lift, value]) => `${lift.trim()} ${value}`)
    return `${athlete.name}: ${maxes.length > 0 ? maxes.join('; ') : 'no recorded maxes'}`
  })
  const group =
    context.athletes.length > 1
      ? '\nThis is a workout group. Everyone follows this one program, so write it once; every percentage applies to each lifter\'s own max.'
      : ''
  return `Recorded one-rep maxes in lb, per lifter:\n${bulletList(lines, '')}${group}`
}

const DIRECTION_TEXT = {
  build_on: (goal) =>
    `BUILD ON the previous program. Same goal (${goal}). Keep the main lifts and make them heavier than the previous program ended; bring in fresh accessory work.`,
  change_focus: (goal) =>
    `CHANGE FOCUS. The lifter wants a new goal: ${goal}. The main lifts may stay where they serve it, but the structure, rep ranges and accessory work follow the new goal.`,
  deload_first: (goal) =>
    `DELOAD FIRST. Week 1 is a deload week (loads about 55-65% of 1RM, about a third fewer sets, nothing close to failure), then the program proper starts in week 2, heavier than the previous program ended. Goal: ${goal}.`,
}

// With no previous program there is nothing to build on: telling the model to would make it invent one.
const FIRST_PROGRAM_TEXT = (goal) =>
  `FIRST PROGRAM. The lifter has no earlier program: this is the first one you write for them. Goal: ${goal}. Start at loads they can recover from and set a base to build on later; choose the best exercises for the goal.`

/** True when the lifter has a previous program on record (a named one counts even if its weeks are not in memory). */
const hasPreviousProgram = (context) => Boolean(context.previousProgram)

function directionLine(brief, context) {
  const goal = resolveGoal(brief, context)
  if (brief.direction === 'build_on' && !hasPreviousProgram(context)) return FIRST_PROGRAM_TEXT(goal)
  return (DIRECTION_TEXT[brief.direction] ?? DIRECTION_TEXT.build_on)(goal)
}

function varietyRule(brief, context) {
  const hasPrevious = (context.previousProgram?.weeks.length ?? 0) > 0
  if (!hasPrevious) return 'There is no previous program, so pick the best exercises for the goal.'
  const share = brief.forceVariety
    ? 'The lifter asked for MORE VARIETY: at least two thirds of the accessory exercises must be new, meaning not in the list of exercises the previous program used. Count them before you answer.'
    : 'Choose accessory exercises that are mostly NOT in the previous program: more than half should be new, meaning not in the list of exercises it used.'
  return `Variety rule: keep the main lifts, rotate the rest. ${share} Never hand the lifter the same program again.`
}

// The summary names past weeks by the app's running week number ("Week 44: ..."). It stays as it is
// so the lines agree with each other, and the model is told it is not a name for the new program's weeks.
const HISTORY_WEEK_NOTE =
  "(The week numbers below are the app's internal counter for the lifter's past weeks. Never write them in your reply: the new program's weeks are only called Week 1, Week 2 and so on.)"

function historyBlock(context) {
  const summary = clip(context.trainingHistorySummary, CLIP.historyChars)
  return summary ? `${HISTORY_WEEK_NOTE}\n${summary}` : 'No training history summary available.'
}

/** The lifter's side of both prompts: every input the generator was given, in one block. */
function lifterBlock(brief, context) {
  const days = context.trainingDays
  const dayLine =
    days.length > 0
      ? `${days.join(', ')} (${days.length} day${days.length === 1 ? '' : 's'} a week). Every other day is a rest day.`
      : 'Not set. Choose 3 or 4 training days that are not back to back; every other day is a rest day.'
  const equipment = context.equipment.slice(0, CLIP.equipment)
  const recommendations = context.overloadRecommendations.slice(0, CLIP.lines).map((line) => clip(line, CLIP.lineChars))
  const review = context.reviewLines.slice(0, CLIP.lines).map((line) => clip(line, CLIP.lineChars))

  return [
    `## DIRECTION\n${directionLine(brief, context)}`,
    `## THE LIFTER\n- Name: ${context.profileName}\n- Goals on their profile: ${context.goals.join(', ') || 'none set'}\n- Training days: ${dayLine}\n- Program: ${brief.weekCount} week${brief.weekCount === 1 ? '' : 's'}`,
    `## EQUIPMENT\n${equipment.join(', ') || 'None listed. Stay with bodyweight movements.'}`,
    `## MAXES\n${athletesBlock(context)}\n${mainLiftsBlock(context)}`,
    `## NOTES FROM THE LIFTER\n${brief.notes || 'None'}`,
    `## REVIEW OF THE LAST PROGRAM\n${bulletList(review, 'No review available.')}`,
    `## RECENT TRAINING\n${historyBlock(context)}`,
    `## OVERLOAD RECOMMENDATIONS\n${bulletList(recommendations, 'No overload recommendations right now.')}`,
    `## PREVIOUS PROGRAM\n${previousProgramBlock(context)}`,
    `## VARIETY\n${varietyRule(brief, context)}`,
  ].join('\n\n')
}

function retrySection(retryIssues, what) {
  if (!Array.isArray(retryIssues) || retryIssues.length === 0) return ''
  return `\n\n## YOUR PREVIOUS REPLY WAS REJECTED\nThese are the exact problems found in it:\n${bulletList(retryIssues, '')}\nSend ${what} again, complete and corrected, as JSON only.`
}

// ---------------------------------------------------------------------------------------------
// The two prompts
// ---------------------------------------------------------------------------------------------

/**
 * The prompt for the program outline.
 * @param {object} brief a validated brief (programBriefSchema)
 * @param {object} context a validated context (programContextSchema)
 * @param {{ retryIssues?: string[] | null }} [options] the problems of the previous reply, when this is the second try
 * @returns {{ systemPrompt: string, userPrompt: string }}
 */
export function buildOutlinePrompt(brief, context, { retryIssues = null } = {}) {
  const systemPrompt = [
    PERSONA,
    'You are planning a whole program, not writing the workouts. The workouts are written afterwards, one week at a time, from your outline.',
    PROGRESSION_GUIDE,
    BALANCE_GUIDE,
    outlineJsonRules(brief.weekCount),
  ].join('\n\n')

  const userPrompt =
    `Plan a ${brief.weekCount}-week program for this lifter.\n\n${lifterBlock(brief, context)}` +
    `\n\nFor every week give a short theme and the main-lift loading scheme. Mark the deload week if there is one. Choose the accessory exercises for the whole program.` +
    retrySection(retryIssues, 'the outline')

  return { systemPrompt, userPrompt }
}

/** One week as lines: the template the later weeks are written from. Rest days are one word. */
function compactWeek(week) {
  return PROGRAM_DAYS.map((day) => {
    const entry = isRecord(week) ? week[day] : null
    const exercises = isRecord(entry) && Array.isArray(entry.exercises) ? entry.exercises.filter(isRecord) : []
    if (exercises.length === 0) return `${day}: rest`
    const lines = exercises.map((exercise) => {
      const muscles = typeof exercise.muscleGroups === 'string' && exercise.muscleGroups ? ` (${exercise.muscleGroups})` : ''
      const note = typeof exercise.note === 'string' && exercise.note ? ` - ${clip(exercise.note, CLIP.noteInTemplateChars)}` : ''
      return `  - ${exercise.name}: ${describeLoading(exercise)}${muscles}${note}`
    })
    return `${day}: ${isRecord(entry) && entry.focus ? entry.focus : 'Training'}\n${lines.join('\n')}`
  }).join('\n')
}

function outlineBlock(outline, weekIndex, hasPrevious) {
  const split =
    outline.split.length > 0
      ? outline.split.map((entry) => `${entry.day}: ${entry.focus}`).join('; ')
      : 'not fixed; choose a sensible focus for each training day'
  const weeks = outline.weeks.map((week, i) => {
    const notes = week.notes ? `; ${week.notes}` : ''
    const marker = i === weekIndex ? '>> ' : '   '
    return `${marker}Week ${i + 1}: ${week.theme}; main-lift loading ${week.loading}${week.deload ? '; DELOAD WEEK' : ''}${notes}`
  })
  const accessories =
    outline.accessories.length > 0
      ? outline.accessories.join('; ')
      : `not fixed; choose them${hasPrevious ? ', mostly exercises that are not in the previous program' : ''}`
  return `Program: ${outline.name} (goal: ${outline.goal})\nWeekly split: ${split}\nWeeks (the marked one is this request):\n${weeks.join('\n')}\nAccessory exercises chosen for the program: ${accessories}`
}

/**
 * The prompt for ONE week of the program.
 * @param {object} args
 * @param {object} args.brief a validated brief
 * @param {object} args.context a validated context
 * @param {object} args.outline a validated outline (parseOutline or buildShortOutline)
 * @param {number} args.weekIndex 0-based
 * @param {object | null} [args.templateWeek] the first generated week; given for every week after the first
 * @param {string[] | null} [args.retryIssues] the problems of the previous reply, when this is a retry
 * @param {object | null} [args.avoidCopyOf] a week this one must not repeat (it was copied, or the lifter wants a different one)
 * @returns {{ systemPrompt: string, userPrompt: string }}
 */
export function buildWeekPrompt({ brief, context, outline, weekIndex, templateWeek = null, retryIssues = null, avoidCopyOf = null }) {
  const systemPrompt = [
    PERSONA,
    'You are writing ONE week of a program that has already been outlined. Follow the outline for this week.',
    LOADING_GUIDE,
    BALANCE_GUIDE,
    weekJsonRules(),
  ].join('\n\n')

  const row = outline.weeks[weekIndex]
  const days = context.trainingDays
  const trainingRule =
    days.length > 0
      ? `Training days: ${days.join(', ')}. Each one needs exercises. Every other day is the rest day shape.`
      : 'Use the training days from the outline split; every other day is the rest day shape.'

  const parts = [
    `Write week ${weekIndex + 1} of ${brief.weekCount}.`,
    `## THE PLAN\n${outlineBlock(outline, weekIndex, hasPreviousProgram(context))}`,
    lifterBlock(brief, context),
    `## THIS WEEK\n${trainingRule}\nTheme: ${row.theme}. Main-lift loading: ${row.loading}.${row.deload ? ' This is the deload week: fewer sets, lighter loads, no failure.' : ''}${row.notes ? ` ${row.notes}` : ''}\nTake the accessory exercises from the plan above.${hasPreviousProgram(context) ? ' Do not swap in exercises from the previous program.' : ''}`,
  ]

  if (templateWeek) {
    parts.push(
      `## WEEK 1, AS WRITTEN (the template)\n${compactWeek(templateWeek)}\n\nUse the same exercises on the same days as this template, unless the outline says to rotate them. Change the sets, reps and percentages the way this week's row says (percentages must show the progression). Do not repeat the template's numbers unchanged.`,
    )
  } else {
    parts.push('## FIRST WEEK\nThis is the first week of the program. Build it from the outline, the lifter\'s maxes and their recent training.')
  }

  if (avoidCopyOf) {
    // When it is the template itself (week 2 repeating week 1), it is not printed twice.
    const shown = avoidCopyOf === templateWeek ? 'It is the template above.' : compactWeek(avoidCopyOf)
    parts.push(
      `## DO NOT REPEAT A WEEK\nA week with the same exercises, sets, reps and percentages as the week below is not acceptable. Make the changes this week's row calls for and change the loading.\n${shown}`,
    )
  }

  return { systemPrompt, userPrompt: `${parts.join('\n\n')}${retrySection(retryIssues, 'this week')}` }
}
