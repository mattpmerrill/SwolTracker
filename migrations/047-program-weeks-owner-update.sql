-- 047: let the owner of a gym UPDATE that gym's program weeks (public.workout_programs).
--
-- NOT APPLIED. This file is the source of truth only. Do not run it against a shared, remote or
-- production database from an agent session. Applying it to production needs Matt's OK. It is safe
-- to apply before or after any code deploy: it only adds the permission the code already assumes.
--
-- Why: workout_programs has INSERT and SELECT policies for the browser and no UPDATE policy (read
-- from the production policy list on 2026-12-17). Row-level security refuses an UPDATE that no
-- policy allows, silently: zero rows change and no error is raised. The browser writes a week with
-- an upsert on (gym_id, week_number) (src/lib/repositories/programs.js saveWorkoutProgram), which
-- is INSERT .. ON CONFLICT DO UPDATE and needs an UPDATE policy as soon as the week exists. So an
-- exercise swap on a saved week (useMaxesActions.acceptSwap) fails, and so does any retry that
-- finds some weeks already saved.
--
-- What this does: one UPDATE policy, TO authenticated. A row may be updated, and may only be
-- changed into a row that is still in the same gym, when the caller is the OWNER of the row's gym
-- (gym_members.role = 'owner' for the caller's own membership). Members and admins of a gym, members
-- of other gyms and anon cannot update a week. The same rule is in USING (which existing rows the
-- caller may touch) and WITH CHECK (what the row may look like afterwards), so an owner cannot
-- move a week into a gym they do not own.
--
-- Not changed here (on purpose): the INSERT and SELECT policies, and the table privileges.
-- `authenticated` already holds the UPDATE table privilege (checked live). NOTE for the reviewer:
-- the live INSERT policies check gym MEMBERSHIP, not ownership, so any member of a gym can still
-- insert a week that does not exist yet. That is a separate decision.
--
-- Re-runnable: the policy is dropped (if present) and created again, which leaves the same end state.
--
-- How to check (as `authenticated`, with request.jwt.claims set):
--   1. The owner of gym G: UPDATE public.workout_programs SET program_data = '{}'::jsonb
--        WHERE gym_id = G;                             -> UPDATE n (n = weeks of G)
--   2. A member of G with role 'member' or 'admin', a member of another gym, anon: the same
--        statement                                     -> UPDATE 0 (anon: 42501, no table grant)
--   3. SELECT policyname, cmd, roles FROM pg_policies WHERE tablename = 'workout_programs';
--        shows 'Gym owners update programs' with cmd UPDATE and role authenticated.

DROP POLICY IF EXISTS "Gym owners update programs" ON public.workout_programs;

CREATE POLICY "Gym owners update programs" ON public.workout_programs
  FOR UPDATE
  TO authenticated
  USING (
    gym_id IN (
      SELECT gm.gym_id
        FROM public.gym_members AS gm
       WHERE gm.user_id = (SELECT auth.uid())
         AND gm.role = 'owner'
    )
  )
  WITH CHECK (
    gym_id IN (
      SELECT gm.gym_id
        FROM public.gym_members AS gm
       WHERE gm.user_id = (SELECT auth.uid())
         AND gm.role = 'owner'
    )
  );

-- Table privileges are stated so a fresh database ends in the same place as production. UPDATE is
-- already held by authenticated there (no-op); anon never gets it.
GRANT UPDATE ON public.workout_programs TO authenticated;
REVOKE UPDATE ON public.workout_programs FROM anon;
