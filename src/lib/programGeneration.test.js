import { describe, expect, it } from 'vitest'
import {
  buildOutlinePrompt,
  buildShortOutline,
  buildWeekPrompt,
  OUTLINE_LIMITS,
  outlineSchema,
  parseOutline,
  programContextSchema,
  resolveGoal,
  trackedLifts,
} from './programGeneration'
import { FIELD_LIMITS, restDay, weekProgramSchema } from './programSchema'
import { PROGRAM_DIRECTIONS, programBriefSchema } from './programBrief'
import { validate } from './validation'
import { makeBrief, makeContext, makeOutline, makeWeek, TRAINING_DAYS } from '../test/programFixtures'

const text = ({ systemPrompt, userPrompt }) => `${systemPrompt}\n${userPrompt}`

describe('programBriefSchema', () => {
  const parse = (input) => programBriefSchema.safeParse(input)

  it('fills the defaults and trims the free text', () => {
    const result = parse({ weekCount: 4, notes: '  sore knee  ', goal: '   ' })
    expect(result.success).toBe(true)
    expect(result.data).toEqual({ direction: 'build_on', goal: undefined, weekCount: 4, startWeek: 1, notes: 'sore knee', forceVariety: false })
  })

  it('needs a goal to change focus, and only then', () => {
    expect(parse({ direction: 'change_focus', weekCount: 4 }).success).toBe(false)
    expect(parse({ direction: 'change_focus', weekCount: 4, goal: '   ' }).success).toBe(false)
    expect(parse({ direction: 'change_focus', weekCount: 4, goal: 'Run a 5k' }).success).toBe(true)
    expect(parse({ direction: 'deload_first', weekCount: 4 }).success).toBe(true)
  })

  it.each([
    [{ weekCount: 0 }],
    [{ weekCount: 13 }],
    [{ weekCount: 3.5 }],
    [{ weekCount: '4' }],
    [{ weekCount: 4, startWeek: 0 }],
    [{ weekCount: 4, direction: 'repeat' }],
    [{ weekCount: 4, notes: 'x'.repeat(1001) }],
    [{ weekCount: 4, goal: 'x'.repeat(201) }],
  ])('rejects %j', (input) => {
    expect(validate(programBriefSchema, input).success).toBe(false)
  })

  it('accepts the 1- and 2-week requests for people who are on no program', () => {
    expect(parse({ weekCount: 1 }).success).toBe(true)
    expect(parse({ weekCount: 2 }).success).toBe(true)
  })
})

describe('programContextSchema', () => {
  it('puts training days in week order, fixes their case and drops unknown or repeated names', () => {
    const context = programContextSchema.parse({ trainingDays: ['friday', 'MONDAY', 'Monday', 'Someday', ' wednesday '] })
    expect(context.trainingDays).toEqual(['Monday', 'Wednesday', 'Friday'])
  })

  it('drops blank lines and defaults everything that was left out', () => {
    const context = programContextSchema.parse({ reviewLines: ['  ', ' 11 of 16 sessions done '], equipment: [''] })
    expect(context.reviewLines).toEqual(['11 of 16 sessions done'])
    expect(context.equipment).toEqual([])
    expect(context.previousProgram).toBeNull()
    expect(context.profileName).toBe('Athlete')
  })
})

describe('resolveGoal and trackedLifts', () => {
  it('takes the brief goal, then the last program goal, then the profile goals', () => {
    const context = makeContext()
    expect(resolveGoal(makeBrief({ direction: 'change_focus', goal: 'Run a 5k' }), context)).toBe('Run a 5k')
    expect(resolveGoal(makeBrief(), context)).toBe('build a base')
    expect(resolveGoal(makeBrief(), makeContext({ previousProgram: null }))).toBe('hypertrophy, general_strength')
    expect(resolveGoal(makeBrief(), makeContext({ previousProgram: null, goals: [] }))).toBe('General strength and fitness')
  })

  it('lists each tracked lift once across athletes, by movement, ignoring empty maxes', () => {
    const context = makeContext({
      athletes: [
        { name: 'A', maxes: { 'Bench Press': 185, 'Back Squat': 0, Deadlift: 'heavy' } },
        { name: 'B', maxes: { 'bench press': 300, 'Overhead Press': 100 } },
      ],
    })
    expect(trackedLifts(context)).toEqual(['Bench Press', 'Overhead Press'])
  })
})

