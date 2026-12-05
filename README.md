# BetSim — Sports Betting Simulator

A mobile-first, play-money sports betting simulator. Static page (GitHub Pages) + Supabase backend.

- Matches with decimal odds (Soccer, Basketball, American Football, Tennis)
- Bet slip with quick stakes and potential return
- Simulate any match — outcome drawn from the odds' implied probabilities
- My Bets history with win rate and P/L
- Each device gets its own player (ID stored in localStorage), starting with $1,000

Simulation only — no real money.

## Security / secrets

The only key in this repo is the Supabase **publishable** key in `index.html`. It is designed to be public and only grants what Row Level Security allows:
- `matches` is read-only to the public.
- `players` and `bets` cannot be read or written directly; all changes go through server-side functions that validate input (e.g. a stake can't exceed your balance).

Never commit the `service_role` / `sb_secret_...` key or the database password. `.gitignore` blocks `.env` files.
