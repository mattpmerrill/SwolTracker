import { z } from 'zod'
import { PROGRAM_DAYS } from '../../shared/checkin-contract'
import {
  BLOCK_ID_RE,
  BLOCK_NOTES_MAX,
  BLOCK_TIME_CAP_MAX_MIN,
  BLOCK_TITLE_MAX,
} from '../../shared/workout-blocks'

// Web twin of WeekProgramSchema in mcp/src/tools/actions.ts. The MCP server runs zod 3 and the web
// app zod 4, so the schema cannot be imported across. The two are pinned together by the shared
// cases in shared/__tests__/week-program-cases.ts, which both test suites run. When a limit changes
// on the MCP side, change it here and add the case there.
//
// Unknown keys are stripped (z.object default), exactly like the MCP schema: a field missing from
// the schema is dropped when the week is saved, so the parsed copy is what to show and store.
// Unknown *week* keys are different: the MCP schema is z.record(z.enum(days)), which rejects them,
// so the week here is strict.

const REPS_MAX = 16
const NAME_MAX = 100
const MUSCLE_MAX = 120
const NOTE_MAX = 500
const FOCUS_MAX = 80
const COACH_NOTES_MAX = 1500
const EXERCISES_PER_DAY_MAX = 50
const SETS_MAX = 20
const PERCENT_MIN = 1
const PERCENT_MAX = 200

/**
 * The limits of a week, in one place. The schema below enforces them and the generation prompts
 * (programGeneration.js) quote them to the model, so a number cannot be right in one and stale in
 * the other. Not used for the limits that only the schema needs (coach notes, weight).
 */
export const FIELD_LIMITS = Object.freeze({
  repsChars: REPS_MAX,
  nameChars: NAME_MAX,
  muscleGroupsChars: MUSCLE_MAX,
  noteChars: NOTE_MAX,
  focusChars: FOCUS_MAX,
  exercisesPerDay: EXERCISES_PER_DAY_MAX,
  setsMax: SETS_MAX,
  percentMin: PERCENT_MIN,
  percentMax: PERCENT_MAX,
})
const WEIGHT_MAX = 2000

/** The shape the app already uses for a day off (scripts/demo-seed.mjs, src/lib/programOverview.test.js). */
export const restDay = () => ({ focus: 'Rest Day', exercises: [] })

const tooLong = (max) => `must be at most ${max} characters`

// Not z.string().max(): zod 3 (MCP) counts UTF-16 units, zod 4 counts code points, so one emoji is
// 2 against the MCP limit and 1 here. A week the web accepted would then be refused on save.
const maxUnits = (max, message = tooLong(max)) => (schema) => schema.refine((s) => s.length <= max, message)

const exerciseSchema = z.object({
  name: maxUnits(NAME_MAX)(z.string({ error: 'must be text' }).min(1, 'is required')),
  sets: z.number({ error: `must be a whole number from 1 to ${SETS_MAX}` }).int().positive().max(SETS_MAX, `must be at most ${SETS_MAX}`),
  // Text, not a number: "5" is valid, 5 is not. Warm-up schemes belong in `note`.
  reps: maxUnits(REPS_MAX, `${tooLong(REPS_MAX)}; put warm-up schemes and cues in note`)(
    z.string({ error: 'must be text such as "8-10" (a number is not accepted)' }).min(1, 'is required'),
  ),
  percentages: z.array(z.number().int().min(PERCENT_MIN).max(PERCENT_MAX)).max(SETS_MAX).nullable().optional(),
  muscleGroups: maxUnits(MUSCLE_MAX)(z.string()).optional(),
  weight_lbs: z.number().nonnegative().max(WEIGHT_MAX).optional(),
  note: maxUnits(NOTE_MAX)(z.string()).optional(),
})

const blockIdSchema = z.string().regex(BLOCK_ID_RE, 'must be 1-32 chars of a-z, 0-9 and -')

