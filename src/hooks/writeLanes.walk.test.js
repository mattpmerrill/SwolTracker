// Seeded random walks over a day's writes (see src/test/writeWalk.js). The suite runs a fixed set of
// seeds; a longer run takes `WALKS=20000 WALK_FROM=1 npx vitest run writeLanes.walk`. `WALK_APP=main`
// runs the same worlds on the live version's code, for comparison; `WALK_ONLY` switches hazards off
// (`{"old":false}`), `WALK_WORLD` switches on those outside the guarantee.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// The tab whose screen is being rendered: the mocks answer for it.
const current = vi.hoisted(() => ({ tab: null }));
vi.mock('react', async () => ({
  ...(await import('../test/hookHarness.js')).fakeReact,
  createContext: () => ({ Provider: 'provider' }),
  useContext: () => null,
}));
vi.mock('../contexts/ProgramContext', () => ({ useProgram: () => current.tab.program }));
vi.mock('../components/Toast', () => ({ useToast: () => current.tab.toast }));
vi.mock('../lib/writeLanes', async (original) => ({ ...(await original()), getWriteLanes: () => current.tab.lanes }));
vi.mock('../lib/supabase', () => ({ db: {} }));

import { walk } from '../test/writeWalk.js';

const WALKS = Number(process.env.WALKS || 400);
const FROM = Number(process.env.WALK_FROM || 1);
const APP = process.env.WALK_APP || 'head';
const WORLD = JSON.parse(process.env.WALK_WORLD || '{}');
const ONLY = JSON.parse(process.env.WALK_ONLY || '{}');

beforeAll(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const nav = { onLine: true };
  vi.stubGlobal('navigator', nav);
  vi.stubGlobal('window', Object.assign(new EventTarget(), { nav }));
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
});

afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete globalThis.localStorage;
});

const tick = (ms) => vi.advanceTimersByTimeAsync(ms);
const setClock = (delta) => vi.setSystemTime(Date.now() + delta);

describe('write lanes, random walk', () => {
  it(`ends with the screen and the server agreeing in ${WALKS} walks`, async () => {
    const failed = [];
    const kinds = {};
    let presses = 0;
    // How often the walks reached the awkward places, so that a model that stops reaching them shows.
    const reached = {};
    // What a tab of the live version does by itself (`old:`), and claims it had queued (`queued:`),
    // no change here can alter: counted apart. Everything else fails.
    const theirs = (kind) => APP === 'head' && /^(old|queued):/.test(kind);
    // Walks where training data ended lost or wrong, whoever sent it. Screens are not counted, as
    // they are only compared for the new version: this is the number to set beside the live one.
    const HARM = /(^|:)(newer-replaced|resent-after-wipe|stale|overwrite|not-repaired|lost|lost-old-press|requeued-older|edit-lost|full-with-missing|partial-count)$/;
    let harmed = 0;
    for (let seed = FROM; seed < FROM + WALKS; seed += 1) {
      const result = await walk(seed, { tick, setClock, current, app: APP, world: WORLD, only: ONLY, steps: 10 + (seed % 30) });
      presses += result.presses;
      for (const place of result.reached) reached[place] = (reached[place] ?? 0) + 1;
      for (const kind of new Set(result.violations.map((v) => v.kind))) kinds[kind] = (kinds[kind] ?? 0) + 1;
      if (result.violations.some((v) => !theirs(v.kind))) failed.push(result);
      if (result.violations.some((v) => HARM.test(v.kind))) harmed += 1;
    }
    if (process.env.WALK_DUMP) {
      const { writeFileSync } = await import('node:fs');
      writeFileSync(process.env.WALK_DUMP, JSON.stringify(failed));
    }
    const wanted = process.env.WALK_KIND;
    const shortest = failed.filter((f) => !wanted || f.violations.some((v) => v.kind === wanted))
      .sort((a, b) => a.events.length - b.events.length).slice(0, Number(process.env.WALK_SHOW || 1));
    if (process.env.WALKS) {
      process.stdout.write(`\nwalks ${FROM}..${FROM + WALKS - 1} ${APP}: ${failed.length} failed, ${harmed} with data lost or wrong, ${presses} presses; walks by kind ${JSON.stringify(kinds)}\nreached ${JSON.stringify(reached)}\n`);
    }
    for (const place of ['old', 'device', 'cleared', 'killed', 'unread', 'overlappingReads', 'clock', ...(APP === 'head' ? ['hung', 'heldBehindHung'] : [])]) {
      const hazard = { cleared: 'clear', killed: 'kill' }[place] ?? place;
      if (ONLY[hazard] !== false) expect(reached[place] ?? 0, place).toBeGreaterThan(0);
    }
    expect(shortest.map(({ seed, shape, violations, events }) => ({ seed, shape, violations, events }))).toEqual([]);
  }, 30 * 60 * 1000);
});
