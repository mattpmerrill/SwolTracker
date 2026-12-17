import { cycleEndWeek, findOverlappingCycles } from '../../shared/program-cycle'
import { PROGRAM_DAYS } from '../../shared/checkin-contract'
import { formatDate, getWeekDates } from '../utils/date'
import { weekDateRange } from '../utils/programWeekLabel'
import { PROGRAM_GOAL_MAX, SHORT_PROGRAM_MAX_WEEKS } from './programBrief'
import { assessProgram } from './programBuilder'
import { isLateInWeek } from './programContinuity'
import { aiNotesSchema } from './validation'

/**
 * The decisions behind the next-program builder, as plain functions: which program this one follows,
 * what goes to the model, the defaults of the request, what saving would replace, and the words for
 * progress and the preview. The screens only lay the results out.
 *
 * Loaded with the builder's chunk and nowhere else (it imports the engine).
 */

const MIN_REAL_PROGRAM_WEEKS = SHORT_PROGRAM_MAX_WEEKS + 1
const MAX_WEEKS = 12
const DEFAULT_WEEKS = 4
const NEUTRAL_PREVIOUS_NAME = 'Your recent training'
const NEUTRAL_PREVIOUS_MAX_WEEKS = 4

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`

/** The character limit of the notes field: the one aiNotesSchema enforces, so the counter cannot disagree. */
export const notesLimit = () => aiNotesSchema.unwrap().maxLength

/** True when a stored week has at least one day with exercises. A rest-only week is not "planned". */
export function weekHasTraining(week) {
  if (!isRecord(week)) return false
  return PROGRAM_DAYS.some((day) => isRecord(week[day]) && Array.isArray(week[day].exercises) && week[day].exercises.length > 0)
}

/** The training days a set of stored weeks used, in week order. */
function daysTrainedIn(weeks) {
  const used = new Set()
  for (const week of weeks) {
    if (!isRecord(week)) continue
    for (const day of PROGRAM_DAYS) {
      if (isRecord(week[day]) && Array.isArray(week[day].exercises) && week[day].exercises.length > 0) used.add(day)
    }
  }
  return PROGRAM_DAYS.filter((day) => used.has(day))
}

// ---------------------------------------------------------------------------------------------
// The program this one follows
// ---------------------------------------------------------------------------------------------

const weeksFromMemory = (workoutProgram, first, last) => {
  const weeks = []
  for (let week = first; week <= last; week += 1) {
    if (isRecord(workoutProgram?.[week])) weeks.push(workoutProgram[week])
  }
  return weeks
}

// `lastWeek` cuts a program that is still running at the start week down to what came before it.
function fromCycle(cycle, workoutProgram, lastWeek = cycleEndWeek(cycle)) {
  return {
    name: cycle.name,
    goal: cycle.goal || '',
    weeks: weeksFromMemory(workoutProgram, cycle.startWeek, lastWeek),
    // The program's real length, which can be more than the weeks that are in memory.
    weekCount: cycle.weekCount,
    cycleId: cycle.id,
    range: null,
  }
}

/**
 * The program the new one follows, from what the app has in memory:
 *   1. the cycle the caller names (the review and "Program complete" know which one just ended);
 *   2. otherwise the program that is still running at `startWeek` (it began before it and has trained
 *      weeks before it), with only its weeks before `startWeek`: the lifter is inside it, and the model
 *      is told its name and goal instead of weeks that look like no program;
 *   3. otherwise up to the last 4 planned weeks that come after the most recent cycle that ended
 *      before `startWeek` (or, with no such cycle, any before `startWeek`), under a neutral name:
 *      weeks planned one at a time belong to no program, and they are what the lifter trained most
 *      recently, so they win over an older program;
 *   4. otherwise the most recent cycle that ended before `startWeek`;
 *   5. otherwise null: this is a first program.
 * `range` is set only for the neutral name: the run of weeks a review of it covers (null for a program,
 * a running one included: the builder reads a review only for weeks that belong to no program).
 * @returns {{ name: string, goal: string, weeks: object[], weekCount: number, cycleId: string|null,
 *   range: { startWeek: number, weekCount: number } | null } | null}
 */
export function resolvePreviousProgram({ cycle = null, cycles = [], workoutProgram, startWeek }) {
  if (cycle) return fromCycle(cycle, workoutProgram)

  let latest = null
  let running = null
  for (const candidate of Array.isArray(cycles) ? cycles : []) {
    if (!isRecord(candidate) || !Number.isInteger(candidate.startWeek) || !Number.isInteger(candidate.weekCount)) continue
    if (cycleEndWeek(candidate) >= startWeek) {
      if (candidate.startWeek < startWeek) running = candidate
      continue
    }
    if (!latest || cycleEndWeek(candidate) > cycleEndWeek(latest)) latest = candidate
  }

  if (running && weeksFromMemory(workoutProgram, running.startWeek, startWeek - 1).some(weekHasTraining)) {
    return fromCycle(running, workoutProgram, startWeek - 1)
  }

  const afterLatest = latest ? cycleEndWeek(latest) : 0
  const planned = Object.keys(workoutProgram ?? {})
    .map(Number)
    .filter((week) => Number.isInteger(week) && week > afterLatest && week < startWeek && weekHasTraining(workoutProgram[week]))
    .sort((a, b) => a - b)
    .slice(-NEUTRAL_PREVIOUS_MAX_WEEKS)
  if (planned.length === 0) return latest ? fromCycle(latest, workoutProgram) : null
  return {
    name: NEUTRAL_PREVIOUS_NAME,
    goal: '',
    weeks: planned.map((week) => workoutProgram[week]),
    weekCount: planned.length,
    cycleId: null,
    // The weeks a review of these has to cover: from the first to the last, skipped weeks included.
    range: { startWeek: planned[0], weekCount: planned[planned.length - 1] - planned[0] + 1 },
  }
}

/**
 * The words after "After" under the setup title. A program keeps its name; weeks that were in no
 * program have only the neutral label, which starts a sentence elsewhere and sits mid-sentence here.
 * @returns {{ name: string, goal: string } | null}
 */
export function describeFollows(previousProgram) {
  if (!previousProgram) return null
  const neutral = previousProgram.cycleId === null && previousProgram.name === NEUTRAL_PREVIOUS_NAME
  return {
    name: neutral ? NEUTRAL_PREVIOUS_NAME.charAt(0).toLowerCase() + NEUTRAL_PREVIOUS_NAME.slice(1) : previousProgram.name,
    goal: previousProgram.goal || '',
  }
}

// ---------------------------------------------------------------------------------------------
// What goes to the model
// ---------------------------------------------------------------------------------------------

// Goal ids are snake case ('fat_burn'); the model reads a label.
const goalLabel = (id) => String(id).trim().replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())

/**
 * The training days: the profile's, and when it has none, the days the previous program trained on.
 * `source` says which, so the setup screen can tell the lifter where the days came from.
 * @returns {{ days: string[], source: 'profile' | 'previous_program' | 'none' }}
 */
export function resolveTrainingDays({ profile, previousProgram }) {
  const fromProfile = Array.isArray(profile?.workout_days) ? profile.workout_days.filter((day) => typeof day === 'string' && day.trim()) : []
  if (fromProfile.length > 0) return { days: fromProfile, source: 'profile' }
  const fromProgram = daysTrainedIn(previousProgram?.weeks ?? [])
  if (fromProgram.length > 0) return { days: fromProgram, source: 'previous_program' }
  return { days: [], source: 'none' }
}

/**
 * Reduce what db.getTrainingInsightsBundle returned to what the prompt takes. A failed or missing
 * read is the same as no history: the program is then written without it, and the setup screen says so.
 */
export function normalizeInsights(bundle) {
  const summary = typeof bundle?.history?.summary === 'string' ? bundle.history.summary : ''
  const recommendations = Array.isArray(bundle?.overload?.recommendations) ? bundle.overload.recommendations : []
  return {
    summary,
    recommendations: recommendations.map((item) => (typeof item === 'string' ? item : item?.message)).filter((line) => typeof line === 'string' && line.trim()),
  }
}

/**
 * The review lines the prompt carries: the ones the request came with (opened from the review), else
 * the ones the builder read itself for the program that just ended.
 */
export const effectiveReviewLines = ({ given, review }) => (Array.isArray(given) && given.length > 0 ? given : review.lines)

/**
 * The object `programContextSchema` takes (generateProgram validates it again). Athletes are every
 * member of the group: a percentage in the program applies to each lifter's own max.
 * `insights` is what db.getTrainingInsightsBundle returned, or null when that read failed.
 */
export function buildGenerationContext({ profile, profiles, equipment, previousProgram, insights, reviewLines }) {
  const people = Object.values(profiles ?? {}).filter((person) => isRecord(person) && typeof person.name === 'string' && person.name.trim())
  const athletes = (people.length > 0 ? people : [profile].filter((person) => isRecord(person) && person.name))
    .map((person) => ({ name: person.name, maxes: isRecord(person.maxes) ? person.maxes : {} }))
  const normalized = normalizeInsights(insights)
  return {
    profileName: profile?.name || 'Athlete',
    goals: (Array.isArray(profile?.fitness_goals) ? profile.fitness_goals : []).map(goalLabel),
    trainingDays: resolveTrainingDays({ profile, previousProgram }).days,
    equipment: Array.isArray(equipment) ? equipment : [],
    athletes,
    previousProgram: previousProgram
      ? { name: previousProgram.name, goal: previousProgram.goal, weeks: previousProgram.weeks }
      : null,
    trainingHistorySummary: normalized.summary,
    overloadRecommendations: normalized.recommendations,
    reviewLines: Array.isArray(reviewLines) ? reviewLines : [],
  }
}

/**
 * The words for the review the builder reads itself: of the last program, or, when the lifter's last
 * weeks were planned one at a time, of those weeks ("Review of your last 4 weeks").
 * @param {{ weekCount: number } | null} [range] the run of weeks reviewed; null for a program
 * @returns {{ label: string, reading: string }}
 */
export function describeReviewSource(range = null) {
  if (!Number.isInteger(range?.weekCount) || range.weekCount < 1) {
    return { label: 'Review of your last program', reading: 'Reading your last program...' }
  }
  const span = range.weekCount === 1 ? 'week' : `${range.weekCount} weeks`
  return { label: `Review of your last ${span}`, reading: `Reading your last ${span}...` }
}

/**
 * What "What the coach will use" lists: every input that goes to the model, each as one line, and
 * the two the lifter can fix (goals, training days) flagged when they are missing.
 * @param {object} args
 * @param {object} args.context the object from buildGenerationContext
 * @param {'profile'|'previous_program'|'none'} args.trainingDaysSource
 * @param {'loading'|'ready'|'failed'} args.insightsStatus
 * @param {'none'|'loading'|'ready'|'failed'} [args.reviewStatus] the builder's own read of the last program's review
 * @param {{ weekCount: number } | null} [args.reviewRange] set when that review is of recent weeks in no program
 * @returns {Array<{ key: string, label: string, value: string, missing?: boolean }>}
 */
export function describeCoachInputs({ context, trainingDaysSource, insightsStatus, reviewStatus = 'none', reviewRange = null }) {
  const source = describeReviewSource(reviewRange)
  const liftCount = new Set(context.athletes.flatMap((athlete) => Object.keys(athlete.maxes))).size
  const recommendations = context.overloadRecommendations.length
  const insightsText = {
    loading: 'Reading your recent training...',
    failed: 'Could not be read, so the program is written without it',
  }[insightsStatus]
  return [
    { key: 'goals', label: 'Goals', value: context.goals.length > 0 ? context.goals.join(', ') : 'Not set', missing: context.goals.length === 0 },
    {
      key: 'days',
      label: 'Training days',
      value: context.trainingDays.length > 0
        ? `${context.trainingDays.map((day) => day.slice(0, 3)).join(', ')}${trainingDaysSource === 'previous_program' ? ' (from your last program)' : ''}`
        : 'Not set',
      missing: context.trainingDays.length === 0,
    },
    { key: 'equipment', label: 'Equipment', value: context.equipment.length === 0 ? 'None listed' : plural(context.equipment.length, 'item') },
    {
      key: 'maxes',
      label: 'Maxes',
      value: liftCount === 0
        ? 'None recorded'
        : `${plural(liftCount, 'lift')}${context.athletes.length > 1 ? `, for ${context.athletes.length} lifters` : ''}`,
    },
    {
      key: 'review',
      label: source.label,
      value: {
        loading: source.reading,
        failed: 'Could not be read, so the program is written without it',
      }[reviewStatus] ?? (context.reviewLines.length > 0 ? plural(context.reviewLines.length, 'line') : 'None (not opened from a review)'),
    },
    {
      key: 'history',
      label: 'Recent training',
      value: insightsText ?? 'Summary of your last 4 weeks',
    },
    {
      key: 'overload',
      label: 'Overload recommendations',
      value: insightsText ?? (recommendations > 0 ? plural(recommendations, 'recommendation') : 'None right now'),
    },
  ]
}

// ---------------------------------------------------------------------------------------------
// The request
// ---------------------------------------------------------------------------------------------

const clampWeeks = (count) => Math.min(MAX_WEEKS, Math.max(1, Math.round(count)))

/** A 1- or 2-week request: "plan my next week", with no direction to choose. */
export const isShortRequest = (brief) => brief.weekCount <= SHORT_PROGRAM_MAX_WEEKS

// "Nov 23 to 29" or "Nov 30 to Dec 6": one program week, in the words of the start choice.
function weekSpanText(programStartDate, week) {
  if (!programStartDate) return ''
  const { start, end } = getWeekDates(programStartDate, week)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return ''
  return `${formatDate(start)} to ${start.getMonth() === end.getMonth() ? end.getDate() : formatDate(end)}`
}

/**
 * Whether the lifter chooses when the program starts, and which choice starts selected.
 *
 * The entry's start week is the actual current week when nothing is planned ahead (an empty week, or a
 * program that ended some weeks ago: nextProgramStartWeek). A program that starts on a Monday that is
 * already gone wastes its first week, so the lifter is offered this week or the next one. An entry
 * that already points at a future week has nothing to choose.
 *
 * The default is next week when it is Thursday or later (the same days as the week-end prompt, so one
 * definition of "late") or when this week already has workouts (this week would replace them). A short
 * request keeps this week unless that would replace workouts: the lifter asked for this week.
 *
 * @param {object} args
 * @param {{ startWeek: number, weekCount?: number }} args.entry
 * @param {number} args.actualCurrentWeek
 * @param {string} args.todayDayName the lifter's own day name, from the same clock the workout screen uses
 * @param {object} args.workoutProgram weeks in memory, keyed by program week number
 * @param {string} args.programStartDate
 * @returns {{ options: Array<{ key: 'this'|'next', startWeek: number, label: string }>, defaultStartWeek: number } | null}
 */
export function describeStartChoice({ entry, actualCurrentWeek, todayDayName, workoutProgram, programStartDate }) {
  if (!Number.isInteger(actualCurrentWeek) || entry?.startWeek !== actualCurrentWeek) return null
  const short = Number.isFinite(entry.weekCount) && clampWeeks(entry.weekCount) <= SHORT_PROGRAM_MAX_WEEKS
  const thisWeekHasTraining = weekHasTraining(workoutProgram?.[actualCurrentWeek])
  const next = thisWeekHasTraining || (!short && isLateInWeek(todayDayName))
  const label = (prefix, week) => {
    const span = weekSpanText(programStartDate, week)
    return span ? `${prefix} (${span})` : prefix
  }
  return {
    options: [
      { key: 'this', startWeek: actualCurrentWeek, label: label('This week', actualCurrentWeek) },
      { key: 'next', startWeek: actualCurrentWeek + 1, label: label('Next week', actualCurrentWeek + 1) },
    ],
    defaultStartWeek: next ? actualCurrentWeek + 1 : actualCurrentWeek,
  }
}

/**
 * The week the request starts at when the builder opens: the start choice's default, else the entry's
 * week. One definition for the brief and for the previous program, which has to be resolved against the
 * week the new program starts at, not the week the builder was opened at (they differ when the default
 * is next week).
 */
export const openingStartWeek = ({ entry, startChoice = null }) => startChoice?.defaultStartWeek ?? entry.startWeek

/**
 * The request the setup screen starts with.
 * @param {object} args
 * @param {{ startWeek: number, weekCount?: number, notes?: string }} args.entry what opened the builder
 * @param {{ goal: string, weekCount: number } | null} args.previousProgram
 * @param {{ defaultStartWeek: number } | null} [args.startChoice] describeStartChoice; without one the entry's week is the start
 */
export function defaultBriefFor({ entry, previousProgram, startChoice = null }) {
  const asked = Number.isFinite(entry?.weekCount) ? clampWeeks(entry.weekCount) : null
  // A real program is as long as the one it follows (clamped to a real program's 3 to 12 weeks).
  const likePrevious = previousProgram ? Math.min(MAX_WEEKS, Math.max(MIN_REAL_PROGRAM_WEEKS, previousProgram.weekCount)) : DEFAULT_WEEKS
  return {
    direction: 'build_on',
    goal: previousProgram?.goal ?? '',
    weekCount: asked ?? likePrevious,
    startWeek: openingStartWeek({ entry, startChoice }),
    notes: typeof entry?.notes === 'string' ? entry.notes : '',
    forceVariety: false,
  }
}

/**
 * Apply a change to the request. A short request has no direction and no new goal, so those go back
 * to their defaults when the length drops to 1 or 2; the form hides them then, and a stale
 * "change focus" must not travel with a request that cannot show it.
 */
export function changeBrief(brief, patch, previousProgram) {
  const next = { ...brief, ...patch }
  if ('weekCount' in patch) next.weekCount = clampWeeks(patch.weekCount)
  if (isShortRequest(next)) {
    next.direction = 'build_on'
    next.goal = previousProgram?.goal ?? ''
  }
  // The variety flag belongs to one "more variety" run, not to the request.
  if (!('forceVariety' in patch)) next.forceVariety = false
  return next
}

/**
 * The request after the start week moved to a week with another previous program ("This week / Next
 * week"). The brief carries the goal it was opened with, which is the previous program's, and the model
 * reads the brief's goal before the previous program's; left alone it would send the goal of a program
 * the setup no longer names. Unless the lifter wrote a goal of their own under "Change focus" (one that
 * is not the old program's goal, which the field starts filled with) the goal follows the previous
 * program. With no previous program left the request is the one a first program starts with: the
 * direction choices are hidden then, and a stale "change focus" or "deload first" must not travel
 * with a request that cannot show it.
 * @param {object} brief the request after changeBrief
 * @param {{ before: object|null, after: object|null }} programs the previous program of the old and of the new start week
 */
export function followPreviousProgram(brief, { before, after }) {
  if (before?.cycleId === after?.cycleId && (before?.goal ?? '') === (after?.goal ?? '')) return brief
  if (!after) return { ...brief, direction: 'build_on', goal: '' }
  const ownGoal = brief.direction === 'change_focus' && brief.goal.trim() !== (before?.goal ?? '').trim()
  return ownGoal ? brief : { ...brief, goal: after.goal }
}

/**
 * What stops the request from being sent, per field, in words for the lifter. The brief schema owns
 * the limits; this adds the one rule a schema cannot see: a new focus must differ from the last goal
 * (the goal field starts filled with it, and sending it back unchanged would not change the focus).
 * @returns {{ goal?: string, notes?: string }}
 */
export function describeBriefProblems(brief, previousProgram) {
  const problems = {}
  if (brief.direction === 'change_focus') {
    const goal = brief.goal.trim()
    if (!goal) problems.goal = 'Say what the new program is for.'
    else if (previousProgram?.goal && goal.toLowerCase() === previousProgram.goal.trim().toLowerCase()) {
      problems.goal = 'This is the same goal as your last program. Change it, or choose "Build on it".'
    } else if (goal.length > PROGRAM_GOAL_MAX) problems.goal = `Use at most ${PROGRAM_GOAL_MAX} characters.`
  }
  if (brief.notes.length > notesLimit()) problems.notes = `Use at most ${notesLimit()} characters.`
  return problems
}

/**
 * The title of the setup screen, by the length asked for. A one-week request says which week when the
 * lifter can choose (`startChoice`, from describeStartChoice): "Plan next week" over a selected "This
 * week" would contradict itself. A whole program opened as the lifter's first says so.
 */
export function setupTitle(brief, startChoice = null, firstProgram = false) {
  if (brief.weekCount === 1) return startChoice && brief.startWeek === startChoice.options[0].startWeek ? 'Plan this week' : 'Plan next week'
  if (brief.weekCount === 2) return 'Plan the next 2 weeks'
  return firstProgram ? 'Plan your first program' : 'Plan your next program'
}

/** "Nov 30 to Dec 27": the dates a run of program weeks covers, or '' when the start date is unknown. */
export function describeProgramDates({ programStartDate, startWeek, weekCount }) {
  if (!programStartDate || !Number.isInteger(startWeek) || startWeek < 1 || !Number.isInteger(weekCount) || weekCount < 1) return ''
  const first = getWeekDates(programStartDate, startWeek).start
  const last = getWeekDates(programStartDate, startWeek + weekCount - 1).end
  if (Number.isNaN(first.getTime()) || Number.isNaN(last.getTime())) return ''
  return `${formatDate(first)} to ${formatDate(last)}`
}

// ---------------------------------------------------------------------------------------------
// What saving would replace
// ---------------------------------------------------------------------------------------------

// "the week of Nov 23", "the weeks of Nov 23 and Nov 30", or a count when there are too many to list.
function describeWeeks(weeks, programStartDate) {
  const starts = weeks.map((week) => startDateText(programStartDate, week))
  if (weeks.length > 3 || starts.some((text) => !text)) return `${weeks.length} weeks that have already started`
  if (weeks.length === 1) return `the week of ${starts[0]}`
  return `the weeks of ${starts.slice(0, -1).join(', ')} and ${starts[starts.length - 1]}`
}

// Which planned weeks go, by date when there are few enough to read ("1 of these 4 weeks" leaves the
// lifter guessing which plan is lost); a count when there are many or the dates are unknown.
function describePlannedWeeks(plannedWeeks, weekCount, programStartDate) {
  const starts = plannedWeeks.map((week) => startDateText(programStartDate, week))
  if (plannedWeeks.length > 3 || starts.some((text) => !text)) return `${plannedWeeks.length} of these ${weekCount} weeks`
  if (plannedWeeks.length === 1) return `the week of ${starts[0]}`
  return `the weeks of ${starts.slice(0, -1).join(', ')} and ${starts[starts.length - 1]}`
}

function describeCycleEffect(cycle, { startWeek, endWeek, programStartDate }) {
  const dates = weekDateRange(programStartDate, cycle.startWeek, cycleEndWeek(cycle))
  const label = `"${cycle.name}"${dates ? ` (${dates})` : ''}`
  const outlasts = cycleEndWeek(cycle) > endWeek
  // create_program_cycle (migration 045): a program that starts before the new one is cut short; one
  // that starts inside the new range loses its name altogether. Neither deletes weeks outside the range.
  if (cycle.startWeek < startWeek) {
    return `${label} will end before this program starts.${outlasts ? ' Its later weeks stay planned but are no longer part of a program.' : ''}`
  }
  return `${label} will no longer be a program.${outlasts ? ' Its weeks after this program stay planned but are no longer part of a program.' : ''}`
}

/**
 * The dates the new program would cover and what saving it would replace, from what the app has in
 * memory. Saving overwrites every week in the range (one cycle, one transaction); weeks outside the
 * range are never touched.
 *
 * `confirmSteps` is the confirmation the lifter must pass before the save: nothing when no planned
 * week and no program is in the way; 'replace' when something is; and a second 'logged' step when the
 * range includes this week or an earlier one that already has workouts, because sessions logged
 * against those would no longer line up with the new workouts. They are not deleted.
 *
 * @returns {{
 *   dateRange: string, plannedWeeks: number[], loggedWeeks: number[], cycles: object[], summary: string,
 *   replaceLines: string[], loggedLine: string, confirmSteps: Array<'replace' | 'logged'>,
 * }}
 */
export function describeTargetRange({ startWeek, weekCount, workoutProgram, cycles, actualCurrentWeek, programStartDate }) {
  const endWeek = startWeek + weekCount - 1
  const plannedWeeks = []
  for (let week = startWeek; week <= endWeek; week += 1) {
    if (weekHasTraining(workoutProgram?.[week])) plannedWeeks.push(week)
  }
  const loggedWeeks = Number.isInteger(actualCurrentWeek) ? plannedWeeks.filter((week) => week <= actualCurrentWeek) : []
  const overlapping = findOverlappingCycles(cycles ?? [], startWeek, weekCount)

  const replaceLines = []
  if (plannedWeeks.length > 0) {
    replaceLines.push(
      plannedWeeks.length === weekCount
        ? `The workouts already planned for ${weekCount === 1 ? 'this week' : `all ${weekCount} weeks`} will be replaced.`
        : `The workouts already planned for ${describePlannedWeeks(plannedWeeks, weekCount, programStartDate)} will be replaced.`,
    )
  }
  for (const cycle of overlapping) replaceLines.push(describeCycleEffect(cycle, { startWeek, endWeek, programStartDate }))

  const loggedLine = loggedWeeks.length > 0
    ? `This includes ${describeWeeks(loggedWeeks, programStartDate)}, which ${loggedWeeks.length === 1 ? 'has' : 'have'} workouts already. Sessions you logged in ${loggedWeeks.length === 1 ? 'it' : 'them'} stay saved, but they will no longer match the new workouts.`
    : ''
  const confirmSteps = []
  if (replaceLines.length > 0) confirmSteps.push('replace')
  if (loggedLine) confirmSteps.push('logged')

  // One line for the save area; the full sentences are shown in the confirmation.
  const replaced = []
  if (plannedWeeks.length > 0) replaced.push(`${plural(plannedWeeks.length, 'planned week')}`)
  if (overlapping.length > 0) replaced.push(plural(overlapping.length, 'program'))
  const summary = replaced.length > 0
    ? `Replaces ${replaced.join(' and ')}.`
    : 'Nothing is planned in these weeks, so nothing is replaced.'

  return {
    dateRange: describeProgramDates({ programStartDate, startWeek, weekCount }),
    plannedWeeks,
    loggedWeeks,
    cycles: overlapping,
    summary,
    replaceLines,
    loggedLine,
    confirmSteps,
  }
}

/**
 * The words of one confirmation before the save. Both steps open with what is replaced (the first
 * of `replaceLines`), because that is what the lifter is agreeing to; the second step then adds the
 * one consequence the first does not cover (logged sessions that will no longer match). "Go back"
 * cancels on both; the confirm button says "Continue" when another step follows, and "Save program"
 * when this is the last one ("Save anyway" on the logged step, which is always last).
 *
 * @param {object} args
 * @param {'replace'|'logged'} args.step
 * @param {string} args.programName
 * @param {boolean} args.isLastStep the confirmation after which the program is saved
 * @param {object} args.target describeTargetRange's result
 * @returns {{ testId: string, title: string, body: string, lines: string[], confirmLabel: string, cancelLabel: string }}
 */
export function describeConfirmation({ step, programName, isLastStep, target }) {
  const [replaced = '', ...otherReplaced] = target.replaceLines
  if (step === 'logged') {
    return {
      testId: 'builder-confirm-logged',
      title: 'Your logged workouts will not match',
      body: replaced,
      lines: [target.loggedLine, ...otherReplaced].filter(Boolean),
      confirmLabel: 'Save anyway',
      cancelLabel: 'Go back',
    }
  }
  return {
    testId: 'builder-confirm-replace',
    title: 'Replace what is planned?',
    body: replaced,
    lines: [...otherReplaced, target.dateRange ? `${programName} will cover ${target.dateRange}.` : ''].filter(Boolean),
    confirmLabel: isLastStep ? 'Save program' : 'Continue',
    cancelLabel: 'Go back',
  }
}

// ---------------------------------------------------------------------------------------------
// While it is written, and after it is saved
// ---------------------------------------------------------------------------------------------

const OUTLINE_LABEL_PREFIX = 'Planned: '

/**
 * The program name an engine progress event announces, or '' for any other event. The engine says it
 * in the label of its outline event ("Planned: <name>") and nowhere else; a test runs the real
 * engine, so a change to that label fails here instead of silently hiding the name.
 */
export function announcedProgramName(event) {
  return event?.stage === 'outline' && event.label?.startsWith(OUTLINE_LABEL_PREFIX) ? event.label.slice(OUTLINE_LABEL_PREFIX.length) : ''
}

/**
 * What the progress display shows for the engine's latest event (null before the first one). The
 * count is weeks actually written: two weeks are written at once, so the label's own "Week 3 ready"
 * can arrive before week 2 and would say more than is true.
 * @param {{ event: object|null, programName: string }} progress the latest engine event and the
 *   program name seen so far (see announcedProgramName)
 */
export function describeProgress({ event, programName }, weekCount) {
  if (!event) {
    return { headline: 'Planning the program', programName, weeksDone: 0, weekCount, fraction: 0 }
  }
  const weeksDone = Math.min(event.weeksDone ?? 0, weekCount)
  let headline
  if (event.stage === 'checking') headline = event.label
  else if (weeksDone > 0) headline = `${weeksDone} of ${plural(weekCount, 'week')} ready`
  else headline = 'Writing the weeks'
  return { headline, programName, weeksDone, weekCount, fraction: weekCount > 0 ? weeksDone / weekCount : 0 }
}

/** 'Nov 30' for the first Monday of the program; '' when the start date is unknown. */
const startDateText = (programStartDate, startWeek) => {
  // Without a start date the week math would count from 1970 and print a real-looking wrong date.
  if (!programStartDate) return ''
  const { start } = getWeekDates(programStartDate, startWeek)
  return Number.isNaN(start.getTime()) ? '' : formatDate(start)
}

/** The toast after a save: "Winter Block saved: 4 weeks from Nov 30." */
export function savedMessage({ name, weekCount, startWeek, programStartDate }) {
  const from = programStartDate ? startDateText(programStartDate, startWeek) : ''
  return `${name} saved: ${plural(weekCount, 'week')}${from ? ` from ${from}` : ''}.`
}

/**
 * Where the workout screen opens once the program is saved: `{ week, day }`, or null when the program
 * is further away (or past) and the lifter should stay where they are.
 * - Starts next week: its first week on its first training day. The lifter's weekday of today would
 *   have been a rest day in a quarter of the cases, and "Saturday Rest" is no way to meet a new program.
 * - Starts this week: today when it is a training day of the new week, else the next training day
 *   of that week, else (none remain) its first one.
 * A week with no training day keeps today's name for the current week and Monday for the next.
 * `firstWeek` is the program's first stored week; `todayDayName` is the day name the workout screen uses.
 * @returns {{ week: number, day: string } | null}
 */
export function landingAfterSave({ startWeek, actualCurrentWeek, todayDayName, firstWeek }) {
  const isThisWeek = startWeek === actualCurrentWeek
  if (!isThisWeek && startWeek !== actualCurrentWeek + 1) return null

  const trainingDays = PROGRAM_DAYS.filter((day) => isRecord(firstWeek?.[day]) && Array.isArray(firstWeek[day].exercises) && firstWeek[day].exercises.length > 0)
  if (!isThisWeek) return { week: startWeek, day: trainingDays[0] ?? PROGRAM_DAYS[0] }
  if (trainingDays.length === 0) return { week: startWeek, day: todayDayName }

  const today = PROGRAM_DAYS.indexOf(todayDayName)
  const day = trainingDays.find((candidate) => PROGRAM_DAYS.indexOf(candidate) >= today) ?? trainingDays[0]
  return { week: startWeek, day }
}

/**
 * The saved weeks keyed by program week number: what the app holds in memory after a save, used when
 * the re-read from the server fails so the lifter still sees the program they just saved.
 */
export function weeksByNumber({ startWeek, weeks }) {
  return Object.fromEntries(weeks.map((week, index) => [startWeek + index, week]))
}

/**
 * What a failed run shows: the engine's sentence, what was kept, and whether trying again can work.
 * No retry for the daily allowance (it stays used up until tomorrow) or for a request the engine
 * refused before sending anything (the same request fails the same way).
 */
export function describeFailure(failure, weekCount) {
  const kept = (failure.weeksDone ?? []).filter(Boolean).length
  const canRetry = failure.reason !== 'daily_limit' && failure.stage !== 'input'
  return {
    message: canRetry ? withoutRetryInstruction(failure.message) : failure.message,
    keptLine: kept > 0 ? `${kept} of ${plural(weekCount, 'week')} ${weekCount === 1 ? 'is' : 'are'} written.` : '',
    canRetry,
    kept,
  }
}

// The engine's sentences end in "Try again." because other callers show them alone (the redo of one
// week, a toast). On the failure screen the "Try again" button sits directly under the sentence, so
// saying it twice reads as stuttering. Only the instruction goes: "Try again tomorrow" is a fact about
// the daily allowance, and that failure has no button.
function withoutRetryInstruction(message) {
  return String(message ?? '')
    .replace(/,? (?:and|then) try again\./i, '.')
    .replace(/\s*\bTry again\.(?=\s|$)/g, '')
    .trim()
}

/** The resume data a failed run hands the next one (only what the engine said it kept). */
export function resumeFrom(failure) {
  return { outline: failure.outline, weeks: failure.weeksDone, filledRestDays: failure.filledRestDays }
}

// ---------------------------------------------------------------------------------------------
// The preview
// ---------------------------------------------------------------------------------------------

/** 'Week 1 of 4' and its dates, per week of the program, for the tabs. */
export function describePreviewWeeks({ startWeek, weekCount, programStartDate, copiedWeeks }) {
  return Array.from({ length: weekCount }, (_, index) => ({
    index,
    title: `Week ${index + 1} of ${weekCount}`,
    shortTitle: `Week ${index + 1}`,
    dateRange: weekDateRange(programStartDate, startWeek + index),
    copied: copiedWeeks.includes(index),
  }))
}

/**
 * Which edges of a sideways-scrolling strip (the week tabs) still have something beyond them, and how
 * many items are not fully in view on each side, so the screen can fade and label exactly those
 * edges. A fade that is always on would dim the last tab even when nothing is hidden. A couple of
 * pixels of slack: browsers report fractional scroll positions.
 * `items` are `{ left, width }` measured from the start of the scrolled content; without them the
 * counts are 0. `inset` is the width of the cue drawn over a hidden edge: an item under it is not
 * in view either, but only on a side that has the cue.
 * @returns {{ start: boolean, end: boolean, hiddenStart: number, hiddenEnd: number }}
 */
export function describeScrollEdges({ scrollLeft, clientWidth, scrollWidth, items = [], inset = 0 }) {
  const slack = 2
  const visibleEnd = scrollLeft + clientWidth
  const start = scrollLeft > slack
  const end = visibleEnd < scrollWidth - slack
  const from = scrollLeft + (start ? inset : 0) - slack
  const to = visibleEnd - (end ? inset : 0) + slack
  return {
    start,
    end,
    hiddenStart: items.filter((item) => item.left < from).length,
    hiddenEnd: items.filter((item) => item.left + item.width > to).length,
  }
}

/**
 * Where a tap on the strip's arrow takes it: about a page toward the hidden side, with a fifth of the
 * width kept on screen so the lifter keeps their place, and never past either end.
 */
export function scrollLeftByPage({ scrollLeft, clientWidth, scrollWidth, direction }) {
  const step = clientWidth * 0.8
  const target = direction === 'end' ? scrollLeft + step : scrollLeft - step
  return Math.min(Math.max(0, scrollWidth - clientWidth), Math.max(0, target))
}

// How wide the faded zone at a hidden edge of the week tabs is, in pixels (arrow included), and so how
// much room a revealed tab keeps from that edge. The screen's mask uses the same number.
export const STRIP_FADE_PX = 44

/**
 * The scroll position that brings one item of the strip fully into view with `margin` to spare (the
 * fade would otherwise cover it); the current position when it is already clear of both edges.
 * `itemLeft` is measured from the start of the scrolled content, not from the visible edge.
 */
export function scrollLeftToReveal({ scrollLeft, clientWidth, itemLeft, itemWidth, margin = STRIP_FADE_PX }) {
  if (itemLeft - margin < scrollLeft) return Math.max(0, itemLeft - margin)
  if (itemLeft + itemWidth + margin > scrollLeft + clientWidth) return itemLeft + itemWidth + margin - clientWidth
  return scrollLeft
}

// "70%" for one number, "70% to 75%" for a ramp. The prescription is per set, and a long list of
// numbers on a phone is noise; the first and the last say what the week asks.
function describeLoad(exercise) {
  const percentages = Array.isArray(exercise.percentages) ? exercise.percentages : []
  if (percentages.length > 0) {
    const low = Math.min(...percentages)
    const high = Math.max(...percentages)
    return low === high ? `${high}%` : `${low}% to ${high}%`
  }
  return typeof exercise.weight_lbs === 'number' ? `${exercise.weight_lbs} lb` : ''
}

// The note is the coaching cue and is shown whole, wrapped by the screen. The prompt asks for under
// 200 characters; a longer one is clipped here so one runaway note cannot flood the preview (the whole
// note is saved with the week).
const NOTE_PREVIEW_CHARS = 200
const clipNote = (note) => {
  const text = typeof note === 'string' ? note.trim() : ''
  return text.length <= NOTE_PREVIEW_CHARS ? text : `${text.slice(0, NOTE_PREVIEW_CHARS - 1).trimEnd()}…`
}

/**
 * One generated week as rows for the preview. Training days list their exercises; every rest day is
 * folded into one line, and a day the parser filled in as a rest day (the model left it out) is
 * named separately and quietly.
 * @returns {{ days: Array<{ day: string, focus: string, exercises: Array<{ name: string, setsReps: string, load: string, note: string }> }>,
 *   restLine: string, filledLine: string }}
 */
export function describeWeekForPreview(week, filledRestDays = []) {
  const days = []
  const rest = []
  for (const day of PROGRAM_DAYS) {
    const entry = week?.[day]
    const exercises = Array.isArray(entry?.exercises) ? entry.exercises : []
    if (exercises.length === 0) {
      rest.push(day)
      continue
    }
    days.push({
      day,
      focus: entry.focus || 'Training',
      exercises: exercises.map((exercise) => ({
        name: exercise.name,
        setsReps: `${exercise.sets} x ${exercise.reps}`,
        load: describeLoad(exercise),
        note: clipNote(exercise.note),
      })),
    })
  }
  const short = (list) => list.map((day) => day.slice(0, 3)).join(', ')
  const filled = filledRestDays.filter((day) => rest.includes(day))
  return {
    days,
    restLine: rest.length > 0 ? `Rest: ${short(rest)}` : '',
    filledLine: filled.length > 0 ? `${short(filled)} ${filled.length === 1 ? 'was' : 'were'} left empty by the AI and shown as rest.` : '',
  }
}

/**
 * The program after one week was written again: that week replaced and the checks re-run, so the
 * variety line and the copied-week flags describe what is on screen now.
 */
export function withRedoneWeek({ program, weekIndex, week, filledRestDays, context }) {
  const weeks = program.weeks.map((existing, index) => (index === weekIndex ? week : existing))
  const filled = program.filledRestDays.map((existing, index) => (index === weekIndex ? filledRestDays : existing))
  return { ...program, weeks, filledRestDays: filled, ...assessProgram({ context, weeks }) }
}
