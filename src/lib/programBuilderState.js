import { announcedProgramName, resumeFrom } from './programBuilderFlow'

/**
 * The screen flow of the next-program builder as a state machine, in plain functions (a reducer),
 * so every transition is decided and tested here and the hook only runs the effects.
 *
 *   setup -> generating -> preview -> saving -> saved
 *               |   ^         |  ^       |
 *               v   |         |  +-------+  (a failed save returns to the preview, which is kept)
 *            failed -+        v
 *               |          setup  (Change the request: the preview waits until the request changes)
 *               v
 *            cancelled (Stop: nothing saved)
 *
 * Two kinds of staleness are handled here, not in the hook:
 *   - a generation run has an id; a late reply from a run that was stopped, replaced or left is
 *     ignored (the engine cannot recall a request it has sent);
 *   - a redo of one week has its own token, so a week redone twice, or redone and then discarded
 *     with the preview, cannot overwrite what is on screen now.
 */

export const PHASE = Object.freeze({
  SETUP: 'setup',
  GENERATING: 'generating',
  PREVIEW: 'preview',
  SAVING: 'saving',
  SAVED: 'saved',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
})

const NO_PROGRESS = Object.freeze({ event: null, programName: '' })

export function initialState(brief, { review = 'none' } = {}) {
  return {
    phase: PHASE.SETUP,
    brief,
    // The request the program on screen (or the run in flight) was made from.
    runBrief: null,
    runId: 0,
    progress: NO_PROGRESS,
    program: null,
    // A preview kept while the lifter edits the request; dropped by the first real change.
    retained: false,
    // Weeks being written again: { [weekIndex]: token }, and what went wrong with one.
    redo: {},
    redoErrors: {},
    redoSeq: 0,
    failure: null,
    confirm: null,
    saveError: null,
    saved: null,
    askDiscard: false,
    // The recent-training read the prompt uses. The request waits for it to settle; a failed read does
    // not block the program, which is then written without that history (and the screen says so).
    insights: { status: 'loading', bundle: null },
    // The review of the program this one follows, when the builder has to read it itself ('none' when it
    // came with the request, or there is nothing to review). Same rule as the insights.
    review: { status: review, lines: [] },
  }
}

const withoutKey = (record, key) => {
  const { [key]: _removed, ...rest } = record
  return rest
}

const briefEquals = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// What a new run starts from: nothing of the old program, the failure or the redo state.
const freshRun = (state, { brief, resume = null }) => ({
  ...state,
  phase: PHASE.GENERATING,
  brief,
  runBrief: brief,
  runId: state.runId + 1,
  progress: { event: null, programName: resume?.outline?.name ?? '' },
  program: null,
  retained: false,
  redo: {},
  redoErrors: {},
  failure: null,
  confirm: null,
  saveError: null,
  askDiscard: false,
})

/**
 * @param {object} state
 * @param {{ type: string, [key: string]: any }} action
 * Actions that need a run id carry the id the hook was given by `state.runId` at the time it sent the
 * request (`runId`); a mismatch means the reply is stale and nothing changes.
 */
