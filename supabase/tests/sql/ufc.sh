#!/usr/bin/env bash
# Runs ufc.sql on the live database's real schema (supabase/sql/snapshot) in a throwaway Postgres, twice, and checks what it changed:
# the notification wording, and that UFC stays out of the bots and duels. Same needs as run.sh. Never talks to Supabase.
#   bash supabase/tests/sql/ufc.sh
set -euo pipefail
sql=$(cd "$(dirname "${BASH_SOURCE[0]}")/../../sql" && pwd)
bin=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1 || true)}; bin=${bin:-$(dirname "$(command -v initdb)")}
unset PGHOST PGHOSTADDR PGPORT PGDATABASE PGUSER PGPASSWORD PGSERVICE DATABASE_URL
as=(); [ "$(id -u)" = 0 ] && as=(unshare --map-user=65534 --map-group=65534)
dir=$(mktemp -d "${TMPDIR:-/tmp}/betsim-ufc.XXXXXX")
trap '"${as[@]}" "$bin/pg_ctl" -D "$dir/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf -- "$dir"' EXIT
"${as[@]}" "$bin/initdb" -D "$dir/data" -U postgres -A trust -E UTF8 --locale=C >"$dir/init.log" 2>&1 || { cat "$dir/init.log"; exit 1; }
"${as[@]}" "$bin/pg_ctl" -D "$dir/data" -w -l "$dir/server.log" -o "-c listen_addresses='' -c unix_socket_directories='$dir' -c fsync=off" start >/dev/null || { cat "$dir/server.log"; exit 1; }
db() { PGOPTIONS='-c check_function_bodies=off -c client_min_messages=warning' psql -X -q -h "$dir" -U postgres -d postgres -v ON_ERROR_STOP=1 "$@"; }
for f in local/platform_stubs.sql snapshot/01_tables.sql snapshot/02_functions.sql snapshot/03_triggers_policies_grants.sql; do db -1 -o /dev/null -f "$sql/$f" || { echo "could not load $f"; exit 1; }; done
db -o /dev/null -c "select cron.schedule('cricket-sync', '2-57/5 * * * *', 'select net.http_post(headers := ''Bearer test.key'')')"
for i in 1 2; do db -1 -o /dev/null -f "$sql/ufc.sql" || { echo "ufc.sql failed on run $i"; exit 1; }; done
db -At <<'SQL' | tee "$dir/out"
create temp table log (what text, ok boolean);
insert into players (id, name) values ('00000000-0000-0000-0000-000000000001', 'p');
insert into matches (sport, league, home, away, odds_home, odds_away, source, external_id, sport_key, commence_time) values
  ('UFC', 'UFC 335', 'Charles Oliveira', 'Diego Lopes', 1.69, 2.38, 'odds_api', 'f1', 'ufc', now() + interval '15 minutes'), ('Basketball', 'NBA', 'Boston Celtics', 'Miami Heat', 1.5, 2.6, 'odds_api', 'g1', 'basketball_nba', now() + interval '15 minutes');
insert into outcomes (match_id, market_key, label, price, book, sel_key, active) select id, k, l, 1.9, 'Kalshi', k || l, true from matches, (values ('h2h', 'a'), ('h2h', 'b'), ('go_distance', 'Yes')) v(k, l);
update outcomes set price = 2.1 where label = 'b';
insert into bets (player_id, match_id, outcome_id, market_key, sel_label, stake, odds, status) select '00000000-0000-0000-0000-000000000001', match_id, id, market_key, label, 5, price, 'pending' from outcomes where label <> 'b';
insert into push_subs (player_id, endpoint, p256dh, auth, kickoff, settled, lines) values ('00000000-0000-0000-0000-000000000001', 'e', 'k', 'a', true, true, false);
create temp table due as select * from priv.due_base();
insert into log select 'starts: ' || string_agg(title || ' / ' || body, ' | ' order by title), array_agg(title || ' / ' || body order by title) = array['Charles Oliveira v Diego Lopes starts in 15 min / You have 2 open bets on this fight.', 'Heat @ Celtics starts in 15 min / You have 2 open bets on this game.'] from due;
insert into log select 'pick text', pick_text(null, 'Yes', null, 'go_distance') = 'Goes the distance: Yes' and pick_text(null, 'Over', 2.5, 'totals') = 'Over 2.5' and pick_text(null, 'Yes', null, 'btts') = 'Both teams to score: Yes';
insert into log select 'duels: no fights', count(*) = 1 and min(home) = 'Boston Celtics' from priv.duel_games(jsonb_populate_record(null::duels, jsonb_build_object('kind', 'week', 'starts_at', now() - interval '1 hour', 'created_at', now() - interval '1 hour', 'ends_at', now() + interval '1 day')));
do $$ begin
  insert into players (id, name) values ('00000000-0000-0000-0000-000000000002', 'bot'); insert into priv.bots (key, player_id, name, rule, started_at, sort) values ('fav', '00000000-0000-0000-0000-000000000002', 'Favourites', 'the favourite', now(), 1);
  perform priv.bots_bet();
end $$;
insert into log select 'bots: the game and not the fight', array_agg(m.home) = array['Boston Celtics'] from bets b join matches m on m.id = b.match_id where b.player_id = '00000000-0000-0000-0000-000000000002';
do $$ declare e text; a bigint[]; begin select array_agg(o.id) into a from outcomes o join matches m on m.id = o.match_id where m.sport_key = 'ufc' and o.label in ('a', 'Yes');
  begin perform place_parlay('00000000-0000-0000-0000-000000000001', a, 5); exception when others then e := sqlerrm; end; insert into log values ('two picks from a fight in a parlay: ' || coalesce(e, 'accepted'), e like 'Picks from the same game need%'); end $$;
insert into log select 'four jobs', count(*) = 4 and bool_and(command like '%Bearer test.key%') from cron.job where jobname like '%ufc%';
select case when ok then 'ok   ' else 'FAIL ' end || what from log;
SQL
! grep -q '^FAIL' "$dir/out" && [ "$(grep -c '^ok' "$dir/out")" = 6 ]
