import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '../test/hookHarness.js';

vi.mock('react', async () => (await import('../test/hookHarness.js')).fakeReact);

const db = vi.hoisted(() => ({}));
vi.mock('../lib/supabase', () => ({ db }));

const lanes = vi.hoisted(() => ({ marks: [] }));
vi.mock('../lib/writeLanes', () => ({ getWriteLanes: () => ({ checkpoint: () => { lanes.marks.push('mark'); return new Set(); } }) }));

import { useAppBootstrap } from './useAppBootstrap';
import { FIRST_PROGRAM_NEED, resolveFirstProgramNeed } from '../lib/firstProgram';

const flush = () => new Promise((resolve) => { setTimeout(resolve, 0); });
const authUser = { id: 'u1', email: 'a@x.com', user_metadata: {} };

// What the bundle must say about the program, so the app can tell "no program" from "could not look".
function installDb({ role = 'independent', roleKnown = true, gyms = [{ id: 'g-own', role: 'owner' }], programs = {}, hasProgramWeeks = false } = {}) {
  Object.assign(db, {
    readProfile: vi.fn().mockResolvedValue({ profile: { onboarding_completed: true, program_start_date: '2026-09-07' }, error: null }),
    getBuddies: vi.fn().mockResolvedValue([]),
    getReceivedRequests: vi.fn().mockResolvedValue([]),
    getSentRequests: vi.fn().mockResolvedValue([]),
    getGroupRole: vi.fn().mockResolvedValue({ role, roleKnown, leader_id: role === 'member' ? 'leader' : null }),
    getGroupMembers: vi.fn().mockResolvedValue([]),
    getLeaderGymId: vi.fn().mockResolvedValue(role === 'member' ? 'g-leader' : null),
    getUserMaxes: vi.fn().mockResolvedValue({}),
    getMyGyms: vi.fn().mockResolvedValue(gyms),
    hasUnreadAgentMessages: vi.fn().mockResolvedValue(false),
    getLatestCoachNote: vi.fn().mockResolvedValue(null),
    hasAgentKey: vi.fn().mockResolvedValue(false),
    getGymEquipment: vi.fn().mockResolvedValue([]),
    getAllWorkoutPrograms: vi.fn().mockResolvedValue(programs),
    hasProgramWeeks: typeof hasProgramWeeks === 'function' ? hasProgramWeeks : vi.fn().mockResolvedValue(hasProgramWeeks),
    getWorkoutLogsInWeekRange: vi.fn().mockResolvedValue([]),
    getWorkoutCompletions: vi.fn().mockResolvedValue([]),
    getMissedDays: vi.fn().mockResolvedValue([]),
    getProgramCycles: vi.fn().mockResolvedValue([]),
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

describe('app bootstrap and the first program', () => {
  it('says the gym has no program week, and which role the person has in it', async () => {
    installDb({ hasProgramWeeks: false });
    const { bundle } = await loadBundle();
    expect(bundle.hasProgramWeeks).toBe(false);
    expect(bundle.gymRole).toBe('owner');
    expect(db.hasProgramWeeks).toHaveBeenCalledWith('g-own');
  });

  it('says the gym has a program', async () => {
    installDb({ hasProgramWeeks: true, programs: { 1: {} } });
    expect((await loadBundle()).bundle.hasProgramWeeks).toBe(true);
  });

  it('says "unknown" (null) when the check failed, and the app still loads', async () => {
    installDb({ hasProgramWeeks: null });
    const { bundle, loadError } = await loadBundle();
    expect(loadError).toBeNull();
    expect(bundle.hasProgramWeeks).toBeNull();
  });

  it('a check that throws is unknown too, not a failed bootstrap', async () => {
    installDb({ hasProgramWeeks: vi.fn().mockRejectedValue(new Error('network')) });
    const { bundle, loadError } = await loadBundle();
    expect(loadError).toBeNull();
    expect(bundle.hasProgramWeeks).toBeNull();
  });

  it('a group member is checked against the leader\'s gym, like the program', async () => {
    installDb({ role: 'member', hasProgramWeeks: true });
    const { bundle } = await loadBundle();
    expect(db.hasProgramWeeks).toHaveBeenCalledWith('g-leader');
    expect(bundle.groupRole).toBe('member');
  });

  it('no gym at all: unknown, nothing is asked', async () => {
    installDb({ gyms: [] });
    const { bundle } = await loadBundle();
    expect(bundle.hasProgramWeeks).toBeNull();
    expect(bundle.gymRole).toBeNull();
    expect(db.hasProgramWeeks).not.toHaveBeenCalled();
  });

  it('marks no week as loaded when the set logs could not be read, so nothing fills over them', async () => {
    installDb();
    db.getWorkoutLogsInWeekRange.mockResolvedValue(null);
    const { bundle, loadError } = await loadBundle();
    expect(loadError).toBeNull();
    expect(bundle.logFromWeek).toBe(Infinity);
    expect(bundle.exerciseLog).toEqual({});
  });

  it('marks what was confirmed when the set logs are read, not before the reads ahead of them', async () => {
    installDb();
    lanes.marks.length = 0;
    db.hasAgentKey.mockImplementation(async () => { lanes.marks.push('wave one'); return false; });
    db.getWorkoutLogsInWeekRange.mockImplementation(async () => { lanes.marks.push('logs'); return []; });

    await loadBundle();

    expect(lanes.marks).toEqual(['wave one', 'mark', 'logs']);
  });

  it('says the group role is known when the read worked', async () => {
    installDb({ role: 'member', hasProgramWeeks: true });
    expect((await loadBundle()).bundle.groupRoleKnown).toBe(true);
  });

  it('a failed group role read says so, and the first-program need is unknown, not yes', async () => {
    // What the repository answers for an RPC error: independent, flagged as not known. The member's
    // own gym has no weeks, which on its own would be a "yes".
    installDb({ role: 'independent', roleKnown: false, hasProgramWeeks: false });
    const { bundle, loadError } = await loadBundle();
    expect(loadError).toBeNull();
    expect(bundle.groupRole).toBe('independent');
    expect(bundle.groupRoleKnown).toBe(false);
    expect(bundle.hasProgramWeeks).toBe(false);
    const need = resolveFirstProgramNeed({
      onboarded: true,
      ownsGym: Boolean(bundle.gymId) && bundle.gymRole === 'owner',
      groupRole: bundle.groupRole,
      groupRoleKnown: bundle.groupRoleKnown,
      hasProgramWeeks: bundle.hasProgramWeeks,
      dismissed: false,
    });
    expect(need).toBe(FIRST_PROGRAM_NEED.UNKNOWN);
  });
});
