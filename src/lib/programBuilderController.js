import { ErrorCategory, ErrorSeverity } from './errorService'
import { generateProgram, regenerateWeek, saveGeneratedProgram } from './programBuilder'
import {
  buildGenerationContext,
  changeBrief,
  describeBriefProblems,
  describeTargetRange,
  effectiveReviewLines,
  followPreviousProgram,
  resumeFrom,
  withRedoneWeek,
} from './programBuilderFlow'
import { builderReducer, initialState, PHASE } from './programBuilderState'
import { buildProgramReview, programFromWeekRange, reviewLinesFor, reviewReadArgs } from './programReview'

/**
 * The effects of the next-program builder, as one plain object with no React in it: it owns the
 * state (through `builderReducer`), runs the engine, aborts what the lifter stops, and saves. The hook
 * (useProgramBuilder) only hands it the current inputs and shows its state, so the flow can be run
 * end to end in a test with a scripted model.
 *
 * Usage logging: nothing is logged from here. /api/llm records every request it serves, success or
 * failure, with its tokens and model (api/llm.js), so a log from the browser would count each one twice
 * in the admin totals.
 *
 * @param {object} args
 * @param {object} args.brief the request to start from (defaultBriefFor)
 * @param {object|null} [args.reviewCycle] the program that just ended when the request did not come with its
 *   review ("Program complete"): `loadReview` reads and summarizes it with the review sheet's own read and model
 * @param {{ name: string, startWeek: number, weekCount: number } | null} [args.reviewRange] the same, for weeks that
 *   belong to no program (the previous program is the lifter's recent weeks): the review is read for exactly those
 *   weeks. A named `reviewCycle` wins.
 * @param {(state: object) => void} args.onChange called with every new state
 * @param {() => object} args.getInputs the lifter's data as it is now: `{ userId, gymId, profile, profiles,
 *   equipment, previousProgram, previousProgramAt, reviewLines, workoutProgram, cycles, actualCurrentWeek,
 *   programStartDate }`. `previousProgramAt(startWeek)` is the previous program for another start week (optional:
 *   without it a change of start week leaves the request's goal alone)
 * @param {object} args.deps `db`, `generateWithLlm`, `logError`, `afterSave({ cycle, brief, program })`
 *   (reload the program, show the week, toast: the app's business, not the flow's)
 */
