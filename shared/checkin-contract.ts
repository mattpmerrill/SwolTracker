/**
 * The contract for Chad's weekly check-in (ADR-006; the Temporal layer was removed under ADR-008).
 * One owner for every name and shape that the sides share, so none of them re-declares a copy:
 *
 *   - the Vercel functions (`api/checkin.js`, `api/_checkin-ops.js`, plain JS) import the compiled
 *     copy from `mcp/dist/shared/checkin-contract.js` (same route as week-math),
 *   - the web app reads the same shapes from `chad_checkins` / `chad_missed_offers` and calls
 *     `/api/checkin`.
 *
 * No runtime dependencies. Everything here is a constant, a type or a tiny pure function.
 *
 * ---------------------------------------------------------------------------------------------
 * /api/checkin  (browser -> Vercel, `Authorization: Bearer <Supabase JWT>`, POST, JSON)
 * ---------------------------------------------------------------------------------------------
 * Gate order: CORS, method, body shape (400), not shelved (503 "Check-ins are off right now."),
 * JWT (401), daily limit (429, 30/day, every action except `status`). The user id is always the
 * verified JWT id, never a body field. Each action runs the matching operation of
 * `api/_checkin-ops.js` directly.
 *
 *   { action: "status" }
 *     -> 200 { eligible: boolean, reason?: IneligibleReason, enabled: boolean, configured: true }
 *        `configured` is always true on a 200 (kept for the web schema).
 *
 *   { action: "settings", enabled: boolean }
 *     -> 200 { enabled: boolean }
 *        Writes chad_coach_settings. Turning it on needs eligibility (403 { error, reason } if
 *        not). Turning it off also expires the user's open check-in and offer (op expire_open).
 *
 *   { action: "decide", checkinId: uuid, acceptIds: string[] }
 *     -> 200 DecideResult (plus alreadyDecided)
 *        404 unknown check-in (or not the caller's), 409 stale, already closed or refused,
 *        403 not eligible, 503 { error } on a temporary failure. An empty acceptIds list is a
 *        "skip this week".
 *
 *   { action: "missed", offerId: uuid, accept: boolean }
 *     -> 200 MissedResult (plus alreadyDecided)   (same 404 / 409 / 403 / 503 mapping as `decide`)
 *
 *   { action: "event", type: "day_missed", week: number, day: DayName }
 *     -> 202 { queued: boolean }   runs missed_check and sends the push; queued is false when the
 *        user is not eligible or has the switch off
 *
 * ---------------------------------------------------------------------------------------------
 * Operations (api/_checkin-ops.js; called from /api/checkin, and later from the cron pass)
 * ---------------------------------------------------------------------------------------------
 * Every op is idempotent per check-in / offer, so a retry is safe. A refused or stale request
 * throws an OpError with a 4xx status: 400 invalid input, 403 not eligible, 404 unknown check-in
 * or offer, 409 conflict (stale or already closed). Anything else is a temporary failure.
 *
 *   review        { scheduledFor: ISO }               -> ReviewResult
 *   draft         { reviewWeek, targetWeek, anchor, review } -> DraftResult
 *   notify        { kind, checkinId? | offerId? }     -> NotifyResult
 *   apply         { checkinId, acceptIds }            -> ApplyResult
 *   expire        { checkinId? | offerId? }           -> ExpireResult
 *   expire_open   {}                                  -> { expired: number }
 *   missed_check  { week?, day? }                     -> MissedCheckResult
 *   missed_apply  { offerId, accept }                 -> MissedApplyResult
 *
 * Rules for whoever calls them:
 *   - Track a check-in (reminder, expiry, waiting for a decision) and notify about it only when
 *     the check-in returned by `draft` has status === "pending". A reused check-in that is already
 *     applied, declined, expired or failed is finished.
 *   - A check-in with changeCount === 0 (a quiet week, or the serious "red flag" recap) still gets
 *     the "ready" push, but never the Monday reminder (`notify` answers skipped: "no_changes"). The
 *     card offers "Got it", which sends `decide` with acceptIds [] and is stored as declined.
 *   - `review` and `missed_check` may skip (`no_next_week`, `window_closed`, `no_program`): then
 *     there is nothing to draft or notify.
 *
 * Deep links used in pushes and the app: checkinLink(id) = /workout?checkin=<id>,
 * offerLink(id) = /workout?offer=<id>.
 *
 * Push quiet hours: check-in pushes intentionally do NOT honor the user's push quiet hours (a product
 * decision: the Monday 07:00 reminder falls inside the default 22:00 to 08:00 window). Do not "fix" it.
 *
 * A 503 on a decision may still have run (the function can be cut off after the write): the browser
 * re-reads chad_checkins / chad_missed_offers after any 503 and shows the truth.
 *
 * ---------------------------------------------------------------------------------------------
 * Rows the web reads through RLS (select only; api/_checkin-ops.js is the only writer)
 * ---------------------------------------------------------------------------------------------
 *   chad_coach_settings  user_id, weekly_checkin (bool), updated_at
 *   chad_checkins        id, user_id, gym_id, review_week, target_week,
 *                        status (drafting | pending | applied | partial | declined | expired | failed),
 *                        recap (CheckinRecap), changes (CheckinChange[]), result ({ applied, skipped }
 *                        as in DecideResult, null until decided), reminder_at, expires_at (ISO),
 *                        notified_at, reminded_at, decided_at, workflow_id (unused, null), created_at, updated_at
 *   chad_missed_offers   id, user_id, week, from_day, to_day, status (pending | accepted | declined |
 *                        expired), expires_at, notified_at, created_at, updated_at
 * The card shows the newest row with status "pending". A check-in with status "failed" and a result
 * means every ticked change hit a conflict (nothing was saved); without a result it never drafted.
 * The admin approval rate counts only check-ins that had at least one change.
 *
 * Which op emits which chad_events row (so metering counts stay honest):
 *   review                            run.started (once per week, deduped on retry), step.completed
 *   draft                             step.completed | step.failed (tokens, cost, model, attempt)
 *   notify (ready)                    waiting_on_human (once per check-in)
 *   notify (reminder, missed)         step.completed
 *   apply                             approved (metadata applied: 0 when every ticked change
 *                                     conflicted, status failed) | declined, then completed
 *   expire, expire_open               expired, then completed
 *   missed_check                      run.started + step.completed only when an offer is created,
 *                                     or run.started + completed when instigation is day_missed
 *                                     and no offer results; a no-op daily check emits nothing
 *   missed_apply                      approved | declined, then completed; a permanent conflict closes
 *                                     the offer as expired (expired, then completed) and answers 409
 */

