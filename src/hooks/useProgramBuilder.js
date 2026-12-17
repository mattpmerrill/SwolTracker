import { useEffect, useMemo, useRef, useState } from 'react'
import { db } from '../lib/supabase'
import { generateWithLlm } from '../lib/llm'
import { logError } from '../lib/errorService'
import { reloadProgram } from '../lib/reloadProgram'
import { createBuilderController } from '../lib/programBuilderController'
import {
  buildGenerationContext,
  defaultBriefFor,
  describeBriefProblems,
  describeCoachInputs,
  describeReviewSource,
  describeStartChoice,
  effectiveReviewLines,
  openingStartWeek,
  resolvePreviousProgram,
  resolveTrainingDays,
  savedMessage,
  weeksByNumber,
  landingAfterSave,
} from '../lib/programBuilderFlow'
import { reviewLinesFor } from '../lib/programReview'
import { needsDiscardConfirm, canClose } from '../lib/programBuilderState'

/**
 * The next-program builder for React: the controller (all the decisions and effects, in
 * programBuilderController.js) plus what only React can do, which is hold its state, hand it the
 * lifter's data as it is now, and clean up when the builder closes. Loaded with the builder's chunk.
 *
 * @param {object} props
 * @param {{ startWeek: number, weekCount?: number, notes?: string, cycle?: object, review?: object, firstProgram?: boolean }} props.entry
 * @param {string} props.userId
 * @param {string} props.gymId the gym the program is saved to
 * @param {object} props.profile the lifter's profile row (goals, training days, name)
 * @param {object} props.profiles every group member's profile with `maxes`
 * @param {string[]} props.equipment
 * @param {object} props.workoutProgram weeks in memory, keyed by program week number
 * @param {object[]} props.cycles
 * @param {number} props.actualCurrentWeek
 * @param {string} props.programStartDate
 * @param {string} props.todayDayName the lifter's day name, from the clock the workout screen uses
 * @param {Function} props.setWorkoutProgram
 * @param {Function} props.applyProgramCycles
 * @param {Function} props.setCurrentWeek
 * @param {Function} props.setCurrentDay
 * @param {{ success: Function }} props.toast
 */
