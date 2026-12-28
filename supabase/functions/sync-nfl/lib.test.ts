import * as L from "./lib.ts";
import { done, eq } from "../../tests/check.ts";

// ---------- a game's context, and a shorthand for grading one pick ----------
const HOME = "Kansas City Chiefs", AWAY = "Buffalo Bills", K = L.norm(HOME), B = L.norm(AWAY);
const ctx = (sport: string, home: number, away: number, x: Partial<L.Ctx> = {}): L.Ctx =>
  ({ sport: L.SPORTS[sport], home: HOME, away: AWAY, final: { home, away }, periods: null, stats: null, tds: null, scoring: null, expired: false, ...x });
const o = (market_key: string, label: string, point: number | null = null, player: string | null = null) => ({ market_key, label, point, player });
const each = (c: L.Ctx, rows: [string, string, number | null, string | null, string | null][], what: string) => { for (const [k, l, p, who, want] of rows) eq(L.grade(o(k, l, p, who), c), want, `${what}: ${k} ${who ?? ""} ${l} ${p ?? ""}`); };

// ---------- final score: moneyline, spread, total, team total ----------
const g = ctx("nfl", 27, 24);
each(g, [
  ["h2h", HOME, null, null, "won"], ["h2h", AWAY, null, null, "lost"],
  ["spreads", HOME, -2.5, null, "won"], ["spreads", HOME, -3.5, null, "lost"], ["spreads", HOME, -3, null, "void"],
  ["spreads", AWAY, 2.5, null, "lost"], ["spreads", AWAY, 3.5, null, "won"], ["spreads", AWAY, 3, null, "void"],
  ["alternate_spreads", HOME, -7.5, null, "lost"], ["alternate_spreads", AWAY, 10, null, "won"],
  ["totals", "Over", 50.5, null, "won"], ["totals", "Under", 50.5, null, "lost"], ["totals", "Over", 51.5, null, "lost"], ["totals", "Under", 51.5, null, "won"],
  ["totals", "Over", 51, null, "void"], ["totals", "Under", 51, null, "void"], ["alternate_totals", "Over", 44.5, null, "won"],
  ["team_totals", "Over", 26.5, HOME, "won"], ["team_totals", "Under", 24.5, AWAY, "won"], ["team_totals", "Over", 24, AWAY, "void"], ["alternate_team_totals", "Over", 30.5, HOME, "lost"],
  ["odd_even", "Odd", null, null, "won"], ["odd_even", "Even", null, null, "lost"], ["btts", "Yes", null, null, "won"], ["btts", "No", null, null, "lost"],
  ["correct_score", `${HOME}:27|${AWAY}:24`, null, null, "won"], ["correct_score", `${HOME}:24|${AWAY}:27`, null, null, "lost"],
  ["h2h", "Some Other Team", null, null, "void"],
], "27-24");
eq(L.grade({ ...o("spreads", HOME), point: "-3.0" }, g), "void", "a line that arrives as text still pushes");
each(ctx("nfl", 20, 20), [["h2h", HOME, null, null, "void"], ["h2h", AWAY, null, null, "void"], ["h2h_3_way", HOME, null, null, "lost"], ["h2h_3_way", "Draw", null, null, "won"], ["spreads", HOME, 0, null, "void"], ["spreads", AWAY, 0.5, null, "won"]], "tie");

