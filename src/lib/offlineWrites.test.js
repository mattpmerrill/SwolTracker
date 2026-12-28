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
import { executeQueuedWrite } from './offlineWrites';

const base = { userId: 'u1', gymId: 'g1', week: 1, day: 'Monday' };
const signal = new AbortController().signal;

beforeEach(() => {
  for (const fn of Object.values(db)) fn.mockReset().mockResolvedValue({ id: 1 });
});

describe('executeQueuedWrite', () => {
  it.each([
    [{ kind: 'set', exerciseIndex: 0, setIndex: 1, exerciseName: 'Bench', entry: { completed: true } }, 'logSet', [0, 1, 'Bench', { completed: true }]],
    [{ kind: 'finish', completionType: 'partial', loggedSets: 1, plannedSets: 3 }, 'markWorkoutComplete', ['partial', 1, 3]],
    [{ kind: 'reopen' }, 'unmarkWorkoutComplete', []],
    [{ kind: 'skip', reason: 'ill' }, 'logMissedDay', ['ill']],
    [{ kind: 'unskip' }, 'clearMissedDay', []],
  ])('sends %o as one request', async (op, method, rest) => {
    await executeQueuedWrite({ ...base, ...op }, { signal });

    expect(db[method]).toHaveBeenCalledWith('u1', 'g1', 1, 'Monday', ...rest, { signal });
    expect(Object.values(db).filter((fn) => fn.mock.calls.length)).toHaveLength(1);
  });

  it('lets a repository error through so the lane can read its kind', async () => {
    db.logSet.mockRejectedValue(Object.assign(new Error('x'), { kind: 'network' }));

    await expect(executeQueuedWrite({ ...base, kind: 'set' })).rejects.toMatchObject({ kind: 'network' });
  });

  it('does not send an operation it does not know', async () => {
    await expect(executeQueuedWrite({ ...base, kind: 'other' })).resolves.toBeNull();
  });
});
