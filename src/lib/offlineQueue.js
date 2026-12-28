/**
 * The stored write lanes. Each operation is its own localStorage entry, so adding one and removing
 * one never rewrite the rest: two tabs cannot lose each other's writes. An operation the browser
 * will not store is kept in memory, and so is everything pressed after it for that day, so what is
 * left after a reload is always the start of the lane and never a finish without its sets.
 *
 * `done` keeps what the server recently confirmed, for a screen whose server data was read before
 * the confirmation arrived (this tab after a reload, or another tab).
 *
 * The device clock is never read: it can step back, stand still or jump. Order comes from a counter
 * that is stored and only moves forward, and "confirmed since the data was read" means "not among
 * what was confirmed when the read began" (`checkpoint`).
 */
import { z } from 'zod';
import { OP, fromLegacyQueue, laneOf } from './dayLanes';

export const OUTBOX_PREFIX = 'swoltracker-outbox:';
export const DONE_PREFIX = 'swoltracker-done:';
const BATCH_KEY = 'swoltracker-outbox-batch';
const SEQ_KEY = 'swoltracker-seq';
/** Where the live version keeps its queue, as one array. */
export const LEGACY_KEY = 'swoltracker-offline-queue';

const DONE_MAX = 500;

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

// How a waiting operation is stored: the flags that get rewritten later are one digit each, so that
// a full store still takes the rewrite. 2 is "not known". Anything else is left for the schema to
// refuse.
const digit = (flag) => (flag === null ? 2 : Number(Boolean(flag)));
const FLAGS = new Map([[0, false], [1, true], [2, null]]);
const flag = (value) => (FLAGS.has(value) ? FLAGS.get(value) : value);
const mapSlots = (slots, fn) => Object.fromEntries(Object.entries(slots).map(([key, value]) => [key, fn(value)]));
const recode = (op, fn) => ({
  ...op,
  deferred: fn(op.deferred ?? false),
  ...(op.was !== undefined && { was: fn(op.was) }),
  ...(op.slots && { slots: mapSlots(op.slots, fn) }),
});
const pack = (op) => recode(op, digit);
const unpack = (stored) => (stored && typeof stored === 'object' ? recode(stored, flag) : stored);

const byOrder = (a, b) => a.order - b.order || (a.id < b.id ? -1 : 1);

