/** Prompt size + public error mapping for /api/llm (slice 5.2). */

export const MAX_PROMPT_BYTES = 80_000;
const MAX_COMBINED_PROMPT_BYTES = 120_000;

export function utf8Bytes(value) {
  return new TextEncoder().encode(String(value ?? '')).length;
}

export function isPromptTooLarge(systemPrompt, userPrompt) {
  const systemBytes = utf8Bytes(systemPrompt);
  const userBytes = utf8Bytes(userPrompt);
  return (
    systemBytes > MAX_PROMPT_BYTES
    || userBytes > MAX_PROMPT_BYTES
    || systemBytes + userBytes > MAX_COMBINED_PROMPT_BYTES
  );
}

/**
 * Sent with the 429 for a used-up daily allowance. The provider's own rate limit is also a 429, and
 * the browser must tell them apart (one means "stop until tomorrow", the other "try again shortly");
 * a code says so without parsing the sentence, which is written for people and may be reworded.
 */
export const DAILY_LIMIT_CODE = 'daily_limit';

const AI_DAILY_LIMIT = 20;
const AI_PROGRAM_WEEK_DAILY_LIMIT = 80;
const DAY_MINUTES = 1440;

/**
 * Which daily allowance a request type draws from. check_rate_limit (migration 019) keeps one counter
 * per user and operation name, so a separate operation is a separate allowance. A program is one
 * outline plus one request per week; counting each week against the 20 a day would let one 12-week
 * program use more than half of it, so program_week has its own, larger allowance.
 */
export function rateLimitFor(requestType) {
  if (requestType === 'program_week') {
    return {
      operation: 'ai_program_week',
      max: AI_PROGRAM_WEEK_DAILY_LIMIT,
      windowMinutes: DAY_MINUTES,
      message: `Daily AI program-week limit reached (${AI_PROGRAM_WEEK_DAILY_LIMIT}/day). Try again tomorrow.`,
    };
  }
  return {
    operation: 'ai_generation',
    max: AI_DAILY_LIMIT,
    windowMinutes: DAY_MINUTES,
    message: `Daily AI generation limit reached (${AI_DAILY_LIMIT}/day). Try again tomorrow.`,
  };
}

/** Sent with the 503 when the limiter could not be asked. Shared by /api/llm and /api/chad. */
export const LIMITER_UNAVAILABLE_MESSAGE = 'Could not check your usage limit. Try again in a minute.';

/**
 * Ask check_rate_limit and fail closed. Returns 'allowed' (the RPC said true), 'blocked' (it said false)
 * or 'unavailable' (it errored, threw, or answered with anything else). The two callers that pay for a
 * model call (api/llm.js, api/chad.js) must stop on 'unavailable': a limiter that cannot be reached
 * must not become an unlimited one. Logs the operation and an error code only, never the user id or
 * the database's message, which can carry both.
 */
export async function checkRateLimit(supabase, { userId, operation, max, windowMinutes }) {
  try {
    const { data, error } = await supabase.rpc('check_rate_limit', {
      p_user_id: userId,
      p_operation: operation,
      p_max_requests: max,
      p_window_minutes: windowMinutes,
    });
    if (error) {
      console.error(`check_rate_limit failed for ${operation}: code ${error.code ?? 'unknown'}`);
      return 'unavailable';
    }
    if (data === true) return 'allowed';
    if (data === false) return 'blocked';
    console.error(`check_rate_limit failed for ${operation}: unexpected answer`);
    return 'unavailable';
  } catch (error) {
    console.error(`check_rate_limit failed for ${operation}: ${error?.name || 'Error'} thrown`);
    return 'unavailable';
  }
}

const OUTPUT_ERRORS = {
  truncated: { error: 'The AI ran out of room before it finished. Try again.', code: 'llm_truncated' },
  empty: { error: 'The AI returned an empty reply. Try again.', code: 'llm_empty' },
};

/**
 * Map provider/internal errors to a client-safe { status, error, code? }. Never leak raw messages.
 * `code` is set only for a cut-off or empty reply, so the browser can tell them apart.
 */
export function publicLlmError(error) {
  // Matched by name, not instanceof, so this module does not depend on _llm-core.js.
  if (error?.name === 'LlmOutputError' && OUTPUT_ERRORS[error.code]) {
    return { status: 502, ...OUTPUT_ERRORS[error.code] };
  }
  const msg = String(error?.message || '').toLowerCase();
  if (msg.includes('timeout') || error?.name === 'AbortError') {
    return { status: 504, error: 'The AI service timed out. Try again.' };
  }
  if (msg.includes('429') || msg.includes('rate limit')) {
    return { status: 429, error: 'The AI service is rate limited. Try again shortly.' };
  }
  if (msg.includes('401') || msg.includes('api key') || msg.includes('invalid key')) {
    return { status: 502, error: 'The AI service rejected the request. Try again later.' };
  }
  return { status: 500, error: 'Failed to generate. Try again.' };
}
