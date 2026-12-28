import { describe, expect, it } from 'vitest';
import {
  WRITE_TYPES,
  decideWriteOutcome,
  flushQueue,
  hasPendingWrite,
  mergeQueuedWrite,
  nextFlushDelayMs,
  reconcileQueueAfterFlush,
  writeKey,
} from './offlineQueue';
import { RepositoryWriteError } from './writeErrors';

const writeError = (kind, message = kind, code = '') => new RepositoryWriteError('logSet', { kind, code, message });

describe('writeKey', () => {
  it('collapses logSet writes for the same set', () => {
    const payload = {
      userId: 'u1', gymId: 'g1', week: 29, day: 'Wednesday',
      exerciseIndex: 0, setIndex: 2,
    };
    expect(writeKey(WRITE_TYPES.LOG_SET, payload)).toBe('logSet:u1:g1:29:Wednesday:0:2');
  });

  it('uses one key for complete and uncomplete of the same day', () => {
    const payload = { userId: 'u1', gymId: 'g1', week: 29, day: 'Wednesday' };
    expect(writeKey(WRITE_TYPES.MARK_COMPLETE, payload)).toBe(
      writeKey(WRITE_TYPES.UNMARK_COMPLETE, payload),
    );
  });

  it('uses one key for miss and clear-miss of the same day', () => {
    const payload = { userId: 'u1', gymId: 'g1', week: 29, day: 'Wednesday' };
    expect(writeKey(WRITE_TYPES.LOG_MISSED, payload)).toBe(
      writeKey(WRITE_TYPES.CLEAR_MISSED, payload),
    );
  });
});

describe('mergeQueuedWrite over a queued completion', () => {
  const day = { userId: 'u1', gymId: 'g1', week: 1, day: 'Monday' };
  const fill = (setIndex) => ({ exerciseIndex: 0, setIndex, exerciseName: 'Bench', logData: { completed: true } });
  const finish = { type: WRITE_TYPES.MARK_COMPLETE, payload: { ...day, missingSetLogs: [fill(0), fill(1)], clearMissed: true }, token: 't1' };
  const reopen = { type: WRITE_TYPES.UNMARK_COMPLETE, payload: day, token: 't9' };
  const set = (setIndex, completed) => ({
    type: WRITE_TYPES.LOG_SET, payload: { ...day, exerciseIndex: 0, setIndex, entry: { completed } }, token: `s${setIndex}`,
  });
  const queueOf = (...writes) => writes.reduce((queue, write) => mergeQueuedWrite(queue, write), []);
  const told = (queue) => queue.map((item) => [item.type, item.payload.setIndex ?? null, item.payload.entry?.completed ?? null]);

  it('keeps the sets and the cleared skip the finish carried, ahead of the reopen', () => {
    expect(told(queueOf(finish, reopen))).toEqual([
      ['logSet', 0, true], ['logSet', 1, true], ['clearMissed', null, null], ['unmarkComplete', null, null],
    ]);
  });

  it('lets a newer write for a set win, and replaces an older one', () => {
    expect(told(queueOf(set(0, false), finish, set(1, false), reopen))).toEqual([
      ['logSet', 0, true], ['clearMissed', null, null], ['logSet', 1, false], ['unmarkComplete', null, null],
    ]);
  });
});

describe('mergeQueuedWrite', () => {
  it('replaces an older write with the same key and keeps others', () => {
    const first = {
      type: WRITE_TYPES.LOG_SET,
      payload: { userId: 'u1', gymId: 'g1', week: 1, day: 'Monday', exerciseIndex: 0, setIndex: 0, entry: { completed: true } },
      createdAt: 1,
    };
    const other = {
      type: WRITE_TYPES.LOG_SET,
      payload: { userId: 'u1', gymId: 'g1', week: 1, day: 'Monday', exerciseIndex: 0, setIndex: 1, entry: { completed: true } },
      createdAt: 2,
    };
    const update = {
      type: WRITE_TYPES.LOG_SET,
      payload: { userId: 'u1', gymId: 'g1', week: 1, day: 'Monday', exerciseIndex: 0, setIndex: 0, entry: { completed: false } },
      createdAt: 3,
    };

    const queued = mergeQueuedWrite(mergeQueuedWrite([], first), other);
    const next = mergeQueuedWrite(queued, update);

    expect(next).toHaveLength(2);
    const set0 = next.find((w) => w.payload.setIndex === 0);
    expect(set0.payload.entry.completed).toBe(false);
    expect(set0.createdAt).toBe(3);
  });
});

