import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { executeToolWithGuards, isAppError } from '@bot-native/sdk';
import { z } from 'zod';
import { buildApp } from '../sdk-adapter.js';
import { createActionTools, SetProgramCycleShape } from '../tools/actions.js';
import { createQueryTools } from '../tools/queries.js';
import { createMcpMockSupabase } from './mockSupabase.js';

type Sb = ReturnType<typeof createMcpMockSupabase>;

// Friday 2026-10-09 in America/Denver with start date 2026-06-01 is program week 19.
const NOW = new Date('2026-10-09T18:00:00Z');
const OTHER_GYM = '11111111-1111-4111-8111-111111111111';

const row = (over: Record<string, unknown> = {}) => ({
  id: 'c1',
  gym_id: 'g1',
  name: 'Strength Base',
  goal: null,
  start_week: 18,
  week_count: 4,
  source: 'agent',
  ...over,
});

function setup(opts: { cycles?: unknown[]; programWeeks?: number[]; saved?: unknown; role?: string } = {}) {
  const sb = createMcpMockSupabase();
  sb.respond('gym_members.list', {
    data: [{ gym_id: 'g1', role: opts.role ?? 'owner', joined_at: '2026-01-01', gyms: { id: 'g1', name: 'Home' } }],
    error: null,
  });
  sb.respond('profiles.single', { data: { program_start_date: '2026-06-01', timezone: 'America/Denver' }, error: null });
  sb.respond('program_cycles.list', { data: opts.cycles ?? [], error: null });
  sb.respond('workout_programs.list', {
    data: (opts.programWeeks ?? [18, 19]).map((week_number) => ({ week_number })),
    error: null,
  });
  sb.respond('program_cycles.single', { data: opts.saved ?? row(), error: null });
  return sb;
}

function toolsFor(sb: Sb, userId = 'u1') {
  const queries = createQueryTools(sb, userId);
  const events = { emit: vi.fn(async () => undefined) } as any;
  return createActionTools(sb, userId, events, queries);
}

const writes = (sb: Sb) =>
  sb.calls.filter(([table, op]) => table === 'program_cycles' && ['insert', 'update', 'upsert', 'delete'].includes(op));
