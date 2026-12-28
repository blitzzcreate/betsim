-- Strategy Lab: replaying a rule over settled games. Every game here is a day apart, oldest first, with prices written by the hour.
create function t.old(days numeric, hs int, aws int, home text default 'Home Team', away text default 'Away Team', sport text default 'basketball_nba') returns bigint language sql as $$
  insert into public.matches (home, away, sport_key, external_id, commence_time, status, result, home_score, away_score)
    values (home, away, sport, gen_random_uuid()::text, date_trunc('day', now()) - make_interval(secs => days * 86400), 'settled', case when hs > aws then 'home' when hs < aws then 'away' else 'draw' end, hs, aws) returning id $$;
-- both sides of one market, this many hours before the start
create function t.line(m bigint, key text, hrs numeric, pt numeric, home_price numeric, away_price numeric) returns void language sql as $$
  insert into public.line_history (match_id, market_key, label, point, price, at)
    select m, key, x.label, x.pt, x.price, g.commence_time - make_interval(secs => hrs * 3600) from public.matches g
      cross join lateral (values (case key when 'totals' then 'Over' else g.home end, pt, home_price), (case key when 'totals' then 'Under' else g.away end, case key when 'spreads' then -pt else pt end, away_price)) x(label, pt, price)
     where g.id = m $$;
create function t.lab(p uuid, rule jsonb) returns jsonb language sql as $$ select public.run_strategy(p, rule)::jsonb $$;
create function t.rec(r jsonb) returns text language sql as $$ select format('%s of %s, %s-%s-%s, %s skipped', r->>'n', r->>'games', r->>'w', r->>'l', r->>'p', r->>'skipped') $$;

