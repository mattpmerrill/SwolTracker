# Architecture

SwolTracker is one repo with four deployable or shared pieces, all backed by one Supabase project
(Postgres, Auth, RLS, Realtime). Vercel builds and serves the web app and the serverless functions
from `main`. This file describes how the code is wired today, not how it should be. Where the code
falls short of the rules in [AGENTS.md](../AGENTS.md), [status.md](status.md) lists the gap.

## The parts

| Part | Path | What it is |
| ---- | ---- | ---------- |
| Web app | `src/` | React 18 + Vite single-page app in JavaScript, Tailwind v4, installable as a PWA (`public/sw.js`, `public/manifest.webmanifest`). Talks to Supabase with the public anon key and the signed-in user's JWT, so RLS applies. |
| Functions | `api/` | Vercel serverless functions in JavaScript: the LLM proxy (`llm.js`), the in-app coach (`chad.js`), Chad's weekly check-in (`checkin.js` for the browser; its operations are the helper `_checkin-ops.js`), the MCP endpoint and its siblings (`mcp.js`, `mcp/context.js`, `mcp/skill.js`, `mcp/openapi.js`), web push (`push.js`) and the reminder cron (`cron/reminders.js`). Files starting with `_` are shared helpers, not routes. |
| MCP package | `mcp/` | TypeScript package with the agent tool kit: 45 tools in `mcp/src/tools/*`, wrapped as SDK tools in `mcp/src/sdk-adapter.ts`, plus context modules. Compiled to `mcp/dist/`, which the functions import. |
| Shared core | `shared/` | Pure TypeScript with no I/O: week math, exercise aliases and name normalizer, estimated 1RM, set outcomes, workout blocks (AMRAP / For Time sections and scores), program cycles (`program-cycle.ts`: "Week 2 of 4" math). Imported by the web app (through `src/utils/*` re-exports) and by `mcp/` (through thin re-export shims). `mcp`'s `tsc` compiles it to `mcp/dist/shared/`. |
| Vendored SDK | `vendor/bot-native-sdk/` | Built `dist/` of `@bot-native/sdk`, committed on purpose. It owns MCP protocol dispatch, scope checks, the skill loader, the OpenAPI export and the context-bundle builder. |
| Database | `migrations/` | Numbered SQL files, `001` to `054`. This folder is the source of truth for schema intent, but it starts after the base objects, which were created by hand in 2026-01 and are no longer in the repository: the core tables and views (profiles, gyms, members, equipment, exercises, programs, logs, maxes) are in `git show 78cac35:swoltracker-schema.sql`, `prompt_templates` in `onboarding-schema.sql` and `buddy_requests` in `buddy-system-schema.sql` at the same commit ([status.md](status.md) lists each object). `supabase/` holds `config.toml` for the Supabase CLI link and a `.gitignore`; there is no `supabase/migrations/`, so do not `supabase db push`. |

The old Expo iOS app (`mobile/`) was removed on 2026-12-17; an archived copy lives in the `swoltracker-ios` repository. See [ADR-004](decisions/ADR-004-web-first-ios-paused.md).

## Web code layers

Dependencies point down. Nothing enforces this yet (there is no boundary lint rule); it is how
the code is arranged and how new code should be placed.

```
  App.jsx -> swoltracker.jsx (auth and onboarding gate) -> AuthenticatedShell -> ScreenRouter
                                         |
        screens/  components/            |   presentational: props in, markup out
            \         /                  |
             hooks/   contexts/          |   feature state and actions, optimistic writes
                  \   /
        lib/ (supabase.js db facade, repositories/*, offlineQueue, errorService, llm, push)
                    |
                 Supabase (RLS)

  utils/ and shared/   pure helpers, importable from any layer above
```

- **`src/lib/supabase.js`** builds the Supabase client and composes every repository into one
  `db` object. Callers do `db.getUserMaxes(userId)` and never write a query.
- **Repositories** (`src/lib/repositories/*`) are factories that take the client and return
  functions. Each owns a slice of tables or RPCs:

  | Repository | Owns |
  | ---------- | ---- |
  | `profiles` | profile reads and writes, onboarding fields |
  | `programs` | weekly programs (save, load, all weeks for a gym) |
  | `programCycles` | program cycles (`program_cycles`): `getProgramCycles(gymId)` answers `[]` for no rows and `null` for a failed read, `createProgramCycle` (the `create_program_cycle` RPC) and `markProgramCycleReviewed` throw a `RepositoryWriteError` |
  | `maxes` | 1RM records and overload recommendations |
  | `logs` | set logs, completions, missed days, training history; its writes throw a classified `RepositoryWriteError` |
  | `insights` + `insightsBuilders` | progress insights and summaries |
  | `gyms` | gym and group membership, equipment |
  | `social` | buddies, buddy requests, groups, user search |
  | `agent-chat` | Coach Board messages, read status, latest coach note, tool-call audit, `hasAgentKey` |
  | `sessionNotes` | post-workout and week session notes |
  | `blockScores` | AMRAP / For Time block scores (`workout_block_scores`), this week and earlier benchmark scores |
  | `adminAuth`, `appSettings`, `prompts`, `errors` | admin gate, app settings, prompt templates, error log |
  | `onboarding` | onboarding state |

- **Contexts** (`src/contexts/`) hold domain state. `SessionContext` is the auth session.
  `ProgramContext` is gym, equipment, program, start date, the week and day cursor and the program
  cycles: `programCycles`, `programCyclesLoaded` (false after a failed read, so an empty list means
  "unknown" and not "no program"), `applyProgramCycles(rows)` (the one way to set both together; a
  `null` argument is a failed read), and `cyclePosition` and `viewedCyclePosition` (the
  `resolveCyclePosition` result for the actual current week and for the viewed week).
  `WorkoutLogContext` is set logs, completions and missed days. `ProgramProvider` and
  `WorkoutLogProvider` mount only after the bootstrap bundle has loaded, so consumers always see
  hydrated data. Some shell state (social, maxes editing, modals) still lives in
  `AuthenticatedShell.jsx`.
- **Hooks** (`src/hooks/`) own feature behavior: `useAppBootstrap` (initial load), `useSession`,
  `useAppNavigation`, `useWorkoutLogger` (set logging, completion, missed days, through the write lanes),
  `useProgramBuilder` (the next-program builder; its launcher, `useProgramBuilderLauncher`, is the only
  part in the entry chunk) and `useExerciseSwap` (LLM flows), `useMaxesActions`, `useProfileActions`,
  `useBuddyActions`, `useAgentChat` (Coach Board), `useAgentOnboarding`, `useSimpleOnboarding`,
  `useOnboardingActions`, `useOfflineSync`, `useOverloadRecommendations` (loads once per
  finished day, not per set tap) and `useAdmin`.
- **Routing** uses `react-router-dom`. Tabs are `/workout`, `/maxes`, `/progress`, `/buddies`.
  Overlays are `/settings` and `/admin`. `/onboarding` is the gate. Paths live in
  `src/lib/routes.js` and `useAppNavigation` maps URL to tab. The week and day cursor and the
  Coach Board panel are React state, not URLs. The PWA `start_url` is `/workout`.
- **Styling** is Tailwind utility classes on the tokens in `src/index.css` (`@theme`): an iron ground,
  chalk text, in Archivo, and three signals: ember for work, green for done, blue for Chad. [ADR-009](decisions/ADR-009-design-system.md) is the
  reference. `src/index.css` also holds the safe-area helpers for iPhone standalone mode.

The admin panel (`/admin`, gated by the `is_admin` RPC) has four tabs: dashboard stats, API and
provider settings, prompt-template editor and error logs. Icons come from `lucide-react`. An
estimated PR is announced by a banner (`EstimatedPrBanner`).

### The workout screen: weights and empty states

Pure rules, with tests, keep the components thin:

