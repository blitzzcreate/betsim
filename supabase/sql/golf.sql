-- Golf (sport_key 'golf'): tournaments and TGL team matches written by the golf function, futures by sync-kalshi-futures. Safe to run again.
--
-- How a field sport fits the board. A tournament is one matches row: home is the tournament, away the tour, info.kind = 'field'. Its
-- markets are ordinary outcomes with one row a golfer (market_key golf_winner, golf_top10, golf_cut, ...; player is the golfer, label says
-- what has to happen, so "Scottie Scheffler top 10" reads right everywhere). That gives it a page, bets, live bets, cash out and grading
-- with the functions every sport uses, and betting closes at the first tee time (commence_time) like any game.
-- A TGL match (the indoor team league) is an ordinary two-team match: h2h, home and away, info.kind = 'tgl'.
-- The majors months away and season markets are futures rows like every other sport's (golfx:<type>:<name>). In the week a major is on the
-- board its futures market stops selling, so nobody can hold the same golfer to win twice in one parlay.
--
-- Left out: the Kalshi markets that pay a tie 1/N of a win (round leaders, 3-balls, "winner without"). A bet here is won, lost or refunded,
-- so a dead heat could not be paid as the market pays it. Top 5/10/20 "including ties" is a plain yes or no and is offered.

-- ESPN's leaderboard for a tournament in progress, written every minute by the golf function and read by the app while it's on screen.
-- rows: [golfer, place, to par, holes played, round to par, out, next tee time]. names: how the exchanges spell a golfer -> how ESPN does.
create table if not exists public.golf_board (match_id bigint primary key references public.matches(id) on delete cascade, at timestamptz not null default now(), rows jsonb not null default '[]'::jsonb, names jsonb not null default '{}'::jsonb);
alter table public.golf_board enable row level security;
drop policy if exists golf_board_read on public.golf_board;
create policy golf_board_read on public.golf_board for select using (true);
revoke all on public.golf_board from anon, authenticated;
grant select on public.golf_board to anon, authenticated;
grant all on public.golf_board to service_role;

-- A major neither exchange lists is priced from the sportsbooks, twice a day, 1 credit each. 0 turns that off.
insert into public.app_config (key, value) values ('golf_odds_api', '1') on conflict (key) do nothing;

do $$ declare d text; begin
  -- Bots stay out: their records compare rules about spreads, totals and two-sided winners. A field has none of those, and TGL would only
  -- add a handful of matches to some of them.
  select pg_get_functiondef('priv.bots_bet'::regproc) into d;
  if position('''golf''' in d) = 0 then
    if position('not in (''cricket'', ''soccer''' in d) = 0 then raise exception 'bots_bet changed'; end if;
    execute replace(d, 'not in (''cricket'', ''soccer''', 'not in (''cricket'', ''soccer'', ''golf''');
  end if;
  -- Duels too: they are played on spreads and totals.
  select pg_get_functiondef('priv.duel_games'::regproc) into d;
  if position('''golf''' in d) = 0 then
    if position('not in (''cricket'', ''soccer''' in d) = 0 then raise exception 'duel_games changed'; end if;
    execute replace(d, 'not in (''cricket'', ''soccer''', 'not in (''cricket'', ''soccer'', ''golf''');
  end if;
  -- "The Sentry starts in 20 min", "You have 2 open bets on this tournament."; a TGL match reads like cricket ("Atlanta Drive GC v The Bay ...")
  select pg_get_functiondef('priv.due_base'::regproc) into d;
  if position('''golf''' in d) = 0 then
    if position('case when m.sport_key in (''cricket'', ''soccer''' in d) = 0 then raise exception 'due_base changed'; end if;
    if position(''' on this game.''' in d) = 0 then raise warning 'due_base: "on this game" not found, a tournament''s reminder will say "game"'; end if;
    d := replace(d, 'case when m.sport_key in (''cricket'', ''soccer''', 'case when m.sport_key = ''golf'' and m.info->>''kind'' = ''field'' then m.home when m.sport_key = ''golf'' then m.home || '' v '' || m.away when m.sport_key in (''cricket'', ''soccer''');
    execute replace(d, ''' on this game.''', 'case when m.sport_key = ''golf'' and m.info->>''kind'' = ''field'' then '' on this tournament.'' else '' on this game.'' end');
  end if;
end $$;

-- Nothing to change for the rest:
--  * the game model and same-game parlays: no golf model, so a parlay holds one pick a tournament (place_parlay already needs a same-game quote
--    for two). Picks in one field move together: a golfer who wins is also in the top 10.
--  * streaks, injuries, game of the day: they work from lists of sports golf isn't in. A golfer who withdraws is settled by the market.
--  * closing lines: line_history only keeps h2h, spreads and totals, so a TGL winner has one and a tournament pick doesn't. A field's prices
--    move all week on other golfers' withdrawals, so "beat the close" would say little.
--  * cash out: works as it is. Kalshi's picks are read again by the live function, Polymarket's by the golf function.

-- Schedules. The address and the key are read from the job that runs the cricket function, so neither is written here.
do $$ declare c text := (select command from cron.job where jobname = 'cricket-sync'); a text := substring(c from 'Bearer [A-Za-z0-9._-]+'); u text := substring(c from 'https?://[^/'']+/functions/v1/'); r record; begin
  if a is null or u is null then raise exception 'no key or address in the cricket-sync job'; end if;
  for r in select * from (values ('golf-sync', '3-58/5 * * * *', 'golf', '{"action":"sync"}'), ('golf-live', '* * * * *', 'golf', '{"action":"live"}'), ('golf-feed', '41 4,16 * * *', 'golf', '{"action":"feed"}'),
      ('sync-kalshi-futures-golf', '4-59/5 * * * *', 'sync-kalshi-futures', '{"sport":"golf"}'), ('kalshi-futures-warm-golf', '35 */6 * * *', 'sync-kalshi-futures', '{"action":"warm","sport":"golf"}')) t(n, s, f, b) loop
    perform cron.schedule(r.n, r.s, format('select net.http_post(url := %L, headers := jsonb_build_object(''Content-Type'',''application/json'',''Authorization'',%L), body := %L::jsonb, timeout_milliseconds := 140000)', u || r.f, a, r.b));
  end loop;
end $$;