do $$
declare p uuid := t.player(200); q uuid := t.player(); r jsonb; a bigint; b bigint; c bigint; d bigint; e bigint; f bigint; dogs jsonb := '{"sport":"basketball_nba","market":"spreads","role":"dog","venue":"home","hours":3}'; s1 bigint; s2 bigint; i int; m bigint;
begin
  -- a: home +4.5 at 3 hours, +6 at the close, loses by 5: a loss at the price it took
  a := t.old(10, 100, 105); perform t.line(a, 'spreads', 30, 3, 1.80, 2.00); perform t.line(a, 'spreads', 5, 4.5, 1.91, 1.95); perform t.line(a, 'spreads', 1, 6, 1.95, 1.90);
  -- b: home +3, loses by 3: a push
  b := t.old(9, 97, 100); perform t.line(b, 'spreads', 6, 3, 1.90, 1.92);
  -- c: home +7, wins outright
  c := t.old(8, 110, 100); perform t.line(c, 'spreads', 20, 7, 2.05, 1.80);
  -- d: home favourite, so an underdog rule leaves it alone
  d := t.old(7, 120, 100); perform t.line(d, 'spreads', 20, -5, 1.90, 1.90);
  -- e: first price only 2 hours before the start: nothing to bet at 3 hours
  e := t.old(6, 90, 100); perform t.line(e, 'spreads', 2, 4, 1.90, 1.90);
  -- f: a price after the start is never used
  f := t.old(5, 90, 100); perform t.line(f, 'spreads', -1, 4, 1.90, 1.90);

  r := t.lab(p, dogs);
  perform t.eq(t.rec(r), '3 of 6, 1-1-1, 2 skipped', 'home underdogs: a loss, a push and a win; no price means skipped');
  perform t.eq(r->'bets'->0->>4 || ' ' || (r->'bets'->0->>5), '1.91 4.5', 'the price and line standing 3 hours before, not the open or the close');
  perform t.eq(r->'bets'->0->>8 || ' ' || (r->'bets'->0->>9), '1.95 6', 'the close is the last one before the start');
  perform t.eq((select jsonb_agg(x->1) from jsonb_array_elements(r->'bets') x), '[-2, 0, 2.10]'::jsonb, 'profit: the stake, nothing for a push, $2 at 2.05');
  perform t.eq((r->>'staked')::numeric, 6::numeric, 'staked'); perform t.eq((r->>'profit')::numeric, 0.10, 'profit');
  perform t.eq((r->'bets'->0->>6)::numeric, round((1/1.91)/(1/1.91+1/1.95), 4), 'the chance the prices imply, margin removed');
  perform t.eq((r->'bets'->0->>7)::numeric, round((2*0.95-2)/2, 4), 'a coin flip on the same game: half on each side');
  perform t.eq((r->'bets'->1->>7)::numeric, 0::numeric, 'and nothing on a push');
  perform t.eq(r->'spark', '[0, -2, -2, 0.10]'::jsonb, 'trend line');

  r := t.lab(p, dogs || '{"hours":0}'); perform t.eq(t.rec(r), '4 of 6, 2-1-1, 1 skipped', 'at the close: +6 covers a 5 point loss, and the late price counts');
  perform t.eq(r->'bets'->0->8, 'null'::jsonb, 'no close to compare a bet at the close with');
  perform t.eq(t.rec(t.lab(p, dogs || '{"line":[4,null]}')), '2 of 6, 1-1-0, 2 skipped', 'spread of 4 or more');
  perform t.eq(t.rec(t.lab(p, dogs || '{"line":[null,4]}')), '1 of 6, 0-0-1, 2 skipped', 'spread of 4 or less');
  perform t.eq(t.rec(t.lab(p, dogs || '{"price":[2,null]}')), '1 of 6, 1-0-0, 2 skipped', 'price of 2.00 or more');
  perform t.eq(t.rec(t.lab(p, '{"sport":"basketball_nba","market":"spreads","role":"fav"}')), '4 of 6, 2-1-1, 2 skipped', 'favourites, home or away');
  perform t.eq(t.rec(t.lab(p, '{"sport":"icehockey_nhl","market":"spreads","role":"fav"}')), '0 of 0, 0-0-0, 0 skipped', 'a sport with no games');
  perform t.eq(t.rec(t.lab(p, dogs || jsonb_build_object('from', (select (commence_time at time zone 'America/New_York')::date from matches where id = c)))), '1 of 4, 1-0-0, 2 skipped', 'from a date');
  perform t.eq(t.rec(t.lab(p, dogs || jsonb_build_object('to', (select (commence_time at time zone 'America/New_York')::date from matches where id = a)))), '1 of 1, 0-1-0, 0 skipped', 'to a date');

  -- the opening line is the one standing 4 hours after the first price (+3), and by 3 hours before it was +4.5: against the home side
  perform t.eq(t.rec(t.lab(p, dogs || '{"move":{"dir":"against","by":1}}')), '1 of 6, 0-1-0, 2 skipped', 'line moved a point against the side');
  perform t.eq(t.rec(t.lab(p, dogs || '{"move":{"dir":"against","by":2}}')), '0 of 6, 0-0-0, 2 skipped', 'but not two');
  perform t.eq(t.rec(t.lab(p, '{"sport":"basketball_nba","market":"spreads","venue":"away","move":{"dir":"for","by":1}}')), '1 of 6, 1-0-0, 2 skipped', 'towards the other side');

  -- one team, whichever side of the game it is on; the team it plays; both; and a total in its games
  m := t.old(9.5, 100, 90, 'Sonics', 'Home Team'); perform t.line(m, 'spreads', 20, -4, 1.9, 1.9);
  perform t.eq(t.rec(t.lab(p, '{"sport":"basketball_nba","market":"spreads","team":"Home Team"}')), '5 of 7, 2-2-1, 2 skipped', 'a team, home and away');
  perform t.eq(t.rec(t.lab(p, '{"sport":"basketball_nba","market":"spreads","team":"Home Team","venue":"away"}')), '1 of 7, 0-1-0, 2 skipped', 'a team away');
  perform t.eq(t.rec(t.lab(p, '{"sport":"basketball_nba","market":"spreads","opp":"Home Team"}')), '5 of 7, 2-2-1, 2 skipped', 'against a team');
  perform t.eq(t.rec(t.lab(p, '{"sport":"basketball_nba","market":"spreads","team":"Sonics","opp":"Home Team"}')), '1 of 7, 1-0-0, 2 skipped', 'one team against another');
  perform t.eq(t.rec(t.lab(p, '{"sport":"basketball_nba","market":"spreads","team":"Nobody"}')), '0 of 7, 0-0-0, 2 skipped', 'a team with no games');
  perform t.line(m, 'totals', 6, 185, 1.9, 1.9);
  perform t.eq((select string_agg(t.lab(p, '{"sport":"basketball_nba","market":"totals","pick":"over"}'::jsonb || x)->>'n', ' ' order by o) from (values (1, '{"team":"Sonics"}'::jsonb), (2, '{"team":"Home Team"}'), (3, '{"opp":"Sonics"}'), (4, '{"team":"Home Team","opp":"Sonics"}'), (5, '{"team":"Away Team","opp":"Sonics"}')) v(o, x)), '1 1 1 1 0', 'totals in a team''s games');
  delete from line_history where match_id = m; delete from matches where id = m;

  -- a % of the bankroll follows the results: 10% of 200, then 180, 180
  r := t.lab(p, dogs || '{"stake":{"kind":"pct","amount":10}}'); perform t.eq((select jsonb_agg(x->2) from jsonb_array_elements(r->'bets') x), '[20.00, 18.00, 18.00]'::jsonb, 'stakes at 10% of the bankroll');
  perform t.eq((r->>'profit')::numeric, -1.10, 'and the profit');

  -- days off: the same team 10, 9, 8 days ago is no days off each time; the first game on record has no answer
  perform t.eq(t.rec(t.lab(p, dogs || '{"rest":[0,0]}')), '2 of 6, 1-0-1, 2 skipped', 'back to back');
  perform t.eq(t.rec(t.lab(p, dogs || '{"rest":[1,null]}')), '0 of 6, 0-0-0, 2 skipped', 'a day off or more');

  -- the crowd is only known at the close, and only in games with enough players
  insert into priv.crowd (match_id, players, pct, crowd_label, crowd_point, crowd_price, at) values (c, 6, 83, 'Away Team', -7, 1.8, now() - interval '20 days');
  insert into priv.crowd (match_id, players, pct, skipped, at) values (b, 2, 50, true, now() - interval '20 days');
  perform t.eq(t.rec(t.lab(p, '{"sport":"basketball_nba","market":"spreads","crowd":"fade","hours":0}')), '1 of 6, 1-0-0, 1 skipped', 'fading the crowd');
  perform t.eq(t.rec(t.lab(p, '{"sport":"basketball_nba","market":"spreads","crowd":"with","hours":0}')), '1 of 6, 0-1-0, 1 skipped', 'following it');

  -- totals, and the two sides not lining up
  perform t.line(a, 'totals', 6, 205, 1.9, 1.9); perform t.line(b, 'totals', 6, 196.5, 1.9, 1.95); perform t.line(c, 'totals', 30, 215, 1.9, 1.9); perform t.line(c, 'totals', 5, 212.5, 1.9, 1.9);
  insert into line_history (match_id, market_key, label, point, price, at) select d, 'totals', x.l, x.p, 1.9, now() - interval '20 days' from (values ('Over', 210), ('Under', 211)) x(l, p);
  perform t.eq(t.rec(t.lab(p, '{"sport":"basketball_nba","market":"totals","pick":"over"}')), '3 of 6, 1-1-1, 3 skipped', 'overs; two different totals can''t be compared, so skipped');
  perform t.eq(t.rec(t.lab(p, '{"sport":"basketball_nba","market":"totals","pick":"under","move":{"dir":"down","by":2}}')), '1 of 6, 1-0-0, 3 skipped', 'unders after the total dropped');

  -- winner bets: a tie is a refund, unless the draw had a price of its own; no result means it isn't counted
  a := t.old(4, 20, 20, 'Lions', 'Bears', 'americanfootball_nfl'); perform t.line(a, 'h2h', 5, null, 1.5, 2.6);
  b := t.old(3, 3, 3, 'Kent', 'Essex', 'cricket'); perform t.line(b, 'h2h', 5, null, 1.7, 3); insert into line_history (match_id, market_key, label, price, at) values (b, 'h2h', 'Draw', 5, now() - interval '9 days');
  c := t.old(2, 1, 0, 'Surrey', 'Essex', 'cricket'); perform t.line(c, 'h2h', 5, null, 3, 1.4); update matches set home_score = null, away_score = null where id = c;
  d := t.old(1, 1, 0, 'Surrey', 'Kent', 'cricket'); perform t.line(d, 'h2h', 5, null, 2, 2); -- no favourite when both cost the same
  perform t.eq(t.rec(t.lab(p, '{"sport":"americanfootball_nfl","market":"h2h","role":"fav"}')), '1 of 1, 0-0-1, 0 skipped', 'a tie is a refund');
  perform t.eq(t.rec(t.lab(p, '{"sport":"cricket","market":"h2h","role":"dog"}')), '2 of 3, 1-1-0, 0 skipped', 'a priced draw loses; a result needs no score');
  perform t.eq(t.rec(t.lab(p, '{"sport":"all","market":"h2h","role":"fav"}')), '3 of 10, 0-2-1, 6 skipped', 'every sport at once');
  -- soccer is graded on 90 minutes
  a := t.old(2, 3, 2, 'Leeds', 'Hull', 'soccer'); update matches set info = '{"reg":{"h":2,"a":2}}' where id = a; perform t.line(a, 'spreads', 5, 0.5, 1.7, 2.2); perform t.line(a, 'totals', 5, 4.5, 2.2, 1.7);
  perform t.eq(t.rec(t.lab(p, '{"sport":"soccer","market":"totals","pick":"over"}')), '1 of 1, 0-1-0, 0 skipped', 'extra time doesn''t count');

  -- saving
  s1 := save_strategy(p, '  Home   dogs ', dogs); s2 := save_strategy(p, 'Unders', '{"sport":"basketball_nba","market":"totals","pick":"under"}');
  perform t.eq((select name || ' ' || (summary->>'n') from strategies where id = s1), 'Home dogs 3', 'saved with its record');
  perform t.eq((select string_agg(x->>'name', ', ') from jsonb_array_elements(get_strategies(p)::jsonb) x), 'Unders, Home dogs', 'the player''s own, newest first'); perform t.eq(get_strategies(q)::text, '[]', 'nobody else''s');
  update strategies set summary = null where id = s1; perform run_strategy(p, null, s1); perform t.eq((select summary->>'w' from strategies where id = s1), '1', 'running a saved one updates its record');
  perform save_strategy(p, 'Renamed', null, s1); perform t.eq((select name || ' ' || (rule->>'role') from strategies where id = s1), 'Renamed dog', 'a new name keeps the rule');
  perform t.refused(format('select run_strategy(%L, null, %s)', q, s1), '%strategy is gone%', 'running somebody else''s'); perform t.refused(format('select save_strategy(%L, ''x'', null, %s)', q, s1), '%strategy is gone%', 'changing somebody else''s');
  perform delete_strategy(q, s1); perform t.eq((select count(*) from strategies where id = s1), 1::bigint, 'nor deleting it'); perform delete_strategy(p, s1); perform t.eq((select count(*) from strategies where player_id = p), 1::bigint, 'deleting your own');
  for i in 1..29 loop perform save_strategy(p, 'n' || i, dogs); end loop; perform t.refused(format('select save_strategy(%L, ''one more'', %L)', p, dogs), '%30 strategies%', 'the 31st');
  perform t.refused(format('select save_strategy(%L, ''  '', %L)', q, dogs), '%name%', 'no name'); perform t.refused(format('select run_strategy(%L, %L)', gen_random_uuid(), dogs), '%Player not found%', 'no such player');
  perform t.eq((select sum(starting_balance - balance) from players where id in (p, q)), 0::numeric, 'no balance is ever touched');
