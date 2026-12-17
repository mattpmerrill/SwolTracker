// Shared helpers for MCP-backed Vercel endpoints (api/mcp.js, api/mcp/context.js).
// Auth, key lookup, rate limiting, and audit writes live here so each endpoint
// stays focused on its protocol surface.

import { createClient } from '@supabase/supabase-js';

const MCP_RATE_LIMIT = 500;
const MCP_RATE_WINDOW_MINUTES = 60;

export const CATEGORY_LIMITS = {
  query: { max: 500, window: 60 },
  meta:  { max: 500, window: 60 },
  action:{ max: 100, window: 60 },
  edit:  { max: 100, window: 60 },
};

export const TOOL_LIMITS = {
  save_workout_program:          { max: 20, window: 60 },
  generate_workout_program:      { max: 20, window: 60 },
  rebuild_week_for_constraints:  { max: 10, window: 60 },
  bulk_log_workout:              { max: 30, window: 60 },
  send_coach_message:            { max: 50, window: 60 },
  complete_onboarding:           { max: 5,  window: 60 },
  update_profile:                { max: 60, window: 60 },
};

// ── Unknown tool names ──────────────────────────────────────────────────────────────
// Agents guess tool names (get_workouts, get_current_program, list_tools ...). The SDK's own
// reply is a bare "Tool X not found"; this builds one that names the right tool. Nothing here
// executes anything. The table maps names agents really called (usage audit, December 2026)
// to the tools that answer the same need; anything else falls back to token overlap.

const TOOLS_LIST_HINT = 'Send the MCP tools/list request to see every tool; names are exact.';

const WRONG_NAME_HINTS = {
  get_workouts: { tools: ['get_todays_workout', 'get_weekly_workout'], note: "get_todays_workout gives one day (any week and day), get_weekly_workout gives a whole week." },
  get_workout: { tools: ['get_todays_workout', 'get_weekly_workout'], note: "get_todays_workout gives one day (any week and day), get_weekly_workout gives a whole week." },
  get_current_workout: { tools: ['get_todays_workout'], note: "get_todays_workout gives today's workout with resolved weights." },
  get_week_workouts: { tools: ['get_weekly_workout'], note: 'get_weekly_workout gives all 7 days of a week.' },
  get_week_program: { tools: ['get_weekly_workout', 'get_program_overview'], note: 'get_weekly_workout gives all 7 days of a week; get_program_overview lists every week.' },
  get_program_for_week: { tools: ['get_weekly_workout', 'get_program_overview'], note: 'get_weekly_workout gives all 7 days of a week; get_program_overview lists every week.' },
  get_recent_workouts: { tools: ['get_recent_sessions', 'get_workout_logs'], note: 'get_recent_sessions lists the last sessions; get_workout_logs gives the sets of one week or day.' },
  get_session_history: { tools: ['get_recent_sessions', 'get_training_history_summary'], note: 'get_recent_sessions lists the last sessions; get_training_history_summary covers the last N weeks.' },
  get_program: { tools: ['get_program_overview', 'get_weekly_workout'], note: 'get_program_overview shows the whole program and its named cycles; get_weekly_workout shows one week.' },
  get_current_program: { tools: ['get_program_overview', 'get_weekly_workout'], note: 'get_program_overview shows the whole program and its named cycles; get_weekly_workout shows one week.' },
  get_workout_program: { tools: ['get_program_overview', 'get_weekly_workout'], note: 'get_program_overview shows the whole program and its named cycles; get_weekly_workout shows one week.' },
  get_overview: { tools: ['get_program_overview', 'get_context_bundle'], note: 'get_program_overview shows the whole program; get_context_bundle is the short state summary.' },
  get_current_week: { tools: ['get_program_overview', 'get_todays_workout'], note: "get_todays_workout returns the current week number and dates; get_program_overview shows where that week sits in the program." },
  get_gyms: { tools: ['list_gyms'], note: 'list_gyms lists the gyms the user belongs to. You can omit gym_id everywhere; the primary gym is used.' },
  get_gym_list: { tools: ['list_gyms'], note: 'list_gyms lists the gyms the user belongs to. You can omit gym_id everywhere; the primary gym is used.' },
  'swoltracker.list_gyms': { tools: ['list_gyms'], note: 'Tool names have no prefix; call list_gyms.' },
  get_coach_messages: { tools: ['get_user_messages', 'get_conversation_history'], note: 'get_user_messages returns unread messages the user left; get_conversation_history returns the whole Coach Board.' },
  getstats: { tools: ['get_stats', 'get_streak'], note: 'Names are snake_case: get_stats (totals) and get_streak (consecutive weeks).' },
  get_weight_log: { tools: ['get_profile'], note: 'There is no bodyweight log. The current bodyweight is weight_lbs on get_profile; update it with update_profile.' },
  get_body_metrics: { tools: ['get_profile'], note: 'Body metrics are not tracked beyond the profile. Bodyweight is weight_lbs on get_profile.' },
  list_tools: { tools: [], note: 'This is not a tool. Use the MCP tools/list request.' },
  'list-tools': { tools: [], note: 'This is not a tool. Use the MCP tools/list request.' },
  'context.fetch': { tools: ['get_context_bundle'], note: 'get_context_bundle returns the compressed state (or GET /api/mcp/context).' },
  shift_program: {
    tools: ['save_workout_program', 'generate_workout_program', 'set_program_cycle'],
    removed: true,
    note: "shift_program no longer exists: it was removed on purpose because re-dating a program renumbers every logged week. The program start date is write-once (set when onboarding completes) and can't be changed. To change what a week contains call save_workout_program (one week) or generate_workout_program (several weeks); to name a run of weeks call set_program_cycle.",
  },
};

