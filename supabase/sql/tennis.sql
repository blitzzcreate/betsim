-- Tennis (sport_key 'tennis'): matches and prices are written by the tennis function, in-game picks and scores by the live function,
-- titles and rankings by sync-kalshi-futures ('tennisx:...'). matches.info holds the tour, tournament, round and score by set.
-- What tennis takes part in, and what it doesn't:
--  - bots: left out. Their records compare simple rules (coin flip, favourites, home teams...) over the same sports since the start,
--    and most of the rules need a spread or a home side.
--  - duels: left out. They are played on spreads and totals; tennis has games and sets (game_spreads, total_games), not points.
--  - parlays: one pick a match, like cricket. There is no tennis model, so same-game parlays can't be priced (place_parlay's own rule).
--  - streaks, injuries, team badges: ESPN has no box score, injury list or logos for tennis. The app draws a badge from the name.
--  - live alerts: none, for the same reason. Reminders and "bet settled" work as for every sport.
--  - closing line and movers: the match winner only (outcomes_track follows h2h). ITF and Challenger matches stay out of the movers: a
--    thinly traded price jumps about, and there are dozens of them a day.
--  - cash out: yes, before and during a match, at the price of the pick's own market now (sync-nfl asks the tennis function for
--    Polymarket's and the sportsbooks' picks).
-- Safe to run again, and in any order with other files that add a sport to the same lists.
do $$ declare d text; f text; begin
  foreach f in array array['priv.bots_bet', 'priv.duel_games', 'priv.due_base'] loop -- due_base: "Learner Tien v Jakub Mensik starts in 20 min"
    select pg_get_functiondef(f::regproc) into d;
    if position('''tennis''' in d) = 0 then
      if position('(''cricket'', ''soccer''' in d) = 0 then raise exception '% changed', f; end if;
      execute replace(d, '(''cricket'', ''soccer''', '(''cricket'', ''soccer'', ''tennis''');
    end if;
  end loop;
  select pg_get_functiondef('public.get_movers'::regproc) into d;
  if position('''Challenger''' in d) = 0 then
    if position('where m.status = ''open'' and m.commence_time > now() group by' in d) = 0 then raise exception 'get_movers changed'; end if;
    execute replace(d, 'where m.status = ''open'' and m.commence_time > now() group by',
      'where m.status = ''open'' and m.commence_time > now() and not (m.sport_key is not distinct from ''tennis'' and m.info->>''tour'' in (''ITF'', ''Challenger'')) group by');
  end if;
end $$;

-- How many Challenger and ITF matches can be on the board at once (the most traded; 0 turns them off), and the sportsbook feed's daily
-- credits: three a tournament at most, and only for a main-tour match neither Kalshi nor Polymarket prices.
insert into public.app_config (key, value) values ('tennis_max_challenger', '40'), ('tennis_max_itf', '20'), ('tennis_daily_credits', '60') on conflict (key) do nothing;

-- schedules (the address and the Authorization header are copied from the cricket job, so neither is written here)
do $$ declare c text := (select command from cron.job where jobname = 'cricket-sync'); a text := substring(c from 'Bearer [A-Za-z0-9._-]+'); u text := substring(c from 'https?://[^/'']+/functions/v1/'); r record; begin
  if a is null or u is null then raise exception 'no cricket-sync job to copy the address and key from'; end if;
  for r in select * from (values ('tennis-sync','*/2 * * * *','tennis','{"action":"sync"}'), ('tennis-extras','3-58/5 * * * *','tennis','{"action":"extras"}'), ('tennis-feed','41 * * * *','tennis','{"action":"feed"}'),
      ('live-tennis','30 seconds','live','{"action":"sync","sport":"tennis"}'), ('sync-kalshi-futures-tennis','4-59/5 * * * *','sync-kalshi-futures','{"sport":"tennis"}'),
      ('kalshi-futures-warm-tennis','35 */6 * * *','sync-kalshi-futures','{"action":"warm","sport":"tennis"}')) t(n, s, f, b) loop
    perform cron.schedule(r.n, r.s, format('select net.http_post(url := %L, headers := jsonb_build_object(''Content-Type'',''application/json'',''Authorization'',%L), body := %L::jsonb, timeout_milliseconds := 140000)', u || r.f, a, r.b));
  end loop;
end $$;
