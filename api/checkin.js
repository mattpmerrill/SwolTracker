// Chad's weekly check-in, the browser's door (ADR-006, ADR-008). POST /api/checkin
//   { action: 'status' }                              -> eligibility and the switch
//   { action: 'settings', enabled }                   -> turn the weekly check-in on or off
//   { action: 'decide', checkinId, acceptIds }        -> apply the ticked changes
//   { action: 'missed', offerId, accept }             -> move a missed workout or skip it
//   { action: 'event', type: 'day_missed', week, day } -> the user marked a day missed
// Each action runs the matching operation in api/_checkin-ops.js directly. The check-in card itself
// reads Supabase through RLS. The request and response shapes are in shared/checkin-contract.ts.
// Same trust model as api/chad.js: verify the Supabase JWT, and take the user id only from it, never
// from the body. While CHECKIN_SHELVED is true every valid request is answered 503 before auth.

import { createClient } from '@supabase/supabase-js';
import { setCorsHeaders } from './_mcp-shared.js';
import { captureException, initSentry } from './_sentry.js';
import { checkinRequestSchema, isCheckinShelved } from './_checkin-core.js';
import { loadEligibility } from './_checkin-db.js';
import { OpError, createOpContext, runOp } from './_checkin-ops.js';

const CHECKIN_DAILY_LIMIT = 30;

initSentry();

const OFF = 'Check-ins are off right now.';
const SNAG = 'Chad hit a snag. Try again in a minute.';
const STALE = 'That one already changed. Pull it up again and take another look.';
const NOT_YOURS = "Chad can't change that program for you.";
const CLOSED = "That check-in isn't open anymore.";

const INELIGIBLE_COPY = {
  rollout: "Weekly check-ins aren't open to everyone yet.",
  group_member: 'Only your program owner can use check-ins.',
  no_gym: 'Set up your program first, then Chad can check in on it.',
};

async function limited(supabase, userId) {
  const { data: allowed } = await supabase.rpc('check_rate_limit', {
    p_user_id: userId,
    p_operation: 'checkin_action',
    p_max_requests: CHECKIN_DAILY_LIMIT,
    p_window_minutes: 1440,
  });
  return allowed === false;
}

// A refusal from an operation (4xx) is a permanent answer; anything else is a temporary 503.
function opFailure(res, error, stage) {
  if (error instanceof OpError) {
    if (error.status === 400 || error.status === 409) return res.status(409).json({ error: STALE });
    if (error.status === 403) return res.status(403).json({ error: NOT_YOURS });
    if (error.status === 404) return res.status(409).json({ error: CLOSED });
  }
  console.error('Check-in operation error:', error?.name || 'Error');
  captureException(error?.cause ?? error, { tags: { endpoint: 'checkin', stage } });
  return res.status(503).json({ error: SNAG });
}

async function ownsRow(supabase, table, id, userId) {
  const { data, error } = await supabase.from(table).select('id').eq('id', id).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

export default async function handler(req, res) {
  setCorsHeaders(res, req);

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const parsedBody = checkinRequestSchema.safeParse(req.body);
    if (!parsedBody.success) return res.status(400).json({ error: 'That request looked off. Try again.' });
    const request = parsedBody.data;

    // Shelved: there is nothing to run, and the web app hides the switch on this 503.
    if (isCheckinShelved()) return res.status(503).json({ error: OFF });

    const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !supabaseServiceKey) return res.status(500).json({ error: SNAG });

    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) return res.status(401).json({ error: 'Missing Authorization header.' });

    const supabase = createClient(supabaseUrl, supabaseServiceKey);
    const authResult = await supabase.auth.getUser(authHeader.slice(7));
    const user = authResult.data?.user;
    if (authResult.error || !user) return res.status(401).json({ error: 'Invalid or expired token.' });

    // Reading the switch is free; everything that writes counts.
    if (request.action !== 'status' && (await limited(supabase, user.id))) {
      return res.status(429).json({ error: "Chad needs a rest day. That's a lot of check-in taps, come back tomorrow." });
    }

    // The only source of identity for everything below is the verified user id.
    if (request.action === 'status') {
      const e = await loadEligibility(supabase, user.id);
      return res.status(200).json({ eligible: e.reason === null, ...(e.reason ? { reason: e.reason } : {}), enabled: e.enabled, configured: true });
    }

    if (request.action === 'settings') {
      const e = await loadEligibility(supabase, user.id);
      if (request.enabled && e.reason) return res.status(403).json({ error: INELIGIBLE_COPY[e.reason], reason: e.reason });

      const { error: saveError } = await supabase
        .from('chad_coach_settings')
        .upsert({ user_id: user.id, weekly_checkin: request.enabled, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
      if (saveError) throw saveError;

      // Turning it off closes what is still open, so no card is left that Chad no longer stands
      // behind. The switch is already saved; a failure here only leaves the rows to expire on their own.
      if (!request.enabled) {
        try {
          await runOp('expire_open', createOpContext({ supabase, userId: user.id }));
        } catch (error) {
          console.error('Check-in close error:', error?.name || 'Error');
          captureException(error?.cause ?? error, { tags: { endpoint: 'checkin', stage: 'close' } });
        }
      }
      return res.status(200).json({ enabled: request.enabled });
    }

    if (request.action === 'event') {
      const ctx = createOpContext({ supabase, userId: user.id, instigation: 'day_missed' });
      try {
        const checked = await runOp('missed_check', ctx, { week: request.week, day: request.day });
        // The offer card is already on the workout screen; the push is a courtesy and deduped by the op.
        if (checked.offer?.status === 'pending') {
          try {
            await runOp('notify', ctx, { kind: 'missed', offerId: checked.offer.id });
          } catch (error) {
            console.error('Check-in notify error:', error?.name || 'Error');
            captureException(error?.cause ?? error, { tags: { endpoint: 'checkin', stage: 'notify' } });
          }
        }
        return res.status(202).json({ queued: true });
      } catch (error) {
        // Not eligible or switched off: the user never turned check-ins on. Nothing to tell.
        if (error instanceof OpError && error.status === 403) return res.status(202).json({ queued: false });
        console.error('Check-in event error:', error?.name || 'Error');
        captureException(error?.cause ?? error, { tags: { endpoint: 'checkin', stage: 'event' } });
        return res.status(503).json({ error: SNAG });
      }
    }

    // decide and missed: the user gets the real result back.
    const isDecide = request.action === 'decide';
    const table = isDecide ? 'chad_checkins' : 'chad_missed_offers';
    const id = isDecide ? request.checkinId : request.offerId;
    // The id comes from the body, so confirm it is the caller's before anything runs.
    if (!(await ownsRow(supabase, table, id, user.id))) {
      return res.status(404).json({ error: isDecide ? "I can't find that check-in." : "I can't find that offer." });
    }

    const ctx = createOpContext({ supabase, userId: user.id });
    try {
      const result = isDecide
        ? await runOp('apply', ctx, { checkinId: request.checkinId, acceptIds: request.acceptIds })
        : await runOp('missed_apply', ctx, { offerId: request.offerId, accept: request.accept });
      return res.status(200).json(result);
    } catch (error) {
      return opFailure(res, error, isDecide ? 'decide' : 'missed');
    }
  } catch (error) {
    // Database errors can carry request details, so they stay in Sentry only.
    console.error('Check-in error:', error?.name || 'Error');
    captureException(error, { tags: { endpoint: 'checkin' } });
    return res.status(500).json({ error: SNAG });
  }
}