const blockSchema = z.object({
  id: blockIdSchema,
  type: z.enum(['amrap', 'for_time']),
  title: maxUnits(BLOCK_TITLE_MAX)(z.string().min(1)),
  time_cap_min: z.number().int().min(1).max(BLOCK_TIME_CAP_MAX_MIN),
  exercise_indexes: z.array(z.number().int().min(0)).min(1).max(50),
  rounds: z.number().int().min(1).max(100).optional(),
  benchmark: blockIdSchema.optional(),
  notes: maxUnits(BLOCK_NOTES_MAX)(z.string()).optional(),
})

// Blocks point at exercises by position, so only the day can check them.
export const programDaySchema = z
  .object(
    {
      focus: maxUnits(FOCUS_MAX)(z.string()).optional(),
      coach_notes: maxUnits(COACH_NOTES_MAX)(z.string()).optional(),
      exercises: z.array(exerciseSchema, { error: 'must be a list of exercises (use [] for a rest day)' }).max(EXERCISES_PER_DAY_MAX),
      blocks: z.array(blockSchema).max(10).optional(),
    },
    { error: 'must be an object with focus and exercises' },
  )
  .superRefine((day, ctx) => {
    // zod 4 can still run this when a child failed, so do not assume the shapes are right.
    const exercises = Array.isArray(day.exercises) ? day.exercises : []
    const blocks = Array.isArray(day.blocks) ? day.blocks : []
    const owner = new Map()
    const ids = new Set()
    blocks.forEach((block, b) => {
      if (!block || typeof block !== 'object') return
      if (ids.has(block.id)) {
        ctx.addIssue({ code: 'custom', path: ['blocks', b, 'id'], message: `duplicate block id "${block.id}"` })
      }
      ids.add(block.id)
      if (block.rounds !== undefined && block.type !== 'for_time') {
        ctx.addIssue({ code: 'custom', path: ['blocks', b, 'rounds'], message: 'rounds is for_time only' })
      }
      const seen = new Set()
      const indexes = Array.isArray(block.exercise_indexes) ? block.exercise_indexes : []
      for (const index of indexes) {
        const path = ['blocks', b, 'exercise_indexes']
        if (index >= exercises.length) {
          ctx.addIssue({
            code: 'custom',
            path,
            message: `index ${index} is past the end of exercises (${exercises.length})`,
          })
        } else if (seen.has(index)) {
          ctx.addIssue({ code: 'custom', path, message: `index ${index} listed twice` })
        } else if (owner.has(index)) {
          ctx.addIssue({ code: 'custom', path, message: `index ${index} is already in block "${owner.get(index)}"` })
        }
        seen.add(index)
        if (!owner.has(index)) owner.set(index, block.id)
      }
    })
  })

// strictObject: all seven days required, any other key rejected (MCP: z.record(z.enum(days)) plus
// a "all 7 days present" refine).
export const weekProgramSchema = z.strictObject(
  Object.fromEntries(PROGRAM_DAYS.map((day) => [day, programDaySchema])),
  // Only the type message is replaced, so an unknown key keeps zod's 'Unrecognized key: "x"'.
  { error: (issue) => (issue.code === 'invalid_type' ? 'must be an object with the seven days Monday to Sunday' : undefined) },
)

const MAX_ISSUES = 5

