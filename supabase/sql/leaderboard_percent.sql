-- Rankings use percentage return on each player's starting bankroll, not dollars,
-- because players start with different amounts. Each leaderboard row now carries
-- the player's starting bankroll ("start") so the page can show profit / start.
-- League "past weeks" winners and the friends list use the same percentage.
-- Duels list includes the duel budget so duel scores can be shown as a percentage of it.

drop function if exists public.get_leaderboard(uuid, text, bigint, boolean);
create function public.get_leaderboard(p_player uuid, p_period text default 'week', p_league bigint default null, p_friends boolean default false)
returns table(name text, me boolean, w integer, l integer, n integer, staked numeric, profit numeric, prev_n integer, prev_staked numeric, prev_profit numeric, start numeric)
language plpgsql stable security definer set search_path = public as $$
declare since timestamptz; ids uuid[];
begin
  since := case p_period when 'week' then priv.week_start(now())
    when 'season' then make_timestamptz(extract(year from now())::int - case when extract(month from now()) < 8 then 1 else 0 end, 8, 1, 0, 0, 0, 'America/New_York')
    else '-infinity'::timestamptz end;
  if p_league is not null then
    if not exists (select 1 from league_members where league_id = p_league and player_id = p_player) then raise exception 'You are not in this league'; end if;
    select array_agg(player_id) into ids from league_members where league_id = p_league;
  elsif p_friends then
    select array_agg(x) into ids from (select priv.friends_of(p_player) x union select p_player) q;
  end if;
  return query
  with cur as (select * from priv.stats(ids, since, 'infinity')),
       prev as (select * from priv.stats(ids, since, now() - interval '24 hours')),
       who as (select g.player_id, g.login_name from logins g where case when ids is null then g.player_id in (select c.player_id from cur c) or g.player_id = p_player else g.player_id = any(ids) end)
  select w.login_name, w.player_id = p_player, coalesce(c.w,0), coalesce(c.l,0), coalesce(c.n,0), coalesce(c.staked,0), coalesce(c.profit,0),
         coalesce(p.n,0), coalesce(p.staked,0), coalesce(p.profit,0), coalesce(nullif(pl.starting_balance, 0), 100)
    from who w join players pl on pl.id = w.player_id left join cur c on c.player_id = w.player_id left join prev p on p.player_id = w.player_id
   order by coalesce(c.profit,0) / coalesce(nullif(pl.starting_balance, 0), 100) desc, w.login_name limit 300;
end $$;
grant execute on function public.get_leaderboard(uuid, text, bigint, boolean) to anon, authenticated;

create or replace function public.get_league(p_player uuid, p_league bigint) returns json
language plpgsql stable security definer set search_path = public as $$
declare ids uuid[]; r json;
begin
  if not exists (select 1 from league_members where league_id = p_league and player_id = p_player) then raise exception 'You are not in this league'; end if;
  select array_agg(player_id) into ids from league_members where league_id = p_league;
  select json_build_object('id', l.id, 'name', l.name, 'code', l.code, 'members', cardinality(ids),
    'past', coalesce((select json_agg(json_build_object('week_start', q.ws, 'winner', q.login_name, 'profit', q.profit, 'ret', q.ret, 'me', q.player_id = p_player) order by q.ws desc)
      from (select distinct on (ws) ws, g.login_name, x.profit, round(100 * x.profit / coalesce(nullif(pl.starting_balance, 0), 100), 1) ret, x.player_id
              from (select priv.week_start(r.settled_at) ws, r.player_id, sum(r.payout - r.stake) profit from priv.results() r
                     where r.player_id = any(ids) and r.settled_at >= priv.week_start(now()) - interval '28 days' and r.settled_at < priv.week_start(now()) group by 1, 2) x
              join logins g on g.player_id = x.player_id join players pl on pl.id = x.player_id
             order by ws, x.profit / coalesce(nullif(pl.starting_balance, 0), 100) desc) q), '[]'::json))
    into r from leagues l where l.id = p_league;
  return r;
end $$;

create or replace function public.get_friends(p_player uuid) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'friends', coalesce((select json_agg(json_build_object('name', g.login_name, 'w', coalesce(s.w,0), 'l', coalesce(s.l,0), 'profit', coalesce(s.profit,0),
        'ret', round(100 * coalesce(s.profit,0) / coalesce(nullif(pl.starting_balance, 0), 100), 1),
        'open', (select count(*) from bets where player_id = f and status = 'pending') + (select count(*) from parlays where player_id = f and status = 'pending')) order by g.login_name)
      from priv.friends_of(p_player) f join logins g on g.player_id = f join players pl on pl.id = f
      left join priv.stats(null, priv.week_start(now()), 'infinity') s on s.player_id = f), '[]'::json),
    'incoming', coalesce((select json_agg(g.login_name order by x.created_at) from friendships x join logins g on g.player_id = x.a where x.b = p_player and x.status = 'pending'), '[]'::json),
    'outgoing', coalesce((select json_agg(g.login_name order by x.created_at) from friendships x join logins g on g.player_id = x.b where x.a = p_player and x.status = 'pending'), '[]'::json)) $$;

create or replace function public.get_duels(p_player uuid) returns json
language plpgsql security definer set search_path = public as $$
begin
  perform priv.settle_duels();
  return (select coalesce(json_agg(json_build_object('id', d.id, 'kind', d.kind, 'status', d.status, 'incoming', d.opponent = p_player, 'ends_at', d.ends_at, 'starts_at', d.starts_at, 'budget', d.budget,
      'me', priv.duel_score(d, p_player), 'them', priv.duel_score(d, case when d.challenger = p_player then d.opponent else d.challenger end),
      'won', case when d.status = 'done' then case when d.winner = p_player then 'me' when d.winner is null then 'tie' else 'them' end end) order by d.created_at desc), '[]'::json)
    from duels d where p_player in (d.challenger, d.opponent) and d.status <> 'declined' and d.created_at > now() - interval '30 days');
end $$;
