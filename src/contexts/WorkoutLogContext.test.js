import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '../test/hookHarness.js';

// The provider and the sync hook run together as they do in the app, as one hook: the harness has no
// renderer. Only the database is replaced.
vi.mock('react', async () => ({
  ...(await import('../test/hookHarness.js')).fakeReact,
  createContext: () => ({ Provider: 'provider' }),
  useContext: () => null,
}));
const toast = vi.hoisted(() => ({ info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() }));
vi.mock('../components/Toast', () => ({ useToast: () => toast }));
const program = vi.hoisted(() => ({
  currentWeek: 2,
  currentDay: 'Monday',
  gymId: 'g1',
  workoutProgram: { 2: { Monday: { exercises: [{ name: 'Bench', sets: 3, reps: 5, weight_lbs: 185 }] } } },
}));
vi.mock('./ProgramContext', () => ({ useProgram: () => program }));
vi.mock('../lib/supabase', () => ({
  db: {
    getWorkoutLogsInWeekRange: vi.fn(),
    logSet: vi.fn(),
    markWorkoutComplete: vi.fn(),
    unmarkWorkoutComplete: vi.fn(),
    clearMissedDay: vi.fn(),
    logError: vi.fn(),
  },
}));

import { db } from '../lib/supabase';
import { useOfflineSync } from '../hooks/useOfflineSync';
import { WRITE_TYPES, enqueueWrite, loadQueue } from '../lib/offlineQueue';
import { RepositoryWriteError } from '../lib/writeErrors';
import { WorkoutLogProvider } from './WorkoutLogContext';

const refused = () => new RepositoryWriteError('logSet', { kind: 'denied', message: 'no', code: '42501', status: 403 });
const entry = (weight, completed = true) => ({ actualWeight: weight, actualReps: 5, completed });
const day = { gymId: 'g1', week: 2, day: 'Monday' };
const queueSet = (setIndex, weight, { userId = 'u1', completed = true } = {}) => enqueueWrite({
  type: WRITE_TYPES.LOG_SET,
  payload: { ...day, userId, exerciseIndex: 0, setIndex, exerciseName: 'Bench', entry: entry(weight, completed) },
});

let view;
const open = (bundle = {}) => {
  const loaded = { kind: 'ready', gymId: 'g1', exerciseLog: {}, completedWorkouts: {}, missedWorkouts: {}, logFromWeek: 1, ...bundle };
  view = renderHook(() => {
    const { value } = WorkoutLogProvider({ currentUser: 'u1', bundle: loaded, children: null }).props;
    useOfflineSync({ toast, onRefused: value.dropRefusedWrite });
    return value;
  });
};
const tick = () => vi.advanceTimersByTimeAsync(0);
const weight = (setIndex) => {
  const log = view.result.current.exerciseLog[`u1-2-Monday-0-${setIndex}`];
  return log?.completed ? log.actualWeight : null;
};
const sent = () => db.logSet.mock.calls.map((call) => [call[5], call[7].actualWeight]);

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const store = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  });
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  program.currentWeek = 2;
  db.logSet.mockResolvedValue({ id: 1 });
  db.markWorkoutComplete.mockResolvedValue({ id: 1 });
  db.unmarkWorkoutComplete.mockResolvedValue(true);
  db.getWorkoutLogsInWeekRange.mockResolvedValue([]);
});

