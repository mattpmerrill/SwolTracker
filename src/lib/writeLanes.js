/**
 * Sends the write lanes (ADR-011). Each lane sends from its head, one tab at a time, and drops an
 * operation only when the server has answered it. Lanes do not wait for each other, and every send
 * has a deadline, so a stalled day holds up nothing else. A day another tab has held for more than a
 * moment is said to be unsent, and is sent here once that tab lets go.
 */
import { OP, headBatch, isBrowserOnline, laneOf, notYetRead, project, rebase, sendFailure, writeKey } from './dayLanes';
import { DONE_PREFIX, LEGACY_KEY, OUTBOX_PREFIX, createOfflineQueue } from './offlineQueue';
import { executeQueuedWrite } from './offlineWrites';
import { createTabLock } from './tabLock';

const SEND_DEADLINE_MS = 20000;
// How long another tab may hold a day before the lifter is told, and how often to look again.
const BUSY_POLL_MS = 1000;
const BUSY_POLLS_BEFORE_SAYING = 5;

export function createWriteLanes({
  storage,
  locks,
  send,
  events = null,
  isOnline = () => isBrowserOnline(),
  monotonic = () => performance.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  tabId = Math.random().toString(36).slice(2, 8),
  deadlineMs = SEND_DEADLINE_MS,
}) {
  const queue = createOfflineQueue({
    storage,
    tabId,
    // Not at once: it can be noticed in the middle of a render.
    onWipe: ({ lost }) => queueMicrotask(() => emit({ type: 'wiped', lost })),
  });
  const lock = createTabLock({ locks, storage, tabId, setTimer, monotonic });
  const listeners = new Set();
  const running = new Map();
  const waiters = new Set();
  const authBlocked = new Set();
  // Requests out now, each with how often storage had been wiped when it left.
  const flying = new Set();
  // Lanes another tab holds: the next look, and how many looks have found them held.
  const busy = new Map();
  // undefined: send everyone's (nothing has said who is signed in). null: send nothing.
  let activeUser;

  const emit = (event) => listeners.forEach((listener) => listener(event));
  const changed = () => emit({ type: 'change' });
  const mine = (op, userId = activeUser) => userId === undefined || op.userId === userId;
  const laneOps = (lane) => queue.pending().filter((op) => laneOf(op) === lane);

  function answer(waiter, result) {
    waiters.delete(waiter);
    waiter.resolve(result);
  }
  const answerFor = (op, status) => {
    for (const waiter of waiters) if (waiter.id === op.id) answer(waiter, { status });
  };

  const saidBusy = (lane) => (busy.get(lane)?.polls ?? 0) >= BUSY_POLLS_BEFORE_SAYING;

  /** The lane cannot move for now: whoever is waiting on it hears that the write is kept. */
  function stall(lane, reason, error, { heldElsewhere = false } = {}) {
    const ops = laneOps(lane);
    // A day another tab holds is that tab's to rewrite: writing here could bring back a finished one.
    if (!heldElsewhere) ops.filter((op) => !op.deferred).forEach(queue.defer);
    if (ops.length) queue.mark({ deferred: true });
    // Only a failed sign-in stops the retry timer. Anything since means it is worth trying again.
    if (reason === 'auth') authBlocked.add(lane);
    else authBlocked.delete(lane);
    const kept = laneOps(lane);
    // One press hears that it is the first to wait; several answered together are one piece of news.
    let news = true;
    for (const waiter of waiters) {
      if (waiter.lane !== lane) continue;
      const unsaved = kept.some((op) => !op.stored && op.order <= waiter.order);
      answer(waiter, { status: unsaved ? 'unsaved' : 'queued', reason, error, first: waiter.first && news });
      if (waiter.first) news = false;
    }
    changed();
  }

  async function attempt(op) {
    const flight = { wipes: queue.wipes() };
    flying.add(flight);
    const abort = new AbortController();
    let timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimer(() => {
        abort.abort();
        reject(Object.assign(new Error('No answer in time'), { kind: 'network' }));
      }, deadlineMs);
    });
    try {
      const result = await Promise.race([send(op, { signal: abort.signal }), deadline]);
      return result ? { op } : { op, error: new Error(`${op.kind} wrote nothing`) };
    } catch (error) {
      return { op, error };
    } finally {
      flying.delete(flight);
      clearTimer(timer);
    }
  }

  function laneFree(lane) {
    const watch = busy.get(lane);
    if (!watch) return;
    if (watch.timer !== null) clearTimer(watch.timer);
    busy.delete(lane);
    changed();
  }

  /** Another tab holds the lane. Look again shortly; say so once it has been held too long. */
  function waitFor(lane) {
    if (!laneOps(lane).some((op) => mine(op))) {
      laneFree(lane);
      answerSent(lane);
      return;
    }
    const watch = busy.get(lane) ?? { polls: 0, timer: null, said: false };
    busy.set(lane, watch);
    // Spoken up when a press is waiting on it, and once more when the wait has become long.
    const newly = saidBusy(lane) && !watch.said;
    if (newly) watch.said = true;
    if (newly || [...waiters].some((waiter) => waiter.lane === lane)) {
      if (!isOnline()) stall(lane, 'offline', undefined, { heldElsewhere: true });
      else if (watch.said) stall(lane, 'busy', undefined, { heldElsewhere: true });
    }
    if (watch.timer !== null) return;
    watch.timer = setTimer(() => {
      watch.timer = null;
      watch.polls += 1;
      drain(lane);
    }, BUSY_POLL_MS);
  }

  // Another tab can send a press before this one gets the lane; nothing above would then answer it.
  function answerSent(lane) {
    const left = new Set(laneOps(lane).map((op) => op.id));
    for (const waiter of waiters) {
      if (waiter.lane === lane && !left.has(waiter.id)) {
        answer(waiter, { status: queue.isConfirmed(waiter.id) ? 'saved' : 'refused' });
      }
    }
  }

  function refuse(op, error) {
    const ops = laneOps(laneOf(op));
    const after = ops.slice(ops.findIndex((other) => other.id === op.id) + 1);
    const { updates, drops } = rebase(op, after);
    updates.forEach(queue.update);
    // The refused write leaves last: a page killed part way through sends it again and ends up here
    // again, and never with a finish that still counts it.
    drops.forEach((gone) => queue.remove(gone, op));
    queue.remove(op);
    queue.mark({ failed: true });
    emit({ type: 'refused', op, dropped: drops, error, waited: Boolean(op.deferred) });
    [op, ...drops].forEach((gone) => answerFor(gone, 'refused'));
  }

  function finishBatch() {
    if (queue.pending().some((op) => mine(op))) return;
    const { deferred, failed } = queue.takeBatch();
    if (deferred && !failed) emit({ type: 'synced' });
  }

  /**
   * The server said yes to this tab, whatever has happened to the stored copy since: wiped, or
   * settled by a tab of the live version. Only another tab's record of the same answer stands, so
   * that a late reply is not put after newer ones.
   */
  function accept(op) {
    if (queue.isConfirmed(op.id)) return;
    // The session works, so no day is waiting on a sign-in any more.
    authBlocked.clear();
    if (op.live) queue.mark({ deferred: true });
    queue.confirm(op);
    answerFor(op, 'saved');
    emit({ type: 'confirmed', op });
  }

  async function sendLane(lane, stillMine) {
    for (;;) {
      const ops = laneOps(lane);
      if (!ops.length || !mine(ops[0])) return;
      if (!isOnline()) {
        stall(lane, 'offline');
        return;
      }
      if (!stillMine()) return;
      const batch = headBatch(ops);
      // Each yes is recorded as it arrives: until then the write looks unsent, and a read that
      // begins meanwhile would have it laid over what it returns.
      const results = await Promise.all(batch.map(async (op) => {
        const result = await attempt(op);
        if (!result.error) accept(op);
        return result;
      }));
      // Lost to another tab while waiting (a lease only): what it has not answered is its to handle.
      const kept = stillMine();
      let blocked = null;
      for (const { op, error } of results) {
        if (!error || !kept) continue;
        const failure = sendFailure(error, isOnline());
        // Gone from storage and no answer heard: it may or may not be on the server.
        if (!queue.has(op)) {
          if (failure !== 'refused') queue.doubt();
        } else if (failure === 'refused') refuse(op, error);
        else blocked = { reason: failure === 'auth' ? 'auth' : isOnline() ? 'network' : 'offline', error };
      }
      if (blocked) {
        stall(lane, blocked.reason, blocked.error);
        return;
      }
      changed();
      finishBatch();
      if (!kept) return;
    }
  }

  function drain(lane) {
    const current = running.get(lane);
    if (current) {
      // Many requests while one pass is running become a single further pass.
      current.again = true;
      return current.promise;
    }
    const state = { again: false };
    running.set(lane, state);
    state.promise = (async () => {
      try {
        let ran;
        do {
          state.again = false;
          let stalled = false;
          ran = await lock.run(`lane:${lane}`, async (stillMine) => {
            laneFree(lane);
            await sendLane(lane, stillMine);
            stalled = laneOps(lane).some((op) => op.deferred);
          });
          if (ran) answerSent(lane);
          if (!ran) waitFor(lane);
          // Something another tab added as this one was letting go is sent too.
          else if (!stalled && laneOps(lane).some((op) => mine(op))) state.again = true;
        } while (ran && state.again);
      } finally {
        running.delete(lane);
      }
    })();
    return state.promise;
  }

  let external = null;
  const onStorage = (event) => {
    const { key } = event;
    if (key == null || key === LEGACY_KEY || key.startsWith(OUTBOX_PREFIX) || key.startsWith(DONE_PREFIX)) changed();
  };

  return {
    /** What has been confirmed by now; give it to `view` with the data read from here on. */
    checkpoint: queue.checkpoint,

    /** How often storage has been found wiped. A checkpoint from before the last one is stale. */
    wipes: queue.wipes,

    /**
     * A request is out that left before the last wipe. Nothing shows it now, so what has been read
     * may miss what it is about to save.
     */
    adrift: () => [...flying].some((flight) => flight.wipes < queue.wipes()),

    /**
     * Adds one press's operations (all for one day) to their lane and starts sending. Resolves when
     * the last of them is 'saved' or 'refused', or the lane has to wait ('queued', or 'unsaved'
     * when the browser would not store it).
     */
    press(ops) {
      const first = !queue.pending().some((op) => op.deferred && mine(op))
        && ![...busy.values()].some((watch) => watch.said);
      const offline = !isOnline();
      const added = queue.append(offline ? ops.map((op) => ({ ...op, deferred: true })) : ops);
      if (offline) queue.mark({ deferred: true });
      const last = added.at(-1);
      const lane = laneOf(last);
      const result = new Promise((resolve) => {
        waiters.add({ id: last.id, lane, order: last.order, first, resolve });
      });
      changed();
      drain(lane);
      return result;
    },

    /** Tries every lane that has something waiting. */
    async flush() {
      // A page brought back may not have heard what another tab did: let the screens read again.
      changed();
      await Promise.all([...new Set(queue.pending().filter((op) => mine(op)).map(laneOf))].map(drain));
    },

    /** `base` (server data) with what its reads missed (see `notYetRead`) and what is waiting. */
    view(base, { userId, gymId, since, reads, days }) {
      const ops = [...notYetRead(queue.confirmed(), since, reads, days), ...queue.pending()];
      return project(base, ops.filter((op) => op.userId === userId && op.gymId === gymId));
    },

    /**
     * `total` operations to be sent; `waiting` of them (sets and day changes, not presses) are held
     * up, `setsOnly` when every one of those is a logged set; `unsaved` of them are only in memory;
     * `blocked` 'auth' while signing in is needed; `busy` while another tab has held a day too long.
     */
    status(userId = activeUser) {
      const ops = queue.pending().filter((op) => mine(op, userId));
      const stuck = new Set([
        ...ops.filter((op) => op.deferred).map(laneOf),
        ...ops.map(laneOf).filter(saidBusy),
      ]);
      const held = ops.filter((op) => stuck.has(laneOf(op)));
      // The latest word on each thing: an un-logged set is a change, not a set saved.
      const things = new Map(held.map((op) => [writeKey(op), op]));
      return {
        total: ops.length,
        waiting: things.size,
        setsOnly: [...things.values()].every((op) => op.kind === OP.SET && Boolean(op.entry.completed)),
        unsaved: [...things.values()].filter((op) => !op.stored).length,
        blocked: [...authBlocked].some((lane) => stuck.has(lane)) ? 'auth' : null,
        busy: [...stuck].some(saidBusy),
      };
    },

    /** Whose writes this session may send: another account's stay until it signs in again. */
    setUser(userId) {
      activeUser = userId;
    },

    subscribe(listener) {
      listeners.add(listener);
      if (!external && events) {
        external = onStorage;
        events.addEventListener('storage', external);
        events.addEventListener('pagehide', lock.releaseAll);
      }
      return () => {
        listeners.delete(listener);
        if (!listeners.size && external) {
          events.removeEventListener('storage', external);
          events.removeEventListener('pagehide', lock.releaseAll);
          external = null;
        }
      };
    },
  };
}

let shared = null;

/** The lanes of this page. */
export function getWriteLanes() {
  shared ??= createWriteLanes({
    storage: () => localStorage,
    locks: () => globalThis.navigator?.locks,
    send: executeQueuedWrite,
    events: typeof window === 'undefined' ? null : window,
  });
  return shared;
}