- `src/utils/setWeight.js` decides each set row's weight column. `resolvePrescribedWeight` is the
  percentage of the recorded max when there is one, else the program's own `weight_lbs`, else (no
  percentages) the recorded max. `setWeightFieldState` returns `weight` (a number to tap), `blank`
  (reads "Add weight", tappable, logs `actual_weight`) or `none` (a bodyweight row that shows a hint
  and a quiet "+ weight" button, `canAddWeight`, that opens the same weight editor).
  A percentage row with no max also offers "+ Add Max", which opens the add-lift modal in place
  (`useMaxesActions.openQuickAddMax` no longer switches tabs). `isBodyweightMovement` leans toward
  showing a field: a movement is bodyweight only by name or by a note that says so, never by history
  (a tap on a blank row logs a set with no weight, and that must not remove the field next time). A load
  word anywhere in the name, a "(...)" aside included (belt, cable, rope, machine, band, weighted,
  dumbbell, vest, assisted, "25 lb" ...) means loaded, and otherwise the name has to end with the bodyweight movement, so "Ring Dips" has no field but
  "Plank Row", "Cable Crunch" and "Pull-Ups (25 lb)" do. The name rule only chooses the default look of a
  row; it never decides whether a weight can be recorded, so every row, bodyweight ones included, can take
  a weight (once entered it is a normal weight row, cascades to later sets and logs `actual_weight`). `logSet` stores `actual_weight ?? prescribed_weight`, so a typed 0
  stays 0; a logged blank row reads "No weight" and can be unticked, filled in and ticked again. `mergeNewMaxes` lets a max recorded mid-session in without
  re-prescribing sets that are not done.
- A set press goes through `isStrayLogTap` (`src/utils/sessionView.js`): for a moment after a log it
  drops a second press on the same set, or on the same spot where another set now is (and, from the
  keyboard, any press after the open card changed). "Finish workout" drops the same-spot press too, never
  a keyboard one. The entries below the session (Chad, the Coach Board and the cards around them) write no
  training data, so they drop only a real double tap (`isStrayEntryTap`): the same spot within 500 ms,
  with no scroll and no pointer elsewhere in between. A press while a weight or reps editor is open, on a set or on another editor, saves the
  typed value first (`SetRow`); an editor closed without a new value writes nothing (`editorSave`).
- `dayStatus` (same file) compares calendar dates on the lifter's program clock, so a day before
  `program_start_date`, today and the future are never shown as not logged.
- `src/utils/workoutEmptyState.js` decides the body of the screen. A day missing from a saved week is a
  rest day (generated weeks list only training days). `noWorkoutView` gives an owner with no program in
  any week first-program wording and one button into the whole-program builder (the shell's
  plan-a-program handler), an owner with other weeks a one-week "Plan this week", and a group member
  the leader wording. "Back to Current Week" shows only off the current week.
- `logSet` with no gym loaded rolls the tick back and reports through `reportWriteFailure` (nothing can
  be queued without a gym).
- `PwaInstallHint` (`src/utils/pwaHint.js`) waits for the first completed workout.

## Request flow: browser user

```
Google sign-in (Supabase Auth) -> SessionContext
  -> useAppBootstrap: wave 1 (profile, buddies, maxes, gyms, unread coach notes, agent key)
                      wave 2 (equipment, programs, last 8 weeks of set logs, completions, missed days,
                              program cycles for the program's gym)
  -> ProgramProvider / WorkoutLogProvider hydrate from the bundle
user action (tap a set) -> an operation joins the day's write lane; the screen shows it at once
  -> db.logSet -> repository -> supabase-js (anon key + user JWT) -> Postgres, RLS decides
  -> db.logSet throws a RepositoryWriteError on failure (kind: network, auth or db)
  -> network or auth: the operation waits in the lane and is sent again (see "Offline queue")
  -> db: it leaves the lane, so the screen goes back; reportWriteFailure (error_logs row + toast)
```

Bootstrap loads set logs for the most recent 8 calendar weeks only. Completions and missed days
load in full because the rows are small and Progress totals need them. Moving the week cursor
outside the loaded window fetches that range on demand (`WorkoutLogContext`, `src/lib/bootstrapLogs.js`).
Screens and modals are lazy-loaded on first open, and `vite.config.js` splits React and
Supabase/Zod into stable vendor chunks. Each lazy part is made with `lazyWithBoundary`, which owns its
loading and failure states, so call sites add no `Suspense`. Lazy imports get no
`<link rel="modulepreload">`: WebKit keeps a failed one failed until the tab is closed. The service
worker saves a visited page only once the built files it names are cached.

A missing file under `/assets/`, `/motion/`, `/icons/` or `/licenses/` is not rewritten to the app page
(`vercel.json`), so it answers 404. If the entry script or style sheet does not load, the inline
script in `index.html` reloads once (remembered in `sessionStorage`; without it, or offline, it does
not reload) and otherwise shows a short message with a reload button. `src/test/deploy.test.js` pins both.

Offline, the worker answers a navigation with a saved app page whose built scripts and style sheet are
all in its cache: `/index.html` first (the newest), else an older copy that can still start, else a
short offline message. It keeps that one page for every route, never saves a page that runs no built
script, and on activation removes the per-route copies older workers left
(`src/components/Exercise/__tests__/serviceWorker.test.js`).

A part loaded on first use has a new name in every build. When the worker saves a new app page (on
install, or on a visit after a deploy that left `sw.js` unchanged) it also saves the new file of each
part this device had saved, matched by name without the hash, and what that file imports. It is best
effort and fetches no part the device never used.

**Old windows.** When a release raises the storage format (`src/lib/storageFormat.js`, repeated in
`sw.js`), the new worker asks each open window for its format and reloads, once, those that are behind
or silent. Until then it sends their database writes itself, so the reload does not cancel them. Raise
the number only when an old tab beside a new one could lose or reorder a write. Limits are in ADR-011.

## Request flow: external AI agent over MCP

```
agent (Claude Desktop, Hermes, OpenClaw, any MCP client)
  POST /api/mcp   Authorization: Bearer swol_<key>
    -> api/mcp.js
       1. authenticateMcpRequest: SHA-256 the key, look up api_keys (key_hash), reject missing
          or revoked keys, read the key's scopes, stamp last_used_at
       2. overall limit: 500 requests per hour per user (check_rate_limit RPC). If the limiter
          itself errors, the request is allowed and the failure is logged (operation name and
          error code only, no user data): availability beats counting for tools that cost nothing
       3. tools/call only: a name that is not one of the 45 tools is answered here with a typed
          not_found error and up to 3 closest real tool names (did_you_mean; a table of names
          agents really guessed, then token overlap); nothing runs. A JSON-RPC batch body (an
          array) skips this short circuit and gets the SDK's plain not-found error; the official
          client sends single objects. Otherwise per-tool limit, then
          per-category limit (query and meta 500/h,
          action and edit 100/h; save_workout_program and generate_workout_program 20/h,
          rebuild_week_for_constraints 10/h, bulk_log_workout 30/h, send_coach_message 50/h,
          complete_onboarding 5/h, update_profile 60/h)
       4. buildApp(serviceRoleClient, { callLlm }) from mcp/dist/mcp/src/sdk-adapter.js; the MCP
          server is created with SERVER_INSTRUCTIONS (the first-contact rule, sent in the
          initialize reply)
       5. SDK executeToolWithGuards: the tool's required scopes must all be on the key
          (a missing scope returns a forbidden error; no scopes means deny)
       6. the tool runs with the authenticated user id bound into its closures
       7. finally: a tool_call_audit row (tool name, SHA-256 of the args, ok, error text)
    -> Supabase, service role, every query filtered by that user id
```

The endpoint is stateless: each request builds a fresh MCP server and transport. Because the
service role bypasses RLS, **the tools are the authorization layer**. Every tool takes the user id
from the key, never from its arguments, and gym writes go through `resolveGymId` (membership
check) or `resolveWritableGymId` (membership plus an `owner` or `leader` role in
`gym_members`, so a group member cannot overwrite the shared program). Tests in `mcp/src/__tests__` pin this (`idor-guards`,
`scope-enforcement`, contract tests per tool family).

Scopes are `read`, `write:logs`, `write:program` and `coach`, declared per tool in
`sdk-adapter.ts`. Of the 45 tools, 24 need `read`, 13 need `write:logs`, 5 need `write:program`,
1 needs `coach` (`send_coach_message`), and 2 meta tools (`normalize_exercise_name`,
`list_canonical_exercises`) need none. Keys are created by the `create_api_key` RPC: the raw key
is shown once, only its hash is stored, a user can hold at most 5 active keys, and new keys carry
all four scopes unless the caller asks for fewer.

Sibling endpoints:

| Endpoint | Auth | Purpose |
| -------- | ---- | ------- |
| `POST /api/mcp` | bearer `swol_` key | The MCP server (Streamable HTTP). |
| `GET/POST /api/mcp/context` | bearer key with `read` | One-call context bundle, 2000-token budget, seven priority-ranked modules (`current_program`, `recent_logs`, `maxes`, `streak`, `unread_coach_notes`, `gym_equipment`, `upcoming_deload`; `current_program` also carries the program cycle position). The modules load in parallel; the user's clock and primary gym are resolved once per build and shared (cached on the per-build deps object, never across requests). |
| `GET /api/mcp/skill` | none | `SKILL.md` as markdown, or JSON with parsed frontmatter when `Accept: application/json`. |
| `GET /api/mcp/openapi` | none | OpenAPI 3.1 document generated from the registered tools' Zod schemas and scopes. The tool shapes are not sensitive; calls still need a key. |

