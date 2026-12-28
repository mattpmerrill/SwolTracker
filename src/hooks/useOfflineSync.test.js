import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '../test/hookHarness.js';

vi.mock('react', async () => (await import('../test/hookHarness.js')).fakeReact);
vi.mock('../lib/offlineWrites', () => ({ executeQueuedWrite: vi.fn() }));

import { executeQueuedWrite } from '../lib/offlineWrites';
import { WRITE_TYPES, enqueueWrite, loadQueue, requestFlush } from '../lib/offlineQueue';
import { RepositoryWriteError } from '../lib/writeErrors';
import { runInTurn } from '../lib/dayWrites';
import { useOfflineSync } from './useOfflineSync';

const networkError = () => new RepositoryWriteError('logSet', { kind: 'network', message: 'Load failed' });
const authError = () => new RepositoryWriteError('logSet', { kind: 'auth', message: 'JWT expired', code: 'PGRST301' });

const setWrite = (setIndex, completed = true) => ({
  type: WRITE_TYPES.LOG_SET,
  payload: {
    userId: 'u1', gymId: 'g1', week: 1, day: 'Monday', exerciseIndex: 0, setIndex, entry: { completed },
  },
});

// A call that stays in flight until the test settles it, to hold a flush open on `await execute`.
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const toast = { success: vi.fn(), warning: vi.fn() };
let doc;

function mount() {
  return renderHook(() => useOfflineSync({ toast }));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  const store = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  });
  vi.stubGlobal('window', new EventTarget());
  doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('navigator', { onLine: true });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('useOfflineSync and a write still being sent directly', () => {
  it('waits for it before sending what was queued behind it', async () => {
    const direct = deferred();
    const sent = runInTurn('u1-1-Monday', () => direct.promise);
    enqueueWrite(setWrite(0));
    executeQueuedWrite.mockResolvedValue({ ok: true });
    mount();
    await vi.advanceTimersByTimeAsync(0);
    expect(executeQueuedWrite).not.toHaveBeenCalled();

    direct.resolve();
    await sent;
    await vi.advanceTimersByTimeAsync(0);

    expect(executeQueuedWrite).toHaveBeenCalledTimes(1);
    expect(loadQueue()).toEqual([]);
  });
});

describe('useOfflineSync reconcile after a flush', () => {
  it('keeps a write for a new key that was enqueued while the flush was awaiting the network', async () => {
    enqueueWrite(setWrite(0));
    const inFlight = deferred();
    executeQueuedWrite.mockReturnValueOnce(inFlight.promise);
    const view = mount();
    expect(executeQueuedWrite).toHaveBeenCalledTimes(1);

    enqueueWrite(setWrite(1));
    inFlight.resolve({ ok: true });
    await vi.advanceTimersByTimeAsync(0);

    expect(loadQueue().map((w) => w.payload.setIndex)).toEqual([1]);
    expect(view.result.current.pending).toBe(1);
  });

  it('keeps the newer write for the same key and drops the older one that was executing', async () => {
    enqueueWrite(setWrite(0, true));
    const inFlight = deferred();
    executeQueuedWrite.mockReturnValueOnce(inFlight.promise);
    mount();

    enqueueWrite(setWrite(0, false));
    inFlight.resolve({ ok: true });
    await vi.advanceTimersByTimeAsync(0);

    const stored = loadQueue();
    expect(stored).toHaveLength(1);
    expect(stored[0].payload.entry.completed).toBe(false);
  });
});

