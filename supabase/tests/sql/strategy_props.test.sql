-- Strategy Lab: props, halves and the other markets, graded from lab_facts. Uses t.old, t.line, t.lab and t.rec from strategy_lab.test.sql.
create function t.px(m bigint, key text, lab text, pl text, pt numeric, pr numeric, hrs numeric default 1) returns void language sql as $$
  insert into public.outcomes (match_id, market_key, label, player, point, price, book, sel_key, active, updated_at)
    select m, key, lab, pl, pt, pr, 'DraftKings', concat_ws('|', key, lab, pl, pt), false, g.commence_time - make_interval(secs => hrs * 3600) from public.matches g where g.id = m $$;
create function t.facts(m bigint, f jsonb) returns void language sql as $$ insert into public.lab_facts (match_id, tries, facts) values (m, 1, '{"score":{},"x":{},"v":{},"s":{},"who":[]}'::jsonb || f) $$;
do $$
declare p uuid := t.player(); a bigint; b bigint; c bigint; d bigint; r jsonb; ru jsonb := '{"sport":"americanfootball_nfl","market":"prop"}'; yds jsonb; j text := 'Jaxon Smith-Njigba';
begin
  update matches set sport_key = 'other' where sport_key = 'americanfootball_nfl';
  yds := ru || jsonb_build_object('stat', 'player_reception_yds', 'pick', 'over', 'players', jsonb_build_array(j));
  a := t.old(30, 27, 20, 'Seahawks', 'Cowboys', 'americanfootball_nfl'); b := t.old(23, 10, 24, 'Rams', 'Seahawks', 'americanfootball_nfl'); c := t.old(16, 14, 17, 'Seahawks', '49ers', 'americanfootball_nfl'); d := t.old(9, 30, 3, 'Seahawks', 'Giants', 'americanfootball_nfl');
  -- a: the line went 114.5, 113.5, then 112.5; he had 113. An alternate line and an under too
  perform t.px(a, 'player_reception_yds', 'Over', j, 114.5, 1.88, 3); perform t.px(a, 'player_reception_yds', 'Under', j, 114.5, 1.90, 3); perform t.px(a, 'player_reception_yds', 'Over', j, 112.5, 1.90); perform t.px(a, 'player_reception_yds', 'Under', j, 112.5, 1.95);
  perform t.px(a, 'player_reception_yds_alternate', 'Over', j, 99.5, 1.60); perform t.px(a, 'player_reception_yds', 'Over', j, 80.5, 1.10, -1); -- after the start: never used
  perform t.px(a, 'player_reception_yds', 'Over', 'CeeDee Lamb', 70.5, 1.90); perform t.px(a, 'player_reception_yds', 'Under', 'CeeDee Lamb', 70.5, 1.90);
  perform t.facts(a, '{"score":{"full":[27,20],"h1":[10,10],"q1":[7,0]},"x":{"overtime":0,"total_tds":5,"first_team_to_score":1},"v":{"player_reception_yds":{"Jaxon Smith-Njigba":113,"CeeDee Lamb":40},"player_anytime_td":{"Jaxon Smith-Njigba":2}},"s":{"Jaxon Smith-Njigba":1,"CeeDee Lamb":0},"who":["jaxonsmithnjigba","ceedeelamb"]}');
  -- b: away, two lines at once: the one nearest even money is the main one; a push
  perform t.px(b, 'player_reception_yds', 'Over', j, 100, 1.91); perform t.px(b, 'player_reception_yds', 'Under', j, 100, 1.91); perform t.px(b, 'player_reception_yds', 'Over', j, 59.5, 1.20); perform t.px(b, 'player_reception_yds', 'Under', j, 59.5, 4.50);
  perform t.facts(b, '{"score":{"full":[10,24],"h1":[3,14]},"x":{"overtime":0},"v":{"player_reception_yds":{"Jaxon Smith-Njigba":100},"player_anytime_td":{"Jaxon Smith-Njigba":0}},"s":{"Jaxon Smith-Njigba":0},"who":["jaxonsmithnjigba"]}');
  -- c: priced but he didn't play; d: no box score yet
  perform t.px(c, 'player_reception_yds', 'Over', j, 90.5, 1.90); perform t.px(c, 'player_reception_yds', 'Under', j, 90.5, 1.90); perform t.facts(c, '{"score":{"full":[14,17],"h1":[7,3]},"x":{"overtime":1},"who":["somebodyelse"]}');
  perform t.px(d, 'player_reception_yds', 'Over', j, 90.5, 1.90);
  r := t.lab(p, yds); perform t.eq(t.rec(r), '2 of 3, 1-0-1, 1 skipped', 'a player''s overs: the last main line, a push, and no bet when he didn''t play');
  perform t.eq((select jsonb_agg(jsonb_build_array(x->5, x->4)) from jsonb_array_elements(r->'bets') x), '[[112.50, 1.900], [100.00, 1.910]]'::jsonb, 'the lines and prices it took'); perform t.eq((r->>'profit')::numeric, 1.80, 'profit');
  perform t.eq((r->'bets'->0->>6)::numeric, round((1/1.9)/(1/1.9+1/1.95), 4), 'the chance the two prices imply'); perform t.eq(r->'last'->0->>'val', '113', 'what he did');
  perform t.eq(t.rec(t.lab(p, yds || '{"pick":"under"}')), '2 of 3, 0-1-1, 1 skipped', 'unders');
  r := t.lab(p, yds || '{"at":100}'); perform t.eq(t.rec(r), '2 of 3, 1-0-1, 0 skipped', 'an exact number: the recorded line nearest to it'); perform t.eq(r->'bets'->0->>5, '99.5', 'an alternate line');
  perform t.eq(t.rec(t.lab(p, yds || '{"at":150}')), '0 of 3, 0-0-0, 0 skipped', 'a number nobody offered is not replaced by another');
  perform t.eq(t.rec(t.lab(p, yds - 'players')), '3 of 3, 1-1-1, 1 skipped', 'every player'); perform t.eq(t.rec(t.lab(p, (yds - 'players') || '{"team":"Cowboys"}')), '1 of 3, 0-1-0, 0 skipped', 'one team''s players');
  perform t.eq(t.rec(t.lab(p, yds || '{"venue":"away"}')), '1 of 3, 0-0-1, 0 skipped', 'a player away'); perform t.eq(t.rec(t.lab(p, yds || '{"opp":"Cowboys"}')), '1 of 3, 1-0-0, 0 skipped', 'against a team'); perform t.eq(t.rec(t.lab(p, yds || '{"line":[105,null]}')), '1 of 3, 1-0-0, 0 skipped', 'when his line is high');
  perform t.line(a, 'spreads', 5, -3, 1.9, 1.9); perform t.line(b, 'spreads', 5, 2, 1.9, 1.9); perform t.line(a, 'totals', 5, 44.5, 1.9, 1.9);
  perform t.eq(t.rec(t.lab(p, yds || '{"role":"fav"}')), '2 of 3, 1-0-1, 0 skipped', 'when his team is the favourite, home or away'); perform t.eq(t.rec(t.lab(p, yds || '{"gt":[44,45]}')), '1 of 3, 1-0-0, 0 skipped', 'by the game''s total');
  -- yes or no: there is no price for no, so its chance is the price's own
  perform t.px(a, 'player_anytime_td', 'Yes', j, null, 2.00); perform t.px(b, 'player_anytime_td', 'Yes', j, null, 2.10);
  r := t.lab(p, ru || '{"stat":"player_anytime_td","pick":"yes"}'); perform t.eq(t.rec(r), '2 of 2, 1-1-0, 0 skipped', 'touchdown scorers'); perform t.eq(r->'bets'->0->>6, '0.5000', 'one price only'); perform t.eq(t.rec(t.lab(p, ru || '{"stat":"player_anytime_td","pick":"no"}')), '0 of 2, 0-0-0, 0 skipped', 'nobody priced no');
  -- halves, team totals, overtime, three-way
  perform t.px(a, 'spreads_h1', 'Seahawks', null, -1.5, 1.9); perform t.px(a, 'spreads_h1', 'Cowboys', null, 1.5, 1.9); perform t.px(b, 'spreads_h1', 'Rams', null, 1, 1.9); perform t.px(b, 'spreads_h1', 'Seahawks', null, -1, 1.9);
  perform t.eq(t.rec(t.lab(p, ru || '{"stat":"spreads_h1","team":"Seahawks"}')), '2 of 2, 1-1-0, 0 skipped', 'a team''s first half spread'); perform t.eq(t.rec(t.lab(p, ru || '{"stat":"spreads_h1","role":"dog"}')), '2 of 2, 1-1-0, 0 skipped', 'first half underdogs');
  perform t.px(a, 'team_totals', 'Over', 'Seahawks', 24.5, 1.9); perform t.px(a, 'team_totals', 'Under', 'Seahawks', 24.5, 1.9); perform t.px(a, 'team_totals', 'Over', 'Cowboys', 21.5, 1.9); perform t.px(a, 'team_totals', 'Under', 'Cowboys', 21.5, 1.9);
  perform t.eq(t.rec(t.lab(p, ru || '{"stat":"team_totals","pick":"over"}')), '2 of 1, 1-1-0, 0 skipped', 'team totals, both teams'); perform t.eq(t.rec(t.lab(p, ru || '{"stat":"team_totals","pick":"over","team":"Seahawks"}')), '1 of 1, 1-0-0, 0 skipped', 'one team''s');
  perform t.px(a, 'overtime', 'Yes', null, null, 12); perform t.px(a, 'overtime', 'No', null, null, 1.05); perform t.px(c, 'overtime', 'Yes', null, null, 12); perform t.eq(t.rec(t.lab(p, ru || '{"stat":"overtime","pick":"yes"}')), '2 of 2, 1-1-0, 0 skipped', 'overtime');
  perform t.px(a, 'h2h_3_way_h1', 'Draw', null, null, 6); perform t.px(a, 'h2h_3_way_h1', 'Seahawks', null, null, 2); perform t.px(a, 'h2h_3_way_h1', 'Cowboys', null, null, 2.4);
  perform t.eq(t.rec(t.lab(p, ru || '{"stat":"h2h_3_way_h1","pick":"draw"}')), '1 of 1, 1-0-0, 0 skipped', 'level at half time'); perform t.eq(t.rec(t.lab(p, ru || '{"stat":"h2h_3_way_h1","team":"Seahawks"}')), '1 of 1, 0-1-0, 0 skipped', 'which loses the other two');
  perform t.px(a, 'first_team_to_score', 'Seahawks', null, null, 1.9); perform t.px(a, 'first_team_to_score', 'Cowboys', null, null, 1.9); perform t.eq(t.rec(t.lab(p, ru || '{"stat":"first_team_to_score","venue":"home"}')), '1 of 1, 1-0-0, 0 skipped', 'first to score');
  perform t.px(a, 'odd_even', 'Odd', null, null, 1.9); perform t.px(a, 'odd_even', 'Even', null, null, 1.9); perform t.eq(t.rec(t.lab(p, ru || '{"stat":"odd_even","pick":"yes"}')), '1 of 1, 1-0-0, 0 skipped', '47 is odd');
  -- the conditions about the game work for the full-game markets too
  perform t.line(c, 'spreads', 5, -3, 1.9, 1.9); ru := '{"sport":"americanfootball_nfl","market":"spreads","team":"Seahawks"}';
  perform t.eq(t.rec(t.lab(p, ru)), '3 of 4, 2-1-0, 1 skipped', 'the team''s spreads'); perform t.eq(t.rec(t.lab(p, ru || '{"after":"w"}')), '2 of 4, 1-1-0, 1 skipped', 'after a win'); perform t.eq(t.rec(t.lab(p, ru || '{"after":"l"}')), '0 of 4, 0-0-0, 1 skipped', 'after a loss');
  perform t.eq(t.rec(t.lab(p, ru || '{"absent":{"name":"Jaxon Smith-Njigba","key":"jaxonsmithnjigba"}}')), '1 of 4, 0-1-0, 1 skipped', 'without a player');
  perform t.eq(t.rec(t.lab(p, ru || jsonb_build_object('days', (select jsonb_build_array(extract(dow from commence_time at time zone 'America/New_York')) from matches where id = a)))), '3 of 4, 2-1-0, 1 skipped', 'on that day of the week');
  perform t.eq(t.rec(t.lab(p, ru || jsonb_build_object('days', (select jsonb_build_array((extract(dow from commence_time at time zone 'America/New_York')::int + 1) % 7) from matches where id = a)))), '0 of 4, 0-0-0, 1 skipped', 'and not on another'); perform t.eq(t.rec(t.lab(p, ru || '{"time":[0,24]}')), '3 of 4, 2-1-0, 1 skipped', 'any time of day');
  perform t.eq((get_lab_players()::jsonb)->'americanfootball_nfl'->'players', '["CeeDee Lamb", "Jaxon Smith-Njigba"]'::jsonb, 'the names the reader knows'); perform t.eq((get_lab_players()::jsonb)->'americanfootball_nfl'->'stats'->>'player_reception_yds', '2', 'and the markets');
  perform t.eq((save_strategy(p, 'JSN', yds) > 0), true, 'saved like any other');
  -- the job's list: finished games with a box score to read, once each
  update matches set espn_id = id::text where id in (a, d); perform t.eq((select string_agg(x.id || ' ' || (x.wants->'player_reception_yds')::text, ',') from lab_todo(5) x), d || ' ["Jaxon Smith-Njigba"]', 'the game with no facts yet, and who to look up'); perform t.eq((select count(*) from lab_todo(5)), 0::bigint, 'not handed out twice');
