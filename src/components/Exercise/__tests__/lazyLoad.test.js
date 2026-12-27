import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { chunkUrl, isLoadError, loadFailure, probeChunk, retryUrl } from '../../lazyLoad';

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

// One unhandled rejected lazy() unmounts the whole app, in the middle of a workout.
it('every lazily loaded part of the app has the failure boundary', () => {
  const bare = readdirSync('src', { recursive: true })
    .filter((file) => /\.jsx?$/.test(file) && !/\.test\.|lazyWithBoundary\.js$/.test(file))
    .filter((file) => /(?<![\w.])lazy\(/.test(readFileSync(`src/${file}`, 'utf8')));
  expect(bare).toEqual([]);
});
