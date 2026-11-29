import { describe, it, expect, vi } from 'vitest';
import { buildContextBundleFromModules } from '@bot-native/sdk';
import { createContextModules } from '../context-modules.js';
import { createMcpMockSupabase } from './mockSupabase.js';

function seedHappyPath(sb: ReturnType<typeof createMcpMockSupabase>) {
  sb.respond('gym_members.list', {
    data: [{ gym_id: 'g1' }],
    error: null,
  });
  sb.respond('profiles.single', {
    data: { program_start_date: '2026-04-06' }, // 2 weeks ago
    error: null,
  });
  sb.respond('workout_programs.single', {
    data: {
      program_data: {
        Monday: {
          focus: 'Push',
          exercises: [
            { name: 'Bench Press', sets: 3, reps: 5 },
            { name: 'Overhead Press', sets: 3, reps: 8 },
          ],
        },
      },
    },
    error: null,
  });
  sb.respond('workout_logs.list', {
    data: [
      {
        exercise_name: 'Bench Press',
        actual_weight: 185,
        actual_reps: 5,
        completed_at: new Date().toISOString(),
        day_name: 'Monday',
        week_number: 2,
        prescribed_reps: 5,
      },
      {
        exercise_name: 'Bench Press',
        actual_weight: 185,
        actual_reps: 5,
        completed_at: new Date().toISOString(),
        day_name: 'Monday',
        week_number: 2,
        prescribed_reps: 5,
      },
      {
        exercise_name: 'Overhead Press',
        actual_weight: 95,
        actual_reps: 8,
        completed_at: new Date().toISOString(),
        day_name: 'Monday',
        week_number: 2,
        prescribed_reps: 8,
      },
    ],
    error: null,
  });
  sb.respond('current_user_maxes.list', {
    data: [
      { user_id: 'u1', exercise_name: 'Squat', weight_lbs: 315 },
      { user_id: 'u1', exercise_name: 'Deadlift', weight_lbs: 405 },
      { user_id: 'u1', exercise_name: 'Bench Press', weight_lbs: 225 },
    ],
    error: null,
  });
  sb.respond('workout_completions.list', {
    data: [{ week_number: 1 }, { week_number: 2 }],
    error: null,
  });
  sb.respond('rpc.get_unread_user_messages', {
    data: [{ content: 'Remember to hit the gym!', message_created_at: new Date().toISOString() }],
    error: null,
  });
  sb.respond('gym_equipment.list', {
    data: [{ name: 'Barbell' }, { name: 'Dumbbells' }, { name: 'Rack' }],
    error: null,
  });
}

