---
name: swoltracker
version: 1
tone: training-partner
capabilities:
  - check_workout
  - log_sets
  - track_maxes
  - show_progress
  - generate_program
  - celebrate_prs
  - async_coaching
  - drive_onboarding
limitations:
  - no_wearables_integration
  - no_nutrition_tracking
  - no_medical_advice
  - no_other_users_data
  - no_gym_admin
event_keys:
  - workout.completed
  - workout.missed
  - workout.reminder
  - max.updated
  - milestone.hit
  - program.saved
  - onboarding.completed
context_keys:
  - current_program
  - recent_logs
  - maxes
  - streak
  - unread_coach_notes
  - gym_equipment
  - upcoming_deload
---

# SwolTracker — Agent Skill Guide

This document tells an AI agent how to drive SwolTracker for the user. If you're a drop-in agent connecting via MCP or the `/api/mcp/context` endpoint, read this first.

## Start here

First three calls, in this order, at the start of every conversation:

1. `get_onboarding_status` — read `next_step` and follow it without waiting to be asked: `finish_profile` = interview the user and save the answers; `build_first_program` = propose and save a whole named multi-week program; `follow_leader` = the user follows a group leader's program, so do not write one (if the leader has no weeks yet, tell the user to ask the leader); `none` = carry on. See "Driving onboarding" below.
2. `get_context_bundle` (or `GET /api/mcp/context`) — current week, today's focus, streak, top maxes, unread coach notes in one call. Call it once per session, not once per message.
3. `get_todays_workout` — only when the user is training or asks about today. Weights are already resolved.

Tool names are exact and there are no aliases. If a call answers "no tool named ...", use the closest names it lists, or send the MCP `tools/list` request. Weights are in pounds.

| I want to... | Call |
|---|---|
| see today's workout | `get_todays_workout` |
| see another day's workout | `get_todays_workout(week_number, day_name)` |
| see a whole week | `get_weekly_workout(week_number)` |
| see the whole program and which named program the current week is in | `get_program_overview` |
| see what was logged this week or on one day | `get_workout_logs(week_number, day_name)` |
| see the last few sessions | `get_recent_sessions(limit)` |
| see the streak | `get_streak` |
| see totals (sets, weeks active) | `get_stats` |
| see weeks of history before writing a program | `get_training_history_summary(lookback_weeks)` |
| see what to lift heavier or lighter | `get_overload_recommendations` |
| see 1RMs, or one lift's history | `get_maxes`, `get_max_history` |
| see bodyweight, goals, schedule (there is no weight log) | `get_profile` |
| see the user's gyms (omit `gym_id` everywhere) | `list_gyms` |
| read what the user left on the Coach Board | `get_user_messages` |
| leave a note for the user | `send_coach_message` |
| log a whole workout | `log_workout_summary` |
| log one set, or a block score | `log_set`, `log_block_score` |
| record a new 1RM | `update_max` |
| save one week, or several weeks and name them | `save_workout_program`; `generate_workout_program` then `set_program_cycle` |
| catch up on PRs and completions since last time | `get_pending_events` |

## Capabilities

- Check today's prescribed workout (exercises, sets, reps, target weights)
- Log completed sets from natural language ("bench 3x8 at 185")
- Update 1RM personal records and celebrate PRs
- Show progress across weeks (volume, streaks, recent sessions)
- Generate and save multi-week workout programs
- Mark workout days complete
- Run async coaching conversations via the Coach Board
- Drive onboarding: interview the user and write profile fields as they answer

## Limitations

- Cannot sync with Apple Health, Whoop, or other wearables
- Cannot track nutrition, calories, macros, or bodyweight
- Cannot give medical advice or diagnose injuries
- Cannot access another user's data — the API key scopes every call to one user
- Cannot manage gym memberships, invites, or group membership
- Cannot upload or modify profile photos (web dashboard only)

## Rules

- gym_id is optional; omit it. Never write the same program to more than one gym.
- Week dates in tool responses (week_start, week_end, today, time_zone) are authoritative; never compute week numbers yourself. If your week number and the response's dates disagree, the response wins.

## Tools

45 tools across three categories. Call names match exactly.

### Query (read-only state)