`SKILL.md` is the contract an agent reads first. The SDK loads it when `buildApp()` runs, which
is why every function that builds the app must bundle it (see "Operational rules" below).

Events (`workout.completed`, `workout.missed`, `workout.reminder`, `max.updated`,
`milestone.hit`, `program.saved`) are rows in `app_events`. Agents pull them with
`get_pending_events`, which marks them consumed. `app_events` and `agent_messages` are in the
`supabase_realtime` publication.

## LLM flow

The browser never holds a provider key. In-app generation (first program, weekly program, exercise
swap) goes through `src/lib/llm.js` to `POST /api/llm`:

```
browser -> generateWithLlm (timeout by request type, friendly error mapping, logs to error_logs)
  -> POST /api/llm  Authorization: Bearer <user JWT>
     1. body check (provider, systemPrompt, userPrompt); 400 if requestType is not in the table
        below; 413 if a prompt is over 80,000 bytes or the pair is over 120,000 bytes
        (api/_llm-guard.js)
     2. provider config and key from env; if the chosen provider has no key, fall back in the
        order openai, claude, gemini, openrouter; if none, 500
     3. auth is mandatory: the JWT is verified with Supabase, no anonymous path
     4. daily limit by request type (check_rate_limit; see "Rate limits" below); if the limiter
        itself cannot be asked (error, throw, no answer) the request stops here with 503 and
        "Could not check your usage limit. Try again in a minute." (fails closed: no model call, no
        usage row)
     5. model by request type from api/_llm-core.js, optionally overridden by the app_settings
        row llm_model_<provider>
     6. call the provider: 270 s timeout, output budget by request type, retries as described
        under "Empty and cut-off replies"
     7. log_api_usage on success and on failure (server-side, so usage is recorded even if the tab closes)
  -> { content, usage, model, provider } back to the browser, raw provider errors never returned
```

**Request types.** One table in `api/_llm-core.js` (`REQUEST_TYPES`) drives the output budget
(`max_tokens`, or `maxOutputTokens` for Gemini) and the model for the proxy and for
`callLlmInternal`. The browser's timeout (`src/lib/llm.js`) follows the same names.

| `requestType` | Output budget | Model | Browser timeout |
| ------------- | ------------- | ----- | --------------- |
| `onboarding` | 4000 | provider's `onboarding` model | 65 s (the web app no longer sends it; the MCP server does) |
| `swap` | 4000 | provider's `swap` model | 65 s |
| `weekly` | 8000 | provider's `weekly` model | 280 s (the server allows the provider 270 s) |
| `program_outline` | 3000 | provider's `weekly` model | 90 s |
| `program_week` | 8000 | provider's `weekly` model | 150 s |

`program_outline` and `program_week` are for week-by-week program generation: a short outline once,
then one week per request, so each reply is small. A `requestType` outside the table is a 400.
The model table below lists the three base models; the two program types reuse the `weekly` column.

**Empty and cut-off replies.** A provider can answer HTTP 200 and still give nothing usable.
Every provider caller passes the reply through `assertUsableOutput` (`api/_llm-core.js`), which
throws `LlmOutputError`:

- `truncated`: the provider stopped at the output limit (OpenAI and OpenRouter
  `finish_reason: 'length'`, Gemini `finishReason: 'MAX_TOKENS'`, Claude `stop_reason:
  'max_tokens'`). This wins even when some text came back, because that text is incomplete JSON.
- `empty`: the text is missing or only whitespace.

Retries: a `truncated` reply is never retried (the same budget cuts off again and each try costs
the whole output). An `empty` reply is retried once. Other errors keep the old rules: up to 2
retries with exponential backoff, none for auth errors or timeouts.

