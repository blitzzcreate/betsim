-- Profiles: total wagered (every stake, parlays and open bets included, refunded bets not) and the return on it (settled bets only).
-- Worked out from the bets each time, so it covers everyone's history. Goes with the record: the same switch hides it.
do $$ declare d text; a text := 'out := out || jsonb_build_object(''w'', w, ''l'', l,'; begin
  select pg_get_functiondef('public.get_profile'::regproc) into d;
  if position('''wagered''' in d) > 0 then return; end if;
  if position(a in d) = 0 then raise exception 'get_profile changed'; end if;
  execute replace(d, a, a || '
      ''wagered'', (select coalesce(sum(q.stake), 0) from (select stake from bets where player_id = t and status <> ''void'' union all select stake from parlays where player_id = t and status <> ''void'') q),
      ''roi'', (select round(100 * sum(r.payout - r.stake) / nullif(sum(r.stake), 0), 1) from priv.results() r where r.player_id = t),');
end $$;

-- Fix: adding a badge failed ("malformed array literal"), so the profile of anyone with a badge would not open.
do $$ declare d text; begin
  select pg_get_functiondef('public.get_profile'::regproc) into d;
  execute regexp_replace(d, 'badges := badges \|\| ''([a-z0-9]+)'';', 'badges := array_append(badges, ''\1'');', 'g');
end $$;
