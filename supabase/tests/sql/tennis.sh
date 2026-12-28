#!/usr/bin/env bash
# Runs tennis.sql twice on the live database's schema (supabase/sql/snapshot) in a throwaway Postgres, then checks what it changed:
# the bots, duels, reminders, movers and jobs. Same setup as run.sh. Never talks to Supabase.
#   bash supabase/tests/sql/tennis.sh
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd); sql=$here/../../sql
bin=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1 || true)}; bin=${bin:-$(dirname "$(command -v initdb)")}
unset PGHOST PGHOSTADDR PGPORT PGDATABASE PGUSER PGPASSWORD PGSERVICE DATABASE_URL
as=(); [ "$(id -u)" = 0 ] && as=(unshare --map-user=65534 --map-group=65534)
dir=$(mktemp -d "${TMPDIR:-/tmp}/betsim-sql.XXXXXX")
trap '"${as[@]}" "$bin/pg_ctl" -D "$dir/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf -- "$dir"' EXIT
"${as[@]}" "$bin/initdb" -D "$dir/data" -U postgres -A trust -E UTF8 --locale=C >"$dir/init.log" 2>&1 || { cat "$dir/init.log"; exit 1; }
"${as[@]}" "$bin/pg_ctl" -D "$dir/data" -w -l "$dir/server.log" -o "-c listen_addresses='' -c unix_socket_directories='$dir' -c fsync=off" start >/dev/null || { cat "$dir/server.log"; exit 1; }
db() { PGOPTIONS='-c check_function_bodies=off -c client_min_messages=warning' psql -X -q -h "$dir" -U postgres -d postgres -v ON_ERROR_STOP=1 "$@"; }
load() { db -1 -o /dev/null -f "$1" || { echo "could not load $1"; exit 1; }; }
load "$sql/local/platform_stubs.sql"; for f in "$sql"/snapshot/0*.sql; do load "$f"; done
db -o /dev/null -c "select cron.schedule('cricket-sync', '* * * * *', 'select net.http_post(url := ''http://localhost.invalid/functions/v1/cricket'', headers := jsonb_build_object(''Authorization'',''Bearer LOCAL-STUB''))')"
load "$sql/tennis.sql"; load "$sql/tennis.sql"
db -o /dev/null -f "$here/tennis_check.sql" || { echo "tennis_check.sql stopped"; exit 1; }
db -At -c "select 'FAIL ' || what || ': ' || coalesce(got, 'null') || ' want ' || coalesce(want, 'null') from t.log where got is distinct from want order by id" \
   -c "select count(*) filter (where got is not distinct from want) || ' passed ' || count(*) filter (where got is distinct from want) || ' failed' from t.log"
[ "$(db -At -c "select bool_and(got is not distinct from want) and count(*) > 0 from t.log")" = t ]
