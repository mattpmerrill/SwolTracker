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

describe('a caller\'s abort signal', () => {
  const callWith = (signal, db = null) => generateWithLlm('openrouter', 'sys', 'usr', 'program_week', db, 'user-1', signal);

  it('stops the request and reports a cancel, not a timeout, and logs nothing', async () => {
    vi.useFakeTimers();
    const fetchMock = hangingFetch();
    const db = { logError: vi.fn(async () => 'log-1') };
    const caller = new AbortController();
    const outcome = callWith(caller.signal, db).then(() => 'resolved', (error) => error);

    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    caller.abort();
    const error = await outcome;

    expect(error.name).toBe('AbortError');
    expect(error.errorType).toBe('cancelled');
    expect(error.message).not.toMatch(/too long|timed out/i);
    expect(db.logError).not.toHaveBeenCalled();
    // The timeout timer must not outlive the request.
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels at once for a signal that is already aborted', async () => {
    const fetchMock = vi.fn((_url, { signal }) => (signal.aborted
      ? Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
      : new Promise(() => {})));
    vi.stubGlobal('fetch', fetchMock);
    const caller = new AbortController();
    caller.abort();

    const error = await callWith(caller.signal).catch((e) => e);

    expect(error.errorType).toBe('cancelled');
  });

  it('still times out on its own timer when the caller never aborts', async () => {
    vi.useFakeTimers();
    hangingFetch();
    const caller = new AbortController();
    const outcome = callWith(caller.signal).then(() => 'resolved', (error) => error);
    await vi.advanceTimersByTimeAsync(150_000);
    const error = await outcome;
    expect(error.errorType).toBe('timeout');
    expect(error.name).not.toBe('AbortError');
  });

  it('leaves no listener on the caller\'s signal after a normal answer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(200, { content: 'ok', usage: {}, model: 'm' })));
    const caller = new AbortController();
    const removeListener = vi.spyOn(caller.signal, 'removeEventListener');
    await callWith(caller.signal);
    expect(removeListener).toHaveBeenCalledWith('abort', expect.any(Function));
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

  // The lifter used to see 'Failed to generate your workout' for this, because the sentence has
  // neither "rate limit" nor "429" in it.
  it.each([
    'Daily AI generation limit reached (20/day). Try again tomorrow.',
    'Daily AI program-week limit reached (80/day). Try again tomorrow.',
  ])('shows the server sentence for the daily allowance: %s', async (sentence) => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(429, { error: sentence })));
    const error = await generate('program_outline').catch((e) => e);
    expect(error.errorType).toBe('daily_limit');
    expect(error.status).toBe(429);
    expect(error.message).toBe(sentence);
    expect(error.originalError.message).toBe(sentence);
  });

  // The server names the daily allowance with a code, so a reworded sentence cannot hide it.
  it('classifies the daily allowance by its code, whatever the sentence says', async () => {
    const sentence = 'You have used up the program-writing allowance for today.';
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(429, { error: sentence, code: 'daily_limit' })));
    const error = await generate('program_week').catch((e) => e);
    expect(error.errorType).toBe('daily_limit');
    expect(error.code).toBe('daily_limit');
    expect(error.message).toBe(sentence);
  });

  it('does not take a daily-sounding sentence for the allowance when the server sent another code', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(429, { error: 'Daily limit of the provider reached', code: 'provider_busy' })));
    const error = await generate('program_week').catch((e) => e);
    expect(error.errorType).not.toBe('daily_limit');
  });

  it('keeps the provider rate limit (also a 429) apart from the daily allowance', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(429, { error: 'The AI service is rate limited. Try again shortly.' })));
    const error = await generate('program_week').catch((e) => e);
    expect(error.errorType).toBe('rate_limit');
    expect(error.status).toBe(429);
    expect(error.message).toBe('Too many requests. Please wait a moment and try again.');
  });

  it('carries the HTTP status so a caller can tell an expired session from other failures', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(401, { error: 'Invalid or expired token.' })));
    const error = await generate('program_week').catch((e) => e);
    expect(error.status).toBe(401);
  });

  it('has no status when the request never got an answer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    const error = await generate('program_week').catch((e) => e);
    expect(error.status).toBeUndefined();
    expect(error.originalError.message).toBe('Failed to fetch');
  });

  it('uses the status when the body has no error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503, json: async () => { throw new Error('not json'); } })));
    const error = await generate('weekly').catch((e) => e);
    expect(error.errorType).toBe('server_error');
    expect(error.originalError.message).toBe('LLM request failed: 503');
  });
});
