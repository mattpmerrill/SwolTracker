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
const queueFor = (tabId = 'a', options = {}) => createOfflineQueue({ storage: () => storage, tabId, ...options });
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

  describe('the live version\'s queue, read where it is', () => {
    const at = { userId: 'u1', gymId: 'g1', week: 2, day: 'Monday' };
    const fill = (setIndex) => ({ exerciseIndex: 0, setIndex, exerciseName: 'Bench', logData: { completed: true, actualWeight: 185 } });
    const entry = (key, type, payload, token = 't') => ({ type, key, createdAt: 5, token, payload: { ...at, ...payload } });
    const finishEntry = entry('day', 'markComplete', { missingSetLogs: [fill(0), fill(1)], completionType: 'full', loggedSets: 0, plannedSets: 2 });
    const setEntry = entry('set', 'logSet', { exerciseIndex: 0, setIndex: 2, entry: { completed: true } });
    const save = (...entries) => storage.setItem(LEGACY_KEY, JSON.stringify(entries));
    const saved = () => JSON.parse(storage.getItem(LEGACY_KEY) ?? '[]');

    it('leaves it where it is until a write is answered', () => {
      save(finishEntry, setEntry);
      const before = storage.getItem(LEGACY_KEY);

      expect(told(queueFor()).map(([kind]) => kind)).toEqual(['set', 'set', 'finish', 'set']);

      expect(storage.getItem(LEGACY_KEY)).toBe(before);
      expect(storedCount()).toBe(0);
    });

    it('takes off exactly what was answered, leaving what the other tab added since', () => {
      save(finishEntry);
      const queue = queueFor();
      const [first] = queue.pending();
      save(finishEntry, setEntry);

      queue.confirm(first);

      expect(saved()).toEqual([
        { ...finishEntry, payload: { ...finishEntry.payload, missingSetLogs: [fill(1)] } },
        setEntry,
      ]);
      queue.pending().filter((op) => op.kind === 'set').forEach((op) => queue.confirm(op));
      queue.confirm(queue.pending()[0]);
      expect(storage.map.has(LEGACY_KEY)).toBe(false);
    });

    it('takes the entry off before recording the answer, so a kill leaves nothing answered behind', () => {
      save(setEntry);
      const queue = queueFor();
      const { setItem } = storage;
      storage.setItem = (key, value) => {
        if (key.startsWith('swoltracker-done:')) throw new Error('killed');
        setItem(key, value);
      };

      queue.confirm(queue.pending()[0]);

      expect(storage.map.has(LEGACY_KEY)).toBe(false);
    });

    it('keeps the sets a dropped finish had filled, as that version keeps a set', () => {
      save(finishEntry);
      const queue = queueFor();

      queue.remove(queue.pending().at(-1));

      expect(saved().map((e) => [e.type, e.key, e.payload.setIndex, e.token])).toEqual([
        ['logSet', 'logSet:u1:g1:2:Monday:0:0', 0, 't'],
        ['logSet', 'logSet:u1:g1:2:Monday:0:1', 1, 't'],
      ]);
      expect(queueFor('b').pending().map((op) => op.kind)).toEqual(['set', 'set']);
    });

    it('drops a finish with its filled sets when a full phone has no room to keep them', () => {
      save(finishEntry);
      storage.mode = 'full';
      const queue = queueFor();

      queue.remove(queue.pending().at(-1));

      expect(queueFor('reloaded').pending()).toEqual([]);
    });

    describe('when both versions write the same thing', () => {
      const press = (setIndex, completed = true) => ({ ...at, kind: 'set', exerciseIndex: 0, setIndex, exerciseName: 'Bench', entry: { completed, actualWeight: 225 }, was: false });
      const setKey = (setIndex) => `logSet:u1:g1:2:Monday:0:${setIndex}`;
      const oldSet = (setIndex, token = 't') => entry(setKey(setIndex), 'logSet', { exerciseIndex: 0, setIndex, entry: { completed: true, actualWeight: 200 } }, token);

      it('never rewrites that queue on a press, and sends the older entry first', () => {
        save(oldSet(0));
        const before = storage.getItem(LEGACY_KEY);
        const queue = queueFor();

        queue.append([press(0)]);

        expect(storage.getItem(LEGACY_KEY)).toBe(before);
        expect(queue.pending().map((op) => op.entry.actualWeight)).toEqual([200, 225]);
      });

      it('drops the press waiting here when that version writes the same set afterwards', () => {
        const queue = queueFor();
        queue.append([press(0), press(1)]);

        save(oldSet(0, 'newer'));

        expect(queue.pending().map((op) => [op.entry.actualWeight, op.setIndex])).toEqual([[200, 0], [225, 1]]);
        expect(storedCount()).toBe(1);
      });

      it('drops a finish or a reopen that version has since answered with its own', () => {
        const queue = queueFor();
        queue.append([finish()]);

        save(entry('complete:u1:g1:2:Monday', 'unmarkComplete', {}, 'newer'));

        expect(queue.pending().map((op) => op.kind)).toEqual(['reopen']);
      });

      it('does so for a press that replaced an entry it had seen, and for one only in memory', () => {
        save(oldSet(0));
        storage.mode = 'full';
        const queue = queueFor();
        queue.append([press(0)]);

        storage.mode = 'ok';
        save(oldSet(0, 'newer'));

        expect(queue.pending().map((op) => [op.entry.actualWeight, Boolean(op.live)])).toEqual([[200, true]]);
      });
    });

    it('takes off an entry that was answered just before the page was killed', () => {
      save(setEntry);
      const queue = queueFor();
      storage.removeItem = () => { throw new Error('killed'); };
      queue.confirm(queue.pending()[0]);
      storage.removeItem = (key) => storage.map.delete(key);

      expect(queueFor('reopened').pending()).toEqual([]);

      expect(storage.map.has(LEGACY_KEY)).toBe(false);
    });

    it('takes an entry that tab has sent or replaced as dealt with', () => {
      save(finishEntry);
      const queue = queueFor();
      const [first] = queue.pending();

      save(entry('day', 'unmarkComplete', {}, 'newer'));

      expect(queue.has(first)).toBe(false);
      expect(queue.pending().map((op) => op.kind)).toEqual(['reopen']);
      queue.remove(first);
      expect(saved()).toHaveLength(1);
    });

    it('rewrites a queued finish\'s count in place', () => {
      save(entry('day', 'markComplete', { missingSetLogs: [], completionType: 'partial', loggedSets: 2, plannedSets: 3 }));
      const queue = queueFor();

      queue.update({ ...queue.pending()[0], loggedSets: 1 });

      expect(saved()[0]).toMatchObject({ token: 't', payload: { loggedSets: 1, completionType: 'partial' } });
    });

    it('works on a full phone, since taking off only makes it smaller', () => {
      save(finishEntry, setEntry);
      storage.mode = 'full';
      const queue = queueFor();

      queue.pending().forEach((op) => queue.confirm(op));

      expect(saved()).toEqual([]);
      expect(queueFor('reloaded').pending()).toEqual([]);
    });
  });

  it('does not send again what was answered just before the page was killed', () => {
    const queue = queueFor();
    queue.append([set(0)]);
    storage.removeItem = () => { throw new Error('killed'); };

    queue.confirm(queue.pending()[0]);

    expect(queueFor('reopened').pending()).toEqual([]);
  });

  it('brings nothing back once storage is wiped, and says whether anything was waiting', () => {
    const lost = [];
    const queue = queueFor('a', { onWipe: (event) => lost.push(event.lost) });
    queue.append([set(0)]);
    queue.pending();
    const before = queue.checkpoint();

    storage.clear();

    expect(queue.pending()).toEqual([]);
    expect(queue.wipes()).toBeGreaterThan(before.wipes);
    storage.clear();
    queue.pending();
    expect(lost).toEqual([true, false]);
  });

  it('forgets what it had confirmed when another tab could not record an answer', () => {
    const queue = queueFor();
    const other = queueFor('b');
    queue.append([set(0)]);
    queue.confirm(queue.pending()[0]);
    const before = queue.wipes();
    other.append([set(1)]);
    const real = storage.setItem;
    storage.setItem = (key, value) => {
      if (key.startsWith('swoltracker-done:')) throw new Error('QuotaExceededError');
      real(key, value);
    };

    other.confirm(other.pending()[0]);

    expect(queue.wipes()).toBeGreaterThan(before);
    expect(queue.confirmed()).toEqual([]);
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
