// The check-in database helpers (api/_checkin-db.js) against an in-memory database
// (api/_fake-supabase.js). Eligibility used to be tested through the Temporal worker's `schedule`
// operation; it is tested here directly.

import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({ shelved: false }));
// Check-ins are shelved in production (CHECKIN_SHELVED); these tests run the feature as if it were on.
vi.mock('./_checkin-core.js', async (importOriginal) => ({ ...(await importOriginal()), isCheckinShelved: () => h.shelved }));

import { createFakeSupabase } from './_fake-supabase.js';
import { DbError, loadEligibility, recordEvent, recordEventOnce } from './_checkin-db.js';

const UID = '3f2b7a52-5d0a-4f3e-9c11-0a6f6a0e8a11';
const GYM = 'gym-1';

let app;
let isAdmin;
let leaderGym;

function seed(extra = {}) {
  return createFakeSupabase({
    chad_coach_settings: [{ user_id: UID, weekly_checkin: true }],
    gym_members: [{ user_id: UID, gym_id: GYM, role: 'owner', joined_at: '2026-01-01T00:00:00Z' }],
    ...extra,
  }, {
    rpc: {
      get_app_setting: ({ p_key }) => app[p_key] ?? null,
      is_admin: () => isAdmin,
      get_leader_gym_id: () => leaderGym,
    },
  });
}

