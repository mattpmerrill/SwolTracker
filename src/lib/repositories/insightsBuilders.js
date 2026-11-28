import {
  DAY_ORDER,
  getCurrentWeekFromStartDate,
  getAverage,
  getRecentWeekRange,
} from '../insightsHelpers'
import {
  classifySet,
  consecutiveOutcomeStreak,
  parsePrescription,
  sessionOutcome,
  sessionRepsLabel,
} from '../../utils/set-outcome'
import {
  isBodyweightSession,
  overloadDeloadMessage,
  overloadIncreaseMessage,
} from '../../utils/bodyweight'

function measuredRepCount(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) return Number.parseInt(value.trim(), 10)
  return null
}

/**
 * Only a positive integer counts as a known week; anything else falls back to
 * deriving the week from the profile.
 */
function resolveKnownWeek(options) {
  const week = options?.currentWeek
  return Number.isInteger(week) && week >= 1 ? week : null
}

const LOG_COLUMNS = 'week_number, day_name, exercise_name, actual_weight, actual_reps, prescribed_weight, prescribed_reps, completed, completed_at'

/**
 * @param {object} [options]
 * @param {number} [options.currentWeek] Actual current program week. When set, the profile
 *   and every bounded query run in ONE parallel wave. Without it the profile is read first
 *   (one extra sequential step) because the lower bound depends on `program_start_date`.
 */