end $$;

-- rules that aren't valid
do $$
declare v record; base jsonb := '{"sport":"basketball_nba","market":"spreads","role":"dog"}';
begin
  for v in select * from (values ('{"sport":null}'::jsonb, '%Pick a sport%'), ('{"sport":"nba'' or 1=1"}', '%Pick a sport%'), ('{"market":"player_points"}', '%Pick a market%'), ('{"role":null}', '%Pick a side%'), ('{"role":"best"}', '%Bad side%'), ('{"team":"A","opp":"A"}', '%Bad team%'), ('{"sport":"cricket"}', '%can''t be replayed%'),
      ('{"market":"totals"}', '%over or under%'), ('{"line":[5,3]}', '%wrong way round%'), ('{"line":["3",null]}', '%Bad spread range%'), ('{"line":[-3,null]}', '%out of range%'), ('{"price":[1,2]}', '%out of range%'), ('{"move":{"dir":"up","by":1}}', '%Bad line move%'), ('{"move":{"dir":"for","by":99}}', '%out of range%'), ('{"move":[]}', '%Bad line move%'),
      ('{"sport":"soccer","rest":[0,0]}', '%Days off%'), ('{"stake":{"kind":"flat","amount":0}}', '%Stake must be%'), ('{"stake":{"kind":"pct","amount":60}}', '%Stake must be%'), ('{"stake":5}', '%Bad stake%'), ('{"hours":100}', '%72 hours%'), ('{"hours":"soon"}', '%Bad bet time%'), ('{"crowd":"fade","hours":3}', '%at the close%'),
      ('{"from":"yesterday"}', '%Bad date%'), ('{"from":"2026-02-31"}', '%Bad date%'), ('{"from":"2026-12-02","to":"2026-12-01"}', '%wrong way round%')) c(patch, msg) loop
    perform t.refused(format('select priv.lab_rule(%L)', base || v.patch), v.msg, 'rule refused: ' || v.patch::text);
  end loop;
  perform t.refused('select priv.lab_rule(''[1]'')', '%Bad rule%', 'not an object');
  perform t.eq(priv.lab_rule(base || '{"extra":"x","line":[null,null],"pick":"over"}'), '{"sport":"basketball_nba","market":"spreads","role":"dog","hours":3,"stake":{"kind":"flat","amount":2.00}}'::jsonb, 'only what a replay reads is kept');
  perform t.eq(has_table_privilege('anon', 'public.strategies', 'select') or has_table_privilege('authenticated', 'public.strategies', 'insert'), false, 'the table can''t be reached from the page');
  perform t.eq(has_function_privilege('anon', 'priv.lab_replay(jsonb,numeric)', 'execute'), false, 'nor the replay itself');
  perform t.eq((select string_agg((x->>'sport_key') || ' ' || (x->>'games'), ', ' order by x->>'sport_key') from jsonb_array_elements(get_lab_sports()::jsonb) x), 'americanfootball_nfl 1, basketball_nba 5, cricket 3, soccer 1', 'sports with something to replay (a price after the start doesn''t count)');