// Same line format as formatZodIssues in the MCP server, one string per issue, so a line can go
// straight into an error message or a retry prompt.
function issueLines(issues) {
  return issues.slice(0, MAX_ISSUES).map((i) => `${i.path.join('.') || '<root>'}: ${i.message}`)
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

// "week1", "week", "Week 3", "week_2": the single key models like to wrap one week in.
const WEEK_WRAPPER_KEY_RE = /^week[\s_-]*\d*$/i

// Fences are removed everywhere (not just at the ends) because models also put one before and
// one after a sentence of prose; the brace slice drops the prose.
const stripFences = (text) => text.replace(/```(?:json)?/gi, '').trim()

function outermostObject(text) {
  const first = text.indexOf('{')
  const last = text.lastIndexOf('}')
  return first === -1 || last <= first ? null : text.slice(first, last + 1)
}

/**
 * The one reader of a model reply that should hold a JSON object (a week here, the outline in
 * programGeneration.js), so both repair and report a reply the same way. Repairs only fences and
 * prose around the object. Never throws.
 * @returns {{ value: unknown } | { error: 'empty' | 'not_json', issues: string[] }}
 */
export function parseJsonObject(text) {
  const cleaned = typeof text === 'string' ? stripFences(text) : ''
  if (!cleaned) return { error: 'empty', issues: ['The reply was empty.'] }
  const json = outermostObject(cleaned)
  if (!json) return { error: 'not_json', issues: ['The reply has no JSON object.'] }
  try {
    return { value: JSON.parse(json) }
  } catch (error) {
    return { error: 'not_json', issues: [`The reply is not valid JSON: ${error.message}`] }
  }
}

const hasExercises = (day) => isPlainObject(day) && Array.isArray(day.exercises) && day.exercises.length > 0

function resolveTrainingDays(trainingDays) {
  if (!Array.isArray(trainingDays)) return []
  // Matched case-insensitively so a lowercase profile value cannot silently switch the check off.
  const wanted = new Set(trainingDays.filter((d) => typeof d === 'string').map((d) => d.trim().toLowerCase()))
  return PROGRAM_DAYS.filter((d) => wanted.has(d.toLowerCase()))
}

/**
 * Turn one raw model reply into a validated program week. Never throws.
 *
 * Repairs only what is harmless and unambiguous: code fences, prose around the object, a single
 * `week1`-style wrapper, and days the model left out (they become rest days, listed in
 * `filledRestDays`). Anything else that breaks a rule is reported, not fixed (no truncating, no
 * "3" to 3), so the caller can ask the model again with `issues`.
 *
 * `options.trainingDays`: day names the lifter trains. A reply that leaves one of them without
 * exercises (including a day filled in as a rest day) is `missing_training_day`. That check runs
 * after schema validation and only on a week that passes it, so a reply with a shape problem (such
 * as lowercase day keys) reports `invalid` first and the empty training day is reported once the
 * shape is right.
 *
 * @param {unknown} text
 * @param {{ trainingDays?: string[] }} [options]
 * @returns {{ ok: true, week: object, filledRestDays: string[] }
 *   | { ok: false, reason: 'empty' | 'not_json' | 'invalid' | 'missing_training_day', issues: string[] }}
 */
export function parseGeneratedWeek(text, options = {}) {
  const extracted = parseJsonObject(text)
  if (extracted.error) return { ok: false, reason: extracted.error, issues: extracted.issues }

  let week = extracted.value
  const keys = Object.keys(week)
  if (keys.length === 1 && WEEK_WRAPPER_KEY_RE.test(keys[0]) && isPlainObject(week[keys[0]])) {
    week = week[keys[0]]
  }

  const filledRestDays = []
  const filled = { ...week }
  for (const day of PROGRAM_DAYS) {
    if (filled[day] === undefined || filled[day] === null) {
      filled[day] = restDay()
      filledRestDays.push(day)
    }
  }

  // The shape comes first: a reply with lowercase day keys has its real Monday filled in as a rest
  // day above, and "Monday has no exercises" would send the model the wrong retry hint.
  const result = weekProgramSchema.safeParse(filled)
  if (!result.success) return { ok: false, reason: 'invalid', issues: issueLines(result.error.issues) }

  const emptyTrainingDays = resolveTrainingDays(options?.trainingDays).filter((d) => !hasExercises(result.data[d]))
  if (emptyTrainingDays.length > 0) {
    return {
      ok: false,
      reason: 'missing_training_day',
      issues: emptyTrainingDays.slice(0, MAX_ISSUES).map((d) => `${d}: has no exercises, but this lifter trains on ${d}`),
    }
  }
  return { ok: true, week: result.data, filledRestDays }
}
