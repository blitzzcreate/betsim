-- Game of the day: one game for everyone, picked on the server once per day (US Eastern) and kept for that day.
-- The biggest game on tonight's slate among the sports the BetSim model covers:
--   playoff games first (College Football Playoff: both teams still in the title market; NFL and NHL: after the
--   "to make the playoffs" market is decided), then top teams playing each other, from each team's chance to win
--   the title in the real futures market (Kalshi). A close game and a bigger sport break ties.
-- The app plays the picked game 10,000 times with fixed seeds, so everyone also sees the same simulation.

create table if not exists public.game_of_day (
  day date primary key,          -- US Eastern date
  match_id bigint not null references public.matches(id) on delete cascade,
  reason text,
  score numeric,
  picked_at timestamptz not null default now()
);
alter table public.game_of_day enable row level security;  -- read through get_game_of_day

create or replace function priv.pick_game_of_day(p_force boolean default false)
returns bigint language plpgsql security definer set search_path to 'public' as $$
declare d date := (now() at time zone 'America/New_York')::date; cur public.game_of_day; best record;
  -- tonight's slate: from now to 6 AM Eastern tomorrow
  slate_end timestamptz := ((d + 1)::timestamp + interval '6 hours') at time zone 'America/New_York';
begin
  select * into cur from game_of_day where day = d;
  -- kept for the day, unless that game is gone from the board
  if found and not p_force and exists (select 1 from matches where id = cur.match_id and status in ('open', 'settled')) then return cur.match_id; end if;
  with fut as (   -- each team's chance to win the title, normalised within its sport's title market, with its rank
    select f.sport_key fk, o.label team, (1 / o.price) / sum(1 / o.price) over (partition by f.id) p,
           row_number() over (partition by f.id order by o.price) rk
      from matches f join outcomes o on o.match_id = f.id and o.active and o.market_key = 'outrights'
     where f.source = 'futures' and f.status = 'open' and f.sport_key in ('nflx:champ:sb', 'nbax:champ:title', 'nhlx:champ:cup', 'ncaafx:champ:title', 'ncaabx:champ:title')
  ), sp as (
    select * from (values ('americanfootball_nfl', 'nflx:champ:sb', 'Super Bowl', 1.3, 'nflx:playoffs'), ('basketball_nba', 'nbax:champ:title', 'NBA title', 1.0, null),
      ('icehockey_nhl', 'nhlx:champ:cup', 'Stanley Cup', 0.85, 'nhlx:playoffs:all'), ('americanfootball_ncaaf', 'ncaafx:champ:title', 'national title', 1.15, null),
      ('basketball_ncaab', 'ncaabx:champ:title', 'national title', 0.85, null)) v(sport_key, fk, title, w, po)
  ), g as (
    select m.id, m.home, m.away, m.sport_key, m.commence_time, sp.title, sp.w,
           coalesce(fh.p, 0) ph, coalesce(fa.p, 0) pa, fh.rk rh, fa.rk ra,
           case when m.sport_key = 'americanfootball_ncaaf' then fh.p is not null and fa.p is not null
                when sp.po is not null then m.commence_time > (select max(commence_time) from matches where source = 'futures' and sport_key = sp.po)
                else false end playoff,
           (select abs(1 / a.price - 1 / h.price) from outcomes a, outcomes h where a.match_id = m.id and h.match_id = m.id and a.active and h.active
              and a.market_key = 'h2h' and h.market_key = 'h2h' and a.label = m.away and h.label = m.home limit 1) gap
      from matches m join sp on sp.sport_key = m.sport_key
      left join fut fh on fh.fk = sp.fk and fh.team = m.home left join fut fa on fa.fk = sp.fk and fa.team = m.away
     where m.source = 'odds_api' and m.status = 'open' and m.commence_time > now() + interval '15 minutes' and m.commence_time < slate_end
       and exists (select 1 from outcomes o where o.match_id = m.id and o.active and o.market_key = 'h2h')
  )
  select g.*, (case when playoff then 3 else 1 end) * w * (sqrt(ph * pa) + 0.05 * greatest(ph, pa) + 0.002) * (1.15 - 0.3 * least(coalesce(gap, 0.5), 1)) score,
         case when playoff and sport_key = 'americanfootball_ncaaf' then 'College Football Playoff'
              when playoff then initcap(split_part(sport_key, '_', 2)) || ' playoffs'
              when rh is not null and ra is not null and greatest(rh, ra) <= 3 then 'Two of the top 3 ' || title || ' favourites'
              when rh is not null and ra is not null and greatest(rh, ra) <= 5 then 'Two of the top 5 ' || title || ' favourites'
              when rh is not null and ra is not null and greatest(rh, ra) <= 10 then 'Two of the top 10 ' || title || ' favourites'
              when least(coalesce(rh, 999), coalesce(ra, 999)) <= 5 then 'A top-5 ' || title || ' favourite in action'
              else 'Tonight’s closest big game' end reason
    into best from g order by score desc, gap nulls last, id limit 1;
  if best.id is null then return null; end if;
  insert into game_of_day (day, match_id, reason, score) values (d, best.id, best.reason, round(best.score::numeric, 5))
    on conflict (day) do update set match_id = excluded.match_id, reason = excluded.reason, score = excluded.score, picked_at = now();
  return best.id;
end $$;

-- today's pick, picking it first if the day has none yet
create or replace function public.get_game_of_day()
returns json language plpgsql security definer set search_path to 'public' as $$
declare r public.game_of_day; d date := (now() at time zone 'America/New_York')::date;
begin
  select * into r from game_of_day where day = d;
  if not found then perform priv.pick_game_of_day(); select * into r from game_of_day where day = d; end if;
  if not found then return null; end if;
  return json_build_object('day', r.day, 'match_id', r.match_id, 'reason', r.reason);
end $$;

revoke all on function priv.pick_game_of_day(boolean) from public, anon, authenticated;
revoke all on function public.get_game_of_day() from public;
grant execute on function public.get_game_of_day() to anon, authenticated;

-- picked shortly after midnight Eastern, and checked hourly (a game pulled from the board is replaced)
select cron.unschedule('game-of-day') where exists (select 1 from cron.job where jobname = 'game-of-day');
select cron.schedule('game-of-day', '7 * * * *', $$select priv.pick_game_of_day()$$);

-- ---------- the model's public record (migration game_of_day_record) ----------
-- The model's call on each game of the day: the side that won more of its 10,000 games, played by game-sim (action "gotd",
-- every 20 minutes until tip-off) exactly as the app plays it, so the record matches the card people saw. Graded on the final score.
alter table public.game_of_day add column if not exists model_side text check (model_side in ('home', 'away')),
  add column if not exists model_wins int, add column if not exists model_n int, add column if not exists model_built_at timestamptz, add column if not exists model_at timestamptz;
-- get_game_of_day() also returns record { w, l, month } (this US Eastern month) and last { day, home, away, side, pct, won, hs, as }:
-- and side, pct: the model's saved call on today's game (null until it is made), for the card once the game has started.
-- see the live definition (select pg_get_functiondef('public.get_game_of_day()'::regprocedure)).
-- cron: game-sim-gotd-20m at 11,31,51 past each hour posts {"action":"gotd"} to game-sim (auth copied from an existing job, never stored here)
