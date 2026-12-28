# ADR-011: One ordered write lane per day, and a screen derived from it

Status: accepted, 2026-12-27. Amended 2026-12-28 (the old version's queue, week reads,
finishing an unread week, reloading old windows) and again the same day (storage wiped under an open
page).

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
- **Every read of server data has its own checkpoint**, taken as that read begins, and is overlaid
  only with what was confirmed after it: the first load, and each later week read for the weeks it
  brought, in whatever order they land.
- **A yes counts even if storage no longer has the write** (wiped, or settled by another tab).
- **A held lane is said to be held.** A tab that finds a lane busy looks again every second and,
  after five, shows the banner and says the set is not sent. It sends once the lane is free. A Web
  Lock is **not** stolen from a hung tab: nothing proves its request is no longer on the way, and two
  senders is how writes get reordered.
- **An unread week is not guessed.** Set logs that are older than the bootstrap window, or whose
  read failed, are fetched by `src/lib/weekLoader.js`, which never discards a read in flight. Until
  they arrive a day is finished only if every planned set is ticked here (nothing to fill, and the
  count is the lifter's own presses). A tap records that what it replaced is unknown, so a refusal
  drops the finish behind it instead of recounting it.
- **Every send has a 20 s deadline** and an `AbortSignal`. Every write is an upsert or a delete by
  key, so an unknown outcome is sent again. 'No reply', an expired session, HTTP 408, 429 and 5xx
  keep the operation; any other error drops it.
- **One localStorage entry per operation**, so two tabs never rewrite each other's writes. An
  operation the browser will not store stays in memory, along with everything pressed after it that
  day, and is never called saved. The flags rewritten later (held up, what a set replaced, what a
  finish counted) are stored as one digit each, so a full store still takes the rewrite.

## Storage wiped under an open page

"Clear site data" or an eviction can empty `localStorage` while a page is open. The queue keeps a
mark there. A tab that finds it gone or changed no longer knows what was sent, or what was changed
since, so it:

- brings nothing back from memory and resends nothing (a finish held only in memory goes too, when it
  counted sets that were stored);
- still records a yes for a request already on its way; a send that ends with no answer makes it read
  once more, in case it landed after the last read;
- counts what it loaded as unread: set logs, finished and skipped days are read again before a fill or
  a finish needs them, and no set log read before the wipe is shown;
- says "Changes waiting on this phone may have been lost. Check today's sets.", only when something
  was waiting.

Until the read lands (offline, until there is signal) no set shows as ticked unless it is waiting
here. A tap then is sent as pressed. A refusal of a wiped write is not reported on its own; the
warning above is what says it.

Putting writes back from memory was built and removed: a tab cannot know whether what it holds was
already dealt with, so it undid corrections.

- **Full storage.** When an answer cannot be recorded, the mark is swapped for a shorter one, which a
  full store still takes. Other tabs read again, and nothing is announced as lost.
- **No mark at all** (the browser stores nothing): writes stay in memory, are called not saved, and
  only the tab that took the press sends them.

## Two versions at once

A tab opened before a deploy keeps running the old code until it is reloaded, on the same storage.

- **Its queue stays where it is** (`swoltracker-offline-queue`) and is never copied. Operations are
  derived from it, with ids taken from each entry, so there is nothing to lose if a page is killed
  half way. An entry comes off only when the server has answered it: that one entry, re-reading the
  array just before writing it. One that has disappeared was dealt with by the old tab. Its entries
  are sent before anything pressed in this version.
- **A newer entry there beats an older press waiting here** for the same set, day or skip.
- **What is left.** Reading and writing that array is not atomic between two tabs, the same
  few-microsecond window the old version has between two of its own tabs. Both versions may send the
  same old entry, as two old tabs would.
- **The old tab cannot see what waits here**, so a newer value saved directly from it would later be
  overwritten by the older one. So old tabs are not left running (below). Copying waiting sets into
  the old queue was tried instead: two senders per write reorder them.

## Old windows are reloaded

The old page has no code for this, so the service worker does it. After it takes over, `public/sw.js`
asks every window open at that moment for its storage format (`src/lib/storageFormat.js`), and
reloads those that are behind or do not answer within 8 s, once.

- **Only when the format number is raised.** It is written down after the reloads in a cache of its
  own, so later deploys ask nobody. A lifter is not reloaded for a colour change.
- **No loop.** Only windows open at the first look are ever reloaded; what loads afterwards is the
  current version.
- **Not while it cannot load.** With no signal, or an app host that does not answer, nothing is
  reloaded; every later request the worker sees tries again.
- **Writes on their way.** Until then the worker sends an old window's database and sign-in writes as
  its own requests, which a reload does not cancel, and reloads after 1 s without one, at most 30 s
  later.

What can still go wrong:

- **An old tab writes beside the new one** between the new page loading and the reload: the worker's
  install, then up to 9 s. Longer when the tab is frozen or busy (it is reloaded when it wakes), has
  no signal (at its next request), refuses `navigate` (tried again at each request), or when the new
  worker fails to install (until it does).
- **A reload cuts a page off.** A write the old worker was still in charge of when it was sent is
  cancelled; the old page then queues it, which was seen to work, but a kill at that instant would
  lose it. A finish that fills several sets sends them one by one; a gap of more than 1 s between two
  would let the reload in, and the rest, and the finish, would not be sent.
- **What is half typed is lost**: a weight not entered, a note, the program builder's draft, a
  running rest timer.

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
- A set row prints the weight last typed on this phone, not the saved one (as before this change). A
  weight corrected elsewhere shows as ticked, under the old number.

`src/hooks/writeLanes.walk.test.js` checks the rules with seeded random walks: clock changes, hung
tabs, failed and overlapping week reads, a second device, a running tab of the old version (its real
code, in `src/test/liveVersion/`), storage wiped, and a page killed between two storage writes. It
can switch the first, third and fourth of the above on (`WALK_WORLD`).

### Conflicts the walk allows or only counts

- A newer press made after a request had left may be overwritten by it: nothing can recall it. The
  same for a finish that left before Edit was pressed.
- A request on its way when storage was wiped is unknown to every other tab, which may then fill over
  what it saves, or not show it until it reads again. Without Web Locks the lease is wiped too, so a
  second tab can send the day while that request is still out.
- A write that arrived but got no reply may stand over an older view for now; the row must end with
  it or something newer.
- A press that could not be stored (and said so) is lost on reload.
- Counted apart, not failing, as `old:*`: what the old tab's own code does (it writes directly over
  anything, queues an older press over a newer one after a late failure, and drops a write answered
  with an expired session or a full phone).
- **Counted as this version's own failures, and not zero:** with a tab of the old version running
  beside it, this version can send over a newer value saved there (`newer-replaced`), or send or keep
  an older one the old code queued again (`requeued-older`). Nothing in the browser can tell it. The
  walk prints them on their own and does not fail on these two while an old tab is running. Reloading
  old windows is the remedy.
- A walk counts as harmed by what is still wrong at its end. What a later write put right is listed
  apart.
