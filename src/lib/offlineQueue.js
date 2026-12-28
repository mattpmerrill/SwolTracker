/**
 * Offline write queue for gym-wifi reality.
 *
 * Last write per idempotency key wins (toggle a set twice → one queued op).
 * Network failures stay queued. Hard DB errors are dropped so they cannot
 * block later sets. Failure kinds come from writeErrors.js (the repository throws them).
 *
 * Ordering rule: while a write for a key is queued, newer writes for that key go into the queue
 * too (see hasPendingWrite), otherwise a direct write that succeeds would be overwritten later
 * by the older queued one when it replays.
 */
import { getItem, setItem } from '../utils/storage';
import { WRITE_ERROR_KIND, classifyWriteError, isNetworkError } from './writeErrors';

const QUEUE_STORAGE_KEY = 'swoltracker-offline-queue';

export const WRITE_TYPES = {
  LOG_SET: 'logSet',
  MARK_COMPLETE: 'markComplete',
  UNMARK_COMPLETE: 'unmarkComplete',
  LOG_MISSED: 'logMissed',
  CLEAR_MISSED: 'clearMissed',
};

export function writeKey(type, payload) {
  const { userId, gymId, week, day } = payload;
  if (type === WRITE_TYPES.LOG_SET) {
    return `logSet:${userId}:${gymId}:${week}:${day}:${payload.exerciseIndex}:${payload.setIndex}`;
  }
  if (type === WRITE_TYPES.MARK_COMPLETE || type === WRITE_TYPES.UNMARK_COMPLETE) {
    return `complete:${userId}:${gymId}:${week}:${day}`;
  }
  if (type === WRITE_TYPES.LOG_MISSED || type === WRITE_TYPES.CLEAR_MISSED) {
    return `missed:${userId}:${gymId}:${week}:${day}`;
  }
  return `${type}:${userId}:${gymId}:${week}:${day}`;
}

/** The set and skip writes a completion carries, each as a write of its own. */
function carriedWrites({ type, payload, token, createdAt }) {
  if (type !== WRITE_TYPES.MARK_COMPLETE) return [];
  const { userId, gymId, week, day } = payload;
  const at = { userId, gymId, week, day };
  const sets = (payload.missingSetLogs || []).map(({ exerciseIndex, setIndex, exerciseName, logData }) => ({
    type: WRITE_TYPES.LOG_SET,
    payload: { ...at, exerciseIndex, setIndex, exerciseName, entry: logData },
  }));
  const skip = payload.clearMissed ? [{ type: WRITE_TYPES.CLEAR_MISSED, payload: at }] : [];
  return [...sets, ...skip].map((write) => {
    const key = writeKey(write.type, write.payload);
    // The token starts with the completion's, so releasing that one releases these too.
    return { ...write, key, id: key, createdAt, ...(token && { token: `${token}/${key}` }) };
  });
}

/**
 * A completion that is replaced before it was sent must leave its set writes behind: the screen
 * still shows those sets as done. They take its place in the queue, over anything older for the
 * same key; a newer queued write for a key wins.
 */
function withCarried(older, completion, newer) {
  const carried = carriedWrites(completion).filter((write) => !hasPendingWrite(newer, write.key));
  return [...older.filter((item) => !hasPendingWrite(carried, item.key)), ...carried, ...newer];
}

export function mergeQueuedWrite(queue, write) {
  const key = write.key || writeKey(write.type, write.payload);
  const item = { ...write, key, id: write.id || key };
  const at = queue.findIndex((existing) => existing.key === key);
  if (at < 0) return [...queue, item];
  return [...withCarried(queue.slice(0, at), queue[at], queue.slice(at + 1)), item];
}

/**
 * 'ack' = saved, 'queue' = keep on device and sync later, 'reauth' = the session is gone and the
 * write cannot succeed until the user signs in, 'fail' = a real error, roll back.
 */
export function decideWriteOutcome({ online, result, error }) {
  if (result) return 'ack';
  if (online === false) return 'queue';
  if (isNetworkError(error)) return 'queue';
  if (error && classifyWriteError(error).kind === WRITE_ERROR_KIND.AUTH) return 'reauth';
  return 'fail';
}

export function isBrowserOnline(nav = typeof navigator === 'undefined' ? { onLine: true } : navigator) {
  return nav.onLine !== false;
}

export function loadQueue() {
  const stored = getItem(QUEUE_STORAGE_KEY);
  return Array.isArray(stored) ? stored : [];
}

export function saveQueue(queue) {
  setItem(QUEUE_STORAGE_KEY, queue);
  emitQueueChanged(Array.isArray(queue) ? queue.length : 0);
  return queue;
}

/** True when a queued write already holds this key, so a newer write must queue behind it. */
export function hasPendingWrite(queue, key) {
  return queue.some((item) => item.key === key);
}

// `id`/`key` are shared by every write for one set, so they cannot tell the write a flush just
// executed from a newer one that replaced it mid-flush. The token can. The tab suffix keeps two
// tabs that enqueue in the same millisecond apart.
const TAB_ID = Math.random().toString(36).slice(2, 8);
let tokenCounter = 0;

