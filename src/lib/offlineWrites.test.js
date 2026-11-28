import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./supabase', () => ({
  db: {
    logSet: vi.fn(),
    markWorkoutComplete: vi.fn(),
    unmarkWorkoutComplete: vi.fn(),
    logMissedDay: vi.fn(),
    clearMissedDay: vi.fn(),
  },
}));

import { db } from './supabase';
import { WRITE_TYPES, flushQueue, mergeQueuedWrite } from './offlineQueue';
import { executeQueuedWrite } from './offlineWrites';
import { RepositoryWriteError } from './writeErrors';

const base = { userId: 'u1', gymId: 'g1', week: 1, day: 'Monday' };
const logSetItem = (setIndex) => ({
  type: WRITE_TYPES.LOG_SET,
  payload: { ...base, exerciseIndex: 0, setIndex, exerciseName: 'Bench', entry: { completed: true } },
  createdAt: setIndex,
});
const failure = (kind, code = '') => new RepositoryWriteError('logSet', { kind, code, message: kind });

beforeEach(() => {
  for (const fn of Object.values(db)) fn.mockReset();
});

describe('executeQueuedWrite', () => {
  it('lets a repository error through so the caller can read its kind', async () => {
    db.logSet.mockRejectedValue(failure('network'));
    await expect(executeQueuedWrite(logSetItem(0))).rejects.toMatchObject({ kind: 'network' });
  });

  it('stops a completion replay at the first failed set and never marks the day complete', async () => {
    db.logSet.mockRejectedValueOnce(failure('network'));
    const item = {
      type: WRITE_TYPES.MARK_COMPLETE,
      payload: {
        ...base,
        missingSetLogs: [
          { exerciseIndex: 0, setIndex: 0, exerciseName: 'Bench', logData: {} },
          { exerciseIndex: 0, setIndex: 1, exerciseName: 'Bench', logData: {} },
        ],
        completionType: 'full',
        loggedSets: 2,
        plannedSets: 2,
      },
    };

    await expect(executeQueuedWrite(item)).rejects.toMatchObject({ kind: 'network' });

    expect(db.logSet).toHaveBeenCalledTimes(1);
    expect(db.markWorkoutComplete).not.toHaveBeenCalled();
  });

  it('reports success for deletes as a truthy result', async () => {
    db.unmarkWorkoutComplete.mockResolvedValue(true);
    db.clearMissedDay.mockResolvedValue(true);
    await expect(executeQueuedWrite({ type: WRITE_TYPES.UNMARK_COMPLETE, payload: base })).resolves.toEqual({ ok: true });
    await expect(executeQueuedWrite({ type: WRITE_TYPES.CLEAR_MISSED, payload: base })).resolves.toEqual({ ok: true });
  });
});

describe('flushQueue driven by executeQueuedWrite', () => {
  const queueOf = (...items) => items.reduce((queue, item) => mergeQueuedWrite(queue, item), []);

  it('keeps an item whose write failed on the network', async () => {
    db.logSet.mockRejectedValue(failure('network'));
    const result = await flushQueue(queueOf(logSetItem(0), logSetItem(1)), {
      execute: executeQueuedWrite,
      isOnline: () => true,
    });
    expect(result.remaining).toHaveLength(2);
    expect(result.failed).toEqual([]);
  });

  it('drops an item the database rejected and carries on with the rest', async () => {
    db.logSet
      .mockRejectedValueOnce(failure('db', '42501'))
      .mockResolvedValueOnce({ id: 'l2' });
    const result = await flushQueue(queueOf(logSetItem(0), logSetItem(1)), {
      execute: executeQueuedWrite,
      isOnline: () => true,
    });
    expect(result.failed).toHaveLength(1);
    expect(result.flushed).toHaveLength(1);
    expect(result.remaining).toEqual([]);
  });
});
