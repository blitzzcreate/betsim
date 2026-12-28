-- Snapshot of the live database's schema, taken 28 Dec 2026. Functions.
-- File 2 of 3. Generated from the system catalogs, so don't edit it by hand: see README.md.

set search_path = public, extensions;
set check_function_bodies = off;
set client_min_messages = warning;

CREATE OR REPLACE FUNCTION priv.ach_now(p uuid)
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with s as (select b.*, m.sport, m.home, m.away, m.home_score, m.away_score from bets b join matches m on m.id = b.match_id where b.player_id = p),
  pa as (select x.*, (select count(*) from parlay_legs l where l.parlay_id = x.id) as nlegs from parlays x where x.player_id = p),
  lg as (select l.market_key, m.sport from parlay_legs l join pa on pa.id = l.parlay_id join matches m on m.id = l.match_id),
  allb as (select status, odds, settled_at, created_at from s union all select status, odds, settled_at, created_at from pa),
  st as (select status, sum(case when status = 'won' then 0 else 1 end) over (order by settled_at, created_at) as g
           from allb where status in ('won','lost') and settled_at is not null),
  streak as (select coalesce(max(c), 0) as best from (select count(*) filter (where status = 'won') as c from st group by g) z),
  cl as (select b.odds, b.market_key, b.sel_label, b.sel_point, h.point as cp, h.price as cpr
           from bets b join matches m on m.id = b.match_id
           join lateral (select point, price from line_history h where h.match_id = b.match_id and h.market_key = b.market_key and h.label = b.sel_label
                          and h.at <= m.commence_time order by h.at desc limit 1) h on true
          where b.player_id = p and b.market_key in ('h2h','spreads','totals') and b.sel_player is null and m.commence_time <= now()
            and exists (select 1 from line_history h2 where h2.match_id = b.match_id and h2.market_key = b.market_key and h2.label = b.sel_label and h2.at <= b.created_at)),
  clv as (select case when market_key = 'h2h' then 0 when market_key = 'spreads' then sel_point - cp when sel_label = 'Over' then cp - sel_point else sel_point - cp end as d,
                 odds - cpr as dp from cl),
  pl as (select balance, coalesce(starting_balance, 100) as start from players where id = p),
  n as (select
    (select count(*) from allb) as bets,
    (select count(*) from allb where status = 'won') as wins,
    (select count(*) from pa) as parlays,
    (select count(*) from pa where status = 'won' and nlegs >= 3) as parlay3,
    (select count(*) from allb where status = 'won' and odds >= 5) as long,
    (select count(*) from s where status = 'won' and market_key = 'h2h' and odds >= 2) as dog,
    (select best from streak) as streak,
    (select count(*) from s where status = 'won' and sel_player is not null) as props,
    (select count(*) from s where market_key = 'live') + (select count(*) from lg where market_key = 'live') as live,
    (select count(*) from s where market_key = 'outrights') + (select count(*) from lg where market_key = 'outrights') as fut,
    (select count(*) from allb where status = 'cashed') as cashed,
    (select count(distinct sport) from (select sport from s union all select sport from lg) z where sport is not null) as sports,
    (select count(*) from s where status = 'won' and home_score is not null and away_score is not null and sel_point is not null and
       case when market_key = 'spreads' then (case when sel_label = home then home_score - away_score else away_score - home_score end) + sel_point
            when market_key = 'totals' and sel_label = 'Over' then home_score + away_score - sel_point
            when market_key = 'totals' and sel_label = 'Under' then sel_point - home_score - away_score end = 0.5) as hair,
    (select count(*) from clv where d > 0 or (d = 0 and dp >= 0.005)) as sharp,
    exists (select 1 from player_limits l where l.player_id = p and (l.daily_limit is not null or l.max_bet is not null or l.max_legs is not null)) as limits,
    (select count(*) from bet_swings w where w.player_id = p and w.hi >= 0.9 and coalesce((select status from bets where w.kind = 'b' and id = w.bet_id), (select status from parlays where w.kind = 'p' and id = w.bet_id)) = 'lost') as beat,
    (select count(*) from bet_swings w where w.player_id = p and w.lo < 0.1 and coalesce((select status from bets where w.kind = 'b' and id = w.bet_id), (select status from parlays where w.kind = 'p' and id = w.bet_id)) = 'won') as comeback,
    (select balance >= start * 1.25 from pl) as green, (select balance >= start * 2 from pl) as dbl)
  select array_remove(array[
    case when bets >= 1 then 'first' end, case when wins >= 1 then 'win' end, case when parlays >= 1 then 'parlay' end,
    case when parlay3 >= 1 then 'parlay3' end, case when long >= 1 then 'long' end, case when dog >= 5 then 'dog' end,
    case when streak >= 5 then 'heat' end, case when streak >= 10 then 'fire' end, case when props >= 10 then 'props' end,
    case when live >= 1 then 'live' end, case when fut >= 1 then 'fut' end, case when cashed >= 1 then 'cash' end,
    case when sports >= 4 then 'sports' end, case when bets >= 25 then 'reg' end, case when bets >= 100 then 'vet' end,
    case when green then 'green' end, case when dbl then 'double' end, case when hair >= 1 then 'hair' end,
    case when sharp >= 10 then 'sharp' end, case when limits then 'limits' end,
    case when beat >= 1 then 'beat' end, case when comeback >= 1 then 'comeback' end], null) from n $function$
;

CREATE OR REPLACE FUNCTION priv.belt_pass(p_at timestamp with time zone, p_quiet boolean)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare top record; cur belt_reigns; mine numeric; nid bigint;
begin
  select * into top from priv.board_at(p_at) where pos = 1; if not found then return null; end if;
  select * into cur from belt_reigns where until is null for update;
  if cur.id is not null then
    if cur.player_id = top.player_id then return null; end if;
    select b.ret into mine from priv.board_at(p_at) b where b.player_id = cur.player_id;
    if mine is not null and round(mine, 1) >= round(top.ret, 1) then return null; end if;
    update belt_reigns set until = p_at where id = cur.id;
  end if;
  insert into belt_reigns (player_id, since, ret, prev, alerted) values (top.player_id, p_at, round(top.ret, 1), cur.player_id, p_quiet) returning id into nid;
  return nid;
end $function$
;

