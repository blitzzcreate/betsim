# The order these files run in

## Building a new database

Use [`snapshot/`](snapshot/README.md). It holds the live database's real schema as it was on 28 December 2026, with the effect of files 1 to 50 below already in it. Run its three files in order, then any `.sql` file added here after that date (51 on). Don't run the 50 files on top of it: the early ones would put old functions back.

The 50 files stay as the history of how the schema got there. **They can't rebuild the database on their own**, because they start from an original schema that was made before this repo. That starting point was never saved, only the current state in the snapshot, and without it 42 of the 50 files fail. [What these files don't create](#what-these-files-dont-create) has the full list.

A file added after the snapshot still needs a row in the table below, because `apply.sh` checks that the list and the folder match. `apply.sh` itself only replays the history on an original schema, so run a new file with `psql`.

## Replaying the history

Most of these files change something an earlier one made, so the order matters. Some mistakes don't even raise an error: an older version of a function just replaces a newer one.

`apply.sh` runs the table below from top to bottom, one transaction per file, and stops at the first error. It reads the file names from the table, so a new `.sql` file needs a row here before the script will run.

```
supabase/sql/apply.sh --list
supabase/sql/apply.sh postgresql://user@localhost:5432/dbname
```

It is only for a database that has the original tables and none of these files, such as the local trial at the end. Don't use it on the live one or on one built from the snapshot: the early files would put old functions back.

## The order

"Needs" lists the files that have to come first. Files marked "base only" need just the original schema, so their place is a best guess from the dates and comments. Commit times are UTC. "First commit" is 21 Dec for 34 of the 51 files because they all came in with the repo's first commit, so git says nothing about their order. That part comes from what the files say and do.

| # | File | What it does | Needs | First commit |
|---|---|---|---|---|
| 1 | `bot.sql` | Coin-Flip Bot, first `get_popular`, players start with $100 | base only | 21 Dec |
| 2 | `leaderboard_percent.sql` | Leaderboard, leagues, friends and duels ranked by return | base only | 21 Dec |
| 3 | `fair_sides.sql` | Price of the other side when a bet was placed | base only | 21 Dec |
| 4 | `parlay_correlation_rules.sql` | First `pick_groups`: which picks are related | base only | 21 Dec |
| 5 | `cash_out.sql` | Cash out: prices, limits, first `cash_calc` and `cash_out` | base only | 21 Dec |
| 6 | `props_budget.sql` | Separate daily count for props, days in US Eastern | 5 (`api_usage.cashout`), job `sync-nfl-every-30m` | 21 Dec |
| 7 | `outcomes_changed_at.sql` | Stamps `outcomes.changed_at` on every write | base only | 21 Dec |
| 8 | `roster_profiles.sql` | Six bots, crowd record, public profiles. Drops `priv.bot` | 1 | 21 Dec |
| 9 | `friends_see_private.sql` | Friends can open a private profile | 8 | 21 Dec |
| 10 | `discover.sql` | Newest `get_popular`, friends' picks | 8 (`priv.bots`) | 21 Dec |
| 11 | `live_alerts.sql` | Live alert switches and helpers | base only | 21 Dec |
| 12 | `injury_alerts.sql` | Injury alerts, adds a switch to `save_push_sub` | 11 | 21 Dec |
| 13 | `streaks.sql` | `prop_form` table and prop streaks | base only | 21 Dec |
| 14 | `nfl_futures.sql` | NFL season futures job and stale-price guard | job `sync-futures-twice-daily` | 21 Dec |
| 15 | `multi_sport.sql` | NBA, college football and MLB: credit caps, parlay rules, `cash_wanted` by sport | 4, 5 | 21 Dec |
| 16 | `parlay_one_pick_per_game.sql` | Comments only. Replaced by 24 | nothing | 21 Dec |
| 17 | `new_sports.sql` | College basketball and NHL, newest full `pick_groups`, credit caps lifted | 6, 13, 15, NBA jobs | 21 Dec |
| 18 | `duels_all_sports.sql` | Duels for any sport, one-day duels | 2, 15 | 21 Dec |
| 19 | `live_betting.sql` | Live bets at Kalshi prices, live columns on `outcomes` | 5 | 21 Dec |
| 20 | `cash_out_guard.sql` | Cash out moves to the server, with a live delay | 5, 19 | 21 Dec |
| 21 | `achievement_alerts.sql` | Achievement alerts, `start_over` | 12 | 21 Dec |
| 22 | `direct_messages.sql` | Messages, mutes, blocks, reports. Patches `due_notifications` | base only | 21 Dec |
| 23 | `nba_model.sql` | NBA model tables, swings, Sim Bot. Patches `ach_now` and `save_push_sub` | 8, 21 | 21 Dec |
| 24 | `nba_sgp.sql` | Same-game parlays placed on a quote | 20, 23 (`sgp_quotes`) | 21 Dec |
| 25 | `sim_multi.sql` | Box scores and form for the other sports' models | base only | 21 Dec |
| 26 | `kalshi_futures.sql` | Futures for every sport, `fut_history` | 14 | 21 Dec |
| 27 | `cash_insights.sql` | Log of cash outs, newest full `cash_out` | 19, 20, 24 | 21 Dec |
| 28 | `game_of_day.sql` | Game of the day | base only | 21 Dec |
| 29 | `futures_follows.sql` | Futures movers, following a pick | 26 | 21 Dec |
| 30 | `engagement.sql` | Daily call, monthly rank, weekly digest. Moves `due_notifications` to `priv.due_base` | 15, 21, 22, 28 | 21 Dec |
| 31 | `sgp_settle_at_quoted_price.sql` | Same-game parlays settle at their own price | base only, meant for 24 | 21 Dec |
| 32 | `profile_public_default.sql` | Profiles are public unless switched off | 9 | 21 Dec |
| 33 | `model_accuracy.sql` | Comments only. The tables it describes are in the snapshot | nothing | 21 Dec |
| 34 | `cricket.sql` | Cricket: `matches.info`, patches bots, duels and alerts | 8, 18, 30 | 21 Dec, 20:24 |
| 35 | `soccer.sql` | Soccer: patches the same functions and `cash_calc`, schedules its jobs | 20, 34, job `cricket-sync` | 22 Dec, 04:25 |
| 36 | `no_credit_limits.sql` | No monthly reserve, feeds run more often | job `cricket-feed` | 22 Dec, 08:19 |
| 37 | `soccer_model.sql` | Soccer model: patches `pick_groups` and `sim_form`, two jobs | 17, 25, job `cricket-sync` | 22 Dec, 08:43 |
| 38 | `mlb_model.sql` | MLB model jobs | job `cricket-sync` | 22 Dec, 09:23 |
| 39 | `profile_wagered.sql` | Total wagered on profiles, badge fix | 9 | 22 Dec, 09:38 |
| 40 | `leaderboard_top100.sql` | Leaderboard by month, true positions | 2 | 22 Dec, 17:42 |
| 41 | `review_fixes_dec2026.sql` | Movers without junk prices, rank by bankroll, `get_model_accuracy` | 26, 29, 30, the `model_check` tables | 22 Dec, 18:36 |
| 42 | `watch_room.sql` | Watch room | base only | 22 Dec, 22:22 |
| 43 | `cash_out_parlays.sql` | Cash out for every parlay, newest `cash_calc` | 15, 20, 24, 27 | 23 Dec, 06:39 |
| 44 | `no_pick_limits.sql` | No cap on parlay picks, wider `balance` | 24 | 23 Dec, 07:46 |
| 45 | `discover_redesign.sql` | One-page Discover, title belt | 8, 11, 41 (`get_movers`) | 23 Dec, 12:01 |
| 46 | `out_players.sql` | No bets on players who are out, refunds | base only | 25 Dec, 03:49 |
| 47 | `cash_out_ties.sql` | A cash out counts as a tie | 2, 5, 9, 30, 39, 45 | 25 Dec, 04:02 |
| 48 | `profile_resets.sql` | Resets show on the profile | 21, 47 | 25 Dec, 04:41 |
| 49 | `futures_faster.sql` | Futures refresh every 2 minutes | 14, 26, 35 | 26 Dec, 02:36 |
| 50 | `sgp_refund_floor.sql` | Same-game parlays with refunded picks pay at least their best remaining pick, newest `settle_parlays`, `cash_calc` and `cash_rows` | 31, 43 | 28 Dec |
| 51 | `ufc.sql` | UFC: patches bots, duels and alerts, schedules its jobs. Added after the snapshot | 30, 35, job `cricket-sync` | 28 Dec |
| 52 | `tennis.sql` | Tennis: patches the bots, duels, reminders and movers, settings, schedules its jobs. Not in the snapshot | 34, 35, 41 or 45 (`get_movers`), job `cricket-sync` | 28 Dec |
| 53 | `golf.sql` | Golf: `golf_board`, patches bots, duels and alerts, schedules its jobs. Added after the snapshot | 34, 35, 51 (so that both find the reminder text), job `cricket-sync` | 28 Dec |
| 54 | `strategy_lab.sql` | Strategy Lab: saved rules, replayed over past games at recorded prices; what happened in each game (`lab_facts`, job `lab-facts`, function `lab`) | 8 (`priv.crowd`), `line_history`, `matches.info` from 34 | 28 Dec |
| – | `sgp_reprice_dec2026.mjs` | Not schema, never run by `apply.sh`. See below | | 21 Dec |

`sgp_reprice_dec2026.mjs` is a one-off Node script from December 2026. It read two old games from the live project, priced parlays 12 and 14 again and printed the result. It writes nothing. It won't run now without changes: it imports from a path on one computer (`/home/user/bet-sim/...`) and calls `tmp_sim_form_before`, a database function that isn't in this repo.

## Mistakes that don't raise an error

- **1 after 8:** the single-bot version of `priv.bot_id` and its hourly job come back.
- **2 after 18 or 40:** the old duels list or leaderboard comes back.
- **4 or 15 after 17:** old parlay rules replace the new ones.
- **15 or 22 after 30:** their changes to the scheduled notifications never land. Both look for text in `due_notifications`, which 30 has replaced, and carry on without it.
- **6 after 17:** the game-day credit cap goes back to 2,000.
- **9 after 32 or 39:** the profile loses those changes.
- **24 after 43:** same-game parlays can't be cashed out again.
- **31 after 50:** a same-game parlay with refunded picks can win and still pay back less than its stake.
- **49 before 35:** soccer futures refresh every 15 minutes instead of 5.
- **37 or 38 with no `cricket-sync` job:** their jobs are saved with an empty key, so every call would be turned away.

## Files that are newer than their place in the list

Some files were edited after they were first applied, so they already know about later changes. None of it breaks the order.

Shown by git:

- **`kalshi_futures.sql`:** changed to one job per sport on 21 Dec. It schedules cricket before `cricket.sql` runs.
- **`soccer.sql`:** started on 22 Dec as `mls.sql` and was rewritten for every league an hour later. The live database went through the MLS version first. The faster feed was added at 08:19 the same day, so 36 has nothing left to change for soccer.
- **`game_of_day.sql`:** one comment added on 23 Dec.
- **`cash_out_parlays.sql`:** two fixes added within 75 minutes on 23 Dec.

Shown by the text, for files that were already edited when the repo began:

- **`cash_out.sql`:** says its main functions were replaced by 20, and already handles the NFL futures from 14.
- **`live_betting.sql`:** says 20 replaced its `cash_calc`.
- **`cash_out_guard.sql`:** already handles the all-sport futures from 26.
- **`streaks.sql`:** already has the baseball and hockey rules from 17.
- **`multi_sport.sql`:** points to 17 for the current `pick_groups`.
- **`new_sports.sql`:** ends with a step dated 10 Dec that lifts the credit caps.
- **`nba_model.sql`:** put together from six migrations.
- **`engagement.sql`:** its `save_push_sub` already keeps the futures switch from 29.
- **`game_of_day.sql`:** includes a later migration for the model's record.

## What these files don't create

All of this is in `snapshot/` as it is today, except the scheduled jobs and the corrections made to rows by hand.

**Original tables:** `players`, `matches`, `outcomes`, `bets`, `parlays`, `parlay_legs`, `line_history`, `logins`, `friendships`, `leagues`, `league_members`, `player_limits`, `push_subs`, `notif_log`, `bet_reactions`, `duels`, `duel_bets`, `duel_picks`, `app_config`, `api_usage`, `sync_state`. No file here has their access rules either, or the tables for league chat (`league_messages`) and transfer codes (`transfer_codes`). PINs are in `logins`.

**Original functions these files use:** in `public`, `place_outcome_bet`, `friend_request` and `due_notifications`. In `priv`, `stats`, `friends_of`, `week_start`, `uname`, `limits`, `staked_today`, `settle_duels` and `duel_score`.

**Functions the app or edge functions call that no file creates:** `apply_outcome_results`, `create_league`, `create_transfer_code`, `delete_league_message`, `drop_push_sub`, `friend_remove`, `friend_respond`, `get_closing_lines`, `get_friend_feed`, `get_league_chat`, `get_leagues`, `get_limits`, `get_login`, `get_my_reactions`, `get_or_create_player`, `get_recovery_status`, `join_league`, `leave_league`, `login_with_pin`, `make_recovery_code`, `place_duel_bet`, `place_duel_pick`, `recover_with_code`, `redeem_transfer_code`, `respond_duel`, `send_league_message`, `set_bet_note`, `set_limits`, `set_login`, `settle_match`, `start_break`, `toggle_reaction`, `vapid_private`.

**Later changes that were applied but never saved as a file:**

- `fut_follow`, `fut_unfollow` and `get_fut_follows` (only described in 29).
- `model_checks`, `model_check_lines` and `model_check_pairs` (only described in 33). File 41 fails without them.
- The full `get_game_of_day`, with the model's record (described in 28).
- The "belt" switch in `save_push_sub` (described in 45).
- `matches.espn_id`, `kalshi_keys` and `kalshi_pre_at`, which the edge functions use.
- The triggers that call `outcomes_track` (7) and `check_limits` (5). The functions are in those files, the triggers aren't.
- The hand corrections to old parlays and balances described in 31, and the earlier resets added by hand (48).

**Scheduled jobs the files copy from:** `sync-nfl-every-30m`, `sync-futures-twice-daily`, `sync-nba-every-30m`, `sync-nba-preload`, `cricket-sync`, `cricket-feed`. Others, such as `live-every-30s`, are only mentioned.

## Before a real project

- Files 35, 37 and 38 schedule calls to **the current live project's address**, which is written into them. In a new project those jobs would call the old one, so change the address first.
- Jobs start running as soon as they are scheduled.
- Files 1, 8 and 23 create the bots as real player accounts.

## Trying it locally

`local/platform_stubs.sql` stands in for the parts Supabase provides (roles, `auth`, `cron`, `net`). Its jobs never run and it can't send requests. `local/base_guess.sql` is a **made-up** base schema with just enough in it for the files to run.

```
createdb betsim_try
psql -1 -v ON_ERROR_STOP=1 -d betsim_try -f supabase/sql/local/platform_stubs.sql -f supabase/sql/local/base_guess.sql
supabase/sql/apply.sh postgresql:///betsim_try
```

On 28 Dec 2026 all 54 files applied cleanly this way on Postgres 16. Moving each file earlier and later in the list gave most of the "Needs" column and the mistakes above. It shows the order works. It doesn't show that the result matches the live database, because the base is a guess. For the real schema, load `snapshot/` after the stubs instead.