// Defect 2 of the old generator: its prompt came from a database template without placeholders for
// the goals, training days, history and recommendations, so they never reached the model while the
// screen showed them to the lifter. Every input is pinned here, for both prompts.
describe('every input reaches the model', () => {
  const context = makeContext()
  const outline = makeOutline(4)
  const prompts = (brief) => ({
    outline: text(buildOutlinePrompt(brief, context)),
    'first week': text(buildWeekPrompt({ brief, context, outline, weekIndex: 0 })),
    'later week': text(buildWeekPrompt({ brief, context, outline, weekIndex: 2, templateWeek: makeWeek(0) })),
  })

  describe.each(PROGRAM_DIRECTIONS)('direction %s', (direction) => {
    const brief = makeBrief({ direction, goal: direction === 'change_focus' ? 'Run a 5k in March' : undefined })

    it.each(Object.entries(prompts(brief)))('%s prompt carries the lifter data', (_name, prompt) => {
      // goals on the profile
      for (const goal of context.goals) expect(prompt).toContain(goal)
      // training days
      for (const day of TRAINING_DAYS) expect(prompt).toContain(day)
      // equipment
      for (const item of context.equipment) expect(prompt).toContain(item)
      // every athlete and every max, with the number
      for (const athlete of context.athletes) {
        expect(prompt).toContain(athlete.name)
        for (const [lift, value] of Object.entries(athlete.maxes)) expect(prompt).toContain(`${lift} ${value}`)
      }
      // notes, review, history, overload recommendations
      expect(prompt).toContain(brief.notes)
      for (const line of context.reviewLines) expect(prompt).toContain(line)
      expect(prompt).toContain(context.trainingHistorySummary)
      for (const line of context.overloadRecommendations) expect(prompt).toContain(line)
      // the previous program's exercises, by name
      for (const name of ['Bench Press', 'Chest Supported Row', 'Bulgarian Split Squat', 'Face Pull', 'Deadlift']) {
        expect(prompt).toContain(name)
      }
      expect(prompt).toContain('Autumn Base Block')
    })

    it('states the direction', () => {
      const marker = { build_on: 'BUILD ON', change_focus: 'CHANGE FOCUS', deload_first: 'DELOAD FIRST' }[direction]
      for (const prompt of Object.values(prompts(brief))) expect(prompt).toContain(marker)
    })
  })

  it('says the new goal for change_focus, and the old one for build_on', () => {
    expect(text(buildOutlinePrompt(makeBrief({ direction: 'change_focus', goal: 'Run a 5k in March' }), context))).toContain('Run a 5k in March')
    expect(text(buildOutlinePrompt(makeBrief(), context))).toContain('build a base')
  })

  it('tells the model when a piece of data is missing instead of leaving a hole', () => {
    const empty = makeContext({
      goals: [],
      trainingDays: [],
      equipment: [],
      athletes: [],
      previousProgram: null,
      trainingHistorySummary: '',
      overloadRecommendations: [],
      reviewLines: [],
    })
    const prompt = text(buildOutlinePrompt(makeBrief({ notes: '' }), empty))
    expect(prompt).toContain('Not set. Choose 3 or 4 training days')
    expect(prompt).toContain('Stay with bodyweight movements')
    expect(prompt).toContain('The lifter has no recorded maxes')
    expect(prompt).toContain('No review available.')
    expect(prompt).toContain('No training history summary available.')
    expect(prompt).toContain('No overload recommendations right now.')
    expect(prompt).toContain('no earlier program on record')
  })

  it('says that a workout group shares one program and that percentages are per lifter', () => {
    expect(text(buildOutlinePrompt(makeBrief(), context))).toContain("each lifter's own max")
    const solo = makeContext({ athletes: [{ name: 'Zelda Quill', maxes: { 'Bench Press': 187 } }] })
    expect(text(buildOutlinePrompt(makeBrief(), solo))).not.toContain('workout group')
  })
})

