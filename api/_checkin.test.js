// POST /api/checkin with an in-memory database (api/_fake-supabase.js) and a mocked tool kit. No
// network. The operations behind the actions (api/_checkin-ops.js) are the real code unless a test
// replaces `runOp` to script a failure. Check-ins are shelved in production (CHECKIN_SHELVED); these
// tests run the feature as if it were on. The shelved answer itself is pinned, unmocked, in
// api/_checkin.shelved.test.js.

import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
  db: null,
  kit: null,
  runOp: null,
  actualRunOp: null,
  blocked: false,
  shelved: false,
}));

vi.mock('@supabase/supabase-js', () => ({ createClient: () => h.db.client }));
vi.mock('./_checkin-core.js', async (importOriginal) => ({ ...(await importOriginal()), isCheckinShelved: () => h.shelved }));
vi.mock('../mcp/dist/mcp/src/sdk-adapter.js', () => ({ buildToolKit: (...args) => h.kit.build(...args) }));
vi.mock('./_checkin-ops.js', async (importOriginal) => {
  const actual = await importOriginal();
  h.actualRunOp = actual.runOp;
  return { ...actual, runOp: (...args) => h.runOp(...args) };
});

import handler from './checkin.js';
import { OpError } from './_checkin-ops.js';
import { createFakeSupabase } from './_fake-supabase.js';

const UID = '3f2b7a52-5d0a-4f3e-9c11-0a6f6a0e8a11';
const OTHER = '9c1d2e3f-4a5b-4c6d-8e7f-0a1b2c3d4e5f';
const CID = '5b8e6f3a-1c2d-4e5f-8a9b-0c1d2e3f4a5b';
const OID = '6c9f7a4b-2d3e-4f50-9bac-1d2e3f4a5b6c';
const GYM = 'gym-1';

const day = (focus, ...names) => ({ focus, exercises: names.map((name) => ({ name, sets: 3, reps: '8' })) });
const REST = { focus: 'Rest Day', exercises: [] };
const WEEK2 = {
  Monday: day('Push', 'Bench Press'), Tuesday: day('Pull', 'Row'), Wednesday: REST, Thursday: REST,
  Friday: REST, Saturday: REST, Sunday: REST,
};
const CHANGE = { id: 'c1', day: 'Monday', summary: 'Bench up', reason: 'Clean sessions.', before: WEEK2.Monday, after: day('Push', 'Bench Press +5') };
const FAR_FUTURE = '2099-01-01T00:00:00.000Z';

let settings;
let isAdmin;
let leaderGym;

function seed(extra = {}) {
  return createFakeSupabase({
    chad_coach_settings: [{ user_id: UID, weekly_checkin: false }],
    chad_checkins: [{ id: CID, user_id: UID, gym_id: GYM, target_week: 2, status: 'pending', changes: [CHANGE], expires_at: FAR_FUTURE }],
    chad_missed_offers: [{ id: OID, user_id: UID, week: 2, from_day: 'Tuesday', to_day: 'Thursday', status: 'pending', expires_at: FAR_FUTURE }],
    workout_programs: [{ gym_id: GYM, week_number: 2, program_data: WEEK2 }],
    gym_members: [{ user_id: UID, gym_id: GYM, role: 'owner', joined_at: '2026-01-01T00:00:00Z' }],
    ...extra,
  }, {
    auth: (token) => (token === 'good-token' ? UID : null),
    rpc: {
      check_rate_limit: () => !h.blocked,
      get_app_setting: ({ p_key }) => settings[p_key] ?? null,
      is_admin: () => isAdmin,
      get_leader_gym_id: () => leaderGym,
    },
  });
}

async function call(body, { token = 'good-token', method = 'POST' } = {}) {
  const req = { method, body, headers: token ? { authorization: `Bearer ${token}` } : {} };
  const res = {
    statusCode: 200,
    body: undefined,
    headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; },
    json(b) { this.body = b; return this; },
    end() { return this; },
  };
  await handler(req, res);
  return res;
}

