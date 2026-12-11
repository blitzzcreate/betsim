-- Cash out, hardened the way sportsbooks do it (supersedes cash_calc in live_betting.sql and cash_out in cash_out.sql).
--  * Confirming a cash out only happens on the server: cash_out can be called by the sync-nfl function (service role), never
--    by the app. The function's "cashout" action runs the checks below and then calls it.
--  * Live delay: a bet with a pick in a game in progress waits 5 seconds after the tap; its prices are then read again
--    and must be newer than that (p_min_at), so nobody can cash out on a play they already saw.
--  * The function also compares the ESPN score before and after the delay, and refuses if it changed or the game is over.
--  * Every confirm uses a fresh price: at most a minute old before the game (it was 10 minutes), read after the delay in it.
--  * Picks decided by the first score can't be cashed out once the game starts (reason "kickoff"), and book prices not
--    updated since kickoff are never used (priceFor in sync-nfl).
drop function if exists public.cash_out(uuid, text, bigint, numeric, numeric, text);
drop function if exists public.cash_need(uuid, text, bigint);
drop function if exists priv.cash_calc(uuid, text, bigint, integer);

create function priv.cash_calc(p_player uuid, p_kind text, p_id bigint, p_grace integer default 0, p_min_at timestamptz default null, p_confirm boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r record; o public.outcomes; cp public.cash_prices;
  n int := 0; pend int := 0; stake numeric; full_odds numeric := 1; now_odds numeric := 1; fee numeric; amount numeric;
  about boolean := true; fresh boolean := true; oldest timestamptz; reason text; detail text; rat timestamptz;
  need jsonb := '[]'::jsonb; live boolean; featured boolean; isfresh boolean; usable boolean; fut boolean;
  oat timestamptz; oprice numeric; oreason text; odetail text; haslive boolean := false;
  games jsonb := '[]'::jsonb; x jsonb;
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
      pend := pend + 1; haslive := true; games := games || to_jsonb(r.match_id);
      select * into o from outcomes where id = r.outcome_id;
      -- confirming a live cash out: the price must have been read after the live delay (p_min_at)
      if o.updated_at <= now() - make_interval(secs => 60 + p_grace) or (p_min_at is not null and o.updated_at < p_min_at) then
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
    if live then games := games || to_jsonb(r.match_id); end if;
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
    -- confirming (p_confirm): a pre-game or futures price must be at most a minute old, and a live one read after the live delay
    isfresh := oat > now() - make_interval(secs => (case when live then 60 when fut and r.sport_key like 'nflx:%' then 1500 when p_confirm then 60 else 600 end) + p_grace)
      and (not live or p_min_at is null or oat >= p_min_at);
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
  x := jsonb_build_object('live', jsonb_array_length(games) > 0, 'games', (select coalesce(jsonb_agg(distinct g), '[]'::jsonb) from jsonb_array_elements(games) g));
  if n = 0 then return jsonb_build_object('ok', false, 'reason', 'gone'); end if;
  if pend = 0 then return jsonb_build_object('ok', false, 'reason', 'grading'); end if;
  if reason is not null then return jsonb_build_object('ok', false, 'reason', reason, 'detail', detail, 'at', rat, 'fresh', fresh, 'need', need) || x; end if;
  if not about then return jsonb_build_object('ok', false, 'reason', 'tap', 'fresh', false, 'need', need) || x; end if;
  if haslive then fee := 0; end if;
  amount := round(stake * full_odds / now_odds * (1 - fee), 2);
  if amount < 0.01 then return jsonb_build_object('ok', false, 'reason', 'low', 'fresh', fresh, 'need', need) || x; end if;
  return jsonb_build_object('ok', fresh, 'amount', amount, 'full', round(stake * full_odds, 2), 'stake', stake, 'at', oldest, 'fresh', fresh, 'fee', fee * 100, 'need', need) || x;
end $$;
revoke all on function priv.cash_calc(uuid, text, bigint, integer, timestamptz, boolean) from public, anon, authenticated;

create function public.cash_need(p_player uuid, p_kind text, p_id bigint, p_min_at timestamptz default null, p_confirm boolean default false)
returns jsonb language sql stable security definer set search_path = public as $$
  select priv.cash_calc(p_player, p_kind, p_id, 0, p_min_at, p_confirm)
$$;
revoke all on function public.cash_need(uuid, text, bigint, timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.cash_need(uuid, text, bigint, timestamptz, boolean) to service_role;

create function public.cash_out(p_player uuid, p_kind text, p_id bigint, p_pct numeric, p_expect numeric, p_mode text, p_min_at timestamptz default null)
returns json language plpgsql security definer set search_path = public as $$
declare c jsonb; st numeric; amt numeric; cs numeric; pay numeric; bal numeric; nid bigint;
begin
  if p_kind = 'parlay' then select stake into st from parlays where id = p_id and player_id = p_player and status = 'pending' for update;
  else select stake into st from bets where id = p_id and player_id = p_player and status = 'pending' for update; end if;
  if not found then raise exception 'This bet has already settled'; end if;
  c := priv.cash_calc(p_player, p_kind, p_id, 5, p_min_at, true);
  -- a bet with a pick in a game in progress is only cashed out through the live delay
  if coalesce((c->>'live')::boolean, false) and p_min_at is null then return json_build_object('ok', false, 'reason', 'expired'); end if;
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
    perform set_config('betsim.split', '1', true);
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
revoke all on function public.cash_out(uuid, text, bigint, numeric, numeric, text, timestamptz) from public, anon, authenticated;
grant execute on function public.cash_out(uuid, text, bigint, numeric, numeric, text, timestamptz) to service_role;
