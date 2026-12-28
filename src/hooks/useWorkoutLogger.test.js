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

import { db } from '../lib/supabase';
import { createWriteLanes } from '../lib/writeLanes';
import { executeQueuedWrite } from '../lib/offlineWrites';
import { RepositoryWriteError } from '../lib/writeErrors';
import { getExerciseLogKey } from '../utils/workout';
import { createLocks, createStorage } from '../test/writeWorld.js';
import { useWorkoutLogger } from './useWorkoutLogger';

const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() };
const key = getExerciseLogKey('u1', 2, 'Monday', 0, 0);
const tap = { exerciseName: 'Bench', prescribedWeight: 185, prescribedReps: 5, actualReps: 5 };
const program = { 2: { Monday: { focus: 'Push', exercises: [{ name: 'Bench', sets: 2, reps: 5, weight_lbs: 185 }] } } };

const writeError = (kind, message, code = '', status = null) => (
  new RepositoryWriteError('logSet', { kind, message, code, status })
);
const network = () => writeError('network', 'TypeError: Load failed');
const denied = () => writeError('db', 'denied', '42501', 403);

let nav;
let lanes;
let storage;

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  nav = { onLine: true };
  vi.stubGlobal('navigator', nav);
  for (const method of ['logSet', 'markWorkoutComplete', 'logMissedDay']) db[method].mockReset().mockResolvedValue({ id: 1 });
  for (const method of ['unmarkWorkoutComplete', 'clearMissedDay']) db[method].mockReset().mockResolvedValue(true);
  storage = createStorage();
  const locks = createLocks().forTab('a');
  lanes = createWriteLanes({ storage: () => storage, locks: () => locks, send: executeQueuedWrite });
});

function mount(overrides = {}) {
  const props = { currentUser: 'u1', currentWeek: 2, currentDay: 'Monday', workoutProgram: program, gymId: 'g1', toast, lanes, ...overrides };
  const view = renderHook(() => useWorkoutLogger(props));
  return { view, hook: () => view.result.current };
}
const finish = (hook, fill) => hook().toggleWorkoutComplete(2, 'Monday', fill);
const waiting = () => lanes.status('u1').total;