const decide = (extra = {}) => call({ action: 'decide', checkinId: CID, acceptIds: ['c1'], ...extra });
const answer = (accept = true) => call({ action: 'missed', offerId: OID, accept });
const missedEvent = (extra = {}) => call({ action: 'event', type: 'day_missed', week: 2, day: 'Tuesday', ...extra });
const rpcCalls = (name) => h.db.writes('rpc', name);
const opNames = () => h.runOp.mock.calls.map(([name]) => name);
const row = (table, id) => h.db.rows(table).find((r) => r.id === id);

beforeEach(() => {
  process.env.SUPABASE_URL = 'http://localhost:54321';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-not-real';
  settings = { chad_checkin_rollout: 'all' };
  isAdmin = false;
  leaderGym = null;
  h.shelved = false;
  h.blocked = false;
  h.db = seed();
  const apply = vi.fn(async (_week, days) => ({ success: true, message: 'ok', data: { applied: Object.keys(days), skipped: [] } }));
  h.kit = { build: vi.fn(() => h.kit), queries: {}, actions: { apply_program_days: apply } };
  h.runOp = vi.fn((...args) => h.actualRunOp(...args));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('POST /api/checkin: gates', () => {
  it('answers OPTIONS, rejects other methods, and 400s a bad body', async () => {
    expect((await call(undefined, { method: 'OPTIONS' })).statusCode).toBe(200);
    expect((await call(undefined, { method: 'GET' })).statusCode).toBe(405);
    for (const body of [undefined, {}, { action: 'nope' }, { action: 'settings' }, { action: 'decide', checkinId: 'x', acceptIds: [] }]) {
      expect((await call(body)).statusCode, JSON.stringify(body)).toBe(400);
    }
  });

  it('503 "Check-ins are off right now." while shelved, and nothing is touched', async () => {
    h.shelved = true;
    for (const body of [{ action: 'status' }, { action: 'settings', enabled: true }, { action: 'event', type: 'day_missed', week: 3, day: 'Monday' }]) {
      const res = await call(body);
      expect(res.statusCode, body.action).toBe(503);
      expect(res.body.error).toBe('Check-ins are off right now.');
    }
    expect(h.db.writes('rpc')).toHaveLength(0);
    expect(h.runOp).not.toHaveBeenCalled();
  });

  it('401 without a token and with a bad one, and no operation runs', async () => {
    expect((await call({ action: 'status' }, { token: null })).statusCode).toBe(401);
    expect((await call({ action: 'status' }, { token: 'bad-token' })).statusCode).toBe(401);
    expect((await call({ action: 'settings', enabled: true }, { token: 'bad-token' })).statusCode).toBe(401);
    expect(h.runOp).not.toHaveBeenCalled();
    expect(h.db.writes('chad_coach_settings')).toHaveLength(0);
  });

  it('429 when the daily limit is used up, with its own counter, and no operation runs', async () => {
    h.blocked = true;
    for (const body of [
      { action: 'settings', enabled: true },
      { action: 'decide', checkinId: CID, acceptIds: [] },
      { action: 'missed', offerId: OID, accept: true },
      { action: 'event', type: 'day_missed', week: 2, day: 'Monday' },
    ]) {
      const res = await call(body);
      expect(res.statusCode, body.action).toBe(429);
    }
    expect(rpcCalls('check_rate_limit')[0].payload).toEqual({
      p_user_id: UID, p_operation: 'checkin_action', p_max_requests: 30, p_window_minutes: 1440,
    });
    expect(h.runOp).not.toHaveBeenCalled();
    expect(h.db.writes('chad_coach_settings')).toHaveLength(0);
  });

  it('never rate-limits the status action, even when the limit is spent', async () => {
    h.blocked = true;
    const res = await call({ action: 'status' });
    expect(res.statusCode).toBe(200);
    expect(rpcCalls('check_rate_limit')).toHaveLength(0);
  });
});

describe('action status', () => {
  it('reports an eligible user and the switch', async () => {
    expect((await call({ action: 'status' })).body).toEqual({ eligible: true, enabled: false, configured: true });
    h.db = seed({ chad_coach_settings: [{ user_id: UID, weekly_checkin: true }] });
    expect((await call({ action: 'status' })).body).toEqual({ eligible: true, enabled: true, configured: true });
  });

  it('gives the reason when the user cannot use it', async () => {
    settings.chad_checkin_rollout = 'admin';
    expect((await call({ action: 'status' })).body).toEqual({ eligible: false, reason: 'rollout', enabled: false, configured: true });
    isAdmin = true;
    expect((await call({ action: 'status' })).body.eligible).toBe(true);

    isAdmin = false;
    settings.chad_checkin_rollout = 'all';
    leaderGym = 'leader-gym';
    expect((await call({ action: 'status' })).body).toMatchObject({ eligible: false, reason: 'group_member' });
    leaderGym = null;
    h.db = seed({ gym_members: [] });
    expect((await call({ action: 'status' })).body).toMatchObject({ eligible: false, reason: 'no_gym' });
  });

  it('a failed database read is an error, never "not eligible"', async () => {
    h.db.fail('gym_members.select');
    const res = await call({ action: 'status', userId: OTHER });
    expect(res.statusCode).toBe(500);
    expect(res.body.reason).toBeUndefined();
  });

  it('only reads: no operation runs and nothing is written, for an enabled and eligible user too', async () => {
    h.db = seed({ chad_coach_settings: [{ user_id: UID, weekly_checkin: true }] });
    await call({ action: 'status' });
    expect(h.runOp).not.toHaveBeenCalled();
    expect(h.db.writes('chad_coach_settings', 'upsert')).toHaveLength(0);
    expect(h.db.writes('chad_checkins', 'update')).toHaveLength(0);
  });
});

describe('action settings', () => {
  it('enabling saves the row for the verified user and runs no operation', async () => {
    const res = await call({ action: 'settings', enabled: true, userId: OTHER });

    expect(res).toMatchObject({ statusCode: 200, body: { enabled: true } });
    const saved = h.db.rows('chad_coach_settings').find((r) => r.user_id === UID);
    expect(saved.weekly_checkin).toBe(true);
    expect(h.db.rows('chad_coach_settings').some((r) => r.user_id === OTHER)).toBe(false);
    expect(typeof h.db.writes('chad_coach_settings', 'upsert')[0].payload.updated_at).toBe('string');
    expect(h.runOp).not.toHaveBeenCalled();
  });

  it('refuses to enable for an ineligible user: 403 with a reason and no row', async () => {
    settings.chad_checkin_rollout = 'admin';
    const res = await call({ action: 'settings', enabled: true });
    expect(res.statusCode).toBe(403);
    expect(res.body.reason).toBe('rollout');
    expect(h.db.writes('chad_coach_settings', 'upsert')).toHaveLength(0);
  });

  it('a failed save is a 500 and nothing else happens', async () => {
    h.db.fail('chad_coach_settings.upsert');
    expect((await call({ action: 'settings', enabled: true })).statusCode).toBe(500);
    expect(h.runOp).not.toHaveBeenCalled();
  });

  it('disabling saves the row and expires what is still open, for this user only', async () => {
    h.db = seed({
      chad_coach_settings: [{ user_id: UID, weekly_checkin: true }],
      chad_checkins: [
        { id: CID, user_id: UID, gym_id: GYM, target_week: 2, status: 'pending', changes: [CHANGE], expires_at: FAR_FUTURE },
        { id: 'someone-elses', user_id: OTHER, gym_id: GYM, target_week: 2, status: 'pending' },
      ],
    });
    const res = await call({ action: 'settings', enabled: false });
    expect(res).toMatchObject({ statusCode: 200, body: { enabled: false } });
    expect(h.db.rows('chad_coach_settings')[0].weekly_checkin).toBe(false);
    expect(opNames()).toEqual(['expire_open']);
    expect(row('chad_checkins', CID).status).toBe('expired');
    expect(row('chad_missed_offers', OID).status).toBe('expired');
    expect(row('chad_checkins', 'someone-elses').status).toBe('pending');
  });

  it('disabling still answers 200 when closing what is open fails', async () => {
    h.runOp = vi.fn(async () => { throw new Error('boom'); });
    const res = await call({ action: 'settings', enabled: false });
    expect(res).toMatchObject({ statusCode: 200, body: { enabled: false } });
    expect(h.db.rows('chad_coach_settings')[0].weekly_checkin).toBe(false);
  });

  it('disabling is allowed for a user who is no longer eligible', async () => {
    settings.chad_checkin_rollout = 'admin';
    expect((await call({ action: 'settings', enabled: false })).statusCode).toBe(200);
  });
});

describe('action decide', () => {
  it('verifies the check-in is the caller\'s, applies the ticked change and stores the decision', async () => {
    const res = await decide({ acceptIds: ['c1'] });

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ status: 'applied', applied: [{ id: 'c1', day: 'Monday' }], skipped: [], alreadyDecided: false });
    expect(h.runOp).toHaveBeenCalledTimes(1);
    const [name, ctx, input] = h.runOp.mock.calls[0];
    expect(name).toBe('apply');
    expect(ctx).toMatchObject({ userId: UID, instigation: 'user_action' });
    expect(input).toEqual({ checkinId: CID, acceptIds: ['c1'] });
    expect(h.kit.build.mock.calls[0][1]).toBe(UID);
    expect(h.kit.actions.apply_program_days).toHaveBeenCalledTimes(1);
    expect(row('chad_checkins', CID)).toMatchObject({ status: 'applied' });
  });

  it('a decline (no ids) goes through the same way and saves nothing to the program', async () => {
    const res = await decide({ acceptIds: [] });
    expect(res.body).toMatchObject({ status: 'declined', applied: [], skipped: [] });
    expect(h.kit.actions.apply_program_days).not.toHaveBeenCalled();
    expect(row('chad_checkins', CID).status).toBe('declined');
  });

  it('answers the stored result when the same check-in is decided twice', async () => {
    await decide();
    const again = await decide();
    expect(again.statusCode).toBe(200);
    expect(again.body).toMatchObject({ status: 'applied', alreadyDecided: true });
    expect(h.kit.actions.apply_program_days).toHaveBeenCalledTimes(1);
  });

  it('404 and no operation for a check-in that belongs to someone else, or does not exist', async () => {
    h.db = seed({ chad_checkins: [{ id: CID, user_id: OTHER, status: 'pending' }] });
    expect((await decide()).statusCode).toBe(404);
    h.db = seed({ chad_checkins: [] });
    expect((await decide()).statusCode).toBe(404);
    expect(h.runOp).not.toHaveBeenCalled();
    expect(h.kit.actions.apply_program_days).not.toHaveBeenCalled();
  });

  it('409 when the check-in is no longer open, 409 for an unknown change id', async () => {
    h.db = seed({ chad_checkins: [{ id: CID, user_id: UID, gym_id: GYM, target_week: 2, status: 'expired' }] });
    expect((await decide()).statusCode).toBe(409);
    h.db = seed();
    const res = await decide({ acceptIds: ['c2'] });
    expect(res.statusCode).toBe(409);
    expect(res.body.error).toBe('That one already changed. Pull it up again and take another look.');
    expect(h.kit.actions.apply_program_days).not.toHaveBeenCalled();
  });

  describe('how an operation failure is answered', () => {
    const failWith = (error) => { h.runOp = vi.fn(async () => { throw error; }); };

    it('400 and 409 from the operation are a 409 "already changed"', async () => {
      for (const status of [400, 409]) {
        failWith(new OpError(status, 'stale'));
        const res = await decide();
        expect(res.statusCode, String(status)).toBe(409);
        expect(res.body.error).toBe('That one already changed. Pull it up again and take another look.');
      }
    });

    it('403 is "not yours" and 404 is "not open anymore"', async () => {
      failWith(new OpError(403, 'nope'));
      expect(await decide()).toMatchObject({ statusCode: 403, body: { error: "Chad can't change that program for you." } });
      failWith(new OpError(404, 'gone'));
      expect(await decide()).toMatchObject({ statusCode: 409, body: { error: "That check-in isn't open anymore." } });
    });

    it('anything else is a temporary 503 with no detail', async () => {
      failWith(Object.assign(new Error('relation "chad_checkins" does not exist'), { name: 'DbError' }));
      const res = await decide();
      expect(res.statusCode).toBe(503);
      expect(JSON.stringify(res.body)).not.toContain('chad_checkins');
      failWith(new OpError(503, 'Could not save the program.'));
      expect((await decide()).statusCode).toBe(503);
    });
  });
});