import type { DayName } from "./program-days.js";

/**
 * Check-ins are shelved (2026-11-02, ADR-006). `/api/checkin` answers 503 "Check-ins are off right
 * now." to every valid request (so the web hides the switch), and the web app neither reads nor
 * shows check-in cards. Nothing schedules a check-in yet: the Temporal layer is gone (ADR-008) and
 * the cron pass that will run them is not built. Do not set this to false before it is.
 */
export const CHECKIN_SHELVED = true;

/** The draft op gives up (check-in row -> failed) on this attempt, when its caller counts attempts. */
export const DRAFT_MAX_ATTEMPTS = 3;

/** Deep links carried by pushes and understood by the workout screen. */
export const checkinLink = (checkinId: string): string => `/workout?checkin=${checkinId}`;
export const offerLink = (offerId: string): string => `/workout?offer=${offerId}`;

/** What set the work going; stored on every chad_events row. */
export type Instigation = "schedule" | "day_missed" | "user_action" | "user_message";

/** Why a user cannot use check-ins (status and the operations). */
export type IneligibleReason =
  /** The switch in chad_coach_settings is off. */
  | "disabled"
  /** app_settings chad_checkin_rollout is "admin" and the user is not the admin. */
  | "rollout"
  /** The user follows a group leader's program, which they cannot edit. */
  | "group_member"
  /** The user owns no gym with a program. */
  | "no_gym";

/** A stored program day (the JSON the app keeps per day). */
export type ProgramDay = Record<string, unknown>;

// ---------------------------------------------------------------------------------------------
// Check-in content (stored in chad_checkins.recap / .changes, read by the card through RLS)
// ---------------------------------------------------------------------------------------------

export interface CheckinChange {
  /** "c1".."c4", stable for the life of the check-in. The card and acceptIds use it. */
  id: string;
  day: DayName;
  /** One line for the card, at most 120 characters. */
  summary: string;
  /** Why, at most 160 characters. */
  reason: string;
  /** The stored day at draft time. Always read from the database, never from the model. */
  before: ProgramDay | null;
  /** The full replacement day. */
  after: ProgramDay;
}

export interface CheckinRecap {
  /** At most 80 characters. */
  headline: string;
  wins: string[];
  watch: string[];
  /** "serious" drops the gym-bro act (a red flag in the week's notes). */
  tone: "normal" | "serious";
  /** Facts from the logs, computed on the server, not by the model. */
  stats?: { scheduled: number; completed: number; missed: number };
}

export type CheckinStatus =
  | "drafting"
  | "pending"
  | "applied"
  | "partial"
  | "declined"
  | "expired"
  | "failed";

export type OfferStatus = "pending" | "accepted" | "declined" | "expired";

/**
 * What `draft` returns. Deliberately small: the proposed days stay out of the caller's hands. The
 * card reads the full row through RLS.
 */
