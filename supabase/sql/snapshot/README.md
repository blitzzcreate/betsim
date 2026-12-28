# The live database's schema, 28 Dec 2026

This is the real schema of the live database, read from its system catalogs on 28 December 2026 (about 05:50 UTC, Postgres 17.12). It is structure only, with no rows. It already includes the effect of all 50 files listed in [`../ORDER.md`](../ORDER.md) and the changes that were made on the live database and never saved.

| File | What's in it |
|---|---|
| `01_tables.sql` | The `priv` schema, 58 tables (56 in `public`, 2 in `priv`), 17 sequences, 147 constraints, 99 indexes |
| `02_functions.sql` | 162 functions (122 in `public`, 40 in `priv`) |
| `03_triggers_policies_grants.sql` | 7 triggers, row level security, 5 policies, grants, and the event trigger that turns on row level security for new tables |

62 of the 99 indexes come from primary keys and unique constraints, so only the other 37 are written out. There are no views, custom types or procedures.

## Rebuilding

Run the three files in order on an empty project:

```
psql "$url" -1 -v ON_ERROR_STOP=1 \
  -f supabase/sql/snapshot/01_tables.sql \
  -f supabase/sql/snapshot/02_functions.sql \
  -f supabase/sql/snapshot/03_triggers_policies_grants.sql
```

Then run any file added to `supabase/sql/` after 28 December 2026, by hand with `psql`. Don't run `apply.sh` or the 50 older files on top: they would put old versions of functions back.

To try it on plain Postgres, load `../local/platform_stubs.sql` first. It creates the roles.

### Extensions

- **`pgcrypto`**, in the `extensions` schema: PINs, recovery codes and league codes.
- **`supabase_vault`**: `vapid_private()` reads the push notification key from it.
- **`pg_cron` and `pg_net`**: the scheduled jobs. No function here calls them.

The files don't install any of these. `pg_stat_statements`, `uuid-ossp` and `plpgsql` are on the live project too, and nothing here needs the first two.

### What the schema needs before the app works

- **Settings.** `app_config` is empty in a new database. The live one has these keys: `cashout_daily_credit_budget`, `cashout_fee_pct`, `futures_kalshi`, `futures_odds_api`, `kalshi_max_overround`, `kalshi_pregame`, `kalshi_prop_overround`, `live_props_budget`, `props_budget_americanfootball_ncaaf`, `props_budget_baseball_mlb`, `props_budget_basketball_nba`, `props_budget_basketball_ncaab`, `props_budget_icehockey_nhl`, `props_daily_credit_budget`, `props_gameday_credit_budget`, `quota_reserve`.
- **The bots.** They are rows in `players` and `priv.bots`. `roster_profiles.sql` and `nba_model.sql` show how they were made.
- **The push key.** A Vault secret named `vapid_private`.
- **The edge functions** and their own secrets.
- **The scheduled jobs**, below.

### Jobs that must be recreated by hand

The live project has 64 jobs, all active. Their commands weren't read, because they contain a key. "Calls" is filled in only where the job's name makes it clear. Times are UTC.

