// What a deploy caught halfway does to the page: the host's rewrite and the start-up script in index.html.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');
const vercel = JSON.parse(read('vercel.json'));
const html = read('index.html');
const ORIGIN = 'https://app.test';

describe('the rewrite to the app page', () => {
  // The source is plain regular expression syntax, matched against the whole path.
  const rewritten = (path) => vercel.rewrites.some(({ source }) => new RegExp(`^${source}$`).test(path));

  it('leaves a missing built or static file to answer 404', () => {
    for (const path of ['/assets/index-gone.js', '/assets/index-gone.css', '/motion/clips/gone.bin', '/icons/gone.png', '/licenses/gone.txt']) {
      expect(rewritten(path), path).toBe(false);
    }
  });

  it('still answers every client route, and leaves the functions alone', () => {
    for (const path of ['/', '/workout', '/maxes', '/progress', '/buddies', '/settings', '/admin', '/assets', '/assetsx', '/some/deep/link']) {
      expect(rewritten(path), path).toBe(true);
    }
    for (const path of ['/api/llm', '/api/mcp', '/api/mcp/skill']) expect(rewritten(path), path).toBe(false);
    for (const name of ['api/mcp.js', 'api/mcp/skill.js', 'api/mcp/openapi.js']) {
      expect(vercel.functions[name].includeFiles).toBe('SKILL.md');
    }
  });
});

const boot = () => html.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? '';

function element(tag) {
  return {
    tagName: tag.toUpperCase(), style: {}, children: [], textContent: '', attributes: {}, listeners: {},
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener(name, fn) { this.listeners[name] = fn; },
    appendChild(child) { this.children.push(child); },
  };
}

/** One page load running the start-up script. `storage` outlives it, as sessionStorage does a reload. */
function load({ storage = new Map(), brokenStorage = false, onLine = true } = {}) {
  const listeners = {};
  const body = { children: [], insertBefore(child) { this.children.unshift(child); }, firstChild: null };
  const document = {
    body,
    createElement: element,
    getElementById: (id) => body.children.find((node) => node.id === id) ?? null,
    addEventListener: () => {},
  };
  const window = {
    addEventListener: (name, fn) => { listeners[name] = fn; },
    removeEventListener: (name, fn) => { if (listeners[name] === fn) delete listeners[name]; },
  };
  const refuse = () => { throw new Error('SecurityError'); };
  const sessionStorage = brokenStorage ? { getItem: refuse, setItem: refuse, removeItem: refuse } : {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => { storage.set(key, value); },
    removeItem: (key) => { storage.delete(key); },
  };
  const location = { origin: ORIGIN, reload: vi.fn() };
  // The reload waits a moment; here it runs at once.
  new Function('window', 'document', 'navigator', 'sessionStorage', 'location', 'setTimeout', boot())(
    window, document, { onLine }, sessionStorage, location, (fn) => fn(),
  );
  return {
    reload: location.reload,
    notice: () => document.getElementById('boot-failed'),
    fail: (target) => listeners.error?.({ target }),
    finish: () => listeners.load?.({}),
  };
}

const script = { tagName: 'SCRIPT', src: `${ORIGIN}/assets/index-abc.js` };
const sheet = { tagName: 'LINK', rel: 'stylesheet', href: `${ORIGIN}/assets/index-abc.css` };
const words = (node) => [node.textContent, ...(node.children ?? []).map(words)].join(' ').trim();

describe('an entry file that does not load', () => {
  it('reloads the page, once', () => {
    const storage = new Map();
    const first = load({ storage });
    first.fail(script);
    first.fail(sheet);
    expect(first.reload).toHaveBeenCalledTimes(1);
    expect(first.notice()).toBeNull();

    const second = load({ storage });
    second.fail(script);
    second.finish();
    expect(second.reload).not.toHaveBeenCalled();
    expect(words(second.notice())).toBe('SwolTracker did not load. Check your connection. If reloading does not help, close it and open it again. Reload the app');

    const third = load({ storage });
    third.fail(script);
    expect(third.reload).not.toHaveBeenCalled();
  });

  it('may reload again after a load that worked', () => {
    const storage = new Map();
    load({ storage }).fail(sheet);
    load({ storage }).finish();
    const later = load({ storage });
    later.fail(sheet);
    expect(later.reload).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['storage is unavailable', { brokenStorage: true }],
    ['the phone is offline', { onLine: false }],
  ])('says so without reloading when %s', (_, options) => {
    const page = load(options);
    page.fail(script);
    expect(page.reload).not.toHaveBeenCalled();
    expect(page.notice()).not.toBeNull();
  });

  it('ignores other files, and everything once the page has loaded', () => {
    const page = load();
    page.fail({ tagName: 'IMG', src: `${ORIGIN}/assets/a.png` });
    page.fail({ tagName: 'SCRIPT', src: 'https://elsewhere.test/assets/x.js' });
    page.fail({ tagName: 'LINK', rel: 'icon', href: `${ORIGIN}/assets/a.svg` });
    page.finish();
    page.fail(sheet);
    expect(page.reload).not.toHaveBeenCalled();
    expect(page.notice()).toBeNull();
  });

  it('names no file the service worker would try to save with the app page', () => {
    expect(boot()).not.toBe('');
    expect(boot()).not.toMatch(/(?:src|href)="\//);
  });
});