export interface CheckinHandle {
  id: string;
  status: CheckinStatus;
  /** ISO UTC. Monday 07:00 in the user's zone. */
  reminderAt: string | null;
  /** ISO UTC. Monday 23:59:59 in the user's zone. */
  expiresAt: string | null;
  /** 0 for a quiet week or a serious recap: no reminder, "Got it" instead of Apply. */
  changeCount: number;
}

export interface MissedOffer {
  id: string;
  week: number;
  fromDay: DayName;
  toDay: DayName;
  status: OfferStatus;
  /** ISO UTC. The end of the local day the offer was made. */
  expiresAt: string | null;
}

// ---------------------------------------------------------------------------------------------
// Decisions and their results
// ---------------------------------------------------------------------------------------------

export interface DecideInput {
  checkinId: string;
  /** Change ids the user ticked. Empty means "skip this week". */
  acceptIds: string[];
}

export type SkipReason = "changed_since_draft" | "already_logged";

export interface DecideResult {
  /**
   * applied: every proposed change was saved. declined: the user skipped (or tapped "Got it" on a
   * check-in with nothing to decide). partial: anything in between. failed: the user ticked one or
   * more changes but every one hit a conflict, so nothing was saved (`skipped` says why).
   */
  status: "applied" | "partial" | "declined" | "failed";
  applied: Array<{ id: string; day: DayName }>;
  /** Ticked changes that were not saved because the day moved on. Unticked ones are not listed. */
  skipped: Array<{ id: string; day: DayName; reason: SkipReason }>;
}

export interface MissedAnswer {
  offerId: string;
  accept: boolean;
}

export interface MissedResult {
  status: "accepted" | "declined";
  fromDay: DayName;
  toDay: DayName;
}

// ---------------------------------------------------------------------------------------------
// Operation results
// ---------------------------------------------------------------------------------------------

export interface ReviewSession {
  day: string;
  exercise: string;
  sets: number;
  avgWeight: number;
  avgReps: number;
  prescribedReps: number | null;
  /** hit | missed | mixed ... whatever the kit's set-outcome classifier says. */
  outcome: string;
}

export interface ReviewRecommendation {
  exercise: string;
  type: "increase" | "deload" | "stale";
  message: string;
  increment?: number;
}

/** The compact review of the week that ended. This is all the model sees about the user's logs. */
export interface WeekReview {
  reviewWeek: number;
  scheduledDays: string[];
  completedDays: string[];
  missedDays: Array<{ day: string; reason: string | null }>;
  sessions: ReviewSession[];
  notes: Array<{ day: string; label: string | null; text: string }>;
  recommendations: ReviewRecommendation[];
}

/**
 * `review`. The week is the one containing `scheduledFor` (a Sunday 18:00 local), so a run that is
 * late on Monday still reviews the week that ended.
 */
export type ReviewResult =
  | {
      skip: true;
      /**
       * no_next_week: the user has no program for the week after. window_closed: the Monday
       * deadline already passed (the run was more than a day late), so a proposal would be
       * born expired. no_program: the user has no program start date, so there is no week to review.
       */
      reason: "no_next_week" | "window_closed" | "no_program";
    }
  | {
      skip: false;
      reviewWeek: number;
      /** Always reviewWeek + 1. */
      targetWeek: number;
      /** ISO. Pass it back to `draft`; the Monday reminder and expiry hang off it. */
      anchor: string;
      review: WeekReview;
    };

export interface DraftResult {
  checkin: CheckinHandle;
  /** True when a check-in for this target week already existed and no model call was made. */
  reused: boolean;
}

export type NotifyKind = "ready" | "reminder" | "missed";

export interface NotifyResult {
  sent: number;
  skipped?:
    | "already_notified"
    | "no_subscriptions"
    | "not_open"
    /** A reminder for a check-in with no changes. */
    | "no_changes"
    | "push_not_configured"
    | "delivery_failed";
}

export interface ApplyResult extends DecideResult {
  /** True when the check-in was already decided and this is the stored result. */
  alreadyDecided: boolean;
}

export interface ExpireResult {
  status: CheckinStatus | OfferStatus;
  /** False when it was already closed. */
  expired: boolean;
}

export type MissedSkipReason =
  | "rest_day"
  | "completed"
  | "already_logged"
  | "injury_or_illness"
  | "no_rest_day"
  | "week_boundary"
  | "not_current_week"
  | "already_handled"
  | "no_program";

export interface MissedCheckResult {
  offer: MissedOffer | null;
  /** True when this call created the offer (so a retry returns false and the push is deduped). */
  created: boolean;
  reason?: MissedSkipReason;
}

export interface MissedApplyResult extends MissedResult {
  alreadyDecided: boolean;
}
