-- LOCAL ONLY, AND A GUESS. This is NOT the real base schema, which is not in this repository.
-- It is the smallest set of tables, functions and cron jobs that lets the files in supabase/sql run on a throwaway database. Names come
-- from what those files, the edge functions and index.html read and write; types, defaults, keys and most function bodies are made up.
-- A clean run on top of this says the order works. It doesn't say the result matches the live database.
-- To replace it with the truth, dump the schema of the live project.

create schema priv;

-- ---------- 1. the original schema ----------
create table public.players (
  id uuid primary key, name text, balance numeric(12,2) not null default 1000, starting_balance numeric not null default 1000,
  onboarded boolean not null default false, created_at timestamptz not null default now());
create table public.matches (
  id bigint generated always as identity primary key, sport text, league text, home text, away text, status text not null default 'open', result text,
  home_score int, away_score int, source text, external_id text, sport_key text, commence_time timestamptz,
  odds_updated_at timestamptz, props_updated_at timestamptz, created_at timestamptz not null default now(),
  espn_id text, kalshi_keys text[], kalshi_pre_at timestamptz);  -- these three are used by the functions; no file here adds them
create table public.outcomes (
  id bigint generated always as identity primary key, match_id bigint not null references public.matches(id) on delete cascade,
  market_key text not null, label text not null, player text, point numeric, price numeric, prev_price numeric, price_changed_at timestamptz,
  book text, active boolean not null default true, result text, updated_at timestamptz not null default now());
create table public.bets (
  id bigint generated always as identity primary key, player_id uuid not null references public.players(id) on delete cascade,
  match_id bigint not null references public.matches(id), outcome_id bigint references public.outcomes(id), pick text, market_key text, sel_label text, sel_player text, sel_point numeric,
  stake numeric not null, odds numeric not null, status text not null default 'pending', payout numeric, created_at timestamptz not null default now(), settled_at timestamptz, note text, tags text[],
  constraint bets_status_check check (status in ('pending', 'won', 'lost', 'void')));
create table public.parlays (
  id bigint generated always as identity primary key, player_id uuid not null references public.players(id) on delete cascade,
  stake numeric not null, odds numeric not null, status text not null default 'pending', payout numeric, created_at timestamptz not null default now(), settled_at timestamptz, note text, tags text[]);
create table public.parlay_legs (
  id bigint generated always as identity primary key, parlay_id bigint not null references public.parlays(id) on delete cascade,
  outcome_id bigint references public.outcomes(id), match_id bigint not null references public.matches(id), market_key text, sel_label text, sel_player text, sel_point numeric,
  odds numeric not null, status text not null default 'pending');
create table public.line_history (
  id bigint generated always as identity primary key, match_id bigint not null references public.matches(id) on delete cascade,
  market_key text not null, label text not null, point numeric, price numeric, at timestamptz not null default now());
create table public.app_config (key text primary key, value text);
create table public.api_usage (day date primary key, credits int not null default 0);
create table public.sync_state (key text primary key, last_run_at timestamptz, last_ok_at timestamptz, last_error text, requests_remaining int);
create table public.logins (player_id uuid primary key references public.players(id) on delete cascade, login_name text unique not null);
create table public.friendships (a uuid not null references public.players(id) on delete cascade, b uuid not null references public.players(id) on delete cascade,
  status text not null default 'pending', created_at timestamptz not null default now(), primary key (a, b));
create table public.leagues (id bigint generated always as identity primary key, name text not null, code text unique);
create table public.league_members (league_id bigint not null references public.leagues(id) on delete cascade, player_id uuid not null references public.players(id) on delete cascade, primary key (league_id, player_id));
create table public.player_limits (player_id uuid primary key references public.players(id) on delete cascade, max_bet numeric, daily_limit numeric, max_legs int, break_until timestamptz);
create table public.push_subs (endpoint text primary key, player_id uuid not null references public.players(id) on delete cascade, p256dh text, auth text,
  kickoff boolean not null default true, settled boolean not null default true, lines boolean not null default false, social boolean not null default true);
