// Shared LLM dispatch — provider configs, retry/timeout, callers.
// Imported by `api/llm.js` (the public proxy endpoint) and `api/mcp.js`
// (to inject a server-side LLM caller into the MCP tool kit for tools like
// `rebuild_week_for_constraints`).

const TIMEOUT_MS = 270000; // 270s — just under Vercel's 300s maxDuration
const MAX_RETRIES = 2;
const RETRY_DELAY_MS = 1000;

export const PROVIDER_CONFIGS = {
  openai: {
    endpoint: 'https://api.openai.com/v1/chat/completions',
    models: { onboarding: 'gpt-4o-mini', weekly: 'gpt-4o', swap: 'gpt-4o-mini' },
    defaultModel: 'gpt-4o-mini',
  },
  claude: {
    endpoint: 'https://api.anthropic.com/v1/messages',
    models: { onboarding: 'claude-3-haiku-20240307', weekly: 'claude-3-5-sonnet-latest', swap: 'claude-3-haiku-20240307' },
    defaultModel: 'claude-3-5-sonnet-latest',
  },
  gemini: {
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/models',
    models: { onboarding: 'gemini-1.5-flash', weekly: 'gemini-1.5-pro', swap: 'gemini-1.5-flash' },
    defaultModel: 'gemini-1.5-flash',
  },
  openrouter: {
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    models: { onboarding: 'openrouter/auto', weekly: 'openrouter/auto', swap: 'openrouter/auto' },
    defaultModel: 'openrouter/auto',
  },
};

// The one table of request types. `maxTokens` is the output budget sent to every provider; `model`
// names which entry of PROVIDER_CONFIGS[provider].models answers it. The two program_* types are for
// week-by-week generation (a short outline once, then one week per request), so each reply is small;
// they reuse the provider's `weekly` model rather than adding model names.
export const REQUEST_TYPES = {
  onboarding: { maxTokens: 4000, model: 'onboarding' },
  swap: { maxTokens: 4000, model: 'swap' },
  weekly: { maxTokens: 8000, model: 'weekly' },
  program_outline: { maxTokens: 3000, model: 'weekly' },
  program_week: { maxTokens: 8000, model: 'weekly' },
};

const DEFAULT_MAX_TOKENS = 4000;

// callLlmInternal callers are trusted code, so a type outside the table degrades to the old defaults
// instead of failing; the public proxy rejects such a type before it gets here.
export function maxTokensFor(requestType) {
  return Object.hasOwn(REQUEST_TYPES, requestType) ? REQUEST_TYPES[requestType].maxTokens : DEFAULT_MAX_TOKENS;
}

export function modelForRequestType(config, requestType) {
  const entry = Object.hasOwn(REQUEST_TYPES, requestType) ? REQUEST_TYPES[requestType] : null;
  return (entry && config.models[entry.model]) || config.defaultModel;
}

// Providers say "stopped at the output token limit" in their own words.
const CUT_OFF_FINISH = new Set(['length', 'max_tokens', 'MAX_TOKENS']);

/**
 * A reply that came back with a 2xx status but cannot be used. `code` is 'truncated' (the provider
 * stopped at the output token limit) or 'empty' (no text). The message is ours, never provider text,
 * so it is safe to log; `usage` and `model` are what the provider reported, for the usage log.
 */
export class LlmOutputError extends Error {
  constructor(code, { usage = null, model = null } = {}) {
    // When the provider says how much of the reply was hidden reasoning, the usage log gets it: "cut
    // off" with nearly every token spent thinking is a budget problem, not a long answer.
    const reasoning = Number.isFinite(usage?.reasoning_tokens)
      ? ` (${usage.reasoning_tokens} of ${usage.completion_tokens} completion tokens were reasoning)`
      : '';
    super(code === 'truncated'
      ? `llm_truncated: the reply was cut off at the output token limit${reasoning}`
      : `llm_empty: the reply had no text${reasoning}`);
    this.name = 'LlmOutputError';
    this.code = code;
    this.usage = usage;
    this.model = model;
  }
}

/**
 * The single rule every provider caller applies to a 2xx reply. A cut-off is reported even when some
 * text came back (it is incomplete JSON, and a program would be saved half-written); it wins over
 * 'empty' because a reply that hit the limit with no text means the budget is wrong, which retrying
 * cannot fix. Returns the content when it is usable.
 */
export function assertUsableOutput({ content, finish, usage = null, model = null }) {
  if (CUT_OFF_FINISH.has(finish)) throw new LlmOutputError('truncated', { usage, model });
  if (typeof content !== 'string' || content.trim() === '') throw new LlmOutputError('empty', { usage, model });
  return content;
}

