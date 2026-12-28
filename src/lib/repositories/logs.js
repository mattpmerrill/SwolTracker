import { classifyWriteError, toWriteError, WRITE_ERROR_KIND } from '../writeErrors'

// Upper bound on log rows that make up one session (a day with ~6 lifts of ~5 sets is ~30).
// getRecentWorkoutLogs asks for limit * this, so the sessions it keeps are always complete and
// only the session just past the limit can be cut short, which is then discarded.
const MAX_ROWS_PER_SESSION = 75

/**
 * Workout logs, completions, and session stats repository
 */
export function createLogsRepo(supabase) {
  const normalizeActualReps = (value) => {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'number') return Number.isFinite(value) ? Math.trunc(value) : null;
    if (typeof value === 'string' && /^\d+$/.test(value.trim())) return Number.parseInt(value, 10);
    return null;
  }

  const attemptWrite = async (operation, attempt) => {
    let response
    try {
      response = await attempt()
    } catch (thrown) {
      throw toWriteError(operation, thrown)
    }
    if (response?.error) throw toWriteError(operation, response.error, response.status)
    return response?.data ?? null
  }

  // A phone that was locked for a while wakes up with an expired access token. Refresh it once and
  // replay the write. The replay is safe because every write here is idempotent: an upsert on the
  // table's unique key or a delete by key, so a request that did land before the 401 is just
  // overwritten with the same row. Only auth failures retry; network and db errors go straight to
  // the caller, which owns queueing and rollback.
  const runWrite = async (operation, attempt) => {
    try {
      return await attemptWrite(operation, attempt)
    } catch (error) {
      if (error.kind !== WRITE_ERROR_KIND.AUTH) throw error
      let refreshFailure
      try {
        const { error: refreshError } = (await supabase.auth?.refreshSession?.()) ?? {}
        refreshFailure = refreshError
      } catch (thrown) {
        refreshFailure = thrown
      }
      if (refreshFailure) {
        // A refresh that died on the network says nothing about the session, so let the caller queue.
        if (classifyWriteError(refreshFailure).kind === WRITE_ERROR_KIND.NETWORK) {
          throw toWriteError(operation, refreshFailure)
        }
        throw error
      }
      return attemptWrite(operation, attempt)
    }
  }

  // Lets the caller give up on a request that gets no answer.
  const until = (query, signal) => (signal ? query.abortSignal(signal) : query)

  const logSet = async (userId, gymId, weekNumber, dayName, exerciseIndex, setIndex, exerciseName, data, { signal } = {}) => {
    if (!supabase) return null
    return runWrite('logSet', () => until(supabase
      .from('workout_logs')
      .upsert({
        user_id: userId,
        gym_id: gymId,
        week_number: weekNumber,
        day_name: dayName,
        exercise_index: exerciseIndex,
        set_index: setIndex,
        exercise_name: exerciseName,
        prescribed_weight: data.prescribedWeight,
        prescribed_reps: data.prescribedReps,
        actual_weight: data.actualWeight ?? data.prescribedWeight,
        actual_reps: normalizeActualReps(data.actualReps),
        completed: data.completed !== undefined ? data.completed : true
      }, {
        onConflict: 'user_id,gym_id,week_number,day_name,exercise_index,set_index'
      })
      .select(), signal)
      .single())
  }

  const getUserWorkoutLogs = async (userId, weekNumber, dayName = null) => {
    if (!supabase) return []
    let query = supabase
      .from('workout_logs')
      .select('*')
      .eq('user_id', userId)
      .eq('week_number', weekNumber)

    if (dayName) {
      query = query.eq('day_name', dayName)
    }

    const { data, error } = await query
    if (error) {
      console.error('Error fetching user workout logs:', error)
    }
    return data || []
  }

  /**
   * Bounded log load for cold start / week navigation.
   * fromWeek inclusive (gte). toWeek optional inclusive (lte).
   * Omit both to load every week.
   */
  const getWorkoutLogsInWeekRange = async (gymId, fromWeek = null, toWeek = null) => {
    if (!supabase) return []
    let query = supabase
      .from('workout_logs')
      .select('user_id, week_number, day_name, exercise_index, set_index, exercise_name, completed, actual_weight, actual_reps')
      .eq('gym_id', gymId)

    if (fromWeek != null && Number.isFinite(fromWeek)) {
      query = query.gte('week_number', fromWeek)
    }
    if (toWeek != null && Number.isFinite(toWeek)) {
      query = query.lte('week_number', toWeek)
    }

    const { data, error } = await query
    // null, not []: "nothing logged" and "could not look" must stay apart (see useAppBootstrap).
    if (error) {
      console.error('Error fetching workout logs in week range:', error)
      return null
    }
    return data || []
  }

  const getRecentWorkoutLogs = async (userId, limit = 4) => {
    if (!supabase) return []

    const { data, error } = await supabase
      .from('workout_logs')
      .select('week_number, day_name, completed_at, exercise_name, prescribed_weight, prescribed_reps, actual_weight, actual_reps')
      .eq('user_id', userId)
      .eq('completed', true)
      .order('completed_at', { ascending: false })
      .limit(limit * MAX_ROWS_PER_SESSION)

    if (error) {
      console.error('Error fetching recent workout logs:', error)
      return []
    }

    const sessionMap = new Map()
    data?.forEach(log => {
      const key = `${log.week_number}-${log.day_name}`
      if (!sessionMap.has(key)) {
        sessionMap.set(key, {
          week_number: log.week_number,
          day_name: log.day_name,
          completed_at: log.completed_at,
          exercises: []
        })
      }
      sessionMap.get(key).exercises.push({
        exercise_name: log.exercise_name,
        prescribed_weight: log.prescribed_weight,
        prescribed_reps: log.prescribed_reps,
        actual_weight: log.actual_weight,
        actual_reps: log.actual_reps
      })
    })

    return Array.from(sessionMap.values())
      .sort((a, b) => new Date(b.completed_at) - new Date(a.completed_at))
      .slice(0, limit)
  }

  const markWorkoutComplete = async (userId, gymId, weekNumber, dayName, completionType = 'full', loggedSets = null, plannedSets = null, { signal } = {}) => {
    if (!supabase) return null
    return runWrite('markWorkoutComplete', () => until(supabase
      .from('workout_completions')
      .upsert({
        user_id: userId,
        gym_id: gymId,
        week_number: weekNumber,
        day_name: dayName,
        completion_type: completionType,
        logged_sets: loggedSets,
        planned_sets: plannedSets,
      }, {
        onConflict: 'user_id,gym_id,week_number,day_name'
      })
      .select(), signal)
      .single())
  }

  const unmarkWorkoutComplete = async (userId, gymId, weekNumber, dayName, { signal } = {}) => {
    if (!supabase) return false
    await runWrite('unmarkWorkoutComplete', () => until(supabase
      .from('workout_completions')
      .delete()
      .eq('user_id', userId)
      .eq('gym_id', gymId)
      .eq('week_number', weekNumber)
      .eq('day_name', dayName), signal))
    return true
  }

  const completionRows = (gymId) => supabase
    .from('workout_completions')
    .select('user_id, week_number, day_name, completion_type, logged_sets, planned_sets')
    .eq('gym_id', gymId)

  const getWorkoutCompletions = async (gymId) => {
    if (!supabase) return []
    const { data, error } = await completionRows(gymId)

    if (error) {
      console.error('Error fetching workout completions:', error)
      return []
    }
    return data || []
  }

  /** Log a day as intentionally skipped/missed (upsert). Returns the row; throws RepositoryWriteError on failure. */
  const logMissedDay = async (userId, gymId, weekNumber, dayName, reason = null, { signal } = {}) => {
    if (!supabase) return null
    return runWrite('logMissedDay', () => until(supabase
      .from('missed_days')
      .upsert({
        user_id: userId,
        gym_id: gymId,
        week_number: weekNumber,
        day_name: dayName,
        reason: reason || null,
      }, {
        onConflict: 'user_id,gym_id,week_number,day_name',
      })
      .select(), signal)
      .single())
  }

  /** Clear a missed-day mark. Returns true on success; throws RepositoryWriteError on failure. */
  const clearMissedDay = async (userId, gymId, weekNumber, dayName, { signal } = {}) => {
    if (!supabase) return false
    await runWrite('clearMissedDay', () => until(supabase
      .from('missed_days')
      .delete()
      .eq('user_id', userId)
      .eq('gym_id', gymId)
      .eq('week_number', weekNumber)
      .eq('day_name', dayName), signal))
    return true
  }

  /**
   * Skipped days in a gym: the user's own with their reasons, other members' without. The reason can be
   * an illness, so the database does not hand out another person's (migration 051).
   */
  const missedRows = (gymId, userId) => Promise.all([
    supabase
      .from('missed_days')
      .select('user_id, week_number, day_name, reason')
      .eq('gym_id', gymId)
      .eq('user_id', userId)
      .order('week_number', { ascending: false }),
    supabase.rpc('get_gym_skipped_days', { p_gym_id: gymId }),
  ])
  const joinMissed = (own, others) => [...(own.data || []), ...(others.data || []).map((row) => ({ ...row, reason: null }))]

  const getMissedDays = async (gymId, userId) => {
    if (!supabase) return []
    const [own, others] = await missedRows(gymId, userId)
    if (own.error) console.error('Error fetching missed days:', own.error)
    if (others.error) console.error('Error fetching the group\'s skipped days:', others.error)
    return joinMissed(own, others)
  }

  /** Completions and skipped days together, or null when either could not be read. */
  const getDayStates = async (gymId, userId) => {
    if (!supabase) return { completions: [], missed: [] }
    const [done, [own, others]] = await Promise.all([completionRows(gymId), missedRows(gymId, userId)])
    const error = done.error || own.error || others.error
    if (error) {
      console.error('Error fetching completed and skipped days:', error)
      return null
    }
    return { completions: done.data || [], missed: joinMissed(own, others) }
  }

  return {
    logSet,
    getUserWorkoutLogs,
    getWorkoutLogsInWeekRange,
    getRecentWorkoutLogs,
    markWorkoutComplete,
    unmarkWorkoutComplete,
    getWorkoutCompletions,
    logMissedDay,
    clearMissedDay,
    getMissedDays,
    getDayStates,
  }
}
