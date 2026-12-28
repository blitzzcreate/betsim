import * as L from "./lib.ts";
import { done, eq } from "../../tests/check.ts";

// ---------- what each side of a Kalshi market costs and sells for ----------
const px = (yb: any, ya: any, nb?: any, na?: any) => L.sides({ yes_bid_dollars: yb, yes_ask_dollars: ya, no_bid_dollars: nb, no_ask_dollars: na });
eq(px("0.55", "0.57", "0.43", "0.45"), { yes: { ask: 0.57, bid: 0.55 }, no: { ask: 0.45, bid: 0.43 } }, "both sides listed");
eq(px("0.25", "0.5"), { yes: { ask: 0.5, bid: 0.25 }, no: { ask: 0.75, bid: 0.5 } }, "the No side worked out from the Yes side");
eq(px(null, null), { yes: { ask: null, bid: 0 }, no: { ask: 1, bid: 0 } }, "nobody buying or selling");

// ---------- cash out of a Kalshi pick once its game is on ----------
const C = (mk: any, side: string, ask: number | null, bid: number) => L.cashSide({ status: "active", ...mk }, side, { ask, bid });
eq(C({}, "yes", 0.55, 0.5), null, "a normal market keeps its ordinary price");
eq(C({}, "yes", 0.99, 0.96), { price: 1.0417, reason: null }, "nearly decided: worth what buyers bid");
eq(C({}, "yes", 0.6, 0.4), { price: 2.5, reason: null }, "thinly traded: worth what buyers bid");
eq([C({}, "yes", 0.02, 0), C({}, "yes", null, 0)], [{ price: null, reason: "no_line" }, { price: null, reason: "no_line" }], "nobody bidding: no offer");
eq([C({ status: "settled", result: "yes" }, "yes", 1, 0), C({ status: "settled", result: "yes" }, "no", 1, 0), C({ status: "settled", result: "no" }, "no", 1, 0)].map((x) => x?.reason), ["won", "lost", "won"], "closed with a result");

// ---------- sportsbook props offered live ----------
const now = Date.parse("2026-12-20T20:00:00Z"), at = (min: number) => new Date(now + min * 60e3).toISOString();
const m = { id: 5, commence_time: at(-60) };
const bk = (key: string, min: number, outcomes: [string, string, number | null, number][], mk = "player_points") => ({ key, title: key, markets: [{ key: mk, last_update: at(min), outcomes: outcomes.map(([name, description, point, price]) => ({ name, description, point, price })) }] });
const R = (books: any[], mk = "player_points") => L.oddsRows(m, { bookmakers: books }, [mk], "t", now).map((r) => [r.label, r.player, r.point, r.price, r.bid, r.active, r.book]);
eq(R([bk("betmgm", -1, [["Over", "Cooper Flagg", 18.5, 1.8], ["Under", "Cooper Flagg", 18.5, 2]]), bk("draftkings", -1, [["Over", "Cooper Flagg", 18.5, 1.6], ["Under", "Cooper Flagg", 18.5, 2.5]])]),
  [["Over", "Cooper Flagg", 18.5, 1.6, 0.6, true, "draftkings"], ["Under", "Cooper Flagg", 18.5, 2.5, 0.375, true, "draftkings"]], "DraftKings first; a side sells for 1 minus the other side's price");
eq([R([bk("draftkings", -3, [["Over", "A B", 9.5, 1.8]])]), R([bk("draftkings", -61, [["Over", "A B", 9.5, 1.8]])])], [[], []], "prices over 2 minutes old, or from before the start, are not used");
eq(R([bk("draftkings", -1, [["Over", "A B", 9.5, 1.8]])]), [["Over", "A B", 9.5, 1.8, null, true, "draftkings"]], "one side only: nothing to sell at");
eq(R([bk("draftkings", -1, [["Yes", "A B", null, 40]], "player_anytime_td")], "player_anytime_td"), [["Over", "A B", 0.5, 40, null, false, "draftkings"]], "past 3 cents: not offered");

// ---------- grading them from ESPN's box score ----------
const pick = (mk: string, side: string, point: number) => ({ ext: `odds:${mk}:x:${point}`, side, point });
const hoop = ["minutes", "points", "fieldGoalsMade-fieldGoalsAttempted", "threePointFieldGoalsMade-threePointFieldGoalsAttempted", "rebounds", "assists"];
const cbb = L.boxStats({ boxscore: { players: [{ statistics: [{ keys: hoop, athletes: [
  { athlete: { displayName: "Cooper Flagg" }, stats: ["33", "18", "7-14", "2-6", "9", "4"] }, { athlete: { displayName: "Cameron Boozer Jr." }, stats: ["30", "12", "5-9", "0-1", "11", "1"] },
  { athlete: { displayName: "Bench Guy" }, didNotPlay: true, stats: [] }] }] }] } });
