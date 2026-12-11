-- Cash out (superseded: cash_calc and cash_out now live in cash_out_guard.sql)
-- Cash out: close an open bet early for an amount worked out from a real, current sportsbook price.
--   offer = stake x the odds you took / the price now, less a fee (app_config.cashout_fee_pct, default 5%)
-- A price is only ever one that The Odds API returned for the exact same pick. No price means no offer.
-- Prices come from the regular sync (outcomes) or from an on-demand check (cash_prices), whichever is newer.

create table if not exists public.cash_prices (
  outcome_id bigint primary key references public.outcomes(id) on delete cascade,
  price numeric, book text, reason text, detail text, at timestamptz not null default now());
alter table public.cash_prices enable row level security;
create table if not exists public.cash_refresh (key text primary key, at timestamptz not null default now());
alter table public.cash_refresh enable row level security;

alter table public.api_usage add column if not exists cashout integer not null default 0;
insert into public.app_config (key, value) values ('cashout_daily_credit_budget', '300'), ('cashout_fee_pct', '5') on conflict (key) do nothing;

alter table public.bets drop constraint if exists bets_status_check;
alter table public.bets add constraint bets_status_check check (status = any (array['pending','won','lost','void','cashed']));

-- ---------- pricing ----------
-- Futures (championship winners) cash out the same way. Their price is checked at most every 10 minutes.
drop function if exists priv.cash_legs(uuid, text, bigint);
create or replace function priv.cash_legs(p_player uuid, p_kind text, p_id bigint)
returns table(stake numeric, bet_status text, outcome_id bigint, match_id bigint, market_key text, odds numeric, leg_status text,
              mstatus text, msource text, commence_time timestamptz, ext text, odds_at timestamptz, props_at timestamptz, sport_key text)
language sql stable set search_path = public, priv as $$
  select b.stake, b.status, b.outcome_id, b.match_id, b.market_key, b.odds, 'pending'::text, m.status, m.source, m.commence_time, m.external_id, m.odds_updated_at, m.props_updated_at, m.sport_key
    from public.bets b join public.matches m on m.id = b.match_id
   where p_kind = 'single' and b.id = p_id and b.player_id = p_player
  union all
  select p.stake, p.status, l.outcome_id, l.match_id, l.market_key, l.odds, l.status, m.status, m.source, m.commence_time, m.external_id, m.odds_updated_at, m.props_updated_at, m.sport_key
    from public.parlays p join public.parlay_legs l on l.parlay_id = p.id join public.matches m on m.id = l.match_id
   where p_kind = 'parlay' and p.id = p_id and p.player_id = p_player
$$;

