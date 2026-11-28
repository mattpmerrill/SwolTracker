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
  // module data, summaries, ordering or trimming is a behavior change.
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