export async function buildTrainingInsights(supabase, userId, gymId, lookbackWeeks = 4, options = {}) {
  if (!supabase || !userId || !gymId) return null

  const profileQuery = () => supabase.from('profiles').select('name, program_start_date').eq('id', userId).single()

  // The unbounded history was the expensive part (every set ever logged, every
  // program's full JSON, and PostgREST silently caps rows at 1000), so each
  // week-keyed query takes its lower bound in SQL. The JS filters below stay as
  // a safety net.
  const boundedQueries = (fromWeek) => [
    supabase.from('current_user_maxes').select('exercise_name, weight_lbs').eq('user_id', userId),
    supabase
      .from('workout_logs')
      .select(LOG_COLUMNS)
      .eq('user_id', userId)
      .eq('gym_id', gymId)
      .eq('completed', true)
      .gte('week_number', fromWeek)
      .order('week_number', { ascending: false })
      .order('completed_at', { ascending: false }),
    supabase
      .from('workout_completions')
      .select('week_number, day_name')
      .eq('user_id', userId)
      .eq('gym_id', gymId)
      .gte('week_number', fromWeek),
    supabase
      .from('missed_days')
      .select('week_number, day_name, reason')
      .eq('user_id', userId)
      .eq('gym_id', gymId)
      .gte('week_number', fromWeek),
    supabase
      .from('workout_programs')
      .select('week_number, program_data, ai_notes')
      .eq('gym_id', gymId)
      .gte('week_number', fromWeek)
      .order('week_number', { ascending: false }),
  ]

  const knownWeek = resolveKnownWeek(options)
  let profile
  let currentWeek
  let range
  let results

  if (knownWeek != null) {
    currentWeek = knownWeek
    range = getRecentWeekRange(currentWeek, lookbackWeeks)
    ;[profile, ...results] = await Promise.all([profileQuery(), ...boundedQueries(range.fromWeek)])
  } else {
    profile = await profileQuery()
    currentWeek = getCurrentWeekFromStartDate(profile.data?.program_start_date)
    range = getRecentWeekRange(currentWeek, lookbackWeeks)
    results = await Promise.all(boundedQueries(range.fromWeek))
  }
  const [maxes, logsResult, completionsResult, missedDaysResult, programsResult] = results
  const { fromWeek, lookbackWeeks: safeLookback } = range

  const maxesMap = {}
  maxes.data?.forEach((entry) => { maxesMap[entry.exercise_name] = entry.weight_lbs })

  const completions = (completionsResult.data || []).filter((e) => e.week_number >= fromWeek)
  const missedDays = (missedDaysResult.data || []).filter((e) => e.week_number >= fromWeek)
  const programs = (programsResult.data || []).filter((e) => e.week_number >= fromWeek)
  const logs = (logsResult.data || []).filter((e) => e.week_number >= fromWeek)

  const weeks = []
  const weekMap = new Map()
  for (let week = fromWeek; week <= currentWeek; week += 1) {
    const weekSummary = {
      week_number: week,
      scheduled_days: [],
      completed_days: [],
      missed_days: [],
      exercise_sessions: [],
    }
    weeks.push(weekSummary)
    weekMap.set(week, weekSummary)
  }

  completions.forEach((entry) => {
    const ws = weekMap.get(entry.week_number)
    if (ws && !ws.completed_days.includes(entry.day_name)) ws.completed_days.push(entry.day_name)
  })

  missedDays.forEach((entry) => {
    const ws = weekMap.get(entry.week_number)
    if (ws) ws.missed_days.push({ day_name: entry.day_name, reason: entry.reason || null })
  })

  programs.forEach((entry) => {
    const ws = weekMap.get(entry.week_number)
    if (!ws) return
    ws.scheduled_days = DAY_ORDER.filter((day) => entry.program_data?.[day]?.exercises?.length > 0)
  })

  const sessionMap = new Map()
  logs.forEach((entry) => {
    const sessionKey = [entry.week_number, entry.day_name, entry.exercise_name].join('::')
    const setOutcome = classifySet({
      actual_reps: entry.actual_reps,
      prescribed_reps: entry.prescribed_reps,
      completed: entry.completed,
    })
    const prescription = parsePrescription(entry.prescribed_reps)
    const measuredActual = measuredRepCount(entry.actual_reps)

    if (!sessionMap.has(sessionKey)) {
      sessionMap.set(sessionKey, {
        week_number: entry.week_number,
        day_name: entry.day_name,
        exercise_name: entry.exercise_name,
        actual_weights: [],
        prescribed_weights: [],
        actual_reps: [],
        prescribed_reps: [],
        set_outcomes: [],
        sets_logged: 0,
        completed_at: entry.completed_at || null,
      })
    }

    const session = sessionMap.get(sessionKey)
    if (typeof entry.actual_weight === 'number') session.actual_weights.push(entry.actual_weight)
    if (typeof entry.prescribed_weight === 'number') session.prescribed_weights.push(entry.prescribed_weight)
    if (measuredActual != null) session.actual_reps.push(measuredActual)
    if (prescription.kind === 'reps') session.prescribed_reps.push(prescription.count)
    session.set_outcomes.push(setOutcome)
    session.sets_logged += 1
  })

  Array.from(sessionMap.values())
    .sort((a, b) => {
      if (a.week_number !== b.week_number) return b.week_number - a.week_number
      return DAY_ORDER.indexOf(a.day_name) - DAY_ORDER.indexOf(b.day_name)
    })
    .forEach((session) => {
      const ws = weekMap.get(session.week_number)
      if (!ws) return
      const outcome = sessionOutcome(session.set_outcomes)
      if (outcome === 'not_logged') return
      ws.exercise_sessions.push({
        day_name: session.day_name,
        exercise_name: session.exercise_name,
        sets_logged: session.sets_logged,
        avg_actual_weight: getAverage(session.actual_weights),
        avg_prescribed_weight: getAverage(session.prescribed_weights),
        avg_actual_reps: getAverage(session.actual_reps),
        prescribed_reps: session.prescribed_reps[0] ?? null,
        hit_all_reps: outcome === 'hit',
        outcome,
      })
    })

  weeks.forEach((ws) => {
    ws.completed_days.sort((a, b) => DAY_ORDER.indexOf(a) - DAY_ORDER.indexOf(b))
    ws.exercise_sessions.sort((a, b) => {
      const dc = DAY_ORDER.indexOf(a.day_name) - DAY_ORDER.indexOf(b.day_name)
      if (dc !== 0) return dc
      return a.exercise_name.localeCompare(b.exercise_name)
    })
  })

  const summaryLines = weeks.map((ws) => {
    const scheduledCount = ws.scheduled_days.length
    const completedCount = ws.completed_days.length
    const completionText = scheduledCount > 0
      ? `${completedCount}/${scheduledCount} scheduled days completed`
      : `${completedCount} days completed`

    const missedText = ws.missed_days.length
      ? ` Missed: ${ws.missed_days.map((d) => `${d.day_name}${d.reason ? ` (${d.reason})` : ''}`).join(', ')}.`
      : ''

    const topSessions = ws.exercise_sessions.slice(0, 4)
    const sessionText = topSessions.length
      ? ` Key lifts: ${topSessions.map((s) => `${s.day_name} ${s.exercise_name} ${s.sets_logged} sets @ ${s.avg_actual_weight || s.avg_prescribed_weight || 0} lbs, ${sessionRepsLabel(s.outcome)}`).join('; ')}.`
      : ''

    return `Week ${ws.week_number}: ${completionText}.${missedText}${sessionText}`.trim()
  })

  return {
    athlete_name: profile.data?.name || 'Athlete',
    current_week: currentWeek,
    next_week: currentWeek + 1,
    from_week: fromWeek,
    lookback_weeks: safeLookback,
    gym_id: gymId,
    maxes: maxesMap,
    weeks,
    summary: [
      `Training history for ${profile.data?.name || 'Athlete'} (last ${safeLookback} weeks):`,
      ...summaryLines,
      `Current 1RMs: ${Object.keys(maxesMap).length ? Object.entries(maxesMap).map(([n, v]) => `${n} ${v} lbs`).join(', ') : 'None recorded'}.`,
      `Recommended next week: Week ${currentWeek + 1}.`,
    ].join('\n'),
    programs_context: programs.map((e) => ({ week_number: e.week_number, ai_notes: e.ai_notes || null })),
  }
}