end $$;

-- tennis, golf and UFC, with the keys their own functions write: winner bets only, no home side, and a golf tournament is never a game
do $$
declare p uuid := t.player(); m bigint; ru jsonb := '{"sport":"all","market":"h2h"}'; k text; d text := (select (date_trunc('day', now()) - interval '205 days')::date);
begin
  ru := ru || jsonb_build_object('to', d);
  foreach k in array array['tennis', 'golf', 'ufc', 'basketball_nba'] loop m := t.old(210, 2, 1, 'A ' || k, 'B ' || k, k); perform t.line(m, 'h2h', 20, null, 1.50, 2.60); perform t.line(m, 'totals', 20, 2.5, 1.90, 1.90); perform t.line(m, 'spreads', 20, -1.5, 1.90, 1.90); end loop;
  m := t.old(210, 2, 1, 'The Masters', 'PGA Tour', 'golf'); perform t.line(m, 'h2h', 20, null, 1.50, 2.60); update matches set info = '{"kind":"field"}' where id = m;
  perform t.eq(t.rec(t.lab(p, ru || '{"role":"fav"}')), '4 of 4, 4-0-0, 0 skipped', 'favourites to win: the three new sports and a game, and no golf tournament');
  perform t.eq(t.rec(t.lab(p, ru || '{"venue":"home"}')), '1 of 4, 1-0-0, 0 skipped', 'home teams: only where somebody plays at home');
  perform t.eq((select count(*) from jsonb_array_elements(t.lab(p, ru || '{"role":"fav"}')->'bets') x where x->12 = 'null'::jsonb), 3::bigint, 'and the rest have no home or away');
  foreach k in array array['tennis', 'golf', 'ufc'] loop
    perform t.eq((select format('%s %s %s %s', x->>'games', x->>'h2h', x->>'spreads', x->>'totals') from jsonb_array_elements(get_lab_sports()::jsonb) x where x->>'sport_key' = k), '1 1 0 0', k || ': winner bets only');
    perform t.refused(format('select run_strategy(%L, %L)', p, jsonb_build_object('sport', k, 'market', 'totals', 'pick', 'over')), '%can''t be replayed%', k || ' totals');
  end loop;
end $$;
