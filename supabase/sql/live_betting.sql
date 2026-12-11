-- Live betting: in-game prices from Kalshi (real exchange prices, never made up).
-- The "live" edge function copies each Kalshi market of a game in progress into outcomes as market_key 'live':
--   ext   = the Kalshi market ticker, side = 'yes' or 'no' (which side of that market the pick is)
--   price = decimal odds = 1 / the price to buy that side right now (the ask), bid = what that side sells for right now
--   grp   = the section it shows in (Game, Quarters, Players...), ord = order inside it
-- A live bet is placed by the edge function only, after a 5 second wait, at the price Kalshi shows at that moment.
-- It is graded from Kalshi's own result for that market.

alter table public.outcomes add column if not exists ext text, add column if not exists side text,
  add column if not exists bid numeric, add column if not exists grp text, add column if not exists ord numeric;
create index if not exists outcomes_live_ext on public.outcomes (ext) where market_key = 'live';
alter table public.matches add column if not exists kalshi text;

-- Price history charts (Kalshi minute candles), cached for a minute so many viewers make one request
create table if not exists public.live_charts (ticker text primary key, at timestamptz not null default now(), pts jsonb);
alter table public.live_charts enable row level security;

-- Place a live bet at the price the edge function just read from Kalshi. p_expect is the decimal odds the player
-- accepted: a worse price now comes back as { changed, price } for a new confirm; the same or better is taken.
create or replace function public.place_live_bet(p_player uuid, p_outcome bigint, p_stake numeric, p_expect numeric)
returns json language plpgsql security definer set search_path = public as $$
declare o outcomes; m matches; p players;
begin
  if p_stake is null or p_stake <= 0 then raise exception 'Stake must be positive'; end if;
  select * into o from outcomes where id = p_outcome;
  if not found or o.market_key <> 'live' then raise exception 'This live line is gone'; end if;
  if not o.active or o.result is not null or o.price is null or o.updated_at < now() - interval '15 seconds' then
    return json_build_object('ok', false, 'reason', 'closed');
  end if;
  select * into m from matches where id = o.match_id;
  if m.status <> 'open' or m.commence_time > now() then return json_build_object('ok', false, 'reason', 'closed'); end if;
  if p_expect is null or o.price < p_expect then return json_build_object('ok', false, 'changed', true, 'price', o.price); end if;
  select * into p from players where id = p_player for update;
  if not found then raise exception 'Player not found'; end if;
  if p.balance < p_stake then raise exception 'Insufficient balance'; end if;
  update players set balance = balance - round(p_stake,2) where id = p_player returning * into p;
  insert into bets (player_id, match_id, outcome_id, market_key, sel_label, sel_player, sel_point, stake, odds)
  values (p_player, o.match_id, o.id, 'live', o.label, o.player, o.point, round(p_stake,2), o.price);
  return json_build_object('ok', true, 'balance', p.balance, 'price', o.price);
end $$;
revoke all on function public.place_live_bet(uuid, bigint, numeric, numeric) from public, anon, authenticated;
grant execute on function public.place_live_bet(uuid, bigint, numeric, numeric) to service_role;

-- The regular bet paths already refuse live picks: those games have started.

-- Cash out works on live picks too (replaces the version in cash_out.sql)
-- superseded by cash_out_guard.sql (live delay, confirm freshness); kept here for history
create or replace function priv.cash_calc(p_player uuid, p_kind text, p_id bigint, p_grace integer default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r record; o public.outcomes; cp public.cash_prices;
  n int := 0; pend int := 0; stake numeric; full_odds numeric := 1; now_odds numeric := 1; fee numeric; amount numeric;
  about boolean := true; fresh boolean := true; oldest timestamptz; reason text; detail text; rat timestamptz;
  need jsonb := '[]'::jsonb; live boolean; featured boolean; isfresh boolean; usable boolean; fut boolean;
  oat timestamptz; oprice numeric; oreason text; odetail text; haslive boolean := false;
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
    -- a live (Kalshi) pick sells at what that side is bid on the exchange right now; no extra fee
    if r.market_key = 'live' then
      pend := pend + 1; haslive := true;
      select * into o from outcomes where id = r.outcome_id;
      if o.updated_at <= now() - make_interval(secs => 60 + p_grace) then
        fresh := false;
        need := need || jsonb_build_object('outcome_id', r.outcome_id, 'match_id', r.match_id, 'ext', o.ext, 'market_key', 'live', 'live', true, 'sport_key', r.sport_key);
      end if;
      if o.updated_at <= now() - interval '10 minutes' then about := false;
      elsif o.bid is null or o.bid <= 0 then
        if reason is null then reason := 'no_line'; rat := o.updated_at; end if;
      else now_odds := now_odds / o.bid; oldest := least(coalesce(oldest, o.updated_at), o.updated_at);
      end if;
      continue;
    end if;
    pend := pend + 1;
    live := r.commence_time <= now() and not fut; featured := fut or r.market_key in ('h2h','spreads','totals');
    -- picks settled by the game's first score (first TD scorer, first team to score, first basket) can't be cashed out once it
    -- starts: one play decides them, and the books stop pricing them, so any price still listed is left over from before kickoff
    if live and regexp_replace(r.market_key, '_(q[1-4]|h[12]|p[1-3])$', '') in ('player_1st_td', 'first_team_to_score', 'player_first_basket') then
      return jsonb_build_object('ok', false, 'reason', 'kickoff');
    end if;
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
  if haslive then fee := 0; end if;
  amount := round(stake * full_odds / now_odds * (1 - fee), 2);
  if amount < 0.01 then return jsonb_build_object('ok', false, 'reason', 'low', 'fresh', fresh, 'need', need); end if;
  return jsonb_build_object('ok', fresh, 'amount', amount, 'full', round(stake * full_odds, 2), 'stake', stake, 'at', oldest, 'fresh', fresh, 'fee', fee * 100, 'need', need);
end $$;

-- Live picks are graded only from Kalshi's own result, by the live function: the box-score grader cannot touch them.
create or replace function public.set_outcome_results(p_results jsonb) returns integer
language sql security definer set search_path to 'public' as $$
  with x as (select * from jsonb_to_recordset(p_results) as t(id bigint, result text)),
  u as (update outcomes o set result = x.result from x where o.id = x.id and o.result is null and o.market_key <> 'live' returning 1)
  select count(*)::int from u;
$$;
create or replace function public.set_live_results(p_results jsonb) returns integer
language sql security definer set search_path to 'public' as $$
  with x as (select * from jsonb_to_recordset(p_results) as t(id bigint, result text)),
  u as (update outcomes o set result = x.result from x where o.id = x.id and o.result is null and o.market_key = 'live'
        and x.result in ('won','lost','void') returning 1)
  select count(*)::int from u;
$$;
revoke all on function public.set_live_results(jsonb) from public, anon, authenticated;
grant execute on function public.set_live_results(jsonb) to service_role;