afterEach(() => {
  view?.unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('sets waiting on the phone when the app opens', () => {
  it('are shown, and "fill the rest" leaves their weight alone', async () => {
    queueSet(0, 215);
    open();
    expect(weight(0)).toBe(215);
    await tick();
    expect(loadQueue()).toEqual([]);

    await view.result.current.toggleWorkoutComplete(2, 'Monday', true);
    expect(sent()).toEqual([[0, 215], [1, 185], [2, 185]]);
    expect(weight(0)).toBe(215);
  });

  it('leave a queued un-log and finish off the screen, so a refused one cannot cost a saved set', async () => {
    db.logSet.mockRejectedValue(refused());
    queueSet(0, 215, { completed: false });
    enqueueWrite({
      type: WRITE_TYPES.MARK_COMPLETE,
      payload: { ...day, userId: 'u1', completionType: 'full', loggedSets: 1, plannedSets: 3, missingSetLogs: [null] },
    });
    open({ exerciseLog: { 'u1-2-Monday-0-0': entry(215) } });
    await tick();
    db.logSet.mockReset();
    db.logSet.mockResolvedValue({ id: 1 });
    await view.result.current.toggleWorkoutComplete(2, 'Monday', true);
    expect(sent()).toEqual([[1, 185], [2, 185]]);
  });

  it('do not send a set twice, so a correction made during the sync stays last', async () => {
    const replies = [];
    db.logSet.mockImplementation(() => new Promise((answer) => { replies.push(() => answer({ id: 1 })); }));
    const reply = async () => { replies.shift()(); await tick(); };
    queueSet(0, 215);
    open();
    const press = (data) => view.result.current.logSet(0, 0, { actualReps: 5, ...data });
    view.result.current.toggleWorkoutComplete(2, 'Monday', true);
    await reply();
    press({ completed: false });
    await tick();
    press({ actualWeight: 225, completed: true });
    while (replies.length) await reply();
    expect(sent().filter(([set]) => set === 0).at(-1)).toEqual([0, 225]);
    expect(weight(0)).toBe(225);
  });

  it('of a damaged entry are not shown', () => {
    queueSet(0, 215);
    const [write] = loadQueue();
    write.payload.entry.exerciseName = ['Bench'];
    localStorage.setItem('swoltracker-offline-queue', JSON.stringify([write, null]));
    db.logSet.mockReturnValue(new Promise(() => {}));
    open();
    expect(view.result.current.exerciseLog).toEqual({});
  });

  it('of another account are not shown', () => {
    queueSet(0, 215, { userId: 'u2' });
    open();
    expect(view.result.current.exerciseLog).toEqual({});
  });
});

describe('a waiting set the server refuses', () => {
  beforeEach(() => { db.logSet.mockRejectedValue(refused()); });

  it('gives way to what was saved before it', async () => {
    queueSet(0, 215);
    queueSet(1, 215);
    open({ exerciseLog: { 'u1-2-Monday-0-0': entry(200) } });
    await tick();
    expect(weight(0)).toBe(200);
    expect(weight(1)).toBeNull();
    expect(toast.warning).toHaveBeenCalled();
  });

  it('does not undo what the lifter pressed since', async () => {
    let answer;
    db.logSet.mockReturnValueOnce(new Promise((_, reject) => { answer = reject; }));
    db.logSet.mockReturnValue(new Promise(() => {}));
    queueSet(0, 215);
    open();
    const press = (data) => view.result.current.logSet(0, 0, { actualReps: 5, completed: true, ...data });
    await press({ completed: false });
    await press({ actualWeight: 215 });
    answer(refused());
    await tick();
    expect(weight(0)).toBe(215);
    expect(loadQueue()).toHaveLength(1);
  });

  it('gives way to an older week that was read after it was shown', async () => {
    db.logSet.mockReset();
    let answer;
    db.logSet.mockReturnValue(new Promise((_, reject) => { answer = reject; }));
    db.getWorkoutLogsInWeekRange.mockResolvedValue([
      { user_id: 'u1', week_number: 2, day_name: 'Monday', exercise_index: 0, set_index: 0, completed: true, actual_weight: 225, actual_reps: 5 },
    ]);
    queueSet(0, 215);
    open({ logFromWeek: 9 });
    await tick();
    expect(weight(0)).toBe(215);
    answer(refused());
    await tick();
    expect(weight(0)).toBe(225);
  });
});

describe('two presses on one set while the first has no answer', () => {
  const network = () => new RepositoryWriteError('logSet', { kind: 'network', message: 'Load failed' });
  let replies;
  const press = (data) => view.result.current.logSet(0, 0, { actualReps: 5, ...data });
  const untickThenLog225 = async () => {
    open({ exerciseLog: { 'u1-2-Monday-0-0': entry(215) } });
    press({ completed: false });
    press({ actualWeight: 225, completed: true });
    await tick();
  };

  beforeEach(() => {
    replies = [];
    db.logSet.mockImplementation(() => new Promise((ok, fail) => { replies.push({ ok: () => ok({ id: 1 }), fail }); }));
  });

  it('sends the second after the first is answered', async () => {
    await untickThenLog225();
    expect(replies).toHaveLength(1);
    replies[0].ok();
    await tick();
    expect(sent().at(-1)).toEqual([0, 225]);
    replies[1].ok();
    await tick();
    expect(loadQueue()).toEqual([]);
    expect(weight(0)).toBe(225);
  });

  it.each([['the network', network], ['the server', refused]])('keeps the second when %s fails the first', async (_, error) => {
    await untickThenLog225();
    replies[0].fail(error());
    await tick();
    expect(weight(0)).toBe(225);
    expect(loadQueue().map((write) => write.payload.entry.actualWeight)).toEqual([225]);
    expect(sent().at(-1)).toEqual([0, 225]);
  });

  it('sends the second at once when the phone stores nothing', async () => {
    localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
    await untickThenLog225();
    expect(sent().at(-1)).toEqual([0, 225]);
  });

  it('does not wait for ever: the retry clock sends the second', async () => {
    await untickThenLog225();
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent().at(-1)).toEqual([0, 225]);
  });

  it('keeps a second press made offline', async () => {
    open({ exerciseLog: { 'u1-2-Monday-0-0': entry(215) } });
    press({ completed: false });
    navigator.onLine = false;
    press({ actualWeight: 225, completed: true });
    replies[0].fail(network());
    await tick();
    expect(loadQueue().map((write) => write.payload.entry.actualWeight)).toEqual([225]);
  });
});
