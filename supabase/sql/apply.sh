#!/usr/bin/env bash
# Applies the files in this folder to one database, in the order ORDER.md lists them, and stops at the first error.
#
#   supabase/sql/apply.sh postgresql://user@localhost:5432/dbname
#   supabase/sql/apply.sh --list          show the order and connect to nothing
#
# The connection string is required. It is never guessed or read from the environment (only PGPASSWORD is), and no project's address is in here.
# A database that isn't on this machine also needs --allow-remote. Read "Before a real project" in ORDER.md first.
#
# It is for building a new database. It refuses one these files have already been applied to: running the early ones again would put
# old versions of functions back. The base tables have to be there already, because they are not in this folder (see ORDER.md).
# Each file runs in its own transaction, so a file that fails leaves nothing behind, but the files before it stay applied.
set -euo pipefail

dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
die() { echo "apply.sh: $*" >&2; exit 1; }

url='' remote=0 list=0
for a in "$@"; do
  case $a in
    --list) list=1 ;;
    --allow-remote) remote=1 ;;
    -h|--help) sed -n '2,13s/^# \{0,1\}//p' "${BASH_SOURCE[0]}"; exit 0 ;;
    -*) die "unknown option $a" ;;
    *) [ -z "$url" ] || die "one connection string only"; url=$a ;;
  esac
done

# the order: table rows in ORDER.md that start with a number and a .sql file name
mapfile -t files < <(sed -nE 's/^\| *[0-9]+ *\| *`([A-Za-z0-9_]+\.sql)` *\|.*/\1/p' "$dir/ORDER.md")
[ "${#files[@]}" -gt 0 ] || die "no files found in ORDER.md"
# every .sql file here has to be in the list exactly once, so a new file can't be forgotten
drift=$(diff <(printf '%s\n' "${files[@]}" | sort) <(cd "$dir" && ls -- *.sql | sort) || true)
[ -z "$drift" ] || die "ORDER.md and the folder don't match (< only in ORDER.md or listed twice, > only in the folder):
$drift"

if [ "$list" = 1 ]; then printf '%s\n' "${files[@]}"; exit 0; fi

[ -n "$url" ] || die "give a connection string, for example postgresql://user@localhost:5432/dbname"
[[ $url =~ ^postgres(ql)?:// ]] || die "the connection string has to start with postgresql://"
# anything missing from the string must not be filled in from the environment
unset PGHOST PGHOSTADDR PGPORT PGDATABASE PGUSER PGSERVICE PGSERVICEFILE PGOPTIONS DATABASE_URL

rest=${url#*://}; query=''
case $rest in *\?*) query=${rest#*\?}; rest=${rest%%\?*} ;; esac
host=${rest%%/*}; host=${host##*@}
is_local=1
[[ $host =~ ^(localhost|127\.0\.0\.1|\[::1\])?(:[0-9]+)?$ ]] || is_local=0
IFS='&' read -ra params <<< "$query"
for p in ${params[@]+"${params[@]}"}; do
  case $p in
    host=/*|host=%2F*|host=%2f*|host=localhost|host=127.0.0.1) ;;
    port=*|user=*|dbname=*|password=*|sslmode=*|connect_timeout=*|application_name=*) ;;
    *) is_local=0 ;;
  esac
done
[ "$is_local" = 1 ] || [ "$remote" = 1 ] || die "that database isn't on this machine. If you mean it, add --allow-remote"

command -v psql >/dev/null || die "psql is not installed"
q() { psql "$url" -X -qAt -v ON_ERROR_STOP=1 "$@"; }

state=$(q -c "select coalesce(to_regclass('priv.bots'), to_regclass('priv.bot'), to_regclass('public.cash_prices'), to_regclass('public.profile_prefs')) is not null") \
  || die "could not connect"
[ "$state" = f ] || die "these files have already been applied here, fully or in part. Start from a fresh database"
missing=$(q -c "select string_agg(t, ', ') from unnest(array['players', 'matches', 'outcomes', 'bets', 'parlays', 'parlay_legs', 'logins', 'app_config', 'push_subs']) t where to_regclass('public.' || t) is null")
[ -z "$missing" ] || die "the base schema isn't there (missing: $missing). It is not in this folder: see ORDER.md"

n=0
for f in "${files[@]}"; do
  n=$((n + 1))
  printf '%2d/%d %s\n' "$n" "${#files[@]}" "$f"
  q -1 -f "$dir/$f" >/dev/null || die "stopped at $f. The $((n - 1)) files before it are applied, and nothing from this one is"
done
echo "Applied ${#files[@]} files."