// ---------- halves, quarters, periods, innings ----------
const q = ctx("nfl", 30, 27, { periods: { home: [7, 3, 0, 17, 3], away: [0, 10, 7, 10, 0] } }); // 10-10 at half, 27-27, won in overtime
each(q, [
  ["h2h_q1", HOME, null, null, "won"], ["spreads_q1", AWAY, 7, null, "void"], ["totals_q1", "Under", 7.5, null, "won"], ["totals_q2", "Over", 13, null, "void"],
  ["h2h_h1", HOME, null, null, "void"], ["h2h_3_way_h1", "Draw", null, null, "won"], ["h2h_3_way_h1", HOME, null, null, "lost"], ["totals_h1", "Over", 19.5, null, "won"],
  ["totals_h2", "Over", 36.5, null, "won"], ["h2h_h2", HOME, null, null, "won"], ["totals_q4", "Over", 27.5, null, "lost"], ["team_totals_h1", "Under", 10.5, AWAY, "won"],
  ["alternate_spreads_h1", AWAY, -0.5, null, "lost"],
  ["overtime", "Yes", null, null, "won"], ["overtime", "No", null, null, "lost"],
  ["halftime_fulltime", `Draw/${HOME}`, null, null, "won"], ["halftime_fulltime", `${HOME}/${HOME}`, null, null, "lost"],
], "overtime game");
eq(L.grade(o("totals_h1", "Over", 20.5), g), null, "no line score yet: wait");
eq(L.grade(o("totals_h1", "Over", 20.5), { ...g, expired: true }), "void", "no line score after 3 days: refund");
const cbb = ctx("ncaab", 80, 78, { periods: { home: [30, 40, 10], away: [35, 35, 8] } });
each(cbb, [["h2h_h1", AWAY, null, null, "won"], ["totals_h1", "Over", 64.5, null, "won"], ["totals_h2", "Over", 92.5, null, "won"], ["overtime", "Yes", null, null, "won"]], "college basketball halves");
const nhl = ctx("nhl", 3, 2, { periods: { home: [1, 0, 1, 0, 1], away: [1, 1, 0, 0, 0] } });
each(nhl, [["h2h", HOME, null, null, "won"], ["spreads", HOME, -1.5, null, "lost"], ["totals", "Under", 5.5, null, "won"], ["totals", "Over", 5, null, "void"], ["h2h_3_way_p1", "Draw", null, null, "won"], ["h2h_p1", HOME, null, null, "void"], ["totals_p2", "Over", 0.5, null, "won"], ["h2h_p3", HOME, null, null, "won"]], "shootout win");
const mlb = ctx("mlb", 4, 2, { periods: { home: [0, 0, 2, 0, 0, 1, 1, 0], away: [1, 0, 1, 0, 0, 0, 0, 0, 0] } }); // no bottom of the 9th
each(mlb, [["h2h_1st_3_innings", HOME, null, null, "void"], ["h2h_1st_5_innings", HOME, null, null, "void"], ["totals_1st_5_innings", "Under", 4.5, null, "won"], ["h2h_1st_7_innings", HOME, null, null, "won"], ["totals_1st_1_innings", "Over", 0.5, null, "won"], ["spreads", HOME, -1.5, null, "won"], ["spreads", AWAY, 2, null, "void"]], "innings");
eq(L.grade(o("totals_1st_7_innings", "Under", 9.5), ctx("mlb", 3, 1, { periods: { home: [1, 1, 1, 0, 0], away: [0, 0, 1, 0, 0] } })), "void", "called after 5: first 7 innings refunded");

