-- 046: table privileges for workout_block_scores (the GRANT that 043 forgot).
--
-- NOT APPLIED. This file is the source of truth only. Do not run it against a shared, remote or
-- production database from an agent session. Applying it to production needs Matt's OK. It is safe
-- to apply before or after any code deploy: it only adds a privilege that the code already assumes.
--
-- Why: migration 043 created public.workout_block_scores, enabled RLS and wrote four policies
-- (select, insert, update, delete, each scoped to the signed-in user), but it has no GRANT. A new
-- table on this project does NOT get default privileges for `authenticated` (checked read-only in
-- production: has_table_privilege is false for SELECT and INSERT; only service_role holds
-- privileges). RLS only narrows what a privilege already allows, so Postgres refuses every browser
-- statement with SQLSTATE 42501 ("permission denied for table workout_block_scores") before any
-- policy is looked at. Every signed-in user has been affected since 043 was applied: the browser
-- read, upsert and delete in src/lib/repositories/blockScores.js all fail, and so does the
-- program review's best-scores read. The MCP server uses the service role and was never affected.
--
-- What this does: grants the four data privileges the repository uses, to `authenticated` only,
-- and states the rest of the privilege set explicitly so the end state does not depend on whatever
-- default privileges a project has:
--   authenticated  SELECT, INSERT, UPDATE, DELETE   (RLS then narrows to the user's own rows)
--   authenticated  no TRUNCATE, REFERENCES or TRIGGER (a client never needs them)
--   anon           nothing (REVOKE ALL; the table is for signed-in users only)
--   service_role   unchanged (it already holds full access; not touched here)
-- The table has no sequence (its id is a uuid with gen_random_uuid()), so no sequence grant.
-- The four RLS policies from 043 are not touched. 043 is not touched.
--
-- Re-runnable: GRANT and REVOKE of a privilege already in the requested state change nothing and
-- raise no error. The two REVOKEs are no-ops in production today (anon and the three extras are
-- already absent); they exist so a fresh database that did get default privileges ends up the same.
--
-- Preconditions this file does not create:
--   * public.workout_block_scores (migration 043)
--   * roles anon, authenticated (Supabase provides them)
--
-- Tested by the builder (2026-11-28) on a throwaway local Postgres 17 cluster with stand-in
-- fixtures (not a restored production baseline), with default privileges absent the way
-- production behaves: before this file the authenticated role got 42501 on SELECT, INSERT, UPDATE
-- and DELETE; after it, the owner could read, insert (also as the app's upsert), update and delete
-- own rows, a second user saw and could change none of them, another user's id and a foreign gym
-- were refused by RLS, anon was still refused, and a second run changed nothing. A second database
-- that did have default privileges (ALL to anon, authenticated, service_role) ended in the same
-- narrow state. The proof harness is not in the repo (it lives in the task's handoff folder).
--
-- How to verify (SQL editor, after applying; all read-only):
--   SELECT has_table_privilege('authenticated', 'public.workout_block_scores', 'SELECT'),
--          has_table_privilege('authenticated', 'public.workout_block_scores', 'INSERT'),
--          has_table_privilege('authenticated', 'public.workout_block_scores', 'UPDATE'),
--          has_table_privilege('authenticated', 'public.workout_block_scores', 'DELETE');
--                                                          -- t, t, t, t (SELECT and INSERT were f before)
--   SELECT has_table_privilege('anon', 'public.workout_block_scores', 'SELECT'),
--          has_table_privilege('anon', 'public.workout_block_scores', 'INSERT');
--                                                          -- f, f (must stay false)
--   SELECT has_table_privilege('authenticated', 'public.workout_block_scores', 'TRUNCATE'),
--          has_table_privilege('authenticated', 'public.workout_block_scores', 'REFERENCES'),
--          has_table_privilege('authenticated', 'public.workout_block_scores', 'TRIGGER');
--                                                          -- f, f, f
--   SELECT policyname, cmd FROM pg_policies WHERE tablename = 'workout_block_scores';   -- 4 rows, unchanged
--   -- then, in the app: open a scored block (AMRAP / For Time) as a signed-in user and save a score;
--   -- the request answers 2xx instead of 403.
--
/*
ROLLBACK: do not execute as part of applying this file. It puts production back into the broken
state (the browser loses all access to block scores). Only needed if the grant itself were ever
shown to be wrong; no data is touched either way.

REVOKE SELECT, INSERT, UPDATE, DELETE ON public.workout_block_scores FROM authenticated;
*/

REVOKE ALL ON public.workout_block_scores FROM anon;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON public.workout_block_scores FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workout_block_scores TO authenticated;
