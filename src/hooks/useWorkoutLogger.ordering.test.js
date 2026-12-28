// Finish and Edit pressed faster than the network answers. The queue is the real one; the server is a
// small model that applies a request when it answers, and the test chooses the order of the answers.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
import { WRITE_TYPES, loadQueue, saveQueue } from '../lib/offlineQueue';
import { executeQueuedWrite } from '../lib/offlineWrites';
import { RepositoryWriteError } from '../lib/writeErrors';
import { getExerciseLogKey } from '../utils/workout';
import { useWorkoutLogger } from './useWorkoutLogger';

const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() };
const props = {
  currentUser: 'u1', currentWeek: 2, currentDay: 'Monday', gymId: 'g1', toast,
  workoutProgram: { 2: { Monday: { exercises: [{ name: 'Bench', sets: 2, reps: 5, weight_lbs: 185 }] } } },
};
const dayKey = 'u1-2-Monday';
const setKey = (set) => getExerciseLogKey('u1', 2, 'Monday', 0, set);
const tap = { exerciseName: 'Bench', prescribedWeight: 185, prescribedReps: 5, actualReps: 5 };
const networkError = () => new RepositoryWriteError('write', { kind: 'network', message: 'Load failed' });
const dbError = () => new RepositoryWriteError('write', { kind: 'db', message: 'denied', code: '42501' });

let server;
let waiting;
let nav;

function request(name, apply, answer = { id: 1 }) {
  return new Promise((resolve, reject) => {
    waiting.push({
      name,
      ack: () => { apply(); server.received.push(name); resolve(answer); },
      fail: (error) => reject(error),
    });
  });
}

const tick = () => new Promise((resolve) => { setTimeout(resolve, 0); });
/** Answers everything, the newest request first: the order that hurts. */
async function answerAll() {
  await tick();
  while (waiting.length) { waiting.pop().ack(); await tick(); }
}
/** Fails every request in flight with this error. */
async function failAll(error, names = null) {
  await tick();
  for (const call of waiting.splice(0)) {
    if (!names || names.includes(call.name)) call.fail(error);
    else waiting.push(call);
  }
  await tick();
}
/** What useOfflineSync does: send what is queued, oldest first. */
async function sync() {
  for (const item of loadQueue()) {
    const sent = executeQueuedWrite(item);
    await answerAll();
    await sent;
    saveQueue(loadQueue().filter((queued) => queued.token !== item.token));
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const store = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  });
  nav = { onLine: true };
  vi.stubGlobal('navigator', nav);
  server = { complete: null, sets: {}, received: [] };
  waiting = [];
  db.logSet.mockImplementation((...args) => request(`set${args[5]}`, () => { server.sets[args[5]] = args[7].completed !== false; }));
  db.markWorkoutComplete.mockImplementation((...args) => request('finish', () => { server.complete = args[4]; }));
  db.unmarkWorkoutComplete.mockImplementation(() => request('reopen', () => { server.complete = null; }, true));
  db.clearMissedDay.mockImplementation(() => request('unskip', () => {}, true));
});

afterEach(async () => {
  await answerAll();
  vi.unstubAllGlobals();
});

function mount() {
  const view = renderHook(() => useWorkoutLogger(props));
  const hook = () => view.result.current;
  return {
    hook,
    press: (fillMissing = true) => hook().toggleWorkoutComplete(2, 'Monday', fillMissing),
    screen: () => hook().completedWorkouts[dayKey]?.type ?? null,
    ticked: (set) => Boolean(hook().exerciseLog[setKey(set)]?.completed),
  };
}