describe('useOfflineSync retry while online', () => {
  it('retries after 5 s, then 15 s, 30 s and every 60 s without any online or visibility event', async () => {
    enqueueWrite(setWrite(0));
    executeQueuedWrite.mockRejectedValue(networkError());
    mount();
    await vi.advanceTimersByTimeAsync(0);
    expect(executeQueuedWrite).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(4999);
    expect(executeQueuedWrite).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(executeQueuedWrite).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(15000);
    expect(executeQueuedWrite).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(30000);
    expect(executeQueuedWrite).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(60000);
    expect(executeQueuedWrite).toHaveBeenCalledTimes(5);
    await vi.advanceTimersByTimeAsync(60000);
    expect(executeQueuedWrite).toHaveBeenCalledTimes(6);
  });

  it('stops the timer once a flush empties the queue', async () => {
    enqueueWrite(setWrite(0));
    executeQueuedWrite.mockRejectedValueOnce(networkError()).mockResolvedValue({ ok: true });
    const view = mount();
    await vi.advanceTimersByTimeAsync(5000);

    expect(executeQueuedWrite).toHaveBeenCalledTimes(2);
    expect(loadQueue()).toEqual([]);
    expect(view.result.current.pending).toBe(0);
    expect(toast.success).toHaveBeenCalledWith('Synced your gym sets.');
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(10 * 60000);
    expect(executeQueuedWrite).toHaveBeenCalledTimes(2);
  });

  it('starts the backoff over after a flush that synced at least one write', async () => {
    enqueueWrite(setWrite(0));
    enqueueWrite(setWrite(1));
    executeQueuedWrite.mockRejectedValue(networkError());
    mount();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(5000); // retry 1
    expect(executeQueuedWrite).toHaveBeenCalledTimes(2);

    // Next pass: the first write syncs, the second still fails.
    executeQueuedWrite.mockResolvedValueOnce({ ok: true }).mockRejectedValue(networkError());
    await vi.advanceTimersByTimeAsync(15000);
    expect(executeQueuedWrite).toHaveBeenCalledTimes(4);

    await vi.advanceTimersByTimeAsync(4999);
    expect(executeQueuedWrite).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(1);
    expect(executeQueuedWrite).toHaveBeenCalledTimes(5);
  });

  it('starts the retry clock when a write is queued after the mount flush found nothing to do', async () => {
    mount();
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);

    executeQueuedWrite.mockRejectedValue(networkError());
    enqueueWrite(setWrite(0));
    await vi.advanceTimersByTimeAsync(5000);

    expect(executeQueuedWrite).toHaveBeenCalledTimes(1);
  });

  it('does not schedule a retry when the flush was blocked by an expired session', async () => {
    enqueueWrite(setWrite(0));
    executeQueuedWrite.mockRejectedValue(authError());
    const view = mount();
    await vi.advanceTimersByTimeAsync(0);

    expect(view.result.current.blocked).toBe('auth');
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(5 * 60000);
    expect(executeQueuedWrite).toHaveBeenCalledTimes(1);
  });

  it('tries again on an explicit flush request after an auth block and clears the block when it works', async () => {
    enqueueWrite(setWrite(0));
    executeQueuedWrite.mockRejectedValueOnce(authError()).mockResolvedValue({ ok: true });
    const view = mount();
    await vi.advanceTimersByTimeAsync(0);
    expect(view.result.current.blocked).toBe('auth');

    requestFlush();
    await vi.advanceTimersByTimeAsync(0);

    expect(view.result.current.blocked).toBeNull();
    expect(loadQueue()).toEqual([]);
  });

  it('keeps the timer off while the browser is offline or the tab is hidden', async () => {
    enqueueWrite(setWrite(0));
    vi.stubGlobal('navigator', { onLine: false });
    mount();
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(executeQueuedWrite).not.toHaveBeenCalled();
  });

  it('drops a pending timer when the tab is hidden and flushes when it is visible again', async () => {
    enqueueWrite(setWrite(0));
    executeQueuedWrite.mockRejectedValue(networkError());
    mount();
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(1);

    doc.visibilityState = 'hidden';
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(vi.getTimerCount()).toBe(0);

    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(executeQueuedWrite).toHaveBeenCalledTimes(2);
  });

  it('clears the timer on unmount', async () => {
    enqueueWrite(setWrite(0));
    executeQueuedWrite.mockRejectedValue(networkError());
    const view = mount();
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(1);

    view.unmount();

    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('useOfflineSync flush requests', () => {
  it('runs exactly one follow-up flush for many requests made during one flush', async () => {
    enqueueWrite(setWrite(0));
    const first = deferred();
    executeQueuedWrite.mockReturnValueOnce(first.promise).mockRejectedValue(networkError());
    mount();
    expect(executeQueuedWrite).toHaveBeenCalledTimes(1);

    requestFlush();
    requestFlush();
    requestFlush();
    expect(executeQueuedWrite).toHaveBeenCalledTimes(1);

    first.reject(networkError());
    await vi.advanceTimersByTimeAsync(0);

    expect(executeQueuedWrite).toHaveBeenCalledTimes(2);
  });

  it('flushes right away on a request when idle', async () => {
    mount();
    await vi.advanceTimersByTimeAsync(0);
    enqueueWrite(setWrite(0));
    executeQueuedWrite.mockResolvedValue({ ok: true });

    requestFlush();
    await vi.advanceTimersByTimeAsync(0);

    expect(executeQueuedWrite).toHaveBeenCalledTimes(1);
    expect(loadQueue()).toEqual([]);
  });
});
