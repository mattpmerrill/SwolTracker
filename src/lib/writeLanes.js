/**
 * Sends the write lanes (ADR-011). Each lane sends from its head, one tab at a time, and drops an
 * operation only when the server has answered it. Lanes do not wait for each other, and every send
 * has a deadline, so a stalled day holds up nothing else.
 */
import { headBatch, isBrowserOnline, laneOf, project, rebase, sendFailure, writeKey } from './dayLanes';
import { DONE_PREFIX, LEGACY_KEY, OUTBOX_PREFIX, createOfflineQueue } from './offlineQueue';
import { executeQueuedWrite } from './offlineWrites';
import { createTabLock } from './tabLock';

const SEND_DEADLINE_MS = 20000;

export function createWriteLanes({
  storage,
  locks,
  send,
  events = null,
  isOnline = () => isBrowserOnline(),
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  tabId = Math.random().toString(36).slice(2, 8),
  deadlineMs = SEND_DEADLINE_MS,
}) {
  const queue = createOfflineQueue({ storage, now, tabId });
  const lock = createTabLock({ locks, storage, now, tabId, setTimer });
  const listeners = new Set();
  const running = new Map();
  const waiters = new Set();
  const authBlocked = new Set();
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

  /** The lane cannot move for now: whoever is waiting on it hears that the write is kept. */
  function stall(lane, reason, error) {
    const ops = laneOps(lane);
    if (reason !== 'busy') {
      // 'busy' is another tab sending, which is not the same as having to wait.
      ops.filter((op) => !op.deferred).forEach((op) => queue.update({ ...op, deferred: true }));
      if (ops.length) queue.mark({ deferred: true });
    }
    // Only a failed sign-in stops the retry timer. Anything since means it is worth trying again.
    if (reason === 'auth') authBlocked.add(lane);
    else authBlocked.delete(lane);
    for (const waiter of waiters) {
      if (waiter.lane !== lane) continue;
      const unsaved = ops.some((op) => !op.stored && op.order <= waiter.order);
      answer(waiter, { status: unsaved ? 'unsaved' : 'queued', reason, error, first: waiter.first });
    }
    changed();
  }

  async function attempt(op) {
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
      clearTimer(timer);
    }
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
    const after = laneOps(laneOf(op)).filter((other) => other.order > op.order);
    const { updates, drops } = rebase(op, after);
    updates.forEach(queue.update);
    drops.forEach(queue.remove);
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

  async function sendLane(lane, renew) {
    for (;;) {
      const ops = laneOps(lane);
      if (!ops.length || !mine(ops[0])) return;
      if (!isOnline()) {
        stall(lane, 'offline');
        return;
      }
      renew();
      let blocked = null;
      for (const { op, error } of await Promise.all(headBatch(ops).map(attempt))) {
        if (!error) {
          // The session works, so no day is waiting on a sign-in any more.
          authBlocked.clear();
          queue.confirm(op);
          answerFor(op, 'saved');
          emit({ type: 'confirmed', op });
          continue;
        }
        const failure = sendFailure(error, isOnline());
        if (failure === 'refused') refuse(op, error);
        else blocked = { reason: failure === 'auth' ? 'auth' : isOnline() ? 'network' : 'offline', error };
      }
      if (blocked) {
        stall(lane, blocked.reason, blocked.error);
        return;
      }
      changed();
      finishBatch();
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
          ran = await lock.run(`lane:${lane}`, async (renew) => {
            await sendLane(lane, renew);
            stalled = laneOps(lane).some((op) => op.deferred);
          });
          if (ran) answerSent(lane);
          if (!ran) stall(lane, 'busy');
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
    now,

    /**
     * Adds one press's operations (all for one day) to their lane and starts sending. Resolves when
     * the last of them is 'saved' or 'refused', or the lane has to wait ('queued', or 'unsaved'
     * when the browser would not store it).
     */
    press(ops) {
      const first = !queue.pending().some((op) => op.deferred && mine(op));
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
      await Promise.all([...new Set(queue.pending().filter((op) => mine(op)).map(laneOf))].map(drain));
    },

    /** `base` (server data read at `since`) with what has been confirmed since and what is waiting. */
    view(base, { userId, gymId, since }) {
      const ops = [...queue.confirmed(since), ...queue.pending()];
      return project(base, ops.filter((op) => op.userId === userId && op.gymId === gymId));
    },

    /**
     * `total` operations to be sent; `waiting` of them (sets and day changes, not presses) are held
     * up; `unsaved` when one of those is only in memory; `blocked` 'auth' while signing in is needed.
     */
    status(userId = activeUser) {
      const ops = queue.pending().filter((op) => mine(op, userId));
      const stuck = new Set(ops.filter((op) => op.deferred).map(laneOf));
      const held = ops.filter((op) => stuck.has(laneOf(op)));
      return {
        total: ops.length,
        waiting: new Set(held.map(writeKey)).size,
        unsaved: held.some((op) => !op.stored),
        blocked: [...authBlocked].some((lane) => stuck.has(lane)) ? 'auth' : null,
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
      }
      return () => {
        listeners.delete(listener);
        if (!listeners.size && external) {
          events.removeEventListener('storage', external);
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
