-- what an open bet is offered: priv.cash_calc, read as "ok amount" or its reason
create function t.offer(p uuid, kind text, id bigint, min_at timestamptz default null, confirm boolean default false) returns text language sql as $$
  select case when (c->>'ok')::boolean then c->>'amount' else coalesce(c->>'reason', 'needs a fresh price') end from priv.cash_calc(p, kind, id, 0, min_at, confirm) c $$;
create function t.cash(p uuid, kind text, id bigint, pct numeric, expect numeric, mode text default 'ask', min_at timestamptz default null) returns text language sql as $$
  select case when (r->>'ok')::boolean then 'paid ' || (r->>'paid') || ' left ' || (r->>'left') when (r->>'changed')::boolean then 'changed ' || (r->>'amount') else r->>'reason' end from public.cash_out(p, kind, id, pct, expect, mode, min_at) r $$;

-- singles: stake x your odds / the price now, less 5%
do $$
declare p uuid := t.player(); a bigint := t.leg(2.5); x bigint := t.bet(p, a, 10); g bigint; l bigint;
begin
  update outcomes set price = 2 where id = a; perform t.eq(t.offer(p, 'single', x), '11.88', 'the price came in: worth more');
  update outcomes set price = 4 where id = a; perform t.eq(t.offer(p, 'single', x), '5.94', 'the price drifted: worth less');
  update outcomes set price = 2.5 where id = a; perform t.eq(t.offer(p, 'single', x), '9.50', 'unmoved: the stake less the fee');
  update app_config set value = '10' where key = 'cashout_fee_pct'; perform t.eq(t.offer(p, 'single', x), '9.00', 'the fee is a setting'); update app_config set value = '5' where key = 'cashout_fee_pct';
  insert into cash_prices (outcome_id, price, book) values (a, 1.25, 'FanDuel'); perform t.eq(t.offer(p, 'single', x), '19.00', 'a newer price checked on tap wins');
  update cash_prices set price = null, reason = 'paused'; perform t.eq(t.offer(p, 'single', x), 'paused', 'nobody pricing it: no offer'); delete from cash_prices;
  update outcomes set active = false where id = a; perform t.eq(t.offer(p, 'single', x), 'no_line', 'line pulled: no offer');
  update outcomes set active = true, updated_at = now() - interval '5 minutes' where id = a; perform t.eq(t.offer(p, 'single', x), '9.50', 'five minutes old: fine to show');
  perform t.eq(t.offer(p, 'single', x, null, true), 'needs a fresh price', 'but not to confirm on'); update outcomes set updated_at = now() where id = a;
  perform t.eq(t.offer(t.player(), 'single', x), 'gone', 'somebody else''s bet');
  update matches set status = 'settled' where id = (select match_id from outcomes where id = a); perform t.eq(t.offer(p, 'single', x), 'grading', 'the game is over');
  -- the same line under its other listing
  g := t.game(); a := t.pick(g, 1.9, 'spreads', 'Home Team', null, -3.5); x := t.bet(p, a, 10); update outcomes set active = false where id = a; perform t.pick(g, 1.6, 'alternate_spreads', 'Home Team', null, -4.5);
  perform t.eq(t.offer(p, 'single', x), 'no_line', 'line moved and only other lines offered'); perform t.pick(g, 1.52, 'alternate_spreads', 'Home Team', null, -3.5); perform t.eq(t.offer(p, 'single', x), '11.88', 'the exact line as an alternate');
  -- in a game: first-score picks are closed, a pre-game price doesn't count
  a := t.pick(t.game('-30 minutes', 'americanfootball_nfl'), 8, 'player_1st_td', 'Yes', 'A B'); perform t.eq(t.offer(p, 'single', t.bet(p, a, 10)), 'kickoff', 'first touchdown after the start');
  a := t.pick(t.game('-30 minutes'), 2, 'spreads', 'Home Team', null, -3.5); x := t.bet(p, a, 10); update outcomes set updated_at = now() - interval '45 minutes' where id = a; perform t.eq(t.offer(p, 'single', x), 'tap', 'a price from before the start');
  -- live picks: what the side sells for on Kalshi, no fee
  l := t.pick(t.game('-1 hour'), 2.5, 'live'); x := t.bet(p, l, 10); update outcomes set bid = 0.62, price = 1.5625 where id = l; perform t.eq(t.offer(p, 'single', x), '15.50', 'live: stake x odds x bid, no fee');
  update outcomes set bid = 0 where id = l; perform t.eq(t.offer(p, 'single', x), 'no_line', 'live: nobody buying');
end $$;