const G = (box: ReturnType<typeof L.boxStats>, who: string, mk: string, point: number) => [L.oddsResult(pick(mk, "yes", point), L.findPlayer(box, who)), L.oddsResult(pick(mk, "no", point), L.findPlayer(box, who))];
eq(G(cbb, "Cooper Flagg", "player_points", 17.5), ["won", "lost"], "over the line");
eq(G(cbb, "Cooper Flagg", "player_points", 18.5), ["lost", "won"], "under the line");
eq(G(cbb, "Cooper Flagg", "player_points", 18), ["void", "void"], "on the line: refunded");
eq([G(cbb, "Cooper Flagg", "player_threes", 1.5), G(cbb, "Cooper Flagg", "player_rebounds", 9.5), G(cbb, "Cam Boozer", "player_assists", 0.5)], [["won", "lost"], ["lost", "won"], ["won", "lost"]], "threes, rebounds, and Cam for Cameron");
eq(G(cbb, "Not On Roster", "player_points", 4.5), ["void", "void"], "not in the box score: refunded");
eq(G(cbb, "Bench Guy", "player_points", 4.5), ["void", "void"], "listed as did not play: refunded");
eq([G(cbb, "Cameron Boozer", "player_threes", 0.5), G(cbb, "Cooper Flagg", "player_threes", 2.5)], [["lost", "won"], ["lost", "won"]], "played and made none: graded");
const bros = L.boxStats({ boxscore: { players: [{ statistics: [{ keys: hoop, athletes: [
  { athlete: { displayName: "Cayden Boozer" }, stats: ["30", "12", "5-9", "0-1", "3", "6"] }, { athlete: { displayName: "Cameron Boozer" }, didNotPlay: true, stats: [] },
  { athlete: { displayName: "Zero Man" }, stats: ["2", "0", "0-0", "0-0", "0", "0"] }, { athlete: { displayName: "Empty Line" }, stats: [] }] }] }] } });
eq([G(bros, "Cameron Boozer", "player_points", 4.5), G(bros, "Cam Boozer", "player_points", 4.5), G(bros, "Cayden Boozer", "player_points", 4.5)], [["void", "void"], ["void", "void"], ["won", "lost"]], "did not play: never graded on a teammate with the same initial and last name");
eq([G(bros, "Zero Man", "player_points", 0.5), G(bros, "Empty Line", "player_points", 0.5)], [["lost", "won"], ["void", "void"]], "a real zero is graded, an empty line is refunded");
const cfb = L.boxStats({ boxscore: { players: [{ statistics: [
  { name: "passing", keys: ["completions/passingAttempts", "passingYards"], athletes: [{ athlete: { displayName: "Arch Manning" }, stats: ["20/31", "250"] }] },
  { name: "rushing", keys: ["rushingAttempts", "rushingYards", "rushingTouchdowns"], athletes: [{ athlete: { displayName: "Arch Manning" }, stats: ["6", "-8", "1"] }] },
  { name: "receiving", keys: ["receptions", "receivingYards", "receivingTouchdowns"], athletes: [{ athlete: { displayName: "Ryan Wingo" }, stats: ["5", "80", "0"] }] }] }] } });
eq([G(cfb, "Arch Manning", "player_pass_yds", 249.5), G(cfb, "Arch Manning", "player_anytime_td", 0.5), G(cfb, "Ryan Wingo", "player_anytime_td", 0.5), G(cfb, "Ryan Wingo", "player_receptions", 5)], [["won", "lost"], ["won", "lost"], ["lost", "won"], ["void", "void"]], "college football");
eq(L.findPlayer(cfb, "Arch Manning")?.["rushing.rushingYards"], -8, "negative rushing yards are read as they are");
const neg = L.boxStats({ boxscore: { players: [{ statistics: [
  { name: "passing", keys: ["completions/passingAttempts", "passingYards", "sacks-sackYardsLost"], athletes: [{ athlete: { displayName: "Low Passer" }, stats: ["1/9", "-2", "3-21"] }] },
  { name: "rushing", keys: ["rushingAttempts", "rushingYards"], athletes: [{ athlete: { displayName: "Low Rusher" }, stats: ["2", "-3"] }, { athlete: { displayName: "Out Rusher" }, didNotPlay: true, stats: [] }] },
  { name: "receiving", keys: ["receptions", "receivingYards"], athletes: [{ athlete: { displayName: "Low Rusher" }, stats: ["1", "-4"] }, { athlete: { displayName: "Out Rusher" }, stats: [] }] }] }] } });
eq([-3.5, -3, -2.5, 0.5].map((pt) => G(neg, "Low Rusher", "player_rush_yds", pt)), [["won", "lost"], ["void", "void"], ["lost", "won"], ["lost", "won"]], "-3 rushing yards against low lines");
eq([G(neg, "Low Rusher", "player_reception_yds", -3.5), G(neg, "Low Passer", "player_pass_yds", -1.5), G(neg, "Low Rusher", "player_receptions", 0.5)], [["lost", "won"], ["lost", "won"], ["won", "lost"]], "negative receiving and passing yards");
eq(L.findPlayer(neg, "Low Passer"), { "passing.completions": 1, "passing.passingAttempts": 9, "passing.passingYards": -2, "passing.sacks": 3, "passing.sackYardsLost": 21 }, "pairs are still split");
eq(G(neg, "Out Rusher", "player_rush_yds", 10.5), ["void", "void"], "college football, did not play: refunded");
eq(L.findPlayer({ stats: new Map([["johnsmith", { points: 1 }], ["jakesmith", { points: 2 }]]), raw: new Map([["johnsmith", "John Smith"], ["jakesmith", "Jake Smith"]]) }, "J Smith"), null, "two players it could be: neither");
done();
