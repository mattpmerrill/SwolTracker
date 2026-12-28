import { describe, it, expect, vi } from 'vitest';
import { createLogsRepo } from './logs';
import { createMockSupabase } from '../../test/mockSupabase';

describe('logsRepo', () => {
  it('getUserWorkoutLogs returns rows for the given user/week', async () => {
    const sb = createMockSupabase();
    sb.respond('workout_logs', 'list', {
      data: [
        { id: 'l1', user_id: 'u1', week_number: 1, day_name: 'Monday', exercise_name: 'Bench' },
      ],
      error: null,
    });
    const repo = createLogsRepo(sb);
    const logs = await repo.getUserWorkoutLogs('u1', 1);
    expect(logs).toHaveLength(1);
    expect(logs[0].exercise_name).toBe('Bench');
  });

  it('logSet upserts and returns the new row', async () => {
    const sb = createMockSupabase();
    sb.respond('workout_logs', 'single', {
      data: { id: 'l1', user_id: 'u1', exercise_name: 'Bench', actual_weight: 185, actual_reps: 8 },
      error: null,
    });
    const repo = createLogsRepo(sb);
    const log = await repo.logSet('u1', 'g1', 1, 'Monday', 0, 0, 'Bench', {
      prescribedWeight: 185,
      prescribedReps: 8,
      actualReps: 8,
    });
    expect(log?.id).toBe('l1');
    expect(log?.actual_weight).toBe(185);
  });

  it('logSet persists actual_weight distinct from prescribed_weight when user scales down', async () => {
    const sb = createMockSupabase();
    sb.respond('workout_logs', 'single', {
      data: { id: 'l2', actual_weight: 170, prescribed_weight: 185, actual_reps: 5 },
      error: null,
    });
    const repo = createLogsRepo(sb);
    await repo.logSet('u1', 'g1', 1, 'Monday', 0, 0, 'Bench', {
      prescribedWeight: 185,
      prescribedReps: 5,
      actualWeight: 170,
      actualReps: 5,
    });
    const upsertCall = sb.calls.find(([t, m]) => t === 'workout_logs' && m === 'upsert');
    const payload = upsertCall?.[2]?.[0];
    expect(payload.prescribed_weight).toBe(185);
    expect(payload.actual_weight).toBe(170);
    expect(payload.prescribed_reps).toBe(5);
    expect(payload.actual_reps).toBe(5);
  });

  it('logSet persists actual_weight even when the program has no prescribed weight', async () => {
    const sb = createMockSupabase();
    sb.respond('workout_logs', 'single', {
      data: { id: 'l3', actual_weight: 35, prescribed_weight: null, actual_reps: 12 },
      error: null,
    });
    const repo = createLogsRepo(sb);
    await repo.logSet('u1', 'g1', 1, 'Monday', 1, 0, 'Walking Lunge', {
      prescribedWeight: null,
      prescribedReps: 12,
      actualWeight: 35,
      actualReps: 12,
    });
    const upsertCall = sb.calls.find(([t, m]) => t === 'workout_logs' && m === 'upsert');
    const payload = upsertCall?.[2]?.[0];
    expect(payload.prescribed_weight).toBeNull();
    expect(payload.actual_weight).toBe(35);
  });

  describe('logSet actual_weight', () => {
    const stored = async (data) => {
      const sb = createMockSupabase();
      sb.respond('workout_logs', 'single', { data: { id: 'l9' }, error: null });
      await createLogsRepo(sb).logSet('u1', 'g1', 1, 'Monday', 0, 0, 'Bench', { prescribedReps: 5, ...data });
      const upsertCall = sb.calls.find(([t, m]) => t === 'workout_logs' && m === 'upsert');
      return upsertCall?.[2]?.[0].actual_weight;
    };

    it('keeps a typed 0 instead of replacing it with the prescribed weight', async () => {
      expect(await stored({ prescribedWeight: 185, actualWeight: 0 })).toBe(0);
    });

    it('falls back to the prescribed weight when no actual weight was given', async () => {
      expect(await stored({ prescribedWeight: 185, actualWeight: null })).toBe(185);
      expect(await stored({ prescribedWeight: 185, actualWeight: undefined })).toBe(185);
    });

    it('stays null when neither weight was given', async () => {
      expect(await stored({ prescribedWeight: null, actualWeight: null })).toBeNull();
    });
  });

  it('logMissedDay upserts with reason', async () => {
    const sb = createMockSupabase();
    sb.respond('missed_days', 'single', {
      data: { id: 'm1', user_id: 'u1', week_number: 2, day_name: 'Wednesday', reason: 'travel' },
      error: null,
    });
    const repo = createLogsRepo(sb);
    const row = await repo.logMissedDay('u1', 'g1', 2, 'Wednesday', 'travel');
    expect(row?.id).toBe('m1');
    const upsertCall = sb.calls.find(([t, m]) => t === 'missed_days' && m === 'upsert');
    expect(upsertCall?.[2]?.[0]).toMatchObject({
      user_id: 'u1',
      gym_id: 'g1',
      week_number: 2,
      day_name: 'Wednesday',
      reason: 'travel',
    });
  });

  it('clearMissedDay returns true on success', async () => {
    const sb = createMockSupabase();
    sb.respond('missed_days', 'list', { data: null, error: null });
    const repo = createLogsRepo(sb);
    const ok = await repo.clearMissedDay('u1', 'g1', 2, 'Wednesday');
    expect(ok).toBe(true);
  });

  it('getMissedDays reads own days with the reason and the group\'s without, and survives either failing', async () => {
    const sb = createMockSupabase();
    const own = { user_id: 'u1', week_number: 2, day_name: 'Monday', reason: 'Illness' };
    const other = { user_id: 'u2', week_number: 2, day_name: 'Tuesday' };
    sb.respond('missed_days', 'list', { data: [own], error: null });
    sb.respond('rpc.get_gym_skipped_days', { data: [other], error: null });
    const repo = createLogsRepo(sb);
    expect(await repo.getMissedDays('g1', 'u1')).toEqual([own, { ...other, reason: null }]);
    const filters = sb.calls.filter(([t, m]) => t === 'missed_days' && m === 'eq').map((c) => c[2]);
    expect(filters).toContainEqual(['user_id', 'u1']);

    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    sb.respond('rpc.get_gym_skipped_days', { data: null, error: { code: '42501', message: 'forbidden' } });
    expect(await repo.getMissedDays('g1', 'u1')).toEqual([own]);
    consoleError.mockRestore();
  });

  it('getDayStates reads completions and skips, and answers null when it could not look', async () => {
    const sb = createMockSupabase();
    const done = { user_id: 'u1', week_number: 2, day_name: 'Monday', completion_type: 'full' };
    const skip = { user_id: 'u2', week_number: 2, day_name: 'Tuesday' };
    sb.respond('workout_completions', 'list', { data: [done], error: null });
    sb.respond('missed_days', 'list', { data: [], error: null });
    sb.respond('rpc.get_gym_skipped_days', { data: [skip], error: null });
    const repo = createLogsRepo(sb);
    expect(await repo.getDayStates('g1', 'u1')).toEqual({ completions: [done], missed: [{ ...skip, reason: null }] });

    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    sb.respond('workout_completions', 'list', { data: null, error: { message: 'offline' } });
    expect(await repo.getDayStates('g1', 'u1')).toBeNull();
    consoleError.mockRestore();
  });

  it('getWorkoutLogsInWeekRange applies gte/lte week bounds', async () => {
    const sb = createMockSupabase();
    sb.respond('workout_logs', 'list', {
      data: [{ id: 'l1', week_number: 14, day_name: 'Monday' }],
      error: null,
    });
    const repo = createLogsRepo(sb);
    const rows = await repo.getWorkoutLogsInWeekRange('g1', 13, 20);
    expect(rows).toHaveLength(1);
    const gteCall = sb.calls.find(([t, m]) => t === 'workout_logs' && m === 'gte');
    const lteCall = sb.calls.find(([t, m]) => t === 'workout_logs' && m === 'lte');
    expect(gteCall?.[2]).toEqual(['week_number', 13]);
    expect(lteCall?.[2]).toEqual(['week_number', 20]);
  });

  it('getWorkoutLogsInWeekRange with only fromWeek omits lte', async () => {
    const sb = createMockSupabase();
    sb.respond('workout_logs', 'list', { data: [], error: null });
    const repo = createLogsRepo(sb);
    await repo.getWorkoutLogsInWeekRange('g1', 10);
    const gteCall = sb.calls.find(([t, m]) => t === 'workout_logs' && m === 'gte');
    const lteCall = sb.calls.find(([t, m]) => t === 'workout_logs' && m === 'lte');
    expect(gteCall?.[2]).toEqual(['week_number', 10]);
    expect(lteCall).toBeUndefined();
  });

  it('getWorkoutLogsInWeekRange answers null for a failed read, not an empty week', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const sb = createMockSupabase();
    sb.respond('workout_logs', 'list', { data: null, error: { message: 'TypeError: Failed to fetch' } });

    expect(await createLogsRepo(sb).getWorkoutLogsInWeekRange('g1', 10)).toBeNull();
  });

  it('getRecentWorkoutLogs selects only the columns it uses, bounds the rows, and groups by session', async () => {
    const sb = createMockSupabase();
    sb.respond('workout_logs', 'list', {
      data: [
        { week_number: 3, day_name: 'Friday', completed_at: '2026-11-27T10:00:00Z', exercise_name: 'Squat', prescribed_weight: 225, prescribed_reps: 5, actual_weight: 225, actual_reps: 5 },
        { week_number: 3, day_name: 'Friday', completed_at: '2026-11-27T10:05:00Z', exercise_name: 'Squat', prescribed_weight: 225, prescribed_reps: 5, actual_weight: 225, actual_reps: 4 },
        { week_number: 3, day_name: 'Wednesday', completed_at: '2026-11-25T10:00:00Z', exercise_name: 'Bench', prescribed_weight: 185, prescribed_reps: 8, actual_weight: 185, actual_reps: 8 },
      ],
      error: null,
    });
    const repo = createLogsRepo(sb);

    const sessions = await repo.getRecentWorkoutLogs('u1', 1);

    const select = sb.calls.find(([t, m]) => t === 'workout_logs' && m === 'select');
    expect(select?.[2]?.[0]).toBe('week_number, day_name, completed_at, exercise_name, prescribed_weight, prescribed_reps, actual_weight, actual_reps');
    const limit = sb.calls.find(([t, m]) => t === 'workout_logs' && m === 'limit');
    expect(limit?.[2]).toEqual([75]);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ week_number: 3, day_name: 'Friday' });
    expect(sessions[0].exercises).toHaveLength(2);
    expect(sessions[0].exercises[1]).toEqual({
      exercise_name: 'Squat', prescribed_weight: 225, prescribed_reps: 5, actual_weight: 225, actual_reps: 4,
    });
  });
});