describe('useWorkoutLogger.logSet', () => {
  it('shows the set at once, sends one request and leaves nothing waiting', async () => {
    const { hook } = mount();

    const logging = hook().logSet(0, 0, tap);
    expect(hook().exerciseLog[key]).toMatchObject({ completed: true, actualWeight: 185 });
    await logging;

    expect(db.logSet).toHaveBeenCalledTimes(1);
    expect(waiting()).toBe(0);
    expect(hook().exerciseLog[key]).toMatchObject({ completed: true });
    expect(toast.info).not.toHaveBeenCalled();
  });

  it('keeps a set when the network drops, with no error toast or log, and says so once', async () => {
    db.logSet.mockRejectedValue(network());
    const { hook } = mount();

    await hook().logSet(0, 0, tap);
    await hook().logSet(0, 1, tap);

    expect(hook().exerciseLog[key]).toMatchObject({ completed: true });
    expect(waiting()).toBe(2);
    expect(toast.info).toHaveBeenCalledTimes(1);
    expect(toast.error).not.toHaveBeenCalled();
    expect(db.logError).not.toHaveBeenCalled();
  });

  it('sends a second tap on a set after the first, never ahead of it', async () => {
    db.logSet.mockRejectedValueOnce(network());
    const { hook } = mount();

    await hook().logSet(0, 0, tap);
    await hook().logSet(0, 0, tap);

    expect(db.logSet.mock.calls.map((call) => call[7].completed)).toEqual([true, true, false]);
    expect(hook().exerciseLog[key]).toMatchObject({ completed: false });
    expect(waiting()).toBe(0);
  });

  it('goes back to what the server has on a refusal and logs the real cause', async () => {
    db.logSet.mockRejectedValue(writeError('db', 'new row violates row-level security policy', '42501', 403));
    const { hook } = mount();
    const previous = { completed: false, actualWeight: 185, actualReps: 3 };
    hook().setExerciseLog({ [key]: previous });

    await hook().logSet(0, 0, tap);

    expect(hook().exerciseLog[key]).toEqual(previous);
    expect(waiting()).toBe(0);
    // Friendly text only: no SQL, code or raw provider message reaches the user.
    expect(toast.error).toHaveBeenCalledWith('Could not save that set. Check your connection and try again.');
    const [category, message, , userId, component, operation, , context] = db.logError.mock.calls[0];
    expect([category, message]).toEqual(['database', 'logSet failed: db 42501']);
    expect([userId, component, operation]).toEqual(['u1', 'useWorkoutLogger.js', 'logSet']);
    expect(context).toMatchObject({
      errorKind: 'db', errorCode: '42501', errorStatus: 403,
      errorMessage: 'new row violates row-level security policy', week: 2, day: 'Monday',
    });
  });

  it('keeps the set and asks for a new sign-in when the session could not be refreshed', async () => {
    db.logSet.mockRejectedValue(writeError('auth', 'JWT expired', 'PGRST301', 401));
    const { hook } = mount();

    await hook().logSet(0, 0, tap);

    expect(hook().exerciseLog[key]).toMatchObject({ completed: true });
    expect(waiting()).toBe(1);
    expect(lanes.status('u1').blocked).toBe('auth');
    expect(toast.error).toHaveBeenCalledWith('Your session has expired. Please sign in again.');
    expect(toast.info).not.toHaveBeenCalled();
    expect(db.logError.mock.calls[0].slice(0, 2)).toEqual(['auth', 'logSet failed: auth PGRST301']);
  });

  it('does not call a set saved on the phone when the browser will not store it', async () => {
    nav.onLine = false;
    storage.mode = 'full';
    const { hook } = mount();

    await hook().logSet(0, 0, tap);

    expect(toast.info).not.toHaveBeenCalled();
    expect(toast.warning).toHaveBeenCalledWith('Not saved yet. Keep this page open until it syncs.');
    expect(lanes.status('u1')).toMatchObject({ waiting: 1, unsaved: 1 });
  });

  it('ignores a week read that began before storage was wiped', () => {
    const { hook } = mount();
    const older = hook().checkpoint();
    storage.clear();
    hook().addWeeks({ [key]: { completed: true, actualWeight: 225 } }, 2, 2, hook().checkpoint());

    hook().addWeeks({}, 1, 1, older);

    expect(hook().exerciseLog[key]).toMatchObject({ actualWeight: 225 });
  });

  it('writes nothing without a gym and tells the lifter why', async () => {
    const { hook } = mount({ gymId: null });
    const previous = { completed: true, actualWeight: 135, actualReps: 5 };
    hook().setExerciseLog({ [key]: previous });

    await hook().logSet(0, 0, tap);

    expect(hook().exerciseLog[key]).toEqual(previous);
    expect(db.logSet).not.toHaveBeenCalled();
    expect(waiting()).toBe(0);
    expect(toast.error).toHaveBeenCalledWith('Could not save that set yet. Reload the app and try again.');
    const [category, message, , userId, component, operation, , context] = db.logError.mock.calls[0];
    expect([category, message, userId, component, operation]).toEqual([
      'database', 'logSet not saved: no gym is loaded', 'u1', 'useWorkoutLogger.js', 'logSet',
    ]);
    expect(context).toMatchObject({ reason: 'no_gym', week: 2, day: 'Monday', exerciseIndex: 0, setIndex: 0 });
  });
});

