import { describe, expect, it } from 'vitest'
import { programBriefSchema } from './programBrief'
import { programContextSchema } from './programGeneration'
import { generateProgram } from './programBuilder'
import { isLateInWeek } from './programContinuity'
import { restDay } from './programSchema'
import {
  announcedProgramName,
  buildGenerationContext,
  changeBrief,
  defaultBriefFor,
  describeBriefProblems,
  describeCoachInputs,
  describeConfirmation,
  describeFailure,
  describePreviewWeeks,
  describeProgramDates,
  describeProgress,
  describeScrollEdges,
  describeStartChoice,
  describeTargetRange,
  describeWeekForPreview,
  followPreviousProgram,
  landingAfterSave,
  normalizeInsights,
  notesLimit,
  openingStartWeek,
  resolvePreviousProgram,
  describeFollows,
  resolveTrainingDays,
  resumeFrom,
  savedMessage,
  scrollLeftByPage,
  scrollLeftToReveal,
  setupTitle,
  STRIP_FADE_PX,
  weekHasTraining,
  weeksByNumber,
  withRedoneWeek,
} from './programBuilderFlow'
import { llmError, makeBrief, makeContext, makeWeek, scriptedLlm } from '../test/programFixtures'

// Program week 1 is Mon Oct 5 2026, so week 9 is Mon Nov 30 and a 4-week program from it ends Sun Dec 27.
const START = '2026-10-05'
const cycle = (overrides = {}) => ({
  id: 'c1', gymId: 'g1', name: 'Strength Base', goal: 'Bigger squat', startWeek: 5, weekCount: 4,
  source: 'app', createdBy: null, createdAt: null, reviewedAt: null, ...overrides,
})
const trained = (step = 0) => makeWeek(step)
const rest = () => Object.fromEntries(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map((d) => [d, restDay()]))

describe('resolvePreviousProgram', () => {
  const workoutProgram = { 1: trained(0), 2: trained(1), 5: trained(2), 6: trained(3), 7: trained(4), 8: trained(5) }

  it('takes the weeks of the cycle it is given, from memory, with the real length of the program', () => {
    const previous = resolvePreviousProgram({ cycle: cycle(), cycles: [], workoutProgram, startWeek: 9 })
    expect(previous).toMatchObject({ name: 'Strength Base', goal: 'Bigger squat', weekCount: 4, cycleId: 'c1' })
    expect(previous.weeks).toEqual([workoutProgram[5], workoutProgram[6], workoutProgram[7], workoutProgram[8]])
  })

  it('keeps the program\'s length even when some of its weeks are not in memory', () => {
    const previous = resolvePreviousProgram({ cycle: cycle(), cycles: [], workoutProgram: { 5: trained() }, startWeek: 9 })
    expect(previous.weeks).toHaveLength(1)
    expect(previous.weekCount).toBe(4)
  })

  it('otherwise takes the most recent cycle that ended before the start week', () => {
    const cycles = [cycle({ id: 'a', name: 'Older', startWeek: 1, weekCount: 2 }), cycle({ id: 'b', name: 'Newest', startWeek: 5, weekCount: 4 }), cycle({ id: 'c', name: 'Later', startWeek: 9, weekCount: 4 })]
    expect(resolvePreviousProgram({ cycles, workoutProgram, startWeek: 9 }).name).toBe('Newest')
    expect(resolvePreviousProgram({ cycles, workoutProgram, startWeek: 5 }).name).toBe('Older')
  })

  it('does not take a cycle that is still running at the start week when none of its weeks were trained yet', () => {
    const previous = resolvePreviousProgram({ cycles: [cycle({ startWeek: 5, weekCount: 6 })], workoutProgram: {}, startWeek: 9 })
    expect(previous).toBeNull()
  })

  it('a start week inside a running program gives that program\'s name, goal and id, and its real length', () => {
    const running = cycle({ id: 'run', name: 'Strength Block', goal: 'Bigger squat', startWeek: 5, weekCount: 6 })
    const previous = resolvePreviousProgram({ cycles: [running], workoutProgram, startWeek: 8 })
    expect(previous).toMatchObject({ name: 'Strength Block', goal: 'Bigger squat', cycleId: 'run', weekCount: 6, range: null })
    expect(previous.weeks).toEqual([workoutProgram[5], workoutProgram[6], workoutProgram[7]])
    expect(describeFollows(previous)).toEqual({ name: 'Strength Block', goal: 'Bigger squat' })
  })

  it('otherwise takes the last 4 planned weeks before the start week under a neutral name', () => {
    const previous = resolvePreviousProgram({ cycles: [], workoutProgram, startWeek: 9 })
    expect(previous).toMatchObject({ name: 'Your recent training', goal: '', weekCount: 4, cycleId: null })
    expect(previous.weeks).toEqual([workoutProgram[5], workoutProgram[6], workoutProgram[7], workoutProgram[8]])
    expect(resolvePreviousProgram({ cycles: [], workoutProgram, startWeek: 3 }).weeks).toEqual([workoutProgram[1], workoutProgram[2]])
  })

  it('does not count a week with only rest days as planned', () => {
    expect(resolvePreviousProgram({ cycles: [], workoutProgram: { 1: rest(), 2: rest() }, startWeek: 9 })).toBeNull()
  })

  it('is null for a first program', () => {
    expect(resolvePreviousProgram({ cycles: [], workoutProgram: {}, startWeek: 1 })).toBeNull()
    expect(resolvePreviousProgram({ cycles: undefined, workoutProgram: undefined, startWeek: 4 })).toBeNull()
  })

  it('ignores garbage in the cycle list', () => {
    expect(resolvePreviousProgram({ cycles: [null, { startWeek: 'x' }, 7], workoutProgram: {}, startWeek: 9 })).toBeNull()
  })
})

