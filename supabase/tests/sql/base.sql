-- Stand-ins for what the repo has no SQL for: the first tables and Supabase's roles. The real definitions exist only in the Supabase
-- project, so columns and types here are worked out from how the functions in supabase/sql use them.
create role anon; create role authenticated; create role service_role;
create schema priv;
set check_function_bodies = off; -- some files also define functions about tables these tests don't need
create table players (id uuid primary key default gen_random_uuid(), name text, balance numeric(12,2) not null default 100, starting_balance numeric(12,2) not null default 100, onboarded boolean default true);
create table matches (id bigint generated always as identity primary key, source text not null default 'odds_api', external_id text, sport_key text, sport text, league text, home text, away text,
  commence_time timestamptz, status text not null default 'open', result text, home_score int, away_score int, odds_updated_at timestamptz, props_updated_at timestamptz, created_at timestamptz default now());
create table outcomes (id bigint generated always as identity primary key, match_id bigint not null references matches(id), market_key text not null, label text not null, player text, point numeric,
  price numeric, book text, sel_key text, active boolean not null default true, result text, updated_at timestamptz not null default now());
create table bets (id bigint generated always as identity primary key, player_id uuid not null references players(id), match_id bigint references matches(id), outcome_id bigint references outcomes(id), pick text, market_key text,
  sel_label text, sel_player text, sel_point numeric, stake numeric(12,2) not null, odds numeric not null, status text not null default 'pending', payout numeric(30,2) not null default 0, created_at timestamptz not null default now(), settled_at timestamptz, note text, tags text[]);
create table parlays (id bigint generated always as identity primary key, player_id uuid not null references players(id), stake numeric(12,2) not null, odds numeric not null, status text not null default 'pending',
  payout numeric(30,2) not null default 0, created_at timestamptz not null default now(), settled_at timestamptz, note text, tags text[]);
create table parlay_legs (id bigint generated always as identity primary key, parlay_id bigint not null references parlays(id) on delete cascade, outcome_id bigint references outcomes(id), match_id bigint references matches(id),
  market_key text, sel_label text, sel_player text, sel_point numeric, odds numeric not null, status text not null default 'pending');
create table app_config (key text primary key, value text);
create table api_usage (day date primary key, credits int not null default 0);
create table player_limits (player_id uuid primary key, daily_limit numeric, max_bet numeric, max_legs int, break_until timestamptz);

-- ---------- test helpers ----------
create schema t;
create table t.log (id serial, kind text, what text, got text, want text);
create function t.eq(got anyelement, want anyelement, what text) returns void language sql as $$
  insert into t.log (kind, what, got, want) values (case when got is not distinct from want then 'ok' else 'FAIL' end, what, got::text, want::text) $$;
-- a bug we know about, written with the answer the README promises: listed every run, and a failure once it comes out right
create function t.known(got anyelement, want anyelement, what text) returns void language sql as $$
  insert into t.log (kind, what, got, want) values (case when got is not distinct from want then 'FAIL' else 'KNOWN BUG' end, what, got::text, want::text) $$;
-- the statement must be refused with a message like this
create function t.refused(sql text, msg text, what text) returns void language plpgsql as $$
declare e text;
begin
  begin execute sql; exception when others then e := sqlerrm; end;
  perform t.eq(coalesce(e, 'was accepted') like msg, true, what || coalesce(' [' || e || ']', ' [was accepted]'));
end $$;
create function t.player(bal numeric default 100) returns uuid language sql as $$ insert into public.players (balance, starting_balance) values (bal, bal) returning id $$;
create function t.bal(p uuid) returns numeric language sql as $$ select balance from public.players where id = p $$;
create function t.game(starts interval default '3 hours', sport text default 'basketball_nba') returns bigint language sql as $$
  insert into public.matches (home, away, sport_key, external_id, commence_time) values ('Home Team', 'Away Team', sport, gen_random_uuid()::text, now() + starts) returning id $$;
create function t.pick(m bigint, price numeric, key text default 'h2h', label text default 'Home Team', player text default null, point numeric default null) returns bigint language sql as $$
  insert into public.outcomes (match_id, market_key, label, player, point, price, book) values (m, key, label, player, point, price, 'DraftKings') returning id $$;
-- a pick at this price in a game of its own
create function t.leg(price numeric) returns bigint language sql as $$ select t.pick(t.game(), price) $$;
create function t.result(o bigint, r text) returns void language sql as $$ update public.outcomes set result = r, active = false where id = o $$;
create function t.bet(p uuid, o bigint, stake numeric, status text default 'pending', payout numeric default 0) returns bigint language sql as $$
  insert into public.bets (player_id, match_id, outcome_id, market_key, sel_label, sel_player, sel_point, stake, odds, status, payout)
    select p, match_id, id, market_key, label, player, point, stake, price, status, payout from public.outcomes where id = o returning id $$;
-- a parlay already placed; odds: its quoted price when it has picks from one game
create function t.parlay(p uuid, os bigint[], stake numeric, odds numeric default null, status text default 'pending', payout numeric default 0) returns bigint language plpgsql as $$
declare pid bigint;
begin
  insert into public.parlays (player_id, stake, odds, status, payout) values (p, stake, coalesce(odds, (select round(exp(sum(ln(price))), 4) from public.outcomes where id = any(os))), status, payout) returning id into pid;
  insert into public.parlay_legs (parlay_id, outcome_id, match_id, market_key, sel_label, sel_player, sel_point, odds) select pid, id, match_id, market_key, label, player, point, price from public.outcomes where id = any(os) order by id;
  return pid;
end $$;
create function t.paid(pid bigint) returns text language sql as $$ select status || ' ' || payout from public.parlays where id = pid $$;
