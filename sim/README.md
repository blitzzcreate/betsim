# BetSim model (NBA, NFL, NHL, college basketball and football, soccer, MLB)

- `nba.js` plays a basketball game out possession by possession (NBA, and men's college basketball with its own constants: two 20-minute halves, ~68 possessions);
  `nbaprep.js` turns BetSim's data into its input and its results into prices and charts.
- `nhl.js` plays a hockey game out shot by shot (penalties and power plays, a pulled goalie late, empty-net goals, 3-on-3 overtime and the shootout,
  playoff overtime); `nhlprep.js` is its glue.
- `nfl.js` plays a football game out snap by snap (run or pass by down, distance and score, sacks, interceptions, fumbles, fourth-down
  choices, field goals by distance, punts, the clock, two-point tries, overtime), for the NFL and college football; `nflprep.js` is its glue.
- `soccer.js` plays a football match out minute by minute: goals come at a rate that depends on the score, the time and red cards, and each goal,
  assist, shot, card and corner goes to a player or a side (line-ups, substitutions). All numbers are the 90 minutes plus stoppage time, as bets settle.
- `mlb.js` plays a baseball game out batter by batter: the batting order against the starting pitcher, then the bullpen; steals, wild pitches,
  double plays, sacrifice flies and extra bases at real rates; extra innings with a runner on second.
- Long same-game parlays (over 6 picks, or a combination that came in under 30 times) don't get their chance by counting: `jointEst` in `nba.js` builds it up pick by pick. Against 180,000 to 240,000 games it is centred on the true discount; 9 in 10 prices were within about 15% for ten likely picks and within about 25% to 45% for ten mixed ones.
- `sports.js` puts every sport behind one interface (keyed by the odds feed's sport).
- `watch.js` lists a game's plays with the state after each one, for the watch room (browser only).

The same files run in the browser (Sweat, slip chart, duels) and in the `game-sim` and `sgp` edge functions (copies sit next to each function).

## What goes in

- Players' form: the last 20 games this season from ESPN box scores (NBA: `nba_box`; others: `sim_box`, filled by `game-sim`). Basketball: top 5 by starts
  and minutes start, up to 13 players a side. Football: the last 8 games; the quarterback the books post a passing line for
  (else the one who threw in the team's latest game), and every runner, receiver and kicker with recent touches. Hockey: the 18 skaters with the most ice time, and the goalie the books post a saves line for (else the team's busiest lately).
- Players ESPN lists as out, doubtful or suspended are left out.
- The real lines. Basketball: the main spread and total and the four main player prop markets (points, rebounds, assists, threes). Football: the main spread and total and the players' passing yards, attempts and completions, rushing yards and attempts,
  receiving yards and catches lines (a quarterback's attempts set his team's pass/run mix and his yards its yards per catch; a runner's carries set
  his share of runs and his yards his yards per carry; a receiver's catches his share of targets; attempts and carries together the team's plays).
  Yards-per-play levers only move yards between teammates, so the team's yards stay tied to the points the spread and total call for. Hockey: the moneyline,
  the main total and the players' shots on goal, points, goals, assists and goalie saves lines. `calibrate()` tunes team strength, pace and each
  player's share until the simulated chance of every one of those lines matches the market's no-vig chance. Player tuning moves shares only, so the
  team-level lines stay matched.

## What comes out

`simulate(game, n)` returns n simulated final scores and box scores. Any pick becomes a hit/miss/push per simulated game (`legHits`), so the chance
that several picks all win is counted directly from the same simulated games: that is how picks from one game move together.

Same-game price (`sgpPrice`): lift = chance all win ÷ (product of each pick's chance). Price = real prices multiplied ÷ lift × 0.98, never above the real prices multiplied.

## Backtest (2025-26 season and this season, ESPN data with DraftKings closing lines)

Game level, 1,425 games with lines:

| | Model | Actual |
|---|---|---|
| Margin spread (SD) | 13.9 | 14.1 |
| Total spread (SD) | 19.1 | 18.8 |
| Home win chance vs no-vig market | within about 0.025 | |

How often two picks win together compared with unrelated picks (1.00 = unrelated), 150 games:

| Pair | Model | Actual |
|---|---|---|
| Player points & his team wins | 1.09 | 1.08 |
| Player points & his team covers | 1.10 | 1.10 |
| Player points & game over | 1.14 | 1.16 |
| Player points & game under | 0.86 | 0.88 |
| Same player: points & rebounds | 1.18 | 1.18 |
| Same player: points & assists | 1.09 | 1.12 |
| Teammates' points | 0.92 | 0.97 |
| Opponents' points | 1.01 | 1.02 |

Live (200 games, home win, Brier score; lower is better): 0.187 after 12 minutes, 0.158 at 24, 0.125 at 36, 0.082 at 43, 0.051 at 46.

Known limits: teammates come out a little too negative (the cap at the real prices multiplied covers it), quarter and half markets aren't modelled,
and a player who gets hurt during a game keeps playing in the simulation until the box score stops him.

## College basketball backtest (2025-26 season, 400 games with DraftKings closing lines)

| | Model | Actual |
|---|---|---|
| Margin spread (SD) | 12.1 | 12.4 |
| Total spread (SD) | 17.4 | 17.0 |
| Home win chance vs no-vig market | within about 0.019 | |

## NHL backtest (2025-26 and this season, ESPN data with DraftKings closing lines)

Game level, 400 games: home win chance within 0.012 of the no-vig moneyline on average and the over within 0.012 of the no-vig total (both tuned);
games going to overtime 23.4% (actual 23.7%); home −1.5 puck line 0.356 (market 0.374, actual 0.353), which the model isn't tuned to.

Player lines, 80 games with stand-in lines (each player's own hit rate over a line near his median, as real prop lines aren't in ESPN's history):
tuned chances within 0.02–0.04 of the target. How picks move together:

| | Model | Independent | Actual |
|---|---|---|---|
| Player 1+ point & his team wins | 0.252 | 0.205 | 0.260 |
| Player scores & his team wins | 0.126 | 0.099 | 0.120 |
| Two teammates each 1+ point | 0.180 | 0.161 | 0.184 |
| Two opponents each 1+ point | 0.163 | 0.163 | 0.153 |

Live (150 games, home win, Brier score): 0.196 after the 1st period, 0.135 after the 2nd, 0.113 at 50 minutes, 0.085 at 58.

On this week's real NFL lines (two games, 34 and 35 two-way lines each, players' lines included) the tuned model's chances were within 0.019
and 0.022 of the no-vig prices on average.

## NFL backtest (2025-26 and this season, ESPN data with DraftKings closing lines)

194 games. The spread and total are tuned: the home cover chance is within 0.014 of the no-vig spread price on average and the over within 0.013;
home win chance within 0.019 of the no-vig moneyline, which it isn't tuned to. Spread of results around the line: margin 12.2 points (actual 11.6),
total 13.2 (actual 13.3); 7.3% of games go to overtime.

Each simulated game draws the night's passing for each offense and one both offenses share (defenses, conditions), applied to yards per catch
between the 20s: a big passing day moves the ball and wins games, and both passing games can go big together, without every yard turning into points.
Each offense also draws its red-zone finishing for the night (yards inside the 20), so two teams that move the ball equally well can still
score differently, and the second-half shift toward running when ahead (and passing when behind) is mild.

Player lines, with stand-in lines (each player's own hit rate over a line near his median, as real prop lines aren't in ESPN's history): tuned chances
within 0.03–0.05 of the target. How picks move together (chance both hit ÷ product of each):

| | Model | Actual |
|---|---|---|
| QB passing yards over & his team wins | 1.12 | 1.11 |
| QB passing yards over & an opponent receiver's yards over | 1.05 | 1.11 |
| QB passing yards over & his top receiver's yards over | 1.41 | 1.38 |
| QB passing yards over & his running back's rushing yards over | 0.93 | 0.95 |
| Two teammates' receiving yards over | 0.96 | 0.95 |
| Running back's rushing yards over & his team wins | 1.28 | 1.27 |
| Receiver's catches over & his team wins | 0.99 | 1.00 |
| QB passing yards over & the game total over | 1.31 | 1.21 |
| Running back's rushing yards over & the game total over | 1.10 | 1.11 |
| Receiver's yards over & the game total over | 1.14 | 1.13 |
| Receiver's catches over & the game total over | 1.08 | 1.12 |

December 2026: each offense also draws its running for the night (`runSd`, yards per carry between the 20s), with a little less passing
noise. Before, high-scoring games came almost only from big passing nights; now some come from big running nights, as in real games.
Summed over the eleven pairs above, the gap to real games fell from 0.42 to 0.33 (QB passing yards & total over 1.34 → 1.31, rushing yards & total
over 1.07 → 1.10). The cost: margins spread a little wider (12.7 points against 11.6 actual; the spread itself is still tuned to the market).
The QB-and-total pair is still priced somewhat low (more lift than real); the settings that close the rest of it widen the margin further, raise the
total's spread, or cut the link between the two passing games. Shared running noise (`gameRunSd`) was tried and left off: it overshoots
rushing yards & total over and widens the total.
## College football backtest (2026 season, 435 FBS games with DraftKings closing lines)

Player inputs only from earlier games that season; stand-in player lines as for the NFL. December 2026 settings (`NCAAF`): each offense's
running night (`runSd` 0.2), less passing noise (0.08 own and shared), and each team's form for the night (`formSd` 0.04), as
college margins spread wider than the NFL's. Before → now:

| | Before | Now | Actual |
|---|---|---|---|
| Margin spread (SD) | 12.8 | 14.5 | 15.6 |
| Total spread (SD) | 14.3 | 15.4 | 15.0 |
| Home win chance vs no-vig moneyline (not tuned) | 0.036 | 0.024 | |
| QB passing yards over & game total over | 1.34 | 1.27 | 1.26 |
| Running back's rushing yards over & game total over | 1.05 | 1.12 | 1.16 |
| Running back's rushing yards over & his team wins | 1.22 | 1.28 | 1.27 |
| QB passing yards over & his team wins | 1.06 | 1.02 | 1.05 |
| Receiver's yards over & his team wins | 1.05 | 1.03 | 0.99 |
| QB passing yards over & his top receiver's yards over | 1.44 | 1.44 | 1.39 |
| QB passing yards over & his running back's rushing yards over | 0.93 | 0.89 | 0.90 |

Summed over all the pairs, the gap to real games fell from 0.50 to 0.27. College box scores have no targets: they are estimated
from catches (`teamModel`).

## Cost

About 53 µs per simulated game. Building a game's model takes about 0.6 s; a same-game quote simulates 6,000 games (about 0.3 s).
An edge worker gets about 2 s of CPU over its whole life, shared by every call it answers, so `game-sim` hands each model to `game-build`,
where a worker does one piece and ends; a long tuning pauses between rounds and carries on in the next worker (same seeds, same result).

## Copying to the edge functions

Edit the files here, never the copies in `supabase/functions/`. Then, from the repo root:

- `node scripts/sync-sim.mjs` copies them to `game-sim` and `sgp`.
- `node scripts/sync-sim.mjs --check` changes nothing; it lists any copy that differs and fails if there is one. GitHub runs it on every push and pull request.

`nba-sim` still has older versions of `nba.js` and `nbaprep.js` and isn't covered; the script says why.

## Deploying game-sim, game-build and sgp

Since December 2026 the deployed `game-sim`, `game-build` and `sgp` functions are one-line loaders that import
`supabase/functions/<name>/index.ts` (`game-build` imports game-sim's) from this repo on GitHub at one pinned commit. To ship a change: push it, then redeploy the
loader with the new commit hash. A change pushed without a redeploy does not reach the server.

`sync-nfl` and `live` are deployed the same way since 28 December 2026, each importing its own `index.ts` (which brings in its `lib.ts`).

## Accuracy check

`game-sim` with `{ action: 'check' }` (scheduled every 10 minutes per sport) grades every finished game the model covered: each
main line at its closing value (spread and total from the last line recorded before the start, other lines their last version
before it) against the final score and box score, and every pair of those lines. Results are in `model_check_lines` and
`model_check_pairs`; `get_model_accuracy(days)` summarises them and Profile → Model accuracy shows it.

## Cricket (`cricket.js`, T20 and one-day matches)

No random simulation: from the balls left, wickets down and runs needed, every score an innings can end on is worked out exactly.
`cricket-tables.json` holds how often a ball goes for each number of runs or a wicket (Cricsheet records, ODC-By, matches before 2025:
1.9 million chase balls; T20 first innings from the Pakistan Super League; one-day first innings from chases needing 4.3 to 6.6 an over).
Before a match it is tuned to the market's no-vig winner (and total, when one is posted), so it adds likely scores and live chances,
not an opinion on the winner. Not used for Tests, T10 or The Hundred.

Chases in 2025-26, none used to build it, without telling it anything about the teams (Brier score, lower is better):

| | T20 (2,624 matches) | One-day (386 matches) | Always the average |
|---|---|---|---|
| Start of the chase | 0.201 | 0.194 | 0.250 |
| Halfway (10 / 30 overs) | 0.115 | 0.105 | 0.250 |
| Late (18 / 45 overs) | 0.061 | 0.083 | 0.23-0.25 |

Calibration on those T20 chases (said -> happened): 25 -> 25, 35 -> 41, 45 -> 47, 55 -> 52, 65 -> 68, 75 -> 74, 85 -> 80, 97 -> 96.
First innings, 77 Pakistan Super League matches from 2025-26: at 10 overs the final score was in the 80% range 79% of the time,
off by 18 runs on average. Women's matches: the same ball tables with a lower typical score; not tested on their own.

## Soccer

**What it is tuned to.** The no-vig win, draw and win prices and the main total, matched exactly (the chance of every score is worked out without
simulation: three levers, one per side's goals and one for how open a level match stays), total corners when posted, and the players' lines: scorer,
shots, shots on target, assists and cards. Those are one-sided, so a usual margin is taken off first (7% for shots, 13-15% for the rest). Players
without a line keep their size next to the ones with one. Form: up to 20 matches per player across seasons (clubs and national teams apart), pulled
toward an ordinary player's in the same position. ESPN's line-ups replace the guess about an hour before the start.

**Constants** (`FIT`, and the time profile) are measured on 7,000 matches of 2025 and 2026 in 16 competitions.

**Backtest.** Matches with a closing line; the model saw the closing result and total prices and each player's earlier matches only, no player lines.

| 2,422 matches | Model | Happened |
|---|---|---|
| Draw | 24.2% | 24.6% |
| Home side ahead at half-time | 34.9% | 35.4% |
| Both teams score | 57.7% | 57.1% |
| Over 1.5 / over 3.5 goals | 78.7% / 33.7% | 79.1% / 35.0% |
| Home side by 2 or more | 22.9% | 23.2% |
| Home side scores first | 52.5% | 52.5% |
| Exactly 1-1 / 0-0 / 1-0 | 11.2% / 5.3% / 8.8% | 10.7% / 5.4% / 8.5% |
| Over 9.5 corners | 54.2% | 53.4% |

| 2,775 matches, 77,681 players, line-ups known | Model | Happened |
|---|---|---|
| Scores | 9.1% | 9.0% |
| Assists | 6.9% | 6.6% |
| 3+ shots | 10.6% | 10.9% |
| 1+ shot on target | 24.5% | 24.4% |
| Booked | 13.5% | 14.0% |

How much more often two picks land together than separate chances would say (1.00 = unrelated):

| Pair | Model | Happened |
|---|---|---|
| Top scorer scores & his team wins | 1.41 | 1.39 |
| Top scorer scores & over 2.5 | 1.33 | 1.32 |
| Top scorer scores & team scores 2+ | 1.55 | 1.55 |
| Assist & team-mate scores | 1.64 | 1.62 |
| Both teams score & over 2.5 | 1.41 | 1.41 |

During a match (4,840 matches replayed from their goals and red cards): the home side's chance was 44.5 / 44.1 / 43.9% at the 48th, 65th and 80th
minute and it won 43.8 / 43.8 / 43.9%; when the model said over 90% it won 97.3% (model 97.1%).

Known gaps: no weather, referee names, injuries before line-ups or motivation beyond what the lines carry; extra time and shootouts aren't played.

## MLB

**What it is tuned to.** The no-vig moneyline and main total, then the players' lines: hits, total bases, home runs, walks, strikeouts and steals for
batters; strikeouts, outs, hits allowed and walks for starting pitchers. The winner and the total come first when lines disagree. Runs, RBIs and
earned runs aren't tuned: they follow from the game. Form: up to 100 games per player across seasons, pulled toward the league average. The starter
is the pitcher the books post lines for, else ESPN's probable; the batting order is ESPN's once posted, else the batters with lines.

**Constants** (`LG`, `FIT`) are measured on every play of 2,362 games of the 2026 season.

**Backtest**, 1,436 games of 2026 with a closing moneyline and total; players' earlier games only, no player lines (so these are looser than in use).
The constants come from the same season; the players' numbers don't look ahead.

| | Model | Happened |
|---|---|---|
| Home team wins | 53.1% | 52.6% |
| Home team by 2+ / away team by 2+ | 35.8% / 35.1% | 35.7% / 36.4% |
| First five innings: home leads / tied | 44.6% / 15.4% | 45.5% / 14.7% |
| A run in the first inning | 50.7% | 51.5% |
| Batter: a hit / two or more | 60.9% / 21.8% | 60.4% / 21.5% |
| Batter: home run / an RBI / a run | 11.7% / 30.2% / 37.8% | 11.9% / 29.4% / 37.8% |
| Batter: 2+ total bases / strikes out | 35.3% / 61.6% | 35.1% / 61.2% |
| Starter: 6+ strikeouts / 18+ outs | 34.2% / 37.1% | 34.9% / 36.3% |
| Starter: 6+ hits / 3+ earned runs | 35.9% / 40.6% | 36.4% / 41.3% |

How much more often two picks land together (1.00 = unrelated):

| Pair | Model | Happened |
|---|---|---|
| Home run & his team wins | 1.28 | 1.29 |
| Home run & over | 1.33 | 1.28 |
| RBI & the batter ahead scores | 1.38 | 1.42 |
| 2+ total bases & an RBI, same batter | 1.86 | 1.86 |
| Starter 6+ strikeouts & his team wins | 1.14 | 1.10 |
| Starter 18+ outs & under | 1.34 | 1.26 |
| Leads after five & wins | 1.54 | 1.57 |

During a game (start of the 4th, 7th and 9th): said under 10% -> won 2.8%, 10-30 -> 16%, 30-50 -> 39%, 50-70 -> 58%, 70-90 -> 82%, over 90 -> 97.5%.

Known gaps: a starter's outs run about 2% long; no left/right matchups, named relievers, ballpark or weather beyond what the total carries.
