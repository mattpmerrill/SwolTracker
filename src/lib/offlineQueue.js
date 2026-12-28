/**
 * The stored write lanes. Each operation is its own localStorage entry, so adding one and removing
 * one never rewrite the rest: two tabs cannot lose each other's writes. An operation the browser
 * will not store is kept in memory, and so is everything pressed after it for that day, so what is
 * left after a reload is always the start of the lane and never a finish without its sets.
 *
 * The live version's queue is read where it is (`fromLegacyQueue`), never copied, so nothing can be
 * lost taking it over, and a tab of that version still open sees every entry until it is settled.
 *
 * `done` keeps what the server recently confirmed, for a screen whose server data was read before
 * the confirmation arrived (this tab after a reload, or another tab).
 *
 * The device clock is never read: it can step back, stand still or jump. Order comes from a counter
 * that is stored and only moves forward, and "confirmed since the data was read" means "not among
 * what was confirmed when the read began" (`checkpoint`).
 */
import { z } from 'zod';
import { OP, fromLegacyQueue, laneOf, legacyKey, settleLegacy } from './dayLanes';

export const OUTBOX_PREFIX = 'swoltracker-outbox:';
const MARK_KEY = 'swoltracker-mark';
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
  // Pressed or sent in this tab and not answered: still waiting even if storage is wiped under it.
  const unanswered = new Map();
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

  /** The live version's queue as operations, less what has been answered. */
  const livePending = () => fromLegacyQueue(read(LEGACY_KEY)).filter((op) => {
    if (!isOp(op) || removed.has(op.id)) return false;
    if (!isConfirmed(op.id)) return true;
    // Answered, but the page was killed before the entry came off.
    settle(op, { whole: true });
    return false;
  });

  /** Takes one operation off the live version's queue, leaving the rest of it as it is now. */
  function settle(op, options) {
    const entries = read(LEGACY_KEY);
    if (!Array.isArray(entries)) return false;
    const rest = settleLegacy(entries, op, options);
    return rest.length ? write(LEGACY_KEY, rest) : erase(LEGACY_KEY);
  }

  /** Which entry the live version's queue holds for each thing, by the key and token it uses. */
  function heldByLive() {
    const entries = read(LEGACY_KEY);
    const own = Array.isArray(entries) ? entries.filter((entry) => entry && !entry.filled) : [];
    return new Map(own.map((entry) => [entry.key, entry.token ?? entry.createdAt]));
  }

  /** Every operation still to be sent, oldest first. `stored` is false for those only in memory. */
  function pending() {
    const found = livePending().map((op) => ({ ...op, stored: true }));
    const held = heldByLive();
    // An entry that was not there at the press was queued by the live version since: it is the newer
    // word on the same thing.
    const superseded = (op) => {
      if (op.live) return false;
      const now = held.get(legacyKey(op));
      return now !== undefined && now !== op.past;
    };
    const drop = (op, key) => {
      memory.delete(op.id);
      unanswered.delete(op.id);
      if (key) erase(key);
    };
    for (const key of keys(OUTBOX_PREFIX)) {
      const op = unpack(read(key));
      if (!op || !isOp(op) || memory.has(op.id) || removed.has(op.id)) continue;
      // Also: answered, but the page was killed before the entry was taken off.
      if (isConfirmed(op.id) || superseded(op)) drop(op, key);
      else found.push({ ...(overrides.get(op.id) ?? op), stored: true });
    }
    for (const op of memory.values()) {
      if (superseded(op)) drop(op);
      else found.push({ ...op, stored: false });
    }
    for (const { op, mark } of unanswered.values()) {
      if (superseded(op)) drop(op);
      else if (isConfirmed(op.id)) unanswered.delete(op.id);
      else if (!found.some((other) => other.id === op.id)) {
        // Unanswered and not where it was left. Wiped storage says nothing about what became of it,
        // so it goes back; otherwise another sender has settled it. (With no mark, only a write of
        // the live version, which another tab can settle, is taken as settled.)
        if (mark ? read(MARK_KEY) === mark : op.live) unanswered.delete(op.id);
        else found.push(restore(op));
      }
    }
    return found.sort(byOrder);
  }

  /** A value that storage keeps until it is wiped. */
  const marked = () => {
    if (read(MARK_KEY) == null) put(MARK_KEY, `${tabId}-${(counter += 1)}`);
    return read(MARK_KEY);
  };

  /** Keeps a write as one of this version's own, whichever queue it came from. */
  function restore({ live: _live, ...op }) {
    const kept = { ...op, deferred: true };
    const stored = write(OUTBOX_PREFIX + kept.id, pack(kept));
    if (!stored) memory.set(kept.id, kept);
    unanswered.set(kept.id, { op: kept, mark: marked() });
    return { ...kept, stored };
  }

  function append(ops) {
    const waiting = pending();
    if (waiting.length === 0) takeBatch();
    let unsaved = waiting.some((op) => !op.stored && laneOf(op) === laneOf(ops[0]));
    const floor = Math.max(waiting.at(-1)?.order ?? 0, lastConfirmed());
    const held = heldByLive();
    return ops.map((op) => {
      const order = nextSeq(floor);
      counter += 1;
      const past = held.get(legacyKey(op));
      const record = { ...op, v: 2, id: `${order.toString(36)}-${tabId}-${counter}`, order, ...(past !== undefined && { past }) };
      if (unsaved || !write(OUTBOX_PREFIX + record.id, pack(record))) {
        memory.set(record.id, record);
        unsaved = true;
      }
      unanswered.set(record.id, { op: record, mark: marked() });
      return { ...record, stored: !unsaved };
    });
  }

  /** Marks an operation as held up. Never costs it its place in storage. */
  function defer({ stored, ...op }) {
    // The live version's entries count as held up already, and are not ours to rewrite.
    if (op.live) return;
    const held = { ...op, deferred: true };
    if (!stored) memory.set(op.id, held);
    else if (put(OUTBOX_PREFIX + op.id, pack(held))) overrides.delete(op.id);
    else overrides.set(op.id, held);
  }

  /** Still waiting. False once it has been answered, whichever tab heard the answer. */
  const has = (op) => pending().some((other) => other.id === op.id);

  /** The writes this tab is about to send, some of them not pressed here. */
  function hold(ops) {
    const mark = marked();
    ops.forEach(({ stored: _stored, ...op }) => unanswered.set(op.id, { op, mark }));
  }

  /** Rewrites a waiting operation. Only the tab sending the lane calls this. */
  function update({ stored, ...op }) {
    if (op.live) {
      if (op.kind === OP.FINISH) settle(op, { keep: true });
    } else if (!stored) {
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

  /** Takes a write off the queue. `refused` is the write that a dropped finish is going with. */
  function remove(op, refused) {
    unanswered.delete(op.id);
    if (op.live) {
      // Leaving a dropped finish's sets behind makes the queue bigger. If that does not fit, the
      // whole entry goes: a full workout with a set missing must not come back after a reload.
      if (!settle(op, { without: refused }) && !(op.kind === OP.FINISH && settle(op, { whole: true }))) removed.add(op.id);
      return;
    }
    memory.delete(op.id);
    overrides.delete(op.id);
    if (!erase(OUTBOX_PREFIX + op.id)) removed.add(op.id);
    parsed.delete(OUTBOX_PREFIX + op.id);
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
    unanswered.delete(op.id);
    // Recorded before it is removed, so no reader sees it in neither place. A full store takes the
    // record once the operation has made room.
    const recorded = write(DONE_PREFIX + op.id, entry);
    // A finish is only sent once its filled sets have been saved, so all of it goes.
    if (op.live && op.kind === OP.FINISH) settle(op, { whole: true });
    else remove(op);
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

  return { pending, append, update, defer, has, hold, remove, confirm, checkpoint, confirmed, isConfirmed, mark, takeBatch };
}
