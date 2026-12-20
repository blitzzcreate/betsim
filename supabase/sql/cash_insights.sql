-- Cash-out insights: a log of every cash-out (what was paid, the fair value without the fee or the exchange's
-- buy/sell gap, and where the game stood), what each cashed bet would have paid if held, and how friends compare.
-- Held results come from each pick's own graded outcome (graders keep grading picks after a bet is cashed out).

create table if not exists public.cash_log (
  id bigserial primary key,
  player_id uuid not null references public.players(id) on delete cascade,
  kind text not null check (kind in ('b', 'p')),
  bet_id bigint not null,          -- the cashed row (a partial cash-out makes a new row)
  src_id bigint not null,          -- the bet the player cashed from
  at timestamptz not null default now(),
  paid numeric not null,
  stake numeric not null,          -- stake cashed
  fair numeric,                    -- value of that stake with no fee and at the exchange's mid price
  fee_pct numeric,
  live boolean,
  ctx jsonb                        -- from the app, after the cash-out: period, clock, share of the game played, score, picks left
);
create index if not exists cash_log_player on public.cash_log (player_id, at desc);
create index if not exists cash_log_bet on public.cash_log (kind, bet_id);
alter table public.cash_log enable row level security;  -- read only through the functions below

-- value at the exchange's mid price over the value at its bid, for a bet's live picks still to play (1 when none)
create or replace function priv.cash_mid_factor(p_player uuid, p_kind text, p_id bigint)
returns numeric language sql stable security definer set search_path to 'public' as $$
  select coalesce(exp(sum(ln(((o.bid + 1 / o.price) / 2) / o.bid))), 1)
    from priv.cash_legs(p_player, p_kind, p_id) r join outcomes o on o.id = r.outcome_id
   where r.market_key = 'live' and coalesce(r.leg_status, 'pending') not in ('won', 'void') and o.bid > 0 and o.price > 1 and 1 / o.price > o.bid
$$;

create or replace function public.cash_out(p_player uuid, p_kind text, p_id bigint, p_pct numeric, p_expect numeric, p_mode text, p_min_at timestamp with time zone default null::timestamp with time zone)
 returns json
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare c jsonb; st numeric; amt numeric; cs numeric; pay numeric; bal numeric; nid bigint; fair numeric; mf numeric;
begin
  if p_kind = 'parlay' then select stake into st from parlays where id = p_id and player_id = p_player and status = 'pending' for update;
  else select stake into st from bets where id = p_id and player_id = p_player and status = 'pending' for update; end if;
  if not found then raise exception 'This bet has already settled'; end if;
  if p_kind = 'parlay' and priv.is_sgp(p_id) then return json_build_object('ok', false, 'reason', 'unsupported'); end if;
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
end $function$;

-- the app adds where the game stood to its latest cash-out of that bet (display only: amounts never come from here)
create or replace function public.cash_note(p_player uuid, p_kind text, p_id bigint, p_ctx jsonb)
returns void language sql security definer set search_path to 'public' as $$
  update cash_log set ctx = (select jsonb_object_agg(k, v) from jsonb_each(p_ctx) e(k, v)
                              where k in ('per', 'clk', 'min', 'frac', 'score', 'left', 'up') and length(v::text) < 80)
   where id = (select id from cash_log where player_id = p_player and kind = case when p_kind = 'parlay' then 'p' else 'b' end
                 and src_id = p_id and at > now() - interval '10 minutes' and ctx is null order by at desc limit 1)
$$;

-- every cashed bet with what holding it would have paid
create or replace function priv.cash_rows(p_player uuid)
returns table (kind text, id bigint, created_at timestamptz, cashed_at timestamptz, stake numeric, odds numeric, paid numeric,
               held text, held_pay numeric, sport text, info jsonb, fair numeric, fee_pct numeric, live boolean, ctx jsonb)
language sql stable security definer set search_path to 'public' as $$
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
           round(p.stake * exp(sum(ln(case when o.result = 'won' then pl.odds else 1 end))), 2) end,
         case when count(distinct coalesce(m.sport_key, m.sport)) = 1 then min(coalesce(m.sport_key, m.sport)) else 'mixed' end,
         jsonb_build_object('legs', jsonb_agg(jsonb_build_object('market_key', pl.market_key, 'sel_label', pl.sel_label, 'sel_player', pl.sel_player,
           'sel_point', pl.sel_point, 'odds', pl.odds, 'home', m.home, 'away', m.away, 'commence_time', m.commence_time, 'result', o.result, 'source', m.source)
           order by m.commence_time, pl.id)),
         min(l.fair), min(l.fee_pct), bool_or(l.live), (array_agg(l.ctx))[1]
    from parlays p join parlay_legs pl on pl.parlay_id = p.id join matches m on m.id = pl.match_id left join outcomes o on o.id = pl.outcome_id
    left join lateral (select * from cash_log c where c.kind = 'p' and c.bet_id = p.id order by c.at desc limit 1) l on true
   where p.player_id = p_player and p.status = 'cashed'
   group by p.id
$$;

create or replace function public.get_cash_insights(p_player uuid)
returns json language sql stable security definer set search_path to 'public' as $$
  select coalesce(json_agg(r order by r.cashed_at desc), '[]'::json) from (select * from priv.cash_rows(p_player) limit 1000) r
$$;

-- you, your friends and everyone, over cash-outs whose picks have all been graded
create or replace function public.cash_compare(p_player uuid)
returns json language sql stable security definer set search_path to 'public' as $$
  with me as (select p_player f union select f from priv.friends_of(p_player) f),
  per as (select me.f, count(*) n, count(*) filter (where r.paid >= r.held_pay) good, sum(r.paid - r.held_pay) net
            from me cross join lateral priv.cash_rows(me.f) r where r.held_pay is not null group by me.f),
  allp as (select count(*) n, count(*) filter (where b.payout >= case o.result when 'won' then round(b.stake * b.odds, 2) when 'void' then b.stake else 0 end) good
             from bets b join outcomes o on o.id = b.outcome_id where b.status = 'cashed' and o.result in ('won', 'lost', 'void'))
  select json_build_object(
    'people', coalesce((select json_agg(json_build_object('me', per.f = p_player, 'name', g.login_name, 'n', per.n, 'good', per.good, 'net', round(per.net, 2))
                         order by per.good::numeric / per.n desc) from per left join logins g on g.player_id = per.f), '[]'::json),
    'all_n', (select n from allp), 'all_good', (select good from allp))
$$;

revoke all on function public.cash_note(uuid, text, bigint, jsonb), public.get_cash_insights(uuid), public.cash_compare(uuid) from public;
grant execute on function public.cash_note(uuid, text, bigint, jsonb), public.get_cash_insights(uuid), public.cash_compare(uuid) to anon, authenticated;
revoke all on function priv.cash_rows(uuid), priv.cash_mid_factor(uuid, text, bigint) from public, anon, authenticated;