-- parlays
do $$
declare p uuid := t.player(); a bigint := t.leg(2); b bigint := t.leg(1.8); c bigint := t.leg(1.5); x bigint := t.parlay(p, array[a, b, c], 10); g bigint;
begin
  perform t.eq(t.offer(p, 'parlay', x), '9.50', 'nothing decided, nothing moved: the stake less the fee');
  update parlay_legs set status = 'won' where parlay_id = x and outcome_id = a; perform t.eq(t.offer(p, 'parlay', x), '19.00', 'a won pick counts in full');
  update parlay_legs set status = 'void' where parlay_id = x and outcome_id = b; perform t.eq(t.offer(p, 'parlay', x), '19.00', 'a refunded pick drops out of both sides');
  update outcomes set price = 1.2 where id = c; perform t.eq(t.offer(p, 'parlay', x), '23.75', 'the last pick shortened');
  update parlay_legs set status = 'lost' where parlay_id = x and outcome_id = b; perform t.eq(t.offer(p, 'parlay', x), 'lost', 'a lost pick: nothing left to sell');
  -- one pick nobody prices blocks the whole offer
  a := t.leg(2); b := t.leg(1.8); x := t.parlay(p, array[a, b], 10); update outcomes set active = false where id = b; perform t.eq(t.offer(p, 'parlay', x), 'no_line', 'one pick without a price');
  -- decided on the field
  a := t.pick(t.game('-1 hour'), 2, 'player_points', 'Over', 'A B', 24.5); b := t.leg(1.8); x := t.parlay(p, array[a, b], 10); perform cash_store(jsonb_build_array(jsonb_build_object('outcome_id', a, 'book', 'ESPN', 'reason', 'won')));
  perform t.eq(t.offer(p, 'parlay', x), '19.00', 'Over 24.5 with 26 scored counts as won'); perform cash_store(jsonb_build_array(jsonb_build_object('outcome_id', a, 'price', 3, 'book', 'FanDuel'))); perform t.eq(t.offer(p, 'parlay', x), '19.00', 'a book''s old price doesn''t undo that');
  perform cash_store(jsonb_build_array(jsonb_build_object('outcome_id', a, 'book', 'ESPN', 'reason', 'lost'))); perform t.eq(t.offer(p, 'parlay', x), 'lost', 'or as lost');
  -- same game: 2.0 and 2.0 sold at 3.2, with the model's same-game price now 0.8 of the picks multiplied
  g := t.game(); a := t.pick(g, 2); b := t.pick(g, 2, 'totals', 'Over', null, 220.5); x := t.parlay(p, array[a, b], 10, 3.2);
  perform t.eq(t.offer(p, 'parlay', x), 'tap', 'same game: needs to know how the picks move together');
  insert into cash_combos (parlay_id, match_id, outcome_ids, ratio) values (x, g, array[a, b], 0.8); perform t.eq(t.offer(p, 'parlay', x), '9.50', 'same game, nothing moved: the stake less the fee, never more');
  update cash_combos set ratio = 0.3; perform t.eq(t.offer(p, 'parlay', x), '15.20', 'the chance of both is never above the least likely pick''s');
  update parlay_legs set status = 'won' where parlay_id = x and outcome_id = a; perform t.eq(t.offer(p, 'parlay', x), '15.20', 'same game, one won: its own price x the chance of the other');
  update parlay_legs set status = 'void' where parlay_id = x and outcome_id = a; perform t.eq(t.offer(p, 'parlay', x), '9.50', 'same game, one refunded: what settling would then pay, 20, x a half, less the fee');
  -- same game with refunds: a 1.30 favourite and two 1.90 props quoted at 3.07 (1.30 x 1.90 x 1.90 = 4.69)
  g := t.game(); a := t.pick(g, 1.3); b := t.pick(g, 1.9, 'player_points', 'Over', 'Top Scorer', 26.5); c := t.pick(g, 1.9, 'player_threes', 'Over', 'Top Scorer', 3.5); x := t.parlay(p, array[a, b, c], 10, 3.07);
  insert into cash_combos (parlay_id, match_id, outcome_ids, ratio) values (x, g, array[a, b, c], 3.07 / 4.693); perform t.eq(t.offer(p, 'parlay', x), '9.50', 'same game, three picks, nothing refunded: the stake less the fee');
  update parlay_legs set status = 'void' where parlay_id = x and outcome_id = c; update cash_combos set outcome_ids = array[a, b], ratio = 0.8 where parlay_id = x;
  perform t.eq((priv.cash_calc(p, 'parlay', x)->>'full')::numeric, 19.00, 'same game, two still open: would pay the best open pick''s own price, not 16.16'); perform t.eq(t.offer(p, 'parlay', x), '9.13', 'and the offer is that x the chance of both, less the fee');
  update parlay_legs set status = 'won' where parlay_id = x and outcome_id = b; perform t.eq((priv.cash_calc(p, 'parlay', x)->>'full')::numeric, 19.00, 'the same once the best pick has won'); perform t.eq(t.offer(p, 'parlay', x), '13.88', 'and the offer: 19 x the favourite''s chance, less the fee');
  perform t.result(a, 'won'); perform settle_parlays(); perform t.eq(t.paid(x), 'won 19.00', 'and settling pays exactly that');
  g := t.game(); a := t.pick(g, 1.3); b := t.pick(g, 1.9, 'player_points', 'Over', 'Top Scorer', 26.5); c := t.pick(g, 1.9, 'player_threes', 'Over', 'Top Scorer', 3.5); x := t.parlay(p, array[a, b, c], 10, 3.07); update parlay_legs set status = 'void' where parlay_id = x and outcome_id <> a;
  perform t.eq((priv.cash_calc(p, 'parlay', x)->>'full')::numeric, 13.00, 'the star never plays, favourite still open: would pay 13, not 8.50'); perform t.eq(t.offer(p, 'parlay', x), '9.50', 'and the offer: the stake less the fee, not 6.21');
  a := t.leg(1.3); b := t.leg(1.9); c := t.leg(1.9); x := t.parlay(p, array[a, b, c], 10); update parlay_legs set status = 'void' where parlay_id = x and outcome_id = c;
  perform t.eq((priv.cash_calc(p, 'parlay', x)->>'full')::numeric, 24.70, 'different games, one refunded: the rest multiplied, as before'); perform t.eq(t.offer(p, 'parlay', x), '9.50', 'and the offer: the stake less the fee');
  -- in play: tie 1 = both win as often as the less likely one, 0 = unrelated
  g := t.game('-1 hour'); a := t.pick(g, 2); b := t.pick(g, 2, 'totals', 'Over', null, 220.5); x := t.parlay(p, array[a, b], 10, 3.2); insert into cash_combos (parlay_id, match_id, outcome_ids, tie) values (x, g, array[a, b], 0);
  perform t.eq(t.offer(p, 'parlay', x), '7.60', 'in play, unrelated'); update cash_combos set tie = 1 where parlay_id = x; perform t.eq(t.offer(p, 'parlay', x), '15.20', 'in play, tied together'); update cash_combos set tie = -1 where parlay_id = x; perform t.eq(t.offer(p, 'parlay', x), 'low', 'in play, can''t both win');
