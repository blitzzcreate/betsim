-- Discover tab: most-bet picks with their share of the market, and what a player's friends are on.
-- Counts open bets only (singles and parlay picks) on games that have not kicked off. Bots are left out of the crowd.

create or replace function public.get_popular() returns json
language sql stable security definer set search_path = public as $$
  with t as (
    select player_id, outcome_id from bets where status = 'pending' and outcome_id is not null
    union all
    select p.player_id, l.outcome_id from parlay_legs l join parlays p on p.id = l.parlay_id where p.status = 'pending'),
  o as (
    select o.id, o.match_id, o.market_key, o.label, o.player, o.point, o.price, o.active, t.player_id
      from t join outcomes o on o.id = t.outcome_id
      join matches m on m.id = o.match_id and m.status = 'open' and m.commence_time > now()
     where not exists (select 1 from priv.bots z where z.player_id = t.player_id)),
  mk as (select match_id, market_key, count(*) as of_bets from o group by 1, 2)
  select coalesce(json_agg(q order by q.bets desc, q.id), '[]'::json) from (
    select o.id, o.match_id, o.market_key, o.label, o.player, o.point, o.price, m.home, m.away, m.commence_time,
           count(distinct o.player_id) as players, count(*) as bets, mk.of_bets
      from o join matches m on m.id = o.match_id join mk on mk.match_id = o.match_id and mk.market_key = o.market_key
     where o.active
     group by o.id, o.match_id, o.market_key, o.label, o.player, o.point, o.price, m.home, m.away, m.commence_time, mk.of_bets
     order by count(*) desc, o.id limit 12) q $$;
revoke all on function public.get_popular() from public;
grant execute on function public.get_popular() to anon, authenticated;

-- Open picks held by the caller's friends, with the usernames on each. Player ids never leave the database.
create or replace function public.get_friend_picks(p_player uuid) returns json
language sql stable security definer set search_path = public, priv as $$
  with t as (
    select player_id, outcome_id from bets where status = 'pending' and outcome_id is not null
    union all
    select p.player_id, l.outcome_id from parlay_legs l join parlays p on p.id = l.parlay_id where p.status = 'pending')
  select coalesce(json_agg(q order by q.n desc, q.id), '[]'::json) from (
    select o.id, o.match_id, o.market_key, o.label, o.player, o.point, o.price, m.home, m.away, m.commence_time,
           count(distinct g.login_name) as n, array_agg(distinct g.login_name) as names
      from t join logins g on g.player_id = t.player_id
      join outcomes o on o.id = t.outcome_id and o.active
      join matches m on m.id = o.match_id and m.status = 'open' and m.commence_time > now()
     where t.player_id in (select priv.friends_of(p_player))
     group by o.id, m.id order by count(distinct g.login_name) desc, o.id limit 12) q $$;
revoke all on function public.get_friend_picks(uuid) from public;
grant execute on function public.get_friend_picks(uuid) to anon, authenticated;