describe('the outline prompt', () => {
  const context = makeContext()

  it('asks for a compact JSON outline with the exact week count and the lifter\'s days', () => {
    const { systemPrompt, userPrompt } = buildOutlinePrompt(makeBrief({ weekCount: 6 }), context)
    expect(systemPrompt).toContain('exactly 6 entries')
    expect(systemPrompt).toContain(`at most ${OUTLINE_LIMITS.nameChars} characters`)
    expect(systemPrompt).toContain(`at most ${OUTLINE_LIMITS.goalChars} characters`)
    expect(systemPrompt).toContain('exactly one entry per training day')
    expect(userPrompt).toContain('Plan a 6-week program')
    expect(userPrompt).toContain('Training days: Monday, Wednesday, Friday (3 days a week)')
  })

  it('keeps the main lifts that were trained before and says which tracked lifts were not', () => {
    const { userPrompt } = buildOutlinePrompt(makeBrief(), context)
    expect(userPrompt).toContain('Main lifts to keep (tracked and trained in the previous program): Bench Press, Back Squat, Deadlift')
    const noDeadlift = makeContext({
      previousProgram: { name: 'P', goal: '', weeks: [{ Monday: { focus: 'x', exercises: [{ name: 'Bench Press', sets: 3, reps: '5', percentages: [70] }] } }] },
    })
    expect(buildOutlinePrompt(makeBrief(), noDeadlift).userPrompt).toContain('Other tracked lifts (use where they fit the goal): Back Squat, Deadlift')
  })

  it('gives the last week of the previous program as main-lift loading and the rest as names only', () => {
    const { userPrompt } = buildOutlinePrompt(makeBrief(), context)
    // the previous program's last week was step 4: 74/76/78
    expect(userPrompt).toContain('Monday: Bench Press 3x6 at 74/76/78%')
    expect(userPrompt).toContain('Friday: Deadlift 3x5 at 72/74/76%')
    // accessories are listed by name, without their loading
    expect(userPrompt).not.toContain('Face Pull 3x15')
  })

  it('keeps the previous program lean: no stored JSON, no notes', () => {
    const prompt = text(buildOutlinePrompt(makeBrief(), context))
    expect(prompt).not.toContain('PREV-ONLY-NOTE')
    expect(prompt).not.toContain('"exercises":[')
    expect(prompt).not.toContain('Upper Push')
  })

  it('states the variety rule, and strengthens it for "more variety"', () => {
    const normal = text(buildOutlinePrompt(makeBrief(), context))
    const forced = text(buildOutlinePrompt(makeBrief({ forceVariety: true }), context))
    expect(normal).toContain('Variety rule: keep the main lifts, rotate the rest')
    expect(normal).toContain('more than half should be new')
    expect(normal).not.toContain('at least two thirds')
    expect(forced).toContain('at least two thirds of the accessory exercises must be new')
    expect(forced).not.toContain('more than half should be new')
  })

  it('does not talk about variety when there is nothing to vary from', () => {
    const prompt = text(buildOutlinePrompt(makeBrief({ forceVariety: true }), makeContext({ previousProgram: null })))
    expect(prompt).not.toContain('two thirds')
    expect(prompt).toContain('There is no previous program')
  })

  describe('a first program (no previous program)', () => {
    const first = makeContext({ previousProgram: null })
    const outline = makeOutline(4)
    const asked = makeBrief({ goal: undefined })
    const userPrompts = () => [
      buildOutlinePrompt(asked, first).userPrompt,
      buildWeekPrompt({ brief: asked, context: first, outline, weekIndex: 0 }).userPrompt,
      buildWeekPrompt({ brief: asked, context: first, outline, weekIndex: 1, templateWeek: makeWeek() }).userPrompt,
    ]

    it('never tells the model to BUILD ON a program that does not exist', () => {
      for (const prompt of userPrompts()) {
        expect(prompt).not.toContain('BUILD ON')
        expect(prompt).not.toContain('heavier than the previous program ended')
      }
    })

    it('says plainly that this is the first program', () => {
      for (const prompt of userPrompts()) expect(prompt).toContain('FIRST PROGRAM')
    })

    it('does not point at a previous program except to say there is none', () => {
      for (const prompt of userPrompts()) {
        const rest = prompt
          .replace('## PREVIOUS PROGRAM', '')
          .replace('There is no previous program, so pick the best exercises for the goal.', '')
          .replace('None. The lifter has no earlier program on record, so there is nothing to vary from.', '')
        expect(rest).not.toMatch(/previous program/i)
      }
    })

    it('still builds on the previous program when there is one', () => {
      expect(buildOutlinePrompt(makeBrief(), context).userPrompt).toContain('BUILD ON the previous program')
      expect(buildOutlinePrompt(makeBrief(), context).userPrompt).not.toContain('FIRST PROGRAM')
    })

    it('a previous program with no weeks on record still counts as a previous program', () => {
      const named = makeContext({ previousProgram: { name: 'Old Block', goal: 'x', weeks: [] } })
      expect(buildOutlinePrompt(makeBrief(), named).userPrompt).toContain('BUILD ON the previous program')
    })
  })

  it('makes week 1 the deload for deload_first', () => {
    const prompt = text(buildOutlinePrompt(makeBrief({ direction: 'deload_first' }), context))
    expect(prompt).toContain('Week 1 is a deload week')
  })

  it('keeps the owner\'s coaching guidance', () => {
    const { systemPrompt } = buildOutlinePrompt(makeBrief(), context)
    expect(systemPrompt).toContain('Foundation')
    expect(systemPrompt).toContain('Deload or Consolidation')
    expect(systemPrompt).toContain('Do not train the same muscle groups on consecutive days')
  })

  it('ends with the exact problems of the previous reply on a retry, and not otherwise', () => {
    const first = buildOutlinePrompt(makeBrief(), context)
    expect(first.userPrompt).not.toContain('REJECTED')
    const retry = buildOutlinePrompt(makeBrief(), context, { retryIssues: ['weeks: has 3 entries but the program has exactly 4 weeks'] })
    expect(retry.userPrompt.endsWith('Send the outline again, complete and corrected, as JSON only.')).toBe(true)
    expect(retry.userPrompt).toContain('- weeks: has 3 entries but the program has exactly 4 weeks')
  })
})

