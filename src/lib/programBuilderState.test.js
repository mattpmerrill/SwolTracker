import { describe, expect, it } from 'vitest'
import { builderReducer, canClose, describeDiscard, initialState, isRedoing, needsDiscardConfirm, PHASE } from './programBuilderState'

const BRIEF = { direction: 'build_on', goal: 'Bigger squat', weekCount: 4, startWeek: 9, notes: '', forceVariety: false }
const week = (n) => ({ Monday: { focus: `W${n}`, exercises: [{ name: 'Squat', sets: 3, reps: '5' }] } })
const OUTLINE = { name: 'Winter Block', goal: 'g', split: [], weeks: [], accessories: [] }
const ok = (overrides = {}) => ({
  ok: true,
  program: { name: 'Winter Block', goal: 'g', weeks: [week(1), week(2), week(3), week(4)] },
  outline: OUTLINE,
  filledRestDays: [[], [], [], []],
  variety: { newShare: 0.5 },
  varietyText: { level: 'good', headline: '50% new', detail: '' },
  copiedWeeks: [],
  regeneratedWeeks: [],
  usage: {},
  ...overrides,
})
const failed = (overrides = {}) => ({
  ok: false, stage: 'week', weekIndex: 2, reason: 'timeout', message: 'The AI took too long on week 3. Try again.',
  weeksDone: [week(1), week(2), null, null], filledRestDays: [[], ['Sunday'], [], []], outline: OUTLINE, usage: {}, ...overrides,
})

const run = (state, ...actions) => actions.reduce(builderReducer, state)
const generating = (brief = BRIEF) => run(initialState(brief), { type: 'START' })
const previewing = () => run(generating(), { type: 'RUN_DONE', runId: 1, result: ok() })

describe('setup -> generating', () => {
  it('starts in setup with the request and nothing else', () => {
    const state = initialState(BRIEF)
    expect(state).toMatchObject({ phase: PHASE.SETUP, brief: BRIEF, program: null, failure: null, retained: false, runId: 0 })
    expect(needsDiscardConfirm(state)).toBe(false)
  })

  it('START begins a numbered run from the request on screen', () => {
    const state = generating()
    expect(state).toMatchObject({ phase: PHASE.GENERATING, runId: 1, runBrief: BRIEF })
    expect(state.progress).toEqual({ event: null, programName: '' })
  })

  it('cannot start twice at once, nor while saving', () => {
    const state = generating()
    expect(builderReducer(state, { type: 'START' })).toBe(state)
    const saving = run(previewing(), { type: 'REQUEST_SAVE', steps: [] })
    expect(builderReducer(saving, { type: 'START' })).toBe(saving)
  })

  it('shows progress, and keeps the program name the outline event announced', () => {
    const outline = { stage: 'outline', weeksDone: 0, weekCount: 4, label: 'Planned: Winter Block' }
    const week1 = { stage: 'week', weeksDone: 1, weekCount: 4, label: 'Week 1 of 4 ready' }
    const state = run(generating(), { type: 'PROGRESS', runId: 1, event: outline }, { type: 'PROGRESS', runId: 1, event: week1 })
    expect(state.progress).toEqual({ event: week1, programName: 'Winter Block' })
  })

  it('ignores progress from a run that is no longer the current one', () => {
    const state = generating()
    expect(builderReducer(state, { type: 'PROGRESS', runId: 99, event: { stage: 'week', weeksDone: 1 } })).toBe(state)
  })
})

describe('generating -> preview', () => {
  it('a finished run becomes the preview, with the checks the engine made', () => {
    const state = previewing()
    expect(state.phase).toBe(PHASE.PREVIEW)
    expect(state.program).toMatchObject({ name: 'Winter Block', goal: 'g', copiedWeeks: [], regeneratedWeeks: [], outline: OUTLINE })
    expect(state.program.weeks).toHaveLength(4)
    expect(needsDiscardConfirm(state)).toBe(true)
  })

  it('ignores a reply from a run that was replaced or stopped', () => {
    const state = generating()
    expect(builderReducer(state, { type: 'RUN_DONE', runId: 0, result: ok() })).toBe(state)
    const stopped = builderReducer(state, { type: 'STOP' })
    expect(builderReducer(stopped, { type: 'RUN_DONE', runId: 1, result: ok() })).toBe(stopped)
  })
})

