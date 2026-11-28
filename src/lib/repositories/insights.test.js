import { describe, it, expect } from 'vitest';
import { createInsightsRepo } from './insights';
import { buildOverloadInsights } from './insightsBuilders';
import { createMockSupabase } from '../../test/mockSupabase';

describe('insightsRepo', () => {
  it('getTrainingHistorySummary returns default shape when no user/gym', async () => {
    const sb = createMockSupabase();
    const repo = createInsightsRepo(sb);
    const history = await repo.getTrainingHistorySummary(null, null, 4);
    expect(history.summary).toBe('No training history available.');
    expect(history.weeks).toEqual([]);
    expect(history.maxes).toEqual({});
    expect(history.lookback_weeks).toBe(4);
  });

  it('getOverloadRecommendations returns default shape when no user/gym', async () => {
    const sb = createMockSupabase();
    const repo = createInsightsRepo(sb);
    const overload = await repo.getOverloadRecommendations(null, null, 4);
    expect(overload.recommendations).toEqual([]);
    expect(overload.byExercise).toEqual({});
    expect(overload.lastByExercise).toEqual({});
    expect(overload.summary).toBe('No overload recommendations right now.');
  });

  describe('getTrainingInsightsBundle', () => {
    const seed = (sb) => {
      sb.respond('profiles', 'single', { data: { name: 'Aleesha', program_start_date: null }, error: null });
      sb.respond('current_user_maxes', 'list', { data: [{ exercise_name: 'Bench Press', weight_lbs: 185 }], error: null });
      sb.respond('workout_logs', 'list', {
        data: ['Monday', 'Wednesday', 'Friday'].map((day_name) => ({
          week_number: 1, day_name, exercise_name: 'Bench Press', actual_weight: 95, actual_reps: 10,
          prescribed_weight: 95, prescribed_reps: 10, completed: true, completed_at: '2026-10-01T18:00:00.000Z',
        })),
        error: null,
      });
      sb.respond('workout_completions', 'list', { data: [], error: null });
      sb.respond('missed_days', 'list', { data: [], error: null });
      sb.respond('workout_programs', 'list', { data: [], error: null });
    };
    const fromCounts = (sb) => {
      const counts = {};
      sb.from.mock.calls.forEach(([table]) => { counts[table] = (counts[table] || 0) + 1; });
      return counts;
    };

    it('runs each history query once and returns both views', async () => {
      const sb = createMockSupabase();
      seed(sb);
      const { history, overload } = await createInsightsRepo(sb).getTrainingInsightsBundle('u1', 'g1', 4, { currentWeek: 1 });

      expect(fromCounts(sb)).toEqual({
        profiles: 1, current_user_maxes: 1, workout_logs: 1, workout_completions: 1, missed_days: 1, workout_programs: 1,
      });
      expect(history.maxes).toEqual({ 'Bench Press': 185 });
      expect(overload.byExercise['bench press'].type).toBe('increase');
    });

    it('matches the two separate calls it replaces, which cost every query twice', async () => {
      const bundleSb = createMockSupabase();
      seed(bundleSb);
      const bundle = await createInsightsRepo(bundleSb).getTrainingInsightsBundle('u1', 'g1', 4);

      const separateSb = createMockSupabase();
      seed(separateSb);
      const repo = createInsightsRepo(separateSb);
      const [history, overload] = await Promise.all([
        repo.getTrainingHistorySummary('u1', 'g1', 4),
        repo.getOverloadRecommendations('u1', 'g1', 4),
      ]);

      expect(bundle).toEqual({ history, overload });
      expect(Object.values(fromCounts(separateSb)).every((n) => n === 2)).toBe(true);
    });

    it('returns the same null-safe defaults as the single functions when there is no user or gym', async () => {
      const repo = createInsightsRepo(createMockSupabase());
      const { history, overload } = await repo.getTrainingInsightsBundle(null, null, 4);
      expect(history).toEqual(await repo.getTrainingHistorySummary(null, null, 4));
      expect(overload).toEqual(await repo.getOverloadRecommendations(null, null, 4));
    });

    it('threads currentWeek through all three entry points', async () => {
      const gtes = async (call) => {
        const sb = createMockSupabase();
        seed(sb);
        await call(createInsightsRepo(sb));
        return sb.calls.filter(([t, m]) => t === 'workout_logs' && m === 'gte').map(([, , a]) => a);
      };
      const opts = { currentWeek: 20 };
      expect(await gtes((r) => r.getTrainingHistorySummary('u1', 'g1', 4, opts))).toEqual([['week_number', 17]]);
      expect(await gtes((r) => r.getOverloadRecommendations('u1', 'g1', 4, opts))).toEqual([['week_number', 17]]);
      expect(await gtes((r) => r.getTrainingInsightsBundle('u1', 'g1', 4, opts))).toEqual([['week_number', 17]]);
    });

    it('is exactly fetch plus derive: bundle overload equals buildOverloadInsights', async () => {
      const a = createMockSupabase();
      seed(a);
      const b = createMockSupabase();
      seed(b);
      const { overload } = await createInsightsRepo(a).getTrainingInsightsBundle('u1', 'g1', 4);
      expect(overload).toEqual(await buildOverloadInsights(b, 'u1', 'g1', 4));
    });
  });
});