describe('decideWriteOutcome', () => {
  it('acks a successful write', () => {
    expect(decideWriteOutcome({ online: true, result: { id: '1' }, error: null })).toBe('ack');
  });

  it('queues when the browser is offline', () => {
    expect(decideWriteOutcome({ online: false, result: null, error: null })).toBe('queue');
  });

  it('queues a network error even if onLine is still true', () => {
    expect(decideWriteOutcome({
      online: true,
      result: null,
      error: new TypeError('Failed to fetch'),
    })).toBe('queue');
  });

  it('fails a real database miss while online', () => {
    expect(decideWriteOutcome({
      online: true,
      result: null,
      error: { message: 'duplicate key value' },
    })).toBe('fail');
  });
});

describe('decideWriteOutcome with repository errors', () => {
  it('queues a classified network error while the browser says online', () => {
    expect(decideWriteOutcome({ online: true, result: null, error: writeError('network', 'TypeError: Load failed') })).toBe('queue');
  });

  it('asks for a new sign-in on an auth error and does not queue it', () => {
    expect(decideWriteOutcome({ online: true, result: null, error: writeError('auth', 'JWT expired', 'PGRST301') })).toBe('reauth');
  });

  it('fails a classified db error', () => {
    expect(decideWriteOutcome({ online: true, result: null, error: writeError('db', 'rls', '42501') })).toBe('fail');
  });

  it('still queues an auth error when the browser is offline', () => {
    expect(decideWriteOutcome({ online: false, result: null, error: writeError('auth') })).toBe('queue');
  });
});