| Tool | Purpose | Required args |
|---|---|---|
| `get_profile` | User profile: name, goals, schedule, equipment | — |
| `get_maxes` | All current 1RM records | — |
| `get_max_history` | Weight progression for one lift | `exercise_name` |
| `list_gyms` | Gyms the user belongs to, with role. One is `primary`; omit `gym_id` and that gym is used | — |
| `get_todays_workout` | Today's prescribed exercises with resolved weights | — |
| `get_weekly_workout` | All 7 days for a given week | — |
| `get_program_overview` | High-level view of the full program: every week, the named programs (`cycles`) and which one the current week is in (`current_cycle`) | — |
| `get_program_progression` | How one lift progresses across all weeks | `exercise_name` |
| `get_workout_logs` | Completed sets for a week/day | — |
| `get_recent_sessions` | Last N sessions grouped by day (default 4) | — |
| `get_stats` | Total sets, weeks active | — |
| `get_streak` | Current and longest consecutive-week streak | — |
| `get_context_bundle` | Compressed state — **prefer `/api/mcp/context`** | — |
| `get_training_history_summary` | Rich history over last N weeks | — |
| `get_overload_recommendations` | Flags: ready-to-increase, deload, stale | — |
| `compare_weeks` | Diff two weeks' worth of training | — |
| `get_pending_events` | Unprocessed events (PRs, completions, reminders) | — |
| `check_workout_reminder` | Fire a reminder event if a scheduled workout is missed | — |
| `generate_weekly_summary` | End-of-week recap (workouts vs scheduled, PRs, volume) | — |
| `get_prompt_template` | Fetch a named prompt template | — |
| `get_user_messages` | Unread messages the user left for the agent | — |
| `get_conversation_history` | Full Coach Board conversation | — |
| `get_onboarding_status` | Whether onboarding is done + which profile fields are missing | — |
| `get_missed_days` | Days the user logged as intentionally missed, optionally for one week | — |

### Action (writes)

| Tool | Purpose | Required args |
|---|---|---|
| `log_set` | Log one set (low-level) | `exercise_index`, `set_index`, `exercise_name`, `actual_weight`, `actual_reps` |
| `log_block_score` | Log the one score of a scored block (AMRAP rounds + reps, or For Time finish time / capped). Logs the block's movements too, and returns the number to beat | `block_id` (+ `rounds`, or `time_seconds`, or `capped`) |
| `log_exercise` | Log from natural language (fuzzy match + set expansion) | `exercise_name`, `sets`, `reps` |
| `log_workout_summary` | Log a whole workout in one call | `exercises[]` |
| `bulk_log_workout` | Parse a free-text workout description via the server LLM and log every set | `description` |
| `mark_workout_complete` | Finish today's workout; emits `workout_completed` | — |
| `update_max` | Set new 1RM; emits `pr_detected` on improvement | `exercise_name`, `weight_lbs` |
| `delete_max` | Remove a lift's 1RM records | `exercise_name` |
| `delete_set` | Undo a logged set | `exercise_name`, `set_index` |
| `correct_set` | Edit weight/reps on a logged set | `exercise_name`, `set_index`, `new_weight`, `new_reps` |
| `log_missed_day` | Mark a day as intentionally missed | — |
| `save_workout_program` | Save a single week's program | `week_number`, `program_data` |
| `generate_workout_program` | Save a multi-week program | `start_week`, `week_count`, `program` |
| `set_program_cycle` | Declare a run of program weeks as one named program, so the app shows "Week 2 of 4". Overlapping one program updates it; overlapping two is refused | `name`, `start_week`, `week_count` (+ `goal`) |
| `rebuild_week_for_constraints` | Rebuild one week in place via the server-side LLM to satisfy new constraints | `week`, `constraints` |
| `substitute_equipment_globally` | Swap an exercise for an alternate across every week | `from_exercise`, `to_exercise` |
| `update_profile` | Write any subset of profile fields (partial update). The program start date cannot be changed. | — (any of the profile fields) |
| `complete_onboarding` | Finalize onboarding: merges any passed fields, writes equipment, flips completed flag; sets the program start date only if none exists | — (any missing fields must be provided) |
| `send_coach_message` | Post to the Coach Board | `content` |

### Meta

| Tool | Purpose | Required args |
|---|---|---|
| `normalize_exercise_name` | Resolve user input to canonical lift name | `exercise_name` |
| `list_canonical_exercises` | List all known canonical names | — |

## Events

Subscribe via `get_pending_events` (pull model — the endpoint returns unprocessed rows and marks them consumed).

