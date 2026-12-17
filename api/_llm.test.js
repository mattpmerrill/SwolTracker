// POST /api/llm end to end with a faked Supabase and a stubbed provider fetch. Only the boundaries are
// mocked (supabase-js, Sentry, global fetch); the handler, dispatch, retry and guard code are real.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createFakeSupabase } from './_fake-supabase.js';

const h = vi.hoisted(() => ({ fake: null, allowed: true, setting: null }));

vi.mock('@supabase/supabase-js', () => ({ createClient: () => h.fake.client }));
vi.mock('./_sentry.js', () => ({ initSentry: vi.fn(), captureException: vi.fn() }));

import handler from './llm.js';
import { captureException } from './_sentry.js';
import { OPENROUTER_REASONING_HEADROOM } from './_llm-core.js';

function makeRes() {
  return {
    statusCode: 200,
    body: undefined,
    headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    end() { return this; },
  };
}

// Run the handler and let the retry delay pass on fake timers.
async function call(body, { token = 'good-token' } = {}) {
  const req = { method: 'POST', body, headers: token ? { authorization: `Bearer ${token}` } : {} };
  const res = makeRes();
  const done = handler(req, res);
  await vi.advanceTimersByTimeAsync(5000);
  await done;
  return res;
}

const base = (extra = {}) => ({ provider: 'openrouter', systemPrompt: 'sys', userPrompt: 'usr', requestType: 'weekly', ...extra });

const okReply = (text = '{"Monday":{}}') => ({
  model: 'routed/model',
  choices: [{ message: { content: text }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 1488, completion_tokens: 900 },
});
const productionReply = () => ({
  model: 'routed/model',
  choices: [{ message: { content: '' }, finish_reason: 'length' }],
  usage: { prompt_tokens: 1488, completion_tokens: 8000 },
});

function stubFetch(...bodies) {
  let i = 0;
  const fetchMock = vi.fn(async () => {
    const body = bodies[Math.min(i++, bodies.length - 1)];
    return { ok: true, status: 200, json: async () => body };
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const usageLogs = () => h.fake.writes('rpc', 'log_api_usage').map((entry) => entry.payload);
const rateChecks = () => h.fake.writes('rpc', 'check_rate_limit').map((entry) => entry.payload);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('OPENROUTER_API_KEY', 'test-key-not-real');
  vi.stubEnv('OPENAI_API_KEY', 'test-key-not-real');
  vi.stubEnv('ANTHROPIC_API_KEY', '');
  vi.stubEnv('GEMINI_API_KEY', '');
  vi.stubEnv('SUPABASE_URL', 'http://localhost:54321');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-role-not-real');
  h.allowed = true;
  h.setting = null;
  h.fake = createFakeSupabase({}, {
    rpc: { check_rate_limit: () => h.allowed, get_app_setting: () => h.setting },
    auth: (token) => (token === 'good-token' ? 'user-1' : null),
  });
  vi.mocked(captureException).mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('request type validation', () => {
  it('rejects a requestType that is not in the table with 400 before any provider or limit call', async () => {
    const fetchMock = stubFetch(okReply());
    const res = await call(base({ requestType: 'free_for_all' }));
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/requestType/);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rateChecks()).toHaveLength(0);
    expect(usageLogs()).toHaveLength(0);
  });

  it('rejects names inherited from Object.prototype', async () => {
    stubFetch(okReply());
    expect((await call(base({ requestType: 'constructor' }))).statusCode).toBe(400);
    expect((await call(base({ requestType: '__proto__' }))).statusCode).toBe(400);
  });

  it.each(['onboarding', 'swap', 'weekly', 'program_outline', 'program_week'])('accepts %s', async (requestType) => {
    stubFetch(okReply());
    expect((await call(base({ requestType }))).statusCode).toBe(200);
  });

  it('defaults a missing requestType to weekly', async () => {
    const fetchMock = stubFetch(okReply());
    const res = await call(base({ requestType: undefined }));
    expect(res.statusCode).toBe(200);
    // The weekly reply budget; this test's provider is OpenRouter, which also gets room for reasoning.
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).max_tokens).toBe(8000 + OPENROUTER_REASONING_HEADROOM);
    expect(usageLogs()[0].p_request_type).toBe('weekly');
  });
});

