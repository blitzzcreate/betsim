#!/usr/bin/env bash
# Runs every test: grading and prices (Deno), then the database's money functions (a throwaway local Postgres). Needs Deno 2
# (DENO: its path) and Postgres 16 or newer. Uses no network and never talks to Supabase.
#   bash supabase/tests/run.sh
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
deno=${DENO:-deno}; bad=0
# the cricket test also prints a day of ESPN's scores, fetched with curl: give it an empty day, so nothing here needs the network
stub=$(mktemp -d "${TMPDIR:-/tmp}/betsim-stub.XXXXXX"); trap 'rm -rf -- "$stub"' EXIT
printf '#!/bin/sh\necho "{}"\n' >"$stub/curl"; chmod +x "$stub/curl"
try() { echo "== $1"; shift; "$@" || bad=1; }
try "cricket" env PATH="$stub:$PATH" "$deno" run --no-lock --allow-run=curl supabase/functions/cricket/lib.test.ts
for f in soccer sync-nfl live; do try "$f" "$deno" run --no-lock "supabase/functions/$f/lib.test.ts"; done
try "sync-nfl and live, start to finish" "$deno" run --no-lock --allow-env --import-map=supabase/tests/import_map.json supabase/tests/functions.test.ts
try "database" bash supabase/tests/sql/run.sh
try "golf" "$deno" run --no-lock supabase/functions/golf/lib.test.ts
try "golf, start to finish" "$deno" run --no-lock --allow-env --import-map=supabase/tests/golf/import_map.json supabase/tests/golf/functions.test.ts
try "golf.sql on the live schema" bash supabase/tests/golf/sql.sh
exit $bad
