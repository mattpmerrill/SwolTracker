import { describe, expect, it, vi } from 'vitest'
import { createBuilderController } from './programBuilderController'
import { defaultBriefFor, describeFailure, describeStartChoice } from './programBuilderFlow'
import { PHASE } from './programBuilderState'
import { llmError, makeContext, makeWeek, scriptedLlm } from '../test/programFixtures'

// The whole builder flow with a scripted model and a fake db: no React, no network, no timers.
// What it proves is the sequence the screens rely on (which request is sent, what survives a
// failure, what a stop leaves behind), not any wording on a screen.

const PREVIOUS = { name: 'Autumn Base Block', goal: 'build a base', weeks: makeContext().previousProgram.weeks, weekCount: 4, cycleId: 'c0' }
const PROFILE = { id: 'u1', name: 'Zelda Quill', fitness_goals: ['strength'], workout_days: ['Monday', 'Wednesday', 'Friday'] }
const BUNDLE = { history: { summary: 'Completed 11 of 16 sessions.' }, overload: { recommendations: [{ message: 'Bench Press: ready to increase by 5 lb' }] } }

function harness({ script, weekCount = 4, previousProgram = PREVIOUS, inputs = {}, dbOverrides = {}, brief, reviewCycle = null, reviewRange = null } = {}) {
  const model = scriptedLlm(script, { weekCount })
  const signals = []
  const generateWithLlm = vi.fn(async (_provider, systemPrompt, userPrompt, requestType, _db, _userId, signal) => {
    signals.push(signal)
    return model(requestType, systemPrompt, userPrompt)
  })
  const db = {
    getLlmProvider: vi.fn(async () => 'openrouter'),
    getTrainingInsightsBundle: vi.fn(async () => BUNDLE),
    createProgramCycle: vi.fn(async (args) => ({ id: 'cycle-new', gymId: args.gymId, name: args.name, goal: args.goal, startWeek: args.startWeek, weekCount: args.weeks.length, source: 'app' })),
    logApiUsage: vi.fn(),
    ...dbOverrides,
  }
  const logError = vi.fn(async () => 'logged')
  const afterSave = vi.fn(async () => {})
  const states = []
  const current = {
    userId: 'u1',
    gymId: 'g1',
    profile: PROFILE,
    profiles: { u1: { ...PROFILE, maxes: { 'Bench Press': 187, 'Back Squat': 243 } } },
    equipment: ['Barbell', 'Squat Rack'],
    previousProgram,
    reviewLines: ['11 of 16 sessions done'],
    workoutProgram: {},
    cycles: [],
    actualCurrentWeek: 8,
    programStartDate: '2026-10-05',
    ...inputs,
  }
  const controller = createBuilderController({
    brief: brief ?? defaultBriefFor({ entry: { startWeek: 9 }, previousProgram }),
    onChange: (state) => states.push(state),
    getInputs: () => current,
    reviewCycle,
    reviewRange,
    deps: { db, generateWithLlm, logError, afterSave },
  })
  controller.attach()
  return { controller, model, db, logError, afterSave, generateWithLlm, signals, states, current, state: () => controller.getState() }
}

const ready = async (h) => {
  await h.controller.loadInsights()
  return h
}
const written = async (options) => {
  const h = await ready(harness(options))
  await h.controller.start()
  return h
}
const types = (model) => model.calls.map((call) => call.requestType)