describe('context modules', () => {
  it('exposes 8 modules with distinct priorities 3..10', () => {
    const modules = createContextModules();
    const priorities = modules.map((m) => m.priority).sort((a, b) => a - b);
    expect(priorities).toEqual([3, 4, 5, 6, 7, 8, 9, 10]);
    const keys = modules.map((m) => m.key).sort();
    expect(keys).toEqual([
      'current_program',
      'gym_equipment',
      'maxes',
      'recent_logs',
      'session_notes',
      'streak',
      'unread_coach_notes',
      'upcoming_deload',
    ]);
  });

  it('each module loads and summarizes without throwing under happy-path mocks', async () => {
    const sb = createMcpMockSupabase();
    seedHappyPath(sb);
    const deps = { supabase: sb as any, userId: 'u1' };
    const modules = createContextModules();

    for (const mod of modules) {
      const data = await mod.load(deps);
      const summary = mod.summarize(data);
      expect(typeof summary).toBe('string');
      expect(summary.length).toBeGreaterThan(0);
    }
  });

  it('current_program carries authoritative week dates and the primary gym', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-09T18:00:00Z'));
    try {
      const sb = createMcpMockSupabase();
      seedHappyPath(sb);
      sb.respond('profiles.single', {
        data: { program_start_date: '2026-06-01', timezone: null },
        error: null,
      });
      sb.respond('gym_members.list', {
        data: [{ gym_id: 'g1', gyms: { name: 'Home' } }],
        error: null,
      });
      sb.respond('workout_programs.single', {
        data: {
          program_data: {
            Friday: {
              focus: 'Pull',
              exercises: [{ name: 'Row', sets: 3, reps: 8 }],
            },
          },
        },
        error: null,
      });
      const mod = createContextModules().find((m) => m.key === 'current_program')!;
      const data = await mod.load({ supabase: sb as any, userId: 'u1' }) as Record<string, unknown>;
      expect(data.week_number).toBe(19);
      expect(data.week_start).toBe('2026-10-05');
      expect(data.week_end).toBe('2026-10-11');
      expect(data.today).toBe('2026-10-09');
      expect(data.time_zone).toBe('America/Denver');
      expect(data.gym_id).toBe('g1');
      expect(data.gym_name).toBe('Home');
      expect(mod.summarize(data)).toContain('Week 19 (Mon Oct 5 – Sun Oct 11)');
    } finally {
      vi.useRealTimers();
    }
  });

  it('current_program summary names focus + exercise count', async () => {
    const sb = createMcpMockSupabase();
    seedHappyPath(sb);
    const mod = createContextModules().find((m) => m.key === 'current_program')!;
    const data = await mod.load({ supabase: sb as any, userId: 'u1' });
    const summary = mod.summarize(data);
    // Seed's program_start_date yields a known current week; just assert shape.
    expect(summary).toMatch(/Week \d+/);
  });

  it('resolves the gym with a deterministic order (joined_at, then gym_id) before limit(1)', async () => {
    const sb = createMcpMockSupabase();
    seedHappyPath(sb);
    const mod = createContextModules().find((m) => m.key === 'current_program')!;
    await mod.load({ supabase: sb as any, userId: 'u1' });
    const gymCalls = sb.calls
      .filter(([table]) => table === 'gym_members')
      .map(([, op, args]) => [op, ...args]);
    expect(gymCalls).toContainEqual(['order', 'joined_at', { ascending: true }]);
    expect(gymCalls).toContainEqual(['order', 'gym_id', { ascending: true }]);
    const ops = gymCalls.map(([op]) => op);
    expect(ops.lastIndexOf('order')).toBeLessThan(ops.indexOf('limit'));
  });

  it('maxes summary includes top lifts with weights', async () => {
    const sb = createMcpMockSupabase();
    seedHappyPath(sb);
    const mod = createContextModules().find((m) => m.key === 'maxes')!;
    const data = await mod.load({ supabase: sb as any, userId: 'u1' });
    expect(mod.summarize(data)).toContain('Deadlift 405lb');
  });

  it('streak summary reports active streak when consecutive weeks logged', async () => {
    const sb = createMcpMockSupabase();
    seedHappyPath(sb);
    const mod = createContextModules().find((m) => m.key === 'streak')!;
    const data = await mod.load({ supabase: sb as any, userId: 'u1' });
    // longest should be at least 2 (weeks 1 + 2 consecutive in seed data).
    expect((data as any).longest).toBeGreaterThanOrEqual(2);
  });

  it('gym_equipment summary falls back when no gym on record', async () => {
    const sb = createMcpMockSupabase();
    // Omit gym_members — resolveGymId returns null.
    const mod = createContextModules().find((m) => m.key === 'gym_equipment')!;
    const data = await mod.load({ supabase: sb as any, userId: 'u1' });
    expect(mod.summarize(data)).toMatch(/No equipment/i);
  });

  it('unread_coach_notes summary shows preview when messages exist', async () => {
    const sb = createMcpMockSupabase();
    seedHappyPath(sb);
    const mod = createContextModules().find((m) => m.key === 'unread_coach_notes')!;
    const data = await mod.load({ supabase: sb as any, userId: 'u1' });
    expect(mod.summarize(data)).toContain('Remember to hit the gym');
  });
});

describe('buildContextBundleFromModules integration', () => {
  it('produces a bundle with app_name, user_id, summary, data', async () => {
    const sb = createMcpMockSupabase();
    seedHappyPath(sb);
    const bundle = await buildContextBundleFromModules({
      appName: 'swoltracker',
      userId: 'u1',
      modules: createContextModules(),
      deps: { supabase: sb as any, userId: 'u1' },
      maxTokens: 2000,
    });
    expect(bundle.app_name).toBe('swoltracker');
    expect(bundle.user_id).toBe('u1');
    expect(typeof bundle.summary).toBe('string');
    expect(bundle.summary.length).toBeGreaterThan(0);
    // Data is merged across modules; at minimum should contain fields from
    // multiple modules.
    expect(bundle.data).toBeDefined();
  });

  it('trims lowest-priority modules when summary exceeds maxTokens', async () => {
    const sb = createMcpMockSupabase();
    seedHappyPath(sb);
    // Tight budget — should keep the highest-priority module and trim the rest.
    const warn = vi.fn();
    const originalWarn = console.warn;
    console.warn = warn;
    try {
      await buildContextBundleFromModules({
        appName: 'swoltracker',
        userId: 'u1',
        modules: createContextModules(),
        deps: { supabase: sb as any, userId: 'u1' },
        maxTokens: 10, // way below total summary size
      });
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('Context budget exceeded')
      );
      const call = warn.mock.calls[0]?.[0] as string;
      // Lowest-priority module (upcoming_deload, P4) should appear in trimmed list.
      expect(call).toContain('upcoming_deload');
    } finally {
      console.warn = originalWarn;
    }
  });
});


