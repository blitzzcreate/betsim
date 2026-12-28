-- refund_dnp(): a player who never played. Cashed-out bets on him are topped up to the stake; open bets are left to the grader.
do $$
declare p uuid := t.player(); q uuid := t.player(); a bigint := t.leg(1.9); b bigint := t.leg(1.8); c bigint := t.leg(1.8); low bigint; high bigint; open_ bigint; other bigint; both_ bigint; mixed bigint; later bigint;
begin
  low := t.bet(p, a, 10, 'cashed', 6.5); high := t.bet(p, a, 10, 'cashed', 12); open_ := t.bet(p, a, 10); other := t.bet(p, b, 10, 'cashed', 4); perform t.bet(q, a, 20, 'cashed', 5);
  perform t.eq(refund_dnp(array[a]), 2, 'two bets topped up');
  perform t.eq((select status || ' ' || payout from bets where id = low), 'void 10.00', 'cashed for less than the stake: a full refund');
  perform t.eq((select status || ' ' || payout from bets where id = high), 'cashed 12.00', 'cashed for more than the stake: kept');
  perform t.eq((select status || ' ' || payout from bets where id = open_), 'pending 0.00', 'an open bet is refunded by the grader, not here');
  perform t.eq((select status || ' ' || payout from bets where id = other), 'cashed 4.00', 'another player''s bet is untouched');
  perform t.eq(t.bal(p), 103.5, 'only the difference is paid'); perform t.eq(t.bal(q), 115::numeric, 'each player gets their own');
  perform t.eq(refund_dnp(array[a]), 0, 'running again does nothing'); perform t.eq(t.bal(p), 103.5, 'and pays nothing twice');

  p := t.player(); both_ := t.parlay(p, array[b, c], 10, null, 'cashed', 7); mixed := t.parlay(p, array[a, b], 10, null, 'cashed', 7);
  perform refund_dnp(array[b]); perform t.eq(t.paid(both_), 'cashed 7.00', 'a cashed parlay with a pick that did count keeps its cash out');
  perform t.result(b, 'void'); perform refund_dnp(array[c]); perform t.eq(t.paid(both_), 'void 10.00', 'a cashed parlay whose picks were all refunded gets its stake back'); perform t.eq(t.paid(mixed), 'cashed 7.00', 'the other one doesn''t');
  perform t.eq(t.bal(p), 103::numeric, 'parlay top-up');
end $$;

-- a bet and a parlay of one player topped up in the same call both reach the balance
do $$
declare p uuid := t.player(); a bigint := t.leg(1.9); b bigint := t.leg(1.8);
begin
  perform t.bet(p, a, 10, 'cashed', 6); perform t.parlay(p, array[a, b], 10, null, 'cashed', 6); perform t.eq(refund_dnp(array[a, b]), 2, 'a bet and a parlay'); perform t.eq(t.bal(p), 108::numeric, '4 back on each, though the amounts are the same');
end $$;

-- saving results: once saved a result stays, and live picks are only graded by Kalshi's result
do $$
declare g bigint := t.game('-3 hours'); a bigint := t.pick(g, 2); l bigint := t.pick(g, 2, 'live'); r text;
begin
  perform t.eq(set_outcome_results(jsonb_build_array(jsonb_build_object('id', a, 'result', 'won'), jsonb_build_object('id', l, 'result', 'won'))), 1, 'the box-score grader skips live picks');
  perform t.eq(set_outcome_results(jsonb_build_array(jsonb_build_object('id', a, 'result', 'lost'))), 0, 'a saved result is not changed');
  perform t.eq(set_live_results(jsonb_build_array(jsonb_build_object('id', a, 'result', 'lost'), jsonb_build_object('id', l, 'result', 'maybe'))), 0, 'live results: only live picks, only won, lost or void');
  perform t.eq(set_live_results(jsonb_build_array(jsonb_build_object('id', l, 'result', 'void'))), 1, 'a market Kalshi cancelled');
  perform t.eq((select string_agg(result, ' ' order by id) from outcomes where match_id = g), 'won void', 'what is saved');
end $$;

-- a cash out is a tie in the record; a refund isn't in it at all
do $$
declare p uuid := t.player(); a bigint := t.leg(2); b bigint := t.leg(2);
begin
  perform t.bet(p, a, 10, 'won', 20); perform t.bet(p, a, 10, 'lost', 0); perform t.bet(p, a, 10, 'cashed', 14); perform t.bet(p, a, 10, 'cashed', 3); perform t.bet(p, a, 10, 'void', 10); perform t.bet(p, a, 10); perform t.parlay(p, array[a, b], 10, null, 'cashed', 50); perform t.parlay(p, array[a, b], 10, null, 'won', 40);
  perform t.eq((select string_agg(status || ' ' || n, ', ' order by status) from (select status, count(*) n from priv.results() where player_id = p group by 1) z), 'lost 1, tie 3, won 2', 'record: won, lost, tied');
  perform t.eq((select sum(payout - stake) from priv.results() where player_id = p), 67::numeric, 'profit still counts cash outs');
end $$;

-- no bets on a player listed as out
do $$
declare p uuid := t.player(); g bigint := t.game(); a bigint := t.pick(g, 1.9, 'player_points', 'Over', 'Nikola Jokić', 26.5); b bigint := t.leg(1.8);
begin
  insert into player_status (sport_key, team, name_key, name, status) values ('basketball_nba', 'Home Team', 'nikolajokic', 'Nikola Jokic', 'out');
  perform t.refused(format('select t.bet(%L, %s, 5)', p, a), '%listed as out%', 'a single on him'); perform t.refused(format('select place_parlay(%L, array[%s, %s], 5)', p, a, b), '%listed as out%', 'a parlay with him'); perform t.eq(t.bal(p), 100::numeric, 'nothing was charged');
  update player_status set status = 'doubtful'; perform place_parlay(p, array[a, b], 5); perform t.eq(t.bal(p), 95::numeric, 'doubtful: allowed'); delete from player_status;
end $$;
