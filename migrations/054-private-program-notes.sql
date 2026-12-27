-- Migration 054: a program's private notes are not readable from the browser
--
--   workout_programs.ai_notes holds what the owner asked for when a week was built and why an exercise
--   was swapped, which can be an injury. The SELECT policies let group members read the leader's weeks,
--   which they need, and RLS works on rows, so the notes came along. The web app does not use the
--   column, so the browser roles lose the right to read it. The MCP server and the API functions
--   (service role) still can, and hand the notes only to someone who may write the gym's program.
--
--   Reading is granted column by column from here on: a column added to workout_programs later needs its
--   own GRANT SELECT before the browser can read it. INSERT, UPDATE and DELETE are unchanged, but a
--   write that asks for every column back (`.select()`) is refused, so name the columns.
--
--   Apply after the web release that stops asking for ai_notes. anon had rights here that no policy let
--   it use; they go too.
--
-- Run it in one transaction: between the REVOKE and the GRANT no program can be read. Before rolling the
-- web app back to a release from before this one, GRANT SELECT ON the table to authenticated again,
-- which also makes the notes readable again.
--
-- Idempotent: REVOKE and GRANT.

REVOKE ALL ON public.workout_programs FROM anon;
REVOKE SELECT ON public.workout_programs FROM authenticated;
GRANT SELECT (id, gym_id, created_by, week_number, program_data, ai_generated, created_at)
  ON public.workout_programs TO authenticated;
