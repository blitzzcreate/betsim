// Runs the real sync-nfl and live functions against tables in memory and made-up ESPN, odds feed and Kalshi answers, to check the
// steps around grading: which picks are graded, which are refunded, and what the database is told. No network, no database.
//   deno run --allow-env --import-map=supabase/tests/import_map.json supabase/tests/functions.test.ts
import { calls, rpc, tables } from "./fake-supabase.ts";
import { done, eq } from "./check.ts";

for (const [k, v] of [["SUPABASE_URL", "http://db.test"], ["SUPABASE_SERVICE_ROLE_KEY", "test"], ["ODDS_API_KEY", "test-key"]]) Deno.env.set(k, v);
const answers: [RegExp, unknown][] = [];
globalThis.fetch = ((u: string | URL | Request) => {
  const url = String(u instanceof Request ? u.url : u), hit = answers.find(([re]) => re.test(url));
  return Promise.resolve(hit ? Response.json(hit[1]) : new Response("not in this test", { status: 404 }));
}) as typeof fetch;
let handler: (r: Request) => Promise<Response>;
Object.defineProperty(Deno, "serve", { value: (h: typeof handler) => { handler = h; }, configurable: true, writable: true });
await import("../functions/sync-nfl/index.ts"); const syncNfl = handler!;
await import("../functions/live/index.ts"); const live = handler!;
const run = async (h: typeof handler, body: unknown) => (await h(new Request("http://fn.test", { method: "POST", body: JSON.stringify(body) }))).json();

// the database's side of grading, as far as the functions rely on it (the SQL itself is tested in supabase/tests/sql)
const save = (live: boolean) => ({ p_results }: any) => { for (const r of p_results) { const o = tables.outcomes.find((x) => x.id === r.id); if (o && o.result == null && (o.market_key === "live") === live) o.result = r.result; } return p_results.length; };
rpc.set_outcome_results = save(false); rpc.set_live_results = save(true); rpc.apply_outcome_results = () => 0; rpc.cashed_ungraded = () => tables.bets.filter((b) => b.status === "cashed" && tables.matches.find((m) => m.id === b.match_id)?.status === "settled").map((b) => b.match_id);
rpc.settle_match = ({ p_match, p_home_score, p_away_score }: any) => { Object.assign(tables.matches.find((m) => m.id === p_match)!, { status: "settled", home_score: p_home_score, away_score: p_away_score, settled_at: new Date().toISOString() }); };

const ago = (h: number) => new Date(Date.now() - h * 3600e3).toISOString();
const HOME = "Georgia Bulldogs", AWAY = "Texas Longhorns";
type Pick = [market_key: string, label: string, point: number | null, player: string | null, status?: string, more?: any];
// one game, one bet on each pick (a "leg" is a pick in a parlay instead)
function game(sport_key: string, m: any, picks: Pick[]) {
  for (const k of Object.keys(tables)) delete tables[k];
  calls.length = 0; answers.length = 0;
  tables.matches = [{ id: 1, source: "odds_api", sport_key, external_id: "ext1", home: HOME, away: AWAY, commence_time: ago(4), status: "open", espn_id: "77", ...m }];
  tables.outcomes = picks.map(([market_key, label, point, player, , more], i) => ({ id: i + 1, match_id: 1, market_key, label, point, player, result: null, active: false, ...more }));
  tables.bets = picks.flatMap((p, i) => (p[4] === "leg" ? [] : [{ id: 100 + i, match_id: 1, outcome_id: i + 1, market_key: p[0], status: p[4] ?? "pending" }]));
  tables.parlay_legs = picks.flatMap((p, i) => (p[4] === "leg" ? [{ id: 200 + i, parlay_id: 9, match_id: 1, outcome_id: i + 1, status: "pending" }] : []));
}
const results = () => tables.outcomes.map((o) => o.result);
const told = (name: string) => calls.filter((c) => c.name === name).map((c) => c.args);
const teams = (home: string, hs: number[], away: string, as: number[]) => [["home", home, hs], ["away", away, as]].map(([homeAway, displayName, l]: any) => ({ homeAway, team: { displayName }, score: String(l.reduce((a: number, b: number) => a + b, 0)), linescores: l.map((v: number) => ({ displayValue: String(v) })) }));
const summary = (competitors: any[], players: any[] = [], x: any = {}) => ({ header: { competitions: [{ status: { type: { completed: true, state: "post", name: "STATUS_FINAL" } }, competitors }] }, boxscore: { players }, ...x });
const feed = (hs: number, as: number) => answers.push([/\/events\?/, [{ id: "ext1", home_team: HOME, away_team: AWAY, commence_time: tables.matches[0].commence_time }]], [/\/scores\?/, [{ id: "ext1", completed: true, home_team: HOME, away_team: AWAY, scores: [{ name: AWAY, score: String(as) }, { name: HOME, score: String(hs) }] }]]);

