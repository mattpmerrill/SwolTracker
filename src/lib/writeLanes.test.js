import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./supabase', () => ({ db: {} }));

import { createWriteLanes } from './writeLanes';
import { createLocks, createStorage } from '../test/writeWorld.js';

const set = (setIndex, day = 'Monday') => ({
  kind: 'set', userId: 'u1', gymId: 'g1', week: 2, day, exerciseIndex: 0, setIndex,
  entry: { completed: true, actualWeight: 185 }, was: false,
});
const LEASE = 'swoltracker-lease:lane:u1:g1:2:Monday';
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

  it.each([1, 2])('never leaves a finish counting a refused set, however far it got (%i removals)', async (removals) => {
    const refusal = Object.assign(new Error('denied'), { code: '42501', status: 403 });
    const send = vi.fn(async (op) => { if (op.kind === 'set') throw refusal; return { id: 1 }; });
    let left = removals;
    const { removeItem } = storage;
    // The page is killed after this many queue entries have been taken off.
    storage.removeItem = (key) => {
      if (key.startsWith('swoltracker-outbox:')) {
        if (left <= 0) throw new Error('killed');
        left -= 1;
      }
      removeItem(key);
    };
    lanesFor('a', send).press([set(0), { kind: 'finish', userId: 'u1', gymId: 'g1', week: 2, day: 'Monday', completionType: 'full', slots: { '0:0': true } }]);
    await tick();
    storage.removeItem = removeItem;
    locks.release('a');
    send.mockClear();

    const reopened = lanesFor('b', send);
    await reopened.flush();

    expect(send.mock.calls.map(([op]) => op.kind)).not.toContain('finish');
  });

  it('records each set as its reply arrives, not when the slowest of the batch does', async () => {
    const replies = [];
    const lanes = lanesFor('a', () => new Promise((resolve) => { replies.push(resolve); }));
    const before = lanes.checkpoint();
    lanes.press([set(0), set(1)]);
    await tick();

    replies[0]({ id: 1 });
    await tick();

    expect(lanes.checkpoint().size).toBe(before.size + 1);
    expect(lanes.status('u1').total).toBe(1);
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

    it('lets one tab at a time send a day, and says so when the wait goes on', async () => {
      const first = vi.fn(() => new Promise(() => {}));
      const second = vi.fn(async () => ({ id: 1 }));
      bare('a', first).press([set(0)]);
      await tick(50);

      const pressed = bare('b', second).press([set(1)]);
      await tick(6000);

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

      storage.setItem(LEASE, JSON.stringify({ owner: 'other', beat: 1 }));
      await lanes.flush();
      await tick(6000);

      expect(lanes.status('u1')).toMatchObject({ blocked: null, busy: true });
    });

    it.each([-3_600_000, 0, 3_600_000])('takes over a lease once it has stayed unchanged for 30 s, clock moved %s ms', async (step) => {
      storage.setItem(LEASE, JSON.stringify({ owner: 'closed', beat: 1 }));
      const send = vi.fn(async () => ({ id: 1 }));
      const lanes = bare('b', send);
      lanes.press([set(0)]);
      vi.setSystemTime(Date.now() + step);
      await tick(29_000);
      expect(send).not.toHaveBeenCalled();

      await tick(3000);

      expect(send).toHaveBeenCalledTimes(1);
    });

    it('does not take a lease its holder keeps renewing', async () => {
      const send = vi.fn(async () => ({ id: 1 }));
      const lanes = bare('b', send);
      storage.setItem(LEASE, JSON.stringify({ owner: 'a', beat: 0 }));
      lanes.press([set(0)]);
      for (let beat = 1; beat <= 6; beat += 1) {
        await tick(19_000);
        storage.setItem(LEASE, JSON.stringify({ owner: 'a', beat }));
      }

      expect(send).not.toHaveBeenCalled();
    });

    it('stops sending once its lease has been taken', async () => {
      let answer;
      const send = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
      const lanes = bare('a', send);
      lanes.press([set(0)]);
      lanes.press([{ kind: 'reopen', userId: 'u1', gymId: 'g1', week: 2, day: 'Monday' }]);
      await tick(50);
      storage.setItem(LEASE, JSON.stringify({ owner: 'b', beat: 1 }));

      answer({ id: 1 });
      await tick(50);

      expect(send).toHaveBeenCalledTimes(1);
      expect(lanes.status('u1').total).toBe(1);
    });

    it('hands its lease back when the page is left', async () => {
      const events = new EventTarget();
      const lanes = createWriteLanes({ storage: () => storage, locks: () => undefined, send: () => new Promise(() => {}), events, tabId: 'a', isOnline: () => true });
      lanes.subscribe(() => {});
      lanes.press([set(0)]);
      await tick(50);

      events.dispatchEvent(new Event('pagehide'));

      expect(storage.getItem(LEASE)).toBeNull();
    });
  });

  it('lets the screens read again on a flush with nothing to send', async () => {
    const lanes = lanesFor('a', vi.fn());
    const seen = vi.fn();
    lanes.subscribe(seen);

    await lanes.flush();

    expect(seen).toHaveBeenCalledWith({ type: 'change' });
  });

  it('keeps another tab\'s record of an answer when its own reply comes late', async () => {
    let answer;
    const lanes = lanesFor('a', () => new Promise((resolve) => { answer = resolve; }));
    lanes.press([set(0)]);
    await tick();
    const [key] = [...storage.map.keys()].filter((k) => k.startsWith('swoltracker-outbox:'));
    const op = JSON.parse(storage.getItem(key));
    storage.setItem(key.replace('outbox', 'done'), JSON.stringify({ op, seq: 7 }));
    storage.removeItem(key);

    answer({ id: 1 });
    await tick();

    expect(JSON.parse(storage.getItem(key.replace('outbox', 'done'))).seq).toBe(7);
  });
});