describe('Edit pressed while a finish is still saving', () => {
  it('reaches the server after the finish, so both end with the day open', async () => {
    const page = mount();
    const finishing = page.press();
    const reopening = page.press();
    expect(page.screen()).toBeNull();

    await answerAll();

    expect(await finishing).toBe(false);
    await reopening;
    expect(server.complete).toBeNull();
    expect(page.screen()).toBeNull();
    expect(server.received).toEqual(['set1', 'set0', 'finish', 'reopen']);
    expect([page.ticked(0), page.ticked(1)]).toEqual([true, true]);
    expect(loadQueue()).toEqual([]);
  });

  it('keeps the waiting Edit on the phone, in case the app is closed', async () => {
    const page = mount();
    page.press();
    page.press();

    expect(loadQueue().map((write) => write.type)).toEqual([WRITE_TYPES.UNMARK_COMPLETE]);
  });

  it('lets the last of three presses win', async () => {
    const page = mount();
    const first = page.press();
    page.press();
    const last = page.press();

    await answerAll();

    expect(await first).toBe(false);
    expect(await last).toBe(true);
    expect(server.complete).toBe('full');
    expect(page.screen()).toBe('full');
    expect(server.received.filter((name) => name.startsWith('set'))).toHaveLength(2);
    expect(loadQueue()).toEqual([]);
  });

  it('holds back a set un-ticked after the Edit until the finish has written it', async () => {
    const page = mount();
    page.press();
    page.press();
    const untick = page.hook().logSet(0, 0, tap);
    expect(page.ticked(0)).toBe(false);

    await answerAll();
    await untick;

    expect(server.sets[0]).toBe(false);
    expect(server.sets[1]).toBe(true);
    expect(server.complete).toBeNull();
    expect(loadQueue()).toEqual([]);
  });

  it('does not let a finish that lost the network overtake the Edit', async () => {
    const page = mount();
    const finishing = page.press();
    page.press();

    await failAll(networkError());
    await answerAll();
    await sync();

    expect(await finishing).toBe(false);
    expect(server.complete).toBeNull();
    expect(server.sets).toEqual({ 0: true, 1: true });
    expect(page.screen()).toBeNull();
    expect(loadQueue()).toEqual([]);
  });

  it('saves every set and ends complete when Finish, Edit, Finish all meet a lost network', async () => {
    const page = mount();
    page.press();
    page.press();
    const last = page.press();

    await failAll(networkError());
    await answerAll();
    await sync();

    expect(await last).toBe(true);
    expect(server.complete).toBe('full');
    expect(server.sets).toEqual({ 0: true, 1: true });
    expect(loadQueue()).toEqual([]);
  });

  it('does the same when the phone went offline before the Edit', async () => {
    const page = mount();
    page.press();
    nav.onLine = false;
    await page.press();

    await failAll(networkError());
    nav.onLine = true;
    await sync();

    expect(server.complete).toBeNull();
    expect(server.sets).toEqual({ 0: true, 1: true });
  });

  it('keeps the day open when the finish is refused, and un-ticks only what was not saved', async () => {
    const page = mount();
    page.press();
    page.press();

    await tick();
    waiting.find((call) => call.name === 'set0').ack();
    await failAll(dbError(), ['set1']);
    await answerAll();

    expect(page.screen()).toBeNull();
    expect([page.ticked(0), page.ticked(1)]).toEqual([true, false]);
    expect(server.complete).toBeNull();
    expect(toast.error).toHaveBeenCalledWith('Could not save some sets. Check them and try again.');
  });

  it('goes back to complete when the Edit is refused after the finish was saved', async () => {
    const page = mount();
    page.press();
    page.press();

    await answerAllBut('reopen');
    await failAll(dbError());

    expect(server.complete).toBe('full');
    expect(page.screen()).toBe('full');
    expect(toast.error).toHaveBeenCalledWith('Could not update workout completion. Try again.');
    expect(loadQueue()).toEqual([]);
  });

  it('stays open when the finish and then the Edit are both refused', async () => {
    const page = mount();
    page.press();
    page.press();

    await answerAllBut('finish');
    await failAll(dbError());
    await failAll(dbError());

    expect(server.complete).toBeNull();
    expect(page.screen()).toBeNull();
  });
});

async function answerAllBut(name) {
  await tick();
  while (waiting.some((call) => call.name !== name)) {
    waiting.splice(waiting.findIndex((call) => call.name !== name), 1)[0].ack();
    await tick();
  }
}

describe('Finish then Edit with no signal', () => {
  it('still sends the sets the finish filled in', async () => {
    const page = mount();
    nav.onLine = false;
    await page.press();
    await page.press();

    nav.onLine = true;
    await sync();

    expect(server.sets).toEqual({ 0: true, 1: true });
    expect(server.complete).toBeNull();
  });

  it('keeps them through a second finish, and keeps a later un-tick', async () => {
    const page = mount();
    nav.onLine = false;
    await page.press();
    await page.press();
    await page.hook().logSet(0, 1, tap);
    await page.press();
    await page.press();

    nav.onLine = true;
    await sync();

    expect(server.sets).toEqual({ 0: true, 1: true });
    expect([page.ticked(0), page.ticked(1)]).toEqual([true, true]);
  });
});
