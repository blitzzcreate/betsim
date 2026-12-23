-- Cash out for every parlay, same-game ones included. Applied 2026-12-23 (migration cash_out_parlays).
-- Offer = stake x what the parlay pays now if the rest wins x the chance the remaining picks all win, less the usual fee.
--  * What it pays is what settle_parlays() would pay (a same-game parlay keeps its own price; refunded picks drop out).
--  * Each remaining pick's chance is its real price right now, as before. Nothing is estimated for a single pick.
--  * Remaining picks from one game move together. How much comes from the BetSim model (function sgp, action "cash"), kept in
--    cash_combos: before the game `ratio` (the same-game price against the picks multiplied, the same sum as when the bet was
--    placed); during it `tie` (0 = unrelated, 1 = they win together as often as the least likely one wins, -1 = as rarely as
--    possible), played on from the game's state now. The chance of all is never above that of the least likely pick.
--  * When the main line moves off a pick, the same line is usually still listed as an alternate (or the other way round): that
--    listing's price is used (priv.same_line).
--  * A pick already decided on the field (Over 24.5 points with 26 scored) counts as won: cash_prices.reason 'won' / 'lost',
--    written by sync-nfl from ESPN's box score and by live from a Kalshi market that has closed with a result.
create table if not exists public.cash_combos (
  parlay_id bigint not null references public.parlays(id) on delete cascade, match_id bigint not null references public.matches(id) on delete cascade,
  outcome_ids bigint[] not null, ratio numeric, tie numeric, at timestamptz not null default now(), primary key (parlay_id, match_id));
create index if not exists cash_combos_match on public.cash_combos (match_id);
alter table public.cash_combos enable row level security;
revoke all on public.cash_combos from public, anon, authenticated;
grant all on public.cash_combos to service_role;

-- the same pick under its other listing (main line / alternate line) if that one is being offered and this one isn't
create or replace function priv.same_line(p_id bigint) returns bigint language sql stable security definer set search_path to 'public' as $$
  select b.id from outcomes a join outcomes b on b.match_id = a.match_id and b.id <> a.id and b.active and b.market_key <> 'live' and b.market_key <> a.market_key
     and regexp_replace(regexp_replace(b.market_key, '^alternate_', ''), '_alternate$', '') = regexp_replace(regexp_replace(a.market_key, '^alternate_', ''), '_alternate$', '')
     and b.label = a.label and b.player is not distinct from a.player and b.point = a.point
   where a.id = p_id and not a.active order by (b.book = 'Kalshi') desc, b.updated_at desc limit 1 $$;
revoke all on function priv.same_line(bigint) from public, anon, authenticated;

create or replace function priv.cash_calc(p_player uuid, p_kind text, p_id bigint, p_grace integer default 0, p_min_at timestamptz default null, p_confirm boolean default false)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
declare r record; o public.outcomes; cp public.cash_prices; cb public.cash_combos; g record;
  n int := 0; pend int := 0; stake numeric; full_odds numeric := 1; all_odds numeric := 1; quoted numeric; now_odds numeric := 1; fee numeric; amount numeric;
  about boolean := true; fresh boolean := true; oldest timestamptz; reason text; detail text; rat timestamptz; miss jsonb;
  need jsonb := '[]'::jsonb; live boolean; featured boolean; isfresh boolean; usable boolean; fut boolean;
  oat timestamptz; oprice numeric; oreason text; odetail text; haslive boolean := false;
  games jsonb := '[]'::jsonb; x jsonb; left_ jsonb := '[]'::jsonb; pj numeric; eid bigint; other boolean;
