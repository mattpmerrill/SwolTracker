# Status and handoff

Where the project stands and how to pick it up. Update this at the end of each working session.

**Write lanes (2026-12-27, branch `fix/small-fixes`).** A day's writes now share one ordered lane
and the screen is derived from it ([ADR-011](decisions/ADR-011-write-lanes.md)).
- Second review round (same branch): order and "newer than loaded" no longer use the device clock; a
  press no longer discards a week that is loading; a day held by another tab is shown as not sent.
- Third review round: the old version's queue is read in place (never converted), each week read has
  its own checkpoint, a cleared store no longer loses an answer, and a day with every set ticked can
  be finished without its week having loaded.
- Fourth review round: writes are no longer brought back from memory after storage is wiped. The tab
  resends nothing, reads again and warns if something was waiting. A refused filled set is not sent
  twice, and the banner counts sets as sets and everything else as changes.
- Open: a set row prints the weight last typed on this phone, not the saved one (also before this
  branch).
- Checked by seeded random walks against a model server (clock changes, hung tabs, failed reads, a
  second device, a tab of the old version, cleared storage, killed pages), and in Chromium and WebKit
  with a fake Supabase. Not run against the real database or on a phone.
- **During a rollout** the new service worker reloads tabs still running the previous version, which
  cannot see writes waiting in the new one. An old tab can still write beside a new one for the seconds
  until its reload (longer if it is frozen, offline or refuses to reload), and loses anything half
  typed. Seen in desktop Chromium and WebKit against a fake Supabase, not on a phone or in an
  installed app.
- **Deploys:** do not roll back to the previous version and then forward again. The old version
  cannot see waiting writes, and rolling forward sends them over anything logged since.
- Known gaps: a request given up on can still land late; a write applied whose reply was lost and
  whose retry is refused disappears from the screen until reload; with storage blocked two tabs do
  not see each other's waiting writes; a hung tab holds its day until it wakes or is closed; after a
  failed read of set logs the day still looks empty (only an all-ticked finish is allowed then, and a
  single tap still writes over what is saved).

