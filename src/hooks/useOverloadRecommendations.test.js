import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '../test/hookHarness.js';

vi.mock('react', async () => (await import('../test/hookHarness.js')).fakeReact);

const mocks = vi.hoisted(() => ({
  db: { getOverloadRecommendations: vi.fn() },
  logError: vi.fn(),
}));

vi.mock('../lib/supabase', () => ({ db: mocks.db }));
vi.mock('../lib/errorService', () => ({
  logError: mocks.logError,
  ErrorCategory: { DATABASE: 'database' },
  ErrorSeverity: { WARNING: 'warning' },
}));

import { useOverloadRecommendations } from './useOverloadRecommendations';

const flush = () => new Promise((resolve) => { setTimeout(resolve, 0); });
const result = (names) => ({
  byExercise: Object.fromEntries(names.map((n) => [n, { type: 'increase' }])),
  lastByExercise: Object.fromEntries(names.map((n) => [n, { avg_actual_reps: 8 }])),
});
const base = { userId: 'u1', gymId: 'g1', currentWeek: 5, refreshKey: 2 };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db.getOverloadRecommendations.mockResolvedValue(result(['bench press']));
});

describe('useOverloadRecommendations', () => {
  it('fetches once with the actual week and exposes byExercise, lastByExercise and count', async () => {
    const view = renderHook((props) => useOverloadRecommendations(props), base);
    await flush();

    expect(mocks.db.getOverloadRecommendations).toHaveBeenCalledTimes(1);
    expect(mocks.db.getOverloadRecommendations).toHaveBeenCalledWith('u1', 'g1', 4, { currentWeek: 5 });
    expect(view.result.current.count).toBe(1);
    expect(view.result.current.byExercise['bench press'].type).toBe('increase');
    expect(view.result.current.lastByExercise['bench press'].avg_actual_reps).toBe(8);
  });

  it('does not fetch until both user and gym are known', async () => {
    const view = renderHook((props) => useOverloadRecommendations(props), { ...base, gymId: null });
    await flush();
    expect(mocks.db.getOverloadRecommendations).not.toHaveBeenCalled();

    view.rerender({ ...base });
    await flush();
    expect(mocks.db.getOverloadRecommendations).toHaveBeenCalledTimes(1);
  });

  it('does not refetch on re-render with the same inputs (a logged set re-renders the screen)', async () => {
    const view = renderHook((props) => useOverloadRecommendations(props), base);
    await flush();
    view.rerender({ ...base });
    view.rerender({ ...base });
    await flush();
    expect(mocks.db.getOverloadRecommendations).toHaveBeenCalledTimes(1);
  });

  it('refetches when refreshKey changes (a day was completed or un-completed)', async () => {
    const view = renderHook((props) => useOverloadRecommendations(props), base);
    await flush();
    mocks.db.getOverloadRecommendations.mockResolvedValue(result(['bench press', 'squat']));
    view.rerender({ ...base, refreshKey: 3 });
    await flush();

    expect(mocks.db.getOverloadRecommendations).toHaveBeenCalledTimes(2);
    expect(view.result.current.count).toBe(2);
  });

  it('ignores a stale response that resolves after a newer request started', async () => {
    let resolveFirst;
    mocks.db.getOverloadRecommendations
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
      .mockResolvedValueOnce(result(['squat']));
    const view = renderHook((props) => useOverloadRecommendations(props), base);
    view.rerender({ ...base, refreshKey: 3 });
    await flush();
    resolveFirst(result(['bench press']));
    await flush();

    expect(Object.keys(view.result.current.byExercise)).toEqual(['squat']);
  });

  it('does not update state after unmount', async () => {
    let resolveFirst;
    mocks.db.getOverloadRecommendations.mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }));
    const view = renderHook((props) => useOverloadRecommendations(props), base);
    view.unmount();
    resolveFirst(result(['bench press']));
    await flush();

    expect(view.result.current.count).toBe(0);
  });

  it('keeps the previous flags and logs a warning when the fetch throws', async () => {
    const view = renderHook((props) => useOverloadRecommendations(props), base);
    await flush();
    mocks.db.getOverloadRecommendations.mockRejectedValueOnce(new Error('network'));
    view.rerender({ ...base, refreshKey: 3 });
    await flush();

    expect(view.result.current.count).toBe(1);
    expect(mocks.logError).toHaveBeenCalledTimes(1);
  });
});
