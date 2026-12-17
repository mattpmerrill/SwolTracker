-- Migration 048: real rate-limit windows, and user search that cannot be used to probe e-mail addresses
--
-- PART ONE: check_rate_limit window (this file section)
--   Before: the window start was
--     date_trunc('minute', now()) - (minute_of_the_hour % p_window_minutes) minutes
--   The minute of the hour is 0-59, so for any window of 60 minutes or more the modulo changes
--   nothing and the window started at the top of the CURRENT CLOCK HOUR. A limit meant as "N per day"
--   (p_window_minutes = 1440) was really N per hour, up to 24 times the stated amount.
--   After: fixed windows aligned to the Unix epoch:
--     window_start = to_timestamp(floor(epoch(now()) / (w * 60)) * (w * 60))
--   so 1440 is one UTC day (00:00 to 24:00 UTC), 60 is one clock hour, and every window that divides
--   an hour evenly (1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30) starts on the same minute as before, so
--   short windows behave exactly as they did. A window that does not divide 60 evenly (for example 7)
--   now aligns to the epoch instead of to the top of the hour; no caller uses one.
--
--   Only the window start line changed. Signature, return type, SECURITY DEFINER, the absence of a
--   SET search_path clause, the cleanup of rows older than one window, the count and the insert are
--   the LIVE body pulled on 2026-12-17 (live-schema-facts.md). The function has no identity guard in
--   its body: the caller is trusted to pass its own id. What keeps another user's limit out of reach
--   is the grant: EXECUTE is revoked from anon, authenticated and PUBLIC (migration 039) and held by
--   service_role only (api/llm.js, api/chad.js, api/_mcp-shared.js, api/checkin.js) plus the
--   SECURITY DEFINER function search_users, which passes auth.uid(). This migration re-asserts those
--   grants and adds no other.
--
--   What happens to the window that is open at the moment of deployment: nothing is rewritten.
--   Rows already in rate_limits keep their window_start (top of an hour for the old 60 and 1440
--   windows). The new count is "rows whose window_start is at or after the start of the new
--   window", so for a 1440 window every row written since 00:00 UTC today counts, which means the
--   usage already spent earlier today is carried over and counts at once. A user who used up their
--   limit across several clock hours today is refused from the first call after deployment until
--   00:00 UTC. Rows for windows that divide an hour keep counting exactly as before. Rows from
--   earlier than two windows are removed by the function's own cleanup on the next call.
--
--   How to check: run the harness in ~/.hermes/handoffs/swoltracker-2026-12/proof/w1-d/run.sh (a
--   throwaway Postgres 17 cluster), or in the SQL editor:
--     SELECT public.check_rate_limit('<user uuid>', 'probe', 3, 1440);  -- service role only
--   then look at rate_limits.window_start: it is 00:00 UTC of today.
--
-- PART TWO: search_users (appended below by the second commit)
--
-- Idempotent: CREATE OR REPLACE and REVOKE/GRANT; a second run changes nothing.

-- ============================================
-- 1. check_rate_limit: fixed epoch-aligned windows
-- ============================================

CREATE OR REPLACE FUNCTION public.check_rate_limit(p_user_id uuid, p_operation text, p_max_requests integer, p_window_minutes integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_window_start timestamptz;
  v_count int;
BEGIN
  -- Start of the current fixed window, aligned to the Unix epoch (UTC): 1440 is one UTC day,
  -- 60 is one clock hour, 15 is a quarter hour.
  v_window_start := to_timestamp(
    floor(EXTRACT(epoch FROM now()) / (p_window_minutes * 60)) * (p_window_minutes * 60)
  );

  -- Clean up old entries for this user/operation (older than 2 windows)
  DELETE FROM rate_limits
  WHERE user_id = p_user_id
    AND operation = p_operation
    AND window_start < v_window_start - (p_window_minutes * interval '1 minute');

  -- Count requests in the current window
  SELECT COALESCE(SUM(request_count), 0) INTO v_count
  FROM rate_limits
  WHERE user_id = p_user_id
    AND operation = p_operation
    AND window_start >= v_window_start;

  -- Check if over limit
  IF v_count >= p_max_requests THEN
    RETURN false;
  END IF;

  -- Record this request
  INSERT INTO rate_limits (user_id, operation, request_count, window_start)
  VALUES (p_user_id, p_operation, 1, v_window_start)
  ON CONFLICT (user_id, operation, window_start)
  DO UPDATE SET request_count = rate_limits.request_count + 1;

  RETURN true;
END;
$function$;

-- Server side only, as set by migration 039.
REVOKE EXECUTE ON FUNCTION public.check_rate_limit(uuid, text, integer, integer) FROM anon, authenticated, public;
GRANT EXECUTE ON FUNCTION public.check_rate_limit(uuid, text, integer, integer) TO service_role;