describe('stop and cancel', () => {
  it('Stop ends the run as cancelled, with nothing kept, and a late reply is ignored', () => {
    const state = run(generating(), { type: 'STOP' })
    expect(state).toMatchObject({ phase: PHASE.CANCELLED, program: null, failure: null })
    expect(state.runId).toBe(2)
    expect(builderReducer(state, { type: 'RUN_DONE', runId: 1, result: failed({ reason: 'cancelled' }) })).toBe(state)
  })

  it('a run the engine reports as cancelled is cancelled, not failed', () => {
    const state = run(generating(), { type: 'RUN_DONE', runId: 1, result: failed({ reason: 'cancelled', weeksDone: [null, null, null, null] }) })
    expect(state.phase).toBe(PHASE.CANCELLED)
    expect(state.failure).toBeNull()
  })

  it('Stop only means something while generating', () => {
    const state = initialState(BRIEF)
    expect(builderReducer(state, { type: 'STOP' })).toBe(state)
  })

  it('from cancelled the lifter can start again or change the request', () => {
    const cancelled = run(generating(), { type: 'STOP' })
    expect(run(cancelled, { type: 'START' }).phase).toBe(PHASE.GENERATING)
    expect(run(cancelled, { type: 'CHANGE_REQUEST' }).phase).toBe(PHASE.SETUP)
  })
})

describe('failed, and Try again', () => {
  const afterFailure = () => run(generating(), { type: 'PROGRESS', runId: 1, event: { stage: 'outline', weeksDone: 0, weekCount: 4, label: 'Planned: Winter Block' } }, { type: 'RUN_DONE', runId: 1, result: failed() })

  it('keeps the engine\'s result, with what it finished, for the failure screen', () => {
    const state = afterFailure()
    expect(state.phase).toBe(PHASE.FAILED)
    expect(state.failure.weeksDone.filter(Boolean)).toHaveLength(2)
    expect(state.failure.message).toMatch(/took too long/)
    expect(needsDiscardConfirm(state)).toBe(true) // two weeks are written and would be lost
  })

  it('a failure that wrote nothing can be left without asking', () => {
    const state = run(generating(), { type: 'RUN_DONE', runId: 1, result: failed({ weeksDone: [null, null, null, null] }) })
    expect(needsDiscardConfirm(state)).toBe(false)
  })

  it('Try again starts a new run and the run can resume from the failure, which the hook reads first', () => {
    const before = afterFailure()
    const after = builderReducer(before, { type: 'RETRY' })
    expect(after).toMatchObject({ phase: PHASE.GENERATING, runId: before.runId + 1, failure: null })
    // The outline's name is known before the first new event, so the screen does not flash empty.
    expect(after.progress.programName).toBe('Winter Block')
  })

  it('is refused when there is no failure to resume', () => {
    const state = initialState(BRIEF)
    expect(builderReducer(state, { type: 'RETRY' })).toBe(state)
  })

  it('Change the request leaves the failure behind (its weeks were written for the old request)', () => {
    const state = run(afterFailure(), { type: 'CHANGE_REQUEST' })
    expect(state).toMatchObject({ phase: PHASE.SETUP, failure: null, program: null, retained: false })
  })
})

describe('preview: more variety', () => {
  it('starts a fresh run from the same request with forceVariety, and the old program is gone', () => {
    const state = run(previewing(), { type: 'MORE_VARIETY' })
    expect(state).toMatchObject({ phase: PHASE.GENERATING, program: null, runId: 2 })
    expect(state.runBrief).toEqual({ ...BRIEF, forceVariety: true })
    expect(state.brief.forceVariety).toBe(true)
  })

  it('only from a preview', () => {
    const state = generating()
    expect(builderReducer(state, { type: 'MORE_VARIETY' })).toBe(state)
  })
})

