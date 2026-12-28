import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LEGACY_KEY, OUTBOX_PREFIX, createOfflineQueue } from './offlineQueue';
import { createStorage } from '../test/writeWorld.js';

const set = (setIndex, day = 'Monday') => ({
  kind: 'set', userId: 'u1', gymId: 'g1', week: 2, day, exerciseIndex: 0, setIndex, entry: { completed: true }, was: false,
});
const finish = (day = 'Monday') => ({ kind: 'finish', userId: 'u1', gymId: 'g1', week: 2, day, slots: { '0:0': true } });

let storage;
beforeEach(() => {
  vi.useFakeTimers();
  storage = createStorage();
});
afterEach(() => vi.useRealTimers());
const queueFor = (tabId = 'a') => createOfflineQueue({ storage: () => storage, tabId });
const told = (queue) => queue.pending().map((op) => [op.kind, op.day, op.setIndex ?? null, op.stored]);
const storedCount = () => [...storage.map.keys()].filter((key) => key.startsWith(OUTBOX_PREFIX)).length;

describe('createOfflineQueue', () => {
  it('keeps the order pressed across tabs and reloads, whatever the device clock says', () => {
    vi.setSystemTime(10_000_000);
    queueFor('a').append([set(0)]);
    vi.setSystemTime(500);
    queueFor('b').append([set(1), finish()]);
    queueFor('reloaded').append([set(2)]);

    expect(queueFor('a').pending().map((op) => op.setIndex ?? op.kind)).toEqual([0, 1, 'finish', 2]);
  });

  it('numbers a later press after what was confirmed, even once nothing is waiting', () => {
    const queue = queueFor('a');
    queue.append([set(0)]);
    queue.confirm(queue.pending()[0]);
    storage.removeItem('swoltracker-seq');

    const [later] = queueFor('b').append([set(0)]);

    expect(later.order).toBeGreaterThan(queue.confirmed()[0].order);
  });

  it('keeps what cannot be stored, and everything pressed after it that day, in memory', () => {
    const queue = queueFor();
    storage.mode = 'full';
    queue.append([set(0)]);
    storage.mode = 'ok';
    queue.append([finish()]);
    queue.append([set(0, 'Tuesday')]);

    expect(told(queue)).toEqual([['set', 'Monday', 0, false], ['finish', 'Monday', null, false], ['set', 'Tuesday', 0, true]]);
    // After a reload a finish is never there without the set before it.
    expect(told(queueFor('reloaded'))).toEqual([['set', 'Tuesday', 0, true]]);
  });

  it('works from memory when the browser blocks storage', () => {
    storage.mode = 'blocked';
    const queue = queueFor();
    queue.append([set(0)]);

    expect(told(queue)).toEqual([['set', 'Monday', 0, false]]);
    queue.confirm(queue.pending()[0]);
    expect(queue.pending()).toEqual([]);
    expect(queue.confirmed()).toHaveLength(1);
  });

  it('does not leave a finish stored with a claim it could not rewrite', () => {
    const queue = queueFor();
    queue.append([finish()]);
    const [stored] = queue.pending();
    storage.mode = 'full';

    queue.update({ ...stored, slots: { '0:0': false, '0:1': false } });

    expect(queue.pending()[0]).toMatchObject({ slots: { '0:0': false }, stored: false });
    expect(storedCount()).toBe(0);
  });

  it('keeps a correction through a reload when the storage is full', () => {
    const queue = queueFor();
    queue.append([{ ...set(0), was: true }, { ...finish(), slots: { '0:0': true, '0:1': true } }]);
    storage.mode = 'full';
    const [first, last] = queue.pending();
    queue.defer(first);

    // What a refusal ahead of them rewrites: what the set replaced, and what the finish counted.
    queue.update({ ...queue.pending()[0], was: false });
    queue.update({ ...last, slots: { '0:0': false, '0:1': true } });

    const [reloadedSet, reloadedFinish] = queueFor('reloaded').pending();
    expect(reloadedSet).toMatchObject({ was: false, stored: true });
    expect(reloadedFinish).toMatchObject({ slots: { '0:0': false, '0:1': true }, stored: true });
  });

  it('tells another reader what was confirmed after its checkpoint, in the order confirmed', () => {
    const queue = queueFor('a');
    queue.append([set(0), set(1), set(2)]);
    const [first, second, third] = queue.pending();
    queue.confirm(first);
    const other = queueFor('b');
    const mark = other.checkpoint();
    queue.confirm(third);
    queue.confirm(second);

    expect(other.confirmed().map((op) => op.setIndex)).toEqual([0, 2, 1]);
    expect(other.confirmed(mark).map((op) => op.setIndex)).toEqual([2, 1]);
    expect(other.isConfirmed(first.id)).toBe(true);
    expect(other.has(second)).toBe(false);
  });

  it('keeps a held-up write stored when there is no room to say it is held up', () => {
    const queue = queueFor();
    queue.append([finish()]);
    storage.mode = 'full';

    queue.defer(queue.pending()[0]);

    expect(queue.pending()[0]).toMatchObject({ deferred: true, stored: true });
    expect(storedCount()).toBe(1);
  });

  it('takes over the live version\'s queue once', () => {
    storage.setItem(LEGACY_KEY, JSON.stringify([{
      type: 'logSet', key: 'k', createdAt: 5, token: 't',
      payload: { userId: 'u1', gymId: 'g1', week: 2, day: 'Monday', exerciseIndex: 0, setIndex: 1, entry: { completed: true } },
    }]));
    const queue = queueFor();

    expect(told(queue)).toEqual([['set', 'Monday', 1, true]]);
    expect(storage.map.has(LEGACY_KEY)).toBe(false);
    expect(told(queueFor('b'))).toEqual(told(queue));
  });

  describe('a full phone at the update', () => {
    const at = { userId: 'u1', gymId: 'g1', week: 2, day: 'Monday' };
    const fill = (setIndex) => ({ exerciseIndex: 0, setIndex, exerciseName: 'Bench', logData: { completed: true, actualWeight: 185 } });
    const live = JSON.stringify([{
      type: 'markComplete', key: 'k', createdAt: 5, token: 't',
      payload: { ...at, missingSetLogs: [fill(0), fill(1)], completionType: 'full', loggedSets: 0, plannedSets: 2 },
    }]);
    /** Room for `spare` characters more than the live version's queue takes. */
    function tightStorage(spare) {
      storage.setItem(LEGACY_KEY, live);
      const write = storage.setItem;
      const used = () => [...storage.map.values()].reduce((sum, v) => sum + v.length, 0);
      storage.setItem = (key, value) => {
        const before = storage.map.get(key)?.length ?? 0;
        if (used() - before + String(value).length > live.length + spare) throw new Error('QuotaExceededError');
        write(key, value);
      };
    }

    it.each([0, 100, 300, 500, 700])('never leaves less after a reload than the live version had (%s spare)', (spare) => {
      tightStorage(spare);
      const queue = queueFor();
      expect(queue.pending().map((op) => op.kind)).toEqual(['set', 'set', 'finish']);

      expect(queueFor('reloaded').pending().map((op) => op.kind)).toEqual(['set', 'set', 'finish']);
    });

    it('lets the old queue go once all of it has been sent', () => {
      tightStorage(0);
      const queue = queueFor();
      queue.pending().forEach((op) => queue.confirm(op));

      expect(queue.pending()).toEqual([]);
      expect(storage.map.has(LEGACY_KEY)).toBe(false);
      expect(queueFor('reloaded').pending()).toEqual([]);
    });
  });

  it('keeps the live version\'s queue in its own order and a new press after it, whatever its times say', () => {
    const entry = (setIndex, createdAt) => ({
      type: 'logSet', key: `k${setIndex}`, createdAt, token: 't',
      payload: { userId: 'u1', gymId: 'g1', week: 2, day: 'Monday', exerciseIndex: 0, setIndex, entry: { completed: true } },
    });
    // The clock stepped back between the two, and again before the new press.
    storage.setItem(LEGACY_KEY, JSON.stringify([entry(0, 9_000_000), entry(1, 4_000)]));
    vi.setSystemTime(100);

    queueFor().append([set(2)]);

    expect(queueFor('b').pending().map((op) => op.setIndex)).toEqual([0, 1, 2]);
  });

  it('ignores an entry whose stored flags are junk', () => {
    const [stored] = queueFor().append([finish()]);
    const key = `swoltracker-outbox:${stored.id}`;
    storage.setItem(key, JSON.stringify({ ...JSON.parse(storage.getItem(key)), slots: { '0:0': 'yes' } }));

    expect(queueFor('b').pending()).toEqual([]);
  });

  it('ignores an entry it cannot read', () => {
    storage.setItem(`${OUTBOX_PREFIX}junk`, 'not json');
    storage.setItem(`${OUTBOX_PREFIX}other`, JSON.stringify({ v: 2, id: 'x' }));

    expect(queueFor().pending()).toEqual([]);
  });
});
