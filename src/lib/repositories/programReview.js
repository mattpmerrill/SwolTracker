/**
 * The data behind the program review: everything one program's weeks produced for one lifter, read
 * in one parallel wave and bounded in SQL by the program's weeks and dates (never the whole
 * history). Failure contract, as in programCycles.js and blockScores.js: `null` when the read
 * failed, so the sheet can show an error with a retry; an object with empty lists when there is
 * simply nothing logged. The one exception is the block scores: they are optional, so a failed
 * scores read gives `blockScores: null` inside an otherwise good result.
 *
 * Planned days are not read here. The caller already holds the program rows in memory.
 */

// PostgREST answers at most 1000 rows per request (a 12-week program with 4 sets a lift can pass
// that), so the sets are read page by page, in a stable order, and a read that still hits the
// ceiling after MAX_SET_PAGES says so (`truncated`) instead of passing a partial total off as whole.
const SET_PAGE_SIZE = 1000
const MAX_SET_PAGES = 5
const SET_COLUMNS = 'week_number, day_name, exercise_name, actual_weight, actual_reps'
const BLOCK_COLUMNS = 'week_number, day_name, block_id, benchmark, score_type, rounds, reps, time_seconds, capped'
const MAX_COLUMNS = 'exercise_name, weight_lbs, recorded_at'
// The newest rows before the program are only needed to say what each changed max used to be.
const BASELINE_MAX_ROWS = 200

const isWeek = (value) => Number.isInteger(value) && value >= 1
const NOTHING = { data: [], error: null }

export function createProgramReviewRepo(supabase) {
  /**
   * @param {string} userId
   * @param {string} gymId the gym the lifter's own logs are stored under
   * @param {{ fromWeek: number, toWeek: number, fromDate?: string|null, toDate?: string|null }} range
   *   weeks inclusive; dates (ISO, inclusive) bound the max history. Without dates the max reads are skipped.
   * @returns {Promise<null | {
   *   fromWeek: number, toWeek: number,
   *   weeks: Array<{ week_number: number, completed_days: string[], missed_days: Array<{day_name: string, reason: string|null}>,
   *     sets: Array<{ day_name: string, exercise_name: string, actual_weight: number, actual_reps: number }> }>,
   *   maxes: Record<string, number>,
   *   maxRows: object[], baselineMaxRows: object[], blockScores: object[]|null, truncated: boolean,
   * }>}
   */
  const getProgramReviewData = async (userId, gymId, { fromWeek, toWeek, fromDate = null, toDate = null } = {}) => {
    if (!supabase || !userId || !gymId) return null
    if (!isWeek(fromWeek) || !isWeek(toWeek) || toWeek < fromWeek) return null
    const hasDates = Boolean(fromDate && toDate)

    const setsPage = (page) =>
      supabase
        .from('workout_logs')
        .select(SET_COLUMNS)
        .eq('user_id', userId)
        .eq('gym_id', gymId)
        .eq('completed', true)
        .gte('week_number', fromWeek)
        .lte('week_number', toWeek)
        // The table's unique key, so pages never overlap or skip a row.
        .order('week_number', { ascending: true })
        .order('day_name', { ascending: true })
        .order('exercise_index', { ascending: true })
        .order('set_index', { ascending: true })
        .range(page * SET_PAGE_SIZE, (page + 1) * SET_PAGE_SIZE - 1)

    try {
      const [firstSets, completions, missed, current, inRange, baseline, scores] = await Promise.all([
        setsPage(0),
        supabase
          .from('workout_completions')
          .select('week_number, day_name')
          .eq('user_id', userId)
          .eq('gym_id', gymId)
          .gte('week_number', fromWeek)
          .lte('week_number', toWeek),
        supabase
          .from('missed_days')
          .select('week_number, day_name, reason')
          .eq('user_id', userId)
          .eq('gym_id', gymId)
          .gte('week_number', fromWeek)
          .lte('week_number', toWeek),
        // Which lifts the lifter tracks a max for: one small row per lift.
        supabase.from('current_user_maxes').select('exercise_name, weight_lbs').eq('user_id', userId),
        hasDates
          ? supabase
              .from('user_maxes')
              .select(MAX_COLUMNS)
              .eq('user_id', userId)
              .gte('recorded_at', fromDate)
              .lte('recorded_at', toDate)
              .order('recorded_at', { ascending: true })
          : NOTHING,
        hasDates
          ? supabase
              .from('user_maxes')
              .select(MAX_COLUMNS)
              .eq('user_id', userId)
              .lt('recorded_at', fromDate)
              .order('recorded_at', { ascending: false })
              .limit(BASELINE_MAX_ROWS)
          : NOTHING,
        supabase
          .from('workout_block_scores')
          .select(BLOCK_COLUMNS)
          .eq('user_id', userId)
          .eq('gym_id', gymId)
          .gte('week_number', fromWeek)
          .lte('week_number', toWeek),
      ])

      const failed = [firstSets, completions, missed, current, inRange, baseline].find((r) => r?.error)
      if (failed) {
        console.error('Error fetching program review data:', failed.error)
        return null
      }
      // Scores are one section of the review, not its core: without them the sessions, lifts and
      // maxes are still true. `null` (not []) lets the review say they could not be loaded; it must
      // not read as "no scores". (Seen for real: the table answered 403 for the signed-in role.)
      if (scores.error) console.error('Error fetching block scores for the program review:', scores.error)

      let sets = firstSets.data || []
      let truncated = false
      let lastPage = sets
      let page = 1
      while (lastPage.length === SET_PAGE_SIZE) {
        if (page >= MAX_SET_PAGES) {
          truncated = true
          break
        }
        const next = await setsPage(page)
        if (next.error) {
          console.error('Error fetching program review sets:', next.error)
          return null
        }
        lastPage = next.data || []
        sets = sets.concat(lastPage)
        page += 1
      }

      const weeks = []
      const byWeek = new Map()
      for (let week = fromWeek; week <= toWeek; week += 1) {
        const entry = { week_number: week, completed_days: [], missed_days: [], sets: [] }
        weeks.push(entry)
        byWeek.set(week, entry)
      }
      for (const row of completions.data || []) {
        const entry = byWeek.get(row.week_number)
        if (entry && !entry.completed_days.includes(row.day_name)) entry.completed_days.push(row.day_name)
      }
      for (const row of missed.data || []) {
        byWeek.get(row.week_number)?.missed_days.push({ day_name: row.day_name, reason: row.reason || null })
      }
      for (const row of sets) {
        // Only a set with a real weight and rep count can say anything about strength.
        if (row.actual_weight == null || row.actual_reps == null) continue
        byWeek.get(row.week_number)?.sets.push({
          day_name: row.day_name,
          exercise_name: row.exercise_name,
          actual_weight: row.actual_weight,
          actual_reps: row.actual_reps,
        })
      }

      const maxes = {}
      for (const row of current.data || []) maxes[row.exercise_name] = row.weight_lbs

      return {
        fromWeek,
        toWeek,
        weeks,
        maxes,
        maxRows: inRange.data || [],
        baselineMaxRows: baseline.data || [],
        blockScores: scores.error ? null : scores.data || [],
        truncated,
      }
    } catch (error) {
      console.error('Error fetching program review data:', error)
      return null
    }
  }

  return { getProgramReviewData }
}
