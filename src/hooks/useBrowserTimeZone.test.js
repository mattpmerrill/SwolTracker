import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '../test/hookHarness.js';

vi.mock('react', async () => (await import('../test/hookHarness.js')).fakeReact);

const mocks = vi.hoisted(() => ({
  db: { setBrowserTimeZone: vi.fn() },
  logError: vi.fn(),
  zone: { value: 'America/Denver' },
}));
vi.mock('../lib/supabase', () => ({ db: mocks.db }));
vi.mock('../lib/errorService', async (importOriginal) => ({ ...(await importOriginal()), logError: mocks.logError }));
vi.mock('../lib/profileTimezone', async (importOriginal) => ({ ...(await importOriginal()), readBrowserTimeZone: () => mocks.zone.value }));

import { useBrowserTimeZone } from './useBrowserTimeZone';

const flush = () => new Promise((resolve) => { setTimeout(resolve, 0); });
const run = async (props) => {
  const view = renderHook((p) => useBrowserTimeZone(p), props);
  await flush();
  return view;
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.zone.value = 'America/Denver';
  mocks.db.setBrowserTimeZone.mockResolvedValue({ written: true, error: null });
});

describe('useBrowserTimeZone', () => {
  it('writes the browser zone for a profile that has none', async () => {
    await run({ userId: 'u1', profile: { timezone: null, timezone_source: null } });
    expect(mocks.db.setBrowserTimeZone).toHaveBeenCalledWith('u1', 'America/Denver');
  });

  it('replaces an assumed zone', async () => {
    await run({ userId: 'u1', profile: { timezone: 'America/New_York', timezone_source: 'assumed' } });
    expect(mocks.db.setBrowserTimeZone).toHaveBeenCalledWith('u1', 'America/Denver');
  });

  it('never touches a zone the person chose', async () => {
    await run({ userId: 'u1', profile: { timezone: 'Europe/Paris', timezone_source: 'user' } });
    expect(mocks.db.setBrowserTimeZone).not.toHaveBeenCalled();
  });

  it('does nothing before the profile is loaded or when the browser cannot say', async () => {
    await run({ userId: 'u1', profile: null });
    mocks.zone.value = null;
    await run({ userId: 'u1', profile: { timezone: null, timezone_source: null } });
    expect(mocks.db.setBrowserTimeZone).not.toHaveBeenCalled();
  });

  it('writes once, not on every render', async () => {
    const view = await run({ userId: 'u1', profile: { timezone: null, timezone_source: null } });
    view.rerender({ userId: 'u1', profile: { timezone: null, timezone_source: null, name: 'x' } });
    await flush();
    expect(mocks.db.setBrowserTimeZone).toHaveBeenCalledTimes(1);
  });

  it('logs a refused write as a warning and does not throw', async () => {
    mocks.db.setBrowserTimeZone.mockResolvedValue({ written: false, error: { message: 'invalid time zone' } });
    await run({ userId: 'u1', profile: { timezone: null, timezone_source: null } });
    expect(mocks.logError).toHaveBeenCalledTimes(1);
    expect(mocks.logError.mock.calls[0][1]).toMatchObject({ component: 'useBrowserTimeZone.js', operation: 'setBrowserTimeZone' });
  });
});
