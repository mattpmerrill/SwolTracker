import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWeekLoader, mergeWeeks } from './weekLoader';

let reads;
let loaded;
beforeEach(() => {
  vi.useFakeTimers();
  reads = [];
  loaded = [];
});
afterEach(() => vi.useRealTimers());

const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const loaderFrom = (loadedFrom) => createWeekLoader({
  loadedFrom,
  read: (from, to) => new Promise((resolve, reject) => { reads.push({ from, to, resolve, reject }); }),
  onLoaded: (rows, from) => loaded.push([rows, from]),
});

describe('createWeekLoader', () => {
  it('reads once however often the week is asked for, and hands it over', async () => {
    const loader = loaderFrom(10);
    expect(loader.ensure(12)).toBe(true);
    expect(loader.ensure(7)).toBe('loading');
    expect(loader.ensure(7)).toBe('loading');
    expect(loader.ensure(8)).toBe('loading');
    await tick();

    expect(reads.map(({ from, to }) => [from, to])).toEqual([[7, 9]]);
    reads[0].resolve(['row']);
    await tick();
    expect(loaded).toEqual([[['row'], 7]]);
    expect(loader.ensure(7)).toBe(true);
  });

  it('starts a second read for an earlier week and keeps the first', async () => {
    const loader = loaderFrom(10);
    loader.ensure(8);
    loader.ensure(5);
    await tick();

    reads[1].resolve(['older']);
    reads[0].resolve(['newer']);
    await tick();

    expect(reads).toHaveLength(2);
    expect(loaded).toEqual([[['older'], 5]]);
  });

  it.each([
    ['answers null', (read) => read.resolve(null)],
    ['throws', (read) => read.reject(new Error('offline'))],
    ['never answers', () => {}],
  ])('tries again when a read %s', async (_label, fail) => {
    const loader = loaderFrom(Infinity);
    loader.ensure(2);
    await tick();
    fail(reads[0]);
    await tick(22_000);

    expect(reads).toHaveLength(2);
    expect(loader.ensure(2)).toBe('failed');
    reads[1].resolve([]);
    await tick();
    expect(loader.ensure(2)).toBe(true);
  });

  it('reads at once when asked while waiting to try again', async () => {
    const loader = loaderFrom(Infinity);
    loader.ensure(2);
    await tick();
    reads[0].resolve(null);
    await tick();

    expect(loader.ensure(2)).toBe('failed');
    await tick();
    expect(reads).toHaveLength(2);
  });

  it('takes an answer that arrives after it had given up on it', async () => {
    const loader = loaderFrom(Infinity);
    loader.ensure(2);
    await tick(20_000);

    reads[0].resolve(['late']);
    await tick();

    expect(loaded).toEqual([[['late'], 2]]);
  });

  it('backs off, and reads again at once when the signal returns', async () => {
    const loader = loaderFrom(Infinity);
    loader.ensure(2);
    for (const wait of [2000, 5000, 15000, 30000, 60000, 60000]) {
      await tick();
      const count = reads.length;
      reads.at(-1).resolve(null);
      await tick(wait - 1);
      expect(reads).toHaveLength(count);
      await tick(1);
      expect(reads).toHaveLength(count + 1);
    }
    reads.at(-1).resolve(null);
    await tick();
    const count = reads.length;

    loader.retry();
    await tick();
    expect(reads).toHaveLength(count + 1);
  });

  it('does nothing more once disposed', async () => {
    const loader = loaderFrom(Infinity);
    loader.ensure(2);
    await tick();
    loader.dispose();
    reads[0].resolve(['rows']);
    await tick(120_000);

    expect(loaded).toEqual([]);
    expect(reads).toHaveLength(1);
  });

  it('never claims a screen that is a render behind holds the week', () => {
    const loader = loaderFrom(2);
    expect(loader.check(2, Infinity)).toBe('loading');
    expect(loader.check(2, 2)).toBe(true);
  });
});

describe('mergeWeeks', () => {
  it('puts older rows under what is already held', () => {
    const rows = [0, 1].map((set) => ({ user_id: 'u', week_number: 1, day_name: 'Monday', exercise_index: 0, set_index: set, completed: true, actual_weight: 100 }));

    const merged = mergeWeeks({ 'u-1-Monday-0-0': { actualWeight: 200 } }, rows);

    expect(merged['u-1-Monday-0-0'].actualWeight).toBe(200);
    expect(merged['u-1-Monday-0-1'].actualWeight).toBe(100);
  });
});