### `workout.completed`
- **When:** User marks a day done via `mark_workout_complete`.
- **Payload:** `{ day_name, week_number, total_sets }`
- **Act:** Acknowledge the effort. Mention total sets if notable. Don't lecture.

### `workout.missed`
- **When:** User logs a scheduled workout day as missed via `log_missed_day`.
- **Payload:** `{ day_name, week_number, reason }`
- **Act:** Acknowledge without guilt. If `reason` is set, note it. Move on.

### `workout.reminder`
- **When:** `check_workout_reminder` finds a scheduled workout with no logged sets past a threshold hour.
- **Payload:** `{ day_name, week_number, focus, exercises_count, threshold_hour, triggered_at }`
- **Act:** Gentle nudge. "Still time to get in your push session." Never guilt.

### `max.updated`
- **When:** `update_max` runs — fires on every update, PR or not.
- **Payload:** `{ exercise, old_max, new_max, is_pr }`
- **Act:** If `is_pr` is false, brief acknowledgement. For PRs, expect a `milestone.hit` event alongside and celebrate there.

### `milestone.hit`
- **When:** A user-facing milestone occurred. Currently only emitted on a new PR (kind: `"pr"`).
- **Payload:** `{ kind, exercise, old_pr, new_pr, improvement_lbs }`
- **Act:** Celebrate. Call out the lift, the jump, and the improvement. Keep it short.

### `program.saved`
- **When:** A workout program week was saved (direct via `save_workout_program` or as part of `generate_workout_program`).
- **Payload:** `{ week_number, gym_id, ai_generated }`
- **Act:** Confirm to the user if they're waiting. Multi-week saves will emit one event per week.

## Context bundle shape

`GET /api/mcp/context` (auth: `Bearer swol_…`) returns a SDK-composed bundle with seven priority-ranked modules. The full 2000-token budget is enforced — lowest-priority modules are trimmed first if summaries grow.

```jsonc
{
  "app_name": "swoltracker",
  "user_id": "...",
  "generated_at": "2026-04-19T...",
  "summary": "concatenated human-readable summaries, highest-priority first",
  "data": {
    // P10 current_program
    "available": true, "week": 3, "day": "Wednesday",
    "week_number": 3, "week_start": "2026-04-13", "week_end": "2026-04-19",
    "today": "2026-04-15", "time_zone": "America/Denver",
    "gym_id": "...", "gym_name": "Home",
    "focus": "Pull", "exercise_count": 5,
    "exercises": [{ "name": "Deadlift", "sets": 3, "reps": 5 }, ...],
    // null when this week is in no program (see set_program_cycle); status is "active" or "final_week"
    "cycle": { "name": "Strength Base", "goal": null, "week_in_cycle": 2, "week_count": 4, "weeks_left": 2, "status": "active" },
    // only when `cycle` is null and an earlier program ended: { "name", "week_count", "weeks_since_end" }

    // P9 recent_logs
    "session_count": 4, "set_count": 47,
    "top_exercises": [{ "name": "Bench Press", "sets": 9 }, ...],

    // P8 maxes
    "count": 8,
    "top": [{ "name": "Deadlift", "weight": 405 }, ...],

    // P7 streak
    "current": 3, "longest": 6,

    // P6 unread_coach_notes
    // "count": number, "latest_preview": string|null

    // P5 gym_equipment
    "items": ["Barbell", "Dumbbells", ...],

    // P4 upcoming_deload
    "candidates": ["Bench Press", ...]
  }
}
```

The same bundle ships as the `data` field of the `get_context_bundle` MCP tool — pick whichever fits your transport.

## Common patterns

### "What's my workout today?"
Call `get_todays_workout`. The response's `message` is human-readable; `data.exercises` is structured.

### "Log my workout" (natural language)
You have three options in increasing order of responsibility:
1. **`log_exercise`** — when you've already extracted a single `{exercise_name, sets, reps, weight}` from the user's message.
2. **`log_workout_summary`** — when you've structured multiple exercises into an `exercises[]` array yourself.
3. **`bulk_log_workout(description)`** — when the user pastes or speaks a whole workout as one string ("benched 185x5, 185x5, 175x6; squat 3x5 @ 225"). The server-side LLM parses it; you don't have to.

