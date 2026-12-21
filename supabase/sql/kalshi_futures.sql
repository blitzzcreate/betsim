-- BetSim season futures for every sport from Kalshi (and Polymarket where Kalshi has none): sync-kalshi-futures, every 5 minutes.
-- Season markets carry "<sport>x:<type>:<name>" as their sport key (nflx:..., nbax:..., nhlx:...); their prices are refreshed
-- for free, so a cash out on them accepts a price up to 25 minutes old (priv.cash_calc), like the NFL's.
insert into public.app_config (key, value) values ('futures_kalshi', '1'), ('futures_odds_api', '0') on conflict (key) do nothing;
-- futures_odds_api = 0: sync-futures no longer buys sportsbook championship prices; it only finishes grading bets already on them.

select cron.unschedule('sync-kalshi-futures-5m') where exists (select 1 from cron.job where jobname = 'sync-kalshi-futures-5m');
select cron.schedule('sync-kalshi-futures-5m', '1-59/5 * * * *',
  (select replace(command, '/sync-nfl-futures', '/sync-kalshi-futures') from cron.job where jobname = 'sync-nfl-futures-10m'));

-- One run for every sport went over the function's compute limit, so each sport has its own run, spread over the five minutes.
do $$ declare c text; s text; i int := 0; begin
  select command into c from cron.job where jobname in ('sync-kalshi-futures-5m', 'sync-kalshi-futures-nba') order by jobname limit 1;
  c := regexp_replace(c, 'body := ''[^'']*''::jsonb', $q$body := '{}'::jsonb$q$);
  foreach s in array array['nfl','nba','nhl','ncaab','ncaaf','mlb','cricket'] loop
    perform cron.schedule('sync-kalshi-futures-' || s, (i % 5) || '-59/5 * * * *', replace(c, $q$body := '{}'::jsonb$q$, $q$body := '{"sport":"$q$ || s || $q$"}'::jsonb$q$));
    i := i + 1;
  end loop;
end $$;
select cron.unschedule('sync-kalshi-futures-5m') where exists (select 1 from cron.job where jobname = 'sync-kalshi-futures-5m');

-- Safety net: if a futures sync stops, its prices come off the board instead of going stale.
select cron.unschedule('nfl-futures-stale-guard') where exists (select 1 from cron.job where jobname = 'nfl-futures-stale-guard');
select cron.schedule('nfl-futures-stale-guard', '*/10 * * * *', $q$
  update public.outcomes o set active = false from public.matches m
   where m.id = o.match_id and m.source = 'futures' and m.sport_key ~ '^[a-z]+x:' and o.active and o.updated_at < now() - interval '35 minutes'$q$);

-- Price history for the futures charts (Kalshi's daily price), cached by sync-kalshi-futures; readable by the app.
create table if not exists public.fut_history (ext text primary key, at timestamptz not null default now(), days jsonb not null default '[]'::jsonb);
alter table public.fut_history enable row level security;
drop policy if exists fut_history_read on public.fut_history;
create policy fut_history_read on public.fut_history for select using (true);
-- Every 6 hours a sport, the charts of every pick with a 2%+ chance are refreshed ahead of time.
do $$ declare c text; s text; i int := 0; begin
  select regexp_replace(command, 'body := ''[^'']*''::jsonb', $q$body := '{}'::jsonb$q$) into c from cron.job where jobname = 'sync-kalshi-futures-nba';
  foreach s in array array['nfl','nba','nhl','ncaab','ncaaf','mlb'] loop
    perform cron.schedule('kalshi-futures-warm-' || s, (7 + i * 4) || ' */6 * * *',
      replace(c, $q$body := '{}'::jsonb$q$, $q$body := '{"action":"warm","sport":"$q$ || s || $q$"}'::jsonb$q$));
    i := i + 1;
  end loop;
end $$;
