-- OPTIONAL housekeeping. Run once in the Supabase SQL editor after the migrations.
-- First turn on the extension: Dashboard > Database > Extensions > pg_cron > enable.
-- 1) Expire boosts that have run out (the site also treats them as expired without this).
select cron.schedule('campus-expire-boosts', '*/15 * * * *', $$ select svc_expire_boosts() $$);
-- 2) Clear old rate-limit counters so the table stays small.
select cron.schedule('campus-purge-rate-limits', '17 * * * *', $$ select svc_purge_rate_limits() $$);
