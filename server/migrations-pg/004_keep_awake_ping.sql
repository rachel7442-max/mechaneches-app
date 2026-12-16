-- Vacation keep-awake that the app can check (user decision, Dec 2026).
-- cron-job.org calls  POST /rest/v1/rpc/keep_awake_ping  with the public key. The function takes NO input and only
-- writes "now" into keep_awake.outside_ping (one row). The public key still cannot read or change any school table.
ALTER TABLE keep_awake ADD COLUMN outside_ping TEXT;

CREATE OR REPLACE FUNCTION keep_awake_ping() RETURNS text
  LANGUAGE sql SECURITY DEFINER SET search_path = public
  AS $$ UPDATE keep_awake SET outside_ping = mech_now() WHERE id = 1 RETURNING 'ok' $$;

REVOKE ALL ON FUNCTION keep_awake_ping() FROM PUBLIC;
REVOKE ALL ON FUNCTION keep_awake_ping() FROM authenticated;
GRANT EXECUTE ON FUNCTION keep_awake_ping() TO anon;
