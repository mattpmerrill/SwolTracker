/**
 * Whether to offer "Add to Home Screen". It waits for the first completed workout so it never covers
 * a new lifter's first screen: they have not yet got a reason to want the app on their phone.
 * `platform` is 'apple', 'android' or 'other' (desktop browsers have no install hint).
 */
export function shouldShowPwaHint({ standalone, dismissed, platform, completedWorkoutCount }) {
  if (standalone || dismissed) return false;
  if (platform !== 'apple' && platform !== 'android') return false;
  return Number(completedWorkoutCount) >= 1;
}
