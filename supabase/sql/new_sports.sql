-- College basketball and NHL, and streaks for MLB.
-- Each new sport has its own daily cap for per-game requests (player props, alt lines), like the others.
insert into public.app_config (key, value) values ('props_budget_basketball_ncaab', 600), ('props_budget_icehockey_nhl', 800)
on conflict (key) do nothing;

-- Schedules: copies of the NBA jobs with the sport changed, so the request header never leaves the database.
--   sync-ncaab-every-30m '19,49 * * * *' {"sport":"ncaab"}   sync-ncaab-preload '19 15 * * *'
--   sync-nhl-every-30m   '7,37 * * * *'  {"sport":"nhl"}     sync-nhl-preload   '7 16 * * *'
do $$
declare c text; p text;
begin
  select command into c from cron.job where jobname = 'sync-nba-every-30m';
  select command into p from cron.job where jobname = 'sync-nba-preload';
  if c is null or p is null then raise exception 'NBA jobs not found'; end if;
  perform cron.schedule('sync-ncaab-every-30m', '19,49 * * * *', replace(c, '"sport":"nba"', '"sport":"ncaab"'));
  perform cron.schedule('sync-nhl-every-30m', '7,37 * * * *', replace(c, '"sport":"nba"', '"sport":"nhl"'));
  perform cron.schedule('sync-ncaab-preload', '19 15 * * *', replace(p, '"sport":"nba"', '"sport":"ncaab"'));
  perform cron.schedule('sync-nhl-preload', '7 16 * * *', replace(p, '"sport":"nba"', '"sport":"nhl"'));
end $$;

-- Parlay rules: hockey periods (p1-p3) are their own period, and a goal scorer pick shares a group with his goals line
CREATE OR REPLACE FUNCTION public.pick_groups(p_key text, p_player text)
 RETURNS text[] LANGUAGE plpgsql IMMUTABLE SET search_path TO 'public'
AS $function$
declare
  per text := coalesce(substring(p_key from '_(q[1-4]|h[12]|p[1-3]|1st_[0-9]_innings)$'), '');
  pl  text := coalesce(p_player, '');
  b   text;
begin
  if per <> '' then per := '_' || per; end if;
  b := regexp_replace(p_key, '_(q[1-4]|h[12]|p[1-3]|1st_[0-9]_innings)$', '');
  b := regexp_replace(b, '_alternate$', '');
  b := regexp_replace(b, '^alternate_', '');
  if b in ('h2h','h2h_3_way','spreads') then return array['side'||per]; end if;
  if b = 'totals' then return array['total'||per]; end if;
  if b = 'correct_score' then return array['side'||per, 'total'||per]; end if;
  if b = 'halftime_fulltime' then return array['side', 'side_h1']; end if;
  if b = 'team_totals' then return array['tt'||per||':'||pl]; end if;
  if b = 'total_tds' then return array['tds'||per]; end if;
  if b in ('player_anytime_td','player_1st_td','player_last_td','player_tds_over') then return array['p:'||pl||':td'||per]; end if;
  if b = 'player_pass_rush_yds' then return array['p:'||pl||':pass_yds'||per, 'p:'||pl||':rush_yds'||per]; end if;
  if b = 'player_rush_reception_yds' then return array['p:'||pl||':rush_yds'||per, 'p:'||pl||':reception_yds'||per]; end if;
  if b = 'player_pass_rush_reception_yds' then return array['p:'||pl||':pass_yds'||per, 'p:'||pl||':rush_yds'||per, 'p:'||pl||':reception_yds'||per]; end if;
  if b in ('player_points_rebounds_assists','player_double_double','player_triple_double') then return array['p:'||pl||':points', 'p:'||pl||':rebounds', 'p:'||pl||':assists']; end if;
  if b = 'player_points_rebounds' then return array['p:'||pl||':points', 'p:'||pl||':rebounds']; end if;
  if b = 'player_points_assists' then return array['p:'||pl||':points', 'p:'||pl||':assists']; end if;
  if b = 'player_rebounds_assists' then return array['p:'||pl||':rebounds', 'p:'||pl||':assists']; end if;
  if b = 'player_blocks_steals' then return array['p:'||pl||':blocks', 'p:'||pl||':steals']; end if;
  if b = 'batter_hits_runs_rbis' then return array['p:'||pl||':batter_hits', 'p:'||pl||':batter_runs_scored', 'p:'||pl||':batter_rbis']; end if;
  -- hockey: "to score" and the goals line are the same thing
  if b in ('player_goals','player_goal_scorer_anytime') then return array['p:'||pl||':goals']; end if;
  if b like 'player_%' then return array['p:'||pl||':'||substr(b, 8)||per]; end if;
  if b like 'batter_%' or b like 'pitcher_%' then return array['p:'||pl||':'||b||per]; end if;
  return array[b||per||':'||pl];
end $function$;

-- Streaks also cover baseball's batter_ and pitcher_ markets (see streaks.sql for the table)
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

-- Daily credit caps lifted (2026-12-10): every per-game and cash out cap is set far above anything a day can use.
-- The caps still exist in app_config, so one can be brought back by lowering its number. quota_reserve (the last
-- 1,500 credits of the month are never spent) is unchanged.
update public.app_config set value = 1000000
where key like 'props_budget_%' or key in ('props_daily_credit_budget', 'props_gameday_credit_budget', 'cashout_daily_credit_budget');