const payloadOf = (sb: Sb, op: 'insert' | 'update') =>
  sb.calls.find(([table, method]) => table === 'program_cycles' && method === op)?.[2][0];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('set_program_cycle', () => {
  it('creates a cycle as source "agent" owned by the key user, and says what is left to write', async () => {
    const sb = setup({ saved: row({ goal: 'Add 10 lb to squat' }) });
    const result = await toolsFor(sb).set_program_cycle({
      name: 'Strength Base',
      goal: 'Add 10 lb to squat',
      start_week: 18,
      week_count: 4,
    });

    expect(payloadOf(sb, 'insert')).toEqual({
      gym_id: 'g1',
      name: 'Strength Base',
      goal: 'Add 10 lb to squat',
      start_week: 18,
      week_count: 4,
      source: 'agent',
      created_by: 'u1',
    });
    expect(writes(sb)).toHaveLength(1);
    expect(result.success).toBe(true);
    expect(result.message).toBe(
      'Saved "Strength Base": weeks 18 to 21 (4 weeks). You are in week 2 of 4. Weeks 20 and 21 have no workouts yet.',
    );
    expect(result.data).toEqual({
      cycle: { id: 'c1', name: 'Strength Base', goal: 'Add 10 lb to squat', start_week: 18, end_week: 21, week_count: 4, source: 'agent' },
      action: 'created',
      gym_id: 'g1',
      current_week: 19,
      week_in_cycle: 2,
      weeks_without_program: [20, 21],
    });
  });

  it('reads the program weeks of the range for the verified gym only', async () => {
    const sb = setup();
    await toolsFor(sb).set_program_cycle({ name: 'Strength Base', start_week: 18, week_count: 4 });
    const programCalls = sb.calls.filter(([table]) => table === 'workout_programs').map(([, op, args]) => [op, ...args]);
    expect(programCalls).toContainEqual(['eq', 'gym_id', 'g1']);
    expect(programCalls).toContainEqual(['gte', 'week_number', 18]);
    expect(programCalls).toContainEqual(['lte', 'week_number', 21]);
  });

  it('lists the weeks that have no workouts, and says so when every week is written', async () => {
    const some = await toolsFor(setup({ programWeeks: [18, 21] })).set_program_cycle({
      name: 'Strength Base',
      start_week: 18,
      week_count: 4,
    });
    expect(some.data.weeks_without_program).toEqual([19, 20]);
    expect(some.message).toContain('Weeks 19 and 20 have no workouts yet.');

    const one = await toolsFor(setup({ programWeeks: [18, 19, 21] })).set_program_cycle({
      name: 'Strength Base',
      start_week: 18,
      week_count: 4,
    });
    expect(one.message).toContain('Week 20 has no workouts yet.');

    const all = await toolsFor(setup({ programWeeks: [18, 19, 20, 21] })).set_program_cycle({
      name: 'Strength Base',
      start_week: 18,
      week_count: 4,
    });
    expect(all.data.weeks_without_program).toEqual([]);
    expect(all.message).toContain('Every week has workouts.');

    const run = await toolsFor(setup({ programWeeks: [] })).set_program_cycle({
      name: 'Strength Base',
      start_week: 18,
      week_count: 4,
    });
    expect(run.message).toContain('Weeks 18 to 21 have no workouts yet.');
  });

  it('says so when the current week is outside the program', async () => {
    const result = await toolsFor(setup({ saved: row({ start_week: 30, week_count: 1 }) })).set_program_cycle({
      name: 'Peak',
      start_week: 30,
      week_count: 1,
    });
    expect(result.data.week_in_cycle).toBeNull();
    expect(result.message).toContain('"Strength Base": week 30 (1 week). The current week (19) is not in it.');
  });

  it('trims the name and stores an empty goal as null', async () => {
    const sb = setup();
    await toolsFor(sb).set_program_cycle({ name: '  Strength Base  ', goal: '   ', start_week: 18, week_count: 4 });
    expect(payloadOf(sb, 'insert')).toMatchObject({ name: 'Strength Base', goal: null });
  });

  describe('when it overlaps exactly one program', () => {
    it('updates that row in place, without touching ownership or review fields', async () => {
      const sb = setup({
        cycles: [row({ id: 'c1', start_week: 18, week_count: 4, source: 'app' })],
        saved: row({ id: 'c1', name: 'Strength Base II', start_week: 18, week_count: 6, source: 'app' }),
      });
      const result = await toolsFor(sb).set_program_cycle({
        name: 'Strength Base II',
        goal: 'Peak for the meet',
        start_week: 18,
        week_count: 6,
      });

      expect(payloadOf(sb, 'update')).toEqual({
        name: 'Strength Base II',
        goal: 'Peak for the meet',
        start_week: 18,
        week_count: 6,
      });
      for (const key of ['created_by', 'created_at', 'reviewed_at', 'id', 'gym_id', 'source']) {
        expect(payloadOf(sb, 'update')).not.toHaveProperty(key);
      }
      expect(sb.calls).toContainEqual(['program_cycles', 'eq', ['id', 'c1']]);
      expect(sb.calls).toContainEqual(['program_cycles', 'eq', ['gym_id', 'g1']]);
      expect(payloadOf(sb, 'insert')).toBeUndefined();
      expect(writes(sb)).toHaveLength(1);
      expect(result.data).toMatchObject({ action: 'updated', cycle: { id: 'c1', end_week: 23, source: 'app' } });
      expect(result.message.startsWith('Updated "Strength Base II": weeks 18 to 23 (6 weeks).')).toBe(true);
    });

    it('ends a program early by shrinking week_count', async () => {
      const sb = setup({
        cycles: [row({ start_week: 18, week_count: 6 })],
        saved: row({ start_week: 18, week_count: 2 }),
      });
      const result = await toolsFor(sb).set_program_cycle({ name: 'Strength Base', start_week: 18, week_count: 2 });
      expect(payloadOf(sb, 'update')).toMatchObject({ start_week: 18, week_count: 2 });
      expect(result.data).toMatchObject({ action: 'updated', cycle: { end_week: 19 } });
    });

    it('names a backfilled program as the agent\'s, and keeps every other source', async () => {
      const backfilled = setup({ cycles: [row({ source: 'backfill' })], saved: row({ source: 'agent' }) });
      const result = await toolsFor(backfilled).set_program_cycle({ name: 'Strength Base', start_week: 18, week_count: 4 });
      expect(payloadOf(backfilled, 'update')).toMatchObject({ source: 'agent' });
      expect(result.data).toMatchObject({ cycle: { source: 'agent' } });

      for (const source of ['app', 'chad', 'agent']) {
        const sb = setup({ cycles: [row({ source })], saved: row({ source }) });
        await toolsFor(sb).set_program_cycle({ name: 'Strength Base', start_week: 18, week_count: 4 });
        expect(payloadOf(sb, 'update'), source).not.toHaveProperty('source');
      }
    });
  });

  describe('when it overlaps two or more programs', () => {
    it('refuses, lists them, and writes nothing', async () => {
      const sb = setup({
        cycles: [
          row({ id: 'c1', name: 'Base', start_week: 15, week_count: 4 }),
          row({ id: 'c2', name: 'Peak', start_week: 20, week_count: 3 }),
          row({ id: 'c3', name: 'Later', start_week: 40, week_count: 3 }),
        ],
      });
      const attempt = toolsFor(sb).set_program_cycle({ name: 'Everything', start_week: 18, week_count: 6 });

      await expect(attempt).rejects.toSatisfy((e: unknown) => {
        if (!isAppError(e) || e.code !== 'conflict') return false;
        expect(e.message).toContain('"Base" (weeks 15 to 18)');
        expect(e.message).toContain('"Peak" (weeks 20 to 22)');
        expect(e.message).not.toContain('Later');
        expect(e.message).toContain('Set each one separately');
        expect(e.details?.overlapping_cycles).toHaveLength(2);
        return true;
      });
      expect(writes(sb)).toEqual([]);
    });
  });

  describe('when the database rejects the write', () => {
    const exclusion = {
      code: '23P01',
      message: 'conflicting key value violates exclusion constraint "program_cycles_no_overlap"',
      details: 'Key (gym_id, int4range(start_week, ...))=(g1, [18,22)) conflicts with existing key',
    };

    for (const [label, cycles] of [['insert', []], ['update', [row()]]] as const) {
      it(`maps 23P01 on ${label} to a friendly conflict, without SQL and without retrying`, async () => {
        const sb = setup({ cycles: [...cycles] });
        sb.respond('program_cycles.single', { data: null, error: exclusion });
        await expect(
          toolsFor(sb).set_program_cycle({ name: 'Strength Base', start_week: 18, week_count: 4 }),
        ).rejects.toSatisfy((e: unknown) => {
          if (!isAppError(e) || e.code !== 'conflict') return false;
          expect(e.message).toBe(
            'Weeks 18 to 21 now overlap another program in this gym. Call get_program_overview to see the current programs, then try again.',
          );
          expect(e.message).not.toMatch(/constraint|exclusion|23P01|int4range/);
          return true;
        });
        expect(writes(sb)).toHaveLength(1);
      });
    }

    it('hides any other database message behind a plain failure', async () => {
      const sb = setup();
      sb.respond('program_cycles.single', {
        data: null,
        error: { code: '42P01', message: 'relation "program_cycles" does not exist' },
      });
      const result = await toolsFor(sb).set_program_cycle({ name: 'Strength Base', start_week: 18, week_count: 4 });
      expect(result.success).toBe(false);
      expect(result.message).toBe('Could not save the program. Check it with get_program_overview before trying again.');
      expect(console.warn).toHaveBeenCalledWith('set_program_cycle write failed (42P01)');
    });

    it('writes nothing when the cycles cannot be read', async () => {
      const sb = setup();
      sb.respond('program_cycles.list', { data: null, error: { code: '42P01', message: 'relation does not exist' } });
      const result = await toolsFor(sb).set_program_cycle({ name: 'Strength Base', start_week: 18, week_count: 4 });
      expect(result.success).toBe(false);
      expect(result.message).not.toContain('relation');
      expect(writes(sb)).toEqual([]);
    });
  });

  describe('input validation', () => {
    const input = z.object(SetProgramCycleShape);
    const valid = { name: 'Strength Base', start_week: 18, week_count: 4 };

    it('rejects what the table would reject, at the schema', () => {
      const bad: Array<[string, Record<string, unknown>]> = [
        ['name too long', { name: 'x'.repeat(81) }],
        ['name empty after trimming', { name: '   ' }],
        ['goal too long', { goal: 'x'.repeat(201) }],
        ['week_count 0', { week_count: 0 }],
        ['week_count 13', { week_count: 13 }],
        ['week_count fractional', { week_count: 2.5 }],
        ['start_week 0', { start_week: 0 }],
        ['start_week fractional', { start_week: 1.5 }],
        ['gym_id not a uuid', { gym_id: 'home' }],
      ];
      for (const [label, over] of bad) {
        expect(input.safeParse({ ...valid, ...over }).success, label).toBe(false);
      }
    });

    it('accepts the limits themselves', () => {
      expect(input.safeParse({ ...valid, name: 'x'.repeat(80), goal: 'x'.repeat(200), week_count: 12, start_week: 1 }).success).toBe(true);
      expect(input.safeParse({ ...valid, week_count: 1 }).success).toBe(true);
    });

    it('is enforced again inside the tool, so a caller that skips the MCP layer cannot write a bad row', async () => {
      for (const over of [{ week_count: 13 }, { week_count: 0 }, { start_week: 0 }, { name: 'x'.repeat(81) }]) {
        const sb = setup();
        await expect(toolsFor(sb).set_program_cycle({ ...valid, ...over })).rejects.toSatisfy(
          (e: unknown) => isAppError(e) && e.code === 'invalid_args',
        );
        expect(writes(sb)).toEqual([]);
      }
    });
  });
});

