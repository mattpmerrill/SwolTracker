import { cycleFromRow } from '../../../shared/program-cycle'
import { toWriteError } from '../writeErrors'

/**
 * Program cycles: named multi-week programs, table program_cycles (migration 045). Reads follow the
 * blockScores convention: `[]` when there are simply no rows, `null` when the load failed, so a
 * caller can tell "no program" from "could not load". Writes throw a RepositoryWriteError.
 */
const COLUMNS =
  'id, gym_id, name, goal, start_week, week_count, source, created_by, created_at, reviewed_at'

export function createProgramCyclesRepo(supabase) {
  const getProgramCycles = async (gymId) => {
    if (!supabase || !gymId) return null
    const { data, error } = await supabase
      .from('program_cycles')
      .select(COLUMNS)
      .eq('gym_id', gymId)
      .order('start_week', { ascending: true })
    if (error) {
      console.error('Error fetching program cycles:', error)
      return null
    }
    return (data || []).map(cycleFromRow).filter(Boolean)
  }

  // The RPC writes the cycle and all its weekly rows in one transaction and supersedes any cycle it
  // overlaps, so a replay would only supersede its own cycle. It is deliberately NOT retried after
  // an expired session: logs.js keeps its refresh-and-retry helper private to that repository, and
  // copying it here would fork the logic. The caller sees kind 'auth' and decides.
  const createProgramCycle = async ({ gymId, name, goal, startWeek, weeks, source, aiNotes }) => {
    if (!supabase) throw toWriteError('createProgramCycle', new Error('Supabase is not configured'))
    let response
    try {
      response = await supabase.rpc('create_program_cycle', {
        p_gym_id: gymId,
        p_name: name,
        p_goal: goal ?? null,
        p_start_week: startWeek,
        p_weeks: weeks,
        p_source: source ?? 'app',
        p_ai_notes: aiNotes ?? null,
      })
    } catch (thrown) {
      throw toWriteError('createProgramCycle', thrown)
    }
    if (response?.error) throw toWriteError('createProgramCycle', response.error, response.status)
    const cycle = cycleFromRow(response?.data)
    if (!cycle) throw toWriteError('createProgramCycle', new Error('create_program_cycle returned no usable cycle'))
    return cycle
  }

  const markProgramCycleReviewed = async (cycleId) => {
    if (!supabase) throw toWriteError('markProgramCycleReviewed', new Error('Supabase is not configured'))
    let response
    try {
      response = await supabase
        .from('program_cycles')
        .update({ reviewed_at: new Date().toISOString() })
        .eq('id', cycleId)
        .select(COLUMNS)
        .maybeSingle()
    } catch (thrown) {
      throw toWriteError('markProgramCycleReviewed', thrown)
    }
    if (response?.error) throw toWriteError('markProgramCycleReviewed', response.error, response.status)
    // RLS hides rows the caller may not write: the update then succeeds with zero rows, not an error.
    const cycle = cycleFromRow(response?.data)
    if (!cycle) throw toWriteError('markProgramCycleReviewed', new Error('No program cycle was updated'))
    return cycle
  }

  return { getProgramCycles, createProgramCycle, markProgramCycleReviewed }
}
