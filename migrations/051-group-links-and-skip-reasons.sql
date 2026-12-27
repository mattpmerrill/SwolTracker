-- Migration 051: group links are written only by the invite functions; a skip reason stays private
--
--   1. buddy_requests. The INSERT policy only checked that the caller was the leader, so any signed-in
--      user could insert a row that was already 'accepted' and make a stranger follow their program.
--      The UPDATE policy only checked that the caller was the member, so an invited user could point
--      the row at another leader. The app writes this table through SECURITY DEFINER functions
--      (send_member_invite, accept_group_invite), which check roles and limits, so direct INSERT and
--      UPDATE are closed. SELECT and DELETE (decline, leave) stay as they were.
--
--   2. missed_days. "Users view gym missed days" let people sharing a gym read each other's rows, and
--      with them the reason (illness, injury). The group line for today only needs to know that a day
--      was skipped, so get_gym_skipped_days returns that and nothing more. A person's own rows, with
--      their reasons, are read from the table as before.
--
--   Not changed: the MCP server and the API functions (service role).
--
-- Idempotent: DROP POLICY IF EXISTS, REVOKE, CREATE OR REPLACE.

DROP POLICY IF EXISTS "buddy_requests_insert" ON public.buddy_requests;
DROP POLICY IF EXISTS "buddy_requests_update" ON public.buddy_requests;
REVOKE INSERT, UPDATE ON public.buddy_requests FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_gym_skipped_days(p_gym_id uuid)
 RETURNS TABLE(user_id uuid, week_number integer, day_name text)
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM gym_members gm
    WHERE gm.gym_id = p_gym_id AND gm.user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT md.user_id, md.week_number, md.day_name
  FROM missed_days md
  WHERE md.gym_id = p_gym_id
    AND md.user_id IS DISTINCT FROM auth.uid();
END;
$function$;

REVOKE ALL ON FUNCTION public.get_gym_skipped_days(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_gym_skipped_days(uuid) TO authenticated;

DROP POLICY IF EXISTS "Users view gym missed days" ON public.missed_days;
