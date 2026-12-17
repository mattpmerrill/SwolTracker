import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '../test/hookHarness.js';

vi.mock('react', async () => (await import('../test/hookHarness.js')).fakeReact);

const db = vi.hoisted(() => ({}));
vi.mock('../lib/supabase', () => ({ db }));

import { useAppBootstrap } from './useAppBootstrap';
import { resolveProgramCycles } from '../lib/programCycleState';

const flush = () => new Promise((resolve) => { setTimeout(resolve, 0); });
const authUser = { id: 'u1', email: 'a@x.com', user_metadata: {} };
const CYCLE = { id: 'c1', gymId: 'g-own', name: 'Strength Base', startWeek: 1, weekCount: 4 };

function installDb({ role = 'independent', cycles = [CYCLE] } = {}) {
  Object.assign(db, {
    readProfile: vi.fn().mockResolvedValue({ profile: { onboarding_completed: true, program_start_date: '2026-09-07' }, error: null }),
    getBuddies: vi.fn().mockResolvedValue([]),
    getReceivedRequests: vi.fn().mockResolvedValue([]),
    getSentRequests: vi.fn().mockResolvedValue([]),
    getGroupRole: vi.fn().mockResolvedValue({ role, leader_id: role === 'member' ? 'leader' : null }),
    getGroupMembers: vi.fn().mockResolvedValue([]),
    getLeaderGymId: vi.fn().mockResolvedValue(role === 'member' ? 'g-leader' : null),
    getUserMaxes: vi.fn().mockResolvedValue({}),
    getMyGyms: vi.fn().mockResolvedValue([{ id: 'g-own' }]),
    hasUnreadAgentMessages: vi.fn().mockResolvedValue(false),
    getLatestCoachNote: vi.fn().mockResolvedValue(null),
    hasAgentKey: vi.fn().mockResolvedValue(false),
    getGymEquipment: vi.fn().mockResolvedValue([]),
    getAllWorkoutPrograms: vi.fn().mockResolvedValue({}),
    hasProgramWeeks: vi.fn().mockResolvedValue(false),
    getWorkoutLogsInWeekRange: vi.fn().mockResolvedValue([]),
    getWorkoutCompletions: vi.fn().mockResolvedValue([]),
    getMissedDays: vi.fn().mockResolvedValue([]),
    getProgramCycles: typeof cycles === 'function' ? cycles : vi.fn().mockResolvedValue(cycles),
  });
}

async function loadBundle() {
  const view = renderHook((user) => useAppBootstrap(user), authUser);
  await flush();
  const { bundle, loadError } = view.result.current;
  view.unmount();
  return { bundle, loadError };
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('resolveProgramCycles', () => {
  it('keeps an array and marks it loaded, including the empty one', () => {
    expect(resolveProgramCycles([CYCLE])).toEqual({ programCycles: [CYCLE], programCyclesLoaded: true });
    expect(resolveProgramCycles([])).toEqual({ programCycles: [], programCyclesLoaded: true });
  });

  it('turns a failed read (null) into an empty list that is not marked loaded', () => {
    expect(resolveProgramCycles(null)).toEqual({ programCycles: [], programCyclesLoaded: false });
    expect(resolveProgramCycles(undefined)).toEqual({ programCycles: [], programCyclesLoaded: false });
  });
});

describe('app bootstrap and program cycles', () => {
  it('puts the cycles in the bundle, read for the program gym in the same wave as the program', async () => {
    installDb();
    const { bundle } = await loadBundle();
    expect(bundle.programCycles).toEqual([CYCLE]);
    expect(bundle.programCyclesLoaded).toBe(true);
    expect(db.getProgramCycles).toHaveBeenCalledTimes(1);
    expect(db.getProgramCycles).toHaveBeenCalledWith('g-own');
  });

  it('reads a group member\'s cycles from the leader\'s gym, like the program', async () => {
    installDb({ role: 'member' });
    await loadBundle();
    expect(db.getAllWorkoutPrograms).toHaveBeenCalledWith('g-leader');
    expect(db.getProgramCycles).toHaveBeenCalledWith('g-leader');
  });

  it('an empty answer is loaded: the gym really has no program', async () => {
    installDb({ cycles: [] });
    const { bundle } = await loadBundle();
    expect(bundle.programCycles).toEqual([]);
    expect(bundle.programCyclesLoaded).toBe(true);
  });

  it('a failed read (null) does not fail the bootstrap and is not loaded', async () => {
    installDb({ cycles: null });
    const { bundle, loadError } = await loadBundle();
    expect(loadError).toBeNull();
    expect(bundle.kind).toBe('ready');
    expect(bundle.programCycles).toEqual([]);
    expect(bundle.programCyclesLoaded).toBe(false);
  });

  it('a read that throws does not fail the bootstrap either', async () => {
    installDb({ cycles: vi.fn().mockRejectedValue(new Error('network')) });
    const { bundle, loadError } = await loadBundle();
    expect(loadError).toBeNull();
    expect(bundle.programCyclesLoaded).toBe(false);
    expect(bundle.workoutProgram).toEqual({});
  });
});
