-- Duels for every sport, and a one-day duel.
-- A duel now has a sport (sport_key, the Odds API key) or none, which means every sport on the board. Duels made
-- before this change were NFL duels and stay NFL duels. The new 'day' duel gives each player $100 of duel money for
-- one day's games (US Eastern): today if a game of that sport is still to start, otherwise the next day with games.
alter table public.duels add column if not exists sport_key text;
update public.duels set sport_key = 'americanfootball_nfl' where sport_key is null and created_at < now();
alter table public.duels drop constraint if exists duels_kind_check;
alter table public.duels add constraint duels_kind_check check (kind = any (array['sunday', 'week', 'pickem', 'day']));

create or replace function priv.duel_games(d duels) returns setof matches language sql stable as $function$
  select m.* from public.matches m where m.source = 'odds_api' and (d.sport_key is null or m.sport_key = d.sport_key)
     and m.commence_time >= greatest(d.starts_at, d.created_at)
     and m.commence_time < case when d.kind in ('sunday', 'day') then d.starts_at + interval '1 day' else d.ends_at end $function$;

create or replace function priv.duel_kind(k text) returns text language sql immutable as $function$
  select case k when 'sunday' then 'Sunday duel' when 'week' then 'week-long duel' when 'day' then 'one-day duel' else 'pick''em duel' end $function$;

drop function if exists public.create_duel(uuid, text, text);
create or replace function public.create_duel(p_player uuid, p_name text, p_kind text, p_sport text default null)
 returns bigint language plpgsql security definer set search_path to 'public' as $function$
declare t uuid; d duels; et timestamp := now() at time zone 'America/New_York'; s timestamptz; sk text := nullif(p_sport, 'all');
begin
  select player_id into t from logins where login_name = lower(trim(p_name));
  if t is null or t not in (select priv.friends_of(p_player)) then raise exception 'You can only challenge a friend'; end if;
  if p_kind not in ('sunday','week','pickem','day') then raise exception 'Unknown duel type'; end if;
  if sk is not null and sk not in ('americanfootball_nfl','basketball_nba','americanfootball_ncaaf','basketball_ncaab','icehockey_nhl','baseball_mlb') then raise exception 'Unknown sport'; end if;
  if exists (select 1 from duels where status in ('pending','active') and kind = p_kind and sport_key is not distinct from sk
               and ((challenger = p_player and opponent = t) or (challenger = t and opponent = p_player))) then
    raise exception 'You already have this kind of duel going with %', lower(trim(p_name)); end if;
  d.kind := p_kind; d.created_at := now(); d.sport_key := sk;
  if p_kind = 'sunday' then
    s := (date_trunc('day', et) + make_interval(days => (7 - extract(dow from et)::int) % 7)) at time zone 'America/New_York';
    d.starts_at := s; d.ends_at := s + interval '30 hours'; d.budget := 100;
  elsif p_kind = 'day' then
    -- the first day (US Eastern) with a game of this sport still to start
    select date_trunc('day', min(m.commence_time) at time zone 'America/New_York') at time zone 'America/New_York' into s
      from matches m where m.source = 'odds_api' and m.status = 'open' and m.commence_time > now() and (sk is null or m.sport_key = sk);
    if s is null then raise exception 'No games left to play in that window'; end if;
    d.starts_at := s; d.ends_at := s + interval '30 hours'; d.budget := 100;
  else
    d.starts_at := now(); d.ends_at := priv.week_start(now()) + interval '7 days'; d.budget := case when p_kind = 'week' then 250 else 0 end;
  end if;
  if not exists (select 1 from priv.duel_games(d) g where g.status = 'open' and g.commence_time > now()) then raise exception 'No games left to play in that window'; end if;
  insert into duels (challenger, opponent, kind, budget, starts_at, ends_at, sport_key) values (p_player, t, p_kind, d.budget, d.starts_at, d.ends_at, sk) returning id into d.id;
  return d.id;
