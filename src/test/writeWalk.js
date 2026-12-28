/**
 * A seeded random walk over the write lanes: a lifter pressing things, in one or two tabs, against a
 * server and a browser that misbehave. When everything has settled it checks that the screens match
 * the server, that no filled set replaced a real number, that no stored write vanished and that
 * nothing is still waiting. The caller provides the fake timers and the mocked `db`.
 */
import { renderHook } from './hookHarness.js';
import {
  DAYS, GYM, PLANNED, PROGRAM, USER, WEEK,
  createLocks, createServer, createStorage, screenOf, tapData,
} from './writeWorld.js';
import { useWorkoutLogger } from '../hooks/useWorkoutLogger';
import { useOfflineSync } from '../hooks/useOfflineSync';
import { createWriteLanes } from '../lib/writeLanes';
import { executeQueuedWrite } from '../lib/offlineWrites';
import { DONE_PREFIX, LEGACY_KEY, OUTBOX_PREFIX } from '../lib/offlineQueue';
import { db } from '../lib/supabase';

function createRandom(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const random = (n) => Math.floor(next() * n);
  random.chance = (p) => next() < p;
  random.pick = (list) => list[random(list.length)];
  return random;
}

const hash = (text) => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
};

/**
 * `world` switches on the things outside the guarantee, to measure them:
 * `lateRequests` a request given up on reaches the server afterwards;
 * `twoTabsWithoutStorage` a second tab while the browser refuses to store;
 * `randomRefusals` the server's answer to the same write differs between tries.
 */