| Job | Schedule | Calls |
|---|---|---|
| `bot-bet-hourly` | `7 * * * *` | `priv.bots_bet` |
| `game-of-day` | `7 * * * *` | `priv.pick_game_of_day` |
| `nfl-futures-stale-guard` | `*/3 * * * *` | |
| `notify-every-5m` | `*/5 * * * *` | `notify` |
| `injuries-every-5m` | `2-59/5 * * * *` | `injuries` |
| `streaks-every-30m` | `26,56 * * * *` | `streaks` |
| `cricket-sync` | `2-57/5 * * * *` | `cricket` |
| `cricket-feed` | `22,52 * * * *` | `cricket` |
| `soccer-sync` | `* * * * *` | `soccer` |
| `soccer-feed` | `7-57/10 * * * *` | `soccer` |
| `soccer-extras` | `1-58/3 * * * *` | `soccer` |
| `live-every-30s` | `30 seconds` | `live` |
| `live-soccer` | `30 seconds` | `live` or `soccer` |
| `live-pregame-mlb` | `0-59/5 * * * *` | `live` |
| `live-pregame-nba` | `2-59/5 * * * *` | `live` |
| `live-pregame-ncaab` | `1-59/5 * * * *` | `live` |
| `live-pregame-ncaaf` | `4-59/5 * * * *` | `live` |
| `live-pregame-nfl` | `0-59/5 * * * *` | `live` |
| `live-pregame-nhl` | `3-59/5 * * * *` | `live` |
| `game-sim-gotd-20m` | `11,31,51 * * * *` | `game-sim` |
| `game-sim-mlb-every-2m` | `*/2 * * 3-11 *` | `game-sim` |
| `game-sim-nba-every-5m` | `2-57/5 * * * *` | `game-sim` |
| `game-sim-ncaab-every-2m` | `*/2 * * * *` | `game-sim` |
| `game-sim-ncaab-swings-2m` | `1-59/2 * * * *` | `game-sim` |
| `game-sim-ncaaf-every-5m` | `3-58/5 * * * *` | `game-sim` |
| `game-sim-nfl-every-5m` | `4-59/5 * * * *` | `game-sim` |
| `game-sim-nhl-every-3m` | `1-58/3 * * * *` | `game-sim` |
| `game-sim-soccer-every-3m` | `2-59/3 * * * *` | `game-sim` |
| `model-check-mlb` | `9-59/10 * * 3-11 *` | |
| `model-check-nba` | `1-51/10 * * * *` | |
| `model-check-ncaab` | `3-53/10 * * * *` | |
| `model-check-ncaaf` | `9-59/10 * * * *` | |
| `model-check-nfl` | `0-50/10 * * * *` | |
| `model-check-nhl` | `7-57/10 * * * *` | |
| `model-check-soccer` | `4-54/10 * * * *` | |
| `sync-nfl-every-30m` | `*/30 * * * *` | `sync-nfl` |
| `sync-nfl-preload` | `7 14 * * *` | `sync-nfl` |
| `sync-nfl-futures-10m` | `1-59/2 * * * *` | `sync-nfl-futures` |
| `sync-nba-every-30m` | `11,41 * * * *` | |
| `sync-nba-preload` | `12 22 * * *` | |
| `sync-ncaab-every-30m` | `19,49 * * * *` | |
| `sync-ncaab-preload` | `19 15 * * *` | |
| `sync-ncaaf-every-30m` | `17,47 * * * *` | |
| `sync-ncaaf-preload` | `17 14 * * *` | |
| `sync-mlb-every-30m` | `23,53 * * * *` | |
| `sync-mlb-preload` | `22 14 * * *` | |
| `sync-nhl-every-30m` | `7,37 * * * *` | |
| `sync-nhl-preload` | `7 16 * * *` | |
| `sync-futures-twice-daily` | `23 3,15 * * *` | `sync-futures` |
| `sync-kalshi-futures-cricket` | `1-59/5 * * * *` | `sync-kalshi-futures` |
| `sync-kalshi-futures-mlb` | `0-59/5 * * * *` | `sync-kalshi-futures` |
| `sync-kalshi-futures-nba` | `1-59/2 * * * *` | `sync-kalshi-futures` |
| `sync-kalshi-futures-ncaab` | `1-59/2 * * * *` | `sync-kalshi-futures` |
| `sync-kalshi-futures-ncaaf` | `*/2 * * * *` | `sync-kalshi-futures` |
| `sync-kalshi-futures-nfl` | `*/2 * * * *` | `sync-kalshi-futures` |
| `sync-kalshi-futures-nhl` | `*/2 * * * *` | `sync-kalshi-futures` |
| `sync-kalshi-futures-soccer` | `2-57/5 * * * *` | `sync-kalshi-futures` |
| `kalshi-futures-warm-mlb` | `27 */6 * * *` | |
| `kalshi-futures-warm-nba` | `11 */6 * * *` | |
| `kalshi-futures-warm-ncaab` | `19 */6 * * *` | |
| `kalshi-futures-warm-ncaaf` | `23 */6 * * *` | |
| `kalshi-futures-warm-nfl` | `7 */6 * * *` | |
| `kalshi-futures-warm-nhl` | `15 */6 * * *` | |
| `kalshi-futures-warm-soccer` | `31 */6 * * *` | |

## What is left out on purpose

- All rows, including the values in `app_config`.
- The job commands, and anything in Vault.
- The schemas Supabase manages: `auth`, `storage`, `realtime`, `vault`, `extensions`, `cron`, `net`, `graphql`, `graphql_public`, `pgbouncer`, `supabase_migrations`. The app has no functions, triggers or policies of its own in them.
- Default privileges on `public`. Supabase sets them up in a new project, and they decide who can use objects that later files create. The grants in `03` don't depend on them.
- Edge functions, their secrets and project settings.

No function contains the project's address or a key.

## How it was checked

The files were generated by a script from the catalog output, not typed. They were loaded into an empty Postgres 16 with the stubs, and the same catalog query was run on both sides. An md5 of each definition was compared: columns, constraints, indexes, sequences, triggers, policies, functions, comments, row level security and grants. The live database also worked out its own md5s for the columns, constraints, indexes, functions and job schedules, and those match too.

Everything matches except two things that come from the platform:

- On Supabase, `postgres` has its own `USAGE` grant on the `public` schema. Supabase sets that, so it isn't in these files.
- Postgres 17 has a `MAINTAIN` table privilege that 16 doesn't, so it was left out of the comparison. `grant all` includes it on 17.

The files haven't been run on a real Supabase project.