describe('start', () => {
  it('waits for the recent-training read, then writes the program and lands in the preview', async () => {
    const h = harness()
    expect(h.state().insights.status).toBe('loading')
    expect(h.controller.start()).toBe(false)
    expect(h.model.calls).toHaveLength(0)

    await h.controller.loadInsights()
    expect(h.db.getTrainingInsightsBundle).toHaveBeenCalledWith('u1', 'g1', 4)
    await h.controller.start()

    expect(h.state().phase).toBe(PHASE.PREVIEW)
    expect(h.state().program).toMatchObject({ name: 'Winter Strength Block', copiedWeeks: [] })
    expect(h.state().program.weeks).toHaveLength(4)
    expect(types(h.model)).toEqual(['program_outline', 'program_week', 'program_week', 'program_week', 'program_week'])
  })

  it('sends the lifter\'s data, the review lines and the history to the model', async () => {
    const h = await written()
    const prompt = h.model.calls[0].userPrompt
    expect(prompt).toContain('Zelda Quill')
    expect(prompt).toContain('11 of 16 sessions done')
    expect(prompt).toContain('Completed 11 of 16 sessions.')
    expect(prompt).toContain('Bench Press: ready to increase by 5 lb')
    expect(prompt).toContain('Back Squat 243')
    expect(prompt).toContain('Autumn Base Block')
  })

  it('reads the provider once per run and gives every request the run\'s signal, and the db and user for the error log', async () => {
    const h = await written()
    expect(h.db.getLlmProvider).toHaveBeenCalledTimes(1)
    expect(h.generateWithLlm).toHaveBeenCalledTimes(5)
    for (const [provider, , , , db, userId, signal] of h.generateWithLlm.mock.calls) {
      expect(provider).toBe('openrouter')
      expect(db).toBe(h.db)
      expect(userId).toBe('u1')
      expect(signal).toBeInstanceOf(AbortSignal)
    }
    expect(new Set(h.signals).size).toBe(1)
  })

  it('writes no usage log of its own: /api/llm records each request it serves', async () => {
    const h = await written()
    expect(h.db.logApiUsage).not.toHaveBeenCalled()
  })

  it('goes through every phase the screens show, in order', async () => {
    const h = await ready(harness())
    h.states.length = 0
    await h.controller.start()
    const phases = h.states.map((state) => state.phase).filter((phase, i, all) => phase !== all[i - 1])
    expect(phases).toEqual([PHASE.GENERATING, PHASE.PREVIEW])
    const progress = h.states.filter((state) => state.phase === PHASE.GENERATING).map((state) => state.progress.programName)
    expect(progress).toContain('Winter Strength Block')
  })

  it('refuses a request with a problem and sends nothing', async () => {
    const h = await ready(harness())
    h.controller.editBrief({ direction: 'change_focus', goal: '' })
    expect(h.controller.start()).toBe(false)
    h.controller.editBrief({ goal: 'build a base' }) // the same goal as the last program
    expect(h.controller.start()).toBe(false)
    expect(h.model.calls).toHaveLength(0)
    h.controller.editBrief({ goal: 'Run a 5k' })
    await h.controller.start()
    expect(h.state().phase).toBe(PHASE.PREVIEW)
    expect(h.model.calls[0].userPrompt).toContain('Run a 5k')
  })

  it('writes without the history when it could not be read, and logs that', async () => {
    const h = harness({ dbOverrides: { getTrainingInsightsBundle: vi.fn(async () => { throw new Error('boom') }) } })
    await h.controller.loadInsights()
    expect(h.state().insights.status).toBe('failed')
    expect(h.logError).toHaveBeenCalledTimes(1)
    await h.controller.start()
    expect(h.state().phase).toBe(PHASE.PREVIEW)
    expect(h.model.calls[0].userPrompt).toContain('No training history summary available.')
  })

  it('a 1-week request writes one week with one request and no outline', async () => {
    const h = await ready(harness({ brief: defaultBriefFor({ entry: { startWeek: 9, weekCount: 1 }, previousProgram: PREVIOUS }), weekCount: 1 }))
    await h.controller.start()
    expect(types(h.model)).toEqual(['program_week'])
    expect(h.state().program.name).toBe('One-week plan')
  })

  it('reads the insights once however often it is asked', async () => {
    const h = harness()
    await Promise.all([h.controller.loadInsights(), h.controller.loadInsights()])
    expect(h.db.getTrainingInsightsBundle).toHaveBeenCalledTimes(1)
  })
})