const STOP_TOKENS = new Set(['get', 'the', 'current', 'my', 'all', 'of', 'a']);

function tokens(name) {
  return String(name)
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((t) => (t.length > 3 && t.endsWith('s') ? t.slice(0, -1) : t))
    .filter((t) => !STOP_TOKENS.has(t));
}

function hintFor(name) {
  const key = String(name).toLowerCase();
  return Object.hasOwn(WRONG_NAME_HINTS, key) ? WRONG_NAME_HINTS[key] : undefined;
}

function cleanName(name) {
  // Echo only the first printable line, bounded: the name is caller-controlled text. Cut at the
  // first control character (C0, DEL, C1 incl. U+0085) or Unicode line/paragraph separator
  // (U+2028, U+2029).
  return String(name).replace(/[\p{Cc}\p{Zl}\p{Zp}][\s\S]*$/u, '').slice(0, 80).trim();
}

/** Up to 3 registered tool names closest to `name`: the table first, then token overlap. */
export function suggestTools(name, knownNames) {
  const known = new Set(knownNames);
  const out = [];
  const push = (n) => { if (known.has(n) && !out.includes(n)) out.push(n); };

  const hint = hintFor(name);
  if (hint) hint.tools.forEach(push);

  const want = new Set(tokens(name));
  const scored = knownNames
    .map((n) => {
      const have = new Set(tokens(n));
      let overlap = 0;
      for (const t of want) if (have.has(t)) overlap += 1;
      const union = new Set([...want, ...have]).size || 1;
      return { n, overlap, jaccard: overlap / union };
    })
    .filter((x) => x.overlap > 0)
    .sort((a, b) => b.jaccard - a.jaccard || b.overlap - a.overlap || a.n.localeCompare(b.n));
  scored.forEach((x) => push(x.n));

  return out.slice(0, 3);
}

/**
 * The reply for a tools/call whose name is not a registered tool.
 * Returns { message, error, did_you_mean }; never executes anything.
 */
export function buildUnknownToolReply(name, knownNames) {
  const shown = cleanName(name);
  const hint = hintFor(name);
  let did_you_mean = suggestTools(name, knownNames);
  if (did_you_mean.length === 0) {
    // Nothing overlaps: show a few of the most used tools rather than leave the agent with nothing.
    did_you_mean = ['get_todays_workout', 'get_weekly_workout', 'get_program_overview'].filter((n) => knownNames.includes(n));
  }
  const head = hint?.removed ? '' : `There is no tool named "${shown}". `;
  const closest = did_you_mean.length ? ` Closest tools: ${did_you_mean.join(', ')}.` : '';
  const message = `${head}${hint?.note ?? ''}${closest} ${TOOLS_LIST_HINT}`.replace(/\s+/g, ' ').trim();
  return {
    message,
    error: { code: 'not_found', message, retryable: false },
    did_you_mean,
  };
}