**Missing exercise figures (2026-12-27, merged as PR #37).** 537 movements now. Ten of our own were
added and the burpee reworked (`scripts/motion/movements/`, ADR-010), and more names are matched. Mobility,
face, walk, stretch and combined lines stay without a figure on purpose, and their list tile shows a muted
app mark instead of an empty square. Not checked on a real phone.

**Colour, finish and Chad (2026-12-27).** From the first use of the live redesign (ADR-009, amended).
- Finished sets, days, weeks and rising lifts are green, with the same marks in the day strip and the
  program overview (`ui/DayMark`).
- A workout finished in full gets confetti and a green result with the week's count. A partial one gets
  neither, and a completion that could not be saved or queued is not cheered.
- Chad has a mark and a colour of his own, says he is an AI coach, and opens from the header on every tab.

**Blank page offline and stray taps (2026-12-27, branch `fix/blank-page`).** Offline, the worker opens
only an app page whose files it has, and carries saved lazy parts over to a new build. The entries below a
session drop only a real double tap. Not checked on a real phone, an installed app or a Vercel preview.

**Program notes are private (2026-12-27).** `workout_programs.ai_notes` (what the owner asked for, why a
lift was swapped) could be read by a group member through the API or their own agent. Migration 054 takes
the column away from the browser, and the MCP tools return it only to someone who may write the program.
Exercise notes and coach notes inside a workout are still shown to the group, because they are part of it.

**Redesign and 3D exercise figures (2026-12-26, merged as PR #33).** Design system: ADR-009.
Exercise library: ADR-010.
- **The look.** Iron, chalk and one accent (ember), Archivo, rows instead of cards, a left rail on
  desktop. `src/test/designSystem.test.js` fails on gradients, shadows, banned hues and emoji.
- **Workout.** The current set, its weight and the rest time lead. One exercise is open at a time, the
  rest bar never covers the next set, and a past day shows as part done or not logged.
- **Exercise figures.** 526 movements, self-hosted in `public/motion/`, with a live 3D form view. A name
  with no true match shows no figure. Mistake views are offered only for the 59 movements someone
  watched (`reviewedMistakes.js`).
- **Groups see less.** Migration 050: a buddy sees a name, a picture and whether you trained. Before it,
  the whole profile row (e-mail, age, body weight) and some logged sets were readable.
- **Group links and skip reasons.** Migration 051: a group link is only written by the invite functions
  (before, a signed-in user could add anyone to their group), and why a day was skipped is private.
- **Gym membership.** Migration 052: a membership row is only written by `create_user_gym` (before, a
  user who knew a gym's id could add themselves as its owner).
- **People search works again.** Migration 049: it had been failing with 42804 on every search, which
  the app showed as "no one found". A failed search now says so.
- Migrations 047 to 053 were applied to production on 2026-12-26 and checked there.
- PRs #27 to #32 (stdio server removed, limits, day-one workout, onboarding, first contact for agents,
  Temporal removed) were merged the same day. Older entries below that say otherwise are history.
- **Not verified:** a real phone, iOS Safari, a screen reader, a group member's view with real data, and
  mistake views on the female figure. The Styling line in AGENTS.md still describes the old palette.
- Known gaps: the toast can cover a set row for a few seconds; a day with sets older than the 8 weeks
  that load reads as not logged until its week is opened.

**Lean repo cleanup (2026-12-17, merged as PR #26).** Removed
things nobody used, so the repository is smaller. Everything stays in git history.
- **Old root plan documents.** `AGENT-NATIVE-PLAN.md`, `NEXT-LEVEL-ROADMAP.md` and
  `SECURITY-REVIEW-2026-04.md` are removed; read them with `git show 78cac35:<file>`. Code comments and
  old migrations that cite them (for example "SECURITY-REVIEW-2026-04 F-001") are left as written.
- **The root SQL dumps** (`swoltracker-schema.sql`, `onboarding-schema.sql`, `buddy-system-schema.sql`)
  are removed too. They were the only in-repo record of objects that no numbered migration creates,
  and each is still readable with `git show 78cac35:<file>`:
  - `swoltracker-schema.sql`: tables `profiles`, `gyms`, `gym_members`, `gym_equipment`, `exercises`,
    `workout_programs`, `workout_logs`, `user_maxes`; views `current_user_maxes`, `max_progress`,
    `user_workout_stats`; functions `add_default_equipment`, `handle_new_user`.
  - `onboarding-schema.sql`: table `prompt_templates` and function `get_prompt_template` (its
    `get_llm_api_key` and `save_llm_api_key` are dropped by `migrations/001`).
  - `buddy-system-schema.sql`: table `buddy_requests`.

  The dumps were 46 migrations behind the live database, so read them for where an object came from,
  not for its current shape.
- **Stray files.** `files/` (an old setup guide with a wrong URL and a stray `package.json`),
  `make_gif.py`, the tracked `.DS_Store` (now in `.gitignore`) and the root `app.json` (a manifest
  nothing read; the real manifest is built in `mcp/src/sdk-adapter.ts`) are gone.
- **Stale SQL.** The 7-file `supabase/migrations/` subset (every object in it is created by a numbered
  file in `migrations/`; `supabase/config.toml` stays), `migrations/archive/restore-group-chat.sql` (rollback
  for the removed group chat, 026) and `migrations/update-workout-prompt.sql` (a one-off data update of the old
  onboarding generator prompt) are gone. `shared/__tests__/migration-grants.test.ts` reads only the numbered files.
- **The paused Expo iOS app.** `mobile/` and `iOS-MIGRATION-PLAN.md` are gone, with their lint,
  test, ignore and doc references. A copy is archived in the `swoltracker-ios` repository, and a
  future iOS app starts fresh (note added to ADR-004).

**A front door to the whole-program builder (2026-11-29, branch feat/p3-plan-program-entry, task
P3-FRONTDOOR; not merged, nothing pushed).** A gym owner whose agent writes one week at a time had no
direct way to plan a whole program, and the builder compared against a program that ended long ago.
One bullet per item, added as they land.
- **A front door in the program overview.** The sheet opened by "See the whole program" always has a
  way to plan a whole program (`describePlanProgramAction`, `programOverviewSheet.js`). The owner gets
  one button that opens the builder at the current week, so the setup's "This week / Next week" choice
  appears and no program is named (the previous program is what resolvePreviousProgram finds). Not on
  a program: "Plan a program" (or "Plan your next program" when one starts later), a full-width orange
  button in a band under the header, outside the scrolling list (the sheet opens scrolled to this
  week, which hid a button placed at the top of the list; seen in the browser). Inside a program: "Plan your next program" as a quiet button below the list.
  A member sees "Your group leader chooses the next program." in the same place instead. When the
  programs could not be read the sheet cannot say whether one is running, so the owner gets the quiet
  button at the bottom. Opening the builder closes the sheet; focus goes back to "See the whole
  program" when the builder closes (`ProgramStrip` hands that button over, like the review). Wiring:
  `AuthenticatedShell` `handlePlanProgram`, `WorkoutScreen` `overview.onPlanProgram`/`isOwner`.
- **Two wording fixes found in review.** The replace confirmation names the planned weeks it replaces by date when there are three or fewer ("the week of Nov 30"), instead of "1 of these 4 weeks"; and the setup line reads "After your recent training" for weeks that were in no program. `startDateText` returns nothing without a program start date instead of a date counted from 1970.
- **The strip says a program can be planned.** For an owner whose current week is in no program the
  strip's title row ends with an orange "Plan a program" (`buildProgramStrip`'s `planHint`; no second
  row, no new card). Not for a member, not inside a program, not for a week other than the current
  one, not while another day is viewed (the "Today" pill takes the end of the row), and not while
  the programs are loading or failed to load. The strip opens its panel when
  tapped (its "See the whole program" link opens the sheet), so the hint is a pointer, not a button.
  Checked at 390 px: the date range and the eyebrow are not clipped (the hint is the part that
  yields when the row is tight).
- **The previous program is what was trained most recently.** `resolvePreviousProgram`
  (`programBuilderFlow.js`) used to prefer the most recent cycle that ended before the start week.
  Planned weeks that come after that cycle and before the start week (weeks in no program) now win:
  up to the last 4 of them, under the neutral name "Your recent training". Without such weeks the
  cycle is used as before, and a cycle the caller names (the review sheet, "Program complete") still
  wins over everything. Weeks with only rest days are skipped; a week at or after the start week
  never counts. The start week is the one the request starts at (the default start week, then the
  chosen one), not the entry's week: with this week already trained the request starts next week,
  so this week is the most recent history (`openingStartWeek`, `useProgramBuilder`). Choosing the other
  week moves the previous program, and the request's goal follows it (`followPreviousProgram`; a goal
  the lifter wrote under "Change focus" stays; with no previous program left the request goes back to
  "Build on it" with no goal, like a first program). Known gaps: the review of recent weeks is read
  once, for the opening start week, and is not read again. Choosing the other week can change which
  program is previous ("After Old Block" instead of "After your recent training") while the review
  still describes the opening one ("Last program: Your recent training"), or leave it one week wider
  or narrower than the previous program. The length is set from the opening previous program and does
  not follow the week.
  A start week inside a program that is still running (it began earlier and has trained weeks before
  the start week) gives that program, with its name, goal and id and only its weeks before the start
  week, so the model is told which program the lifter is in; `range` stays null, so no review is read
  for it. With no trained week before the start week, the rules above apply.
- **The model gets a review of those weeks.** When the builder opens with no named program and the
  previous program is the neutral recent weeks, `loadReview` reads a review for exactly that run of
  weeks (first to last picked week) with the review sheet's own read and model (`reviewReadArgs`,
  `db.getProgramReviewData`, `buildProgramReview`, `reviewLinesFor`). The range is given as
  `createBuilderController({ reviewRange })` and shaped by `programFromWeekRange` (a name, the first
  week and the length: no id, never stored, nothing written). The setup says "Review of your last 4
  weeks: N lines" ("Reading your last 4 weeks..." while it loads; `describeReviewSource`); Write waits
  for it like for the recent-training read, and a failed read is logged and only costs the review.
  The review lines open with "Last program: Your recent training." (the same neutral name the previous
  program carries). One more bounded read when the builder opens; nothing at app start. A program the
  caller names still gets its own review, and the review sheet is unchanged.

**Builder polish after the first real run (2026-11-29, branch fix/p3-builder-polish, task P3-POLISH; not
merged, nothing pushed).** Five defects the first real run showed; one bullet each, added as they land.
- **No running week in the program name.** The real model named a program "Phase 2 Rebuild & Overload:
  Weeks 13-16". The outline and week prompts no longer carry the start week ("program week N"; the
  week request still says "week 2 of 4"), the outline rules say the name and goal carry no week numbers
  or dates, and the recent-training summary (which does name past weeks by the running number) comes
  with a note that those numbers are internal. A guard in `validateOutline`
  (`src/lib/weekReferences.js`) removes "week"/"weeks"/"wk" plus a number, range or list from the name
  and goal ("Weeks 13-16", "(Week 45)", "in Weeks 13 to 16"); durations ("8-Week Base"), phases and rep
  schemes ("Phase 2", "5x5") stay. A name that is only a reference becomes "4-week program", a goal
  falls back to the brief's goal. Themes, notes and focus texts are not cleaned.