describe('the week prompt', () => {
  const context = makeContext()
  const brief = makeBrief()
  const outline = makeOutline(4, {
    weeks: [
      { theme: 'Foundation', loading: '4x6 at 70 to 72%', deload: false },
      { theme: 'Build', loading: '4x6 at 72 to 75%', deload: false, notes: 'Swap Cable Fly for Pec Deck' },
      { theme: 'Peak', loading: '5x3 at 80 to 85%', deload: false },
      { theme: 'Recovery', loading: '3x6 at 60%', deload: true },
    ],
  })

  it('asks for one bare week with the seven day keys and the rest day shape the app uses', () => {
    const { systemPrompt, userPrompt } = buildWeekPrompt({ brief, context, outline, weekIndex: 1, templateWeek: makeWeek(0) })
    expect(systemPrompt).toContain('Monday, Tuesday, Wednesday, Thursday, Friday, Saturday, Sunday')
    expect(systemPrompt).toContain(JSON.stringify(restDay()))
    expect(systemPrompt).toContain('no "week1" wrapper')
    expect(userPrompt).toContain('Write week 2 of 4.')
  })

  it('marks this week\'s outline row and carries its theme, loading and notes', () => {
    const { userPrompt } = buildWeekPrompt({ brief, context, outline, weekIndex: 1, templateWeek: makeWeek(0) })
    expect(userPrompt).toContain('>> Week 2: Build; main-lift loading 4x6 at 72 to 75%; Swap Cable Fly for Pec Deck')
    expect(userPrompt).toContain('   Week 1: Foundation')
    expect(userPrompt).toContain('Theme: Build. Main-lift loading: 4x6 at 72 to 75%.')
    expect(userPrompt).toContain('Accessory exercises chosen for the program: Dumbbell Row; Leg Curl; Cable Fly')
  })

  it('calls out a deload week', () => {
    const { userPrompt } = buildWeekPrompt({ brief, context, outline, weekIndex: 3, templateWeek: makeWeek(0) })
    expect(userPrompt).toContain('This is the deload week')
  })

  it('shows the first week as a template in compact form, not as JSON', () => {
    const { userPrompt } = buildWeekPrompt({ brief, context, outline, weekIndex: 1, templateWeek: makeWeek(0) })
    expect(userPrompt).toContain('## WEEK 1, AS WRITTEN (the template)')
    expect(userPrompt).toContain('Monday: Upper Push\n  - Bench Press: 3x6 at 70/72/74% (Primary, secondary) - Controlled tempo')
    expect(userPrompt).toContain('  - Dumbbell Row: 3x10 (Primary, secondary)')
    expect(userPrompt).toContain('Tuesday: rest')
    expect(userPrompt).not.toContain('"exercises"')
    expect(userPrompt).toContain('Do not repeat the template\'s numbers unchanged')
  })

  it('has no template for week 1', () => {
    const { userPrompt } = buildWeekPrompt({ brief, context, outline, weekIndex: 0 })
    expect(userPrompt).toContain('This is the first week of the program')
    expect(userPrompt).not.toContain('AS WRITTEN')
  })

  it('shows a week it must not repeat, once, and does not print the template twice', () => {
    const template = makeWeek(0)
    const copied = makeWeek(3, { accessories: ['Hammer Curl', 'Hack Squat', 'Pull-Up'] })
    const other = buildWeekPrompt({ brief, context, outline, weekIndex: 2, templateWeek: template, avoidCopyOf: copied }).userPrompt
    expect(other).toContain('DO NOT REPEAT A WEEK')
    expect(other).toContain('Hammer Curl')
    const same = buildWeekPrompt({ brief, context, outline, weekIndex: 1, templateWeek: template, avoidCopyOf: template }).userPrompt
    expect(same).toContain('It is the template above.')
    expect(same.split('Dumbbell Row: 3x10').length - 1).toBe(1)
  })

  it('ends with the exact problems of the previous reply on a retry', () => {
    const issues = ['Monday.exercises.0.reps: must be at most 16 characters; put warm-up schemes and cues in note', 'Friday: has no exercises, but this lifter trains on Friday']
    const { userPrompt } = buildWeekPrompt({ brief, context, outline, weekIndex: 1, templateWeek: makeWeek(0), retryIssues: issues })
    expect(userPrompt.endsWith('Send this week again, complete and corrected, as JSON only.')).toBe(true)
    for (const issue of issues) expect(userPrompt).toContain(`- ${issue}`)
    expect(buildWeekPrompt({ brief, context, outline, weekIndex: 1 }).userPrompt).not.toContain('REJECTED')
  })

  it('keeps the owner\'s loading guidance: percentages for lifts with a max, notes for bodyweight', () => {
    const { systemPrompt } = buildWeekPrompt({ brief, context, outline, weekIndex: 0 })
    expect(systemPrompt).toContain('must get a percentages array, never null')
    expect(systemPrompt).toContain('Romanian Deadlift uses the Deadlift 1RM')
    expect(systemPrompt).toContain('per-dumbbell working weights')
  })

  it('asks the model to choose the split when the outline has none (the short path)', () => {
    const short = buildShortOutline(makeBrief({ weekCount: 1 }), context)
    const { userPrompt } = buildWeekPrompt({ brief: makeBrief({ weekCount: 1 }), context, outline: short, weekIndex: 0 })
    expect(userPrompt).toContain('Weekly split: not fixed; choose a sensible focus for each training day')
    expect(userPrompt).toContain('Accessory exercises chosen for the program: not fixed')
  })
})

