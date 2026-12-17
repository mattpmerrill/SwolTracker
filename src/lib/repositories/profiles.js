/**
 * Profile & Avatar repository
 */
export function createProfilesRepo(supabase) {
  /**
   * Read one profile row, telling "no row" from "the read failed". A caller that treats a failure as
   * "new user" would send a returning person through onboarding and overwrite their data.
   * @returns {Promise<{ profile: object|null, error: unknown|null }>} `profile: null, error: null` means
   *   the row does not exist; any `error` means the answer is unknown.
   */
  const readProfile = async (userId) => {
    if (!supabase) return { profile: null, error: new Error('Supabase not configured') }
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle()
    if (error) {
      console.error('Error reading profile:', error)
      return { profile: null, error }
    }
    return { profile: data ?? null, error: null }
  }

  // For callers that only want the row: anything else, a failure included, is null.
  const getProfile = async (userId) => (await readProfile(userId)).profile

  const updateProfile = async (userId, updates) => {
    if (!supabase) return null
    const { data } = await supabase
      .from('profiles')
      .update(updates)
      .eq('id', userId)
      .select()
      .single()
    return data
  }

  const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
  const MAX_AVATAR_SIZE = 5 * 1024 * 1024 // 5MB

  const uploadAvatar = async (userId, file) => {
    if (!supabase) return { error: 'Not configured' }

    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      return { error: 'Invalid file type. Please upload a JPEG, PNG, WebP, or GIF image.' }
    }
    if (file.size > MAX_AVATAR_SIZE) {
      return { error: 'File too large. Maximum size is 5MB.' }
    }

    try {
      const fileExt = file.name.split('.').pop().toLowerCase()
      const fileName = `${userId}/${Date.now()}.${fileExt}`

      const { data: existingFiles } = await supabase.storage
        .from('avatars')
        .list(userId)

      if (existingFiles?.length) {
        const filePaths = existingFiles.map(f => `${userId}/${f.name}`)
        await supabase.storage.from('avatars').remove(filePaths)
      }

      const { error } = await supabase.storage
        .from('avatars')
        .upload(fileName, file, {
          cacheControl: '3600',
          upsert: true
        })

      if (error) return { error: error.message }

      const { data: { publicUrl } } = supabase.storage
        .from('avatars')
        .getPublicUrl(fileName)

      await updateProfile(userId, {
        avatar_url: publicUrl,
        avatar: null
      })

      return { url: publicUrl }
    } catch (error) {
      console.error('Error uploading avatar:', error)
      return { error: error.message }
    }
  }

  return { readProfile, getProfile, updateProfile, uploadAvatar }
}
