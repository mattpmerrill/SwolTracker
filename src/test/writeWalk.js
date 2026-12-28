/**
 * A seeded random walk over a day's writes: a lifter pressing things in one or two tabs, against a
 * server and a browser that misbehave. Besides refusals and lost replies: a tab of the live version
 * still running on the same storage (its real code, in ./liveVersion), another device correcting
 * rows, storage cleared at any moment, a tab killed between any two storage writes, a hung tab, a
 * device clock that steps about, reads of older weeks that fail and finish in any order.
 *
 * Who wrote what is tracked by giving every press a number, stored in `actual_reps`. What is checked:
 *
 * - `stale`: a change pressed earlier never replaces one pressed later;
 * - `overwrite`: a filled (planned) set never replaces a number someone typed;
 * - `lost`: the last thing typed into a set reaches the server, unless it is refused;
 * - `full-with-missing`, `partial-count`: a finish claims what is there;
 * - `disagree`: screens match the server, before and after a reload;
 * - `sent-again`: a write the server refused is not sent a second time;
 * - `finish-refused`: with every planned set ticked on screen, Finish finishes;
 * - `edit-lost`: when the last thing pressed on a day is Edit, the day ends open;
 * - `hidden-read`: a week just read shows what another device wrote there;
 * - `hang`, `unloaded`, `silent`, `lost-write`, `finish-answer`, `threw`.
 *
 * The allowances, each a true conflict between writers that cannot see each other:
 * - another device's change may be replaced by a write that was already waiting, or that was made
 *   from a screen read before it;
 * - the same between the live version and a tab of the new one;
 * - the live version's own queued finish may fill over its own later direct edit (main does).
 * Cleared storage excuses only that what was waiting there is not sent.
 * Checks on a finish apply to days only one writer has touched.
 *
 * `old:` in front of a kind means a tab of the live version did it. `newer-replaced` and
 * `requeued-older` are the new version's own: it sent, or kept, something older than what the old
 * tab had saved or queued, which nothing in the browser can tell it. They are why the service worker
 * reloads old tabs; the walk keeps one running to measure what an unreloaded one still costs.
 *
 * `harmed` in a result: the data was still lost or wrong at the end. `repaired`: something went
 * wrong on the way and a later write put it right.
 *
 * `app: 'main'` runs the same world with every tab on the live version's code. The caller provides
 * the fake timers, `setClock`, the mocked `db` and `current`, the tab being rendered (see the test).
 */
import { renderHook } from './hookHarness.js';
import {
  DAYS, GYM, PLANNED, USER, WEEK, WEEKS,
  createLocks, createServer, createStorage, programWith, screenOf, tapData,
} from './writeWorld.js';
import { WorkoutLogProvider } from '../contexts/WorkoutLogContext';
import { useOfflineSync } from '../hooks/useOfflineSync';
import { createWriteLanes } from '../lib/writeLanes';
import { executeQueuedWrite } from '../lib/offlineWrites';
import { DONE_PREFIX, OUTBOX_PREFIX } from '../lib/offlineQueue';
import { db } from '../lib/supabase';
import { WorkoutLogProvider as LiveProvider } from './liveVersion/WorkoutLogContext.jsx';
import { useOfflineSync as useLiveSync } from './liveVersion/useOfflineSync.js';
import { WRITE_TYPES, writeKey } from './liveVersion/offlineQueue.js';
import { sender as liveDb } from './liveVersion/db.js';

const LIVE_KEY = 'swoltracker-offline-queue';
// Kinds that lose or falsify what a lifter did.
const HARM = /(^|:)(newer-replaced|stale|overwrite|not-repaired|lost|lost-old-press|requeued-older|edit-lost|full-with-missing|partial-count)$/;
const FIRST = 1000;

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

const liveEntries = (storage) => {
  try {
    return JSON.parse(storage.map.get(LIVE_KEY) ?? '[]');
  } catch {
    return [];
  }
};
const pressesIn = (entries) => entries.flatMap((e) => [
  e.payload?.entry?.actualReps, ...(e.payload?.missingSetLogs ?? []).map((m) => m.logData?.actualReps),
]);
const weightFor = (press) => 200 + (press - FIRST) * 5;

/**
 * `world` switches on the things outside the guarantee, to measure them:
 * `lateRequests` a request given up on reaches the server afterwards;
 * `twoTabsWithoutStorage` a second tab while the browser refuses to store;
 * `randomRefusals` the server's answer to the same write differs between tries.
 * `only` limits the hazards, e.g. `{ old: false, device: false }`.
 */
