import { db } from '../lib/supabase';
import { findOrCreatePersonalGym } from '../lib/ensureGym';
import { logError, ErrorCategory, ErrorSeverity } from '../lib/errorService';

const SAVE_FAILED = 'We could not save your answers. Check your connection and try again. Your answers are still here.';

/**
 * The manual onboarding's one write: the personal gym, then the profile and equipment
 * (complete_onboarding). It writes no program: the form hands over to the First Program screen, whose
 * builder writes it whole, validated and named. Agent-native onboarding uses useAgentOnboarding.
 */
export function useOnboardingActions({ authUser, gymId, setGymId }) {
  const ensureOnboardingGym = async () => {
    if (gymId) return gymId;
    const gym = await findOrCreatePersonalGym(db, authUser.id);
    if (!gym?.id) {
      await logError(db, {
        category: ErrorCategory.DATABASE,
        message: 'Failed to create gym during onboarding: ' + (gym?.error?.message || 'unknown error'),
        severity: ErrorSeverity.CRITICAL,
        userId: authUser?.id,
        component: 'useOnboardingActions.js',
        operation: 'ensureOnboardingGym',
        originalError: gym?.error,
        context: { gymResult: gym },
      });
      return null;
    }
    setGymId(gym.id);
    return gym.id;
  };

  /**
   * Save the form's answers. The person is marked onboarded only when this succeeds.
   * @returns {Promise<{ ok: true } | { ok: false, message: string }>}
   */
  const handleSaveOnboardingProfile = async (onboardingData) => {
    if (!authUser) return { ok: false, message: SAVE_FAILED };

    try {
      const onboardingGymId = await ensureOnboardingGym();
      if (!onboardingGymId) return { ok: false, message: SAVE_FAILED }; // ensureOnboardingGym already logged the cause

      const saved = await db.completeOnboarding(authUser.id, onboardingData);
      if (!saved) {
        await logError(db, {
          category: ErrorCategory.DATABASE,
          message: 'Failed to save onboarding profile (complete_onboarding RPC returned false)',
          severity: ErrorSeverity.CRITICAL,
          userId: authUser.id,
          component: 'useOnboardingActions.js',
          operation: 'handleSaveOnboardingProfile.completeOnboarding',
        });
        return { ok: false, message: SAVE_FAILED };
      }
      return { ok: true };
    } catch (error) {
      console.error('Error saving the onboarding profile:', error);
      await logError(db, {
        category: ErrorCategory.DATABASE,
        message: error.message || 'Failed to save the onboarding profile',
        severity: ErrorSeverity.ERROR,
        userId: authUser.id,
        component: 'useOnboardingActions.js',
        operation: 'handleSaveOnboardingProfile',
        originalError: error,
      });
      return { ok: false, message: SAVE_FAILED };
    }
  };

  return {
    handleSaveOnboardingProfile,
  };
}