describe('action missed', () => {
  it('verifies the offer is the caller\'s and moves the workout when accepted', async () => {
    const res = await answer(true);
    expect(res.body).toEqual({ status: 'accepted', fromDay: 'Tuesday', toDay: 'Thursday', alreadyDecided: false });
    const [name, ctx, input] = h.runOp.mock.calls[0];
    expect(name).toBe('missed_apply');
    expect(ctx).toMatchObject({ userId: UID, instigation: 'user_action' });
    expect(input).toEqual({ offerId: OID, accept: true });
    const [week, edits] = h.kit.actions.apply_program_days.mock.calls[0];
    expect(week).toBe(2);
    expect(Object.keys(edits).sort()).toEqual(['Thursday', 'Tuesday']);
    expect(row('chad_missed_offers', OID).status).toBe('accepted');
  });

  it('declining closes the offer and moves nothing', async () => {
    expect((await answer(false)).body).toMatchObject({ status: 'declined', alreadyDecided: false });
    expect(h.kit.actions.apply_program_days).not.toHaveBeenCalled();
    expect(row('chad_missed_offers', OID).status).toBe('declined');
  });

  it('404 for another user\'s offer, 409 when the offer has expired, 503 on an upstream failure', async () => {
    h.db = seed({ chad_missed_offers: [{ id: OID, user_id: OTHER, status: 'pending' }] });
    expect((await answer(true)).statusCode).toBe(404);
    expect(h.runOp).not.toHaveBeenCalled();

    h.db = seed({ chad_missed_offers: [{ id: OID, user_id: UID, week: 2, from_day: 'Tuesday', to_day: 'Thursday', status: 'expired' }] });
    expect((await answer(true)).statusCode).toBe(409);

    h.db = seed();
    h.kit.actions.apply_program_days = vi.fn(async () => ({ success: false }));
    expect((await answer(true)).statusCode).toBe(503);
  });
});

