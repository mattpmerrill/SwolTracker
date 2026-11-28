import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildOverloadInsights, buildTrainingInsights, deriveOverloadInsights } from './insightsBuilders';
import { calculateCurrentWeek } from '../../utils/date';
import { createMockSupabase } from '../../test/mockSupabase';

function log(day, exercise, prescribed, actual, weight = null) {
  return {
    week_number: 1,
    day_name: day,
    exercise_name: exercise,
    actual_weight: weight,
    actual_reps: actual,
    prescribed_weight: weight,
    prescribed_reps: prescribed,
    completed: true,
    completed_at: '2026-10-01T18:00:00.000Z',
  };
}

function seed(sb, logs) {
  sb.respond('profiles', 'single', {
    data: { name: 'Aleesha', program_start_date: null },
    error: null,
  });
  sb.respond('current_user_maxes', 'list', { data: [], error: null });
  sb.respond('workout_logs', 'list', { data: logs, error: null });
  sb.respond('workout_completions', 'list', { data: [], error: null });
  sb.respond('missed_days', 'list', { data: [], error: null });
  sb.respond('workout_programs', 'list', { data: [], error: null });
}

const COACHING_LOGS = [
  log('Monday', 'Jaw Release', '20s', null),
  log('Wednesday', 'Jaw Release', '20s', null),
  log('Monday', 'Face Yoga', '10x', null),
  log('Wednesday', 'Face Yoga', '10x', null),
  log('Monday', 'Goblet Squat', 10, 8, 25),
  log('Wednesday', 'Goblet Squat', 10, 8, 25),
  log('Monday', 'Bench Press', 10, 10, 95),
  log('Tuesday', 'Bench Press', '30–40 sec', null),
  log('Wednesday', 'Bench Press', 10, 10, 95),
  log('Friday', 'Bench Press', 10, 10, 95),
];

describe('unmeasured sets are not missed reps', () => {
  it('does not check-load timed or null per-side work, and still flags real misses and hits', async () => {
    const sb = createMockSupabase();
    seed(sb, COACHING_LOGS);
    const overload = await buildOverloadInsights(sb, 'u1', 'g1', 4);
    const byName = Object.fromEntries(
      overload.recommendations.map((rec) => [rec.exercise_name, rec]),
    );

    expect(byName['Jaw Release']).toBeUndefined();
    expect(byName['Face Yoga']).toBeUndefined();
    expect(overload.summary).not.toContain('Jaw Release');
    expect(overload.summary).not.toContain('Face Yoga');

    expect(byName['Goblet Squat']?.type).toBe('deload');
    expect(byName['Goblet Squat']?.status_label).toBe('Check load');

    expect(byName['Bench Press']?.type).toBe('increase');
    expect(byName['Bench Press']?.status_label).toBe('Ready to level up');
  });

  it('labels an unmeasured session done (no rep count), not missed', async () => {
    const sb = createMockSupabase();
    seed(sb, [
      log('Monday', 'Jaw Release', '20s', null),
      log('Monday', 'Goblet Squat', 10, 8, 25),
    ]);
    const history = await buildTrainingInsights(sb, 'u1', 'g1', 4);
    const sessions = history.weeks[0].exercise_sessions;
    const jaw = sessions.find((session) => session.exercise_name === 'Jaw Release');
    const squat = sessions.find((session) => session.exercise_name === 'Goblet Squat');

    expect(jaw.outcome).toBe('done_unmeasured');
    expect(jaw.hit_all_reps).toBe(false);
    expect(squat.outcome).toBe('missed');
    expect(history.summary).toContain('done (no rep count)');
    expect(history.summary).not.toMatch(/Jaw Release .*missed/);
    expect(history.summary).toMatch(/Goblet Squat .*missed reps/);
  });
});

const WEEK_BOUNDED_TABLES = ['workout_logs', 'workout_completions', 'missed_days', 'workout_programs'];

function gteCalls(sb, table) {
  return sb.calls.filter(([t, method]) => t === table && method === 'gte').map(([, , args]) => args);
}

