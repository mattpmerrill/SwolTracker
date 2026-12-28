const CACHE = 'swol-shell-v2';
// The exercise library (ADR-010) has its own cache with a ceiling, so it can never crowd out the app.
const MOTION_CACHE = 'swol-motion-v1';
const MOTION_MAX = 150;

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(precacheShell());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    for (const key of keys.filter((name) => name.startsWith('swol-shell-') && name !== CACHE)) {
      await carryOver(key);
    }
    await Promise.all(keys.filter((key) => key !== CACHE && key !== MOTION_CACHE).map((key) => caches.delete(key)));
    await dropRouteCopies();
    await self.clients.claim();
  })());
});

// Built files have a hash in their name and never change, and a server may add `Vary: Origin` that
// would hide a copy stored by the worker from the page's own request.
const ASSETS = '/assets/';
const matchOptions = (path) => (path.startsWith(ASSETS) ? { ignoreVary: true } : undefined);

// A host may answer a missing file with index.html and status 200. That must never be kept under its name.
function keepable(response) {
  const type = response.headers.get('content-type') || '';
  return response.status === 200 && !type.includes('text/html');
}

async function fetchWithin(path, options = {}) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 20000);
  try {
    const response = await fetch(path, { ...options, signal: abort.signal });
    // The body is read inside the time limit too.
    return new Response(await response.arrayBuffer(), { status: response.status, headers: response.headers });
  } finally {
    clearTimeout(timer);
  }
}

// The files a page names: its scripts, style sheet, icons and manifest.
const namedIn = (html) => [...html.matchAll(/(?:src|href)="(\/(?!\/)[^"]+)"/g)].map((match) => match[1]);

