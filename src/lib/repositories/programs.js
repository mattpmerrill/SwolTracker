/**
 * Workout programs repository (weekly prescribed workouts as JSONB)
 */
export function createProgramsRepo(supabase) {
  const getAllWorkoutPrograms = async (gymId) => {
    if (!supabase) return {}
    const { data } = await supabase
      .from('workout_programs')
      .select('week_number, program_data')
      .eq('gym_id', gymId)
      .order('week_number')

    const programs = {}
    data?.forEach(p => { programs[p.week_number] = p.program_data })
    return programs
  }

  /**
   * Whether the gym has at least one program week. `null` when the read failed, so a caller can tell
   * "no program" from "could not look" (getAllWorkoutPrograms answers {} for both).
   * @returns {Promise<boolean|null>}
   */
  const hasProgramWeeks = async (gymId) => {
    if (!supabase || !gymId) return null
    const { data, error } = await supabase
      .from('workout_programs')
      .select('week_number')
      .eq('gym_id', gymId)
      .limit(1)
    if (error || !Array.isArray(data)) {
      if (error) console.error('Error checking program weeks:', error)
      return null
    }
    return data.length > 0
  }

  const saveWorkoutProgram = async (gymId, weekNumber, programData, userId, aiGenerated = false) => {
    if (!supabase) return null
    const { data, error } = await supabase
      .from('workout_programs')
      .upsert({
        gym_id: gymId,
        week_number: weekNumber,
        program_data: programData,
        created_by: userId,
        ai_generated: aiGenerated
      }, { onConflict: 'gym_id,week_number' })
      // Named, because ai_notes is not readable here (migration 054) and a bare select asks for it.
      .select('id, week_number')
      .single()
    if (error) {
      console.error('Error saving workout program:', error)
      return null
    }
    return data
  }

  return {
    getAllWorkoutPrograms,
    hasProgramWeeks,
    saveWorkoutProgram,
  }
}
