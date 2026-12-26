-- Migration 050: people in a group see each other's name and picture, not the rest of the profile
--
--   Before: two policies let an accepted buddy, or anyone sharing a gym, read the WHOLE profile row
--   (e-mail, age, gender, body weight, goals), and RLS cannot narrow a row to some columns. People
--   sharing a gym could also read each other's sets and had a (never effective) policy for maxes, and
--   get_buddies / get_group_members returned the e-mail address.
--   After: another person's profile, sets and maxes are not readable. Name and picture come from the
--   SECURITY DEFINER functions the app already uses (get_buddies, get_group_members, get_group_role,
--   get_received_requests, get_sent_requests, search_users). The e-mail columns stay in the return
--   types, always NULL, so the app that is live while this is applied keeps working.
--
--   Kept on purpose: "View gym completions", which feeds the done / skipped line for today in a group.
--   Not changed: a person's own rows, the leader's program for members, the MCP server (service role).
--
-- Idempotent: DROP POLICY IF EXISTS and CREATE OR REPLACE.

DROP POLICY IF EXISTS "Users can view buddy profiles" ON public.profiles;
DROP POLICY IF EXISTS "Users can view gym member profiles" ON public.profiles;

DROP POLICY IF EXISTS "View gym buddy maxes" ON public.user_maxes;
DROP POLICY IF EXISTS "view_gym_buddy_maxes" ON public.user_maxes;

DROP POLICY IF EXISTS "View gym buddy logs" ON public.workout_logs;
DROP POLICY IF EXISTS "view_gym_buddy_logs" ON public.workout_logs;

CREATE OR REPLACE FUNCTION public.get_buddies(p_user_id uuid)
 RETURNS TABLE(buddy_id uuid, buddy_name text, buddy_avatar text, buddy_email text, connected_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM _require_self(p_user_id);
  RETURN QUERY
  SELECT
    CASE WHEN br.leader_id = p_user_id THEN br.member_id ELSE br.leader_id END,
    p.name,
    p.avatar,
    NULL::text,
    br.updated_at
  FROM buddy_requests br
  JOIN profiles p ON p.id = CASE WHEN br.leader_id = p_user_id THEN br.member_id ELSE br.leader_id END
  WHERE (br.leader_id = p_user_id OR br.member_id = p_user_id)
    AND br.status = 'accepted';
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_group_members(p_leader_id uuid)
 RETURNS TABLE(member_id uuid, member_name text, member_avatar text, member_avatar_url text, member_email text, joined_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Leader may list their own members; accepted members may list their group.
  IF auth.role() <> 'service_role' THEN
    IF p_leader_id IS DISTINCT FROM auth.uid()
       AND NOT EXISTS (
         SELECT 1
         FROM buddy_requests br_auth
         WHERE br_auth.leader_id = p_leader_id
           AND br_auth.member_id = auth.uid()
           AND br_auth.status = 'accepted'
       ) THEN
      RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN QUERY
  SELECT
    br.member_id,
    p.name,
    p.avatar,
    p.avatar_url,
    NULL::text,
    br.updated_at
  FROM buddy_requests br
  JOIN profiles p ON p.id = br.member_id
  WHERE br.leader_id = p_leader_id
    AND br.status = 'accepted'
  ORDER BY br.updated_at;
END;
$function$;