// The prompt quotes numbers that programSchema.js owns but does not export. If a limit there
// changes, this fails and the prompt is the thing to fix.
describe('the field rules in the prompt match weekProgramSchema', () => {
  const week = (patch) => {
    const base = makeWeek(0)
    base.Monday = { ...base.Monday, ...patch.day }
    if (patch.exercise) base.Monday.exercises = [{ ...base.Monday.exercises[0], ...patch.exercise }, ...base.Monday.exercises.slice(1)]
    return base
  }
  const accepts = (patch) => weekProgramSchema.safeParse(week(patch)).success
  const L = FIELD_LIMITS

  it.each([
    ['reps', 'repsChars', (n) => ({ exercise: { reps: 'r'.repeat(n) } })],
    ['name', 'nameChars', (n) => ({ exercise: { name: 'n'.repeat(n) } })],
    ['muscleGroups', 'muscleGroupsChars', (n) => ({ exercise: { muscleGroups: 'm'.repeat(n) } })],
    ['note', 'noteChars', (n) => ({ exercise: { note: 'n'.repeat(n) } })],
    ['focus', 'focusChars', (n) => ({ day: { focus: 'f'.repeat(n) } })],
    ['exercises per day', 'exercisesPerDay', (n) => ({ day: { exercises: Array.from({ length: n }, (_, i) => ({ name: `E${i}`, sets: 3, reps: '8' })) } })],
    ['sets', 'setsMax', (n) => ({ exercise: { sets: n } })],
    ['highest percentage', 'percentMax', (n) => ({ exercise: { percentages: [n] } })],
  ])('%s: the stated limit passes and one more fails', (_name, limit, build) => {
    expect(accepts(build(L[limit]))).toBe(true)
    expect(accepts(build(L[limit] + 1))).toBe(false)
  })

  it('lowest percentage: the stated minimum passes and one less fails', () => {
    expect(accepts({ exercise: { percentages: [L.percentMin] } })).toBe(true)
    expect(accepts({ exercise: { percentages: [L.percentMin - 1] } })).toBe(false)
  })

  it('quotes every limit in the week prompt', () => {
    const { systemPrompt } = buildWeekPrompt({ brief: makeBrief(), context: makeContext(), outline: makeOutline(4), weekIndex: 0 })
    for (const rule of [
      `at most ${L.repsChars} characters`,
      `at most ${L.nameChars} characters`,
      `at most ${L.muscleGroupsChars} characters`,
      `At most ${L.noteChars} characters`,
      `at most ${L.focusChars} characters`,
      `At most ${L.exercisesPerDay} exercises a day`,
      `from 1 to ${L.setsMax}`,
      `from ${L.percentMin} to ${L.percentMax}`,
    ]) {
      expect(systemPrompt).toContain(rule)
    }
  })
})