export function builderReducer(state, action) {
  switch (action.type) {
    // The lifter changed the request. Allowed while setting up; anything that actually changes it
    // drops a kept preview, because that program answers a request that no longer exists.
    case 'EDIT_BRIEF': {
      if (state.phase !== PHASE.SETUP && state.phase !== PHASE.CANCELLED) return state
      if (briefEquals(state.brief, action.brief)) return state
      return {
        ...state,
        phase: PHASE.SETUP,
        brief: action.brief,
        program: null,
        retained: false,
        redo: {},
        redoErrors: {},
        failure: null,
        saveError: null,
      }
    }

    // "Write my program" (and "Try again" with `resume`, and "More variety" with forceVariety).
    case 'START': {
      if (state.phase === PHASE.GENERATING || state.phase === PHASE.SAVING) return state
      return freshRun(state, { brief: action.brief ?? state.brief, resume: action.resume ?? null })
    }

    case 'PROGRESS': {
      if (state.phase !== PHASE.GENERATING || action.runId !== state.runId) return state
      return {
        ...state,
        progress: {
          event: action.event,
          programName: announcedProgramName(action.event) || state.progress.programName,
        },
      }
    }

    // The engine finished: `result` is generateProgram's result.
    case 'RUN_DONE': {
      if (state.phase !== PHASE.GENERATING || action.runId !== state.runId) return state
      const { result } = action
      if (result.ok) {
        return {
          ...state,
          phase: PHASE.PREVIEW,
          program: {
            name: result.program.name,
            goal: result.program.goal,
            weeks: result.program.weeks,
            outline: result.outline,
            filledRestDays: result.filledRestDays,
            variety: result.variety,
            varietyText: result.varietyText,
            copiedWeeks: result.copiedWeeks,
            regeneratedWeeks: result.regeneratedWeeks,
          },
          failure: null,
        }
      }
      if (result.reason === 'cancelled') return { ...state, phase: PHASE.CANCELLED, failure: null }
      return { ...state, phase: PHASE.FAILED, failure: result }
    }

    // "Stop", or closing during a run: the run is dropped and its late reply with it.
    case 'STOP': {
      if (state.phase !== PHASE.GENERATING) return state
      return { ...state, phase: PHASE.CANCELLED, runId: state.runId + 1, failure: null, askDiscard: false }
    }

    // "Try again": a new run that keeps what the failed one wrote. The hook reads the resume data
    // with `resumeData(state)` before dispatching, so the reducer stays free of effects.
    case 'RETRY': {
      if (state.phase !== PHASE.FAILED || !state.failure) return state
      return freshRun(state, { brief: state.runBrief ?? state.brief, resume: resumeFrom(state.failure) })
    }

    // "More variety": a fresh run (the outline is asked for again; weeks written for the old one
    // would not follow the new one) with the flag set.
    case 'MORE_VARIETY': {
      if (state.phase !== PHASE.PREVIEW) return state
      return freshRun(state, { brief: { ...(state.runBrief ?? state.brief), forceVariety: true } })
    }

    // "Redo this week": per-week busy state; the other weeks stay usable.
    case 'REDO_START': {
      if (state.phase !== PHASE.PREVIEW || !state.program || state.redo[action.weekIndex] !== undefined) return state
      const token = state.redoSeq + 1
      return {
        ...state,
        redoSeq: token,
        redo: { ...state.redo, [action.weekIndex]: token },
        redoErrors: withoutKey(state.redoErrors, action.weekIndex),
      }
    }

    // `program` is the program with the week replaced and the checks re-run (withRedoneWeek).
    case 'REDO_DONE': {
      if (state.redo[action.weekIndex] !== action.token || !state.program) return state
      return { ...state, program: action.program, redo: withoutKey(state.redo, action.weekIndex) }
    }

    case 'REDO_FAILED': {
      if (state.redo[action.weekIndex] !== action.token) return state
      return {
        ...state,
        redo: withoutKey(state.redo, action.weekIndex),
        // A stop is not an error worth a sentence under the week.
        redoErrors: action.message ? { ...state.redoErrors, [action.weekIndex]: action.message } : state.redoErrors,
      }
    }

    // "Change the request": back to setup. A preview is kept (and can be returned to) until the
    // request changes; a failure's partial weeks are not, because they were written for this request.
    case 'CHANGE_REQUEST': {
      if (![PHASE.PREVIEW, PHASE.FAILED, PHASE.CANCELLED].includes(state.phase)) return state
      const keepPreview = state.phase === PHASE.PREVIEW && Boolean(state.program)
      return {
        ...state,
        phase: PHASE.SETUP,
        retained: keepPreview,
        program: keepPreview ? state.program : null,
        failure: null,
        confirm: null,
        saveError: null,
      }
    }

    case 'BACK_TO_PREVIEW': {
      if (state.phase !== PHASE.SETUP || !state.retained || !state.program) return state
      return { ...state, phase: PHASE.PREVIEW, retained: false }
    }

    // "Save program". `steps` come from describeTargetRange: none saves at once; otherwise each
    // step is a confirmation the lifter must pass, in order.
    case 'REQUEST_SAVE': {
      if (state.phase !== PHASE.PREVIEW || !state.program || Object.keys(state.redo).length > 0) return state
      const steps = action.steps ?? []
      if (steps.length === 0) return { ...state, phase: PHASE.SAVING, confirm: null, saveError: null }
      return { ...state, confirm: { steps, index: 0 }, saveError: null }
    }

    case 'CONFIRM_STEP': {
      if (state.phase !== PHASE.PREVIEW || !state.confirm) return state
      const index = state.confirm.index + 1
      if (index >= state.confirm.steps.length) return { ...state, phase: PHASE.SAVING, confirm: null }
      return { ...state, confirm: { ...state.confirm, index } }
    }

    case 'CANCEL_CONFIRM':
      return state.confirm ? { ...state, confirm: null } : state

    case 'SAVE_DONE': {
      if (state.phase !== PHASE.SAVING) return state
      return { ...state, phase: PHASE.SAVED, saved: action.cycle }
    }

    // A failed save keeps the preview: nothing the lifter chose is lost.
    case 'SAVE_FAILED': {
      if (state.phase !== PHASE.SAVING) return state
      return { ...state, phase: PHASE.PREVIEW, confirm: null, saveError: { reason: action.reason, message: action.message } }
    }

    case 'INSIGHTS_LOADED':
      return { ...state, insights: { status: 'ready', bundle: action.bundle } }

    case 'INSIGHTS_FAILED':
      return { ...state, insights: { status: 'failed', bundle: null } }

    case 'REVIEW_LOADED':
      return { ...state, review: { status: 'ready', lines: action.lines } }

    case 'REVIEW_FAILED':
      return { ...state, review: { status: 'failed', lines: [] } }

    case 'ASK_DISCARD':
      return { ...state, askDiscard: true }

    case 'KEEP_EDITING':
      return state.askDiscard ? { ...state, askDiscard: false } : state

    default:
      return state
  }
}

/**
 * Whether closing now would lose something, so the builder asks "Discard this program?" first.
 * A run in flight, a program that is not saved (on screen, or kept behind "Change the request") and
 * the weeks of a failed run all count. Saving cannot be closed over at all (`canClose`).
 */
export function needsDiscardConfirm(state) {
  if (state.phase === PHASE.GENERATING) return true
  if (state.phase === PHASE.PREVIEW) return true
  if (state.phase === PHASE.SETUP && state.retained) return true
  if (state.phase === PHASE.FAILED) return (state.failure?.weeksDone ?? []).some(Boolean)
  return false
}

/** The words of the "Discard this program?" question, for what would be lost. */
export function describeDiscard(state) {
  const base = { title: 'Discard this program?', discard: 'Discard', keep: 'Keep editing' }
  if (state.phase === PHASE.GENERATING) return { ...base, body: 'The request is stopped and nothing is saved.', keep: 'Keep writing' }
  if (state.phase === PHASE.FAILED) return { ...base, body: 'The weeks that were written are lost.', keep: 'Go back' }
  return { ...base, body: 'It has not been saved. If you leave now it is gone.', keep: 'Go back' }
}

/** Closing is refused while the save is in flight: it cannot be recalled, and its outcome must be seen. */
export const canClose = (state) => state.phase !== PHASE.SAVING

/** Whether any week is being written again (the save waits for them). */
export const isRedoing = (state) => Object.keys(state.redo).length > 0