- **The preview shows the whole coaching cue.** An exercise note was cut at about 25 characters on a
  phone (CSS `truncate` in the right-hand column, and a clip at 80 characters), and a lift with a
  percentage showed no note at all. `describeWeekForPreview` now returns the note apart from the load
  (percentage or weight), clipped only past 200 characters; the row shows it under the name, full width,
  wrapping up to 3 lines. Sets x reps stay right-aligned.
- **The week tabs say they scroll.** At 390 px a 4-week program leaves Week 4 out of sight and Week 3
  running into the edge, and the plain edge fade did not read as a cue. The strip now fades out over its
  last 44 px on the side that hides weeks (only there) and shows an arrow with the number of weeks not
  fully in view ("+2") in the emptied space; a tap scrolls about a page. `describeScrollEdges` returns
  those counts (a week under the cue counts as not in view) and `scrollLeftByPage` the target. Selecting
  a tab still scrolls it into view, now with the cue's width as margin. The arrow is not a tab stop (the
  tabs move with the arrow keys).
- **After a save the workout screen opens on a training day.** It used to open on the new program's
  first week at today's weekday, which could be a rest day ("Saturday Rest"). `landingAfterSave`
  (`programBuilderFlow.js`, replaces `weekToShowAfterSave`) picks the day: a program that starts next
  week opens on its first training day; one that starts this week keeps today if it is a training day,
  else the next training day of that week, else the first. The hook sets the week and the day
  (`setCurrentDay` is now passed from `AuthenticatedShell`). A program further away does not move the
  lifter.
- **"Program complete" feeds the review to the next program.** Opened from that state the setup said
  "Review of your last program: None (not opened from a review)" and the model got no review. The
  builder now reads the review of the program that ended when it opens, only for a request that came
  with a program but no review (`createBuilderController({ reviewCycle })`, `loadReview`): the same
  `db.getProgramReviewData` read (arguments from `reviewReadArgs`, now also used by the review sheet's
  hook) and the same `buildProgramReview` + `reviewLinesFor`. Like the recent-training read, Write
  waits for it ("Reading your last program..."); a failed read is logged and the program is written
  without a review, which the setup says. The wrap-up card has no plan button of its own (it opens the
  review, whose button already passes the lines), so it had no gap. An extra read of the review data
  happens when the builder opens from "Program complete" (one bounded read; nothing at app start).

**The next-program builder (Phase 3, 2026-11-28, branch feat/p3-builder, tasks P3-BUILDER and
P3-BUILDER-FINISH; not merged, nothing pushed).** Design: the "Next-program generation" and "The
next-program builder" subsections of architecture.md.
- **What shipped.** One builder replaces the old generator. Entry points: "Plan your next program"
  in the program review and in the "Program complete" state (a whole program that follows that
  one), the empty week's "Review + Generate", the week-end card and Settings (one week). Flow: setup
  (what comes next, start week, length, notes, "What the coach will use") > writing (real progress,
  Stop) > preview (one tab per week, variety line, "Redo this week", "More variety") > save. The save
  is atomic: `db.createProgramCycle` writes the program and every week in one transaction, or
  nothing. Both confirmations, the failure with resume, the daily-limit screen and the discard
  question are in architecture.md. Members get "Your group leader chooses the next program." and no
  form.
- **Old generator removed.** `AiGeneratorModal.jsx`, `useAiGenerator.js` and their tests are deleted.
  The in-app generator no longer reads the `multi_week_workout_generator` row of `prompt_templates`
  (its prompts are in code, pinned by tests, so every input reaches the model); the template and the
  admin prompt editor stay for admins and the MCP server. The onboarding generator is a separate path
  and unchanged.
- **Model.** The builder uses the configured provider's `weekly` model through `/api/llm`, currently
  OpenRouter's auto-router, by the owner's decision of 2026-11-28. Which model answers is not fixed by
  the code.
- **Review fixes in the finish task.** Start week: from "Program complete" on a Saturday the builder
  used to offer a program starting on the Monday already gone; it now offers "This week" and "Next
  week" with their dates (default next week from Thursday, or when this week has workouts). The
  second confirmation shows the specific sentence about the logged week and both confirmations open
  with what is replaced. The week tabs fade at the edge that hides weeks and keep the selected week
  in view; the stepper buttons read as pressable; the failure sentence no longer says "Try again"
  above a "Try again" button.
- **Numbers.** Tests: 120 files, 2209 tests pass (also with `TZ=UTC`). `npm run lint`: 0 errors, 12
  warnings; knip clean; mcp build and web build pass. Entry chunk 278.47 kB (83.69 gzip) against
  278.45 kB before the finish task (a build without the Supabase variables; the browser checks used a
  build with them, whose entry chunk is 310.03 kB, a difference not investigated); the builder with
  the engine is one lazy chunk of 83.25 kB (27.26 gzip); the review sheet and the overview sheet are
  their own lazy chunks (11.49 and 8.36 kB).
- **Looked at in a browser:** the demo account (an owner, week 12) with fixture program cycles, a
  scripted model and the save answered by a fixture, at 390 px and 1280 px: setup (with the start
  choice), writing, preview, low variety (caution box, "More variety", and the stronger instruction
  in the request body), a copied week, both confirmations, failure with resume, the daily limit, Stop,
  discard, a refused save, the member note and the saved state. Every write and every `/api/llm` call
  was answered by the script (the final pass printed the counts: 0 real writes, 0 real model calls).
- **NOT verified.** Nothing has run against a real model: the prompts, the replies' shape and the
  quality of a program from OpenRouter's auto-router are untested, and a 4-week request in production
  was the failure that started this work (an empty reply at the token limit; the engine now asks for
  an outline and one week per request, unproven live). `create_program_cycle` has never been called
  on the production database (migration 045 is applied; the browser checks answered it with a
  fixture). No real phone. A group member's view: only the "Program complete" state with the role
  faked was looked at ("Your group leader chooses the next program.", no planning button); the
  builder's own member note is unreachable from any button and was not seen (the demo account is an
  owner). A real account with an existing program was not used. The start choice takes the day name from the device clock like the workout screen, while the
  week number can use the profile time zone; the two can differ near midnight.

