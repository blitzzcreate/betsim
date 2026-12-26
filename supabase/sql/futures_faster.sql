-- Futures refresh every 2 minutes instead of 5 or 10 (MLB and cricket stay at 5, soccer goes from 15 to 5). None of it uses API credits.
select cron.alter_job(jobid, schedule := v.s) from cron.job j join (values
  ('sync-nfl-futures-10m', '1-59/2 * * * *'), ('sync-kalshi-futures-nfl', '*/2 * * * *'), ('sync-kalshi-futures-nba', '1-59/2 * * * *'), ('sync-kalshi-futures-nhl', '*/2 * * * *'),
  ('sync-kalshi-futures-ncaab', '1-59/2 * * * *'), ('sync-kalshi-futures-ncaaf', '*/2 * * * *'), ('sync-kalshi-futures-soccer', '2-57/5 * * * *')) v(n, s) on v.n = j.jobname;
-- a price nobody has refreshed for 12 minutes comes off the board (was 35)
select cron.alter_job((select jobid from cron.job where jobname = 'nfl-futures-stale-guard'), schedule := '*/3 * * * *', command := $q$
  update public.outcomes o set active = false from public.matches m
   where m.id = o.match_id and m.source = 'futures' and m.sport_key ~ '^[a-z]+x:' and o.active and o.updated_at < now() - interval '12 minutes'$q$);