export function createBuilderController({ brief, reviewCycle = null, reviewRange = null, onChange, getInputs, deps }) {
  // What the review is of: a program, or a run of weeks that is not one (never stored, no id).
  const reviewSubject = reviewCycle ?? (reviewRange ? programFromWeekRange(reviewRange) : null)
  let state = initialState(brief, { review: reviewSubject ? 'loading' : 'none' })
  let attached = false
  let insightsRequested = false
  let reviewRequested = false
  // The context the program on screen was written from; "redo this week" and the checks reuse it.
  let runContext = null
  let runAbort = null
  const redoAborts = new Set()

  const dispatch = (action) => {
    const next = builderReducer(state, action)
    if (next === state) return
    state = next
    if (attached) onChange(state)
  }

  const report = (operation, message, originalError, context = {}, category = ErrorCategory.LLM, severity = ErrorSeverity.WARNING) => {
    // Not awaited: the log write must never hold the flow up, and logError handles its own failures.
    deps.logError(deps.db, {
      category,
      message,
      severity,
      userId: getInputs().userId,
      component: 'programBuilderController.js',
      operation,
      originalError,
      context,
    })
  }

  // ---------------------------------------------------------------------------------------------
  // Context and model
  // ---------------------------------------------------------------------------------------------

  const makeContext = () => {
    const inputs = getInputs()
    return buildGenerationContext({
      profile: inputs.profile,
      profiles: inputs.profiles,
      equipment: inputs.equipment,
      previousProgram: inputs.previousProgram,
      insights: state.insights.bundle,
      reviewLines: effectiveReviewLines({ given: inputs.reviewLines, review: state.review }),
    })
  }

  // The provider is read once per run. generateWithLlm logs its own failures when given `db`.
  const makeLlm = async (signal) => {
    const provider = await deps.db.getLlmProvider()
    const { userId } = getInputs()
    return (requestType, systemPrompt, userPrompt) =>
      deps.generateWithLlm(provider, systemPrompt, userPrompt, requestType, deps.db, userId, signal)
  }

  // ---------------------------------------------------------------------------------------------
  // Runs
  // ---------------------------------------------------------------------------------------------

  async function run(runId, resume) {
    const controller = new AbortController()
    runAbort = controller
    let result
    try {
      const context = makeContext()
      const llm = await makeLlm(controller.signal)
      // The run may have been stopped while the provider was read.
      if (state.runId !== runId) return
      runContext = context
      result = await generateProgram({
        brief: state.runBrief,
        context,
        llm,
        signal: controller.signal,
        resume,
        onProgress: (event) => dispatch({ type: 'PROGRESS', runId, event }),
      })
    } catch (error) {
      // The engine reports expected failures as results; this is the provider read or something unforeseen.
      report('run', error?.message || 'run failed', error)
      result = {
        ok: false,
        stage: 'input',
        reason: 'error',
        message: 'Could not start writing the program. Check your connection and try again.',
        weeksDone: [],
        filledRestDays: [],
      }
    }
    if (state.runId !== runId) return
    if (!result.ok && result.reason !== 'cancelled') {
      report('run', result.message, null, { reason: result.reason, stage: result.stage })
    }
    dispatch({ type: 'RUN_DONE', runId, result })
  }

  // ---------------------------------------------------------------------------------------------
  // What the screens call
  // ---------------------------------------------------------------------------------------------

  const api = {
    getState: () => state,

    /** The hook calls these around mount and unmount. Detaching aborts everything in flight. */
    attach() {
      attached = true
      // Whatever changed while detached (React mounts, unmounts and mounts a component again in development).
      onChange(state)
    },
    detach() {
      attached = false
      runAbort?.abort()
      redoAborts.forEach((controller) => controller.abort())
      redoAborts.clear()
    },

    /** Read the recent training once. The request waits for it; a failure only costs the history. */
    async loadInsights() {
      if (insightsRequested) return
      insightsRequested = true
      const { userId, gymId } = getInputs()
      try {
        const bundle = await deps.db.getTrainingInsightsBundle(userId, gymId, 4)
        dispatch({ type: 'INSIGHTS_LOADED', bundle })
      } catch (error) {
        report('loadInsights', error?.message || 'training history failed', error, {}, ErrorCategory.DATABASE)
        dispatch({ type: 'INSIGHTS_FAILED' })
      }
    },

    /**
     * Read the review of the program that just ended, once, for the prompt. The request waits for it; a
     * failed read only costs the review. Not at app start: it runs when the builder opens, and only
     * for a request that did not come with a review.
     */
    async loadReview() {
      if (!reviewSubject || reviewRequested) return
      reviewRequested = true
      const { userId, gymId, workoutProgram, programStartDate, actualCurrentWeek } = getInputs()
      try {
        const data = await deps.db.getProgramReviewData(userId, gymId, reviewReadArgs({ cycle: reviewSubject, programStartDate, actualCurrentWeek }))
        if (!data) throw new Error('The review data could not be read')
        const review = buildProgramReview({ cycle: reviewSubject, data, workoutProgram, programStartDate, actualCurrentWeek })
        dispatch({ type: 'REVIEW_LOADED', lines: reviewLinesFor(review) })
      } catch (error) {
        report('loadReview', error?.message || 'program review failed', error, {}, ErrorCategory.DATABASE)
        dispatch({ type: 'REVIEW_FAILED' })
      }
    },

    editBrief(patch) {
      const { previousProgram, previousProgramAt } = getInputs()
      let brief = changeBrief(state.brief, patch, previousProgram)
      // `previousProgram` is still the one of the old start week here: the render that follows the change has not happened.
      if ('startWeek' in patch && previousProgramAt) brief = followPreviousProgram(brief, { before: previousProgram, after: previousProgramAt(brief.startWeek) })
      dispatch({ type: 'EDIT_BRIEF', brief })
    },

    /** "Write my program". Refused (nothing sent) while the request has problems or history or the review is loading. */
    start() {
      if (state.insights.status === 'loading' || state.review.status === 'loading') return false
      if (Object.keys(describeBriefProblems(state.brief, getInputs().previousProgram)).length > 0) return false
      if (state.phase !== PHASE.SETUP && state.phase !== PHASE.CANCELLED) return false
      dispatch({ type: 'START' })
      return run(state.runId, null)
    },

    /** "Try again" after a failure: the weeks and outline that were written are kept. */
    retry() {
      if (state.phase !== PHASE.FAILED || !state.failure) return false
      const resume = resumeFrom(state.failure)
      dispatch({ type: 'RETRY' })
      return run(state.runId, resume)
    },

    /** "More variety": a new run from the same request with the flag set. */
    moreVariety() {
      if (state.phase !== PHASE.PREVIEW) return false
      dispatch({ type: 'MORE_VARIETY' })
      return run(state.runId, null)
    },

    /** "Stop": the request is aborted, nothing is saved, and the reply of the stopped run is ignored. */
    stop() {
      if (state.phase !== PHASE.GENERATING) return
      runAbort?.abort()
      dispatch({ type: 'STOP' })
    },

    changeRequest: () => dispatch({ type: 'CHANGE_REQUEST' }),
    backToPreview: () => dispatch({ type: 'BACK_TO_PREVIEW' }),
    askDiscard: () => dispatch({ type: 'ASK_DISCARD' }),
    keepEditing: () => dispatch({ type: 'KEEP_EDITING' }),
    cancelConfirm: () => dispatch({ type: 'CANCEL_CONFIRM' }),

    /** "Redo this week": one week is written again; the others stay usable and the checks are re-run. */
    async redoWeek(weekIndex) {
      if (state.phase !== PHASE.PREVIEW || state.redo[weekIndex] !== undefined) return
      dispatch({ type: 'REDO_START', weekIndex })
      const token = state.redo[weekIndex]
      if (token === undefined) return
      const controller = new AbortController()
      redoAborts.add(controller)
      try {
        const llm = await makeLlm(controller.signal)
        const { program, runBrief } = state
        const result = await regenerateWeek({
          brief: runBrief,
          context: runContext,
          outline: program.outline,
          weeks: program.weeks,
          weekIndex,
          llm,
          signal: controller.signal,
        })
        if (!result.ok) {
          if (result.reason !== 'cancelled') report('redoWeek', result.message, null, { reason: result.reason, weekIndex })
          dispatch({ type: 'REDO_FAILED', weekIndex, token, message: result.reason === 'cancelled' ? '' : result.message })
          return
        }
        // Applied to the program as it is now: another week may have been redone while this one ran.
        const current = state.program
        if (!current) return
        dispatch({
          type: 'REDO_DONE',
          weekIndex,
          token,
          program: withRedoneWeek({ program: current, weekIndex, week: result.week, filledRestDays: result.filledRestDays, context: runContext }),
        })
      } catch (error) {
        report('redoWeek', error?.message || 'redo failed', error, { weekIndex })
        dispatch({ type: 'REDO_FAILED', weekIndex, token, message: 'Could not write this week again. Try again.' })
      } finally {
        redoAborts.delete(controller)
      }
    },

    /** "Save program": straight to saving when nothing is in the way, else the confirmation steps. */
    requestSave() {
      dispatch({ type: 'REQUEST_SAVE', steps: api.describeTarget()?.confirmSteps ?? [] })
      return state.phase === PHASE.SAVING ? save() : undefined
    },

    confirmStep() {
      dispatch({ type: 'CONFIRM_STEP' })
      return state.phase === PHASE.SAVING ? save() : undefined
    },

    /** What saving the program on screen would replace (null when there is no program). */
    describeTarget() {
      const { runBrief } = state
      if (!runBrief) return null
      const inputs = getInputs()
      return describeTargetRange({
        startWeek: runBrief.startWeek,
        weekCount: runBrief.weekCount,
        workoutProgram: inputs.workoutProgram,
        cycles: inputs.cycles,
        actualCurrentWeek: inputs.actualCurrentWeek,
        programStartDate: inputs.programStartDate,
      })
    },
  }

  // ---------------------------------------------------------------------------------------------
  // Saving
  // ---------------------------------------------------------------------------------------------

  async function save() {
    const { runBrief, program } = state
    const { gymId } = getInputs()
    const result = await saveGeneratedProgram({
      db: deps.db,
      gymId,
      brief: runBrief,
      program: { name: program.name, goal: program.goal, weeks: program.weeks },
    })
    if (!result.ok) {
      report('save', result.message, result.error ?? null, { reason: result.reason }, ErrorCategory.DATABASE, ErrorSeverity.ERROR)
      dispatch({ type: 'SAVE_FAILED', reason: result.reason, message: result.message })
      return
    }
    try {
      await deps.afterSave({ cycle: result.cycle, brief: runBrief, program })
    } catch (error) {
      // The program is saved; only the refresh failed. The app re-reads it on the next load.
      report('afterSave', error?.message || 'refresh after save failed', error, {}, ErrorCategory.DATABASE)
    }
    dispatch({ type: 'SAVE_DONE', cycle: result.cycle })
  }

  return api
}
