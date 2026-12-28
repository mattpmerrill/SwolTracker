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
const setClock = (delta) => vi.setSystemTime(Date.now() + delta);

describe('write lanes, random walk', () => {
  it(`ends with the screen and the server agreeing in ${WALKS} walks`, async () => {
    const failed = [];
    const kinds = {};
    let presses = 0;
    // How often the walks reached the awkward places, so that a model that stops reaching them shows.
    const reached = { hung: 0, heldBehindHung: 0, unread: 0, clock: 0 };
    for (let seed = FROM; seed < FROM + WALKS; seed += 1) {
      const result = await walk(seed, { tick, setClock, world: WORLD, steps: 10 + (seed % 30) });
      presses += result.presses;
      reached.hung += result.events.some((e) => e.startsWith('hang ')) ? 1 : 0;
      reached.heldBehindHung += result.heldUp ? 1 : 0;
      reached.unread += result.events.some((e) => e.endsWith('set logs not read')) ? 1 : 0;
      reached.clock += result.events.some((e) => e.startsWith('clock ')) ? 1 : 0;
      if (result.violations.length) {
        failed.push(result);
        for (const kind of new Set(result.violations.map((v) => v.kind))) kinds[kind] = (kinds[kind] ?? 0) + 1;
      }
    }
    const shortest = failed.filter((f) => !process.env.WALK_KIND || f.violations.some((v) => v.kind === process.env.WALK_KIND)).sort((a, b) => a.events.length - b.events.length).slice(0, Number(process.env.WALK_SHOW || 1));
    if (process.env.WALKS) process.stdout.write(`\nwalks ${FROM}..${FROM + WALKS - 1}: ${failed.length} failed, ${presses} presses ${JSON.stringify(kinds)}\nreached ${JSON.stringify(reached)}\n`);
    for (const count of Object.values(reached)) expect(count).toBeGreaterThan(0);
    expect(shortest.map(({ seed, shape, violations, events }) => ({ seed, shape, violations, events }))).toEqual([]);
  }, 30 * 60 * 1000);
});
