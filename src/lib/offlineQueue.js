/**
 * The stored write lanes. Each operation is its own localStorage entry, so adding one and removing
 * one never rewrite the rest: two tabs cannot lose each other's writes. An operation the browser
 * will not store is kept in memory, and so is everything pressed after it for that day, so what is
 * left after a reload is always the start of the lane and never a finish without its sets.
 *
 * `done` keeps what the server recently confirmed, for a screen whose server data was read before
 * the confirmation arrived (this tab after a reload, or another tab).
 */
import { z } from 'zod';
import { OP, fromLegacyQueue, laneOf } from './dayLanes';

export const OUTBOX_PREFIX = 'swoltracker-outbox:';
export const DONE_PREFIX = 'swoltracker-done:';
const BATCH_KEY = 'swoltracker-outbox-batch';
/** Where the live version keeps its queue, as one array. */
export const LEGACY_KEY = 'swoltracker-offline-queue';

const DONE_MAX = 500;
const DONE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const target = {
  v: z.literal(2),
  id: z.string(),
  order: z.number(),
  userId: z.string(),
  gymId: z.string(),
  week: z.union([z.number(), z.string()]),
  day: z.string(),
};
const index = z.union([z.number(), z.string()]);
const opSchema = z.discriminatedUnion('kind', [
  z.looseObject({ ...target, kind: z.literal(OP.SET), exerciseIndex: index, setIndex: index, entry: z.looseObject({}) }),
  z.looseObject({ ...target, kind: z.literal(OP.FINISH), slots: z.record(z.string(), z.boolean()) }),
  z.looseObject({ ...target, kind: z.enum([OP.REOPEN, OP.SKIP, OP.UNSKIP]) }),
]);
const isOp = (value) => opSchema.safeParse(value).success;

const byOrder = (a, b) => a.order - b.order || (a.id < b.id ? -1 : 1);