describe('rate limits per operation', () => {
  it('program_week is counted under its own operation with 80 per day', async () => {
    stubFetch(okReply());
    await call(base({ requestType: 'program_week' }));
    expect(rateChecks()).toEqual([
      { p_user_id: 'user-1', p_operation: 'ai_program_week', p_max_requests: 80, p_window_minutes: 1440 },
    ]);
  });

  it.each(['onboarding', 'swap', 'weekly', 'program_outline'])('%s stays on ai_generation with 20 per day', async (requestType) => {
    stubFetch(okReply());
    await call(base({ requestType }));
    expect(rateChecks()).toEqual([
      { p_user_id: 'user-1', p_operation: 'ai_generation', p_max_requests: 20, p_window_minutes: 1440 },
    ]);
  });

  it('answers 429 with the limit for that operation and never calls the provider', async () => {
    const fetchMock = stubFetch(okReply());
    h.allowed = false;
    const res = await call(base({ requestType: 'program_week' }));
    expect(res.statusCode).toBe(429);
    expect(res.body.error).toMatch(/80\/day/);
    // The browser tells this 429 from the provider's own rate limit by the code, not the sentence.
    expect(res.body.code).toBe('daily_limit');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('when the limiter itself fails, the paid path stays shut', () => {
  const LIMITER_MESSAGE = 'Could not check your usage limit. Try again in a minute.';

  // The shared fake cannot return an rpc error, so wrap its client for these tests.
  function breakLimiter(mode) {
    const original = h.fake.client.rpc;
    const limiterCalls = [];
    h.fake.client.rpc = async (name, args) => {
      if (name !== 'check_rate_limit') return original(name, args);
      limiterCalls.push(args);
      if (mode === 'throws') throw new Error('connect ETIMEDOUT db.internal:5432 for user-1');
      if (mode === 'no-data') return { data: null, error: null };
      return { data: null, error: { code: '57014', message: 'canceling statement for user-1 due to statement timeout' } };
    };
    return limiterCalls;
  }

  it.each(['error-object', 'throws', 'no-data'])('answers 503 before any model call when the limiter %s', async (mode) => {
    const fetchMock = stubFetch(okReply());
    const limiterCalls = breakLimiter(mode);
    const res = await call(base({ requestType: 'program_week' }));
    expect(limiterCalls).toHaveLength(1);
    expect(res.statusCode).toBe(503);
    expect(res.body).toEqual({ error: LIMITER_MESSAGE });
    expect(fetchMock).not.toHaveBeenCalled();
    // No settings read, no usage row (not even a failed one): nothing was spent.
    expect(h.fake.writes('rpc', 'get_app_setting')).toHaveLength(0);
    expect(usageLogs()).toHaveLength(0);
  });

  it('logs the failure on the server without the user id or the database message', async () => {
    stubFetch(okReply());
    breakLimiter('error-object');
    console.error.mockClear();
    await call(base());
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logged).toMatch(/check_rate_limit/);
    expect(logged).not.toMatch(/user-1/);
    expect(logged).not.toMatch(/statement timeout/);
    breakLimiter('throws');
    console.error.mockClear();
    await call(base());
    const loggedThrow = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(loggedThrow).not.toMatch(/user-1|ETIMEDOUT/);
  });

  it('a limiter that answers true still lets the request through, and false is still a 429', async () => {
    stubFetch(okReply());
    expect((await call(base())).statusCode).toBe(200);
    h.allowed = false;
    expect((await call(base())).statusCode).toBe(429);
  });
});

describe('provider budget and model per request type', () => {
  it.each([
    ['onboarding', 4000, 'gpt-4o-mini'],
    ['swap', 4000, 'gpt-4o-mini'],
    ['weekly', 8000, 'gpt-4o'],
    ['program_outline', 3000, 'gpt-4o'],
    ['program_week', 8000, 'gpt-4o'],
  ])('%s sends max_tokens %i and model %s', async (requestType, maxTokens, model) => {
    const fetchMock = stubFetch(okReply());
    await call(base({ provider: 'openai', requestType }));
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sent.max_tokens).toBe(maxTokens);
    expect(sent.model).toBe(model);
  });

  it('the per-provider override from app settings still applies to the new types', async () => {
    h.setting = ' custom-model ';
    const fetchMock = stubFetch(okReply());
    await call(base({ provider: 'openai', requestType: 'program_week' }));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toBe('custom-model');
  });
});

describe('a normal reply', () => {
  it('is 200 with the content and a successful usage log', async () => {
    stubFetch(okReply('{"Monday":{}}'));
    const res = await call(base());
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ content: '{"Monday":{}}', provider: 'openrouter', model: 'routed/model' });
    expect(usageLogs()).toEqual([
      {
        p_user_id: 'user-1',
        p_request_type: 'weekly',
        p_model: 'routed/model',
        p_prompt_tokens: 1488,
        p_completion_tokens: 900,
        p_success: true,
        p_error_message: null,
      },
    ]);
    expect(captureException).not.toHaveBeenCalled();
  });
});