-- Returns { ok, amount, full, at, fresh, fee } or { ok:false, reason, detail, at, fresh }, plus "need": the picks whose price is too old to confirm on.
-- A price is fresh for 60 seconds once a game has started and for 10 minutes before kickoff (p_grace adds a few seconds while an offer is on screen).
create or replace function priv.cash_calc(p_player uuid, p_kind text, p_id bigint, p_grace integer default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r record; o public.outcomes; cp public.cash_prices;
  n int := 0; pend int := 0; stake numeric; full_odds numeric := 1; now_odds numeric := 1; fee numeric; amount numeric;
  about boolean := true; fresh boolean := true; oldest timestamptz; reason text; detail text; rat timestamptz;
  need jsonb := '[]'::jsonb; live boolean; featured boolean; isfresh boolean; usable boolean; fut boolean;
  oat timestamptz; oprice numeric; oreason text; odetail text;
begin
  fee := coalesce((select value::numeric from app_config where key = 'cashout_fee_pct'), 5) / 100;
  for r in select * from priv.cash_legs(p_player, p_kind, p_id) loop
    n := n + 1; stake := r.stake;
    if r.bet_status <> 'pending' then return jsonb_build_object('ok', false, 'reason', 'settled'); end if;
    if r.leg_status = 'lost' then return jsonb_build_object('ok', false, 'reason', 'lost'); end if;
    if r.leg_status = 'void' then continue; end if;
    full_odds := full_odds * r.odds;
    if r.leg_status = 'won' then continue; end if;
    fut := r.msource = 'futures' and r.market_key = 'outrights';
    if r.outcome_id is null or not (fut or (r.msource = 'odds_api' and r.market_key <> 'outrights')) then return jsonb_build_object('ok', false, 'reason', 'unsupported'); end if;
    if r.mstatus <> 'open' then return jsonb_build_object('ok', false, 'reason', 'grading'); end if;
    pend := pend + 1;
    live := r.commence_time <= now() and not fut; featured := fut or r.market_key in ('h2h','spreads','totals');
    select * into o from outcomes where id = r.outcome_id;
    select * into cp from cash_prices where outcome_id = r.outcome_id;
    -- what the regular sync last saw
    if o.active then oat := o.updated_at; oprice := o.price; oreason := null; odetail := null;
    else oat := coalesce(case when featured then r.odds_at else r.props_at end, o.updated_at); oprice := null; oreason := 'no_line'; odetail := null; end if;
    -- a newer on-demand check wins
    if cp.outcome_id is not null and cp.at >= oat then
      oat := cp.at; oprice := cp.price; odetail := cp.detail; oreason := case when cp.price is null then coalesce(cp.reason, 'no_line') end;
    end if;
    -- NFL season futures are refreshed by their own free sync every 10 minutes, so there is nothing to ask for on demand
    isfresh := oat > now() - make_interval(secs => (case when live then 60 when fut and r.sport_key like 'nflx:%' then 1500 else 600 end) + p_grace);
    -- a price from before kickoff says nothing about a game in progress
    usable := oat > case when live then greatest(r.commence_time, now() - interval '40 minutes') when fut then now() - interval '26 hours' else now() - interval '12 hours' end;
    if not isfresh then
      fresh := false;
      need := need || jsonb_build_object('outcome_id', r.outcome_id, 'match_id', r.match_id, 'ext', r.ext, 'market_key', r.market_key, 'live', live, 'sport_key', r.sport_key);
    end if;
    if not usable then about := false;
    elsif oprice is null or oprice <= 1 then
      if reason is null then reason := coalesce(oreason, 'no_line'); detail := odetail; rat := oat; end if;
    else now_odds := now_odds * oprice; oldest := least(coalesce(oldest, oat), oat);
    end if;
  end loop;
  if n = 0 then return jsonb_build_object('ok', false, 'reason', 'gone'); end if;
  if pend = 0 then return jsonb_build_object('ok', false, 'reason', 'grading'); end if;
  if reason is not null then return jsonb_build_object('ok', false, 'reason', reason, 'detail', detail, 'at', rat, 'fresh', fresh, 'need', need); end if;
  if not about then return jsonb_build_object('ok', false, 'reason', 'tap', 'fresh', false, 'need', need); end if;
  amount := round(stake * full_odds / now_odds * (1 - fee), 2);
  if amount < 0.01 then return jsonb_build_object('ok', false, 'reason', 'low', 'fresh', fresh, 'need', need); end if;
  return jsonb_build_object('ok', fresh, 'amount', amount, 'full', round(stake * full_odds, 2), 'stake', stake, 'at', oldest, 'fresh', fresh, 'fee', fee * 100, 'need', need);
end $$;

-- What each open bet could be cashed out for, from prices already saved. Costs no API credits.
create or replace function public.get_cash_values(p_player uuid) returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(v), '[]'::json) from (
    select (priv.cash_calc(p_player, 'single', b.id) - 'need') || jsonb_build_object('id', b.id::text) v
      from bets b join matches m on m.id = b.match_id
     where b.player_id = p_player and b.status = 'pending' and b.outcome_id is not null and m.source in ('odds_api', 'futures')
    union all
    select (priv.cash_calc(p_player, 'parlay', p.id) - 'need') || jsonb_build_object('id', 'p' || p.id)
      from parlays p where p.player_id = p_player and p.status = 'pending') t
$$;
revoke all on function public.get_cash_values(uuid) from public;
grant execute on function public.get_cash_values(uuid) to anon, authenticated;

