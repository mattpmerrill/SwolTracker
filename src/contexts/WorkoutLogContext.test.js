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
  reads = [];
  db.getWorkoutLogsInWeekRange.mockImplementation(() => new Promise((answer) => { reads.push(answer); }));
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
    expect(toast.info).toHaveBeenCalledWith('Still loading that week. Try again in a moment.');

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

    expect(toast.info).toHaveBeenCalledWith('Could not load that week yet. Trying again now.');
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