// A lifter whose agent wrote every week on its own trained the last weeks in no program. Those weeks are
// what they did most recently, so they are "the previous program", not the program that ended before them.
describe('resolvePreviousProgram: weeks in no program after the last program', () => {
  const range = (first, last) => Array.from({ length: last - first + 1 }, (_, index) => first + index)
  const ended = cycle({ id: 'old', name: 'Old Block', goal: 'Base', startWeek: 1, weekCount: 4 })
  const label = (previous) => (previous ? { name: previous.name, cycleId: previous.cycleId, weekNumbers: previous.weeks.map((week) => week.__week) } : null)
  // makeWeek has no week number, so tag each one to read back which weeks were picked.
  const tagged = (numbers, make = trained) => Object.fromEntries(numbers.map((week) => [week, { ...make(week), __week: week }]))

  it.each([
    {
      name: 'a program only: that program',
      cycles: [ended], planned: range(1, 4), startWeek: 5,
      expected: { name: 'Old Block', cycleId: 'old', weekNumbers: [1, 2, 3, 4] },
    },
    {
      name: 'a program, then 8 weeks in none: the last 4 of those weeks, under the neutral name',
      cycles: [ended], planned: range(1, 12), startWeek: 13,
      expected: { name: 'Your recent training', cycleId: null, weekNumbers: [9, 10, 11, 12] },
    },
    {
      name: 'weeks in none, then a program: the program',
      cycles: [cycle({ id: 'new', name: 'New Block', startWeek: 5, weekCount: 4 })], planned: range(1, 8), startWeek: 9,
      expected: { name: 'New Block', cycleId: 'new', weekNumbers: [5, 6, 7, 8] },
    },
    {
      name: 'a week with no training between is skipped, and the weeks after the program still win',
      cycles: [ended], planned: [1, 2, 3, 4, 6, 8], restWeeks: [5, 7], startWeek: 9,
      expected: { name: 'Your recent training', cycleId: null, weekNumbers: [6, 8] },
    },
    {
      name: 'only weeks with no training after the program: the program',
      cycles: [ended], planned: [1, 2, 3, 4], restWeeks: [5, 6, 7], startWeek: 8,
      expected: { name: 'Old Block', cycleId: 'old', weekNumbers: [1, 2, 3, 4] },
    },
    {
      name: 'a week at or after the start week never counts',
      cycles: [ended], planned: range(1, 12), startWeek: 7,
      expected: { name: 'Your recent training', cycleId: null, weekNumbers: [5, 6] },
    },
    {
      name: 'the start week right after the program: no week between, so the program',
      cycles: [ended], planned: range(1, 12), startWeek: 5,
      expected: { name: 'Old Block', cycleId: 'old', weekNumbers: [1, 2, 3, 4] },
    },
    {
      name: 'a first program (nothing planned before the start week): none',
      cycles: [], planned: range(3, 6), startWeek: 3,
      expected: null,
    },
    {
      name: 'a start week inside a running program: that program, with only its weeks before the start week',
      cycles: [cycle({ id: 'run', startWeek: 5, weekCount: 6 })], planned: range(1, 12), startWeek: 9,
      expected: { name: 'Strength Base', cycleId: 'run', weekNumbers: [5, 6, 7, 8] },
    },
    {
      name: 'a running program after an ended one: the running one, not the weeks of either',
      cycles: [ended, cycle({ id: 'run', startWeek: 7, weekCount: 6 })], planned: range(1, 10), startWeek: 9,
      expected: { name: 'Strength Base', cycleId: 'run', weekNumbers: [7, 8] },
    },
    {
      name: 'a running program with no trained week before the start week: the usual rules (weeks in no program)',
      cycles: [cycle({ id: 'run', startWeek: 5, weekCount: 6 })], planned: [1, 2, 3, 4, 9], restWeeks: [5, 6, 7, 8], startWeek: 9,
      expected: { name: 'Your recent training', cycleId: null, weekNumbers: [1, 2, 3, 4] },
    },
    {
      name: 'a start week on the first week of a program is not inside it: the usual rules',
      cycles: [cycle({ id: 'run', startWeek: 9, weekCount: 4 })], planned: range(5, 12), startWeek: 9,
      expected: { name: 'Your recent training', cycleId: null, weekNumbers: [5, 6, 7, 8] },
    },
  ])('$name', ({ cycles, planned, restWeeks = [], startWeek, expected }) => {
    const workoutProgram = { ...tagged(planned), ...tagged(restWeeks, rest) }
    expect(label(resolvePreviousProgram({ cycles, workoutProgram, startWeek }))).toEqual(expected)
  })

  it('still lets a program the caller names win over weeks in no program', () => {
    const named = cycle({ id: 'named', name: 'Named Block', startWeek: 1, weekCount: 4 })
    const workoutProgram = tagged(range(1, 12))
    expect(label(resolvePreviousProgram({ cycle: named, cycles: [named], workoutProgram, startWeek: 13 }))).toEqual({
      name: 'Named Block', cycleId: 'named', weekNumbers: [1, 2, 3, 4],
    })
  })

  // The builder reads a review for exactly the weeks that were handed to the model.
  it('says which run of weeks the neutral previous program covers, and none for a program', () => {
    const neutral = resolvePreviousProgram({ cycles: [ended], workoutProgram: tagged(range(1, 12)), startWeek: 13 })
    expect(neutral.range).toEqual({ startWeek: 9, weekCount: 4 })
    // weeks 6 and 8 are the only planned ones: the span between them is the range read
    const gap = resolvePreviousProgram({ cycles: [ended], workoutProgram: { ...tagged([1, 2, 3, 4, 6, 8]), ...tagged([5, 7], rest) }, startWeek: 9 })
    expect(gap.range).toEqual({ startWeek: 6, weekCount: 3 })
    expect(resolvePreviousProgram({ cycles: [ended], workoutProgram: tagged(range(1, 4)), startWeek: 5 }).range).toBeNull()
    expect(resolvePreviousProgram({ cycle: ended, cycles: [ended], workoutProgram: tagged(range(1, 12)), startWeek: 13 }).range).toBeNull()
  })

  it('never reaches back past the program into the weeks before it', () => {
    const workoutProgram = tagged(range(1, 14))
    const previous = resolvePreviousProgram({ cycles: [cycle({ id: 'mid', startWeek: 5, weekCount: 4 })], workoutProgram, startWeek: 11 })
    expect(label(previous).weekNumbers).toEqual([9, 10])
  })
})

describe('training days', () => {
  const previousProgram = { weeks: [trained()] }

  it('come from the profile, and from the days the previous program trained on when the profile has none', () => {
    expect(resolveTrainingDays({ profile: { workout_days: ['Tuesday', 'Thursday'] }, previousProgram })).toEqual({ days: ['Tuesday', 'Thursday'], source: 'profile' })
    expect(resolveTrainingDays({ profile: { workout_days: [] }, previousProgram })).toEqual({ days: ['Monday', 'Wednesday', 'Friday'], source: 'previous_program' })
    expect(resolveTrainingDays({ profile: {}, previousProgram: null })).toEqual({ days: [], source: 'none' })
  })

  it('are none when neither says', () => {
    expect(resolveTrainingDays({ profile: { workout_days: null }, previousProgram: { weeks: [rest()] } }).source).toBe('none')
  })
})

describe('buildGenerationContext', () => {
  const profile = { id: 'u1', name: 'Zelda', fitness_goals: ['strength', 'fat_burn'], workout_days: ['Monday', 'Thursday'] }
  const profiles = {
    u1: { ...profile, maxes: { 'Bench Press': 187 } },
    u2: { id: 'u2', name: 'Orrin', maxes: { Deadlift: 417 } },
    u3: { id: 'u3', name: '  ', maxes: { Squat: 1 } },
  }
  const insights = {
    history: { summary: 'Completed 11 of 16 sessions.' },
    overload: { recommendations: [{ message: 'Bench Press: ready to increase by 5 lb' }, { message: '' }, { type: 'x' }] },
  }
  const input = (overrides = {}) => ({
    profile, profiles, equipment: ['Barbell', 'Rack'], previousProgram: { name: 'Prev', goal: 'g', weeks: [trained()], weekCount: 4, cycleId: 'c1' },
    insights, reviewLines: ['11 of 16 done'], ...overrides,
  })

  it('makes exactly what programContextSchema takes, with every group member as an athlete', () => {
    const context = buildGenerationContext(input())
    const parsed = programContextSchema.parse(context)
    expect(parsed.profileName).toBe('Zelda')
    expect(parsed.goals).toEqual(['Strength', 'Fat burn'])
    expect(parsed.trainingDays).toEqual(['Monday', 'Thursday'])
    expect(parsed.equipment).toEqual(['Barbell', 'Rack'])
    expect(parsed.athletes.map((a) => a.name)).toEqual(['Zelda', 'Orrin']) // the nameless one is dropped
    expect(parsed.athletes[1].maxes).toEqual({ Deadlift: 417 })
    expect(parsed.trainingHistorySummary).toBe('Completed 11 of 16 sessions.')
    expect(parsed.overloadRecommendations).toEqual(['Bench Press: ready to increase by 5 lb'])
    expect(parsed.reviewLines).toEqual(['11 of 16 done'])
    expect(parsed.previousProgram).toEqual({ name: 'Prev', goal: 'g', weeks: [trained()] })
  })

  it('falls back to the previous program\'s days when the profile has none', () => {
    const context = buildGenerationContext(input({ profile: { ...profile, workout_days: [] } }))
    expect(context.trainingDays).toEqual(['Monday', 'Wednesday', 'Friday'])
  })

  it('works for a first program with no history, no review and only the lifter themselves', () => {
    const context = buildGenerationContext({ profile, profiles: {}, equipment: undefined, previousProgram: null, insights: null, reviewLines: undefined })
    const parsed = programContextSchema.parse(context)
    expect(parsed.previousProgram).toBeNull()
    expect(parsed.athletes.map((a) => a.name)).toEqual(['Zelda'])
    expect(parsed.trainingHistorySummary).toBe('')
    expect(parsed.reviewLines).toEqual([])
    expect(parsed.equipment).toEqual([])
  })

  it('reads a failed insights read as no history', () => {
    expect(normalizeInsights(null)).toEqual({ summary: '', recommendations: [] })
    expect(normalizeInsights({ history: {}, overload: { recommendations: 'nope' } })).toEqual({ summary: '', recommendations: [] })
  })
})