create table public.notif_log (player_id uuid not null references public.players(id) on delete cascade, kind text not null, ref text not null, primary key (player_id, kind, ref));
create table public.bet_reactions (kind text not null, bet_id bigint not null, player_id uuid not null references public.players(id) on delete cascade, emoji text not null, primary key (kind, bet_id, player_id));
create table public.duels (
  id bigint generated always as identity primary key, challenger uuid not null references public.players(id) on delete cascade, opponent uuid not null references public.players(id) on delete cascade,
  kind text not null constraint duels_kind_check check (kind in ('sunday', 'week', 'pickem')), status text not null default 'pending', budget numeric not null default 0,
  starts_at timestamptz not null, ends_at timestamptz not null, winner uuid, created_at timestamptz not null default now());
create table public.duel_bets (id bigint generated always as identity primary key, duel_id bigint not null references public.duels(id) on delete cascade, player_id uuid not null,
  match_id bigint not null references public.matches(id), market_key text, sel_label text, sel_point numeric, odds numeric, stake numeric, status text not null default 'pending', payout numeric);
create table public.duel_picks (duel_id bigint not null references public.duels(id) on delete cascade, player_id uuid not null, match_id bigint not null references public.matches(id),
  team text, point numeric, status text not null default 'pending', primary key (duel_id, player_id, match_id));

create function priv.week_start(t timestamptz) returns timestamptz language sql stable as $$
  select (date_trunc('week', (t at time zone 'America/New_York') - interval '1 day') + interval '1 day') at time zone 'America/New_York' $$;
create function priv.friends_of(p uuid) returns setof uuid language sql stable as $$
  select case when a = p then b else a end from public.friendships where status = 'accepted' and p in (a, b) $$;
create function priv.uname(p uuid) returns text language sql stable as $$ select login_name from public.logins where player_id = p $$;
create function priv.results() returns table(player_id uuid, settled_at timestamptz, stake numeric, payout numeric, status text) language sql stable as $$
  select player_id, coalesce(settled_at, created_at), stake, payout, status from public.bets where status in ('won', 'lost')
  union all select player_id, coalesce(settled_at, created_at), stake, payout, status from public.parlays where status in ('won', 'lost') $$;
create function priv.stats(p_ids uuid[], p_from timestamptz, p_to timestamptz) returns table(player_id uuid, w int, l int, n int, staked numeric, profit numeric) language sql stable as $$
  select r.player_id, (count(*) filter (where r.status = 'won'))::int, (count(*) filter (where r.status = 'lost'))::int, count(*)::int, sum(r.stake), sum(r.payout - r.stake)
    from priv.results() r where (p_ids is null or r.player_id = any(p_ids)) and r.settled_at >= p_from and r.settled_at < p_to group by r.player_id $$;
create function priv.limits(p uuid) returns setof public.player_limits language sql stable as $$ select * from public.player_limits where player_id = p $$;
create function priv.staked_today(p uuid) returns numeric language sql stable as $$ select 0::numeric $$;
create function priv.check_limits() returns trigger language plpgsql as $$ begin return new; end $$;
create trigger bets_limits before insert on public.bets for each row execute function priv.check_limits();
create trigger parlays_limits before insert on public.parlays for each row execute function priv.check_limits();
create trigger legs_limits after insert on public.parlay_legs for each row execute function priv.check_limits();
create function public.outcomes_track() returns trigger language plpgsql as $$ begin return new; end $$;
create trigger outcomes_track before insert or update on public.outcomes for each row execute function public.outcomes_track();
create function priv.settle_duels() returns void language sql as $$ select $$;
create function priv.duel_score(d public.duels, p uuid) returns numeric language sql stable as $$ select 0::numeric $$;