describe('preview: redo this week', () => {
  const withProgram = () => previewing()
  const redone = { ...withProgram().program, weeks: [week(1), week('2b'), week(3), week(4)], copiedWeeks: [] }

  it('marks only that week busy, with its own token', () => {
    const state = run(withProgram(), { type: 'REDO_START', weekIndex: 1 })
    expect(state.redo).toEqual({ 1: 1 })
    expect(isRedoing(state)).toBe(true)
    const two = builderReducer(state, { type: 'REDO_START', weekIndex: 3 })
    expect(two.redo).toEqual({ 1: 1, 3: 2 })
  })

  it('refuses a second redo of the same week while one is running', () => {
    const state = run(withProgram(), { type: 'REDO_START', weekIndex: 1 })
    expect(builderReducer(state, { type: 'REDO_START', weekIndex: 1 })).toBe(state)
  })

  it('replaces the program with the one that has the week and the re-run checks, and clears the busy mark', () => {
    const state = run(withProgram(), { type: 'REDO_START', weekIndex: 1 }, { type: 'REDO_DONE', weekIndex: 1, token: 1, program: redone })
    expect(state.program).toBe(redone)
    expect(state.redo).toEqual({})
    expect(state.phase).toBe(PHASE.PREVIEW)
  })

  it('ignores a redo that finishes after the preview was discarded or the week was redone again', () => {
    const started = run(withProgram(), { type: 'REDO_START', weekIndex: 1 })
    const discarded = run(started, { type: 'MORE_VARIETY' })
    expect(builderReducer(discarded, { type: 'REDO_DONE', weekIndex: 1, token: 1, program: redone })).toBe(discarded)
  })

  it('a failed redo shows its sentence under that week and leaves the program as it was', () => {
    const state = run(withProgram(), { type: 'REDO_START', weekIndex: 2 }, { type: 'REDO_FAILED', weekIndex: 2, token: 1, message: 'Week 3 did not come out right.' })
    expect(state.redo).toEqual({})
    expect(state.redoErrors).toEqual({ 2: 'Week 3 did not come out right.' })
    expect(state.program.weeks[2]).toEqual(week(3))
    // Starting it again clears the old sentence.
    expect(builderReducer(state, { type: 'REDO_START', weekIndex: 2 }).redoErrors).toEqual({})
  })

  it('a stopped redo leaves no sentence', () => {
    const state = run(withProgram(), { type: 'REDO_START', weekIndex: 2 }, { type: 'REDO_FAILED', weekIndex: 2, token: 1, message: '' })
    expect(state.redoErrors).toEqual({})
  })

  it('the save waits for a week that is being written', () => {
    const state = run(withProgram(), { type: 'REDO_START', weekIndex: 1 })
    expect(builderReducer(state, { type: 'REQUEST_SAVE', steps: [] })).toBe(state)
  })
})