end $$;

-- confirming
do $$
declare p uuid := t.player(); a bigint := t.leg(2.5); b bigint := t.leg(1.8); x bigint := t.bet(p, a, 10); y bigint; l bigint;
begin
  update outcomes set price = 2 where id = a;
  perform t.eq(t.cash(p, 'single', x, 100, 12), 'changed 11.88', 'the offer changed: asked again'); perform t.eq(t.cash(p, 'single', x, 100, 12, 'higher'), 'changed 11.88', 'only better offers: a worse one is asked again'); perform t.eq(t.cash(p, 'single', x, 100, 13, 'pct2'), 'changed 11.88', 'more than 2% lower: asked again'); perform t.eq(t.bal(p), 100::numeric, 'nothing paid yet');
  perform t.eq(t.cash(p, 'single', x, 40, 11.88), 'paid 4.75 left 6.00', 'cash out 40%'); perform t.eq(t.bal(p), 104.75, 'part paid');
  perform t.eq((select string_agg(status || ' ' || stake || ' ' || payout, ', ' order by id) from bets where player_id = p), 'pending 6.00 0.00, cashed 4.00 4.75', 'the rest stays open as its own bet');
  perform t.eq(t.cash(p, 'single', x, 100, 7, 'higher'), 'paid 7.13 left 0.00', 'the rest, at a better offer'); perform t.eq(t.bal(p), 111.88, 'adds up to the whole offer');
  perform t.refused(format('select t.cash(%L, ''single'', %s, 100, 7.13)', p, x), 'This bet has already settled', 'twice'); perform t.eq(t.bal(p), 111.88, 'twice pays once');
  x := t.bet(p, b, 10); perform t.refused(format('select t.cash(%L, ''single'', %s, 100, 9.5)', t.player(), x), 'This bet has already settled', 'somebody else''s bet'); perform t.eq(t.cash(p, 'single', x, 100, 9.6, 'pct2'), 'paid 9.50 left 0.00', 'within 2%: taken');

  p := t.player(); a := t.leg(2); b := t.leg(1.8); y := t.parlay(p, array[a, b], 10); perform t.eq(t.cash(p, 'parlay', y, 50, 9.5), 'paid 4.75 left 5.00', 'half a parlay');
  perform t.eq((select string_agg(status || ' ' || stake || ' ' || payout || ' ' || (select count(*) from parlay_legs where parlay_id = parlays.id), ', ' order by id) from parlays where player_id = p), 'pending 5.00 0.00 2, cashed 5.00 4.75 2', 'both halves keep the picks');
  perform t.result(a, 'won'); perform t.result(b, 'won'); perform settle_parlays(); perform t.eq(t.bal(p), 122.75, 'only the open half is settled');
  perform t.eq((select held || ' ' || held_pay from priv.cash_rows(p)), 'won 18.00', 'what holding the cashed half would have paid');

  p := t.player(); l := t.game(); a := t.pick(l, 2); b := t.pick(l, 2, 'totals', 'Over', null, 220.5); y := t.parlay(p, array[a, b], 10, 3.2); insert into cash_combos (parlay_id, match_id, outcome_ids, ratio) values (y, l, array[a, b], 0.8);
  perform t.eq(t.cash(p, 'parlay', y, 100, 9.5), 'paid 9.50 left 0.00', 'a same-game parlay'); perform t.result(a, 'won'); perform t.result(b, 'won'); perform t.eq((select held || ' ' || held_pay from priv.cash_rows(p)), 'won 32.00', 'holding it would have paid its own price');
  -- had you held it, after a refund
  p := t.player(); l := t.game(); a := t.pick(l, 1.3); b := t.pick(l, 1.9, 'player_points', 'Over', 'Top Scorer', 26.5); x := t.pick(l, 1.9, 'player_threes', 'Over', 'Top Scorer', 3.5); y := t.parlay(p, array[a, b, x], 10, 3.07, 'cashed', 9.5);
  perform t.result(a, 'won'); perform t.result(b, 'void'); perform t.result(x, 'void'); perform t.eq((select held || ' ' || held_pay from priv.cash_rows(p)), 'won 13.00', 'held, same game, one pick left: its own price, not 8.50');
  update outcomes set result = 'won' where id = b; perform t.eq((select held || ' ' || held_pay from priv.cash_rows(p)), 'won 19.00', 'held, same game, two picks left: at least the best pick''s own price');
  update outcomes set result = 'won' where id = x; perform t.eq((select held || ' ' || held_pay from priv.cash_rows(p)), 'won 30.70', 'held, same game, nothing refunded: the quoted price');
  update outcomes set result = 'void' where id in (a, b, x); perform t.eq((select held || ' ' || held_pay from priv.cash_rows(p)), 'void 10.00', 'held, same game, all refunded: the whole stake');
  p := t.player(); a := t.leg(1.3); b := t.leg(1.9); x := t.leg(1.9); y := t.parlay(p, array[a, b, x], 10, null, 'cashed', 9.5); perform t.result(a, 'won'); perform t.result(b, 'won'); perform t.result(x, 'void');
  perform t.eq((select held || ' ' || held_pay from priv.cash_rows(p)), 'won 24.70', 'held, different games, one refunded: the rest multiplied, as before');

  -- in play: only through the live delay
  p := t.player(); l := t.pick(t.game('-1 hour'), 2.5, 'live'); x := t.bet(p, l, 10); update outcomes set bid = 0.6 where id = l;
  perform t.eq(t.cash(p, 'single', x, 100, 15), 'expired', 'live without the delay'); perform t.eq(t.cash(p, 'single', x, 100, 15, 'ask', now() + interval '1 second'), 'expired', 'live on a price from before the delay ended');
  perform t.eq(t.cash(p, 'single', x, 100, 15, 'ask', now() - interval '1 second'), 'paid 15.00 left 0.00', 'live on a price read after it'); perform t.eq(t.bal(p), 115::numeric, 'live cash out');
end $$;

-- placing a live bet
do $$
declare p uuid := t.player(); l bigint := t.pick(t.game('-1 hour'), 2.5, 'live');
begin
  perform t.eq((place_live_bet(p, l, 10, 2.6)->>'changed')::boolean, true, 'the price got worse: nothing placed'); perform t.eq(t.bal(p), 100::numeric, 'nothing charged');
  perform t.eq(place_live_bet(p, l, 10, 2.4)->>'price', '2.5', 'a better price is taken'); perform t.eq(t.bal(p), 90::numeric, 'charged'); perform t.eq((select odds || ' ' || stake || ' ' || status from bets where player_id = p), '2.5 10.00 pending', 'the bet');
  perform t.refused(format('select place_live_bet(%L, %s, 90.01, 2.5)', p, l), 'Insufficient balance', 'more than the balance');
  update outcomes set updated_at = now() - interval '16 seconds' where id = l; perform t.eq(place_live_bet(p, l, 10, 2.5)->>'reason', 'closed', 'a price more than 15 seconds old');
end $$;
