-- BetSim game models beyond the NBA (college basketball, NHL, ...). Applied as migration sim_multi_box.
-- One row per player per finished game, stats kept as JSON so every sport shares the table. Filled by supabase/functions/game-sim
-- from ESPN's free API; read only by the service role (sim_form), never by players.
create table if not exists public.sim_box (
  sport text not null, game_id text not null, played_at timestamptz not null, season text not null,
  team_id text not null, team text not null, player_id text not null, name text not null, pos text, starter boolean not null default false,
  stats jsonb not null,
  primary key (sport, game_id, player_id)
);
create index if not exists sim_box_player on public.sim_box (sport, season, player_id, played_at desc);
create index if not exists sim_box_team on public.sim_box (sport, season, team, played_at desc);
alter table public.sim_box enable row level security;

-- Recent form: each player's per-game averages over his last p_n games this season, for players whose latest team is in p_teams.
-- recent: games among his team's last 5 (used to guess a starting goalie).
create or replace function public.sim_form(p_sport text, p_teams text[], p_n int default 20)
returns json language sql stable security definer set search_path to 'public' as $$
  with cur as (select max(season) s from sim_box where sport = p_sport),
  last_team as (select distinct on (player_id) player_id, team, name, pos from sim_box, cur where sport = p_sport and season = cur.s order by player_id, played_at desc),
  r as (select b.*, row_number() over (partition by b.player_id order by b.played_at desc) rn from sim_box b, cur
          where b.sport = p_sport and b.season = cur.s and b.player_id in (select player_id from last_team where team = any(p_teams))),
  tg as (select team, game_id from (select team, game_id, dense_rank() over (partition by team order by max(played_at) desc) k from sim_box, cur
          where sport = p_sport and season = cur.s and team = any(p_teams) group by team, game_id) z where k <= 5),
  k as (select r.player_id, e.key, avg(e.value::numeric) v from r, jsonb_each_text(r.stats) e where r.rn <= p_n and e.value ~ '^-?[0-9.]+$' group by 1, 2)
  select coalesce(json_agg(x), '[]'::json) from (
    select lt.player_id as id, lt.name, lt.team, lt.pos, count(*) as gp, max(r.played_at) as last_played,
      avg(case when r.starter then 1 else 0 end) as starter_rate,
      (select count(*) from r r2 join tg on tg.game_id = r2.game_id and tg.team = lt.team where r2.player_id = lt.player_id) as recent,
      (select json_object_agg(k.key, round(k.v, 4)) from k where k.player_id = lt.player_id) as avg
    from r join last_team lt on lt.player_id = r.player_id where r.rn <= p_n group by lt.player_id, lt.name, lt.team, lt.pos) x $$;
revoke all on function public.sim_form(text, text[], int) from public, anon, authenticated;
grant execute on function public.sim_form(text, text[], int) to service_role;
