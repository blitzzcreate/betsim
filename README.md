# BetSim — Sports Betting Simulator

A mobile-first, play-money sports betting simulator. Static page (GitHub Pages) + Supabase backend.

- **Real NFL games and moneyline odds** from [The Odds API](https://the-odds-api.com) (DraftKings line, falling back to other US books)
- Odds refresh every 15 minutes; betting closes at kickoff
- Bets settle automatically from official final scores (ties refund the stake)
- American or decimal odds display
- My Bets history with win rate and P/L
- Each device gets its own player (ID stored in localStorage), starting with $1,000

Simulation only — no real money.

## How data flows

`supabase/functions/sync-nfl` is a Supabase Edge Function run every 15 minutes by `pg_cron`. It fetches NFL odds and scores from The Odds API, upserts games into `matches`, and settles finished games via the `settle_match` database function. The page only reads `matches` and calls the game functions.

## Security / secrets

The only key in this repo is the Supabase **publishable** key in `index.html`. It is designed to be public and only grants what Row Level Security allows:
- `matches` is read-only to the public.
- `players` and `bets` cannot be read or written directly; all changes go through server-side functions that validate input (e.g. a stake can't exceed your balance).

The Odds API key is stored only as the Supabase Edge Function secret `ODDS_API_KEY` — it is not in this repo.

Never commit the `service_role` / `sb_secret_...` key or the database password. `.gitignore` blocks `.env` files.
