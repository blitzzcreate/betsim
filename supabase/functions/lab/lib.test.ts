// Every number the lab stores has to settle a pick the way grade() does, so both are run over the same games and compared.
import * as L from "../sync-nfl/lib.ts";
import { factsOf } from "./lib.ts";
import { done, eq } from "../../tests/check.ts";
const H = "Seattle Seahawks", A = "Dallas Cowboys", h = L.norm(H), a = L.norm(A);
const ctx = (sport: string, home: number, away: number, x: Partial<L.Ctx>): L.Ctx => ({ sport: L.SPORTS[sport], home: H, away: A, final: { home, away }, periods: null, stats: null, tds: null, scoring: null, expired: false, ...x });
// compares over and under at lines around the number, or yes and no, for every player asked about
const same = (c: L.Ctx, wants: Record<string, string[]>, what: string) => { const f = factsOf(c, wants, h); let n = 0;
  for (const [k, who] of Object.entries(wants)) for (const player of who){ const v = f.v[k]?.[player];
    for (const label of ["Over", "Under"]) for (const point of [0.5, 1.5, 7.5, 20, 99.5]){ const g = L.grade({ market_key: k, label, player, point }, c); n++;
      const mine = v == null ? "void" : v === point ? "void" : (v > point) === (label === "Over") ? "won" : "lost";
      if (/anytime|1st_td|last_td|double|first_basket/.test(k)) { const y = L.grade({ market_key: k, label: label === "Over" ? "Yes" : "No", player, point: null }, c); eq(v == null ? "void" : (v >= 1) === (label === "Over") ? "won" : "lost", y, `${what} ${k} ${player}`); }
      else eq(mine, g, `${what} ${k} ${player} ${label} ${point}`); } }
  return f; };
const st = (m: Record<string, L.PS>) => new Map(Object.entries(m).map(([k, v]) => [L.norm(k), v]));
const fb = ctx("nfl", 27, 20, { periods: { home: [7, 3, 7, 7, 3], away: [0, 10, 7, 3, 0] }, tds: [L.norm("Jaxon Smith-Njigba"), L.norm("CeeDee Lamb"), L.norm("Jaxon Smith-Njigba")],
  scoring: [{ team: h, side: "home", period: 1, td: true, scorer: L.norm("Jaxon Smith-Njigba"), yards: 20 }, { team: a, side: "away", period: 2, td: true, scorer: L.norm("CeeDee Lamb"), yards: 41 }, { team: h, side: "home", period: 3, td: true, scorer: L.norm("Jaxon Smith-Njigba"), yards: 5 }, { team: h, side: "home", period: 5, td: false, scorer: null, yards: 33 }],
  stats: st({ "Jaxon Smith-Njigba": { team: h, "receiving.receptions": 8, "receiving.receivingYards": 99.5, "receiving.longReception": 31, "receiving.receivingTouchdowns": 2 }, "Sam Darnold": { team: h, "passing.passingYards": 254, "passing.passingAttempts": 30, "passing.completions": 20, "passing.passingTouchdowns": 2 }, "CeeDee Lamb": { team: a, "receiving.receptions": 7, "receiving.receivingYards": 88 } }) });
const td = ["player_anytime_td", "player_anytime_td_h1", "player_anytime_td_q3", "player_1st_td", "player_last_td", "player_tds_over"], who = ["Jaxon Smith-Njigba", "CeeDee Lamb", "Sam Darnold", "Not Playing"];
const f = same(fb, Object.fromEntries([...td, ...Object.keys(L.FB_STAT).map((k) => "player_" + k), "player_pass_longest_completion"].map((k) => [k, who])), "football");
eq(f.v.player_reception_yds, { "Jaxon Smith-Njigba": 99.5, "CeeDee Lamb": 88, "Sam Darnold": 0 }, "receiving yards; nothing for a man who didn't play"); eq(f.s, { "Jaxon Smith-Njigba": 1, "CeeDee Lamb": 0, "Sam Darnold": 1 }, "whose side each is on");
eq([f.score.full, f.score.h1, f.score.h2, f.score.q4], [[27, 20], [10, 10], [17, 10], [7, 3]], "scores by period, overtime in the 2nd half"); eq(f.x, { overtime: 1, total_tds: 3, longest_td_yds: 41, total_td_yds: 66, first_team_to_score: 1, last_team_to_score: 1 }, "scoring plays");
const nba = ctx("nba", 110, 101, { periods: { home: [30, 25, 30, 25], away: [20, 30, 25, 26] }, firstBasket: L.norm("Big Man"), stats: st({ "Big Man": { team: h, "all.points": 20, "all.rebounds": 12, "all.assists": 10, "all.threePointFieldGoalsMade": 1 }, "Guard": { team: a, "all.points": 8, "all.steals": 2 } }) });
same(nba, Object.fromEntries([...Object.keys(L.NBA_STAT), "double_double", "triple_double", "first_basket"].map((k) => ["player_" + k, ["Big Man", "Guard", "Bench"]])), "basketball");
const nhl = ctx("nhl", 3, 2, { periods: { home: [1, 0, 2], away: [1, 1, 0] }, stats: st({ "Wing": { team: h, "forwards.goals": 1, "forwards.assists": 1, "forwards.shotsTotal": 4 }, "Goalie": { team: a, "goalies.saves": 28, "goalies.timeOnIce": 60, "goalies.shotsAgainst": 31 }, "Backup": { team: a } }) });
const n = same(nhl, Object.fromEntries(Object.keys(L.NHL_STAT).map((k) => ["player_" + k, ["Wing", "Goalie", "Backup"]])), "hockey"); eq([n.score.p1, n.score.p3, n.x.overtime], [[1, 1], [2, 0], undefined], "hockey periods");
eq(factsOf(ctx("ncaab", 80, 78, { periods: { home: [30, 40, 10], away: [35, 35, 8] } }), {}, h).score.h1, [30, 35], "college halves");
done();
