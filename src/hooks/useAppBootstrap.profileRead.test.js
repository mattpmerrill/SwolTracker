import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '../test/hookHarness.js';

vi.mock('react', async () => (await import('../test/hookHarness.js')).fakeReact);

const db = vi.hoisted(() => ({}));
vi.mock('../lib/supabase', () => ({ db }));

import { isBootstrapLoadError, useAppBootstrap } from './useAppBootstrap';

const flush = () => new Promise((resolve) => { setTimeout(resolve, 0); });
const authUser = { id: 'u1', email: 'a@x.com', user_metadata: {} };

// A signed-in person whose profile row could not be read must get the retry screen, never onboarding.
// `getProfile` keeps the old answer (null on any failure) so a bootstrap still reading it would fail these.
function installDb({ read }) {
  Object.assign(db, {
    getProfile: vi.fn().mockResolvedValue(null),
    readProfile: vi.fn(read),
  });
}

async function load() {
  const view = renderHook((user) => useAppBootstrap(user), authUser);
  await flush();
  const out = view.result.current;
  view.unmount();
  return out;
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('app bootstrap and a failed profile read', () => {
  it('a read that failed is a load error (retry screen), not a new user', async () => {
    installDb({ read: async () => ({ profile: null, error: new Error('network') }) });
    const { onboarding, bundle, loadError, isLoading } = await load();
    expect(onboarding).toBeNull();
    expect(bundle).toBeNull();
    expect(loadError).toBeTruthy();
    expect(isLoading).toBe(false);
    expect(isBootstrapLoadError(loadError, bundle)).toBe(true);
  });

  it('a read that threw is a load error too', async () => {
    installDb({ read: async () => { throw new Error('offline'); } });
    const { onboarding, loadError } = await load();
    expect(onboarding).toBeNull();
    expect(loadError).toBeTruthy();
  });

  it('a profile row that does not exist is a new user: onboarding', async () => {
    installDb({ read: async () => ({ profile: null, error: null }) });
    const { onboarding, loadError } = await load();
    expect(loadError).toBeNull();
    expect(onboarding.id).toBe('u1');
  });

  it('a profile that is not onboarded yet goes to onboarding', async () => {
    installDb({ read: async () => ({ profile: { onboarding_completed: false }, error: null }) });
    const { onboarding, loadError } = await load();
    expect(loadError).toBeNull();
    expect(onboarding.id).toBe('u1');
  });

  it('retrying after the failure loads normally', async () => {
    let calls = 0;
    installDb({
      read: async () => {
        calls += 1;
        return calls === 1 ? { profile: null, error: new Error('network') } : { profile: { onboarding_completed: false }, error: null };
      },
    });
    const view = renderHook((user) => useAppBootstrap(user), authUser);
    await flush();
    expect(view.result.current.loadError).toBeTruthy();
    view.result.current.reload();
    await flush();
    expect(view.result.current.loadError).toBeNull();
    expect(view.result.current.onboarding.id).toBe('u1');
    view.unmount();
  });
});
