# ADR-007: Program cycles name a run of program weeks

Status: accepted (2026-11-28). Migration 045 was applied to production on 2026-11-28.

## Context

A program week is counted from `profiles.program_start_date` and never wraps, so the app, the MCP
tools and every agent could only say "Week 44". That number tells a lifter nothing about where
they are: is this the first week of a block or the last, and what comes next? The database also had
no notion of a program at all. A multi-week program was just several rows in `workout_programs`
that happened to be written together, and an agent that planned "four weeks of hypertrophy" had no
place to say so. The owner's decision: the running week number leaves the main UI. Inside a program
a week reads "Week 2 of 4"; a week in no program is named by its dates.

## Decision

- **A `program_cycles` table labels a range of weeks.** One row is a name, an optional goal (200
  characters), a `start_week` and a `week_count` (1 to 12), per gym. The weekly rows in
  `workout_programs` are unchanged: deleting a cycle never deletes weeks, and weeks can exist
  before or without a cycle. In the UI a cycle is called a "program".
- **Overlap is impossible by construction.** An exclusion constraint on
  `(gym_id, int4range(start_week, start_week + week_count))` stops two cycles of one gym sharing a
  week. It needs the `btree_gist` extension.
- **The owner writes, members read.** RLS lets a gym's owner insert, update and delete, and lets
  members (and workout-group followers of the leader's gym) read. A group member therefore sees the
  leader's program position.
- **The browser writes through one atomic function.** `create_program_cycle(...)` runs in one
  transaction: it shortens or removes the cycles the new range overlaps, upserts the cycle's weekly
  rows and inserts the cycle. It is `SECURITY DEFINER` because the browser role has no UPDATE policy
  on `workout_programs`, and it checks ownership itself. `db.createProgramCycle` is the only web
  caller, and it accepts only the sources `app` and `chad`.
- **The MCP server writes directly.** The `set_program_cycle` tool (scope `write:program`) cannot use
  a transaction through the Supabase client, so it is built from single statements: a range that
  overlaps exactly one cycle updates it in place, a range that overlaps two or more is refused with
  their names, and the exclusion constraint has the last word. Rows get source `agent`.
- **Pure logic lives in `shared/program-cycle.ts`.** Position ("Week 2 of 4", final week, ended,
  upcoming), grouping of weeks by cycle, per-week progress and overlap lookups are plain functions
  used by the web app and the MCP server, with one test suite. The web app turns a position into
  words in one place, `describeProgramWeek` in `src/utils/programWeekLabel.js`.
- **The running week number leaves the main UI.** The workout strip, the Progress card, Settings, the
  profile area and the number-to-beat line show "Week N of M" inside a program and a date range
  outside one. The number stays in text sent to an agent or to Chad, and in coach notes, because
  those readers have no calendar of their own.
- **A failed read is not "no program".** The web app keeps `programCyclesLoaded` next to the list.
  When the read fails (for example migration 045 is not applied) the UI shows date ranges and never
  claims "No program".

## Alternatives considered

- **A cycle id column on `workout_programs`.** One query would return a week with its program, but
  every writer of a week (the browser, `save_workout_program`, `generate_workout_program`, Chad,
  the check-in) would have to know the cycle, a week could point at a cycle that was shortened, and
  existing rows would need a backfill into a column that old clients ignore. A range table lets old
  writers keep working unchanged.
- **Restarting the week number per program.** It would make "Week 2" true, but `program_week` is the
  key of logs, completions, missed days, notes and events across the schema and the MCP contract.
  Re-keying history is a rewrite with no way back.
- **A separate plans table that owns the weeks, as the sibling app snappy-coach does.** The cleanest
  model, and the one to prefer for a new product. Here it would move the weekly rows, change every
  tool that reads or writes a week and break agents that already use `save_workout_program`. A label
  table gets the user-facing result without that cost.

## Consequences and known limits

- **The backfill only labels weeks that were written together.** Migration 045 groups existing weekly
  rows whose `created_at` fall within ten minutes of each other and labels each group. An agent that
  writes one week at a time gets no cycle until it calls `set_program_cycle`, and SKILL.md and the
  copyable prompts in Settings now say so.
- **Re-running the migration file re-creates a backfilled cycle that a user deleted.** The file is
  re-runnable on purpose, and the backfill cannot tell "never labelled" from "labelled and removed".
- **A cycle shortened by a newer program leaves the weeks after the new range unlabelled.**
  `create_program_cycle` trims an older cycle that starts before the new range so it ends just
  before it, and deletes one that starts inside it. A 4-week program overwritten by a 2-week one
  from its first week is deleted whole, and its last two weeks belong to no program until someone
  declares them.
- **Cycles are per gym.** A workout-group member sees the leader's cycles, and cannot declare their
  own against the leader's program.
- **The browser cannot update an existing weekly row directly** (no UPDATE policy on
  `workout_programs`). `create_program_cycle` is the supported browser path for writing a whole
  program at once; the in-app generator does not use it yet.
- **When the cycles read fails** (a network error, or a database without migration 045), the app
  loads without cycles (`programCyclesLoaded` is false), the strip and the cards show date ranges,
  and `set_program_cycle` reports that it could not read this gym's programs.
- The tool count goes from 44 to 45.