export const ENV_KEYS = {
  openai: 'OPENAI_API_KEY',
  claude: 'ANTHROPIC_API_KEY',
  gemini: 'GEMINI_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
};

/**
 * Resolve a provider, falling back to the next available one if the preferred
 * provider's API key is not configured in environment variables.
 * Returns the first viable provider or `null` if none are configured.
 */
export function resolveProviderWithFallback(preferredProvider) {
  const tryOrder = [preferredProvider, 'openai', 'claude', 'gemini', 'openrouter'];
  const unique = [...new Set(tryOrder)];
  for (const p of unique) {
    const envKey = ENV_KEYS[p];
    if (envKey && process.env[envKey]) {
      return p;
    }
  }
  return null;
}

async function fetchWithTimeout(url, options, timeoutMs = TIMEOUT_MS) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    return response;
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error('Request timed out. The AI service is taking too long to respond.');
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

const MAX_EMPTY_ATTEMPTS = 2; // an empty reply is retried once

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// `sleep` is injectable so the retry decisions can be tested without waiting.
export async function withRetry(fn, { maxRetries = MAX_RETRIES, delayMs = RETRY_DELAY_MS, sleep = wait } = {}) {
  let lastError;
  let emptyReplies = 0;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      // A cut-off reply would be cut off again at the same budget, and each try costs the full
      // output. An empty one is usually a one-off, so it gets a single retry.
      if (error instanceof LlmOutputError) {
        if (error.code === 'truncated') throw error;
        emptyReplies += 1;
        if (emptyReplies >= MAX_EMPTY_ATTEMPTS) throw error;
      }
      const message = error.message?.toLowerCase() || '';
      if (message.includes('invalid api key') || message.includes('unauthorized') || message.includes('401') || message.includes('403')) {
        throw error;
      }
      if (message.includes('timed out') || message.includes('timeout') || message.includes('504')) {
        throw error;
      }
      if (attempt < maxRetries) {
        await sleep(delayMs * Math.pow(2, attempt));
      }
    }
  }
  throw lastError;
}

async function callOpenAI(apiKey, systemPrompt, userPrompt, model, requestType = 'onboarding') {
  const maxTokens = maxTokensFor(requestType);
  const response = await fetchWithTimeout('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: userPrompt }],
      temperature: 0.7,
      max_tokens: maxTokens,
    }),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error?.message || `OpenAI API error: ${response.status}`);
  }

  const data = await response.json();
  const usage = { prompt_tokens: data.usage?.prompt_tokens || 0, completion_tokens: data.usage?.completion_tokens || 0 };
  const content = assertUsableOutput({
    content: data.choices?.[0]?.message?.content,
    finish: data.choices?.[0]?.finish_reason,
    usage,
    model,
  });
  return { content, usage, model };
}

async function callClaude(apiKey, systemPrompt, userPrompt, model, requestType = 'onboarding') {
  const maxTokens = maxTokensFor(requestType);
  const response = await fetchWithTimeout('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
    }),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error?.message || `Claude API error: ${response.status}`);
  }

  const data = await response.json();
  const usage = { prompt_tokens: data.usage?.input_tokens || 0, completion_tokens: data.usage?.output_tokens || 0 };
  const content = assertUsableOutput({
    content: data.content?.[0]?.text,
    finish: data.stop_reason,
    usage,
    model,
  });
  return { content, usage, model };
}

async function callGemini(apiKey, systemPrompt, userPrompt, model, requestType = 'onboarding') {
  const maxTokens = maxTokensFor(requestType);
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
  const response = await fetchWithTimeout(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }] }],
      generationConfig: { temperature: 0.7, maxOutputTokens: maxTokens },
    }),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error?.message || `Gemini API error: ${response.status}`);
  }

  const data = await response.json();
  const usageMetadata = data.usageMetadata || {};
  const usage = { prompt_tokens: usageMetadata.promptTokenCount || 0, completion_tokens: usageMetadata.candidatesTokenCount || 0 };
  const content = assertUsableOutput({
    content: data.candidates?.[0]?.content?.parts?.[0]?.text,
    finish: data.candidates?.[0]?.finishReason,
    usage,
    model,
  });
  return { content, usage, model };
}