// ---------- football player props, from an ESPN summary ----------
const grp = (name: string, keys: string[], athletes: [string, string[], any?][]) => ({ name, keys, athletes: athletes.map(([displayName, stats, x], i) => ({ athlete: { displayName, id: String(i + 1) }, stats, ...x })) });
const comp = (completed: boolean, home: number[], away: number[]) => ({ competitions: [{ status: { type: { completed } }, competitors: [{ homeAway: "home", linescores: home.map((v) => ({ displayValue: String(v) })) }, { homeAway: "away", linescores: away.map((v) => ({ displayValue: String(v) })) }] }] });
const td = (team: string, period: number, text: string) => ({ team: { displayName: team }, period: { number: period }, scoringType: { name: "touchdown" }, text });
const fbSum = {
  header: comp(true, [7, 10, 0, 10], [0, 10, 7, 7]),
  boxscore: { players: [
    { team: { displayName: HOME }, statistics: [
      grp("passing", ["completions/passingAttempts", "passingYards", "passingTouchdowns", "interceptions"], [["Patrick Mahomes II", ["22/30", "275", "2", "1"]]]),
      grp("rushing", ["rushingAttempts", "rushingYards", "rushingTouchdowns", "longRushing"], [["Isiah Pacheco", ["15", "62", "1", "14"]], ["Patrick Mahomes II", ["3", "-4", "0", "2"]]]),
      grp("receiving", ["receptions", "receivingYards", "receivingTouchdowns", "longReception"], [["Travis Kelce", ["7", "75", "2", "31"]], ["Isiah Pacheco", ["2", "9", "0", "6"]]]),
      grp("kicking", ["fieldGoalsMade/fieldGoalAttempts", "extraPointsMade/extraPointAttempts", "totalKickingPoints"], [["Harrison Butker", ["1/2", "3/3", "6"]]]) ] },
    { team: { displayName: AWAY }, statistics: [
      grp("passing", ["completions/passingAttempts", "passingYards"], [["Josh Allen", ["20/30", "210"]], ["Mitch Trubisky", ["1/2", "12"]]]),
      grp("receiving", ["receptions", "receivingYards", "longReception"], [["Khalil Shakir", ["5", "60", "22"]]]) ] }] },
  scoringPlays: [td(HOME, 1, "Travis Kelce 12 Yd pass from Patrick Mahomes (Harrison Butker Kick)"), td(AWAY, 2, "James Cook 1 Yd Rush (Tyler Bass Kick)"),
    { team: { displayName: HOME }, period: { number: 2 }, scoringType: { name: "field-goal" }, text: "Harrison Butker 44 Yd Field Goal" },
    td(HOME, 4, "Isiah Pacheco 5 Yd Rush (Harrison Butker Kick)"), td(HOME, 4, "Travis Kelce 31 Yd pass from Patrick Mahomes (Harrison Butker Kick)")],
};
const fb = ctx("nfl", 27, 24, L.contextFrom(fbSum) as Partial<L.Ctx>);
each(fb, [
  ["player_pass_yds", "Over", 274.5, "Patrick Mahomes", "won"], ["player_pass_yds", "Under", 274.5, "Patrick Mahomes", "lost"], ["player_pass_yds", "Over", 275, "Patrick Mahomes", "void"], ["player_pass_yds_alternate", "Over", 300.5, "Patrick Mahomes", "lost"],
  ["player_pass_completions", "Over", 21.5, "Patrick Mahomes", "won"], ["player_pass_attempts", "Under", 30.5, "Patrick Mahomes", "won"], ["player_pass_interceptions", "Over", 0.5, "Patrick Mahomes", "won"],
  ["player_rush_yds", "Under", -3.5, "Patrick Mahomes", "won"], ["player_rush_yds", "Over", 61.5, "Isiah Pacheco", "won"], ["player_rush_yds", "Over", 62, "Isiah Pacheco", "void"],
  ["player_rush_reception_yds", "Over", 70.5, "Isiah Pacheco", "won"], ["player_pass_rush_yds", "Over", 271.5, "Patrick Mahomes", "lost"], ["player_receptions", "Over", 7, "Travis Kelce", "void"], ["player_reception_longest", "Over", 30.5, "Travis Kelce", "won"],
  ["player_field_goals", "Over", 1.5, "Harrison Butker", "lost"], ["player_kicking_points", "Under", 6.5, "Harrison Butker", "won"],
  ["player_anytime_td", "Yes", null, "Travis Kelce", "won"], ["player_anytime_td", "Yes", null, "Khalil Shakir", "lost"], ["player_anytime_td", "Yes", null, "James Cook", "won"], ["player_anytime_td", "No", null, "Travis Kelce", "lost"],
  ["player_1st_td", "Yes", null, "Travis Kelce", "won"], ["player_1st_td", "Yes", null, "Isiah Pacheco", "lost"], ["player_last_td", "Yes", null, "Travis Kelce", "won"], ["player_last_td", "Yes", null, "James Cook", "lost"],
  ["player_tds_over", "Over", 1.5, "Travis Kelce", "won"], ["player_tds_over", "Over", 1.5, "Isiah Pacheco", "lost"], ["player_anytime_td_q1", "Yes", null, "Travis Kelce", "won"], ["player_anytime_td_h1", "Yes", null, "Isiah Pacheco", "lost"],
  ["player_1st_td", "Yes", null, "No Touchdown Scorer", "lost"],
  ["player_pass_longest_completion", "Over", 30.5, "Patrick Mahomes", "won"], ["player_pass_longest_completion", "Over", 10.5, "Josh Allen", "void"], // two passers: can't tell whose it was
  ["first_team_to_score", HOME, null, null, "won"], ["last_team_to_score", AWAY, null, null, "lost"], ["total_tds", "Over", 3.5, null, "won"], ["total_tds", "Over", 4, null, "void"], ["longest_td_yds", "Over", 30.5, null, "won"], ["total_td_yds", "Under", 49.5, null, "won"],
], "football props");
for (const k of ["player_reception_yds", "player_rush_yds", "player_anytime_td", "player_1st_td"]) for (const l of k.endsWith("td") ? ["Yes", "No"] : ["Over", "Under"]) eq(L.grade(o(k, l, k.endsWith("td") ? null : 40.5, "Rashee Rice"), fb), "void", `never played: ${k} ${l} refunded`);
eq(L.grade(o("player_pass_yds", "Over", 250.5, "Patrick Mahomes"), g), null, "no box score yet: wait");
eq(L.grade(o("player_pass_yds", "Over", 250.5, "Patrick Mahomes"), { ...g, expired: true }), "void", "no box score after 3 days: refund");
const none = ctx("nfl", 3, 0, { stats: new Map(), scoring: [], tds: [] });
each(none, [["player_1st_td", "Yes", null, "No Touchdown Scorer", "won"], ["total_tds", "Under", 0.5, null, "won"], ["first_team_to_score", HOME, null, null, "void"]], "no touchdowns");
eq(L.contextFrom({ ...fbSum, header: comp(false, [7], [0]) }), {}, "a game still on gives nothing to grade from");

