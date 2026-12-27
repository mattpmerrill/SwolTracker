-- Migration 053: only a signed-in user (or the service role) can create a gym
--
--   create_user_gym checks its caller with _require_self, which compares the id it is given with
--   auth.uid(). For an anonymous caller both are NULL, so create_user_gym(NULL, ...) passed and made a
--   gym with no owner. It gave access to nobody's data, but anyone could fill the table. The app calls
--   it only after sign-in.
--
-- Idempotent: REVOKE and GRANT.

REVOKE ALL ON FUNCTION public.create_user_gym(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_user_gym(uuid, text) TO authenticated, service_role;
