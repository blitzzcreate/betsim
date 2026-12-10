-- NBA, college football and MLB alongside the NFL.
-- Each sport's per-game markets (props, alt lines) get their own daily credit cap, counted here.
create table if not exists public.api_usage_sport (
  day date not null, sport text not null, props integer not null default 0, primary key (day, sport));
alter table public.api_usage_sport enable row level security;

create or replace function public.add_sport_props_usage(p_sport text, p_credits integer) returns integer
language sql security definer set search_path = public as $$
  insert into api_usage_sport (day, sport, props) values ((now() at time zone 'America/New_York')::date, p_sport, p_credits)
  on conflict (day, sport) do update set props = api_usage_sport.props + excluded.props
  returning props; $$;
revoke all on function public.add_sport_props_usage(text, integer) from public, anon, authenticated;

-- Daily caps (credits) for per-game markets. The NFL keeps props_daily_credit_budget / props_gameday_credit_budget.
insert into public.app_config (key, value) values
  ('props_budget_basketball_nba', '1400'), ('props_budget_americanfootball_ncaaf', '600'), ('props_budget_baseball_mlb', '900')
on conflict (key) do nothing;

-- Duels and the "new lines" push stay about the NFL week.
create or replace function priv.duel_games(d duels) returns setof matches language sql stable as $function$
  select m.* from public.matches m where m.source = 'odds_api' and m.sport_key = 'americanfootball_nfl' and m.commence_time >= greatest(d.starts_at, d.created_at)
     and m.commence_time < case when d.kind = 'sunday' then d.starts_at + interval '1 day' else d.ends_at end $function$;

do $do$ declare d text; begin
  d := pg_get_functiondef('public.due_notifications'::regproc);
  if position('sport_key = ''americanfootball_nfl''' in d) = 0 then
    d := replace(d, $q$where source = 'odds_api' and status = 'open' and created_at$q$,
                    $q$where source = 'odds_api' and sport_key = 'americanfootball_nfl' and status = 'open' and created_at$q$);
    execute d;
  end if;
end $do$;

-- Cash out prices game lines one sport at a time, so the picks it looks for are that sport's.
drop function if exists public.cash_wanted(text[], bigint);
create or replace function public.cash_wanted(p_markets text[], p_match bigint default null, p_sport text default null)
 returns table(outcome_id bigint, ext text, market_key text, label text, player text, point numeric)
 language sql stable security definer set search_path to 'public' as $function$
  select distinct o.id, m.external_id, o.market_key, o.label, o.player, o.point
    from (select b.outcome_id from bets b where b.status = 'pending' and b.outcome_id is not null
          union select l.outcome_id from parlay_legs l join parlays p on p.id = l.parlay_id where p.status = 'pending' and l.status = 'pending') t
    join outcomes o on o.id = t.outcome_id
    join matches m on m.id = o.match_id
   where o.market_key = any(p_markets) and m.source in ('odds_api', 'futures') and m.status = 'open' and (p_match is null or m.id = p_match)
     and (p_sport is null or m.sport_key = p_sport)
$function$;
revoke all on function public.cash_wanted(text[], bigint, text) from public, anon, authenticated;

-- Schedules (pg_cron), each a copy of the NFL job with a sport in the body:
--   sync-nba-every-30m '11,41 * * * *' {"sport":"nba"}    sync-nba-preload '12 22 * * *' {"action":"preload","sport":"nba"}
--   sync-ncaaf-every-30m '17,47 * * * *' {"sport":"ncaaf"} sync-ncaaf-preload '17 14 * * *' {"action":"preload","sport":"ncaaf"}
--   sync-mlb-every-30m '23,53 * * * *' {"sport":"mlb"}    sync-mlb-preload '22 14 * * *' {"action":"preload","sport":"mlb"}
-- A sport with no games listed (MLB until spring) checks for lines every 6 hours.

-- Parlay picks carry their sport, so bet titles read right ("Run Line", "Assists")
CREATE OR REPLACE FUNCTION public.get_my_parlays(p_player uuid)
 RETURNS TABLE(id bigint, stake numeric, odds numeric, status text, payout numeric, created_at timestamp with time zone, settled_at timestamp with time zone, legs jsonb, note text, tags text[])
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  select p.id, p.stake, p.odds, p.status, p.payout, p.created_at, p.settled_at,
    (select jsonb_agg(jsonb_build_object('market_key', l.market_key, 'sel_label', l.sel_label, 'sel_player', l.sel_player, 'sel_point', l.sel_point,
        'odds', l.odds, 'status', l.status, 'home', m.home, 'away', m.away, 'commence_time', m.commence_time, 'sport', m.sport) order by m.commence_time, l.id)
     from parlay_legs l join matches m on m.id = l.match_id where l.parlay_id = p.id), p.note, p.tags
  from parlays p where p.player_id = p_player order by p.created_at desc limit 500 $function$;

-- Same-game parlay rules for every sport (mirrors pickGroups() in index.html): innings periods; basketball combos and
-- double/triple doubles share points, rebounds and assists; batter and pitcher props are player picks.
-- pick_groups: the current version is in new_sports.sql
CREATE OR REPLACE FUNCTION public.pick_groups(p_key text, p_player text)
 RETURNS text[] LANGUAGE plpgsql IMMUTABLE SET search_path TO 'public'
AS $function$
declare
  per text := coalesce(substring(p_key from '_(q[1-4]|h[12]|1st_[0-9]_innings)$'), '');
  pl  text := coalesce(p_player, '');
  b   text;
begin
  if per <> '' then per := '_' || per; end if;
  b := regexp_replace(p_key, '_(q[1-4]|h[12]|1st_[0-9]_innings)$', '');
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
  if b like 'player_%' then return array['p:'||pl||':'||substr(b, 8)||per]; end if;
  if b like 'batter_%' or b like 'pitcher_%' then return array['p:'||pl||':'||b||per]; end if;
  return array[b||per||':'||pl];
end $function$;
