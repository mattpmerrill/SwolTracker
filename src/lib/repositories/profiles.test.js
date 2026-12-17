import { describe, it, expect } from 'vitest';
import { createProfilesRepo } from './profiles';
import { createMockSupabase } from '../../test/mockSupabase';

describe('profilesRepo', () => {
  it('getProfile returns the row for the given userId', async () => {
    const sb = createMockSupabase();
    sb.respond('profiles', 'maybeSingle', { data: { id: 'u1', name: 'Matt' }, error: null });
    const repo = createProfilesRepo(sb);
    const profile = await repo.getProfile('u1');
    expect(profile).toEqual({ id: 'u1', name: 'Matt' });
    expect(sb.calls[0]).toEqual(['profiles', 'from', []]);
  });

  it('updateProfile returns the updated row', async () => {
    const sb = createMockSupabase();
    sb.respond('profiles', 'single', { data: { id: 'u1', name: 'Updated' }, error: null });
    const repo = createProfilesRepo(sb);
    const result = await repo.updateProfile('u1', { name: 'Updated' });
    expect(result).toEqual({ id: 'u1', name: 'Updated' });
  });
});

describe('profilesRepo.readProfile', () => {
  it('returns the row with no error', async () => {
    const sb = createMockSupabase();
    sb.respond('profiles', 'maybeSingle', { data: { id: 'u1' }, error: null });
    expect(await createProfilesRepo(sb).readProfile('u1')).toEqual({ profile: { id: 'u1' }, error: null });
  });

  it('says "no row" without an error, so a new user can be told from a failed read', async () => {
    const sb = createMockSupabase();
    sb.respond('profiles', 'maybeSingle', { data: null, error: null });
    expect(await createProfilesRepo(sb).readProfile('u1')).toEqual({ profile: null, error: null });
  });

  it('hands the error back when the read failed', async () => {
    const sb = createMockSupabase();
    const error = { message: 'fetch failed' };
    sb.respond('profiles', 'maybeSingle', { data: null, error });
    expect(await createProfilesRepo(sb).readProfile('u1')).toEqual({ profile: null, error });
  });

  it('reports an unconfigured client as an error, not as a missing profile', async () => {
    const result = await createProfilesRepo(null).readProfile('u1');
    expect(result.profile).toBeNull();
    expect(result.error).toBeTruthy();
  });

  it('getProfile keeps answering the row, or null for anything else', async () => {
    const sb = createMockSupabase();
    sb.respond('profiles', 'maybeSingle', { data: null, error: { message: 'x' } });
    expect(await createProfilesRepo(sb).getProfile('u1')).toBeNull();
  });
});