function nextWriteToken() {
  tokenCounter += 1;
  return `${Date.now().toString(36)}-${TAB_ID}-${tokenCounter}`;
}

export function enqueueWrite(write) {
  const next = mergeQueuedWrite(loadQueue(), {
    ...write,
    createdAt: write.createdAt ?? Date.now(),
    token: nextWriteToken(),
  });
  return saveQueue(next);
}

/** Queues a write that is about to be sent directly, and returns the token that takes it out again. */
export function holdWrite(write) {
  return enqueueWrite(write).at(-1).token;
}

export function releaseWrite(token) {
  saveQueue(loadQueue().filter((item) => item.token !== token && !item.token?.startsWith(`${token}/`)));
}

/** A completion that did not get through after a later press: keeps only what it carries. */
export function keepCarriedWrites(write) {
  const completion = { ...write, createdAt: Date.now(), token: nextWriteToken() };
  saveQueue(withCarried([], completion, loadQueue()));
}

// Entries written before tokens existed have none. Two of them for one key cannot coexist (merge
// replaces by key), so key + createdAt is enough; a token on only one side means the stored entry
// is a newer replacement.
function isSameQueuedWrite(a, b) {
  if (a.key !== b.key) return false;
  if (a.token || b.token) return a.token === b.token;
  return a.createdAt === b.createdAt;
}

/**
 * The queue to store after a flush. A flush works on a snapshot taken before its awaits, so it must
 * not write that snapshot's `remaining` back: anything enqueued meanwhile would vanish while the
 * UI still shows it as saved. Re-read the stored queue and drop only the entries this flush
 * finished (synced, or rejected for good) that are still the very same write.
 */
export function reconcileQueueAfterFlush(storedQueue, { flushed = [], failed = [] }) {
  const finished = [...flushed, ...failed];
  return storedQueue.filter((stored) => !finished.some((done) => isSameQueuedWrite(stored, done)));
}

// Browser-online retries: quick at first for a blip, then a minute so a long outage does not
// drain the battery. Offline and hidden tabs are covered by the online / visibility events.
const FLUSH_RETRY_DELAYS_MS = [5000, 15000, 30000];
const FLUSH_RETRY_MAX_MS = 60000;

/** Delay before retry number `attempt` (0 = first retry after a flush that left writes queued). */
export function nextFlushDelayMs(attempt) {
  const index = Number.isFinite(attempt) && attempt > 0 ? Math.floor(attempt) : 0;
  return FLUSH_RETRY_DELAYS_MS[index] ?? FLUSH_RETRY_MAX_MS;
}

export function queueLength() {
  return loadQueue().length;
}

const QUEUE_EVENT = 'swol-offline-queue';

function emitQueueChanged(count) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(QUEUE_EVENT, { detail: { count } }));
}

const FLUSH_REQUEST_EVENT = 'swol-offline-flush-request';

/** Asks the mounted sync hook to flush now, e.g. after a write queued behind an older one. */
export function requestFlush() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(FLUSH_REQUEST_EVENT));
}

export function subscribeFlushRequests(listener) {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(FLUSH_REQUEST_EVENT, listener);
  return () => window.removeEventListener(FLUSH_REQUEST_EVENT, listener);
}

export function subscribeQueue(listener) {
  if (typeof window === 'undefined') return () => {};
  const handler = (event) => listener(event.detail?.count ?? queueLength());
  window.addEventListener(QUEUE_EVENT, handler);
  return () => window.removeEventListener(QUEUE_EVENT, handler);
}

/**
 * `blockedBy` says why the flush stopped early: 'offline', 'network' (a request got no answer),
 * 'auth' (session gone; retrying on a timer would only call refreshSession again), or null.
 */
export async function flushQueue(queue, { execute, isOnline }) {
  const flushed = [];
  const failed = [];
  const remaining = [];
  let blockedBy = null;

  for (let i = 0; i < queue.length; i += 1) {
    const item = queue[i];
    if (!isOnline()) {
      remaining.push(...queue.slice(i));
      blockedBy = 'offline';
      break;
    }

    try {
      const result = await execute(item);
      if (result) {
        flushed.push(item);
      } else if (!isOnline()) {
        remaining.push(...queue.slice(i));
        blockedBy = 'offline';
        break;
      } else {
        failed.push(item);
      }
    } catch (error) {
      // An expired session is not the write's fault: keep it (and everything behind it, which would
      // fail the same way) so it can sync after the user signs in, instead of dropping their sets.
      const { kind } = classifyWriteError(error);
      if (!isOnline() || kind === WRITE_ERROR_KIND.NETWORK || kind === WRITE_ERROR_KIND.AUTH) {
        remaining.push(...queue.slice(i));
        if (!isOnline()) blockedBy = 'offline';
        else blockedBy = kind === WRITE_ERROR_KIND.AUTH ? 'auth' : 'network';
        break;
      }
      failed.push(item);
    }
  }

  return { remaining, flushed, failed, blockedBy };
}
