import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '../test/hookHarness.js';

vi.mock('react', async () => (await import('../test/hookHarness.js')).fakeReact);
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
vi.mock('../lib/celebrate', () => ({ celebrateWorkout: vi.fn() }));
// Real decideWriteOutcome (the rule under test); only the browser and storage edges are faked.
vi.mock('../lib/offlineQueue', async (importOriginal) => ({
  ...(await importOriginal()),
  isBrowserOnline: vi.fn(() => true),
  enqueueWrite: vi.fn(),
  loadQueue: vi.fn(() => []),
  requestFlush: vi.fn(),
  queueLength: vi.fn(() => 0),
}));

import { db } from '../lib/supabase';
import { celebrateWorkout } from '../lib/celebrate';
import { WRITE_TYPES, enqueueWrite, isBrowserOnline, loadQueue, requestFlush, writeKey } from '../lib/offlineQueue';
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

describe('useWorkoutLogger.logSet without a gym', () => {
  const noGym = { ...props, gymId: null };

  it('rolls the tick back, tells the lifter and logs why, instead of returning silently', async () => {
    const view = renderHook(() => useWorkoutLogger(noGym));

    await view.result.current.logSet(0, 0, tap);

    expect(key in view.result.current.exerciseLog).toBe(false);
    expect(db.logSet).not.toHaveBeenCalled();
    expect(enqueueWrite).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith('Could not save that set yet. Reload the app and try again.');
    const [category, message, , userId, component, operation, , context] = db.logError.mock.calls[0];
    expect([category, message, userId, component, operation]).toEqual([
      'database', 'logSet not saved: no gym is loaded', 'u1', 'useWorkoutLogger.js', 'logSet',
    ]);
    expect(context).toMatchObject({ reason: 'no_gym', week: 2, day: 'Monday', exerciseIndex: 0, setIndex: 0 });
  });

  it('restores the previous entry when the set was already logged', async () => {
    const view = renderHook(() => useWorkoutLogger(noGym));
    const previous = { completed: true, actualWeight: 135, actualReps: 5 };
    view.result.current.setExerciseLog({ [key]: previous });

    await view.result.current.logSet(0, 0, tap);

    expect(view.result.current.exerciseLog[key]).toEqual(previous);
    expect(toast.error).toHaveBeenCalledTimes(1);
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

describe('useWorkoutLogger per-key write ordering', () => {
  const dayPayload = (week, day) => ({ userId: 'u1', gymId: 'g1', week, day });
  const queuedFor = (type, payload) => [{ type, payload, key: writeKey(type, payload) }];

  it('queues the second tap on a set behind the queued first tap instead of sending it', async () => {
    // The first tap fails on the network and is queued; un-logging the set must not overtake it.
    const queued = [];
    enqueueWrite.mockImplementation((write) => {
      queued.push({ ...write, key: writeKey(write.type, write.payload) });
    });
    loadQueue.mockImplementation(() => queued);
    db.logSet.mockRejectedValue(writeError('network', 'Load failed'));
    const view = renderHook(() => useWorkoutLogger(props));

    await view.result.current.logSet(0, 0, tap);
    expect(db.logSet).toHaveBeenCalledTimes(1);
    expect(requestFlush).not.toHaveBeenCalled();

    await view.result.current.logSet(0, 0, tap);

    expect(db.logSet).toHaveBeenCalledTimes(1);
    expect(enqueueWrite).toHaveBeenCalledTimes(2);
    expect(enqueueWrite.mock.calls[1][0].payload.entry.completed).toBe(false);
    expect(requestFlush).toHaveBeenCalledTimes(1);
    expect(view.result.current.exerciseLog[key]).toMatchObject({ completed: false });
    // Only the first tap told the user; the second joined a non-empty queue.
    expect(toast.info).toHaveBeenCalledTimes(1);
  });

  it('queues a completion behind a queued completion, and an un-complete behind a queued complete', async () => {
    // Succeeding mocks, so a failure here can only mean the write was sent when it should not be.
    db.markWorkoutComplete.mockResolvedValue({ ok: true });
    db.unmarkWorkoutComplete.mockResolvedValue(true);
    loadQueue.mockReturnValue(queuedFor(WRITE_TYPES.MARK_COMPLETE, dayPayload(2, 'Monday')));
    const view = renderHook(() => useWorkoutLogger(props));

    await view.result.current.toggleWorkoutComplete(2, 'Monday');
    expect(db.markWorkoutComplete).not.toHaveBeenCalled();
    expect(enqueueWrite.mock.calls[0][0].type).toBe(WRITE_TYPES.MARK_COMPLETE);

    await view.result.current.toggleWorkoutComplete(2, 'Monday');
    expect(db.unmarkWorkoutComplete).not.toHaveBeenCalled();
    expect(enqueueWrite.mock.calls[1][0].type).toBe(WRITE_TYPES.UNMARK_COMPLETE);
    expect(requestFlush).toHaveBeenCalledTimes(2);
  });

  it('queues a skip behind a queued undo-skip and an undo-skip behind a queued skip', async () => {
    db.logMissedDay.mockResolvedValue({ ok: true });
    db.clearMissedDay.mockResolvedValue(true);
    loadQueue.mockReturnValue(queuedFor(WRITE_TYPES.CLEAR_MISSED, dayPayload(2, 'Tuesday')));
    const view = renderHook(() => useWorkoutLogger(props));

    const ok = await view.result.current.markWorkoutMissed(2, 'Tuesday', 'travel');
    expect(ok).toBe(true);
    expect(db.logMissedDay).not.toHaveBeenCalled();
    expect(enqueueWrite.mock.calls[0][0].type).toBe(WRITE_TYPES.LOG_MISSED);

    loadQueue.mockReturnValue(queuedFor(WRITE_TYPES.LOG_MISSED, dayPayload(2, 'Tuesday')));
    const cleared = await view.result.current.clearWorkoutMissed(2, 'Tuesday');
    expect(cleared).toBe(true);
    expect(db.clearMissedDay).not.toHaveBeenCalled();
    expect(enqueueWrite.mock.calls[1][0].type).toBe(WRITE_TYPES.CLEAR_MISSED);
    expect(view.result.current.missedWorkouts['u1-2-Tuesday']).toBeUndefined();
    expect(requestFlush).toHaveBeenCalledTimes(2);
  });

  it('sends a write for another key directly and does not ask for a flush', async () => {
    loadQueue.mockReturnValue(queuedFor(WRITE_TYPES.LOG_SET, { ...dayPayload(2, 'Monday'), exerciseIndex: 0, setIndex: 1 }));
    db.logSet.mockResolvedValue({ id: 1 });
    const view = renderHook(() => useWorkoutLogger(props));

    await view.result.current.logSet(0, 0, tap);

    expect(db.logSet).toHaveBeenCalledTimes(1);
    expect(enqueueWrite).not.toHaveBeenCalled();
    expect(requestFlush).not.toHaveBeenCalled();
  });

  it('with an empty queue a successful tap is exactly one request and no flush request', async () => {
    db.logSet.mockResolvedValue({ id: 1 });
    const view = renderHook(() => useWorkoutLogger(props));

    await view.result.current.logSet(0, 0, tap);

    expect(db.logSet).toHaveBeenCalledTimes(1);
    expect(requestFlush).not.toHaveBeenCalled();
  });
});

describe('useWorkoutLogger.toggleWorkoutComplete behind a non-empty queue', () => {
  const program = { 2: { Monday: { exercises: [{ name: 'Bench', sets: 2, reps: 5, weight_lbs: 185 }] } } };
  const completeProps = { ...props, workoutProgram: program };
  const unLog = {
    type: WRITE_TYPES.LOG_SET,
    payload: {
      userId: 'u1', gymId: 'g1', week: 2, day: 'Monday', exerciseIndex: 0, setIndex: 0,
      exerciseName: 'Bench', entry: { completed: false },
    },
  };

  // clearAllMocks keeps implementations, so earlier describes' queue stubs would leak in here.
  beforeEach(() => {
    loadQueue.mockImplementation(() => []);
    enqueueWrite.mockImplementation(() => {});
  });

  // A stateful queue, so the order the hook leaves in storage is what the test asserts on.
  function useQueue(initial) {
    const queued = initial.map((write) => ({ ...write, key: writeKey(write.type, write.payload) }));
    enqueueWrite.mockImplementation((write) => {
      const next = { ...write, key: writeKey(write.type, write.payload) };
      const rest = queued.filter((item) => item.key !== next.key);
      queued.splice(0, queued.length, ...rest, next);
    });
    loadQueue.mockImplementation(() => queued);
    return queued;
  }

  it('queues a completion behind a queued un-log of one of its sets instead of sending it', async () => {
    // Sending logSet directly would let the older queued un-log replay later and undo it.
    db.logSet.mockResolvedValue({ id: 1 });
    db.clearMissedDay.mockResolvedValue(true);
    db.markWorkoutComplete.mockResolvedValue({ ok: true });
    const queued = useQueue([unLog]);
    const view = renderHook(() => useWorkoutLogger(completeProps));
    view.result.current.setMissedWorkouts({ 'u1-2-Monday': { reason: null } });

    await view.result.current.toggleWorkoutComplete(2, 'Monday');

    expect(db.logSet).not.toHaveBeenCalled();
    expect(db.clearMissedDay).not.toHaveBeenCalled();
    expect(db.markWorkoutComplete).not.toHaveBeenCalled();
    expect(queued.map((item) => item.type)).toEqual([WRITE_TYPES.LOG_SET, WRITE_TYPES.MARK_COMPLETE]);
    expect(queued[1].payload.missingSetLogs).toHaveLength(2);
    expect(queued[1].payload.clearMissed).toBe(true);
    expect(requestFlush).toHaveBeenCalledTimes(1);
    // Optimistic UI as in the offline branch, and no second "saved on this phone" toast.
    expect(view.result.current.completedWorkouts['u1-2-Monday']).toMatchObject({ type: 'full' });
    expect(toast.info).not.toHaveBeenCalled();
  });

  it('queues an un-complete behind any queued write instead of sending it', async () => {
    db.unmarkWorkoutComplete.mockResolvedValue(true);
    const queued = useQueue([unLog]);
    const view = renderHook(() => useWorkoutLogger(completeProps));
    view.result.current.setCompletedWorkouts({ 'u1-2-Monday': { type: 'full' } });

    await view.result.current.toggleWorkoutComplete(2, 'Monday');

    expect(db.unmarkWorkoutComplete).not.toHaveBeenCalled();
    expect(queued.map((item) => item.type)).toEqual([WRITE_TYPES.LOG_SET, WRITE_TYPES.UNMARK_COMPLETE]);
    expect(requestFlush).toHaveBeenCalledTimes(1);
    expect(view.result.current.completedWorkouts['u1-2-Monday']).toBeUndefined();
    expect(toast.info).not.toHaveBeenCalled();
  });

  it('with an empty queue the completion still goes out directly, once', async () => {
    db.logSet.mockResolvedValue({ id: 1 });
    db.markWorkoutComplete.mockResolvedValue({ ok: true });
    const view = renderHook(() => useWorkoutLogger(completeProps));

    await view.result.current.toggleWorkoutComplete(2, 'Monday');

    expect(db.markWorkoutComplete).toHaveBeenCalledTimes(1);
    expect(db.logSet).toHaveBeenCalledTimes(2);
    expect(enqueueWrite).not.toHaveBeenCalled();
    expect(requestFlush).not.toHaveBeenCalled();
  });
});

describe('useWorkoutLogger.toggleWorkoutComplete celebration', () => {
  const planned = { ...props, workoutProgram: { 2: { Monday: { focus: 'Push', exercises: [{ name: 'Bench', sets: 2, reps: 5 }] } } } };
  const finish = async (fillMissing) => {
    const view = renderHook(() => useWorkoutLogger(planned));
    await view.result.current.toggleWorkoutComplete(2, 'Monday', fillMissing);
    return view;
  };

  beforeEach(() => {
    db.logSet.mockResolvedValue({ id: 1 });
    db.markWorkoutComplete.mockResolvedValue({ id: 1 });
    db.unmarkWorkoutComplete.mockResolvedValue(true);
  });

  it('cheers a full workout once, and not when it is reopened', async () => {
    const view = await finish(true);
    expect(celebrateWorkout).toHaveBeenCalledTimes(1);
    await view.result.current.toggleWorkoutComplete(2, 'Monday', true);
    expect(db.unmarkWorkoutComplete).toHaveBeenCalledTimes(1);
    expect(celebrateWorkout).toHaveBeenCalledTimes(1);
  });

  it('does not cheer a partial workout', async () => {
    await finish(false);
    expect(db.markWorkoutComplete).toHaveBeenCalledTimes(1);
    expect(celebrateWorkout).not.toHaveBeenCalled();
  });

  it('does not cheer a completion that was refused', async () => {
    db.markWorkoutComplete.mockRejectedValue(writeError('denied', 'no', '42501', 403));
    await finish(true);
    expect(celebrateWorkout).not.toHaveBeenCalled();
  });

  it('cheers a completion kept on the phone while offline', async () => {
    isBrowserOnline.mockReturnValueOnce(false).mockReturnValueOnce(false);
    await finish(true);
    expect(enqueueWrite).toHaveBeenCalledTimes(1);
    expect(celebrateWorkout).toHaveBeenCalledTimes(1);
  });
});