describe('action event', () => {
  const scripted = (results) => {
    h.runOp = vi.fn(async (name) => {
      const result = results[name];
      if (result instanceof Error) throw result;
      return result;
    });
  };

  it('checks the day for the verified user with the day_missed instigation, pushes the offer and answers 202', async () => {
    scripted({ missed_check: { offer: { id: OID, status: 'pending' }, created: true }, notify: { sent: 1 } });
    const res = await missedEvent({ userId: OTHER });
    expect(res).toMatchObject({ statusCode: 202, body: { queued: true } });

    expect(opNames()).toEqual(['missed_check', 'notify']);
    const [, ctx, input] = h.runOp.mock.calls[0];
    expect(ctx).toMatchObject({ userId: UID, instigation: 'day_missed' });
    expect(input).toEqual({ week: 2, day: 'Tuesday' });
    expect(h.runOp.mock.calls[1][2]).toEqual({ kind: 'missed', offerId: OID });
  });

  it('sends no push when there is no open offer', async () => {
    scripted({ missed_check: { offer: null, created: false, reason: 'rest_day' } });
    expect((await missedEvent()).statusCode).toBe(202);
    expect(opNames()).toEqual(['missed_check']);
  });

  it('a push that fails never changes the answer', async () => {
    scripted({ missed_check: { offer: { id: OID, status: 'pending' }, created: true }, notify: new Error('push down') });
    expect(await missedEvent()).toMatchObject({ statusCode: 202, body: { queued: true } });
  });

  it('202 queued: false for a user who is not eligible or has the switch off, 503 when the check fails', async () => {
    scripted({ missed_check: new OpError(403, 'The weekly check-in is switched off.') });
    expect(await missedEvent()).toMatchObject({ statusCode: 202, body: { queued: false } });

    scripted({ missed_check: new Error('boom') });
    expect((await missedEvent()).statusCode).toBe(503);
  });

  it('end to end through the real operation: a user with the switch off gets queued: false and no offer', async () => {
    h.db = seed({ chad_missed_offers: [] });
    const res = await missedEvent();
    expect(res).toMatchObject({ statusCode: 202, body: { queued: false } });
    expect(h.db.rows('chad_missed_offers')).toHaveLength(0);
  });
});
