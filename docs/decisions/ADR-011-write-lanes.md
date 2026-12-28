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
- **The device clock is not read.** Order is a counter kept in `localStorage` that only moves
  forward. "Confirmed since the data was read" means "not among what was confirmed when the read
  began" (`checkpoint`). The clock can step back, stand still or jump.
- **A press means what was on screen.** Tick or un-tick, Edit or Finish come from what the lifter
  saw; what gets written is worked out from what is stored now.
- **The screen is derived.** It shows the server's data, plus what was confirmed since that data was
  read, plus what is still waiting (`project` in `src/lib/dayLanes.js`). There is no rollback code: a
  refused operation leaves the lane and the screen follows. A reload and a second tab show the same.
- **A finish claims only what is behind it.** It records which planned sets it counted. When the
  server refuses a write ahead of it, `rebase` corrects the claim: a full finish with a set missing
  is not sent, a part finish is sent with the true count, and a filled set is never sent over a set
  that turns out to be logged already.
- **One sender per lane.** Web Locks (`ifAvailable`, so no request waits), or a lease in
  `localStorage` where the browser has none. A lease is taken over after its holder has not renewed
  it for 30 s of the watcher's monotonic time; a holder that finds it taken stops.
- **A held lane is said to be held.** A tab that finds a lane busy looks again every second and,
  after five, shows the banner and says the set is not sent. It sends once the lane is free. A Web
  Lock is **not** stolen from a hung tab: nothing proves its request is no longer on the way, and two
  senders is how writes get reordered.
- **No finish from an unread week.** Set logs that are older than the bootstrap window, or whose
  read failed, are fetched by `src/lib/weekLoader.js`, which never discards a read in flight. Until
  they arrive a day cannot be finished, and a tap records that what it replaced is unknown, so a
  refusal drops the finish behind it instead of recounting it.
- **Every send has a 20 s deadline** and an `AbortSignal`. Every write is an upsert or a delete by
  key, so an unknown outcome is sent again. 'No reply', an expired session, HTTP 408, 429 and 5xx
  keep the operation; any other error drops it.
- **One localStorage entry per operation**, so two tabs never rewrite each other's writes. An
  operation the browser will not store stays in memory, along with everything pressed after it that
  day, and is never called saved. The flags rewritten later (held up, what a set replaced, what a
  finish counted) are stored as one digit each, so a full store still takes the rewrite.

The live version's queue (`swoltracker-offline-queue`) is converted the first time it is read. If
the new form does not fit in storage, the old entry stays until all of it has been sent.

## Consequences

- A lane sends one operation at a time, except that consecutive writes to different sets go
  together (up to 8), which keeps "fill the rest" about as fast as before.
- A set whose session has expired now stays ticked and waiting until sign-in, where it used to be
  removed with a message.
- **Rolling back and then forward can send old writes over newer ones.** The old version cannot see
  waiting operations, so their ticks vanish; what the lifter logs again is overwritten when the new
  version returns and sends them. Do not roll back and forward again while lifters have writes
  waiting.
- Offline, two taps on one set are two requests, not one.
- A tab still running the old version does not take part until it is reloaded.

## Outside the guarantee

These need the server to take part (a version column or a sequence per row, so a migration):

- A request the app gave up on can still reach the server after its retry and later writes.
- If the server applies a write, the reply is lost and it then refuses the retry, the screen drops a
  row that exists until the next load.
- When the browser will not store anything, two tabs cannot see each other's waiting writes.
- Without Web Locks the lease is not atomic: two tabs pressed within a few milliseconds could both
  send. A crashed tab's lease holds its day for up to 30 s (a closed or reloaded one hands it back).
- A hung tab holds its day until it wakes or is closed. The lifter is told; nothing more can be done
  safely from the other tab.
- Two tabs that press in the same instant may get the same number; which went first is then
  arbitrary.

`src/hooks/writeLanes.walk.test.js` checks the rules with seeded random walks (clock changes, hung
tabs and failed reads included) and can switch the first, third and fourth of these on
(`WALK_WORLD`).
