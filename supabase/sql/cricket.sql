-- Cricket (sport_key 'cricket'): written by the cricket function. matches.info holds the format, competition and live score.
alter table public.matches add column if not exists info jsonb;
-- The bots' records compare simple betting rules over the same sports since the start: cricket stays out of them.
-- (bots_bet: "and x.sport_key is distinct from 'cricket'")
do $$ declare d text; begin
  select pg_get_functiondef('priv.bots_bet'::regproc) into d;
  if position('cricket' in d) = 0 then
    if position('where x.status = ''open'' and x.commence_time > now()' in d) = 0 then raise exception 'bots_bet changed'; end if;
    execute replace(d, 'where x.status = ''open'' and x.commence_time > now()', 'where x.status = ''open'' and x.sport_key is distinct from ''cricket'' and x.commence_time > now()');
  end if;
  -- duels are played on spreads and totals, which cricket mostly doesn't have
  select pg_get_functiondef('priv.duel_games'::regproc) into d;
  if position('cricket' in d) = 0 then
    if position('where m.source = ''odds_api''' in d) = 0 then raise exception 'duel_games changed'; end if;
    execute replace(d, 'where m.source = ''odds_api''', 'where m.source = ''odds_api'' and m.sport_key is distinct from ''cricket''');
  end if;
  -- "Sri Lanka v India starts in 20 min", not "Lanka @ India"
  select pg_get_functiondef('priv.due_base'::regproc) into d;
  if position('cricket' in d) = 0 then
    if position('split_part(m.away,'' '',-1) || '' @ '' || split_part(m.home,'' '',-1) || '' starts in ''' in d) = 0 then raise exception 'due_base changed'; end if;
    execute replace(d, 'split_part(m.away,'' '',-1) || '' @ '' || split_part(m.home,'' '',-1) || '' starts in ''',
      'case when m.sport_key = ''cricket'' then m.home || '' v '' || m.away else split_part(m.away,'' '',-1) || '' @ '' || split_part(m.home,'' '',-1) end || '' starts in ''');
  end if;
end $$;