// OpenRouter can route a request to a reasoning model, and hidden reasoning counts against
// max_tokens (production 2026-11-29: every program outline came back cut off with no text, because
// the routed model spent all 3000 tokens thinking). Two things keep the reply's own budget intact:
//   - ask for little reasoning. The replies are structured JSON written from an explicit brief.
//     OpenRouter maps the effort to what the routed model supports and ignores it for a model that
//     does not reason. 'none' is not used: a model with mandatory reasoning rejects it.
//   - send room for that reasoning on top of the output budget from REQUEST_TYPES, so the table
//     keeps meaning "tokens for the reply".
// `exclude` only keeps the reasoning text out of the response; it is still billed.
export const OPENROUTER_REASONING = Object.freeze({ effort: 'low', exclude: true });
export const OPENROUTER_REASONING_HEADROOM = 4000;

async function callOpenRouter(apiKey, systemPrompt, userPrompt, model, requestType = 'onboarding') {
  const maxTokens = maxTokensFor(requestType) + OPENROUTER_REASONING_HEADROOM;
  const response = await fetchWithTimeout('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
      'HTTP-Referer': 'https://swoltracker.com',
      'X-Title': 'SwolTracker',
    },
    body: JSON.stringify({
      model: model || 'openrouter/auto',
      messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: userPrompt }],
      temperature: 0.7,
      max_tokens: maxTokens,
      reasoning: OPENROUTER_REASONING,
    }),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error?.message || `OpenRouter API error: ${response.status}`);
  }

  const data = await response.json();
  const usage = { prompt_tokens: data.usage?.prompt_tokens || 0, completion_tokens: data.usage?.completion_tokens || 0 };
  // Reported by reasoning models only; left out otherwise so the usage shape of other replies is unchanged.
  const reasoningTokens = data.usage?.completion_tokens_details?.reasoning_tokens;
  if (Number.isFinite(reasoningTokens)) usage.reasoning_tokens = reasoningTokens;
  // openrouter/auto routes to a different model per request; report the one that answered.
  const routedModel = data.model || model;
  const content = assertUsableOutput({
    content: data.choices?.[0]?.message?.content,
    finish: data.choices?.[0]?.finish_reason,
    usage,
    model: routedModel,
  });
  return { content, usage, model: routedModel };
}

/**
 * Low-level provider dispatch. Caller supplies `provider`, `apiKey`, and
 * `model` — this does not resolve any of those from environment or app_settings.
 */
export async function callLlmWithConfig({ provider, apiKey, model, systemPrompt, userPrompt, requestType = 'onboarding' }) {
  return withRetry(async () => {
    switch (provider) {
      case 'openai': return await callOpenAI(apiKey, systemPrompt, userPrompt, model, requestType);
      case 'claude': return await callClaude(apiKey, systemPrompt, userPrompt, model, requestType);
      case 'gemini': return await callGemini(apiKey, systemPrompt, userPrompt, model, requestType);
      case 'openrouter': return await callOpenRouter(apiKey, systemPrompt, userPrompt, model, requestType);
      default: throw new Error(`Provider ${provider} not implemented`);
    }
  });
}

/**
 * Server-side LLM caller: resolves provider (app_settings `llm_provider`),
 * API key (env var), and model (with optional per-provider override from
 * app_settings `llm_model_<provider>`), then dispatches. Used by MCP tools
 * that need to generate content inline rather than the browser round-tripping
 * through `api/llm.js`.
 */
export async function callLlmInternal(supabase, { systemPrompt, userPrompt, requestType = 'weekly' }) {
  const { data: providerSetting } = await supabase.rpc('get_app_setting', { p_key: 'llm_provider' });
  const preferredProvider = (typeof providerSetting === 'string' && providerSetting.trim()) || 'claude';

  const provider = resolveProviderWithFallback(preferredProvider);
  if (!provider) {
    throw new Error(`No LLM provider API keys are configured. Please set at least one of: ${Object.values(ENV_KEYS).join(', ')} in Vercel env vars.`);
  }
  if (provider !== preferredProvider) {
    console.warn(`[callLlmInternal] Preferred provider ${preferredProvider} unavailable, using fallback ${provider}`);
  }

  const config = PROVIDER_CONFIGS[provider];
  if (!config) throw new Error(`Unknown provider: ${provider}`);

  const envKey = ENV_KEYS[provider];
  const apiKey = process.env[envKey];

  let model = modelForRequestType(config, requestType);
  const { data: modelOverride } = await supabase.rpc('get_app_setting', { p_key: `llm_model_${provider}` });
  if (modelOverride && typeof modelOverride === 'string' && modelOverride.trim() !== '') {
    model = modelOverride.trim();
  }

  return callLlmWithConfig({ provider, apiKey, model, systemPrompt, userPrompt, requestType });
}