describe('flushQueue', () => {
  it('removes writes that execute successfully', async () => {
    const queue = mergeQueuedWrite([], {
      type: WRITE_TYPES.LOG_SET,
      payload: { userId: 'u1', gymId: 'g1', week: 1, day: 'Monday', exerciseIndex: 0, setIndex: 0 },
      createdAt: 1,
    });

    const result = await flushQueue(queue, {
      execute: async () => ({ id: 'ok' }),
      isOnline: () => true,
    });

    expect(result.flushed).toHaveLength(1);
    expect(result.remaining).toEqual([]);
    expect(result.failed).toEqual([]);
  });

  it('stops and keeps the rest when the network drops mid-flush', async () => {
    const a = {
      type: WRITE_TYPES.LOG_SET,
      payload: { userId: 'u1', gymId: 'g1', week: 1, day: 'Monday', exerciseIndex: 0, setIndex: 0 },
      createdAt: 1,
    };
    const b = {
      type: WRITE_TYPES.LOG_SET,
      payload: { userId: 'u1', gymId: 'g1', week: 1, day: 'Monday', exerciseIndex: 0, setIndex: 1 },
      createdAt: 2,
    };
    const queue = mergeQueuedWrite(mergeQueuedWrite([], a), b);
    let calls = 0;

    const result = await flushQueue(queue, {
      execute: async () => {
        calls += 1;
        if (calls === 1) return { id: 'ok' };
        throw writeError('network', 'TypeError: Load failed');
      },
      isOnline: () => true,
    });

    expect(result.flushed).toHaveLength(1);
    expect(result.remaining).toHaveLength(1);
    expect(result.remaining[0].payload.setIndex).toBe(1);
  });

  it('drops a hard failure so a bad row cannot block the queue', async () => {
    const queue = mergeQueuedWrite([], {
      type: WRITE_TYPES.LOG_SET,
      payload: { userId: 'u1', gymId: 'g1', week: 1, day: 'Monday', exerciseIndex: 0, setIndex: 0 },
      createdAt: 1,
    });

    const result = await flushQueue(queue, {
      execute: async () => null,
      isOnline: () => true,
    });

    expect(result.failed).toHaveLength(1);
    expect(result.remaining).toEqual([]);
  });

  it('drops an item the database rejected, as the repository error says', async () => {
    const queue = mergeQueuedWrite([], {
      type: WRITE_TYPES.LOG_SET,
      payload: { userId: 'u1', gymId: 'g1', week: 1, day: 'Monday', exerciseIndex: 0, setIndex: 0 },
      createdAt: 1,
    });

    const result = await flushQueue(queue, {
      execute: async () => { throw writeError('db', 'violates row-level security', '42501'); },
      isOnline: () => true,
    });

    expect(result.failed).toHaveLength(1);
    expect(result.remaining).toEqual([]);
  });

  it('keeps a network-failed item and everything behind it', async () => {
    const make = (setIndex) => ({
      type: WRITE_TYPES.LOG_SET,
      payload: { userId: 'u1', gymId: 'g1', week: 1, day: 'Monday', exerciseIndex: 0, setIndex },
      createdAt: setIndex,
    });
    const queue = mergeQueuedWrite(mergeQueuedWrite([], make(0)), make(1));

    const result = await flushQueue(queue, {
      execute: async () => { throw writeError('network', 'TypeError: Load failed'); },
      isOnline: () => true,
    });

    expect(result.remaining).toHaveLength(2);
    expect(result.failed).toEqual([]);
  });

  it('keeps writes queued when the session is expired instead of dropping the user\'s sets', async () => {
    const queue = mergeQueuedWrite([], {
      type: WRITE_TYPES.LOG_SET,
      payload: { userId: 'u1', gymId: 'g1', week: 1, day: 'Monday', exerciseIndex: 0, setIndex: 0 },
      createdAt: 1,
    });

    const result = await flushQueue(queue, {
      execute: async () => { throw writeError('auth', 'JWT expired', 'PGRST301'); },
      isOnline: () => true,
    });

    expect(result.remaining).toHaveLength(1);
    expect(result.failed).toEqual([]);
  });
});

describe('flushQueue blockedBy', () => {
  const queued = (setIndex) => ({
    type: WRITE_TYPES.LOG_SET,
    payload: { userId: 'u1', gymId: 'g1', week: 1, day: 'Monday', exerciseIndex: 0, setIndex },
    createdAt: setIndex,
  });
  const queue = mergeQueuedWrite(mergeQueuedWrite([], queued(0)), queued(1));

  it.each([
    ['a network error', () => { throw writeError('network', 'Load failed'); }, 'network'],
    ['an auth error', () => { throw writeError('auth', 'JWT expired', 'PGRST301'); }, 'auth'],
    ['a db error that drops the write', () => { throw writeError('db', 'rls', '42501'); }, null],
  ])('reports the cause when stopped by %s', async (_label, boom, expected) => {
    const result = await flushQueue(queue, { execute: async () => boom(), isOnline: () => true });
    expect(result.blockedBy).toBe(expected);
  });

  it('reports offline when the browser drops before or during a write', async () => {
    const before = await flushQueue(queue, { execute: async () => ({ ok: 1 }), isOnline: () => false });
    expect(before.blockedBy).toBe('offline');

    let online = true;
    const during = await flushQueue(queue, {
      execute: async () => { online = false; throw writeError('network', 'Load failed'); },
      isOnline: () => online,
    });
    expect(during.blockedBy).toBe('offline');
  });

  it('is null when everything synced', async () => {
    const result = await flushQueue(queue, { execute: async () => ({ ok: 1 }), isOnline: () => true });
    expect(result.blockedBy).toBeNull();
  });
});

