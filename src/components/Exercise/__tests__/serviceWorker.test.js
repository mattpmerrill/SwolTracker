import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync('public/sw.js', 'utf8');
const ORIGIN = 'https://app.test';

/** Runs public/sw.js against in-memory caches and a fake network. */
function worker(network) {
  const stores = new Map();
  const listeners = {};
  const open = async (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name);
    return {
      match: async (request) => store.get(request.url)?.clone(),
      put: async (request, response) => void store.set(request.url, response),
      keys: async () => [...store.keys()].map((url) => ({ url })),
      delete: async (request) => store.delete(request.url),
    };
  };
  const caches = {
    open,
    keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name),
    match: async (request) => [...stores.values()].find((s) => s.has(request.url))?.get(request.url),
  };
  const self = {
    location: { origin: ORIGIN },
    clients: { claim: async () => {} },
    skipWaiting: () => {},
    addEventListener: (type, fn) => (listeners[type] = fn),
  };
  new Function('self', 'caches', 'fetch', source)(self, caches, network);
  const get = (path) => {
    let answer;
    listeners.fetch({ request: { method: 'GET', mode: 'cors', url: ORIGIN + path }, respondWith: (r) => (answer = r) });
    return answer;
  };
  const activate = async () => {
    let done;
    listeners.activate({ waitUntil: (p) => (done = p) });
    await done;
  };
  return { stores, open, get, activate };
}

const file = () => new Response('bytes', { headers: { 'content-type': 'application/octet-stream' } });
const page = () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html; charset=utf-8' } });

describe('service worker and motion files', () => {
  it('keeps motion files in their own cache and answers from it', async () => {
    let calls = 0;
    const sw = worker(async () => (calls++, file()));
    await sw.get('/motion/clips/a-male.swm');
    await sw.get('/motion/clips/a-male.swm');
    expect(calls).toBe(1);
    expect([...sw.stores.get('swol-motion-v1').keys()]).toEqual([`${ORIGIN}/motion/clips/a-male.swm`]);
  });

  it('never keeps the app page given for a missing motion file', async () => {
    const sw = worker(async () => page());
    await sw.get('/motion/clips/gone.swm');
    expect(sw.stores.get('swol-motion-v1').size).toBe(0);
  });

  it('drops the oldest motion files past the ceiling and leaves the app shell alone', async () => {
    const sw = worker(async () => file());
    await (await sw.open('swol-shell-v2')).put({ url: `${ORIGIN}/index.html` }, page());
    for (let i = 0; i < 160; i++) await sw.get(`/motion/stills/${i}.webp`);
    const motion = sw.stores.get('swol-motion-v1');
    expect(motion.size).toBe(150);
    expect(motion.has(`${ORIGIN}/motion/stills/0.webp`)).toBe(false);
    expect(sw.stores.get('swol-shell-v2').size).toBe(1);
  });

  it('keeps both caches when a new version activates', async () => {
    const sw = worker(async () => file());
    for (const name of ['swol-shell-v2', 'swol-motion-v1', 'old']) await sw.open(name);
    await sw.activate();
    expect([...sw.stores.keys()]).toEqual(['swol-shell-v2', 'swol-motion-v1']);
  });
});