describe('a failure and "Try again"', () => {
  // Week 3 comes back unusable on both of its tries until `broken.week3` is switched off. Week 4 is
  // written at the same time as week 3 and is kept: the engine keeps every week that finished.
  const broken = { week3: true }
  const week3Broken = (call) => (broken.week3 && call.requestType === 'program_week' && call.weekNumber === 3 ? 'not json at all' : undefined)
  const failedRun = async () => {
    broken.week3 = true
    return written({ script: week3Broken })
  }

  it('keeps what was written and resumes with only what is missing', async () => {
    const h = await failedRun()
    expect(h.state().phase).toBe(PHASE.FAILED)
    const failure = h.state().failure
    expect(failure.weeksDone.map(Boolean)).toEqual([true, true, false, true])
    expect(describeFailure(failure, 4)).toMatchObject({ keptLine: '3 of 4 weeks are written.', canRetry: true })

    const callsBefore = h.model.calls.length
    broken.week3 = false
    await h.controller.retry()

    expect(h.state().phase).toBe(PHASE.PREVIEW)
    // Only week 3 was asked for again: no outline, no weeks 1, 2 or 4.
    const after = h.model.calls.slice(callsBefore)
    expect(after.map((call) => [call.requestType, call.weekNumber])).toEqual([['program_week', 3]])
    expect(h.state().program.weeks).toHaveLength(4)
    expect(h.state().program.name).toBe('Winter Strength Block')
    // The weeks that were kept are the very ones from the failed run.
    expect(h.state().program.weeks[0]).toEqual(failure.weeksDone[0])
    expect(h.state().program.weeks[3]).toEqual(failure.weeksDone[3])
  })

  it('keeps the program name on screen while the retry runs', async () => {
    const h = await failedRun()
    broken.week3 = false
    const retried = h.controller.retry()
    expect(h.state().progress.programName).toBe('Winter Strength Block')
    await retried
  })

  it('logs the failure for the admin without blocking', async () => {
    const h = await failedRun()
    expect(h.logError).toHaveBeenCalledTimes(1)
    expect(h.logError.mock.calls[0][1]).toMatchObject({ component: 'programBuilderController.js', operation: 'run' })
  })

  it('a second failure after Try again can be tried again, and each try starts from what is kept', async () => {
    const h = await failedRun()
    const first = h.state().failure
    await h.controller.retry() // week 3 still broken
    expect(h.state().phase).toBe(PHASE.FAILED)
    expect(h.state().failure.weeksDone.map(Boolean)).toEqual(first.weeksDone.map(Boolean))
    broken.week3 = false
    await h.controller.retry()
    expect(h.state().phase).toBe(PHASE.PREVIEW)
  })

  it('the daily allowance ends the run with no retry offered', async () => {
    const h = await written({ script: () => { throw llmError({ errorType: 'daily_limit', status: 429, code: 'daily_limit', message: 'Daily AI generation limit reached (20/day). Try again tomorrow.' }) } })
    expect(h.state().phase).toBe(PHASE.FAILED)
    expect(h.state().failure.reason).toBe('daily_limit')
    expect(h.state().failure.message).toBe('Daily AI generation limit reached (20/day). Try again tomorrow.')
    expect(describeFailure(h.state().failure, 4).canRetry).toBe(false)
    // Even if asked, a daily-limit failure can be retried only by the lifter pressing a button that is not shown;
    // the controller itself does not refuse, so the screen is what withholds it.
  })

  it('a run that could not even start is a failure with a message, not a crash', async () => {
    const h = await ready(harness({ dbOverrides: { getLlmProvider: vi.fn(async () => { throw new Error('rpc down') }) } }))
    await h.controller.start()
    expect(h.state().phase).toBe(PHASE.FAILED)
    expect(h.state().failure.message).toMatch(/Could not start writing/)
    expect(describeFailure(h.state().failure, 4).canRetry).toBe(false)
  })
})