describe('describeCoachInputs', () => {
  const context = buildGenerationContext({
    profile: { name: 'Z', fitness_goals: ['strength'], workout_days: ['Monday', 'Friday'] },
    profiles: { a: { name: 'Z', maxes: { Squat: 300, Bench: 200 } }, b: { name: 'O', maxes: { Squat: 400 } } },
    equipment: ['Barbell', 'Rack', 'Bench'],
    previousProgram: null,
    insights: { history: { summary: 's' }, overload: { recommendations: [{ message: 'a' }, { message: 'b' }] } },
    reviewLines: ['a', 'b', 'c'],
  })
  const byKey = (list) => Object.fromEntries(list.map((item) => [item.key, item]))

  it('lists what goes to the model, one line each', () => {
    const items = byKey(describeCoachInputs({ context, trainingDaysSource: 'profile', insightsStatus: 'ready' }))
    expect(items.goals).toMatchObject({ value: 'Strength', missing: false })
    expect(items.days).toMatchObject({ value: 'Mon, Fri', missing: false })
    expect(items.equipment.value).toBe('3 items')
    expect(items.maxes.value).toBe('2 lifts, for 2 lifters')
    expect(items.review.value).toBe('3 lines')
    expect(items.history.value).toBe('Summary of your last 4 weeks')
    expect(items.overload.value).toBe('2 recommendations')
  })

  it('flags goals and training days when they are missing, and says where days came from', () => {
    const bare = buildGenerationContext({ profile: { name: 'Z' }, profiles: {}, equipment: [], previousProgram: null, insights: null, reviewLines: [] })
    const items = byKey(describeCoachInputs({ context: bare, trainingDaysSource: 'none', insightsStatus: 'failed' }))
    expect(items.goals).toMatchObject({ value: 'Not set', missing: true })
    expect(items.days).toMatchObject({ value: 'Not set', missing: true })
    expect(items.equipment.value).toBe('None listed')
    expect(items.maxes.value).toBe('None recorded')
    expect(items.review.value).toMatch(/not opened from a review/);
    expect(items.history.value).toMatch(/without it/)

    // the review of the program that ended is read when the builder opens
    const reading = byKey(describeCoachInputs({ context: bare, trainingDaysSource: 'none', insightsStatus: 'ready', reviewStatus: 'loading' }))
    expect(reading.review.value).toBe('Reading your last program...')
    const unread = byKey(describeCoachInputs({ context: bare, trainingDaysSource: 'none', insightsStatus: 'ready', reviewStatus: 'failed' }))
    expect(unread.review.value).toMatch(/without it/)

    const derived = byKey(describeCoachInputs({ context, trainingDaysSource: 'previous_program', insightsStatus: 'loading' }))
    expect(derived.days.value).toBe('Mon, Fri (from your last program)')
    expect(derived.history.value).toMatch(/Reading/)
  })

  // The builder read the weeks the lifter trained in no program, so it says so instead of "last program".
  it('names the weeks it reviewed when the review is of recent weeks, not of a program', () => {
    const bare = buildGenerationContext({ profile: { name: 'Z' }, profiles: {}, equipment: [], previousProgram: null, insights: null, reviewLines: [] })
    const withLines = { ...bare, reviewLines: ['a', 'b', 'c', 'd'] }
    const range = { startWeek: 9, weekCount: 4 }
    const ready = byKey(describeCoachInputs({ context: withLines, trainingDaysSource: 'none', insightsStatus: 'ready', reviewStatus: 'ready', reviewRange: range }))
    expect(ready.review).toMatchObject({ label: 'Review of your last 4 weeks', value: '4 lines' })
    const reading = byKey(describeCoachInputs({ context: bare, trainingDaysSource: 'none', insightsStatus: 'ready', reviewStatus: 'loading', reviewRange: range }))
    expect(reading.review.value).toBe('Reading your last 4 weeks...')
    const unread = byKey(describeCoachInputs({ context: bare, trainingDaysSource: 'none', insightsStatus: 'ready', reviewStatus: 'failed', reviewRange: range }))
    expect(unread.review).toMatchObject({ label: 'Review of your last 4 weeks', value: 'Could not be read, so the program is written without it' })
    const one = byKey(describeCoachInputs({ context: withLines, trainingDaysSource: 'none', insightsStatus: 'ready', reviewStatus: 'ready', reviewRange: { startWeek: 9, weekCount: 1 } }))
    expect(one.review.label).toBe('Review of your last week')
    // a review of a program keeps its old words
    expect(byKey(describeCoachInputs({ context: withLines, trainingDaysSource: 'none', insightsStatus: 'ready', reviewStatus: 'ready' })).review.label).toBe('Review of your last program')
  })
})

describe('defaultBriefFor', () => {
  const previous = (weekCount, goal = 'Bigger squat') => ({ name: 'P', goal, weeks: [], weekCount })

  it('is as long as the previous program and builds on it, with its goal filled in', () => {
    expect(defaultBriefFor({ entry: { startWeek: 9 }, previousProgram: previous(6) })).toEqual({
      direction: 'build_on', goal: 'Bigger squat', weekCount: 6, startWeek: 9, notes: '', forceVariety: false,
    })
  })

  it('clamps to a real program, 3 to 12 weeks', () => {
    expect(defaultBriefFor({ entry: { startWeek: 9 }, previousProgram: previous(1) }).weekCount).toBe(3)
    expect(defaultBriefFor({ entry: { startWeek: 9 }, previousProgram: previous(2) }).weekCount).toBe(3)
    expect(defaultBriefFor({ entry: { startWeek: 9 }, previousProgram: previous(40) }).weekCount).toBe(12)
  })

  it('is 4 weeks for a first program', () => {
    expect(defaultBriefFor({ entry: { startWeek: 1 }, previousProgram: null })).toMatchObject({ weekCount: 4, goal: '' })
  })

  it('is a short request when the entry asks for one, and keeps the notes it came with', () => {
    expect(defaultBriefFor({ entry: { startWeek: 9, weekCount: 1, notes: 'sore knee' }, previousProgram: previous(6) })).toMatchObject({ weekCount: 1, notes: 'sore knee' })
    expect(defaultBriefFor({ entry: { startWeek: 9, weekCount: 2 }, previousProgram: null }).weekCount).toBe(2)
  })

  it('produces a request the brief schema accepts', () => {
    expect(programBriefSchema.safeParse(defaultBriefFor({ entry: { startWeek: 9 }, previousProgram: previous(4) })).success).toBe(true)
    expect(programBriefSchema.safeParse(defaultBriefFor({ entry: { startWeek: 1, weekCount: 1 }, previousProgram: null })).success).toBe(true)
  })
})

describe('changeBrief', () => {
  const previous = { goal: 'Bigger squat', weekCount: 4 }
  const brief = { direction: 'change_focus', goal: 'Run a 5k', weekCount: 4, startWeek: 9, notes: '', forceVariety: true }

  it('applies the change and clamps the length to 1..12', () => {
    expect(changeBrief(brief, { weekCount: 40 }, previous).weekCount).toBe(12)
    expect(changeBrief(brief, { weekCount: 0 }, previous).weekCount).toBe(1)
    expect(changeBrief(brief, { notes: 'x' }, previous).notes).toBe('x')
  })

  it('drops back to build_on with the old goal when the request becomes short', () => {
    const short = changeBrief(brief, { weekCount: 2 }, previous)
    expect(short).toMatchObject({ direction: 'build_on', goal: 'Bigger squat', weekCount: 2 })
  })

  it('clears the more-variety flag on any change that is not itself the flag', () => {
    expect(changeBrief(brief, { notes: 'x' }, previous).forceVariety).toBe(false)
    expect(changeBrief(brief, { forceVariety: true }, previous).forceVariety).toBe(true)
  })
})

describe('describeBriefProblems', () => {
  const previous = { goal: 'Bigger squat' }
  const brief = (patch) => ({ direction: 'change_focus', goal: '', weekCount: 4, startWeek: 9, notes: '', forceVariety: false, ...patch })

  it('needs a goal to change focus, and a different one than the last program\'s', () => {
    expect(describeBriefProblems(brief({}), previous).goal).toMatch(/what the new program is for/)
    expect(describeBriefProblems(brief({ goal: '  bigger SQUAT ' }), previous).goal).toMatch(/same goal/)
    expect(describeBriefProblems(brief({ goal: 'Run a 5k' }), previous)).toEqual({})
  })

  it('asks for no goal when the lifter builds on the program or has none yet', () => {
    expect(describeBriefProblems(brief({ direction: 'build_on' }), previous)).toEqual({})
    expect(describeBriefProblems(brief({ direction: 'change_focus', goal: 'Anything' }), null)).toEqual({})
  })

  it('limits the notes to what aiNotesSchema allows', () => {
    expect(notesLimit()).toBe(1000)
    expect(describeBriefProblems(brief({ direction: 'build_on', notes: 'n'.repeat(1000) }), previous)).toEqual({})
    expect(describeBriefProblems(brief({ direction: 'build_on', notes: 'n'.repeat(1001) }), previous).notes).toMatch(/1000/)
  })

  it('says how long the goal may be', () => {
    expect(describeBriefProblems(brief({ goal: 'g'.repeat(201) }), previous).goal).toMatch(/200/)
  })
})

