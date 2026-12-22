-- Soccer (sport_key 'soccer', every league): matches and prices are written by the soccer function, in-game picks by the live function.
do $$ declare d text; f text; begin
  -- MLS was a sport of its own for a day: it's one of soccer's leagues now
  foreach f in array array['priv.bots_bet', 'priv.duel_games', 'priv.due_base'] loop
    select pg_get_functiondef(f::regproc) into d;
    if position('soccer_usa_mls' in d) > 0 then execute replace(d, 'soccer_usa_mls', 'soccer'); end if;
  end loop;
  -- like cricket: out of the bots' records (they compare simple rules over the same sports since the start) and out of duels
  select pg_get_functiondef('priv.bots_bet'::regproc) into d;
  if position('''soccer''' in d) = 0 then
    if position('x.sport_key is distinct from ''cricket''' in d) = 0 then raise exception 'bots_bet changed'; end if;
    execute replace(d, 'x.sport_key is distinct from ''cricket''', 'coalesce(x.sport_key, '''') not in (''cricket'', ''soccer'')');
  end if;
  select pg_get_functiondef('priv.duel_games'::regproc) into d;
  if position('''soccer''' in d) = 0 then
    if position('m.sport_key is distinct from ''cricket''' in d) = 0 then raise exception 'duel_games changed'; end if;
    execute replace(d, 'm.sport_key is distinct from ''cricket''', 'coalesce(m.sport_key, '''') not in (''cricket'', ''soccer'')');
  end if;
  -- "Seattle Sounders FC v LAFC starts in 20 min"
  select pg_get_functiondef('priv.due_base'::regproc) into d;
  if position('''soccer''' in d) = 0 then
    if position('case when m.sport_key = ''cricket'' then m.home' in d) = 0 then raise exception 'due_base changed'; end if;
    execute replace(d, 'case when m.sport_key = ''cricket'' then m.home', 'case when m.sport_key in (''cricket'', ''soccer'') then m.home');
  end if;
  -- decided by the first goal, like a first touchdown: no cash out once the match starts
  select pg_get_functiondef('priv.cash_calc'::regproc) into d;
  if position('player_first_goal_scorer' in d) = 0 then
    if position('''player_first_basket'')' in d) = 0 then raise exception 'cash_calc changed'; end if;
    execute replace(d, '''player_first_basket'')', '''player_first_basket'', ''player_first_goal_scorer'')');
  end if;
end $$;
-- a yes/no pick without a player says what it is in notifications
create or replace function public.pick_text(p_player text, p_label text, p_point numeric, p_key text) returns text language sql immutable set search_path to 'public' as $function$
  select trim(case when p_key like 'btts%' then 'Both teams to score' || case when p_key like '%_h1' then ' in the 1st half' when p_key like '%_h2' then ' in the 2nd half' else '' end || ': ' || p_label
              when p_key like 'correct_score%' then replace(replace(p_label, ':', ' '), '|', ', ')
              when p_label = 'Yes' and p_player is not null then p_player
              else coalesce(p_player || ' ', '') || p_label ||
                   coalesce(' ' || case when p_key like '%spreads%' and p_point > 0 then '+' else '' end || trim_scale(p_point)::text, '') end) $function$;
-- schedules (the Authorization header is copied from the job that runs the live function, so no key is written here)
do $$ declare a text := substring((select command from cron.job where jobname = 'cricket-sync') from 'Bearer [A-Za-z0-9._-]+'); r record; begin
  if a is null then raise exception 'no key'; end if;
  perform cron.unschedule(jobname) from cron.job where jobname in ('mls-sync', 'mls-extras', 'mls-feed', 'sync-kalshi-futures-mls', 'kalshi-futures-warm-mls');
  for r in select * from (values ('soccer-sync','* * * * *','soccer','{"action":"sync"}'), ('soccer-extras','1-58/3 * * * *','soccer','{"action":"extras"}'), ('soccer-feed','7-57/10 * * * *','soccer','{"action":"feed"}'), ('live-soccer','30 seconds','live','{"action":"sync","sport":"soccer"}'),
      ('sync-kalshi-futures-soccer','7-52/15 * * * *','sync-kalshi-futures','{"sport":"soccer"}'), ('kalshi-futures-warm-soccer','31 */6 * * *','sync-kalshi-futures','{"action":"warm","sport":"soccer"}')) t(n, s, f, b) loop
    perform cron.schedule(r.n, r.s, format('select net.http_post(url := %L, headers := jsonb_build_object(''Content-Type'',''application/json'',''Authorization'',%L), body := %L::jsonb, timeout_milliseconds := 140000)',
      'https://lltcxyqoirmglgqdlrxm.supabase.co/functions/v1/' || r.f, a, r.b));
  end loop;
end $$;