describe('change the request', () => {
  it('keeps the preview behind the form, and can return to it while the request is unchanged', () => {
    const setup = run(previewing(), { type: 'CHANGE_REQUEST' })
    expect(setup).toMatchObject({ phase: PHASE.SETUP, retained: true })
    expect(setup.program).not.toBeNull()
    expect(needsDiscardConfirm(setup)).toBe(true)
    expect(builderReducer(setup, { type: 'EDIT_BRIEF', brief: BRIEF })).toBe(setup) // same request: nothing changes
    const back = builderReducer(setup, { type: 'BACK_TO_PREVIEW' })
    expect(back).toMatchObject({ phase: PHASE.PREVIEW, retained: false })
    expect(back.program).toBe(setup.program)
  })

  it('a change to the request discards the preview', () => {
    const edited = run(previewing(), { type: 'CHANGE_REQUEST' }, { type: 'EDIT_BRIEF', brief: { ...BRIEF, weekCount: 6 } })
    expect(edited).toMatchObject({ phase: PHASE.SETUP, program: null, retained: false, brief: { ...BRIEF, weekCount: 6 } })
    expect(builderReducer(edited, { type: 'BACK_TO_PREVIEW' })).toBe(edited)
    expect(needsDiscardConfirm(edited)).toBe(false)
  })

  it('the request cannot be edited while a program is being written or saved', () => {
    const state = generating()
    expect(builderReducer(state, { type: 'EDIT_BRIEF', brief: { ...BRIEF, weekCount: 6 } })).toBe(state)
  })

  it('writing again from the form starts a fresh run with the new request', () => {
    const edited = run(previewing(), { type: 'CHANGE_REQUEST' }, { type: 'EDIT_BRIEF', brief: { ...BRIEF, weekCount: 6 } }, { type: 'START' })
    expect(edited).toMatchObject({ phase: PHASE.GENERATING, program: null, runId: 2 })
    expect(edited.runBrief.weekCount).toBe(6)
  })

  it('editing after a stop goes back to setup with the new request', () => {
    const state = run(generating(), { type: 'STOP' }, { type: 'EDIT_BRIEF', brief: { ...BRIEF, notes: 'x' } })
    expect(state).toMatchObject({ phase: PHASE.SETUP })
  })
})

describe('saving', () => {
  it('goes straight to saving when nothing is in the way', () => {
    expect(run(previewing(), { type: 'REQUEST_SAVE', steps: [] })).toMatchObject({ phase: PHASE.SAVING, confirm: null })
  })

  it('asks each confirmation step in order before saving', () => {
    const asked = run(previewing(), { type: 'REQUEST_SAVE', steps: ['replace', 'logged'] })
    expect(asked).toMatchObject({ phase: PHASE.PREVIEW, confirm: { steps: ['replace', 'logged'], index: 0 } })
    const second = builderReducer(asked, { type: 'CONFIRM_STEP' })
    expect(second).toMatchObject({ phase: PHASE.PREVIEW, confirm: { index: 1 } })
    expect(builderReducer(second, { type: 'CONFIRM_STEP' })).toMatchObject({ phase: PHASE.SAVING, confirm: null })
  })

  it('one step saves after one confirmation', () => {
    const state = run(previewing(), { type: 'REQUEST_SAVE', steps: ['replace'] }, { type: 'CONFIRM_STEP' })
    expect(state.phase).toBe(PHASE.SAVING)
  })

  it('cancelling a confirmation goes back to the preview with nothing changed', () => {
    const state = run(previewing(), { type: 'REQUEST_SAVE', steps: ['replace'] }, { type: 'CANCEL_CONFIRM' })
    expect(state).toMatchObject({ phase: PHASE.PREVIEW, confirm: null })
    expect(builderReducer(state, { type: 'CANCEL_CONFIRM' })).toBe(state)
  })

  it('a confirmation that was never asked cannot be confirmed', () => {
    const state = previewing()
    expect(builderReducer(state, { type: 'CONFIRM_STEP' })).toBe(state)
  })

  it('a saved program ends the flow with the cycle that was created', () => {
    const cycle = { id: 'c9', name: 'Winter Block' }
    const state = run(previewing(), { type: 'REQUEST_SAVE', steps: [] }, { type: 'SAVE_DONE', cycle })
    expect(state).toMatchObject({ phase: PHASE.SAVED, saved: cycle })
  })

  it('a failed save keeps the preview, with the function\'s message, and the lifter can save again', () => {
    const saving = run(previewing(), { type: 'REQUEST_SAVE', steps: [] })
    const state = builderReducer(saving, { type: 'SAVE_FAILED', reason: 'network', message: 'Could not reach the server, so nothing was saved.' })
    expect(state).toMatchObject({ phase: PHASE.PREVIEW, saveError: { reason: 'network', message: 'Could not reach the server, so nothing was saved.' } })
    expect(state.program).toBe(saving.program)
    expect(run(state, { type: 'REQUEST_SAVE', steps: [] }).phase).toBe(PHASE.SAVING)
    expect(run(state, { type: 'REQUEST_SAVE', steps: [] }).saveError).toBeNull()
  })

  it('a save result that arrives outside the saving phase is ignored', () => {
    const state = previewing()
    expect(builderReducer(state, { type: 'SAVE_DONE', cycle: {} })).toBe(state)
    expect(builderReducer(state, { type: 'SAVE_FAILED', reason: 'x', message: 'y' })).toBe(state)
  })

  it('cannot be closed while it is in flight', () => {
    const saving = run(previewing(), { type: 'REQUEST_SAVE', steps: [] })
    expect(canClose(saving)).toBe(false)
    expect(canClose(previewing())).toBe(true)
    expect(canClose(run(saving, { type: 'SAVE_DONE', cycle: {} }))).toBe(true)
  })
})

