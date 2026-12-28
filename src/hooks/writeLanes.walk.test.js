// Seeded random walks over the write lanes (see src/test/writeWalk.js). The suite runs a fixed set of
// seeds; a longer run takes `WALKS=20000 WALK_FROM=1 npx vitest run writeLanes.walk`.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('react', async () => (await import('../test/hookHarness.js')).fakeReact);
vi.mock('../lib/supabase', () => ({ db: {} }));

import { walk } from '../test/writeWalk.js';

const WALKS = Number(process.env.WALKS || 400);
const FROM = Number(process.env.WALK_FROM || 1);
const WORLD = JSON.parse(process.env.WALK_WORLD || '{}');

beforeAll(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const nav = { onLine: true };
  vi.stubGlobal('navigator', nav);
  vi.stubGlobal('window', Object.assign(new EventTarget(), { nav }));
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
});

afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const tick = (ms) => vi.advanceTimersByTimeAsync(ms);

describe('write lanes, random walk', () => {
  it(`ends with the screen and the server agreeing in ${WALKS} walks`, async () => {
    const failed = [];
    const kinds = {};
    let presses = 0;
    for (let seed = FROM; seed < FROM + WALKS; seed += 1) {
      const result = await walk(seed, { tick, world: WORLD, steps: 10 + (seed % 30) });
      presses += result.presses;
      if (result.violations.length) {
        failed.push(result);
        for (const kind of new Set(result.violations.map((v) => v.kind))) kinds[kind] = (kinds[kind] ?? 0) + 1;
      }
    }
    const shortest = failed.sort((a, b) => a.events.length - b.events.length).slice(0, Number(process.env.WALK_SHOW || 1));
    if (process.env.WALKS) process.stdout.write(`\nwalks ${FROM}..${FROM + WALKS - 1}: ${failed.length} failed, ${presses} presses ${JSON.stringify(kinds)}\n`);
    expect(shortest.map(({ seed, shape, violations, events }) => ({ seed, shape, violations, events }))).toEqual([]);
  }, 30 * 60 * 1000);
});