// Puts one file in the cache, or throws. A built file already there is not fetched again.
async function saveFile(cache, path) {
  let response = path.startsWith(ASSETS) ? await cache.match(path, matchOptions(path)) : undefined;
  if (!response) {
    response = await fetchWithin(path);
    if (!keepable(response)) throw new Error(`Could not save ${path}`);
    await cache.put(path, response.clone());
  }
  // The style sheet is what names the font.
  if (!path.endsWith('.css')) return;
  const css = await response.text();
  await Promise.all([...css.matchAll(/url\(["']?(\/assets\/[^"')]+)/g)].map((match) => saveFile(cache, match[1])));
}

const isPage = (response) => (response.headers.get('content-type') || '').includes('text/html');

// The built files a page needs to start. Null when it runs no built script, so it is not the app
// page (a Wi-Fi sign-in page, say).
function startFiles(html) {
  const built = namedIn(html).filter((path) => path.startsWith(ASSETS));
  return built.some((path) => path.endsWith('.js')) ? built : null;
}

// Every route is the same app page, so it is kept once, under this name, newest complete one first.
const APP_PAGE = '/index.html';
// A saved page is found whatever headers it was asked for with.
const ANY = { ignoreVary: true };

// The saved names that are not built files: the app page, and copies of it under routes.
async function pageNames(cache) {
  return (await cache.keys()).map((request) => request.url)
    .filter((url) => !new URL(url).pathname.startsWith(ASSETS));
}

async function canStart(cache, page) {
  const files = startFiles(await page.text());
  if (!files) return false;
  const found = await Promise.all(files.map((path) => cache.match(path, matchOptions(path))));
  return found.every((file) => file && keepable(file));
}

// The saved app page to open without the network: one whose scripts and style sheet are all here.
// The one under APP_PAGE is the newest. Older workers also left copies under routes; those come
// next, newest first.
async function savedShell(cache) {
  const main = new URL(APP_PAGE, self.location.origin).href;
  const others = (await pageNames(cache)).filter((url) => url !== main).reverse();
  for (const url of [main, ...others]) {
    const page = await cache.match(url, ANY);
    if (page && isPage(page) && (await canStart(cache, page.clone()))) return { url, page };
  }
  return null;
}

// Removes the copies under routes, but only once some saved page can start, and never that one.
async function dropRouteCopies() {
  try {
    const cache = await caches.open(CACHE);
    const shell = await savedShell(cache);
    if (!shell) return;
    const keep = [new URL(APP_PAGE, self.location.origin).href, shell.url];
    for (const url of await pageNames(cache)) {
      if (keep.includes(url)) continue;
      const page = await cache.match(url, ANY);
      if (page && isPage(page)) await cache.delete(url, ANY);
    }
  } catch {
    // A leftover copy is passed over when it cannot start, so it is not worth stopping the update.
  }
}

// A built file's name without its 8-character hash, so a part can be told across builds.
function partName(path) {
  const match = /^\/assets\/([^/]+)-[\w-]{8}(\.(?:js|css))$/.exec(path);
  return match ? match[1] + match[2] : null;
}

// The names of the built files saved on this device, by this worker or an older one.
async function savedPartNames() {
  const names = new Set();
  for (const key of (await caches.keys()).filter((name) => name.startsWith('swol-shell-'))) {
    for (const request of await (await caches.open(key)).keys()) {
      names.add(partName(new URL(request.url).pathname));
    }
  }
  names.delete(null);
  return names;
}

// The built files a script names: `needed` ones it imports outright, and every one it mentions,
// the parts it loads on first use among them.
function partsNamedIn(code) {
  const paths = (pattern) => [...code.matchAll(pattern)].map((match) => ASSETS + match[1]);
  return {
    needed: paths(/(?:\bfrom|\bimport)\s*["'`]\.\/([^"'`/]+\.js)["'`]/g),
    mentioned: paths(/["'`](?:\.\/|\/?assets\/)([^"'`/]+\.(?:js|css))["'`]/g),
  };
}

// Parts loaded on first use have new names in every build. For each one this device had saved, save
// this build's too, with what it imports, so it still opens offline after an update. Nothing the
// device never used is fetched, and nothing here can fail the caller.
async function refreshParts(cache, startFilesOfPage) {
  try {
    const had = await savedPartNames();
    // The app's own files are saved already. A part that happened to share a name is left alone.
    for (const path of startFilesOfPage) had.delete(partName(path));
    const seen = new Set(startFilesOfPage);
    const visit = async (path) => {
      await saveFile(cache, path);
      if (!path.endsWith('.js')) return;
      const { needed, mentioned } = partsNamedIn(await (await cache.match(path, matchOptions(path))).text());
      const next = [...needed, ...mentioned.filter((file) => had.has(partName(file)))]
        .filter((file) => !seen.has(file) && seen.add(file));
      await Promise.allSettled(next.map(visit));
    };
    await Promise.allSettled(startFilesOfPage.map(visit));
  } catch {
    // The part is fetched when it is next opened, as before.
  }
}

// Saves the current app page and the files it needs to start, so an offline start works straight
// after an update. If the page or a built file cannot be fetched the install fails, and the old
// worker and its cache stay in charge.
async function precacheShell() {
  const cache = await caches.open(CACHE);
  const page = await fetchWithin(APP_PAGE, { cache: 'no-cache' });
  const html = page.status === 200 && isPage(page) ? await page.clone().text() : '';
  if (!startFiles(html)) throw new Error('No app page to save');
  await Promise.all(namedIn(html).map((path) =>
    // Icons and the manifest are welcome but the app starts without them.
    path.startsWith(ASSETS) ? saveFile(cache, path) : saveFile(cache, path).catch(() => {})));
  // After its files, so a page is never saved ahead of them.
  await cache.put(APP_PAGE, page);
  await refreshParts(cache, startFiles(html));
}

// The same rule for a page the lifter visits. It is kept only when every built file it names is, so a
// deploy whose page arrives and whose script does not leaves the older, complete copy in place.
async function savePage(request, page) {
  const cache = await caches.open(CACHE);
  if (!isPage(page)) return cache.put(request, page);
  const files = startFiles(await page.clone().text());
  if (!files) return undefined;
  await Promise.all(files.map((path) => saveFile(cache, path)));
  await cache.put(APP_PAGE, page);
  // Most deploys leave this file as it was, so no new worker installs: a visit brings the new build.
  return refreshParts(cache, files);
}

// The old worker also held the screens this device had opened. Keep those built files.
async function carryOver(name) {
  try {
    const from = await caches.open(name);
    const into = await caches.open(CACHE);
    for (const request of await from.keys()) {
      const path = new URL(request.url).pathname;
      if (!path.startsWith(ASSETS) || (await into.match(request, matchOptions(path)))) continue;
      const response = await from.match(request);
      if (response && keepable(response)) await into.put(request, response);
    }
  } catch {
    // Saving space matters less than letting the new worker take over.
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode !== 'navigate' && url.pathname.startsWith('/motion/')) {
    event.respondWith(motionFirst(request));
    return;
  }

  if (request.mode === 'navigate' || url.pathname === '/' || url.pathname.endsWith('.html')) {
    event.respondWith(networkFirst(event));
    return;
  }

  event.respondWith(cacheFirst(request));
});

async function networkFirst(event) {
  const { request } = event;
  try {
    const fresh = await fetch(request);
    // Saved behind the answer, so the page is not kept waiting.
    if (fresh.ok) event.waitUntil(savePage(request, fresh.clone()).catch(() => {}));
    return fresh;
  } catch {
    return offlineAnswer(request);
  }
}

// Shown when nothing saved can start the app. It needs no file and no script.
const OFFLINE_PAGE = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>SwolTracker</title>
<body style="margin:0;padding:64px 20px;text-align:center;font:16px/1.5 system-ui,sans-serif;background:#131416;color:#f1efea">
<p>SwolTracker is offline. Connect to the internet, then try again.</p>
<p><a href="" style="display:inline-block;padding:12px 24px;border-radius:10px;font-weight:600;background:#ff5a1f;color:#1d0c04;text-decoration:none">Try again</a></p>`;

async function offlineAnswer(request) {
  try {
    const cache = await caches.open(CACHE);
    // A file opened by itself, such as a licence, is answered with that file.
    const cached = await cache.match(request);
    if (cached && !isPage(cached)) return cached;
    const shell = await savedShell(cache);
    if (shell) return shell.page;
  } catch {
    // Storage that cannot be read is the same as nothing saved.
  }
  return new Response(OFFLINE_PAGE, { status: 503, headers: { 'content-type': 'text/html; charset=utf-8' } });
}

async function cacheFirst(request) {
  const cached = await caches.match(request, matchOptions(new URL(request.url).pathname));
  if (cached) return cached;
  const fresh = await fetch(request);
  if (keepable(fresh)) {
    try {
      const cache = await caches.open(CACHE);
      await cache.put(request, fresh.clone());
    } catch {
      // A full or unavailable cache must not stop the file from being used.
    }
  }
  return fresh;
}

async function motionFirst(request) {
  const cache = await caches.open(MOTION_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  let fresh;
  try {
    fresh = await fetch(request);
  } catch (error) {
    // The version in the address changes when any movement does. With no signal, the copy of this same
    // file saved before the update is still the right picture.
    const older = (await cache.keys()).filter((key) => new URL(key.url).pathname === new URL(request.url).pathname);
    if (older.length > 0) return cache.match(older.at(-1));
    throw error;
  }
  if (keepable(fresh)) {
    try {
      await cache.put(request, fresh.clone());
      // Keys come back oldest first.
      const keys = await cache.keys();
      await Promise.all(keys.slice(0, Math.max(0, keys.length - MOTION_MAX)).map((key) => cache.delete(key)));
    } catch {
      // A full or unavailable cache must not stop the file from being shown.
    }
  }
  return fresh;
}


self.addEventListener('push', (event) => {
  let data = { title: 'SwolTracker', body: 'New update' };
  try {
    if (event.data) data = event.data.json();
  } catch {
    /* non-JSON payload */
  }
  const options = {
    body: data.body,
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    data: { url: data.url || '/' },
  };
  event.waitUntil(self.registration.showNotification(data.title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const raw = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil((async () => {
    // Only ever go to a page of this app. A push cannot send the user to another origin.
    let target;
    try {
      target = new URL(raw, self.location.origin);
    } catch {
      target = new URL('/', self.location.origin);
    }
    if (target.origin !== self.location.origin) target = new URL('/', self.location.origin);

    const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of clientList) {
      if (!('focus' in client)) continue;
      // Bring the window forward first (a notification tap is allowed to), then send it to a deep
      // link so a check-in lands on its card. A plain "open the app" push (the home page) only
      // brings the window forward, as before.
      let focused = client;
      try {
        focused = (await client.focus()) || client;
      } catch {
        // Focus can be refused; navigating still works.
      }
      const isDeepLink = target.pathname !== '/' || target.search !== '';
      if (isDeepLink && 'navigate' in client) {
        try {
          return await client.navigate(target.href);
        } catch {
          // Some browsers refuse to navigate a window we do not control. It is already focused.
        }
      }
      return focused;
    }
    if (self.clients.openWindow) return self.clients.openWindow(target.href);
    return undefined;
  })());
});
