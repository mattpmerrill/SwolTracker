import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '../test/hookHarness.js';

vi.mock('react', async () => (await import('../test/hookHarness.js')).fakeReact);

const mocks = vi.hoisted(() => ({
  db: { completeOnboarding: vi.fn() },
  findOrCreatePersonalGym: vi.fn(),
  logError: vi.fn(),
}));
vi.mock('../lib/supabase', () => ({ db: mocks.db }));
vi.mock('../lib/ensureGym', () => ({ findOrCreatePersonalGym: mocks.findOrCreatePersonalGym }));
vi.mock('../lib/errorService', async (importOriginal) => ({ ...(await importOriginal()), logError: mocks.logError }));

import { useOnboardingActions } from './useOnboardingActions';

const ANSWERS = {
  displayName: 'Zelda', gender: 'female', age: 31, weightLbs: 140, fitnessGoals: ['strength'],
  workoutDays: ['Monday', 'Thursday'], workoutDuration: '45 min', workoutLocation: 'gym', equipment: ['Barbell'],
  programStartDate: '2026-12-21',
};

function mount({ gymId = null } = {}) {
  const setGymId = vi.fn();
  const view = renderHook(() => useOnboardingActions({ authUser: { id: 'u1' }, gymId, setGymId }));
  return { view, setGymId };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.findOrCreatePersonalGym.mockResolvedValue({ id: 'g1' });
  mocks.db.completeOnboarding.mockResolvedValue(true);
  mocks.logError.mockResolvedValue(undefined);
});

describe('useOnboardingActions: saving the profile and equipment', () => {
  it('makes the gym, saves the profile and equipment, and says it worked. It writes no program.', async () => {
    const { view, setGymId } = mount();
    const result = await view.result.current.handleSaveOnboardingProfile(ANSWERS);
    expect(result).toEqual({ ok: true });
    expect(mocks.findOrCreatePersonalGym).toHaveBeenCalledWith(mocks.db, 'u1');
    expect(setGymId).toHaveBeenCalledWith('g1');
    expect(mocks.db.completeOnboarding).toHaveBeenCalledWith('u1', ANSWERS);
    expect(Object.keys(view.result.current)).toEqual(['handleSaveOnboardingProfile']);
  });

  it('a profile save that fails is reported with a plain message, and logged', async () => {
    mocks.db.completeOnboarding.mockResolvedValue(false);
    const { view } = mount();
    const result = await view.result.current.handleSaveOnboardingProfile(ANSWERS);
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/could not save/i);
    expect(result.message).not.toMatch(/rpc|sql|error:/i);
    expect(mocks.logError).toHaveBeenCalledTimes(1);
  });

  it('a save that throws is a failure too', async () => {
    mocks.db.completeOnboarding.mockRejectedValue(new Error('network'));
    const { view } = mount();
    expect((await view.result.current.handleSaveOnboardingProfile(ANSWERS)).ok).toBe(false);
    expect(mocks.logError).toHaveBeenCalled();
  });

  it('a gym that could not be made stops before the profile is touched', async () => {
    mocks.findOrCreatePersonalGym.mockResolvedValue({ id: null, error: new Error('rpc 404') });
    const { view } = mount();
    const result = await view.result.current.handleSaveOnboardingProfile(ANSWERS);
    expect(result.ok).toBe(false);
    expect(mocks.db.completeOnboarding).not.toHaveBeenCalled();
    expect(result.message).not.toContain('404');
  });

  it('reuses the gym it already has', async () => {
    const { view } = mount({ gymId: 'g9' });
    await view.result.current.handleSaveOnboardingProfile(ANSWERS);
    expect(mocks.findOrCreatePersonalGym).not.toHaveBeenCalled();
  });

  it('no signed-in user is a failure, not a crash', async () => {
    const view = renderHook(() => useOnboardingActions({ authUser: null, gymId: null, setGymId: vi.fn() }));
    expect((await view.result.current.handleSaveOnboardingProfile(ANSWERS)).ok).toBe(false);
  });
});
