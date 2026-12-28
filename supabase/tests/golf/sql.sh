#!/usr/bin/env bash
# golf.sql on top of the live database's real schema (supabase/sql/snapshot), in a throwaway Postgres. Same rules as ../sql/run.sh: no
# network, nothing left behind.
#   bash supabase/tests/golf/sql.sh
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd); sql=$here/../../sql
bin=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1 || true)}; bin=${bin:-$(dirname "$(command -v initdb)")}
unset PGHOST PGHOSTADDR PGPORT PGDATABASE PGUSER PGPASSWORD PGSERVICE DATABASE_URL
as=(); [ "$(id -u)" = 0 ] && as=(unshare --map-user=65534 --map-group=65534) # Postgres refuses to run as root
dir=$(mktemp -d "${TMPDIR:-/tmp}/betsim-golf.XXXXXX")
trap '"${as[@]}" "$bin/pg_ctl" -D "$dir/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf -- "$dir"' EXIT
"${as[@]}" "$bin/initdb" -D "$dir/data" -U postgres -A trust -E UTF8 --locale=C >"$dir/init.log" 2>&1 || { cat "$dir/init.log"; exit 1; }
"${as[@]}" "$bin/pg_ctl" -D "$dir/data" -w -l "$dir/server.log" -o "-c listen_addresses='' -c unix_socket_directories='$dir' -c fsync=off" start >/dev/null || { cat "$dir/server.log"; exit 1; }
db() { PGOPTIONS='-c client_min_messages=warning' psql -X -q -h "$dir" -U postgres -d postgres -v ON_ERROR_STOP=1 "$@"; }
load() { db -1 -o /dev/null -f "$1" || { echo "could not load $1"; exit 1; }; }
load "$sql/local/platform_stubs.sql"
for f in 01_tables 02_functions 03_triggers_policies_grants; do load "$sql/snapshot/$f.sql"; done
db -o /dev/null -c "select cron.schedule('cricket-sync', '2-57/5 * * * *', \$\$select net.http_post(url := 'https://db.test/functions/v1/cricket', headers := jsonb_build_object('Authorization','Bearer test-key'), body := '{}'::jsonb)\$\$)"
load "$sql/golf.sql"; load "$sql/golf.sql" # running it again changes nothing
db -At -f "$here/test.sql"
