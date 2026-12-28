-- golf.sql against the real schema: a tournament and a TGL match, bets, parlays, notifications, bots, duels and the leaderboard's access rules
create temp table log (id serial, ok boolean, what text, got text, want text);
create function pg_temp.eq(got anyelement, want anyelement, what text) returns void language sql as $$ insert into log (ok, what, got, want) values (got is not distinct from want, what, got::text, want::text) $$;
do $$
declare p uuid := gen_random_uuid(); m bigint; g bigint; n bigint; w bigint; t10 bigint; w2 bigint; th bigint; nb bigint; e text; b0 numeric; d duels;
begin
  insert into players (id, name, balance, starting_balance) values (p, 'Tester', 100, 100);
  insert into matches (sport, league, home, away, odds_home, odds_away, source, external_id, sport_key, commence_time, info) values
    ('Golf', 'PGA Tour', 'The RSM Classic', 'PGA Tour', 1.01, 1.01, 'odds_api', 'golf:pga/1', 'golf', now() + interval '15 minutes', '{"kind":"field","tour":"pga"}') returning id into m;
  insert into matches (sport, league, home, away, odds_home, odds_away, source, external_id, sport_key, commence_time, info) values
    ('Golf', 'TGL', 'Atlanta Drive GC', 'The Bay Golf Club', 1.9, 2, 'odds_api', 'KXTGLMATCH-1', 'golf', now() + interval '15 minutes', '{"kind":"tgl"}') returning id into g;
  insert into matches (sport, league, home, away, odds_home, odds_away, source, external_id, sport_key, commence_time) values ('Basketball', 'NBA', 'Boston Celtics', 'Miami Heat', 1.9, 2, 'odds_api', 'nba1', 'basketball_nba', now() + interval '15 minutes') returning id into n;
  insert into outcomes (match_id, market_key, label, player, price, book, sel_key) values (m, 'golf_winner', 'to win', 'Marco Penge', 55.556, 'Kalshi', 'a') returning id into w;
  insert into outcomes (match_id, market_key, label, player, price, book, sel_key) values (m, 'golf_top10', 'top 10', 'Marco Penge', 5, 'Kalshi', 'b') returning id into t10;
  insert into outcomes (match_id, market_key, label, player, price, book, sel_key) values (m, 'golf_top10', 'top 10', 'Kevin Yu', 7.143, 'Kalshi', 'c') returning id into w2;
  insert into outcomes (match_id, market_key, label, price, book, sel_key) values (g, 'h2h', 'Atlanta Drive GC', 1.9, 'Kalshi', 'd') returning id into th;
  insert into outcomes (match_id, market_key, label, price, book, sel_key) values (g, 'h2h', 'The Bay Golf Club', 2, 'Kalshi', 'e');
  insert into outcomes (match_id, market_key, label, price, book, sel_key) values (n, 'h2h', 'Boston Celtics', 1.9, 'Kalshi', 'f') returning id into nb;
  insert into outcomes (match_id, market_key, label, price, book, sel_key) values (n, 'h2h', 'Miami Heat', 2, 'Kalshi', 'g');

  perform place_outcome_bet(p, w, 10); perform place_outcome_bet(p, t10, 10); perform place_outcome_bet(p, w2, 10); perform place_outcome_bet(p, th, 10);
  perform pg_temp.eq((select balance from players where id = p), 60::numeric, 'four bets placed');
  perform pg_temp.eq((select string_agg(pick_text(sel_player, sel_label, sel_point, market_key), ' | ' order by id) from bets where player_id = p), 'Marco Penge to win | Marco Penge top 10 | Kevin Yu top 10 | Atlanta Drive GC', 'picks read as sentences');
  begin perform place_parlay(p, array[w, t10], 5); exception when others then e := sqlerrm; end;
  perform pg_temp.eq(coalesce(e, '') like 'Picks from the same game need%', true, 'two picks from one tournament can''t share a parlay');
  perform place_parlay(p, array[w, th], 5); perform pg_temp.eq((select odds from parlays where player_id = p), round(55.556 * 1.9, 4), 'a tournament and a match can');

  -- notifications
  insert into push_subs (player_id, endpoint, p256dh, auth) values (p, 'https://push.test/1', 'k', 'a');
  perform pg_temp.eq((select string_agg(title || ' / ' || body, ' | ' order by title) from priv.due_base()),
    'Atlanta Drive GC v The Bay Golf Club starts in 15 min / You have 2 open bets on this game. | The RSM Classic starts in 15 min / You have 4 open bets on this tournament.', 'no "@" for golf');

  -- bots and duels leave golf alone
  insert into players (id, name, balance) values ('00000000-0000-0000-0000-0000000000b1', 'Favourites Bot', 100);
  insert into priv.bots (key, player_id, name, rule, sort) values ('fav', '00000000-0000-0000-0000-0000000000b1', 'Favourites Bot', 'Bets on favourites', 1);
  perform priv.bots_bet();
  perform pg_temp.eq((select string_agg(distinct m2.sport_key, ',') from bets b join matches m2 on m2.id = b.match_id where b.player_id = '00000000-0000-0000-0000-0000000000b1'), 'basketball_nba', 'the favourites bot bets on the NBA game and not on golf');
  d.starts_at := now(); d.created_at := now(); d.ends_at := now() + interval '7 days'; d.kind := 'week';
  perform pg_temp.eq((select string_agg(sport_key, ',') from priv.duel_games(d)), 'basketball_nba', 'no golf in duels');

  -- results: a win, a miss, a golfer who withdrew before teeing off
  b0 := (select balance from players where id = p);
  perform set_outcome_results(jsonb_build_array(jsonb_build_object('id', w, 'result', 'lost'), jsonb_build_object('id', t10, 'result', 'won'), jsonb_build_object('id', w2, 'result', 'void')));
  perform apply_outcome_results(m);
  perform pg_temp.eq((select balance from players where id = p) - b0, 60::numeric, '10 at 5.00 returns 50, the withdrawn golfer''s 10 comes back');
  perform pg_temp.eq((select status from parlays where player_id = p), 'lost', 'the parlay with the losing winner pick is lost');

  -- a one cent share has odds of 100: both odds columns hold it
  insert into golf_board (match_id, rows) values (m, '[["Marco Penge","1","-16","F","-5","",null]]');