export async function walk(seed, { steps = 14, tick, world = {} } = {}) {
  const random = createRandom(seed);
  const server = createServer();
  const locks = createLocks();
  const nav = window.nav;
  nav.onLine = true;
  Object.assign(db, server.db);

  const tabs = [];
  const listeners = new Set();
  const storage = createStorage((key) => queueMicrotask(() => listeners.forEach((tab) => tab.hear(key))));
  const shape = {
    webLocks: !random.chance(0.15),
    trouble: random.pick(['none', 'none', 'none', 'full', 'blocked']),
    refusalRate: random.chance(0.6) ? 0 : 0.15,
    faultRate: random.chance(0.3) ? 0 : 0.3,
  };
  if (shape.trouble === 'blocked') storage.mode = 'blocked';

  const events = [];
  const violations = [];
  const note = (event) => events.push(event);
  const violate = (kind, detail) => violations.push({ kind, detail });
  const storedOps = new Set();
  const refusedOps = new Set();
  const late = [];
  let clock = 0;
  let weight = 200;
  let tabNumber = 0;
  const now = () => { clock = Math.max(clock + 1, Date.now()); return clock; };

  const rawSet = storage.setItem;
  storage.setItem = (key, value) => {
    rawSet(key, value);
    if (key.startsWith(OUTBOX_PREFIX)) storedOps.add(key.slice(OUTBOX_PREFIX.length));
  };

  const refused = (name) => shape.refusalRate > 0 && (world.randomRefusals
    ? random.chance(shape.refusalRate)
    : hash(`${seed}:${name}`) < shape.refusalRate);

  server.onApply = ({ table, row, before, key }) => {
    if (table === 'workout_logs' && row.completed && row.actual_weight === PLANNED
      && before?.completed && before.weight !== PLANNED) violate('overwrite', `${key} ${before.weight}`);
    if (table === 'workout_completions') {
      const { sets } = server.day(key);
      const count = sets.filter((s) => s !== null).length;
      if (row.completion_type === 'full' && count < sets.length) violate('full-with-missing', `${key} ${count}`);
      if (row.completion_type === 'partial' && row.logged_sets !== count) violate('partial-count', `${key} says ${row.logged_sets} has ${count}`);
    }
  };

  /** What the live version would have left in its queue: one entry per key, in the order written. */
  function seedLiveQueue() {
    const entries = [];
    for (const day of DAYS) {
      if (!random.chance(0.6)) continue;
      const add = (type, key, payload) => entries.push({
        type, key, createdAt: entries.length + 1, token: `old-${entries.length}`, payload: { userId: USER, gymId: GYM, week: WEEK, day, ...payload },
      });
      const entryFor = (actualWeight, completed = true) => ({ completed, actualWeight, prescribedWeight: PLANNED, actualReps: 5, prescribedReps: 5 });
      const ticked = [0, 1, 2].filter(() => random.chance(0.4));
      ticked.forEach((setIndex) => add('logSet', `set:${day}:${setIndex}`, { exerciseIndex: 0, setIndex, exerciseName: 'Bench', entry: entryFor(weight += 5) }));
      const rest = [0, 1, 2].filter((slot) => !ticked.includes(slot));
      if (random.chance(0.6)) {
        const fill = random.chance(0.6) || !ticked.length;
        add('markComplete', `day:${day}`, {
          missingSetLogs: fill ? rest.map((setIndex) => ({ exerciseIndex: 0, setIndex, exerciseName: 'Bench', logData: entryFor(PLANNED) })) : [],
          completionType: fill || !rest.length ? 'full' : 'partial', loggedSets: ticked.length, plannedSets: 3, clearMissed: false,
        });
      } else if (random.chance(0.3)) add('logMissed', `missed:${day}`, { reason: 'rest' });
    }
    if (entries.length && storage.mode === 'ok') {
      storage.setItem(LEGACY_KEY, JSON.stringify(entries));
      note(`live queue of ${entries.length}`);
    }
  }

  async function openTab(day = random.pick(DAYS)) {
    tabNumber += 1;
    const id = `tab-${tabNumber}`;
    const tab = { id, day, dead: false, timers: new Set(), toggles: {}, waiting: 0, events: new EventTarget() };
    const alive = (work) => { if (tab.dead) throw new Error('closed'); return work(); };
    const view = {
      get length() { return alive(() => storage.length); },
      key: (i) => alive(() => storage.key(i)),
      getItem: (k) => alive(() => storage.getItem(k)),
      setItem: (k, v) => alive(() => storage.setItem(k, v)),
      removeItem: (k) => alive(() => storage.removeItem(k)),
    };
    const tabLocks = locks.forTab(id);
    tab.lanes = createWriteLanes({
      storage: () => view,
      locks: () => (shape.webLocks ? tabLocks : undefined),
      send: (op, options) => {
        if (tab.dead) return new Promise(() => {});
        server.owner = tab;
        return executeQueuedWrite(op, options);
      },
      events: tab.events,
      now,
      tabId: id,
      setTimer: (fn, ms) => {
        const timer = setTimeout(() => { tab.timers.delete(timer); if (!tab.dead) fn(); }, ms);
        tab.timers.add(timer);
        return timer;
      },
      clearTimer: (timer) => { tab.timers.delete(timer); clearTimeout(timer); },
    });
    tab.hear = (key) => {
      if (tab.dead) return;
      tab.events.dispatchEvent(Object.assign(new Event('storage'), { key }));
    };
    tab.stopListening = tab.lanes.subscribe((event) => {
      if (event.type !== 'refused') return;
      [event.op, ...event.dropped].forEach((op) => refusedOps.add(op.id));
    });
    const toast = { info() {}, success() {}, warning() {}, error() {} };
    // Loading takes a while: the server is read at some point after it starts, and writes in flight
    // can be confirmed on either side of that.
    const loadedAt = now();
    const early = random.chance(0.5) ? server.snapshot() : null;
    for (let i = random(3); i > 0; i -= 1) await answer();
    const snapshot = early ?? server.snapshot();
    const props = { currentUser: USER, currentWeek: WEEK, currentDay: day, gymId: GYM, workoutProgram: PROGRAM, toast, loadedAt, lanes: tab.lanes };
    tab.logger = renderHook((p) => useWorkoutLogger(p), props);
    tab.logger.result.current.setExerciseLog(snapshot.exerciseLog);
    tab.logger.result.current.setCompletedWorkouts(snapshot.completedWorkouts);
    tab.logger.result.current.setMissedWorkouts(snapshot.missedWorkouts);
    tab.sync = renderHook(() => useOfflineSync({ toast, userId: USER, lanes: tab.lanes }));
    tab.goTo = (d) => { tab.day = d; tab.logger.rerender({ ...props, currentDay: d }); };
    listeners.add(tab);
    tabs.push(tab);
    return tab;
  }

  function closeTab(tab) {
    // What it had asked for either arrived or did not; nothing comes back to it.
    for (const request of server.pending.filter((r) => r.owner === tab)) {
      request.drop(!refused(request.name) && !server.sessionExpired && random.chance(0.5));
    }
    tab.logger.unmount();
    tab.sync.unmount();
    tab.stopListening();
    tab.dead = true;
    tab.timers.forEach(clearTimeout);
    locks.release(tab.id);
    listeners.delete(tab);
    tabs.splice(tabs.indexOf(tab), 1);
  }

  // The app gave up on a request: it had arrived or it had not.
  server.onRequest = (request) => {
    request.signal?.addEventListener('abort', () => {
      if (!server.pending.includes(request)) return;
      const lands = !refused(request.name) && !server.sessionExpired && random.chance(0.5);
      if (world.lateRequests && lands) {
        request.drop(false);
        late.push(request);
      } else request.drop(lands);
      note(`gave up on ${request.name}${lands ? ' (arrived)' : ''}`);
    });
  };

  async function answer(how) {
    if (!server.pending.length) return;
    const request = random.pick(server.pending);
    let outcome = how ?? (random.chance(shape.faultRate) ? random.pick(['lost', 'lostAfter', 'busy']) : 'ok');
    if (server.sessionExpired) outcome = 'auth';
    else if (['ok', 'lostAfter'].includes(outcome) && refused(request.name)) outcome = 'refuse';
    note(`${request.owner.id} ${request.name} -> ${outcome}`);
    request.settle(outcome);
    await tick();
  }

  function press(tab, action) {
    const { day } = tab;
    const hook = () => tab.logger.result.current;
    const [name, slot] = action;
    note(`${tab.id} ${day} ${name}${slot ?? ''}`);
    let promise;
    if (name === 'log' || name === 'unlog') promise = hook().logSet(0, slot, tapData(name === 'log' ? (weight += 5) : screenOf(hook(), day).sets[slot]));
    else if (name === 'weight') promise = hook().logSet(0, slot, { ...tapData(weight += 5), completed: true });
    else if (name === 'skip') promise = hook().markWorkoutMissed(WEEK, day, 'rest');
    else if (name === 'undo') promise = hook().clearWorkoutMissed(WEEK, day);
    else {
      tab.toggles[day] = (tab.toggles[day] ?? 0) + 1;
      const mine = tab.toggles[day];
      promise = hook().toggleWorkoutComplete(WEEK, day, name !== 'partial').then((finished) => {
        if (finished && (tab.toggles[day] !== mine || name !== 'finish')) violate('finish-answer', `${day} ${name}`);
      });
    }
    tab.waiting += 1;
    promise.then(() => { tab.waiting -= 1; }, (error) => violate('threw', error.stack));
  }

  function choices(tab) {
    const screen = screenOf(tab.logger.result.current, tab.day);
    const count = screen.sets.filter((s) => s !== null).length;
    const list = [];
    screen.sets.forEach((s, slot) => {
      if (s === null) list.push(['log', slot], ['log', slot]);
      else list.push(['unlog', slot], ['weight', slot]);
    });
    if (screen.done) list.push(['edit'], ['edit'], ['edit']);
    else {
      list.push(['finish'], ['finish'], ['finish']);
      if (count > 0 && count < screen.sets.length) list.push(['partial']);
      if (!screen.skipped && count < screen.sets.length) list.push(['skip']);
    }
    if (screen.skipped) list.push(['undo'], ['undo'], ['undo']);
    return list;
  }

  if (random.chance(0.2)) seedLiveQueue();
  await openTab();
  await tick();
  for (let step = 0; step < steps; step += 1) {
    const roll = random(100);
    const tab = random.pick(tabs);
    if (roll < 46) {
      press(tab, random.pick(choices(tab)));
      await tick();
    } else if (roll < 68) await answer();
    else if (roll < 74) {
      nav.onLine = !nav.onLine;
      note(nav.onLine ? 'online' : 'offline');
      window.dispatchEvent(new Event(nav.onLine ? 'online' : 'offline'));
      await tick();
    } else if (roll < 78) {
      const next = random.pick(DAYS);
      tab.goTo(next);
    } else if (roll < 82) {
      note(`reload ${tab.id}`);
      const { day } = tab;
      closeTab(tab);
      await tick();
      await openTab(day);
      await tick();
    } else if (roll < 87) {
      const alone = storage.mode === 'ok' && shape.trouble === 'none';
      if (tabs.length === 1 && (alone || world.twoTabsWithoutStorage)) {
        note('second tab');
        await openTab(random.chance(0.6) ? tab.day : undefined);
      } else if (tabs.length === 2) {
        note(`close ${tab.id}`);
        closeTab(tab);
      }
      await tick();
    } else if (roll < 90) {
      if (shape.faultRate > 0) {
        server.sessionExpired = !server.sessionExpired;
        note(server.sessionExpired ? 'session expires' : 'signed in');
      }
    } else if (roll < 93) {
      if (shape.trouble === 'full') {
        storage.mode = storage.mode === 'ok' ? 'full' : 'ok';
        note(`storage ${storage.mode}`);
      }
    } else if (roll < 96) {
      const wait = random.pick([100, 6000, 21000, 61000]);
      note(`wait ${wait}`);
      await tick(wait);
    } else if (late.length) {
      const request = late.splice(random(late.length), 1)[0];
      note(`late ${request.name}`);
      request.apply();
    } else if (server.pending.length) {
      window.dispatchEvent(new Event('visibilitychange'));
      await tick();
    }
  }

  // Signal and session come back and the app is left open.
  nav.onLine = true;
  server.sessionExpired = false;
  note('settle');
  window.dispatchEvent(new Event('online'));
  const busy = () => server.pending.length || tabs.some((t) => t.waiting || t.lanes.status(USER).total);
  await tick(100);
  // A second at a time, so that a request is answered and not abandoned inside one long step.
  for (let round = 0; busy() && round < 600; round += 1) {
    if (server.pending.length) await answer('ok');
    else await tick(1000);
  }
  while (late.length) late.pop().apply();
  await tick(100);

  if (busy()) violate('hang', JSON.stringify(tabs.map((t) => [t.waiting, t.lanes.status(USER)])));
  for (const tab of tabs) {
    for (const day of DAYS) {
      const screen = JSON.stringify(screenOf(tab.logger.result.current, day));
      const held = JSON.stringify(server.day(day));
      if (screen !== held) violate('disagree', `${tab.id} ${day} screen ${screen} server ${held}`);
    }
  }
  // Every write the browser stored was answered by the server: none was mislaid on the way.
  if (!busy() && storage.mode !== 'blocked') {
    for (const id of storedOps) {
      // A finish that could not be rewritten is deliberately taken out of a full store.
      if (!refusedOps.has(id) && !storage.map.has(DONE_PREFIX + id) && shape.trouble !== 'full') violate('lost-write', id);
    }
  }

  const counts = { presses: events.filter((e) => /^tab-\d+ \w+day /.test(e)).length, shape };
  while (tabs.length) closeTab(tabs[0]);
  server.pending.splice(0);
  return { seed, violations, events, ...counts };
}