// ---------- sync-nfl: a finished game ----------
const rush = [{ team: { displayName: HOME }, statistics: [{ name: "rushing", keys: ["rushingAttempts", "rushingYards"], athletes: [{ athlete: { displayName: "Nate Frazier" }, stats: ["18", "88"] }] }] }];
game("americanfootball_ncaaf", {}, [["h2h", HOME, null, null], ["spreads", HOME, -7, null], ["totals", "Under", 50.5, null, "leg"], ["spreads_h1", HOME, -0.5, null, "cashed"],
  ["player_rush_yds", "Over", 80.5, "Nate Frazier"], ["player_rush_yds", "Under", 40.5, "Out Injured"], ["player_rush_yds", "Over", 40.5, "Also Out", "cashed"], ["live", HOME, null, null]]);
feed(31, 24); answers.push([/summary\?event=77/, summary(teams(HOME, [7, 10, 7, 7], AWAY, [7, 7, 0, 10]), rush)]);
const r1 = await run(syncNfl, { sport: "ncaaf" });
eq([r1.ok, r1.settled, tables.matches[0].home_score, tables.matches[0].away_score], [true, 1, 31, 24], "the final score reaches the right team");
eq(results(), ["won", "void", "lost", "won", "won", "void", "void", null], "singles, parlay picks and cashed bets are graded; a live pick is left to Kalshi");
eq(told("refund_dnp"), [{ p_outcomes: [6, 7] }], "players who never played are refunded, cashed-out bets included");
eq(calls.map((c) => c.name).filter((n) => /refund|set_|apply/.test(n)), ["refund_dnp", "set_outcome_results", "apply_outcome_results"], "refund first, then save, then pay");

game("americanfootball_ncaaf", { status: "settled", home_score: 31, away_score: 24, settled_at: ago(1) }, [["h2h", HOME, null, null], ["player_rush_yds", "Under", 40.5, "Nate Frazier"]]);
feed(31, 24); await run(syncNfl, { sport: "ncaaf" });
eq([results(), told("refund_dnp")], [["won", null], []], "ESPN down: the score still settles game lines, props wait and nobody is refunded as a no-show");
tables.matches[0].settled_at = ago(73); tables.sync_state = [];
await run(syncNfl, { sport: "ncaaf" }); eq(results(), ["won", "void"], "still no box score after 3 days: refunded");