describe('week-bounded history queries', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('bounds every week-keyed table in the database when the current week is known', async () => {
    const sb = createMockSupabase();
    seed(sb, []);

    await buildTrainingInsights(sb, 'u1', 'g1', 4, { currentWeek: 40 });

    // Without this bound a long-running account downloaded every set it ever
    // logged (and hit PostgREST's silent 1000-row cap) on each call.
    WEEK_BOUNDED_TABLES.forEach((table) => {
      expect(gteCalls(sb, table), table).toEqual([['week_number', 37]]);
    });
  });

  it('starts the profile read and all bounded queries in one parallel wave', async () => {
    const sb = createMockSupabase();
    seed(sb, []);

    const pending = buildTrainingInsights(sb, 'u1', 'g1', 4, { currentWeek: 40 });
    expect(sb.from.mock.calls.map(([table]) => table).sort()).toEqual([
      'current_user_maxes', 'missed_days', 'profiles', 'workout_completions', 'workout_logs', 'workout_programs',
    ]);
    await pending;
  });

  it('reads the profile first, then bounds the queries, when the week is not supplied', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 2, 9, 12, 0, 0)); // Mon Mar 9 2026, local noon
    expect(calculateCurrentWeek('2026-01-05')).toBe(10);

    const sb = createMockSupabase();
    seed(sb, []);
    sb.respond('profiles', 'single', { data: { name: 'Aleesha', program_start_date: '2026-01-05' }, error: null });

    const pending = buildTrainingInsights(sb, 'u1', 'g1', 4);
    expect(sb.from.mock.calls.map(([table]) => table)).toEqual(['profiles']);
    const history = await pending;

    expect(history.current_week).toBe(10);
    expect(history.from_week).toBe(7);
    WEEK_BOUNDED_TABLES.forEach((table) => {
      expect(gteCalls(sb, table), table).toEqual([['week_number', 7]]);
    });
  });

  it('gives the same history whether the week is passed in or derived from the profile', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 2, 9, 12, 0, 0));

    const fixture = [
      { ...log('Monday', 'Bench Press', 10, 10, 95), week_number: 10 },
      { ...log('Wednesday', 'Bench Press', 10, 10, 95), week_number: 9 },
      { ...log('Friday', 'Bench Press', 10, 10, 95), week_number: 8 },
      // Older than the lookback: the mock ignores gte(), so this proves the
      // JS-side filter still holds as a safety net.
      { ...log('Monday', 'Bench Press', 10, 4, 95), week_number: 2 },
    ];
    const run = async (options) => {
      const sb = createMockSupabase();
      seed(sb, fixture);
      sb.respond('profiles', 'single', { data: { name: 'Aleesha', program_start_date: '2026-01-05' }, error: null });
      return buildTrainingInsights(sb, 'u1', 'g1', 4, options);
    };

    const derived = await run();
    const passed = await run({ currentWeek: 10 });

    expect(passed).toEqual(derived);
    expect(derived.weeks.map((w) => w.week_number)).toEqual([7, 8, 9, 10]);
    expect(derived.weeks.flatMap((w) => w.exercise_sessions)).toHaveLength(3);
  });

  it.each([0, -3, 2.5, '40', NaN, null])('ignores an unusable currentWeek (%s) and falls back to the profile', async (bad) => {
    const sb = createMockSupabase();
    seed(sb, []);
    await buildTrainingInsights(sb, 'u1', 'g1', 4, { currentWeek: bad });
    // No program_start_date in the seed means week 1, so the bound is week 1.
    expect(gteCalls(sb, 'workout_logs')).toEqual([['week_number', 1]]);
  });
});

function session(day, exercise, outcome, weight = 100) {
  return {
    day_name: day,
    exercise_name: exercise,
    sets_logged: 3,
    avg_actual_weight: weight,
    avg_prescribed_weight: weight,
    avg_actual_reps: 8,
    prescribed_reps: 8,
    hit_all_reps: outcome === 'hit',
    outcome,
  };
}

function historyOf(currentWeek, weeks) {
  return {
    current_week: currentWeek,
    lookback_weeks: 4,
    weeks: weeks.map(([week_number, sessions]) => ({ week_number, exercise_sessions: sessions })),
  };
}

describe('deriveOverloadInsights', () => {
  it('flags increase, deload and stale lifts and orders them by priority', () => {
    const overload = deriveOverloadInsights(historyOf(10, [
      [10, [session('Monday', 'Squat', 'missed'), session('Monday', 'Bench Press', 'hit')]],
      [9, [session('Monday', 'Squat', 'missed'), session('Monday', 'Bench Press', 'hit')]],
      [8, [session('Monday', 'Bench Press', 'hit'), session('Monday', 'Row', 'hit')]],
    ]));

    expect(overload.recommendations.map((r) => [r.exercise_name, r.type])).toEqual([
      ['Bench Press', 'increase'],
      ['Squat', 'deload'],
      ['Row', 'stale'],
    ]);
    expect(overload.byExercise['row']).toMatchObject({ weeks_since_last_seen: 2, last_seen_week: 8, suggested_increment: 0 });
    expect(overload.byExercise['bench press'].suggested_increment).toBe(5);
    expect(overload.currentWeek).toBe(10);
    expect(overload.lookbackWeeks).toBe(4);
    expect(overload.summary.split('\n')).toHaveLength(3);
  });

  it('records the latest session per lift even when no recommendation fires', () => {
    const overload = deriveOverloadInsights(historyOf(3, [
      [3, [session('Monday', 'Deadlift', 'hit')]],
    ]));

    expect(overload.recommendations).toEqual([]);
    expect(overload.lastByExercise['deadlift']).toEqual({ avg_actual_reps: 8, is_bodyweight: false });
    expect(overload.summary).toBe('No overload recommendations right now.');
  });

  it('does no I/O and does not mutate the history it is given', () => {
    const history = historyOf(10, [[10, [session('Monday', 'Bench Press', 'hit')]]]);
    const snapshot = JSON.stringify(history);
    deriveOverloadInsights(history);
    expect(JSON.stringify(history)).toBe(snapshot);
  });
});