**Block scores were unreadable and unwritable for every signed-in user (found and fixed
2026-11-28; migration 046 is applied to production).**
- **What was wrong.** Migration 043 created `workout_block_scores` with RLS and four per-user
  policies but no GRANT. A new table on this project gets no default privileges for `authenticated`
  (read-only check in production: `has_table_privilege` is false for SELECT and INSERT; only
  `service_role` holds privileges; the table has 3 rows, written through the MCP server). RLS only
  narrows a privilege, so Postgres answered 42501 / HTTP 403 to every browser statement before any
  policy ran. Affected: every signed-in user's block scores, read and write, since 043 was applied
  (score entry on AMRAP / For Time blocks, the "number to beat", and the program review's best
  scores). The MCP server (service role) was never affected.
- **The fix.** `migrations/046-block-scores-grants.sql`: `GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.workout_block_scores TO authenticated`, plus a `REVOKE` of anon access and of TRUNCATE,
  REFERENCES and TRIGGER so the end state does not depend on default privileges. Idempotent. 043 and
  its policies are untouched.
- **Applied to production on 2026-11-28**, with Matt's OK, through `supabase db query --linked -f`
  after the scratch proof passed again on the same file. Checked afterwards: `has_table_privilege`
  for `authenticated` is true for SELECT, INSERT, UPDATE and DELETE and false for TRUNCATE; `anon`
  is false for SELECT and INSERT; the 3 rows are unchanged (same checksum before and after); a
  signed-in read through the REST API as the demo account answers 200 (it was 403) and an
  anonymous one is refused. Not done: saving a score in the app as a real user.
