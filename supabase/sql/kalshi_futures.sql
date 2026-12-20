-- BetSim season futures for every sport from Kalshi (and Polymarket where Kalshi has none): sync-kalshi-futures, every 5 minutes.
-- Season markets carry "<sport>x:<type>:<name>" as their sport key (nflx:..., nbax:..., nhlx:...); their prices are refreshed
-- for free, so a cash out on them accepts a price up to 25 minutes old (priv.cash_calc), like the NFL's.
insert into public.app_config (key, value) values ('futures_kalshi', '1'), ('futures_odds_api', '0') on conflict (key) do nothing;
-- futures_odds_api = 0: sync-futures no longer buys sportsbook championship prices; it only finishes grading bets already on them.

select cron.unschedule('sync-kalshi-futures-5m') where exists (select 1 from cron.job where jobname = 'sync-kalshi-futures-5m');
select cron.schedule('sync-kalshi-futures-5m', '1-59/5 * * * *',
  (select replace(command, '/sync-nfl-futures', '/sync-kalshi-futures') from cron.job where jobname = 'sync-nfl-futures-10m'));

-- Safety net: if a futures sync stops, its prices come off the board instead of going stale.
select cron.unschedule('nfl-futures-stale-guard') where exists (select 1 from cron.job where jobname = 'nfl-futures-stale-guard');
select cron.schedule('nfl-futures-stale-guard', '*/10 * * * *', $q$
  update public.outcomes o set active = false from public.matches m
   where m.id = o.match_id and m.source = 'futures' and m.sport_key ~ '^[a-z]+x:' and o.active and o.updated_at < now() - interval '35 minutes'$q$);