create function public.place_outcome_bet(p_player uuid, p_outcome bigint, p_stake numeric) returns public.players language plpgsql security definer set search_path = public as $$
declare o outcomes; p players;
begin
  select * into o from outcomes where id = p_outcome and active and result is null; if not found then raise exception 'This line is gone'; end if;
  update players set balance = balance - p_stake where id = p_player and balance >= p_stake returning * into p; if not found then raise exception 'Insufficient balance'; end if;
  insert into bets (player_id, match_id, outcome_id, market_key, sel_label, sel_player, sel_point, stake, odds)
    values (p_player, o.match_id, o.id, o.market_key, o.label, o.player, o.point, p_stake, o.price);
  return p;
end $$;

-- These two are patched in place by later files (multi_sport, direct_messages, cricket, soccer), which look for exact lines of the live
-- bodies. Only those lines are known, so they are all that is here: the patches landing on this stub proves nothing about the real ones.
create function public.friend_request(p_player uuid, p_name text) returns void language plpgsql security definer set search_path = public as $$
declare t uuid;
begin
  select player_id into t from logins where login_name = lower(trim(p_name));
  if t is null then raise exception 'No player with that username'; end if;
  if t = p_player then raise exception 'That is you'; end if;
  insert into friendships (a, b) values (p_player, t) on conflict do nothing;
end $$;
create function public.due_notifications() returns table(endpoint text, p256dh text, auth text, title text, body text) language plpgsql security definer set search_path = public as $$
begin
  create temp table if not exists _n (player_id uuid, kind text, ref text, pref text, title text, body text) on commit drop;
  insert into _n select b.player_id, 'kickoff', m.id::text, 'kickoff', split_part(m.away,' ',-1) || ' @ ' || split_part(m.home,' ',-1) || ' starts in ' || '20 min', 'You have an open bet' || ' on this game.'
    from bets b join matches m on m.id = b.match_id where b.status = 'pending' and m.commence_time between now() and now() + interval '20 minutes';
  insert into _n select s.player_id, 'lines', 'new', 'lines', 'New lines', '' from push_subs s
   where exists (select 1 from matches where source = 'odds_api' and status = 'open' and created_at > now() - interval '5 minutes');
  -- social: duels
  return query select s.endpoint, s.p256dh, s.auth, n.title, n.body from _n n join push_subs s on s.player_id = n.player_id;
end $$;

insert into public.app_config (key, value) values ('quota_reserve', '1500'), ('props_daily_credit_budget', '600');

-- ---------- 2. made by migrations whose SQL was never saved here ----------
-- model_accuracy.sql only describes these; review_fixes_dec2026.sql can't be applied without them
create table public.model_checks (match_id bigint primary key references public.matches(id) on delete cascade, sport text, played_at timestamptz, built_at timestamptz, lines int);
create table public.model_check_lines (match_id bigint not null references public.matches(id) on delete cascade, sport text, played_at timestamptz, kind text, market_key text,
  model_p numeric, market_p numeric, hit int);
create table public.model_check_pairs (match_id bigint not null references public.matches(id) on delete cascade, sport text, played_at timestamptz, kind text,
  n int, model_both numeric, indep numeric, actual_both int, primary key (match_id, kind));

-- cron jobs the files copy from. The real ones hold the project's address and key; these hold neither.
select cron.schedule(n, s, format('select net.http_post(url := ''http://localhost.invalid/functions/v1/%s'', headers := jsonb_build_object(''Content-Type'',''application/json'',''Authorization'',''Bearer LOCAL-STUB''), body := ''%s''::jsonb)', f, b))
  from (values ('sync-nfl-every-30m', '*/30 * * * *', 'sync-nfl', '{}'), ('sync-futures-twice-daily', '0 */12 * * *', 'sync-futures', '{}'),
    ('sync-nba-every-30m', '11,41 * * * *', 'sync-nfl', '{"sport":"nba"}'), ('sync-nba-preload', '12 22 * * *', 'sync-nfl', '{"action":"preload","sport":"nba"}'),
    ('cricket-sync', '* * * * *', 'cricket', '{"action":"sync"}'), ('cricket-feed', '17 * * * *', 'cricket', '{"action":"feed"}')) t(n, s, f, b);