describe('set_program_cycle: authorization', () => {
  const ctx = (app: unknown, scopes: string[], userId = 'u1') => ({
    request: { identity: { userId, scopes }, requestId: 'r1', transport: 'http' as const },
    app: app as any,
  });
  const args = { name: 'Strength Base', start_week: 18, week_count: 4 };

  function tool(sb: Sb) {
    const app = buildApp(sb as any);
    return { app, tool: app.tools.find((t) => t.name === 'set_program_cycle')! };
  }

  it('is a write:program action tool that declares no user id argument', () => {
    const { tool: t } = tool(setup());
    expect(t.scopes).toEqual(['write:program']);
    expect(t.category).toBe('action');
    expect(Object.keys(t.schema).sort()).toEqual(['gym_id', 'goal', 'name', 'start_week', 'week_count'].sort());
  });

  it('refuses a key without write:program before touching any table', async () => {
    const sb = setup();
    const { app, tool: t } = tool(sb);
    for (const scopes of [[], ['read'], ['read', 'write:logs', 'coach']]) {
      const result = await executeToolWithGuards(t, args, ctx(app, scopes));
      expect(result.ok).toBe(false);
      expect(result.error?.code).toBe('forbidden');
      expect(result.error?.details).toMatchObject({ tool: 'set_program_cycle', missing: ['write:program'] });
    }
    expect(sb.calls).toEqual([]);
  });

  it('passes the scope guard with write:program and saves', async () => {
    const sb = setup();
    const { app, tool: t } = tool(sb);
    const result = await executeToolWithGuards(t, args, ctx(app, ['write:program']));
    expect(result.ok).toBe(true);
    expect(result.data).toMatchObject({ action: 'created' });
  });

  it('takes the user id from the key, never from the arguments', async () => {
    const sb = setup();
    const { app, tool: t } = tool(sb);
    await executeToolWithGuards(
      t,
      { ...args, user_id: 'u-attacker', created_by: 'u-attacker' },
      ctx(app, ['write:program'], 'u-key'),
    );
    expect(payloadOf(sb, 'insert')).toMatchObject({ created_by: 'u-key' });
    expect(JSON.stringify(payloadOf(sb, 'insert'))).not.toContain('u-attacker');
    // The membership lookup that authorizes the gym is scoped by the key's user.
    const memberFilters = sb.calls.filter(([table, op]) => table === 'gym_members' && op === 'eq').map(([, , a]) => a);
    expect(memberFilters.length).toBeGreaterThan(0);
    expect(memberFilters.every(([column, value]) => column === 'user_id' && value === 'u-key')).toBe(true);
    // And the schema strips the stray keys before they reach the tool.
    expect(z.object(SetProgramCycleShape).parse({ ...args, user_id: 'u-attacker' })).not.toHaveProperty('user_id');
  });

  it('refuses a gym member (not owner) without writing', async () => {
    const sb = setup({ role: 'member' });
    await expect(toolsFor(sb, 'u-member').set_program_cycle({ ...args, gym_id: 'g1' })).rejects.toSatisfy(
      (e: unknown) => isAppError(e) && e.code === 'forbidden',
    );
    expect(sb.calls.some(([table]) => table === 'program_cycles')).toBe(false);
  });

  it("refuses a workout-group member on the leader's gym, named or defaulted", async () => {
    // The member's own personal gym is writable, so only the leader lookup can stop this write.
    for (const gym_id of [undefined, 'g-leader']) {
      const sb = setup();
      sb.respond('rpc.get_leader_gym_id', { data: 'g-leader', error: null });
      sb.respond('gyms.maybeSingle', { data: { id: 'g-leader', name: 'Coach' }, error: null });
      await expect(toolsFor(sb, 'u-member').set_program_cycle({ ...args, gym_id })).rejects.toSatisfy(
        (e: unknown) => isAppError(e) && e.code === 'forbidden' && e.message.includes('Coach'),
      );
      expect(sb.calls.some(([table]) => table === 'program_cycles')).toBe(false);
      expect(sb.calls.some(([table]) => table === 'workout_programs')).toBe(false);
    }
  });

  it('refuses a gym_id the user does not belong to, and reads and writes nothing in it', async () => {
    const sb = setup();
    await expect(toolsFor(sb).set_program_cycle({ ...args, gym_id: OTHER_GYM })).rejects.toSatisfy(
      (e: unknown) => isAppError(e) && e.code === 'not_found',
    );
    expect(sb.calls.some(([table]) => table === 'program_cycles')).toBe(false);
    expect(sb.calls.some(([table]) => table === 'workout_programs')).toBe(false);
  });
});