describe('hasPendingWrite', () => {
  const payload = { userId: 'u1', gymId: 'g1', week: 1, day: 'Monday', exerciseIndex: 0, setIndex: 0 };
  const queue = mergeQueuedWrite([], { type: WRITE_TYPES.LOG_SET, payload, createdAt: 1 });

  it('finds a queued write by the key writeKey produces', () => {
    expect(hasPendingWrite(queue, writeKey(WRITE_TYPES.LOG_SET, payload))).toBe(true);
    expect(hasPendingWrite(queue, writeKey(WRITE_TYPES.LOG_SET, { ...payload, setIndex: 1 }))).toBe(false);
    expect(hasPendingWrite([], writeKey(WRITE_TYPES.LOG_SET, payload))).toBe(false);
  });

  it('sees a queued complete when an uncomplete arrives (shared key)', () => {
    const day = { userId: 'u1', gymId: 'g1', week: 1, day: 'Monday' };
    const completeQueue = mergeQueuedWrite([], { type: WRITE_TYPES.MARK_COMPLETE, payload: day, createdAt: 1 });
    expect(hasPendingWrite(completeQueue, writeKey(WRITE_TYPES.UNMARK_COMPLETE, day))).toBe(true);
  });
});

describe('reconcileQueueAfterFlush', () => {
  const entry = (setIndex, extra = {}) => ({
    type: WRITE_TYPES.LOG_SET,
    payload: { userId: 'u1', gymId: 'g1', week: 1, day: 'Monday', exerciseIndex: 0, setIndex },
    key: `logSet:u1:g1:1:Monday:0:${setIndex}`,
    createdAt: 100 + setIndex,
    token: `t${setIndex}`,
    ...extra,
  });

  it('removes the flushed and the failed entries and keeps the rest', () => {
    const stored = [entry(0), entry(1), entry(2)];
    const next = reconcileQueueAfterFlush(stored, { flushed: [entry(0)], failed: [entry(1)] });
    expect(next).toEqual([entry(2)]);
  });

  it('keeps a newer write for the same key that was enqueued during the flush', () => {
    const executing = entry(0);
    const replacement = entry(0, { token: 'newer', createdAt: 999 });
    expect(reconcileQueueAfterFlush([replacement], { flushed: [executing], failed: [] })).toEqual([replacement]);
  });

  it('keeps writes enqueued during the flush for other keys', () => {
    const added = entry(5);
    expect(reconcileQueueAfterFlush([entry(0), added], { flushed: [entry(0)], failed: [] })).toEqual([added]);
  });

  it('matches legacy entries without a token on key and createdAt', () => {
    const legacy = (createdAt) => {
      const { token: _token, ...rest } = entry(0, { createdAt });
      return rest;
    };
    expect(reconcileQueueAfterFlush([legacy(1)], { flushed: [legacy(1)], failed: [] })).toEqual([]);
    // Same key, different createdAt: a replacement, not the write that was executed.
    expect(reconcileQueueAfterFlush([legacy(2)], { flushed: [legacy(1)], failed: [] })).toEqual([legacy(2)]);
  });

  it('keeps a tokened replacement of a legacy entry that was executing', () => {
    const { token: _token, ...legacyRest } = entry(0, { createdAt: 1 });
    const replacement = entry(0, { createdAt: 1 });
    expect(reconcileQueueAfterFlush([replacement], { flushed: [legacyRest], failed: [] })).toEqual([replacement]);
  });

  it('leaves the queue alone when the flush finished nothing', () => {
    const stored = [entry(0)];
    expect(reconcileQueueAfterFlush(stored, { flushed: [], failed: [] })).toEqual(stored);
  });
});

describe('nextFlushDelayMs', () => {
  it.each([
    [0, 5000],
    [1, 15000],
    [2, 30000],
    [3, 60000],
    [4, 60000],
    [50, 60000],
    [-1, 5000],
    [Number.NaN, 5000],
    [undefined, 5000],
  ])('attempt %s waits %s ms', (attempt, expected) => {
    expect(nextFlushDelayMs(attempt)).toBe(expected);
  });
});
