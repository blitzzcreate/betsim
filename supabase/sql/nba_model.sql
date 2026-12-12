-- NBA game model (BetSim model): ESPN box scores, the model built for each game, same-game parlay quotes,
-- chance-to-win swings of settled bets, live chances of open bets, the Bad beat / Comeback badges and the Sim Bot.
-- Applied as migrations nba_model_tables, nba_form_by_team_name, ach_bad_beat_comeback, nba_live_chance_alerts, sim_bot, sim_bot_id_fn.
-- Same-game parlay placement and cash-out rules are in nba_sgp.sql. Runs from supabase/functions/nba-sim (cron below) and sgp.

create table if not exists public.nba_box (
  game_id text not null, played_at timestamptz not null, season text not null,
  team_id text not null, team text not null, player_id text not null, name text not null, starter boolean not null default false,
  min numeric not null default 0, pts int not null default 0, reb int not null default 0, ast int not null default 0,
  fgm int not null default 0, fga int not null default 0, tpm int not null default 0, tpa int not null default 0, ftm int not null default 0, fta int not null default 0,
  oreb int not null default 0, dreb int not null default 0, stl int not null default 0, blk int not null default 0, tov int not null default 0,
  primary key (game_id, player_id)
);
create index if not exists nba_box_player on public.nba_box (season, player_id, played_at desc);
alter table public.nba_box enable row level security;

create table if not exists public.sim_models (
  match_id bigint primary key references public.matches(id) on delete cascade,
  model jsonb not null, dists jsonb, inputs text, built_at timestamptz not null default now()
);
alter table public.sim_models enable row level security;

create table if not exists public.sgp_quotes (
  id bigserial primary key, player_id uuid not null references public.players(id) on delete cascade, match_id bigint not null,
  outcome_ids bigint[] not null, prices numeric[] not null, price numeric not null, p_joint numeric not null, lift numeric not null,
  legs jsonb, created_at timestamptz not null default now(), expires_at timestamptz not null
);
create index if not exists sgp_quotes_player on public.sgp_quotes (player_id, created_at desc);
alter table public.sgp_quotes enable row level security;

create table if not exists public.bet_swings (
  kind text not null check (kind in ('b','p')), bet_id bigint not null, player_id uuid not null references public.players(id) on delete cascade,
  hi numeric not null, lo numeric not null, hi_at numeric, lo_at numeric, series jsonb not null, computed_at timestamptz not null default now(),
  primary key (kind, bet_id)
);
create index if not exists bet_swings_player on public.bet_swings (player_id);
alter table public.bet_swings enable row level security;

create table if not exists public.bet_live_chance (
  kind text not null check (kind in ('b','p')), bet_id bigint not null, player_id uuid not null, label text not null,
  chance numeric not null, sent numeric, at timestamptz not null default now(), sent_at timestamptz,
  primary key (kind, bet_id));
alter table public.bet_live_chance enable row level security;
create index if not exists bet_live_chance_at on public.bet_live_chance (at);

-- Per-player form for the model: last 20 games this season, by the ESPN team name they last played for.
create or replace function public.nba_form(p_teams text[])
returns json language sql stable security definer set search_path to 'public' as $$
  with cur as (select max(season) s from nba_box),
  last_team as (select distinct on (player_id) player_id, team_id, team, name from nba_box, cur where season = cur.s order by player_id, played_at desc),
  r as (select b.*, row_number() over (partition by b.player_id order by b.played_at desc) rn from nba_box b, cur where b.season = cur.s and b.min > 0
          and b.player_id in (select player_id from last_team where team = any(p_teams)))
  select coalesce(json_agg(x), '[]'::json) from (
    select r.player_id as id, lt.name, lt.team, count(*) as gp, max(r.played_at) as last_played,
      avg(r.min) min, avg(r.pts) pts, avg(r.reb) reb, avg(r.ast) ast, avg(r.fgm) fgm, avg(r.fga) fga, avg(r.tpm) tpm, avg(r.tpa) tpa,
      avg(r.ftm) ftm, avg(r.fta) fta, avg(r.oreb) oreb, avg(r.dreb) dreb, avg(r.stl) stl, avg(r.blk) blk, avg(r.tov) tov,
      avg(case when r.starter then 1 else 0 end) starter_rate
    from r join last_team lt on lt.player_id = r.player_id where r.rn <= 20 group by r.player_id, lt.name, lt.team) x $$;
