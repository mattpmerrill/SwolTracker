/**
 * A seeded random walk over the write lanes: a lifter pressing things, in one or two tabs, against a
 * server and a browser that misbehave: the clock steps back, stands still and jumps, a tab hangs
 * holding its day, the read of set logs fails. When everything has settled it checks that the screens
 * match the server, that no filled set replaced a real number, that no stored write vanished, that no
 * held-up write went unmentioned and that nothing is still waiting. The caller provides the fake
 * timers, `setClock` (moves the device clock only) and the mocked `db`.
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
import { createWeekLoader, mergeWeeks } from '../lib/weekLoader';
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
export async function walk(seed, { steps = 14, tick, setClock, world = {} } = {}) {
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
  // Reads of set logs waiting for an answer.
  const reads = [];
  let weight = 200;
  let tabNumber = 0;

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
    const tab = {
      id, day, dead: false, frozen: false, timers: new Set(), due: [], held: [], toggles: {}, waiting: 0,
      shownFrom: 1, events: new EventTarget(),
    };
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
      tabId: id,
      setTimer: (fn, ms) => tab.setTimer(fn, ms),
      clearTimer: (timer) => tab.clearTimer(timer),
    });
    // A hung tab runs nothing: what falls due waits for it to wake.
    tab.setTimer = (fn, ms) => {
      const timer = setTimeout(() => {
        tab.timers.delete(timer);
        if (tab.dead) return;
        if (tab.frozen) tab.due.push(fn);
        else fn();
      }, ms);
      tab.timers.add(timer);
      return timer;
    };
    tab.clearTimer = (timer) => { tab.timers.delete(timer); clearTimeout(timer); };
    tab.hear = (key) => {
      if (tab.dead || tab.frozen) return;
      tab.events.dispatchEvent(Object.assign(new Event('storage'), { key }));
    };
    tab.stopListening = tab.lanes.subscribe((event) => {
      if (event.type !== 'refused') return;
      [event.op, ...event.dropped].forEach((op) => refusedOps.add(op.id));
    });
    const toast = { info() {}, success() {}, warning() {}, error() {} };
    // Sometimes the read of set logs fails at start: the week is then read later, by the loader.
    const unread = random.chance(0.15);
    if (unread) tab.shownFrom = Infinity;
    // Loading takes a while: the server is read at some point after it starts, and writes in flight
    // can be confirmed on either side of that.
    const loadMark = tab.lanes.checkpoint();
    const early = random.chance(0.5) ? server.snapshot() : null;
    for (let i = random(3); i > 0; i -= 1) await answer();
    const snapshot = early ?? server.snapshot();
    const weeks = createWeekLoader({
      loadedFrom: tab.shownFrom,
      read: () => new Promise((resolve) => {
        const rows = random.chance(0.5) ? server.logRows() : null;
        reads.push({ owner: tab, name: 'read', signal: null, answer: (ok) => resolve(ok ? rows ?? server.logRows() : null) });
      }),
      onLoaded: (rows, from) => {
        tab.shownFrom = from;
        tab.logger.result.current.setExerciseLog((prev) => mergeWeeks(prev, rows));
      },
      setTimer: (fn, ms) => tab.setTimer(fn, ms),
      clearTimer: (timer) => tab.clearTimer(timer),
    });
    tab.weeks = weeks;
    const props = {
      currentUser: USER, currentWeek: WEEK, currentDay: day, gymId: GYM, workoutProgram: PROGRAM, toast,
      loadMark, lanes: tab.lanes, ensureWeekLoaded: (week) => weeks.check(week, tab.shownFrom),
    };
    tab.logger = renderHook((p) => useWorkoutLogger(p), props);
    tab.logger.result.current.setExerciseLog(unread ? {} : snapshot.exerciseLog);
    tab.logger.result.current.setCompletedWorkouts(snapshot.completedWorkouts);
    tab.logger.result.current.setMissedWorkouts(snapshot.missedWorkouts);
    const mountSync = () => renderHook(() => useOfflineSync({ toast, userId: USER, lanes: tab.lanes }));
    tab.sync = mountSync();
    tab.mountSync = mountSync;
    tab.goTo = (d) => { tab.day = d; tab.logger.rerender({ ...props, currentDay: d }); };
    listeners.add(tab);
    tabs.push(tab);
    if (unread) {
      note(`${id} set logs not read`);
      weeks.ensure(WEEK);
    }
    return tab;
  }

  /** The tab stops running. What it had asked for either reached the server or did not. */
  function freeze(tab) {
    note(`hang ${tab.id}`);
    for (const request of server.pending.filter((r) => r.owner === tab)) {
      server.pending.splice(server.pending.indexOf(request), 1);
      let heard = 'lost';
      if (server.sessionExpired) heard = 'auth';
      else if (refused(request.name)) heard = 'refuse';
      else if (random.chance(0.6)) {
        request.apply();
        heard = 'applied';
      }
      tab.held.push({ request, heard });
    }
    tab.frozen = true;
    // Its page listeners would not run either. Unmounting them also signs the queue out, which a
    // tab that merely hangs does not do.
    tab.sync.unmount();
    tab.lanes.setUser(USER);
  }

  async function thaw(tab) {
    note(`wake ${tab.id}`);
    tab.frozen = false;
    const replies = () => tab.held.splice(0).forEach(({ request, heard }) => request.settle(heard));
    const timers = () => tab.due.splice(0).forEach((fn) => fn());
    for (const step of random.chance(0.5) ? [replies, timers] : [timers, replies]) {
      step();
      await tick();
    }
    tab.sync = tab.mountSync();
    // Browsers hold storage events for a tab that is not running and deliver them when it wakes.
    tab.hear(null);
    await tick();
  }

  function closeTab(tab) {
    // What it had asked for either arrived or did not; nothing comes back to it.
    for (const request of server.pending.filter((r) => r.owner === tab)) {
      request.drop(!refused(request.name) && !server.sessionExpired && random.chance(0.5));
    }
    tab.weeks.dispose();
    tab.logger.unmount();
    if (!tab.frozen) tab.sync.unmount();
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
    const waiting = [...server.pending, ...reads.filter((read) => !read.owner.frozen && !read.owner.dead)];
    if (!waiting.length) return;
    const request = random.pick(waiting);
    if (request.name === 'read') {
      reads.splice(reads.indexOf(request), 1);
      const ok = how === 'ok' || (nav.onLine && !server.sessionExpired && !random.chance(shape.faultRate));
      note(`${request.owner.id} read -> ${ok ? 'ok' : 'failed'}`);
      request.answer(ok);
      await tick();
      return;
    }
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

  let heldUp = 0;
  /** A write this tab made, held up behind a hung tab for a while, is one its lifter was told of. */
  function checkNothingHeldSilently() {
    const hung = tabs.find((t) => t.frozen);
    if (!hung) return;
    for (const tab of tabs.filter((t) => t !== hung)) {
      for (const key of storage.map.keys()) {
        if (!key.startsWith(OUTBOX_PREFIX) || !key.includes(`-${tab.id}-`)) continue;
        const op = JSON.parse(storage.map.get(key));
        const lane = `lane:${op.userId}:${op.gymId}:${op.week}:${op.day}`;
        const holder = shape.webLocks
          ? locks.held.get(`swoltracker:${lane}`)
          : JSON.parse(storage.map.get(`swoltracker-lease:${lane}`) ?? 'null')?.owner;
        if (holder !== hung.id) continue;
        heldUp += 1;
        // Told on screen, and the press itself answered (unless it waits on a request of its own).
        if (!tab.lanes.status(USER).waiting) violate('silent', `${tab.id} ${op.kind} ${op.day} no banner`);
        if (tab.waiting && !server.pending.some((r) => r.owner === tab)) violate('silent', `${tab.id} ${op.kind} ${op.day} press unanswered`);
      }
    }
  }

  const awake = () => tabs.filter((t) => !t.frozen);

  if (random.chance(0.2)) seedLiveQueue();
  await openTab();
  await tick();
  for (let step = 0; step < steps; step += 1) {
    const roll = random(112);
    const tab = random.pick(awake());
    const hung = tabs.find((t) => t.frozen);
    if (roll < 46) {
      press(tab, random.pick(choices(tab)));
      await tick();
    } else if (roll < 68) await answer();
    else if (roll < 74) {
      nav.onLine = !nav.onLine;
      note(nav.onLine ? 'online' : 'offline');
      window.dispatchEvent(new Event(nav.onLine ? 'online' : 'offline'));
      awake().forEach((t) => (nav.onLine ? t.weeks.retry() : null));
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
        const closing = hung && random.chance(0.6) ? hung : tab;
        if (closing === hung || awake().length > 1) {
          note(`close ${closing.id}`);
          closeTab(closing);
        }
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
      if (wait >= 6000) checkNothingHeldSilently();
    } else if (roll < 102) {
      // The device clock steps back, a little or a lot, or jumps ahead. Between these it often
      // stands still: nothing moves the fake time.
      const delta = random.pick([-3_600_000, -90_000, -2000, -5, 5000, 3_600_000]);
      note(`clock ${delta}`);
      setClock(delta);
    } else if (roll < 108) {
      const alone = storage.mode === 'ok' && shape.trouble === 'none';
      if (hung) await thaw(hung);
      else if (alone || world.twoTabsWithoutStorage) {
        if (tabs.length === 1) await openTab(random.chance(0.8) ? tab.day : undefined);
        await tick();
        // Mostly a tab caught mid-send, and the lifter carries on in the other one on the same day.
        const sending = tabs.filter((t) => server.pending.some((r) => r.owner === t));
        const victim = random.pick(sending.length && random.chance(0.8) ? sending : tabs);
        const other = tabs.find((t) => t !== victim);
        if (random.chance(0.7)) other.goTo(victim.day);
        freeze(victim);
        await tick();
        if (random.chance(0.6)) {
          press(other, random.pick(choices(other)));
          await tick();
          if (random.chance(0.6)) {
            const wait = random.pick([6000, 21000, 61000]);
            note(`wait ${wait}`);
            await tick(wait);
            checkNothingHeldSilently();
          }
        }
      }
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
  const stillHung = tabs.find((t) => t.frozen);
  if (stillHung) await thaw(stillHung);
  window.dispatchEvent(new Event('online'));
  const unreadWeek = () => tabs.some((t) => t.shownFrom > WEEK);
  const openReads = () => reads.some((read) => !read.owner.dead);
  const busy = () => server.pending.length || openReads() || unreadWeek() || tabs.some((t) => t.waiting || t.lanes.status(USER).total);
  await tick(100);
  // A second at a time, so that a request is answered and not abandoned inside one long step.
  for (let round = 0; busy() && round < 600; round += 1) {
    if (server.pending.length || openReads()) await answer('ok');
    else await tick(1000);
  }
  while (late.length) late.pop().apply();
  await tick(100);

  if (unreadWeek()) violate('unloaded', JSON.stringify(tabs.map((t) => t.shownFrom)));
  else if (busy()) violate('hang', JSON.stringify(tabs.map((t) => [t.waiting, t.lanes.status(USER)])));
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

  const counts = { presses: events.filter((e) => /^tab-\d+ \w+day /.test(e)).length, heldUp, shape };
  while (tabs.length) closeTab(tabs[0]);
  server.pending.splice(0);
  return { seed, violations, events, ...counts };
}
