-- What tennis.sql changes, on the live schema. Run by tennis.sh.
create schema t; create table t.log (id serial, what text, got text, want text);
create function t.eq(w text, a anyelement, b anyelement) returns void language sql as $$ insert into t.log (what, got, want) values (w, a::text, b::text) $$;
create function t.says(q text) returns text language plpgsql as $$ begin execute q; return 'done'; exception when others then return sqlerrm; end $$;

insert into players (id, name, balance, starting_balance) values ('00000000-0000-0000-0000-000000000001', 'a', 100, 100);
insert into matches (id, sport, league, home, away, odds_home, odds_away, source, external_id, sport_key, commence_time, info) overriding system value values
  (1, 'Tennis', 'US Open', 'Jakub Mensik', 'Learner Tien', 1.8, 2.1, 'odds_api', 'KXATPMATCH-1', 'tennis', now() + interval '15 minutes', '{"tour":"ATP"}'),
  (2, 'Tennis', 'M25 Bali', 'Yuto Oki', 'Shaheed Alam', 1.8, 2.1, 'odds_api', 'KXITFMATCH-1', 'tennis', now() + interval '1 day', '{"tour":"ITF"}'),
  (3, 'Basketball', 'NBA', 'Boston Celtics', 'New York Knicks', 1.8, 2.1, 'odds_api', 'nba1', 'basketball_nba', now() + interval '15 minutes', null);
insert into outcomes (id, match_id, market_key, label, price, book, sel_key) overriding system value values
  (1, 1, 'h2h', 'Jakub Mensik', 1.8, 'Kalshi', 'a'), (2, 1, 'h2h', 'Learner Tien', 2.1, 'Kalshi', 'b'), (3, 1, 'game_spreads', 'Learner Tien', 1.9, 'Kalshi', 'c'), (4, 1, 'set_score', 'Learner Tien 3–2', 6, 'Kalshi', 'd'), (5, 3, 'h2h', 'Boston Celtics', 1.8, 'Kalshi', 'e');
update outcomes set point = 3.5 where id = 3;

-- a price move on a tour match is a mover, one on an ITF match isn't
delete from line_history;
insert into line_history (match_id, market_key, label, price, at) values (1, 'h2h', 'Learner Tien', 2.1, now() - interval '20 hours'), (1, 'h2h', 'Learner Tien', 1.7, now() - interval '1 hour'),
  (2, 'h2h', 'Yuto Oki', 2.1, now() - interval '20 hours'), (2, 'h2h', 'Yuto Oki', 1.3, now() - interval '1 hour'), (3, 'h2h', 'Boston Celtics', 2.1, now() - interval '20 hours'), (3, 'h2h', 'Boston Celtics', 1.7, now() - interval '1 hour');
select t.eq('movers: the tour, not the ITF', (select string_agg(match_id::text, ',' order by match_id) from get_movers()), '1,3');

-- reminders name both players; other sports keep theirs
insert into push_subs (player_id, endpoint, p256dh, auth, kickoff, settled, lines) values ('00000000-0000-0000-0000-000000000001', 'e', 'p', 'a', true, true, false);
insert into bets (id, player_id, match_id, outcome_id, market_key, sel_label, sel_point, stake, odds) overriding system value values (1, '00000000-0000-0000-0000-000000000001', 1, 3, 'game_spreads', 'Learner Tien', 3.5, 5, 1.9), (2, '00000000-0000-0000-0000-000000000001', 3, 5, 'h2h', 'Boston Celtics', null, 5, 1.8);
select t.eq('reminders', (select string_agg(regexp_replace(title, '\d+', 'N'), ' | ' order by title) from priv.due_base()), 'Jakub Mensik v Learner Tien starts in N min | Knicks @ Celtics starts in N min');
select t.eq('a handicap in words', pick_text(null, 'Learner Tien', 3.5, 'game_spreads'), 'Learner Tien +3.5');
select t.eq('a set score in words', pick_text(null, 'Learner Tien 3–2', null, 'set_score'), 'Learner Tien 3–2');

-- duels and bots leave tennis alone
select t.eq('duels', (select string_agg(id::text, ',') from priv.duel_games(jsonb_populate_record(null::duels, jsonb_build_object('kind', 'day', 'starts_at', now() - interval '1 hour', 'ends_at', now() + interval '1 day', 'created_at', now() - interval '1 hour')))), '3');
select priv.bots_bet();
select t.eq('bots', (select count(*) from bets where match_id in (1, 2) and player_id <> '00000000-0000-0000-0000-000000000001'), 0::bigint);

-- a parlay holds one pick a match
select t.eq('one pick a match in a parlay', t.says($q$select place_parlay('00000000-0000-0000-0000-000000000001', array[2, 3]::bigint[], 5)$q$) <> 'done', true);
select t.eq('a tennis pick with another match', t.says($q$select place_parlay('00000000-0000-0000-0000-000000000001', array[2, 5]::bigint[], 5)$q$), 'done');

-- settled from the function's results, and paid
select set_outcome_results('[{"id":3,"result":"won"}]'); select apply_outcome_results(1);
select t.eq('paid', (select status || ' ' || payout from bets where id = 1), 'won 9.50');

select t.eq('jobs', (select string_agg(jobname, ',' order by jobname) from cron.job where command like '%tennis%'), 'kalshi-futures-warm-tennis,live-tennis,sync-kalshi-futures-tennis,tennis-extras,tennis-feed,tennis-sync');
select t.eq('the job calls this project with its own key', (select substring(command from 'http://localhost.invalid/functions/v1/tennis') || ' ' || substring(command from 'Bearer LOCAL-STUB') from cron.job where jobname = 'tennis-sync'), 'http://localhost.invalid/functions/v1/tennis Bearer LOCAL-STUB');
select t.eq('settings', (select string_agg(key || '=' || value, ',' order by key) from app_config where key like 'tennis%'), 'tennis_daily_credits=60,tennis_max_challenger=40,tennis_max_itf=20');