revoke all on function public.nba_form(text[]) from public, anon, authenticated;
grant execute on function public.nba_form(text[]) to service_role;

-- The built model for a game (team strengths, player rates, simulated stat spreads). Public: it holds no player ids of ours.
create or replace function public.get_sim_model(p_match bigint)
returns json language sql stable security definer set search_path to 'public' as $$
  select json_build_object('model', model, 'dists', dists, 'built_at', built_at) from sim_models where match_id = p_match and model ? 'home' $$;  -- (placeholders for games not modelled yet are skipped; migration get_sim_model_real_only)
grant execute on function public.get_sim_model(bigint) to anon, authenticated;

-- A player's own swings (for the replay chart and achievements)
create or replace function public.get_my_swings(p_player uuid)
returns json language sql stable security definer set search_path to 'public' as $$
  select coalesce(json_agg(json_build_object('kind', kind, 'id', bet_id, 'hi', hi, 'lo', lo, 'hi_at', hi_at, 'lo_at', lo_at, 'series', series)), '[]'::json)
    from bet_swings where player_id = p_player $$;
grant execute on function public.get_my_swings(uuid) to anon, authenticated;

-- Achievements: Bad beat (lost after the model had it at 90%+) and Comeback (won after under 10%), patched into priv.ach_now
do $$ declare d text; begin
  d := pg_get_functiondef('priv.ach_now(uuid)'::regprocedure);
  if position('''comeback''' in d) > 0 then return; end if;
  d := replace(d, $x$    (select balance >= start * 1.25 from pl) as green,$x$, $x$    (select count(*) from bet_swings w where w.player_id = p and w.hi >= 0.9 and coalesce((select status from bets where w.kind = 'b' and id = w.bet_id), (select status from parlays where w.kind = 'p' and id = w.bet_id)) = 'lost') as beat,
    (select count(*) from bet_swings w where w.player_id = p and w.lo < 0.1 and coalesce((select status from bets where w.kind = 'b' and id = w.bet_id), (select status from parlays where w.kind = 'p' and id = w.bet_id)) = 'won') as comeback,
    (select balance >= start * 1.25 from pl) as green,$x$);
  d := replace(d, $x$case when limits then 'limits' end], null)$x$, $x$case when limits then 'limits' end,
    case when beat >= 1 then 'beat' end, case when comeback >= 1 then 'comeback' end], null)$x$);
  if position('''comeback''' in d) = 0 or position('as beat' in d) = 0 then raise exception 'anchors not found'; end if;
  execute d;
end $$;

-- Push settings: the "Big swings (NBA)" switch, on by default
do $$ declare d text; begin
  d := pg_get_functiondef('public.save_push_sub(uuid,text,text,text,boolean,boolean,boolean,boolean,jsonb)'::regprocedure);
  if position('''chance''' in d) > 0 then return; end if;
  d := replace(d, $x$'ach', coalesce((p_live->>'ach')::boolean, true));$x$, $x$'ach', coalesce((p_live->>'ach')::boolean, true),
    'chance', coalesce((p_live->>'chance')::boolean, true));$x$);
  if position('''chance''' in d) = 0 then raise exception 'anchor not found'; end if;
  execute d;
end $$;

-- Sim Bot (placed by nba-sim, not by priv.bots_bet)
do $$ declare pid uuid := gen_random_uuid(); begin
  if exists (select 1 from priv.bots where key = 'sim') then return; end if;
  insert into players (id, name, balance, starting_balance, onboarded) values (pid, 'Sim Bot', 100, 100, true);
  insert into priv.bots (key, player_id, name, rule, started_at, sort)
    values ('sim', pid, 'Sim Bot', 'One NBA same-game parlay per game: the favourite covers and its top scorer goes over, at the BetSim model''s same-game price', now(), 7);
end $$;
create or replace function public.sim_bot_id() returns uuid language sql stable security definer set search_path = public, priv as $$ select player_id from priv.bots where key = 'sim' $$;
revoke all on function public.sim_bot_id() from public, anon, authenticated;
grant execute on function public.sim_bot_id() to service_role;

-- Cron (the anon key goes in the Authorization header, as for the other jobs; it is public, not a secret):
-- select cron.schedule('nba-sim-every-5m', '2-57/5 * * * *', $$ select net.http_post(url := 'https://lltcxyqoirmglgqdlrxm.supabase.co/functions/v1/nba-sim',
--   headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer <anon key>'), body := '{}'::jsonb, timeout_milliseconds := 30000) $$);