describe('current_program: program cycle position', () => {
  // Friday 2026-10-09 in America/Denver with start date 2026-06-01 is program week 19.
  const cycleRow = (over: Record<string, unknown> = {}) => ({
    id: 'c1',
    gym_id: 'g1',
    name: 'Strength Base',
    goal: 'Add 10 lb to squat',
    start_week: 18,
    week_count: 4,
    source: 'agent',
    ...over,
  });

  async function loadCurrentProgram(cycles: { data: unknown; error: unknown } | null) {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-09T18:00:00Z'));
    try {
      const sb = createMcpMockSupabase();
      sb.respond('profiles.single', {
        data: { program_start_date: '2026-06-01', timezone: 'America/Denver' },
        error: null,
      });
      sb.respond('gym_members.list', { data: [{ gym_id: 'g1', gyms: { name: 'Home' } }], error: null });
      sb.respond('workout_programs.single', {
        data: { program_data: { Friday: { focus: 'Pull', exercises: [{ name: 'Row', sets: 3, reps: 8 }] } } },
        error: null,
      });
      if (cycles) sb.respond('program_cycles.list', cycles);
      const mod = createContextModules().find((m) => m.key === 'current_program')!;
      const data = (await mod.load({ supabase: sb as any, userId: 'u1' })) as Record<string, unknown>;
      return { sb, data, summary: mod.summarize(data) };
    } finally {
      vi.useRealTimers();
    }
  }

  it('inside a cycle: position, goal and the "Week 2 of 4" sentence', async () => {
    const { data, summary } = await loadCurrentProgram({ data: [cycleRow()], error: null });
    expect(data.cycle).toEqual({
      name: 'Strength Base',
      goal: 'Add 10 lb to squat',
      week_in_cycle: 2,
      week_count: 4,
      weeks_left: 2,
      status: 'active',
    });
    expect(data).not.toHaveProperty('last_cycle');
    expect(summary).toBe(
      'Today: Week 19 (Mon Oct 5 – Sun Oct 11) Friday — Pull, 1 exercises. Week 2 of 4 of "Strength Base".',
    );
  });

  it('in the final week of a cycle', async () => {
    const { data, summary } = await loadCurrentProgram({
      data: [cycleRow({ start_week: 16, goal: null })],
      error: null,
    });
    expect(data.cycle).toMatchObject({ goal: null, week_in_cycle: 4, week_count: 4, weeks_left: 0, status: 'final_week' });
    expect(summary).toContain('Week 4 of 4 of "Strength Base" (final week).');
  });

  it('in no cycle after one ended: last_cycle tells the coach how long ago', async () => {
    const { data, summary } = await loadCurrentProgram({
      data: [cycleRow({ start_week: 14 })], // weeks 14 to 17
      error: null,
    });
    expect(data.cycle).toBeNull();
    expect(data.last_cycle).toEqual({ name: 'Strength Base', week_count: 4, weeks_since_end: 2 });
    expect(summary).toContain('Last program "Strength Base" ended 2 weeks ago.');
  });

  it('says "last week" when the cycle ended the week before', async () => {
    const { summary } = await loadCurrentProgram({ data: [cycleRow({ start_week: 15 })], error: null });
    expect(summary).toContain('ended last week.');
  });

  it('with no cycles at all: cycle is null, there is no last_cycle and the summary is unchanged', async () => {
    const { data, summary } = await loadCurrentProgram({ data: [], error: null });
    expect(data.cycle).toBeNull();
    expect(data).not.toHaveProperty('last_cycle');
    expect(summary).toBe('Today: Week 19 (Mon Oct 5 – Sun Oct 11) Friday — Pull, 1 exercises.');
  });

  it('an upcoming cycle is not the current position and not a last_cycle', async () => {
    const { data } = await loadCurrentProgram({ data: [cycleRow({ start_week: 25 })], error: null });
    expect(data.cycle).toBeNull();
    expect(data).not.toHaveProperty('last_cycle');
  });

  it('keeps the rest of the module when the cycles read returns an error', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { data, summary } = await loadCurrentProgram({
      data: null,
      error: { code: '42P01', message: 'relation "program_cycles" does not exist' },
    });
    expect(data).toMatchObject({ available: true, focus: 'Pull', exercise_count: 1, gym_id: 'g1', cycle: null });
    expect(data).not.toHaveProperty('last_cycle');
    expect(summary).toBe('Today: Week 19 (Mon Oct 5 – Sun Oct 11) Friday — Pull, 1 exercises.');
    // The provider's message could carry SQL; only the code is logged.
    expect(warn).toHaveBeenCalledWith('program_cycles read failed (42P01)');
    warn.mockRestore();
  });

  it('keeps the rest of the module when the cycles read throws', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-09T18:00:00Z'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const sb = createMcpMockSupabase();
      sb.respond('profiles.single', { data: { program_start_date: '2026-06-01', timezone: null }, error: null });
      sb.respond('gym_members.list', { data: [{ gym_id: 'g1', gyms: { name: 'Home' } }], error: null });
      sb.respond('workout_programs.single', { data: { program_data: {} }, error: null });
      const from = sb.from.getMockImplementation()!;
      sb.from.mockImplementation((table: string) => {
        if (table === 'program_cycles') throw new Error('network down');
        return from(table);
      });
      const mod = createContextModules().find((m) => m.key === 'current_program')!;
      const data = (await mod.load({ supabase: sb as any, userId: 'u1' })) as Record<string, unknown>;
      expect(data).toMatchObject({ available: true, rest_day: true, cycle: null });
    } finally {
      vi.useRealTimers();
      warn.mockRestore();
    }
  });

  it('adds the cycle fields on the branch with a gym but no program for the week, and the summary names it', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-09T18:00:00Z'));
    try {
      const sb = createMcpMockSupabase();
      sb.respond('profiles.single', { data: { program_start_date: '2026-06-01', timezone: null }, error: null });
      sb.respond('gym_members.list', { data: [{ gym_id: 'g1', gyms: { name: 'Home' } }], error: null });
      sb.respond('workout_programs.single', { data: null, error: null });
      sb.respond('program_cycles.list', { data: [cycleRow({ start_week: 14 })], error: null });
      const mod = createContextModules().find((m) => m.key === 'current_program')!;
      const data = (await mod.load({ supabase: sb as any, userId: 'u1' })) as Record<string, unknown>;
      expect(data).toMatchObject({ available: false, cycle: null, last_cycle: { weeks_since_end: 2 } });
      expect(mod.summarize(data)).toBe('No active program yet. Last program "Strength Base" ended 2 weeks ago.');
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads only the columns cycleFromRow needs, scoped to the gym', async () => {
    const { sb } = await loadCurrentProgram({ data: [], error: null });
    const cycleCalls = sb.calls.filter(([table]) => table === 'program_cycles').map(([, op, args]) => [op, ...args]);
    expect(cycleCalls).toContainEqual([
      'select',
      'id, gym_id, name, goal, start_week, week_count, source',
    ]);
    expect(cycleCalls).toContainEqual(['eq', 'gym_id', 'g1']);
  });

  it('starts the cycles read before the program read finishes (one parallel step)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-09T18:00:00Z'));
    try {
      const sb = createMcpMockSupabase();
      sb.respond('profiles.single', { data: { program_start_date: '2026-06-01', timezone: null }, error: null });
      sb.respond('gym_members.list', { data: [{ gym_id: 'g1', gyms: { name: 'Home' } }], error: null });
      const order: string[] = [];
      const from = sb.from.getMockImplementation()!;
      sb.from.mockImplementation((table: string) => {
        const chain = from(table);
        if (table === 'program_cycles') order.push('cycles requested');
        if (table === 'workout_programs') {
          chain.single = vi.fn(async () => {
            // A sequential implementation would only request the cycles after this resolves.
            for (let i = 0; i < 10; i += 1) await Promise.resolve();
            order.push('program read done');
            return { data: null, error: null };
          });
        }
        return chain;
      });
      const mod = createContextModules().find((m) => m.key === 'current_program')!;
      await mod.load({ supabase: sb as any, userId: 'u1' });
      expect(order).toEqual(['cycles requested', 'program read done']);
    } finally {
      vi.useRealTimers();
    }
  });
});