describe('Stop', () => {
  it('aborts the request, saves nothing, and ignores a reply that still arrives', async () => {
    let release
    const gate = new Promise((resolve) => { release = resolve })
    const h = await ready(harness({ script: async (call) => (call.requestType === 'program_outline' ? gate.then(() => undefined) : undefined) }))
    const running = h.controller.start()
    await vi.waitFor(() => expect(h.model.calls).toHaveLength(1))

    h.controller.stop()
    expect(h.signals[0].aborted).toBe(true)
    expect(h.state().phase).toBe(PHASE.CANCELLED)

    release()
    await running
    expect(h.state().phase).toBe(PHASE.CANCELLED)
    expect(h.state().program).toBeNull()
    expect(h.db.createProgramCycle).not.toHaveBeenCalled()
    // The reply of the stopped outline never started any week.
    expect(types(h.model)).toEqual(['program_outline'])
    expect(h.logError).not.toHaveBeenCalled()
  })

  it('after a stop the lifter can write again', async () => {
    const gate = new Promise(() => {})
    const h = await ready(harness({ script: (call) => (call.requestType === 'program_outline' && call.attempt === 1 ? gate : undefined) }))
    h.controller.start()
    await vi.waitFor(() => expect(h.model.calls).toHaveLength(1))
    h.controller.stop()
    await h.controller.start()
    expect(h.state().phase).toBe(PHASE.PREVIEW)
  })

  it('detaching (closing the builder) aborts a run in flight', async () => {
    const h = await ready(harness({ script: () => new Promise(() => {}) }))
    h.controller.start()
    await vi.waitFor(() => expect(h.model.calls).toHaveLength(1))
    h.controller.detach()
    expect(h.signals[0].aborted).toBe(true)
  })
})

describe('"More variety" and a changed request', () => {
  it('starts a fresh run, outline included, with forceVariety', async () => {
    const h = await written()
    const callsBefore = h.model.calls.length
    await h.controller.moreVariety()

    expect(h.state().phase).toBe(PHASE.PREVIEW)
    expect(h.state().runBrief.forceVariety).toBe(true)
    const after = h.model.calls.slice(callsBefore)
    expect(after[0].requestType).toBe('program_outline')
    expect(after[0].userPrompt).toContain('MORE VARIETY')
    expect(after.filter((call) => call.requestType === 'program_week')).toHaveLength(4)
  })

  it('a change to the request after a preview discards the preview', async () => {
    const h = await written()
    h.controller.changeRequest()
    expect(h.state()).toMatchObject({ phase: PHASE.SETUP, retained: true })
    h.controller.editBrief({ weekCount: 6 })
    expect(h.state()).toMatchObject({ phase: PHASE.SETUP, program: null, retained: false })
    expect(h.state().brief.weekCount).toBe(6)
    h.controller.backToPreview()
    expect(h.state().phase).toBe(PHASE.SETUP)
  })

  it('an unchanged request lets the lifter go back to the preview', async () => {
    const h = await written()
    const program = h.state().program
    h.controller.changeRequest()
    h.controller.backToPreview()
    expect(h.state()).toMatchObject({ phase: PHASE.PREVIEW })
    expect(h.state().program).toBe(program)
  })

  it('a short request has no direction or new goal, whatever was chosen before', async () => {
    const h = await ready(harness())
    h.controller.editBrief({ direction: 'change_focus', goal: 'Run a 5k' })
    h.controller.editBrief({ weekCount: 2 })
    expect(h.state().brief).toMatchObject({ direction: 'build_on', goal: 'build a base', weekCount: 2 })
  })
})

