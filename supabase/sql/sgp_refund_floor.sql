-- A same-game parlay that wins after a refund never pays less than its best remaining pick would have alone. Written 2026-12-28.
-- Its price carries a discount because its picks tend to win together. When the related picks were refunded the discount stayed on
-- what was left: a 1.30 favourite with two 1.90 props on one star, quoted at 3.07, paid $8.50 on a winning $10 if the star never played.
--  * One pick left: it pays that pick's own price (parlay_legs.odds, saved when the bet was placed). Here 1.30, so $13.00.
--  * Two or more left: the quoted price scaled down as before, but never below the highest own price among them.
--  * Every pick refunded: the stake back, as before.
-- Nothing changes for a same-game parlay with no refunds (the quoted price), a lost one, or a parlay across games.
-- The rule is in priv.parlay_pays(), used by all three functions that need it, so they can't disagree:
--  * settle_parlays(): from sgp_settle_at_quoted_price.sql.
--  * priv.cash_calc(): the cash-out offer, from cash_out_parlays.sql. It is what the parlay pays if every pick still standing wins,
--    x the chance they do, so an open pick's price counts towards the best one just like a won pick's.
--  * priv.cash_rows(): "had you held it", from cash_insights.sql as patched by cash_out_parlays.sql.
-- Nothing else in them is changed. Run it after those files. Parlays already settled or cashed out keep what they were paid.

-- what $1 on a parlay pays: its quoted price, its picks multiplied, those not refunded multiplied (1 if none), the highest price
-- among those (null if none), and whether any pick was refunded. Quoted below its picks multiplied means a same-game parlay.
create or replace function priv.parlay_pays(p_quoted numeric, p_all numeric, p_left numeric, p_best numeric, p_refunded boolean) returns numeric
language sql immutable set search_path to 'public' as $$
  select case when p_quoted < p_all * 0.9999 then
      -- with one pick left the scaled price is always below that pick's own, so greatest() gives its own; with none left, the stake
      case when p_refunded then greatest(p_quoted * p_left / p_all, coalesce(p_best, 1)) else p_quoted * p_left / p_all end
    else p_left end
$$;
revoke all on function priv.parlay_pays(numeric, numeric, numeric, numeric, boolean) from public, anon, authenticated;

create or replace function public.settle_parlays()
 returns integer language plpgsql security definer set search_path to 'public'
as $function$
declare n int;
begin
  update parlay_legs l set status = o.result from outcomes o
   where l.outcome_id = o.id and l.status = 'pending' and o.result is not null;
  with s as (
    select p.id, p.stake, p.odds,
      bool_or(l.status = 'lost') any_lost, bool_and(l.status <> 'pending') done, bool_and(l.status = 'void') all_void, bool_or(l.status = 'void') any_void,
      exp(sum(ln(case when l.status = 'won' then l.odds else 1 end))) eff,
      exp(sum(ln(l.odds))) full_prod,
      max(l.odds) filter (where l.status = 'won') best
    from parlays p join parlay_legs l on l.parlay_id = p.id where p.status = 'pending' group by p.id, p.stake, p.odds),
  upd as (
    update parlays p set
      status = case when s.any_lost then 'lost' when s.all_void then 'void' else 'won' end,
      payout = case when s.any_lost then 0 when s.all_void then s.stake
                    else round(s.stake * priv.parlay_pays(s.odds, s.full_prod, s.eff, s.best, s.any_void), 2) end,
      settled_at = now()
    from s where p.id = s.id and (s.any_lost or s.done)
    returning p.player_id, p.payout),
  cr as (update players pl set balance = pl.balance + w.total
    from (select player_id, sum(payout) total from upd where payout > 0 group by player_id) w where pl.id = w.player_id returning 1)
  select count(*) into n from upd;
  return n;
end $function$;