export function createOfflineQueue({ storage, now, tabId }) {
  const memory = new Map();
  // Stored, but the browser would not take a newer version.
  const overrides = new Map();
  const removed = new Set();
  const done = new Map();
  const parsed = new Map();
  let lastOrder = 0;
  let counter = 0;
  let confirmations = 0;

  const attempt = (work, fallback) => {
    try {
      return work(storage());
    } catch {
      return fallback;
    }
  };
  const keys = (prefix) => attempt((store) => {
    const found = [];
    for (let i = 0; i < store.length; i += 1) {
      const key = store.key(i);
      if (key?.startsWith(prefix)) found.push(key);
    }
    return found;
  }, []);
  const read = (key) => attempt((store) => {
    const raw = store.getItem(key);
    if (raw == null) return null;
    if (parsed.get(key)?.raw !== raw) parsed.set(key, { raw, value: JSON.parse(raw) });
    return parsed.get(key).value;
  }, null);
  const erase = (key) => attempt((store) => {
    store.removeItem(key);
    return true;
  }, false);
  const put = (key, value) => attempt((store) => {
    store.setItem(key, JSON.stringify(value));
    return true;
  }, false);
  const write = (key, value) => {
    if (put(key, value)) return true;
    // Full: the record of what already reached the server is the first thing to go.
    keys(DONE_PREFIX).forEach(erase);
    return put(key, value);
  };

  // The live version's queue is still the stored copy: there was no room for the new form of it.
  let keptLegacy = false;
  function importLegacy() {
    if (keptLegacy) return;
    const entries = read(LEGACY_KEY);
    if (!entries) return;
    // Removed first, which frees the space the new entries need.
    erase(LEGACY_KEY);
    const ops = fromLegacyQueue(entries).filter((op) => !done.has(op.id) && !read(DONE_PREFIX + op.id));
    if (!ops.every((op) => write(OUTBOX_PREFIX + op.id, op))) {
      // All or nothing, so a finish is never stored without its sets. The old form fitted, so it
      // goes back and stays until all of it has been sent.
      for (const op of ops) {
        erase(OUTBOX_PREFIX + op.id);
        memory.set(op.id, op);
      }
      keptLegacy = put(LEGACY_KEY, entries);
    }
    mark({ deferred: true });
  }

  /** Every operation still to be sent, oldest first. `stored` is false for those only in memory. */
  function pending() {
    importLegacy();
    const found = [];
    for (const key of keys(OUTBOX_PREFIX)) {
      const op = read(key);
      if (op && isOp(op) && !memory.has(op.id) && !removed.has(op.id)) found.push({ ...(overrides.get(op.id) ?? op), stored: true });
    }
    for (const op of memory.values()) found.push({ ...op, stored: false });
    return found.sort(byOrder);
  }

  function append(ops) {
    const waiting = pending();
    if (waiting.length === 0) takeBatch();
    let unsaved = waiting.some((op) => !op.stored && laneOf(op) === laneOf(ops[0]));
    lastOrder = Math.max(lastOrder, waiting.at(-1)?.order ?? 0);
    return ops.map((op) => {
      // Never earlier than what is already waiting, even if the device clock stepped back.
      lastOrder = Math.max(now(), Math.floor(lastOrder) + 1);
      counter += 1;
      const record = { ...op, v: 2, id: `${lastOrder.toString(36)}-${tabId}-${counter}`, order: lastOrder };
      if (unsaved || !write(OUTBOX_PREFIX + record.id, record)) {
        memory.set(record.id, record);
        unsaved = true;
      }
      return { ...record, stored: !unsaved };
    });
  }

  /** Rewrites a waiting operation. Only the tab sending the lane calls this. */
  function update({ stored, ...op }) {
    if (!stored) {
      memory.set(op.id, op);
    } else if (write(OUTBOX_PREFIX + op.id, op)) {
      overrides.delete(op.id);
    } else if (op.kind === OP.FINISH) {
      // A stored finish that claims too much must not outlive the page. Losing it leaves the day open.
      memory.set(op.id, op);
      erase(OUTBOX_PREFIX + op.id);
    } else {
      // The set itself is still safely stored, so it stays there.
      overrides.set(op.id, op);
    }
  }

  function remove(op) {
    memory.delete(op.id);
    overrides.delete(op.id);
    if (!erase(OUTBOX_PREFIX + op.id)) removed.add(op.id);
    parsed.delete(OUTBOX_PREFIX + op.id);
    if (keptLegacy && ![...memory.keys()].some((id) => id.startsWith('legacy:'))) {
      keptLegacy = !erase(LEGACY_KEY);
    }
  }

  function prune() {
    keys(DONE_PREFIX)
      .map((key) => ({ key, at: read(key)?.at ?? 0 }))
      .sort((a, b) => b.at - a.at)
      .filter((entry, i) => i >= DONE_MAX || entry.at < now() - DONE_MAX_AGE_MS)
      .forEach((entry) => { erase(entry.key); parsed.delete(entry.key); });
  }

  function confirm({ stored: _stored, ...op }) {
    const entry = { op, at: now() };
    done.set(op.id, entry);
    // Recorded before it is removed, so no reader sees it in neither place. A full store takes the
    // record once the operation has made room.
    const recorded = write(DONE_PREFIX + op.id, entry);
    remove(op);
    if (!recorded) write(DONE_PREFIX + op.id, entry);
    // On the first confirmation of a visit, then now and again.
    if (confirmations % 50 === 0) prune();
    confirmations += 1;
  }

  const isConfirmed = (id) => done.has(id) || Boolean(read(DONE_PREFIX + id));

  /** What the server confirmed at or after `since`, in the order it did. */
  function confirmed(since) {
    for (const key of keys(DONE_PREFIX)) {
      if (done.has(key.slice(DONE_PREFIX.length))) continue;
      const entry = read(key);
      if (entry?.op && isOp(entry.op)) done.set(entry.op.id, entry);
    }
    return [...done.values()]
      .filter((entry) => entry.at >= since)
      .sort((a, b) => a.at - b.at || byOrder(a.op, b.op))
      .map((entry) => entry.op);
  }

  // One batch is from the first write until nothing is waiting: whether any of it had to wait, and
  // whether any of it was refused.
  let batch = {};
  const readBatch = () => ({ ...batch, ...read(BATCH_KEY) });
  function mark(flags) {
    batch = { ...readBatch(), ...flags };
    write(BATCH_KEY, batch);
  }
  function takeBatch() {
    const flags = readBatch();
    batch = {};
    erase(BATCH_KEY);
    return flags;
  }

  return { pending, append, update, remove, confirm, confirmed, isConfirmed, mark, takeBatch };
}