The proxy answers `502` with `{ error, code }`, where `code` is `llm_truncated` ("The AI ran out
of room before it finished. Try again.") or `llm_empty` ("The AI returned an empty reply. Try
again."). It logs the call with `log_api_usage` as not successful, with the token counts and model
the provider reported, and the code in the error message. These two are expected product errors:
they are logged to the function console but not sent to Sentry. The browser keeps the code on the
thrown error and shows a specific message (`output_truncated`, `output_empty` in `errorService.js`).
On the MCP path `callLlmInternal` throws the same error and the tools turn it into a tool error
(`callLlmForTool` in `mcp/src/tools/generation.ts`).

**Rate limits.** `check_rate_limit` (migration 019) keeps one counter per user and operation name,
so a separate operation is a separate allowance. `rateLimitFor` in `api/_llm-guard.js` picks it:
`ai_generation`, 20 per day, for every type except `program_week`; `ai_program_week`, 80 per day,
for `program_week`, so a 12-week program does not use up the daily allowance.

Windows are fixed and aligned to the Unix epoch (migration 048): a 1440-minute window is one UTC day
(00:00 to 24:00 UTC, which is 17:00 in Mountain standard time), a 60-minute window is one clock
hour, a 1-minute window is one minute. Before 048 the window start was the top of the current clock
hour for any window of 60 minutes or more, so every "per day" limit reset hourly. `check_rate_limit`
is executable by the service role only (migration 039) and trusts the caller's user id; browser
code reaches it only through SECURITY DEFINER functions that pass `auth.uid()` (`search_users`).

`/api/llm` and `/api/chad` pay for a model call, so they fail closed: `checkRateLimit` in
`api/_llm-guard.js` returns `allowed`, `blocked` or `unavailable`, and `unavailable` (RPC error,
exception, or any answer that is not a boolean) ends the request with 503 before the model is
called, logging only the operation and the error code. `/api/mcp` and `/api/checkin` still treat
only an explicit `false` as blocked.

**User search.** `search_users` (migration 048) matches names and display names by case-insensitive
substring (the term is literal; `%` and `_` are not wildcards), matches an e-mail only when the whole
term equals the whole address (admins keep substring matching on e-mail, and only admins are shown
the e-mail column), and returns nothing for a term under 2 characters. The box in the Group tab
says "Search by name or full email address".

The active provider is the `llm_provider` row in `app_settings`, changed by an admin in the admin
panel. Prompt templates live in `prompt_templates` and are edited in the same panel. The MCP
endpoint reuses the same dispatch (`callLlmInternal` in `api/_llm-core.js`) so tools such as
`rebuild_week_for_constraints` and `bulk_log_workout` can call a model server-side. Provider
configs, including model names, are in `api/_llm-core.js`; treat that file as the source. As of
2026-09-30 it maps request types to these models (the `llm_model_<provider>` setting overrides
them):

| Provider | `onboarding` | `weekly` | `swap` |
| -------- | ------------ | -------- | ------ |
| openai | `gpt-4o-mini` | `gpt-4o` | `gpt-4o-mini` |
| claude | `claude-3-haiku-20240307` | `claude-3-5-sonnet-latest` | `claude-3-haiku-20240307` |
| gemini | `gemini-1.5-flash` | `gemini-1.5-pro` | `gemini-1.5-flash` |
| openrouter | `openrouter/auto` | `openrouter/auto` | `openrouter/auto` |

The MCP path defaults to `claude` when no provider is set. Typical call from web code:
`generateWithLlm(provider, systemPrompt, userPrompt, 'weekly', db, currentUser)`; passing `db` and
the user id turns on automatic error logging.
See [ADR-002](decisions/ADR-002-llm-calls-through-api-llm.md).

### Next-program generation (outline, then weeks)

When a program ends, the lifter picks what comes next (build on it, change focus, or deload first)
and the app writes the next program. It does not ask the model for the whole program in one reply:
real weeks are 1,500 to 3,000 output tokens each, so a 4-week reply would not fit the 8,000-token
budget (a 4-week request in production came back empty after exactly 8,000). The engine is three plain
modules with no UI: `src/lib/programBrief.js` (the validated request), `src/lib/programGeneration.js`
(the lifter context, the prompts, outline parsing) and `src/lib/programBuilder.js` (the pipeline and
the save). The builder (next subsection) is the only caller, and loads them in its own chunk.

```
brief (programBriefSchema) + context (programContextSchema)
  1. outline         one `program_outline` request: name, goal, the split over the lifter's training
                     days, per week a theme and the main-lift loading, the deload week, the accessories
                     for the whole program. parseOutline checks the week count and the days.
  2. week 1          one `program_week` request, alone
  3. weeks 2..n      one `program_week` request each, two at a time, each written from week 1 as a
                     compact template; every reply goes through parseGeneratedWeek (src/lib/programSchema.js)
  4. checks          findCopiedWeeks (a week identical to the one before it is written once more with an
                     instruction not to repeat it), then scoreProgramVariety against the previous program
  5. save            saveGeneratedProgram -> db.createProgramCycle: the cycle and every weekly row in one
                     transaction, or nothing
```

- **Why the prompts are in code.** The old generator read its prompt from the `prompt_templates`
  table. The live template had no placeholder for the training-history summary, the overload
  recommendations, the lifter's goals or training days, so that data never reached the model even
  though the modal showed it to the lifter. Prompts are now pure functions
  (`buildOutlinePrompt`, `buildWeekPrompt`) and a test pins that every input (goals, training days,
  equipment, each athlete's maxes, notes, direction, review lines, history, recommendations, the
  previous program's exercise names) appears in both. The coaching guidance from the old template is
  kept as it was. The previous program goes in as exercise names plus its last week's main-lift
  loading, not as JSON. The field limits the prompt quotes are checked against `weekProgramSchema` in a
  test, so a limit changed in `programSchema.js` fails a test instead of making the prompt wrong.
- **Validation and retries.** The model call is injected (`llm(requestType, systemPrompt,
  userPrompt)`; the real one wraps `generateWithLlm`), so the whole pipeline is tested with a scripted
  fake. A reply that fails validation, or a request that throws, is asked again once; the retry
  prompt ends with the exact problems of the first reply. A week gets at most 2 requests, 3 when it
  is a copied week being fixed. Not retried: the daily limit (HTTP 429 whose sentence says "Daily",
  shown to the lifter as the server wrote it), an expired session and a cancel. A whole run is capped
  at one request per outline and missing week plus 4 shared spares, so a model that keeps failing
  cannot spend the day's allowances (20 outlines, 80 weeks) on one click. A failed run returns
  `weeksDone` and the outline, and `generateProgram({ resume })` generates only what is missing.
- **Short requests.** A 1- or 2-week request ("just plan my next week") has no outline request; the
  outline is made in code and the week prompt asks the model to choose the split.
- **Variety.** The outline prompt keeps the main lifts (the lifts with a recorded max that the last
  program trained) and asks for mostly new accessories; "more variety" raises that to two thirds. The
  result carries the `describeVariety` text and level, and the weeks that still repeat the week
  before. Nothing is regenerated automatically on a low score; the lifter chooses.
- **Atomic save.** `saveGeneratedProgram` refuses unless the number of weeks equals the brief's
  `weekCount` and every week passes `weekProgramSchema`, then calls `db.createProgramCycle` once
  (source `app`). The old per-week saves could leave weeks 1 and 2 saved and fail on week 3, and a
  second save of an existing week failed silently because the browser had no UPDATE policy on
  `workout_programs` (migration 047 adds one for the gym's owner). Database errors are mapped to sentences for the lifter (not the gym owner, input
  rejected with the server's message, no connection, expired session).

### The next-program builder (the only in-app generator, first programs included)

The screen flow on top of the engine. It replaces `AiGeneratorModal` and `useAiGenerator`, which are
deleted. The in-app generator no longer reads the `multi_week_workout_generator` prompt template; the
template and the admin prompt editor stay, because the MCP server and admins still use templates. The
old one-shot onboarding generator is deleted: a first program is written by this same builder (see
"First program" below).

```
entry points -> useProgramBuilderLauncher (entry chunk: open/close state, the entry arguments, focus return)
  -> ProgramBuilderHost (entry chunk) -> lazy ProgramBuilder chunk:
     ProgramBuilder.jsx + builder/*.jsx   thin screens: setup, generating, preview, failure, questions
     useProgramBuilder.js                 React glue only: state, latest inputs, cleanup
     programBuilderController.js          effects: context, provider, run, stop, redo, save
     programBuilderState.js               the reducer: setup > generating > preview > saving > saved,
                                          failed, cancelled; stale replies are ignored by run id
     programBuilderFlow.js                every decision in words: previous program, context, defaults,
                                          what saving replaces, progress and preview text
     programBrief / programGeneration / programBuilder   the engine
```

- **Entry points** (all call `programBuilder.open(startWeek, options)`): "Plan your next program" in the
  review sheet and in the Program complete state (the cycle is the previous program; the review's
  lines, `reviewLinesFor`, go to the prompt), the empty week and the week-end card (1 week), and
  Settings (1 week). The program overview sheet has the owner's front door, "Plan a program" (or
  "Plan your next program"): `open(actualCurrentWeek, { opener })` with no program named, so the
  setup offers "This week / Next week" and the previous program is the most recent training.
  Focus returns to the button that opened it.
- **Members** cannot save a program (the server refuses non-owners). The empty state and Settings
  already show a "following the leader" note for members and the week-end card is owner-only; if a
  member still reaches the builder it shows "Your group leader chooses the next program." and no form.
- **Previous program.** Resolved against the week the request starts at, not the week the builder
  was opened at (the default is next week when this one has workouts, and this week then counts as
  history; "This week / Next week" moves it, `useProgramBuilder`). The given cycle's weeks; else the
  program the start week falls inside (its name, goal and id, with only its weeks before the start
  week; the review is not read for it); else the
  last 4 planned weeks that come after the latest cycle that ended before the start week (or any before it when no cycle ended), under a
  neutral name, because weeks written one at a time are what the lifter trained most recently; else
  that latest cycle; else none (a first program). When the previous program is those recent weeks
  and no review came with the request, the builder reads a review for exactly that run of weeks (the
  review sheet's read and model; `createBuilderController({ reviewRange })`) and the setup lists it as
  "Review of your last N weeks". That review is read once, for the opening start week; choosing the
  other week changes the previous program the model is told about (and the request's goal follows it,
  `followPreviousProgram`) but does not read the review again, so it can describe the opening one.
  Length defaults to the previous program's (3 to 12), 4 for a first one, 1 or 2 for a short request.
- **Start week.** When the entry's start week is the actual current week (an empty week, or a program
  that ended some weeks ago: `nextProgramStartWeek` is `max(end + 1, current week)`), a program that
  starts on that Monday would waste days that are already gone. The setup screen then offers "This
  week (Nov 23 to 29)" and "Next week (Nov 30 to Dec 6)" (`describeStartChoice`). The default is next
  week from Thursday on (`isLateInWeek`, the day list of the week-end prompt, with the day name from
  the same `getTodayDayName()` call the workout screen makes) or when this week already has workouts;
  otherwise this week. A 1- or 2-week request keeps "this week" (the lifter asked for it) unless this
  week has workouts, and still shows the choice. An entry that already points at a future week shows no
  choice. The chosen week is `brief.startWeek`, so the dates under the length stepper, the preview's
  week tabs, `describeTargetRange`, the save, the saved toast and the week shown afterwards all follow
  it; changing it after a preview exists discards the preview like any other change to the request.
- **What saving replaces.** `create_program_cycle` (migration 045) overwrites every weekly row in the
  range (upsert on gym and week), ends a program that starts before the range at the week before it,
  and supersedes (removes the program record of) any program that starts inside the range; the weeks
  of a program that extends past the range stay planned but are no longer part of a program.
  `describeTargetRange` lists the planned weeks and the programs by name and the builder asks before
  saving. When the range includes this week or an earlier week that has workouts, a second question
  says that logged workouts stay saved but no longer line up with the new workouts.
- **The two confirmations** (`describeConfirmation` owns the words). Step 1, "Replace what is
  planned?": the first line says what is replaced (for example "The workouts already planned for 2 of
  these 4 weeks will be replaced."), then the programs that are cut or removed, then "<name> will cover
  <dates>."; buttons "Continue" (or "Save program" when it is the only step) and "Go back". Step 2,
  "Your logged workouts will not match": the same first line, then "This includes the week of Nov 23,
  which has workouts already. Sessions you logged in it stay saved, but they will no longer match the
  new workouts."; buttons "Save anyway" and "Go back".
- **The failure screen** shows the engine's sentence without its trailing "Try again." (the button under
  it says that); the engine's own messages are unchanged for the redo of one week. No button for the
  daily allowance or a request refused before anything was sent.
- **The week tabs** scroll sideways; the edge that hides weeks fades (`describeScrollEdges`) and the
  selected tab is scrolled into view (`scrollLeftToReveal`).
- **Model.** The builder uses the configured provider's `weekly` model through `/api/llm` (no model is
  chosen in the builder); by the owner's decision of 2026-11-28 that is currently OpenRouter's
  auto-router. Which model answers is therefore not fixed by this code.
