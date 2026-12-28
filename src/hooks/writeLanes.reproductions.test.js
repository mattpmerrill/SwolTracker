// The review's reproductions of lost and overwritten sets, run through the real hooks. Each tab is a
// fresh copy of the modules over one shared storage and server, so nothing is shared by accident.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// One harness for every copy of the modules: resetModules would otherwise hand each tab's hooks a
// React that renderHook does not drive.
const shared = vi.hoisted(() => ({}));
vi.mock('react', () => shared.react);
vi.mock('../lib/supabase', () => ({ db: {} }));

import {
  DAYS, GYM, PLANNED, PROGRAM, USER, WEEK,
  createLocks, createServer, createStorage, screenOf, tapData,
} from '../test/writeWorld.js';
import { fakeReact, renderHook } from '../test/hookHarness.js';

shared.react = fakeReact;
const [MON, TUE] = DAYS;
const LEGACY_KEY = 'swoltracker-offline-queue';
const SAVED_ON_PHONE = 'Saved on this phone. Will sync when you have signal.';
let server;
let storage;
let locks;
let nav;
let tabs;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  server = createServer();
  storage = createStorage();
  locks = createLocks();
  tabs = [];
  nav = { onLine: true };
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
});

afterEach(() => {
  tabs.forEach((tab) => tab.close());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

/** Answers everything, the newest request first: the order that hurts. */
async function answerAll(how = () => 'ok') {
  await tick();
  for (let i = 0; server.pending.length && i < 100; i += 1) {
    const request = server.pending.at(-1);
    request.settle(how(request));
    await tick();
  }
}

async function openTab(day = MON) {
  const id = `tab-${tabs.length}`;
  vi.stubGlobal('navigator', {
    get onLine() { return nav.onLine; },
    locks: locks.forTab(id),
  });
  vi.resetModules();
  const { db } = await import('../lib/supabase');
  Object.assign(db, server.db);
  const { useWorkoutLogger } = await import('./useWorkoutLogger');
  const { useOfflineSync } = await import('./useOfflineSync');

  const notes = [];
  const toast = Object.fromEntries(['info', 'success', 'warning', 'error'].map((kind) => [kind, (text) => notes.push(`${kind}: ${text}`)]));
  const props = { currentUser: USER, currentWeek: WEEK, currentDay: day, gymId: GYM, workoutProgram: PROGRAM, toast, loadedAt: Date.now() };
  const snapshot = server.snapshot();
  const logger = renderHook((p) => useWorkoutLogger(p), props);
  logger.result.current.setExerciseLog(snapshot.exerciseLog);
  logger.result.current.setCompletedWorkouts(snapshot.completedWorkouts);
  logger.result.current.setMissedWorkouts(snapshot.missedWorkouts);
  const sync = renderHook(() => useOfflineSync({ toast }));

  const hook = () => logger.result.current;
  const tab = {
    hook,
    notes,
    sync: () => sync.result.current,
    screen: (d = day) => screenOf(hook(), d),
    log: (slot, weight) => hook().logSet(0, slot, tapData(weight)),
    finish: (fill = true) => hook().toggleWorkoutComplete(WEEK, day, fill),
    goTo: (d) => logger.rerender({ ...props, currentDay: d }),
    // A closed page drops its requests and the browser takes its locks back. Its timers die with it,
    // so a test that closes a tab does not move the clock past the send deadline.
    close() { logger.unmount(); sync.unmount(); locks.release(id); },
  };
  tabs.push(tab);
  await tick();
  return tab;
}

function goOnline(online) {
  nav.onLine = online;
  window.dispatchEvent(new Event(online ? 'online' : 'offline'));
}

const stillQueued = () => {
  const keys = [...storage.map.keys()].filter((k) => k.startsWith('swoltracker-outbox:'));
  const legacy = JSON.parse(storage.map.get(LEGACY_KEY) || '[]');
  return keys.length + legacy.length;
};

function expectAgreement(tab, day = MON) {
  expect(tab.screen(day)).toEqual(server.day(day));
  const { done, sets } = server.day(day);
  if (done === 'full') expect(sets).not.toContain(null);
}

describe('finding 1: a refused set never becomes a full workout', () => {
  async function finishEditFinish() {
    server.seed(MON, 0, PLANNED);
    server.seed(MON, 1, PLANNED);
    const tab = await openTab();
    tab.finish();
    tab.finish();
    tab.finish();
    return tab;
  }

  it('does not count the tick of a set the server then refuses', async () => {
    const tab = await finishEditFinish();

    await answerAll((request) => (request.name.startsWith(`set:${MON}:2`) ? 'refuse' : 'ok'));

    expect(server.day(MON).done).not.toBe('full');
    expectAgreement(tab);
    expect(stillQueued()).toBe(0);
  });

  it('sends the filled set before the finish when the tab is closed first', async () => {
    const tab = await finishEditFinish();
    tab.close();
    server.pending.splice(0);

    const reopened = await openTab();
    await answerAll();

    expect(server.day(MON)).toEqual({ sets: [PLANNED, PLANNED, PLANNED], done: 'full', skipped: false });
    expectAgreement(reopened);
  });

  it('records nothing as full when that set is refused after the tab was closed', async () => {
    const tab = await finishEditFinish();
    tab.close();
    server.pending.splice(0);

    const reopened = await openTab();
    await answerAll((request) => (request.name.startsWith(`set:${MON}:2`) ? 'refuse' : 'ok'));

    expect(server.day(MON).done).not.toBe('full');
    expectAgreement(reopened);
    expect(reopened.notes.filter((note) => note.startsWith('success'))).toEqual([]);
  });
});

describe('finding 2: a second tab', () => {
  it('does not send the Edit ahead of the finish the first tab is still sending', async () => {
    server.seed(MON, 0, PLANNED);
    const a = await openTab();
    a.finish();
    a.finish();
    await tick();
    const held = server.pending.splice(0);

    const b = await openTab();
    await answerAll();
    server.pending.push(...held);
    await answerAll();
    await tick(60_000);
    await answerAll();

    expect(server.day(MON).done).toBeNull();
    expectAgreement(a);
    expectAgreement(b);
    expect(stillQueued()).toBe(0);
  });
});

describe('finding 3: earlier direct writes keep their place', () => {
  it('an un-log that answers last does not undo the fill pressed after it', async () => {
    server.seed(MON, 0, PLANNED);
    server.seed(MON, 1, PLANNED);
    server.seed(MON, 2, PLANNED);
    const tab = await openTab();
    tab.log(2);
    tab.finish();
    tab.finish();

    await answerAll();

    expect(tab.screen().sets).toEqual([PLANNED, PLANNED, PLANNED]);
    expectAgreement(tab);
  });

  it('skip then undo, answered in reverse, leaves the day not skipped', async () => {
    const tab = await openTab();
    tab.hook().markWorkoutMissed(WEEK, MON, 'rest');
    tab.hook().clearWorkoutMissed(WEEK, MON);

    await answerAll();

    expect(server.day(MON).skipped).toBe(false);
    expectAgreement(tab);
  });
});

/** The queue as the live version stores it: one entry per key. */
function seedLegacyQueue(...writes) {
  storage.map.set(LEGACY_KEY, JSON.stringify(writes.map(({ type, payload }, i) => {
    const full = { userId: USER, gymId: GYM, week: WEEK, day: MON, ...payload };
    const key = type === 'logSet'
      ? `logSet:${USER}:${GYM}:${WEEK}:${full.day}:0:${full.setIndex}`
      : `complete:${USER}:${GYM}:${WEEK}:${full.day}`;
    return { type, payload: full, key, id: key, createdAt: Date.now() - 1000 + i, token: `old-${i}` };
  })));
}
const legacySet = (setIndex, weight) => ({
  type: 'logSet',
  payload: {
    exerciseIndex: 0, setIndex, exerciseName: 'Bench',
    entry: { completed: true, actualWeight: weight, prescribedWeight: PLANNED, actualReps: 5, prescribedReps: 5 },
  },
});

describe('finding 4: the screen follows the queue and the replay', () => {
  it('shows a set queued by the live version, and "fill the rest" leaves its weight alone', async () => {
    seedLegacyQueue(legacySet(0, 215));
    const tab = await openTab();
    await answerAll();

    expect(tab.screen().sets[0]).toBe(215);
    tab.finish();
    await answerAll();

    expect(server.day(MON)).toEqual({ sets: [215, PLANNED, PLANNED], done: 'full', skipped: false });
    expectAgreement(tab);
  });

  it('shows queued sets over the server data after a reload with no signal', async () => {
    nav.onLine = false;
    seedLegacyQueue(legacySet(0, 215));
    const tab = await openTab();

    expect(tab.screen().sets[0]).toBe(215);
    tab.finish();
    goOnline(true);
    await answerAll();

    expect(server.day(MON).sets[0]).toBe(215);
    expectAgreement(tab);
  });

  it('replays a finish queued by the live version, filled sets first', async () => {
    seedLegacyQueue({
      type: 'markComplete',
      payload: {
        missingSetLogs: [0, 1, 2].map((setIndex) => ({ exerciseIndex: 0, setIndex, exerciseName: 'Bench', logData: legacySet(setIndex, PLANNED).payload.entry })),
        completionType: 'full', loggedSets: 0, plannedSets: 3, clearMissed: false,
      },
    });
    const tab = await openTab();
    expect(tab.screen()).toMatchObject({ sets: [PLANNED, PLANNED, PLANNED], done: 'full' });

    await answerAll();

    expect(server.day(MON)).toEqual({ sets: [PLANNED, PLANNED, PLANNED], done: 'full', skipped: false });
    expectAgreement(tab);
    expect(stillQueued()).toBe(0);
  });

  it('un-ticks a refused filled set and reports no success', async () => {
    server.seed(MON, 0, PLANNED);
    const tab = await openTab();
    goOnline(false);
    tab.finish();
    tab.finish();

    goOnline(true);
    await answerAll((request) => (request.name.startsWith(`set:${MON}:2`) ? 'refuse' : 'ok'));

    expect(tab.screen().sets[2]).toBeNull();
    expectAgreement(tab);
    expect(tab.notes.filter((note) => note.startsWith('success'))).toEqual([]);
    expect(tab.notes.some((note) => note.startsWith('warning') || note.startsWith('error'))).toBe(true);
  });
});

describe('finding 5: storage that cannot be written', () => {
  it('keeps the Edit and sends it, without saying it is saved on the phone', async () => {
    const tab = await openTab();
    storage.mode = 'full';
    tab.finish();
    tab.finish();
    await tick();
    await answerAll((request) => (request.name.startsWith('reopen') ? 'lost' : 'ok'));
    expect(tab.notes).not.toContain(`info: ${SAVED_ON_PHONE}`);

    goOnline(false);
    goOnline(true);
    await tick(60_000);
    await answerAll();

    expect(server.day(MON).done).toBeNull();
    expectAgreement(tab);
  });
});

describe('finding 7: one stalled day', () => {
  it('does not hold up another day', async () => {
    const tab = await openTab();
    tab.finish();
    await tick();
    const monday = server.pending.length;

    tab.goTo(TUE);
    goOnline(false);
    tab.log(0, 215);
    goOnline(true);
    await tick(5000);

    expect(server.pending.slice(monday).map((request) => request.name)).toEqual([`set:${TUE}:0@215`]);
    server.pending.at(-1).settle();
    await tick();
    expect(server.day(TUE).sets[0]).toBe(215);
  });
});