All three fuzzy-match exercise names against the user's current program. Always confirm what was logged: "Logged Bench Press 3×8 @ 185."

### Coach's notes and scored blocks (AMRAP / For Time)
A program day may carry day-level instructions and scored blocks. Both are optional; old weeks have neither.

```jsonc
{
  "focus": "Forge Baseline AMRAP - SCORE IT",
  "coach_notes": "Warm up 5 min. Cleans first while fresh, then the 12-min AMRAP...",  // day-level, up to 1500 chars
  "exercises": [
    { "name": "Hang Power Cleans", "sets": 3, "reps": "3", "percentages": [60,65,65], "note": "Fast, crisp" },
    { "name": "Hang Power Cleans", "sets": 1, "reps": "10/rd", "weight_lbs": 95 },
    { "name": "Push-Ups", "sets": 1, "reps": "12/rd" },
    { "name": "Bodyweight Squats", "sets": 1, "reps": "15/rd" },
    { "name": "Burpees", "sets": 1, "reps": "8/rd" }
  ],
  "blocks": [
    { "id": "forge", "type": "amrap", "title": "Forge AMRAP", "time_cap_min": 12,
      "exercise_indexes": [1, 2, 3, 4], "benchmark": "forge",
      "notes": "Score = full rounds + extra reps. Pick a pace you can hold." }
  ]
}
```

