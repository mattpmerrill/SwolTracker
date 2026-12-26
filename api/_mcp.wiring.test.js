import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { createServer } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

// The real api/mcp.js handler behind a real HTTP server and the real MCP client.
// Only authentication is replaced; every other module is the production one.
// Needs `cd mcp && npm run build` (api/mcp.js imports the built adapter), like production.

const calls = [];
function makeSupabase() {
  const chain = new Proxy(function () {}, {
    get: (_t, prop) =>
      prop === 'then'
        ? (resolve) => resolve({ data: null, error: null })
        : (...args) => (calls.push([prop, args]), chain),
    apply: () => chain,
  });
  return {
    from: (table) => (calls.push(['from', [table]]), chain),
    rpc: (name) => (calls.push(['rpc', [name]]), Promise.resolve({ data: true, error: null })),
  };
}

vi.mock('./_mcp-shared.js', async (importOriginal) => {
  const orig = await importOriginal();
  return {
    ...orig,
    authenticateMcpRequest: vi.fn(async () => ({
      supabase: makeSupabase(),
      userId: 'u1',
      apiKeyId: 'k1',
      scopes: ['read', 'write:logs', 'write:program', 'coach'],
    })),
  };
});

const { default: handler } = await import('./mcp.js');

let httpServer;
let url;
beforeAll(async () => {
  httpServer = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString('utf8');
    req.body = raw ? JSON.parse(raw) : undefined;
    res.status = (code) => ((res.statusCode = code), res);
    res.json = (obj) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(obj));
    };
    await handler(req, res);
  });
  await new Promise((r) => httpServer.listen(0, '127.0.0.1', r));
  url = new URL(`http://127.0.0.1:${httpServer.address().port}/api/mcp`);
});
afterAll(() => new Promise((r) => httpServer.close(r)));
beforeEach(() => {
  calls.length = 0;
});

async function connect() {
  const client = new Client({ name: 'wiring-test', version: '0.0.0' });
  await client.connect(new StreamableHTTPClientTransport(url));
  return client;
}
const textOf = (res) => res.content.map((c) => c.text).join('\n');

describe('api/mcp.js wiring', () => {
  it('sends the first-contact instructions in the initialize reply', async () => {
    const client = await connect();
    const text = client.getInstructions();
    expect(text).toContain('get_onboarding_status');
    expect(text).toContain('build_first_program');
    expect(text).toContain('set_program_cycle');
    await client.close();
  });

  it('lists exactly 45 tools', async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(45);
    await client.close();
  });

  it('answers an unknown tool name with a typed, helpful error and executes nothing', async () => {
    const client = await connect();
    calls.length = 0;
    const res = await client.callTool({ name: 'get_workouts', arguments: {} });
    expect(res.isError).toBe(true);
    const body = JSON.parse(textOf(res));
    expect(body.ok).toBe(false);
    expect(body.error).toMatchObject({ code: 'not_found', retryable: false });
    expect(body.message).toContain('get_workouts');
    expect(body.did_you_mean).toEqual(expect.arrayContaining(['get_todays_workout', 'get_weekly_workout']));
    // nothing touched the database: no tool ran, no limiter call (the audit row is the only write)
    expect(calls.filter(([op]) => op === 'rpc')).toEqual([]);
    const tables = calls.filter(([op]) => op === 'from').map(([, a]) => a[0]);
    expect(tables.every((t) => t === 'tool_call_audit')).toBe(true);
    await client.close();
  });

  it('records the unknown name in the audit row as a failure', async () => {
    const client = await connect();
    calls.length = 0;
    await client.callTool({ name: 'shift_program', arguments: { weeks: 1 } });
    await new Promise((r) => setTimeout(r, 20));
    const insert = calls.find(([op]) => op === 'insert');
    expect(insert).toBeTruthy();
    expect(insert[1][0]).toMatchObject({ tool_name: 'shift_program', ok: false });
    await client.close();
  });

  it('gives shift_program the "removed" message', async () => {
    const client = await connect();
    const res = await client.callTool({ name: 'shift_program', arguments: {} });
    expect(res.isError).toBe(true);
    expect(JSON.parse(textOf(res)).message).toMatch(/no longer exists/i);
    await client.close();
  });

  it('a JSON-RPC batch body skips the did-you-mean reply and gets the SDK plain not-found (pinned, not wanted)', async () => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_workouts', arguments: {} } }]),
    });
    const raw = await res.text();
    expect(raw).not.toContain('did_you_mean');
    expect(raw).toMatch(/not found/i);
  });

  it('still runs a real tool normally', async () => {
    const client = await connect();
    const res = await client.callTool({ name: 'list_canonical_exercises', arguments: {} });
    expect(res.isError).toBeFalsy();
    await client.close();
  });
});