end $$;
do $$ declare v record; base jsonb := '{"sport":"basketball_nba","market":"prop","stat":"player_points","pick":"over"}'; begin
  for v in select * from (values ('{"stat":null}'::jsonb, '%what to bet%'), ('{"stat":"x; drop"}', '%what to bet%'), ('{"stat":"correct_score"}', '%can''t be replayed%'), ('{"pick":"yes"}', '%over or under%'), ('{"stat":"overtime"}', '%yes or no%'), ('{"stat":"spreads_h1"}', '%Pick a side%'), ('{"sport":"all"}', '%one sport%'), ('{"players":"x"}', '%Bad players%'), ('{"players":[1]}', '%Bad players%'), ('{"at":"9"}', '%Bad line%'), ('{"days":[7]}', '%Bad days%'), ('{"time":[5,3]}', '%wrong way%'), ('{"after":"x"}', '%Bad condition%'), ('{"absent":{"name":"X","key":"A b"}}', '%Bad player%')) c(patch, msg) loop
    perform t.refused(format('select priv.lab_rule(%L)', base || v.patch), v.msg, 'rule refused: ' || v.patch::text); end loop;
  perform t.eq(has_function_privilege('anon', 'public.lab_todo(int)', 'execute') or has_table_privilege('anon', 'public.lab_facts', 'select') or has_function_privilege('anon', 'priv.lab_run(jsonb,numeric)', 'execute'), false, 'the job''s side can''t be reached from the page');
end $$;