describe('parseOutline', () => {
  const options = { weekCount: 4, trainingDays: TRAINING_DAYS, direction: 'build_on' }
  const reply = (outline) => JSON.stringify(outline)

  it('accepts a good outline and returns the validated object', () => {
    const result = parseOutline(reply(makeOutline(4)), options)
    expect(result.ok).toBe(true)
    expect(result.outline.name).toBe('Winter Strength Block')
    expect(result.outline.weeks).toHaveLength(4)
    expect(result.outline.weeks[0]).toEqual({ theme: 'Theme 1', loading: '4x6 at 70 to 75%', deload: false })
  })

  it('strips fences and prose around the object, and fixes the case of day names', () => {
    const outline = makeOutline(4, { split: [{ day: 'monday', focus: 'Push' }, { day: 'WEDNESDAY', focus: 'Legs' }, { day: 'Friday', focus: 'Pull' }] })
    const result = parseOutline(`Here you go:\n\`\`\`json\n${reply(outline)}\n\`\`\`\nEnjoy!`, options)
    expect(result.ok).toBe(true)
    expect(result.outline.split.map((s) => s.day)).toEqual(['Monday', 'Wednesday', 'Friday'])
  })

  it('never throws, whatever it is given', () => {
    for (const input of [undefined, null, 42, {}, [], '', '   ', '{', '}{', 'null', '[1,2]']) {
      expect(() => parseOutline(input, options)).not.toThrow()
      expect(parseOutline(input, options).ok).toBe(false)
    }
  })

  it.each([
    [undefined, 'empty'],
    ['  ', 'empty'],
    ['Sorry, I cannot do that.', 'not_json'],
    ['{"name": "x",', 'not_json'],
  ])('reports %j as %s', (input, reason) => {
    expect(parseOutline(input, options)).toMatchObject({ ok: false, reason })
  })

  it('reports schema problems as invalid, with a line per problem', () => {
    const { name: _name, ...noName } = makeOutline(4)
    const tooLong = makeOutline(4, { name: 'N'.repeat(OUTLINE_LIMITS.nameChars + 1) })
    for (const outline of [noName, tooLong]) {
      const result = parseOutline(reply(outline), options)
      expect(result.ok).toBe(false)
      expect(result.reason).toBe('invalid')
      expect(result.issues[0]).toMatch(/^name:/)
    }
    const badDeload = makeOutline(4, { weeks: makeOutline(4).weeks.map((w) => ({ ...w, deload: 'yes' })) })
    expect(parseOutline(reply(badDeload), options).issues[0]).toMatch(/^weeks\.0\.deload:/)
  })

  it('needs exactly the brief\'s number of weeks', () => {
    for (const count of [3, 5]) {
      const result = parseOutline(reply(makeOutline(count)), options)
      expect(result).toEqual({
        ok: false,
        reason: 'wrong_week_count',
        issues: [`weeks: has ${count} entries but the program has exactly 4 weeks`],
      })
    }
  })

  it('needs the split to use exactly the lifter\'s training days', () => {
    const split = (...days) => days.map((day) => ({ day, focus: 'x' }))
    const missing = parseOutline(reply(makeOutline(4, { split: split('Monday', 'Wednesday') })), options)
    expect(missing).toMatchObject({ ok: false, reason: 'wrong_training_days' })
    expect(missing.issues).toEqual(['split: missing Friday, which the lifter trains on'])

    const extra = parseOutline(reply(makeOutline(4, { split: split('Monday', 'Wednesday', 'Friday', 'Saturday') })), options)
    expect(extra.reason).toBe('wrong_training_days')
    expect(extra.issues).toEqual(['split: Saturday is not a training day; the lifter trains on Monday, Wednesday, Friday'])

    const twice = parseOutline(reply(makeOutline(4, { split: split('Monday', 'Monday', 'Wednesday', 'Friday') })), options)
    expect(twice.issues).toEqual(['split: Monday listed more than once'])
  })

  it('accepts any days when the lifter has none set, but not an empty split', () => {
    const open = { ...options, trainingDays: [] }
    expect(parseOutline(reply(makeOutline(4, { split: [{ day: 'Tuesday', focus: 'Full body' }] })), open).ok).toBe(true)
    expect(parseOutline(reply(makeOutline(4, { split: [] })), open)).toMatchObject({ ok: false, reason: 'wrong_training_days' })
  })

  it('needs week 1 to be the deload for deload_first', () => {
    const deloadFirst = { ...options, direction: 'deload_first' }
    expect(parseOutline(reply(makeOutline(4)), deloadFirst)).toMatchObject({ ok: false, reason: 'invalid' })
    const weeks = makeOutline(4).weeks.map((w, i) => ({ ...w, deload: i === 0 }))
    expect(parseOutline(reply(makeOutline(4, { weeks })), deloadFirst).ok).toBe(true)
  })

  it('does not trust an outline from a resume any more than one from the model', () => {
    expect(outlineSchema.safeParse(makeOutline(13)).success).toBe(false)
  })
})