describe('"Redo this week"', () => {
  it('replaces one week, leaves the others, and re-runs the checks', async () => {
    // Week 3 repeats week 2 exactly, and so does the engine's one attempt to fix it (attempts 1 and 2).
    const script = (call) => (call.requestType === 'program_week' && call.weekNumber === 3 && call.attempt <= 2 ? JSON.stringify(makeWeek(1)) : undefined)
    const h = await written({ script })
    expect(h.state().program.copiedWeeks).toEqual([2])
    const before = h.state().program
    const callsBefore = h.model.calls.length

    await h.controller.redoWeek(2)

    const after = h.state().program
    const redoCalls = h.model.calls.slice(callsBefore)
    expect(redoCalls.map((call) => [call.requestType, call.weekNumber])).toEqual([['program_week', 3]])
    expect(redoCalls[0].userPrompt).toContain('DO NOT REPEAT A WEEK') // the week the lifter did not like is shown as one not to repeat
    expect(after.weeks[2]).not.toEqual(before.weeks[2])
    expect(after.weeks[0]).toBe(before.weeks[0])
    expect(after.weeks[1]).toBe(before.weeks[1])
    expect(after.weeks[3]).toBe(before.weeks[3])
    expect(after.copiedWeeks).toEqual([]) // assessProgram ran again
    expect(h.state().redo).toEqual({})
    expect(h.state().phase).toBe(PHASE.PREVIEW)
  })

  it('shows the week busy while it is written and leaves the other weeks usable', async () => {
    const h = await written()
    h.model.calls.length = 0
    const redoing = h.controller.redoWeek(1)
    expect(h.state().redo).toEqual({ 1: expect.any(Number) })
    // A second week can be redone at the same time; the same week cannot be started twice.
    const other = h.controller.redoWeek(3)
    const again = h.controller.redoWeek(1)
    expect(Object.keys(h.state().redo).sort()).toEqual(['1', '3'])
    await Promise.all([redoing, other, again])
    expect(h.state().redo).toEqual({})
    expect(h.model.calls.filter((call) => call.weekNumber === 2)).toHaveLength(1)
    expect(h.model.calls.filter((call) => call.weekNumber === 4)).toHaveLength(1)
  })

  it('a redo that fails says so under that week and leaves the week as it was', async () => {
    const h = await written()
    const before = h.state().program
    h.model.calls.length = 0
    // Break the model for the redo only: its replies are not JSON.
    const original = h.generateWithLlm.getMockImplementation()
    h.generateWithLlm.mockImplementation(async (...args) => {
      if (args[3] === 'program_week') return { content: 'nope', usage: {} }
      return original(...args)
    })
    await h.controller.redoWeek(1)
    expect(h.state().program).toBe(before)
    expect(h.state().redoErrors[1]).toMatch(/Week 2 did not come out right/)
    expect(h.state().redo).toEqual({})
  })

  it('a redo in flight when the preview is thrown away changes nothing', async () => {
    let release
    const gate = new Promise((resolve) => { release = resolve })
    const h = await written()
    h.generateWithLlm.mockImplementationOnce(async (...args) => {
      await gate
      return h.model(args[3], args[1], args[2])
    })
    const redoing = h.controller.redoWeek(1)
    h.controller.changeRequest()
    h.controller.editBrief({ weekCount: 5 })
    release()
    await redoing
    expect(h.state().program).toBeNull()
    expect(h.state().redo).toEqual({})
  })
})

