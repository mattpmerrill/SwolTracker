import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const fakeDb = { rpcResult: { data: true, error: null }, rpcThrows: false };

vi.mock('@supabase/supabase-js', () => {
  const chain = () => {
    const c = {
      select: () => c,
      eq: () => c,
      update: () => c,
      single: async () => ({ data: { id: 'key-1', user_id: 'user-secret-id', revoked_at: null, scopes: ['read'] }, error: null }),
      then: (resolve) => resolve({ data: null, error: null }),
    };
    return c;
  };
  return {
    createClient: () => ({
      from: () => chain(),
      rpc: async () => {
        if (fakeDb.rpcThrows) throw new Error('network down for user-secret-id');
        return fakeDb.rpcResult;
      },
    }),
  };
});

const { authenticateMcpRequest, enforceLimit } = await import('./_mcp-shared.js');

const res = () => {
  const r = { statusCode: 200, body: null };
  r.status = (c) => ((r.statusCode = c), r);
  r.json = (b) => ((r.body = b), r);
  return r;
};
const req = { headers: { authorization: 'Bearer swol_test_key' } };

let errorSpy;
beforeEach(() => {
  process.env.SUPABASE_URL = 'http://localhost';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-for-test';
  fakeDb.rpcResult = { data: true, error: null };
  fakeDb.rpcThrows = false;
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => errorSpy.mockRestore());

const logged = () => errorSpy.mock.calls.flat().map(String).join(' | ');

describe('MCP rate limiter failure', () => {
  it('fails open and logs, without user data, when the limiter returns an error', async () => {
    fakeDb.rpcResult = { data: null, error: { code: '57014', message: 'timeout for user-secret-id' } };
    const r = res();
    const auth = await authenticateMcpRequest(req, r);
    expect(auth).not.toBeNull();
    expect(auth.userId).toBe('user-secret-id');
    expect(r.statusCode).toBe(200);
    const text = logged();
    expect(text).toContain('rate limiter');
    expect(text).toContain('mcp_request');
    expect(text).not.toContain('user-secret-id');
    expect(text).not.toContain('swol_test_key');
  });

  it('fails open and logs when the limiter call throws', async () => {
    fakeDb.rpcThrows = true;
    const ok = await enforceLimit({ rpc: async () => { throw new Error('network down for user-secret-id'); } }, 'user-secret-id', 'mcp_tool_update_max', 5, 60, res());
    expect(ok).toBe(true);
    expect(logged()).toContain('mcp_tool_update_max');
    expect(logged()).not.toContain('user-secret-id');
  });

  it('does not log when the limiter works, and still blocks over the limit', async () => {
    const r = res();
    expect(await enforceLimit({ rpc: async () => ({ data: true, error: null }) }, 'u', 'op', 5, 60, r)).toBe(true);
    expect(await enforceLimit({ rpc: async () => ({ data: false, error: null }) }, 'u', 'op', 5, 60, r)).toBe(false);
    expect(r.statusCode).toBe(429);
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
