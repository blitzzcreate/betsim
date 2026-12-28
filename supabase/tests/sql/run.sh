#!/usr/bin/env bash
# Runs the money tests against the SQL in supabase/sql, in a throwaway Postgres that lives in a temp folder, listens on no network
# port and is removed at the end. Needs Postgres 16 or newer installed (PGBIN: its bin folder). Never talks to Supabase.
#   bash supabase/tests/sql/run.sh
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd); sql=$here/../../sql
bin=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1 || true)}; bin=${bin:-$(dirname "$(command -v initdb)")}
unset PGHOST PGHOSTADDR PGPORT PGDATABASE PGUSER PGPASSWORD PGSERVICE DATABASE_URL
# Postgres refuses to run as root: as root, run it as an ordinary user inside a user namespace
as=(); [ "$(id -u)" = 0 ] && as=(unshare --map-user=65534 --map-group=65534)
dir=$(mktemp -d "${TMPDIR:-/tmp}/betsim-sql.XXXXXX")
trap '"${as[@]}" "$bin/pg_ctl" -D "$dir/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf -- "$dir"' EXIT
"${as[@]}" "$bin/initdb" -D "$dir/data" -U postgres -A trust -E UTF8 --locale=C >"$dir/init.log" 2>&1 || { cat "$dir/init.log"; exit 1; }
"${as[@]}" "$bin/pg_ctl" -D "$dir/data" -w -l "$dir/server.log" -o "-c listen_addresses='' -c unix_socket_directories='$dir' -c fsync=off" start >/dev/null || { cat "$dir/server.log"; exit 1; }
db() { PGOPTIONS='-c check_function_bodies=off -c client_min_messages=warning' psql -X -q -h "$dir" -U postgres -d postgres -v ON_ERROR_STOP=1 "$@"; }
load() { db -1 -o /dev/null -f "$1" || { echo "could not load $1"; exit 1; }; }
# part of a file, from a line starting with $2 to the first line after it that is exactly $3
part() { awk -v a="$2" -v z="$3" 'index($0, a) == 1 { on = 1 } on { print } on && $0 == z { found = 1; exit } END { if (!found) exit 1 }' "$sql/$1" >"$dir/part.sql" || { echo "$2 not found in $1"; exit 1; }; load "$dir/part.sql"; }

load "$here/base.sql"
# in the order they were applied
load "$sql/cash_out.sql"
load "$sql/live_betting.sql"
load "$sql/cash_out_guard.sql"
part nba_model.sql 'create table if not exists public.sgp_quotes' ');'
load "$sql/nba_sgp.sql"
load "$sql/sgp_settle_at_quoted_price.sql"
load "$sql/cash_insights.sql"
part new_sports.sql 'CREATE OR REPLACE FUNCTION public.pick_groups' 'end $function$;'
part multi_sport.sql 'drop function if exists public.cash_wanted' '$function$;'
load "$sql/no_pick_limits.sql"
load "$sql/cash_out_parlays.sql"
load "$sql/out_players.sql"
part cash_out_ties.sql 'create or replace function priv.results()' '$function$;'
load "$sql/sgp_refund_floor.sql"
# the Strategy Lab reads three things the files above don't make: the price history, the crowd record and matches.info
part snapshot/01_tables.sql 'create table public.line_history (' ');'
part snapshot/01_tables.sql 'create table priv.crowd (' ');'
db -c 'alter table public.matches add column if not exists info jsonb, add column if not exists espn_id text'
load "$sql/strategy_lab.sql"
load "$sql/strategy_lab.sql" # and it can be run again

for f in "$here"/*.test.sql; do db -o /dev/null -f "$f" || { echo "$(basename "$f") stopped"; exit 1; }; done
db -At -c "select kind || ' ' || what || ': ' || coalesce(got, 'null') || ' want ' || coalesce(want, 'null') from t.log where kind <> 'ok' order by id" \
   -c "select count(*) filter (where kind = 'ok') || ' passed ' || count(*) filter (where kind = 'FAIL') || ' failed ' || count(*) filter (where kind = 'KNOWN BUG') || ' known bugs' from t.log"
[ "$(db -At -c "select count(*) filter (where kind = 'FAIL') = 0 and count(*) > 0 from t.log")" = t ]
