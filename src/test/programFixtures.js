// Shared fixtures for the next-program generator tests (programGeneration.test.js and
// programBuilder.test.js): a lifter with distinctive values, valid weeks, and a scripted model.
import { restDay } from '../lib/programSchema'
import { programBriefSchema } from '../lib/programBrief'
import { programContextSchema } from '../lib/programGeneration'

export const TRAINING_DAYS = ['Monday', 'Wednesday', 'Friday']

const exercise = (name, sets, reps, percentages, note = 'Controlled tempo') => ({
  name,
  sets,
  reps,
  percentages,
  muscleGroups: 'Primary, secondary',
  note,
})

/**
 * A valid week for the lifter above. `step` moves the main-lift percentages up (progression), so
 * two weeks with different steps are not copies of each other; `accessories` are the three
 * non-main exercises.
 */
export function makeWeek(step = 0, { accessories = ['Dumbbell Row', 'Leg Curl', 'Cable Fly'], noteSuffix = '' } = {}) {
  const pct = (base) => [base + step, base + step + 2, base + step + 4]
  const note = `Controlled tempo${noteSuffix}`
  return {
    Monday: { focus: 'Upper Push', exercises: [exercise('Bench Press', 3, '6', pct(70), note), exercise(accessories[0], 3, '10', null)] },
    Tuesday: restDay(),
    Wednesday: { focus: 'Lower Body', exercises: [exercise('Back Squat', 3, '5', pct(72), note), exercise(accessories[1], 3, '12', null)] },
    Thursday: restDay(),
    Friday: { focus: 'Pull', exercises: [exercise('Deadlift', 3, '5', pct(68), note), exercise(accessories[2], 3, '15', null)] },
    Saturday: restDay(),
    Sunday: restDay(),
  }
}

/** What the lifter did last: two weeks whose accessories are not the ones makeWeek uses by default. */
const previousWeek = (step) =>
  makeWeek(step, { accessories: ['Chest Supported Row', 'Bulgarian Split Squat', 'Face Pull'], noteSuffix: ' PREV-ONLY-NOTE' })

export function makeBrief(overrides = {}) {
  return programBriefSchema.parse({
    direction: 'build_on',
    weekCount: 4,
    startWeek: 21,
    notes: 'Left shoulder is cranky on dips; keep sessions under 60 minutes.',
    ...overrides,
  })
}

export function makeContext(overrides = {}) {
  return programContextSchema.parse({
    profileName: 'Zelda Quill',
    goals: ['hypertrophy', 'general_strength'],
    trainingDays: TRAINING_DAYS,
    equipment: ['Barbell', 'Squat Rack', 'Kettlebell 24kg', 'Cable Tower'],
    athletes: [
      { name: 'Zelda Quill', maxes: { 'Bench Press': 187, 'Back Squat': 243 } },
      { name: 'Orrin Vale', maxes: { 'Bench Press': 311, Deadlift: 417 } },
    ],
    previousProgram: { name: 'Autumn Base Block', goal: 'build a base', weeks: [previousWeek(0), previousWeek(4)] },
    trainingHistorySummary: 'Completed 11 of 16 sessions; bench volume is trending up.',
    overloadRecommendations: ['Bench Press: ready to increase by 5 lb', 'Deadlift: stale for 3 weeks'],
    reviewLines: ['11 of 16 sessions done', 'Bench press estimated 1RM +10 lb', 'Friday skipped 3 times: work travel'],
    ...overrides,
  })
}

/** A valid outline for `weekCount` weeks that uses the lifter's training days. */
export function makeOutline(weekCount = 4, overrides = {}) {
  return {
    name: 'Winter Strength Block',
    goal: 'Add 10 lb to the bench and squat',
    split: [
      { day: 'Monday', focus: 'Upper push' },
      { day: 'Wednesday', focus: 'Lower body' },
      { day: 'Friday', focus: 'Pull and hinge' },
    ],
    weeks: Array.from({ length: weekCount }, (_, i) => ({
      theme: `Theme ${i + 1}`,
      loading: `4x6 at ${70 + i * 2} to ${75 + i * 2}%`,
      deload: false,
    })),
    accessories: ['Dumbbell Row', 'Leg Curl', 'Cable Fly'],
    ...overrides,
  }
}

const weekNumberOf = (userPrompt) => Number(/Write week (\d+) of/.exec(userPrompt)?.[1] ?? 0)

/**
 * A model that answers from a script. `script(call)` may return a reply (string, or `{ content,
 * usage }`) or throw; with no script, or when it returns `undefined`, it answers well: a valid outline
 * and a valid week 1..n (step = week number - 1). `call` has `requestType`, `systemPrompt`,
 * `userPrompt`, `weekNumber`, `attempt` (the nth request for that week or outline, from 1),
 * `index` (0-based over the whole run) and `inFlight` (requests running when this one started).
 * `maxInFlight` and `calls` are for assertions. No timers: an await of a resolved promise is all it
 * takes for two requests to overlap.
 */
export function scriptedLlm(script = () => undefined, { weekCount = 4 } = {}) {
  const calls = []
  const attempts = new Map()
  let inFlight = 0
  const llm = async (requestType, systemPrompt, userPrompt) => {
    const weekNumber = requestType === 'program_week' ? weekNumberOf(userPrompt) : 0
    const key = `${requestType}:${weekNumber}`
    attempts.set(key, (attempts.get(key) ?? 0) + 1)
    const call = { requestType, systemPrompt, userPrompt, weekNumber, attempt: attempts.get(key), index: calls.length, inFlight }
    calls.push(call)
    inFlight += 1
    llm.maxInFlight = Math.max(llm.maxInFlight, inFlight)
    try {
      await Promise.resolve()
      const scripted = await script(call)
      if (scripted !== undefined) return typeof scripted === 'string' ? { content: scripted, usage: {} } : scripted
      const content = requestType === 'program_outline' ? JSON.stringify(makeOutline(weekCount)) : JSON.stringify(makeWeek(weekNumber - 1))
      return { content, usage: { prompt_tokens: 1000, completion_tokens: 2000 }, model: 'fake' }
    } finally {
      inFlight -= 1
    }
  }
  llm.calls = calls
  llm.maxInFlight = 0
  return llm
}

/** The error generateWithLlm throws, as the pipeline sees it. */
export const llmError = (fields) => Object.assign(new Error(fields.message ?? 'The AI failed.'), fields)