- **Proof.** A throwaway local Postgres 17 cluster (the harness lives in the task's handoff folder,
  not in the repo): before 046 `authenticated` got 42501 on SELECT, INSERT, UPDATE and DELETE; after
  it the owner could read, insert (also the app's upsert), update and delete own rows, a second user
  saw none of them and changed 0 rows, another user's id and a foreign gym were refused by RLS, anon
  stayed refused, and a second run changed nothing. Stand-in fixtures, not a production baseline.
- **Guard.** `shared/__tests__/migration-grants.test.ts` reads `migrations/*.sql` and fails when a
  migration creates a `public` table, enables RLS and writes a policy not limited to `service_role`,
  but no migration from that one on grants anything on it to `authenticated`. It would have caught
  043 (a test case runs it against the file list without 046). Server-only tables and 14 older
  tables that rely on the old default grants are allow-listed by name, with reasons, in the test.
  Those older tables were checked read-only in production on 2026-11-28: `authenticated` has
  SELECT and INSERT on every one of them, so `workout_block_scores` was the only table affected.

**A finished program gets a finish line (2026-11-28, branch feat/phase3-finish-line, task
P3-REVIEW, commits on `feat/p3-review`; not merged).** Design: the "The program wrap-up and the
review" subsection of architecture.md.
- **Wrap-up.** `decideProgramWrapUp` (`src/lib/programWrapUp.js`) offers a "Program wrap-up" card in a
  program's final week once every planned day is done or skipped, or from Thursday, and a "Program
  complete" state when the last program has ended, nothing follows and this week has no workouts. A
  failed cycles read offers nothing. The "plan one more week" card no longer shows inside a program
  (`shouldPromptWeekEndReview`); it stays for people on no program.
- **Review.** A lazy "Program review" sheet (own chunk) from the card, the complete state and a
  "Review" button per started program in the overview. One bounded read,
  `db.getProgramReviewData`; a pure model, `buildProgramReview`: sessions and adherence, weeks, main
  lifts (best estimated 1RM, first to last week, from logged weight and reps), maxes updated, best
  scores, the weekday skipped most. A running program says "so far". Opening the review of a program
  whose final week has come marks it reviewed (owner only; a failed mark is only logged). "Plan your
  next program" opened the old generator at the time (now the next-program builder). Members see their own review and a note that
  their group leader chooses.
- Tests: 109 files, 1525 tests pass (also with `TZ=UTC`). `npm run lint`: 0 errors, 13 warnings;
  knip clean; both builds pass. Entry chunk 273.90 kB (82.85 gzip) before, 282.21 kB (85.05 gzip)
  after; the review sheet is its own 17.28 kB (6.05 gzip) chunk.
- Looked at in a browser: the demo account (an owner, in week 12) with fixture cycles, at 390 px and
  1280 px: the wrap-up card (full, and quiet after the review), the "Program complete" state, the
  overview's "Review" buttons, the review with real logged data, a running program, the error state
  and its retry, and a refused mark (fixture 403). Every mark PATCH was answered inside the harness;
  nothing was written.
- Known gaps:
  - **Not looked at:** a group member's view (the demo account cannot be one; covered by unit tests
    only), the sheet's loading state (too brief to capture), a real account with a reviewed program,
    and anything on a real phone. A lift or max with a long name was not tried at 390 px.
  - **`workout_block_scores` answers 403 ("permission denied", missing GRANT to `authenticated`) for
    the demo account in production** (seen as the review's scores read). Migration 043 has no GRANT,
    unlike 045. The review shows everything else and says the scores could not be loaded. Fixed in
    `046-block-scores-grants.sql`, applied 2026-11-28 (see the entry above). It broke the scored-block
    UI the same way (found from the repository code, not looked at in a browser).
  - An AMRAP movement is logged as one set holding its total reps, so a movement with 10 reps or
    fewer in total would be read as a set for the lift trend. Not handled.
  - The wrap-up uses the screen's device-zone `getTodayDayName()`, like the weekly prompt it replaces,
    not the profile time zone the week number uses; the two can differ near midnight for someone
    whose device is in another zone.
  - A max change's old value comes from the newest 200 earlier `user_maxes` rows; a lifter with more
    than that for other lifts could see "set at" for a lift that had an older max.

**A program you can see: program cycles (2026-11-28, branch feat/phase2-program-cycles, not yet
merged; builds on the Phase 1 branch below).** Design: [ADR-007](decisions/ADR-007-program-cycles.md)
and the "Program cycles, the strip and the overview sheet" section of architecture.md.
- **Program cycles.** A named run of program weeks per gym, so the app says "Week 2 of 4" instead
  of "Week 44". Table and atomic create function in `migrations/045-program-cycles.sql`; logic in
  `shared/program-cycle.ts`; the web label owner is `src/utils/programWeekLabel.js`. The running week
  number is gone from the workout screen, Progress, Settings, the profile area and the number to
  beat; it stays in text sent to an agent or to Chad and in coach notes.
- **Strip and overview.** `ProgramStrip` (week position, one segment per week, week and day
  controls) replaces the old bottom "This week" section and floating Today button, and a lazy
  "Your program" sheet lists every program. Settings and the profile area show the same program
  position, and the agent prompts in Settings now tell an agent to declare a program.
- **MCP.** 45 tools. New `set_program_cycle` (scope `write:program`); the context bundle and
  `get_program_overview` report the cycle position. `SKILL.md` has the rules.
- **Demo seed** (`scripts/demo-seed.mjs`) declares two program cycles for the seeded weeks. It needs
  migration 045 applied first and has not been run against a database since that change.
- Tests: 102 files, 1345 tests pass (also with `TZ=UTC`), with the Phase 1 branch merged in.
  `npm run lint`: 0 errors, 13 warnings; knip clean; both builds pass.
- Known gaps and follow-ups:
  - The Today pill's 44 px touch area (an invisible `::before` on the 32 px pill) was set from the
    CSS and not measured or tapped on a phone.
  - **Migration 045 was applied to production on 2026-11-28** (through
    `supabase db query --linked -f`, after the scratch proof passed again on the same file).
    Checked afterwards, read-only: 13 backfilled programs in 6 gyms, no overlaps, `workout_programs`
    unchanged (84 rows, same checksum before and after), RLS and grants as written, and the cycles
    read answers 200 for the demo account. Not exercised against the live database:
    `create_program_cycle` and `set_program_cycle` (nothing in production calls them until a
    program is created).
  - **The in-app generator returned an empty program for 4-week requests in production** (found
    2026-11-28: HTTP 200 with empty content after 8000 completion tokens). Replaced by the
    next-program builder (entry above), which writes an outline and then one week per request. Not
    verified against a real model.
  - **The content column has no max width on desktop**; the strip and cards stretch to the window.
  - **The browser cannot update an existing weekly program row directly** (no UPDATE policy on
    `workout_programs`). The new `create_program_cycle` function is the supported path for writing a
    whole program from the browser; the next-program builder uses it.
  - The migration 045 backfill only labels weeks written together (within ten minutes); an agent that
    writes one week at a time gets no cycle until it calls `set_program_cycle`. See ADR-007.
  - Not looked at in a browser signed in as a real account: the strip, sheet, Progress card, Settings
    and profile were checked against the demo account with fixture cycles only.

**Faster, honest writes (2026-11-28, branch perf/phase1-fast-honest-writes, not yet merged).**
Why: one iPhone account kept seeing `logSet returned null` with no way to tell why, and every set
tap refetched six reads. Design notes are in the "Offline queue" and "Error handling" sections of
architecture.md.
- **Measured** on the demo account against a local production build: a set tap went from 7
  requests (1 write and 6 reads) to 1. Page load is unchanged at 25 requests. The entry bundle
  grew 4.43 kB (1.86 kB gzip) against `main` at a242700.
- **Writes say why they failed.** `src/lib/writeErrors.js` classifies a failed write as `network`,
  `auth` or `db`. The logs repository (`logSet`, `markWorkoutComplete`, `unmarkWorkoutComplete`,
  `logMissedDay`, `clearMissedDay`) now throws a `RepositoryWriteError` with that kind instead of
  resolving `null`.
  - A network failure is queued even when the browser says it is online (a dropped connection or a
    phone that just woke up).
  - An auth failure gets one session refresh and one replay (every write is an upsert on a unique
    key or a delete by key, so the replay is safe). If that fails, the lifter is told to sign in
    again and the set rolls back. For writes already in the queue, the backoff timer stops (each
    attempt would only call the refresh again); a flush still runs when the tab becomes visible,
    the browser comes online, or the app reloads.
  - A database error rolls the UI back, toasts, and logs the real code to `error_logs`, for
    example `logSet failed: db 42501`.
- **The queue is safer.** It retries on a 5, 15, 30, then 60 second backoff while the browser is
  online and the tab is visible (a flaky connection queues writes without ever firing an `online`
  event). After a flush it removes only the entries it finished, matched by a write token, so a
  set tapped during the flush is not lost. A write for a key that is already queued joins the queue
  behind it, and a workout completion joins the queue behind anything pending, so an older queued
  write cannot replay later and undo a newer one. The banner says "Sign in again to sync." when
  the session is gone.
- **Fewer reads.** Overload recommendations load once per finished day, not once per set tap
  (`useOverloadRecommendations`). The generator context uses one history fetch
  (`getTrainingInsightsBundle`), the insight queries are bounded by week, and
  `getRecentWorkoutLogs` selects only the columns it needs and caps its rows. The MCP context
  bundle resolves the user's clock and primary gym once per build and shares them across its
  modules (`mcp/src/context-modules.ts`); the cache lives on the per-build deps object, never at
  module level.
- Tests: 95 files, 1152 tests pass on this branch. `npm run lint`: 0 errors, 13 warnings (9
  `react-hooks/exhaustive-deps`, 4 `react-refresh/only-export-components`).
- Known gaps and follow-ups:
  - The sign-in-again banner and the queue behavior were covered by unit tests and one measured set
    tap. They were not exercised in a browser with a dropped connection or an expired session.
  - The read functions in the logs repository still swallow errors and return empty values.
  - The cause of the historical `logSet returned null` failures on one iPhone account is not
    confirmed. The working theory is an expired session after the phone locks. The new error codes
    in `error_logs` will show it.

**Chad's weekly check-in on Temporal (2026-10-31, merged in PR #15; shelved 2026-11-02).**
Design: ADR-006, the "Chad weekly check-in" section of architecture.md, and the contract header in
`shared/checkin-contract.ts`. Built to learn Temporal hands-on.
- **Shelved.** `CHECKIN_SHELVED` in `shared/checkin-contract.ts` turns the feature off end to end:
  `/api/checkin` answers 503, the web app shows no switch or cards, and a waking workflow is told to
  stop. Chad's chat and its metering are unaffected. ADR-006 "Shelved" has what it does and how to
  bring it back. It never ran a real check-in.
- Server: `api/checkin.js`, `api/checkin-worker.js`, `api/_checkin-core.js`, `_checkin-agent.js`,
  `_checkin-db.js`, `_temporal.js`; shared `checkin-contract.ts` and `temporal-codec.ts`; kit
  `apply_program_days` (not an MCP tool; still 44). Worker: `worker/` (own package, README, tests
  with Temporal's time-skipping server and replay fixtures). Web: `ChadCheckinCard`,
  `ChadMissedDayCard`, `ChadCheckinSettings`, `useCheckin`, admin Chad tab.
- `migrations/044-chad-checkins.sql` was applied to production on 2026-10-31 (through
  `supabase db query --linked -f`; RLS, grants and `get_chad_usage` verified afterwards). Vercel needs
  `TEMPORAL_ADDRESS`, `TEMPORAL_NAMESPACE`, `TEMPORAL_API_KEY`, `CHECKIN_CODEC_KEY`,
  `CHECKIN_WORKER_SECRET`; without the Temporal pair `/api/checkin` answers 503 and the toggle stays
  hidden, so merging early is safe. The worker needs the same plus `SWOLTRACKER_API_URL`
  (`worker/.env`, gitignored). Rollout defaults to `admin` (`app_settings.chad_checkin_rollout`).
- Known gaps and follow-ups:
  - The worker runs on Matt's Mac only. While it is off, timers wait and Updates (Apply) answer 503;
    it catches up when it starts. Hosting it (Railway or Fly) is the next step.
  - No codec server, so encrypted payloads are unreadable in the Temporal Cloud UI.
  - Group members (leader's program) are not eligible.
  - `apply_program_days` reads then writes the week with no version check, like
    `update_program_day`; a web edit to another day in between can be lost.
  - Two overlapping `draft` retries on a `drafting` row could pay for the model twice (the write
    stays consistent).
  - The `reloadProgram` error log row no longer carries the original error (console only).
  - Not yet run end to end against real Supabase, push and a model; not yet viewed signed in.
  - Matt's Temporal Cloud namespace `swoltracker-chad` may still hold one idle `coach-<userId>`
    workflow started by the settings switch before shelving. It does nothing without a worker.

**Chad, the in-app coach (2026-10-29, merged in PR #14 on 2026-10-30).**
Design: ADR-005 and the Chad section of architecture.md. A same-day POC to learn the OpenAI
Agents SDK. Live in production; the model is set to `deepseek/deepseek-v4.1-flash-1017` in the
admin panel.
- `api/chad.js`, `api/_chad-agent.js`, `api/_chad-core.js`; kit functions `get_program_day` and
  `update_program_day` (not MCP tools; still 44); web `src/components/Chad/*`, `useChadChat`,
  `src/lib/chad.js`; admin field for `chad_model`.
- `OPENROUTER_API_KEY` is set in Vercel Production. Without it `/api/chad` answers 503. Preview
  deployments have no `SUPABASE_SERVICE_ROLE_KEY`, so test on production.
- Known gaps and follow-ups:
  - For group members, `get_todays_workout`, `get_weekly_workout` and the context bundle read the
    member's own gym, not the leader's program (pre-existing MCP behavior), so Chad sees the wrong
    program for members. Edits are correctly refused.
  - An edit revalidates the whole week with `WeekProgramSchema`. Weeks saved by the web generator
    (no schema check) can fail on a day Chad did not touch, and unknown keys on the other days are
    stripped.
  - Read, merge, upsert has no concurrency guard; two edits to the same week can lose one.
  - No warning when the edited day already has logged sets.
  - Chat history is per tab (`sessionStorage`); a `chad_messages` table is the next step.
  - The paused run state is not signed (HMAC is a follow-up). No streaming yet.
  - The red-flag guardrail is a keyword check with a short negation window; it will miss some
    phrasings and flag some harmless ones.
  - Rate limits fail open when `check_rate_limit` errors (same as `/api/llm`).
  - `/api/llm` reads provider keys from env, but the admin panel saves keys to `app_settings`, and
    Vercel has no LLM keys; in-app generation may be failing in production.

**Coach's notes and scored blocks (2026-10-17, branch feat/coach-notes-blocks, not yet merged).**
Plan: `docs/plans/2026-10-17-coach-notes-and-blocks.md`. Why: Week 38 Saturday's Forge AMRAP showed
four movements and no time cap or scoring, and the AMRAP logged as four sets with no reps.
- Program days may carry `coach_notes` (≤ 1500) and `blocks` (`amrap` / `for_time`, `time_cap_min`,
  `exercise_indexes`, optional `rounds`, `benchmark`, `notes`). Exercise `note` max is 500 (the agent
  used `notes`, which Zod stripped). `ExerciseSchema` now keeps `weight_lbs` (it was stripped on save).
- `shared/workout-blocks.ts` owns block parsing, day sections, AMRAP rep totals, score format,
  compare and best previous.
- `migrations/043-workout-block-scores.sql` is written, NOT applied. Re-runnable. Opus ran it twice
  on a scratch Postgres 17: RLS and CHECKs behave (see its header). Apply before merging the code.
- MCP: 44 tools. New `log_block_score` (`write:logs`) writes the score row and the set-0 log per
  block movement. `get_todays_workout` returns `coach_notes` and `blocks[]` with `score` and
  `best_previous`. `get_weekly_workout` and the history summary include blocks.
- Web: `CoachNotesCard`, `WorkoutBlockCard` (cap badge, timestamp-based countdown timer, score entry,
  number to beat, new best), `ClampedNote` (Show more on exercise notes), `useBlockScores`,
  `db.blockScores` repository. `logSet` accepts `completed: true` so a score re-save never un-logs.
- Tests 359 → 471. Lint 0 errors / 17 warnings, both builds, knip clean. The UI has not been
  viewed in a browser yet; there are no render tests (no DOM in vitest).
- After merge: backfill Week 38 Saturday (coach_notes + `forge` block, score 5 rounds + 10 reps),
  and update the Joi skill and morning brief to read `coach_notes` and blocks.
- Correction (2026-11-28): `043` is applied to production. The table `workout_block_scores` exists
  (checked read-only against the live database).

**Aleesha feedback (2026-10-09, branch feat/aleesha-feedback, not yet merged).**
Not on `main` yet.
- `shared/set-outcome.ts` is the one owner for set outcomes (`hit`, `missed`, `done_unmeasured`,
  `not_logged`). Timed or unmeasured sets (`actual_reps` null, or a time prescription such as
  `20s`) are no longer missed reps in MCP overload, training history, the context bundle deload,
  web insights, and the AI generator modal (since replaced by the next-program builder).
- Time zone: `shared/week-math.ts` adds `DEFAULT_TIME_ZONE` (`America/Denver`), `todayInZone`,
  `isValidTimeZone`, `formatCalendarDate`, and optional `{ now, timeZone }` on
  `calculateCurrentWeek` and `getTodayDayName`. MCP uses `resolveUserClock` in
  `mcp/src/user-clock.ts` (profile time zone, otherwise Denver) for every day and week decision
  instead of the UTC server clock. `get_streak` no longer always counts from week 1. Web
  `ProgramContext` uses `profile.timezone` when it is valid. The reminder cron uses the user's
  zone for the week too.
- MCP responses: `get_todays_workout`, `get_weekly_workout`, `get_program_overview`,
  `get_workout_logs` and the context bundle `current_program` add `week_number`, `week_start`,
  `week_end`, `today` and `time_zone`. The text shows, for example, `Week 19 (Mon Oct 5 – Sun Oct 11)`.
  The context bundle also adds `gym_id` and `gym_name`. `list_gyms` marks one gym `primary: true`
  and says to use that gym for everything. `SKILL.md` already has the matching rules.
- `migrations/042-authoritative-week.sql` is written and not applied. It makes `get_current_week`
  Monday-aligned and time-zone-aware, adds trigger `profiles_start_date_write_once` (raises
  `23514` once history exists; SQL escape hatch `SET LOCAL swoltracker.allow_redate = 'on'`), and
  adds service-role-only `admin_set_program_start_date`, which `scripts/demo-seed.mjs` uses to
  re-date the demo user. Demo seed re-dating fails until 042 is applied. Before applying, diff
  the live `get_current_week` against the rollback body in that file (read 2026-10-09). If the
  live function differs, the rollback is stale.
- Correction (2026-11-28): `042` is applied to production. The trigger `profiles_start_date_write_once`
  exists (checked read-only against the live database).

**As of 2026-09-30.** The app is live at https://swol-tracker.vercel.app and deploys from `main`
on every push. The Test and Knip workflows passed on the last `main` push (after merged PRs #3 to
#7: Knip added and dead code removed, a lint fix, a Vite chunking cleanup, and a fix for the web
app showing one program week ahead west of UTC, with a Denver-time regression test). Locally, `npm test`
runs 359 tests in 59 files and `npm run lint` reports 0 errors and 17 warnings (2026-10-09, branch
`feat/aleesha-feedback`, not yet merged; 316 tests in 54 files on 2026-09-30).

**Phase 0.3 hotfix (2026-10-01, on `fix/phase0-db-hardening`, uncommitted at the time of writing).**
Done while Snappy Coach is built, so the old app cannot undo a data repair:
- The `shift_program` MCP tool is removed; the server now has 43 tools in three categories.
- `profiles.program_start_date` is write-once in app code. MCP `update_profile` rejects it with a
  clear message (declared in the tool schema as always-invalid, because the SDK strips unknown
  keys), MCP `complete_onboarding` keeps an existing date, and the web Profile screen shows it
  read-only. `scripts/demo-seed.mjs` is the one sanctioned re-dating path (demo user only).
- Every "first gym" lookup is ordered by `joined_at, gym_id`. Onboarding reuses an existing gym
  (preferring one the user owns) instead of creating a duplicate personal gym.
- `migrations/040-start-date-write-once.sql` (the `complete_onboarding` RPC keeps an existing
  start date, and two functions pick a gym deterministically) was applied to production on
  2026-10-01 after PR #9 deployed. `migrations/039` was applied by hand earlier the same day.
- `migrations/041-one-gym-per-creator.sql` (unique index `gyms_one_per_creator` on `gyms(created_by)`, and
  `create_user_gym` made idempotent so a repeat or racing call returns the existing gym) was tested on a scratch
  Postgres (including 160 concurrent calls) and applied to production on 2026-10-01; a repeat call
  as the demo user returned the existing gym and created nothing.
- A database-level guard for the start date is addressed by `migrations/042-authoritative-week.sql`
  once applied (trigger `profiles_start_date_write_once`). Until then, RLS still lets a signed-in
  user update their own `program_start_date` directly.
- Correction (2026-11-28): `042` is applied, so that guard is live in production (trigger
  `profiles_start_date_write_once`).

The code is feature-complete for its current scope and is resting while a refactor is planned as a
separate project. This docs pass (README, AGENTS.md, architecture, ADRs, this file, screenshots)
was written on the branch `docs/readme-and-agents` and changes no app code.

## What is live

- Sign in with Google (Supabase Auth). Onboarding is agent-first (connect an MCP agent, which
  interviews the user), with "No agent? Set up manually" as the fallback.
- A Today-first workout screen: set logging with actual weight and reps, one session rest timer
  (vibrate and beep at zero), partial completion, skip-a-day with a reason, a week and day picker,
  estimated-1RM PR moments with a one-tap "save as new max", and a squad strip for group members.
- Maxes with history, a percent-of-max quick reference, and strength levels. Progress with totals,
  strength levels and per-lift estimated-1RM trends.
- In-app AI generation (first program, weekly programs, exercise swaps) through `/api/llm`, and a
  week-end review card that pre-fills the next week's generation from skips, notes and overload.
- Coach Board with Realtime updates, weekly reviews and program updates from the user's agent,
  post-workout notes, and an agent activity log in Settings.
- The MCP server: 45 tools, four scopes, `SKILL.md`, a context bundle endpoint and a public OpenAPI
  document. See the README section "Bring your own AI agent".
- Offline set logging through a write queue, an installable PWA, and opt-in push reminders sent by a
  daily cron.
- Buddies and workout groups (leader shares a program, members follow it).
- An admin panel: usage stats, LLM provider selection, prompt templates, error logs.
- Env-gated Sentry on web and functions (inert until a DSN is set).

Migrations `001` to `053` are in `migrations/`. They are applied to production by hand, and the
Supabase CLI history is incomplete, so check the live database rather than assuming a given
migration is applied. `042` to `044` are applied (checked read-only against the live database on
2026-11-28: the trigger `profiles_start_date_write_once` and the tables `workout_block_scores` and
`chad_checkins` exist). `045-program-cycles.sql` and `046-block-scores-grants.sql` were applied on
2026-11-28.

## Demo account

A demo user exists for screenshots: email `demo@example.com`, password stored in the macOS keychain
item `swoltracker-demo` (read it with `security find-generic-password -s swoltracker-demo -w`; it is
never written in this repo). It holds fake data only. `npm run demo:seed` and `npm run screenshots`
use it (see the README). Do not put real people's data in it.

## How work is done here

- Branch, open a pull request, merge when Test and Knip are green. `main` goes straight to
  production.
- The rules are in [AGENTS.md](../AGENTS.md); the layout is in [architecture.md](architecture.md).
- Older plan docs stay as history and are partly stale: `docs/WEB-ARCHITECTURE-AND-GAME-PLAN.md`
  (the July to September 2026 review, slice log and changelog; the most useful one) and the notes in
  `docs/plans/`. The old root plans were removed on 2026-12-17 (see the entry at the top).

## Running it locally

Node 20 or later (CI uses 20).

```sh
npm install
cd mcp && npm install && npm run build && cd ..   # api/ imports mcp/dist
# create .env.local with the variables in the README env table
npm run dev
```

The app talks to a hosted Supabase project named in `.env.local`; there is no local Supabase setup
in the repo. Google sign-in redirects back to the page origin, so the local origin
(`http://localhost:5173`) must be in that project's redirect URL allow list. `npm run dev` serves
only the web app, so anything that calls `/api/*` (AI generation, push) needs a Vercel preview
deploy; there is no documented local setup for the functions. Never point local work at production
data you care about, and never paste a key into a tracked file.

## Operations

- **Deploy.** Push to `main`; the GitHub integration builds on Vercel (project `swol-tracker`).
  The build command also runs the tests.
- **Server env vars** are set in Vercel: the four LLM provider keys (at least one),
  `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_URL` (falls back to `VITE_SUPABASE_URL`),
  `VAPID_PRIVATE_KEY`, `CRON_SECRET`, optional `SENTRY_DSN`, `VITE_SENTRY_DSN` and
  `ALLOWED_ORIGINS`. `VITE_*` values are read at build time, so changing one needs a rebuild.
- **Cron.** `vercel.json` schedules `/api/cron/reminders` daily at 22:00 UTC.
- **Adding a function under `api/mcp*`** that builds the app: add `includeFiles: "SKILL.md"` for it
  in `vercel.json` (see AGENTS.md).
- **Changing the SDK:** edit `~/Work/bot-native-sdk`, rebuild, copy the new `dist/` into
  `vendor/bot-native-sdk/`.
- **Changing tools:** edit `mcp/src/tools/*` and `mcp/src/sdk-adapter.ts`, update `SKILL.md`, run
  `cd mcp && npm run build` and `npm test`.

## Known gaps, for the planned refactor

Everything here was checked against the code on 2026-09-30, except the reminder time zone line
below (updated 2026-10-09). None of it is broken in production; it is where the code falls short
of AGENTS.md.

**Structure**

- The web app is JavaScript. Program, log-key and max shapes are untyped, while `shared/` and `mcp/`
  are TypeScript. The plan is typed domain modules, not a rewrite of the UI.
- Large files that mix concerns: `src/components/AuthenticatedShell.jsx` (453 lines, about 23
  `useState` calls, estimated-PR detection and confetti inside `handleLogSet`, plus social and
  profile state), `src/hooks/useWorkoutLogger.js` (520 lines), `src/components/Modals/SettingsModal.jsx`
  (640 lines, API-key management, audit log and prompt text), and `src/screens/WorkoutScreen.jsx`
  (409 lines, fetches overload data in an effect and builds the week-end summary).
- Props are passed down in large bundles instead of screens reading the contexts directly.
- `shared/` is re-exported through thin shims (`mcp/src/week-calc.ts`,
  `mcp/src/exercise-normalizer.ts`, `src/utils/date.js`, `src/utils/e1rm.js`). They work, but the
  names differ from the originals, so the indirection is easy to trip over.
- `mcp/src/register-tools.ts` registers the same 45 tools a second time for the local stdio server,
  without scopes. The production path is `sdk-adapter.ts` only.

**Data access and validation**

- Three callers use the raw Supabase client instead of a repository: API-key listing, creation and
  revoke in `SettingsModal.jsx`, key creation in `useAgentOnboarding.js`, and the Realtime channels
  in `useAgentChat.js` and `useAgentOnboarding.js`. The client is also passed down as a `supabase`
  prop.
- Most repository reads log to the console and return `[]`, `null` or `false` on error, so callers
  cannot tell "empty" from "failed". The log write paths now throw classified errors, and the
  program cycles read returns `null` for a failed load (as `blockScores` does), but the read
  functions in the logs repository still swallow errors.
- Zod is used for forms and MCP tool inputs, but not everywhere: `api/llm.js` and `api/push.js`
  validate by hand, AI responses are parsed with `JSON.parse` and no schema
  (`useExerciseSwap.js`, `useOnboardingActions.js`; the next-program builder validates its model
  replies with Zod), and environment variables
  are not validated. Web writes do not share the MCP schemas; that is blocked while `mcp/` is on
  Zod 3 and the web app is on Zod 4 (the vendored SDK pins Zod 3).
- `isGymWriter` in `mcp/src/tools/queries.ts` accepts the role `leader`, but the `gym_members.role`
  check only allows `owner`, `admin` and `member`. Today the writer role is effectively `owner`.
- MCP inputs looser than the database: `complete_onboarding` accepts any string for
  `workout_location`, but `profiles` only allows `home` or `gym`, so a bad value surfaces as a raw
  check-constraint error. `mcp/src/types.ts` declares an exercise's `muscleGroups` as `string[]`,
  while the program validator in `mcp/src/tools/actions.ts` requires a string. Both found while
  seeding the demo account on 2026-09-30.

**UI polish (seen in the screenshots)**

- Desktop layouts stretch to the full window width; there is no max-width container.
- On the 1RM screen at phone width, long lift names run into the weight ("Barbell Bench Press185").
- The header's settings and profile buttons are icon-only with no `aria-label` (the Coach Board
  button has one).

**Lint and dependencies**

- `npm run lint` has 13 warnings (2026-11-28): 9 `react-hooks/exhaustive-deps` and 4
  `react-refresh/only-export-components`. Several react-hooks v7 compiler rules are switched off in
  `eslint.config.js` because they were too noisy. There is no boundary lint rule for the layers.
- The two packages use different Zod majors and have separate lockfiles (`package-lock.json`,
  `mcp/package-lock.json`).

**Behavior and config**

- The browser LLM client aborts at 65 seconds (`src/lib/llm.js`, comment says 60), while the proxy
  allows 270 seconds. Long multi-week generations can time out on the client first.
- The admin API-settings screen still saves provider keys into `app_settings`, but the proxy reads
  environment variables only, so those fields have no effect.
- Reminders compute today and the program week in the user's time zone, or `America/Denver` when
  the profile zone is missing or invalid. They still run once a day, and the push preference
  switches exist in the API and database but have no UI. The VAPID public key is duplicated in
  `src/lib/push.js` and `api/_push.js`.
- The `api/` functions import compiled output from `mcp/dist/`, so a fresh clone needs
  `cd mcp && npm run build` before they can run (the Vercel build does this first).

**Stray files**

- No loose files are left. The 2026-12-17 cleanup removed the stale `supabase/migrations/` subset, `migrations/archive/`
  and the loose `migrations/update-workout-prompt.sql`.
- `SKILL.md` sits in the root on purpose and must stay where it is unless `vercel.json` and the skill
  loader change with it.

**Paused**

- Nothing is paused in the repository now. The Expo iOS app (`mobile/`) was removed on 2026-12-17;
  see [ADR-004](decisions/ADR-004-web-first-ios-paused.md).
