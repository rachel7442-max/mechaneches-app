-- Newer Supabase projects give the public (anon) key no table rights at all. The outside keep-awake ping
-- (cron-job.org) reads this one table, so allow reading it - and nothing else. All school tables stay closed.
GRANT USAGE ON SCHEMA public TO anon;
GRANT SELECT ON TABLE keep_awake TO anon;
