// The review's reproductions of lost and overwritten sets, run through the real hooks. Each tab is a
// fresh copy of the modules over one shared storage and server, so nothing is shared by accident.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// One harness for every copy of the modules: resetModules would otherwise hand each tab's hooks a
// React that renderHook does not drive.
const shared = vi.hoisted(() => ({}));
vi.mock('react', () => shared.react);
vi.mock('../lib/supabase', () => ({ db: {} }));
vi.mock('../contexts/ProgramContext', () => ({ useProgram: () => shared.tab.program }));
vi.mock('../components/Toast', () => ({ useToast: () => shared.tab.toast }));

import {
  DAYS, GYM, PLANNED, PROGRAM, USER, WEEK,
  createLocks, createServer, createStorage, screenOf, tapData,
} from '../test/writeWorld.js';
import { fakeReact, renderHook } from '../test/hookHarness.js';

shared.react = { ...fakeReact, createContext: () => ({ Provider: 'provider' }), useContext: () => null };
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

/** Lets the retry timers run, answering as they send. */
async function retries(how, seconds = 60) {
  for (let passed = 0; passed < seconds; passed += 4) {
    await tick(4000);
    await answerAll(how);
  }
}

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
  const { WorkoutLogProvider } = await import('../contexts/WorkoutLogContext');
  const { useOfflineSync } = await import('./useOfflineSync');
  const { getWriteLanes } = await import('../lib/writeLanes');

  const notes = [];
  const toast = Object.fromEntries(['info', 'success', 'warning', 'error'].map((kind) => [kind, (text) => notes.push(`${kind}: ${text}`)]));
  const self = { toast, program: { currentWeek: WEEK, currentDay: day, gymId: GYM, workoutProgram: PROGRAM } };
  const bundle = { kind: 'ready', ...server.snapshot(), loadMark: getWriteLanes().checkpoint(), logFromWeek: 1 };
  shared.tab = self;
  const view = renderHook(() => {
    shared.tab = self;
    return WorkoutLogProvider({ currentUser: USER, bundle, children: null });
  });
  const sync = renderHook(() => useOfflineSync({ toast }));

  const hook = () => view.result.current.props.value;
  const tab = {
    hook,
    notes,
    sync: () => sync.result.current,
    screen: (d = day) => screenOf(hook(), d),
    log: (slot, weight) => hook().logSet(0, slot, tapData(weight)),
    finish: (fill = true) => hook().toggleWorkoutComplete(WEEK, day, fill),
    goTo: (d) => {
      self.program = { ...self.program, currentDay: d };
      shared.tab = self;
      view.rerender();
    },
    /** What `useOfflineSync` was told last. */
    say: () => sync.result.current,
    // A closed page drops its requests and the browser takes its locks back. Its timers die with it,
    // so a test that closes a tab does not move the clock past the send deadline.
    close() { view.unmount(); sync.unmount(); locks.release(id); },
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

describe('round 2, finding 1: the device clock is not trusted', () => {
  it('keeps a confirmed set when the clock steps back past the load, and fill leaves it alone', async () => {
    const tab = await openTab();
    vi.setSystemTime(Date.now() - 60_000);
    tab.log(0, 225);
    await answerAll();

    expect(tab.screen().sets[0]).toBe(225);
    tab.finish();
    await answerAll();

    expect(server.day(MON).sets[0]).toBe(225);
    expectAgreement(tab);
  });

  it('shows the newest weight after a clock that was ahead is corrected', async () => {
    const right = Date.now();
    vi.setSystemTime(right + 3_600_000);
    const first = await openTab();
    first.log(0, 200);
    await answerAll();
    first.close();
    vi.setSystemTime(right);

    const tab = await openTab();
    tab.hook().logSet(0, 0, { ...tapData(225), completed: true });
    await answerAll();

    expect(tab.screen().sets[0]).toBe(225);
    expectAgreement(tab);
  });

  it('takes a write confirmed in the same millisecond as the load to be already in the data', async () => {
    const first = await openTab();
    first.log(0, 200);
    await answerAll();
    // Changed afterwards by someone else (the lifter's agent), then the page is loaded again.
    server.seed(MON, 0, 205);

    const tab = await openTab();

    expect(tab.screen().sets[0]).toBe(205);
  });
});

describe('round 2, finding 3: a hung tab holds a day', () => {
  const hang = () => locks.forTab('hung').request(`swoltracker:lane:${USER}:${GYM}:${WEEK}:${MON}`, {}, () => new Promise(() => {}));

  it('says the set is not sent yet, and sends it by itself once the day is free', async () => {
    hang();
    const tab = await openTab();
    tab.log(0, 225);
    await tick(10_000);

    expect(server.pending).toEqual([]);
    expect(tab.sync().pending).toBe(1);
    expect(tab.sync().busy).toBe(true);
    expect(tab.notes.filter((note) => note.startsWith('warning') && /not sent/i.test(note))).toHaveLength(1);
    expect(tab.notes).not.toContain(`info: ${SAVED_ON_PHONE}`);

    locks.release('hung');
    await tick(2000);
    await answerAll();

    expect(server.day(MON).sets[0]).toBe(225);
    expect(tab.sync().pending).toBe(0);
    expect(tab.sync().busy).toBe(false);
    expectAgreement(tab);
  });

  it('says nothing about another tab that is only a moment slow', async () => {
    hang();
    const tab = await openTab();
    tab.log(0, 225);
    await tick(2000);
    locks.release('hung');
    await tick(2000);
    await answerAll();

    expect(tab.notes).toEqual([]);
    expect(server.day(MON).sets[0]).toBe(225);
  });
});

describe('storage that fills between the press and a failed send', () => {
  it('still has on the phone whatever it says is saved on the phone', async () => {
    [0, 1, 2].forEach((slot) => server.seed(MON, slot, PLANNED));
    const tab = await openTab();
    tab.finish();
    storage.mode = 'full';
    await answerAll(() => 'lost');

    expect(tab.notes).toContain(`info: ${SAVED_ON_PHONE}`);
    expect(stillQueued()).toBe(1);
  });
});

describe('a press means what the screen showed, even before it has heard of another tab', () => {
  it('Edit on a day another tab already reopened does not finish and fill it', async () => {
    server.seed(MON, 0, PLANNED);
    const a = await openTab();
    a.finish();
    await answerAll();
    server.rows.delete(`${MON}|2`);
    const b = await openTab();
    expect(b.screen().done).toBe('full');
    a.finish();
    await answerAll();

    await expect(Promise.race([b.finish(), tick(100).then(() => 'pending')])).resolves.not.toBe(true);
    await answerAll();

    expect(server.day(MON).done).toBeNull();
    expect(server.history.at(-1)).toBe(`reopen:${MON}`);
  });

  it('a tap that logs a set on screen never un-logs one another tab just logged', async () => {
    const b = await openTab();
    const a = await openTab();
    a.log(0, 215);
    await answerAll();

    b.log(0, 225);
    await answerAll();

    expect(server.day(MON).sets[0]).toBe(225);
  });
});

/** A tab of the live version on the same storage: its real code, kept in src/test/liveVersion. */
async function openOldTab(day = MON) {
  vi.stubGlobal('navigator', { get onLine() { return nav.onLine; } });
  vi.resetModules();
  const { db } = await import('../lib/supabase');
  Object.assign(db, server.db);
  const { useWorkoutLogger } = await import('../test/liveVersion/useWorkoutLogger.js');
  const { useOfflineSync } = await import('../test/liveVersion/useOfflineSync.js');
  const toast = { info() {}, success() {}, warning() {}, error() {} };
  const snapshot = server.snapshot();
  const logger = renderHook((p) => useWorkoutLogger(p), { currentUser: USER, currentWeek: WEEK, currentDay: day, gymId: GYM, workoutProgram: PROGRAM, toast });
  logger.result.current.setExerciseLog(snapshot.exerciseLog);
  logger.result.current.setCompletedWorkouts(snapshot.completedWorkouts);
  const sync = renderHook(() => useOfflineSync({ toast }));
  const hook = () => logger.result.current;
  const tab = {
    log: (slot, weight) => hook().logSet(0, slot, tapData(weight)),
    finish: (fill = true) => hook().toggleWorkoutComplete(WEEK, day, fill),
    close() { logger.unmount(); sync.unmount(); },
  };
  tabs.push(tab);
  await tick();
  return tab;
}

const liveQueue = () => JSON.parse(storage.map.get(LEGACY_KEY) || '[]');

describe('round 3, finding 1: a tab of the live version is still open', () => {
  it('keeps the correction made there after a new tab has seen its queue and closed', async () => {
    const old = await openOldTab();
    goOnline(false);
    old.log(0, 200);
    const fresh = await openTab();
    expect(fresh.screen().sets[0]).toBe(200);
    fresh.close();

    goOnline(true);
    await answerAll();
    old.log(0, 200);
    await answerAll();
    old.log(0, 225);
    await answerAll();

    const reopened = await openTab();
    await answerAll();
    expect(server.day(MON).sets[0]).toBe(225);
    expect(reopened.screen().sets[0]).toBe(225);
  });

  it('keeps a set that both sent and the live version settled first', async () => {
    const old = await openOldTab();
    goOnline(false);
    old.log(0, 205);
    const tab = await openTab();
    goOnline(true);
    await tick();
    const sends = server.pending.filter((r) => r.name === 'set:Monday:0@205');
    expect(sends).toHaveLength(2);

    // The older tab's reply lands first, and it takes the entry off.
    sends[0].settle('ok');
    await tick();
    expect(liveQueue()).toEqual([]);
    await answerAll();

    expect(tab.screen().sets[0]).toBe(205);
    tab.finish();
    await answerAll();
    expect(server.day(MON).sets).toEqual([205, PLANNED, PLANNED]);
  });

  it('does not erase an Edit queued there while the new tab is sending the finish', async () => {
    const old = await openOldTab();
    goOnline(false);
    old.finish();
    nav.onLine = true;
    await openTab();
    old.finish();

    await answerAll();

    expect(server.day(MON).done).toBeNull();
    expect(liveQueue()).toEqual([]);
  });

  it.each([0, 1, 2, 3, 4, 5, 6, 7])('loses nothing when killed after %i writes while taking the queue over', async (writes) => {
    const old = await openOldTab();
    goOnline(false);
    old.log(0, 205);
    old.log(1, 210);
    old.finish();
    old.close();
    const { setItem, removeItem } = storage;
    let left = writes;
    const dying = (write) => (...args) => {
      if (left <= 0) throw new Error('killed');
      left -= 1;
      write(...args);
    };
    storage.setItem = dying(setItem);
    storage.removeItem = dying(removeItem);
    const killed = await openTab();
    killed.close();
    Object.assign(storage, { setItem, removeItem });
    server.pending.splice(0);

    goOnline(true);
    await openTab();
    await answerAll();

    expect(server.day(MON)).toMatchObject({ sets: [205, 210, PLANNED], done: 'full' });
  });
});

describe('round 3, finding 3: storage cleared while a write is on the way', () => {
  it('still counts the answer, and fill leaves the set alone', async () => {
    const tab = await openTab();
    tab.log(0, 225);
    await tick();
    storage.clear();

    await answerAll();

    expect(tab.screen().sets[0]).toBe(225);
    tab.finish();
    await answerAll();
    expect(server.day(MON).sets).toEqual([225, PLANNED, PLANNED]);
  });

  it('does not fill while it is on the way and nothing has been read since', async () => {
    const tab = await openTab();
    tab.log(0, 225);
    await tick();
    storage.clear();

    expect(await tab.finish()).toBe(false);
    await answerAll();

    expect(server.day(MON)).toMatchObject({ sets: [225, null, null], done: null });
    expect(tab.screen().sets[0]).toBe(225);
  });

  it('stores what is pressed next, so a reload keeps it', async () => {
    const tab = await openTab();
    goOnline(false);
    nav.onLine = true;
    tab.log(0, 225);
    await tick();
    storage.clear();
    goOnline(false);
    tab.log(1, 230);
    tab.close();
    server.pending.splice(0);

    goOnline(true);
    await openTab();
    await answerAll();

    expect(server.day(MON).sets[1]).toBe(230);
  });

  it('does the same for a write the live version had queued', async () => {
    const old = await openOldTab();
    goOnline(false);
    old.log(0, 225);
    await tick();
    old.close();
    nav.onLine = true;
    const tab = await openTab();
    expect(tab.screen().sets[0]).toBe(225);
    storage.clear();

    await answerAll(() => 'lostAfter');
    expect(tab.screen().sets[0]).toBe(225);
    await tick(60_000);
    await answerAll();
    tab.finish();
    await answerAll();

    expect(server.day(MON).sets).toEqual([225, PLANNED, PLANNED]);
  });

  it('reads again when the reply is lost, in case it landed after the read', async () => {
    const tab = await openTab();
    tab.log(0, 225);
    await tick();
    storage.clear();
    await tick();
    const sends = server.history.length;

    await answerAll(() => 'lostAfter');
    await retries();
    tab.finish();
    await answerAll();

    expect(server.history.filter((name) => name.includes('@225'))).toHaveLength(sends + 1);
    expect(server.day(MON).sets).toEqual([225, PLANNED, PLANNED]);
  });
});

describe('round 4: storage wiped under an open page', () => {
  /** A queue the live version left behind, opened by this one with its first request still out. */
  async function replaying(press) {
    const old = await openOldTab();
    goOnline(false);
    press(old);
    await tick();
    old.close();
    nav.onLine = true;
    const tab = await openTab();
    await tick();
    return tab;
  }

  it('does not bring back a queued write the server then refuses', async () => {
    const tab = await replaying((old) => old.log(0, 200));
    storage.clear();
    await answerAll(() => 'refuse');
    tab.log(0, 225);
    await answerAll();
    tab.close();

    await openTab();
    await answerAll();

    expect(server.day(MON).sets[0]).toBe(225);
  });

  it('does not let a tab that slept through a correction fill over it', async () => {
    const asleep = await openTab();
    goOnline(false);
    asleep.log(0, 200);
    await tick();
    nav.onLine = true;
    const other = await openTab();
    await answerAll();
    other.log(0, 200);
    await answerAll();
    other.log(0, 225);
    await answerAll();
    other.close();
    storage.clear();

    asleep.finish();
    await answerAll();
    await tick(2000);
    asleep.finish();
    await answerAll();

    expect(server.day(MON).sets[0]).toBe(225);
  });

  it('resends nothing it cannot account for', async () => {
    const tab = await openTab();
    goOnline(false);
    tab.log(0, 200);
    await tick();
    storage.clear();
    server.device(WEEK, MON, 0, true, 225, 5);

    goOnline(true);
    await answerAll();

    expect(server.day(MON).sets[0]).toBe(225);
    expect(tab.screen().sets[0]).toBe(225);
    expect(tab.notes.filter((note) => note.includes('may have been lost'))).toHaveLength(1);
  });

  it('says nothing about lost changes when nothing was waiting', async () => {
    const tab = await openTab();
    tab.log(0, 225);
    await answerAll();
    storage.clear();

    goOnline(true);
    await answerAll();

    expect(tab.notes.filter((note) => note.includes('lost'))).toEqual([]);
  });

  it('does not fill while its own request from before the wipe is still out', async () => {
    const tab = await openTab();
    tab.log(0, 215);
    await tick();
    storage.clear();
    await tick(2000);

    expect(await tab.finish()).toBe(false);
    await answerAll();

    expect(server.day(MON).sets).toEqual([215, null, null]);
  });

  /** The tab notices the wipe and reads again while its own request is still out. */
  async function wipedAndReadWithOneOut() {
    const tab = await openTab();
    tab.log(0, 215);
    await tick();
    storage.clear();
    tab.sync().flush();
    await tick(2000);
    return tab;
  }

  it('does not trust a read made while a request from before the wipe was still out', async () => {
    const tab = await wipedAndReadWithOneOut();

    expect(await tab.finish()).toBe(false);
    await answerAll();

    expect(server.day(MON).sets).toEqual([215, null, null]);
  });

  it('reads once more when that request ends without an answer, as it may have landed', async () => {
    const tab = await wipedAndReadWithOneOut();

    await answerAll(() => 'lostAfter');
    await retries();
    tab.finish();
    await answerAll();

    expect(server.day(MON).sets).toEqual([215, PLANNED, PLANNED]);
  });

  it('keeps a week unread while its finished and skipped days cannot be read', async () => {
    const tab = await openTab();
    server.db.getDayStates = async () => null;
    Object.assign((await import('../lib/supabase')).db, server.db);
    storage.clear();
    tab.sync().flush();
    await tick();

    expect(await tab.finish()).toBe(false);
    await answerAll();

    expect(server.day(MON).done).toBeNull();
  });

  it('drops a finish held in memory when the sets it counted were wiped', async () => {
    const tab = await openTab();
    goOnline(false);
    tab.log(0, 200);
    tab.log(1, 205);
    tab.log(2, 210);
    await tick();
    const real = storage.setItem;
    storage.setItem = () => { throw new Error('QuotaExceededError'); };
    tab.finish();
    await tick();
    storage.setItem = real;
    storage.clear();

    goOnline(true);
    await answerAll();

    expect(server.day(MON)).toMatchObject({ sets: [null, null, null], done: null });
  });

  it('reads finished and skipped days again', async () => {
    const tab = await openTab();
    tab.hook().markWorkoutMissed(WEEK, MON, 'rest');
    await answerAll();
    server.completions.set(TUE, { type: 'partial', logged: 1 });
    server.skips.clear();
    storage.clear();

    goOnline(true);
    await answerAll();

    expect(tab.screen().skipped).toBe(false);
    expect(tab.screen(TUE).done).toBe('partial');
  });

  it('counts the sets on screen only once the server has been read again', async () => {
    server.seed(MON, 0, 225);
    const tab = await openTab();
    server.device(WEEK, MON, 0, false, 225, 5);
    nav.onLine = false;
    const read = server.db.getWorkoutLogsInWeekRange;
    server.db.getWorkoutLogsInWeekRange = async () => null;
    Object.assign((await import('../lib/supabase')).db, server.db);
    storage.clear();
    await tick();

    expect(await tab.finish(false)).toBe(false);
    expect(tab.screen().sets[0]).toBe(null);
    server.db.getWorkoutLogsInWeekRange = read;
  });

  it('keeps a write only in memory when the marker cannot be stored', async () => {
    const real = storage.setItem;
    storage.setItem = (key, value) => {
      if (key === 'swoltracker-mark') throw new Error('QuotaExceededError');
      real(key, value);
    };
    const tab = await openTab();
    goOnline(false);
    tab.log(0, 200);
    await tick();

    expect(tab.notes.at(-1)).toBe('warning: Not saved yet. Keep this page open until it syncs.');
    expect([...storage.map.keys()].filter((key) => key.startsWith('swoltracker-outbox:'))).toEqual([]);
    goOnline(true);
    await answerAll();
    expect(server.day(MON).sets[0]).toBe(200);
  });

  it('makes other tabs read again when an answer cannot be recorded', async () => {
    const real = storage.setItem;
    const asleep = await openTab();
    goOnline(false);
    asleep.log(0, 200);
    await tick();
    nav.onLine = true;
    storage.setItem = (key, value) => {
      if (key.startsWith('swoltracker-done:')) throw new Error('QuotaExceededError');
      real(key, value);
    };
    const other = await openTab();
    await answerAll();
    other.log(0, 200);
    await answerAll();
    other.log(0, 225);
    await answerAll();

    asleep.finish();
    await answerAll();
    await tick(2000);
    asleep.finish();
    await answerAll();

    expect(server.history.filter((name) => name === `set:${MON}:0@200`)).toHaveLength(1);
    expect(server.day(MON).sets[0]).toBe(225);
  });

  it('keeps the corrected count of a partial finish', async () => {
    const tab = await openTab();
    goOnline(false);
    tab.log(0, 200);
    tab.log(1, 205);
    tab.finish(false);
    await tick();
    goOnline(true);
    await tick();
    server.pending.find((r) => r.name.includes(':0@')).settle('refuse');
    server.pending.find((r) => r.name.includes(':1@')).settle('lostAfter');
    await tick();
    storage.clear();

    await retries();

    // Sent with the true count or not at all.
    expect(server.completions.get(MON)?.logged ?? 1).toBe(1);
  });

  it('sends each refused set of a queued finish once, whatever becomes of the finish', async () => {
    const asked = [];
    const tab = await replaying((old) => old.finish());
    await answerAll((request) => {
      asked.push(request.name);
      return request.name.includes(':2@') || asked.filter((name) => name === request.name).length > 1 ? 'ok' : 'refuse';
    });
    await retries((request) => { asked.push(request.name); return 'ok'; });

    expect(asked.filter((name) => name.startsWith('set:')).sort()).toEqual([0, 1, 2].map((slot) => `set:${MON}:${slot}@${PLANNED}`));
    expect(server.day(MON)).toMatchObject({ sets: [null, null, PLANNED], done: null });
    expect(tab.screen().sets).toEqual([null, null, PLANNED]);
  });
});

describe('round 4: the banner counts what is really waiting', () => {
  it('says sets only when every waiting thing is a logged set', async () => {
    const tab = await openTab();
    goOnline(false);
    tab.log(0, 225);
    await tick();
    expect(tab.say()).toMatchObject({ pending: 1, setsOnly: true });

    tab.finish();
    await tick();
    tab.finish();
    await tick();

    // Three sets, the finish and the edit.
    expect(tab.say()).toMatchObject({ pending: 5, setsOnly: false });
  });

  it('does not call an un-logged set a saved one', async () => {
    server.seed(MON, 0, 225);
    const tab = await openTab();
    goOnline(false);

    tab.log(0, 225);
    await tick();

    expect(tab.say()).toMatchObject({ pending: 1, setsOnly: false });
  });
});

describe('round 4: other numbers and claims', () => {
  it('counts only what is not saved when some of what waits is', async () => {
    const tab = await openTab();
    goOnline(false);
    tab.log(0, 225);
    await tick();
    const real = storage.setItem;
    storage.setItem = () => { throw new Error('QuotaExceededError'); };
    tab.log(1, 230);
    await tick();
    storage.setItem = real;

    expect(tab.say()).toMatchObject({ pending: 2, unsaved: 1 });
  });

  it('does not say changes were lost when only the record of an answer could not be kept', async () => {
    const asleep = await openTab();
    goOnline(false);
    asleep.log(0, 200);
    await tick();
    const other = await openTab();
    other.log(1, 205);
    await tick();
    const real = storage.setItem;
    // Full: nothing may grow.
    storage.setItem = (key, value) => {
      if (value.length > (storage.getItem(key)?.length ?? 0)) throw new Error('QuotaExceededError');
      real(key, value);
    };
    goOnline(true);
    await answerAll();
    storage.setItem = real;
    // Both look again, as a storage event would have them do.
    await asleep.sync().flush();
    await other.sync().flush();
    await tick();

    expect(asleep.notes.concat(other.notes).filter((note) => note.includes('lost'))).toEqual([]);
  });
});
