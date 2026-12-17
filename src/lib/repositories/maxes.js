/**
 * User 1RM (max) records repository
 */
export function createMaxesRepo(supabase) {
  const getUserMaxes = async (userId) => {
    if (!supabase) return {}
    const { data } = await supabase
      .from('current_user_maxes')
      .select('*')
      .eq('user_id', userId)

    const maxes = {}
    data?.forEach(m => { maxes[m.exercise_name] = m.weight_lbs })
    return maxes
  }

  const updateMax = async (userId, exerciseName, weightLbs) => {
    if (!supabase) return null
    const { data, error } = await supabase
      .from('user_maxes')
      .insert({
        user_id: userId,
        exercise_name: exerciseName,
        weight_lbs: weightLbs
      })
      .select()
      .single()
    if (error) {
      console.error('updateMax failed', { userId, exerciseName, weightLbs, error })
      return { error }
    }
    return data
  }

  const deleteMax = async (userId, exerciseName) => {
    if (!supabase) return false
    const { error } = await supabase
      .from('user_maxes')
      .delete()
      .eq('user_id', userId)
      .eq('exercise_name', exerciseName)
    if (error) {
      console.error('deleteMax failed', { userId, exerciseName, error })
      return false
    }
    return true
  }

  return {
    getUserMaxes,
    updateMax,
    deleteMax,
  }
}