CREATE OR REPLACE FUNCTION priv.blocked(x uuid, y uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
AS $function$ select exists (select 1 from public.player_blocks where (player_id = x and blocked = y) or (player_id = y and blocked = x)) $function$
;

CREATE OR REPLACE FUNCTION priv.board_at(p_at timestamp with time zone)
 RETURNS TABLE(player_id uuid, ret numeric, pos integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select q.player_id, q.ret, (row_number() over (order by q.ret desc, q.nm))::int from (
    select g.player_id, g.login_name nm, sum(r.payout - r.stake) / coalesce(nullif(p.starting_balance, 0), 100) * 100 ret
      from logins g join players p on p.id = g.player_id join priv.results() r on r.player_id = g.player_id and r.settled_at < p_at
     group by g.player_id, g.login_name, p.starting_balance) q $function$
;

CREATE OR REPLACE FUNCTION priv.bot_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'priv'
AS $function$ select player_id from priv.bots where key = 'coin' $function$
;

CREATE OR REPLACE FUNCTION priv.bots_bet()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'priv'
AS $function$
declare r record; m record; c record; o bigint; n int := 0; total int;
begin
  for r in select * from priv.bots order by sort loop
    for m in select x.id, x.home from matches x
              where x.status = 'open' and coalesce(x.sport_key, '') not in ('cricket', 'soccer') and x.commence_time > now()
                and x.commence_time <= now() + case when r.key = 'fade' then interval '61 minutes' else interval '24 hours' end
                and not exists (select 1 from bets t where t.player_id = r.player_id and t.match_id = x.id)
                and (r.key <> 'fade' or not exists (select 1 from priv.crowd k where k.match_id = x.id))
              order by x.commence_time loop
      o := null;
      if r.key in ('coin','home','fade') then
        if (select count(*) from outcomes where match_id = m.id and market_key = 'spreads' and active and result is null) <> 2 then continue; end if;
        if r.key = 'coin' then
          select id into o from outcomes where match_id = m.id and market_key = 'spreads' and active and result is null order by random() limit 1;
        elsif r.key = 'home' then
          select id into o from outcomes where match_id = m.id and market_key = 'spreads' and active and result is null and label = m.home;
        else
          create temp table if not exists _picks (player_id uuid, label text) on commit drop;
          truncate _picks;
          insert into _picks
            select distinct t.player_id, t.sel_label from (
              select b.player_id, b.sel_label from bets b where b.match_id = m.id and b.market_key = 'spreads' and b.status = 'pending'
              union all
              select p.player_id, l.sel_label from parlay_legs l join parlays p on p.id = l.parlay_id where l.match_id = m.id and l.market_key = 'spreads' and p.status = 'pending') t
            where not exists (select 1 from priv.bots z where z.player_id = t.player_id);
          select count(distinct player_id) into total from _picks;
          select oc.id, oc.label, oc.point, oc.price, (select count(*) from _picks k where k.label = oc.label) as cnt into c
            from outcomes oc where oc.match_id = m.id and oc.market_key = 'spreads' and oc.active and oc.result is null
            order by 5 desc, oc.id limit 1;
          if total < 5 or c.cnt::numeric / total < 0.6 then
            insert into priv.crowd (match_id, players, pct, skipped) values (m.id, total, case when total > 0 then round(100.0 * c.cnt / total) end, true) on conflict do nothing;
            continue;
          end if;
          insert into priv.crowd (match_id, players, pct, crowd_label, crowd_point, crowd_price) values (m.id, total, round(100.0 * c.cnt / total), c.label, c.point, c.price) on conflict do nothing;
          select id into o from outcomes where match_id = m.id and market_key = 'spreads' and active and result is null and id <> c.id;
        end if;
      elsif r.key in ('fav','dog') then
        if (select count(*) from outcomes where match_id = m.id and market_key = 'h2h' and active and result is null) <> 2
           or (select count(distinct price) from outcomes where match_id = m.id and market_key = 'h2h' and active and result is null) <> 2 then continue; end if;
        select id into o from outcomes where match_id = m.id and market_key = 'h2h' and active and result is null
          order by case when r.key = 'fav' then price else -price end limit 1;
      elsif r.key = 'over' then
        if (select count(*) from outcomes where match_id = m.id and market_key = 'totals' and active and result is null) <> 2 then continue; end if;
        select id into o from outcomes where match_id = m.id and market_key = 'totals' and active and result is null and label = 'Over';
      end if;
      if o is null then continue; end if;
      begin
        perform place_outcome_bet(r.player_id, o, 2);
        n := n + 1;
      exception when others then null;
      end;
    end loop;
  end loop;
  return n;
end $function$
;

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
end $function$
;

CREATE OR REPLACE FUNCTION priv.cash_legs(p_player uuid, p_kind text, p_id bigint)
 RETURNS TABLE(stake numeric, bet_status text, outcome_id bigint, match_id bigint, market_key text, odds numeric, leg_status text, mstatus text, msource text, commence_time timestamp with time zone, ext text, odds_at timestamp with time zone, props_at timestamp with time zone, sport_key text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'priv'
AS $function$
  select b.stake, b.status, b.outcome_id, b.match_id, b.market_key, b.odds, 'pending'::text, m.status, m.source, m.commence_time, m.external_id, m.odds_updated_at, m.props_updated_at, m.sport_key
    from public.bets b join public.matches m on m.id = b.match_id
   where p_kind = 'single' and b.id = p_id and b.player_id = p_player
  union all
  select p.stake, p.status, l.outcome_id, l.match_id, l.market_key, l.odds, l.status, m.status, m.source, m.commence_time, m.external_id, m.odds_updated_at, m.props_updated_at, m.sport_key
    from public.parlays p join public.parlay_legs l on l.parlay_id = p.id join public.matches m on m.id = l.match_id
   where p_kind = 'parlay' and p.id = p_id and p.player_id = p_player
$function$
;

CREATE OR REPLACE FUNCTION priv.cash_mid_factor(p_player uuid, p_kind text, p_id bigint)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(exp(sum(ln(((o.bid + 1 / o.price) / 2) / o.bid))), 1)
    from priv.cash_legs(p_player, p_kind, p_id) r join outcomes o on o.id = r.outcome_id
   where r.market_key = 'live' and coalesce(r.leg_status, 'pending') not in ('won', 'void') and o.bid > 0 and o.price > 1 and 1 / o.price > o.bid
$function$
;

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
$function$
;

CREATE OR REPLACE FUNCTION priv.check_limits()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION priv.check_out()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare who text;
begin
  if new.outcome_id is null or coalesce(current_setting('betsim.split', true), '') = '1' or (tg_table_name = 'bets' and new.status <> 'pending') then return new; end if;
  select l.name into who from outcomes o join priv.listed(o.match_id) l on l.blocked and l.name_key = priv.name_key(o.player) where o.id = new.outcome_id and o.player is not null limit 1;
  if who is not null then raise exception '% is listed as out, so there are no bets on them', who; end if;
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION priv.day_start()
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE
AS $function$
  select date_trunc('day', now() at time zone 'America/New_York') at time zone 'America/New_York' $function$
;

CREATE OR REPLACE FUNCTION priv.digest_text(p_player uuid, p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare w int; l int; ti int; bti int; pl numeric; bt text; bw int; bl int; cn int; cb int; t text;
begin
  select count(*) filter (where status = 'won'), count(*) filter (where status = 'lost'), count(*) filter (where status = 'tie'), coalesce(sum(payout - stake), 0)
    into w, l, ti, pl from priv.results() where player_id = p_player and settled_at >= p_from and settled_at < p_to;
  if w + l + ti < 3 then return null; end if;
  t := 'You went ' || w || '–' || l || case when ti > 0 then '–' || ti else '' end || ', ' || case when pl >= 0 then '+$' else '−$' end || to_char(abs(pl), 'FM999999990.00') || '.';
  select k, count(*) filter (where status = 'won'), count(*) filter (where status = 'lost'), count(*) filter (where status = 'tie') into bt, bw, bl, bti
    from (select case when sel_player is not null then 'player props' when market_key = 'spreads' then 'spreads' when market_key = 'totals' then 'totals'
                      when market_key = 'h2h' then 'moneylines' when market_key = 'live' then 'live bets' else 'other bets' end k,
                 case when status = 'cashed' then 'tie' else status end status, payout - stake p
            from bets where player_id = p_player and status in ('won', 'lost', 'cashed') and settled_at >= p_from and settled_at < p_to) q
   group by k having count(*) >= 2 and sum(p) > 0 order by sum(p) desc limit 1;
  if bt is not null then t := t || ' Best on ' || bt || ' (' || bw || '–' || bl || case when bti > 0 then '–' || bti else '' end || ').'; end if;
  select count(*), count(*) filter (where case when b.market_key = 'h2h' then b.odds > h.price
                                              when b.market_key = 'spreads' then b.sel_point > h.point or (b.sel_point = h.point and b.odds > h.price)
                                              when b.sel_label = 'Over' then b.sel_point < h.point or (b.sel_point = h.point and b.odds > h.price)
                                              else b.sel_point > h.point or (b.sel_point = h.point and b.odds > h.price) end)
    into cn, cb
    from bets b join matches m on m.id = b.match_id
    join lateral (select point, price from line_history h where h.match_id = b.match_id and h.market_key = b.market_key and h.label = b.sel_label and h.at <= m.commence_time order by h.at desc limit 1) h on true
   where b.player_id = p_player and b.market_key in ('h2h', 'spreads', 'totals') and b.sel_player is null and b.settled_at >= p_from and b.settled_at < p_to
     and exists (select 1 from line_history h2 where h2.match_id = b.match_id and h2.market_key = b.market_key and h2.label = b.sel_label and h2.at <= b.created_at);
  if cn >= 3 then t := t || ' ' || cb || ' of ' || cn || ' beat the closing price.'; end if;
  return t;
end $function$
;

CREATE OR REPLACE FUNCTION priv.dm_friend(p_player uuid, p_name text)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE
AS $function$
declare t uuid;
begin
  select player_id into t from public.logins where login_name = lower(trim(p_name));
  if t is null or t not in (select priv.friends_of(p_player)) then raise exception 'You can only message friends'; end if;
  return t;
end $function$
;

CREATE OR REPLACE FUNCTION priv.due_base()
 RETURNS TABLE(endpoint text, p256dh text, auth text, title text, body text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  drop table if exists _n;
  create temp table _n (player_id uuid, kind text, ref text, pref text, title text, body text) on commit drop;
  insert into _n
  select b.player_id, 'kick', m.id::text, 'kickoff',
         case when m.sport_key in ('cricket', 'soccer') then m.home || ' v ' || m.away else split_part(m.away,' ',-1) || ' @ ' || split_part(m.home,' ',-1) end || ' starts in ' || greatest(1, round(extract(epoch from m.commence_time - now())/60))::text || ' min',
         'You have ' || count(*)::text || ' open bet' || case when count(*) > 1 then 's' else '' end || ' on this game.'
    from matches m
    join (select player_id, match_id from bets where status = 'pending'
          union all select p.player_id, l.match_id from parlay_legs l join parlays p on p.id = l.parlay_id where p.status = 'pending') b on b.match_id = m.id
   where m.status = 'open' and m.source <> 'futures' and m.commence_time > now() and m.commence_time <= now() + interval '20 minutes'
   group by b.player_id, m.id;
  insert into _n
  select b.player_id, 'bet', b.id::text, 'settled',
         case b.status when 'won' then 'Bet won: ' when 'lost' then 'Bet lost: ' else 'Bet refunded: ' end || pick_text(b.sel_player, b.sel_label, b.sel_point, b.market_key),
         case b.status when 'won' then '$' || trim_scale(b.stake)::text || ' returned $' || to_char(b.payout,'FM999999990.00') || '.'
                       when 'lost' then '$' || trim_scale(b.stake)::text || ' stake.' else 'Your $' || trim_scale(b.stake)::text || ' stake is back.' end
           || ' Bankroll $' || to_char(pl.balance,'FM999999990.00') || '.'
    from bets b join players pl on pl.id = b.player_id
   where b.status in ('won','lost','void') and b.settled_at > now() - interval '3 hours' and b.outcome_id is not null;
  insert into _n
  select p.player_id, 'parlay', p.id::text, 'settled',
         case p.status when 'won' then 'Parlay won' when 'lost' then 'Parlay lost' else 'Parlay refunded' end,
         (select count(*) from parlay_legs l where l.parlay_id = p.id)::text || '-pick parlay, $' || trim_scale(p.stake)::text || ' stake.' ||
           case when p.status = 'won' then ' Returned $' || to_char(p.payout,'FM999999990.00') || '.'
                when p.status = 'lost' then coalesce(' ' || (select pick_text(l.sel_player, l.sel_label, l.sel_point, l.market_key) from parlay_legs l where l.parlay_id = p.id and l.status = 'lost' limit 1) || ' missed.', '')
                else '' end
    from parlays p where p.status in ('won','lost','void') and p.settled_at > now() - interval '3 hours';
  insert into _n
  select s.player_id, 'lines', w.wk, 'lines', 'New lines are up', w.n::text || ' NFL games are open for betting.'
    from (select to_char(min(commence_time),'IYYY-IW') wk, count(*) n from matches
           where source = 'odds_api' and sport_key = 'americanfootball_nfl' and status = 'open' and created_at > now() - interval '6 hours' having count(*) >= 6) w
    cross join (select distinct player_id from push_subs where lines) s;
  -- social: friend requests and acceptances
  insert into _n select f.b, 'freq', f.a::text, 'social', 'Friend request', priv.uname(f.a) || ' wants to be friends on BetSim.'
    from friendships f where f.status = 'pending' and f.created_at > now() - interval '3 hours';
  insert into _n select f.a, 'facc', f.b::text, 'social', 'Friend request accepted', priv.uname(f.b) || ' is now your friend. You can see each other''s bets.'
    from friendships f where f.status = 'accepted' and f.accepted_at > now() - interval '3 hours';
  -- social: unread messages from friends, one push per sender per batch
  insert into _n select m.b, 'dm', max(m.id)::text, 'social', 'Message from ' || priv.uname(m.a),
         case when count(*) > 1 then count(*)::text || ' new messages. ' else '' end || left((array_agg(case when m.body = '' then 'Shared a bet' else m.body end order by m.id desc))[1], 120)
    from direct_messages m where m.read_at is null and m.at > now() - interval '3 hours'
     and not exists (select 1 from dm_mutes mu where mu.player_id = m.b and mu.other = m.a)
   group by m.b, m.a;
  -- social: duels
  insert into _n select d.opponent, 'dnew', d.id::text, 'social', 'You''ve been challenged',
         priv.uname(d.challenger) || ' challenged you to a ' || priv.duel_kind(d.kind) || '. Open BetSim to accept.'
    from duels d where d.status = 'pending' and d.created_at > now() - interval '3 hours';
  insert into _n select d.challenger, 'dacc', d.id::text, 'social', 'Challenge accepted',
         priv.uname(d.opponent) || ' accepted your ' || priv.duel_kind(d.kind) || '. Place your picks before kickoff.'
    from duels d where d.status in ('active','done') and d.accepted_at > now() - interval '3 hours';
  insert into _n select p.me, 'dend', d.id::text, 'social',
         case when d.winner is null then 'Duel tied' when d.winner = p.me then 'You won your duel' else 'You lost your duel' end,
         'Your ' || priv.duel_kind(d.kind) || ' with ' || priv.uname(p.them) || ' is over.'
    from duels d cross join lateral (values (d.challenger, d.opponent), (d.opponent, d.challenger)) p(me, them)
   where d.status = 'done' and d.done_at > now() - interval '3 hours';

  return query
  with fresh as (
    insert into notif_log (player_id, kind, ref)
      select distinct n.player_id, n.kind, n.ref from _n n
       where exists (select 1 from push_subs s where s.player_id = n.player_id
                      and case n.pref when 'kickoff' then s.kickoff when 'settled' then s.settled when 'social' then s.social else s.lines end)
    on conflict do nothing returning player_id, kind, ref)
  select s.endpoint, s.p256dh, s.auth, n.title, n.body
    from fresh f join _n n on n.player_id = f.player_id and n.kind = f.kind and n.ref = f.ref
    join push_subs s on s.player_id = n.player_id and case n.pref when 'kickoff' then s.kickoff when 'settled' then s.settled when 'social' then s.social else s.lines end;
end $function$
;

CREATE OR REPLACE FUNCTION priv.duel_games(d duels)
 RETURNS SETOF matches
 LANGUAGE sql
 STABLE
AS $function$
  select m.* from public.matches m where m.source = 'odds_api' and coalesce(m.sport_key, '') not in ('cricket', 'soccer') and (d.sport_key is null or m.sport_key = d.sport_key)
     and m.commence_time >= greatest(d.starts_at, d.created_at)
     and m.commence_time < case when d.kind in ('sunday', 'day') then d.starts_at + interval '1 day' else d.ends_at end $function$
;

CREATE OR REPLACE FUNCTION priv.duel_kind(k text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select case k when 'sunday' then 'Sunday duel' when 'week' then 'week-long duel' when 'day' then 'one-day duel' else 'pick''em duel' end $function$
;

CREATE OR REPLACE FUNCTION priv.duel_score(d duels, p uuid)
 RETURNS json
 LANGUAGE sql
 STABLE
AS $function$
  select case when d.kind = 'pickem' then json_build_object('name', (select login_name from public.logins where player_id = p),
      'score', (select count(*) from public.duel_picks where duel_id = d.id and player_id = p and status = 'won'),
      'made', (select count(*) from public.duel_picks where duel_id = d.id and player_id = p))
    else json_build_object('name', (select login_name from public.logins where player_id = p),
      'score', coalesce((select sum(payout - stake) from public.duel_bets where duel_id = d.id and player_id = p and status <> 'pending'),0),
      'left', d.budget + coalesce((select sum(payout - stake) from public.duel_bets where duel_id = d.id and player_id = p),0),
      'made', (select count(*) from public.duel_bets where duel_id = d.id and player_id = p)) end $function$
;

CREATE OR REPLACE FUNCTION priv.friends_of(p uuid)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE
AS $function$
  select case when a = p then b else a end from public.friendships where status = 'accepted' and p in (a, b) $function$
;

CREATE OR REPLACE FUNCTION priv.fut_clean(d jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  with e as (select o, v, (v ->> 1)::numeric p, lag((v ->> 1)::numeric) over (order by o) a, lead((v ->> 1)::numeric) over (order by o) b
               from jsonb_array_elements(d) with ordinality t(v, o)),
  s as (select o, case when least(p - a, p - b) >= 15 then greatest(a, b) when greatest(p - a, p - b) <= -15 then least(a, b) else p end p, v from e),
  k as (select max(o) k from (select o, p, lead(p) over (order by o) nx from s) j where o <= 5 and abs(p - nx) >= 15)
  select jsonb_agg(jsonb_build_array(v -> 0, p) order by o) from s, k where o > coalesce(k.k, 0) $function$
;

CREATE OR REPLACE FUNCTION priv.graded_calls(p_player uuid)
 RETURNS TABLE(day date, side text, won boolean, model_won boolean)
 LANGUAGE sql
 STABLE
AS $function$
  select c.day, c.side, (m.home_score > m.away_score) = (c.side = 'home'),
         case when g.model_side is null then null else (m.home_score > m.away_score) = (g.model_side = 'home') end
    from public.daily_calls c join public.matches m on m.id = c.match_id
    left join public.game_of_day g on g.day = c.day and g.match_id = c.match_id
   where c.player_id = p_player and m.status <> 'open' and m.home_score is not null and m.away_score is not null and m.home_score <> m.away_score
$function$
;

CREATE OR REPLACE FUNCTION priv.is_sgp(p_parlay bigint)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select exists (select 1 from parlay_legs l where l.parlay_id = p_parlay group by l.match_id having count(*) > 1)
$function$
;

CREATE OR REPLACE FUNCTION priv.limits(p uuid)
 RETURNS player_limits
 LANGUAGE plpgsql
AS $function$
declare r public.player_limits;
begin
  update public.player_limits set daily_limit = case when pending ? 'daily_limit' then (pending->>'daily_limit')::numeric else daily_limit end,
      max_bet = case when pending ? 'max_bet' then (pending->>'max_bet')::numeric else max_bet end,
      max_legs = case when pending ? 'max_legs' then (pending->>'max_legs')::int else max_legs end, pending = null, pending_at = null
    where player_id = p and pending_at is not null and pending_at <= now();
  select * into r from public.player_limits where player_id = p;
  return r;
end $function$
;

CREATE OR REPLACE FUNCTION priv.listed(p_match bigint DEFAULT NULL::bigint)
 RETURNS TABLE(match_id bigint, name_key text, name text, status text, blocked boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select m.id, s.name_key, s.name, s.status, s.status = 'ir' or (s.status = 'out' and m.commence_time < now() + case when m.sport_key = 'americanfootball_nfl' then interval '5 days' else interval '24 hours' end)
    from matches m join player_status s on s.sport_key = m.sport_key and (priv.same_team(s.team, m.home, m.sport_key) or priv.same_team(s.team, m.away, m.sport_key))
   where m.source = 'odds_api' and m.status = 'open' and m.commence_time > now() - interval '6 hours' and m.commence_time < now() + interval '7 days' and (p_match is null or m.id = p_match) $function$
;

CREATE OR REPLACE FUNCTION priv.name_key(p text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select regexp_replace(regexp_replace(lower(regexp_replace(normalize(coalesce(p, ''), NFD), '[\u0300-\u036f]', '', 'g')), '\y(jr|sr|ii|iii|iv|v)\y\.?', '', 'g'), '[^a-z]', '', 'g') $function$
;

CREATE OR REPLACE FUNCTION priv.parlay_pays(p_quoted numeric, p_all numeric, p_left numeric, p_best numeric, p_refunded boolean)
 RETURNS numeric
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select case when p_quoted < p_all * 0.9999 then
      -- with one pick left the scaled price is always below that pick's own, so greatest() gives its own; with none left, the stake
      case when p_refunded then greatest(p_quoted * p_left / p_all, coalesce(p_best, 1)) else p_quoted * p_left / p_all end
    else p_left end
$function$
;

CREATE OR REPLACE FUNCTION priv.pick_game_of_day(p_force boolean DEFAULT false)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d date := (now() at time zone 'America/New_York')::date; cur public.game_of_day; best record;
  slate_end timestamptz := ((d + 1)::timestamp + interval '6 hours') at time zone 'America/New_York';
begin
  select * into cur from game_of_day where day = d;
  if found and not p_force and exists (select 1 from matches where id = cur.match_id and status in ('open', 'settled')) then return cur.match_id; end if;
  with fut as (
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
end $function$
;

CREATE OR REPLACE FUNCTION priv.reactions(p_kind text, p_id bigint, p_viewer uuid)
 RETURNS json
 LANGUAGE sql
 STABLE
AS $function$
  select coalesce(json_agg(json_build_object('e', emoji, 'n', n, 'mine', mine) order by first), '[]'::json)
    from (select emoji, count(*) n, bool_or(player_id = p_viewer) mine, min(at) first from public.bet_reactions where kind = p_kind and bet_id = p_id group by emoji) r $function$
;

CREATE OR REPLACE FUNCTION priv.results()
 RETURNS TABLE(player_id uuid, settled_at timestamp with time zone, stake numeric, payout numeric, status text)
 LANGUAGE sql
 STABLE
AS $function$
  select player_id, coalesce(settled_at, created_at), stake, payout, case when status = 'cashed' then 'tie' else status end from public.bets where status in ('won','lost','cashed')
  union all
  select player_id, coalesce(settled_at, created_at), stake, payout, case when status = 'cashed' then 'tie' else status end from public.parlays where status in ('won','lost','cashed')
$function$
;

CREATE OR REPLACE FUNCTION priv.room_open(p_match bigint)
 RETURNS boolean
 LANGUAGE sql
 STABLE
AS $function$ select exists (select 1 from public.matches where id = p_match and source = 'odds_api' and commence_time <= now() + interval '1 hour'
     and (status = 'open' or commence_time > now() - interval '12 hours')) $function$
;

CREATE OR REPLACE FUNCTION priv.same_line(p_id bigint)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select b.id from outcomes a join outcomes b on b.match_id = a.match_id and b.id <> a.id and b.active and b.market_key <> 'live' and b.market_key <> a.market_key
     and regexp_replace(regexp_replace(b.market_key, '^alternate_', ''), '_alternate$', '') = regexp_replace(regexp_replace(a.market_key, '^alternate_', ''), '_alternate$', '')
     and b.label = a.label and b.player is not distinct from a.player and b.point = a.point
   where a.id = p_id and not a.active order by (b.book = 'Kalshi') desc, b.updated_at desc limit 1 $function$
;

CREATE OR REPLACE FUNCTION priv.same_team(a text, b text, p_sport text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select priv.name_key(a) = priv.name_key(b) or (p_sport not like '%ncaa%' and lower(regexp_replace(a, '^.* ', '')) = lower(regexp_replace(b, '^.* ', ''))) $function$
;

CREATE OR REPLACE FUNCTION priv.sees(p_viewer uuid)
 RETURNS TABLE(player_id uuid, nm text, me boolean, fr boolean, det boolean, stk boolean, gr boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select g.player_id, g.login_name, q.me, q.fr, q.me or ((q.fr or coalesce(f.is_public, true)) and coalesce(f.show_picks, true)),
         q.me or ((q.fr or coalesce(f.is_public, true)) and coalesce(f.show_picks, true) and coalesce(f.show_stakes, false)), q.me or ((q.fr or coalesce(f.is_public, true)) and coalesce(f.show_graph, true))
    from logins g left join profile_prefs f on f.player_id = g.player_id
    cross join lateral (select coalesce(g.player_id = p_viewer, false) me, p_viewer is not null and g.player_id in (select priv.friends_of(p_viewer)) fr) q $function$
;

CREATE OR REPLACE FUNCTION priv.settle_duels()
 RETURNS void
 LANGUAGE plpgsql
AS $function$
begin
  update public.duel_bets b set status = g.res, payout = case g.res when 'won' then round(b.stake * b.odds, 2) when 'void' then b.stake else 0 end
    from (select b2.id, case
        when m.status = 'void' or m.home_score is null then 'void'
        when b2.market_key = 'h2h' then case when m.home_score = m.away_score then 'void' when (b2.sel_label = m.home) = (m.home_score > m.away_score) then 'won' else 'lost' end
        when b2.market_key = 'spreads' then case sign((case when b2.sel_label = m.home then m.home_score - m.away_score else m.away_score - m.home_score end) + b2.sel_point) when 1 then 'won' when 0 then 'void' else 'lost' end
        else case when m.home_score + m.away_score = b2.sel_point then 'void' when (b2.sel_label = 'Over') = (m.home_score + m.away_score > b2.sel_point) then 'won' else 'lost' end end as res
      from public.duel_bets b2 join public.matches m on m.id = b2.match_id where b2.status = 'pending' and m.status <> 'open') g where g.id = b.id;
  update public.duel_picks k set status = g.res
    from (select k2.duel_id, k2.player_id, k2.match_id, case when m.status = 'void' or m.home_score is null then 'void' else
        case sign((case when k2.team = m.home then m.home_score - m.away_score else m.away_score - m.home_score end) + k2.point) when 1 then 'won' when 0 then 'void' else 'lost' end end as res
      from public.duel_picks k2 join public.matches m on m.id = k2.match_id where k2.status = 'pending' and m.status <> 'open') g
    where g.duel_id = k.duel_id and g.player_id = k.player_id and g.match_id = k.match_id;
  update public.duels d set status = 'declined' where status = 'pending' and ends_at < now();
  update public.duels d set status = 'done', done_at = now(), winner = (
      select case when a > b then d.challenger when b > a then d.opponent end from (select
        case when d.kind = 'pickem' then (select count(*) from public.duel_picks where duel_id = d.id and player_id = d.challenger and status = 'won')::numeric
             else coalesce((select sum(payout - stake) from public.duel_bets where duel_id = d.id and player_id = d.challenger and status <> 'pending'),0) end a,
        case when d.kind = 'pickem' then (select count(*) from public.duel_picks where duel_id = d.id and player_id = d.opponent and status = 'won')::numeric
             else coalesce((select sum(payout - stake) from public.duel_bets where duel_id = d.id and player_id = d.opponent and status <> 'pending'),0) end b) s)
    where d.status = 'active' and d.ends_at < now()
      and ((not exists (select 1 from public.duel_bets where duel_id = d.id and status = 'pending') and not exists (select 1 from public.duel_picks where duel_id = d.id and status = 'pending'))
           or d.ends_at < now() - interval '4 days');
end $function$
;

CREATE OR REPLACE FUNCTION priv.settled_picks(p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS TABLE(kind text, id bigint, player_id uuid, at timestamp with time zone, stake numeric, odds numeric, payout numeric, status text, n integer, sel jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select 'single', b.id, b.player_id, coalesce(b.settled_at, b.created_at), b.stake, b.odds, b.payout, b.status, 1,
         jsonb_build_object('market_key', b.market_key, 'sel_label', coalesce(b.sel_label, b.pick), 'sel_player', b.sel_player, 'sel_point', b.sel_point, 'home', m.home, 'away', m.away)
    from bets b join matches m on m.id = b.match_id join logins g on g.player_id = b.player_id
   where b.status in ('won', 'lost', 'cashed') and coalesce(b.settled_at, b.created_at) >= p_from and coalesce(b.settled_at, b.created_at) < p_to
  union all
  select 'parlay', p.id, p.player_id, coalesce(p.settled_at, p.created_at), p.stake, p.odds, p.payout, p.status, l.n, l.sel
    from parlays p join logins g on g.player_id = p.player_id
    cross join lateral (select count(*)::int n, jsonb_build_object('teams', (array_agg(coalesce(x.sel_player, x.sel_label) order by x.id))[1:3]) sel from parlay_legs x where x.parlay_id = p.id) l
   where p.status in ('won', 'lost', 'cashed') and coalesce(p.settled_at, p.created_at) >= p_from and coalesce(p.settled_at, p.created_at) < p_to $function$
;

CREATE OR REPLACE FUNCTION priv.staked_today(p uuid)
 RETURNS numeric
 LANGUAGE sql
 STABLE
AS $function$
  select coalesce((select sum(stake) from public.bets where player_id = p and created_at >= priv.day_start()),0)
       + coalesce((select sum(stake) from public.parlays where player_id = p and created_at >= priv.day_start()),0) $function$
;

CREATE OR REPLACE FUNCTION priv.stats(p_ids uuid[], p_since timestamp with time zone, p_until timestamp with time zone)
 RETURNS TABLE(player_id uuid, w integer, l integer, n integer, staked numeric, profit numeric)
 LANGUAGE sql
 STABLE
AS $function$
  select r.player_id, count(*) filter (where r.status='won')::int, count(*) filter (where r.status='lost')::int, count(*)::int,
         coalesce(sum(r.stake),0), coalesce(sum(r.payout - r.stake),0)
    from priv.results() r where r.settled_at >= p_since and r.settled_at < p_until and (p_ids is null or r.player_id = any(p_ids)) group by 1 $function$
;

CREATE OR REPLACE FUNCTION priv.uname(p uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
AS $function$ select coalesce((select login_name from public.logins where player_id = p), 'a player') $function$
;

CREATE OR REPLACE FUNCTION priv.week_start(t timestamp with time zone)
 RETURNS timestamp with time zone
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select (date_trunc('week', (t at time zone 'America/New_York') - interval '1 day') + interval '1 day') at time zone 'America/New_York' $function$
;

CREATE OR REPLACE FUNCTION public.ach_due()
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r record; got text[]; fresh text[]; seeded boolean; out jsonb := '[]'::jsonb;
begin
  for r in select distinct player_id from push_subs where coalesce((live->>'ach')::boolean, true) loop
    got := priv.ach_now(r.player_id);
    seeded := exists (select 1 from achievement_marks where player_id = r.player_id and key = '_seed');
    select coalesce(array_agg(k), '{}') into fresh from unnest(got) k
      where not exists (select 1 from achievement_marks a where a.player_id = r.player_id and a.key = k);
    insert into achievement_marks (player_id, key) select r.player_id, k from unnest(fresh || (case when seeded then '{}'::text[] else array['_seed'] end)) k
      on conflict do nothing;
    if seeded and cardinality(fresh) > 0 then out := out || jsonb_build_object('player_id', r.player_id, 'keys', to_jsonb(fresh)); end if;
  end loop;
  return out;
end $function$
;

CREATE OR REPLACE FUNCTION public.add_api_usage(p_credits integer)
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  insert into api_usage (day, credits) values ((now() at time zone 'America/New_York')::date, p_credits)
  on conflict (day) do update set credits = api_usage.credits + excluded.credits
  returning credits; $function$
;

CREATE OR REPLACE FUNCTION public.add_cashout_usage(p_credits integer)
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  insert into api_usage (day, credits, cashout) values ((now() at time zone 'America/New_York')::date, 0, p_credits)
  on conflict (day) do update set cashout = api_usage.cashout + excluded.cashout
  returning cashout; $function$
;

CREATE OR REPLACE FUNCTION public.add_props_usage(p_credits integer)
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  insert into api_usage (day, credits, props) values ((now() at time zone 'America/New_York')::date, 0, p_credits)
  on conflict (day) do update set props = api_usage.props + excluded.props
  returning props; $function$
;

CREATE OR REPLACE FUNCTION public.add_sport_props_usage(p_sport text, p_credits integer)
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  insert into api_usage_sport (day, sport, props) values ((now() at time zone 'America/New_York')::date, p_sport, p_credits)
  on conflict (day, sport) do update set props = api_usage_sport.props + excluded.props
  returning props; $function$
;

CREATE OR REPLACE FUNCTION public.apply_outcome_results(p_match bigint)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare n int;
begin
  with upd as (
    update bets b set
      status = o.result,
      payout = case o.result when 'won' then round(b.stake*b.odds,2) when 'void' then b.stake else 0 end
    from outcomes o
    where b.outcome_id = o.id and b.match_id = p_match and b.status = 'pending' and o.result is not null
    returning b.player_id, b.payout),
  cr as (
    update players pl set balance = pl.balance + w.total
    from (select player_id, sum(payout) total from upd where payout > 0 group by player_id) w
    where pl.id = w.player_id returning 1)
  select count(*) into n from upd;
  return n + public.settle_parlays();
end $function$
;

CREATE OR REPLACE FUNCTION public.belt_due()
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r belt_reigns;
begin
  perform priv.belt_pass(now(), false);
  select * into r from belt_reigns where until is null and not alerted;
  if not found then return null; end if;
  if exists (select 1 from belt_reigns b where b.id <> r.id and b.alerted and b.since > now() - interval '6 hours') then update belt_reigns set alerted = true where id = r.id; return null; end if;
  update belt_reigns set alerted = true where id = r.id;
  return json_build_object('player_id', r.player_id, 'name', (select login_name from logins where player_id = r.player_id), 'ret', r.ret, 'prev', (select login_name from logins where player_id = r.prev), 'prev_id', r.prev,
    'subs', (select coalesce(json_agg(json_build_object('player_id', s.player_id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)), '[]'::json) from push_subs s join logins g on g.player_id = s.player_id where coalesce((s.live->>'belt')::boolean, true)));
end $function$
;

CREATE OR REPLACE FUNCTION public.bets_mark_settled()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  if new.status <> 'pending' and old.status = 'pending' and new.settled_at is null then new.settled_at := now(); end if;
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.block_player(p_player uuid, p_name text, p_report boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare t uuid;
begin
  select player_id into t from logins where login_name = lower(trim(p_name));
  if t is null or t = p_player then raise exception 'No player with that username'; end if;
  if not exists (select 1 from logins where player_id = p_player) then raise exception 'Set a username first'; end if;
  if p_report and (select count(*) from dm_reports where reporter = p_player and at > now() - interval '1 day') < 10 then
    insert into dm_reports (reporter, reported, reporter_name, reported_name, msgs)
    select p_player, t, priv.uname(p_player), priv.uname(t), coalesce(jsonb_agg(jsonb_build_object('from', priv.uname(x.a), 'body', x.body, 'bet', x.bet, 'at', x.at) order by x.id), '[]'::jsonb)
      from (select * from direct_messages m where least(m.a,m.b) = least(t,p_player) and greatest(m.a,m.b) = greatest(t,p_player) order by m.id desc limit 10) x;
  end if;
  insert into player_blocks (player_id, blocked) values (p_player, t) on conflict do nothing;
  delete from friendships where (a = p_player and b = t) or (a = t and b = p_player);
  delete from direct_messages m where least(m.a,m.b) = least(t,p_player) and greatest(m.a,m.b) = greatest(t,p_player);
  delete from dm_mutes where (player_id = p_player and other = t) or (player_id = t and other = p_player);
end $function$
;

CREATE OR REPLACE FUNCTION public.cash_claim(p_key text, p_secs integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare ok boolean;
begin
  insert into cash_refresh (key, at) values (p_key, now())
  on conflict (key) do update set at = now() where cash_refresh.at < now() - make_interval(secs => p_secs)
  returning true into ok;
  return coalesce(ok, false);
end $function$
;

CREATE OR REPLACE FUNCTION public.cash_compare(p_player uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with me as (select p_player f union select f from priv.friends_of(p_player) f),
  per as (select me.f, count(*) n, count(*) filter (where r.paid >= r.held_pay) good, sum(r.paid - r.held_pay) net
            from me cross join lateral priv.cash_rows(me.f) r where r.held_pay is not null group by me.f),
  allp as (select count(*) n, count(*) filter (where b.payout >= case o.result when 'won' then round(b.stake * b.odds, 2) when 'void' then b.stake else 0 end) good
             from bets b join outcomes o on o.id = b.outcome_id where b.status = 'cashed' and o.result in ('won', 'lost', 'void'))
  select json_build_object(
    'people', coalesce((select json_agg(json_build_object('me', per.f = p_player, 'name', g.login_name, 'n', per.n, 'good', per.good, 'net', round(per.net, 2))
                         order by per.good::numeric / per.n desc) from per left join logins g on g.player_id = per.f), '[]'::json),
    'all_n', (select n from allp), 'all_good', (select good from allp))
$function$
;

CREATE OR REPLACE FUNCTION public.cash_need(p_player uuid, p_kind text, p_id bigint, p_min_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_confirm boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select priv.cash_calc(p_player, p_kind, p_id, 0, p_min_at, p_confirm)
$function$
;

CREATE OR REPLACE FUNCTION public.cash_note(p_player uuid, p_kind text, p_id bigint, p_ctx jsonb)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  update cash_log set ctx = (select jsonb_object_agg(k, v) from jsonb_each(p_ctx) e(k, v)
                              where k in ('per', 'clk', 'min', 'frac', 'score', 'left', 'up') and length(v::text) < 80)
   where id = (select id from cash_log where player_id = p_player and kind = case when p_kind = 'parlay' then 'p' else 'b' end
                 and src_id = p_id and at > now() - interval '10 minutes' and ctx is null order by at desc limit 1)
$function$
;

CREATE OR REPLACE FUNCTION public.cash_out(p_player uuid, p_kind text, p_id bigint, p_pct numeric, p_expect numeric, p_mode text, p_min_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c jsonb; st numeric; amt numeric; cs numeric; pay numeric; bal numeric; nid bigint; fair numeric; mf numeric;
begin
  if p_kind = 'parlay' then select stake into st from parlays where id = p_id and player_id = p_player and status = 'pending' for update;
  else select stake into st from bets where id = p_id and player_id = p_player and status = 'pending' for update; end if;
  if not found then raise exception 'This bet has already settled'; end if;
  c := priv.cash_calc(p_player, p_kind, p_id, 5, p_min_at, true);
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
  begin mf := priv.cash_mid_factor(p_player, p_kind, p_id); exception when others then mf := null; end;
  fair := case when mf is null then null else round(amt / (1 - coalesce((c->>'fee')::numeric, 0) / 100) * mf * cs / st, 2) end;
  if cs = st then
    if p_kind = 'parlay' then update parlays set status = 'cashed', payout = pay, settled_at = now() where id = p_id;
    else update bets set status = 'cashed', payout = pay, settled_at = now() where id = p_id; end if;
    nid := p_id;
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
        select player_id, match_id, pick, cs, odds, 'cashed', pay, created_at, outcome_id, market_key, sel_label, sel_player, sel_point, now(), note, tags from bets where id = p_id
        returning id into nid;
    end if;
    perform set_config('betsim.split', '', true);
  end if;
  insert into cash_log (player_id, kind, bet_id, src_id, paid, stake, fair, fee_pct, live)
    values (p_player, case when p_kind = 'parlay' then 'p' else 'b' end, nid, p_id, pay, cs, fair, (c->>'fee')::numeric, coalesce((c->>'live')::boolean, false));
  update players set balance = balance + pay where id = p_player returning balance into bal;
  return json_build_object('ok', true, 'paid', pay, 'stake', cs, 'left', st - cs, 'balance', bal);
end $function$
;

CREATE OR REPLACE FUNCTION public.cash_store(p_rows jsonb)
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with x as (select * from jsonb_to_recordset(p_rows) as t(outcome_id bigint, price numeric, book text, reason text, detail text)),
  u as (insert into cash_prices as c (outcome_id, price, book, reason, detail, at)
          select outcome_id, price, book, reason, detail, now() from x
        on conflict (outcome_id) do update set price = excluded.price, book = excluded.book, reason = excluded.reason, detail = excluded.detail, at = excluded.at
          where coalesce(excluded.book, '') in ('Kalshi', 'ESPN')
             or not coalesce((c.reason in ('won', 'lost') and c.at > now() - interval '10 minutes') or (c.book = 'Kalshi' and c.at > now() - interval '1 minute'), false)
        returning 1)
  select count(*)::int from u;
$function$
;

CREATE OR REPLACE FUNCTION public.cash_wanted(p_markets text[], p_match bigint DEFAULT NULL::bigint, p_sport text DEFAULT NULL::text)
 RETURNS TABLE(outcome_id bigint, ext text, market_key text, label text, player text, point numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with t as (select b.outcome_id id from bets b where b.status = 'pending' and b.outcome_id is not null
             union select l.outcome_id from parlay_legs l join parlays p on p.id = l.parlay_id where p.status = 'pending' and l.status = 'pending')
  select distinct o.id, m.external_id, o.market_key, o.label, o.player, o.point
    from (select id from t union select priv.same_line(t.id) from t join outcomes a on a.id = t.id and not a.active) t
    join outcomes o on o.id = t.id
    join matches m on m.id = o.match_id
   where o.market_key = any(p_markets) and m.source in ('odds_api', 'futures') and m.status = 'open' and (p_match is null or m.id = p_match)
     and (p_sport is null or m.sport_key = p_sport)
$function$
;

CREATE OR REPLACE FUNCTION public.cashed_ungraded()
 RETURNS SETOF bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select distinct b.match_id from bets b join outcomes o on o.id = b.outcome_id join matches m on m.id = b.match_id
   where b.status = 'cashed' and o.result is null and m.status = 'settled' and m.source = 'odds_api'
$function$
;

CREATE OR REPLACE FUNCTION public.create_duel(p_player uuid, p_name text, p_kind text, p_sport text DEFAULT NULL::text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare t uuid; d duels; et timestamp := now() at time zone 'America/New_York'; s timestamptz; sk text := nullif(p_sport, 'all');
begin
  select player_id into t from logins where login_name = lower(trim(p_name));
  if t is null or t not in (select priv.friends_of(p_player)) then raise exception 'You can only challenge a friend'; end if;
  if p_kind not in ('sunday','week','pickem','day') then raise exception 'Unknown duel type'; end if;
  if sk is not null and sk not in ('americanfootball_nfl','basketball_nba','americanfootball_ncaaf','basketball_ncaab','icehockey_nhl','baseball_mlb') then raise exception 'Unknown sport'; end if;
  if exists (select 1 from duels where status in ('pending','active') and kind = p_kind and sport_key is not distinct from sk
               and ((challenger = p_player and opponent = t) or (challenger = t and opponent = p_player))) then
    raise exception 'You already have this kind of duel going with %', lower(trim(p_name)); end if;
  d.kind := p_kind; d.created_at := now(); d.sport_key := sk;
  if p_kind = 'sunday' then
    s := (date_trunc('day', et) + make_interval(days => (7 - extract(dow from et)::int) % 7)) at time zone 'America/New_York';
    d.starts_at := s; d.ends_at := s + interval '30 hours'; d.budget := 100;
  elsif p_kind = 'day' then
    select date_trunc('day', min(m.commence_time) at time zone 'America/New_York') at time zone 'America/New_York' into s
      from matches m where m.source = 'odds_api' and m.status = 'open' and m.commence_time > now() and (sk is null or m.sport_key = sk);
    if s is null then raise exception 'No games left to play in that window'; end if;
    d.starts_at := s; d.ends_at := s + interval '30 hours'; d.budget := 100;
  else
    d.starts_at := now(); d.ends_at := priv.week_start(now()) + interval '7 days'; d.budget := case when p_kind = 'week' then 250 else 0 end;
  end if;
  if not exists (select 1 from priv.duel_games(d) g where g.status = 'open' and g.commence_time > now()) then raise exception 'No games left to play in that window'; end if;
  insert into duels (challenger, opponent, kind, budget, starts_at, ends_at, sport_key) values (p_player, t, p_kind, d.budget, d.starts_at, d.ends_at, sk) returning id into d.id;
  return d.id;
end $function$
;

CREATE OR REPLACE FUNCTION public.create_league(p_player uuid, p_name text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c text; i bigint; n text := trim(p_name); abc text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
begin
  if not exists (select 1 from logins where player_id = p_player) then raise exception 'Set a username first'; end if;
  if length(n) < 3 or length(n) > 24 then raise exception 'League name must be 3–24 characters'; end if;
  if (select count(*) from league_members where player_id = p_player) >= 10 then raise exception 'You can be in up to 10 leagues'; end if;
  loop
    select string_agg(substr(abc, 1 + floor(random()*length(abc))::int, 1), '') into c from generate_series(1,6);
    exit when not exists (select 1 from leagues where code = c);
  end loop;
  insert into leagues (name, code, owner) values (n, c, p_player) returning id into i;
  insert into league_members (league_id, player_id) values (i, p_player);
  return json_build_object('id', i, 'code', c);
end $function$
;

CREATE OR REPLACE FUNCTION public.create_transfer_code(p_player uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare c text; alphabet text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; i int;
begin
  if not exists (select 1 from players where id = p_player) then raise exception 'Player not found'; end if;
  delete from transfer_codes where player_id = p_player or expires_at < now();
  loop
    c := '';
    for i in 1..6 loop c := c || substr(alphabet, 1 + (get_byte(gen_random_bytes(1),0) % length(alphabet)), 1); end loop;
    begin insert into transfer_codes values (c, p_player, now() + interval '10 minutes'); exit; exception when unique_violation then null; end;
  end loop;
  return c;
end $function$
;

CREATE OR REPLACE FUNCTION public.delete_league_message(p_player uuid, p_id bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  delete from league_messages m where m.id = p_id and (m.player_id = p_player or exists (select 1 from leagues l where l.id = m.league_id and l.owner = p_player));
  if not found then raise exception 'You can''t delete that message'; end if;
end $function$
;

CREATE OR REPLACE FUNCTION public.delete_room_message(p_player uuid, p_id bigint)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ delete from room_messages where id = p_id and player_id = p_player $function$
;

CREATE OR REPLACE FUNCTION public.dm_mute(p_player uuid, p_name text, p_on boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare t uuid := priv.dm_friend(p_player, p_name);
begin
  if p_on then insert into dm_mutes values (p_player, t) on conflict do nothing; else delete from dm_mutes where player_id = p_player and other = t; end if;
end $function$
;

CREATE OR REPLACE FUNCTION public.drop_push_sub(p_endpoint text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ delete from push_subs where endpoint = p_endpoint $function$
;

CREATE OR REPLACE FUNCTION public.due_notifications()
 RETURNS TABLE(endpoint text, p256dh text, auth text, title text, body text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare et timestamp := now() at time zone 'America/New_York'; wk date; t0 timestamptz; t1 timestamptz;
begin
  return query select * from priv.due_base();
  if extract(isodow from et) <> 2 or extract(hour from et) <> 9 then return; end if;
  wk := et::date - 7; t0 := wk::timestamp at time zone 'America/New_York'; t1 := (wk + 7)::timestamp at time zone 'America/New_York';
  return query
  with who as (select distinct s.player_id from push_subs s where coalesce((s.live->>'digest')::boolean, true)
                  and not exists (select 1 from notif_log g where g.player_id = s.player_id and g.kind = 'digest' and g.ref = wk::text)),
  txt as (select w.player_id, priv.digest_text(w.player_id, t0, t1) body from who w),
  fresh as (insert into notif_log (player_id, kind, ref) select x.player_id, 'digest', wk::text from txt x where x.body is not null
              on conflict do nothing returning player_id)
  select s.endpoint, s.p256dh, s.auth, 'Your week in three numbers'::text, x.body
    from fresh f join txt x on x.player_id = f.player_id join push_subs s on s.player_id = f.player_id and coalesce((s.live->>'digest')::boolean, true);
end $function$
;

CREATE OR REPLACE FUNCTION public.friend_remove(p_player uuid, p_name text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare t uuid;
begin
  select player_id into t from logins where login_name = lower(trim(p_name));
  delete from friendships where (a = p_player and b = t) or (a = t and b = p_player);
end $function$
;

CREATE OR REPLACE FUNCTION public.friend_request(p_player uuid, p_name text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare t uuid; n text := lower(trim(p_name));
begin
  if not exists (select 1 from logins where player_id = p_player) then raise exception 'Set a username first'; end if;
  select player_id into t from logins where login_name = n;
  if t is null then raise exception 'No player with that username'; end if;
  if t = p_player then raise exception 'That is you'; end if;
  if priv.blocked(p_player, t) then raise exception 'No player with that username'; end if;
  if exists (select 1 from friendships where status = 'accepted' and ((a = p_player and b = t) or (a = t and b = p_player))) then return 'friends'; end if;
  if exists (select 1 from friendships where a = t and b = p_player) then
    update friendships set status = 'accepted', accepted_at = now() where a = t and b = p_player; return 'friends'; end if;
  if (select count(*) from friendships where a = p_player and status = 'pending') >= 30 then raise exception 'Too many open requests'; end if;
  insert into friendships (a, b) values (p_player, t) on conflict do nothing;
  return 'sent';
end $function$
;

CREATE OR REPLACE FUNCTION public.friend_respond(p_player uuid, p_name text, p_accept boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare t uuid;
begin
  select player_id into t from logins where login_name = lower(trim(p_name));
  if p_accept then update friendships set status = 'accepted', accepted_at = now() where a = t and b = p_player and status = 'pending';
  else delete from friendships where a = t and b = p_player and status = 'pending'; end if;
end $function$
;

CREATE OR REPLACE FUNCTION public.fut_follow(p_player uuid, p_outcome bigint, p_threshold numeric, p_hilo boolean, p_daily boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o record; b numeric;
begin
  if p_threshold not in (2, 5, 10) then return jsonb_build_object('ok', false, 'reason', 'bad'); end if;
  if not exists (select 1 from players where id = p_player) then return jsonb_build_object('ok', false, 'reason', 'bad'); end if;
  select oc.id, oc.ext, coalesce(oc.player, oc.label) nm, oc.label, m.home into o
    from outcomes oc join matches m on m.id = oc.match_id where oc.id = p_outcome and m.source = 'futures' and oc.ext is not null and oc.ext not like 'pm:%';
  if not found then return jsonb_build_object('ok', false, 'reason', 'no_chart'); end if;
  select (days -> -1 ->> 1)::numeric into b from fut_history where ext = o.ext;
  if o.label = 'Under' and b is not null then b := 100 - b; end if;
  insert into fut_follows (player_id, outcome_id, ext, name, threshold, hilo, daily, base)
  values (p_player, p_outcome, o.ext, o.nm || case when o.label in ('Over', 'Under') then ' ' || o.label else '' end || ': ' || o.home, p_threshold, p_hilo, p_daily, b)
  on conflict (player_id, outcome_id) do update set threshold = excluded.threshold, hilo = excluded.hilo, daily = excluded.daily,
    base = coalesce(fut_follows.base, excluded.base);
  return jsonb_build_object('ok', true, 'base', b);
end $function$
;

CREATE OR REPLACE FUNCTION public.fut_follow_watch()
 RETURNS TABLE(player_id uuid, outcome_id bigint, ext text, name text, label text, threshold numeric, hilo boolean, daily boolean, base numeric, last_at timestamp with time zone, lo numeric, hi numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select f.player_id, f.outcome_id, f.ext, f.name, o.label, f.threshold, f.hilo, f.daily, f.base, f.last_at,
         (select min((e ->> 1)::numeric) from jsonb_array_elements(c.days) e where (e ->> 0)::int < (c.days -> -1 ->> 0)::int),
         (select max((e ->> 1)::numeric) from jsonb_array_elements(c.days) e where (e ->> 0)::int < (c.days -> -1 ->> 0)::int)
    from fut_follows f join outcomes o on o.id = f.outcome_id left join fut_history h on h.ext = f.ext
    left join lateral (select priv.fut_clean(h.days) days) c on true
   where o.result is null $function$
;

CREATE OR REPLACE FUNCTION public.fut_movers(p_sport text, p_n integer DEFAULT 3)
 RETURNS TABLE(outcome_id bigint, match_id bigint, market text, name text, now_pct numeric, then_pct numeric, vals jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with p as (
    select o.id, m.id mid, m.home market, coalesce(o.player, o.label) nm, priv.fut_clean(h.days) days
      from matches m join outcomes o on o.match_id = m.id join fut_history h on h.ext = o.ext
     where m.source = 'futures' and m.status = 'open' and m.sport_key like p_sport || 'x:%'
       and split_part(m.sport_key, ':', 2) not in ('wins', 'mile') and o.active and o.label not in ('Over', 'Under')),
  q as (select p.*, jsonb_array_length(days) n from p),
  r as (select q.*, (days -> -1 ->> 1)::numeric now_pct, (days -> greatest(n - 31, 0) ->> 1)::numeric then_pct from q where n >= 8),
  top as (select * from r where greatest(now_pct, then_pct) >= 3 order by abs(now_pct - then_pct) desc, id limit least(greatest(p_n, 1), 10))
  select id, mid, market, nm, now_pct, then_pct,
         (select jsonb_agg(e -> 1 order by ord) from jsonb_array_elements(top.days) with ordinality t(e, ord) where ord > top.n - 31)
    from top order by abs(now_pct - then_pct) desc, id $function$
;

CREATE OR REPLACE FUNCTION public.fut_unfollow(p_player uuid, p_outcome bigint)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ delete from fut_follows where player_id = p_player and outcome_id = p_outcome $function$
;

CREATE OR REPLACE FUNCTION public.get_bot(p_key text DEFAULT 'coin'::text)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'priv'
AS $function$
  select json_build_object('key', t.key, 'name', t.name, 'rule', t.rule, 'balance', p.balance, 'start', p.starting_balance, 'since', t.started_at,
    'bets', coalesce((select json_agg(json_build_object('match_id', b.match_id, 'home', m.home, 'away', m.away, 'commence_time', m.commence_time,
        'market_key', b.market_key, 'sel_label', b.sel_label, 'sel_point', b.sel_point, 'odds', b.odds, 'stake', b.stake,
        'status', b.status, 'payout', b.payout, 'settled_at', b.settled_at) order by b.created_at, b.id)
      from bets b join matches m on m.id = b.match_id where b.player_id = p.id), '[]'::json))
  from priv.bots t join players p on p.id = t.player_id where t.key = coalesce(p_key, 'coin')
$function$
;

CREATE OR REPLACE FUNCTION public.get_bots()
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'priv'
AS $function$
  select coalesce(json_agg(json_build_object('key', b.key, 'name', b.name, 'rule', b.rule, 'start', p.starting_balance, 'since', b.started_at,
      'w', (select count(*) from bets t where t.player_id = b.player_id and t.status = 'won'),
      'l', (select count(*) from bets t where t.player_id = b.player_id and t.status = 'lost'),
      'open', (select count(*) from bets t where t.player_id = b.player_id and t.status = 'pending'),
      'pts', coalesce((select json_agg(json_build_array((extract(epoch from t.settled_at) * 1000)::bigint, t.payout - t.stake) order by t.settled_at, t.id)
                         from bets t where t.player_id = b.player_id and t.status in ('won','lost','void') and t.settled_at is not null), '[]'::json)) order by b.sort), '[]'::json)
  from priv.bots b join players p on p.id = b.player_id
$function$
;

CREATE OR REPLACE FUNCTION public.get_calls(p_player uuid)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d date := (now() at time zone 'America/New_York')::date; today text; streak int := 0; best int := 0; run int := 0; r record; out json;
begin
  select side into today from daily_calls where player_id = p_player and day = d;
  for r in select won from priv.graded_calls(p_player) order by day loop
    run := case when r.won then run + 1 else 0 end; best := greatest(best, run);
  end loop;
  streak := run;
  select json_build_object('today', today, 'streak', streak, 'best', best,
           'w', count(*) filter (where won), 'l', count(*) filter (where not won),
           'yw', count(*) filter (where won and extract(year from day) = extract(year from d)), 'yl', count(*) filter (where not won and extract(year from day) = extract(year from d)),
           'mw', count(*) filter (where model_won and extract(year from day) = extract(year from d)), 'ml', count(*) filter (where not model_won and extract(year from day) = extract(year from d)),
           'last', (select json_build_object('day', g.day, 'won', g.won) from priv.graded_calls(p_player) g order by g.day desc limit 1))
    into out from priv.graded_calls(p_player);
  return out;
end $function$
;

CREATE OR REPLACE FUNCTION public.get_cash_insights(p_player uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(json_agg(r order by r.cashed_at desc), '[]'::json) from (select * from priv.cash_rows(p_player) limit 1000) r
$function$
;

CREATE OR REPLACE FUNCTION public.get_cash_values(p_player uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(json_agg(v), '[]'::json) from (
    select (priv.cash_calc(p_player, 'single', b.id) - 'need') || jsonb_build_object('id', b.id::text) v
      from bets b join matches m on m.id = b.match_id
     where b.player_id = p_player and b.status = 'pending' and b.outcome_id is not null and m.source in ('odds_api', 'futures')
    union all
    select (priv.cash_calc(p_player, 'parlay', p.id) - 'need') || jsonb_build_object('id', 'p' || p.id)
      from parlays p where p.player_id = p_player and p.status = 'pending') t
$function$
;

CREATE OR REPLACE FUNCTION public.get_closing_lines(p_player uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(json_agg(json_build_object('id', b.id, 'point', h.point, 'price', h.price)), '[]'::json)
    from bets b join matches m on m.id = b.match_id
    join lateral (select point, price from line_history h where h.match_id = b.match_id and h.market_key = b.market_key and h.label = b.sel_label and h.at <= m.commence_time
                   order by h.at desc limit 1) h on true
   where b.player_id = p_player and b.market_key in ('h2h','spreads','totals') and b.sel_player is null and m.commence_time <= now()
     and exists (select 1 from line_history h2 where h2.match_id = b.match_id and h2.market_key = b.market_key and h2.label = b.sel_label and h2.at <= b.created_at) $function$
;

CREATE OR REPLACE FUNCTION public.get_crowd()
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'priv'
AS $function$
  select json_build_object('skipped', (select count(*) from priv.crowd where skipped),
    'games', coalesce((select json_agg(json_build_object('home', m.home, 'away', m.away, 'commence_time', m.commence_time, 'players', c.players, 'pct', c.pct,
        'crowd_label', c.crowd_label, 'crowd_point', c.crowd_point, 'crowd_odds', c.crowd_price,
        'fade_label', b.sel_label, 'fade_point', b.sel_point, 'fade_odds', b.odds, 'status', b.status, 'settled_at', b.settled_at) order by m.commence_time, m.id)
      from priv.crowd c join matches m on m.id = c.match_id
      join bets b on b.match_id = c.match_id and b.player_id = (select player_id from priv.bots where key = 'fade')
      where not c.skipped), '[]'::json))
$function$
;

CREATE OR REPLACE FUNCTION public.get_discover(p_player uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with v as (select * from priv.sees(p_player)),
  wk as (select priv.week_start(now()) w1, priv.week_start(priv.week_start(now()) - interval '1 day') w0),
  now_ as (select * from priv.board_at('infinity')), was as (select * from priv.board_at(now() - interval '7 days')),
  me as (select pos from now_ where player_id = p_player),
  shown as (select n.*, v.nm, v.me, v.fr, v.det, v.stk, v.gr, w.pos was, coalesce(nullif(p.starting_balance, 0), 100) st from now_ n join v on v.player_id = n.player_id join players p on p.id = n.player_id
              left join was w on w.player_id = n.player_id where n.pos <= 10 or abs(n.pos - (select pos from me)) <= 1),
  res as (select r.*, (r.settled_at at time zone 'America/New_York')::date d from priv.results() r where r.player_id in (select player_id from shown)),
  days as (select x.player_id, json_agg(json_build_array(x.d, round(x.cum / s.st * 100, 1)) order by x.d) s from (
             select player_id, d, sum(sum(payout - stake)) over (partition by player_id order by d) cum from res group by player_id, d) x join shown s on s.player_id = x.player_id where s.gr group by x.player_id),
  tot as (select player_id, count(*) filter (where status = 'won') w, count(*) filter (where status = 'lost') l, count(*) filter (where status = 'tie') t, sum(payout - stake) profit, max(payout - stake) best, avg(stake) av from res group by player_id),
  pk as (select * from priv.settled_picks('-infinity', 'infinity')),
  long as (select distinct on (player_id) player_id, odds from pk where status = 'won' order by player_id, odds desc),
  lw as (select k.*, v.nm, v.me, v.fr, v.stk from pk k join v on v.player_id = k.player_id and v.det, wk where k.at >= wk.w0 and k.at < wk.w1),
  climb as (select v.nm, v.me, a.pos p0, b.pos p1 from wk cross join lateral priv.board_at(wk.w0) a join lateral priv.board_at(wk.w1) b on b.player_id = a.player_id join v on v.player_id = a.player_id where b.pos < a.pos order by a.pos - b.pos desc, b.pos limit 1),
  rec as (select v.nm, v.me, r.w, r.l, r.t from wk cross join lateral (select player_id, count(*) filter (where status = 'won') w, count(*) filter (where status = 'lost') l, count(*) filter (where status = 'tie') t from priv.results() z where z.settled_at >= wk.w0 and z.settled_at < wk.w1 group by player_id) r
            join v on v.player_id = r.player_id where r.w + r.l >= 3 and r.w > r.l order by r.w - r.l desc, r.w desc, v.nm limit 1),
  aw as (
    select 1 o, json_build_object('k', 'win', 'name', nm, 'me', me, 'amount', payout - stake, 'n', n, 'sel', sel) j from (select * from lw where status = 'won' order by payout - stake desc limit 1) a
    union all select 2, json_build_object('k', 'long', 'name', nm, 'me', me, 'odds', odds, 'n', n, 'sel', sel) from (select * from lw where status = 'won' and odds >= 2 order by odds desc limit 1) a
    union all select 3, json_build_object('k', 'record', 'name', nm, 'me', me, 'w', w, 'l', l, 't', t) from rec
    union all select 4, json_build_object('k', 'bold', 'name', nm, 'me', me, 'odds', odds, 'n', n, 'sel', sel) from (select * from lw where status = 'lost' and odds >= 6 order by odds desc limit 1) a
    union all select 5, json_build_object('k', 'climb', 'name', nm, 'me', me, 'from', p0, 'to', p1) from climb),
  mo as (select k.*, v.nm, v.me, v.fr, v.stk from pk k join v on v.player_id = k.player_id and v.det join players p on p.id = k.player_id
          where k.at > now() - interval '7 days' and ((k.status = 'won' and (k.odds >= 2.5 or k.payout - k.stake >= coalesce(nullif(p.starting_balance, 0), 100) * 0.2)) or (k.status = 'lost' and k.odds >= 10))
          order by k.at desc limit 12),
  op as (select b.id, b.outcome_id, b.created_at, v.nm, v.me from bets b join v on v.player_id = b.player_id and (v.me or v.fr) and v.det join outcomes o on o.id = b.outcome_id and o.active
           join matches m on m.id = b.match_id and m.status = 'open' and (m.commence_time > now() or m.source = 'futures')
          where b.status = 'pending' and b.created_at > now() - interval '7 days' order by v.me, b.created_at desc limit 1)
  select json_build_object('total', (select count(*) from now_),
    'rows', (select coalesce(json_agg(json_build_object('name', s.nm, 'me', s.me, 'fr', s.fr, 'pos', s.pos, 'ret', round(s.ret, 1), 'start', s.st, 'now', round(s.st + t.profit, 2), 'w', t.w, 'l', t.l, 't', t.t,
               'up', case when s.was is not null then s.was - s.pos end, 'days', d.s, 'best', case when s.det then round(t.best, 2) end, 'long', case when s.det then g.odds end, 'avg', case when s.stk then round(t.av, 2) end) order by s.pos), '[]'::json)
               from shown s join tot t on t.player_id = s.player_id left join days d on d.player_id = s.player_id left join long g on g.player_id = s.player_id),
    'belt', (select json_build_object('id', b.id, 'name', h.login_name, 'me', coalesce(h.player_id = p_player, false), 'fr', coalesce(h.player_id in (select priv.friends_of(p_player)), false), 'since', b.since, 'ret', b.ret, 'prev', pv.login_name, 'prevMe', coalesce(b.prev = p_player, false))
               from belt_reigns b join logins h on h.player_id = b.player_id left join logins pv on pv.player_id = b.prev where b.until is null),
    'week', (select json_build_object('from', w0, 'to', w1 - interval '1 second') from wk),
    'awards', (select coalesce(json_agg(j order by o), '[]'::json) from aw),
    'moments', (select coalesce(json_agg(json_build_object('kind', kind, 'id', id, 'name', nm, 'me', me, 'fr', fr, 'at', at, 'won', status = 'won', 'odds', odds, 'n', n, 'sel', sel, 'stake', case when stk then stake end,
                  'oof', exists (select 1 from bet_reactions r where r.kind = mo.kind and r.bet_id = mo.id and r.player_id = p_player and r.emoji = '😬')) order by at desc), '[]'::json) from mo),
    'open', (select json_build_object('name', op.nm, 'me', op.me, 'at', op.created_at, 'pick', json_build_object('id', o.id, 'match_id', o.match_id, 'market_key', o.market_key, 'label', o.label, 'player', o.player, 'point', o.point, 'price', o.price, 'active', o.active,
               'home', m.home, 'away', m.away, 'commence_time', m.commence_time)) from op join outcomes o on o.id = op.outcome_id join matches m on m.id = o.match_id)) $function$
;

CREATE OR REPLACE FUNCTION public.get_dm(p_player uuid, p_name text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare t uuid := priv.dm_friend(p_player, p_name);
begin
  update direct_messages set read_at = now() where a = t and b = p_player and read_at is null;
  return json_build_object('name', priv.uname(t), 'muted', exists (select 1 from dm_mutes where player_id = p_player and other = t),
    'msgs', (select coalesce(json_agg(json_build_object('id', x.id, 'me', x.a = p_player, 'body', x.body, 'bet', x.bet, 'at', x.at, 'seen', x.read_at is not null) order by x.id), '[]'::json)
      from (select * from direct_messages m where least(m.a,m.b) = least(t,p_player) and greatest(m.a,m.b) = greatest(t,p_player) order by m.id desc limit 100) x));
end $function$
;

CREATE OR REPLACE FUNCTION public.get_duel(p_player uuid, p_duel bigint)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d duels; o uuid;
begin
  perform priv.settle_duels();
  select * into d from duels where id = p_duel and p_player in (challenger, opponent);
  if not found then raise exception 'Duel not found'; end if;
  o := case when d.challenger = p_player then d.opponent else d.challenger end;
  return json_build_object('id', d.id, 'kind', d.kind, 'sport', d.sport_key, 'status', d.status, 'incoming', d.opponent = p_player, 'budget', d.budget, 'starts_at', d.starts_at, 'ends_at', d.ends_at,
    'won', case when d.status = 'done' then case when d.winner = p_player then 'me' when d.winner is null then 'tie' else 'them' end end,
    'me', priv.duel_score(d, p_player), 'them', priv.duel_score(d, o),
    'games_left', (select count(*) from priv.duel_games(d) g where g.status = 'open'),
    'bets', coalesce((select json_agg(json_build_object('mine', b.player_id = p_player, 'match_id', b.match_id, 'market_key', b.market_key, 'sel_label', b.sel_label, 'sel_point', b.sel_point,
        'odds', b.odds, 'stake', b.stake, 'status', b.status, 'payout', b.payout, 'home', m.home, 'away', m.away, 'commence_time', m.commence_time, 'sport_key', m.sport_key) order by m.commence_time, b.id)
      from duel_bets b join matches m on m.id = b.match_id where b.duel_id = d.id and (b.player_id = p_player or m.commence_time <= now())), '[]'::json),
    'picks', coalesce((select json_agg(json_build_object('mine', k.player_id = p_player, 'match_id', k.match_id, 'team', k.team, 'point', k.point, 'status', k.status) order by k.match_id)
      from duel_picks k join matches m on m.id = k.match_id where k.duel_id = d.id and (k.player_id = p_player or m.commence_time <= now())), '[]'::json),
    'hidden', (select count(*) from duel_bets b join matches m on m.id = b.match_id where b.duel_id = d.id and b.player_id = o and m.commence_time > now())
            + (select count(*) from duel_picks k join matches m on m.id = k.match_id where k.duel_id = d.id and k.player_id = o and m.commence_time > now()),
    'games', coalesce((select json_agg(json_build_object('id', g.id, 'sport_key', g.sport_key, 'home', g.home, 'away', g.away, 'commence_time', g.commence_time, 'status', g.status, 'home_score', g.home_score, 'away_score', g.away_score,
        'outs', (select coalesce(json_agg(json_build_object('id', x.id, 'market_key', x.market_key, 'label', x.label, 'point', x.point, 'price', x.price)), '[]'::json)
                   from outcomes x where x.match_id = g.id and x.active and x.market_key in ('h2h','spreads','totals') and g.status = 'open' and g.commence_time > now())) order by g.commence_time, g.id)
      from priv.duel_games(d) g), '[]'::json));
end $function$
;

CREATE OR REPLACE FUNCTION public.get_duels(p_player uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform priv.settle_duels();
  return (select coalesce(json_agg(json_build_object('id', d.id, 'kind', d.kind, 'sport', d.sport_key, 'status', d.status, 'incoming', d.opponent = p_player, 'ends_at', d.ends_at, 'starts_at', d.starts_at, 'budget', d.budget,
      'me', priv.duel_score(d, p_player), 'them', priv.duel_score(d, case when d.challenger = p_player then d.opponent else d.challenger end),
      'won', case when d.status = 'done' then case when d.winner = p_player then 'me' when d.winner is null then 'tie' else 'them' end end) order by d.created_at desc), '[]'::json)
    from duels d where p_player in (d.challenger, d.opponent) and d.status <> 'declined' and d.created_at > now() - interval '30 days');
end $function$
;

CREATE OR REPLACE FUNCTION public.get_fair_sides(p_player uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(json_agg(json_build_object('id', b.id, 'opp', o.price)), '[]'::json)
    from bets b
    join lateral (select h.price, h.point from line_history h
                   where h.match_id = b.match_id and h.market_key = b.market_key and h.label <> b.sel_label and h.at <= b.created_at
                   order by h.at desc limit 1) o on true
   where b.player_id = p_player and b.market_key in ('h2h','spreads','totals') and b.sel_player is null
     and o.price > 1 and (b.market_key = 'h2h' or abs(o.point) = abs(b.sel_point))
$function$
;

CREATE OR REPLACE FUNCTION public.get_friend_feed(p_player uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(json_agg(x order by x.at desc), '[]'::json) from (
    (select g.login_name as name, b.created_at as at, 'single' as kind, b.stake, b.odds, b.status,
            jsonb_build_array(jsonb_build_object('outcome_id', b.outcome_id, 'match_id', b.match_id, 'market_key', b.market_key, 'sel_label', b.sel_label, 'sel_player', b.sel_player,
              'sel_point', b.sel_point, 'odds', b.odds, 'home', m.home, 'away', m.away, 'commence_time', m.commence_time)) as legs,
            b.id, priv.reactions('single', b.id, p_player) as reactions
       from bets b join matches m on m.id = b.match_id join logins g on g.player_id = b.player_id
      where b.player_id in (select priv.friends_of(p_player)) and b.outcome_id is not null and b.created_at > now() - interval '7 days'
      order by b.created_at desc limit 40)
    union all
    (select g.login_name, p.created_at, 'parlay', p.stake, p.odds, p.status,
            (select jsonb_agg(jsonb_build_object('outcome_id', l.outcome_id, 'match_id', l.match_id, 'market_key', l.market_key, 'sel_label', l.sel_label, 'sel_player', l.sel_player,
              'sel_point', l.sel_point, 'odds', l.odds, 'home', m.home, 'away', m.away, 'commence_time', m.commence_time) order by m.commence_time, l.id)
               from parlay_legs l join matches m on m.id = l.match_id where l.parlay_id = p.id),
            p.id, priv.reactions('parlay', p.id, p_player)
       from parlays p join logins g on g.player_id = p.player_id
      where p.player_id in (select priv.friends_of(p_player)) and p.created_at > now() - interval '7 days'
      order by p.created_at desc limit 20)) x $function$
;

CREATE OR REPLACE FUNCTION public.get_friend_picks(p_player uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'priv'
AS $function$
  with t as (
    select player_id, outcome_id from bets where status = 'pending' and outcome_id is not null
    union all
    select p.player_id, l.outcome_id from parlay_legs l join parlays p on p.id = l.parlay_id where p.status = 'pending')
  select coalesce(json_agg(q order by q.n desc, q.id), '[]'::json) from (
    select o.id, o.match_id, o.market_key, o.label, o.player, o.point, o.price, m.home, m.away, m.commence_time,
           count(distinct g.login_name) as n, array_agg(distinct g.login_name) as names
      from t join logins g on g.player_id = t.player_id
      join outcomes o on o.id = t.outcome_id and o.active
      join matches m on m.id = o.match_id and m.status = 'open' and m.commence_time > now()
     where t.player_id in (select priv.friends_of(p_player))
     group by o.id, m.id order by count(distinct g.login_name) desc, o.id limit 12) q $function$
;

CREATE OR REPLACE FUNCTION public.get_friends(p_player uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select json_build_object(
    'friends', coalesce((select json_agg(json_build_object('name', g.login_name, 'w', coalesce(s.w,0), 'l', coalesce(s.l,0), 't', coalesce(s.n - s.w - s.l,0), 'profit', coalesce(s.profit,0),
        'ret', round(100 * coalesce(s.profit,0) / coalesce(nullif(pl.starting_balance, 0), 100), 1),
        'open', (select count(*) from bets where player_id = f and status = 'pending') + (select count(*) from parlays where player_id = f and status = 'pending')) order by g.login_name)
      from priv.friends_of(p_player) f join logins g on g.player_id = f join players pl on pl.id = f
      left join priv.stats(null, priv.week_start(now()), 'infinity') s on s.player_id = f), '[]'::json),
    'incoming', coalesce((select json_agg(g.login_name order by x.created_at) from friendships x join logins g on g.player_id = x.a where x.b = p_player and x.status = 'pending'), '[]'::json),
    'outgoing', coalesce((select json_agg(g.login_name order by x.created_at) from friendships x join logins g on g.player_id = x.b where x.a = p_player and x.status = 'pending'), '[]'::json)) $function$
;

CREATE OR REPLACE FUNCTION public.get_fut_follows(p_player uuid)
 RETURNS TABLE(outcome_id bigint, threshold numeric, hilo boolean, daily boolean, base numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select outcome_id, threshold, hilo, daily, base from fut_follows where player_id = p_player $function$
;

CREATE OR REPLACE FUNCTION public.get_game_of_day()
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r public.game_of_day; d date := (now() at time zone 'America/New_York')::date; rec json; last json;
begin
  select * into r from game_of_day where day = d;
  if not found then perform priv.pick_game_of_day(); select * into r from game_of_day where day = d; end if;
  with graded as (
    select g.day, g.model_side, round(100.0 * g.model_wins / nullif(g.model_n, 0)) pct, m.home, m.away,
           case when m.home_score is null or m.away_score is null or m.home_score = m.away_score then null
                else (m.home_score > m.away_score) = (g.model_side = 'home') end won,
           m.home_score, m.away_score
      from game_of_day g join matches m on m.id = g.match_id
     where g.model_side is not null and m.status <> 'open' and g.day < d + 1)
  select json_build_object('w', count(*) filter (where won), 'l', count(*) filter (where not won), 'month', to_char(d, 'FMMonth')) into rec
    from graded where date_trunc('month', day) = date_trunc('month', d::timestamp);
  select json_build_object('day', day, 'home', home, 'away', away, 'side', model_side, 'pct', pct, 'won', won, 'hs', home_score, 'as', away_score) into last
    from (select * from (with g2 as (
      select g.day, g.model_side, round(100.0 * g.model_wins / nullif(g.model_n, 0)) pct, m.home, m.away, m.home_score, m.away_score,
             case when m.home_score is null or m.away_score is null or m.home_score = m.away_score then null else (m.home_score > m.away_score) = (g.model_side = 'home') end won
        from game_of_day g join matches m on m.id = g.match_id where g.model_side is not null and m.status <> 'open' and g.day < d)
      select * from g2 where won is not null order by day desc limit 1) z) y;
  if r.day is null then return json_build_object('record', rec, 'last', last); end if;
  return json_build_object('day', r.day, 'match_id', r.match_id, 'reason', r.reason, 'side', r.model_side, 'pct', round(100.0 * r.model_wins / nullif(r.model_n, 0)), 'record', rec, 'last', last);
end $function$
;

CREATE OR REPLACE FUNCTION public.get_inbox(p_player uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select json_build_object(
    'unread', (select count(*) from direct_messages m where m.b = p_player and m.read_at is null and m.a in (select priv.friends_of(p_player))),
    'chats', coalesce((select json_agg(json_build_object('name', g.login_name, 'last', l.body, 'bet', l.bet is not null, 'at', l.at, 'me', l.a = p_player,
        'unread', (select count(*) from direct_messages u where u.a = f and u.b = p_player and u.read_at is null),
        'muted', exists (select 1 from dm_mutes mu where mu.player_id = p_player and mu.other = f)) order by l.at desc nulls last, g.login_name)
      from priv.friends_of(p_player) f join logins g on g.player_id = f
      left join lateral (select m.a, m.body, m.bet, m.at from direct_messages m where least(m.a,m.b) = least(f,p_player) and greatest(m.a,m.b) = greatest(f,p_player) order by m.id desc limit 1) l on true), '[]'::json),
    'blocked', coalesce((select json_agg(g.login_name order by g.login_name) from player_blocks k join logins g on g.player_id = k.blocked where k.player_id = p_player), '[]'::json)) $function$
;

CREATE OR REPLACE FUNCTION public.get_leaderboard(p_player uuid, p_period text DEFAULT 'week'::text, p_league bigint DEFAULT NULL::bigint, p_friends boolean DEFAULT false)
 RETURNS TABLE(name text, me boolean, w integer, l integer, n integer, staked numeric, profit numeric, prev_n integer, prev_staked numeric, prev_profit numeric, start numeric, pos integer, total integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare since timestamptz; ids uuid[];
begin
  since := case p_period when 'week' then priv.week_start(now())
    when 'month' then date_trunc('month', now() at time zone 'America/New_York') at time zone 'America/New_York'
    when 'season' then make_timestamptz(extract(year from now())::int - case when extract(month from now()) < 8 then 1 else 0 end, 8, 1, 0, 0, 0, 'America/New_York')
    else '-infinity'::timestamptz end;
  if p_league is not null then
    if not exists (select 1 from league_members where league_id = p_league and player_id = p_player) then raise exception 'You are not in this league'; end if;
    select array_agg(player_id) into ids from league_members where league_id = p_league;
  elsif p_friends then
    select array_agg(x) into ids from (select priv.friends_of(p_player) x union select p_player) q;
  end if;
  return query
  with cur as (select * from priv.stats(ids, since, 'infinity')),
       prev as (select * from priv.stats(ids, since, now() - interval '24 hours')),
       who as (select g.player_id, g.login_name from logins g where case when ids is null then g.player_id in (select c.player_id from cur c) or g.player_id = p_player else g.player_id = any(ids) end),
       al as (select w.login_name nm, w.player_id = p_player mine, coalesce(c.w,0) cw, coalesce(c.l,0) cl, coalesce(c.n,0) cn, coalesce(c.staked,0) cs, coalesce(c.profit,0) cp,
                     coalesce(p.n,0) pn, coalesce(p.staked,0) ps, coalesce(p.profit,0) pp, coalesce(nullif(pl.starting_balance, 0), 100) st
                from who w join players pl on pl.id = w.player_id left join cur c on c.player_id = w.player_id left join prev p on p.player_id = w.player_id),
       rk as (select al.*, row_number() over (order by al.cp / al.st desc, al.nm) rn,
                     case when al.cn > 0 then (row_number() over (partition by al.cn > 0 order by round(al.cp / al.st * 100, 1) desc, al.nm))::int end ps_,
                     (count(*) filter (where al.cn > 0) over ())::int tot from al)
  select r.nm, r.mine, r.cw::int, r.cl::int, r.cn::int, r.cs, r.cp, r.pn::int, r.ps, r.pp, r.st, r.ps_, r.tot
    from rk r where r.rn <= 300 or r.mine or abs(r.ps_ - (select m.ps_ from rk m where m.mine)) <= 5
   order by r.rn;
end $function$
;

CREATE OR REPLACE FUNCTION public.get_league(p_player uuid, p_league bigint)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare ids uuid[]; r json;
begin
  if not exists (select 1 from league_members where league_id = p_league and player_id = p_player) then raise exception 'You are not in this league'; end if;
  select array_agg(player_id) into ids from league_members where league_id = p_league;
  select json_build_object('id', l.id, 'name', l.name, 'code', l.code, 'members', cardinality(ids),
    'past', coalesce((select json_agg(json_build_object('week_start', q.ws, 'winner', q.login_name, 'profit', q.profit, 'ret', q.ret, 'me', q.player_id = p_player) order by q.ws desc)
      from (select distinct on (ws) ws, g.login_name, x.profit, round(100 * x.profit / coalesce(nullif(pl.starting_balance, 0), 100), 1) ret, x.player_id
              from (select priv.week_start(r.settled_at) ws, r.player_id, sum(r.payout - r.stake) profit from priv.results() r
                     where r.player_id = any(ids) and r.settled_at >= priv.week_start(now()) - interval '28 days' and r.settled_at < priv.week_start(now()) group by 1, 2) x
              join logins g on g.player_id = x.player_id join players pl on pl.id = x.player_id
             order by ws, x.profit / coalesce(nullif(pl.starting_balance, 0), 100) desc) q), '[]'::json))
    into r from leagues l where l.id = p_league;
  return r;
end $function$
;

CREATE OR REPLACE FUNCTION public.get_league_chat(p_player uuid, p_league bigint)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare own uuid;
begin
  if not exists (select 1 from league_members where league_id = p_league and player_id = p_player) then raise exception 'You are not in this league'; end if;
  select owner into own from leagues where id = p_league;
  return (select coalesce(json_agg(json_build_object('id', x.id, 'name', x.name, 'body', x.body, 'at', x.at, 'me', x.me, 'can_delete', x.me or own = p_player) order by x.at), '[]'::json)
    from (select m.id, coalesce(g.login_name, 'player') name, m.body, m.at, m.player_id = p_player me
            from league_messages m left join logins g on g.player_id = m.player_id where m.league_id = p_league order by m.at desc limit 100) x);
end $function$
;

CREATE OR REPLACE FUNCTION public.get_leagues(p_player uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(json_agg(json_build_object('id', l.id, 'name', l.name, 'code', l.code,
      'members', (select count(*) from league_members where league_id = l.id)) order by l.created_at), '[]'::json)
    from leagues l join league_members m on m.league_id = l.id and m.player_id = p_player $function$
;

CREATE OR REPLACE FUNCTION public.get_limits(p_player uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r player_limits;
begin
  select l.* into r from priv.limits(p_player) l;
  return json_build_object('daily_limit', r.daily_limit, 'max_bet', r.max_bet, 'max_legs', r.max_legs, 'pending', r.pending, 'pending_at', r.pending_at,
    'break_until', case when r.break_until > now() then r.break_until end, 'staked_today', priv.staked_today(p_player));
end $function$
;

CREATE OR REPLACE FUNCTION public.get_login(p_player uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select login_name from logins where player_id = p_player $function$
;

CREATE OR REPLACE FUNCTION public.get_model_accuracy(p_days integer DEFAULT 60)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with l as (select * from model_check_lines where played_at > now() - make_interval(days => greatest(1, least(p_days, 400)))),
  p as (select * from model_check_pairs where played_at > now() - make_interval(days => greatest(1, least(p_days, 400)))),
  g as (select sport, count(*) games from model_checks where played_at > now() - make_interval(days => greatest(1, least(p_days, 400))) group by sport),
  r as (select sport, kind, avg(hit) / nullif(avg(model_p), 0) r from l group by 1, 2)
  select json_build_object(
    'days', p_days,
    'sports', coalesce((select json_agg(x order by x.games desc) from (
      select g.sport, g.games,
        (select count(*) from l where l.sport = g.sport) lines,
        (select round(avg(model_p), 4) from l where l.sport = g.sport) model_avg,
        (select round(avg(hit), 4) from l where l.sport = g.sport) hit_rate,
        (select round(avg((model_p - hit)^2), 4) from l where l.sport = g.sport and market_p is not null) brier_model,
        (select round(avg((market_p - hit)^2), 4) from l where l.sport = g.sport and market_p is not null) brier_market,
        (select count(*) from l where l.sport = g.sport and market_p is not null) with_market,
        (select round(avg(abs(model_p - market_p)), 4) from l where l.sport = g.sport and market_p is not null) gap_market,
        (select json_agg(b order by b.lo) from (select floor(model_p * 5) / 5 lo, count(*) n, round(avg(model_p), 4) model, round(avg(hit), 4) actual
           from l where l.sport = g.sport group by 1) b) bins,
        (select json_agg(k order by k.n desc) from (select kind, sum(n) n, round(sum(model_both) / nullif(sum(indep), 0), 3) model_lift,
           round(sum(actual_both) / nullif(sum(indep), 0), 3) actual_lift, round(sum(model_both), 1) expected, sum(actual_both) happened,
           round(sum(model_both) * coalesce((select r from r where r.sport = g.sport and r.kind = case when p.kind like '%+%' then split_part(p.kind, '+', 1) else 'prop' end), 1)
             * coalesce((select r from r where r.sport = g.sport and r.kind = case when p.kind like '%+%' then split_part(p.kind, '+', 2) else 'prop' end), 1), 1) fair
           from p where p.sport = g.sport group by kind) k) pairs
      from g) x), '[]'::json)) $function$
;

CREATE OR REPLACE FUNCTION public.get_movers()
 RETURNS TABLE(match_id bigint, home text, away text, commence_time timestamp with time zone, market_key text, label text, from_point numeric, from_price numeric, to_point numeric, to_price numeric, changed_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with k as (select lh.match_id, lh.market_key, lh.label, min(lh.at) f from line_history lh
               join matches m on m.id = lh.match_id where m.status = 'open' and m.commence_time > now() group by 1, 2, 3),
  x as (select k.*, cur.point tp, cur.price tpr, cur.at tat, base.point fp, base.price fpr
          from k
          cross join lateral (select point, price, at from line_history h where h.match_id=k.match_id and h.market_key=k.market_key and h.label=k.label order by at desc, id desc limit 1) cur
          cross join lateral (select z.point, z.price from (
                                select h.point, h.price, h.at, h.id, lead(h.at) over (order by h.at, h.id) nx from line_history h
                                 where h.match_id=k.match_id and h.market_key=k.market_key and h.label=k.label) z
                               where z.at <= greatest(now() - interval '24 hours', k.f + interval '4 hours')
                                 and coalesce(z.nx, now()) - z.at >= interval '15 minutes'
                                 and (k.market_key = 'h2h' or z.price between 1.6 and 2.6)
                               order by z.at desc, z.id desc limit 1) base
         where k.f <= now() - interval '4 hours' and (k.market_key = 'h2h' or cur.price between 1.6 and 2.6))
  select x.match_id, m.home, m.away, m.commence_time, x.market_key, x.label, x.fp, x.fpr, x.tp, x.tpr, x.tat
    from x join matches m on m.id = x.match_id
   where (x.fp is distinct from x.tp or x.fpr is distinct from x.tpr) and x.tat > now() - interval '24 hours'
     and (x.fp is not distinct from x.tp or (select count(*) from (select h.point, lag(h.point) over (order by h.at, h.id) lp from line_history h -- flicker
            where h.match_id = x.match_id and h.market_key = x.market_key and h.label = x.label and h.at > now() - interval '30 hours') z where z.point = x.tp and z.lp is distinct from z.point) < 3)
   order by abs(coalesce(x.tp,0) - coalesce(x.fp,0)) desc, abs(1/x.tpr - 1/x.fpr) desc
   limit 40 $function$
;

CREATE OR REPLACE FUNCTION public.get_my_bets(p_player uuid)
 RETURNS TABLE(id bigint, match_id bigint, pick text, stake numeric, odds numeric, status text, payout numeric, created_at timestamp with time zone, home text, away text, sport text, result text, home_score integer, away_score integer, source text, commence_time timestamp with time zone, market_key text, sel_label text, sel_player text, sel_point numeric, settled_at timestamp with time zone, outcome_id bigint, note text, tags text[], final_result text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select b.id, b.match_id, b.pick, b.stake, b.odds, b.status, b.payout, b.created_at,
         m.home, m.away, m.sport, m.result, m.home_score, m.away_score, m.source, m.commence_time,
         b.market_key, b.sel_label, b.sel_player, b.sel_point, b.settled_at, b.outcome_id, b.note, b.tags, o.result
  from bets b join matches m on m.id = b.match_id left join outcomes o on o.id = b.outcome_id
  where b.player_id = p_player order by b.created_at desc limit 1000 $function$
;

CREATE OR REPLACE FUNCTION public.get_my_parlays(p_player uuid)
 RETURNS TABLE(id bigint, stake numeric, odds numeric, status text, payout numeric, created_at timestamp with time zone, settled_at timestamp with time zone, legs jsonb, note text, tags text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select p.id, p.stake, p.odds, p.status, p.payout, p.created_at, p.settled_at,
    (select jsonb_agg(jsonb_build_object('market_key', l.market_key, 'sel_label', l.sel_label, 'sel_player', l.sel_player, 'sel_point', l.sel_point,
        'odds', l.odds, 'status', l.status, 'home', m.home, 'away', m.away, 'commence_time', m.commence_time, 'sport', m.sport) order by m.commence_time, l.id)
     from parlay_legs l join matches m on m.id = l.match_id where l.parlay_id = p.id), p.note, p.tags
  from parlays p where p.player_id = p_player order by p.created_at desc limit 500 $function$
;

CREATE OR REPLACE FUNCTION public.get_my_reactions(p_player uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(json_agg(json_build_object('kind', kind, 'id', bet_id, 'r', priv.reactions(kind, bet_id, p_player))), '[]'::json)
    from (select distinct r.kind, r.bet_id from bet_reactions r
           where (r.kind = 'single' and r.bet_id in (select id from bets where player_id = p_player))
              or (r.kind = 'parlay' and r.bet_id in (select id from parlays where player_id = p_player))) x $function$
;

CREATE OR REPLACE FUNCTION public.get_my_swings(p_player uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(json_agg(json_build_object('kind', kind, 'id', bet_id, 'hi', hi, 'lo', lo, 'hi_at', hi_at, 'lo_at', lo_at, 'series', series)), '[]'::json)
    from bet_swings where player_id = p_player $function$
;

CREATE OR REPLACE FUNCTION public.get_or_create_player(p_id uuid, p_name text DEFAULT NULL::text)
 RETURNS players
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r players;
begin
  insert into players (id, name) values (p_id, coalesce(nullif(trim(p_name),''),'Player'))
  on conflict (id) do update set name = coalesce(nullif(trim(p_name),''), players.name)
  returning * into r;
  return r;
end $function$
;

CREATE OR REPLACE FUNCTION public.get_player_status()
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(json_agg(json_build_array(match_id, name_key, status, blocked)), '[]'::json) from priv.listed() where blocked or status = 'doubtful' $function$
;

CREATE OR REPLACE FUNCTION public.get_popular()
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with t as (
    select player_id, outcome_id from bets where status = 'pending' and outcome_id is not null
    union all
    select p.player_id, l.outcome_id from parlay_legs l join parlays p on p.id = l.parlay_id where p.status = 'pending'),
  o as (
    select o.id, o.match_id, o.market_key, o.label, o.player, o.point, o.price, o.active, t.player_id
      from t join outcomes o on o.id = t.outcome_id
      join matches m on m.id = o.match_id and m.status = 'open' and m.commence_time > now()
     where not exists (select 1 from priv.bots z where z.player_id = t.player_id)),
  mk as (select match_id, market_key, count(*) as of_bets from o group by 1, 2)
  select coalesce(json_agg(q order by q.bets desc, q.id), '[]'::json) from (
    select o.id, o.match_id, o.market_key, o.label, o.player, o.point, o.price, m.home, m.away, m.commence_time,
           count(distinct o.player_id) as players, count(*) as bets, mk.of_bets
      from o join matches m on m.id = o.match_id join mk on mk.match_id = o.match_id and mk.market_key = o.market_key
     where o.active
     group by o.id, o.match_id, o.market_key, o.label, o.player, o.point, o.price, m.home, m.away, m.commence_time, mk.of_bets
     order by count(*) desc, o.id limit 12) q $function$
;

CREATE OR REPLACE FUNCTION public.get_profile(p_player uuid, p_name text)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'priv'
AS $function$
declare t uuid; nm text; f profile_prefs; own boolean; pub boolean; fr boolean; s_rec boolean; s_graph boolean; s_picks boolean; s_stakes boolean; s_friends boolean;
  pl players; w int; l int; ti int; profit numeric; streak int; badges text[] := '{}'; bot_ret numeric; bot_n int; out jsonb;
begin
  select g.player_id, g.login_name into t, nm from logins g where lower(g.login_name) = lower(trim(both from replace(coalesce(p_name, ''), '@', '')));
  if t is null then return null; end if;
  own := t = p_player;
  select * into f from profile_prefs where player_id = t;
  pub := coalesce(f.is_public, true); s_rec := coalesce(f.show_record, true); s_graph := coalesce(f.show_graph, true);
  s_picks := coalesce(f.show_picks, true); s_stakes := coalesce(f.show_stakes, false); s_friends := coalesce(f.show_friends, false);
  own := coalesce(own, false);
  -- friends see a private profile; everyone else gets only the name
  fr := not own and p_player is not null and p_player in (select priv.friends_of(t));
  if not pub and not own and not fr then return json_build_object('name', nm, 'private', true); end if;
  select * into pl from players where id = t;
  select count(*) filter (where r.status = 'won'), count(*) filter (where r.status = 'lost'), count(*) filter (where r.status = 'tie'), coalesce(sum(r.payout - r.stake), 0) into w, l, ti, profit from priv.results() r where r.player_id = t;
  out := jsonb_build_object('name', nm, 'own', own, 'public', pub, 'friend', fr, 'since', pl.created_at, 'n', w + l + ti, 'resets', (select json_build_object('n', count(*), 'at', max(x.at), 'approx', (array_agg(x.approx order by x.at desc))[1]) from resets x where x.player_id = t having count(*) > 0),
    'shows', jsonb_build_object('record', s_rec, 'graph', s_graph, 'picks', s_picks, 'stakes', s_stakes, 'friends', s_friends));

  select coalesce(max(c), 0) into streak from (
    select count(*) c from (select r.status, row_number() over (order by r.settled_at) - row_number() over (partition by r.status order by r.settled_at) g
                              from priv.results() r where r.player_id = t and r.status <> 'tie') q where q.status = 'won' group by q.g) z;
  if streak >= 5 then badges := array_append(badges, 'streak5'); end if;
  if exists (select 1 from parlays where player_id = t and status = 'won') then badges := array_append(badges, 'parlay'); end if;
  if w + l + ti >= 25 then badges := array_append(badges, 'bets25'); end if;
  select count(*), coalesce(sum(b.payout - b.stake), 0) / nullif(max(bp.starting_balance), 0) into bot_n, bot_ret
    from bets b join players bp on bp.id = b.player_id where b.player_id = priv.bot_id() and b.status in ('won','lost');
  if w + l + ti >= 10 and bot_n >= 10 and pl.starting_balance > 0 and profit / pl.starting_balance > bot_ret then badges := array_append(badges, 'beatbot'); end if;
  if s_rec then
    out := out || jsonb_build_object('w', w, 'l', l, 't', ti,
      'wagered', (select coalesce(sum(q.stake), 0) from (select stake from bets where player_id = t and status <> 'void' union all select stake from parlays where player_id = t and status <> 'void') q),
      'roi', (select round(100 * sum(r.payout - r.stake) / nullif(sum(r.stake), 0), 1) from priv.results() r where r.player_id = t), 'ret', case when pl.starting_balance > 0 then round(100 * profit / pl.starting_balance, 1) end, 'badges', to_jsonb(badges),
      'fav', (select k from (select b.market_key k, count(*) c from bets b where b.player_id = t and b.status in ('won','lost') group by 1
                             union all select 'parlay', count(*) from parlays where player_id = t and status in ('won','lost') having count(*) > 0) q order by c desc limit 1));
  end if;
  if s_graph and pl.starting_balance > 0 then
    out := out || jsonb_build_object('graph', coalesce((select jsonb_agg(round(100 * (pl.starting_balance + q.cum) / pl.starting_balance, 1) order by q.rn)
      from (select row_number() over (order by r.settled_at) rn, sum(r.payout - r.stake) over (order by r.settled_at rows unbounded preceding) cum from priv.results() r where r.player_id = t) q), '[]'::jsonb));
  end if;
  if s_picks then
    out := out || jsonb_build_object('picks', coalesce((select jsonb_agg(to_jsonb(q) - 'ct' order by q.ct desc) from (
      select b.market_key, b.sel_label, b.sel_player, b.sel_point, b.odds, b.status, m.home, m.away, m.commence_time,
             case when s_stakes then b.stake end as stake, case when s_stakes then b.payout end as payout, m.commence_time as ct
        from bets b join matches m on m.id = b.match_id where b.player_id = t and m.commence_time <= now() order by m.commence_time desc, b.id desc limit 8) q), '[]'::jsonb));
    if not own and p_player is not null then
      out := out || jsonb_build_object('both', coalesce((select jsonb_agg(to_jsonb(q) - 'ct' order by q.ct desc) from (
        select m.home, m.away, m.commence_time, m.commence_time as ct,
               a.market_key t_market, a.sel_label t_label, a.sel_player t_player, a.sel_point t_point, a.status t_status,
               v.market_key m_market, v.sel_label m_label, v.sel_player m_player, v.sel_point m_point, v.status m_status
          from (select distinct on (match_id) * from bets where player_id = t order by match_id, stake desc, id) a
          join (select distinct on (match_id) * from bets where player_id = p_player order by match_id, stake desc, id) v on v.match_id = a.match_id
          join matches m on m.id = a.match_id where m.commence_time <= now() order by m.commence_time desc limit 5) q), '[]'::jsonb));
    end if;
  end if;
  if s_friends then
    out := out || jsonb_build_object('friends', coalesce((select jsonb_agg(g.login_name order by g.login_name) from logins g where g.player_id in (select priv.friends_of(t))), '[]'::jsonb));
  end if;
  return out::json;
end $function$
;

CREATE OR REPLACE FUNCTION public.get_profile_prefs(p_player uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select json_build_object('name', g.login_name, 'is_public', coalesce(f.is_public, true), 'show_record', coalesce(f.show_record, true), 'show_graph', coalesce(f.show_graph, true),
    'show_picks', coalesce(f.show_picks, true), 'show_stakes', coalesce(f.show_stakes, false), 'show_friends', coalesce(f.show_friends, false))
  from players p left join logins g on g.player_id = p.id left join profile_prefs f on f.player_id = p.id where p.id = p_player
$function$
;

CREATE OR REPLACE FUNCTION public.get_prop_streaks(p_matches bigint[])
 RETURNS TABLE(match_id bigint, player text, stat text, line numeric, vals jsonb, labels jsonb, over_o jsonb, under_o jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with o as (
    select x.*, case regexp_replace(x.market_key, '^player_', '') when 'anytime_td' then 'td' else regexp_replace(x.market_key, '^player_', '') end as st
    from outcomes x
    where x.match_id = any(p_matches[1:60]) and x.player is not null and x.active is not false
      and x.market_key ~ '^(player|batter|pitcher)_' and x.market_key !~ '(^alternate_|_alternate$)' and x.market_key !~ '_(q[1-4]|h[12]|p[1-3]|1st_\d_innings)$'
  ), ov as (
    select o.*, coalesce(o.point, 0.5) as ln,
      row_number() over (partition by o.match_id, o.player, o.st order by abs(o.price - 2), o.point) as rn
    from o where (o.st = 'td' and o.label = 'Yes') or (o.st <> 'td' and o.label = 'Over' and o.point is not null)
  )
  select ov.match_id, ov.player, ov.st, ov.ln, f.vals, f.labels,
    to_jsonb(ov) - 'st' - 'ln' - 'rn',
    (select to_jsonb(u) - 'st' from o u where u.match_id = ov.match_id and u.player = ov.player and u.market_key = ov.market_key and u.point = ov.point and u.label = 'Under' limit 1)
  from ov join prop_form f on f.match_id = ov.match_id and f.player = ov.player and f.stat = ov.st
  where ov.rn = 1 and jsonb_array_length(f.vals) > 0;
$function$
;

CREATE OR REPLACE FUNCTION public.get_push_prefs(p_player uuid, p_endpoint text)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select json_build_object('kickoff', kickoff, 'settled', settled, 'lines', lines, 'social', social, 'live', live)
    from push_subs where endpoint = p_endpoint and player_id = p_player $function$
;

CREATE OR REPLACE FUNCTION public.get_recovery_status(p_player uuid)
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select recovery_at from logins where player_id = p_player and recovery_hash is not null $function$
;

CREATE OR REPLACE FUNCTION public.get_season(p_player uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with b as (select date_trunc('month', now() at time zone 'America/New_York') m0),
  months as (select (b.m0 - make_interval(months => k)) m, k from b, generate_series(0, 3) k),
  s as (select mo.k, mo.m, st.n, st.staked, st.profit
          from months mo left join lateral priv.stats(array[p_player], (mo.m at time zone 'America/New_York'), ((mo.m + interval '1 month') at time zone 'America/New_York')) st on true)
  select json_build_object(
    'month', to_char((select m0 from b), 'FMMonth'),
    'days_left', ((select m0 from b) + interval '1 month')::date - (now() at time zone 'America/New_York')::date,
    'min', 10,
    'start', (select starting_balance from players where id = p_player),
    'seasons', (select json_agg(json_build_object('k', s.k, 'month', to_char(s.m, 'Mon'), 'n', coalesce(s.n, 0), 'staked', coalesce(s.staked, 0), 'profit', coalesce(s.profit, 0)) order by s.k) from s)) $function$
;

CREATE OR REPLACE FUNCTION public.get_sim_model(p_match bigint)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select json_build_object('model', model, 'dists', dists, 'built_at', built_at) from sim_models where match_id = p_match and model ? 'home' $function$
;

CREATE OR REPLACE FUNCTION public.get_watch_room(p_player uuid, p_match bigint, p_here boolean DEFAULT false)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare op boolean := priv.room_open(p_match);
begin
  if not exists (select 1 from logins where player_id = p_player) then raise exception 'Set a username first'; end if;
  if p_here and op then insert into room_here values (p_match, p_player, now()) on conflict (match_id, player_id) do update set seen_at = now(); end if;
  return (with ppl as (select p_player as id union select priv.friends_of(p_player)),
    b as (
      select x.player_id, x.created_at, json_build_object('kind', 'single', 'id', x.id, 'status', x.status, 'legs', json_build_array(json_build_object(
               'outcome_id', x.outcome_id, 'match_id', x.match_id, 'market_key', x.market_key, 'sel_label', x.sel_label, 'sel_player', x.sel_player, 'sel_point', x.sel_point,
               'home', m.home, 'away', m.away, 'commence_time', m.commence_time))) as j
        from bets x join matches m on m.id = x.match_id
       where x.match_id = p_match and x.player_id in (select id from ppl) and x.outcome_id is not null and x.status <> 'cashed'
      union all
      select p.player_id, p.created_at, json_build_object('kind', 'parlay', 'id', p.id, 'status', p.status, 'legs',
             (select json_agg(json_build_object('outcome_id', l.outcome_id, 'match_id', l.match_id, 'market_key', l.market_key, 'sel_label', l.sel_label, 'sel_player', l.sel_player,
                'sel_point', l.sel_point, 'status', l.status, 'home', m.home, 'away', m.away, 'commence_time', m.commence_time) order by m.commence_time, l.id)
                from parlay_legs l join matches m on m.id = l.match_id where l.parlay_id = p.id))
        from parlays p
       where p.id in (select parlay_id from parlay_legs where match_id = p_match) and p.player_id in (select id from ppl) and p.status <> 'cashed'),
    n as (select b.*, row_number() over (partition by player_id order by created_at desc) as k from b),
    msg as (select * from room_messages r where r.match_id = p_match and r.player_id in (select id from ppl) order by r.id desc limit 300)
    select json_build_object('open', op,
      'people', (select coalesce(json_agg(json_build_object('name', g.login_name, 'me', g.player_id = p_player,
                   'here', exists (select 1 from room_here h where h.match_id = p_match and h.player_id = g.player_id and h.seen_at > now() - interval '25 seconds'),
                   'bets', (select coalesce(json_agg(n.j order by n.created_at desc), '[]'::json) from n where n.player_id = g.player_id and n.k <= 12)) order by g.player_id <> p_player, g.login_name), '[]'::json)
                 from ppl join logins g on g.player_id = ppl.id
                where g.player_id = p_player or exists (select 1 from n where n.player_id = g.player_id) or exists (select 1 from msg where msg.player_id = g.player_id)
                   or exists (select 1 from room_here h where h.match_id = p_match and h.player_id = g.player_id and h.seen_at > now() - interval '25 seconds')),
      'msgs', (select coalesce(json_agg(json_build_object('id', msg.id, 'name', g.login_name, 'me', msg.player_id = p_player, 'kind', msg.kind, 'body', msg.body, 'play', msg.play, 'at', msg.at) order by msg.id), '[]'::json)
                 from msg join logins g on g.player_id = msg.player_id)));
end $function$
;

CREATE OR REPLACE FUNCTION public.injury_commit(p_marks jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  insert into injury_marks (player_id, match_id, athlete, status, seen_at)
    select (x->>'player_id')::uuid, (x->>'match_id')::bigint, lower(regexp_replace(x->>'athlete', '[^A-Za-z]', '', 'g')), coalesce(x->>'status', ''), now()
      from jsonb_array_elements(p_marks) x
     where exists (select 1 from players where id = (x->>'player_id')::uuid)
    on conflict (player_id, match_id, athlete) do update set status = excluded.status, seen_at = now();
  delete from injury_marks where seen_at < now() - interval '2 days';
end $function$
;

CREATE OR REPLACE FUNCTION public.injury_watch()
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with pl as (select distinct player_id from push_subs s where coalesce((s.live->>'inj')::boolean, true)),
  leg as (
    select b.player_id, b.match_id, b.sel_player from bets b join pl on pl.player_id = b.player_id
     where b.status = 'pending' and b.sel_player is not null and b.market_key like 'player\_%'
    union all
    select p.player_id, l.match_id, l.sel_player from parlays p join parlay_legs l on l.parlay_id = p.id join pl on pl.player_id = p.player_id
     where p.status = 'pending' and l.status = 'pending' and l.sel_player is not null and l.market_key like 'player\_%'
  )
  select coalesce(json_agg(x), '[]'::json) from (
    select g.player_id, g.match_id, g.sel_player as athlete, count(*) as n, m.home, m.away, m.commence_time,
           (select k.status from injury_marks k where k.player_id = g.player_id and k.match_id = g.match_id
              and k.athlete = lower(regexp_replace(g.sel_player, '[^A-Za-z]', '', 'g'))) as mark
      from leg g join matches m on m.id = g.match_id
     where m.status = 'open' and m.commence_time > now() and m.commence_time < now() + interval '8 days'
     group by g.player_id, g.match_id, g.sel_player, m.home, m.away, m.commence_time) x $function$
;

CREATE OR REPLACE FUNCTION public.join_league(p_player uuid, p_code text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare i bigint;
begin
  if not exists (select 1 from logins where player_id = p_player) then raise exception 'Set a username first'; end if;
  select id into i from leagues where code = upper(trim(p_code));
  if i is null then raise exception 'No league with that code'; end if;
  if exists (select 1 from league_members where league_id = i and player_id = p_player) then return i; end if;
  if (select count(*) from league_members where league_id = i) >= 50 then raise exception 'That league is full'; end if;
  if (select count(*) from league_members where player_id = p_player) >= 10 then raise exception 'You can be in up to 10 leagues'; end if;
  insert into league_members (league_id, player_id) values (i, p_player);
  return i;
end $function$
;

CREATE OR REPLACE FUNCTION public.leave_league(p_player uuid, p_league bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  delete from league_members where league_id = p_league and player_id = p_player;
  delete from leagues l where l.id = p_league and not exists (select 1 from league_members where league_id = l.id);
end $function$
;

CREATE OR REPLACE FUNCTION public.live_commit(p_marks jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  insert into live_marks (kind, bet_id, leg, player_id, state, flags, alert_at, seen_at)
    select x->>'kind', (x->>'bet_id')::bigint, (x->>'leg')::bigint, (x->>'player_id')::uuid, x->>'state',
           coalesce(array(select jsonb_array_elements_text(x->'flags')), '{}'), nullif(x->>'alert_at', '')::timestamptz, now()
      from jsonb_array_elements(p_marks) x
     where exists (select 1 from players where id = (x->>'player_id')::uuid)
    on conflict (kind, bet_id, leg) do update set state = excluded.state, flags = excluded.flags, alert_at = excluded.alert_at, seen_at = now();
  delete from live_marks where seen_at < now() - interval '2 days';
end $function$
;

CREATE OR REPLACE FUNCTION public.live_subs(p_players uuid[])
 RETURNS TABLE(player_id uuid, endpoint text, p256dh text, auth text, live jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select player_id, endpoint, p256dh, auth, live from push_subs where player_id = any(p_players) $function$
;

CREATE OR REPLACE FUNCTION public.live_watch()
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with pl as (select distinct player_id from push_subs s where exists (select 1 from jsonb_each_text(s.live) e where e.value = 'true')),
  leg as (
    select 'single'::text as kind, b.id as bet_id, 0::bigint as leg, b.player_id, b.stake, b.odds, b.market_key, b.sel_label, b.sel_player, b.sel_point, 'pending'::text as status,
           m.home, m.away, m.commence_time, m.status as mstatus
      from bets b join matches m on m.id = b.match_id join pl on pl.player_id = b.player_id
     where b.status = 'pending' and b.outcome_id is not null and b.market_key <> 'outrights'
    union all
    select 'parlay', p.id, l.id, p.player_id, p.stake, p.odds, l.market_key, l.sel_label, l.sel_player, l.sel_point, l.status, m.home, m.away, m.commence_time, m.status
      from parlays p join parlay_legs l on l.parlay_id = p.id join matches m on m.id = l.match_id join pl on pl.player_id = p.player_id
     where p.status = 'pending'
  ), act as (
    select kind, bet_id from leg where commence_time <= now() and commence_time > now() - interval '8 hours' and mstatus = 'open' group by 1, 2
  )
  select coalesce(json_agg(x), '[]'::json) from (
    select l.kind, l.bet_id, min(l.player_id::text) as player_id, min(l.stake) as stake, min(l.odds) as odds,
           json_agg(json_build_object('leg', l.leg, 'market_key', l.market_key, 'sel_label', l.sel_label, 'sel_player', l.sel_player, 'sel_point', l.sel_point,
             'status', l.status, 'home', l.home, 'away', l.away, 'commence_time', l.commence_time) order by l.commence_time, l.leg) as legs,
           (select coalesce(json_agg(json_build_object('leg', k.leg, 'state', k.state, 'flags', k.flags, 'alert_at', k.alert_at)), '[]'::json)
              from live_marks k where k.kind = l.kind and k.bet_id = l.bet_id) as marks
      from leg l join act a on a.kind = l.kind and a.bet_id = l.bet_id group by l.kind, l.bet_id) x $function$
;

CREATE OR REPLACE FUNCTION public.login_with_pin(p_name text, p_pin text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare l logins;
begin
  select * into l from logins where login_name = lower(trim(p_name)) for update;
  if not found then perform pg_sleep(1); raise exception 'Wrong username or PIN'; end if;
  if l.locked_until is not null and l.locked_until > now() then raise exception 'Too many wrong tries. Try again in % minutes.', ceil(extract(epoch from l.locked_until - now())/60); end if;
  if l.pin_hash = crypt(coalesce(p_pin,''), l.pin_hash) then
    update logins set fails = 0, locked_until = null where player_id = l.player_id; return l.player_id;
  end if;
  update logins set fails = case when fails + 1 >= 5 then 0 else fails + 1 end,
                    locked_until = case when fails + 1 >= 5 then now() + interval '15 minutes' else null end where player_id = l.player_id;
  return null;
end $function$
;

CREATE OR REPLACE FUNCTION public.make_call(p_player uuid, p_side text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d date := (now() at time zone 'America/New_York')::date; mid bigint; st timestamptz;
begin
  if p_side not in ('home', 'away') then raise exception 'Pick a team'; end if;
  if not exists (select 1 from players where id = p_player) then raise exception 'Player not found'; end if;
  select g.match_id, m.commence_time into mid, st from game_of_day g join matches m on m.id = g.match_id where g.day = d;
  if mid is null then return json_build_object('ok', false, 'reason', 'none'); end if;
  if st <= now() then return json_build_object('ok', false, 'reason', 'locked'); end if;
  insert into daily_calls (player_id, day, match_id, side) values (p_player, d, mid, p_side)
    on conflict (player_id, day) do update set side = excluded.side, match_id = excluded.match_id, at = now();
  return json_build_object('ok', true, 'side', p_side);
end $function$
;

CREATE OR REPLACE FUNCTION public.make_recovery_code(p_player uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare a text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; c text := ''; b bytea := gen_random_bytes(12); i int;
begin
  if not exists (select 1 from logins where player_id = p_player) then raise exception 'Set a username and PIN first'; end if;
  for i in 0..11 loop c := c || substr(a, (get_byte(b, i) % 32) + 1, 1); end loop;
  update logins set recovery_hash = crypt(c, gen_salt('bf')), recovery_at = now() where player_id = p_player;
  return substr(c,1,4) || '-' || substr(c,5,4) || '-' || substr(c,9,4);
end $function$
;

CREATE OR REPLACE FUNCTION public.nba_form(p_teams text[])
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with cur as (select max(season) s from nba_box),
  last_team as (select distinct on (player_id) player_id, team_id, team, name from nba_box, cur where season = cur.s order by player_id, played_at desc),
  r as (select b.*, row_number() over (partition by b.player_id order by b.played_at desc) rn from nba_box b, cur where b.season = cur.s and b.min > 0
          and b.player_id in (select player_id from last_team where team = any(p_teams)))
  select coalesce(json_agg(x), '[]'::json) from (
    select r.player_id as id, lt.name, lt.team, count(*) as gp, max(r.played_at) as last_played,
      avg(r.min) min, avg(r.pts) pts, avg(r.reb) reb, avg(r.ast) ast, avg(r.fgm) fgm, avg(r.fga) fga, avg(r.tpm) tpm, avg(r.tpa) tpa,
      avg(r.ftm) ftm, avg(r.fta) fta, avg(r.oreb) oreb, avg(r.dreb) dreb, avg(r.stl) stl, avg(r.blk) blk, avg(r.tov) tov,
      avg(case when r.starter then 1 else 0 end) starter_rate
    from r join last_team lt on lt.player_id = r.player_id where r.rn <= 20 group by r.player_id, lt.name, lt.team) x $function$
;

CREATE OR REPLACE FUNCTION public.outcomes_track()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare lp record;
begin
  new.changed_at := now();
  if tg_op = 'UPDATE' and new.price is distinct from old.price then
    new.prev_price := old.price; new.price_changed_at := now();
  end if;
  if new.active and new.result is null and new.market_key in ('h2h','spreads','totals') then
    select point, price into lp from line_history
      where match_id = new.match_id and market_key = new.market_key and label = new.label order by at desc, id desc limit 1;
    if not found or lp.point is distinct from new.point or lp.price is distinct from new.price then
      insert into line_history (match_id, market_key, label, point, price) values (new.match_id, new.market_key, new.label, new.point, new.price);
    end if;
  end if;
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.pick_groups(p_key text, p_player text)
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
declare
  per text := coalesce(substring(p_key from '_(q[1-4]|h[12]|p[1-3]|1st_[0-9]_innings)$'), '');
  pl  text := coalesce(p_player, '');
  b   text;
begin
  if per <> '' then per := '_' || per; end if;
  b := regexp_replace(p_key, '_(q[1-4]|h[12]|p[1-3]|1st_[0-9]_innings)$', '');
  b := regexp_replace(b, '_alternate$', '');
  b := regexp_replace(b, '^alternate_', '');
  if b in ('h2h','h2h_3_way','spreads','double_chance','draw_no_bet') then return array['side'||per]; end if;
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
  -- hockey: "to score" and the goals line are the same thing
  if b in ('player_goals','player_goal_scorer_anytime') then return array['p:'||pl||':goals']; end if;
  if b = 'player_goals_assists' then return array['p:'||pl||':goals', 'p:'||pl||':assists']; end if;
  if b like 'player_%' then return array['p:'||pl||':'||substr(b, 8)||per]; end if;
  if b like 'batter_%' or b like 'pitcher_%' then return array['p:'||pl||':'||b||per]; end if;
  return array[b||per||':'||pl];
end $function$
;

CREATE OR REPLACE FUNCTION public.pick_text(p_player text, p_label text, p_point numeric, p_key text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select trim(case when p_key like 'btts%' then 'Both teams to score' || case when p_key like '%_h1' then ' in the 1st half' when p_key like '%_h2' then ' in the 2nd half' else '' end || ': ' || p_label
              when p_key like 'correct_score%' then replace(replace(p_label, ':', ' '), '|', ', ')
              when p_label = 'Yes' and p_player is not null then p_player
              else coalesce(p_player || ' ', '') || p_label ||
                   coalesce(' ' || case when p_key like '%spreads%' and p_point > 0 then '+' else '' end || trim_scale(p_point)::text, '') end) $function$
;

CREATE OR REPLACE FUNCTION public.place_bet(p_player uuid, p_match bigint, p_pick text, p_stake numeric)
 RETURNS players
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare m matches; p players; o numeric;
begin
  if p_stake is null or p_stake <= 0 then raise exception 'Stake must be positive'; end if;
  select * into m from matches where id = p_match for update;
  if not found or m.status <> 'open' then raise exception 'Match is not open for betting'; end if;
  if m.commence_time is not null and m.commence_time <= now() then raise exception 'Betting closed — game has started'; end if;
  o := case p_pick when 'home' then m.odds_home when 'draw' then m.odds_draw when 'away' then m.odds_away end;
  if o is null then raise exception 'Invalid pick'; end if;
  select * into p from players where id = p_player for update;
  if not found then raise exception 'Player not found'; end if;
  if p.balance < p_stake then raise exception 'Insufficient balance'; end if;
  update players set balance = balance - round(p_stake,2) where id = p_player returning * into p;
  insert into bets (player_id, match_id, pick, stake, odds) values (p_player, p_match, p_pick, round(p_stake,2), o);
  return p;
end $function$
;

CREATE OR REPLACE FUNCTION public.place_duel_bet(p_player uuid, p_duel bigint, p_outcome bigint, p_stake numeric)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d duels; o outcomes; l numeric;
begin
  select * into d from duels where id = p_duel and p_player in (challenger, opponent) for update;
  if not found or d.status <> 'active' or d.kind = 'pickem' then raise exception 'This duel is not open for bets'; end if;
  if p_stake is null or p_stake <= 0 then raise exception 'Stake must be positive'; end if;
  select * into o from outcomes where id = p_outcome;
  if not found or not o.active or o.market_key not in ('h2h','spreads','totals') then raise exception 'This line is no longer available'; end if;
  if not exists (select 1 from priv.duel_games(d) g where g.id = o.match_id and g.status = 'open' and g.commence_time > now()) then raise exception 'That game is not part of this duel or has started'; end if;
  l := d.budget + coalesce((select sum(payout - stake) from duel_bets where duel_id = d.id and player_id = p_player),0);
  if p_stake > l then raise exception 'Only $% of duel money left', trim_scale(l); end if;
  insert into duel_bets (duel_id, player_id, match_id, outcome_id, market_key, sel_label, sel_point, odds, stake)
    values (d.id, p_player, o.match_id, o.id, o.market_key, o.label, o.point, o.price, round(p_stake,2));
end $function$
;

CREATE OR REPLACE FUNCTION public.place_duel_pick(p_player uuid, p_duel bigint, p_match bigint, p_team text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d duels; o outcomes;
begin
  select * into d from duels where id = p_duel and p_player in (challenger, opponent);
  if not found or d.status <> 'active' or d.kind <> 'pickem' then raise exception 'This duel is not open for picks'; end if;
  if not exists (select 1 from priv.duel_games(d) g where g.id = p_match and g.status = 'open' and g.commence_time > now()) then raise exception 'That game is not part of this duel or has started'; end if;
  select * into o from outcomes where match_id = p_match and market_key = 'spreads' and label = p_team and active limit 1;
  if not found then raise exception 'No spread is posted for that team right now'; end if;
  insert into duel_picks (duel_id, player_id, match_id, team, point) values (d.id, p_player, p_match, p_team, o.point)
    on conflict (duel_id, player_id, match_id) do update set team = excluded.team, point = excluded.point, created_at = now();
end $function$
;

CREATE OR REPLACE FUNCTION public.place_live_bet(p_player uuid, p_outcome bigint, p_stake numeric, p_expect numeric)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.place_outcome_bet(p_player uuid, p_outcome bigint, p_stake numeric)
 RETURNS players
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o outcomes; m matches; p players;
begin
  if p_stake is null or p_stake <= 0 then raise exception 'Stake must be positive'; end if;
  select * into o from outcomes where id = p_outcome;
  if not found or not o.active or o.result is not null then raise exception 'This line is no longer available — odds may have moved'; end if;
  select * into m from matches where id = o.match_id;
  if m.status <> 'open' then raise exception 'Match is not open for betting'; end if;
  if m.commence_time is not null and m.commence_time <= now() then raise exception 'Betting closed — game has started'; end if;
  select * into p from players where id = p_player for update;
  if not found then raise exception 'Player not found'; end if;
  if p.balance < p_stake then raise exception 'Insufficient balance'; end if;
  update players set balance = balance - round(p_stake,2) where id = p_player returning * into p;
  insert into bets (player_id, match_id, outcome_id, market_key, sel_label, sel_player, sel_point, stake, odds)
  values (p_player, o.match_id, o.id, o.market_key, o.label, o.player, o.point, round(p_stake,2), o.price);
  return p;
end $function$
;

CREATE OR REPLACE FUNCTION public.place_parlay(p_player uuid, p_outcomes bigint[], p_stake numeric, p_quotes bigint[] DEFAULT NULL::bigint[])
 RETURNS players
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare p players; o outcomes; m matches; total numeric := 1; pid bigint; n int; i int; g record; q sgp_quotes; c record;
begin
  if p_stake is null or p_stake <= 0 then raise exception 'Stake must be positive'; end if;
  n := coalesce(array_length(p_outcomes,1),0);
  if n < 2 then raise exception 'A parlay needs at least 2 picks'; end if;
  if (select count(distinct x) from unnest(p_outcomes) x) <> n then raise exception 'The same pick is in the parlay twice'; end if;
  foreach i in array array(select generate_subscripts(p_outcomes,1)) loop
    select * into o from outcomes where id = p_outcomes[i];
    if not found or not o.active or o.result is not null then raise exception 'A line in your parlay is no longer available — odds may have moved'; end if;
    select * into m from matches where id = o.match_id;
    if m.status <> 'open' or (m.commence_time is not null and m.commence_time <= now()) then raise exception 'Betting closed for % @ %', m.away, m.home; end if;
  end loop;
  for g in select o2.match_id, array_agg(o2.id order by o2.id) ids, count(*) k, exp(sum(ln(o2.price))) prod
             from outcomes o2 where o2.id = any(p_outcomes) group by o2.match_id loop
    if g.k = 1 then total := total * (select price from outcomes where id = g.ids[1]); continue; end if;
    select * into q from sgp_quotes s
     where s.id = any(coalesce(p_quotes, '{}')) and s.player_id = p_player and s.match_id = g.match_id
       and (select array_agg(x order by x) from unnest(s.outcome_ids) x) = g.ids
     order by s.id desc limit 1;
    if not found then
      select a.label al, a.point ap, a.player apl, b.label bl, b.point bp, b.player bpl into c
        from outcomes a join outcomes b on a.id = g.ids[1] and b.id = g.ids[2];
      raise exception 'Picks from the same game need a same-game price first: % and %',
        trim(coalesce(c.apl||' ','') || c.al || coalesce(' '||trim_scale(c.ap)::text,'')), trim(coalesce(c.bpl||' ','') || c.bl || coalesce(' '||trim_scale(c.bp)::text,''));
    end if;
    if q.expires_at < now() then raise exception 'Your same-game price expired — get a new price'; end if;
    if exists (select 1 from unnest(q.outcome_ids, q.prices) u(oid, pr) join outcomes o3 on o3.id = u.oid where o3.price <> u.pr) then
      raise exception 'Odds changed for a pick in your same-game parlay — get a new price';
    end if;
    total := total * least(q.price, g.prod);
  end loop;
  select * into p from players where id = p_player for update;
  if not found then raise exception 'Player not found'; end if;
  if p.balance < p_stake then raise exception 'Insufficient balance'; end if;
  update players set balance = balance - round(p_stake,2) where id = p_player returning * into p;
  insert into parlays (player_id, stake, odds) values (p_player, round(p_stake,2), round(total,4)) returning id into pid;
  insert into parlay_legs (parlay_id, outcome_id, match_id, market_key, sel_label, sel_player, sel_point, odds)
    select pid, o4.id, o4.match_id, o4.market_key, o4.label, o4.player, o4.point, o4.price from outcomes o4 where o4.id = any(p_outcomes);
  return p;
end $function$
;

CREATE OR REPLACE FUNCTION public.recover_with_code(p_name text, p_code text, p_pin text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare l logins; c text := upper(regexp_replace(coalesce(p_code,''), '[^A-Za-z0-9]', '', 'g'));
begin
  if p_pin !~ '^[0-9]{4}$' then raise exception 'PIN must be 4 digits'; end if;
  select * into l from logins where login_name = lower(trim(p_name)) for update;
  if not found then perform pg_sleep(1); return null; end if;
  if l.locked_until is not null and l.locked_until > now() then raise exception 'Too many wrong tries. Try again in % minutes.', ceil(extract(epoch from l.locked_until - now())/60); end if;
  if l.recovery_hash is not null and l.recovery_hash = crypt(c, l.recovery_hash) then
    update logins set pin_hash = crypt(p_pin, gen_salt('bf')), recovery_hash = null, recovery_at = null, fails = 0, locked_until = null where player_id = l.player_id;
    return l.player_id;
  end if;
  update logins set fails = case when fails + 1 >= 5 then 0 else fails + 1 end,
                    locked_until = case when fails + 1 >= 5 then now() + interval '15 minutes' else null end where player_id = l.player_id;
  return null;
end $function$
;

CREATE OR REPLACE FUNCTION public.redeem_transfer_code(p_code text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pid uuid;
begin
  delete from transfer_codes where code = upper(trim(p_code)) and expires_at > now() returning player_id into pid;
  if pid is null then perform pg_sleep(1); raise exception 'That code is wrong or has expired'; end if;
  return pid;
end $function$
;

CREATE OR REPLACE FUNCTION public.refill_matches(p_min integer DEFAULT 8)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  teams jsonb := '{
    "Soccer|Premier Pitch League": ["Northbridge FC","Harbor City","Redwood United","Kingsport Athletic","Silver Lake","Ironvale Rovers","Eastmoor Town","Westfield Wanderers"],
    "Basketball|Pro Hoops Association": ["Metro Hawks","Bay Blazers","Capital Kings","Desert Suns","Lakeside Wolves","Summit Peaks"],
    "American Football|Gridiron League": ["River Rams","Coastal Sharks","Plains Bison","Mountain Eagles","Valley Vipers","Steel City Titans"],
    "Tennis|World Tour": ["A. Moreno","K. Tanaka","L. Fischer","D. Okafor","S. Novak","J. Patel"]
  }';
  open_count int;
  k text; arr jsonb; n int; i int; j int;
  sport text; league text;
  ph numeric; pd numeric; pa numeric; s numeric; margin numeric := 1.06;
begin
  select count(*) into open_count from matches where status = 'open';
  while open_count < p_min loop
    select key, value into k, arr from jsonb_each(teams) order by random() limit 1;
    sport := split_part(k,'|',1); league := split_part(k,'|',2);
    n := jsonb_array_length(arr);
    i := floor(random()*n); j := floor(random()*(n-1)); if j >= i then j := j+1; end if;
    -- random true probabilities
    ph := 0.2 + random()*0.6;
    if sport = 'Soccer' then
      pd := 0.18 + random()*0.12;
      ph := ph * (1-pd); pa := 1 - ph - pd;
    else
      pd := null; pa := 1 - ph;
    end if;
    insert into matches (sport, league, home, away, odds_home, odds_draw, odds_away)
    values (sport, league, arr->>i, arr->>j,
      greatest(1.05, round(1/(ph*margin),2)),
      case when pd is null then null else greatest(1.05, round(1/(pd*margin),2)) end,
      greatest(1.05, round(1/(pa*margin),2)));
    open_count := open_count + 1;
  end loop;
end $function$
;

CREATE OR REPLACE FUNCTION public.refund_dnp(p_outcomes bigint[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare n int;
begin
  with b as (update bets x set status = 'void', payout = x.stake from (select id, payout was from bets where outcome_id = any(p_outcomes) and status = 'cashed' and payout < stake for update) o where x.id = o.id returning x.player_id, x.stake - o.was more),
  p as (update parlays x set status = 'void', payout = x.stake from (select q.id, q.payout was from parlays q where q.status = 'cashed' and q.payout < q.stake and exists (select 1 from parlay_legs l where l.parlay_id = q.id and l.outcome_id = any(p_outcomes))
              and not exists (select 1 from parlay_legs l left join outcomes o on o.id = l.outcome_id where l.parlay_id = q.id and not coalesce(l.outcome_id = any(p_outcomes), false) and coalesce(o.result, '') <> 'void') for update) o where x.id = o.id returning x.player_id, x.stake - o.was more),
  a as (select player_id, sum(more) more from (select * from b union all select * from p) z group by 1),
  c as (update players pl set balance = pl.balance + a.more from a where a.player_id = pl.id returning 1)
  select (select count(*) from b) + (select count(*) from p) + 0 * (select count(*) from c) into n;
  return n;
end $function$
;

CREATE OR REPLACE FUNCTION public.reset_balance(p_player uuid)
 RETURNS players
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  update players set balance = 100 where id = p_player returning *;
$function$
;

CREATE OR REPLACE FUNCTION public.respond_duel(p_player uuid, p_duel bigint, p_accept boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  update duels set status = case when p_accept then 'active' else 'declined' end, accepted_at = case when p_accept then now() end
   where id = p_duel and status = 'pending' and (opponent = p_player or (challenger = p_player and not p_accept));
  if not found then raise exception 'This challenge is no longer open'; end if;
end $function$
;

CREATE OR REPLACE FUNCTION public.rls_auto_enable()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  cmd record;
  tbl name;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        SELECT c.relname INTO tbl FROM pg_catalog.pg_class c WHERE c.oid = cmd.objid;
        EXECUTE format('alter table if exists %I.%I enable row level security', cmd.schema_name, tbl);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.save_push_sub(p_player uuid, p_endpoint text, p_p256dh text, p_auth text, p_kickoff boolean, p_settled boolean, p_lines boolean, p_social boolean DEFAULT true, p_live jsonb DEFAULT NULL::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare lv jsonb; any_live boolean;
begin
  if not exists (select 1 from players where id = p_player) then raise exception 'Player not found'; end if;
  if p_endpoint !~ '^https://' or length(p_endpoint) > 1000 then raise exception 'Bad subscription'; end if;
  lv := jsonb_build_object('lead', coalesce((p_live->>'lead')::boolean, true), 'close', coalesce((p_live->>'close')::boolean, true),
    'prop', coalesce((p_live->>'prop')::boolean, true), 'last', coalesce((p_live->>'last')::boolean, true), 'out', coalesce((p_live->>'out')::boolean, true),
    'inj', coalesce((p_live->>'inj')::boolean, true), 'ach', coalesce((p_live->>'ach')::boolean, true),
    'chance', coalesce((p_live->>'chance')::boolean, true), 'digest', coalesce((p_live->>'digest')::boolean, true), 'belt', coalesce((p_live->>'belt')::boolean, true));
  if p_live ? 'futures' then lv := lv || jsonb_build_object('futures', coalesce((p_live->>'futures')::boolean, true)); end if;
  if p_live is null then lv := coalesce((select live from push_subs where endpoint = p_endpoint), lv); end if;
  any_live := p_live is not null and exists (select 1 from jsonb_each_text(lv) e where e.value = 'true');
  if not (p_kickoff or p_settled or p_lines or p_social or any_live) then delete from push_subs where endpoint = p_endpoint; return; end if;
  insert into push_subs (endpoint, player_id, p256dh, auth, kickoff, settled, lines, social, live)
    values (p_endpoint, p_player, p_p256dh, p_auth, p_kickoff, p_settled, p_lines, p_social, lv)
    on conflict (endpoint) do update set player_id = excluded.player_id, p256dh = excluded.p256dh, auth = excluded.auth,
      kickoff = excluded.kickoff, settled = excluded.settled, lines = excluded.lines, social = excluded.social, live = excluded.live;
end $function$
;

CREATE OR REPLACE FUNCTION public.send_dm(p_player uuid, p_name text, p_body text, p_bet bigint DEFAULT NULL::bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare t uuid := priv.dm_friend(p_player, p_name); b text := trim(regexp_replace(coalesce(p_body,''), '\s+', ' ', 'g')); j jsonb;
begin
  if p_bet is not null then
    select jsonb_build_object('outcome_id', x.outcome_id, 'match_id', x.match_id, 'market_key', x.market_key, 'sel_label', x.sel_label, 'sel_player', x.sel_player, 'sel_point', x.sel_point,
             'odds', x.odds, 'home', m.home, 'away', m.away, 'commence_time', m.commence_time, 'source', m.source)
      into j from bets x join matches m on m.id = x.match_id where x.id = p_bet and x.player_id = p_player and x.outcome_id is not null;
    if j is null then raise exception 'That bet cannot be shared'; end if;
  end if;
  if length(b) = 0 and j is null then raise exception 'Type a message first'; end if;
  if length(b) > 500 then raise exception 'Messages can be up to 500 characters'; end if;
  if (select count(*) from direct_messages where a = p_player and at > now() - interval '1 minute') >= 15 then raise exception 'Slow down — try again in a minute'; end if;
  insert into direct_messages (a, b, body, bet) values (p_player, t, b, j);
  delete from direct_messages m where least(m.a,m.b) = least(t,p_player) and greatest(m.a,m.b) = greatest(t,p_player)
    and m.id not in (select id from direct_messages k where least(k.a,k.b) = least(t,p_player) and greatest(k.a,k.b) = greatest(t,p_player) order by id desc limit 500);
end $function$
;

CREATE OR REPLACE FUNCTION public.send_league_message(p_player uuid, p_league bigint, p_body text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b text := trim(regexp_replace(coalesce(p_body,''), '\s+', ' ', 'g'));
begin
  if not exists (select 1 from league_members where league_id = p_league and player_id = p_player) then raise exception 'You are not in this league'; end if;
  if length(b) = 0 then raise exception 'Type a message first'; end if;
  if length(b) > 280 then raise exception 'Messages can be up to 280 characters'; end if;
  if (select count(*) from league_messages where player_id = p_player and at > now() - interval '1 minute') >= 8 then raise exception 'Slow down — try again in a minute'; end if;
  insert into league_messages (league_id, player_id, body) values (p_league, p_player, b);
  delete from league_messages where league_id = p_league and id not in (select id from league_messages where league_id = p_league order by at desc limit 500);
end $function$
;

CREATE OR REPLACE FUNCTION public.send_room_message(p_player uuid, p_match bigint, p_kind text, p_body text, p_play text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b text := trim(regexp_replace(coalesce(p_body,''), '\s+', ' ', 'g')); old room_messages;
begin
  if not exists (select 1 from logins where player_id = p_player) then raise exception 'Set a username first'; end if;
  if not priv.room_open(p_match) then raise exception 'This room is closed'; end if;
  if p_kind not in ('msg','rx') or p_kind is null then raise exception 'Bad message'; end if;
  if p_kind = 'rx' and b not in ('LET’S GO','NO WAY','SWEATING','OOF') then raise exception 'Bad reaction'; end if;
  if length(b) = 0 then raise exception 'Type a message first'; end if;
  if length(b) > 280 then raise exception 'Messages can be up to 280 characters'; end if;
  if p_play is not null and p_play !~ '^[A-Za-z0-9_.:-]{1,40}$' then raise exception 'Bad play'; end if;
  if (select count(*) from room_messages where player_id = p_player and at > now() - interval '1 minute') >= 20 then raise exception 'Slow down. Try again in a minute'; end if;
  if p_kind = 'rx' and p_play is not null then
    select * into old from room_messages where match_id = p_match and player_id = p_player and play = p_play and kind = 'rx';
    if found and old.body = b then delete from room_messages where id = old.id; return; end if;
    insert into room_messages (match_id, player_id, kind, body, play) values (p_match, p_player, 'rx', b, p_play)
      on conflict (match_id, player_id, play) where kind = 'rx' and play is not null do update set body = excluded.body, at = now();
    return;
  end if;
  insert into room_messages (match_id, player_id, kind, body, play) values (p_match, p_player, p_kind, b, p_play);
end $function$
;

CREATE OR REPLACE FUNCTION public.set_bet_note(p_player uuid, p_kind text, p_id bigint, p_note text, p_tags text[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare n text := nullif(left(trim(coalesce(p_note,'')), 200), '');
        t text[] := coalesce((select array_agg(distinct left(trim(x), 20)) from unnest(coalesce(p_tags, '{}')) x where trim(x) <> ''), '{}');
        i bigint := p_id;
begin
  if cardinality(t) > 4 then raise exception 'Up to 4 tags per bet'; end if;
  if p_kind = 'parlay' then
    if i is null then select id into i from parlays where player_id = p_player and created_at > now() - interval '60 seconds' order by created_at desc limit 1; end if;
    update parlays set note = n, tags = t where id = i and player_id = p_player;
  else
    if i is null then select id into i from bets where player_id = p_player and created_at > now() - interval '60 seconds' order by created_at desc limit 1; end if;
    update bets set note = n, tags = t where id = i and player_id = p_player;
  end if;
end $function$
;

CREATE OR REPLACE FUNCTION public.set_limits(p_player uuid, p_daily numeric, p_max_bet numeric, p_max_legs integer)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r player_limits; pend jsonb := '{}';
begin
  if not exists (select 1 from players where id = p_player) then raise exception 'Player not found'; end if;
  if p_daily <= 0 or p_max_bet <= 0 or p_max_legs < 2 then raise exception 'Limits must be positive'; end if;
  insert into player_limits (player_id) values (p_player) on conflict do nothing;
  select l.* into r from priv.limits(p_player) l;
  -- tighter (or first) values apply now; looser ones wait until tomorrow
  if r.daily_limit is not null and (p_daily is null or p_daily > r.daily_limit) then pend := pend || jsonb_build_object('daily_limit', p_daily); else r.daily_limit := p_daily; end if;
  if r.max_bet is not null and (p_max_bet is null or p_max_bet > r.max_bet) then pend := pend || jsonb_build_object('max_bet', p_max_bet); else r.max_bet := p_max_bet; end if;
  if r.max_legs is not null and (p_max_legs is null or p_max_legs > r.max_legs) then pend := pend || jsonb_build_object('max_legs', p_max_legs); else r.max_legs := p_max_legs; end if;
  update player_limits set daily_limit = r.daily_limit, max_bet = r.max_bet, max_legs = r.max_legs,
      pending = nullif(pend, '{}'), pending_at = case when pend <> '{}' then priv.day_start() + interval '1 day' end, updated_at = now() where player_id = p_player;
  return get_limits(p_player);
end $function$
;

CREATE OR REPLACE FUNCTION public.set_live_results(p_results jsonb)
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with x as (select * from jsonb_to_recordset(p_results) as t(id bigint, result text)),
  u as (update outcomes o set result = x.result from x where o.id = x.id and o.result is null and o.market_key = 'live'
        and x.result in ('won','lost','void') returning 1)
  select count(*)::int from u;
$function$
;

CREATE OR REPLACE FUNCTION public.set_login(p_player uuid, p_name text, p_pin text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare n text := lower(trim(p_name));
begin
  if not exists (select 1 from players where id = p_player) then raise exception 'Player not found'; end if;
  if n !~ '^[a-z0-9_]{3,20}$' then raise exception 'Username must be 3–20 letters, numbers or _'; end if;
  if p_pin !~ '^[0-9]{4}$' then raise exception 'PIN must be 4 digits'; end if;
  if exists (select 1 from logins where login_name = n and player_id <> p_player) then raise exception 'That username is taken'; end if;
  insert into logins (player_id, login_name, pin_hash) values (p_player, n, crypt(p_pin, gen_salt('bf')))
    on conflict (player_id) do update set login_name = excluded.login_name, pin_hash = excluded.pin_hash, fails = 0, locked_until = null;
  update players set name = trim(p_name) where id = p_player;
  return n;
end $function$
;

CREATE OR REPLACE FUNCTION public.set_outcome_results(p_results jsonb)
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with x as (select * from jsonb_to_recordset(p_results) as t(id bigint, result text)),
  u as (update outcomes o set result = x.result from x where o.id = x.id and o.result is null and o.market_key <> 'live' returning 1)
  select count(*)::int from u;
$function$
;

CREATE OR REPLACE FUNCTION public.set_player_status(p_sport text, p_rows jsonb)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  delete from player_status s where s.sport_key = p_sport and not exists (select 1 from jsonb_to_recordset(p_rows) as r(team text, name_key text) where r.team = s.team and r.name_key = s.name_key);
  insert into player_status (sport_key, team, name_key, name, status) select p_sport, team, name_key, name, status from jsonb_to_recordset(p_rows) as r(team text, name_key text, name text, status text)
    on conflict (sport_key, team, name_key) do update set status = excluded.status, name = excluded.name, at = now() $function$
;

CREATE OR REPLACE FUNCTION public.set_profile_prefs(p_player uuid, p_public boolean, p_record boolean, p_graph boolean, p_picks boolean, p_stakes boolean, p_friends boolean)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not exists (select 1 from logins where player_id = p_player) then raise exception 'Set up a username first'; end if;
  insert into profile_prefs (player_id, is_public, show_record, show_graph, show_picks, show_stakes, show_friends)
    values (p_player, coalesce(p_public, true), coalesce(p_record, true), coalesce(p_graph, true), coalesce(p_picks, true), coalesce(p_stakes, false), coalesce(p_friends, false))
    on conflict (player_id) do update set is_public = excluded.is_public, show_record = excluded.show_record, show_graph = excluded.show_graph,
      show_picks = excluded.show_picks, show_stakes = excluded.show_stakes, show_friends = excluded.show_friends, updated_at = now();
  return get_profile_prefs(p_player);
end $function$
;

CREATE OR REPLACE FUNCTION public.settle_match(p_match bigint, p_home_score integer, p_away_score integer)
 RETURNS matches
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare m matches; res text;
begin
  select * into m from matches where id = p_match for update;
  if not found then raise exception 'Match not found'; end if;
  if m.status <> 'open' then return m; end if;
  res := case when p_home_score > p_away_score then 'home'
              when p_away_score > p_home_score then 'away' else 'draw' end;
  update matches set status='settled', result=res, home_score=p_home_score, away_score=p_away_score, settled_at=now()
    where id = p_match returning * into m;
  with upd as (
    update bets set
      status = case when res='draw' and m.odds_draw is null then 'void' when pick = res then 'won' else 'lost' end,
      payout = case when res='draw' and m.odds_draw is null then stake when pick = res then round(stake*odds,2) else 0 end
    where match_id = p_match and status = 'pending' and outcome_id is null
    returning player_id, payout)
  update players pl set balance = pl.balance + w.total
    from (select player_id, sum(payout) total from upd where payout > 0 group by player_id) w
    where pl.id = w.player_id;
  return m;
end $function$
;

CREATE OR REPLACE FUNCTION public.settle_parlays()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.sim_bot_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'priv'
AS $function$ select player_id from priv.bots where key = 'sim' $function$
;

CREATE OR REPLACE FUNCTION public.sim_form(p_sport text, p_teams text[], p_n integer DEFAULT 20)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with cur as (select max(season) s from sim_box where sport = p_sport),
  last_team as (select distinct on (player_id) player_id, team, name, pos from sim_box, cur where sport = p_sport and season = cur.s order by player_id, played_at desc),
  r as (select b.*, row_number() over (partition by b.player_id order by b.played_at desc) rn from sim_box b, cur
          where b.sport = p_sport and b.season = cur.s and b.player_id in (select player_id from last_team where team = any(p_teams))),
  tg as (select team, game_id from (select team, game_id, dense_rank() over (partition by team order by max(played_at) desc) k from sim_box, cur
          where sport = p_sport and season = cur.s and team = any(p_teams) group by team, game_id) z where k <= 5),
  k as (select r.player_id, e.key, avg(e.value::numeric) v from r, jsonb_each_text(r.stats) e where r.rn <= p_n and e.value ~ '^-?[0-9.]+$' group by 1, 2)
  select coalesce(json_agg(x), '[]'::json) from (
    select lt.player_id as id, lt.name, lt.team, case when lt.pos = 'SUB' then coalesce((select r3.pos from r r3 where r3.player_id = lt.player_id and r3.pos <> 'SUB' order by r3.played_at desc limit 1), lt.pos) else lt.pos end as pos, count(*) as gp, max(r.played_at) as last_played,
      avg(case when r.starter then 1 else 0 end) as starter_rate,
      (select count(*) from r r2 join tg on tg.game_id = r2.game_id and tg.team = lt.team where r2.player_id = lt.player_id) as recent,
      (select json_object_agg(k.key, round(k.v, 4)) from k where k.player_id = lt.player_id) as avg
    from r join last_team lt on lt.player_id = r.player_id where r.rn <= p_n group by lt.player_id, lt.name, lt.team, lt.pos) x $function$
;

CREATE OR REPLACE FUNCTION public.simulate_match(p_match bigint)
 RETURNS matches
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare m matches; ih numeric; id_ numeric; ia numeric; tot numeric; r numeric; res text; hs int; aws int;
begin
  select * into m from matches where id = p_match;
  if not found then raise exception 'Match not found'; end if;
  if m.source <> 'sim' then raise exception 'Real games are settled from official scores'; end if;
  if m.status <> 'open' then return m; end if;
  ih := 1/m.odds_home; ia := 1/m.odds_away; id_ := coalesce(1/m.odds_draw, 0);
  tot := ih + ia + id_; r := random()*tot;
  res := case when r < ih then 'home' when r < ih + id_ then 'draw' else 'away' end;
  if m.sport = 'Soccer' then
    hs := floor(random()*4); aws := floor(random()*4);
    if res = 'draw' then aws := hs;
    elsif res = 'home' and hs <= aws then hs := aws + 1 + floor(random()*2);
    elsif res = 'away' and aws <= hs then aws := hs + 1 + floor(random()*2); end if;
  elsif m.sport = 'Basketball' then
    hs := 90 + floor(random()*30); aws := 90 + floor(random()*30);
    if res = 'home' and hs <= aws then hs := aws + 1 + floor(random()*12);
    elsif res = 'away' and aws <= hs then aws := hs + 1 + floor(random()*12); end if;
  elsif m.sport = 'American Football' then
    hs := 3 + floor(random()*35); aws := 3 + floor(random()*35);
    if res = 'home' and hs <= aws then hs := aws + 3 + floor(random()*10);
    elsif res = 'away' and aws <= hs then aws := hs + 3 + floor(random()*10); end if;
  else
    if res = 'home' then hs := 2; aws := floor(random()*2); else aws := 2; hs := floor(random()*2); end if;
  end if;
  return settle_match(p_match, hs, aws);
end $function$
;

CREATE OR REPLACE FUNCTION public.start_break(p_player uuid, p_kind text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u timestamptz;
begin
  if not exists (select 1 from players where id = p_player) then raise exception 'Player not found'; end if;
  u := case p_kind when 'day' then now() + interval '24 hours' when '3days' then now() + interval '3 days' when 'week' then now() + interval '7 days'
       when 'season' then coalesce((select max(commence_time) + interval '1 day' from matches where source = 'futures' and status = 'open'), now() + interval '60 days') end;
  if u is null then raise exception 'Unknown break length'; end if;
  insert into player_limits (player_id, break_until) values (p_player, u)
    on conflict (player_id) do update set break_until = greatest(coalesce(player_limits.break_until, excluded.break_until), excluded.break_until), updated_at = now();
  return get_limits(p_player);
end $function$
;

CREATE OR REPLACE FUNCTION public.start_over(p_player uuid, p_amount numeric)
 RETURNS players
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r players; amt numeric := round(p_amount, 2);
begin
  if amt is null or amt < 1 or amt > 1000000 then
    raise exception 'Starting amount must be between $1 and $1,000,000';
  end if;
  perform 1 from players where id = p_player for update; -- a double tap counts once
  insert into resets (player_id, bets, w, l, ties, start, ret)
    select p.id, b.n, coalesce(s.w, 0), coalesce(s.l, 0), coalesce(s.n - s.w - s.l, 0), p.starting_balance, round(100 * coalesce(s.profit, 0) / nullif(p.starting_balance, 0), 1)
      from players p cross join lateral (select (select count(*) from bets where player_id = p.id) + (select count(*) from parlays where player_id = p.id) n) b
      left join priv.stats(array[p_player], '-infinity', 'infinity') s on s.player_id = p.id where p.id = p_player and b.n > 0;
  delete from bets where player_id = p_player;
  delete from parlays where player_id = p_player;
  delete from achievement_marks where player_id = p_player and key <> '_seed';
  update players set balance = amt, starting_balance = amt, onboarded = true where id = p_player returning * into r;
  if r.id is null then raise exception 'Player not found'; end if;
  return r;
end $function$
;

CREATE OR REPLACE FUNCTION public.streaks_todo(p_sports text[])
 RETURNS TABLE(match_id bigint, sport_key text, home text, away text, player text, stats text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select m.id, m.sport_key, m.home, m.away, o.player,
    array_agg(distinct case regexp_replace(o.market_key, '^player_', '') when 'anytime_td' then 'td' else regexp_replace(o.market_key, '^player_', '') end)
  from matches m join outcomes o on o.match_id = m.id
  where m.status = 'open' and m.sport_key = any(p_sports) and m.commence_time > now() and m.commence_time < now() + interval '5 days'
    and o.player is not null and o.active is not false and o.player not in ('No Touchdown', 'No Scorer') and o.player !~ ' (Defense|D/ST)$'
    and o.market_key ~ '^(player|batter|pitcher)_' and o.market_key !~ '(^alternate_|_alternate$)' and o.market_key !~ '_(q[1-4]|h[12]|p[1-3]|1st_\d_innings)$'
    and not exists (select 1 from prop_form f where f.match_id = m.id and f.player = o.player and f.updated_at > now() - interval '6 hours')
  group by 1, 2, 3, 4, 5;
$function$
;

CREATE OR REPLACE FUNCTION public.toggle_reaction(p_player uuid, p_kind text, p_id bigint, p_emoji text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o uuid;
begin
  if p_emoji not in ('🔥','👀','🤞','👏','😬','💀') then raise exception 'Unknown reaction'; end if;
  if p_kind = 'single' then select player_id into o from bets where id = p_id;
  elsif p_kind = 'parlay' then select player_id into o from parlays where id = p_id;
  else raise exception 'Unknown bet type'; end if;
  if o is null or (o <> p_player and o not in (select priv.friends_of(p_player))) then raise exception 'You can only react to a friend''s bet'; end if;
  delete from bet_reactions where kind = p_kind and bet_id = p_id and player_id = p_player and emoji = p_emoji;
  if not found then insert into bet_reactions (kind, bet_id, player_id, emoji) values (p_kind, p_id, p_player, p_emoji); end if;
  return priv.reactions(p_kind, p_id, p_player);
end $function$
;

CREATE OR REPLACE FUNCTION public.unblock_player(p_player uuid, p_name text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ delete from player_blocks where player_id = p_player and blocked = (select player_id from logins where login_name = lower(trim(p_name))) $function$
;

CREATE OR REPLACE FUNCTION public.vapid_private()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'vault'
AS $function$
  select decrypted_secret from vault.decrypted_secrets where name = 'vapid_private' $function$
;

reset client_min_messages;
reset check_function_bodies;
reset search_path;
