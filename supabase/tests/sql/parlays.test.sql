-- settle_parlays(): what each parlay pays once its picks have results
do $$
declare p uuid := t.player(); q uuid := t.player(); a bigint; b bigint; c bigint; g bigint; x bigint; y bigint; z bigint;
begin
  a := t.leg(1.91); b := t.leg(2.05); c := t.leg(1.5); x := t.parlay(p, array[a, b, c], 10);
  perform t.result(a, 'won'); perform t.result(b, 'won'); perform t.eq(settle_parlays(), 0, 'a pick still open: nothing settles'); perform t.eq(t.paid(x), 'pending 0.00', 'still pending');
  perform t.result(c, 'won'); perform t.eq(settle_parlays(), 1, 'the last pick settles it');
  perform t.eq(t.paid(x), 'won 58.73', 'all won: picks multiplied'); perform t.eq(t.bal(p), 158.73, 'paid into the balance');
  perform t.eq(settle_parlays(), 0, 'running again settles nothing'); perform t.eq(t.bal(p), 158.73, 'and pays nothing twice');

  p := t.player(); a := t.leg(2); b := t.leg(1.8); c := t.leg(3); x := t.parlay(p, array[a, b, c], 10);
  perform t.result(a, 'won'); perform t.result(b, 'void'); perform t.result(c, 'won'); perform settle_parlays();
  perform t.eq(t.paid(x), 'won 60.00', 'a pushed or refunded pick drops out of the price'); perform t.eq(t.bal(p), 160::numeric, 'pushed pick: balance');

  p := t.player(); a := t.leg(2); b := t.leg(1.8); x := t.parlay(p, array[a, b], 10);
  perform t.result(a, 'won'); perform t.result(b, 'void'); perform settle_parlays(); perform t.eq(t.paid(x), 'won 20.00', 'one pick left standing pays as a single');

  p := t.player(); a := t.leg(2); b := t.leg(1.8); x := t.parlay(p, array[a, b], 12.34);
  perform t.result(a, 'void'); perform t.result(b, 'void'); perform settle_parlays(); perform t.eq(t.paid(x), 'void 12.34', 'every pick refunded: the stake back'); perform t.eq(t.bal(p), 112.34, 'every pick refunded: balance');

  p := t.player(); a := t.leg(2); b := t.leg(1.8); c := t.leg(1.7); x := t.parlay(p, array[a, b, c], 10);
  perform t.result(a, 'lost'); perform settle_parlays(); perform t.eq(t.paid(x), 'lost 0.00', 'one lost pick ends it with others still open'); perform t.eq(t.bal(p), 100::numeric, 'lost: no payout');
  perform t.result(b, 'void'); perform t.result(c, 'won'); perform settle_parlays(); perform t.eq(t.paid(x), 'lost 0.00', 'later results change nothing');
  a := t.leg(2); b := t.leg(1.8); x := t.parlay(p, array[a, b], 10); perform t.result(a, 'void'); perform t.result(b, 'lost'); perform settle_parlays(); perform t.eq(t.paid(x), 'lost 0.00', 'refunded and lost: lost');

  -- same-game parlays: their own quoted price
  p := t.player(); g := t.game(); a := t.pick(g, 2); b := t.pick(g, 2, 'totals', 'Over', null, 220.5); x := t.parlay(p, array[a, b], 10, 3.2);
  perform t.result(a, 'won'); perform t.result(b, 'won'); perform settle_parlays(); perform t.eq(t.paid(x), 'won 32.00', 'same game: pays the quoted price, not 40'); perform t.eq(t.bal(p), 132::numeric, 'same game: balance');
  g := t.game(); a := t.pick(g, 2); b := t.pick(g, 2, 'totals', 'Over', null, 220); x := t.parlay(p, array[a, b], 10, 3.2);
  perform t.result(a, 'won'); perform t.result(b, 'void'); perform settle_parlays(); perform t.eq(t.paid(x), 'won 20.00', 'same game with a push, one pick left: its own price, without the discount');
  g := t.game(); a := t.pick(g, 2); b := t.pick(g, 2, 'totals', 'Over', null, 220); x := t.parlay(p, array[a, b], 10, 3.2);
  perform t.result(a, 'void'); perform t.result(b, 'void'); perform settle_parlays(); perform t.eq(t.paid(x), 'void 10.00', 'same game, all refunded: the whole stake');
  g := t.game(); a := t.pick(g, 2); b := t.pick(g, 2, 'totals', 'Over', null, 220.5); c := t.leg(1.5); x := t.parlay(p, array[a, b, c], 10, 4.8);
  perform t.result(a, 'won'); perform t.result(b, 'won'); perform t.result(c, 'won'); perform settle_parlays(); perform t.eq(t.paid(x), 'won 48.00', 'same-game picks plus another game');

  -- same game, some picks refunded: the quoted price scaled down, but never below the best remaining pick's own price
  -- a favourite with two props of one star that tend to hit together (1.30 x 1.90 x 1.90 = 4.69, quoted 3.07); the star never plays
  p := t.player(); g := t.game(); a := t.pick(g, 1.3); b := t.pick(g, 1.9, 'player_points', 'Over', 'Top Scorer', 26.5); c := t.pick(g, 1.9, 'player_threes', 'Over', 'Top Scorer', 3.5); x := t.parlay(p, array[a, b, c], 10, 3.07);
  perform t.result(a, 'won'); perform t.result(b, 'void'); perform t.result(c, 'void'); perform settle_parlays(); perform t.eq(t.paid(x), 'won 13.00', 'same game, one pick left: its own price, not 8.50'); perform t.eq(t.bal(p), 113::numeric, 'same game, one pick left: balance');
  -- 2 x 2 x 2 = 8, quoted 6: two left scale to 3, above either pick
  g := t.game(); a := t.pick(g, 2); b := t.pick(g, 2, 'totals', 'Over', null, 220.5); c := t.pick(g, 2, 'player_points', 'Over', 'Top Scorer', 26.5); x := t.parlay(p, array[a, b, c], 10, 6);
  perform t.result(a, 'won'); perform t.result(b, 'won'); perform t.result(c, 'void'); perform settle_parlays(); perform t.eq(t.paid(x), 'won 30.00', 'same game, two picks left: the scaled price when it is above both picks');
  -- the favourite and one prop left: 3.07 / 1.90 = 1.62, below the prop's own 1.90
  g := t.game(); a := t.pick(g, 1.3); b := t.pick(g, 1.9, 'player_points', 'Over', 'Top Scorer', 26.5); c := t.pick(g, 1.9, 'player_threes', 'Over', 'Other Scorer', 3.5); x := t.parlay(p, array[a, b, c], 10, 3.07);
  perform t.result(a, 'won'); perform t.result(b, 'won'); perform t.result(c, 'void'); perform settle_parlays(); perform t.eq(t.paid(x), 'won 19.00', 'same game, two picks left: never below the best pick''s own price, not 16.16');
  g := t.game(); a := t.pick(g, 1.3); b := t.pick(g, 1.9, 'player_points', 'Over', 'Top Scorer', 26.5); c := t.pick(g, 1.9, 'player_threes', 'Over', 'Top Scorer', 3.5); x := t.parlay(p, array[a, b, c], 10, 3.07);
  perform t.result(a, 'void'); perform t.result(b, 'void'); perform t.result(c, 'void'); perform settle_parlays(); perform t.eq(t.paid(x), 'void 10.00', 'same game, all three refunded: the whole stake');
  -- quoted below its best pick (3 x 1.2 = 3.6, quoted 2.9), so the floor would show if it applied without a refund
  g := t.game(); a := t.pick(g, 3); b := t.pick(g, 1.2, 'totals', 'Over', null, 220.5); x := t.parlay(p, array[a, b], 10, 2.9);
  perform t.result(a, 'won'); perform t.result(b, 'won'); perform settle_parlays(); perform t.eq(t.paid(x), 'won 29.00', 'same game, nothing refunded: the quoted price, even below the best pick');
  g := t.game(); a := t.pick(g, 1.3); b := t.pick(g, 1.9, 'player_points', 'Over', 'Top Scorer', 26.5); c := t.pick(g, 1.9, 'player_threes', 'Over', 'Top Scorer', 3.5); x := t.parlay(p, array[a, b, c], 10, 3.07);
  perform t.result(a, 'won'); perform t.result(b, 'void'); perform t.result(c, 'lost'); perform settle_parlays(); perform t.eq(t.paid(x), 'lost 0.00', 'same game, one refunded and one lost: lost');
  a := t.leg(1.3); b := t.leg(1.9); c := t.leg(1.9); x := t.parlay(p, array[a, b, c], 10);
  perform t.result(a, 'won'); perform t.result(b, 'won'); perform t.result(c, 'void'); perform settle_parlays(); perform t.eq(t.paid(x), 'won 24.70', 'different games with a refund: still the rest multiplied');

  -- several at once, for two players
  p := t.player(); a := t.leg(2); b := t.leg(1.5); c := t.leg(1.8); x := t.parlay(p, array[a, b], 10); y := t.parlay(p, array[a, c], 5); z := t.parlay(q, array[a, b, c], 1);
  perform t.result(a, 'won'); perform t.result(b, 'won'); perform t.result(c, 'won'); perform t.eq(settle_parlays(), 3, 'three at once');
  perform t.eq(t.bal(p), 148::numeric, 'both of one player''s wins are added'); perform t.eq(t.bal(q), 105.4, 'and the other player''s');

  -- a cashed-out parlay is over
  p := t.player(); a := t.leg(2); b := t.leg(1.5); x := t.parlay(p, array[a, b], 10, null, 'cashed', 14); perform t.result(a, 'won'); perform t.result(b, 'won'); perform settle_parlays();
  perform t.eq(t.paid(x), 'cashed 14.00', 'cashed out: never settled again'); perform t.eq(t.bal(p), 100::numeric, 'cashed out: not paid twice');

  -- a win too big for the old column type must not block the others
  p := t.player(); a := t.leg(1000); b := t.leg(1000); c := t.leg(1000); g := t.leg(1000); x := t.parlay(p, array[a, b, c, g], 10);
  perform t.result(a, 'won'); perform t.result(b, 'won'); perform t.result(c, 'won'); perform t.result(g, 'won'); perform settle_parlays(); perform t.eq(t.bal(p), 10000000000100::numeric, 'a very long parlay');