export function createOfflineQueue({ storage, tabId }) {
  const memory = new Map();
  // Stored, but the browser would not take a newer version.
  const overrides = new Map();
  const removed = new Set();
  const done = new Map();
  const parsed = new Map();
  let lastSeq = 0;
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

  function isConfirmed(id) {
    return done.has(id) || Boolean(read(DONE_PREFIX + id));
  }

  function loadDone() {
    for (const key of keys(DONE_PREFIX)) {
      if (done.has(key.slice(DONE_PREFIX.length))) continue;
      const entry = read(key);
      if (entry?.op && isOp(entry.op) && Number.isFinite(entry.seq)) done.set(entry.op.id, entry);
    }
  }

  /** The next number: above the stored counter, this tab's last one and `floor`. */
  function nextSeq(floor = 0) {
    lastSeq = Math.floor(Math.max(lastSeq, floor, Number(read(SEQ_KEY)) || 0)) + 1;
    // Not worth evicting anything for: what is waiting and confirmed also says how far it got.
    put(SEQ_KEY, lastSeq);
    return lastSeq;
  }
  const lastConfirmed = () => {
    loadDone();
    let last = 0;
    for (const entry of done.values()) last = Math.max(last, entry.seq);
    return last;
  };

  // The live version's queue is still the stored copy: there was no room for the new form of it.
  let keptLegacy = false;
  function importLegacy() {
    if (keptLegacy) return;
    const entries = read(LEGACY_KEY);
    if (!entries) return;
    // Removed first, which frees the space the new entries need.
    erase(LEGACY_KEY);
    // Renumbered in the order of that queue: its own times came from the device clock.
    const ops = fromLegacyQueue(entries)
      .filter((op) => !isConfirmed(op.id))
      .map((op) => ({ ...op, order: nextSeq(lastConfirmed()) }));
    if (!ops.every((op) => write(OUTBOX_PREFIX + op.id, pack(op)))) {
      // All or nothing, so a finish is never stored without its sets. The old form fitted, so it
      // goes back and stays until all of it has been sent.
      for (const op of ops) {
        erase(OUTBOX_PREFIX + op.id);
        memory.set(op.id, op);
      }
      // The counter takes room too, and the old queue matters more than it.
      erase(SEQ_KEY);
      keptLegacy = put(LEGACY_KEY, entries);
    }
    mark({ deferred: true });
  }

  /** Every operation still to be sent, oldest first. `stored` is false for those only in memory. */
  function pending() {
    importLegacy();
    const found = [];
    for (const key of keys(OUTBOX_PREFIX)) {
      const op = unpack(read(key));
      if (op && isOp(op) && !memory.has(op.id) && !removed.has(op.id)) found.push({ ...(overrides.get(op.id) ?? op), stored: true });
    }
    for (const op of memory.values()) found.push({ ...op, stored: false });
    return found.sort(byOrder);
  }

  function append(ops) {
    const waiting = pending();
    if (waiting.length === 0) takeBatch();
    let unsaved = waiting.some((op) => !op.stored && laneOf(op) === laneOf(ops[0]));
    const floor = Math.max(waiting.at(-1)?.order ?? 0, lastConfirmed());
    return ops.map((op) => {
      const order = nextSeq(floor);
      counter += 1;
      const record = { ...op, v: 2, id: `${order.toString(36)}-${tabId}-${counter}`, order };
      if (unsaved || !write(OUTBOX_PREFIX + record.id, pack(record))) {
        memory.set(record.id, record);
        unsaved = true;
      }
      return { ...record, stored: !unsaved };
    });
  }

  /** Marks an operation as held up. Never costs it its place in storage. */
  function defer({ stored, ...op }) {
    const held = { ...op, deferred: true };
    if (!stored) memory.set(op.id, held);
    else if (put(OUTBOX_PREFIX + op.id, pack(held))) overrides.delete(op.id);
    else overrides.set(op.id, held);
  }

  /** Still waiting. False once it has been answered, whichever tab heard the answer. */
  const has = (op) => memory.has(op.id) || (!removed.has(op.id) && read(OUTBOX_PREFIX + op.id) != null);

  /** Rewrites a waiting operation. Only the tab sending the lane calls this. */
  function update({ stored, ...op }) {
    if (!stored) {
      memory.set(op.id, op);
    } else if (write(OUTBOX_PREFIX + op.id, pack(op))) {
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
    loadDone();
    keys(DONE_PREFIX)
      .map((key) => ({ key, seq: read(key)?.seq ?? 0 }))
      .sort((a, b) => b.seq - a.seq)
      .slice(DONE_MAX)
      .forEach((entry) => { erase(entry.key); parsed.delete(entry.key); });
  }

  function confirm({ stored: _stored, ...op }) {
    const entry = { op, seq: nextSeq(Math.max(op.order, lastConfirmed())) };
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

  /** What had been confirmed by now. Taken when a read of server data begins. */
  function checkpoint() {
    loadDone();
    return new Set([...done.keys(), ...keys(DONE_PREFIX).map((key) => key.slice(DONE_PREFIX.length))]);
  }

  /** What the server confirmed after the checkpoint `since`, in the order it did. */
  function confirmed(since) {
    loadDone();
    return [...done.values()]
      .filter((entry) => !since?.has(entry.op.id))
      .sort((a, b) => a.seq - b.seq || byOrder(a.op, b.op))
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

  return { pending, append, update, defer, has, remove, confirm, checkpoint, confirmed, isConfirmed, mark, takeBatch };
}
