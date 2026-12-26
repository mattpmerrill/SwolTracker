// While check-ins are shelved (CHECKIN_SHELVED = true, ADR-006) /api/checkin must answer exactly as
// it did on Temporal: OPTIONS 200, other methods 405, a malformed body 400, and every well-formed
// request 503 { error: "Check-ins are off right now." } before auth, the database or any operation.
// Nothing is mocked except the database client and the tool kit, which fail the test if reached.
// This file pins the answer that ships; api/_checkin.test.js runs the feature as if it were on.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { CHECKIN_SHELVED } from '../mcp/dist/shared/checkin-contract.js';

const h = vi.hoisted(() => ({ clients: 0, kits: 0 }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => { h.clients += 1; throw new Error('the database must not be reached while shelved'); } }));
vi.mock('../mcp/dist/mcp/src/sdk-adapter.js', () => ({ buildToolKit: () => { h.kits += 1; throw new Error('the tool kit must not be built while shelved'); } }));

import handler from './checkin.js';

const UID = '3f2b7a52-5d0a-4f3e-9c11-0a6f6a0e8a11';
const CID = '5b8e6f3a-1c2d-4e5f-8a9b-0c1d2e3f4a5b';
const OID = '6c9f7a4b-2d3e-4f50-9bac-1d2e3f4a5b6c';

const VALID_BODIES = [
  { action: 'status' },
  { action: 'settings', enabled: true },
  { action: 'settings', enabled: false },
  { action: 'decide', checkinId: CID, acceptIds: ['c1', 'c2'] },
  { action: 'decide', checkinId: CID, acceptIds: [] },
  { action: 'missed', offerId: OID, accept: true },
  { action: 'missed', offerId: OID, accept: false },
  { action: 'event', type: 'day_missed', week: 3, day: 'Monday' },
];

async function call(body, { headers = {}, method = 'POST' } = {}) {
  const res = {
    statusCode: 200,
    body: undefined,
    headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; },
    json(b) { this.body = b; return this; },
    end() { return this; },
  };
  await handler({ method, body, headers }, res);
  return res;
}

beforeEach(() => {
  h.clients = 0;
  h.kits = 0;
  for (const key of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'TEMPORAL_ADDRESS', 'TEMPORAL_NAMESPACE']) delete process.env[key];
});

describe('/api/checkin while shelved', () => {
  it('ships shelved', () => {
    expect(CHECKIN_SHELVED).toBe(true);
  });

  it('answers 503 with the same body to every well-formed request, signed in or not', async () => {
    for (const body of VALID_BODIES) {
      for (const headers of [{}, { authorization: 'Bearer not-a-real-token' }, { authorization: 'Basic abc' }]) {
        const res = await call(body, { headers });
        expect(res.statusCode, `${JSON.stringify(body)} ${JSON.stringify(headers)}`).toBe(503);
        expect(res.body).toEqual({ error: 'Check-ins are off right now.' });
      }
    }
  });

  it('answers 503 the same way with the server fully configured, and still touches nothing', async () => {
    process.env.SUPABASE_URL = 'http://localhost:54321';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-not-real';
    for (const body of VALID_BODIES) {
      const res = await call(body, { headers: { authorization: 'Bearer anything' } });
      expect(res).toMatchObject({ statusCode: 503, body: { error: 'Check-ins are off right now.' } });
    }
    expect(h.clients).toBe(0);
    expect(h.kits).toBe(0);
  });

  it('is unchanged by leftover Temporal variables: they no longer matter', async () => {
    process.env.TEMPORAL_ADDRESS = 'localhost:7233';
    process.env.TEMPORAL_NAMESPACE = 'default';
    try {
      const res = await call({ action: 'status' });
      expect(res).toMatchObject({ statusCode: 503, body: { error: 'Check-ins are off right now.' } });
    } finally {
      delete process.env.TEMPORAL_ADDRESS;
      delete process.env.TEMPORAL_NAMESPACE;
    }
  });

  it('still rejects a malformed body with 400 first, and other methods with 405', async () => {
    for (const body of [undefined, null, {}, { action: 'nope' }, { action: 'settings' }, { action: 'settings', enabled: 'yes' }, { action: 'decide', checkinId: 'x', acceptIds: [] }, { action: 'event', type: 'day_missed', week: 0, day: 'Monday' }, { action: 'event', type: 'day_missed', week: 2, day: 'Someday' }]) {
      const res = await call(body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
      expect(res.body).toEqual({ error: 'That request looked off. Try again.' });
    }
    for (const method of ['GET', 'PUT', 'DELETE', 'PATCH']) {
      expect(await call(VALID_BODIES[0], { method })).toMatchObject({ statusCode: 405, body: { error: 'Method not allowed' } });
    }
  });

  it('answers a preflight OPTIONS with 200 and no body', async () => {
    const res = await call(undefined, { method: 'OPTIONS' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toBeUndefined();
  });

  it('never reaches the database or the tool kit', async () => {
    for (const body of VALID_BODIES) await call(body, { headers: { authorization: `Bearer ${UID}` } });
    expect(h.clients).toBe(0);
    expect(h.kits).toBe(0);
  });
});
