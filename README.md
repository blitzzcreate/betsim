# BetSim — Sports Betting Simulator

A mobile-first, play-money sports betting simulator. Static page (GitHub Pages) + Supabase backend.

- **Real NFL odds** from [The Odds API](https://the-odds-api.com), taken from 10 US sportsbooks (DraftKings first, then FanDuel, BetMGM, Caesars…)
- **Every gradeable market per game** (~120): moneyline, spread, total, alt spreads/totals, team totals, halves & quarters,
  correct score, HT/FT, first/last team to score, overtime, total TDs, longest TD, and player props — anytime/first/last TD
  (also by quarter/half), passing, rushing, receiving, combos, defense and kicking, including alternate milestone ladders
- **Live tracking on bet cards**: open bets show the live score and how each pick is doing ("Covering by 3.5", "62 / 75.5 rush yds"), including most player props, from ESPN's free scoreboard and box score feeds. Uses no Odds API credits.
- **Live game day**: live scores on game cards and in a strip across Games; a pick-by-pick parlay tracker; a sweat dial with closest calls first; an "If scores hold" bankroll projection; friends' live bets and who is on which side of each game; a live duel board. All from ESPN's free feeds.
- **Profile privacy**: the first-run tour ends by asking Private (the default) or Public. Friends can always see each other's profile, even a private one; everyone else sees a lock with an Add friend button. The item switches (record, graph, picks, stakes, friends) apply to friends too. See `supabase/sql/friends_see_private.sql`.
- **Percentage rankings**: leaderboards, friends, leagues and duels rank by return, not dollars, because players start with different bankrolls. Bankroll % is profit divided by each player's starting bankroll; Per $ bet is profit divided by total staked; duels use the shared duel budget. Positive is green, negative red. See `supabase/sql/leaderboard_percent.sql`. The bankroll graph also plots percent growth from the start of the chosen range; the comparison bot's line is its own percent growth, so players and bots with different starting money compare fairly. Insights and the graph's best-win figures show profit as a percent of the starting bankroll; stake sizes stay in dollars.
- **Messages**: a fifth tab for one-to-one chats between accepted friends. A message can carry one of your open single bets (the pick and odds, never the stake); the friend's "Add to my slip" uses the sportsbook's current price. Each chat has mute, block, and report and block; blocking ends the friendship, deletes the chat and stops new friend requests both ways, and reports land in the `dm_reports` table. Unread messages push under the existing "friends and duels" alert switch. Tables are reachable only through the functions in `supabase/sql/direct_messages.sql`, which address players by username.
- **Live bet colours**: an open bet's card stripe turns green when every pick is on track, red when a pick has lost or is behind, and stays yellow before kickoff or when it is too close to call (for example an over that still needs more yards).
- **Streaks**: a tab on each game listing props that have gone over (hot) or under (cold) today's line in at least 4 of the player's last 5 games, with a small bar chart, a stat filter and the book's current price. Game logs come from ESPN in the browser; nothing is predicted or priced by the app.
- **Injury alerts**: a push when a player you have an open prop bet on is ruled out, downgraded or cleared before kickoff. The `notify` function checks ESPN's free roster feed every 15 minutes, only for teams with such bets, and sends changes only; schema in `supabase/sql/injury_alerts.sql`.
- **Live alerts** (on by default like every notification type, switchable per type): lead changes, close calls late, props hit, parlay down to one pick, parlay out. Checked every 5 minutes by the `notify` function; schema in `supabase/sql/live_alerts.sql`.
- **Coin-flip loading screen**: the app coin flips, lands, a ring pulses, then the coin opens into the app. Stays still when reduced motion is on.
- First visit asks how much play money to start with; "Reset bets & stats" on My Bets clears all bets and restarts with a new amount (`start_over` RPC)
- My Bets › Graphs: bankroll after each settled bet (drag to explore, week/month/all time), record tiles and a settled-bets report. Also: markers for peak, low, best win and losing runs; a likely range for the next 20 bets (an estimate from your own results); a luck meter comparing wins with what the odds implied; a beat-the-close trend; and a small profit graph per bet type
- Coin-Flip Bot: a real server-side account (`supabase/sql/bot.sql`) that starts with $100 and bets $2 on a random side of the spread in every game, hourly via pg_cron, at the real price on the board. Nothing is backfilled. Graphs shows its bankroll as a dashed line next to yours (drag to compare any point) and a "Same games, different picks" list. Its player id never leaves the database.
- Bot roster (`supabase/sql/roster_profiles.sql`): six rule-following bots (coin flip, favourites, underdogs, overs, home teams, fade the public), each a real $100 account betting $2 a game at the board price. Pick one on Graphs to draw against your line, or none.
- Fade the Public: within an hour of kickoff this bot bets against the spread side that at least 60% of at least 5 real players took; otherwise it skips the game. A Graphs card compares following the crowd with fading it. No odds are invented: both sides use the price stored at pick time.
- Bet sizing (Insights): your real results next to the same picks at a flat stake, plus win rate by stake size. The bet slip warns when a stake is far above your usual and offers smaller amounts.
- Weekly recap: a banner on My Bets opens five story cards for the last Tuesday-to-Monday week, ending in a share image (1080 square) with switches for dollar amounts, best call and bot result.
- Public profiles: `?u=username` shows a player's record, percent return, graph shape, badges, picks after kickoff and a comparison with you. Off by default; Profile > Public profile has a switch for each item. Balances and player ids are never returned.
- Insights: filter chips (dates, market, bet type, tag) that apply to every card; a one-line headline from the biggest dollar effect; a sortable breakdown by market, favourite/underdog, home/away or price; a luck check and actual-against-expected line (margin removed using the other side's real price at bet time, `supabase/sql/fair_sides.sql`); points against the closing line per bet; close calls; profit by how early you bet; every stake in order marked after losses; parlays replayed as singles; drops from your high; each tag over time. Groups with fewer than 8 settled bets are faded and never used in a headline.
- Same-game picks that depend on each other (spread + alt spread, moneyline + spread, a player stat + its alt line, TD scorer markets for one player) can't share a parlay — see `supabase/sql/parlay_correlation_rules.sql`
- Cash out (`supabase/sql/cash_out.sql`): every open single and parlay built from current game markets shows a Cash out button with the last known amount; tapping it asks for a live offer. The offer is stake × your odds ÷ the price now, less a 5% fee (`app_config.cashout_fee_pct`), and only ever uses a price a sportsbook is quoting right now for the exact pick. If no book has it (line moved, betting paused, game over) the button is greyed with the reason. A slider cashes out part of a bet and the rest stays open. Players choose what happens if the price moves before they confirm. Live prices are fetched on tap by the `quote` action of `sync-nfl`: only the markets that bet needs, at most once a minute per market, shared across players, within `app_config.cashout_daily_credit_budget` and the monthly reserve. Insights has a "Cash out record" card comparing each cash out with letting it ride.
- Discover tab (`supabase/sql/discover.sql`): a fourth bottom tab that opens on Top (the biggest move as a headline, then five line moves, the top three and you, and four most-bet picks, each linking to its section), plus Movers (each line 24 hours ago and now), Leaders (top five and you, an "Around you" view with places gained since yesterday, and the full board with every filter) and Popular (most-bet picks with their share of open bets on that market, and a Friends view listing friends' open picks by username). An amber dot on the tab appears when a line moves on a game you have an open bet on or your place on the weekly board changes; it clears when the tab is opened.
- Bet slip holds up to 12 picks: place them as one parlay (`place_parlay`, settled by `settle_parlays` after grading) or as separate single bets
- Game lines refresh every 30 minutes on NFL game days and every 6 hours on days without a kickoff (usually Tue/Wed/Fri/Sat; props every 12h); full markets load when a game is opened (refreshed every 6h, hourly near kickoff)
- Betting closes at kickoff; bets settle automatically from official final scores and ESPN box scores
- Markets that can't be settled from available stats (e.g. a player's yards in one quarter) are not offered
- American or decimal odds display
- Sound effects generated in the browser (no audio files): picks climb a chord as a parlay grows, plus sounds for placing a bet, odds changes, wins, losses, refunds, the bankroll counting and a kickoff whistle; on/off switch and volume in Profile › Sound
- Interface: one accent color (`--accent` in `index.html`), team badges, collapsing header, icon tab bar with an open-bets badge, tap-to-expand bet cards, settings-style Profile, messages above the tabs with Undo, pull to refresh, and motion for picks, placing a bet, wins and opening a game (all skipped when the phone asks for reduced motion)
- Odds movement: ▲/▼ on a price that changed in the last 6 hours (green up, red down), a Line moves card on each game (`line_history`, recorded from the day it was added), and a Movers list (`get_movers`)
- The slip re-checks prices before placing; if a price moved you see old and new odds and must accept or remove the pick
- Tapping a pick that is related to one already in a parlay asks: swap, keep, or bet both as singles
- Share any bet as a ticket image (drawn on a canvas in the browser)
- Futures: championship winners, the only futures the Odds API offers: Super Bowl, NBA, Stanley Cup, World Series, college football and college basketball (`sync-futures` edge function, twice a day, 1 API credit per championship). The Futures page lists each championship's top three teams with an "All teams" button; every price shows the chance it implies (1 ÷ decimal odds, margin included). Betting closes on ESPN's date for the final, or the season's last day until the final is scheduled. Settled only when ESPN names a champion that is one of the listed teams. An open futures bet shows the price you got next to the price now, and can be cashed out by the same rule as game bets, using a price checked within the last 10 minutes. Each is stored as a `matches` row with `source = 'futures'` so the weekly game sync never touches it
- NFL season futures (`sync-nfl-futures` edge function, every 10 minutes, no API credits, `supabase/sql/nfl_futures.sql`): conference and division winners, #1 seed, to make the playoffs, regular-season win totals, seven awards (MVP, OPOY, DPOY, OROY, DROY, Comeback Player, Coach), nine stat leaders, and players' season milestones (passing yards and TDs, rushing yards and TDs, receiving yards, receptions: e.g. Over/Under 1499.5 rushing yards, one line per Kalshi threshold). The Odds API has none of these, so every market is priced from Kalshi, which lists every team or player still alive, except the stat leaders, which Kalshi does not offer and come from Polymarket. Each market names its source. A price is what a winning share costs to buy right now (a 40 cent share is odds of 2.50; the Under on a win total or milestone is the No share), and is only used when someone is selling below a dollar and buyers and sellers are within 10 cents. A pick that is still alive but has no such price is never given a made-up one: a near-certain winner nobody will sell (say the 49ers at 99 cents bid, no seller) is listed greyed out with the chance buyers are paying, and a too-thin market is listed at the end of the full list as not bettable (`matches.futures_held`). Picks are graded from the official result of the same Kalshi or Polymarket market, matched by team abbreviation or exact name, some before the season ends (an eliminated team loses at once). Everything pauses from kickoff until 5 hours after while NFL games are played (ESPN's scoreboard tells when), and a cron guard takes prices off the board if the sync stops for 35 minutes. Stored like the other futures (`source = 'futures'`, `sport_key = 'nflx:<type>:<name>'`); a Yes or Over/Under pick keeps the team in `player`, so two teams can share a parlay but two lines on one team cannot. Polymarket's stat-leader addresses are listed per season in the function and need updating each summer
- Leaderboard: this week / season / all time, everyone / friends / a league; ranked by profit, return % or win rate (the last two need 5 settled bets). Shown by username only
- Friends (by username) and private leagues (6-letter join code). Friends see each other's bets in a feed and can copy one into their slip at today's real price
- Most-picked: what all players are betting right now
- Head-to-head duels against a friend: Sunday ($100 of duel money), full week ($250) or pick'em against the spread. Duel bets use real spread/total/moneyline prices and never touch the bankroll; an opponent's picks stay hidden until kickoff
- Game info from ESPN (records, points per game, last five, injuries) on each game page
- Recent games for any player prop: tap a player's name to see a bar chart of the last 5, last 10 or all games this season against the current line
  (green over, red under, missed games shown as DNP). Alt lines recolor the chart when tapped; touchdown props show touchdowns per game.
  Game logs come from ESPN's free per-player feed, so this uses no API credits.
- Full injury report from ESPN for both teams: every player on the team's report (from the roster feed), each with the body part and the latest news note.
  Key players (quarterbacks, and anyone with props in that game) are listed first and called out on the game page strip; injured players are flagged
  (Q / D / OUT / IR) next to their props. Injured reserve and players ruled out for more than three weeks are grouped into one line. Free, no API credits.
- Notes and tags on bets, a tag filter in My Bets, and results by tag in Insights
- First-visit intro, on-screen pointers and a getting-started checklist
- Responsible play: daily stake limit, biggest bet, most parlay picks (enforced in the database; lowering is instant, raising waits a day), take-a-break lockout, a 7-day reality check, session reminder and weekly summary
- Push alerts for friend requests, duel challenges and duel results (the "Friends and duels" switch), sent by the same `notify` job
- Recovery code: a 12-character code made in Profile → Account, shown once and stored only as a hash; it resets a forgotten PIN once. No email or phone number is kept
- Sweat tab: open bets with the live ESPN score and where each stands (winner, spread and total; other markets show the score only). Parlays list every pick
- Closing line check: each settled single bet shows the price you got against the last recorded line before kickoff, with a summary in Insights (`get_closing_lines`, from `line_history`)
- Calculator (Profile): payout, break-even win rate and an odds converter; the bet slip also shows the break-even rate
- Emoji reactions on friends' bets, and a chat tab in each league (280 characters, rate limited; authors and the league creator can delete)
- A player's id is their credential and is never sent to other players; helpers that handle ids live in the non-exposed `priv` schema
- My Bets › Insights: profit by bet type, favorites vs underdogs, record by team, and plain-word findings, all from the player's own settled bets
- Reminders by web push (`sw.js`, `notify` edge function every 5 minutes): game starting, bet settled, new lines. On iPhone the site must be added to the Home Screen first. The push signing key is kept in Supabase Vault, never in this repo (the public key in the code is meant to be public)
- Sign-in screen on first open: create an account (player name + 4-digit PIN) or sign in; Profile has Sign out
- Keep or move an account without email: one-time transfer code (10 minutes), or a player name + 4-digit PIN (stored hashed; 5 wrong tries lock sign-in for 15 minutes)
- My Bets history with win rate and P/L
- Each device gets its own player (ID stored in localStorage), starting with $100 by default

Simulation only — no real money.

## How data flows

`supabase/functions/sync-nfl` is a Supabase Edge Function:
- **sync** (every 30 min via `pg_cron`; every 6h on days without an NFL kickoff; bets are still graded from ESPN on every run): game lines for all games into `matches`/`outcomes`, final scores, then grades
  every pending bet using ESPN box scores and pays out via `apply_outcome_results`.
- **event** (called by the page when a game is opened): every supported market for that game. Rate-limited per game and
  capped by a daily API-credit budget that counts only these per-game requests (`app_config.props_gameday_credit_budget`, 2000, on days with a kickoff;
  `props_daily_credit_budget`, 600, otherwise) with a monthly reserve (`quota_reserve`). Budget days run midnight to midnight US Eastern.
  Every morning at 14:07 UTC the `sync-nfl-preload` job (`preload` action) loads props and alt lines for each game kicking off that day,
  so they are ready before anyone opens a game. Schema and job in `supabase/sql/props_budget.sql`.

The page only reads `matches`/`outcomes` and calls `place_outcome_bet`, `get_my_bets` and the player functions.

## Security / secrets

The only key in this repo is the Supabase **publishable** key in `index.html`. It is designed to be public and only grants what Row Level Security allows:
- `matches` is read-only to the public.
- `players` and `bets` cannot be read or written directly; all changes go through server-side functions that validate input (e.g. a stake can't exceed your balance).

The Odds API key is stored only as the Supabase Edge Function secret `ODDS_API_KEY` — it is not in this repo.

Never commit the `service_role` / `sb_secret_...` key or the database password. `.gitignore` blocks `.env` files.
