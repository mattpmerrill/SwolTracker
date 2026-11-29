// Provider callers must tell the truth about empty and cut-off replies (production 2026-11-28: a
// 4-week program came back HTTP 200 with content '' after exactly 8000 completion tokens, and was
// logged as a success). No network: global fetch is stubbed and the retry delay runs on fake timers.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  callLlmWithConfig,
  assertUsableOutput,
  LlmOutputError,
  withRetry,
  REQUEST_TYPES,
  maxTokensFor,
  modelForRequestType,
  PROVIDER_CONFIGS,
  OPENROUTER_REASONING,
  OPENROUTER_REASONING_HEADROOM,
} from './_llm-core.js';

const USAGE = { prompt_tokens: 1488, completion_tokens: 8000 };

// One reply per provider, shaped like the real API. `finish` is the provider's own vocabulary.
const REPLIES = {
  openai: (text, finish) => ({
    choices: [{ message: { content: text }, finish_reason: finish ?? 'stop' }],
    usage: { prompt_tokens: 1488, completion_tokens: 8000 },
  }),
  openrouter: (text, finish) => ({
    model: 'routed/model',
    choices: [{ message: { content: text }, finish_reason: finish ?? 'stop' }],
    usage: { prompt_tokens: 1488, completion_tokens: 8000 },
  }),
  claude: (text, finish) => ({
    content: text === '' ? [] : [{ type: 'text', text }],
    stop_reason: finish ?? 'end_turn',
    usage: { input_tokens: 1488, output_tokens: 8000 },
  }),
  // Gemini omits content.parts entirely when MAX_TOKENS hits before any text.
  gemini: (text, finish) => ({
    candidates: [{ content: text === '' ? { role: 'model' } : { parts: [{ text }] }, finishReason: finish ?? 'STOP' }],
    usageMetadata: { promptTokenCount: 1488, candidatesTokenCount: 8000 },
  }),
};
const CUT_OFF = { openai: 'length', openrouter: 'length', claude: 'max_tokens', gemini: 'MAX_TOKENS' };
const PROVIDERS = Object.keys(REPLIES);

function stubFetch(body) {
  const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => body }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const run = (provider, extra = {}) =>
  callLlmWithConfig({ provider, apiKey: 'test-key-not-real', model: 'm', systemPrompt: 's', userPrompt: 'u', requestType: 'weekly', ...extra });