- **Closing.** Closing during a run or over an unsaved preview asks "Discard this program?". "Stop"
  aborts the request through the `signal` argument of `generateWithLlm` (a cancel, never a timeout, and
  not logged). A late reply from a stopped run, or a week redone twice, is ignored by id.
- **Usage logging.** The builder logs nothing about usage itself: `/api/llm` records every request it
  serves (success or failure, tokens, model), so a browser-side log would count each request twice.
  Errors go to `error_logs` through `logError`, never awaited.
- **Lazy loading.** The entry chunk holds only the launcher and `ProgramBuilderHost`; the engine, the
  screens and the flow modules are one chunk fetched when the builder first opens.
- **The 429 for the daily allowance** now carries `code: 'daily_limit'` (api/_llm-guard.js); the
  browser classifies by that code first and keeps the sentence match only as a fallback for an older
  server.

## Chad (in-app coach)

Chad is a chat coach inside the app, separate from the user's own agent and the Coach Board. It runs
on the OpenAI Agents SDK (`@openai/agents`) in `api/chad.js`. See
[ADR-005](decisions/ADR-005-chad-openai-agents-sdk.md).

```
ChadPanel -> useChadChat -> src/lib/chad.js
  POST /api/chad  Authorization: Bearer <user JWT>
    1. Zod body check; JWT verified; 30 messages and 30 decisions per user per UTC day
       (check_rate_limit 'chad_message' / 'chad_decision'; a limiter error answers 503 before any
       model call); runs abort at 50 s
    2. kit = buildToolKit(serviceRoleClient, verifiedUserId), the MCP tool kit with the user bound in closures
    3. Agent "Chad" = persona instructions + the context bundle + 7 tools + a red-flag input guardrail
    4. Runner -> OpenAIProvider pointed at OpenRouter (Chat Completions), tracing off, maxTurns 8
    5. update_program_day needs approval: the run pauses and the response carries
       pending { state, proposal { week, day, summary, before, after } }
  Apply / Nah -> POST /api/chad { type: 'decision', approve, state }
    -> RunState.fromString, approve or reject, run again; changed: true after a saved edit
  web reloads programs with db.getAllWorkoutPrograms
```

- **Model.** `OPENROUTER_API_KEY` (env) and the `chad_model` row in `app_settings` (an OpenRouter
  model id, set in the admin panel). The default is in `api/_chad-core.js`. Chad does not use
  `callLlmInternal` or its provider fallback.
- **Tools.** Six reads (`get_todays_workout`, `get_weekly_workout`, `get_program_day`,
  `get_training_history_summary`, `get_overload_recommendations`, `get_maxes`) and one write,
  `update_program_day`. It replaces one day of a current or future week through
  `save_workout_program`, so validation and the gym write check stay in one place. Group members
  are refused. `get_program_day` and `update_program_day` are kit functions only, not MCP tools.
- **State.** The chat history and the paused run state live in the browser (`sessionStorage`) and
  are sent back each turn. The server trims history and never trusts it for identity. A user who
  edits the paused state can only change what is saved to their own program, which still passes
  the same checks.
- **Safety.** A keyword guardrail (`detectRedFlags`) catches chest pain, numbness, a pop and similar
  messages and answers with a fixed "see a professional" reply without calling the model.
- **Check-in context.** When the user has a pending weekly check-in, its recap and change summaries
  are added to the context so "Talk to Chad about it" works. Each chat turn also writes best-effort
  `chad_events` metering rows; a failure there never breaks chat.

## Chad weekly check-in (shelved)

> **Shelved since 2026-11-02.** `CHECKIN_SHELVED` in `shared/checkin-contract.ts` keeps everything
> below out of the running app: `/api/checkin` answers 503 "Check-ins are off right now." to every
> well-formed request, the web app shows no check-in cards, and nothing schedules a check-in. The
> Temporal layer that was meant to run it was removed on 2026-12-17
> ([ADR-008](decisions/ADR-008-checkin-on-cron.md)); the original design is in
> [ADR-006](decisions/ADR-006-temporal-chad-checkins.md), kept as a record.

Chad reviews each finished week on his own, proposes up to four changes to next week, and waits for
the user to approve. What exists is the half that does not need a clock; the scheduler that starts
it is **not built yet** (ADR-008 describes it: a second pass in the daily reminder cron).

```
Browser ── /api/checkin (user JWT) ──▶ api/_checkin-ops.js  (plain functions, no handler)
  reads chad_* tables through RLS        apply, missed_apply, missed_check, notify, expire, expire_open
                                         review, draft (Agents SDK)   ◀── the future cron pass
  └─ Supabase service role · buildToolKit(userId) · OpenRouter · web push · chad_events metering
```

- **Entry points.** `/api/checkin` (`status`, `settings`, `decide`, `missed`, `event`) verifies the
  JWT and calls the matching operation with the verified user id; the request and response shapes
  are in the header of `shared/checkin-contract.ts`. Permanent refusals come back as 409 or 403,
  temporary failures as 503, and the card re-reads Supabase after any 503. The pure rules (windows,
  slide targets, the cleanup of a model draft, push copy) are in `api/_checkin-core.js`, the database
  helpers in `api/_checkin-db.js`, and the model step in `api/_checkin-agent.js`.
- **Timing (intended).** Sunday evening in the user's zone: review the week, draft, push. Monday
  07:00: one reminder (only when there are changes; it deliberately ignores push quiet hours). Monday
  23:59: the proposal expires. Daily: if yesterday's planned day went unlogged and a rest day is left
  this week, offer to move it. Marking a day missed in the app runs the same check at once. The Monday
  times come from `computeCheckinWindow`.
- **Writes.** The operations are the only writer of `chad_checkins` and `chad_missed_offers`, and
  every one is idempotent per check-in or offer. Changes are applied with the kit's
  `apply_program_days`, which writes all accepted days in one save and skips a day that changed since
  the draft or already has logged sets.
- **Data.** `migrations/044-chad-checkins.sql`: `chad_coach_settings`, `chad_checkins`,
  `chad_missed_offers` (users read their own rows), `chad_events` (service role only) and the
  admin-only `get_chad_usage` report behind the admin Chad tab. `workflow_id` and `run_id` on these
  tables are unused and stay null.
- **Rollout.** `app_settings.chad_checkin_rollout` is `admin` (default) or `all`. Check-ins are for
  users who own their program; group members are not eligible yet.

## Push and reminders

Opt-in web push. The service worker (`public/sw.js`) handles `push` events. The app offers the
opt-in prompt once, after the user's second completed workout, and Settings has a single "Workout
reminders" toggle. `src/lib/push.js` talks to `POST /api/push` (`subscribe`, `unsubscribe`, `test`),
which authenticates with the user JWT and writes `push_subscriptions`. The endpoint also accepts
`update-prefs`, but no UI calls it yet, so every user has the column defaults. The
VAPID private key is only in the `VAPID_PRIVATE_KEY` environment variable; the public key is in
the client. Dead subscriptions (HTTP 404 or 410) are deleted on send.

A Vercel cron (`vercel.json`, `0 22 * * *`, so 22:00 UTC) calls `GET /api/cron/reminders`, guarded
by `Authorization: Bearer $CRON_SECRET`. For each subscribed user it computes the current week from
`program_start_date`, reads today's planned day, and the pure `reminderDecision`
(`api/_reminders.js`, unit-tested) skips opted-out users, rest days, completed or already-logged
days, days marked missed, users already reminded today, and quiet hours (default 22 to 8). One
reminder per user per day is enforced by `push_subscriptions.last_reminded_on`.

## Offline queue

Every write that changes a workout day (set log and un-log, finish with its filled sets, reopen,
skip, undo skip) goes through that day's **write lane**, online or not
([ADR-011](decisions/ADR-011-write-lanes.md)).

