# ADR-011: One ordered write lane per day, and a screen derived from it

Status: accepted, 2026-12-27.

## Context

A workout day is written by several presses: set, un-log, finish (which may fill the other sets),
reopen, skip, undo. The app sent most of them directly and queued only those that failed, with a
second path to order a finish against a reopen. Every place the two paths met lost or overwrote
training data: a refused filled set still recorded a full workout, a second tab sent the reopen
before the finish, an un-log that answered late undid a later fill, a replayed set never appeared on
screen and "fill the rest" then wrote over it, and an unstorable write disappeared.

## Decision

- **One path.** Every press that changes a day adds operations to that day's lane
  (`userId:gymId:week:day`). Nothing is sent outside it. A lane sends from its head and drops an
  operation only when the server has answered it. Lanes do not wait for each other.
- **The screen is derived.** It shows the server's data, plus what was confirmed since that data was
  read, plus what is still waiting (`project` in `src/lib/dayLanes.js`). There is no rollback code: a
  refused operation leaves the lane and the screen follows. A reload and a second tab show the same.
- **A finish claims only what is behind it.** It records which planned sets it counted. When the
  server refuses a write ahead of it, `rebase` corrects the claim: a full finish with a set missing
  is not sent, a part finish is sent with the true count, and a filled set is never sent over a set
  that turns out to be logged already.
- **One sender per lane.** Web Locks (`ifAvailable`, so no request waits), or a lease in
  `localStorage` where the browser has none.
- **Every send has a 20 s deadline** and an `AbortSignal`. Every write is an upsert or a delete by
  key, so an unknown outcome is sent again. 'No reply', an expired session, HTTP 408, 429 and 5xx
  keep the operation; any other error drops it.
- **One localStorage entry per operation**, so two tabs never rewrite each other's writes. An
  operation the browser will not store stays in memory, along with everything pressed after it that
  day, and is never called saved.

The live version's queue (`swoltracker-offline-queue`) is converted the first time it is read. If
the new form does not fit in storage, the old entry stays until all of it has been sent.

## Consequences

- A lane sends one operation at a time, except that consecutive writes to different sets go
  together (up to 8), which keeps "fill the rest" about as fast as before.
- A set whose session has expired now stays ticked and waiting until sign-in, where it used to be
  removed with a message.
- Offline, two taps on one set are two requests, not one.
- A tab still running the old version does not take part until it is reloaded, and a rollback to
  the old version would not read operations left waiting.

## Outside the guarantee

These need the server to take part (a version column or a sequence per row, so a migration):

- A request the app gave up on can still reach the server after its retry and later writes.
- If the server applies a write, the reply is lost and it then refuses the retry, the screen drops a
  row that exists until the next load.
- When the browser will not store anything, two tabs cannot see each other's waiting writes.
- Without Web Locks the lease is not atomic: two tabs pressed within a few milliseconds could both
  send. A closed tab's lease holds its day for up to 30 s.

`src/hooks/writeLanes.walk.test.js` checks the rules with seeded random walks and can switch each of
these on (`WALK_WORLD`).