export function getSupabase() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  return createClient(url, key);
}

export async function hashKey(raw) {
  const data = new TextEncoder().encode(raw);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

// Operation names are fixed strings (mcp_request, mcp_tool_<name>); never log the user id,
// the key or the database's own message, which can echo the arguments.
function logLimiterFailure(operation, code) {
  console.error(`MCP rate limiter unavailable for ${operation} (${code ?? 'error'}); allowing the request`);
}

export async function enforceLimit(supabase, userId, operation, max, window, res) {
  let allowed;
  try {
    const { data, error } = await supabase.rpc('check_rate_limit', {
      p_user_id: userId,
      p_operation: operation,
      p_max_requests: max,
      p_window_minutes: window,
    });
    if (error) logLimiterFailure(operation, error.code);
    allowed = data;
  } catch {
    logLimiterFailure(operation, 'thrown');
  }
  // A limiter that cannot answer lets the request through (availability beats counting for the
  // tools that cost nothing); the log line above is how that is noticed.
  if (allowed === false) {
    res.status(429).json({ error: `Rate limit exceeded for ${operation} (${max} per ${window}min). Try again later.` });
    return false;
  }
  return true;
}

// Authenticates the incoming request and applies the overall MCP rate limit.
// Returns { supabase, userId, apiKeyId } on success, or null if the response
// has already been sent (401/429). Caller should check for null and return.
export async function authenticateMcpRequest(req, res) {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer swol_')) {
    res.status(401).json({ error: 'Missing or invalid API key. Expected: Bearer swol_...' });
    return null;
  }
  const apiKey = authHeader.slice(7);

  const supabase = getSupabase();
  const keyHash = await hashKey(apiKey);

  const { data: keyRow, error: keyError } = await supabase
    .from('api_keys')
    .select('id, user_id, revoked_at, scopes')
    .eq('key_hash', keyHash)
    .single();

  if (keyError || !keyRow) { res.status(401).json({ error: 'Invalid API key.' }); return null; }
  if (keyRow.revoked_at) { res.status(401).json({ error: 'API key has been revoked.' }); return null; }

  const userId = keyRow.user_id;
  const scopes = Array.isArray(keyRow.scopes) ? keyRow.scopes : [];

  supabase.from('api_keys').update({ last_used_at: new Date().toISOString() }).eq('id', keyRow.id).then(() => {});

  if (!(await enforceLimit(supabase, userId, 'mcp_request', MCP_RATE_LIMIT, MCP_RATE_WINDOW_MINUTES, res))) return null;

  return { supabase, userId, apiKeyId: keyRow.id, scopes };
}

// Writes a tool_call_audit row. Fire-and-forget; never throws into caller.
export function writeAudit(supabase, { userId, apiKeyId, toolName, argsHash, ok, errorMessage }) {
  supabase
    .from('tool_call_audit')
    .insert({
      user_id: userId,
      api_key_id: apiKeyId,
      tool_name: toolName,
      args_hash: argsHash,
      ok,
      error_message: errorMessage ?? null,
    })
    .then(({ error }) => { if (error) console.error('tool_call_audit insert failed:', error.message); });
}

const DEFAULT_ALLOWED_ORIGINS = [
  'https://swol-tracker.vercel.app',
  'https://swol-tracker-matts-projects-628fad4b.vercel.app',
  'http://localhost:5173',
  'http://localhost:4173',
];

export function allowedOrigins(env = process.env) {
  const raw = env.ALLOWED_ORIGINS;
  if (raw && raw.trim()) {
    return raw.split(',').map((s) => s.trim()).filter(Boolean);
  }
  return DEFAULT_ALLOWED_ORIGINS;
}

/** Echo the request origin only when it is on the allow list. Never '*'. */
export function pickAllowedOrigin(requestOrigin, allowed = allowedOrigins()) {
  if (requestOrigin && allowed.includes(requestOrigin)) return requestOrigin;
  return null;
}

export function setCorsHeaders(res, req) {
  const allowed = pickAllowedOrigin(req?.headers?.origin);
  if (allowed) {
    res.setHeader('Access-Control-Allow-Origin', allowed);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept');
}
