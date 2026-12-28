import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '../test/hookHarness.js';

// The provider is run as a hook: the harness has no renderer, and its value is all that is asked for.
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
// A fresh set of lanes for each test: the page's own one would carry state from one to the next.
const page = vi.hoisted(() => ({ lanes: null }));
vi.mock('../lib/writeLanes', async (original) => {
  const actual = await original();
  const { executeQueuedWrite } = await import('../lib/offlineWrites');
  return {
    ...actual,
    getWriteLanes: () => {
      page.lanes ??= actual.createWriteLanes({
        storage: () => localStorage,
        locks: () => undefined,
        send: executeQueuedWrite,
      });
      return page.lanes;
    },
  };
});
vi.mock('../lib/supabase', () => ({
  db: {
    getWorkoutLogsInWeekRange: vi.fn(),
    logSet: vi.fn(async () => ({ id: 1 })),
    markWorkoutComplete: vi.fn(async () => ({ id: 1 })),
    logError: vi.fn(),
  },
}));

import { db } from '../lib/supabase';
import { createStorage } from '../test/writeWorld.js';
import { getWriteLanes } from '../lib/writeLanes';
import { WorkoutLogProvider } from './WorkoutLogContext';

const saved = { user_id: 'u1', week_number: 2, day_name: 'Monday', exercise_index: 0, set_index: 1, completed: true, actual_weight: 215, actual_reps: 5 };
let reads;
let view;

const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const value = () => view.result.current.props.value;
const finish = (fill = true) => value().toggleWorkoutComplete(2, 'Monday', fill);
const savedOnScreen = () => value().exerciseLog['u1-2-Monday-0-1']?.actualWeight;

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('localStorage', createStorage());
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('window', new EventTarget());
  page.lanes = null;
  reads = [];
  db.getWorkoutLogsInWeekRange.mockImplementation(() => new Promise((answer) => { reads.push(answer); }));
  db.logSet.mockImplementation(async () => ({ id: 1 }));
  // The first read of set logs failed, so no week counts as loaded.
  const bundle = { kind: 'ready', exerciseLog: {}, completedWorkouts: {}, missedWorkouts: {}, logFromWeek: Infinity };
  view = renderHook(() => WorkoutLogProvider({ currentUser: 'u1', bundle, children: null }));
});