// ---------- basketball ----------
const hoop = ["minutes", "points", "fieldGoalsMade-fieldGoalsAttempted", "threePointFieldGoalsMade-threePointFieldGoalsAttempted", "rebounds", "assists", "steals", "blocks", "turnovers"];
const nbaSum = (first: any) => ({ header: comp(true, [30, 25, 20, 25], [28, 22, 26, 20]), plays: [{ scoringPlay: false, text: "Jump ball" }, first],
  boxscore: { players: [{ team: { displayName: HOME }, statistics: [{ keys: hoop, athletes: [
    { athlete: { displayName: "Nikola Jokić", id: "1" }, stats: ["36", "27", "10-17", "2-5", "12", "10", "1", "1", "3"] },
    { athlete: { displayName: "Jamal Murray", id: "2" }, stats: ["34", "10", "4-15", "0-6", "4", "10", "0", "0", "2"] },
    { athlete: { displayName: "Bench Guy", id: "3" }, didNotPlay: true, stats: [] }] }] }] } });
const nba = ctx("nba", 100, 96, L.contextFrom(nbaSum({ scoringPlay: true, type: { text: "Jump Shot" }, participants: [{ athlete: { id: "2" } }] })) as Partial<L.Ctx>);
each(nba, [
  ["player_points", "Over", 26.5, "Nikola Jokic", "won"], ["player_points", "Over", 27, "Nikola Jokic", "void"], ["player_points_alternate", "Over", 29.5, "Nikola Jokic", "lost"], ["player_threes", "Under", 2.5, "Nikola Jokic", "won"], ["player_threes", "Over", 0.5, "Jamal Murray", "lost"],
  ["player_points_rebounds_assists", "Over", 48.5, "Nikola Jokic", "won"], ["player_points_rebounds_assists", "Under", 49, "Nikola Jokic", "void"], ["player_blocks_steals", "Over", 1.5, "Nikola Jokic", "won"], ["player_field_goals", "Under", 10.5, "Nikola Jokic", "won"],
  ["player_double_double", "Yes", null, "Jamal Murray", "won"], ["player_triple_double", "Yes", null, "Nikola Jokic", "won"], ["player_triple_double", "Yes", null, "Jamal Murray", "lost"], ["player_triple_double", "No", null, "Jamal Murray", "won"],
  ["player_first_basket", "Yes", null, "Jamal Murray", "won"], ["player_first_basket", "Yes", null, "Nikola Jokic", "lost"],
  ["player_points", "Over", 4.5, "Bench Guy", "void"], ["player_points", "Under", 4.5, "Bench Guy", "void"], ["player_double_double", "No", null, "Bench Guy", "void"], ["player_first_basket", "Yes", null, "Bench Guy", "void"], ["player_points", "Under", 4.5, "Not On Roster", "void"],
  ["overtime", "No", null, null, "won"], ["h2h_h1", HOME, null, null, "won"], ["spreads_q3", HOME, 6, null, "void"],
], "basketball");
const ft = ctx("nba", 100, 96, L.contextFrom(nbaSum({ scoringPlay: true, type: { text: "Free Throw - 1 of 2" }, participants: [{ athlete: { id: "2" } }] })) as Partial<L.Ctx>);
eq(L.grade(o("player_first_basket", "Yes", null, "Jamal Murray"), ft), "void", "first points were free throws: refunded");

