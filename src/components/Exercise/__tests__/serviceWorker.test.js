import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_FORMAT, answerStorageFormat } from '../../../lib/storageFormat';

const source = readFileSync('public/sw.js', 'utf8');
const ORIGIN = 'https://app.test';

/** Runs public/sw.js against in-memory caches and a fake network. */
function worker(network, stores = new Map(), { windows = [], navigator = { onLine: true } } = {}) {
  const listeners = {};
  const urlOf = (request) => new URL(typeof request === 'string' ? request : request.url, ORIGIN).href;
  const open = async (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name);
    return {
      match: async (request) => store.get(urlOf(request))?.clone(),
      // As in a browser, putting an entry again moves it to the end of keys().
      put: async (request, response) => {
        store.delete(urlOf(request));
        store.set(urlOf(request), response);
      },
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
    clients: { claim: async () => {}, matchAll: async () => [...windows] },
    navigator,
    skipWaiting: () => {},
    addEventListener: (type, fn) => (listeners[type] = fn),
  };
  new Function('self', 'caches', 'fetch', 'MessageChannel', source)(self, caches, (request, options) =>
    network(typeof request === 'string' ? { url: new URL(request, ORIGIN).href } : request, options), Channel);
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
  /** A request that writes, as a page makes it. */
  const post = (url, clientId, body = '{}') => {
    let answer;
    listeners.fetch({
      clientId,
      request: {
        method: 'POST', mode: 'cors', credentials: 'same-origin', url,
        headers: { apikey: 'k' }, signal: 'the page\'s', arrayBuffer: async () => new TextEncoder().encode(body).buffer,
      },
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
  return { stores, open, get, post, settled, install: lifecycle('install'), activate: lifecycle('activate') };
}

/** MessageChannel, delivering on the next microtask so that fake timers can drive it. */
class Channel {
  constructor() {
    this.port1 = { onmessage: null };
    this.port2 = { postMessage: (data) => queueMicrotask(() => this.port1.onmessage?.({ data })) };
  }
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
    for (const name of ['swol-shell-v2', 'swol-motion-v1', 'swol-format', 'old']) await sw.open(name);
    await sw.activate();
    expect([...sw.stores.keys()]).toEqual(['swol-shell-v2', 'swol-motion-v1', 'swol-format']);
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
    expect([...sw.stores.keys()]).toEqual(['swol-shell-v2', 'swol-format']);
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

// The review's reproduction: the old app page was kept under each route opened, and offline it was
// chosen over the new one even with its script gone, which left an empty page.
describe('service worker offline shell', () => {
  const answer = (body, type) => new Response(body, { headers: { 'content-type': type } });
  const html = (build) =>
    `<!doctype html><script type="module" crossorigin src="/assets/index-${build}.js"></script><link rel="modulepreload" href="/assets/react-${build}.js"><link rel="stylesheet" href="/assets/index-${build}.css">`;
  const parts = (build) => [`/assets/index-${build}.js`, `/assets/react-${build}.js`, `/assets/index-${build}.css`];
  const offline = async () => { throw new TypeError('Failed to fetch'); };
  /** A cache holding app pages, in the order given, and the files of some builds. */
  function saved(pages, builds, name = 'swol-shell-v2') {
    return new Map([[name, new Map([
      ...pages.map(([path, build]) => [ORIGIN + path, answer(html(build), 'text/html')]),
      ...builds.flatMap(parts).map((path) => [ORIGIN + path, answer(path, 'text/javascript')]),
    ])]]);
  }
  const open = async (sw, path = '/workout') => (await sw.get(path, 'navigate')).text();
  const evict = (stores, path) => stores.get('swol-shell-v2').delete(ORIGIN + path);
  const pagesIn = (stores) => [...stores.get('swol-shell-v2').keys()]
    .map((url) => url.slice(ORIGIN.length)).filter((path) => !path.startsWith('/assets/'));
  const online = (build) => async ({ url }) => {
    const path = new URL(url).pathname;
    if (path.endsWith('.js')) return answer(path, 'text/javascript');
    if (path.endsWith('.css')) return answer('body{}', 'text/css');
    return answer(html(build), 'text/html');
  };

  it('opens the new page after an update when the old page under the route has lost its script', async () => {
    const stores = saved([['/index.html', 'old'], ['/workout', 'old']], ['old']);
    const sw = worker(online('new'), stores);
    await sw.install();
    await sw.activate();
    evict(stores, '/assets/index-old.js');
    expect(await open(worker(offline, stores))).toContain('index-new.js');
  });

  it.each(['index-old.js', 'index-old.css', 'react-old.js'])('passes over a saved page whose %s is gone', async (gone) => {
    const stores = saved([['/index.html', 'new'], ['/workout', 'old']], ['old', 'new']);
    evict(stores, `/assets/${gone}`);
    expect(await open(worker(offline, stores))).toContain('index-new.js');
  });

  it('opens the older complete page when the newest one\'s files were not all saved', async () => {
    const stores = saved([['/workout', 'old'], ['/index.html', 'new']], ['old', 'new']);
    evict(stores, '/assets/index-new.js');
    expect(await open(worker(offline, stores), '/progress')).toContain('index-old.js');
  });

  it('takes the newest of the older pages', async () => {
    const stores = saved([['/maxes', 'older'], ['/workout', 'old'], ['/index.html', 'new']], ['older', 'old']);
    expect(await open(worker(offline, stores), '/maxes')).toContain('index-old.js');
  });

  it.each([
    ['nothing is saved', new Map()],
    ['no saved page has its files', saved([['/index.html', 'old'], ['/workout', 'old']], [])],
  ])('says it is offline, and how to try again, when %s', async (_, stores) => {
    const response = await worker(offline, stores).get('/workout', 'navigate');
    expect(response.status).toBe(503);
    expect(response.headers.get('content-type')).toContain('text/html');
    const body = await response.text();
    expect(body).toContain('SwolTracker is offline');
    expect(body).toContain('<a href=""');
  });

  it('keeps one app page when it activates, and removes the copies under routes', async () => {
    const stores = saved([['/index.html', 'new'], ['/workout', 'old'], ['/', 'old']], ['old', 'new']);
    await worker(offline, stores).activate();
    expect(pagesIn(stores)).toEqual(['/index.html']);
  });

  it('keeps the older complete page when the newest one cannot start yet', async () => {
    const stores = saved([['/maxes', 'older'], ['/workout', 'old'], ['/index.html', 'new']], ['older', 'old']);
    await worker(offline, stores).activate();
    expect(pagesIn(stores)).toEqual(['/workout', '/index.html']);
    expect(await open(worker(offline, stores))).toContain('index-old.js');
  });

  it('removes nothing when no saved page can start', async () => {
    const stores = saved([['/workout', 'old'], ['/index.html', 'new']], []);
    await worker(offline, stores).activate();
    expect(pagesIn(stores)).toEqual(['/workout', '/index.html']);
  });

  it('saves a visited route as the one app page', async () => {
    const stores = saved([['/index.html', 'old']], ['old']);
    const sw = worker(online('new'), stores);
    await open(sw, '/progress');
    await sw.settled();
    expect(pagesIn(stores)).toEqual(['/index.html']);
    expect(await open(worker(offline, stores))).toContain('index-new.js');
  });

  it('does not save a page that is not the app, such as a network sign-in page', async () => {
    const stores = saved([['/index.html', 'old']], ['old']);
    const portal = async () => answer('<!doctype html><a href="/login">Sign in to Wi-Fi</a>', 'text/html');
    const sw = worker(portal, stores);
    await open(sw);
    await sw.settled();
    await expect(sw.install()).rejects.toThrow();
    expect(await open(worker(offline, stores))).toContain('index-old.js');
  });

  it('still answers a navigation to a saved file that is not a page with that file', async () => {
    const stores = saved([['/index.html', 'old']], ['old']);
    stores.get('swol-shell-v2').set(`${ORIGIN}/licenses/a.txt`, answer('licence', 'text/plain'));
    expect(await open(worker(offline, stores), '/licenses/a.txt')).toBe('licence');
  });
});

// Parts loaded on first use get a new name in every build, so the copy a device had saved is no use
// to the next one: the first offline start after an update could not open them.
describe('service worker and lazily loaded parts', () => {
  const answer = (body, type) => new Response(body, { headers: { 'content-type': type } });
  const A = 'aaaaaaaa';
  const B = 'Bb-b_bbb';
  /** One build: an entry that loads two parts on first use, one of which needs a shared file. */
  const build = (hash) => ({
    '/index.html': answer(
      `<!doctype html><script type="module" src="/assets/index-${hash}.js"></script><link rel="modulepreload" href="/assets/react-${hash}.js">`,
      'text/html',
    ),
    [`/assets/index-${hash}.js`]: answer(
      `import{a}from"./react-${hash}.js";const d=()=>import("./ExerciseDemoSheet-${hash}.js"),c=()=>import("./ChadPanel-${hash}.js");`,
      'text/javascript',
    ),
    [`/assets/react-${hash}.js`]: answer('export const a=1', 'text/javascript'),
    [`/assets/ExerciseDemoSheet-${hash}.js`]: answer(
      `import{s}from"./Sheet-${hash}.js";import"./react-${hash}.js";const n=()=>import("./Never-${hash}.js");`,
      'text/javascript',
    ),
    [`/assets/Sheet-${hash}.js`]: answer('export const s=1', 'text/javascript'),
    [`/assets/ChadPanel-${hash}.js`]: answer('chad', 'text/javascript'),
    [`/assets/Never-${hash}.js`]: answer('never', 'text/javascript'),
  });
  /** A host serving one build, which remembers what was asked for. */
  function host(files) {
    const state = { files, online: true, asked: [] };
    state.fetch = async ({ url }) => {
      const path = new URL(url).pathname;
      if (!state.online) throw new TypeError('Failed to fetch');
      state.asked.push(path);
      if (state.files[path] instanceof Error) throw state.files[path];
      return (state.files[path] ?? state.files['/index.html']).clone();
    };
    return state;
  }
  /** A device on build A that had opened the figure viewer, and nothing else loaded on first use. */
  async function used(cacheName = 'swol-shell-v2') {
    const files = build(A);
    const stores = new Map([[cacheName, new Map(Object.entries(files)
      .filter(([path]) => !/ChadPanel|Never/.test(path))
      .map(([path, response]) => [ORIGIN + path, response.clone()]))]]);
    return { stores };
  }
  const has = (stores, path) => !!stores.get('swol-shell-v2')?.has(ORIGIN + path);
  const later = (stores) => [...stores.get('swol-shell-v2').keys()].filter((url) => url.includes(B)).map((url) => url.slice(ORIGIN.length)).sort();
  const wanted = [`/assets/ExerciseDemoSheet-${B}.js`, `/assets/Sheet-${B}.js`, `/assets/index-${B}.js`, `/assets/react-${B}.js`];

  it.each(['swol-shell-v2', 'swol-shell-v1'])('saves the new name of a part saved in %s when a new worker installs', async (name) => {
    const { stores } = await used(name);
    const net = host(build(B));
    const sw = worker(net.fetch, stores);
    await sw.install();
    await sw.activate();
    expect(later(stores)).toEqual(wanted);
    expect(net.asked.filter((path) => /ChadPanel|Never/.test(path))).toEqual([]);
    net.online = false;
    expect(await (await sw.get(`/assets/ExerciseDemoSheet-${B}.js`)).text()).toContain(`Sheet-${B}.js`);
    expect(await (await sw.get(`/assets/Sheet-${B}.js`)).text()).toBe('export const s=1');
  });

  // Most deploys leave sw.js as it was, so no worker installs: the visit is what brings the new build.
  it('does the same when a visit brings a new build to the worker already in charge', async () => {
    const { stores } = await used();
    const net = host(build(B));
    const sw = worker(net.fetch, stores);
    await sw.get('/workout', 'navigate');
    await sw.settled();
    expect(later(stores)).toEqual(wanted);
    expect(net.asked.filter((path) => /ChadPanel|Never/.test(path))).toEqual([]);
  });

  it.each([
    ['is answered with the app page', undefined],
    ['cannot be fetched', new TypeError('Failed to fetch')],
  ])('still installs when a saved part\'s new file %s', async (_, broken) => {
    const { stores } = await used();
    const files = build(B);
    if (broken) files[`/assets/ExerciseDemoSheet-${B}.js`] = broken;
    else delete files[`/assets/ExerciseDemoSheet-${B}.js`];
    const sw = worker(host(files).fetch, stores);
    await sw.install();
    expect(has(stores, '/index.html')).toBe(true);
    expect(has(stores, `/assets/ExerciseDemoSheet-${B}.js`)).toBe(false);
    expect(await stores.get('swol-shell-v2').get(`${ORIGIN}/index.html`).clone().text()).toContain(`index-${B}.js`);
  });

  it('downloads no part on a device that has saved none', async () => {
    const net = host(build(B));
    const sw = worker(net.fetch);
    await sw.install();
    expect(net.asked.sort()).toEqual(['/index.html', `/assets/index-${B}.js`, `/assets/react-${B}.js`].sort());
  });
});

// A tab opened before a deploy keeps running the old code beside the new one, on the same storage.
// Only the worker can reach it: the old page has no code for this.
describe('service worker and windows still running an older version', () => {
  const answer = (body, type) => new Response(body, { headers: { 'content-type': type } });
  const APP = '<!doctype html><script type="module" src="/assets/index-new.js"></script>';
  const DB = 'https://db.test/rest/v1/workout_logs';
  let nav;
  let online;
  let asked;
  let replies;

  beforeEach(() => {
    vi.useFakeTimers();
    nav = { onLine: true };
    online = true;
    asked = [];
    replies = [];
  });
  afterEach(() => vi.useRealTimers());

  /** The app's host, and a database whose writes wait to be answered. */
  const network = async (request, options) => {
    if (!online) throw new TypeError('Failed to fetch');
    if (request.url.startsWith('https://db.test')) {
      asked.push({ url: request.url, options });
      return new Promise((resolve, reject) => replies.push({ resolve: () => resolve(new Response(null, { status: 201 })), reject }));
    }
    return answer(APP, 'text/html');
  };

  /** A window client. `format`: what its page answers; none for a page that cannot answer. */
  function windowOf(id, format, url = `${ORIGIN}/progress`) {
    const client = {
      id,
      url,
      reloads: [],
      postMessage: (message, [port]) => {
        if (format === undefined) return;
        const listeners = [];
        answerStorageFormat({ addEventListener: (_type, fn) => listeners.push(fn) }, format);
        listeners.forEach((fn) => fn({ data: message, ports: [port] }));
      },
      navigate: async (to) => {
        if (client.refuses) throw new TypeError('This service worker is not the client\'s active service worker.');
        client.reloads.push(to);
        return client;
      },
    };
    return client;
  }

  const start = (windows, stores = new Map()) => worker(network, stores, { windows, navigator: nav });
  const wait = (ms) => vi.advanceTimersByTimeAsync(ms);
  const takeOver = async (sw) => {
    await sw.activate();
    await wait(60000);
  };

  it('reloads a window whose page cannot answer, once, and no window of this version', async () => {
    const old = windowOf('old');
    const current = windowOf('new', STORAGE_FORMAT);
    const sw = start([old, current]);
    await takeOver(sw);
    await sw.get('/assets/index-new.js');
    await wait(60000);

    expect(old.reloads).toEqual([`${ORIGIN}/progress`]);
    expect(current.reloads).toEqual([]);
  });

  it('gives a page that is still starting time to answer', async () => {
    const late = windowOf('late');
    let port;
    late.postMessage = (_message, ports) => { [port] = ports; };
    const sw = start([late]);
    await sw.activate();
    await wait(6000);
    port.postMessage(STORAGE_FORMAT);
    await wait(60000);

    expect(late.reloads).toEqual([]);
  });

  it('reloads a window that answers with an older storage format', async () => {
    const behind = windowOf('behind', STORAGE_FORMAT - 1);
    await takeOver(start([behind]));

    expect(behind.reloads).toHaveLength(1);
  });

  it('asks nobody on a later update that keeps the storage format', async () => {
    const stores = new Map();
    await takeOver(start([windowOf('new', STORAGE_FORMAT)], stores));
    const asleep = windowOf('asleep');

    await takeOver(start([asleep], stores));

    expect(asleep.reloads).toEqual([]);
  });

  it('asks again after a worker without this has had charge', async () => {
    const stores = new Map();
    await takeOver(start([], stores));
    // The live version's worker drops every cache that is not one of its two.
    stores.delete('swol-format');
    const old = windowOf('old');

    await takeOver(start([old], stores));

    expect(old.reloads).toHaveLength(1);
  });

  it('leaves the window alone with no signal, and reloads it at its next request with signal', async () => {
    const old = windowOf('old');
    const sw = start([old]);
    online = false;
    await takeOver(sw);
    expect(old.reloads).toEqual([]);

    online = true;
    await sw.get('/assets/index-new.js');
    await wait(60000);

    expect(old.reloads).toHaveLength(1);
  });

  it('does not reload a window that was opened after it took over', async () => {
    const windows = [windowOf('old')];
    const sw = start(windows);
    online = false;
    await takeOver(sw);
    const later = windowOf('later');
    windows.push(later);
    online = true;
    await sw.get('/assets/index-new.js');
    await wait(60000);

    expect(later.reloads).toEqual([]);
  });

  it('tries a window that refused again at its next request, and no other twice', async () => {
    const refusing = windowOf('refusing');
    refusing.refuses = true;
    const old = windowOf('old');
    const sw = start([refusing, old]);
    await takeOver(sw);
    expect(old.reloads).toHaveLength(1);

    refusing.refuses = false;
    // A reloaded window is a new client.
    old.id = 'old, reloaded';
    await sw.get('/assets/index-new.js');
    await wait(60000);

    expect(refusing.reloads).toHaveLength(1);
    expect(old.reloads).toHaveLength(1);
  });

  it('sends an old window\'s write itself and reloads only after the writes have stopped', async () => {
    const old = windowOf('old');
    const sw = start([old]);
    await sw.activate();
    const first = sw.post(DB, 'old', '{"reps":5}');
    await wait(20000);
    expect(old.reloads).toEqual([]);
    // Its own request, which is not cancelled with the page's.
    expect(asked[0].options).toMatchObject({ method: 'POST', headers: { apikey: 'k' }, mode: 'cors' });
    expect(asked[0].options.signal).toBeUndefined();
    expect(new TextDecoder().decode(asked[0].options.body)).toBe('{"reps":5}');

    replies[0].resolve();
    expect((await first).status).toBe(201);
    await wait(500);
    // The next write of the same finish.
    sw.post(DB, 'old');
    await wait(5000);
    expect(old.reloads).toEqual([]);
    replies[1].resolve();
    await wait(5000);

    expect(old.reloads).toHaveLength(1);
  });

  it('reloads after half a minute when a write never ends, which it goes on sending', async () => {
    const old = windowOf('old');
    const sw = start([old]);
    await sw.activate();
    sw.post(DB, 'old');
    await wait(45000);

    expect(old.reloads).toHaveLength(1);
  });

  it('does not let a failed write hold the reload', async () => {
    const old = windowOf('old');
    const sw = start([old]);
    await sw.activate();
    const sent = sw.post(DB, 'old');
    sent.catch(() => {});
    await wait(100);
    replies[0].reject(new TypeError('Failed to fetch'));
    await wait(12000);

    await expect(sent).rejects.toThrow('Failed to fetch');
    expect(old.reloads).toHaveLength(1);
  });

  it('leaves the requests of this version\'s windows, and all of them afterwards, alone', async () => {
    const current = windowOf('new', STORAGE_FORMAT);
    const sw = start([current]);
    await sw.activate();
    await wait(100);
    expect(sw.post(DB, 'new')).toBeUndefined();
    await wait(60000);
    expect(sw.post(DB, 'anyone')).toBeUndefined();
  });

  it('carries only database and sign-in writes', async () => {
    const sw = start([windowOf('old')]);
    await sw.activate();

    expect(sw.post(`${ORIGIN}/api/llm`, 'old')).toBeUndefined();
    expect(sw.post('https://errors.test/envelope', 'old')).toBeUndefined();
    expect(sw.post('https://db.test/auth/v1/token', 'old')).toBeDefined();
  });

  it('drops the fragment, so that the window loads again, and skips what is not the app', async () => {
    const hash = windowOf('hash', undefined, `${ORIGIN}/maxes#top`);
    const file = windowOf('file', undefined, `${ORIGIN}/licenses/a.txt`);
    const api = windowOf('api', undefined, `${ORIGIN}/api/mcp/skill`);
    await takeOver(start([hash, file, api]));

    expect(hash.reloads).toEqual([`${ORIGIN}/maxes`]);
    expect([...file.reloads, ...api.reloads]).toEqual([]);
  });

  it('asks about the same storage format as the app answers with', () => {
    expect(Number(/const STORAGE_FORMAT = (\d+);/.exec(source)?.[1])).toBe(STORAGE_FORMAT);
  });
});