| Module | Holds |
| ------ | ----- |
| `src/lib/dayLanes.js` | The rules, pure: the screen projection, what a finish adds, what a refusal takes with it, what an error means, the live version's queue format |
| `src/lib/offlineQueue.js` | The stored operations (`swoltracker-outbox:<id>`), what was recently confirmed (`swoltracker-done:<id>`), the memory fallback, the mark that shows a wipe |
| `src/lib/safeStorage.js` | `localStorage` that never throws |
| `src/lib/writeLanes.js` | Sending: order, deadline, one tab per lane, outcomes. `getWriteLanes()` is the page's instance |
| `src/lib/tabLock.js` | Web Locks, or a lease in `localStorage` |
| `src/lib/weekLoader.js` | Reading the set logs of weeks not yet held, with retries |
| `src/lib/offlineWrites.js` | One operation to one repository call |

- **Order.** A press appends to the lane and the lane sends from its head, so presses reach the
  server in order. Consecutive writes to different sets are sent together. Lanes are independent.
- **Screen.** `useWorkoutLogger` holds the server rows it was given and returns them with what was
  confirmed since they were read and what is waiting on top. Every read has its own `checkpoint`:
  `bundle.loadMark` for the first load, and one per later week read, which counts for the weeks that
  read brought. Nothing is rolled back by hand, and nothing is ordered or compared by the device
  clock.
- **Outcome.** The logs repository throws a `RepositoryWriteError`. `sendFailure` answers `later`
  (offline, no reply within 20 s, HTTP 408, 429 or 5xx: keep and retry), `auth` (keep, ask for a new
  sign-in; the repository has already refreshed once) or `refused` (drop, say so, log it).
- **Finish.** The filled sets are operations ahead of the finish. If the server refuses a set the
  finish counted, a full finish is not sent and a part finish is sent with the true count. In a week
  whose sets have not loaded, or could not be read, a day can be finished only if every planned set
  is ticked here, so nothing is filled or guessed; otherwise the message says so, and the read
  carries on or starts again.
- **Two tabs.** One sends a lane at a time; the other's presses are stored and picked up. A `storage`
  event makes each tab redraw. A lane held for more than five seconds is shown as not sent, and is
  sent here when the holder lets go. A lock is never stolen from a hung tab.
- **A tab of the previous version.** Its queue (`swoltracker-offline-queue`) is read where it is,
  never copied: an entry comes off only when it has been answered, one at a time, and one that has
  gone was dealt with by that tab. A newer entry of that tab beats an older press waiting here. It
  cannot see what waits here, so the service worker reloads it (ADR-011).
- **Storage refused.** The operation, and everything pressed after it that day, is kept in memory,
  retried while the page is open and reported as not saved.
- **Storage wiped under an open page.** The tab resends nothing from memory, still records a yes for
  what is on its way, reads set logs and finished and skipped days again (`db.getDayStates`) before a
  fill or finish needs them, and warns once if something was waiting (ADR-011).
- **Flushing.** On mount, on the `online` event, when the tab becomes visible, and on a timer (5, 15,
  30, then 60 seconds while online and visible). The timer is off while a sign-in is needed. Only the
  signed-in user's operations are sent.
- **UI.** A banner counts what is held up (not what is merely on its way), as sets only when all of it
  is logged sets and as changes otherwise. "Synced your changes." appears only when nothing in that
  batch was refused.

## Error handling

- **`src/lib/errorService.js`** defines `ErrorCategory` (`llm`, `database`, `parsing`, `avatar`,
  `auth`, `network`, `unknown`), `ErrorSeverity` (`warning`, `error`, `critical`), the
  user-facing message table, `logError(db, {...})` (console plus an `error_logs` row through
  `db.logError`, never throws) and `reportWriteFailure({...})`, which logs and shows a toast in one
  call. Use `reportWriteFailure` on every user-facing write path.
- **Toasts** come from `ToastProvider` and `useToast()` in `src/components/Toast.jsx`:
  `toast.success`, `.error`, `.warning`, `.info`.
- **Shape of a call:**

  ```javascript
  await logError(db, {
    category: ErrorCategory.DATABASE,   // llm, database, parsing, avatar, auth, network, unknown
    severity: ErrorSeverity.ERROR,      // warning, error, critical
    message: 'Human-readable description',
    userId, component: 'useWorkoutLogger.js', operation: 'logSet',
    originalError: error, context: { week, day },
  });
  // or, on a write path, log and toast in one call:
  await reportWriteFailure({ db, toast, userId, component, operation, message });
  ```

- **Database helpers** behind the admin viewer: `db.logError`, `db.getErrorLogs({ limit, offset,
  category, severity, resolved })`, `db.getErrorStats`, `db.resolveError(id, notes)`,
  `db.cleanupOldErrors`.
- **Optimistic writes roll back.** Hooks snapshot state, update the UI, and restore the snapshot
  if the repository returns a failure value (`null` or `false`) or throws. Workout day writes need no
  snapshot: the screen is derived from the write lane.
- **Write failures are classified.** The logs repository's writes (`logSet`, `markWorkoutComplete`,
  `unmarkWorkoutComplete`, `logMissedDay`, `clearMissedDay`) throw a `RepositoryWriteError`
  (`src/lib/writeErrors.js`) with a `kind` of `network`, `auth` or `db`, the Postgres or PostgREST
  `code`, and the HTTP `status`. supabase-js resolves `{ error }` instead of throwing, so the
  repository raises it once and callers read `kind`. `network` is kept and retried (see "Offline
  queue"). `auth` gets one `refreshSession()` and one replay inside the repository (the writes are
  idempotent upserts or deletes by key); if that still fails, the write waits and the toast says the
  session expired. `db` drops it with the usual save-failed toast. A refresh that itself dies on the
  network is treated as a network failure, not an expired session.
- **The real cause is logged.** `describeWriteFailure` builds the `error_logs` message as
  `<operation> failed: <kind> <code>` (for example `logSet failed: db 42501`) and puts `errorKind`,
  `errorCode`, `errorStatus` and `errorMessage` in the context, so a failure is no longer logged
  as a bare `returned null`. Read functions in the logs repository still log to the console and
  return empty values.
- **Admin visibility.** The admin panel's error-log tab filters by category, severity and resolved
  state, shows stack traces and context, resolves entries, and cleans up resolved entries older
  than 30 days.
- **Server side.** `api/_sentry.js` and `src/lib/sentry.js` are no-ops unless `SENTRY_DSN` or
  `VITE_SENTRY_DSN` is set. Authorization and cookie headers are stripped before send. The LLM
  proxy maps provider failures to fixed public messages (`publicLlmError`) and never returns the
  raw provider text.
- Log the top failure points (LLM failures, AI JSON parse failures, critical writes, avatar
  upload, auth). Do not wrap everything in try/catch.

## Current-week math

`shared/week-math.ts` is the only implementation. The current program week is **Monday-aligned
and counts up without wrapping**: take `profiles.program_start_date`, move it back to that week's
Monday, count whole weeks to today's local midnight, add one, floor at 1. Week 5 is week 5, not
week 1 of a repeating cycle. `parseCalendarDate` builds bare `YYYY-MM-DD` strings in local time,
because `new Date("2026-03-30")` is a UTC instant and lands on the previous day in US time zones;
that bug was fixed twice before the math was moved here. Web (`src/utils/date.js`) and MCP
(`mcp/src/week-calc.ts`) re-export it, and `shared/__tests__/parity.test.ts` runs the same fixtures
through both paths. The reminder cron imports the compiled copy from `mcp/dist/shared/`.

Server day and week decisions go through `resolveUserClock` in `mcp/src/user-clock.ts`: the profile
time zone, or `America/Denver` when it is missing or invalid, not the UTC process clock. Logged-set
labels (`hit`, `missed`, `done_unmeasured`, `not_logged`) come from `shared/set-outcome.ts`.

## Program cycles, the strip and the overview sheet

The database counts program weeks up forever from the start date, so "Week 44" says nothing about
where a lifter is. A **program cycle** is a named, contiguous range of program weeks in one gym
("Strength Base", weeks 45 to 48) that lets the app say "Week 2 of 4". The table is `program_cycles`
(migration `045-program-cycles.sql`); an exclusion constraint on
`(gym_id, int4range(start_week, start_week + week_count))` makes overlapping cycles impossible, and
the `create_program_cycle` RPC writes a cycle and its weekly rows in one transaction. The reasoning
and the backfill rules are in [ADR-007](decisions/ADR-007-program-cycles.md).

- **One owner for the math.** `shared/program-cycle.ts` is pure and total: `cycleFromRow`,
  `resolveCyclePosition` (status `active`, `final_week`, `ended`, `upcoming` or `none`),
  `formatCyclePosition`, `groupWeeksByCycle`, `summarizeCycleWeeks` and `findOverlappingCycles`.
  The web app and the MCP tools (`set_program_cycle`, the cycle fields of `current_program` and
  `get_program_overview`) import it; neither re-declares it.
