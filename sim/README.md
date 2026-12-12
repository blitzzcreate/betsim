# BetSim model (NBA)

`nba.js` plays an NBA game out possession by possession; `nbaprep.js` turns BetSim's data into the simulator's input and its results into prices and charts.
The same two files run in the browser (Sweat, slip chart, duels) and in the `nba-sim` and `sgp` edge functions (copies sit next to each function).

## What goes in

- Players' form: the last 20 games this season from ESPN box scores (`nba_box`, filled by `nba-sim`). Top 5 by starts and minutes start; up to 13 players a side.
- Players ESPN lists as out, doubtful or suspended are left out.
- The real lines: the main spread, total and the four main player prop markets (points, rebounds, assists, threes). `calibrate()` tunes team strength,
  pace and each player's share until the simulated chance of every one of those lines matches the market's no-vig chance.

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

## Cost

About 53 µs per simulated game. Building a game's model takes about 0.6 s; a same-game quote simulates 6,000 games (about 0.3 s).
Edge functions get about 2 s of CPU a call, so `nba-sim` builds one game per run.