describe('titles and dates', () => {
  it('names the screen by the length asked for', () => {
    expect(setupTitle({ weekCount: 1 })).toBe('Plan next week')
    expect(setupTitle({ weekCount: 2 })).toBe('Plan the next 2 weeks')
    // With a start choice, a one-week title follows the selected week.
    const choice = describeStartChoice({ entry: { startWeek: 8, weekCount: 1 }, actualCurrentWeek: 8, todayDayName: 'Monday', workoutProgram: {}, programStartDate: START })
    expect(setupTitle({ weekCount: 1, startWeek: 8 }, choice)).toBe('Plan this week')
    expect(setupTitle({ weekCount: 1, startWeek: 9 }, choice)).toBe('Plan next week')
    expect(setupTitle({ weekCount: 1, startWeek: 9 }, null)).toBe('Plan next week')
    expect(setupTitle({ weekCount: 3 })).toBe('Plan your next program')
    expect(setupTitle({ weekCount: 12 })).toBe('Plan your next program')
    expect(setupTitle({ weekCount: 4 }, null, true)).toBe('Plan your first program')
    expect(setupTitle({ weekCount: 12 }, null, true)).toBe('Plan your first program')
    expect(setupTitle({ weekCount: 1, startWeek: 9 }, null, true)).toBe('Plan next week')
  })

  it('writes the dates a program covers, first Monday to last Sunday', () => {
    expect(describeProgramDates({ programStartDate: START, startWeek: 9, weekCount: 4 })).toBe('Nov 30 to Dec 27')
    expect(describeProgramDates({ programStartDate: START, startWeek: 9, weekCount: 1 })).toBe('Nov 30 to Dec 6')
  })

  it('writes nothing it cannot work out', () => {
    expect(describeProgramDates({ programStartDate: '', startWeek: 9, weekCount: 4 })).toBe('')
    expect(describeProgramDates({ programStartDate: 'nope', startWeek: 9, weekCount: 4 })).toBe('')
    expect(describeProgramDates({ programStartDate: START, startWeek: 0, weekCount: 4 })).toBe('')
  })
})

describe('followPreviousProgram', () => {
  const strength = { name: 'Strength Block', goal: 'Bigger squat', cycleId: 'run' }
  const base = { name: 'Old Block', goal: 'Base', cycleId: 'old' }
  const brief = (overrides = {}) => ({ direction: 'build_on', goal: 'Bigger squat', weekCount: 6, startWeek: 12, notes: 'knee', forceVariety: false, ...overrides })

  it('takes the goal of the new previous program, and keeps everything else of the request', () => {
    expect(followPreviousProgram(brief(), { before: strength, after: base })).toEqual(brief({ goal: 'Base' }))
    expect(followPreviousProgram(brief({ direction: 'deload_first' }), { before: strength, after: base })).toMatchObject({ direction: 'deload_first', goal: 'Base', weekCount: 6, notes: 'knee' })
  })

  it('takes the goal of a program that has none as no goal, so the profile\'s goals are used as before', () => {
    expect(followPreviousProgram(brief(), { before: strength, after: { name: 'Your recent training', goal: '', cycleId: null } }).goal).toBe('')
  })

  it('keeps a goal the lifter wrote under change focus, and follows one they did not touch', () => {
    expect(followPreviousProgram(brief({ direction: 'change_focus', goal: 'Run a 5k' }), { before: strength, after: base }).goal).toBe('Run a 5k')
    expect(followPreviousProgram(brief({ direction: 'change_focus' }), { before: strength, after: base }).goal).toBe('Base')
  })

  it('is the request itself when the previous program is the same', () => {
    const same = brief({ direction: 'change_focus', goal: 'Run a 5k' })
    expect(followPreviousProgram(same, { before: strength, after: { ...strength } })).toBe(same)
    expect(followPreviousProgram(same, { before: null, after: null })).toBe(same)
  })

  it('with no previous program left, is the request of a first program: build on, no goal', () => {
    expect(followPreviousProgram(brief({ direction: 'change_focus', goal: 'Run a 5k' }), { before: strength, after: null })).toMatchObject({ direction: 'build_on', goal: '', weekCount: 6 })
  })
})

describe('describeStartChoice', () => {
  // Program week 8 is Nov 23 to 29 and week 9 is Nov 30 to Dec 6 (START is Mon Oct 5).
  const choose = (entry, overrides = {}) => describeStartChoice({
    entry, actualCurrentWeek: 8, todayDayName: 'Saturday', workoutProgram: {}, programStartDate: START, ...overrides,
  })
  const wholeProgram = { startWeek: 8 }
  const shortRequest = { startWeek: 8, weekCount: 1 }
  const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

  it('offers this week and next, each with its dates, when the entry points at the week under way', () => {
    const choice = choose(wholeProgram)
    expect(choice.options).toEqual([
      { key: 'this', startWeek: 8, label: 'This week (Nov 23 to 29)' },
      { key: 'next', startWeek: 9, label: 'Next week (Nov 30 to Dec 6)' },
    ])
  })

  it('names both months when a week crosses one, and drops the dates when the start date is unknown', () => {
    expect(choose({ startWeek: 9 }, { actualCurrentWeek: 9 }).options.map((option) => option.label)).toEqual(['This week (Nov 30 to Dec 6)', 'Next week (Dec 7 to 13)'])
    expect(choose(wholeProgram, { programStartDate: '' }).options.map((option) => option.label)).toEqual(['This week', 'Next week'])
  })

  it('shows no choice when the entry already points at a future week, or at a past one', () => {
    expect(choose({ startWeek: 9 })).toBeNull()
    expect(choose({ startWeek: 12, weekCount: 1 })).toBeNull()
    expect(choose({ startWeek: 7 })).toBeNull()
    expect(choose(wholeProgram, { actualCurrentWeek: undefined })).toBeNull()
  })

  it('defaults a whole program to next week from Thursday on, and to this week before', () => {
    const defaults = Object.fromEntries(WEEKDAYS.map((day) => [day, choose(wholeProgram, { todayDayName: day }).defaultStartWeek]))
    expect(defaults).toEqual({ Monday: 8, Tuesday: 8, Wednesday: 8, Thursday: 9, Friday: 9, Saturday: 9, Sunday: 9 })
  })

  it('agrees with the day list the week-end prompt uses', () => {
    for (const day of WEEKDAYS) expect(choose(wholeProgram, { todayDayName: day }).defaultStartWeek === 9).toBe(isLateInWeek(day))
  })

  it('defaults to next week on any day when this week already has training planned', () => {
    for (const day of WEEKDAYS) {
      expect(choose(wholeProgram, { todayDayName: day, workoutProgram: { 8: trained() } }).defaultStartWeek).toBe(9)
      expect(choose(shortRequest, { todayDayName: day, workoutProgram: { 8: trained() } }).defaultStartWeek).toBe(9)
    }
  })

  it('does not count a rest-only week as planned', () => {
    expect(choose(wholeProgram, { todayDayName: 'Monday', workoutProgram: { 8: rest() } }).defaultStartWeek).toBe(8)
  })

  it('keeps this week as the default of a 1- or 2-week request from an empty week, on every day, and still shows the choice', () => {
    for (const entry of [shortRequest, { startWeek: 8, weekCount: 2 }]) {
      for (const day of WEEKDAYS) {
        const choice = choose(entry, { todayDayName: day })
        expect(choice.defaultStartWeek).toBe(8)
        expect(choice.options).toHaveLength(2)
      }
    }
  })

  it('treats a request of 3 weeks or more as a whole program', () => {
    expect(choose({ startWeek: 8, weekCount: 3 }, { todayDayName: 'Friday' }).defaultStartWeek).toBe(9)
  })

  it('becomes the start week of the request, and the dates of the length follow the chosen week', () => {
    const entry = wholeProgram
    const startChoice = choose(entry, { todayDayName: 'Saturday' })
    const brief = defaultBriefFor({ entry, previousProgram: null, startChoice })
    expect(brief.startWeek).toBe(9)
    expect(describeProgramDates({ programStartDate: START, startWeek: brief.startWeek, weekCount: brief.weekCount })).toBe('Nov 30 to Dec 27')
    const thisWeek = changeBrief(brief, { startWeek: 8 }, null)
    expect(describeProgramDates({ programStartDate: START, startWeek: thisWeek.startWeek, weekCount: thisWeek.weekCount })).toBe('Nov 23 to Dec 20')
    expect(describePreviewWeeks({ startWeek: thisWeek.startWeek, weekCount: 2, programStartDate: START, copiedWeeks: [] }).map((week) => week.dateRange)).toEqual(['Nov 23 – 29', 'Nov 30 – Dec 6'])
  })

  it('leaves the entry\'s week as the start when there is no choice', () => {
    expect(defaultBriefFor({ entry: { startWeek: 9 }, previousProgram: null, startChoice: null }).startWeek).toBe(9)
  })

  // The previous program is resolved against this week: it must be the one the brief starts at.
  it('names the week the brief starts at, the one the previous program is resolved against', () => {
    const entry = { startWeek: 8 }
    const startChoice = choose(entry, { workoutProgram: { 8: trained() } })
    expect(startChoice.defaultStartWeek).toBe(9)
    expect(openingStartWeek({ entry, startChoice })).toBe(9)
    expect(openingStartWeek({ entry, startChoice })).toBe(defaultBriefFor({ entry, previousProgram: null, startChoice }).startWeek)
    expect(openingStartWeek({ entry: { startWeek: 9 } })).toBe(9)
  })

  it('moves what saving replaces and what the toast says with the chosen week', () => {
    const workoutProgram = { 8: trained(), 9: trained(1) }
    const range = (startWeek) => describeTargetRange({ startWeek, weekCount: 2, workoutProgram, cycles: [], actualCurrentWeek: 8, programStartDate: START })
    // From this week: week 8 has workouts already, so the logged-workouts step applies.
    expect(range(8)).toMatchObject({ plannedWeeks: [8, 9], loggedWeeks: [8], dateRange: 'Nov 23 to Dec 6' })
    expect(range(9)).toMatchObject({ plannedWeeks: [9], loggedWeeks: [], confirmSteps: ['replace'], dateRange: 'Nov 30 to Dec 13' })
    expect(savedMessage({ name: 'X', weekCount: 2, startWeek: 9, programStartDate: START })).toBe('X saved: 2 weeks from Nov 30.')
    expect(landingAfterSave({ startWeek: 9, actualCurrentWeek: 8, todayDayName: 'Sunday', firstWeek: trained() })).toMatchObject({ week: 9 })
  })
})

