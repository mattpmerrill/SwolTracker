import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { chunkUrl, diagnose, isExpectedFailure, isLoadError, loadFailure, probeChunk, reportFailure, requestedUrl, retryUrl } from '../../lazyLoad';

const ORIGIN = 'https://app.test';
const failed = new TypeError(`Failed to fetch dynamically imported module: ${ORIGIN}/assets/Sheet-abc.js`);
const answers = (status, type) => async () => new Response('x', { status, headers: { 'content-type': type } });

describe('a part of the app that did not load', () => {
  it('finds the file in the browser message, only on this origin and under assets', () => {
    expect(chunkUrl(failed, ORIGIN)).toBe(`${ORIGIN}/assets/Sheet-abc.js`);
    expect(chunkUrl(new TypeError(`error loading dynamically imported module: ${ORIGIN}/assets/Sheet-abc.js?retry=1`), ORIGIN))
      .toBe(`${ORIGIN}/assets/Sheet-abc.js?retry=1`);
    expect(chunkUrl(new TypeError('Importing a module script failed.'), ORIGIN)).toBeNull();
    expect(chunkUrl(new Error('see https://elsewhere.test/assets/a.js'), ORIGIN)).toBeNull();
  });

  it('asks for a new address on retry, because a browser may remember the failed one', () => {
    expect(retryUrl(`${ORIGIN}/assets/a.js`, 1)).toBe(`${ORIGIN}/assets/a.js?retry=1`);
    expect(retryUrl(`${ORIGIN}/assets/a.js?retry=1`, 2)).toBe(`${ORIGIN}/assets/a.js?retry=2`);
  });

  it.each([
    ['present', answers(200, 'text/javascript')],
    ['gone', answers(200, 'text/html; charset=utf-8')],
    ['gone', answers(404, 'text/plain')],
    ['offline', answers(503, 'text/plain')],
    ['offline', async () => { throw new TypeError('Failed to fetch'); }],
  ])('sees the file is %s', async (expected, fetcher) => {
    expect(await probeChunk(`${ORIGIN}/assets/a.js`, { fetcher, online: true })).toBe(expected);
  });

  it('does not ask when the device says it is offline, or when the file is unknown', async () => {
    const fetcher = vi.fn();
    expect(await probeChunk(`${ORIGIN}/assets/a.js`, { fetcher, online: false })).toBe('offline');
    expect(await probeChunk(null, { fetcher, online: true })).toBe('unknown');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('asks for a reload when an update removed the file', () => {
    expect(loadFailure({ chunk: 'gone', retries: 0 }))
      .toEqual({ text: 'SwolTracker has been updated. Reload the app to open this.', retry: false, reload: true });
  });

  it('blames the connection and offers another try when offline', () => {
    expect(loadFailure({ chunk: 'offline', retries: 3 }))
      .toEqual({ text: 'This did not load. Check your connection.', retry: true, reload: false });
  });

  it('adds a reload once a retry has failed with the file reachable or unnamed', () => {
    expect(loadFailure({ chunk: 'unknown', retries: 0 })).toMatchObject({ retry: true, reload: false });
    expect(loadFailure({ chunk: 'unknown', retries: 1 })).toMatchObject({ retry: true, reload: true });
    expect(loadFailure({ chunk: 'present', retries: 1 }).text).toContain('Reload');
  });

  it('does not blame the connection for a part that loaded and then broke', () => {
    expect(isLoadError(failed)).toBe(true);
    expect(isLoadError(new TypeError('x is not a function'))).toBe(false);
    expect(loadFailure({ chunk: 'broken', retries: 0 }).text).not.toContain('connection');
  });
});

describe("Safari's words for a file an update removed", () => {
  const removed = new TypeError(`'text/html' is not a valid JavaScript MIME type for module script '${ORIGIN}/assets/Sheet-abc.js'.`);

  it('is a load failure, and says the app was updated', async () => {
    expect(isLoadError(removed)).toBe(true);
    expect(isLoadError(new TypeError("'text/html' is not a valid JavaScript MIME type."))).toBe(true);
    const chunk = await diagnose(removed, ORIGIN, { fetcher: answers(200, 'text/html'), online: true });
    expect(loadFailure({ chunk, retries: 0 }).text).toContain('has been updated');
  });

  it('names no file after a 404, so the app page is asked whether there was an update', async () => {
    const unnamed = new TypeError('Importing a module script failed.');
    const page = (script) => async (url) => {
      expect(url).toBe('/index.html');
      return new Response(`<script type="module" crossorigin src="${script}"></script>`, { headers: { 'content-type': 'text/html' } });
    };
    const ask = (fetcher) => diagnose(unnamed, ORIGIN, { fetcher, online: true, entry: '/assets/index-old.js' });
    expect(await ask(page('/assets/index-new.js'))).toBe('gone');
    expect(await ask(page('/assets/index-old.js'))).toBe('unknown');
    expect(await ask(async () => new Response('<p>Sign in to the Wi-Fi</p>'))).toBe('unknown');
    expect(await ask(async () => { throw new TypeError('Load failed'); })).toBe('offline');
  });

  it('is not used to pick the module to retry: it may name a file the part depends on', () => {
    expect(requestedUrl(removed, ORIGIN)).toBeNull();
    expect(requestedUrl(failed, ORIGIN)).toBe(`${ORIGIN}/assets/Sheet-abc.js`);
  });
});

describe('noting a failure', () => {
  const places = () => ({ db: { logError: vi.fn() }, component: 'C', operation: 'o', message: 'Maxes failed to render', path: '/maxes' });

  it.each([
    failed,
    new TypeError('Importing a module script failed.'),
    new TypeError('Failed to fetch'),
    new TypeError('Load failed'),
    new Error('503 for /motion/clips/a.swm'),
    Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' }),
  ])('does not report a weak signal as a bug: $message', (error) => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const to = places();
    expect(isExpectedFailure(error)).toBe(true);
    expect(reportFailure(error, to)).toBe(false);
    expect(to.db.logError).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('saves a bug under its own message, with the path only', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const to = places();
    expect(reportFailure(new TypeError('x is not a function'), to)).toBe(true);
    const [category, message, severity, userId, component, operation, stack, context] = to.db.logError.mock.calls[0];
    expect([category, message, severity, userId, component, operation]).toEqual(['unknown', 'Maxes failed to render', 'error', null, 'C', 'o']);
    expect(stack).toContain('TypeError');
    expect(context).toMatchObject({ url: '/maxes', originalMessage: 'x is not a function' });
    spy.mockRestore();
  });
});

// One unhandled rejected lazy() unmounts the whole app, in the middle of a workout.
it('every lazily loaded part of the app has the failure boundary', () => {
  const bare = readdirSync('src', { recursive: true })
    .filter((file) => /\.jsx?$/.test(file) && !/\.test\.|lazyWithBoundary\.js$/.test(file))
    .filter((file) => /(?<![\w.])lazy\(/.test(readFileSync(`src/${file}`, 'utf8')));
  expect(bare).toEqual([]);
});

// The first argument of logError is the database; an error passed there is logged as "undefined" and lost.
it('components report failures through reportFailure, never straight to logError', () => {
  const direct = readdirSync('src/components', { recursive: true })
    .filter((file) => /\.jsx?$/.test(file) && !/\.test\.|lazyLoad\.js$/.test(file))
    .filter((file) => /\blogError\(\s*(?!db\b)/.test(readFileSync(`src/components/${file}`, 'utf8')));
  expect(direct).toEqual([]);
});
