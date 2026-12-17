# ADR-008: The weekly check-in leaves Temporal and will run from the daily cron

Status: accepted (2026-12-17). The Temporal layer is removed. **The cron pass described below is not
built yet**, and the feature stays shelved (`CHECKIN_SHELVED = true`).

## Context

ADR-006 put Chad's weekly check-in (a Sunday recap plus up to four proposed program changes the
lifter approves) on a long-lived Temporal workflow per user. It was built on 2026-10-31, shelved on
2026-11-02, and never ran a real check-in: no check-in, offer or check-in metering row exists in
production. Keeping it meant a worker package (`worker/`, about 2,800 lines of TypeScript and its own
CI job), a Temporal client and a payload codec in the web functions, a second Vercel function, and
five environment variables, all for a feature nobody uses. A reviewer of the repository also had to
read a durable-execution design to understand a weekly job.

What the feature needs is small: once a week, for each user who opted in, review the week that
ended, draft, notify, and let the user approve; expire what is not answered. The app already runs one
daily Vercel cron (`api/cron/reminders.js`), has web push, the Coach Board and the approval card.

## Decision

- **Delete the Temporal layer now:** `worker/`, `api/_temporal.js`, `shared/temporal-codec.ts`, the
  `@temporalio/client` dependency, the worker CI job, the workflow, signal, update, query and task
  queue names in `shared/checkin-contract.ts`, and `computeSchedule` (the timer maths only the
  workflow used).
- **Keep what is not Temporal-specific:** the operations, the pure helpers, the draft agent, the web
  cards, the repositories and every table of migration 044 (no table is dropped; `workflow_id` and
  `run_id` simply stay null on new rows).
- **The operations become a helper, not an endpoint.** `api/checkin-worker.js` is now
  `api/_checkin-ops.js`: plain exported functions with no HTTP handler and no shared secret. That
  frees one of the 12 Vercel function slots (the count drops from 10 to 9). `/api/checkin` stays the
  browser's door and calls the matching operation directly: `decide` runs `apply`, `missed` runs
  `missed_apply`, `event` runs `missed_check` and then `notify`, and turning the switch off runs
  `expire_open`.
- **`PROGRAM_DAYS` moves to `shared/program-days.ts`**, because the live program builder imported it
  from the check-in contract.
- **While shelved, `/api/checkin` answers every well-formed request 503
  "Check-ins are off right now." exactly as before**, pinned by `api/_checkin.shelved.test.js`.

## Intended design for the cron pass (not built yet)

1. **A second pass in the existing daily cron** (`api/cron/reminders.js`, `0 22 * * *`). For each
   user who has the switch on and is eligible (owns a program), compute the user's local day and time
   with `reviewTargetWeeks`. If the week just ended and no `chad_checkins` row exists for the target
   week, draft it. The row is unique on (user, target week) (`migrations/044-chad-checkins.sql`), so a
   missed or doubled run is harmless, and a late run still catches up (Sunday evening to Wednesday).
2. **Draft** with `review` and `draft` of `api/_checkin-ops.js`, which call `draftCheckin`. They are
   idempotent and return the stored row if one exists, so retries do not pay for the model twice. The
   pass counts its own attempts and passes `attempt` to `createOpContext`, so `draft` can mark a row
   `failed` after `DRAFT_MAX_ATTEMPTS`.
3. **Deliver** by web push (`notify`), a Coach Board post of type `weekly_review`, and the approval
   card on the workout screen (`ChadCheckinCard`).
4. **The user approves** on the card. `/api/checkin` runs `apply` or `missed_apply`, both idempotent
   and guarded: a day that changed since the draft, or already has logged sets, is skipped.
5. **Expiry and reminder** in the same pass: a `pending` row past `expires_at` goes through `expire`,
   and a `pending` row notified more than 24 hours ago with no reminder gets one push. The missed-day
   offer is `missed_check` plus `notify`, run for yesterday.
6. **Metering is unchanged.** Every operation writes `chad_events`; without a workflow or run, the
   dedupe in `recordEventOnce` is per user, week and day.

Cost estimate per user per week: one draft call, about 5k tokens in and 1.8k out, about a cent on a
cheap model.

### Open questions for whoever builds it

- **Time limit.** A draft can take up to 90 seconds (`DRAFT_TIMEOUT_MS`); the cron function is set to
  30 seconds in `vercel.json`, and the 120-second worker endpoint that used to absorb this is gone.
  Either raise the cron function's `maxDuration`, or have the pass select due users and make one
  request per user to a function with a longer limit. With a handful of active users the first is
  enough.
- **Cron limits on the Hobby plan** (how many crons, how precisely they are timed) are UNVERIFIED. The
  design uses the one cron that exists. 22:00 UTC on Sunday is Sunday afternoon in US zones; a catch-up
  window absorbs the time-zone spread.
- **Who may post to the Coach Board as Chad** needs the author handling the Coach Board work defines.
- **Rollout and eligibility** stay as in ADR-006 (`chad_checkin_rollout`, owners only).

## Rejected

- **Keep Temporal and host the worker.** A worker host, a Temporal Cloud account, a codec key and a
  shared secret for a weekly job with a handful of users. The hands-on learning goal that motivated
  ADR-006 does not justify carrying the code in a product repository; the history stays in git and in
  ADR-006.
- **Vercel Workflow or another durable-execution service.** Same weight, one more dependency.
- **Delete the feature entirely.** It is the only mechanism by which Chad speaks first, the tables
  and the web cards exist, and the operations are tested.

## Consequences

- No Temporal server, worker, client, codec or secret. Environment variables `TEMPORAL_ADDRESS`,
  `TEMPORAL_NAMESPACE`, `TEMPORAL_API_KEY`, `CHECKIN_CODEC_KEY`, `CHECKIN_WORKER_SECRET` and
  `TEMPORAL_UI_URL` are unused and can be removed from Vercel, and the Temporal Cloud namespace can be
  closed.
- Nothing runs a check-in until the cron pass is built and `CHECKIN_SHELVED` is set to false. Until
  then the web app shows no check-in cards and the switch is hidden.
- Tests that exercised only Temporal plumbing are gone; the tests of the operations, the helpers, the
  draft agent and the endpoint were adapted to call them directly.