/**
 * Pure: turns a training-history object (the output of buildTrainingInsights)
 * into overload recommendations. Kept free of I/O so the same fetched history
 * can feed both the generator prompt and the recommendation flags.
 */
export function deriveOverloadInsights(history) {
  const sessionsByExercise = new Map()
  history.weeks.forEach((ws) => {
    ws.exercise_sessions.forEach((session) => {
      if (!sessionsByExercise.has(session.exercise_name)) sessionsByExercise.set(session.exercise_name, [])
      sessionsByExercise.get(session.exercise_name).push({ ...session, week_number: ws.week_number })
    })
  })

  const recommendations = []
  const byExercise = {}
  const lastByExercise = {}

  Array.from(sessionsByExercise.entries()).forEach(([exerciseName, sessions]) => {
    const ordered = [...sessions].sort((a, b) => {
      if (a.week_number !== b.week_number) return b.week_number - a.week_number
      return DAY_ORDER.indexOf(b.day_name) - DAY_ORDER.indexOf(a.day_name)
    })
    const latest = ordered[0]
    if (!latest) return

    const bodyweight = isBodyweightSession(latest)
    lastByExercise[exerciseName.toLowerCase()] = {
      avg_actual_reps: latest.avg_actual_reps || null,
      is_bodyweight: bodyweight,
    }

    const { consecutiveHits, consecutiveMisses } = consecutiveOutcomeStreak(ordered)

    const weeksSinceLastSeen = history.current_week - latest.week_number
    let rec = null

    if (weeksSinceLastSeen >= 2) {
      rec = {
        exercise_name: exerciseName,
        type: 'stale',
        status_label: 'Stale',
        suggested_increment: 0,
        weeks_since_last_seen: weeksSinceLastSeen,
        last_seen_week: latest.week_number,
        message: `${exerciseName} has not been logged in ${weeksSinceLastSeen} weeks.`,
      }
    } else if (consecutiveHits >= 3) {
      rec = {
        exercise_name: exerciseName,
        type: 'increase',
        status_label: 'Ready to level up',
        suggested_increment: bodyweight ? 2 : 5,
        streak_count: consecutiveHits,
        last_seen_week: latest.week_number,
        message: overloadIncreaseMessage({
          exerciseName,
          consecutiveHits,
          isBodyweight: bodyweight,
        }),
      }
    } else if (consecutiveMisses >= 2) {
      rec = {
        exercise_name: exerciseName,
        type: 'deload',
        status_label: 'Check load',
        suggested_increment: 0,
        streak_count: consecutiveMisses,
        last_seen_week: latest.week_number,
        message: overloadDeloadMessage({
          exerciseName,
          consecutiveMisses,
          isBodyweight: bodyweight,
        }),
      }
    }

    if (!rec) return
    recommendations.push(rec)
    byExercise[exerciseName.toLowerCase()] = rec
  })

  recommendations.sort((a, b) => {
    const priority = { increase: 0, deload: 1, stale: 2 }
    return priority[a.type] - priority[b.type]
  })

  return {
    recommendations,
    byExercise,
    lastByExercise,
    currentWeek: history.current_week,
    lookbackWeeks: history.lookback_weeks,
    summary: recommendations.length
      ? recommendations.map((e) => e.message).join('\n')
      : 'No overload recommendations right now.',
  }
}

export async function buildOverloadInsights(supabase, userId, gymId, lookbackWeeks = 4, options = {}) {
  if (!supabase || !userId || !gymId) return null

  const history = await buildTrainingInsights(supabase, userId, gymId, lookbackWeeks, options)
  if (!history) return { recommendations: [], byExercise: {}, currentWeek: 1, lookbackWeeks }

  return deriveOverloadInsights(history)
}