beforeEach(() => {
  app = { chad_checkin_rollout: 'all' };
  isAdmin = false;
  leaderGym = null;
  h.shelved = false;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('loadEligibility', () => {
  it('an eligible user with the switch on', async () => {
    expect(await loadEligibility(seed().client, UID)).toEqual({ enabled: true, reason: null, gymId: GYM });
  });

  it('shelved: rolled out to nobody, even for an eligible user with the switch on', async () => {
    h.shelved = true;
    expect(await loadEligibility(seed().client, UID)).toEqual({ enabled: true, reason: 'rollout', gymId: null });
  });

  it('reports the switch separately from eligibility, and a missing settings row as off', async () => {
    const off = seed({ chad_coach_settings: [{ user_id: UID, weekly_checkin: false }] });
    expect(await loadEligibility(off.client, UID)).toEqual({ enabled: false, reason: null, gymId: GYM });
    const none = seed({ chad_coach_settings: [] });
    expect(await loadEligibility(none.client, UID)).toMatchObject({ enabled: false, reason: null });
  });

  it('rollout: admin only by default, everyone on "all"', async () => {
    const db = seed();
    app.chad_checkin_rollout = null;
    expect((await loadEligibility(db.client, UID)).reason).toBe('rollout');
    app.chad_checkin_rollout = 'admin';
    expect((await loadEligibility(db.client, UID)).reason).toBe('rollout');
    isAdmin = true;
    expect((await loadEligibility(db.client, UID)).reason).toBeNull();
    isAdmin = false;
    app.chad_checkin_rollout = ' ALL ';
    expect((await loadEligibility(db.client, UID)).reason).toBeNull();
    // is_admin was asked about the given user id.
    expect(db.writes('rpc', 'is_admin')[0].payload).toEqual({ p_user_id: UID });
  });

  it('a group member is not eligible even though they own a personal gym', async () => {
    leaderGym = 'leader-gym';
    expect(await loadEligibility(seed().client, UID)).toEqual({ enabled: true, reason: 'group_member', gymId: null });
  });

  it('a user with no gym they can write to (a plain member, or none) has no_gym', async () => {
    const member = seed({ gym_members: [{ user_id: UID, gym_id: GYM, role: 'member', joined_at: '2026-01-01T00:00:00Z' }] });
    expect((await loadEligibility(member.client, UID)).reason).toBe('no_gym');
    const none = seed({ gym_members: [] });
    expect((await loadEligibility(none.client, UID)).reason).toBe('no_gym');
  });

  it('picks the oldest writable gym, the way the kit does', async () => {
    const db = seed({ gym_members: [
      { user_id: UID, gym_id: 'gym-z', role: 'owner', joined_at: '2026-02-01T00:00:00Z' },
      { user_id: UID, gym_id: GYM, role: 'owner', joined_at: '2026-01-01T00:00:00Z' },
    ] });
    expect((await loadEligibility(db.client, UID)).gymId).toBe(GYM);
  });

  it('a failed read throws, never "not eligible"', async () => {
    for (const key of ['gym_members.select', 'chad_coach_settings.select']) {
      const db = seed();
      db.fail(key, { code: '57014', message: 'canceling statement due to statement timeout' });
      await expect(loadEligibility(db.client, UID), key).rejects.toBeInstanceOf(DbError);
    }
    // The leader lookup is an rpc: an error there must not read as "not a group member" either.
    const db = seed();
    const original = db.client.rpc;
    db.client.rpc = async (name, args) => (name === 'get_leader_gym_id' ? { data: null, error: { code: '57014', message: 'timeout' } } : original(name, args));
    await expect(loadEligibility(db.client, UID)).rejects.toBeInstanceOf(DbError);
  });
});

describe('recordEventOnce without a workflow or run', () => {
  const ctx = { userId: UID, workflowId: null, runId: null, instigation: 'schedule', attempt: 1 };
  const key = { kind: 'weekly', week: 3 };

  it('counts a unit of work once, however often it is asked', async () => {
    const db = seed();
    expect(await recordEventOnce(db.client, ctx, 'run.started', { step: 'review' }, key)).toBe(true);
    expect(await recordEventOnce(db.client, ctx, 'run.started', { step: 'review' }, key)).toBe(false);
    expect(db.rows('chad_events')).toHaveLength(1);
    expect(db.rows('chad_events')[0]).toMatchObject({ user_id: UID, event: 'run.started', step: 'review', metadata: { kind: 'weekly', week: 3 } });
  });

  it('a different week, event or instigation is its own unit', async () => {
    const db = seed();
    await recordEventOnce(db.client, ctx, 'run.started', {}, key);
    expect(await recordEventOnce(db.client, ctx, 'run.started', {}, { kind: 'weekly', week: 4 })).toBe(true);
    expect(await recordEventOnce(db.client, ctx, 'completed', {}, key)).toBe(true);
    expect(await recordEventOnce(db.client, { ...ctx, instigation: 'day_missed' }, 'run.started', {}, key)).toBe(true);
    expect(db.rows('chad_events')).toHaveLength(4);
  });

  it('asks for a null workflow and run with is(), because eq(column, null) would match the text "null"', async () => {
    const db = seed();
    const calls = [];
    const from = db.client.from.bind(db.client);
    db.client.from = (table) => {
      const query = from(table);
      if (table === 'chad_events') {
        for (const method of ['eq', 'is']) {
          const original = query[method].bind(query);
          query[method] = (column, value) => { calls.push([method, column, value]); return original(column, value); };
        }
      }
      return query;
    };
    await recordEventOnce(db.client, ctx, 'run.started', {}, key);
    expect(calls).toContainEqual(['is', 'workflow_id', null]);
    expect(calls).toContainEqual(['is', 'run_id', null]);
    expect(calls).not.toContainEqual(['eq', 'workflow_id', null]);
    expect(calls).not.toContainEqual(['eq', 'run_id', null]);
  });

  it('does not mix up users', async () => {
    const db = seed();
    await recordEventOnce(db.client, ctx, 'run.started', {}, key);
    expect(await recordEventOnce(db.client, { ...ctx, userId: 'someone-else' }, 'run.started', {}, key)).toBe(true);
  });

  it('with a workflow and run it still dedupes per run', async () => {
    const db = seed();
    const a = { ...ctx, workflowId: 'wf', runId: 'run-1' };
    await recordEventOnce(db.client, a, 'run.started', {}, key);
    expect(await recordEventOnce(db.client, a, 'run.started', {}, key)).toBe(false);
    expect(await recordEventOnce(db.client, { ...a, runId: 'run-2' }, 'run.started', {}, key)).toBe(true);
  });
});

describe('recordEvent', () => {
  it('never throws when the insert fails', async () => {
    const db = seed();
    db.fail('chad_events.insert');
    await expect(recordEvent(db.client, { userId: UID, instigation: 'schedule' }, 'completed', {})).resolves.toBeUndefined();
  });
});