// ---------- baseball and hockey ----------
const bat = ["atBats", "hits", "runs", "RBIs", "homeRuns", "walks", "strikeouts"], arm = ["fullInnings.partInnings", "hits", "earnedRuns", "walks", "strikeouts"];
const ml = ctx("mlb", 5, 3, L.contextFrom({ header: comp(true, [5], [3]), boxscore: { players: [{ team: { displayName: HOME }, statistics: [
  { type: "batting", keys: bat, athletes: [{ athlete: { displayName: "Bobby Witt Jr." }, stats: ["4", "2", "1", "2", "1", "0", "1"] }] },
  { type: "pitching", keys: arm, athletes: [{ athlete: { displayName: "Cole Ragans" }, stats: ["5.2", "4", "2", "1", "8"] }] }] }] } }) as Partial<L.Ctx>);
each(ml, [
  ["batter_hits", "Over", 1.5, "Bobby Witt Jr", "won"], ["batter_hits", "Over", 2, "Bobby Witt Jr", "void"], ["batter_home_runs", "Over", 0.5, "Bobby Witt", "won"], ["batter_hits_runs_rbis", "Under", 4.5, "Bobby Witt", "lost"], ["batter_walks", "Over", 0.5, "Bobby Witt", "lost"],
  ["pitcher_outs", "Over", 16.5, "Cole Ragans", "won"], ["pitcher_outs", "Over", 17.5, "Cole Ragans", "lost"], ["pitcher_strikeouts", "Over", 8, "Cole Ragans", "void"], ["pitcher_earned_runs", "Under", 2.5, "Cole Ragans", "won"],
  ["batter_hits", "Under", 0.5, "Scratched Guy", "void"], ["pitcher_strikeouts", "Under", 5.5, "Scratched Guy", "void"],
], "baseball");
const hk = ctx("nhl", 3, 2, L.contextFrom({ header: comp(true, [1, 1, 1], [1, 1, 0]), boxscore: { players: [{ team: { displayName: HOME }, statistics: [
  grp("forwards", ["goals", "assists", "shotsTotal", "blockedShots"], [["Connor McDavid", ["1", "1", "4", "0"]]]), grp("defenses", ["goals", "assists", "shotsTotal", "blockedShots"], [["Evan Bouchard", ["0", "1", "2", "3"]]]),
  grp("goalies", ["saves", "shotsAgainst", "timeOnIce"], [["Stuart Skinner", ["25", "27", "60:00"]], ["Calvin Pickard", ["0", "0", "0:00"]]])] }] } }) as Partial<L.Ctx>);