// Neutral sites: ESPN can list the teams the other way round from the sportsbook. Georgia led 14-0 at the half and won.
game("americanfootball_ncaaf", { status: "settled", home_score: 31, away_score: 24, settled_at: ago(1) }, [["h2h", HOME, null, null], ["h2h_h1", HOME, null, null], ["spreads_h1", AWAY, 7.5, null], ["team_totals_h1", "Over", 10.5, HOME], ["halftime_fulltime", `${HOME}/${HOME}`, null, null]]);
feed(31, 24); answers.push([/summary\?event=77/, summary(teams(AWAY, [0, 0, 14, 10], HOME, [7, 7, 7, 10]))]);
await run(syncNfl, { sport: "ncaaf" });
eq(results()[0], "won", "neutral site: the winner");
eq(results().slice(1), ["won", "lost", "won", "won"], "neutral site, ESPN's home and away swapped: first-half picks and halftime/fulltime");
// more picks on that game, with ESPN's teams swapped, swapped with one name spelled another way, and in the usual order: graded the same
const ga = [7, 7, 7, 10], tx = [0, 0, 14, 10];
for (const [listed, what] of [[teams(AWAY, tx, HOME, ga), "swapped"], [teams("Texas-Austin Longhorns", tx, HOME, ga), "swapped, one name unlike ours"], [teams(HOME, ga, AWAY, tx), "usual order"]] as const) {
  game("americanfootball_ncaaf", { status: "settled", home_score: 31, away_score: 24, settled_at: ago(1) }, [["h2h", HOME, null, null], ["spreads", AWAY, 7.5, null], ["spreads_q3", AWAY, -6.5, null], ["spreads_q1", HOME, -6.5, null], ["h2h_h2", AWAY, null, null], ["team_totals_q3", "Over", 13.5, AWAY], ["team_totals_h1", "Under", 0.5, AWAY], ["totals_h1", "Over", 13.5, null], ["halftime_fulltime", `${AWAY}/${HOME}`, null, null], ["first_team_to_score", HOME, null, null], ["overtime", "No", null, null]]);
  feed(31, 24); answers.push([/summary\?event=77/, summary(listed as any, [], { scoringPlays: [{ team: { displayName: HOME }, period: { number: 1 }, scoringType: { name: "touchdown" }, text: "Nate Frazier 3 Yd Rush" }] })]);
  await run(syncNfl, { sport: "ncaaf" });
  eq(results(), ["won", "won", "won", "won", "won", "won", "won", "won", "lost", "won", "won"], `quarters, halves and team totals: ${what}`);
}

// First and last team to score, with a school the two sources spell differently. ESPN's scoring plays give a team's id and full
// name only; the school and nickname are in the game's header. Southern Miss scored first, App State last.
const MISS = "Southern Mississippi Golden Eagles", APP = "Appalachian State Mountaineers", miss = { id: "2572", location: "Southern Miss", name: "Golden Eagles", displayName: "Southern Miss Golden Eagles" }, app = { id: "2026", location: "App State", name: "Mountaineers", displayName: "App State Mountaineers" };
const by = ({ id, displayName }: any, period: number, text: string) => ({ team: { id, displayName }, period: { number: period }, scoringType: { name: "touchdown" }, text });
const board = (h: any, hs: number[], a: any, as: number[]) => teams("", hs, "", as).map((c, i) => ({ ...c, team: i ? a : h }));
for (const [home, away, listed, what] of [[MISS, APP, board(miss, [7, 0], app, [0, 7]), "usual order"], [MISS, APP, board(app, [0, 7], miss, [7, 0]), "swapped"], [APP, MISS, board(app, [0, 7], miss, [7, 0]), "usual order, the known name away"]] as const) {
  game("americanfootball_ncaaf", { home, away, status: "settled", home_score: 7, away_score: 7, settled_at: ago(1) }, ["first_team_to_score", "last_team_to_score"].flatMap((k) => [MISS, APP].map((t): Pick => [k, t, null, null])));
  answers.push([/\/events\?/, []], [/summary\?event=77/, summary(listed as any, [], { scoringPlays: [by(miss, 1, "A Back 3 Yd Rush"), by(app, 2, "B Back 4 Yd Rush")] })]);
  await run(syncNfl, { sport: "ncaaf" });
  eq(results(), ["won", "lost", "lost", "won"], `first and last team to score, names spelled differently: ${what}`);
}

