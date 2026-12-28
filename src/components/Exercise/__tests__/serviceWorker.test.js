import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync('public/sw.js', 'utf8');
const ORIGIN = 'https://app.test';

/** Runs public/sw.js against in-memory caches and a fake network. */
function worker(network, stores = new Map()) {
  const listeners = {};
  const urlOf = (request) => new URL(typeof request === 'string' ? request : request.url, ORIGIN).href;
  const open = async (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name);
    return {
      match: async (request) => store.get(urlOf(request))?.clone(),
      put: async (request, response) => void store.set(urlOf(request), response),
      keys: async () => [...store.keys()].map((url) => ({ url })),
      delete: async (request) => store.delete(urlOf(request)),
    };
  };
  const caches = {
    open,
    keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name),
    match: async (request) => [...stores.values()].find((s) => s.has(urlOf(request)))?.get(urlOf(request)).clone(),
  };
  const self = {
    location: { origin: ORIGIN },
    clients: { claim: async () => {} },
    skipWaiting: () => {},
    addEventListener: (type, fn) => (listeners[type] = fn),
  };
  new Function('self', 'caches', 'fetch', source)(self, caches, (request, options) =>
    network(typeof request === 'string' ? { url: ORIGIN + request } : request, options));
  const waiting = [];
  const get = (path, mode = 'cors') => {
    let answer;
    listeners.fetch({
      request: { method: 'GET', mode, url: ORIGIN + path },
      respondWith: (r) => (answer = r),
      waitUntil: (p) => waiting.push(p),
    });
    return answer;
  };
  /** What the worker still does after it has answered. */
  const settled = () => Promise.all(waiting);
  const lifecycle = (type) => async () => {
    let done;
    listeners[type]({ waitUntil: (p) => (done = p) });
    await done;
  };
  return { stores, open, get, settled, install: lifecycle('install'), activate: lifecycle('activate') };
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

  it('offline after an update, answers with the newest copy saved under an older version', async () => {
    let answer = 'one';
    const sw = worker(async () => {
      if (!answer) throw new TypeError('Failed to fetch');
      return new Response(answer, { headers: { 'content-type': 'application/octet-stream' } });
    });
    await sw.get('/motion/clips/a-male.swm?v=1');
    answer = 'two';
    // Online, a new version is always fetched.
    expect(await (await sw.get('/motion/clips/a-male.swm?v=2')).text()).toBe('two');
    answer = null;
    expect(await (await sw.get('/motion/clips/a-male.swm?v=3')).text()).toBe('two');
    await expect(sw.get('/motion/clips/b-male.swm?v=3')).rejects.toThrow('Failed to fetch');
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

// The update from the worker on main: activating used to delete its cache and leave the new one empty.
describe('service worker update', () => {
  const answer = (body, type) => new Response(body, { headers: { 'content-type': type } });
  const html = (build) =>
    `<!doctype html><link rel="icon" href="/icons/a.svg"><script type="module" src="/assets/index-${build}.js"></script><link rel="stylesheet" href="/assets/index-${build}.css">`;
  const build = (name) => ({
    '/index.html': () => answer(html(name), 'text/html'),
    '/icons/a.svg': () => answer('<svg/>', 'image/svg+xml'),
    [`/assets/index-${name}.js`]: () => answer(`js ${name}`, 'text/javascript'),
    [`/assets/index-${name}.css`]: () => answer(`@font-face{src:url(/assets/font-${name}.woff2)}`, 'text/css'),
    [`/assets/font-${name}.woff2`]: () => answer('font', 'font/woff2'),
  });
  /** A host that answers a missing file with the app page, and can go offline. */
  function host(files) {
    const state = { files, online: true };
    state.fetch = async ({ url }) => {
      if (!state.online) throw new TypeError('Failed to fetch');
      const path = new URL(url).pathname;
      return (state.files[path] ?? state.files['/index.html'])();
    };
    return state;
  }
  /** What main's worker leaves behind: the old build, and one chunk the lifter had opened. */
  const oldCaches = () =>
    new Map([['swol-shell-v1', new Map([
      [`${ORIGIN}/index.html`, answer(html('old'), 'text/html')],
      [`${ORIGIN}/assets/Maxes-old.js`, answer('maxes', 'text/javascript')],
      [`${ORIGIN}/assets/broken-old.js`, answer('<!doctype html>', 'text/html')],
    ])]]);

  it('starts offline straight after the update, with the new build', async () => {
    const net = host(build('new'));
    const sw = worker(net.fetch, oldCaches());
    await sw.install();
    await sw.activate();
    net.online = false;
    const page = await sw.get('/workout', 'navigate');
    expect(await page.text()).toContain('/assets/index-new.js');
    expect(await (await sw.get('/assets/index-new.js')).text()).toBe('js new');
    expect(await (await sw.get('/assets/font-new.woff2')).text()).toBe('font');
    expect([...sw.stores.keys()]).toEqual(['swol-shell-v2']);
  });

  it('keeps the files the old worker had, but not a page saved under a script name', async () => {
    const sw = worker(host(build('new')).fetch, oldCaches());
    await sw.install();
    await sw.activate();
    const kept = sw.stores.get('swol-shell-v2');
    expect(kept.has(`${ORIGIN}/assets/Maxes-old.js`)).toBe(true);
    expect(kept.has(`${ORIGIN}/assets/broken-old.js`)).toBe(false);
  });

  it('fails the install, leaving the old worker in charge, when a needed file is missing', async () => {
    const files = build('new');
    delete files['/assets/index-new.js'];
    const sw = worker(host(files).fetch, oldCaches());
    await expect(sw.install()).rejects.toThrow();
    expect(sw.stores.get('swol-shell-v2')?.has(`${ORIGIN}/index.html`)).toBeFalsy();
  });

  it('does not let a missing icon stop the install', async () => {
    const files = build('new');
    delete files['/icons/a.svg'];
    const sw = worker(host(files).fetch);
    await sw.install();
    expect(sw.stores.get('swol-shell-v2').has(`${ORIGIN}/index.html`)).toBe(true);
  });

  it('serves the current page when online, not the saved one', async () => {
    const net = host(build('new'));
    const sw = worker(net.fetch);
    await sw.install();
    net.files = build('later');
    expect(await (await sw.get('/workout', 'navigate')).text()).toContain('/assets/index-later.js');
  });

  it('does not keep the app page given for a missing script, so a later fix repairs it', async () => {
    const net = host(build('new'));
    const sw = worker(net.fetch);
    await sw.get('/assets/Late-new.js');
    net.files = { ...build('new'), '/assets/Late-new.js': () => answer('late', 'text/javascript') };
    expect(await (await sw.get('/assets/Late-new.js')).text()).toBe('late');
  });

  /** The old build is installed, then a deploy whose page arrives and whose script does not. */
  async function halfArrived(path) {
    const net = host(build('old'));
    const sw = worker(net.fetch);
    await sw.install();
    await (await sw.get(path, 'navigate')).text();
    await sw.settled();
    net.files = build('new');
    const real = net.fetch;
    net.fetch = async (request) => {
      if (request.url.endsWith('index-new.js')) throw new TypeError('Failed to fetch');
      return real(request);
    };
    return { net, sw: worker((request) => net.fetch(request), sw.stores) };
  }

  it.each(['/workout', '/index.html'])('keeps the complete page at %s when the new one\'s script is lost', async (path) => {
    const { net, sw } = await halfArrived(path);
    expect(await (await sw.get(path, 'navigate')).text()).toContain('index-new.js');
    await sw.settled();
    net.online = false;
    const offline = await sw.get(path, 'navigate');
    expect(await offline.text()).toContain('/assets/index-old.js');
    expect(await (await sw.get('/assets/index-old.js')).text()).toBe('js old');
  });

  it('saves the new page once every built file it names is in the cache', async () => {
    const net = host(build('old'));
    const sw = worker(net.fetch);
    await sw.install();
    net.files = build('new');
    await sw.get('/workout', 'navigate');
    await sw.settled();
    net.online = false;
    expect(await (await sw.get('/workout', 'navigate')).text()).toContain('/assets/index-new.js');
    expect(await (await sw.get('/assets/index-new.js')).text()).toBe('js new');
    expect(await (await sw.get('/assets/font-new.woff2')).text()).toBe('font');
  });

  it('answers with the page without waiting for its files', async () => {
    const files = build('new');
    const net = host(files);
    const sw = worker((request) => (request.url.includes('/assets/') ? new Promise(() => {}) : net.fetch(request)));
    expect(await (await sw.get('/workout', 'navigate')).text()).toContain('index-new.js');
  });
});