end $function$;
grant execute on function public.create_duel(uuid, text, text, text) to anon, authenticated;

create or replace function public.get_duels(p_player uuid) returns json language plpgsql security definer set search_path to 'public' as $function$
begin
  perform priv.settle_duels();
  return (select coalesce(json_agg(json_build_object('id', d.id, 'kind', d.kind, 'sport', d.sport_key, 'status', d.status, 'incoming', d.opponent = p_player, 'ends_at', d.ends_at, 'starts_at', d.starts_at, 'budget', d.budget,
      'me', priv.duel_score(d, p_player), 'them', priv.duel_score(d, case when d.challenger = p_player then d.opponent else d.challenger end),
      'won', case when d.status = 'done' then case when d.winner = p_player then 'me' when d.winner is null then 'tie' else 'them' end end) order by d.created_at desc), '[]'::json)
    from duels d where p_player in (d.challenger, d.opponent) and d.status <> 'declined' and d.created_at > now() - interval '30 days');
end $function$;

create or replace function public.get_duel(p_player uuid, p_duel bigint) returns json language plpgsql security definer set search_path to 'public' as $function$
declare d duels; o uuid;
begin
  perform priv.settle_duels();
  select * into d from duels where id = p_duel and p_player in (challenger, opponent);
  if not found then raise exception 'Duel not found'; end if;
  o := case when d.challenger = p_player then d.opponent else d.challenger end;
  return json_build_object('id', d.id, 'kind', d.kind, 'sport', d.sport_key, 'status', d.status, 'incoming', d.opponent = p_player, 'budget', d.budget, 'starts_at', d.starts_at, 'ends_at', d.ends_at,
    'won', case when d.status = 'done' then case when d.winner = p_player then 'me' when d.winner is null then 'tie' else 'them' end end,
    'me', priv.duel_score(d, p_player), 'them', priv.duel_score(d, o),
    'games_left', (select count(*) from priv.duel_games(d) g where g.status = 'open'),
    'bets', coalesce((select json_agg(json_build_object('mine', b.player_id = p_player, 'match_id', b.match_id, 'market_key', b.market_key, 'sel_label', b.sel_label, 'sel_point', b.sel_point,
        'odds', b.odds, 'stake', b.stake, 'status', b.status, 'payout', b.payout, 'home', m.home, 'away', m.away, 'commence_time', m.commence_time, 'sport_key', m.sport_key) order by m.commence_time, b.id)
      from duel_bets b join matches m on m.id = b.match_id where b.duel_id = d.id and (b.player_id = p_player or m.commence_time <= now())), '[]'::json),
    'picks', coalesce((select json_agg(json_build_object('mine', k.player_id = p_player, 'match_id', k.match_id, 'team', k.team, 'point', k.point, 'status', k.status) order by k.match_id)
      from duel_picks k join matches m on m.id = k.match_id where k.duel_id = d.id and (k.player_id = p_player or m.commence_time <= now())), '[]'::json),
    'hidden', (select count(*) from duel_bets b join matches m on m.id = b.match_id where b.duel_id = d.id and b.player_id = o and m.commence_time > now())
            + (select count(*) from duel_picks k join matches m on m.id = k.match_id where k.duel_id = d.id and k.player_id = o and m.commence_time > now()),
    'games', coalesce((select json_agg(json_build_object('id', g.id, 'sport_key', g.sport_key, 'home', g.home, 'away', g.away, 'commence_time', g.commence_time, 'status', g.status, 'home_score', g.home_score, 'away_score', g.away_score,
        'outs', (select coalesce(json_agg(json_build_object('id', x.id, 'market_key', x.market_key, 'label', x.label, 'point', x.point, 'price', x.price)), '[]'::json)
                   from outcomes x where x.match_id = g.id and x.active and x.market_key in ('h2h','spreads','totals') and g.status = 'open' and g.commence_time > now())) order by g.commence_time, g.id)
      from priv.duel_games(d) g), '[]'::json));
end $function$;