// ---------- sync-nfl: cash out marks the picks already decided on the field ----------
// Georgia leads 14-0 in the 2nd quarter, on a neutral site. Whichever way round ESPN lists them, and with one name unlike ours, the picks go to the right team
rpc.cash_store = () => null;
const gaOn = [7, 7], txOn = [0, 0], swappedOdd = teams("Texas-Austin Longhorns", txOn, HOME, gaOn);
for (const [listed, what] of [[teams(HOME, gaOn, AWAY, txOn), "usual order"], [teams(AWAY, txOn, HOME, gaOn), "swapped"], [swappedOdd, "swapped, only our home team's name known"], [teams(AWAY, txOn, "Georgia U Bulldogs", gaOn), "swapped, only our away team's name known"], [teams(HOME, gaOn, "Texas-Austin Longhorns", txOn), "usual order, one name unlike ours"]] as const) {
  game("americanfootball_ncaaf", {}, [["h2h_q1", HOME, null, null, "leg"], ["h2h_q1", AWAY, null, null, "leg"], ["team_totals", "Over", 10.5, HOME, "leg"], ["team_totals", "Over", 10.5, AWAY, "leg"], ["first_team_to_score", HOME, null, null, "leg"], ["first_team_to_score", AWAY, null, null, "leg"]]);
  let asked = 0; rpc.cash_need = () => (asked++ ? { ok: true, need: [] } : { ok: true, games: [1], need: [{ outcome_id: 1, market_key: "h2h_q1" }] });
  const s = summary(listed as any, [], { scoringPlays: [{ team: { displayName: (listed as any[]).find((c) => c.score === "14").team.displayName }, period: { number: 1 }, scoringType: { name: "touchdown" }, text: "Nate Frazier 3 Yd Rush" }] });
  s.header.competitions[0].status = { type: { completed: false, state: "in", name: "STATUS_IN_PROGRESS" }, period: 2 } as any; answers.push([/summary\?event=77/, s]);
  await run(syncNfl, { action: "quote", player: "00000000-0000-0000-0000-000000000000", kind: "parlay", id: 9 });
  eq(told("cash_store").flatMap((c) => c.p_rows.map((r: any) => [r.outcome_id, r.reason])), [[1, "won"], [2, "lost"], [3, "won"], [5, "won"], [6, "lost"]], `decided during the game: ${what}`);
}

// A backup goalie who dressed but never came in: the pick is void, so a cash out below the stake should be topped up too
game("icehockey_nhl", { status: "settled", home_score: 3, away_score: 2, settled_at: ago(1) }, [["player_total_saves", "Over", 24.5, "Backup Goalie", "cashed"]]);
feed(3, 2); answers.push([/summary\?event=77/, summary(teams(HOME, [1, 1, 1], AWAY, [1, 1, 0]), [{ team: { displayName: HOME }, statistics: [{ name: "goalies", keys: ["saves", "shotsAgainst", "timeOnIce"], athletes: [{ athlete: { displayName: "Backup Goalie" }, stats: ["0", "0", "0:00"] }] }] }])]);
await run(syncNfl, { sport: "nhl" });
eq(results(), ["void"], "backup goalie: refunded"); eq(told("refund_dnp"), [{ p_outcomes: [1] }], "backup goalie who never played: his cashed-out bet topped up to the stake");
// goalies who did play, even without a save or for under a minute, are graded and not topped up; nor is a push
game("icehockey_nhl", { status: "settled", home_score: 3, away_score: 2, settled_at: ago(1) }, ["Pulled Early", "Short Shift", "Starter", "Never In", "Not Listed"].map((p): Pick => ["player_total_saves", "Over", 25, p, "cashed"]));
feed(3, 2); answers.push([/summary\?event=77/, summary(teams(HOME, [1, 1, 1], AWAY, [1, 1, 0]), [{ team: { displayName: HOME }, statistics: [{ name: "goalies", keys: ["saves", "shotsAgainst", "timeOnIce"], athletes: [["Pulled Early", "0", "2", "3:12"], ["Short Shift", "0", "0", "0:45"], ["Starter", "25", "27", "56:03"], ["Never In", "0", "0", "0:00"]].map(([displayName, ...stats]) => ({ athlete: { displayName }, stats })) }] }])]);
await run(syncNfl, { sport: "nhl" });
eq([results(), told("refund_dnp")], [["lost", "lost", "void", "void", "void"], [{ p_outcomes: [4, 5] }]], "goalies: only those who never played are topped up");