afterEach(() => {
  view.unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('filling a week that has not loaded', () => {
  it('does not throw away the load in progress', async () => {
    await tick();
    await expect(finish()).resolves.toBe(false);
    await tick();
    expect(toast.info).toHaveBeenCalledWith('Still loading your saved sets. Tick every set yourself to finish now, or try again in a moment.');

    reads[0]([saved]);
    await tick();

    expect(savedOnScreen()).toBe(215);
    finish();
    // No Web Locks here, so the lease settles on a timer before anything is sent.
    await tick(200);
    expect(db.logSet.mock.calls.map((call) => call[5])).toEqual([0, 2]);
  });

  it('retries a failed load by itself', async () => {
    await tick();
    reads[0](null);
    await tick(60_000);

    expect(reads.length).toBeGreaterThan(1);
    reads.at(-1)([saved]);
    await tick();
    expect(savedOnScreen()).toBe(215);
  });

  it('says the load failed, and is loading again when it says so', async () => {
    await tick();
    reads[0](null);
    await tick();
    const before = reads.length;

    await finish();
    await tick();

    expect(toast.info).toHaveBeenCalledWith('Could not load your saved sets. Tick every set yourself to finish now, or finish when you have signal.');
    expect(reads.length).toBe(before + 1);
  });

  it('does not recount a finish on a guess when a tap made before the week was read is refused', async () => {
    await tick();
    navigator.onLine = false;
    // On screen the set is empty; on the server it may not be.
    value().logSet(0, 1, { actualWeight: 185, prescribedWeight: 185 });
    value().logSet(0, 0, { actualWeight: 185, prescribedWeight: 185 });
    reads[0]([saved]);
    await tick();
    finish(false);
    db.logSet.mockImplementation(async (...args) => {
      if (args[5] === 1) throw Object.assign(new Error('denied'), { status: 403 });
      return { id: 1 };
    });

    navigator.onLine = true;
    getWriteLanes().flush();
    await tick(500);

    expect(db.logSet).toHaveBeenCalledTimes(2);
    expect(db.markWorkoutComplete).not.toHaveBeenCalled();
  });

  it('does not record a part workout from a week it has not read', async () => {
    await tick();

    await finish(false);

    expect(db.markWorkoutComplete).not.toHaveBeenCalled();
    expect(value().completedWorkouts['u1-2-Monday']).toBeUndefined();
  });
});

describe('a week read later carries its own starting point', () => {
  const at = { kind: 'set', userId: 'u1', gymId: 'g1', day: 'Monday', exerciseIndex: 0, setIndex: 1, exerciseName: 'Bench' };
  const row = (week, weight) => ({ ...saved, week_number: week, actual_weight: weight });
  const shown = (week) => value().exerciseLog[`u1-${week}-Monday-0-1`];
  const show = (week) => {
    program.currentWeek = week;
    view.rerender();
  };

  async function openInWeek(week) {
    view.unmount();
    reads = [];
    program.currentWeek = week;
    const bundle = { kind: 'ready', exerciseLog: {}, completedWorkouts: {}, missedWorkouts: {}, logFromWeek: week, loadMark: getWriteLanes().checkpoint() };
    view = renderHook(() => WorkoutLogProvider({ currentUser: 'u1', bundle, children: null }));
    await tick();
  }
  afterEach(() => { program.currentWeek = 2; });

  /** An un-log of an older week that syncs after the page loaded. */
  async function syncUnlog(week) {
    getWriteLanes().press([{ ...at, week, entry: { completed: false, actualWeight: 185 }, was: true }]);
    await tick(200);
    expect(db.logSet).toHaveBeenCalled();
  }

  it('shows what another device logged since, not the older confirmation', async () => {
    await openInWeek(3);
    await syncUnlog(1);
    show(1);
    await tick();

    reads[0]([row(1, 225)]);
    await tick();

    expect(shown(1)).toMatchObject({ completed: true, actualWeight: 225 });
  });

  it.each([['older read first', [1, 0]], ['newer read first', [0, 1]]])('does so with two reads under way, %s', async (_label, order) => {
    await openInWeek(3);
    await syncUnlog(2);
    show(2);
    await tick();
    await syncUnlog(1);
    show(1);
    await tick();
    expect(reads).toHaveLength(2);
    const answers = [[row(2, 225)], [row(1, 215), row(2, 225)]];

    for (const i of order) reads[i](answers[i]);
    await tick();

    expect(shown(2)).toMatchObject({ completed: true, actualWeight: 225 });
    // Week 1 came from the read that began after its own un-log was confirmed.
    expect(shown(1)).toMatchObject({ completed: true, actualWeight: 215 });
  });
});

describe('finishing when the sets could not be read and there is no signal', () => {
  it('finishes a day whose every set was ticked here, and sends it later', async () => {
    await tick();
    reads[0](null);
    await tick();
    navigator.onLine = false;
    for (const slot of [0, 1, 2]) value().logSet(0, slot, { actualWeight: 200, prescribedWeight: 185 });

    const finished = finish();
    // No Web Locks here, so the lease settles on a timer.
    await tick(200);
    await expect(finished).resolves.toBe(true);
    expect(value().completedWorkouts['u1-2-Monday']).toMatchObject({ type: 'full', loggedSets: 3 });

    navigator.onLine = true;
    getWriteLanes().flush();
    await tick(500);
    expect(db.logSet.mock.calls.map((call) => call[7].actualWeight)).toEqual([200, 200, 200]);
    expect(db.markWorkoutComplete).toHaveBeenCalledTimes(1);
  });
});