describe('saving', () => {
  it('saves in one call and reports it, when nothing is in the way', async () => {
    const h = await written()
    const program = h.state().program
    await h.controller.requestSave()

    expect(h.db.createProgramCycle).toHaveBeenCalledTimes(1)
    const args = h.db.createProgramCycle.mock.calls[0][0]
    expect(args).toMatchObject({ gymId: 'g1', name: 'Winter Strength Block', startWeek: 9, source: 'app' })
    expect(args.weeks).toHaveLength(4)
    expect(args.weeks[0]).toEqual(program.weeks[0])
    expect(h.afterSave).toHaveBeenCalledTimes(1)
    expect(h.afterSave.mock.calls[0][0]).toMatchObject({ cycle: { id: 'cycle-new' }, brief: { weekCount: 4, startWeek: 9 } })
    expect(h.state()).toMatchObject({ phase: PHASE.SAVED, saved: { id: 'cycle-new' } })
  })

  it('saves the program for the week the lifter chose, and reports and shows that week', async () => {
    const entry = { startWeek: 8 }
    const startChoice = describeStartChoice({ entry, actualCurrentWeek: 8, todayDayName: 'Saturday', workoutProgram: {}, programStartDate: '2026-10-05' })
    const h = harness({ brief: defaultBriefFor({ entry, previousProgram: PREVIOUS, startChoice }) })
    expect(h.state().brief.startWeek).toBe(9) // Saturday: this week's Monday is gone
    await h.controller.loadInsights()
    h.controller.editBrief({ startWeek: 8 }) // the lifter picks "This week"
    await h.controller.start()
    expect(h.controller.describeTarget().dateRange).toBe('Nov 23 to Dec 20')
    await h.controller.requestSave()

    expect(h.db.createProgramCycle.mock.calls[0][0]).toMatchObject({ startWeek: 8 })
    expect(h.afterSave.mock.calls[0][0].brief).toMatchObject({ startWeek: 8, weekCount: 4 })
    expect(h.state().saved).toMatchObject({ startWeek: 8 })
  })

  it('discards the preview when the start week changes, like any other change to the request', async () => {
    const h = await written()
    h.controller.changeRequest()
    h.controller.editBrief({ startWeek: 10 })
    expect(h.state()).toMatchObject({ phase: PHASE.SETUP, program: null, retained: false })
    h.controller.backToPreview()
    expect(h.state().phase).toBe(PHASE.SETUP)
    await h.controller.start()
    expect(h.state().runBrief.startWeek).toBe(10)
  })

  it('asks first when planned weeks are in the way, and saves only after the confirmation', async () => {
    const h = await written({ inputs: { workoutProgram: { 10: makeWeek(0) } } })
    await h.controller.requestSave()
    expect(h.state().confirm).toMatchObject({ steps: ['replace'], index: 0 })
    expect(h.db.createProgramCycle).not.toHaveBeenCalled()
    await h.controller.confirmStep()
    expect(h.db.createProgramCycle).toHaveBeenCalledTimes(1)
    expect(h.state().phase).toBe(PHASE.SAVED)
  })

  it('needs a second, explicit confirmation when this week or an earlier one has workouts', async () => {
    const h = await written({ inputs: { workoutProgram: { 8: makeWeek(0) }, actualCurrentWeek: 8 }, brief: defaultBriefFor({ entry: { startWeek: 8 }, previousProgram: PREVIOUS }) })
    await h.controller.requestSave()
    expect(h.state().confirm.steps).toEqual(['replace', 'logged'])
    await h.controller.confirmStep()
    expect(h.state().confirm).toMatchObject({ index: 1 })
    expect(h.db.createProgramCycle).not.toHaveBeenCalled()
    h.controller.cancelConfirm()
    expect(h.state()).toMatchObject({ phase: PHASE.PREVIEW, confirm: null })
    expect(h.db.createProgramCycle).not.toHaveBeenCalled()

    await h.controller.requestSave()
    await h.controller.confirmStep()
    await h.controller.confirmStep()
    expect(h.db.createProgramCycle).toHaveBeenCalledTimes(1)
  })

  it('tells what saving would replace, from what the app has in memory', async () => {
    const h = await written({ inputs: { workoutProgram: { 9: makeWeek(0), 11: makeWeek(1) }, cycles: [{ id: 'k', gymId: 'g1', name: 'Old Block', goal: null, startWeek: 7, weekCount: 4, source: 'app' }] } })
    const target = h.controller.describeTarget()
    expect(target.plannedWeeks).toEqual([9, 11])
    expect(target.replaceLines.join(' ')).toMatch(/"Old Block"/)
    expect(target.dateRange).toBe('Nov 30 to Dec 27')
  })

  it('keeps the preview when the save fails, with the function\'s message, and can save again', async () => {
    const createProgramCycle = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error('forbidden'), { code: '42501' }))
      .mockImplementation(async (args) => ({ id: 'cycle-new', gymId: args.gymId, name: args.name, goal: null, startWeek: args.startWeek, weekCount: args.weeks.length, source: 'app' }))
    const h = await written({ dbOverrides: { createProgramCycle } })
    const program = h.state().program
    await h.controller.requestSave()

    expect(h.state().phase).toBe(PHASE.PREVIEW)
    expect(h.state().program).toBe(program)
    expect(h.state().saveError).toMatchObject({ reason: 'not_owner' })
    expect(h.state().saveError.message).toMatch(/Only the owner of this gym/)
    expect(h.afterSave).not.toHaveBeenCalled()
    expect(h.logError.mock.calls.at(-1)[1]).toMatchObject({ operation: 'save', category: 'database' })

    await h.controller.requestSave()
    expect(h.state().phase).toBe(PHASE.SAVED)
  })

  it('says to sign in again when the session ran out, and keeps the preview', async () => {
    const expired = Object.assign(new Error('JWT expired'), { kind: 'auth', code: 'PGRST301' })
    const h = await written({ dbOverrides: { createProgramCycle: vi.fn().mockRejectedValue(expired) } })
    await h.controller.requestSave()
    expect(h.state().saveError.reason).toBe('session_expired')
    expect(h.state().saveError.message).toMatch(/Sign in again/)
    expect(h.state().program).not.toBeNull()
  })

  it('still counts the program as saved when only the refresh afterwards fails', async () => {
    const h = await written()
    h.afterSave.mockRejectedValueOnce(new Error('reload failed'))
    await h.controller.requestSave()
    expect(h.state().phase).toBe(PHASE.SAVED)
    expect(h.logError.mock.calls.at(-1)[1]).toMatchObject({ operation: 'afterSave' })
  })

  it('saves nothing for a program that is not in the preview', async () => {
    const h = await ready(harness())
    await h.controller.requestSave()
    expect(h.db.createProgramCycle).not.toHaveBeenCalled()
    expect(h.state().phase).toBe(PHASE.SETUP)
  })
})