// After a save the workout screen opens on the new program. On the first real run it opened on week 1
// at today's weekday, which was a rest day ("Saturday Rest").
describe('landingAfterSave', () => {
  const week = (...days) => Object.fromEntries(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map((day) => [
    day, days.includes(day) ? { focus: 'Train', exercises: [{ name: 'Bench Press', sets: 3, reps: '5' }] } : restDay(),
  ]))
  const real = week('Monday', 'Tuesday', 'Thursday', 'Friday') // the real run's split
  const land = (overrides) => landingAfterSave({ startWeek: 13, actualCurrentWeek: 12, todayDayName: 'Saturday', firstWeek: real, ...overrides })

  describe('a program that starts next week', () => {
    it('opens its first week on its first training day, not on today\'s weekday', () => {
      expect(land()).toEqual({ week: 13, day: 'Monday' })
      expect(land({ todayDayName: 'Wednesday' })).toEqual({ week: 13, day: 'Monday' })
    })

    it('skips leading rest days of the new week', () => {
      expect(land({ firstWeek: week('Wednesday', 'Saturday') })).toEqual({ week: 13, day: 'Wednesday' })
    })

    it('falls back to Monday for a week with nothing planned', () => {
      expect(land({ firstWeek: week() })).toEqual({ week: 13, day: 'Monday' })
      expect(land({ firstWeek: null })).toEqual({ week: 13, day: 'Monday' })
    })
  })

  describe('a program that starts in the current week', () => {
    const current = (overrides) => land({ startWeek: 12, actualCurrentWeek: 12, ...overrides })

    it('keeps today when today is a training day', () => {
      expect(current({ todayDayName: 'Thursday' })).toEqual({ week: 12, day: 'Thursday' })
    })

    it('moves to the next training day of the week when today is a rest day', () => {
      expect(current({ todayDayName: 'Wednesday' })).toEqual({ week: 12, day: 'Thursday' })
      expect(current({ firstWeek: week('Monday', 'Wednesday', 'Friday'), todayDayName: 'Tuesday' })).toEqual({ week: 12, day: 'Wednesday' })
    })

    it('goes back to the first training day when none remain this week', () => {
      expect(current({ todayDayName: 'Saturday' })).toEqual({ week: 12, day: 'Monday' })
      expect(current({ todayDayName: 'Sunday' })).toEqual({ week: 12, day: 'Monday' })
    })

    it('stays on today when the week has no training day at all, and on a day name it does not know', () => {
      expect(current({ firstWeek: week(), todayDayName: 'Wednesday' })).toEqual({ week: 12, day: 'Wednesday' })
      expect(current({ todayDayName: 'someday' })).toEqual({ week: 12, day: 'Monday' })
    })
  })

  it('does not move the lifter for a program further away, or one that started in the past', () => {
    expect(land({ startWeek: 14 })).toBeNull()
    expect(land({ startWeek: 11 })).toBeNull()
  })
})

describe('describeFollows: the line under the setup title', () => {
  it('names a program as it is called', () => {
    expect(describeFollows({ name: 'Winter Base', goal: 'Build a base', cycleId: 'c1' })).toEqual({ name: 'Winter Base', goal: 'Build a base' })
  })

  it('reads as a sentence for weeks that were in no program ("After your recent training")', () => {
    const previous = resolvePreviousProgram({ cycles: [], workoutProgram: { 3: trained(), 4: trained(1) }, startWeek: 5 })
    expect(previous.name).toBe('Your recent training')
    expect(describeFollows(previous)).toEqual({ name: 'your recent training', goal: '' })
  })

  it('is null for a first program', () => {
    expect(describeFollows(null)).toBeNull()
  })
})

describe('describeConfirmation: what each confirmation screen says', () => {
  const OLD_BLOCK = { id: 'k', gymId: 'g1', name: 'Old Block', goal: null, startWeek: 6, weekCount: 4, source: 'app', createdBy: null, createdAt: null, reviewedAt: null }
  const target = (overrides = {}) => describeTargetRange({
    startWeek: 8, weekCount: 4, workoutProgram: { 8: trained(), 10: trained(1) }, cycles: [], actualCurrentWeek: 8, programStartDate: START, ...overrides,
  })

  it('opens the first step with what is replaced, then says what the program covers', () => {
    const range = target()
    expect(range.confirmSteps).toEqual(['replace', 'logged'])
    expect(describeConfirmation({ step: 'replace', programName: 'Winter Block', isLastStep: false, target: range })).toEqual({
      testId: 'builder-confirm-replace',
      title: 'Replace what is planned?',
      body: 'The workouts already planned for the weeks of Nov 23 and Dec 7 will be replaced.',
      lines: ['Winter Block will cover Nov 23 to Dec 20.'],
      confirmLabel: 'Continue',
      cancelLabel: 'Go back',
    })
  })

  it('opens the second step with the same replaced line, then the specific sentence about the logged week', () => {
    expect(describeConfirmation({ step: 'logged', programName: 'Winter Block', isLastStep: true, target: target() })).toEqual({
      testId: 'builder-confirm-logged',
      title: 'Your logged workouts will not match',
      body: 'The workouts already planned for the weeks of Nov 23 and Dec 7 will be replaced.',
      lines: ['This includes the week of Nov 23, which has workouts already. Sessions you logged in it stay saved, but they will no longer match the new workouts.'],
      confirmLabel: 'Save anyway',
      cancelLabel: 'Go back',
    })
  })

  it('says "Save program" on a replace step that is the last one, and lists every program that is affected', () => {
    const range = target({ startWeek: 9, workoutProgram: { 10: trained() }, cycles: [OLD_BLOCK] })
    expect(range.confirmSteps).toEqual(['replace'])
    const words = describeConfirmation({ step: 'replace', programName: 'Winter Block', isLastStep: true, target: range })
    // One week: named by its date, so the lifter knows which plan goes.
    expect(words.body).toBe('The workouts already planned for the week of Dec 7 will be replaced.')
    expect(words.lines[0]).toMatch(/^"Old Block" \(.*\) will end before this program starts\./)
    expect(words.lines[words.lines.length - 1]).toBe('Winter Block will cover Nov 30 to Dec 27.')
    expect(words.confirmLabel).toBe('Save program')
  })

  it('opens with the program that is replaced when no planned week is in the way', () => {
    const range = target({ workoutProgram: {}, cycles: [OLD_BLOCK] })
    const words = describeConfirmation({ step: 'replace', programName: 'Winter Block', isLastStep: true, target: range })
    expect(words.body).toMatch(/^"Old Block" /)
  })
})

