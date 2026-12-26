import { describe, expect, it } from 'vitest';
import { shouldShowPwaHint } from './pwaHint';

const base = { standalone: false, dismissed: false, platform: 'apple', completedWorkoutCount: 1 };

describe('shouldShowPwaHint', () => {
  it('waits for the first completed workout: a new lifter on day one does not get the banner', () => {
    expect(shouldShowPwaHint({ ...base, completedWorkoutCount: 0 })).toBe(false);
    expect(shouldShowPwaHint({ ...base, completedWorkoutCount: undefined })).toBe(false);
    expect(shouldShowPwaHint({ ...base, completedWorkoutCount: null })).toBe(false);
  });

  it('shows after the first completed workout on iOS and Android', () => {
    expect(shouldShowPwaHint(base)).toBe(true);
    expect(shouldShowPwaHint({ ...base, platform: 'android', completedWorkoutCount: 5 })).toBe(true);
  });

  it('stays hidden when installed, dismissed, or on a desktop browser', () => {
    expect(shouldShowPwaHint({ ...base, standalone: true })).toBe(false);
    expect(shouldShowPwaHint({ ...base, dismissed: true })).toBe(false);
    expect(shouldShowPwaHint({ ...base, platform: 'other' })).toBe(false);
  });
});