describe('what is shown when the builder is closed and reopened', () => {
  it('stops reporting state changes once detached', async () => {
    const h = await ready(harness())
    h.controller.detach()
    h.states.length = 0
    h.controller.editBrief({ notes: 'x' })
    expect(h.states).toHaveLength(0)
    expect(h.state().brief.notes).toBe('x')
    // Attaching again hands over what changed in between, then reports as usual.
    h.controller.attach()
    expect(h.states.at(-1).brief.notes).toBe('x')
    h.controller.editBrief({ notes: 'xy' })
    expect(h.states.at(-1).brief.notes).toBe('xy')
  })
})

// Opened from "Program complete", the builder used to say "Review of your last program: None" and wrote
// without it. The review of the program that ended is read with the same read and the same model the
// review sheet uses, and feeds the prompt.
describe('the review of the program that just ended', () => {
  const ENDED = { id: 'c0', gymId: 'g1', name: 'Autumn Base Block', goal: 'build a base', startWeek: 4, weekCount: 4, source: 'app', createdBy: null, createdAt: null, reviewedAt: null }
  const trainingWeek = () => Object.fromEntries(['Monday', 'Wednesday', 'Friday'].map((day) => [day, { focus: 'Train', exercises: [{ name: 'Bench Press', sets: 3, reps: '5' }] }]))
  const DATA = {
    weeks: [4, 5, 6, 7].map((week) => ({ week_number: week, completed_days: ['Monday', 'Wednesday'], missed_days: [{ day_name: 'Friday', reason: 'travel' }], sets: [] })),
    maxes: {}, maxRows: [], baselineMaxRows: [], blockScores: [], truncated: false,
  }
  const options = (extra = {}) => ({
    reviewCycle: ENDED,
    inputs: { reviewLines: [], workoutProgram: { 4: trainingWeek(), 5: trainingWeek(), 6: trainingWeek(), 7: trainingWeek() } },
    dbOverrides: { getProgramReviewData: vi.fn(async () => DATA) },
    ...extra,
  })

  it('reads it once, holds the request until it arrives, and puts its lines in the prompt', async () => {
    const h = harness(options())
    expect(h.state().review.status).toBe('loading')
    await h.controller.loadInsights()
    expect(h.controller.start()).toBe(false)

    await h.controller.loadReview()
    await h.controller.loadReview()
    expect(h.db.getProgramReviewData).toHaveBeenCalledTimes(1)
    expect(h.db.getProgramReviewData).toHaveBeenCalledWith('u1', 'g1', expect.objectContaining({ fromWeek: 4, toWeek: 7 }))
    expect(h.state().review.status).toBe('ready')
    expect(h.state().review.lines[0]).toBe('Last program: Autumn Base Block, goal: build a base.')

    await h.controller.start()
    const prompt = h.model.calls[0].userPrompt
    expect(prompt).toContain('Last program: Autumn Base Block, goal: build a base.')
    expect(prompt).toContain('8 of 12 planned sessions done')
    expect(prompt).not.toContain('No review available.')
  })

  it.each([
    ['answers with nothing', () => null],
    ['throws', () => { throw new Error('network') }],
  ])('writes the program without a review, and logs it, when the read %s', async (_name, read) => {
    const h = harness(options({ dbOverrides: { getProgramReviewData: vi.fn(async () => read()) } }))
    await h.controller.loadInsights()
    await h.controller.loadReview()
    expect(h.state().review).toEqual({ status: 'failed', lines: [] })
    expect(h.logError).toHaveBeenCalled()

    await h.controller.start()
    expect(h.state().phase).toBe(PHASE.PREVIEW)
    expect(h.model.calls[0].userPrompt).toContain('No review available.')
  })

  it('reads nothing when the review came with the request (opened from the review) or there is no program to review', async () => {
    const given = harness(options({ reviewCycle: null, inputs: { reviewLines: ['11 of 16 sessions done'] } }))
    await given.controller.loadReview()
    expect(given.db.getProgramReviewData).not.toHaveBeenCalled()
    expect(given.state().review.status).toBe('none')

    const none = harness({ reviewCycle: null, dbOverrides: { getProgramReviewData: vi.fn() } })
    await none.controller.loadReview()
    expect(none.db.getProgramReviewData).not.toHaveBeenCalled()
    expect(none.controller.start()).toBe(false) // still waiting for the insights only
    await none.controller.loadInsights()
    expect(none.controller.start()).not.toBe(false)
  })
})