each(hk, [
  ["player_goal_scorer_anytime", "Yes", null, "Connor McDavid", "won"], ["player_goal_scorer_anytime", "Yes", null, "Evan Bouchard", "lost"], ["player_points", "Over", 1.5, "Connor McDavid", "won"], ["player_points", "Over", 1, "Evan Bouchard", "void"],
  ["player_shots_on_goal", "Under", 4.5, "Connor McDavid", "won"], ["player_blocked_shots", "Over", 2.5, "Evan Bouchard", "won"], ["player_total_saves", "Over", 24.5, "Stuart Skinner", "won"], ["player_total_saves", "Under", 20.5, "Calvin Pickard", "void"],
  ["player_goals", "Under", 0.5, "Healthy Scratch", "void"],
], "hockey");
const net = (...goalies: [string, string[]][]) => ctx("nhl", 3, 2, { stats: L.boxStats({ boxscore: { players: [{ team: { displayName: HOME }, statistics: [grp("forwards", ["goals", "timeOnIce"], [["Some Skater", ["0", "15:10"]]]), grp("goalies", ["saves", "shotsAgainst", "timeOnIce"], goalies)] }] } }) });
const nets = net(["Never In", ["0", "0", "0:00"]], ["Short Shift", ["0", "0", "0:45"]], ["Pulled Early", ["0", "2", "3:12"]], ["Starter", ["25", "27", "60:00"]]);
eq(["Never In", "Short Shift", "Pulled Early", "Starter", "Not Listed"].map((p) => [L.neverCameIn(o("player_total_saves", "Under", 20.5, p), nets), L.grade(o("player_total_saves", "Under", 20.5, p), nets)]), [[true, "void"], [false, "won"], [false, "won"], [false, "lost"], [false, "void"]], "goalies: only one with no time on ice and no shots faced never came in");
eq(L.neverCameIn(o("player_goals", "Under", 0, "Some Skater"), nets), false, "a skater's pick is never taken for a goalie's");

// ---------- what may be offered: only markets that can be settled ----------
for (const [k, s, w] of [["spreads", "nfl", true], ["player_pass_yds_q1", "nfl", false], ["player_anytime_td_q1", "nfl", true], ["totals_q1", "ncaab", false], ["totals_h1", "ncaab", true], ["h2h_3_way", "nhl", false], ["h2h_3_way_p1", "nhl", true], ["player_first_goal_scorer", "nhl", false], ["player_power_play_points", "nhl", false], ["h2h_1st_5_innings", "mlb", true], ["totals_q1", "mlb", false], ["player_first_basket", "nba", true]] as const) eq(L.supported(k, L.SPORTS[s]), w, `offered: ${s} ${k}`);

// ---------- cash out while the game is on: picks already decided ----------
const on = (x: Partial<L.Ctx>, h = 14, a = 10) => ctx("nfl", h, a, x), D = (c: L.Ctx, period: number, ...r: Parameters<typeof o>) => L.decidedNow(o(...r), c, period);
const mid = on({ periods: { home: [7, 7], away: [10, 0] }, stats: fb.stats, tds: fb.tds, scoring: fb.scoring });
eq([D(mid, 2, "totals", "Over", 23.5), D(mid, 2, "totals", "Under", 23.5), D(mid, 2, "totals", "Over", 24.5), D(mid, 2, "totals", "Under", 40.5)], ["won", "lost", null, null], "a total past its line is decided, one short of it isn't");
eq([D(mid, 2, "h2h", HOME), D(mid, 2, "spreads", HOME, 7.5)], [null, null], "the winner and the spread wait for the end");
eq([D(mid, 2, "totals_q1", "Under", 17.5), D(mid, 2, "totals_q2", "Under", 17.5), D(mid, 2, "h2h_q1", AWAY)], ["won", null, "won"], "a finished quarter is decided, the one being played isn't");
eq([D(mid, 2, "player_receptions", "Over", 6.5, "Travis Kelce"), D(mid, 2, "player_receptions", "Under", 6.5, "Travis Kelce"), D(mid, 2, "player_receptions", "Under", 9.5, "Travis Kelce")], ["won", "lost", null], "catches only go up");
eq([D(mid, 2, "player_reception_yds", "Over", 50.5, "Travis Kelce"), D(mid, 2, "player_rush_yds", "Under", 20.5, "Isiah Pacheco")], [null, null], "yards can go back down: never early");
eq([D(mid, 2, "player_1st_td", "Yes", null, "Travis Kelce"), D(mid, 2, "player_1st_td", "Yes", null, "Isiah Pacheco"), D(mid, 2, "player_last_td", "Yes", null, "Travis Kelce"), D(mid, 2, "player_anytime_td", "Yes", null, "Khalil Shakir")], ["won", "lost", null, null], "touchdown scorers");