describe('describeTargetRange', () => {
  const planned = (...weeks) => Object.fromEntries(weeks.map((week) => [week, trained(week)]))
  const describe_ = (overrides = {}) => describeTargetRange({
    startWeek: 9, weekCount: 4, workoutProgram: {}, cycles: [], actualCurrentWeek: 8, programStartDate: START, ...overrides,
  })

  it('asks for nothing when nothing is in the way', () => {
    const range = describe_()
    expect(range).toMatchObject({ dateRange: 'Nov 30 to Dec 27', plannedWeeks: [], loggedWeeks: [], cycles: [], replaceLines: [], loggedLine: '', confirmSteps: [] })
    expect(range.summary).toBe('Nothing is planned in these weeks, so nothing is replaced.')
  })

  it('sums up what is replaced in one line for the save area', () => {
    expect(describe_({ workoutProgram: planned(10, 11) }).summary).toBe('Replaces 2 planned weeks.')
    expect(describe_({ workoutProgram: planned(10), cycles: [cycle({ startWeek: 11, weekCount: 2 })] }).summary).toBe('Replaces 1 planned week and 1 program.')
    expect(describe_({ cycles: [cycle({ startWeek: 11, weekCount: 2 }), cycle({ id: 'z', startWeek: 9, weekCount: 2 })] }).summary).toBe('Replaces 2 programs.')
  })

  it('does not count weeks outside the range or weeks with only rest days', () => {
    const range = describe_({ workoutProgram: { ...planned(8, 13), 10: rest() } })
    expect(range.plannedWeeks).toEqual([])
    expect(range.confirmSteps).toEqual([])
  })

  it('asks to replace the workouts already planned in the range, and says how many weeks', () => {
    const some = describe_({ workoutProgram: planned(10, 11), actualCurrentWeek: 8 })
    expect(some.replaceLines).toEqual(['The workouts already planned for the weeks of Dec 7 and Dec 14 will be replaced.'])
    // Without the dates there is nothing to name the weeks by, so it falls back to a count.
    expect(describe_({ workoutProgram: planned(10, 11), programStartDate: null }).replaceLines)
      .toEqual(['The workouts already planned for 2 of these 4 weeks will be replaced.'])
    // More than three dates stop being readable: a count again.
    expect(describe_({ weekCount: 6, workoutProgram: planned(9, 10, 11, 12) }).replaceLines)
      .toEqual(['The workouts already planned for 4 of these 6 weeks will be replaced.'])
    expect(some.confirmSteps).toEqual(['replace'])
    expect(some.loggedLine).toBe('')
    const all = describe_({ workoutProgram: planned(9, 10, 11, 12) })
    expect(all.replaceLines).toEqual(['The workouts already planned for all 4 weeks will be replaced.'])
    expect(describe_({ weekCount: 1, workoutProgram: planned(9) }).replaceLines).toEqual(['The workouts already planned for this week will be replaced.'])
  })

  it('names the programs in the way and what saving does to each (migration 045)', () => {
    const range = describe_({
      cycles: [
        cycle({ id: 'a', name: 'Before', startWeek: 6, weekCount: 5 }), // 6..10: starts before, runs into the range
        cycle({ id: 'b', name: 'Inside', startWeek: 11, weekCount: 2 }), // 11..12: wholly inside
        cycle({ id: 'c', name: 'Beyond', startWeek: 12, weekCount: 4 }), // 12..15: starts inside, runs past the end
        cycle({ id: 'd', name: 'Untouched', startWeek: 1, weekCount: 4 }),
      ],
    })
    expect(range.cycles.map((c) => c.name)).toEqual(['Before', 'Inside', 'Beyond'])
    expect(range.replaceLines).toEqual([
      '"Before" (Nov 9 – Dec 13) will end before this program starts.',
      '"Inside" (Dec 14 – 27) will no longer be a program.',
      '"Beyond" (Dec 21 – Jan 17) will no longer be a program. Its weeks after this program stay planned but are no longer part of a program.',
    ])
    expect(range.confirmSteps).toEqual(['replace'])
  })

  it('says a program that is cut short keeps its later weeks, unlabelled', () => {
    const range = describe_({ startWeek: 9, weekCount: 2, cycles: [cycle({ name: 'Wide', startWeek: 5, weekCount: 8 })] })
    expect(range.replaceLines[0]).toBe('"Wide" (Nov 2 – Dec 27) will end before this program starts. Its later weeks stay planned but are no longer part of a program.')
  })

  it('needs a second confirmation when the range includes this week or an earlier one that has workouts', () => {
    const thisWeek = describe_({ startWeek: 8, workoutProgram: planned(8), actualCurrentWeek: 8 })
    expect(thisWeek.loggedWeeks).toEqual([8])
    expect(thisWeek.loggedLine).toBe('This includes the week of Nov 23, which has workouts already. Sessions you logged in it stay saved, but they will no longer match the new workouts.')
    expect(thisWeek.confirmSteps).toEqual(['replace', 'logged'])
    const past = describe_({ startWeek: 3, weekCount: 4, workoutProgram: planned(4, 5), actualCurrentWeek: 9 })
    expect(past.loggedWeeks).toEqual([4, 5])
    expect(past.loggedLine).toBe('This includes the weeks of Oct 26 and Nov 2, which have workouts already. Sessions you logged in them stay saved, but they will no longer match the new workouts.')
    const many = describe_({ startWeek: 3, weekCount: 6, workoutProgram: planned(3, 4, 5, 6), actualCurrentWeek: 9 })
    expect(many.loggedLine).toMatch(/^This includes 4 weeks that have already started, which have workouts already\./)
    expect(past.confirmSteps).toEqual(['replace', 'logged'])
  })

  it('does not ask the second question for a past week that has nothing planned, or a future week', () => {
    expect(describe_({ startWeek: 3, workoutProgram: {}, actualCurrentWeek: 9 }).confirmSteps).toEqual([])
    expect(describe_({ startWeek: 10, workoutProgram: planned(10), actualCurrentWeek: 8 }).confirmSteps).toEqual(['replace'])
  })

  it('still names the dates when the current week is unknown', () => {
    const range = describe_({ actualCurrentWeek: undefined, workoutProgram: planned(9) })
    expect(range.loggedWeeks).toEqual([])
    expect(range.dateRange).toBe('Nov 30 to Dec 27')
  })
})