- **One owner for naming a week.** `describeProgramWeek` in `src/utils/programWeekLabel.js` is the
  only place that turns a week number into display text: "Week 2 of 4" inside a program, otherwise
  the week's date range. The running number is never returned. Text that goes to an agent or to
  Chad and coach notes is the exception and still uses it.
- **Strip and status.** `buildProgramStrip` (`src/lib/programOverview.js`) builds everything
  `ProgramStrip` renders at the top of the workout screen: the top line, the title, one segment
  per week of the program and the week summary. `buildProgramStatus` in the same file words the
  program position for Progress, Settings and the profile area (`in_program`, `finished`, `none`,
  `unknown`), built once in `AuthenticatedShell`. The components only lay the result out.
- **The overview sheet is lazy.** `ProgramOverviewSheet` is imported on first open from
  `ProgramStrip`, so it is its own chunk. Its builder, `buildProgramOverview`, lives in its own
  module (`src/lib/programOverviewSheet.js`) so the strip does not carry code that only the sheet
  uses. It groups every week by program from data already in memory and makes no request.
- **A failed read is "unknown", never "No program".** The repository answers `null` for a failed
  cycles read. `resolveProgramCycles` (`src/lib/programCycleState.js`) turns that into
  `programCyclesLoaded: false`, `readProgramCycles` turns a rejected read into `null` too, and the
  builders treat `cyclesLoaded: false` as no cycles and use date ranges. This keeps a network blip
  or an unmigrated table from telling a lifter they have no program.