// ---------- cash out prices ----------
const now = Date.parse("2026-12-20T20:00:00Z"), iso = (min: number) => new Date(now + min * 60e3).toISOString();
const book = (key: string, updated: number, outcomes: any[], mk = "spreads") => ({ key, title: key, markets: [{ key: mk, last_update: iso(updated), outcomes }] });
const side = (point: number, price: number, name = HOME) => ({ name, price, point });
const w: L.Want = { outcome_id: 7, ext: "x", market_key: "spreads", label: HOME, player: null, point: -3.5 };
const pre = (...bookmakers: any[]) => ({ commence_time: iso(60), bookmakers }), live = (...bookmakers: any[]) => ({ commence_time: iso(-60), bookmakers });
const P = (ev: any, x = w) => { const r = L.priceFor(ev, x, now); return [r.price, r.reason]; };
eq(P(pre(book("betmgm", -5, [side(-3.5, 1.95)]), book("draftkings", -5, [side(-3.5, 1.91)]))), [1.91, null], "DraftKings first");
eq(P(pre(book("draftkings", -5, [side(-4.5, 1.91)]), book("betmgm", -5, [side(-3.5, 1.8)]))), [1.8, null], "the next book that has the exact line");
eq(L.priceFor(pre(book("draftkings", -5, [side(-4.5, 1.91)])), w, now), { outcome_id: 7, price: null, book: null, reason: "no_line", detail: "-4.5" }, "line moved: no price, never an estimate");
eq([P(pre()), P(null)], [[null, "paused"], [null, "closed"]], "nobody pricing it, and a game no longer listed");
eq([P(live(book("draftkings", -90, [side(-3.5, 1.91)]))), P(live(book("draftkings", -10, [side(-3.5, 1.91)]))), P(live(book("draftkings", -2, [side(-3.5, 3.2)])))], [[null, "paused"], [null, "paused"], [3.2, null]], "once started only a price from after kickoff and the last 5 minutes counts");
eq(P(pre({ ...book("draftkings", -5, [{ name: "Over", description: "Josh Allen", price: 1.8, point: 250.5 }, { name: "Over", description: "Patrick Mahomes", price: 1.9, point: 250.5 }], "player_pass_yds") }), { ...w, market_key: "player_pass_yds", label: "Over", player: "Patrick Mahomes", point: 250.5 }), [1.9, null], "the right player");
eq(["spreads", "alternate_totals", "spreads_h1", "alternate_team_totals_q1", "player_points", "player_points_alternate", "player_1st_td", "h2h"].map(L.otherKey), ["alternate_spreads", "totals", "alternate_spreads_h1", "team_totals_q1", "player_points_alternate", "player_points", null, null], "a pick's other listing");
eq([K === B, L.sameTeam({ location: "Kansas State", name: "Wildcats", displayName: "Kansas State Wildcats" }, "Kansas St Wildcats"), L.sameTeam({ displayName: "Kansas Jayhawks", location: "Kansas", name: "Jayhawks" }, "Kansas St Wildcats")], [false, true, false], "team names");
const listed = (home: any, away: any) => ({ header: { competitions: [{ competitors: [{ homeAway: "home", team: home }, { homeAway: "away", team: away }] }] } }), T = (displayName: string) => ({ displayName });
eq([listed(T(HOME), T(AWAY)), listed(T(AWAY), T(HOME)), listed(T("Spelled Otherwise"), T(HOME)), listed(T(AWAY), T("Spelled Otherwise")), listed(T(HOME), T("Spelled Otherwise")), listed(T("Spelled Otherwise"), T(AWAY)), listed(T("Who"), T("Knows")), {}].map((s) => L.swapped(s, HOME, AWAY)), [false, true, true, true, false, false, false, false], "ESPN's teams the other way round, also when only one name matches");
// one ESPN name that could be either side: the exact name decides first
const full = (location: string, name: string) => ({ location, name, displayName: `${location} ${name}` }), EE = full("Eastern", "Eagles"), EW = full("Eastern Washington", "Eagles");
eq([L.sameTeam(EE, "Eastern Washington Eagles"), L.swapped(listed(EE, EW), "Eastern Washington Eagles", "Eastern Eagles"), L.swapped(listed(EW, EE), "Eastern Washington Eagles", "Eastern Eagles"), L.swapped(listed(EE, EW), "Eastern Washington Eagles", "E. Eagles")], [true, true, false, true], "a name that loosely fits both teams never takes the other one's place");
done();