export function useProgramBuilder({
  entry, userId, gymId, profile, profiles, equipment, workoutProgram, cycles,
  actualCurrentWeek, programStartDate, todayDayName, setWorkoutProgram, applyProgramCycles, setCurrentWeek, setCurrentDay, toast,
}) {
  // This week or next, when the entry points at the week that is already under way. The default it
  // holds is read once, for the first request; the options only label the two choices.
  const startChoice = useMemo(
    () => describeStartChoice({ entry, actualCurrentWeek, todayDayName, workoutProgram, programStartDate }),
    [entry, actualCurrentWeek, todayDayName, workoutProgram, programStartDate],
  )
  const reviewLines = useMemo(() => reviewLinesFor(entry.review ?? null), [entry.review])

  const [state, setState] = useState(null)
  // The previous program is what the lifter trained before the week the new program starts at, which is
  // the request's start week and not the entry's: the default is next week when this one already has
  // training, and that week is then the most recent one. It follows "This week / Next week" too, so the
  // model is told about the weeks before the request it is sent. `state` is null only until the first
  // render has attached, when the request still starts at its default.
  const startWeek = state?.brief.startWeek ?? openingStartWeek({ entry, startChoice })
  const previousProgramAt = (week) => resolvePreviousProgram({ cycle: entry.cycle ?? null, cycles, workoutProgram, startWeek: week })
  const previousProgram = useMemo(
    () => resolvePreviousProgram({ cycle: entry.cycle ?? null, cycles, workoutProgram, startWeek }),
    [entry, cycles, workoutProgram, startWeek],
  )

  // What the controller reads each time it needs the lifter's data: always the latest render's.
  const inputs = {
    userId, gymId, profile, profiles, equipment, previousProgram, previousProgramAt, reviewLines, workoutProgram, cycles,
    actualCurrentWeek, programStartDate,
  }
  const inputsRef = useRef(inputs)
  inputsRef.current = inputs
  const effects = { setWorkoutProgram, applyProgramCycles, setCurrentWeek, setCurrentDay, toast, programStartDate, actualCurrentWeek, todayDayName }
  const effectsRef = useRef(effects)
  effectsRef.current = effects

  const controllerRef = useRef(null)
  // Fixed when the builder opens, like what the controller reads: the weeks reviewed when no program was
  // named and the previous program is the lifter's recent weeks (planned one at a time, in no program).
  // They are those of the default start week; switching "This week / Next week" does not read the review
  // again, so it can cover one week more or less than the previous program the model is told about.
  const reviewRangeRef = useRef(null)
  if (!controllerRef.current) {
    if (!entry.review && !entry.cycle && previousProgram?.range) reviewRangeRef.current = { ...previousProgram.range, name: previousProgram.name }
    controllerRef.current = createBuilderController({
      brief: defaultBriefFor({ entry, previousProgram, startChoice }),
      // "Program complete" opens the builder with the program that ended but without its review: read it here.
      reviewCycle: entry.review ? null : entry.cycle ?? null,
      reviewRange: reviewRangeRef.current,
      onChange: (next) => setState(next),
      getInputs: () => inputsRef.current,
      deps: {
        db,
        generateWithLlm,
        logError,
        // The program is saved. Re-read it so the weeks and the program label show at once; when the
        // read fails the weeks are merged in from memory, so the lifter still sees what they saved.
        afterSave: async ({ cycle, brief, program }) => {
          const now = effectsRef.current
          const reloaded = await reloadProgram({ programGymId: cycle.gymId, setWorkoutProgram: now.setWorkoutProgram, applyProgramCycles: now.applyProgramCycles })
          if (!reloaded) now.setWorkoutProgram((prev) => ({ ...prev, ...weeksByNumber({ startWeek: brief.startWeek, weeks: program.weeks }) }))
          // The new program's first week on a training day, not on today's weekday (which may be a rest day).
          const landing = landingAfterSave({ startWeek: brief.startWeek, actualCurrentWeek: now.actualCurrentWeek, todayDayName: now.todayDayName, firstWeek: program.weeks[0] })
          if (landing) {
            now.setCurrentWeek(landing.week)
            now.setCurrentDay(landing.day)
          }
          now.toast.success(savedMessage({ name: cycle.name, weekCount: cycle.weekCount, startWeek: brief.startWeek, programStartDate: now.programStartDate }))
        },
      },
    })
  }
  const controller = controllerRef.current
  useEffect(() => {
    controller.attach()
    controller.loadInsights()
    controller.loadReview()
    return () => controller.detach()
  }, [controller])

  const current = state ?? controller.getState()

  const context = useMemo(
    () => buildGenerationContext({ profile, profiles, equipment, previousProgram, insights: current.insights.bundle, reviewLines: effectiveReviewLines({ given: reviewLines, review: current.review }) }),
    [profile, profiles, equipment, previousProgram, current.insights.bundle, reviewLines, current.review],
  )
  const trainingDaysSource = resolveTrainingDays({ profile, previousProgram }).source
  const coachInputs = useMemo(
    () => describeCoachInputs({ context, trainingDaysSource, insightsStatus: current.insights.status, reviewStatus: current.review.status, reviewRange: reviewRangeRef.current }),
    [context, trainingDaysSource, current.insights.status, current.review.status],
  )
  const problems = useMemo(() => describeBriefProblems(current.brief, previousProgram), [current.brief, previousProgram])

  // What saving would replace is read from the app's data as it is now, so a program that arrives
  // while the preview is open (a refresh) is counted.
  const target = current.runBrief ? controller.describeTarget() : null

  const actions = useMemo(() => ({
    editBrief: (patch) => controller.editBrief(patch),
    start: () => controller.start(),
    stop: () => controller.stop(),
    retry: () => controller.retry(),
    moreVariety: () => controller.moreVariety(),
    changeRequest: () => controller.changeRequest(),
    backToPreview: () => controller.backToPreview(),
    redoWeek: (index) => controller.redoWeek(index),
    requestSave: () => controller.requestSave(),
    confirmStep: () => controller.confirmStep(),
    cancelConfirm: () => controller.cancelConfirm(),
    askDiscard: () => controller.askDiscard(),
    keepEditing: () => controller.keepEditing(),
  }), [controller])

  return {
    state: current,
    // Opened for someone with no program yet: the screens use first-program wording.
    firstProgram: entry.firstProgram === true,
    previousProgram,
    reviewLines,
    startChoice,
    coachInputs,
    // What the setup footer says while the review is read ("Reading your last 4 weeks...").
    reviewReading: describeReviewSource(reviewRangeRef.current).reading,
    problems,
    target,
    programStartDate,
    actions,
    discardNeeded: needsDiscardConfirm(current),
    closable: canClose(current),
  }
}