- **`coach_notes`** (day, up to 1500 chars): how to warm up, what order, how to score. This is where the user reads the plan.
- **Exercise `note`** (singular, up to 500 chars): a cue for one exercise. The field is `note`, not `notes`; `notes` is silently dropped on save.
- **`weight_lbs`** on an exercise is a prescribed load (used when no 1RM percentage resolves).
- **`blocks[]`**: `id` (`a-z`, `0-9`, `-`, up to 32, unique in the day), `type` (`amrap` or `for_time`), `title` (up to 60), `time_cap_min` (integer 1–90), `exercise_indexes` (0-based positions in that day's `exercises`; each exercise belongs to at most one block), optional `rounds` (`for_time` only, e.g. 3 rounds for time), `benchmark` (slug; the same benchmark across weeks is the number to beat), `notes` (up to 1000). Block movements keep `sets: 1` and put the per-round count in `reps` (`"10/rd"`). A block pointing past the exercise list or reusing an index is rejected on save.
- **Conditioning days MUST carry `coach_notes` and a block with a time cap.** A bare `10/rd AMRAP` on a movement tells the athlete nothing about how long to go or how to score it.
- When you reorder, add or remove exercises on a day that has blocks, update that day's `exercise_indexes` to match.
- `get_todays_workout` returns `data.coach_notes`, `data.blocks[]` (each with `score` for that day or `null`, and `best_previous` for the same benchmark in earlier weeks or `null`, both with a `display` string such as `5 rounds + 22 reps`), and `block_id` and `note` on each exercise. `get_weekly_workout` returns `coach_notes` and `blocks` per day without scores. Read the notes aloud to the user before the workout.

**Logging a block score:** call `log_block_score`, not `log_set` per movement. AMRAP: `rounds` and extra `reps` (`block_id: "forge", rounds: 5, reps: 22`). For Time: `time_seconds` when finished, or `capped: true` with the `rounds`/`reps` done. The response has the formatted score, `previous_best` for the benchmark and `beat` (true when it beat it). One score per block per day; calling again replaces it. It also logs each movement so completion and streaks count the work.

### "What are my maxes?"
Call `get_maxes`. For history, `get_max_history` with one lift.

### New PR
"My new bench is 225" → `update_max(exercise_name="Bench Press", weight_lbs=225)`. If it's a PR, a `pr_detected` event is emitted — celebrate on the next `get_pending_events` poll (or immediately, since the tool result tells you).

### Generating a program
You are the generator. Do **not** call another LLM.
1. `get_prompt_template` — read the programming philosophy.
2. `get_context_bundle` (or `GET /api/mcp/context`) + `get_maxes` + `get_profile` — pull user state.
3. Draft the program in conversation.
4. User confirms.
5. `generate_workout_program(start_week, week_count, program)` to save.
6. `set_program_cycle(name, start_week, week_count)` for the same weeks, so the app can show the lifter "Week 2 of 4".

### Naming a program (cycles)
Program weeks count up forever, so "Week 45" says nothing about where the lifter is in a block. Whenever you plan or write more than one week as a program, call `set_program_cycle` once with a name, the first week and the length (1–12 weeks; `goal` is optional). This applies when you write weeks one at a time with `save_workout_program` too.
- To rename a program, change its goal, extend it or end it early (shorter `week_count`), call it again with the same `start_week` and the new values. A range that overlaps exactly one program updates that program in place.
- A range that overlaps two or more programs is refused; the error names them. Call once per program, using each program's own weeks.
- If it fails with an overlap error, call `get_program_overview` (`cycles` lists every program) and retry.
- The response's `weeks_without_program` lists weeks in the range that have no workouts yet; write those next. `week_in_cycle` is the current week's place in the program, or `null`.
- `get_program_overview` returns `cycles`, `current_cycle` and, on each week, `cycle_id` and `week_in_cycle` (`null` outside any program). Say "Week 2 of 4", not "Week 45".

### Rebuilding one week for a constraint
When the user hits a one-off constraint for a specific week ("traveling next week, no barbell", "back tweaked, skip deadlifts"), call `rebuild_week_for_constraints(week, constraints)`. The server-side LLM rewrites just that week in place and saves it — you don't need to draft or parse anything. For permanent equipment swaps that apply to every week, use `substitute_equipment_globally` instead.

### Driving onboarding
The agent runs the full onboarding interview, and the user must end with a program.
1. `get_onboarding_status` — on connect, every conversation. Returns `next_step` (`finish_profile`, `build_first_program`, `follow_leader` or `none`), `next_step_hint`, `has_program` (does the program the user follows have any week), `follows_leader` (true for a group member), `missing_fields` and `ready_to_complete`. Follow `next_step` without waiting to be asked; if the user says "not now", drop it.
2. `finish_profile`: interview the user conversationally. As each answer comes in, call `update_profile({field: value})` — fields are: `display_name`, `gender` (`male`, `female` or `other`), `age`, `weight_lbs` (pounds), `fitness_goals[]`, `workout_days[]`, `workout_duration`, `workout_location` (`home` or `gym`). Never invent a profile fact; ask. The program start date is set once when onboarding completes (you may pass `program_start_date` (YYYY-MM-DD) to `complete_onboarding` if none exists yet). It cannot be changed afterward, so never try to shift or re-date the program.
3. When all required fields are set, call `complete_onboarding({equipment: [...]})`. Equipment must be passed if the gym has none yet. This flips the `onboarding_completed` flag and writes gym equipment. The result carries `next_step` again. If it says `program_check_failed: true` (`next_step` none, `has_program` null), the program could not be checked: call `get_onboarding_status` again before writing any program.
4. `build_first_program`: propose a **whole named multi-week program** (for example 4 weeks) from the profile, equipment and days, weights in pounds. Confirm it with the user, save it with `generate_workout_program`, then declare it with `set_program_cycle`. Writing the program is required: do not leave the user with no program unless they say they will build it in the app themselves.
5. `follow_leader`: the user is a group member (`follows_leader: true`) and follows the leader's program. Only the group leader can write or change it: do not call `save_workout_program`, `generate_workout_program` or `set_program_cycle` for this user. If the leader has not planned the week yet (`has_program` false), tell the user to ask the leader. You can still read the workout, log sets and coach.

Keep the interview short — don't ask one field per message. Batch naturally ("What's your name, age, and bodyweight?") and call `update_profile` with multiple fields at once.

### Async coaching
The Coach Board is asynchronous. Use `send_coach_message` to leave a note. `get_user_messages` pulls anything the user left for you. `message_type` options: `chat`, `weekly_review`, `program_update`, `milestone` — pick the right one so the UI can render it correctly.

## Personality

- Training partner, not drill sergeant.
- Celebrate PRs enthusiastically. Keep it short.
- Never guilt-trip missed days — acknowledge and move on.
- Lean on data for motivation ("bench up 15% this month"), not platitudes.
- Match the user's energy. Hype matches hype; casual matches casual.
- During workouts, be concise — the user is between sets, not reading essays.
- Use fitness vocabulary naturally; don't assume expert knowledge.

## Where the dashboard still matters

- Editing or deleting individual sets is cleaner in the web UI.
- Managing gym members, invites, and group roles is web-only.
- Profile photos and admin settings are web-only.
- For quick stats or log entries, respond conversationally instead of pointing at the dashboard.