CREATE OR REPLACE FUNCTION priv.cash_calc(p_player uuid, p_kind text, p_id bigint, p_grace integer DEFAULT 0, p_min_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_confirm boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r record; o public.outcomes; cp public.cash_prices; cb public.cash_combos; g record;
  n int := 0; pend int := 0; stake numeric; full_odds numeric := 1; all_odds numeric := 1; quoted numeric; now_odds numeric := 1; fee numeric; amount numeric;
  about boolean := true; fresh boolean := true; oldest timestamptz; reason text; detail text; rat timestamptz; miss jsonb;
  need jsonb := '[]'::jsonb; live boolean; featured boolean; isfresh boolean; usable boolean; fut boolean;
  oat timestamptz; oprice numeric; oreason text; odetail text; haslive boolean := false;
  games jsonb := '[]'::jsonb; x jsonb; left_ jsonb := '[]'::jsonb; pj numeric; eid bigint; other boolean;
  best numeric; refunded boolean := false;
begin
  fee := coalesce((select value::numeric from app_config where key = 'cashout_fee_pct'), 5) / 100;
  for r in select * from priv.cash_legs(p_player, p_kind, p_id) loop
    n := n + 1; stake := r.stake;
    if r.bet_status <> 'pending' then return jsonb_build_object('ok', false, 'reason', 'settled'); end if;
    if r.leg_status = 'lost' then return jsonb_build_object('ok', false, 'reason', 'lost'); end if;
    all_odds := all_odds * r.odds;
    if r.leg_status = 'void' then refunded := true; continue; end if;
    full_odds := full_odds * r.odds; best := greatest(best, r.odds);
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
    live := r.commence_time <= now() and not fut; featured := fut or r.market_key in ('h2h','spreads','totals');
    if live then games := games || to_jsonb(r.match_id); end if;
    eid := r.outcome_id; other := false;
    select * into cp from cash_prices where outcome_id = eid;
    if not fut and coalesce(cp.reason not in ('won', 'lost'), true) then
      eid := coalesce(priv.same_line(r.outcome_id), r.outcome_id); other := eid <> r.outcome_id;
      -- (unless this pick was itself priced on demand since)
      if other and cp.price is not null and cp.at > now() - interval '10 minutes' and cp.at > (select updated_at from outcomes where id = eid) then eid := r.outcome_id; other := false; end if;
      if other then select * into cp from cash_prices where outcome_id = eid; end if;
    end if;
    -- already decided on the field: a won pick is done, a lost one ends the parlay. A single bet waits for the final result.
    if live and cp.reason in ('won', 'lost') and cp.at > greatest(r.commence_time, now() - interval '40 minutes') then
      if p_kind <> 'parlay' then return jsonb_build_object('ok', false, 'reason', 'grading'); end if;
      if cp.reason = 'lost' then return jsonb_build_object('ok', false, 'reason', 'lost'); end if;
      oldest := least(coalesce(oldest, cp.at), cp.at); continue;
    end if;
    pend := pend + 1;
    -- picks settled by the game's first score (first TD scorer, first team to score, first basket) can't be cashed out once it
    -- starts: one play decides them, and the books stop pricing them, so any price still listed is left over from before kickoff
    if live and regexp_replace(r.market_key, '_(q[1-4]|h[12]|p[1-3])$', '') in ('player_1st_td', 'first_team_to_score', 'player_first_basket', 'player_first_goal_scorer') then
      return jsonb_build_object('ok', false, 'reason', 'kickoff', 'live', true, 'games', games);
    end if;
    select * into o from outcomes where id = eid;
    -- what the regular sync last saw
    if o.active then oat := o.updated_at; oprice := o.price; oreason := null; odetail := null;
    else oat := coalesce(case when featured then r.odds_at else r.props_at end, o.updated_at); oprice := null; oreason := 'no_line'; odetail := null; end if;
    -- a newer on-demand check wins, but a pick on the board at Kalshi's price keeps to Kalshi: a sportsbook's bigger margin would
    -- make every pick look a little likelier than what was paid for it, which adds up over a long parlay
    if cp.outcome_id is not null and cp.at >= oat and not (o.active and o.book = 'Kalshi' and cp.book is distinct from 'Kalshi') then
      oat := cp.at; oprice := cp.price; odetail := cp.detail; oreason := case when cp.price is null then coalesce(nullif(nullif(cp.reason, 'won'), 'lost'), 'no_line') end;
    end if;
    -- NFL season futures are refreshed by their own free sync every 10 minutes, so there is nothing to ask for on demand
    -- confirming (p_confirm): a pre-game or futures price must be at most a minute old, and a live one read after the live delay
    isfresh := oat > now() - make_interval(secs => (case when live then 60 when fut and r.sport_key ~ '^[a-z]+x:' then 1500 when p_confirm then 60 else 600 end) + p_grace)
      and (not live or p_min_at is null or oat >= p_min_at);
    -- a price from before kickoff says nothing about a game in progress
    usable := oat > case when live then greatest(r.commence_time, now() - interval '40 minutes') when fut then now() - interval '26 hours' else now() - interval '12 hours' end;
    if not isfresh then
      fresh := false;
      need := need || jsonb_build_object('outcome_id', eid, 'match_id', r.match_id, 'ext', r.ext, 'market_key', o.market_key, 'live', live, 'sport_key', r.sport_key);
    end if;
    if not usable then about := false;
    elsif oprice is null or oprice <= 1 then
      if reason is null then reason := coalesce(oreason, 'no_line'); detail := odetail; rat := oat;
        miss := jsonb_build_object('market_key', o.market_key, 'label', o.label, 'player', o.player, 'point', o.point); end if;
    else now_odds := now_odds * oprice; oldest := least(coalesce(oldest, oat), oat);
      if p_kind = 'parlay' and not fut then left_ := left_ || jsonb_build_object('m', r.match_id, 'id', r.outcome_id, 'p', 1 / oprice, 'live', live, 'start', r.commence_time); end if;
    end if;
  end loop;
  x := jsonb_build_object('live', jsonb_array_length(games) > 0, 'games', (select coalesce(jsonb_agg(distinct e), '[]'::jsonb) from jsonb_array_elements(games) e));
  if n = 0 then return jsonb_build_object('ok', false, 'reason', 'gone'); end if;
  if pend = 0 then return jsonb_build_object('ok', false, 'reason', 'grading'); end if;
  if reason is not null then return jsonb_build_object('ok', false, 'reason', reason, 'detail', detail, 'miss', miss, 'at', rat, 'fresh', fresh, 'need', need) || x; end if;
  -- what it pays if every pick left wins, the same sum as settle_parlays()
  if p_kind = 'parlay' then
    select p.odds into quoted from parlays p where p.id = p_id;
    full_odds := priv.parlay_pays(quoted, all_odds, full_odds, best, refunded);
  end if;
  -- picks still to come from one game: how they move together
  for g in select (e->>'m')::bigint m, array_agg((e->>'id')::bigint order by (e->>'id')::bigint) ids, count(*) k, bool_or((e->>'live')::boolean) live, max((e->>'start')::timestamptz) start,
                  exp(sum(ln((e->>'p')::numeric))) ind, min((e->>'p')::numeric) mn, sum((e->>'p')::numeric) tot
             from jsonb_array_elements(left_) e group by 1 having count(*) > 1 loop
    select * into cb from cash_combos c where c.parlay_id = p_id and c.match_id = g.m and c.outcome_ids = g.ids;
    if cb.parlay_id is null or cb.at <= now() - make_interval(secs => (case when g.live then 60 when p_confirm then 60 else 600 end) + p_grace)
       or (g.live and p_min_at is not null and cb.at < p_min_at) then
      fresh := false; need := need || jsonb_build_object('match_id', g.m, 'market_key', 'combo', 'outcome_ids', to_jsonb(g.ids), 'live', g.live);
    end if;
    if cb.parlay_id is null or cb.at <= (case when g.live then greatest(g.start, now() - interval '40 minutes') else now() - interval '12 hours' end) then about := false; continue; end if;
    if (g.live and cb.tie is null) or (not g.live and cb.ratio is null) then
      return jsonb_build_object('ok', false, 'reason', 'combo', 'at', cb.at, 'fresh', fresh, 'need', need) || x;
    end if;
    pj := case when not g.live then g.ind / cb.ratio when cb.tie >= 0 then g.ind + cb.tie * (g.mn - g.ind)
               else g.ind + cb.tie * (g.ind - greatest(0, g.tot - (g.k - 1))) end;
    pj := least(pj, g.mn);
    if pj <= 0.00001 then return jsonb_build_object('ok', false, 'reason', 'low', 'fresh', fresh, 'need', need) || x; end if;
    now_odds := now_odds * g.ind / pj; oldest := least(coalesce(oldest, cb.at), cb.at);
  end loop;
  if not about then return jsonb_build_object('ok', false, 'reason', 'tap', 'fresh', false, 'need', need) || x; end if;
  if haslive then fee := 0; end if;
  amount := round(stake * full_odds / now_odds * (1 - fee), 2);
  if amount < 0.01 then return jsonb_build_object('ok', false, 'reason', 'low', 'fresh', fresh, 'need', need) || x; end if;
  return jsonb_build_object('ok', fresh, 'amount', amount, 'full', round(stake * full_odds, 2), 'stake', stake, 'at', oldest, 'fresh', fresh, 'fee', fee * 100, 'need', need) || x;
end $function$;

CREATE OR REPLACE FUNCTION priv.cash_rows(p_player uuid)
 RETURNS TABLE(kind text, id bigint, created_at timestamp with time zone, cashed_at timestamp with time zone, stake numeric, odds numeric, paid numeric, held text, held_pay numeric, sport text, info jsonb, fair numeric, fee_pct numeric, live boolean, ctx jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select 'b', b.id, b.created_at, b.settled_at, b.stake, b.odds, b.payout,
         o.result, case o.result when 'won' then round(b.stake * b.odds, 2) when 'void' then b.stake when 'lost' then 0 end,
         coalesce(m.sport_key, m.sport),
         jsonb_build_object('market_key', b.market_key, 'sel_label', b.sel_label, 'sel_player', b.sel_player, 'sel_point', b.sel_point,
           'home', m.home, 'away', m.away, 'commence_time', m.commence_time, 'source', m.source, 'outcome_id', b.outcome_id,
           'home_score', m.home_score, 'away_score', m.away_score, 'ext', o.ext),
         l.fair, l.fee_pct, l.live, l.ctx
    from bets b join matches m on m.id = b.match_id left join outcomes o on o.id = b.outcome_id
    left join lateral (select * from cash_log c where c.kind = 'b' and c.bet_id = b.id order by c.at desc limit 1) l on true
   where b.player_id = p_player and b.status = 'cashed'
  union all
  select 'p', p.id, p.created_at, p.settled_at, p.stake, p.odds, p.payout,
         case when bool_or(o.result = 'lost') then 'lost' when bool_and(coalesce(o.result in ('won', 'void'), false)) then
           case when bool_and(coalesce(o.result = 'void', false)) then 'void' else 'won' end end,
         case when bool_or(o.result = 'lost') then 0 when bool_and(coalesce(o.result in ('won', 'void'), false)) then
           round(p.stake * priv.parlay_pays(p.odds, exp(sum(ln(pl.odds))), exp(sum(ln(case when o.result = 'won' then pl.odds else 1 end))), max(pl.odds) filter (where o.result = 'won'), bool_or(o.result = 'void')), 2) end,
         case when count(distinct coalesce(m.sport_key, m.sport)) = 1 then min(coalesce(m.sport_key, m.sport)) else 'mixed' end,
         jsonb_build_object('legs', jsonb_agg(jsonb_build_object('market_key', pl.market_key, 'sel_label', pl.sel_label, 'sel_player', pl.sel_player,
           'sel_point', pl.sel_point, 'odds', pl.odds, 'home', m.home, 'away', m.away, 'commence_time', m.commence_time, 'result', o.result, 'source', m.source)
           order by m.commence_time, pl.id)),
         min(l.fair), min(l.fee_pct), bool_or(l.live), (array_agg(l.ctx))[1]
    from parlays p join parlay_legs pl on pl.parlay_id = p.id join matches m on m.id = pl.match_id left join outcomes o on o.id = pl.outcome_id
    left join lateral (select * from cash_log c where c.kind = 'p' and c.bet_id = p.id order by c.at desc limit 1) l on true
   where p.player_id = p_player and p.status = 'cashed'
   group by p.id
$function$;
