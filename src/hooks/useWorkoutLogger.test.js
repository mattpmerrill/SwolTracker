import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '../test/hookHarness.js';

vi.mock('react', async () => (await import('../test/hookHarness.js')).fakeReact);
vi.mock('canvas-confetti', () => ({ default: vi.fn() }));
vi.mock('../lib/supabase', () => ({
  db: {
    logSet: vi.fn(),
    markWorkoutComplete: vi.fn(),
    unmarkWorkoutComplete: vi.fn(),
    logMissedDay: vi.fn(),
    clearMissedDay: vi.fn(),
    logError: vi.fn(async () => 'err-1'),
  },
}));
// Real decideWriteOutcome (the rule under test); only the browser and storage edges are faked.
vi.mock('../lib/offlineQueue', async (importOriginal) => ({
  ...(await importOriginal()),
  isBrowserOnline: vi.fn(() => true),
  enqueueWrite: vi.fn(),
  queueLength: vi.fn(() => 0),
}));

import { db } from '../lib/supabase';
import { enqueueWrite } from '../lib/offlineQueue';
import { RepositoryWriteError } from '../lib/writeErrors';
import { getExerciseLogKey } from '../utils/workout';
import { useWorkoutLogger } from './useWorkoutLogger';

const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() };
const props = {
  currentUser: 'u1',
  currentWeek: 2,
  currentDay: 'Monday',
  workoutProgram: {},
  gymId: 'g1',
  toast,
};
const key = getExerciseLogKey('u1', 2, 'Monday', 0, 0);
const tap = { exerciseName: 'Bench', prescribedWeight: 185, prescribedReps: 5, actualReps: 5 };

const writeError = (kind, message, code = '', status = null) => (
  new RepositoryWriteError('logSet', { kind, message, code, status })
);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('useWorkoutLogger.logSet failure handling', () => {
  it('keeps the optimistic set and queues it when the network drops, with no error toast or log', async () => {
    db.logSet.mockRejectedValue(writeError('network', 'TypeError: Load failed'));
    const view = renderHook(() => useWorkoutLogger(props));

    await view.result.current.logSet(0, 0, tap);

    expect(view.result.current.exerciseLog[key]).toMatchObject({ completed: true });
    expect(enqueueWrite).toHaveBeenCalledTimes(1);
    expect(toast.error).not.toHaveBeenCalled();
    expect(db.logError).not.toHaveBeenCalled();
  });

  it('rolls back to the previous entry on a db error and logs the real cause', async () => {
    db.logSet.mockRejectedValue(writeError('db', 'new row violates row-level security policy', '42501', 403));
    const view = renderHook(() => useWorkoutLogger(props));
    const previous = { completed: false, actualWeight: 185, actualReps: 3 };
    view.result.current.setExerciseLog({ [key]: previous });

    await view.result.current.logSet(0, 0, tap);

    expect(view.result.current.exerciseLog[key]).toEqual(previous);
    expect(enqueueWrite).not.toHaveBeenCalled();
    // Friendly text only: no SQL, code or raw provider message reaches the user.
    expect(toast.error).toHaveBeenCalledWith('Could not save that set. Check your connection and try again.');

    const [category, message, , userId, component, operation, , context] = db.logError.mock.calls[0];
    expect(category).toBe('database');
    expect(message).toBe('logSet failed: db 42501');
    expect([userId, component, operation]).toEqual(['u1', 'useWorkoutLogger.js', 'logSet']);
    expect(context).toMatchObject({
      errorKind: 'db',
      errorCode: '42501',
      errorStatus: 403,
      errorMessage: 'new row violates row-level security policy',
      week: 2,
      day: 'Monday',
    });
  });

  it('removes a never-saved set on a db error', async () => {
    db.logSet.mockRejectedValue(writeError('db', 'check constraint', '23514'));
    const view = renderHook(() => useWorkoutLogger(props));

    await view.result.current.logSet(0, 0, tap);

    expect(key in view.result.current.exerciseLog).toBe(false);
  });

  it('rolls back and tells the user to sign in again when the session could not be refreshed', async () => {
    db.logSet.mockRejectedValue(writeError('auth', 'JWT expired', 'PGRST301', 401));
    const view = renderHook(() => useWorkoutLogger(props));

    await view.result.current.logSet(0, 0, tap);

    expect(key in view.result.current.exerciseLog).toBe(false);
    expect(enqueueWrite).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith('Your session has expired. Please sign in again.');
    expect(db.logError.mock.calls[0][0]).toBe('auth');
    expect(db.logError.mock.calls[0][1]).toBe('logSet failed: auth PGRST301');
  });
});

describe('useWorkoutLogger skip handling', () => {
  it('queues a skip that failed on the network and still reports success', async () => {
    db.logMissedDay.mockRejectedValue(writeError('network', 'Failed to fetch'));
    const view = renderHook(() => useWorkoutLogger(props));

    const ok = await view.result.current.markWorkoutMissed(2, 'Tuesday', 'travel');

    expect(ok).toBe(true);
    expect(enqueueWrite).toHaveBeenCalledTimes(1);
    expect(view.result.current.missedWorkouts['u1-2-Tuesday']).toEqual({ reason: 'travel' });
  });

  it('un-marks a skip the database rejected and reports why', async () => {
    db.logMissedDay.mockRejectedValue(writeError('db', 'denied', '42501', 403));
    const view = renderHook(() => useWorkoutLogger(props));

    const ok = await view.result.current.markWorkoutMissed(2, 'Tuesday', 'travel');

    expect(ok).toBe(false);
    expect(view.result.current.missedWorkouts['u1-2-Tuesday']).toBeUndefined();
    expect(db.logError.mock.calls[0][1]).toBe('logMissedDay failed: db 42501');
  });
});

describe('useWorkoutLogger.toggleWorkoutComplete failure handling', () => {
  it('rolls the completion back on a db error and names the failing step', async () => {
    db.markWorkoutComplete.mockRejectedValue(
      new RepositoryWriteError('markWorkoutComplete', { kind: 'db', message: 'denied', code: '42501', status: 403 }),
    );
    const view = renderHook(() => useWorkoutLogger(props));

    await view.result.current.toggleWorkoutComplete(2, 'Monday');

    expect(view.result.current.completedWorkouts['u1-2-Monday']).toBeUndefined();
    expect(toast.error).toHaveBeenCalledWith('Could not update workout completion. Try again.');
    expect(db.logError.mock.calls[0][1]).toBe('markWorkoutComplete failed: db 42501');
  });

  it('keeps the completion and queues it when the network fails', async () => {
    db.markWorkoutComplete.mockRejectedValue(writeError('network', 'Load failed'));
    const view = renderHook(() => useWorkoutLogger(props));

    await view.result.current.toggleWorkoutComplete(2, 'Monday');

    expect(view.result.current.completedWorkouts['u1-2-Monday']).toBeDefined();
    expect(enqueueWrite).toHaveBeenCalledTimes(1);
    expect(toast.error).not.toHaveBeenCalled();
  });
});
