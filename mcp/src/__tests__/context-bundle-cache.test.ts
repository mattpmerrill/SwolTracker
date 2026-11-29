import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildContextBundleFromModules } from '@bot-native/sdk';
import { createContextModules } from '../context-modules.js';
import { createMcpMockSupabase } from './mockSupabase.js';

// Friday 2026-10-09 noon in America/Denver, program week 19.
const NOW = new Date('2026-10-09T18:00:00Z');

type Sb = ReturnType<typeof createMcpMockSupabase>;

function seedFixture(sb: Sb) {
  sb.respond('profiles.single', {
    data: { program_start_date: '2026-06-01', timezone: 'America/Denver' },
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
          exercises: [
            { name: 'Row', sets: 3, reps: 8 },
            { name: 'Deadlift', sets: 3, reps: 5 },
          ],
        },
      },
    },
    error: null,
  });
  // Bench misses its prescription in two consecutive sessions, so it is a
  // deload candidate; Row hits. The same list backs recent_logs and
  // upcoming_deload because the mock ignores filters.
  const log = (exercise_name: string, week_number: number, day_name: string, actual_reps: number, prescribed_reps: number) => ({
    exercise_name,
    actual_weight: 135,
    actual_reps,
    prescribed_reps,
    completed_at: '2026-10-06T17:00:00.000Z',
    day_name,
    week_number,
  });
  sb.respond('workout_logs.list', {
    data: [
      log('Bench Press', 19, 'Monday', 3, 5),
      log('Bench Press', 19, 'Monday', 3, 5),
      log('Bench Press', 18, 'Monday', 4, 5),
      log('Row', 19, 'Tuesday', 8, 8),
    ],
    error: null,
  });
  sb.respond('current_user_maxes.list', {
    data: [
      { exercise_name: 'Squat', weight_lbs: 315 },
      { exercise_name: 'Deadlift', weight_lbs: 405 },
      { exercise_name: 'Bench Press', weight_lbs: 225 },
    ],
    error: null,
  });
  sb.respond('workout_completions.list', {
    data: [{ week_number: 17 }, { week_number: 18 }, { week_number: 19 }],
    error: null,
  });
  sb.respond('rpc.get_unread_user_messages', {
    data: [{ content: 'Nice work on bench', message_created_at: '2026-10-08T12:00:00Z' }],
    error: null,
  });
  sb.respond('session_notes.list', {
    data: [{ week_number: 19, day_name: 'Monday', label: null, text: 'Left shoulder tight' }],
    error: null,
  });
  sb.respond('gym_equipment.list', {
    data: [{ name: 'Barbell' }, { name: 'Rack' }],
    error: null,
  });
}

function queryCounts(sb: Sb): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const [table, op] of sb.calls) {
    if (table === 'rpc') {
      const key = `rpc:${op}`;
      counts[key] = (counts[key] ?? 0) + 1;
    } else if (op === 'from') {
      counts[table] = (counts[table] ?? 0) + 1;
    }
  }
  return counts;
}