end $$;

-- place_parlay(): the price and the balance when it is placed
do $$
declare p uuid := t.player(); a bigint := t.leg(1.91); b bigint := t.leg(2.05); g bigint := t.game(); c bigint := t.pick(g, 2); d bigint := t.pick(g, 1.9, 'totals', 'Over', null, 220.5); e bigint; q bigint; r players; x bigint; ids bigint[];
begin
  r := place_parlay(p, array[a, b], 25);
  perform t.eq(r.balance, 75::numeric, 'the stake leaves the balance'); select max(id) into x from parlays;
  perform t.eq((select odds || ' ' || stake || ' ' || status from parlays where id = x), '3.9155 25.00 pending', 'two games: prices multiplied');
  perform t.eq((select string_agg(odds || ' ' || status, ', ' order by id) from parlay_legs where parlay_id = x), '1.91 pending, 2.05 pending', 'each pick keeps its own price');
  perform t.refused(format('select place_parlay(%L, array[%s, %s], 75.01)', p, a, b), 'Insufficient balance', 'a stake above the balance');
  perform t.refused(format('select place_parlay(%L, array[%s, %s], 0)', p, a, b), 'Stake must be positive', 'no stake');
  perform t.refused(format('select place_parlay(%L, array[%s, %s], -5)', p, a, b), 'Stake must be positive', 'a negative stake');
  perform t.refused(format('select place_parlay(%L, array[%s], 5)', p, a), '%at least 2 picks', 'one pick');
  perform t.refused(format('select place_parlay(%L, array[%s, %s], 5)', p, a, a), '%twice', 'the same pick twice');
  e := t.pick(t.game('-1 minute'), 2); perform t.refused(format('select place_parlay(%L, array[%s, %s], 5)', p, a, e), 'Betting closed%', 'a game that has started');
  e := t.leg(2); update outcomes set active = false where id = e; perform t.refused(format('select place_parlay(%L, array[%s, %s], 5)', p, a, e), '%no longer available%', 'a line that was pulled');
  -- same game
  perform t.refused(format('select place_parlay(%L, array[%s, %s], 5)', p, c, d), '%need a same-game price first%', 'same game without a quote');
  insert into sgp_quotes (player_id, match_id, outcome_ids, prices, price, p_joint, lift, expires_at) values (p, g, array[c, d], array[2, 1.9], 3.1, 0.3, 1.2, now() + interval '2 minutes') returning id into q;
  perform place_parlay(p, array[c, d], 5, array[q]); perform t.eq((select odds from parlays order by id desc limit 1), 3.1, 'same game: the quoted price');
  perform place_parlay(p, array[d, c, a], 5, array[q]); perform t.eq((select odds from parlays order by id desc limit 1), 5.921, 'the quote times a pick from another game');
  perform t.refused(format('select place_parlay(%L, array[%s, %s], 5, array[%s])', t.player(), c, d, q), '%need a same-game price first%', 'somebody else''s quote');
  update sgp_quotes set price = 5 where id = q; perform place_parlay(p, array[c, d], 5, array[q]); perform t.eq((select odds from parlays order by id desc limit 1), 3.8, 'never more than the picks multiplied');
  update outcomes set price = 1.95 where id = d; perform t.refused(format('select place_parlay(%L, array[%s, %s], 5, array[%s])', p, c, d, q), 'Odds changed%', 'a price that moved since the quote');
  update outcomes set price = 1.9 where id = d; update sgp_quotes set expires_at = now() - interval '1 second' where id = q; perform t.refused(format('select place_parlay(%L, array[%s, %s], 5, array[%s])', p, c, d, q), '%expired%', 'a quote older than 2 minutes');
  perform t.eq(t.bal(p), 60::numeric, 'refused parlays cost nothing');
  select array_agg(t.leg(1.1)) into ids from generate_series(1, 15); perform place_parlay(p, ids, 1); perform t.eq((select count(*)::int from parlay_legs where parlay_id = (select max(id) from parlays)), 15, 'no limit on the number of picks');