describe('progress, saving and failure wording', () => {
  it('shows progress in weeks written and keeps the program name once it is known', () => {
    expect(describeProgress({ event: null, programName: '' }, 4)).toMatchObject({ headline: 'Planning the program', fraction: 0, weeksDone: 0 })
    const outline = { stage: 'outline', weeksDone: 0, weekCount: 4, label: 'Planned: Winter Block' }
    expect(announcedProgramName(outline)).toBe('Winter Block')
    expect(describeProgress({ event: outline, programName: 'Winter Block' }, 4)).toMatchObject({ headline: 'Writing the weeks', programName: 'Winter Block' })
    const week = { stage: 'week', weeksDone: 2, weekCount: 4, label: 'Week 3 of 4 ready' }
    expect(announcedProgramName(week)).toBe('')
    // The label says week 3 (two weeks run at once); only two are written.
    expect(describeProgress({ event: week, programName: 'Winter Block' }, 4)).toEqual({ headline: '2 of 4 weeks ready', programName: 'Winter Block', weeksDone: 2, weekCount: 4, fraction: 0.5 })
    expect(describeProgress({ event: { stage: 'week', weeksDone: 1, weekCount: 1, label: 'x' }, programName: '' }, 1).headline).toBe('1 of 1 week ready')
    expect(describeProgress({ event: { stage: 'checking', weeksDone: 4, weekCount: 4, label: 'Checked the weeks against each other and your last program' }, programName: 'x' }, 4).headline).toBe('Checked the weeks against each other and your last program')
  })

  it('reads the program name out of the real engine\'s outline event', async () => {
    const events = []
    await generateProgram({ brief: makeBrief({ weekCount: 4 }), context: makeContext(), llm: scriptedLlm(), onProgress: (event) => events.push(event) })
    expect(events.map(announcedProgramName).filter(Boolean)).toEqual(['Winter Strength Block'])
    expect(events.at(-1).stage).toBe('checking')
    // The count the engine reports is weeks written, which is what the display uses.
    expect(events.filter((e) => e.stage === 'week').map((e) => e.weeksDone)).toEqual([1, 2, 3, 4])
  })

  it('writes the save toast with the first Monday', () => {
    expect(savedMessage({ name: 'Winter Block', weekCount: 4, startWeek: 9, programStartDate: START })).toBe('Winter Block saved: 4 weeks from Nov 30.')
    expect(savedMessage({ name: 'One-week plan', weekCount: 1, startWeek: 9, programStartDate: START })).toBe('One-week plan saved: 1 week from Nov 30.')
    expect(savedMessage({ name: 'X', weekCount: 2, startWeek: 9, programStartDate: '' })).toBe('X saved: 2 weeks.')
  })

  it('keys the saved weeks by their program week number', () => {
    expect(weeksByNumber({ startWeek: 9, weeks: ['a', 'b'] })).toEqual({ 9: 'a', 10: 'b' })
  })

  it('says what a failure kept and whether trying again can work', () => {
    const failure = { ok: false, stage: 'week', reason: 'timeout', message: 'The AI took too long on week 3. Try again. The weeks that worked are kept.', weeksDone: [{}, {}, null, null], filledRestDays: [[], [], [], []], outline: { name: 'x' } }
    expect(describeFailure(failure, 4)).toMatchObject({ keptLine: '2 of 4 weeks are written.', canRetry: true, kept: 2, message: 'The AI took too long on week 3. The weeks that worked are kept.' })
    expect(describeFailure({ ...failure, weeksDone: [null, null, null, null] }, 4).keptLine).toBe('')
    expect(describeFailure({ ...failure, reason: 'daily_limit' }, 4).canRetry).toBe(false)
    expect(describeFailure({ ...failure, stage: 'input', reason: 'invalid' }, 4).canRetry).toBe(false)
    expect(resumeFrom(failure)).toEqual({ outline: { name: 'x' }, weeks: failure.weeksDone, filledRestDays: failure.filledRestDays })
  })
})

describe('the failure screen sentence', () => {
  // Every retryable failure the engine can end a run with, produced by the real engine: the screen has a
  // "Try again" button under the sentence, so the sentence must not tell the lifter to try again as well.
  const failures = {
    timeout: () => { throw llmError({ errorType: 'timeout' }) },
    truncated: () => { throw llmError({ code: 'llm_truncated' }) },
    empty: () => { throw llmError({ code: 'llm_empty' }) },
    network: () => { throw llmError({ originalError: new TypeError('Failed to fetch') }) },
    invalid: () => '{not json',
    other: () => { throw llmError({ errorType: 'default', message: 'x' }) },
    signedOut: () => { throw llmError({ status: 401, errorType: 'default' }) },
  }

  for (const [name, script] of Object.entries(failures)) {
    it(`shows a ${name} failure without a second "try again"`, async () => {
      const result = await generateProgram({ brief: makeBrief({ weekCount: 4 }), context: makeContext(), llm: scriptedLlm(script) })
      expect(result.ok).toBe(false)
      expect(result.message).toMatch(/try again/i) // the engine's own sentence keeps it for toasts and redo
      const shown = describeFailure(result, 4)
      expect(shown.canRetry).toBe(true)
      expect(shown.message).not.toMatch(/try again/i)
      expect(shown.message).toMatch(/\.$/)
    })
  }

  it('turns the instruction clauses into whole sentences', () => {
    const shown = (message) => describeFailure({ ok: false, stage: 'week', reason: 'error', message, weeksDone: [] }, 4).message
    expect(shown('Could not reach the server while writing week 3. Check your connection and try again.')).toBe('Could not reach the server while writing week 3. Check your connection.')
    expect(shown('Your session expired. Sign in again, then try again.')).toBe('Your session expired. Sign in again.')
    expect(shown('The AI took too long on week 3. Try again. The weeks that worked are kept.')).toBe('The AI took too long on week 3. The weeks that worked are kept.')
  })

  it('leaves the daily-limit sentence alone: its "tomorrow" is a fact, and it has no button', () => {
    const message = 'Daily AI generation limit reached (20/day). Try again tomorrow.'
    expect(describeFailure({ ok: false, stage: 'outline', reason: 'daily_limit', message, weeksDone: [] }, 4)).toMatchObject({ message, canRetry: false })
  })

  it('leaves the sentence of a request the engine refused alone (no retry button either)', () => {
    const message = 'The lifter data could not be read, so nothing was generated.'
    expect(describeFailure({ ok: false, stage: 'input', reason: 'invalid', message, weeksDone: [] }, 4)).toMatchObject({ message, canRetry: false })
  })
})

describe('the week tab strip', () => {
  it('fades only the edges that hide something', () => {
    expect(describeScrollEdges({ scrollLeft: 0, clientWidth: 350, scrollWidth: 900 })).toMatchObject({ start: false, end: true })
    expect(describeScrollEdges({ scrollLeft: 200, clientWidth: 350, scrollWidth: 900 })).toMatchObject({ start: true, end: true })
    expect(describeScrollEdges({ scrollLeft: 550, clientWidth: 350, scrollWidth: 900 })).toMatchObject({ start: true, end: false })
    expect(describeScrollEdges({ scrollLeft: 0, clientWidth: 350, scrollWidth: 350 })).toMatchObject({ start: false, end: false })
  })

  // The phone case: at 390 px the sheet leaves a strip 350 px wide, and four tabs of about 124 px with
  // 8 px gaps (and 4 px of padding) are 512 px. The first run showed Week 3 running into the edge and
  // no sign of Week 4, so the strip now says how many weeks are not fully in view on each side.
  describe('at phone width (350 px strip, four 124 px tabs)', () => {
    const items = [0, 1, 2, 3].map((i) => ({ left: 4 + i * 132, width: 124 }))
    const strip = { clientWidth: 350, scrollWidth: 4 + 4 * 132 }

    it('counts the weeks that are not fully in view, on the side that hides them and only there', () => {
      expect(describeScrollEdges({ ...strip, scrollLeft: 0, items })).toEqual({ start: false, end: true, hiddenStart: 0, hiddenEnd: 2 })
      // scrolled to the end: Weeks 1 and 2 are the hidden ones, on the start side
      expect(describeScrollEdges({ ...strip, scrollLeft: 182, items })).toEqual({ start: true, end: false, hiddenStart: 2, hiddenEnd: 0 })
      // in between, partly hiding Week 1 and Week 4
      expect(describeScrollEdges({ ...strip, scrollLeft: 60, items })).toEqual({ start: true, end: true, hiddenStart: 1, hiddenEnd: 1 })
    })

    // The cue is drawn over the last 44 px of the side that hides weeks, so a tab under it is not in view.
    it('counts a week under the arrow as not in view, on the side that has the arrow only', () => {
      const tabs = [0, 1, 2, 3].map((i) => ({ left: 4 + i * 114, width: 110 })) // Week 3 ends at 342 of 350
      const edges = { clientWidth: 350, scrollWidth: 4 + 4 * 114, items: tabs }
      expect(describeScrollEdges({ ...edges, scrollLeft: 0 }).hiddenEnd).toBe(1)
      expect(describeScrollEdges({ ...edges, scrollLeft: 0, inset: STRIP_FADE_PX })).toEqual({ start: false, end: true, hiddenStart: 0, hiddenEnd: 2 })
      // at the end there is no arrow on that side, so Week 4 at the edge counts as in view
      expect(describeScrollEdges({ ...edges, scrollLeft: 110, inset: STRIP_FADE_PX })).toMatchObject({ start: true, end: false, hiddenEnd: 0 })
    })

    it('counts nothing when every tab fits', () => {
      const few = items.slice(0, 2)
      expect(describeScrollEdges({ clientWidth: 350, scrollWidth: 350, scrollLeft: 0, items: few })).toEqual({ start: false, end: false, hiddenStart: 0, hiddenEnd: 0 })
    })
  })

  it('scrolls one page toward the hidden side, keeps a little overlap, and stops at the ends', () => {
    const strip = { clientWidth: 350, scrollWidth: 900 }
    expect(scrollLeftByPage({ ...strip, scrollLeft: 0, direction: 'end' })).toBe(280)
    expect(scrollLeftByPage({ ...strip, scrollLeft: 400, direction: 'end' })).toBe(550)
    expect(scrollLeftByPage({ ...strip, scrollLeft: 300, direction: 'start' })).toBe(20)
    expect(scrollLeftByPage({ ...strip, scrollLeft: 100, direction: 'start' })).toBe(0)
  })

  it('ignores the fractional pixels browsers report at the ends', () => {
    expect(describeScrollEdges({ scrollLeft: 549.6, clientWidth: 350, scrollWidth: 900 }).end).toBe(false)
    expect(describeScrollEdges({ scrollLeft: 0.4, clientWidth: 350, scrollWidth: 900 }).start).toBe(false)
  })

  it('scrolls a hidden selected tab into view, with room for the fade, and leaves a visible one alone', () => {
    const strip = { clientWidth: 350, scrollLeft: 0 }
    // Week 5 starts at 520 and is 120 wide: its right side is beyond the strip.
    expect(scrollLeftToReveal({ ...strip, itemLeft: 520, itemWidth: 120 })).toBe(520 + 120 + STRIP_FADE_PX - 350)
    // Already inside, clear of the fade on both sides.
    expect(scrollLeftToReveal({ ...strip, itemLeft: 100, itemWidth: 120 })).toBe(0)
    // Scrolled past the first tab: going back to it scrolls to the start, never below zero.
    expect(scrollLeftToReveal({ clientWidth: 350, scrollLeft: 300, itemLeft: 4, itemWidth: 120 })).toBe(0)
    expect(scrollLeftToReveal({ clientWidth: 350, scrollLeft: 300, itemLeft: 250, itemWidth: 120 })).toBe(250 - STRIP_FADE_PX)
  })
})

