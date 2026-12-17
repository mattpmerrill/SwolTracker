import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  utf8Bytes,
  isPromptTooLarge,
  publicLlmError,
  rateLimitFor,
  checkRateLimit,
  MAX_PROMPT_BYTES,
} from './_llm-guard.js';
import { LlmOutputError } from './_llm-core.js';

describe('utf8Bytes / isPromptTooLarge', () => {
  it('counts UTF-8 bytes', () => {
    expect(utf8Bytes('abc')).toBe(3);
    expect(utf8Bytes('é')).toBe(2);
  });

  it('rejects oversized prompts', () => {
    expect(isPromptTooLarge('sys', 'user')).toBe(false);
    const huge = 'x'.repeat(MAX_PROMPT_BYTES + 1);
    expect(isPromptTooLarge(huge, 'ok')).toBe(true);
    expect(isPromptTooLarge('ok', huge)).toBe(true);
  });
});

describe('publicLlmError', () => {
  it('does not leak raw provider messages', () => {
    const mapped = publicLlmError(new Error('Invalid API key sk-secret-abc'));
    expect(mapped.status).toBe(502);
    expect(mapped.error).not.toMatch(/sk-secret/);
    expect(mapped.error).not.toMatch(/Invalid API key/);
  });

  it('maps timeout and rate limit', () => {
    expect(publicLlmError(new Error('timeout after 270s')).status).toBe(504);
    expect(publicLlmError(new Error('429 rate limit')).status).toBe(429);
  });

  // Both are a 429; only the lifter's own allowance carries the code that makes the browser stop.
  it('gives the provider\'s rate limit no daily_limit code', () => {
    expect(publicLlmError(new Error('429 rate limit')).code).toBeUndefined();
  });

  it('maps a cut-off or empty reply to a fixed sentence and a code, without the message', () => {
    // The messages carry words the generic rules would match ('timeout', '429', 'api key').
    const truncated = publicLlmError(new LlmOutputError('truncated', { usage: { prompt_tokens: 1, completion_tokens: 2 } }));
    expect(truncated).toEqual({ status: 502, error: 'The AI ran out of room before it finished. Try again.', code: 'llm_truncated' });
    const empty = publicLlmError(new LlmOutputError('empty'));
    expect(empty).toEqual({ status: 502, error: 'The AI returned an empty reply. Try again.', code: 'llm_empty' });
  });

  it('adds no code to the other mappings', () => {
    expect(publicLlmError(new Error('boom'))).toEqual({ status: 500, error: 'Failed to generate. Try again.' });
  });
});

describe('rateLimitFor', () => {
  it.each(['onboarding', 'swap', 'weekly', 'program_outline'])('%s shares the 20 a day ai_generation allowance', (requestType) => {
    expect(rateLimitFor(requestType)).toEqual({
      operation: 'ai_generation',
      max: 20,
      windowMinutes: 1440,
      message: 'Daily AI generation limit reached (20/day). Try again tomorrow.',
    });
  });

  it('counts program_week under its own operation with 80 a day', () => {
    expect(rateLimitFor('program_week')).toEqual({
      operation: 'ai_program_week',
      max: 80,
      windowMinutes: 1440,
      message: 'Daily AI program-week limit reached (80/day). Try again tomorrow.',
    });
  });
});

describe('checkRateLimit (fails closed)', () => {
  const args = { userId: 'user-9', operation: 'ai_generation', max: 20, windowMinutes: 1440 };
  const clientReturning = (result) => ({ rpc: async () => result });
  let errors;
  beforeEach(() => { errors = vi.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('passes the arguments to check_rate_limit and maps true and false', async () => {
    const rpc = vi.fn(async () => ({ data: true, error: null }));
    expect(await checkRateLimit({ rpc }, args)).toBe('allowed');
    expect(rpc).toHaveBeenCalledWith('check_rate_limit', {
      p_user_id: 'user-9', p_operation: 'ai_generation', p_max_requests: 20, p_window_minutes: 1440,
    });
    expect(await checkRateLimit(clientReturning({ data: false, error: null }), args)).toBe('blocked');
  });

  it.each([
    ['an error object', { data: null, error: { code: '57014', message: 'timeout for user-9' } }],
    ['no data and no error', { data: null, error: null }],
    ['a non-boolean answer', { data: 'yes', error: null }],
  ])('is unavailable on %s', async (_label, result) => {
    expect(await checkRateLimit(clientReturning(result), args)).toBe('unavailable');
    expect(JSON.stringify(errors.mock.calls)).not.toMatch(/user-9/);
  });

  it('is unavailable when the call throws, and logs no message text', async () => {
    const client = { rpc: async () => { throw new Error('ETIMEDOUT for user-9'); } };
    expect(await checkRateLimit(client, args)).toBe('unavailable');
    expect(JSON.stringify(errors.mock.calls)).not.toMatch(/user-9|ETIMEDOUT/);
  });
});