describe('closing and the discard question', () => {
  it('asks while a run is in flight and for an unsaved preview, never for a fresh form or a saved program', () => {
    expect(needsDiscardConfirm(initialState(BRIEF))).toBe(false)
    expect(needsDiscardConfirm(generating())).toBe(true)
    expect(needsDiscardConfirm(previewing())).toBe(true)
    expect(needsDiscardConfirm(run(previewing(), { type: 'REQUEST_SAVE', steps: [] }, { type: 'SAVE_DONE', cycle: {} }))).toBe(false)
    expect(needsDiscardConfirm(run(generating(), { type: 'STOP' }))).toBe(false)
  })

  it('remembers the question until it is answered', () => {
    const asked = run(previewing(), { type: 'ASK_DISCARD' })
    expect(asked.askDiscard).toBe(true)
    expect(builderReducer(asked, { type: 'KEEP_EDITING' }).askDiscard).toBe(false)
  })

  it('says what would be lost, for each place the question can come from', () => {
    expect(describeDiscard(generating())).toMatchObject({ title: 'Discard this program?', body: 'The request is stopped and nothing is saved.', discard: 'Discard', keep: 'Keep writing' })
    expect(describeDiscard(previewing()).body).toBe('It has not been saved. If you leave now it is gone.')
    const retained = run(previewing(), { type: 'CHANGE_REQUEST' })
    expect(describeDiscard(retained).body).toBe('It has not been saved. If you leave now it is gone.')
    const failure = run(generating(), { type: 'RUN_DONE', runId: 1, result: failed() })
    expect(describeDiscard(failure)).toMatchObject({ body: 'The weeks that were written are lost.', keep: 'Go back' })
  })

  it('Stop clears a pending question: the run is over', () => {
    expect(run(generating(), { type: 'ASK_DISCARD' }, { type: 'STOP' }).askDiscard).toBe(false)
  })
})

describe('the recent-training read', () => {
  it('starts loading, and ends ready or failed without touching the flow', () => {
    expect(initialState(BRIEF).insights).toEqual({ status: 'loading', bundle: null })
    const bundle = { history: { summary: 's' }, overload: { recommendations: [] } }
    expect(run(initialState(BRIEF), { type: 'INSIGHTS_LOADED', bundle }).insights).toEqual({ status: 'ready', bundle })
    const failedRead = run(initialState(BRIEF), { type: 'INSIGHTS_FAILED' })
    expect(failedRead.insights).toEqual({ status: 'failed', bundle: null })
    expect(failedRead.phase).toBe(PHASE.SETUP)
  })
})

describe('unknown actions and impossible transitions', () => {
  it('leave the state exactly as it was', () => {
    const state = initialState(BRIEF)
    for (const action of [{ type: 'NOPE' }, { type: 'BACK_TO_PREVIEW' }, { type: 'REQUEST_SAVE', steps: [] }, { type: 'REDO_START', weekIndex: 0 }, { type: 'CHANGE_REQUEST' }]) {
      expect(builderReducer(state, action)).toBe(state)
    }
  })
})