// The real model named a program "Phase 2 Rebuild & Overload: Weeks 13-16" because the prompt handed
// it the running program week. A lifter only ever sees "Week 2 of 4" or dates, so the name and goal
// are cleaned of week references when the outline is read, whatever the prompt said.
describe('parseOutline: no running week number in the name or goal', () => {
  const options = { weekCount: 4, trainingDays: TRAINING_DAYS, direction: 'build_on' }
  const nameOf = (name) => parseOutline(JSON.stringify(makeOutline(4, { name })), options).outline.name
  const goalOf = (goal, extra = {}) => parseOutline(JSON.stringify(makeOutline(4, { goal })), { ...options, ...extra }).outline.goal

  it.each([
    // the real reply
    ['Phase 2 Rebuild & Overload: Weeks 13-16', 'Phase 2 Rebuild & Overload'],
    ['Strength Block (Weeks 13 to 16)', 'Strength Block'],
    ['Winter Block [Weeks 44–47] Peak', 'Winter Block Peak'],
    ['Weeks 13–16: Rebuild', 'Rebuild'],
    ['Rebuild - Wk 13-16', 'Rebuild'],
    ['Hypertrophy Block, Weeks 13, 14, 15 & 16', 'Hypertrophy Block'],
    ['Rebuild in Weeks 13 through 16', 'Rebuild'],
    ['Week 45 plan', 'Plan'],
    ['Strength Week 45 Focus', 'Strength Focus'],
    ['week 9-12 Power Block', 'Power Block'],
  ])('cleans %j to %j', (raw, expected) => {
    expect(nameOf(raw)).toBe(expected)
  })

  // Numbers that are not week references are a name, not a leak: a duration ("8-Week Base"), a
  // phase, a rep scheme. Only "week"/"weeks"/"wk" followed by a number is removed.
  it.each(['5x5 Strength', 'Phase 2 Rebuild', '8-Week Base', '4 Week Strength Block', 'Week of Rebuilding', 'Summer 2027 Cut', 'Weekend Warrior 3'])(
    'leaves %j alone',
    (name) => {
      expect(nameOf(name)).toBe(name)
    },
  )

  it('never leaves an empty name: a name that is only a week reference becomes "4-week program"', () => {
    for (const raw of ['Weeks 13-16', 'Week 45', '(Weeks 13 to 16)', 'Wk 13 - 16:']) expect(nameOf(raw)).toBe('4-week program')
  })

  it('still rejects a name that was empty to begin with, so the model is asked again', () => {
    const result = parseOutline(JSON.stringify(makeOutline(4, { name: '   ' })), options)
    expect(result).toMatchObject({ ok: false, reason: 'invalid' })
    expect(result.issues[0]).toMatch(/^name:/)
  })

  it('cleans the goal the same way, and tidies the sentence around the reference', () => {
    expect(goalOf('Rebuild strength over Weeks 13-16 after the layoff.')).toBe('Rebuild strength after the layoff.')
    expect(goalOf('Build strength (weeks 13-16).')).toBe('Build strength.')
    expect(goalOf('Add 10 lb to the bench')).toBe('Add 10 lb to the bench')
  })

  it('gives a goal that was only a week reference the goal the brief asked for', () => {
    expect(goalOf('Weeks 13-16', { fallbackGoal: 'Run a 5k in March' })).toBe('Run a 5k in March')
    expect(goalOf('Weeks 13-16')).toBe('General strength and fitness')
  })

  it('cleans a name cut at the limit by the reference, not rejects it for its length', () => {
    const long = `${'Strength '.repeat(8).trim()} Weeks 13-16`
    expect(long.length).toBeGreaterThan(OUTLINE_LIMITS.nameChars)
    expect(parseOutline(JSON.stringify(makeOutline(4, { name: long })), options).ok).toBe(true)
  })

  it('does not touch a name that is not text, so the schema still reports it', () => {
    expect(parseOutline(JSON.stringify(makeOutline(4, { name: 45 })), options)).toMatchObject({ ok: false, reason: 'invalid' })
  })
})

