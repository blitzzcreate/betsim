-- Price of the other side of the market at the moment each single bet was placed (winner, spread, total).
-- Insights uses it to remove the book's margin when working out how often a bet was expected to win.
create or replace function public.get_fair_sides(p_player uuid) returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('id', b.id, 'opp', o.price)), '[]'::json)
    from bets b
    join lateral (select h.price, h.point from line_history h
                   where h.match_id = b.match_id and h.market_key = b.market_key and h.label <> b.sel_label and h.at <= b.created_at
                   order by h.at desc limit 1) o on true
   where b.player_id = p_player and b.market_key in ('h2h','spreads','totals') and b.sel_player is null
     and o.price > 1 and (b.market_key = 'h2h' or abs(o.point) = abs(b.sel_point))
$$;
revoke all on function public.get_fair_sides(uuid) from public;
grant execute on function public.get_fair_sides(uuid) to anon, authenticated;
