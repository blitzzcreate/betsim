-- Streaks: each player's recent games (from ESPN) for every stat they have a prop on, per upcoming game.
-- Written by the "streaks" edge function (service role). The page reads it only through get_prop_streaks(),
-- which pairs the games with the books' current main line and prices. Nothing here is a prediction or an invented price:
-- vals are the stat in the player's last (up to) 10 games this season, oldest first; the line and prices are the books'.
create table if not exists public.prop_form (
  match_id bigint not null references public.matches(id) on delete cascade,
  player text not null,
  stat text not null,             -- market key without "player_" (anytime_td -> td; baseball keeps "batter_"/"pitcher_"); '' marks a player ESPN doesn't list
  vals jsonb not null default '[]'::jsonb,
  labels jsonb not null default '[]'::jsonb, -- opponent per game, "@BOS" or "TOR"
  updated_at timestamptz not null default now(),
  primary key (match_id, player, stat)
);
alter table public.prop_form enable row level security;
revoke all on public.prop_form from anon, authenticated;

-- One row per player and stat: the recent games, and the main (not alternate, whole-game) line the books price closest
-- to even right now, with its Over (or "Yes" for anytime touchdown) and Under outcomes as full rows for the bet slip.
create or replace function public.get_prop_streaks(p_matches bigint[])
returns table (match_id bigint, player text, stat text, line numeric, vals jsonb, labels jsonb, over_o jsonb, under_o jsonb)
language sql stable security definer set search_path = public as $$
  with o as (
    select x.*, case regexp_replace(x.market_key, '^player_', '') when 'anytime_td' then 'td' else regexp_replace(x.market_key, '^player_', '') end as st
    from outcomes x
    where x.match_id = any(p_matches[1:60]) and x.player is not null and x.active is not false
      and x.market_key ~ '^(player|batter|pitcher)_' and x.market_key !~ '(^alternate_|_alternate$)' and x.market_key !~ '_(q[1-4]|h[12]|p[1-3]|1st_\d_innings)$'
  ), ov as (
    select o.*, coalesce(o.point, 0.5) as ln,
      row_number() over (partition by o.match_id, o.player, o.st order by abs(o.price - 2), o.point) as rn
    from o where (o.st = 'td' and o.label = 'Yes') or (o.st <> 'td' and o.label = 'Over' and o.point is not null)
  )
  select ov.match_id, ov.player, ov.st, ov.ln, f.vals, f.labels,
    to_jsonb(ov) - 'st' - 'ln' - 'rn',
    (select to_jsonb(u) - 'st' from o u where u.match_id = ov.match_id and u.player = ov.player and u.market_key = ov.market_key and u.point = ov.point and u.label = 'Under' limit 1)
  from ov join prop_form f on f.match_id = ov.match_id and f.player = ov.player and f.stat = ov.st
  where ov.rn = 1 and jsonb_array_length(f.vals) > 0;
$$;
revoke all on function public.get_prop_streaks(bigint[]) from public;
grant execute on function public.get_prop_streaks(bigint[]) to anon, authenticated;

-- What the edge function has to look up: upcoming games (next 5 days) with player props, and each player's prop stats,
-- skipping players whose games were fetched in the last 6 hours.
create or replace function public.streaks_todo(p_sports text[])
returns table (match_id bigint, sport_key text, home text, away text, player text, stats text[])
language sql stable security definer set search_path = public as $$
  select m.id, m.sport_key, m.home, m.away, o.player,
    array_agg(distinct case regexp_replace(o.market_key, '^player_', '') when 'anytime_td' then 'td' else regexp_replace(o.market_key, '^player_', '') end)
  from matches m join outcomes o on o.match_id = m.id
  where m.status = 'open' and m.sport_key = any(p_sports) and m.commence_time > now() and m.commence_time < now() + interval '5 days'
    and o.player is not null and o.active is not false and o.player not in ('No Touchdown', 'No Scorer') and o.player !~ ' (Defense|D/ST)$'
    and o.market_key ~ '^(player|batter|pitcher)_' and o.market_key !~ '(^alternate_|_alternate$)' and o.market_key !~ '_(q[1-4]|h[12]|p[1-3]|1st_\d_innings)$'
    and not exists (select 1 from prop_form f where f.match_id = m.id and f.player = o.player and f.updated_at > now() - interval '6 hours')
  group by 1, 2, 3, 4, 5;
$$;
revoke all on function public.streaks_todo(text[]) from public, anon, authenticated;
grant execute on function public.streaks_todo(text[]) to service_role;
