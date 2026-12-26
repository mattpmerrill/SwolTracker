/**
 * App-wide key/value settings, LLM provider selection, and API usage logging.
 */
export function createAppSettingsRepo(supabase) {
  const getLlmProvider = async () => {
    if (!supabase) return 'openai'
    const { data, error } = await supabase
      .rpc('get_llm_provider')

    if (error) {
      console.error('Error getting LLM provider:', error)
      return 'openai'
    }
    return data || 'openai'
  }

  const saveAppSetting = async (key, value) => {
    if (!supabase) return false
    const { data, error } = await supabase
      .rpc('save_app_setting', { p_key: key, p_value: value })

    if (error) {
      console.error('Error saving app setting:', error)
      return false
    }
    return data
  }

  const getAllAppSettings = async () => {
    if (!supabase) return []
    const { data, error } = await supabase
      .rpc('get_all_app_settings')

    if (error) {
      console.error('Error getting all app settings:', error)
      return []
    }
    return data || []
  }

  return {
    getLlmProvider,
    saveAppSetting,
    getAllAppSettings,
  }
}
