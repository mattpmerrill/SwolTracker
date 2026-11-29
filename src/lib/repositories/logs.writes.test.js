import { describe, expect, it, vi } from 'vitest';
import { createLogsRepo } from './logs';
import { decideWriteOutcome } from '../offlineQueue';

/**
 * Supabase double whose terminal call (`.single()` or awaiting the chain) walks a script of
 * responses, so a test can say "401 first, success on the replay". The shared mockSupabase helper
 * answers every call identically, which cannot express that.
 */
function scriptedClient(responses, { refreshSession } = {}) {
  const script = [...responses];
  const next = vi.fn(async () => script.shift() ?? { data: null, error: null });
  const chain = {};
  for (const m of ['select', 'upsert', 'delete', 'eq']) chain[m] = vi.fn(() => chain);
  chain.single = next;
  chain.then = (resolve, reject) => next().then(resolve, reject);
  const client = { from: vi.fn(() => chain) };
  if (refreshSession) client.auth = { refreshSession };
  return { client, attempts: next };
}

const NETWORK = { data: null, error: { message: 'TypeError: Load failed' } };
const JWT_EXPIRED = {
  data: null,
  error: { message: 'JWT expired', code: 'PGRST301', details: null, hint: null },
  status: 401,
};
const RLS_DENIED = {
  data: null,
  error: { message: 'new row violates row-level security policy for table "workout_logs"', code: '42501' },
  status: 403,
};
const ROW = { data: { id: 'l1' }, error: null, status: 201 };

const setArgs = ['u1', 'g1', 1, 'Monday', 0, 0, 'Bench', { prescribedWeight: 185, prescribedReps: 5 }];

describe('logSet write failures', () => {
  it('rejects a failed fetch as a network error, which the caller queues instead of rolling back', async () => {
    const { client } = scriptedClient([NETWORK]);
    const repo = createLogsRepo(client);

    // Before the fix logSet resolved null here, and decideWriteOutcome answered 'fail' for a
    // null result with no error, so a flaky connection un-logged the set.
    const failure = await repo.logSet(...setArgs).then(() => null, (error) => error);

    expect(failure).toMatchObject({ kind: 'network', code: '', message: 'TypeError: Load failed' });
    expect(decideWriteOutcome({ online: true, result: null, error: failure })).toBe('queue');
  });

  it('refreshes an expired session once and replays the write', async () => {
    const refreshSession = vi.fn(async () => ({ data: { session: {} }, error: null }));
    const { client, attempts } = scriptedClient([JWT_EXPIRED, ROW], { refreshSession });
    const repo = createLogsRepo(client);

    await expect(repo.logSet(...setArgs)).resolves.toEqual({ id: 'l1' });

    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(attempts).toHaveBeenCalledTimes(2);
  });

  it('gives up with an auth error when the session cannot be refreshed', async () => {
    const refreshSession = vi.fn(async () => ({
      data: { session: null },
      error: { message: 'Invalid Refresh Token: Refresh Token Not Found', status: 400 },
    }));
    const { client, attempts } = scriptedClient([JWT_EXPIRED, ROW], { refreshSession });
    const repo = createLogsRepo(client);

    await expect(repo.logSet(...setArgs)).rejects.toMatchObject({ kind: 'auth', code: 'PGRST301', status: 401 });

    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(attempts).toHaveBeenCalledTimes(1);
  });

  it('does not loop when the replay is rejected again', async () => {
    const refreshSession = vi.fn(async () => ({ data: {}, error: null }));
    const { client, attempts } = scriptedClient([JWT_EXPIRED, JWT_EXPIRED, ROW], { refreshSession });
    const repo = createLogsRepo(client);

    await expect(repo.logSet(...setArgs)).rejects.toMatchObject({ kind: 'auth' });

    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(attempts).toHaveBeenCalledTimes(2);
  });

  it('lets the caller queue when the refresh itself dies on the network', async () => {
    const refreshSession = vi.fn(async () => ({ data: {}, error: { message: 'Failed to fetch' } }));
    const { client } = scriptedClient([JWT_EXPIRED], { refreshSession });
    const repo = createLogsRepo(client);

    await expect(repo.logSet(...setArgs)).rejects.toMatchObject({ kind: 'network' });
  });

  it('rejects an RLS denial as a db error with its code, without refreshing or retrying', async () => {
    const refreshSession = vi.fn();
    const { client, attempts } = scriptedClient([RLS_DENIED, ROW], { refreshSession });
    const repo = createLogsRepo(client);

    await expect(repo.logSet(...setArgs)).rejects.toMatchObject({ kind: 'db', code: '42501', status: 403 });

    expect(refreshSession).not.toHaveBeenCalled();
    expect(attempts).toHaveBeenCalledTimes(1);
  });
});

describe('every write throws instead of returning null/false', () => {
  const writes = [
    ['logSet', (repo) => repo.logSet(...setArgs)],
    ['markWorkoutComplete', (repo) => repo.markWorkoutComplete('u1', 'g1', 1, 'Monday', 'full', 5, 5)],
    ['unmarkWorkoutComplete', (repo) => repo.unmarkWorkoutComplete('u1', 'g1', 1, 'Monday')],
    ['logMissedDay', (repo) => repo.logMissedDay('u1', 'g1', 1, 'Monday', 'travel')],
    ['clearMissedDay', (repo) => repo.clearMissedDay('u1', 'g1', 1, 'Monday')],
  ];

  it.each(writes)('%s carries the operation, kind and code of the failure', async (operation, run) => {
    const { client } = scriptedClient([RLS_DENIED]);
    const failure = await run(createLogsRepo(client)).then(() => null, (error) => error);

    expect(failure).toMatchObject({ name: 'RepositoryWriteError', operation, kind: 'db', code: '42501' });
    expect(failure.cause).toBe(RLS_DENIED.error);
  });

  it.each(writes)('%s retries once after an expired session', async (operation, run) => {
    const refreshSession = vi.fn(async () => ({ data: {}, error: null }));
    const { client, attempts } = scriptedClient([JWT_EXPIRED, ROW], { refreshSession });

    await run(createLogsRepo(client));

    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(attempts).toHaveBeenCalledTimes(2);
  });

  it('keeps the success contract: the row for upserts, true for deletes', async () => {
    const repo = createLogsRepo(scriptedClient([ROW, ROW, ROW, ROW, ROW]).client);
    await expect(repo.logSet(...setArgs)).resolves.toEqual({ id: 'l1' });
    await expect(repo.markWorkoutComplete('u1', 'g1', 1, 'Monday')).resolves.toEqual({ id: 'l1' });
    await expect(repo.logMissedDay('u1', 'g1', 1, 'Monday')).resolves.toEqual({ id: 'l1' });
    await expect(repo.unmarkWorkoutComplete('u1', 'g1', 1, 'Monday')).resolves.toBe(true);
    await expect(repo.clearMissedDay('u1', 'g1', 1, 'Monday')).resolves.toBe(true);
  });
});