async function build(sb: Sb, maxTokens: number) {
  return buildContextBundleFromModules({
    appName: 'swoltracker',
    userId: 'u1',
    modules: createContextModules(),
    deps: { supabase: sb as any, userId: 'u1' },
    maxTokens,
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('context bundle output is stable', () => {
  // Captured from the code before the per-build cache. Any difference in
  // module data, summaries, ordering or trimming is a behavior change. The only
  // addition since is `cycle: null` (the fixture has no program_cycles rows).
  it('matches the pinned bundle at the production token budget', async () => {
    const sb = createMcpMockSupabase();
    seedFixture(sb);
    const bundle = await build(sb, 2000);
    expect(bundle).toEqual({
      app_name: "swoltracker",
      user_id: "u1",
      generated_at: "2026-10-09T18:00:00.000Z",
      summary: "Today: Week 19 (Mon Oct 5 – Sun Oct 11) Friday — Pull, 2 exercises. Last 7 days: 3 sessions, 4 sets. Top: Bench Press×3, Row×1. 3 1RMs on file. Top: Deadlift 405lb, Squat 315lb, Bench Press 225lb. 3-week streak 🔥 (longest: 3w). 1 unread user note. Latest: \"Nice work on bench\" Equipment: Barbell, Rack. Deload candidates: Bench Press. - W19 Monday: Left shoulder tight",
      data: {
        available: true,
        week: 19,
        day: "Friday",
        focus: "Pull",
        exercise_count: 2,
        exercises: [
          {
            name: "Row",
            sets: 3,
            reps: 8
          },
          {
            name: "Deadlift",
            sets: 3,
            reps: 5
          }
        ],
        week_number: 19,
        week_start: "2026-10-05",
        week_end: "2026-10-11",
        today: "2026-10-09",
        time_zone: "America/Denver",
        gym_id: "g1",
        gym_name: "Home",
        cycle: null,
        session_count: 3,
        set_count: 4,
        top_exercises: [
          {
            name: "Bench Press",
            sets: 3
          },
          {
            name: "Row",
            sets: 1
          }
        ],
        count: 1,
        top: [
          {
            name: "Deadlift",
            weight: 405
          },
          {
            name: "Squat",
            weight: 315
          },
          {
            name: "Bench Press",
            weight: 225
          }
        ],
        current: 3,
        longest: 3,
        latest_preview: "Nice work on bench",
        items: [
          "Barbell",
          "Rack"
        ],
        candidates: [
          "Bench Press"
        ],
        notes: [
          {
            week_number: 19,
            day_name: "Monday",
            label: null,
            text: "Left shoulder tight"
          }
        ]
      }
    });
  });

  it('matches the pinned bundle and trims the same modules under a tight budget', async () => {
    const sb = createMcpMockSupabase();
    seedFixture(sb);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bundle = await build(sb, 60);
    expect(bundle).toEqual({
      app_name: "swoltracker",
      user_id: "u1",
      generated_at: "2026-10-09T18:00:00.000Z",
      summary: "Today: Week 19 (Mon Oct 5 – Sun Oct 11) Friday — Pull, 2 exercises. Last 7 days: 3 sessions, 4 sets. Top: Bench Press×3, Row×1. 3 1RMs on file. Top: Deadlift 405lb, Squat 315lb, Bench Press 225lb. 3-week streak 🔥 (longest: 3w).",
      data: {
        available: true,
        week: 19,
        day: "Friday",
        focus: "Pull",
        exercise_count: 2,
        exercises: [
          {
            name: "Row",
            sets: 3,
            reps: 8
          },
          {
            name: "Deadlift",
            sets: 3,
            reps: 5
          }
        ],
        week_number: 19,
        week_start: "2026-10-05",
        week_end: "2026-10-11",
        today: "2026-10-09",
        time_zone: "America/Denver",
        gym_id: "g1",
        gym_name: "Home",
        cycle: null,
        session_count: 3,
        set_count: 4,
        top_exercises: [
          {
            name: "Bench Press",
            sets: 3
          },
          {
            name: "Row",
            sets: 1
          }
        ],
        count: 3,
        top: [
          {
            name: "Deadlift",
            weight: 405
          },
          {
            name: "Squat",
            weight: 315
          },
          {
            name: "Bench Press",
            weight: 225
          }
        ],
        current: 3,
        longest: 3
      }
    });
    expect(warn.mock.calls.map((c) => c[0])).toEqual([
      "Context budget exceeded (60 tokens). Trimmed modules: unread_coach_notes, gym_equipment, upcoming_deload, session_notes"
    ]);
  });
});

describe('program cycles in the bundle', () => {
  it('puts the position in data and the summary, reading program_cycles once', async () => {
    const sb = createMcpMockSupabase();
    seedFixture(sb);
    // Week 19 is week 2 of a 4-week program that started in week 18.
    sb.respond('program_cycles.list', {
      data: [{ id: 'c1', gym_id: 'g1', name: 'Strength Base', goal: null, start_week: 18, week_count: 4, source: 'agent' }],
      error: null,
    });
    const bundle = await build(sb, 2000);
    expect(bundle.data.cycle).toEqual({
      name: 'Strength Base',
      goal: null,
      week_in_cycle: 2,
      week_count: 4,
      weeks_left: 2,
      status: 'active',
    });
    expect(bundle.summary).toContain('Pull, 2 exercises. Week 2 of 4 of "Strength Base". Last 7 days:');
    expect(queryCounts(sb).program_cycles).toBe(1);
  });

  it('still builds the whole bundle when the cycles read fails', async () => {
    const sb = createMcpMockSupabase();
    seedFixture(sb);
    sb.respond('program_cycles.list', { data: null, error: { code: '42P01', message: 'relation does not exist' } });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bundle = await build(sb, 2000);
    expect(bundle.data.cycle).toBeNull();
    expect(bundle.data.focus).toBe('Pull');
    expect(bundle.data.set_count).toBe(4);
    expect(queryCounts(sb).program_cycles).toBe(1);
    warn.mockRestore();
  });
});

describe('clock and primary gym are resolved once per bundle build', () => {
  it('reads profiles once and gym_members once, program_cycles once, and every other table exactly as before', async () => {
    const sb = createMcpMockSupabase();
    seedFixture(sb);
    await build(sb, 2000);
    expect(queryCounts(sb)).toEqual({
      profiles: 1,
      gym_members: 1,
      workout_programs: 1,
      program_cycles: 1,
      workout_logs: 2,
      current_user_maxes: 1,
      workout_completions: 1,
      session_notes: 1,
      gym_equipment: 1,
      'rpc:get_unread_user_messages': 1,
    });
  });

  it('does not share a lookup between builds, so a later build sees the new day', async () => {
    const sb = createMcpMockSupabase();
    seedFixture(sb);
    // 23:59 Friday and 00:01 Saturday in America/Denver (UTC-6 in October).
    vi.setSystemTime(new Date('2026-10-10T05:59:00Z'));
    const before = await build(sb, 2000);
    vi.setSystemTime(new Date('2026-10-10T06:01:00Z'));
    const after = await build(sb, 2000);

    expect(before.data.today).toBe('2026-10-09');
    expect(after.data.today).toBe('2026-10-10');
    expect(queryCounts(sb).profiles).toBe(2);
    expect(queryCounts(sb).gym_members).toBe(2);
  });

  describe('when the profile lookup rejects', () => {
    const CLOCK_MODULES = ['current_program', 'recent_logs', 'streak', 'session_notes', 'upcoming_deload'];

    function failingProfiles() {
      const sb = createMcpMockSupabase();
      seedFixture(sb);
      const failure = new Error('profiles unavailable');
      const from = sb.from.getMockImplementation()!;
      sb.from.mockImplementation((table: string) => {
        const chain = from(table);
        if (table === 'profiles') chain.single = vi.fn(async () => { throw failure; });
        return chain;
      });
      return { sb, failure };
    }

    it('fails the bundle with the lookup error after a single profiles read', async () => {
      const { sb, failure } = failingProfiles();
      await expect(build(sb, 2000)).rejects.toBe(failure);
      expect(queryCounts(sb).profiles).toBe(1);
    });

    it('rejects every module that needs the clock, and only those', async () => {
      const { sb, failure } = failingProfiles();
      const deps = { supabase: sb as any, userId: 'u1' };
      const modules = createContextModules();
      const results = await Promise.allSettled(modules.map((m) => m.load(deps)));

      modules.forEach((m, i) => {
        const result = results[i];
        if (CLOCK_MODULES.includes(m.key)) {
          expect(result.status, m.key).toBe('rejected');
          expect((result as PromiseRejectedResult).reason, m.key).toBe(failure);
        } else {
          expect(result.status, m.key).toBe('fulfilled');
        }
      });
    });
  });
});
