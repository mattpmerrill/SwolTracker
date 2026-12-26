-- Migration 049: search_users returns again (fixes 048)
--
--   048 returned auth.users.email as it is. That column is varchar(255) and the function declares
--   text; RETURN QUERY does not cast, so every search raised 42804 ("Returned type character varying
--   does not match expected type text in column 3") and the app showed "No one found". The proof
--   harness for 048 had declared the column as text, so it passed.
--
--   Only the cast on that column is new. The rest of the body, the rate limit, the auth.uid() guard
--   and the grants are those of 048.
--
-- Idempotent: CREATE OR REPLACE and REVOKE/GRANT; a second run changes nothing.

CREATE OR REPLACE FUNCTION public.search_users(search_term text)
 RETURNS TABLE(user_id uuid, name text, email text, avatar text, avatar_url text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid;
  v_allowed boolean;
  v_term text;
  v_is_admin boolean;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  v_term := trim(search_term);
  -- Too short to be a useful search (and too cheap to enumerate with): nothing, not an error.
  IF v_term IS NULL OR length(v_term) < 2 THEN
    RETURN;
  END IF;
  IF length(v_term) > 50 THEN
    RAISE EXCEPTION 'Search term must be between 2 and 50 characters.';
  END IF;

  SELECT check_rate_limit(v_uid, 'user_search', 50, 60) INTO v_allowed;
  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Too many search requests. Please try again later.';
  END IF;

  v_is_admin := is_admin(v_uid);

  RETURN QUERY
  SELECT
    p.id AS user_id,
    COALESCE(p.display_name, p.name) AS name,
    CASE WHEN v_is_admin THEN u.email::text ELSE NULL END AS email,
    p.avatar,
    p.avatar_url
  FROM profiles p
  JOIN auth.users u ON u.id = p.id
  WHERE p.id IS DISTINCT FROM v_uid
    AND (
      -- names: literal, case-insensitive substring
      strpos(lower(COALESCE(p.display_name, '')), lower(v_term)) > 0
      OR strpos(lower(COALESCE(p.name, '')), lower(v_term)) > 0
      -- e-mail: the whole address for everyone; a fragment only for admins
      OR lower(u.email) = lower(v_term)
      OR (v_is_admin AND strpos(lower(COALESCE(u.email, '')), lower(v_term)) > 0)
    )
  LIMIT 20;
END;
$function$;

REVOKE ALL ON FUNCTION public.search_users(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_users(text) TO authenticated;