describe('a cut-off reply (production 2026-11-28)', () => {
  it('is 502 llm_truncated, not retried, logged as failed with the token counts, not sent to Sentry', async () => {
    const fetchMock = stubFetch(productionReply());
    const res = await call(base({ requestType: 'weekly' }));

    expect(res.statusCode).toBe(502);
    expect(res.body).toEqual({ error: 'The AI ran out of room before it finished. Try again.', code: 'llm_truncated' });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const logs = usageLogs();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      p_user_id: 'user-1',
      p_request_type: 'weekly',
      p_model: 'routed/model',
      p_prompt_tokens: 1488,
      p_completion_tokens: 8000,
      p_success: false,
    });
    expect(logs[0].p_error_message).toMatch(/truncated/);
    expect(captureException).not.toHaveBeenCalled();
    // The error is still visible in the function logs.
    expect(console.error).toHaveBeenCalled();
  });
});

describe('an empty reply', () => {
  it('is retried once, then 502 llm_empty and logged as failed', async () => {
    const fetchMock = stubFetch({ ...okReply(''), usage: { prompt_tokens: 50, completion_tokens: 0 } });
    const res = await call(base());

    expect(res.statusCode).toBe(502);
    expect(res.body).toEqual({ error: 'The AI returned an empty reply. Try again.', code: 'llm_empty' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(usageLogs()).toHaveLength(1);
    expect(usageLogs()[0]).toMatchObject({ p_success: false, p_prompt_tokens: 50, p_completion_tokens: 0 });
    expect(usageLogs()[0].p_error_message).toMatch(/empty/);
    expect(captureException).not.toHaveBeenCalled();
  });

  it('succeeds when the single retry returns text', async () => {
    const fetchMock = stubFetch(okReply(''), okReply('{"Monday":{}}'));
    const res = await call(base());
    expect(res.statusCode).toBe(200);
    expect(res.body.content).toBe('{"Monday":{}}');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(usageLogs()).toHaveLength(1);
    expect(usageLogs()[0].p_success).toBe(true);
  });
});

describe('other provider errors', () => {
  it('still map to a fixed public message, are logged as failed and still go to Sentry', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false,
      status: 401,
      json: async () => ({ error: { message: 'Invalid API key sk-live-secret' } }),
    })));
    const res = await call(base());
    expect(res.statusCode).toBe(502);
    expect(JSON.stringify(res.body)).not.toMatch(/sk-live-secret|Invalid API key/);
    expect(res.body.code).toBeUndefined();
    expect(usageLogs()).toHaveLength(1);
    expect(usageLogs()[0].p_success).toBe(false);
    expect(captureException).toHaveBeenCalledTimes(1);
  });
});
