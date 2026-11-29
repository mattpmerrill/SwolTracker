import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createProgramReviewRepo } from './programReview';
import { createMockSupabase } from '../../test/mockSupabase';

const RANGE = { fromWeek: 5, toWeek: 8, fromDate: '2026-10-05T06:00:00.000Z', toDate: '2026-11-02T06:59:59.999Z' };
const callsFor = (sb, table, method) =>
  sb.calls.filter(([t, m]) => t === table && m === method).map(([, , args]) => args);
const tablesRead = (sb) => sb.calls.filter(([, m]) => m === 'from').map(([t]) => t);

function seed(sb) {
  sb.respond('workout_logs', 'list', {
    data: [
      { week_number: 5, day_name: 'Monday', exercise_name: 'Bench Press', actual_weight: 185, actual_reps: 5 },
      { week_number: 5, day_name: 'Monday', exercise_name: 'Bench Press', actual_weight: null, actual_reps: null },
      { week_number: 8, day_name: 'Friday', exercise_name: 'Squat', actual_weight: 245, actual_reps: 5 },
      { week_number: 99, day_name: 'Friday', exercise_name: 'Outside', actual_weight: 1, actual_reps: 1 },
    ],
    error: null,
  });
  sb.respond('workout_completions', 'list', {
    data: [
      { week_number: 5, day_name: 'Monday' },
      { week_number: 5, day_name: 'Monday' },
      { week_number: 6, day_name: 'Wednesday' },
    ],
    error: null,
  });
  sb.respond('missed_days', 'list', { data: [{ week_number: 7, day_name: 'Friday', reason: '' }], error: null });
  sb.respond('current_user_maxes', 'list', { data: [{ exercise_name: 'Bench Press', weight_lbs: 225 }], error: null });
  sb.respond('user_maxes', 'list', { data: [{ exercise_name: 'Bench Press', weight_lbs: 225, recorded_at: '2026-10-20T12:00:00+00:00' }], error: null });
  sb.respond('workout_block_scores', 'list', { data: [{ week_number: 6, block_id: 'forge', score_type: 'amrap', rounds: 5 }], error: null });
}