- **Where cycles are read.** At bootstrap the read joins the existing wave 2 `Promise.all` (it
  needs `programGymId`, so it cannot be earlier), so it adds no round trip, and it targets the same
  gym as the program rows, so a group member sees the leader's programs. `reloadProgram`
  (`src/lib/reloadProgram.js`, used by Chad's chat edits and check-in applies) reads cycles in the
  same parallel step as the weeks and applies them only when the read succeeded, so a blip keeps
  what the app knows. Accepting a group invite reads the leader's cycles together with the leader's
  program, and leaving a group applies an empty list together with clearing the program.
  All of these go through `applyProgramCycles`.

### The program wrap-up and the review

A program that ends gets a finish line: a card in its last week, a "Program complete" state after
it, and a review sheet that sums it up. Without this the workout screen would keep offering "plan
one more week".

- **When to offer it.** `decideProgramWrapUp` (`src/lib/programWrapUp.js`, pure) takes the cycles
  read's `cyclesLoaded`, the cycle position of the actual current week, that week's
  `summarizeWeekTraining` result and today's day name. `wrap_up_due`: the final week of a program
  with every planned day done or skipped, or Thursday or later. `program_complete`: the most recent
  program has ended, no later program exists and this week has no workouts planned. Anything else,
  and every answer after a failed cycles read, is `none`. It also says whether the cycle is still
  unreviewed (`reviewedAt` empty), which makes the card quieter once the review has been opened.
  `useProgramWrapUp` turns the decision into the text for the card or the state; members get the
  same card but no planning button.
- **The weekly prompt steps aside.** `shouldPromptWeekEndReview` (`src/lib/programContinuity.js`)
  returns false while the lifter is inside a program (`isInsideProgram`: status `active` or
  `final_week` of a loaded read). The wrap-up is due on exactly the days the prompt would have been,
  so the two never show together. People on no program, before one, or after one has ended, and
  anyone whose cycles read failed, keep the old prompt.
- **One bounded read.** `db.getProgramReviewData(userId, gymId, { fromWeek, toWeek, fromDate, toDate })`
  (`src/lib/repositories/programReview.js`) runs one parallel wave: set logs (completed sets only,
  paged by 1000 in the table's unique-key order, at most five pages, `truncated` when still full),
  completions, missed days, current maxes, `user_maxes` rows inside the dates, the newest 200
  `user_maxes` rows before them (only to say what a changed max used to be) and block scores. Each
  carries the user, the gym (the maxes only the user) and the week or date bounds. A failed read
  answers `null`, so the sheet shows an error with a retry and never "no data". The scores are the
  one optional part: a failed scores read gives `blockScores: null` and the review says the scores
  could not be loaded. The planned days come from the program rows already in memory.
- **The model.** `buildProgramReview` (`src/lib/programReview.js`, pure, loaded only with the
  sheet) returns everything the sheet shows: sessions planned, done, skipped and not logged with an
  adherence percentage, one row per week named by `describeProgramWeek`, the main lifts, maxes
  updated, best block scores, the weekday skipped most and a headline with up to two sentences.
  Sessions are counted with the same `summarizeWeekTraining` as the strip. A lift's trend comes
  from `buildStrengthTrends`, the owner of Progress's trend: the best Epley estimate
  (`epleyE1RM`) per week from the logged weight and reps, only for lifts with a recorded max and
  only with estimates in at least two weeks. A program still running (up to and including its
  final week) covers the weeks so far and says "so far".
- **The sheet.** `ProgramReviewSheet` is its own chunk, loaded by `ProgramReviewHost` on first
  open. It reads when it opens, never at app start or on a set tap. The overview sheet's "Review"
  button, the wrap-up card and the "Program complete" state open it through
  `useProgramReviewLauncher`, which returns focus to the button that was used. An owner who opens
  the review of a program whose final week has come marks it reviewed once
  (`db.markProgramCycleReviewed`, then `applyProgramCycles`), after the review has loaded; a failed
  mark is logged and nothing else. Once the final week has come, the owner's "Plan your next
  program" (a member sees who chooses instead) calls the `onPlanNextProgram` prop;
  `AuthenticatedShell` opens the program builder with that cycle as the previous program, from the
  week after it (or this week when that is already past), with the review's lines for the prompt.

## Coach Board

Asynchronous notes between the user and their AI agent, stored in `agent_messages`
(`role` is `user` or `agent`; `message_type` is `chat`, `weekly_review`, `program_update` or
`milestone`; content is capped at 5000 characters; optional `week_number` and JSONB `metadata`).
`agent_read_status` tracks when the user last read.

- **Entry points:** the Bot button in the header (with an unread badge) and the always-on
  `CoachBoardEntry` on the workout screen open the slide-up `AgentChatPanel`. `CoachNoteCard` shows
  the latest weekly review or program update on the workout screen.
- **Writes:** the agent posts with `send_coach_message` (scope `coach`). The user posts through
  `db.sendUserMessage`. Both go through the `send_agent_message` RPC, which validates length and
  type.
- **Live updates:** `useAgentChat.js` subscribes to Realtime INSERTs on `agent_messages` filtered
  to the user, so agent notes appear without a refresh.
- **Rendering:** `FormattedText` in `AgentChatPanel.jsx` turns literal `\n` into line breaks and
  `**bold**` into bold. Weekly reviews render as green-accented cards, program updates as
  orange-accented cards.
- **Helpers:** `db.getAgentMessages(userId, limit, beforeId)`, `db.sendUserMessage`,
  `db.deleteAgentMessage` (user messages only), `db.hasUnreadAgentMessages`,
  `db.markAgentMessagesRead`, `db.getLatestCoachNote` (latest `weekly_review` or
  `program_update`) and `db.hasAgentKey` (the user has an active API key).
- **Post-workout prompt:** `PostWorkoutCoachPrompt` offers quick chips and free text after a
  workout, sent to the agent, and session notes persist in `session_notes` so the agent can read
  them through `get_training_history_summary` and the context bundle.
- **Weekly review loop:** Settings has a copy-paste prompt ("Weekly Review Cron") for the user's
  own agent: call `get_training_history_summary`, `get_overload_recommendations`,
  `generate_weekly_summary` and `get_streak`, post a `weekly_review` note, and if the program
  needs changes, `save_workout_program` plus a `program_update` note.

## Agent onboarding

Onboarding is agent-first. The Connect screen calls `create_api_key` with all four scopes, shows
the key and an MCP config snippet once, and the Confirm screen polls the profile and equipment
while the user's agent interviews them and calls `update_profile` and `complete_onboarding`. When
`onboarding_completed` flips, the app re-runs bootstrap (no page reload). "No agent? Set up
manually" switches to `SimpleOnboarding`: grouped forms that save the profile and equipment
(`complete_onboarding`) and nothing else.

### First program

Finishing onboarding does not mean having a program, so the app checks. `src/lib/firstProgram.js`
holds the rule: a signed-in, onboarded person **needs a first program** when they own their gym, the
gym has no program week at all (`db.hasProgramWeeks`, true / false / null for "could not read"), they
are not a group member (a member follows the leader's program and never sees a builder) and they have
not dismissed the prompt on this device (`localStorage`, per user id; it is a prompt, not a wall). When
the program check failed the answer is `unknown` and nothing is shown. So it is when the group role
could not be read: `db.getGroupRole` still answers `independent` for an RPC error (other callers only
show a group), but flags `roleKnown: false`, and a failed read must not look like "not in a group", or
a member's own empty gym would be offered a program. Bootstrap puts `gymRole`, `groupRoleKnown` and
`hasProgramWeeks` in the bundle; `useFirstProgram` applies the rule and `AuthenticatedShell` shows
`FirstProgramScreen` in place of the tabs while it says yes.

The screen offers "Write my program now" (the builder in first-program mode: 4 weeks, this week or next
by the builder's own start rule, "Plan your first program" wording, and a prompt that says `FIRST PROGRAM`
instead of `BUILD ON the previous program`), "My AI agent is writing it" (a waiting view that looks
for the program when it opens, on tab focus and every 20 seconds while the tab is visible (a hidden tab
does not read), then leaves by itself) and "I'll do this later". The
manual onboarding ends by opening the builder directly; the agent onboarding lands on the screen with
the agent choice first. This also catches accounts that were marked onboarded with no program.

A failed profile read is not a new user: `db.readProfile` returns `{ profile, error }`, bootstrap throws
on `error`, and the app shows its retry screen instead of onboarding.

The agent is told what to do next by the server, not by the user's wording. The MCP server's
`instructions` (initialize reply), the `get_onboarding_status` tool description and `SKILL.md` all
carry one rule: at the start of a conversation call `get_onboarding_status` and follow `next_step`.
`next_step` is decided by code (`decideNextStep` in `mcp/src/tools/onboarding.ts`): `finish_profile`
while `onboarding_completed` is false; `follow_leader` for anyone who follows a group leader's
program (`resolveLeaderProgramGym` returns a gym), whether or not the leader's gym has weeks, because
only the leader can write that program (`save_workout_program` would write the member's own,
unfollowed gym and `set_program_cycle` refuses a follower); `build_first_program` once onboarding is
done and the user's own primary gym has no `workout_programs` week; `none` otherwise. `has_program`
(does the followed program have any week), `follows_leader` and a one-sentence `next_step_hint`
come with it, and `complete_onboarding` returns the same fields. Every hint is fixed text in
`NEXT_STEP_HINTS`: nothing another user typed (the leader's gym name, for one) is ever put into the
sentence an agent is told to follow, and the follower's result does not carry the leader gym's name
(`list_gyms` is where an agent reads gyms).
A failed leader lookup (`resolveLeaderProgramGymChecked`, which separates a miss from an error;
`resolveLeaderProgramGym` keeps the old null-on-error answer for its other callers) or a failed week
lookup is never read as "no program": `get_onboarding_status` returns a failure, and
`complete_onboarding`, whose profile write already happened, returns success with `next_step` none,
`has_program` null, `program_check_failed` true and a hint to call `get_onboarding_status` again
before writing any program. The agent only
receives the tool's text, so both onboarding reads return their structured data as JSON text.
`gender` is `male`, `female` or `other` and `workout_location` is `home` or `gym` (the database CHECK
constraints); the tool schemas are enums of exactly those values, and a CHECK failure that still
reaches the database is reported with the allowed values.

## Data model

All tables have RLS on. Schema history is in `migrations/`; the tables the app uses today:

| Table | Holds |
| ----- | ----- |
| `profiles` | one row per `auth.users` user; onboarding fields, `program_start_date`, display name, avatar |
| `gyms`, `gym_members`, `gym_equipment` | a gym is a personal training space or a workout group; `gym_members.role` is constrained to `owner`, `admin`, `member`; the app's `leader`, `member` and `independent` group roles are derived by the `get_group_role` RPC; equipment per gym |
| `user_maxes` (view `current_user_maxes`) | 1RM records with history; the view returns the current value per lift |
| `workout_programs` | one row per `(gym_id, week_number)`, the week's program as JSONB keyed by day name. The browser may read it as a member of the gym (or of the leader's gym), insert a week as a member, and update a week only as the gym's `owner` (migration 047); a group member cannot change the leader's weeks |
| `program_cycles` | a named run of program weeks in one gym ("Strength Base", weeks 45 to 48), so the app and agents can say "Week 2 of 4"; migration 045. Cycle math lives in `shared/program-cycle.ts`; the MCP tool `set_program_cycle` writes it with source `agent` |
| `workout_logs` | one row per set, unique on `(user_id, gym_id, week_number, day_name, exercise_index, set_index)` |
| `workout_completions` | a day marked done, with `completion_type` (`full` or `partial`) and logged and planned set counts |
| `missed_days` | days skipped on purpose, with a reason |
| `session_notes` | post-workout and week notes, unique per user, week and day |
| `buddy_requests` | buddy and group-invite relationships |
| `agent_messages`, `agent_read_status` | Coach Board |
| `api_keys` | hashed `swol_` keys with `key_prefix`, name, `scopes`, `last_used_at`, `revoked_at` |
| `tool_call_audit` | one row per MCP tool call (args are hashed, never stored) |
| `app_events` | event stream for agents |
| `push_subscriptions` | web push endpoints, preferences and `last_reminded_on` |
| `error_logs`, `api_usage_logs` | client error reports and LLM usage |
| `app_settings`, `prompt_templates`, `rate_limits` | admin settings, editable prompt templates, rate-limit counters |

Reads that would leak across users are RPCs with an identity guard (`_require_self`, or forced
`auth.uid()`), not open table access. When you write a PL/pgSQL `RETURNS TABLE` function,
table-qualify every column in the body (`br.member_id`, not `member_id`), or the output parameter
names make it ambiguous; migration 033 fixed exactly that. Test new RPCs as the `authenticated`
role, not only in the SQL editor, because a null `auth.role()` there skips some guards.

## Operational rules

- **`SKILL.md` must be bundled into every `/api/mcp*` function.** `buildApp()` loads it at boot,
  so a function that builds the app without the file throws on import. On Vercel that shows up as
  production POSTs returning 405, not a clear error. `vercel.json` must list
  `"includeFiles": "SKILL.md"` on `api/mcp.js`, `api/mcp/skill.js`, `api/mcp/openapi.js` and on any
  new function that imports the app factory. This broke production from 2026-04-22 to 2026-04-24.
- **Build order matters.** Functions import compiled output from `mcp/dist/`. The Vercel build
  command is `cd mcp && npm install && npm run build && cd .. && npm test && npm run build`, so a
  failing test blocks a deploy.
- **`main` auto-deploys** to the Vercel project `swol-tracker` through the GitHub integration.
  There is no deploy step.
- **Vendored SDK:** edit the source repo (`~/Work/bot-native-sdk`), rebuild, and re-vendor into
  `vendor/bot-native-sdk/dist/`. Never hand-edit the vendored `dist`.
- **Zod versions differ on purpose.** The web app uses Zod 4. `mcp/` uses Zod 3 because the
  vendored SDK and `@modelcontextprotocol/sdk` pin Zod 3 and validate tool schemas at the
  transport layer.
- **CORS** allows only the production origins and local Vite ports unless `ALLOWED_ORIGINS`
  (comma-separated) overrides them. Never `*`.
- **New SQL** goes in `migrations/0NN-name.sql` with the next number, is applied to production
  deliberately, and is noted in the PR.
- **Every new table needs explicit grants.** A new table gets no default privileges for
  `authenticated`, and RLS only narrows a privilege, so a table without `GRANT ... TO authenticated`
  answers 42501 to the browser (migration 043 shipped like that; 046 fixed it). Grant exactly what
  the app uses, or leave the table server-only on purpose. `shared/__tests__/migration-grants.test.ts`
  fails the build when a migration forgets.

## Testing

Vitest, Node environment, no DOM renderer. Tests sit next to their source (`*.test.js`),
in `mcp/src/__tests__` (contract tests per tool family, scope enforcement, IDOR guards, OpenAPI and
skill endpoints) and in `shared/__tests__` (web and MCP parity). Hooks and components are kept
testable by moving decisions into plain modules (`src/lib/*`, `src/utils/*`) that have no React
imports. CI runs lint, tests and build, plus Knip (unused files, exports and dependencies).