describe('useWorkoutLogger skips', () => {
  const skips = (hook) => hook().missedWorkouts['u1-2-Tuesday'];

  it('keeps a skip that failed on the network and still reports success', async () => {
    db.logMissedDay.mockRejectedValue(network());
    const { hook } = mount();

    await expect(hook().markWorkoutMissed(2, 'Tuesday', 'travel')).resolves.toBe(true);

    expect(skips(hook)).toEqual({ reason: 'travel' });
    expect(waiting()).toBe(1);
    expect(toast.success).toHaveBeenCalledWith('Logged Tuesday as skipped (travel).');
  });

  it('un-marks a skip the database refused, with no success message', async () => {
    db.logMissedDay.mockRejectedValue(denied());
    const { hook } = mount();

    await expect(hook().markWorkoutMissed(2, 'Tuesday', 'travel')).resolves.toBe(false);

    expect(skips(hook)).toBeUndefined();
    expect(toast.success).not.toHaveBeenCalled();
    expect(db.logError.mock.calls[0][1]).toBe('logMissedDay failed: db 42501');
  });

  it('sends the undo after the skip it undoes', async () => {
    const order = [];
    db.logMissedDay.mockImplementation(async () => { order.push('skip'); return { id: 1 }; });
    db.clearMissedDay.mockImplementation(async () => { order.push('unskip'); return true; });
    const { hook } = mount();

    const skipping = hook().markWorkoutMissed(2, 'Tuesday');
    await Promise.all([skipping, hook().clearWorkoutMissed(2, 'Tuesday')]);

    expect(order).toEqual(['skip', 'unskip']);
    expect(skips(hook)).toBeUndefined();
  });
});

describe('useWorkoutLogger.toggleWorkoutComplete', () => {
  const done = (hook) => hook().completedWorkouts['u1-2-Monday'];

  it('rolls the completion back on a refusal and names the failing step', async () => {
    db.markWorkoutComplete.mockRejectedValue(
      new RepositoryWriteError('markWorkoutComplete', { kind: 'db', message: 'denied', code: '42501', status: 403 }),
    );
    const { hook } = mount();

    await expect(finish(hook)).resolves.toBe(false);

    expect(done(hook)).toBeUndefined();
    expect(toast.error).toHaveBeenCalledWith('Could not update workout completion. Try again.');
    expect(db.logError.mock.calls[0][1]).toBe('markWorkoutComplete failed: db 42501');
  });

  it('sends the filled sets before the completion', async () => {
    const order = [];
    db.logSet.mockImplementation(async (...args) => { order.push(`set${args[5]}`); return { id: 1 }; });
    db.markWorkoutComplete.mockImplementation(async () => { order.push('finish'); return { id: 1 }; });
    const { hook } = mount();

    await expect(finish(hook)).resolves.toBe(true);

    expect(order).toEqual(['set0', 'set1', 'finish']);
    expect(waiting()).toBe(0);
  });

  it('is false when it is reopened, and for a part workout', async () => {
    const { hook } = mount();

    await hook().logSet(0, 0, tap);
    await expect(finish(hook, false)).resolves.toBe(false);
    expect(done(hook)).toEqual({ type: 'partial', loggedSets: 1, plannedSets: 2 });
    await expect(finish(hook)).resolves.toBe(false);

    expect(db.unmarkWorkoutComplete).toHaveBeenCalledTimes(1);
    expect(done(hook)).toBeUndefined();
  });

  it('is true for a workout kept on the phone while offline', async () => {
    nav.onLine = false;
    const { hook } = mount();

    await expect(finish(hook)).resolves.toBe(true);

    expect(done(hook)).toMatchObject({ type: 'full' });
    expect(waiting()).toBe(3);
  });

  it('does not fill a week whose sets have not loaded', async () => {
    const { hook } = mount({ ensureWeekLoaded: () => false });

    await expect(finish(hook)).resolves.toBe(false);

    expect(done(hook)).toBeUndefined();
    expect(waiting()).toBe(0);
    expect(toast.info).toHaveBeenCalledWith('Still loading your saved sets. Tick every set yourself to finish now, or try again in a moment.');
  });
});