describe('programReviewRepo.getProgramReviewData', () => {
  let errorSpy;
  beforeEach(() => { errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => { errorSpy.mockRestore(); });

  it('reads each table once, for the user, in one wave, and shapes one entry per program week', async () => {
    const sb = createMockSupabase();
    seed(sb);
    const data = await createProgramReviewRepo(sb).getProgramReviewData('u1', 'g1', RANGE);

    expect(tablesRead(sb).sort()).toEqual([
      'current_user_maxes', 'missed_days', 'user_maxes', 'user_maxes',
      'workout_block_scores', 'workout_completions', 'workout_logs',
    ]);
    expect(data.weeks.map((w) => w.week_number)).toEqual([5, 6, 7, 8]);
    expect(data.weeks[0]).toEqual({
      week_number: 5,
      completed_days: ['Monday'], // the duplicate row does not count the day twice
      missed_days: [],
      // The set without a weight, and the one from a week outside the range, say nothing about strength.
      sets: [{ day_name: 'Monday', exercise_name: 'Bench Press', actual_weight: 185, actual_reps: 5 }],
    });
    expect(data.weeks[1].completed_days).toEqual(['Wednesday']);
    expect(data.weeks[2].missed_days).toEqual([{ day_name: 'Friday', reason: null }]);
    expect(data.weeks[3].sets).toHaveLength(1);
    expect(data.maxes).toEqual({ 'Bench Press': 225 });
    expect(data.blockScores).toHaveLength(1);
    expect(data.truncated).toBe(false);
    expect(data).toMatchObject({ fromWeek: 5, toWeek: 8 });
  });

  it('bounds every table by the program\'s weeks and dates', async () => {
    const sb = createMockSupabase();
    seed(sb);
    await createProgramReviewRepo(sb).getProgramReviewData('u1', 'g1', RANGE);

    for (const table of ['workout_logs', 'workout_completions', 'missed_days', 'workout_block_scores']) {
      expect(callsFor(sb, table, 'eq')).toEqual(expect.arrayContaining([['user_id', 'u1'], ['gym_id', 'g1']]));
      expect(callsFor(sb, table, 'gte')).toEqual([['week_number', 5]]);
      expect(callsFor(sb, table, 'lte')).toEqual([['week_number', 8]]);
    }
    expect(callsFor(sb, 'workout_logs', 'eq')).toContainEqual(['completed', true]);

    // Maxes belong to the user, not a gym: in the date range, and the rows just before it.
    expect(callsFor(sb, 'user_maxes', 'eq')).toEqual([['user_id', 'u1'], ['user_id', 'u1']]);
    expect(callsFor(sb, 'user_maxes', 'gte')).toEqual([['recorded_at', RANGE.fromDate]]);
    expect(callsFor(sb, 'user_maxes', 'lte')).toEqual([['recorded_at', RANGE.toDate]]);
    expect(callsFor(sb, 'user_maxes', 'lt')).toEqual([['recorded_at', RANGE.fromDate]]);
    expect(callsFor(sb, 'user_maxes', 'limit')).toEqual([[200]]);
    expect(callsFor(sb, 'current_user_maxes', 'eq')).toEqual([['user_id', 'u1']]);
  });

  it('asks for the sets in a stable order, one page at a time', async () => {
    const sb = createMockSupabase();
    seed(sb);
    await createProgramReviewRepo(sb).getProgramReviewData('u1', 'g1', RANGE);
    expect(callsFor(sb, 'workout_logs', 'range')).toEqual([[0, 999]]);
    expect(callsFor(sb, 'workout_logs', 'order').map(([column]) => column))
      .toEqual(['week_number', 'day_name', 'exercise_index', 'set_index']);
  });

  it('keeps reading full pages, then flags the result when the page limit is reached', async () => {
    const sb = createMockSupabase();
    seed(sb);
    const full = Array.from({ length: 1000 }, (_, i) => ({
      week_number: 5, day_name: 'Monday', exercise_name: 'Bench Press', actual_weight: 100 + i, actual_reps: 5,
    }));
    sb.respond('workout_logs', 'list', { data: full, error: null });
    const data = await createProgramReviewRepo(sb).getProgramReviewData('u1', 'g1', RANGE);

    expect(callsFor(sb, 'workout_logs', 'range')).toEqual([[0, 999], [1000, 1999], [2000, 2999], [3000, 3999], [4000, 4999]]);
    expect(data.truncated).toBe(true);
    expect(data.weeks[0].sets).toHaveLength(5000);
  });

  it('stops after a short page without flagging anything', async () => {
    const sb = createMockSupabase();
    seed(sb);
    const rows = (n) => Array.from({ length: n }, () => ({ week_number: 5, day_name: 'Monday', exercise_name: 'Squat', actual_weight: 200, actual_reps: 5 }));
    sb.respond('workout_logs', 'list', { data: rows(1000), error: null });
    const repo = createProgramReviewRepo(sb);
    // First page full, then the same mock answers again: swap to a short page after the first read.
    const originalFrom = sb.from.getMockImplementation();
    let pageReads = 0;
    sb.from.mockImplementation((table) => {
      if (table === 'workout_logs') {
        pageReads += 1;
        if (pageReads === 2) sb.respond('workout_logs', 'list', { data: rows(10), error: null });
      }
      return originalFrom(table);
    });
    const data = await repo.getProgramReviewData('u1', 'g1', RANGE);
    expect(pageReads).toBe(2);
    expect(data.truncated).toBe(false);
    expect(data.weeks[0].sets).toHaveLength(1010);
  });

  it('skips the two max reads when there are no dates, and still answers', async () => {
    const sb = createMockSupabase();
    seed(sb);
    const data = await createProgramReviewRepo(sb).getProgramReviewData('u1', 'g1', { fromWeek: 5, toWeek: 8 });
    expect(tablesRead(sb)).not.toContain('user_maxes');
    expect(data.maxRows).toEqual([]);
    expect(data.baselineMaxRows).toEqual([]);
  });

  it('returns empty lists, not null, when nothing was logged', async () => {
    const sb = createMockSupabase();
    for (const table of ['workout_logs', 'workout_completions', 'missed_days', 'current_user_maxes', 'user_maxes', 'workout_block_scores']) {
      sb.respond(table, 'list', { data: [], error: null });
    }
    const data = await createProgramReviewRepo(sb).getProgramReviewData('u1', 'g1', RANGE);
    expect(data.weeks).toHaveLength(4);
    expect(data.weeks.every((w) => w.sets.length === 0 && w.completed_days.length === 0)).toBe(true);
    expect(data.maxes).toEqual({});
  });

  it('returns null on a failed read of the core data, so the caller can tell it from "no data"', async () => {
    for (const table of ['workout_logs', 'workout_completions', 'missed_days', 'current_user_maxes', 'user_maxes']) {
      const sb = createMockSupabase();
      seed(sb);
      sb.respond(table, 'list', { data: null, error: { message: 'boom' } });
      expect(await createProgramReviewRepo(sb).getProgramReviewData('u1', 'g1', RANGE)).toBeNull();
    }
  });

  it('keeps the rest of the review when only the optional block scores fail to read', async () => {
    const sb = createMockSupabase();
    seed(sb);
    sb.respond('workout_block_scores', 'list', { data: null, error: { code: '42501', message: 'permission denied' } });
    const data = await createProgramReviewRepo(sb).getProgramReviewData('u1', 'g1', RANGE);
    expect(data.blockScores).toBeNull(); // "could not load", not []
    expect(data.weeks[0].completed_days).toEqual(['Monday']);
    expect(data.maxes).toEqual({ 'Bench Press': 225 });
  });

  it('returns null when a request throws, and when a later page fails', async () => {
    const thrower = createMockSupabase();
    thrower.from.mockImplementation(() => { throw new Error('network'); });
    expect(await createProgramReviewRepo(thrower).getProgramReviewData('u1', 'g1', RANGE)).toBeNull();

    const sb = createMockSupabase();
    seed(sb);
    const full = Array.from({ length: 1000 }, () => ({ week_number: 5, day_name: 'Monday', exercise_name: 'Squat', actual_weight: 200, actual_reps: 5 }));
    sb.respond('workout_logs', 'list', { data: full, error: null });
    const originalFrom = sb.from.getMockImplementation();
    let reads = 0;
    sb.from.mockImplementation((table) => {
      if (table === 'workout_logs' && (reads += 1) === 2) sb.respond('workout_logs', 'list', { data: null, error: { message: 'boom' } });
      return originalFrom(table);
    });
    expect(await createProgramReviewRepo(sb).getProgramReviewData('u1', 'g1', RANGE)).toBeNull();
  });

  it('does not query without a user, a gym or a sensible week range', async () => {
    const sb = createMockSupabase();
    const repo = createProgramReviewRepo(sb);
    expect(await repo.getProgramReviewData(null, 'g1', RANGE)).toBeNull();
    expect(await repo.getProgramReviewData('u1', null, RANGE)).toBeNull();
    expect(await repo.getProgramReviewData('u1', 'g1', { fromWeek: 8, toWeek: 5 })).toBeNull();
    expect(await repo.getProgramReviewData('u1', 'g1', { fromWeek: 0, toWeek: 5 })).toBeNull();
    expect(await repo.getProgramReviewData('u1', 'g1')).toBeNull();
    expect(await createProgramReviewRepo(null).getProgramReviewData('u1', 'g1', RANGE)).toBeNull();
    expect(sb.from).not.toHaveBeenCalled();
  });
});
