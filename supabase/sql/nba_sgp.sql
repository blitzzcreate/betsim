-- NBA same-game parlays priced by the BetSim model (see sim/ and supabase/functions/sgp).
-- A parlay may hold 2+ picks from one game only with a fresh quote from the sgp function.
-- The quote never pays more than the picks' real prices multiplied, and stays valid for 2 minutes
-- and only while every pick's real price is unchanged. Same-game parlays get no cash-out,
-- because cash-out is only offered on real prices.

create or replace function priv.is_sgp(p_parlay bigint) returns boolean
language sql stable set search_path = public as $$
  select exists (select 1 from parlay_legs l where l.parlay_id = p_parlay group by l.match_id having count(*) > 1)
$$;

create or replace function public.get_cash_values(p_player uuid)
 returns json language sql stable security definer set search_path to 'public' as $function$
  select coalesce(json_agg(v), '[]'::json) from (
    select (priv.cash_calc(p_player, 'single', b.id) - 'need') || jsonb_build_object('id', b.id::text) v
      from bets b join matches m on m.id = b.match_id
     where b.player_id = p_player and b.status = 'pending' and b.outcome_id is not null and m.source in ('odds_api', 'futures')
    union all
    select (priv.cash_calc(p_player, 'parlay', p.id) - 'need') || jsonb_build_object('id', 'p' || p.id)
      from parlays p where p.player_id = p_player and p.status = 'pending' and not priv.is_sgp(p.id)) t
$function$;

-- cash_out also refuses same-game parlays, right after its "already settled" check:
--   if p_kind = 'parlay' and priv.is_sgp(p_id) then return json_build_object('ok', false, 'reason', 'unsupported'); end if;

drop function if exists public.place_parlay(uuid, bigint[], numeric);
create or replace function public.place_parlay(p_player uuid, p_outcomes bigint[], p_stake numeric, p_quotes bigint[] default null)
 returns players language plpgsql security definer set search_path to 'public' as $function$
declare p players; o outcomes; m matches; total numeric := 1; pid bigint; n int; i int; g record; q sgp_quotes; c record;
begin
  if p_stake is null or p_stake <= 0 then raise exception 'Stake must be positive'; end if;
  n := coalesce(array_length(p_outcomes,1),0);
  if n < 2 then raise exception 'A parlay needs at least 2 picks'; end if;
  if n > 12 then raise exception 'A parlay can have at most 12 picks'; end if;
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
    -- same game: needs the model's quote for exactly these picks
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
end $function$;
grant execute on function public.place_parlay(uuid, bigint[], numeric, bigint[]) to anon, authenticated;

-- The cash_out change, as applied (patches the live function body in place):
do $$ declare d text; begin
  d := pg_get_functiondef('public.cash_out(uuid,text,bigint,numeric,numeric,text,timestamp with time zone)'::regprocedure);
  if position('priv.is_sgp' in d) = 0 then
    d := replace(d, $x$  if not found then raise exception 'This bet has already settled'; end if;
$x$, $x$  if not found then raise exception 'This bet has already settled'; end if;
  if p_kind = 'parlay' and priv.is_sgp(p_id) then return json_build_object('ok', false, 'reason', 'unsupported'); end if;
$x$);
    if position('priv.is_sgp' in d) = 0 then raise exception 'cash_out anchor not found'; end if;
    execute d;
  end if;
end $$;
