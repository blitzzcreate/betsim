-- Same-game parlays settle at their own (BetSim model) price, not the picks multiplied. Applied 2026-12-21.
-- Before this, settle_parlays() paid every won parlay at its winning picks multiplied, so won same-game parlays were overpaid.
-- The same change repriced two same-game parlays placed before same-game pricing existed (12 and 14, NFL, Dec 6 and 8)
-- with the model rebuilt as of kickoff (see sgp_reprice_dec2026.mjs), corrected seven overpaid parlays (25, 30, 35, 44, 50,
-- 51, 53), and took each difference out of the player's balance.
create or replace function public.settle_parlays()
 returns integer language plpgsql security definer set search_path to 'public'
as $function$
declare n int;
begin
  update parlay_legs l set status = o.result from outcomes o
   where l.outcome_id = o.id and l.status = 'pending' and o.result is not null;
  with s as (
    select p.id, p.stake, p.odds,
      bool_or(l.status = 'lost') any_lost, bool_and(l.status <> 'pending') done, bool_and(l.status = 'void') all_void,
      exp(sum(ln(case when l.status = 'won' then l.odds else 1 end))) eff,
      exp(sum(ln(l.odds))) full_prod
    from parlays p join parlay_legs l on l.parlay_id = p.id where p.status = 'pending' group by p.id, p.stake, p.odds),
  upd as (
    update parlays p set
      status = case when s.any_lost then 'lost' when s.all_void then 'void' else 'won' end,
      payout = case when s.any_lost then 0 when s.all_void then s.stake
                    when s.odds < s.full_prod * 0.9999 then round(s.stake * s.odds * s.eff / s.full_prod, 2)
                    else round(s.stake * s.eff, 2) end,
      settled_at = now()
    from s where p.id = s.id and (s.any_lost or s.done)
    returning p.player_id, p.payout),
  cr as (update players pl set balance = pl.balance + w.total
    from (select player_id, sum(payout) total from upd where payout > 0 group by player_id) w where pl.id = w.player_id returning 1)
  select count(*) into n from upd;
  return n;
end $function$;
