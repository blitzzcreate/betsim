-- Leaderboard periods are all time, this month (from the 1st, US Eastern) and this week.
-- "season" is no longer offered in the app, because every sport has its own season; it stays
-- here only for pages that were already open.
-- Each row carries its true position ("pos", null until a bet has settled) and how many players
-- are ranked ("total"). The first 300 rows are returned, plus the caller and the players around them,
-- so somebody far down the board still sees their own place.
drop function if exists public.get_leaderboard(uuid, text, bigint, boolean);
create function public.get_leaderboard(p_player uuid, p_period text default 'week', p_league bigint default null, p_friends boolean default false)
returns table(name text, me boolean, w integer, l integer, n integer, staked numeric, profit numeric, prev_n integer, prev_staked numeric, prev_profit numeric, start numeric, pos integer, total integer)
language plpgsql stable security definer set search_path = public as $$
declare since timestamptz; ids uuid[];
begin
  since := case p_period when 'week' then priv.week_start(now())
    when 'month' then date_trunc('month', now() at time zone 'America/New_York') at time zone 'America/New_York'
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
       who as (select g.player_id, g.login_name from logins g where case when ids is null then g.player_id in (select c.player_id from cur c) or g.player_id = p_player else g.player_id = any(ids) end),
       al as (select w.login_name nm, w.player_id = p_player mine, coalesce(c.w,0) cw, coalesce(c.l,0) cl, coalesce(c.n,0) cn, coalesce(c.staked,0) cs, coalesce(c.profit,0) cp,
                     coalesce(p.n,0) pn, coalesce(p.staked,0) ps, coalesce(p.profit,0) pp, coalesce(nullif(pl.starting_balance, 0), 100) st
                from who w join players pl on pl.id = w.player_id left join cur c on c.player_id = w.player_id left join prev p on p.player_id = w.player_id),
       rk as (select al.*, row_number() over (order by al.cp / al.st desc, al.nm) rn,
                     case when al.cn > 0 then (row_number() over (partition by al.cn > 0 order by round(al.cp / al.st * 100, 1) desc, al.nm))::int end ps_,
                     (count(*) filter (where al.cn > 0) over ())::int tot from al)
  select r.nm, r.mine, r.cw::int, r.cl::int, r.cn::int, r.cs, r.cp, r.pn::int, r.ps, r.pp, r.st, r.ps_, r.tot
    from rk r where r.rn <= 300 or r.mine or abs(r.ps_ - (select m.ps_ from rk m where m.mine)) <= 5
   order by r.rn;
end $$;
grant execute on function public.get_leaderboard(uuid, text, bigint, boolean) to anon, authenticated;