begin
  fee := coalesce((select value::numeric from app_config where key = 'cashout_fee_pct'), 5) / 100;
  for r in select * from priv.cash_legs(p_player, p_kind, p_id) loop
    n := n + 1; stake := r.stake;
    if r.bet_status <> 'pending' then return jsonb_build_object('ok', false, 'reason', 'settled'); end if;
    if r.leg_status = 'lost' then return jsonb_build_object('ok', false, 'reason', 'lost'); end if;
    all_odds := all_odds * r.odds;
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
  -- a same-game parlay pays its own price, as settle_parlays() does
  if p_kind = 'parlay' then
    select p.odds into quoted from parlays p where p.id = p_id;
    if quoted < all_odds * 0.9999 then full_odds := quoted * full_odds / all_odds; end if;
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

-- prices fetched on demand cover the other listing of a pick too
create or replace function public.cash_wanted(p_markets text[], p_match bigint default null, p_sport text default null)
 returns table(outcome_id bigint, ext text, market_key text, label text, player text, point numeric)
 language sql stable security definer set search_path to 'public'
as $function$
  with t as (select b.outcome_id id from bets b where b.status = 'pending' and b.outcome_id is not null
             union select l.outcome_id from parlay_legs l join parlays p on p.id = l.parlay_id where p.status = 'pending' and l.status = 'pending')
  select distinct o.id, m.external_id, o.market_key, o.label, o.player, o.point
    from (select id from t union select priv.same_line(t.id) from t join outcomes a on a.id = t.id and not a.active) t
    join outcomes o on o.id = t.id
    join matches m on m.id = o.match_id
   where o.market_key = any(p_markets) and m.source in ('odds_api', 'futures') and m.status = 'open' and (p_match is null or m.id = p_match)
     and (p_sport is null or m.sport_key = p_sport)
$function$;

-- a sportsbook refresh doesn't replace what Kalshi's buyers just bid, or a pick just seen decided on the field
create or replace function public.cash_store(p_rows jsonb) returns integer language sql security definer set search_path to 'public'
as $function$
  with x as (select * from jsonb_to_recordset(p_rows) as t(outcome_id bigint, price numeric, book text, reason text, detail text)),
  u as (insert into cash_prices as c (outcome_id, price, book, reason, detail, at)
          select outcome_id, price, book, reason, detail, now() from x
        on conflict (outcome_id) do update set price = excluded.price, book = excluded.book, reason = excluded.reason, detail = excluded.detail, at = excluded.at
          where coalesce(excluded.book, '') in ('Kalshi', 'ESPN')
             or not coalesce((c.reason in ('won', 'lost') and c.at > now() - interval '10 minutes') or (c.book = 'Kalshi' and c.at > now() - interval '1 minute'), false)
        returning 1)
  select count(*)::int from u;
$function$;

-- every open parlay has a value, and cash_out() no longer refuses same-game ones. A cashed same-game parlay's "had you held
-- it" is its own price, not the picks multiplied.
do $$
declare d text;
begin
  d := pg_get_functiondef('public.get_cash_values(uuid)'::regprocedure);
  if position(' and not priv.is_sgp(p.id)' in d) > 0 then execute replace(d, ' and not priv.is_sgp(p.id)', ''); end if;
  d := pg_get_functiondef('public.cash_out(uuid,text,bigint,numeric,numeric,text,timestamptz)'::regprocedure);
  if position('priv.is_sgp(p_id)' in d) > 0 then
    execute regexp_replace(d, '\n[^\n]*priv\.is_sgp\(p_id\)[^\n]*', ''); end if;
  d := pg_get_functiondef('priv.cash_rows(uuid)'::regprocedure);
  if position('least(1, p.odds' in d) = 0 then
    if position('round(p.stake * exp(sum(ln(case when o.result = ''won'' then pl.odds else 1 end))), 2)' in d) = 0 then raise exception 'cash_rows anchor missing'; end if;
    execute replace(d, 'round(p.stake * exp(sum(ln(case when o.result = ''won'' then pl.odds else 1 end))), 2)',
      'round(p.stake * exp(sum(ln(case when o.result = ''won'' then pl.odds else 1 end))) * case when p.odds < exp(sum(ln(pl.odds))) * 0.9999 then least(1, p.odds / exp(sum(ln(pl.odds)))) else 1 end, 2)'); end if;
end $$;