// ---------- sync-nfl: a game that won't be played ----------
for (const [hours, active, status, want, what] of [[25, false, "void", ["void", "void", "void"], "unlisted a day after its start: every bet refunded"], [25, true, "open", [null, null, null], "on the board at its start: waits for the score"], [20, false, "open", [null, null, null], "not a day yet: waits"]] as const) {
  game("americanfootball_ncaaf", { commence_time: ago(hours) }, [["h2h", HOME, null, null, "pending", { active }], ["totals", "Over", 50.5, null, "leg"], ["spreads", AWAY, 3, null, "cashed"]]);
  answers.push([/\/events\?/, []], [/\/scores\?/, []]); await run(syncNfl, { sport: "ncaaf" });
  eq([tables.matches[0].status, results()], [status, want], what);
}

// ---------- live: picks graded from Kalshi's own result ----------
const kal = (side: string, ext: string): Pick => ["live", side, null, null, "pending", { ext, side }];
game("basketball_nba", {}, [kal("yes", "K-YES"), kal("no", "K-YES"), kal("yes", "K-NO"), kal("no", "K-NO"), kal("yes", "K-CANCELLED"), kal("yes", "K-DECIDING"), kal("yes", "K-OPEN"), kal("yes", "K-MISSING")]);
answers.push([/\/markets\?tickers=/, { markets: [{ ticker: "K-YES", status: "finalized", result: "yes" }, { ticker: "K-NO", status: "settled", result: "no" }, { ticker: "K-CANCELLED", status: "finalized", result: "" }, { ticker: "K-DECIDING", status: "determined", result: "" }, { ticker: "K-OPEN", status: "active", result: "" }] }]);
await run(live, {});
eq(results(), ["won", "lost", "lost", "won", "void", null, null, null], "Kalshi: yes, no, cancelled (refunded), and three with no result yet");
eq(told("apply_outcome_results"), [{ p_match: 1 }], "then paid once for the game");

// college props settle on ESPN's box score
const prop = (side: string, player: string, point: number): Pick => ["live", side === "yes" ? "Over" : "Under", point, player, "pending", { ext: `odds:player_points:${player}:${point}`, side }];
const hoop = [{ statistics: [{ keys: ["minutes", "points"], athletes: [{ athlete: { displayName: "Cooper Flagg" }, stats: ["33", "18"] }] }] }], props: Pick[] = [prop("yes", "Cooper Flagg", 17.5), prop("no", "Cooper Flagg", 18), prop("yes", "Never Played", 5.5)];
const final = summary(teams(HOME, [40, 40], AWAY, [30, 40]), hoop), st = (type: any, players = hoop) => ({ ...final, boxscore: { players }, header: { competitions: [{ status: { type } }] } });
for (const [sum, want, dnp, what] of [[final, ["won", "void", "void"], [{ p_outcomes: [3] }], "final"], [st({ completed: false, state: "in", name: "STATUS_IN_PROGRESS" }), [null, null, null], [], "still on"], [st({ completed: true, state: "post", name: "STATUS_FINAL" }, []), [null, null, null], [], "final, box score not up yet"], [st({ completed: false, state: "post", name: "STATUS_CANCELED" }), ["void", "void", "void"], [], "cancelled"]] as const) {
  game("basketball_ncaab", {}, props); answers.push([/summary\?event=77/, sum]); await run(live, {});
  eq([results(), told("refund_dnp")], [want, dnp], `college props: ${what}`);
}
// on ESPN's list as did not play: refunded both ways, and passed to refund_dnp; a player who played and scored none is graded
const bench = [{ statistics: [{ keys: ["minutes", "points"], athletes: [{ athlete: { displayName: "Bench Guy" }, didNotPlay: true, stats: [] }, { athlete: { displayName: "Zero Man" }, stats: ["4", "0"] }] }] }];
game("basketball_ncaab", {}, [prop("yes", "Bench Guy", 5.5), prop("no", "Bench Guy", 5.5), prop("no", "Zero Man", 5.5)]); answers.push([/summary\?event=77/, st({ completed: true, state: "post", name: "STATUS_FINAL" }, bench as any)]); await run(live, {});
eq([results(), told("refund_dnp")], [["void", "void", "won"], [{ p_outcomes: [1, 2] }]], "college props: did not play");
done();
