// Finish and Edit pressed faster than the network answers. The server is a small model that applies
// a request when it answers, and the test chooses the order of the answers.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '../test/hookHarness.js';

vi.mock('react', async () => (await import('../test/hookHarness.js')).fakeReact);
vi.mock('../lib/supabase', () => ({ db: {} }));

import { db } from '../lib/supabase';
import { createWriteLanes } from '../lib/writeLanes';
import { executeQueuedWrite } from '../lib/offlineWrites';
import {
  GYM, PLANNED, PROGRAM, USER, WEEK, createLocks, createServer, createStorage, screenOf, tapData,
} from '../test/writeWorld.js';
import { useWorkoutLogger } from './useWorkoutLogger';

const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() };
const DONE = [PLANNED, PLANNED, PLANNED];
let server;
let lanes;
let nav;

const tick = () => new Promise((resolve) => { setTimeout(resolve, 0); });
const names = () => server.history.map((name) => name.split(':')[0]);

/** Answers until nothing is in flight, newest first; `how` picks each request's fate. */
async function answerAll(how = () => 'ok') {
  await tick();
  for (let i = 0; server.pending.length && i < 50; i += 1) {
    const request = server.pending.at(-1);
    request.settle(how(request.name));
    await tick();
  }
}
const lost = () => answerAll(() => 'lost');

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  server = createServer();
  Object.assign(db, server.db);
  nav = { onLine: true };
  vi.stubGlobal('navigator', nav);
  const storage = createStorage();
  const locks = createLocks().forTab('a');
  lanes = createWriteLanes({ storage: () => storage, locks: () => locks, send: executeQueuedWrite });
});

afterEach(async () => {
  await answerAll();
  vi.unstubAllGlobals();
});

function mount() {
  const view = renderHook(() => useWorkoutLogger({
    currentUser: USER, currentWeek: WEEK, currentDay: 'Monday', gymId: GYM, workoutProgram: PROGRAM, toast, lanes,
  }));
  const hook = () => view.result.current;
  return {
    hook,
    press: (fill = true) => hook().toggleWorkoutComplete(WEEK, 'Monday', fill),
    screen: () => screenOf(hook(), 'Monday'),
  };
}
const agrees = (page) => expect(page.screen()).toEqual(server.day('Monday'));

describe('Edit pressed while a finish is still saving', () => {
  it('reaches the server after the finish, so both end with the day open', async () => {
    const page = mount();
    const finishing = page.press();
    page.press();
    expect(page.screen().done).toBeNull();

    await answerAll();

    expect(await finishing).toBe(false);
    expect(names()).toEqual(['set', 'set', 'set', 'full', 'reopen']);
    expect(page.screen()).toEqual({ sets: DONE, done: null, skipped: false });
    agrees(page);
    expect(lanes.status(USER).total).toBe(0);
  });

  it('lets the last of three presses win, and only that one says finished', async () => {
    const page = mount();
    const first = page.press();
    page.press();
    const last = page.press();

    await answerAll();

    expect(await first).toBe(false);
    expect(await last).toBe(true);
    expect(page.screen().done).toBe('full');
    expect(names().filter((name) => name === 'set')).toHaveLength(3);
    agrees(page);
  });

  it('holds back a set un-ticked after the Edit until the finish has written it', async () => {
    const page = mount();
    page.press();
    page.press();
    page.hook().logSet(0, 0, tapData());

    await answerAll();

    expect(page.screen().sets).toEqual([null, PLANNED, PLANNED]);
    agrees(page);
  });

  it('ends open, with every set, when Finish and Edit both met a lost network', async () => {
    const page = mount();
    page.press();
    page.press();
    await lost();

    lanes.flush();
    await answerAll();

    expect(server.day('Monday')).toEqual({ sets: DONE, done: null, skipped: false });
    agrees(page);
  });

  it('does the same when the phone went offline before the Edit', async () => {
    const page = mount();
    page.press();
    nav.onLine = false;
    page.press();
    await lost();

    nav.onLine = true;
    lanes.flush();
    await answerAll();

    expect(server.day('Monday')).toEqual({ sets: DONE, done: null, skipped: false });
    agrees(page);
  });

  it('keeps the day open when a filled set is refused, and un-ticks only that one', async () => {
    const page = mount();
    const finishing = page.press();

    await answerAll((name) => (name.startsWith('set:Monday:1') ? 'refuse' : 'ok'));

    expect(await finishing).toBe(false);
    expect(page.screen()).toEqual({ sets: [PLANNED, null, PLANNED], done: null, skipped: false });
    expect(names()).not.toContain('full');
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith('Could not save some sets. Check them and try again.');
    agrees(page);
  });

  it('goes back to complete when the Edit is refused after the finish was saved', async () => {
    const page = mount();
    page.press();
    page.press();

    await answerAll((name) => (name.startsWith('reopen') ? 'refuse' : 'ok'));

    expect(page.screen().done).toBe('full');
    expect(toast.error).toHaveBeenCalledWith('Could not update workout completion. Try again.');
    agrees(page);
  });

  it('stays open when the finish and then the Edit are both refused', async () => {
    const page = mount();
    page.press();
    page.press();

    await answerAll((name) => (/^(full|reopen)/.test(name) ? 'refuse' : 'ok'));

    expect(page.screen().done).toBeNull();
    agrees(page);
  });
});

describe('Finish then Edit with no signal', () => {
  it('sends the filled sets, and keeps them through a second finish and a later un-tick', async () => {
    const page = mount();
    nav.onLine = false;
    await page.press();
    await page.press();
    await page.hook().logSet(0, 1, tapData());
    await page.press();
    await page.press();

    nav.onLine = true;
    lanes.flush();
    await answerAll();

    expect(server.day('Monday')).toEqual({ sets: DONE, done: null, skipped: false });
    agrees(page);
  });
});
