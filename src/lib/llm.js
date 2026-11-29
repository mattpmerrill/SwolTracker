// LLM client — calls the server-side /api/llm proxy (API keys stay server-side)
import { logError, ErrorCategory, ErrorSeverity, getUserFriendlyMessage } from './errorService';
import { supabase } from './supabase';

// How long the browser waits per request type. The server gives the provider up to 270 s
// (api/_llm-core.js), so a request that can run that long must be allowed to, or the tab gives up
// while the server keeps spending tokens. The small types only fail slowly when something is wrong,
// so they keep the short limit.
const DEFAULT_TIMEOUT_MS = 65000;

// The `code` api/llm.js sends with the 429 for a used-up daily allowance (api/_llm-guard.js).
const DAILY_LIMIT_CODE = 'daily_limit';
const TIMEOUT_MS_BY_REQUEST_TYPE = {
  weekly: 280000, // just above the server's 270 s
  program_week: 150000,
  program_outline: 90000,
};

/**
 * Categorize LLM-specific errors for user-friendly messages
 */
function categorizeLlmError(error) {
  const message = error.message?.toLowerCase() || '';

  // Codes the server sets for a reply that came back unusable (api/_llm-guard.js).
  if (error.code === 'llm_truncated') return { type: 'output_truncated', severity: ErrorSeverity.WARNING };
  if (error.code === 'llm_empty') return { type: 'output_empty', severity: ErrorSeverity.WARNING };

  // The proxy answers 429 for two different things: the lifter's daily allowance ("Daily AI ...
  // limit reached (20/day). Try again tomorrow.") and a provider that is rate limited ("The AI
  // service is rate limited. Try again shortly."). Only the first one means "stop for today". The
  // server says which with a code; the sentence match is only for a server that predates the code
  // (a tab opened before a deploy talks to the old one until it reloads).
  if (error.code === DAILY_LIMIT_CODE) return { type: 'daily_limit', severity: ErrorSeverity.WARNING };
  if (error.code === undefined && error.status === 429 && /\bdaily\b.*\blimit\b/i.test(error.message || '')) {
    return { type: 'daily_limit', severity: ErrorSeverity.WARNING };
  }

  // 'timed out' is the wording of the error thrown below on abort; it contains neither 'timeout' nor 'abort'.
  if (message.includes('timeout') || message.includes('timed out') || message.includes('abort') || error.name === 'AbortError') {
    return { type: 'timeout', severity: ErrorSeverity.WARNING };
  }
  if (message.includes('rate limit') || message.includes('429') || message.includes('too many')) {
    return { type: 'rate_limit', severity: ErrorSeverity.WARNING };
  }
  if (message.includes('api key') || message.includes('unauthorized') || message.includes('401') || message.includes('403')) {
    return { type: 'invalid_key', severity: ErrorSeverity.CRITICAL };
  }
  if (message.includes('500') || message.includes('503') || message.includes('server') || message.includes('unavailable')) {
    return { type: 'server_error', severity: ErrorSeverity.ERROR };
  }

  return { type: 'default', severity: ErrorSeverity.ERROR };
}

/**
 * Call the LLM via the server-side proxy at /api/llm
 * @param {string} provider - 'openai', 'claude', or 'gemini'
 * @param {string} systemPrompt - The system message
 * @param {string} userPrompt - The user message
 * @param {string} requestType - 'onboarding', 'weekly', 'swap', 'program_outline' or 'program_week':
 *   selects the model, the output budget and the timeout
 * @param {Object} db - Optional database helper for error logging
 * @param {string} userId - Optional user ID for error context
 * @param {AbortSignal} [signal] - Optional: aborting it stops the request. That is reported as a cancel
 *   (`errorType` 'cancelled', error name 'AbortError'), never as a timeout, and is not logged as an error.
 * @returns {Promise<{content: string, usage: {prompt_tokens: number, completion_tokens: number}, model: string}>}
 *   On failure throws an Error with `errorType` ('daily_limit', 'rate_limit', 'timeout', 'cancelled',
 *   'output_truncated', 'output_empty', 'invalid_key', 'server_error' or 'default'), the server's `code`
 *   (cut-off or empty reply, daily allowance), the HTTP `status` when there was a response, and `originalError`.
 */
export async function generateWithLlm(provider, systemPrompt, userPrompt, requestType = 'weekly', db = null, userId = null, signal = null) {
  // One controller for the request, aborted by the timeout or by the caller. `timedOut` is what tells
  // the two apart afterwards: both surface as the same AbortError from fetch.
  const controller = new AbortController();
  let timedOut = false;
  let timeoutId = null;
  const onCallerAbort = () => controller.abort();
  try {
    const timeoutMs = Object.hasOwn(TIMEOUT_MS_BY_REQUEST_TYPE, requestType)
      ? TIMEOUT_MS_BY_REQUEST_TYPE[requestType]
      : DEFAULT_TIMEOUT_MS;
    if (signal?.aborted) controller.abort();
    else signal?.addEventListener('abort', onCallerAbort, { once: true });
    timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    // Get auth token for rate limiting
    const headers = { 'Content-Type': 'application/json' };
    if (supabase) {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.access_token) {
        headers['Authorization'] = `Bearer ${session.access_token}`;
      }
    }

    let response;
    try {
      response = await fetch('/api/llm', {
        method: 'POST',
        headers,
        body: JSON.stringify({ provider, systemPrompt, userPrompt, requestType }),
        signal: controller.signal,
      });
    } catch (fetchError) {
      // A caller's abort passes through as it is; the catch below reports it as a cancel.
      if (fetchError.name === 'AbortError' && timedOut) {
        throw new Error('Request timed out. The AI service is taking too long to respond.');
      }
      throw fetchError;
    } finally {
      clearTimeout(timeoutId);
    }

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      const failure = new Error(errorData.error || `LLM request failed: ${response.status}`);
      failure.code = errorData.code; // set by the server for a cut-off or empty reply
      failure.status = response.status; // 429 (daily allowance) and 401 (session) need more than the message
      throw failure;
    }

    return await response.json();
  } catch (error) {
    if (signal?.aborted && !timedOut) {
      // The lifter pressed Stop. Nothing went wrong, so nothing is logged.
      const cancelled = new Error('The request was cancelled.');
      cancelled.name = 'AbortError';
      cancelled.originalError = error;
      cancelled.category = ErrorCategory.LLM;
      cancelled.errorType = 'cancelled';
      throw cancelled;
    }
    const { type, severity } = categorizeLlmError(error);

    if (db) {
      await logError(db, {
        category: ErrorCategory.LLM,
        message: error.message,
        severity,
        userId,
        component: 'llm.js',
        operation: `generateWithLlm.${provider}`,
        originalError: error,
        context: { provider, requestType },
      });
    }

    // The daily-limit sentence is written for users and says which allowance ran out, so it is shown as is.
    const userMessage = type === 'daily_limit' ? error.message : getUserFriendlyMessage(ErrorCategory.LLM, type);
    const enhancedError = new Error(userMessage);
    enhancedError.originalError = error;
    enhancedError.category = ErrorCategory.LLM;
    enhancedError.errorType = type;
    enhancedError.code = error.code;
    enhancedError.status = error.status;
    throw enhancedError;
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener('abort', onCallerAbort);
  }
}
