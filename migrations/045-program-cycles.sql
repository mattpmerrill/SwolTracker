-- 045: program_cycles, a named multi-week program over a range of program weeks, with an
-- atomic create function and a backfill of past programs.
--
-- NOT APPLIED. This file is the source of truth only. Do not run it against a shared, remote or
-- production database from an agent session. Applying it to production needs Matt's OK and must
-- happen BEFORE the code that reads or writes program cycles is deployed (the web app, the MCP
-- tools and Chad all fail on a missing table or function).
--
-- Why: workout_programs holds one row per program week and the week number counts up forever from
-- the user's start date. Nothing records "this is a 4-week program", so the app shows "Week 44"
-- and can never say "Week 2 of 4". A program cycle is a label over a contiguous range of program
-- weeks in one gym: name, goal, start week, length. The weekly rows stay exactly as they are.
-- Nothing in this file changes workout_programs columns, policies or existing rows; the only
-- writes to that table happen inside create_program_cycle (section 4), one call at a time.
--
-- Shape (one row per cycle):
--   gym_id        the gym the weeks belong to (a workout group shares its leader's gym)
--   name          1..80 characters after trimming
--   goal          optional, at most 200 characters
--   start_week    first program week of the cycle, >= 1
--   week_count    1..12; the cycle covers start_week .. start_week + week_count - 1
--   source        'app' | 'chad' | 'agent' | 'backfill'. create_program_cycle accepts only 'app'
--                 and 'chad'; 'agent' is for the MCP server (service role) and 'backfill' is
--                 written by section 5 of this file.
--   created_by    profile that created it; SET NULL when that profile is deleted
--   reviewed_at   set when the lifter has done the end-of-program review
-- No two cycles of one gym overlap (exclusion constraint program_cycles_no_overlap on the gym id
-- and the half-open week range [start_week, start_week + week_count)). Adjacent cycles are fine.
--
-- btree_gist and the search_path: the exclusion constraint needs btree_gist for uuid equality
-- inside a GiST index. The extension goes into the `extensions` schema (Supabase convention; it
-- exists already, this file does not create it). The constraint names NO operator class, so
-- Postgres resolves the DEFAULT GiST operator class for uuid (btree_gist's gist_uuid_ops) from
-- the catalog, and `=` / `&&` are pg_catalog operators. Nothing in the constraint depends on
-- whether `extensions` is on the search_path of the session that applies the file; a schema-
-- qualified name (extensions.gist_uuid_ops) would instead fail if the extension was ever
-- installed in another schema. Checked on a scratch cluster by applying the file to a fresh
-- database with an empty search_path.
--
-- RLS (policies are TO authenticated; anon gets no grant at all; the service role bypasses RLS):
--   SELECT  a member of the gym (gym_members), or a workout-group member whose leader owns the
--           gym (gym_id = get_leader_gym_id(auth.uid()), the same rule as the "Members can view
--           leader programs" policy on workout_programs).
--   INSERT, UPDATE, DELETE
--           only the gym owner (gym_members row with role 'owner'). UPDATE has USING and WITH
--           CHECK, so an owner cannot move a cycle into a gym they do not own.
-- A direct client INSERT or UPDATE can only fail on the constraints (it never shortens or
-- deletes a neighbour); the supported write path is create_program_cycle.
--
-- create_program_cycle(p_gym_id, p_name, p_goal, p_start_week, p_weeks, p_source, p_ai_notes)
-- RETURNS jsonb. The name, argument order, argument names and return type are a contract with
-- the app code; do not change them.
--   * p_weeks is a JSON array of 1..12 non-empty objects; element i (0-based) is the complete
--     program_data of week p_start_week + i. Its length is the cycle's week_count.
--   * SECURITY DEFINER with a pinned search_path, because the browser role has no UPDATE policy
--     on workout_programs and the cycle plus all of its weeks must land in ONE transaction
--     (before this, week 3 could fail after weeks 1 and 2 were saved). It therefore authorizes
--     itself: auth.uid() must be non-null and be the OWNER of p_gym_id, else 42501 'forbidden'.
--     The service role has no auth.uid(), so it cannot call this function; the MCP server writes
--     through its own path. EXECUTE is revoked from PUBLIC and anon and granted to authenticated.
--   * Invalid input raises 22023 with a short message that is safe to show: empty or too long
--     name (after trim), too long goal (after trim; an empty goal is stored as NULL), start week
--     below 1 or above 10000, p_weeks not an array or with fewer than 1 or more than 12 elements,
--     an element that is not a JSON object or is an empty object, a source other than 'app' or
--     'chad'. Everything is checked before the first write.
--   * Concurrent calls for the same gym are serialized with a transaction-scoped advisory lock
--     keyed on the gym id, so two calls cannot interleave their supersede and insert steps.
--   * Superseding: a new program replaces whatever was planned for those weeks. An existing cycle
--     of the gym that overlaps the new range and STARTS BEFORE p_start_week is shortened so it
--     ends at p_start_week - 1 (week_count reduced; if it extended past the new range, the part
--     after the new range is no longer labelled). An existing cycle that overlaps and starts AT
--     or AFTER p_start_week is deleted. Cycles that do not overlap are untouched. workout_programs
--     rows outside the new range are never modified or deleted; rows inside it are upserted
--     (program_data, created_by, ai_generated, ai_notes replaced; id and created_at kept).
--   * The new cycle gets created_by = auth.uid() and source = p_source. Returns the new row as
--     jsonb with exactly the keys id, gym_id, name, goal, start_week, week_count, source,
--     created_by, created_at, reviewed_at.
--
-- Backfill (section 5): weeks that were generated together become past programs. A batch is a
-- maximal run of workout_programs rows in one gym with consecutive week numbers where each row's
-- created_at is within 600 seconds (either direction) of the previous row's in the run. A batch
-- of 2 to 12 weeks becomes one cycle: name '<n>-Week Program', goal NULL, source 'backfill',
-- start_week = first week, week_count = n, created_by = the created_by of the batch's first week,
-- created_at = the earliest created_at in the batch. Single weeks get no cycle; batches of more
-- than 12 weeks are skipped. A batch is inserted only if no existing cycle of that gym overlaps
-- its range, so a re-run inserts nothing and never collides with a cycle a user created since.
-- A user who deleted a backfilled cycle gets it back on a re-run of this file. The backfill does
-- not modify workout_programs. It reads the whole table, so apply the file as the table owner
-- (the SQL editor role); a role subject to RLS would see only some rows.
--
-- Preconditions this file does not create:
--   * public.profiles(id), public.gyms(id), public.gym_members(gym_id, user_id, role),
--     public.workout_programs(gym_id, week_number, program_data, created_by, ai_generated,
--     ai_notes, created_at) with UNIQUE (gym_id, week_number)
--   * public.get_leader_gym_id(uuid) (migration 002, guarded by migration 027)
--   * auth.uid(), roles anon, authenticated, service_role (Supabase provides them)
--   * schema `extensions`; btree_gist is available but not installed (checked 2026-11-28)
--   * gen_random_uuid() (pg_catalog on PG13+)
--
-- Re-runnable: the extension and table use IF NOT EXISTS, the policies are dropped and
-- recreated, the function is CREATE OR REPLACE, GRANT/REVOKE are idempotent, and the backfill
-- inserts only where no cycle overlaps. If program_cycles already exists with an older shape,
-- IF NOT EXISTS leaves it alone; there is no older shape yet.
--
-- Tested by the builder (2026-11-28) on a throwaway Postgres 17 cluster with stand-in fixtures
-- (not a restored production baseline). The file ran twice (under two different search_paths)
-- with identical results, and once on a fresh database under an empty search_path. RLS, the
-- CHECK and exclusion constraints, the function's owner check, validation, superseding, the
-- rollback of a failure injected on the third week, and two concurrent calls on one gym were
-- exercised as the authenticated, anon and service roles.
--
-- How to verify (SQL editor, after applying; all read-only):
--   SELECT relrowsecurity FROM pg_class WHERE oid = 'public.program_cycles'::regclass;           -- t
--   SELECT policyname, cmd FROM pg_policies WHERE tablename = 'program_cycles';                  -- 4 rows
--   SELECT conname, contype FROM pg_constraint
--    WHERE conrelid = 'public.program_cycles'::regclass ORDER BY conname;   -- 1 p, 2 f, 1 x, 5 c
--   SELECT prosecdef, proconfig FROM pg_proc
--    WHERE oid = 'public.create_program_cycle(uuid,text,text,integer,jsonb,text,text)'::regprocedure;
--                                                          -- t, {search_path=pg_catalog, public, pg_temp}
--   SELECT has_function_privilege('anon', 'public.create_program_cycle(uuid,text,text,integer,jsonb,text,text)', 'EXECUTE'),
--          has_function_privilege('authenticated', 'public.create_program_cycle(uuid,text,text,integer,jsonb,text,text)', 'EXECUTE'); -- f, t
--   SELECT source, count(*), min(week_count), max(week_count) FROM public.program_cycles GROUP BY source;
--   SELECT a.gym_id, a.start_week, b.start_week FROM public.program_cycles a
--     JOIN public.program_cycles b ON a.gym_id = b.gym_id AND a.id < b.id
--      AND int4range(a.start_week, a.start_week + a.week_count) && int4range(b.start_week, b.start_week + b.week_count);
--                                                          -- 0 rows
--   -- as the authenticated role with request.jwt.claims set to a non-owner:
--   --   SELECT public.create_program_cycle(<gym>, 'x', NULL, 1, '[{"a":1}]'::jsonb);  fails with 42501
--
/*
ROLLBACK: do not execute as part of applying this file. Dropping the table removes every cycle
label (names, goals, reviewed_at); it never touches a workout or a weekly program row. The
btree_gist extension is left in place on purpose (other objects may use it later).

DROP FUNCTION IF EXISTS public.create_program_cycle(uuid, text, text, int, jsonb, text, text);
DROP TABLE IF EXISTS public.program_cycles;
*/

-- ============================================
-- 1. Extension
-- ============================================

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

-- ============================================
-- 2. program_cycles
-- ============================================

CREATE TABLE IF NOT EXISTS public.program_cycles (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id       UUID NOT NULL REFERENCES public.gyms(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  goal         TEXT NULL,
  start_week   INT  NOT NULL,
  week_count   INT  NOT NULL,
  source       TEXT NOT NULL DEFAULT 'app',
  created_by   UUID NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at  TIMESTAMPTZ NULL,
  CONSTRAINT program_cycles_name_len CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  CONSTRAINT program_cycles_goal_len CHECK (goal IS NULL OR char_length(goal) <= 200),
  CONSTRAINT program_cycles_start_week_min CHECK (start_week >= 1),
  CONSTRAINT program_cycles_week_count_range CHECK (week_count BETWEEN 1 AND 12),
  CONSTRAINT program_cycles_source_valid CHECK (source IN ('app', 'chad', 'agent', 'backfill')),
  -- Half-open range: a cycle at weeks 1-4 is [1, 5), so a cycle starting at week 5 does not clash.
  -- No operator class is named on purpose; see "btree_gist and the search_path" in the header.
  CONSTRAINT program_cycles_no_overlap
    EXCLUDE USING gist (gym_id WITH =, int4range(start_week, start_week + week_count) WITH &&)
);

-- Read path: "which cycle is week N in", per gym.
CREATE INDEX IF NOT EXISTS idx_program_cycles_gym_start
  ON public.program_cycles (gym_id, start_week);

COMMENT ON TABLE public.program_cycles IS
  'A named program (label) over a contiguous range of program weeks in one gym. The weekly rows stay in workout_programs; deleting a cycle never deletes weeks. Written through create_program_cycle().';
COMMENT ON COLUMN public.program_cycles.start_week IS
  'First program week of the cycle (the same numbering as workout_programs.week_number).';
COMMENT ON COLUMN public.program_cycles.week_count IS
  'Length in weeks, 1..12. The cycle covers start_week .. start_week + week_count - 1.';
COMMENT ON COLUMN public.program_cycles.source IS
  'Who created the cycle: app (browser), chad (in-app coach), agent (MCP server), backfill (migration 045 labelled past programs). create_program_cycle() accepts only app and chad.';
COMMENT ON COLUMN public.program_cycles.created_by IS
  'Profile that created the cycle; NULL after that profile is deleted (the cycle is kept).';
COMMENT ON COLUMN public.program_cycles.reviewed_at IS
  'Set when the lifter has done the end-of-program review for this cycle; NULL until then.';
COMMENT ON CONSTRAINT program_cycles_no_overlap ON public.program_cycles IS
  'No two cycles of one gym may share a program week. create_program_cycle() shortens or deletes overlapping cycles first.';

-- ============================================
-- 3. RLS and privileges
-- ============================================

ALTER TABLE public.program_cycles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Members view program cycles" ON public.program_cycles;
CREATE POLICY "Members view program cycles" ON public.program_cycles
  FOR SELECT TO authenticated
  USING (
    gym_id IN (SELECT gm.gym_id FROM public.gym_members AS gm WHERE gm.user_id = (SELECT auth.uid()))
    OR gym_id = public.get_leader_gym_id((SELECT auth.uid()))
  );

DROP POLICY IF EXISTS "Owners insert program cycles" ON public.program_cycles;
CREATE POLICY "Owners insert program cycles" ON public.program_cycles
  FOR INSERT TO authenticated
  WITH CHECK (
    gym_id IN (SELECT gm.gym_id FROM public.gym_members AS gm
                WHERE gm.user_id = (SELECT auth.uid()) AND gm.role = 'owner')
  );

DROP POLICY IF EXISTS "Owners update program cycles" ON public.program_cycles;
CREATE POLICY "Owners update program cycles" ON public.program_cycles
  FOR UPDATE TO authenticated
  USING (
    gym_id IN (SELECT gm.gym_id FROM public.gym_members AS gm
                WHERE gm.user_id = (SELECT auth.uid()) AND gm.role = 'owner')
  )
  WITH CHECK (
    gym_id IN (SELECT gm.gym_id FROM public.gym_members AS gm
                WHERE gm.user_id = (SELECT auth.uid()) AND gm.role = 'owner')
  );

DROP POLICY IF EXISTS "Owners delete program cycles" ON public.program_cycles;
CREATE POLICY "Owners delete program cycles" ON public.program_cycles
  FOR DELETE TO authenticated
  USING (
    gym_id IN (SELECT gm.gym_id FROM public.gym_members AS gm
                WHERE gm.user_id = (SELECT auth.uid()) AND gm.role = 'owner')
  );

-- Supabase grants new tables to the client roles by default. anon gets nothing; authenticated
-- keeps the four data privileges that RLS then narrows (TRUNCATE, REFERENCES and TRIGGER are
-- never needed by a client); the service role (MCP server) keeps full access.
REVOKE ALL ON public.program_cycles FROM anon;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON public.program_cycles FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.program_cycles TO authenticated;
GRANT ALL ON public.program_cycles TO service_role;

-- ============================================
-- 4. create_program_cycle
-- ============================================

CREATE OR REPLACE FUNCTION public.create_program_cycle(
  p_gym_id      uuid,
  p_name        text,
  p_goal        text,
  p_start_week  int,
  p_weeks       jsonb,
  p_source      text DEFAULT 'app',
  p_ai_notes    text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_name   text;
  v_goal   text;
  v_count  int;
  v_elem   jsonb;
  v_i      int;
  v_cycle  public.program_cycles%ROWTYPE;
BEGIN
  -- Authorization first: this function bypasses RLS, so it checks ownership itself, and a caller
  -- who is not the owner learns nothing about the validation rules.
  IF v_uid IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.gym_members AS gm
        WHERE gm.gym_id = p_gym_id AND gm.user_id = v_uid AND gm.role = 'owner'
     ) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  -- Validate everything before the first write.
  v_name := btrim(p_name);
  IF v_name IS NULL OR v_name = '' THEN
    RAISE EXCEPTION 'Give the program a name.' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_name) > 80 THEN
    RAISE EXCEPTION 'The program name must be 80 characters or fewer.' USING ERRCODE = '22023';
  END IF;

  v_goal := NULLIF(btrim(p_goal), '');
  IF char_length(v_goal) > 200 THEN
    RAISE EXCEPTION 'The program goal must be 200 characters or fewer.' USING ERRCODE = '22023';
  END IF;

  IF p_start_week IS NULL OR p_start_week < 1 OR p_start_week > 10000 THEN
    RAISE EXCEPTION 'The start week is out of range.' USING ERRCODE = '22023';
  END IF;

  IF p_source IS NULL OR p_source NOT IN ('app', 'chad') THEN
    RAISE EXCEPTION 'Unknown program source.' USING ERRCODE = '22023';
  END IF;

  IF p_weeks IS NULL OR jsonb_typeof(p_weeks) <> 'array' THEN
    RAISE EXCEPTION 'The weeks must be a list.' USING ERRCODE = '22023';
  END IF;
  v_count := jsonb_array_length(p_weeks);
  IF v_count < 1 OR v_count > 12 THEN
    RAISE EXCEPTION 'A program has 1 to 12 weeks.' USING ERRCODE = '22023';
  END IF;
  FOR v_i IN 0 .. v_count - 1 LOOP
    v_elem := p_weeks -> v_i;
    IF jsonb_typeof(v_elem) <> 'object' OR v_elem = '{}'::jsonb THEN
      RAISE EXCEPTION 'Week % of the program is empty or malformed.', v_i + 1 USING ERRCODE = '22023';
    END IF;
  END LOOP;

  -- One writer per gym at a time. Held until commit or rollback. Under READ COMMITTED every
  -- statement after the lock sees what the previous holder committed.
  PERFORM pg_advisory_xact_lock(hashtextextended('program_cycles:' || p_gym_id::text, 0));

  -- Superseding (see the header): shorten a cycle that starts before the new range, delete one
  -- that starts inside it. Only program_cycles rows change here.
  UPDATE public.program_cycles AS pc
     SET week_count = p_start_week - pc.start_week
   WHERE pc.gym_id = p_gym_id
     AND pc.start_week < p_start_week
     AND pc.start_week + pc.week_count > p_start_week;

  DELETE FROM public.program_cycles AS pc
   WHERE pc.gym_id = p_gym_id
     AND pc.start_week >= p_start_week
     AND pc.start_week < p_start_week + v_count;

  INSERT INTO public.program_cycles AS pc
         (gym_id, name, goal, start_week, week_count, source, created_by)
  VALUES (p_gym_id, v_name, v_goal, p_start_week, v_count, p_source, v_uid)
  RETURNING pc.* INTO v_cycle;

  INSERT INTO public.workout_programs AS wp
         (gym_id, week_number, program_data, created_by, ai_generated, ai_notes)
  SELECT p_gym_id, p_start_week + (w.ord - 1)::int, w.elem, v_uid, true, p_ai_notes
    FROM jsonb_array_elements(p_weeks) WITH ORDINALITY AS w(elem, ord)
  ON CONFLICT (gym_id, week_number) DO UPDATE
     SET program_data = EXCLUDED.program_data,
         created_by   = EXCLUDED.created_by,
         ai_generated = EXCLUDED.ai_generated,
         ai_notes     = EXCLUDED.ai_notes;

  RETURN jsonb_build_object(
    'id',          v_cycle.id,
    'gym_id',      v_cycle.gym_id,
    'name',        v_cycle.name,
    'goal',        v_cycle.goal,
    'start_week',  v_cycle.start_week,
    'week_count',  v_cycle.week_count,
    'source',      v_cycle.source,
    'created_by',  v_cycle.created_by,
    'created_at',  v_cycle.created_at,
    'reviewed_at', v_cycle.reviewed_at
  );
END;
$$;

COMMENT ON FUNCTION public.create_program_cycle(uuid, text, text, int, jsonb, text, text) IS
  'Owner-only. Atomically creates a program cycle and upserts its weekly workout_programs rows, superseding overlapping cycles of the gym. 42501 if the caller does not own the gym, 22023 on invalid input.';

-- Supabase also grants EXECUTE on new functions to anon by default, so PUBLIC alone is not enough.
REVOKE ALL ON FUNCTION public.create_program_cycle(uuid, text, text, int, jsonb, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_program_cycle(uuid, text, text, int, jsonb, text, text) TO authenticated;

-- ============================================
-- 5. Backfill: label weeks that were generated together
-- ============================================
-- Chains are built per gym in week order. new_batch is 1 whenever the previous row is not the
-- previous week or was created more than 600 seconds away (a NULL created_at never chains).

INSERT INTO public.program_cycles (gym_id, name, goal, start_week, week_count, source, created_by, created_at)
WITH ordered AS (
  SELECT wp.gym_id, wp.week_number, wp.created_at, wp.created_by,
         lag(wp.week_number) OVER w AS prev_week,
         lag(wp.created_at)  OVER w AS prev_created_at
    FROM public.workout_programs AS wp
   WHERE wp.gym_id IS NOT NULL
  WINDOW w AS (PARTITION BY wp.gym_id ORDER BY wp.week_number)
), flagged AS (
  SELECT o.*,
         CASE WHEN o.prev_week = o.week_number - 1
                AND abs(extract(epoch FROM (o.created_at - o.prev_created_at))) <= 600
              THEN 0 ELSE 1 END AS new_batch
    FROM ordered AS o
), numbered AS (
  SELECT f.*, sum(f.new_batch) OVER (PARTITION BY f.gym_id ORDER BY f.week_number) AS batch_no
    FROM flagged AS f
), batches AS (
  SELECT n.gym_id,
         min(n.week_number)                                  AS start_week,
         count(*)::int                                       AS week_count,
         min(n.created_at)                                   AS first_created_at,
         (array_agg(n.created_by ORDER BY n.week_number))[1] AS first_created_by
    FROM numbered AS n
   GROUP BY n.gym_id, n.batch_no
)
SELECT b.gym_id, b.week_count || '-Week Program', NULL, b.start_week, b.week_count,
       'backfill', b.first_created_by, b.first_created_at
  FROM batches AS b
 WHERE b.week_count BETWEEN 2 AND 12
   AND NOT EXISTS (
         SELECT 1 FROM public.program_cycles AS pc
          WHERE pc.gym_id = b.gym_id
            AND int4range(pc.start_week, pc.start_week + pc.week_count)
                && int4range(b.start_week, b.start_week + b.week_count)
       );