-- Confirm a cash out. p_expect is the whole-bet offer the player saw; p_mode says what to do if the price has moved since:
--   'ask' (default) any change is sent back for a new confirm · 'higher' a better offer is taken · 'pct2' also up to 2% lower.
-- p_pct cashes out part of the bet: that share is settled now and the rest stays open at the original odds.
create or replace function public.cash_out(p_player uuid, p_kind text, p_id bigint, p_pct numeric, p_expect numeric, p_mode text default 'ask')
returns json language plpgsql security definer set search_path = public as $$
declare c jsonb; st numeric; amt numeric; cs numeric; pay numeric; bal numeric; nid bigint;
begin
  if p_kind = 'parlay' then select stake into st from parlays where id = p_id and player_id = p_player and status = 'pending' for update;
  else select stake into st from bets where id = p_id and player_id = p_player and status = 'pending' for update; end if;
  if not found then raise exception 'This bet has already settled'; end if;
  c := priv.cash_calc(p_player, p_kind, p_id, 30);
  if not coalesce((c->>'ok')::boolean, false) then
    return json_build_object('ok', false, 'reason', coalesce(c->>'reason', 'expired'), 'detail', c->>'detail');
  end if;
  amt := (c->>'amount')::numeric;
  if p_expect is null
     or (coalesce(p_mode, 'ask') not in ('higher', 'pct2') and amt <> p_expect)
     or (p_mode = 'higher' and amt < p_expect)
     or (p_mode = 'pct2' and amt < round(p_expect * 0.98, 2)) then
    return json_build_object('ok', false, 'changed', true, 'amount', amt, 'full', (c->>'full')::numeric);
  end if;
  cs := round(st * least(greatest(coalesce(p_pct, 100), 1), 100) / 100, 2);
  if cs < 0.01 or st - cs < 0.01 then cs := st; end if;
  pay := round(amt * cs / st, 2);
  if cs = st then
    if p_kind = 'parlay' then update parlays set status = 'cashed', payout = pay, settled_at = now() where id = p_id;
    else update bets set status = 'cashed', payout = pay, settled_at = now() where id = p_id; end if;
  else
    perform set_config('betsim.split', '1', true); -- the cashed-out share is a new row, not a new bet: staking limits don't apply
    if p_kind = 'parlay' then
      update parlays set stake = st - cs where id = p_id;
      insert into parlays (player_id, stake, odds, status, payout, created_at, settled_at, note, tags)
        select player_id, cs, odds, 'cashed', pay, created_at, now(), note, tags from parlays where id = p_id returning id into nid;
      insert into parlay_legs (parlay_id, outcome_id, match_id, market_key, sel_label, sel_player, sel_point, odds, status)
        select nid, outcome_id, match_id, market_key, sel_label, sel_player, sel_point, odds, status from parlay_legs where parlay_id = p_id order by id;
    else
      update bets set stake = st - cs where id = p_id;
      insert into bets (player_id, match_id, pick, stake, odds, status, payout, created_at, outcome_id, market_key, sel_label, sel_player, sel_point, settled_at, note, tags)
        select player_id, match_id, pick, cs, odds, 'cashed', pay, created_at, outcome_id, market_key, sel_label, sel_player, sel_point, now(), note, tags from bets where id = p_id;
    end if;
    perform set_config('betsim.split', '', true);
  end if;
  update players set balance = balance + pay where id = p_player returning balance into bal;
  return json_build_object('ok', true, 'paid', pay, 'stake', cs, 'left', st - cs, 'balance', bal);
end $$;
revoke all on function public.cash_out(uuid, text, bigint, numeric, numeric, text) from public;
grant execute on function public.cash_out(uuid, text, bigint, numeric, numeric, text) to anon, authenticated;

-- Staking limits skip the row a part cash out creates
create or replace function priv.check_limits() returns trigger
language plpgsql security definer set search_path = public as $$
declare r public.player_limits; s numeric;
begin
  if coalesce(current_setting('betsim.split', true), '') = '1' then return new; end if;
  if tg_table_name = 'parlay_legs' then
    select l.* into r from priv.limits((select player_id from parlays where id = new.parlay_id)) l;
    if r.max_legs is not null and (select count(*) from parlay_legs where parlay_id = new.parlay_id) > r.max_legs then
      raise exception 'Your limit is % picks per parlay', r.max_legs; end if;
    return new;
  end if;
  select l.* into r from priv.limits(new.player_id) l;
  if r.player_id is null then return new; end if;
  if r.break_until is not null and r.break_until > now() then
    raise exception 'You are on a break until %', to_char(r.break_until at time zone 'America/New_York', 'Dy Mon FMDD, FMHH12:MI AM') || ' ET'; end if;
  if r.max_bet is not null and new.stake > r.max_bet then raise exception 'Your limit is $% per bet', trim_scale(r.max_bet); end if;
  if r.daily_limit is not null then
    s := priv.staked_today(new.player_id);
    if s + new.stake > r.daily_limit then raise exception 'Daily stake limit reached — $% left today', trim_scale(greatest(r.daily_limit - s, 0)); end if;
  end if;
  return new;
end $$;

-- ---------- helpers for the sync-nfl function (service role only) ----------
create or replace function public.cash_need(p_player uuid, p_kind text, p_id bigint) returns jsonb
language sql stable security definer set search_path = public as $$ select priv.cash_calc(p_player, p_kind, p_id) $$;

-- One paid price check per market per minute, however many players ask
create or replace function public.cash_claim(p_key text, p_secs integer) returns boolean
language plpgsql security definer set search_path = public as $$
declare ok boolean;
begin
  insert into cash_refresh (key, at) values (p_key, now())
  on conflict (key) do update set at = now() where cash_refresh.at < now() - make_interval(secs => p_secs)
  returning true into ok;
  return coalesce(ok, false);
