// Browser client for /api/llm: per-request-type timeout, the server's error code, auth header.
// fetch and the supabase module are stubbed; fake timers drive the abort.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock('./supabase', () => ({ supabase: { auth: { getSession: mocks.getSession } } }));

import { generateWithLlm } from './llm';

const jsonResponse = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

// A fetch that never answers, but rejects with AbortError when the client aborts it.
function hangingFetch() {
  const fetchMock = vi.fn((_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const generate = (requestType) => generateWithLlm('openrouter', 'sys', 'usr', requestType);

beforeEach(() => {
  mocks.getSession.mockReset();
  mocks.getSession.mockResolvedValue({ data: { session: { access_token: 'jwt-123' } } });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('timeout per request type', () => {
  // The browser must outlast the server (270 s for the provider call), otherwise a slow generation
  // fails in the tab while the server keeps spending tokens.
  it.each([
    ['weekly', 280_000],
    ['program_week', 150_000],
    ['program_outline', 90_000],
    ['onboarding', 65_000],
    ['swap', 65_000],
  ])('%s aborts after %i ms and not a moment before', async (requestType, timeoutMs) => {
    vi.useFakeTimers();
    hangingFetch();
    let settled = false;
    const outcome = generate(requestType).then(() => 'resolved', (error) => { settled = true; return error; });

    await vi.advanceTimersByTimeAsync(timeoutMs - 1);
    expect(settled).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    const error = await outcome;
    expect(error.errorType).toBe('timeout');
    expect(error.message).toMatch(/too long/i);
  });

  it('falls back to 65 s for a request type it does not know', async () => {
    vi.useFakeTimers();
    hangingFetch();
    const outcome = generate('something_new').then(() => 'resolved', (error) => error);
    await vi.advanceTimersByTimeAsync(65_000);
    expect((await outcome).errorType).toBe('timeout');
  });
});

describe('request', () => {
  it('sends the access token and the request type', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(200, { content: 'ok', usage: {}, model: 'm' }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await generate('program_week');

    expect(result.content).toBe('ok');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/llm');
    expect(init.headers.Authorization).toBe('Bearer jwt-123');
    expect(JSON.parse(init.body)).toEqual({ provider: 'openrouter', systemPrompt: 'sys', userPrompt: 'usr', requestType: 'program_week' });
  });
});

describe('errors from the server', () => {
  it.each([
    ['llm_truncated', 'output_truncated', /ran out of room/i],
    ['llm_empty', 'output_empty', /empty reply/i],
  ])('keeps code %s and shows a specific message', async (code, errorType, message) => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(502, { error: 'public sentence', code })));

    const error = await generate('weekly').catch((e) => e);

    expect(error.code).toBe(code);
    expect(error.errorType).toBe(errorType);
    expect(error.category).toBe('llm');
    expect(error.message).toMatch(message);
    // The raw server text is kept for logs, not shown.
    expect(error.originalError.message).toBe('public sentence');
  });

  it('logs the original server message through the db helper', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(502, { error: 'The AI ran out of room before it finished. Try again.', code: 'llm_truncated' })));
    const db = { logError: vi.fn(async () => 'log-1') };

    await generateWithLlm('openrouter', 's', 'u', 'weekly', db, 'user-1').catch(() => {});

    expect(db.logError).toHaveBeenCalledTimes(1);
    expect(db.logError.mock.calls[0][1]).toMatch(/ran out of room/);
  });

  it('without a code keeps today\'s behavior: message-based type, generic text', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(500, { error: 'Failed to generate. Try again.' })));
    const error = await generate('weekly').catch((e) => e);
    expect(error.errorType).toBe('default');
    expect(error.code).toBeUndefined();
    expect(error.message).toBe('Failed to generate your workout. Please try again.');
  });

  it('still maps a 429 body to the rate limit message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(429, { error: 'The AI service is rate limited. Try again shortly.' })));
    const error = await generate('weekly').catch((e) => e);
    expect(error.errorType).toBe('rate_limit');
  });

  it('uses the status when the body has no error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503, json: async () => { throw new Error('not json'); } })));
    const error = await generate('weekly').catch((e) => e);
    expect(error.errorType).toBe('server_error');
    expect(error.originalError.message).toBe('LLM request failed: 503');
  });
});
