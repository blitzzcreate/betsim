-- BetSim NFL season futures (sync-nfl-futures edge function): divisions, conferences, #1 seed, playoffs, win totals, awards, stat leaders.
-- Names of the players and coaches in ESPN's futures feed, looked up once each. Only the server reads or writes it.
create table if not exists public.espn_names (id text primary key, name text not null, at timestamptz not null default now());
alter table public.espn_names enable row level security;
revoke all on public.espn_names from anon, authenticated;

-- Refresh every 10 minutes: same call as the championship futures sync, pointed at the other function.
select cron.unschedule('sync-nfl-futures-10m') where exists (select 1 from cron.job where jobname = 'sync-nfl-futures-10m');
select cron.schedule('sync-nfl-futures-10m', '3-59/10 * * * *',
  (select replace(command, '/sync-futures', '/sync-nfl-futures') from cron.job where jobname = 'sync-futures-twice-daily'));

-- Safety net: if that sync stops, its prices come off the board instead of going stale.
select cron.unschedule('nfl-futures-stale-guard') where exists (select 1 from cron.job where jobname = 'nfl-futures-stale-guard');
select cron.schedule('nfl-futures-stale-guard', '*/10 * * * *', $q$
  update public.outcomes o set active = false from public.matches m
   where m.id = o.match_id and m.source = 'futures' and m.sport_key like 'nflx:%' and o.active and o.updated_at < now() - interval '35 minutes'$q$);