// Start the call, let the (fake) retry delay pass, and return the settled outcome.
async function settle(promise) {
  const outcome = promise.then((value) => ({ value }), (error) => ({ error }));
  await vi.advanceTimersByTimeAsync(5000);
  return outcome;
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe.each(PROVIDERS)('%s caller', (provider) => {
  it('returns a normal reply', async () => {
    const fetchMock = stubFetch(REPLIES[provider]('{"ok":true}'));
    const { value, error } = await settle(run(provider));
    expect(error).toBeUndefined();
    expect(value.content).toBe('{"ok":true}');
    expect(value.usage).toEqual(USAGE);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rejects a cut-off reply that still has text as truncated, without retrying', async () => {
    const fetchMock = stubFetch(REPLIES[provider]('{"Monday": {"foc', CUT_OFF[provider]));
    const { value, error } = await settle(run(provider));
    expect(value).toBeUndefined();
    expect(error).toBeInstanceOf(LlmOutputError);
    expect(error.code).toBe('truncated');
    expect(error.usage).toEqual(USAGE);
    expect(error.model).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rejects a cut-off reply with no text as truncated, not empty (the 2026-11-28 case)', async () => {
    const fetchMock = stubFetch(REPLIES[provider]('', CUT_OFF[provider]));
    const { value, error } = await settle(run(provider));
    expect(value).toBeUndefined();
    expect(error).toBeInstanceOf(LlmOutputError);
    expect(error.code).toBe('truncated');
    expect(error.usage).toEqual(USAGE);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rejects an empty reply as empty after exactly one retry', async () => {
    const fetchMock = stubFetch(REPLIES[provider](''));
    const { value, error } = await settle(run(provider));
    expect(value).toBeUndefined();
    expect(error).toBeInstanceOf(LlmOutputError);
    expect(error.code).toBe('empty');
    expect(error.usage).toEqual(USAGE);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('treats whitespace-only text as empty', async () => {
    stubFetch(REPLIES[provider]('  \n\t '));
    const { error } = await settle(run(provider));
    expect(error?.code).toBe('empty');
  });
});

describe('openrouter: the production reply', () => {
  it('content "" with finish_reason "length" is an error, not a success', async () => {
    stubFetch(REPLIES.openrouter('', 'length'));
    const { value, error } = await settle(run('openrouter', { model: 'openrouter/auto' }));
    expect(value).toBeUndefined();
    expect(error.code).toBe('truncated');
    // The model OpenRouter actually routed to is more useful in the usage log than 'openrouter/auto'.
    expect(error.model).toBe('routed/model');
  });
});

// Production 2026-11-29: openrouter/auto routed the program outline to a reasoning model, which spent
// all 3000 tokens of max_tokens thinking and returned no text, twice in a row.
describe('openrouter: a routed reasoning model must not eat the reply budget', () => {
  const reasoningReply = (text, finish, reasoningTokens) => ({
    model: 'routed/reasoner',
    choices: [{ message: { content: text }, finish_reason: finish }],
    usage: { prompt_tokens: 1428, completion_tokens: 3000, completion_tokens_details: { reasoning_tokens: reasoningTokens } },
  });

  it('asks for little reasoning and keeps it out of the response', async () => {
    const fetchMock = stubFetch(REPLIES.openrouter('{"ok":true}'));
    await settle(run('openrouter', { requestType: 'program_outline' }));
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.reasoning).toEqual({ effort: 'low', exclude: true });
    expect(OPENROUTER_REASONING.effort).not.toBe('none'); // rejected by models with mandatory reasoning
  });

  it('sends room for reasoning on top of the reply budget, for every request type', async () => {
    for (const requestType of Object.keys(REQUEST_TYPES)) {
      const fetchMock = stubFetch(REPLIES.openrouter('{"ok":true}'));
      await settle(run('openrouter', { requestType }));
      const body = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(body.max_tokens).toBe(REQUEST_TYPES[requestType].maxTokens + OPENROUTER_REASONING_HEADROOM);
      // At effort "low" OpenRouter gives reasoning about a fifth of max_tokens; the rest must still
      // cover the whole reply budget from the table.
      expect(body.max_tokens * 0.8).toBeGreaterThanOrEqual(REQUEST_TYPES[requestType].maxTokens);
    }
  });

  it('the other providers are not sent the OpenRouter parameter', async () => {
    for (const provider of PROVIDERS.filter((p) => p !== 'openrouter')) {
      const fetchMock = stubFetch(REPLIES[provider]('{"ok":true}'));
      await settle(run(provider));
      expect(JSON.parse(fetchMock.mock.calls[0][1].body).reasoning).toBeUndefined();
    }
  });

  it('reports reasoning tokens on a good reply', async () => {
    stubFetch(reasoningReply('{"ok":true}', 'stop', 412));
    const { value } = await settle(run('openrouter'));
    expect(value.usage).toEqual({ prompt_tokens: 1428, completion_tokens: 3000, reasoning_tokens: 412 });
  });

  it('leaves the usage shape alone when the model reports no reasoning', async () => {
    stubFetch(REPLIES.openrouter('{"ok":true}'));
    const { value } = await settle(run('openrouter'));
    expect(value.usage).toEqual({ prompt_tokens: 1488, completion_tokens: 8000 });
  });

  it('a cut-off reply says how much of it was reasoning, for the usage log', async () => {
    stubFetch(reasoningReply('', 'length', 2990));
    const { error } = await settle(run('openrouter', { requestType: 'program_outline' }));
    expect(error.code).toBe('truncated');
    expect(error.message).toBe('llm_truncated: the reply was cut off at the output token limit (2990 of 3000 completion tokens were reasoning)');
    expect(error.usage.reasoning_tokens).toBe(2990);
  });
});

describe('assertUsableOutput', () => {
  const usage = { prompt_tokens: 1, completion_tokens: 2 };

  it('returns the content when it is usable', () => {
    expect(assertUsableOutput({ content: 'hi', finish: 'stop', usage, model: 'm' })).toBe('hi');
    expect(assertUsableOutput({ content: 'hi' })).toBe('hi');
  });

  it.each(['length', 'max_tokens', 'MAX_TOKENS'])('finish %s is truncated even with text', (finish) => {
    expect(() => assertUsableOutput({ content: 'partial', finish, usage, model: 'm' })).toThrow(LlmOutputError);
    try {
      assertUsableOutput({ content: 'partial', finish, usage, model: 'm' });
    } catch (error) {
      expect(error.code).toBe('truncated');
      expect(error.usage).toEqual(usage);
      expect(error.model).toBe('m');
    }
  });

  it('truncated wins over empty', () => {
    expect(() => assertUsableOutput({ content: '', finish: 'length' })).toThrowError(expect.objectContaining({ code: 'truncated' }));
  });

  it.each(['', '   ', '\n\t', null, undefined])('content %j is empty', (content) => {
    expect(() => assertUsableOutput({ content, finish: 'stop' })).toThrowError(expect.objectContaining({ code: 'empty' }));
  });

  it('does not treat other finish reasons as a cut-off', () => {
    for (const finish of ['stop', 'end_turn', 'STOP', 'content_filter', undefined]) {
      expect(assertUsableOutput({ content: 'x', finish })).toBe('x');
    }
  });

  it('never puts provider text in the message', () => {
    try {
      assertUsableOutput({ content: 'partial', finish: 'length' });
    } catch (error) {
      expect(error.message).toMatch(/truncated/);
      expect(error.name).toBe('LlmOutputError');
    }
  });
});

describe('withRetry decisions', () => {
  const outputError = (code) => new LlmOutputError(code);
  const noWait = () => vi.fn(async () => {});

  it('never retries a truncated reply', async () => {
    const fn = vi.fn(async () => { throw outputError('truncated'); });
    const sleep = noWait();
    await expect(withRetry(fn, { sleep })).rejects.toMatchObject({ code: 'truncated' });
    expect(fn).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('retries an empty reply at most once', async () => {
    const fn = vi.fn(async () => { throw outputError('empty'); });
    const sleep = noWait();
    await expect(withRetry(fn, { sleep })).rejects.toMatchObject({ code: 'empty' });
    expect(fn).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it('returns the second attempt when the retry of an empty reply works', async () => {
    const fn = vi.fn().mockRejectedValueOnce(outputError('empty')).mockResolvedValueOnce('ok');
    await expect(withRetry(fn, { sleep: noWait() })).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('counts empty replies across other failures: a second empty reply is final', async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new Error('OpenAI API error: 500'))
      .mockRejectedValueOnce(outputError('empty'))
      .mockRejectedValueOnce(outputError('empty'));
    await expect(withRetry(fn, { sleep: noWait() })).rejects.toMatchObject({ code: 'empty' });
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('keeps today\'s rules for other errors: 2 retries with exponential backoff', async () => {
    const fn = vi.fn(async () => { throw new Error('OpenAI API error: 500'); });
    const sleep = noWait();
    await expect(withRetry(fn, { sleep })).rejects.toThrow('500');
    expect(fn).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([1000, 2000]);
  });

  it.each(['Invalid API key', 'Unauthorized', 'HTTP 403', 'Request timed out', 'upstream 504'])(
    'does not retry %s',
    async (message) => {
      const fn = vi.fn(async () => { throw new Error(message); });
      await expect(withRetry(fn, { sleep: noWait() })).rejects.toThrow(message);
      expect(fn).toHaveBeenCalledTimes(1);
    },
  );
});

describe('request types and budgets', () => {
  it('has the agreed token budgets', () => {
    const budgets = Object.fromEntries(Object.entries(REQUEST_TYPES).map(([type, entry]) => [type, entry.maxTokens]));
    expect(budgets).toEqual({ onboarding: 4000, swap: 4000, weekly: 8000, program_outline: 3000, program_week: 8000 });
  });

  it('maxTokensFor falls back to 4000 for a type outside the table (internal callers only)', () => {
    expect(maxTokensFor('nope')).toBe(4000);
    expect(maxTokensFor('program_outline')).toBe(3000);
  });

  it('the new types use the provider\'s existing weekly model', () => {
    for (const config of Object.values(PROVIDER_CONFIGS)) {
      expect(modelForRequestType(config, 'program_outline')).toBe(config.models.weekly);
      expect(modelForRequestType(config, 'program_week')).toBe(config.models.weekly);
      expect(modelForRequestType(config, 'swap')).toBe(config.models.swap);
      expect(modelForRequestType(config, 'unknown')).toBe(config.defaultModel);
    }
  });

  const BUDGET_FIELD = {
    openai: (body) => body.max_tokens,
    // OpenRouter gets room for reasoning on top (pinned above); the reply budget is what is left.
    openrouter: (body) => body.max_tokens - OPENROUTER_REASONING_HEADROOM,
    claude: (body) => body.max_tokens,
    gemini: (body) => body.generationConfig.maxOutputTokens,
  };

  it.each(PROVIDERS)('%s sends the budget from the table for every request type', async (provider) => {
    const sent = {};
    for (const requestType of Object.keys(REQUEST_TYPES)) {
      const fetchMock = stubFetch(REPLIES[provider]('{"ok":true}'));
      await settle(run(provider, { requestType }));
      sent[requestType] = BUDGET_FIELD[provider](JSON.parse(fetchMock.mock.calls[0][1].body));
    }
    expect(sent).toEqual({ onboarding: 4000, swap: 4000, weekly: 8000, program_outline: 3000, program_week: 8000 });
  });
});
