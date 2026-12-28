-- UFC (sport_key 'ufc'): fights and prices are written by the ufc function, in-game picks by the live function, its long-dated
-- markets (sport_key 'ufcx:...') by sync-kalshi-futures. Safe to run again.
--
-- What UFC stays out of, and why:
--  - bots and duels (below): both play spreads and totals, which a fight doesn't have.
--  - same-game parlays: no model covers a fight, so a parlay holds one pick a fight. place_parlay already refuses a second pick from
--    one match without a model's quote.
--  - streaks and injury lists: get_prop_streaks and out_players go by player markets and by ESPN's team lists; a fight has neither.
--  - "lead change" and "close call" alerts: a fight has no running score, so live_watch has nothing to compare. Pick settled and
--    parlay alerts work as for any sport.
--  - game of the day: it goes by title odds in five team sports.
-- What works without a change: cash out (a pick is read again where it came from: Kalshi, Polymarket or a sportsbook), closing lines
-- (line_history has the winner and the rounds line), movers, records, refunds.
--
-- A draw or a no contest settles as the market it was bought on does: Kalshi and Polymarket split the winner market, which refunds it.
do $$ declare d text; f text; begin
  -- the names after 'soccer' in these lists may already include other sports, so only the start of the list is matched
  foreach f in array array['priv.bots_bet', 'priv.duel_games', 'priv.due_base'] loop
    select pg_get_functiondef(f::regproc) into d;
    if position('''ufc''' in d) = 0 then
      if position('in (''cricket'', ''soccer''' in d) = 0 then raise exception '% changed', f; end if;
      -- due_base: "Charles Oliveira v Diego Lopes starts in 20 min"
      execute replace(d, 'in (''cricket'', ''soccer''', 'in (''cricket'', ''soccer'', ''ufc''');
    end if;
  end loop;
  select pg_get_functiondef('priv.due_base'::regproc) into d;
  if position('on this fight.' in d) = 0 then
    if position('|| '' on this game.''' in d) = 0 then raise exception 'due_base changed'; end if;
    execute replace(d, '|| '' on this game.''', '|| case when m.sport_key = ''ufc'' then '' on this fight.'' else '' on this game.'' end');
  end if;
  -- "Bet won: Goes the distance: Yes", not "Bet won: Yes"
  select pg_get_functiondef('public.pick_text'::regproc) into d;
  if position('go_distance' in d) = 0 then
    if position('select trim(case when ' in d) = 0 then raise exception 'pick_text changed'; end if;
    execute replace(d, 'select trim(case when ', 'select trim(case when p_key = ''go_distance'' then ''Goes the distance: '' || p_label when ');
  end if;
end $$;

-- The sportsbooks are only asked for a winner or a rounds line neither exchange has: 2 credits a look, for every fight at once.
insert into public.app_config (key, value) values ('props_budget_ufc', '60') on conflict (key) do nothing;

-- Schedules (the Authorization header is copied from the job that runs the cricket function, so no key is written here). In-game
-- prices need no job of their own: live-every-30s covers them. In a new project, change the address first.
do $$ declare a text := substring((select command from cron.job where jobname = 'cricket-sync') from 'Bearer [A-Za-z0-9._-]+'); r record; begin
  if a is null then raise exception 'no key'; end if;
  for r in select * from (values ('ufc-sync', '4-59/5 * * * *', 'ufc', '{"action":"sync"}'), ('ufc-feed', '13,43 * * * *', 'ufc', '{"action":"feed"}'),
      ('sync-kalshi-futures-ufc', '3-58/5 * * * *', 'sync-kalshi-futures', '{"sport":"ufc"}'), ('kalshi-futures-warm-ufc', '37 */6 * * *', 'sync-kalshi-futures', '{"action":"warm","sport":"ufc"}')) t(n, s, f, b) loop
    perform cron.schedule(r.n, r.s, format('select net.http_post(url := %L, headers := jsonb_build_object(''Content-Type'',''application/json'',''Authorization'',%L), body := %L::jsonb, timeout_milliseconds := 140000)',
      'https://lltcxyqoirmglgqdlrxm.supabase.co/functions/v1/' || r.f, a, r.b));
  end loop;
end $$;