describe('the preview', () => {
  it('labels the week tabs with their position, dates and copied flag', () => {
    const tabs = describePreviewWeeks({ startWeek: 9, weekCount: 3, programStartDate: START, copiedWeeks: [2] })
    expect(tabs.map((t) => t.title)).toEqual(['Week 1 of 3', 'Week 2 of 3', 'Week 3 of 3'])
    expect(tabs.map((t) => t.dateRange)).toEqual(['Nov 30 – Dec 6', 'Dec 7 – 13', 'Dec 14 – 20'])
    expect(tabs.map((t) => t.copied)).toEqual([false, false, true])
  })

  it('lists training days with exercises, and folds every rest day into one line', () => {
    const view = describeWeekForPreview(makeWeek(0))
    expect(view.days.map((d) => d.day)).toEqual(['Monday', 'Wednesday', 'Friday'])
    expect(view.days[0]).toMatchObject({ focus: 'Upper Push' })
    expect(view.days[0].exercises[0]).toMatchObject({ name: 'Bench Press', setsReps: '3 x 6', load: '70% to 74%' })
    expect(view.days[0].exercises[1]).toEqual({ name: 'Dumbbell Row', setsReps: '3 x 10', load: '', note: 'Controlled tempo' })
    expect(view.restLine).toBe('Rest: Tue, Thu, Sat, Sun')
    expect(view.filledLine).toBe('')
  })

  it('shows one number for a flat load or a weight, and keeps the note apart from it', () => {
    const week = rest()
    week.Monday = { focus: 'x', exercises: [
      { name: 'A', sets: 3, reps: '5', percentages: [75, 75, 75] },
      { name: 'B', sets: 3, reps: '5', weight_lbs: 45 },
      { name: 'C', sets: 3, reps: 'AMRAP', note: 'Light-moderate DB' },
    ] }
    expect(describeWeekForPreview(week).days[0].exercises.map((e) => [e.setsReps, e.load, e.note])).toEqual([
      ['3 x 5', '75%', ''],
      ['3 x 5', '45 lb', ''],
      ['3 x AMRAP', '', 'Light-moderate DB'],
    ])
  })

  // The note is the coaching cue. On the first real run the preview cut it after about 25
  // characters, and a lift with a percentage showed no cue at all.
  it('gives the coaching cue of every exercise, also next to a percentage', () => {
    const week = rest()
    const cue = 'First week back: 65-68%, stop 2 reps short of failure. Groove the pause and keep bar speed crisp. 3 min rest.'
    week.Monday = { focus: 'x', exercises: [{ name: 'Bench Press', sets: 4, reps: '6', percentages: [65, 66, 67, 68], note: cue }] }
    expect(describeWeekForPreview(week).days[0].exercises[0]).toEqual({ name: 'Bench Press', setsReps: '4 x 6', load: '65% to 68%', note: cue })
  })

  it('keeps a note of the length the prompt asks for whole, and clips only one past it', () => {
    const week = rest()
    const normal = 'Bodyweight, stop 2 reps short of failure. Use band assist if needed. Control the way down and pause at the bottom.'
    week.Monday = { focus: 'x', exercises: [
      { name: 'A', sets: 3, reps: '5', note: normal },
      { name: 'B', sets: 3, reps: '5', note: 'n'.repeat(500) },
    ] }
    const [kept, clipped] = describeWeekForPreview(week).days[0].exercises
    expect(kept.note).toBe(normal)
    expect(clipped.note).toHaveLength(200)
    expect(clipped.note.endsWith('…')).toBe(true)
  })

  it('mentions quietly the days the AI left out and the parser filled in as rest', () => {
    const view = describeWeekForPreview(makeWeek(0), ['Saturday', 'Sunday', 'Monday'])
    expect(view.filledLine).toBe('Sat, Sun were left empty by the AI and shown as rest.') // Monday trains, so it is not named
    expect(describeWeekForPreview(makeWeek(0), ['Tuesday']).filledLine).toBe('Tue was left empty by the AI and shown as rest.')
  })

  it('knows which weeks have training', () => {
    expect(weekHasTraining(makeWeek(0))).toBe(true)
    expect(weekHasTraining(rest())).toBe(false)
    expect(weekHasTraining(undefined)).toBe(false)
  })
})

describe('withRedoneWeek: a redone week re-runs the checks', () => {
  it('replaces that week only and recomputes the copied weeks and the variety line', async () => {
    const context = makeContext()
    const generated = await generateProgram({
      brief: makeBrief({ weekCount: 3 }),
      context,
      // Week 3 comes back as an exact copy of week 2, and the engine's one fix attempt fails the same way.
      llm: scriptedLlm((call) => (call.requestType === 'program_week' && call.weekNumber >= 2 ? JSON.stringify(makeWeek(1)) : undefined), { weekCount: 3 }),
    })
    expect(generated.ok).toBe(true)
    expect(generated.copiedWeeks).toEqual([2])
    const program = { name: generated.program.name, goal: generated.program.goal, weeks: generated.program.weeks, outline: generated.outline, filledRestDays: generated.filledRestDays, variety: generated.variety, varietyText: generated.varietyText, copiedWeeks: generated.copiedWeeks }

    const fresh = makeWeek(7, { accessories: ['Hammer Curl', 'Leg Press', 'Lat Pulldown'] })
    const next = withRedoneWeek({ program, weekIndex: 2, week: fresh, filledRestDays: ['Sunday'], context })

    expect(next.weeks[2]).toBe(fresh)
    expect(next.weeks[0]).toBe(program.weeks[0])
    expect(next.weeks[1]).toBe(program.weeks[1])
    expect(next.copiedWeeks).toEqual([])
    expect(next.filledRestDays[2]).toEqual(['Sunday'])
    expect(next.varietyText).toEqual(expect.objectContaining({ headline: expect.any(String) }))
    // The new accessories are not in the previous program, so the share of new work went up.
    expect(next.variety.accessoryNew).toBeGreaterThan(program.variety.accessoryNew)
    expect(program.weeks[2]).not.toBe(fresh) // the old program object is left alone
  })
})
