-- Migration 052: a gym membership is written only by create_user_gym
--
--   The INSERT policy on gym_members checked that the row was for the caller, but not which gym or
--   which role. Anyone who knew a gym's id could add themselves to it as 'owner', and 'owner' is what
--   the program policies (045, 047) trust. No client code inserts here: a gym and its owner row come
--   from create_user_gym (SECURITY DEFINER), and joining a group writes buddy_requests, not this
--   table. There is no UPDATE policy; the right is revoked as well so that adding one by mistake does
--   not reopen this. SELECT and DELETE of a person's own row stay as they were.
--
--   Checked on production before applying: every 'owner' row belongs to the gym's creator.
--
-- Idempotent: DROP POLICY IF EXISTS and REVOKE.

DROP POLICY IF EXISTS "gym_members_insert" ON public.gym_members;
REVOKE INSERT, UPDATE ON public.gym_members FROM anon, authenticated;