export async function walk(seed, { steps = 14, tick, setClock, current, app = 'head', world = {}, only = {} } = {}) {
  const random = createRandom(seed);
  const server = createServer();
  const locks = createLocks();
  const nav = window.nav;
  nav.onLine = true;

  const tabs = [];
  const listeners = new Set();
  const storage = createStorage((key) => queueMicrotask(() => listeners.forEach((tab) => tab.hear(key))));
  globalThis.localStorage = storage;

  const chance = (name, p) => random.chance(p) && only[name] !== false;
  const shape = {
    webLocks: !random.chance(0.15),
    trouble: random.pick(['none', 'none', 'none', 'full', 'blocked', 'tight']),
    refusalRate: random.chance(0.6) ? 0 : 0.15,
    faultRate: random.chance(0.3) ? 0 : 0.3,
    old: chance('old', 0.3),
    device: chance('device', 0.25),
    clear: chance('clear', 0.2),
    kill: chance('kill', 0.12),
  };
  if (only.trouble === false) shape.trouble = 'none';
  if (shape.trouble === 'blocked') storage.mode = 'blocked';

  const events = [];
  const violations = [];
  const note = (event) => events.push(event);
  const violate = (kind, detail, where) => violations.push({ kind, detail, ...where });
  const reached = new Set();
  // Press number -> who made it, what it was, and how fresh the screen it was made on was.
  const presses = new Map();
  // Row -> the press that last wrote it, when, and whether shared storage showed it.
  const meta = new Map();
  // Day -> everyone who has pressed or written anything on it.
  const touched = new Map();
  const applied = new Set();
  const refusedPresses = new Set();
  const storedOps = new Set();
  let settling = false;
  const refusedOps = new Set();
  const doomed = new Set();
  const late = [];
  // Rows that must be written again before the end.
  const owed = new Map();
  // Writes a tab heard the server accept.
  const heardOk = new Set();
  // Writes the server refused and a tab of the new version heard so, by the tab.
  const refusedSends = new Map();
  const reads = [];
  let applyClock = 0;
  let press = FIRST;
  let tabNumber = 0;
  let cleared = false;
  // Requests just told the sign-in had expired: the repository asks each once more.
  const retrying = new Map();

  const rawSet = storage.setItem;
  // Presses the live version queued while a tab of the new one was running to see them.
  const shownInQueue = new Set();
  // Entries of the live version's queue that a running page of the new version has had in front of it.
  const seenTokens = new Set();
  // When each old press could first be read from storage.
  const shownAt = new Map();
  const latestQueued = new Map();
  // Older presses the live version queued again after a later one.
  const requeued = new Set();
  const knownTokens = new Set();
  // Requests asked and answered, in one sequence, and each row's last write from the new version.
  let beat = 0;
  const ownWrite = new Map();
  storage.setItem = (key, value) => {
    try {
      rawSet(key, value);
    } catch (error) {
      // The live version drops a write it cannot store, without a word.
      if (key === LIVE_KEY) doomed.add(press);
      throw error;
    }
    if (key.startsWith(OUTBOX_PREFIX)) storedOps.add(key.slice(OUTBOX_PREFIX.length));
    if (key !== LIVE_KEY) return;
    const entries = liveEntries(storage);
    for (const number of pressesIn(entries)) if (!shownAt.has(number)) shownAt.set(number, (beat += 1));
    if (tabs.some((t) => t.by === 'app' && !t.frozen && !t.dead)) {
      for (const number of pressesIn(entries)) shownInQueue.add(number);
      for (const entry of entries) seenTokens.add(entry.token);
    }
    // Queued after something else was pressed: a write that failed late, put in as if it were new.
    for (const entry of entries.filter((e) => !knownTokens.has(e.token))) {
      knownTokens.add(entry.token);
      // A finish queued in answer to a failed reply is one pressed earlier, put back late.
      if (answeringOld && entry.type === WRITE_TYPES.MARK_COMPLETE) requeuedDays.add(`${entry.payload.week}|${entry.payload.day}`);
      for (const number of pressesIn([entry])) if (number < press) requeued.add(number);
    }
    // And it goes over the newer press that version already holds for the same set.
    for (const entry of entries.filter((e) => e.type === WRITE_TYPES.LOG_SET && !e.filled)) {
      const number = entry.payload.entry.actualReps;
      const held = latestQueued.get(entry.key);
      latestQueued.set(entry.key, number);
      if (number < held && !applied.has(held)) {
        doomed.add(held);
        violate('old:requeued-older', `${entry.key} #${number} replaced #${held}`, { row: rowId(entry.payload.week, entry.payload.day, entry.payload.setIndex), want: held });
      }
    }
  };
  // A write may also end by being dropped for a newer one the live version queued for the same thing.
  const superseded = new Set();
  const rawRemove = storage.removeItem;
  storage.removeItem = (key) => {
    const raw = key.startsWith(OUTBOX_PREFIX) ? storage.map.get(key) : null;
    rawRemove(key);
    if (!raw || storage.map.has(DONE_PREFIX + key.slice(OUTBOX_PREFIX.length))) return;
    const op = JSON.parse(raw);
    const type = { set: WRITE_TYPES.LOG_SET, finish: WRITE_TYPES.MARK_COMPLETE, reopen: WRITE_TYPES.UNMARK_COMPLETE, skip: WRITE_TYPES.LOG_MISSED, unskip: WRITE_TYPES.CLEAR_MISSED }[op.kind];
    const entry = liveEntries(storage).find((e) => !e.filled && e.key === writeKey(type, op));
    if (!entry || entry.token === op.past) return;
    superseded.add(op.id);
    // The live version queues a direct write that failed late after whatever was queued since. It
    // does the same to its own newer presses.
    const again = entry.payload?.entry?.actualReps;
    if (op.kind === 'set' && again < op.entry.actualReps) {
      requeued.add(again);
      doomed.add(op.entry.actualReps);
      violate('requeued-older', `${op.day} #${again} replaced #${op.entry.actualReps}`, { row: rowId(op.week, op.day, op.setIndex), want: op.entry.actualReps });
    }
  };

  const refused = (name) => shape.refusalRate > 0 && (world.randomRefusals
    ? random.chance(shape.refusalRate)
    : hash(`${seed}:${name}`) < shape.refusalRate);
  const noteRefused = (request) => {
    if (request.table === 'workout_logs') refusedPresses.add(request.values.actual_reps);
    if (request.table === 'workout_completions') {
      const values = request.values ?? {};
      refusedDays.add(`${values.week_number}|${values.day_name}`);
    }
  };

  const rowId = (week, day, slot) => `${week}|${day}|${slot}`;
  const writersOfDay = (week, day) => touched.get(`${week}|${day}`) ?? new Set();
  const touch = (week, day, by) => by && touched.set(`${week}|${day}`, new Set(writersOfDay(week, day)).add(by));

  /** That write was on its way, from a tab other than `tab`, when storage was wiped. */
  const unannouncedTo = (asked, tab) => Boolean(asked?.orphaned) && asked.owner?.id !== tab;
  const unannounced = (id, tab) => unannouncedTo(meta.get(id)?.request, tab);
  // The last request to write each day's finish or skip.
  const dayWrites = new Map();

  // Day -> who last wrote its completion, and days where the server refused one.
  const completedBy = new Map();
  const refusedDays = new Set();
  const requeuedDays = new Set();
  let answeringOld = false;

  server.onApply = ({ table, row, before, request, deleted }) => {
    applyClock += 1;
    const from = !request ? 'device' : request.owner?.live && app === 'head' ? 'old' : 'app';
    const flag = (kind, detail, where) => violate(from === 'old' ? `old:${kind}` : kind, detail, where);
    if (table !== 'workout_logs') dayWrites.set(`${table}|${row.week_number}|${row.day_name}`, request);
    if (table === 'workout_completions') completedBy.set(`${row.week_number}|${row.day_name}`, { from, sentAt: request?.sentAt });
    if (deleted || table === 'missed_days') return;
    if (table === 'workout_logs') {
      const id = rowId(row.week_number, row.day_name, row.set_index);
      if (from === 'app' && request) ownWrite.set(id, request);
      const mine = presses.get(row.actual_reps);
      const there = meta.get(id);
      const typed = there && presses.get(there.press)?.kind === 'typed' ? there.press : null;
      const fill = mine?.kind === 'finish';
      if (mine && request && typed && (fill ? before?.completed && row.completed : typed > row.actual_reps)) {
        const other = presses.get(typed);
        // Written after the screen this press was made on had been read.
        const unseen = there.at > mine.readClock;
        const newer = typed > row.actual_reps;
        const allowed = (other.by === 'device' && (newer || unseen))
          // Another writer's newer press, made after this request had left: nothing can recall it.
          || (other.by !== mine.by && typed > request.sentAt)
          // Over the old tab's change, only if the new version had no way to know of it: sent
          // directly, or queued and gone again before any tab of the new one could read it.
          || (other.by === 'old' && mine.by === 'app' && (newer || unseen)
            && (there.via === 'direct' || (!mine.visible.has(typed) && !(newer && shownInQueue.has(typed)))))
          // The request had left before the old tab's newer write could be read from storage.
          || (other.by === 'old' && mine.by === 'app' && newer && !((shownAt.get(typed) ?? Infinity) < request.sentBeat))
          // A number the lifter has since taken back is not one a fill has to keep.
          || (fill && [...presses].some(([n, p]) => p.unlog && p.row === id && n > typed && n < row.actual_reps))
          || (other.by === 'app' && mine.by === 'old' && !newer && unseen)
          || (other.by === 'old' && mine.by === 'old' && request.held.has(row.actual_reps))
          // Another tab's request was out when storage was wiped: nothing told this one of it.
          || unannounced(id, mine.tab)
          // Without Web Locks the lease goes with the storage, so a second tab sends the day while
          // the first one's request is still out.
          || (!shape.webLocks && request.orphaned && there.request?.owner !== request.owner);
        // It arrived but no reply did, so it is still waiting and goes again: allowed for now, and
        // the row has to end up with it or something newer.
        const unanswered = !allowed && !heardOk.has(`${id}|${typed}`) && stored().some((op) => pressesIn([{ payload: op }]).includes(typed));
        if (unanswered) owed.set(id, Math.max(typed, owed.get(id) ?? 0));
        else if (!allowed && requeued.has(row.actual_reps)) flag('requeued-older', `${id} #${row.actual_reps} sent over #${typed}`, { row: id, want: typed });
        else if (!allowed) flag(fill ? 'overwrite' : 'stale', `${id} ${mine.by}#${row.actual_reps} over ${other.by}#${typed} ${request.held.has(row.actual_reps) ? 'queued' : 'direct'} ${unseen ? 'unseen' : 'seen'} ${mine.kind}`, { row: id, want: typed });
        // Nothing could have told the new version of it, and a newer number is lost all the same.
        else if (other.by === 'old' && mine.by === 'app' && typed > row.actual_reps) flag('newer-replaced', `${id} #${row.actual_reps} over #${typed}`, { row: id, want: typed });
        else reached.add('conflict');
      }
      meta.set(id, { press: row.actual_reps, by: mine?.by, from, at: applyClock, via: request?.held.has(row.actual_reps) ? 'queued' : 'direct', request });
      touch(row.week_number, row.day_name, mine?.by);
      applied.add(row.actual_reps);
      return;
    }
    const writers = writersOfDay(row.week_number, row.day_name);
    if (!request || writers.size > 1 || writers.has('device')) return;
    if ([0, 1, 2].some((slot) => unannounced(rowId(row.week_number, row.day_name, slot), request.presser))) return;
    if (from === 'app' && writers.has('old') && request.heldFinish) return;
    // The live version moves an entry it replaces to the end of its queue, so a finish can go out
    // just ahead of a set it counted. The end state is checked by the other rules.
    if (request.heldFinish && [0, 1, 2].some((slot) => waitingFor(row.week_number, row.day_name, slot))) return;
    const { sets } = server.day(row.day_name, row.week_number);
    const count = sets.filter((s) => s !== null).length;
    const claim = { day: `${row.week_number}|${row.day_name}` };
    if (row.completion_type === 'full' && count < sets.length) flag('full-with-missing', `${row.week_number} ${row.day_name} ${count}`, claim);
    if (row.completion_type === 'partial' && row.logged_sets !== count) flag('partial-count', `${row.week_number} ${row.day_name} says ${row.logged_sets} has ${count}`, claim);
  };

  Object.assign(db, server.db, {
    // A read of older weeks waits to be answered like any request. What it returns is the table
    // either as it was when asked or as it is when answered.
    getWorkoutLogsInWeekRange: (_gym, from, to) => new Promise((resolve) => {
      const take = () => ({ rows: server.logRows(from, to), clock: applyClock });
      const beganAt = (beat += 1);
      const early = random.chance(0.5) ? take() : null;
      const read = {
        name: 'read',
        answer(ok) {
          const taken = ok ? early ?? take() : null;
          read.clock = taken?.clock;
          read.beganAt = beganAt;
          // The live version cannot tell a failed read from an empty week.
          resolve(taken ? taken.rows : (app === 'main' ? [] : null));
        },
      };
      if (reads.length) reached.add('overlappingReads');
      reads.push(read);
    }),
    getDayStates: () => new Promise((resolve) => {
      const early = random.chance(0.5) ? server.dayStates() : null;
      // The set logs it is paired with were asked for at the same moment.
      reads.push({
        name: 'read', days: true, clock: applyClock, beganAt: beat, answer: (ok) => resolve(ok ? early ?? server.dayStates() : null),
      });
    }),
  });

  const stateOf = (tab) => tab.view.result.current.props.value;
  const seenBy = (tab, day = tab.day, week = tab.week) => screenOf(stateOf(tab), day, week);
  const readClock = (tab, week) => tab.readAt[week] ?? -1;

  async function openTab({ live = app === 'main', day = random.pick(DAYS), week = WEEK, clean = false } = {}) {
    tabNumber += 1;
    const id = `tab-${tabNumber}`;
    const isOld = live && app === 'head';
    const tab = {
      id, day, week, live, by: isOld ? 'old' : 'app', dead: false, frozen: false, fuse: null,
      timers: new Set(), due: [], held: [], toggles: {}, waiting: 0, shownFrom: WEEK, readAt: {},
      events: new EventTarget(),
    };
    // Some are killed early, while they are still taking over what was left.
    if (!live && !clean && !settling && shape.kill && random.chance(0.3)) tab.fuse = random(12);
    tab.toast = { info(message) { if (/your saved sets|that week/.test(message)) tab.turnedAway = true; }, success() {}, warning() {}, error() {} };
    tab.program = { currentWeek: week, currentDay: day, workoutProgram: programWith(5), gymId: GYM };
    tab.hear = () => {};
    tab.stopListening = () => {};

    if (!live) {
      const writing = (work) => {
        if (tab.fuse === 0) {
          tab.dead = true;
          tab.killed = true;
          tab.fuse = null;
        } else if (tab.fuse !== null) tab.fuse -= 1;
        return alive(work);
      };
      const alive = (work) => { if (tab.dead) throw new Error('closed'); return work(); };
      const view = {
        get length() { return alive(() => storage.length); },
        key: (i) => alive(() => storage.key(i)),
        getItem: (k) => alive(() => storage.getItem(k)),
        setItem: (k, v) => writing(() => storage.setItem(k, v)),
        removeItem: (k) => writing(() => storage.removeItem(k)),
      };
      const tabLocks = locks.forTab(id);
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
      tab.lanes = createWriteLanes({
        storage: () => view,
        locks: () => (shape.webLocks ? tabLocks : undefined),
        send: (op, options) => {
          if (tab.dead) return new Promise(() => {});
          server.owner = tab;
          server.presser = /-(tab-\d+)-\d+$/.exec(op.id)?.[1];
          return executeQueuedWrite(op, options);
        },
        events: tab.events,
        tabId: id,
        setTimer: (fn, ms) => tab.setTimer(fn, ms),
        clearTimer: (timer) => { tab.timers.delete(timer); clearTimeout(timer); },
      });
      tab.hear = (key) => {
        if (tab.dead || tab.frozen) return;
        tab.events.dispatchEvent(Object.assign(new Event('storage'), { key }));
      };
      tab.stopListening = tab.lanes.subscribe((event) => {
        if (event.type !== 'refused') return;
        [event.op, ...event.dropped].forEach((op) => refusedOps.add(op.id));
      });
    }

    // Sometimes the read of set logs fails at start: the week is then read later, if at all.
    const unread = !clean && !isOld && random.chance(0.2);
    // The old tab has been open a while and holds everything.
    const from = isOld ? WEEKS[0] : WEEK;
    const loadMark = tab.lanes?.checkpoint();
    const early = random.chance(0.5) ? { data: server.snapshot(from), clock: applyClock } : null;
    if (!clean) for (let i = random(3); i > 0; i -= 1) await answer();
    const taken = early ?? { data: server.snapshot(from), clock: applyClock };
    tab.shownFrom = unread && app === 'head' ? Infinity : from;
    if (!unread || app === 'main') for (const w of WEEKS) if (w >= from) tab.readAt[w] = taken.clock;
    const bundle = {
      kind: 'ready', ...taken.data, loadMark, logFromWeek: tab.shownFrom,
      exerciseLog: unread ? {} : taken.data.exerciseLog,
    };
    const Provider = live ? LiveProvider : WorkoutLogProvider;
    current.tab = tab;
    tab.view = renderHook(() => {
      current.tab = tab;
      return Provider({ currentUser: USER, bundle, children: null });
    });
    const useSync = live ? useLiveSync : useOfflineSync;
    tab.mountSync = () => renderHook(() => useSync({ toast: tab.toast, userId: USER, lanes: tab.lanes }));
    tab.sync = tab.mountSync();
    tab.show = () => { current.tab = tab; tab.view.rerender(); };
    tab.goTo = (d, w) => {
      tab.day = d;
      tab.week = w;
      tab.program = { ...tab.program, currentDay: d, currentWeek: w };
      tab.show();
    };
    if (tab.lanes) listeners.add(tab);
    tabs.push(tab);
    if (!isOld) liveEntries(storage).forEach((entry) => seenTokens.add(entry.token));
    if (unread) {
      note(`${id} set logs not read`);
      reached.add('unread');
    }
    return tab;
  }

  const sendingFor = (tab) => server.pending.filter((r) => r.owner === tab);

  /** The tab stops running. What it had asked for either reached the server or did not. */
  function freeze(tab) {
    note(`hang ${tab.id}`);
    reached.add('hung');
    tab.wasHung = true;
    forgetUnheard(tab);
    for (const request of sendingFor(tab)) {
      server.pending.splice(server.pending.indexOf(request), 1);
      let heard = 'lost';
      if (server.sessionExpired) heard = 'auth';
      else if (refused(request.name)) {
        heard = 'refuse';
        noteRefused(request);
      } else if (random.chance(0.6)) {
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

  /** A tab acts on a batch's answers once the last one is in; before that it has not heard them. */
  function forgetUnheard(...owners) {
    for (const [sent, owner] of refusedSends) if (owners.includes(owner) && sendingFor(owner).length) refusedSends.delete(sent);
  }

  function closeTab(tab) {
    forgetUnheard(tab);
    for (const number of memoryOnly) if (presses.get(number).tab === tab.id && !applied.has(number)) doomed.add(number);
    // What it had asked for either arrived or did not; nothing comes back to it. The live version
    // has no way to be told, so what it asked for is answered later as if just before it closed.
    if (!tab.live) {
      for (const request of sendingFor(tab)) {
        request.drop(!refused(request.name) && !server.sessionExpired && random.chance(0.5));
      }
    }
    tab.view.unmount();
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
    const settle = request.settle;
    request.settle = (how) => {
      request.answeredAt = (beat += 1);
      const values = request.values ?? {};
      const sent = values.actual_reps && `${rowId(values.week_number, values.day_name, values.set_index)}|${values.actual_reps}`;
      if (how === 'ok' && sent) heardOk.add(sent);
      if (how === 'auth') retrying.set(`${request.name}#${values.actual_reps}`, request);
      // Heard while offline it is kept for later, and a hung lease holder's answers are not acted on.
      if (how === 'refuse' && sent && request.owner && !request.owner.live && nav.onLine && !request.signal?.aborted
        && (shape.webLocks || !request.owner.wasHung)) refusedSends.set(sent, request.owner);
      settle(how);
    };
    const asked = request.values ?? {};
    // That retry is the same tab's, though `server.owner` has moved on. A closed page makes none.
    const first = retrying.get(`${request.name}#${asked.actual_reps}`);
    if (first) {
      retrying.delete(`${request.name}#${asked.actual_reps}`);
      Object.assign(request, { owner: first.owner, orphaned: first.orphaned });
      if (first.owner?.dead) request.drop(false);
    }
    const before = refusedSends.get(`${rowId(asked.week_number, asked.day_name, asked.set_index)}|${asked.actual_reps}`);
    if (request.owner && !request.owner.live && before && !before.killed) {
      violate('sent-again', `${asked.day_name} ${asked.set_index} #${asked.actual_reps}`);
    }
    const entries = liveEntries(storage);
    request.sentAt = press;
    request.sentBeat = (beat += 1);
    request.held = new Set(pressesIn(entries));
    request.heldFinish = entries.some((e) => e.type === WRITE_TYPES.MARK_COMPLETE
      && e.payload.week === request.values.week_number && e.payload.day === request.values.day_name);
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
  liveDb.mark = () => { server.owner = tabs.find((t) => t.by === 'old') ?? { live: true }; };

  /** A write still waiting for this row, in either version's queue. */
  const stored = () => [...storage.map]
    .filter(([key]) => key.startsWith(OUTBOX_PREFIX)).map(([, value]) => JSON.parse(value))
    .concat(liveEntries(storage).map((e) => ({ ...e.payload, missing: e.payload.missingSetLogs })));
  const waitingFor = (week, day, slot) => stored().some((op) => Number(op.week) === week && op.day === day
    && (Number(op.setIndex) === slot || op.missing?.some((m) => m.setIndex === slot)))
    // Or held in memory only, where the model cannot look: a finish may have filled the row.
    || [...memoryOnly].some((number) => presses.get(number).completes === `${week}|${day}` && !applied.has(number))
    || [...presses].some(([number, p]) => p.row === rowId(week, day, slot) && p.by === 'app'
      && !applied.has(number) && !refusedPresses.has(number));

  /** Another device's change that was there when the week was read is what the screen shows. */
  function checkRead(tab, week, { clock, beganAt }) {
    if (tab.by === 'old' || storage.mode !== 'ok') return;
    for (const day of DAYS) {
      const shown = seenBy(tab, day, week).sets;
      const held = server.day(day, week).sets;
      for (let slot = 0; slot < 3; slot += 1) {
        const there = meta.get(rowId(week, day, slot));
        if (there?.by !== 'device' || there.at > clock || shown[slot] === held[slot] || waitingFor(week, day, slot)) continue;
        // A write whose answer had not come when the read began is put on top of what it returns,
        // which may or may not have it.
        const own = ownWrite.get(rowId(week, day, slot));
        if (own && !(own.answeredAt < beganAt)) continue;
        violate('hidden-read', `${tab.id} w${week} ${day} ${slot} shows ${shown[slot]} server ${held[slot]}`);
      }
    }
  }

  async function answerRead(read, how) {
    reads.splice(reads.indexOf(read), 1);
    const ok = how === 'ok' || (nav.onLine && !server.sessionExpired && !random.chance(shape.faultRate));
    note(`${read.days ? 'days' : 'read'} -> ${ok ? 'ok' : 'failed'}`);
    // A tab may have found its storage wiped, and count nothing as read any more.
    for (const tab of tabs) tab.shownFrom = Math.max(tab.shownFrom, stateOf(tab).logFromWeek);
    read.answer(ok);
    await tick();
    // Which weeks a tab now holds, and how fresh they are.
    for (const tab of tabs) {
      const from = stateOf(tab).logFromWeek;
      if (!ok || !(from < tab.shownFrom)) continue;
      for (const w of WEEKS) {
        if (w < from || w >= tab.shownFrom) continue;
        tab.readAt[w] = read.clock;
        checkRead(tab, w, read);
      }
      tab.shownFrom = from;
    }
  }

  async function answer(how) {
    const waiting = [...server.pending, ...reads];
    if (!waiting.length) return;
    const request = random.pick(waiting);
    if (request.name === 'read') {
      await answerRead(request, how);
      return;
    }
    let outcome = how ?? (random.chance(shape.faultRate) ? random.pick(['lost', 'lostAfter', 'busy']) : 'ok');
    if (server.sessionExpired) outcome = 'auth';
    else if (['ok', 'lostAfter'].includes(outcome) && refused(request.name)) {
      outcome = 'refuse';
      noteRefused(request);
    }
    note(`${request.owner?.id} ${request.name}${request.values?.actual_reps ? ` #${request.values.actual_reps}` : ''} -> ${outcome}`);
    // The live version takes a write back, and says so, when the session has expired.
    if (['auth', 'busy'].includes(outcome) && nav.onLine && (request.owner?.live || app === 'main')) {
      if (request.table === 'workout_logs') doomed.add(request.values.actual_reps);
      else noteRefused(request);
    }
    answeringOld = Boolean(request.owner?.live);
    request.settle(outcome);
    await tick();
    answeringOld = false;
    retrying.clear();
  }

  // Presses the new version could not store: it says so, and a reload loses them.
  const memoryOnly = new Set();

  /** Presses a button in a tab. Returns what to check once the press has taken effect. */
  function push(tab, action) {
    const { day, week } = tab;
    const [name, slot] = action;
    const number = (press += 1);
    const before = seenBy(tab);
    const typed = name === 'log' || name === 'unlog' || name === 'weight';
    presses.set(number, {
      by: tab.by, kind: typed ? 'typed' : name === 'edit' ? 'edit' : 'finish', readClock: readClock(tab, week),
      row: typed ? rowId(week, day, slot) : null, tab: tab.id,
      completes: name === 'edit' || name === 'finish' || name === 'partial' ? `${week}|${day}` : null,
      visible: new Set(pressesIn(liveEntries(storage))), unlog: name === 'unlog',
    });
    note(`${tab.id}${tab.by === 'old' ? '(old)' : ''} w${week} ${day} ${name}${slot ?? ''} #${number}`);
    touch(week, day, tab.by);
    // On a full phone the live version's storage helper gives up before trying: nothing is queued.
    if (tab.by === 'old' && ['full', 'blocked'].includes(storage.mode)) doomed.add(number);
    const had = new Set(storedOps);
    let promise;
    if (typed) {
      const weight = name === 'unlog' ? before.sets[slot] : weightFor(number);
      const data = { ...tapData(weight), actualReps: number, ...(name === 'weight' && { completed: true }) };
      promise = stateOf(tab).logSet(0, slot, data);
    } else if (name === 'skip') promise = stateOf(tab).markWorkoutMissed(week, day, 'rest');
    else if (name === 'undo') promise = stateOf(tab).clearWorkoutMissed(week, day);
    else {
      // The filled sets take their reps from the program, which is how they are told apart.
      tab.program = { ...tab.program, workoutProgram: programWith(number) };
      tab.show();
      const key = `${week} ${day}`;
      const mine = (tab.toggles[key] ?? 0) + 1;
      tab.turnedAway = false;
      const toggled = stateOf(tab).toggleWorkoutComplete(week, day, name !== 'partial');
      // A press turned away for an unread week takes nothing back.
      if (!tab.turnedAway) tab.toggles[key] = mine;
      promise = toggled.then((finished) => {
        // Only the new version says whether a later press took the finish back.
        if (!tab.live && finished && ((tab.toggles[key] ?? 0) !== mine || name !== 'finish')) violate('finish-answer', `${day} ${name}`);
      });
    }
    const added = [...storedOps].filter((id) => !had.has(id)).map((id) => storage.map.get(OUTBOX_PREFIX + id) ?? '');
    const held = name === 'edit' || name === 'finish' || name === 'partial' ? added.some((v) => /"kind":"(reopen|finish)"/.test(v)) : added.length > 0;
    if (!tab.live && !held) memoryOnly.add(number);
    // Whether the live version queued this Edit, where the new one can see it, or just sent it.
    if (name === 'edit' && tab.by === 'old') {
      presses.get(number).token = liveEntries(storage).find((e) => e.type === WRITE_TYPES.UNMARK_COMPLETE && e.payload.week === week && e.payload.day === day)?.token;
    }
    tab.waiting += 1;
    promise.then(() => { tab.waiting -= 1; }, (error) => violate('threw', error.stack));
    const allTicked = name === 'finish' && !before.done && before.sets.every((s) => s !== null);
    return () => {
      if (allTicked && !tab.dead && !seenBy(tab, day, week).done) violate(tab.by === 'old' ? 'old:finish-refused' : 'finish-refused', `${week} ${day}`);
    };
  }

  async function clearStorage() {
    note('storage cleared');
    reached.add('cleared');
    cleared = true;
    // What was waiting there goes with it. A write only ever held in memory does not.
    for (const [number, made] of presses) {
      const held = memoryOnly.has(number) && tabs.some((t) => t.id === made.tab);
      if (made.by !== 'device' && !applied.has(number) && !held) doomed.add(number);
    }
    storedOps.clear();
    for (const request of [...server.pending, ...tabs.flatMap((t) => t.held.map((h) => h.request))]) request.orphaned = true;
    storage.clear();
    await tick();
  }

  async function pressIn(tab, action = random.pick(choices(tab))) {
    const check = push(tab, action);
    await tick();
    check();
    // Storage goes while that write is still on the way.
    if (shape.clear && storage.mode === 'ok' && server.pending.length && random.chance(0.12)) await clearStorage();
  }

  function choices(tab) {
    const screen = seenBy(tab);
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

  /** A write this tab made, held up behind a hung tab for a while, is one its lifter was told of. */
  function checkNothingHeldSilently() {
    const hung = tabs.find((t) => t.frozen);
    if (!hung || cleared) return;
    for (const tab of tabs.filter((t) => t !== hung && !t.live && !t.dead)) {
      for (const key of storage.map.keys()) {
        if (!key.startsWith(OUTBOX_PREFIX) || !key.includes(`-${tab.id}-`)) continue;
        const op = JSON.parse(storage.map.get(key));
        const lane = `lane:${op.userId}:${op.gymId}:${op.week}:${op.day}`;
        const holder = shape.webLocks
          ? locks.held.get(`swoltracker:${lane}`)
          : JSON.parse(storage.map.get(`swoltracker-lease:${lane}`) ?? 'null')?.owner;
        if (holder !== hung.id) continue;
        reached.add('heldBehindHung');
        if (!tab.lanes.status(USER).waiting) violate('silent', `${tab.id} ${op.kind} ${op.day} no banner`);
        if (tab.waiting && !sendingFor(tab).length) violate('silent', `${tab.id} ${op.kind} ${op.day} press unanswered`);
      }
    }
  }

  /** What a tab of the live version left in its queue before it was closed. */
  function seedLiveQueue() {
    const entries = [];
    const stamped = (kind, row) => {
      const number = (press += 1);
      presses.set(number, { by: 'app', kind, readClock: -1, row, tab: 'closed', visible: new Set() });
      return number;
    };
    const entryFor = (actualWeight, actualReps) => ({ completed: true, actualWeight, prescribedWeight: PLANNED, actualReps, prescribedReps: 5 });
    for (const day of DAYS) {
      if (!random.chance(0.6)) continue;
      const add = (type, payload) => {
        const full = { userId: USER, gymId: GYM, week: WEEK, day, ...payload };
        entries.push({ type, payload: full, key: writeKey(type, full), createdAt: entries.length + 1, token: `seed-${entries.length}` });
      };
      const ticked = [0, 1, 2].filter(() => random.chance(0.4));
      for (const setIndex of ticked) {
        const number = stamped('typed', rowId(WEEK, day, setIndex));
        add(WRITE_TYPES.LOG_SET, { exerciseIndex: 0, setIndex, exerciseName: 'Bench', entry: entryFor(weightFor(number), number) });
      }
      const rest = [0, 1, 2].filter((slot) => !ticked.includes(slot));
      if (random.chance(0.6)) {
        const fill = random.chance(0.6) || !ticked.length;
        const number = stamped('finish', null);
        add(WRITE_TYPES.MARK_COMPLETE, {
          missingSetLogs: fill ? rest.map((setIndex) => ({ exerciseIndex: 0, setIndex, exerciseName: 'Bench', logData: entryFor(PLANNED, number) })) : [],
          completionType: fill || !rest.length ? 'full' : 'partial', loggedSets: ticked.length, plannedSets: 3, clearMissed: false,
        });
      } else if (random.chance(0.3)) add(WRITE_TYPES.LOG_MISSED, { reason: 'rest' });
    }
    if (entries.length && storage.mode === 'ok') {
      storage.setItem(LIVE_KEY, JSON.stringify(entries));
      note(`live queue of ${entries.length}`);
    } else for (const number of presses.keys()) doomed.add(number);
  }

  function deviceChange() {
    const number = (press += 1);
    // Mostly correcting a set that is there.
    const written = [...meta.keys()];
    const [week, day, slot] = written.length && random.chance(0.7)
      ? random.pick(written).split('|').map((part) => (/^\d+$/.test(part) ? Number(part) : part))
      : [random.pick(WEEKS), random.pick(DAYS), random(3)];
    const completed = !random.chance(0.2);
    presses.set(number, { by: 'device', kind: 'typed', readClock: applyClock, row: rowId(week, day, slot), tab: 'device', visible: new Set(), unlog: !completed });
    note(`device w${week} ${day} ${completed ? 'log' : 'unlog'}${slot} #${number}`);
    reached.add('device');
    server.device(week, day, slot, completed, weightFor(number), number);
  }

  const appTabs = () => tabs.filter((t) => t.by === 'app');
  const awake = () => tabs.filter((t) => !t.frozen && !t.dead);
  const oldTab = () => tabs.find((t) => t.by === 'old');
  const secondTabAllowed = () => (storage.mode === 'ok' && shape.trouble === 'none') || world.twoTabsWithoutStorage;
  function goOnline(online) {
    if (!online) forgetUnheard(...tabs);
    nav.onLine = online;
    note(online ? 'online' : 'offline');
    window.dispatchEvent(new Event(online ? 'online' : 'offline'));
  }
  /** A killed tab is gone, and the lifter opens the app again. */
  async function buryTheDead() {
    for (const tab of tabs.filter((t) => t.dead)) {
      note(`killed ${tab.id}`);
      reached.add('killed');
      for (const [number, made] of presses) if (made.tab === tab.id && !applied.has(number)) doomed.add(number);
      closeTab(tab);
      // A hung tab takes no presses, so the lifter is not left with only that one.
      if (!appTabs().some((t) => !t.frozen)) await openTab({ day: tab.day, week: tab.week });
    }
  }

  if (!shape.old && random.chance(shape.kill ? 0.7 : 0.2)) seedLiveQueue();
  if (shape.old) {
    reached.add('old');
    if (app === 'main' && !secondTabAllowed()) shape.old = false;
    else {
      // The tab from before the update: often offline with things to send when the new one opens.
      const old = app === 'head'
        ? await openTab({ live: true })
        : await openTab();
      if (app === 'main') old.by = 'old';
      await tick();
      if (random.chance(0.7)) goOnline(false);
      for (let i = random(4); i > 0; i -= 1) await pressIn(old);
    }
  }
  // The new version may first open on a phone that has no room left.
  if (['full', 'tight'].includes(shape.trouble) && random.chance(0.4)) {
    storage.mode = shape.trouble;
    note(`storage ${shape.trouble}`);
  }
  if (!appTabs().length) await openTab(shape.old && random.chance(0.7) ? { day: tabs[0].day } : {});
  await tick();

  for (let step = 0; step < steps; step += 1) {
    await buryTheDead();
    // Only the live version's tab left: the lifter comes back to the new one later.
    if (!appTabs().length && random.chance(0.12)) {
      note('opened again');
      await openTab(random.chance(0.6) ? { day: tabs[0].day } : {});
      await tick();
    }
    const roll = random(130);
    const tab = random.pick(awake().length ? awake() : tabs);
    const hung = tabs.find((t) => t.frozen);
    if (roll < 46) {
      await pressIn(tab);
    } else if (roll < 68) await answer();
    else if (roll < 74) {
      goOnline(!nav.onLine);
      await tick();
    } else if (roll < 78) {
      const week = random.chance(0.6) ? random.pick(WEEKS) : tab.week;
      const day = random.chance(0.6) ? random.pick(DAYS) : tab.day;
      tab.goTo(day, week);
      await tick();
    } else if (roll < 82) {
      if (tab.by === 'app') {
        note(`reload ${tab.id}`);
        const { day, week } = tab;
        closeTab(tab);
        await tick();
        await openTab({ day, week });
        await tick();
      }
    } else if (roll < 87) {
      if (appTabs().length === 1 && secondTabAllowed() && !oldTab()) {
        note('second tab');
        await openTab(random.chance(0.6) ? { day: tab.day, week: tab.week } : {});
      } else if (tabs.length > 1) {
        const closing = hung && random.chance(0.6) ? hung : tab;
        // The lifter is left with at least one tab of the new version that runs.
        if (closing.by === 'old' || (oldTab() && !closing.frozen) || appTabs().filter((t) => t !== closing && !t.frozen).length) {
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
      if (['full', 'tight'].includes(shape.trouble)) {
        storage.mode = storage.mode === 'ok' ? shape.trouble : 'ok';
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
      reached.add('clock');
      setClock(delta);
    } else if (roll < 108) {
      if (app === 'main') continue;
      if (hung) await thaw(hung);
      else if (secondTabAllowed() && !oldTab()) {
        if (appTabs().length === 1) await openTab(random.chance(0.8) ? { day: tab.day, week: tab.week } : {});
        await tick();
        // Mostly a tab caught mid-send, and the lifter carries on in the other one on the same day.
        const sending = appTabs().filter((t) => sendingFor(t).length);
        const victim = random.pick(sending.length && random.chance(0.8) ? sending : appTabs());
        const other = appTabs().find((t) => t !== victim);
        if (random.chance(0.7)) other.goTo(victim.day, victim.week);
        freeze(victim);
        await tick();
        if (random.chance(0.6)) {
          await pressIn(other);
          if (random.chance(0.6)) {
            const wait = random.pick([6000, 21000, 61000]);
            note(`wait ${wait}`);
            await tick(wait);
            checkNothingHeldSilently();
          }
        }
      }
    } else if (roll < 116) {
      if (shape.old && oldTab()) await pressIn(oldTab());
    } else if (roll < 122) {
      if (shape.device) deviceChange();
    } else if (roll < 123) {
      if (shape.clear && storage.mode === 'ok') await clearStorage();
    } else if (roll < 126) {
      const victim = random.pick(appTabs().filter((t) => !t.live));
      if (shape.kill && victim) victim.fuse = random(5);
    } else if (late.length) {
      const request = late.splice(random(late.length), 1)[0];
      note(`late ${request.name}`);
      request.apply();
    } else if (server.pending.length) {
      window.dispatchEvent(new Event('visibilitychange'));
      await tick();
    }
  }

  const unreadWeek = () => tabs.some((t) => t.by === 'app' && stateOf(t).logFromWeek > t.week);
  const idle = (tab) => tab.live || !tab.lanes.status(USER).total;
  const busy = () => server.pending.length || reads.length || unreadWeek()
    || tabs.some((t) => t.waiting || !idle(t))
    || (storage.mode === 'ok' && liveEntries(storage).length > 0);
  /** Signal and session come back and the app is left open. */
  async function settle() {
    // From here on the lifter keeps the app open: no tab is set up to be killed.
    settling = true;
    nav.onLine = true;
    server.sessionExpired = false;
    await buryTheDead();
    tabs.forEach((t) => { t.fuse = null; });
    const stillHung = tabs.find((t) => t.frozen);
    if (stillHung) await thaw(stillHung);
    window.dispatchEvent(new Event('online'));
    await tick(100);
    // A second at a time, so that a request is answered and not abandoned inside one long step.
    for (let round = 0; busy() && round < 600; round += 1) {
      if (server.pending.length || reads.length) await answer('ok');
      else await tick(1000);
    }
    while (late.length) late.pop().apply();
    await tick(100);
  }

  function compare(kind) {
    for (const tab of appTabs()) {
        for (const week of WEEKS) {
        if (stateOf(tab).logFromWeek > week) continue;
        for (const day of DAYS) {
          const screen = seenBy(tab, day, week);
          const held = server.day(day, week);
          // A live tab cannot know what a writer it does not share storage with has done.
          const foreign = (slot) => kind === 'disagree' && !['app', undefined].includes(meta.get(rowId(week, day, slot))?.by);
          const writers = writersOfDay(week, day);
          // A write that arrived with no reply, and is not sent again because the old tab has pressed
          // that set since, is unknown until the next read.
          const unheard = (slot) => {
            const id = rowId(week, day, slot);
            const number = meta.get(id)?.press;
            return kind === 'disagree' && !heardOk.has(`${id}|${number}`)
              && [...presses].some(([n, p]) => n > number && p.row === id && p.by === 'old');
          };
          const missed = (slot) => kind === 'disagree' && unannounced(rowId(week, day, slot), tab.id);
          const setsDiffer = screen.sets.some((s, slot) => !foreign(slot) && !unheard(slot) && !missed(slot) && s !== held.sets[slot]);
          const unsaid = (table) => kind === 'disagree' && unannouncedTo(dayWrites.get(`${table}|${week}|${day}`), tab.id);
          const dayDiffers = !(kind === 'disagree' && (writers.has('old') || writers.has('device') || shape.old))
            && ((screen.done !== held.done && !unsaid('workout_completions')) || (screen.skipped !== held.skipped && !unsaid('missed_days')));
          if (setsDiffer || dayDiffers) violate(kind, `${tab.id} w${week} ${day} screen ${JSON.stringify(screen)} server ${JSON.stringify(held)}`);
        }
      }
    }
  }

  note('settle');
  if (!appTabs().length) await openTab();
  await settle();
  if (unreadWeek()) violate('unloaded', JSON.stringify(tabs.map((t) => [t.week, stateOf(t).logFromWeek])));
  else if (busy()) violate('hang', JSON.stringify(tabs.map((t) => [t.by, t.waiting, t.lanes?.status(USER)])));
  if (app === 'head') {
    compare('disagree');
    // Then everything is closed and the app opened again, on a good connection.
    while (tabs.length) closeTab(tabs[0]);
    server.pending.splice(0);
    reads.splice(0);
    shape.faultRate = 0;
    shape.refusalRate = 0;
    note('reopen');
    const fresh = await openTab({ week: WEEK, clean: true });
    await settle();
    fresh.goTo(fresh.day, WEEKS[0]);
    await settle();
    compare('disagree-after-reload');
  }

  for (const [id, number] of owed) {
    const last = meta.get(id);
    if (last.press < number && last.by !== 'device' && last.from !== 'old' && !refusedPresses.has(number) && !doomed.has(number)) {
      // What is there instead is an older press the live version queued again: its own doing.
      violate(requeued.has(last.press) ? 'requeued-older' : 'not-repaired', `${id} #${number}`, { row: id, want: number });
    }
  }

  // An Edit that was the last word on a day has left it open.
  const lastWord = new Map();
  for (const [number, made] of presses) if (made.completes) lastWord.set(made.completes, number);
  if (shape.trouble !== 'blocked' && !busy()) {
    for (const [day, number] of lastWord) {
      const [week, name] = day.split('|');
      if (presses.get(number).kind !== 'edit' || !server.day(name, Number(week)).done) continue;
      const last = completedBy.get(day);
      if (doomed.has(number) || refusedDays.has(day)) continue;
      // An older finish of the new version over the Edit. Allowed if it was on its way before the
      // Edit was pressed. Counted with the other conflicts if the Edit was the old tab's and no
      // running page of the new version ever had it in front of it.
      const made = presses.get(number);
      const older = last.from !== 'old';
      if (older && number > last.sentAt) continue;
      if (older && made.by === 'old' && !seenTokens.has(made.token)) violate('newer-replaced', `${day} #${number}`);
      else if (last.from === 'old') violate('old:edit-lost', `${day} #${number}`);
      else violate(requeuedDays.has(day) ? 'requeued-older' : 'edit-lost', `${day} #${number}`);
    }
  }

  // The last thing typed into a set reached the server, unless the server refused it.
  const newest = new Map();
  for (const [number, made] of presses) if (made.row && made.by !== 'device') newest.set(made.row, number);
  if (shape.trouble === 'none' && !busy()) {
    for (const [row, number] of newest) {
      if (!applied.has(number) && !refusedPresses.has(number) && !doomed.has(number)) {
        violate(presses.get(number).by === 'old' ? 'lost-old-press' : 'lost', `${row} #${number}`, { row, want: number });
      }
    }
  }
  // Every write the browser stored was answered by the server: none was mislaid on the way.
  if (app === 'head' && !busy() && shape.trouble === 'none') {
    for (const id of storedOps) {
      if (!refusedOps.has(id) && !superseded.has(id) && !storage.map.has(DONE_PREFIX + id)) violate('lost-write', id);
    }
  }

  // Whether what went wrong is still wrong now.
  const repaired = ({ kind, row, want, day }) => {
    if (row) {
      const last = meta.get(row)?.press;
      return last === want || (last > want && presses.get(last)?.kind === 'typed');
    }
    if (day) {
      const [week, name] = day.split('|');
      const claim = server.completions.get(Number(week) === WEEK ? name : `${week}|${name}`);
      const count = server.day(name, Number(week)).sets.filter((s) => s !== null).length;
      return !claim || (claim.type === 'full' ? count === 3 : claim.logged === count);
    }
    return !kind;
  };
  const data = violations.filter((v) => HARM.test(v.kind));
  const counts = {
    presses: press - FIRST, shape, reached: [...reached],
    harmed: data.some((v) => !repaired(v)), repaired: data.filter(repaired).length,
  };
  while (tabs.length) closeTab(tabs[0]);
  server.pending.splice(0);
  return { seed, violations, events, ...counts };
}
