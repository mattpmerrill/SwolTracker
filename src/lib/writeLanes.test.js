import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./supabase', () => ({ db: {} }));

import { createWriteLanes } from './writeLanes';
import { createLocks, createStorage } from '../test/writeWorld.js';

const set = (setIndex, day = 'Monday') => ({
  kind: 'set', userId: 'u1', gymId: 'g1', week: 2, day, exerciseIndex: 0, setIndex,
  entry: { completed: true, actualWeight: 185 }, was: false,
});
const authError = () => Object.assign(new Error('JWT expired'), { kind: 'auth' });

let storage;
let locks;

beforeEach(() => {
  vi.useFakeTimers();
  storage = createStorage();
  locks = createLocks();
});
afterEach(() => vi.useRealTimers());

const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
function lanesFor(tabId, send, extra = {}) {
  const api = locks.forTab(tabId);
  return createWriteLanes({ storage: () => storage, locks: () => api, send, tabId, isOnline: () => true, ...extra });
}

describe('createWriteLanes', () => {
  it('answers a press that another tab sent before this one got the lane', async () => {
    let grant;
    const late = { request: (_name, _options, run) => new Promise((done) => { grant = () => done(run({})); }) };
    const slow = createWriteLanes({ storage: () => storage, locks: () => late, send: vi.fn(), tabId: 'a', isOnline: () => true });
    const other = lanesFor('b', async () => ({ id: 1 }));

    const pressed = slow.press([set(0)]);
    await other.flush();
    grant();

    await expect(pressed).resolves.toMatchObject({ status: 'saved' });
  });

  it('gives up on a send with no answer, keeps the write and sends it again', async () => {
    const signals = [];
    const send = vi.fn((_op, { signal }) => { signals.push(signal); return new Promise(() => {}); });
    const lanes = lanesFor('a', send);

    const pressed = lanes.press([set(0)]);
    await tick(20000);

    await expect(pressed).resolves.toMatchObject({ status: 'queued', reason: 'network' });
    expect(signals[0].aborted).toBe(true);
    send.mockResolvedValue({ id: 1 });
    await lanes.flush();
    expect(lanes.status('u1').total).toBe(0);
  });

  it('keeps a write the server was too busy for, and drops one it refuses', async () => {
    const send = vi.fn().mockRejectedValueOnce(Object.assign(new Error('unavailable'), { status: 503 }));
    const lanes = lanesFor('a', send);
    await expect(lanes.press([set(0)])).resolves.toMatchObject({ status: 'queued' });

    send.mockRejectedValue(Object.assign(new Error('denied'), { code: '42501', status: 403 }));
    await lanes.flush();
    expect(lanes.status('u1').total).toBe(0);
  });

  it('stops asking for a sign-in once any write goes through', async () => {
    const send = vi.fn().mockRejectedValueOnce(authError()).mockResolvedValue({ id: 1 });
    const lanes = lanesFor('a', send);
    await lanes.press([set(0)]);
    expect(lanes.status('u1').blocked).toBe('auth');

    await lanes.press([set(0, 'Tuesday')]);

    expect(lanes.status('u1').blocked).toBeNull();
  });

  it('leaves another account\'s writes until it signs in again', async () => {
    let online = false;
    const send = vi.fn(async () => ({ id: 1 }));
    const lanes = lanesFor('a', send, { isOnline: () => online });
    await lanes.press([set(0)]);
    online = true;

    lanes.setUser('someone-else');
    await lanes.flush();
    expect(send).not.toHaveBeenCalled();

    lanes.setUser('u1');
    await lanes.flush();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('says synced only when nothing in the batch was refused', async () => {
    let online = false;
    const send = vi.fn(async () => ({ id: 1 }));
    const lanes = lanesFor('a', send, { isOnline: () => online });
    const seen = [];
    lanes.subscribe((event) => seen.push(event.type));

    await lanes.press([set(0)]);
    await lanes.press([set(1)]);
    online = true;
    send.mockRejectedValueOnce(Object.assign(new Error('denied'), { status: 403 }));
    await lanes.flush();
    expect(seen).not.toContain('synced');

    online = false;
    await lanes.press([set(2)]);
    online = true;
    await lanes.flush();
    expect(seen.filter((type) => type === 'synced')).toHaveLength(1);
  });

  it('still sends when the browser refuses the Web Locks call', async () => {
    const send = vi.fn(async () => ({ id: 1 }));
    const refusing = { request: async () => { throw new Error('SecurityError'); } };
    const lanes = createWriteLanes({ storage: () => storage, locks: () => refusing, send, tabId: 'a', isOnline: () => true });

    const pressed = lanes.press([set(0)]);
    await tick(50);

    await expect(pressed).resolves.toMatchObject({ status: 'saved' });
  });

  describe('without Web Locks', () => {
    const bare = (tabId, send) => createWriteLanes({ storage: () => storage, locks: () => undefined, send, tabId, isOnline: () => true });

    it('lets one tab at a time send a day', async () => {
      const first = vi.fn(() => new Promise(() => {}));
      const second = vi.fn(async () => ({ id: 1 }));
      bare('a', first).press([set(0)]);
      await tick(50);

      const pressed = bare('b', second).press([set(1)]);
      await tick(50);

      await expect(pressed).resolves.toMatchObject({ status: 'queued', reason: 'busy' });
      expect(first).toHaveBeenCalledTimes(1);
      expect(second).not.toHaveBeenCalled();
    });

    it('goes back to retrying when a day it could not sign in to is held by another tab', async () => {
      const send = vi.fn().mockRejectedValue(authError());
      const lanes = bare('a', send);
      lanes.press([set(0)]);
      await tick(50);
      expect(lanes.status('u1').blocked).toBe('auth');

      storage.setItem('swoltracker-lease:lane:u1:g1:2:Monday', JSON.stringify({ owner: 'closed', until: Date.now() + 30000 }));
      await lanes.flush();

      expect(lanes.status('u1').blocked).toBeNull();
    });

    it('takes over the lease of a tab that never let go, once it has expired', async () => {
      bare('a', () => new Promise(() => {})).press([set(0)]);
      await tick(10);
      storage.setItem('swoltracker-lease:lane:u1:g1:2:Monday', JSON.stringify({ owner: 'closed', until: Date.now() + 30000 }));
      const send = vi.fn(async () => ({ id: 1 }));
      const lanes = bare('b', send);
      await tick(31000);

      const flushed = lanes.flush();
      await tick(50);
      await flushed;

      expect(send).toHaveBeenCalled();
    });
  });
});
