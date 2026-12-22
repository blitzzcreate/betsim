-- MLS (sport_key 'soccer_usa_mls'): matches and prices are written by the mls function, in-game picks by the live function.
do $$ declare d text; begin
  -- like cricket: out of the bots' records (they compare simple rules over the same sports since the start) and out of duels
  select pg_get_functiondef('priv.bots_bet'::regproc) into d;
  if position('soccer_usa_mls' in d) = 0 then
    if position('x.sport_key is distinct from ''cricket''' in d) = 0 then raise exception 'bots_bet changed'; end if;
    execute replace(d, 'x.sport_key is distinct from ''cricket''', 'coalesce(x.sport_key, '''') not in (''cricket'', ''soccer_usa_mls'')');
  end if;
  select pg_get_functiondef('priv.duel_games'::regproc) into d;
  if position('soccer_usa_mls' in d) = 0 then
    if position('m.sport_key is distinct from ''cricket''' in d) = 0 then raise exception 'duel_games changed'; end if;
    execute replace(d, 'm.sport_key is distinct from ''cricket''', 'coalesce(m.sport_key, '''') not in (''cricket'', ''soccer_usa_mls'')');
  end if;
  -- "Seattle Sounders FC v LAFC starts in 20 min"
  select pg_get_functiondef('priv.due_base'::regproc) into d;
  if position('soccer_usa_mls' in d) = 0 then
    if position('case when m.sport_key = ''cricket'' then m.home' in d) = 0 then raise exception 'due_base changed'; end if;
    execute replace(d, 'case when m.sport_key = ''cricket'' then m.home', 'case when m.sport_key in (''cricket'', ''soccer_usa_mls'') then m.home');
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
  for r in select * from (values ('mls-sync','3-58/5 * * * *','mls','{"action":"sync"}'), ('mls-extras','6-51/15 * * * *','mls','{"action":"extras"}'), ('mls-feed','17 * * * *','mls','{"action":"feed"}'),
      ('sync-kalshi-futures-mls','2-59/5 * * * *','sync-kalshi-futures','{"sport":"mls"}'), ('kalshi-futures-warm-mls','31 */6 * * *','sync-kalshi-futures','{"action":"warm","sport":"mls"}')) t(n, s, f, b) loop
    perform cron.schedule(r.n, r.s, format('select net.http_post(url := %L, headers := jsonb_build_object(''Content-Type'',''application/json'',''Authorization'',%L), body := %L::jsonb, timeout_milliseconds := 140000)',
      'https://lltcxyqoirmglgqdlrxm.supabase.co/functions/v1/' || r.f, a, r.b));
  end loop;
end $$;