end $$;

-- Every pick in an open bet or parlay on these markets, so one check prices them all
create or replace function public.cash_wanted(p_markets text[], p_match bigint default null)
returns table(outcome_id bigint, ext text, market_key text, label text, player text, point numeric)
language sql stable security definer set search_path = public as $$
  select distinct o.id, m.external_id, o.market_key, o.label, o.player, o.point
    from (select b.outcome_id from bets b where b.status = 'pending' and b.outcome_id is not null
          union select l.outcome_id from parlay_legs l join parlays p on p.id = l.parlay_id where p.status = 'pending' and l.status = 'pending') t
    join outcomes o on o.id = t.outcome_id
    join matches m on m.id = o.match_id
   where o.market_key = any(p_markets) and m.source in ('odds_api', 'futures') and m.status = 'open' and (p_match is null or m.id = p_match)
$$;

create or replace function public.cash_store(p_rows jsonb) returns integer
language sql security definer set search_path = public as $$
  with x as (select * from jsonb_to_recordset(p_rows) as t(outcome_id bigint, price numeric, book text, reason text, detail text)),
  u as (insert into cash_prices (outcome_id, price, book, reason, detail, at)
          select outcome_id, price, book, reason, detail, now() from x
        on conflict (outcome_id) do update set price = excluded.price, book = excluded.book, reason = excluded.reason, detail = excluded.detail, at = excluded.at
        returning 1)
  select count(*)::int from u;
$$;

create or replace function public.add_cashout_usage(p_credits integer) returns integer
language sql security definer set search_path = public as $$
  insert into api_usage (day, credits, cashout) values (current_date, 0, p_credits)
  on conflict (day) do update set cashout = api_usage.cashout + excluded.cashout
  returning cashout;
$$;

-- Finished games with a cashed-out bet whose pick hasn't been graded yet (for "what happened next")
create or replace function public.cashed_ungraded() returns setof bigint
language sql stable security definer set search_path = public as $$
  select distinct b.match_id from bets b join outcomes o on o.id = b.outcome_id join matches m on m.id = b.match_id
   where b.status = 'cashed' and o.result is null and m.status = 'settled' and m.source = 'odds_api'
$$;

do $$ declare f text; begin
  foreach f in array array['cash_need(uuid, text, bigint)', 'cash_claim(text, integer)', 'cash_wanted(text[], bigint)', 'cash_store(jsonb)', 'add_cashout_usage(integer)', 'cashed_ungraded()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- ---------- a cashed-out bet in records and history ----------
-- Leaderboards, records and profiles count a cash out as a win when it returned at least the stake, otherwise a loss.
create or replace function priv.results()
returns table(player_id uuid, settled_at timestamptz, stake numeric, payout numeric, status text)
language sql stable as $$
  select player_id, coalesce(settled_at, created_at), stake, payout, case when status = 'cashed' then case when payout >= stake then 'won' else 'lost' end else status end
    from public.bets where status in ('won','lost','cashed')
  union all
  select player_id, coalesce(settled_at, created_at), stake, payout, case when status = 'cashed' then case when payout >= stake then 'won' else 'lost' end else status end
    from public.parlays where status in ('won','lost','cashed')
$$;

-- final_result: how the pick itself ended, which for a cashed-out bet shows what letting it ride would have done
drop function if exists public.get_my_bets(uuid);
create function public.get_my_bets(p_player uuid)
returns table(id bigint, match_id bigint, pick text, stake numeric, odds numeric, status text, payout numeric, created_at timestamptz, home text, away text, sport text, result text,
              home_score integer, away_score integer, source text, commence_time timestamptz, market_key text, sel_label text, sel_player text, sel_point numeric,
              settled_at timestamptz, outcome_id bigint, note text, tags text[], final_result text)
language sql stable security definer set search_path = public as $$
  select b.id, b.match_id, b.pick, b.stake, b.odds, b.status, b.payout, b.created_at,
         m.home, m.away, m.sport, m.result, m.home_score, m.away_score, m.source, m.commence_time,
         b.market_key, b.sel_label, b.sel_player, b.sel_point, b.settled_at, b.outcome_id, b.note, b.tags, o.result
  from bets b join matches m on m.id = b.match_id left join outcomes o on o.id = b.outcome_id
  where b.player_id = p_player order by b.created_at desc limit 1000 $$;
grant execute on function public.get_my_bets(uuid) to anon, authenticated;