describe('the prompts do not hand the model the running program week', () => {
  const context = makeContext()
  const outline = makeOutline(4)
  const brief = makeBrief({ startWeek: 44 })
  const prompts = {
    outline: text(buildOutlinePrompt(brief, context)),
    'first week': text(buildWeekPrompt({ brief, context, outline, weekIndex: 0 })),
    'later week': text(buildWeekPrompt({ brief, context, outline, weekIndex: 2, templateWeek: makeWeek(0) })),
  }

  it.each(Object.entries(prompts))('%s prompt carries neither the start week nor a running week number', (_name, prompt) => {
    expect(prompt).not.toMatch(/program week \d/i)
    expect(prompt).not.toContain('starting at')
    for (const running of ['44', '45', '46', '47']) expect(prompt).not.toMatch(new RegExp(`\\bweeks? ${running}\\b`, 'i'))
  })

  it('still numbers the weeks of the new program from 1, which the week request needs', () => {
    expect(prompts['later week']).toContain('Write week 3 of 4.')
  })

  it('tells the outline request that the name and goal carry no week numbers or dates', () => {
    const system = buildOutlinePrompt(brief, context).systemPrompt
    expect(system).toMatch(/name and the goal must not contain week numbers or dates/)
  })

  it('tells the model that week numbers in the recent-training summary are not for the new program', () => {
    expect(prompts.outline).toMatch(/internal counter/)
  })
})

describe('buildShortOutline', () => {
  it('makes a valid outline without a model, for one week and for two', () => {
    for (const weekCount of [1, 2]) {
      const outline = buildShortOutline(makeBrief({ weekCount, startWeek: 30 }), makeContext())
      expect(outlineSchema.safeParse(outline).success).toBe(true)
      expect(outline.weeks).toHaveLength(weekCount)
      expect(outline.goal).toBe('build a base')
    }
  })

  // The app never shows a running week number to a lifter, and a program name is shown as it is.
  it('names a short plan without a running week number', () => {
    for (const startWeek of [1, 30, 45]) {
      expect(buildShortOutline(makeBrief({ weekCount: 1, startWeek }), makeContext()).name).toBe('One-week plan')
      expect(buildShortOutline(makeBrief({ weekCount: 2, startWeek }), makeContext()).name).toBe('Two-week plan')
    }
  })

  it('makes week 1 a deload for deload_first and only week 1', () => {
    const outline = buildShortOutline(makeBrief({ weekCount: 2, direction: 'deload_first' }), makeContext())
    expect(outline.weeks.map((w) => w.deload)).toEqual([true, false])
  })
})
