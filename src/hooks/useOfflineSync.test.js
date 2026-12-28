import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '../test/hookHarness.js';

vi.mock('react', async () => (await import('../test/hookHarness.js')).fakeReact);
vi.mock('../lib/supabase', () => ({ db: {} }));

import { createWriteLanes } from '../lib/writeLanes';
import { createLocks, createStorage } from '../test/writeWorld.js';
import { useOfflineSync } from './useOfflineSync';

const networkError = () => Object.assign(new Error('Load failed'), { kind: 'network' });
const authError = () => Object.assign(new Error('JWT expired'), { kind: 'auth' });
const set = (setIndex) => ({
  kind: 'set', userId: 'u1', gymId: 'g1', week: 1, day: 'Monday', exerciseIndex: 0, setIndex,
  entry: { completed: true }, was: false,
});

const toast = { success: vi.fn(), warning: vi.fn() };
let doc;
let nav;
let send;
let lanes;

const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const mount = () => renderHook(() => useOfflineSync({ toast, userId: 'u1', lanes }));
/** A write already waiting on the phone when the hook mounts. */
async function queued(setIndex = 0) {
  nav.onLine = false;
  await lanes.press([set(setIndex)]);
  nav.onLine = true;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.stubGlobal('window', new EventTarget());
  doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  vi.stubGlobal('document', doc);
  nav = { onLine: true };
  vi.stubGlobal('navigator', nav);
  const storage = createStorage();
  const locks = createLocks().forTab('a');
  send = vi.fn(async () => ({ id: 1 }));
  lanes = createWriteLanes({ storage: () => storage, locks: () => locks, send: (...args) => send(...args) });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('useOfflineSync while online', () => {
  it('retries after 5 s, then 15 s, 30 s and every 60 s without any online or visibility event', async () => {
    await queued();
    send.mockRejectedValue(networkError());
    mount();
    await tick();
    expect(send).toHaveBeenCalledTimes(1);

    await tick(4999);
    expect(send).toHaveBeenCalledTimes(1);
    for (const [wait, calls] of [[1, 2], [15000, 3], [30000, 4], [60000, 5], [60000, 6]]) {
      await tick(wait);
      expect(send).toHaveBeenCalledTimes(calls);
    }
  });

  it('stops the timer once nothing is waiting, and says the sets are synced', async () => {
    await queued();
    send.mockRejectedValueOnce(networkError());
    const view = mount();
    await tick();
    expect(view.result.current.pending).toBe(1);

    await tick(5000);

    expect(send).toHaveBeenCalledTimes(2);
    expect(view.result.current.pending).toBe(0);
    expect(toast.success).toHaveBeenCalledWith('Synced your gym sets.');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('starts the backoff over after something got through', async () => {
    await queued(0);
    send.mockRejectedValue(networkError());
    mount();
    await tick();
    await tick(5000); // retry 1
    expect(send).toHaveBeenCalledTimes(2);

    send.mockResolvedValueOnce({ id: 1 });
    await queued(1);
    await tick(15000); // retry 2: the first write goes, the second does not
    expect(send).toHaveBeenCalledTimes(4);

    await tick(4999);
    expect(send).toHaveBeenCalledTimes(4);
    await tick(1);
    expect(send).toHaveBeenCalledTimes(5);
  });

  it('starts the retry clock for a write that fails after the mount found nothing to do', async () => {
    mount();
    await tick();
    expect(vi.getTimerCount()).toBe(0);
    send.mockRejectedValueOnce(networkError());

    lanes.press([set(0)]);
    await tick(5000);

    expect(send).toHaveBeenCalledTimes(2);
    expect(lanes.status('u1').total).toBe(0);
  });

  it('shows nothing as waiting while a tap is merely on its way', async () => {
    send.mockReturnValue(new Promise(() => {}));
    const view = mount();

    lanes.press([set(0)]);
    await tick(1000);

    expect(view.result.current.pending).toBe(0);
  });

  it('does not schedule a retry when the session is gone, and clears the block once it works', async () => {
    await queued();
    send.mockRejectedValueOnce(authError());
    const view = mount();
    await tick();

    expect(view.result.current.blocked).toBe('auth');
    await tick(5 * 60000);
    expect(send).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new Event('online'));
    await tick();
    expect(view.result.current.blocked).toBeNull();
    expect(view.result.current.pending).toBe(0);
  });

  it('keeps the timer off while the browser is offline', async () => {
    await queued();
    nav.onLine = false;
    mount();
    await tick();

    expect(vi.getTimerCount()).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });

  it('drops a pending timer when the tab is hidden and sends when it is visible again', async () => {
    await queued();
    send.mockRejectedValue(networkError());
    mount();
    await tick();
    expect(vi.getTimerCount()).toBe(1);

    doc.visibilityState = 'hidden';
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(vi.getTimerCount()).toBe(0);

    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
    await tick();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('clears the timer on unmount', async () => {
    await queued();
    send.mockRejectedValue(networkError());
    const view = mount();
    await tick();
    expect(vi.getTimerCount()).toBe(1);

    view.unmount();

    expect(vi.getTimerCount()).toBe(0);
  });
});