end $$;
-- anyone can read the leaderboard, only the functions write it
grant all on log to anon; grant usage on sequence log_id_seq to anon;
set role anon;
select pg_temp.eq((select count(*) from golf_board), 1::bigint, 'the app can read the leaderboard');
do $$ declare e text; begin begin insert into golf_board (match_id) values (1); exception when others then e := sqlerrm; end; perform pg_temp.eq(coalesce(e, '') like 'permission denied%', true, 'the app can''t write it'); end $$;
reset role;
select pg_temp.eq((select string_agg(jobname || ' ' || substring(command from 'https://[^'']+') || ' ' || substring(command from 'body := ''([^'']*)'''), ' | ' order by jobname) from cron.job where jobname like '%golf%'),
  'golf-feed https://db.test/functions/v1/golf {"action":"feed"} | golf-live https://db.test/functions/v1/golf {"action":"live"} | golf-sync https://db.test/functions/v1/golf {"action":"sync"} | kalshi-futures-warm-golf https://db.test/functions/v1/sync-kalshi-futures {"action":"warm","sport":"golf"} | sync-kalshi-futures-golf https://db.test/functions/v1/sync-kalshi-futures {"sport":"golf"}', 'five jobs, each once, at the project''s own address');
select pg_temp.eq((select count(*) from cron.job where jobname like '%golf%' and command like '%Bearer test-key%'), 5::bigint, 'with the key copied');
select 'FAIL ' || what || ': ' || coalesce(got, 'null') || ' want ' || coalesce(want, 'null') from log where not ok order by id;
select count(*) filter (where ok) || ' passed ' || count(*) filter (where not ok) || ' failed' from log;
do $$ begin if exists (select 1 from log where not ok) or not exists (select 1 from log) then raise exception 'golf database tests failed'; end if; end $$;