end $$;

-- pick_groups(): picks that share a group can't be in one same-game parlay
do $$
declare ov record;
begin
  for ov in select * from (values ('spreads', null, 'alternate_spreads', null, true), ('h2h', null, 'spreads', null, true), ('totals', null, 'alternate_totals', null, true), ('player_points', 'A', 'player_points_alternate', 'A', true),
      ('player_anytime_td', 'A', 'player_1st_td', 'A', true), ('player_points', 'A', 'player_points_rebounds_assists', 'A', true), ('player_rush_yds', 'A', 'player_rush_reception_yds', 'A', true), ('player_goals', 'A', 'player_goal_scorer_anytime', 'A', true),
      ('spreads', null, 'totals', null, false), ('player_points', 'A', 'player_points', 'B', false), ('player_points', 'A', 'player_assists', 'A', false), ('h2h', null, 'h2h_h1', null, false), ('h2h_p1', null, 'h2h_p2', null, false), ('team_totals', 'A', 'team_totals', 'B', false)) v(a, ap, b, bp, want) loop
    perform t.eq(pick_groups(ov.a, ov.ap) && pick_groups(ov.b, ov.bp), ov.want, format('%s %s and %s %s overlap', ov.a, ov.ap, ov.b, ov.bp));
  end loop;
end $$;