// An owner whose weeks were planned one at a time has no program to review. The builder reviews the weeks
// it hands the model as "the previous program" with the same read and the same model, given as a range.
describe('the review of recent weeks that belong to no program', () => {
  const RANGE = { name: 'Your recent training', startWeek: 4, weekCount: 4 }
  const trainingWeek = () => Object.fromEntries(['Monday', 'Wednesday', 'Friday'].map((day) => [day, { focus: 'Train', exercises: [{ name: 'Bench Press', sets: 3, reps: '5' }] }]))
  const DATA = {
    weeks: [4, 5, 6, 7].map((week) => ({ week_number: week, completed_days: ['Monday', 'Wednesday', 'Friday'], missed_days: [], sets: [] })),
    maxes: {}, maxRows: [], baselineMaxRows: [], blockScores: [], truncated: false,
  }
  const options = (extra = {}) => ({
    reviewRange: RANGE,
    inputs: { reviewLines: [], workoutProgram: { 4: trainingWeek(), 5: trainingWeek(), 6: trainingWeek(), 7: trainingWeek() } },
    dbOverrides: { getProgramReviewData: vi.fn(async () => DATA) },
    ...extra,
  })

  it('reads exactly those weeks once, holds the request for it, and puts its lines in the prompt', async () => {
    const h = harness(options())
    expect(h.state().review.status).toBe('loading')
    await h.controller.loadInsights()
    expect(h.controller.start()).toBe(false)

    await h.controller.loadReview()
    await h.controller.loadReview()
    expect(h.db.getProgramReviewData).toHaveBeenCalledTimes(1)
    expect(h.db.getProgramReviewData).toHaveBeenCalledWith('u1', 'g1', expect.objectContaining({ fromWeek: 4, toWeek: 7 }))
    expect(h.state().review.lines[0]).toBe('Last program: Your recent training.')

    await h.controller.start()
    const prompt = h.model.calls[0].userPrompt
    expect(prompt).toContain('Last program: Your recent training.')
    expect(prompt).toContain('12 of 12 planned sessions done')
    expect(prompt).not.toContain('No review available.')
  })

  it('costs only the review when the read fails', async () => {
    const h = harness(options({ dbOverrides: { getProgramReviewData: vi.fn(async () => { throw new Error('network') }) } }))
    await h.controller.loadInsights()
    await h.controller.loadReview()
    expect(h.state().review).toEqual({ status: 'failed', lines: [] })
    expect(h.logError).toHaveBeenCalled()
    await h.controller.start()
    expect(h.state().phase).toBe(PHASE.PREVIEW)
    expect(h.model.calls[0].userPrompt).toContain('No review available.')
  })

  it('writes nothing: it only reads', async () => {
    const h = harness(options())
    await h.controller.loadInsights()
    await h.controller.loadReview()
    expect(h.db.createProgramCycle).not.toHaveBeenCalled()
  })

  it('reviews a named program instead of the range when both are given', async () => {
    const named = harness(options({ reviewCycle: { id: 'c0', name: 'Named', goal: '', startWeek: 4, weekCount: 4 } }))
    await named.controller.loadReview()
    expect(named.db.getProgramReviewData).toHaveBeenCalledTimes(1)
    expect(named.state().review.lines[0]).toBe('Last program: Named.')
  })
})
