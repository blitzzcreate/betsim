# BetSim — Sports Betting Simulator

A mobile-first, play-money sports betting simulator. Static page (GitHub Pages) + Supabase backend.

- **Real NFL odds** from [The Odds API](https://the-odds-api.com), taken from 10 US sportsbooks (DraftKings first, then FanDuel, BetMGM, Caesars…)
- **Every gradeable market per game** (~120): moneyline, spread, total, alt spreads/totals, team totals, halves & quarters,
  correct score, HT/FT, first/last team to score, overtime, total TDs, longest TD, and player props — anytime/first/last TD
  (also by quarter/half), passing, rushing, receiving, combos, defense and kicking, including alternate milestone ladders
- First visit asks how much play money to start with; "Reset bets & stats" on My Bets clears all bets and restarts with a new amount (`start_over` RPC)
- My Bets › Graphs: bankroll after each settled bet (drag to explore, week/month/all time), record tiles and a settled-bets report
- Same-game picks that depend on each other (spread + alt spread, moneyline + spread, a player stat + its alt line, TD scorer markets for one player) can't share a parlay — see `supabase/sql/parlay_correlation_rules.sql`
- Bet slip holds up to 12 picks: place them as one parlay (`place_parlay`, settled by `settle_parlays` after grading) or as separate single bets
- Game lines refresh every 30 minutes on NFL game days and every 6 hours on days without a kickoff (usually Tue/Wed/Fri/Sat; props every 12h); full markets load when a game is opened (refreshed every 6h, hourly near kickoff)
- Betting closes at kickoff; bets settle automatically from official final scores and ESPN box scores
- Markets that can't be settled from available stats (e.g. a player's yards in one quarter) are not offered
- American or decimal odds display
- My Bets history with win rate and P/L
- Each device gets its own player (ID stored in localStorage), starting with $1,000

Simulation only — no real money.

## How data flows

`supabase/functions/sync-nfl` is a Supabase Edge Function:
- **sync** (every 30 min via `pg_cron`; every 6h on days without an NFL kickoff; bets are still graded from ESPN on every run): game lines for all games into `matches`/`outcomes`, final scores, then grades
  every pending bet using ESPN box scores and pays out via `apply_outcome_results`.
- **event** (called by the page when a game is opened): every supported market for that game. Rate-limited per game and
  capped by a daily API-credit budget (`app_config.props_daily_credit_budget`) with a monthly reserve (`quota_reserve`).

The page only reads `matches`/`outcomes` and calls `place_outcome_bet`, `get_my_bets` and the player functions.

## Security / secrets

The only key in this repo is the Supabase **publishable** key in `index.html`. It is designed to be public and only grants what Row Level Security allows:
- `matches` is read-only to the public.
- `players` and `bets` cannot be read or written directly; all changes go through server-side functions that validate input (e.g. a stake can't exceed your balance).

The Odds API key is stored only as the Supabase Edge Function secret `ODDS_API_KEY` — it is not in this repo.

Never commit the `service_role` / `sb_secret_...` key or the database password. `.gitignore` blocks `.env` files.
