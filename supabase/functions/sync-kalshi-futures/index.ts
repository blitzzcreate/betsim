// BetSim season futures for the NBA, NHL, MLB, college football, college basketball (and the Super Bowl): champions,
// conference and division winners, playoff qualifiers, win totals, awards, players' season milestones, March Madness.
// Run by cron every 2 minutes (MLB, cricket, soccer, UFC, tennis and golf every 5). None of these feeds needs a key or costs API credits.
// Every price is what a winning share costs right now on a prediction market: a Yes share at 40 cents pays 1 dollar, so the
// odds are 1 / 0.40 = 2.50. An Under (on a win total or a milestone) is the No share.
//  - Kalshi: every market it lists (one event per market; win totals and milestones one event per team or player).
//  - Polymarket: only markets Kalshi doesn't list (e.g. NBA Most Improved Player, stat leaders, NHL Selke).
// A pick is only priced when someone sells it for less than a dollar and buyers and sellers are within 10 cents. A pick still
// alive without such a price is listed as not bettable (futures_held), never with a made-up price. While a team is playing,
// its picks are held too (the price is moving faster than this sync), and milestones are held while any game of the sport is on.
// Every pick is graded from the official settlement of its own market (outcomes.ext names it).
import { sim } from "../soccer/lib.ts";
import { TEAMS } from "../soccer/teams.ts";
import { UFC_FUTURES } from "../ufc/futures.ts";
import { TENNIS } from "../tennis/futures.ts";
import { golfHold, golfSpecs } from "../golf/futures.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const KALSHI = "https://api.elections.kalshi.com/trade-api/v2";
const POLY = "https://gamma-api.polymarket.com";
const MAX_SPREAD = 0.10;
const MIN_INTERVAL_MS = 3 * 60 * 1000;
const GAME_HOURS: Record<string, number> = { nfl: 4, nba: 3, nhl: 3.2, mlb: 4, ncaaf: 4, ncaab: 2.6, cricket: 4, soccer: 2.6, ufc: 8, tennis: 6, golf: 0 };

// type: what the app groups the market under (champ, conf, div, seed, playoffs, wins, award, leader, mile, mm, qual)
// kind: one = one winner among many, yes = a yes-only pick per team or player, ou = over/under lines
// dated: the title already says the year, so no season is added to it
// each: every open event in the series is its own market (March Madness rounds)
export type Spec = {
  sport: string; type: string; name: string; title: string; kind: "one" | "yes" | "ou"; who: "team" | "person";
  src: "kalshi" | "poly"; series?: string; each?: boolean; dated?: boolean; poly?: { tag: string; title: RegExp }; unit?: string;
  ev?: RegExp; // only this one of the series' events
  titled?: (ev: any) => string; as?: string; // golf: a title made from the event's own; the one name a yes-only market is about
  comp?: string; // soccer: whose clubs these are (soccer/teams.ts)
  named?: (ev: any) => string | null; // the title, worked out from the event's own (null: not a market of ours)
  subject?: (ev: any) => string; // UFC: whom a one-market event is about
  unless?: string; // poly: not when this Kalshi series lists the same year
};
const SPORT: Record<string, { key: string; sport: string; league: string }> = {
  nfl: { key: "americanfootball_nfl", sport: "American Football", league: "NFL" },
  nba: { key: "basketball_nba", sport: "Basketball", league: "NBA" },
  nhl: { key: "icehockey_nhl", sport: "Ice Hockey", league: "NHL" },
  mlb: { key: "baseball_mlb", sport: "Baseball", league: "MLB" },
  ncaaf: { key: "americanfootball_ncaaf", sport: "American Football", league: "College football" },
  ncaab: { key: "basketball_ncaab", sport: "College Basketball", league: "College basketball" },
  cricket: { key: "cricket", sport: "Cricket", league: "Cricket" },
  soccer: { key: "soccer", sport: "Soccer", league: "Soccer" },
  ufc: { key: "ufc", sport: "UFC", league: "UFC" },
  tennis: { key: "tennis", sport: "Tennis", league: "Tennis" },
  golf: { key: "golf", sport: "Golf", league: "Golf" },
};
export function specs(): Spec[] {
  const out: Spec[] = [];
  const k = (sport: string, type: string, name: string, title: string, series: string, kind: Spec["kind"] = "one", who: Spec["who"] = "team", extra: Partial<Spec> = {}) =>
    out.push({ sport, type, name, title, kind, who, src: "kalshi", series, ...extra });
  const p = (sport: string, type: string, name: string, title: string, tag: string, re: RegExp, kind: Spec["kind"] = "one", who: Spec["who"] = "person") =>
    out.push({ sport, type, name, title, kind, who, src: "poly", poly: { tag, title: re } });
  // NFL: only the Super Bowl here (sync-nfl-futures has the rest of the NFL season)
  k("nfl", "champ", "sb", "Super Bowl winner", "KXSB");
  // NBA
  k("nba", "champ", "title", "NBA champion", "KXNBA");
  k("nba", "conf", "east", "Eastern Conference champion", "KXNBAEAST"); k("nba", "conf", "west", "Western Conference champion", "KXNBAWEST");
  for (const d of ["Atlantic", "Central", "Southeast", "Northwest", "Pacific", "Southwest"]) k("nba", "div", d.toLowerCase(), `${d} Division winner`, `KXNBA${d.toUpperCase()}`);
  k("nba", "playoffs", "all", "To make the playoffs", "KXNBAPLAYOFF", "yes");
  k("nba", "wins", "all", "Regular season wins", "KXNBAWINS", "ou", "team", { unit: "wins" });
  for (const [n, t, s] of [["mvp", "MVP", "KXNBAMVP"], ["roy", "Rookie of the Year", "KXNBAROY"], ["dpoy", "Defensive Player of the Year", "KXNBADPOY"],
    ["sixth", "Sixth Man of the Year", "KXNBASIXTH"], ["clutch", "Clutch Player of the Year", "KXNBACLUTCH"], ["coy", "Coach of the Year", "KXNBACOY"]]) k("nba", "award", n, t, s, "one", "person");
  p("nba", "award", "mip", "Most Improved Player", "nba", /^NBA: \d{4}-\d{2} Most Improved Player$/);
  p("nba", "seed", "east1", "Eastern Conference #1 seed", "nba", /^NBA: \d{4}-\d{2} Eastern Conference #1 Seed$/, "one", "team");
  p("nba", "seed", "west1", "Western Conference #1 seed", "nba", /^NBA: \d{4}-\d{2} Western Conference #1 Seed$/, "one", "team");
  for (const [n, t, re] of [["ppg", "Points per game leader", /Points Per Game Leader$/], ["rpg", "Rebounds per game leader", /Rebounds Per Game Leader$/],
    ["apg", "Assists per game leader", /Assists Per Game Leader$/], ["3pm", "Threes per game leader", /Three-Pointers Made Per Game Leader$/]] as [string, string, RegExp][])
    p("nba", "leader", n, t, "nba", new RegExp(`^NBA: \\d{4}-\\d{2} ${re.source}`));
  // NHL
  k("nhl", "champ", "cup", "Stanley Cup winner", "KXNHL");
  k("nhl", "conf", "east", "Eastern Conference champion", "KXNHLEAST"); k("nhl", "conf", "west", "Western Conference champion", "KXNHLWEST");
  for (const d of ["Atlantic", "Central", "Pacific"]) k("nhl", "div", d.toLowerCase(), `${d} Division winner`, `KXNHL${d.toUpperCase()}`);
  p("nhl", "div", "metropolitan", "Metropolitan Division winner", "nhl", /^NHL: \d{4}-\d{2} Metropolitan Division Winner$/, "one", "team");
  k("nhl", "seed", "pres", "Presidents' Trophy", "KXNHLPRES");
  k("nhl", "playoffs", "all", "To make the playoffs", "KXNHLPLAYOFF", "yes");
  for (const [n, t, s] of [["hart", "Hart Trophy (MVP)", "KXNHLHART"], ["vezina", "Vezina Trophy", "KXNHLVEZINA"], ["norris", "Norris Trophy", "KXNHLNORRIS"],
    ["calder", "Calder Trophy", "KXNHLCALDER"], ["ross", "Art Ross Trophy (points leader)", "KXNHLROSS"], ["richard", "Rocket Richard Trophy (goals leader)", "KXNHLRICHARD"]]) k("nhl", "award", n, t, s, "one", "person");
  p("nhl", "award", "selke", "Selke Trophy", "nhl", /^NHL Frank J\. Selke Trophy Winner/);
  p("nhl", "award", "lindsay", "Ted Lindsay Award", "nhl", /^NHL Ted Lindsay Award Winner/);
  k("nhl", "mile", "goals", "Season goals", "KXNHLPSEASONGOALS", "ou", "person", { unit: "goals" });
  k("nhl", "mile", "points", "Season points", "KXNHLPSEASONPOINTS", "ou", "person", { unit: "points" });
  // MLB
  k("mlb", "champ", "ws", "World Series winner", "KXMLB");
  k("mlb", "conf", "al", "American League pennant", "KXWSAL"); k("mlb", "conf", "nl", "National League pennant", "KXWSNL");
  for (const [n, t, s] of [["almvp", "AL MVP", "KXMLBALMVP"], ["nlmvp", "NL MVP", "KXMLBNLMVP"], ["alcy", "AL Cy Young", "KXMLBALCY"], ["nlcy", "NL Cy Young", "KXMLBNLCY"],
    ["alroy", "AL Rookie of the Year", "KXMLBALROY"], ["nlroy", "NL Rookie of the Year", "KXMLBNLROY"]]) k("mlb", "award", n, t, s, "one", "person");
  // Cricket
  k("cricket", "champ", "ipl", "IPL champion", "KXIPL");
  // countries by Kalshi's own names ("person": never matched to our teams, and a country's matches don't pause it)
  k("cricket", "qual", "oly", "To qualify for the 2028 Olympics", "KXSOCRICKETQUAL", "yes", "person", { dated: true });
  // MLS
  // Soccer: titles first, then relegation, how far clubs get in Europe, and the top scorers
  const S = (type: string, name: string, title: string, series: string, comp: string, kind: Spec["kind"] = "one", x: Partial<Spec> = {}) => k("soccer", type, name, title, series, kind, comp ? "team" : "person", { comp, dated: true, ...x });
  for (const [c, t, s] of [["epl", "Premier League winner", "KXPREMIERLEAGUE"], ["ucl", "Champions League winner", "KXUCL"], ["laliga", "La Liga winner", "KXLALIGA"], ["seriea", "Serie A winner", "KXSERIEA"], ["bundesliga", "Bundesliga winner", "KXBUNDESLIGA"],
    ["ligue1", "Ligue 1 winner", "KXLIGUE1"], ["uel", "Europa League winner", "KXUEL"], ["uecl", "Conference League winner", "KXUECL"], ["facup", "FA Cup winner", "KXFACUP"], ["ligamx", "Liga MX Clausura winner", "KXLIGAMX"],
    ["wwc", "Women's World Cup winner", "KXWCW"], ["afcon", "Africa Cup of Nations winner", "KXAFCON"], ["nations", "Nations League winner", "KXUEFANL"], ["mls", "MLS Cup winner", "KXMLSCUP"]]) S("champ", c, t, s, c);
  S("champ", "eflcup", "EFL Cup winner", "KXEFLCUP", "facup"); S("champ", "copadelrey", "Copa del Rey winner", "KXCOPADELREY", "laliga"); S("champ", "dfbpokal", "DFB-Pokal winner", "KXDFBPOKAL", "bundesliga");
  S("conf", "mls-east", "MLS Eastern Conference champion", "KXMLSEAST", "mls"); S("conf", "mls-west", "MLS Western Conference champion", "KXMLSWEST", "mls");
  for (const [c, t, s] of [["epl", "Premier League", "KXEPL"], ["laliga", "La Liga", "KXLALIGA"], ["seriea", "Serie A", "KXSERIEA"], ["bundesliga", "Bundesliga", "KXBUNDESLIGA"], ["ligue1", "Ligue 1", "KXLIGUE1"]]) {
    S("top", c, c === "epl" ? "To finish in the Premier League top 4" : `To finish in the ${t} top 4`, `${s}TOP4`, c, "yes"); S("releg", c, `To be relegated from ${c === "epl" || c === "bundesliga" ? "the " : ""}${t}`, `${s}RELEGATION`, c, "yes");
    S("leader", `${c}-goals`, `${t} top goalscorer`, `${s}LEADER`, "", "one", { ev: /GOAL$/ });
  }
  S("leader", "epl-assists", "Premier League assists leader", "KXEPLLEADER", "", "one", { ev: /AST$/ });
  S("leader", "ucl-goals", "Champions League top goalscorer", "KXUCLLEADER", "", "one", { ev: /GOAL$/ }); S("leader", "ucl-assists", "Champions League assists leader", "KXUCLLEADER", "", "one", { ev: /AST$/ });
  S("leader", "mls-goals", "MLS Golden Boot (most goals)", "KXMLSLEADER", "");
  S("reach", "ucl-top8", "To finish in the top 8 of the Champions League table", "KXUCLTOP8", "ucl", "yes");
  for (const [n, t, e] of [["r16", "round of 16", /RO16$/], ["quarter", "quarterfinals", /QUAR$/], ["semi", "semifinals", /SEMI$/], ["final", "final", /FINAL$/]] as [string, string, RegExp][]) S("reach", `ucl-${n}`, `To reach the Champions League ${t}`, "KXUCLROUND", "ucl", "yes", { ev: e });
  S("award", "ballondor", "Ballon d'Or 2027", "KXBALLONDOR", "", "one", { ev: /-27$/ });
  out.push(...TENNIS); // Tennis: Grand Slams and other titles, year-end rankings (tennis/futures.ts)
  out.push(...golfSpecs() as Spec[]);
  // College football
  k("ncaaf", "champ", "title", "College football champion", "KXNCAAF");
  k("ncaaf", "conf", "final", "To reach the title game", "KXNCAAFFINALIST", "yes");
  k("ncaaf", "award", "heisman", "Heisman Trophy", "KXHEISMAN", "one", "person");
  // College basketball
  k("ncaab", "champ", "title", "College basketball champion", "KXMARMAD");
  k("ncaab", "mm", "seed1", "To be a #1 seed", "KXMARMAD1SEED", "yes");
  k("ncaab", "round", "round", "March Madness", "KXMARMADROUND", "yes", "team", { each: true });
  for (const c of ["ACC", "SEC", "BIG10", "BIG12", "BIGEAST"]) k("ncaab", "conf", c.toLowerCase(), `${c.replace("BIG10", "Big Ten").replace("BIG12", "Big 12").replace("BIGEAST", "Big East")} tournament champion`, `KXNCAAMB${c}`);
  out.push(...(UFC_FUTURES as unknown as Spec[]));
  return out;
}

// ---------- names ----------
export const person = (t: string) => String(t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, "").replace(/[^a-z0-9]/g, "");
// Kalshi names teams by place ("Boston", "Los Angeles L", "Ohio St."); our board uses the sportsbooks' full names, which carry
// the colours and short names in the app. A Kalshi name maps to ours only when exactly one of our teams fits it.
// Names are cleaned once and remembered: college basketball compares ~360 schools with every price, too much work otherwise.
const memo = <T>(f: (s: string) => T) => { const m = new Map<string, T>(); return (s: string): T => { let v = m.get(s); if (v === undefined) { v = f(s); m.set(s, v); } return v; }; };
export const norm = memo((s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/\((chi|md|oh|fl)\)/g, (_, x) => " " + ({ chi: "chicago", md: "maryland", oh: "ohio", fl: "florida" } as any)[x] + " ")
  .replace(/\bst\.?(?=\s|$)/g, "state").replace(/\(.*?\)/g, " ").replace(/[^a-z0-9& ]/g, " ").replace(/\s+/g, " ").trim());
// the books and Kalshi spell some teams differently: each of our names is also tried with these spellings
const ALIAS: [RegExp, string][] = [[/^gw /, "george washington "], [/^se /, "southeastern "], [/^csu /, "cal state "], [/^cal baptist /, "california baptist "],
  [/^fairleigh dickinson /, "fdu "], [/^college of charleston /, "charleston "], [/^chicago white sox$/, "chicago ws"], [/^athletics$/, "a s"],
  [/^oakland athletics$/, "a s"], [/^n colorado /, "northern colorado "], [/^miss valley state /, "mississippi valley state "]];
const variants = memo((o: string) => [o, ...ALIAS.filter(([re]) => re.test(o)).map(([re, to]) => o.replace(re, to))]);
export function fits(kal: string, ours: string) {
  const k = norm(kal);
  return variants(norm(ours)).some((o) => o === k || o.startsWith(k + " ") || (/ [a-z]$/.test(k) && o.startsWith(k)));
}
const QUAL = ["state", "a&m", "a&t", "central", "baptist", "christian", "southern", "tech", "international", "atlantic", "gulf", "wesleyan", "northern", "eastern", "western", "upstate"];
// Out of season a sport may have no games on the board yet: MLB's teams, as the sportsbooks name them
const MLB_TEAMS = ["Arizona Diamondbacks", "Atlanta Braves", "Baltimore Orioles", "Boston Red Sox", "Chicago Cubs", "Chicago White Sox", "Cincinnati Reds", "Cleveland Guardians",
  "Colorado Rockies", "Detroit Tigers", "Houston Astros", "Kansas City Royals", "Los Angeles Angels", "Los Angeles Dodgers", "Miami Marlins", "Milwaukee Brewers", "Minnesota Twins",
  "New York Mets", "New York Yankees", "Athletics", "Philadelphia Phillies", "Pittsburgh Pirates", "San Diego Padres", "San Francisco Giants", "Seattle Mariners", "St. Louis Cardinals",
  "Tampa Bay Rays", "Texas Rangers", "Toronto Blue Jays", "Washington Nationals"];
// A Kalshi name maps to one of our teams when exactly one fits; when several do ("Alabama": Crimson Tide and Alabama St),
// the one named exactly, else not a "State" school, else the one with the shortest name ("Florida Gators")
// a club or country as Kalshi names it, under our name: the one that fits best, when only one does
export function clubName(kal: string, clubs: string[]) {
  let top = 1, hit: string[] = [];
  for (const c of clubs) { const s = sim(kal, c); if (s > top) { top = s; hit = [c]; } else if (s === top && s > 1) hit.push(c); }
  if (!hit.length) hit = clubs.filter((c) => sim(kal, c) === 1);
  return hit.length === 1 ? hit[0] : kal;
}
export function teamName(kal: string, teams: string[]) {
  if (kal === "Other") return "Any other team";
  for (const k of [kal, kal.replace(/\(.*?\)/g, " ").trim()]) {
    let hit = teams.filter((t) => fits(k, t));
    if (hit.length > 1) {
      const exact = hit.filter((t) => norm(t) === norm(k)); if (exact.length === 1) return exact[0];
      // a bare name ("North Carolina") is never the school Kalshi would name in full ("North Carolina A&T", "Alabama St.")
      const nk = norm(k), notState = hit.filter((t) => !variants(norm(t)).some((o) => QUAL.some((q) => o.startsWith(`${nk} ${q} `))));
      if (notState.length) hit = notState;
      const w = Math.min(...hit.map((t) => norm(t).split(" ").length));
      hit = hit.filter((t) => norm(t).split(" ").length === w);
    }
    if (hit.length === 1) return hit[0];
  }
  return kal;
}

// ---------- markets ----------
// One tradable share: key is the market's id at its exchange (outcomes.ext), name what the share is on.
export type Share = { key: string; name: string; state: "open" | "yes" | "no" | "void" | "other"; ask: number | null; bid: number | null; askSize: number; bidSize: number; point: number | null; who: string };
const n = (v: unknown) => (v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
// whom a per-team or per-player event is about: "Alex Ovechkin: Regular Season Goals", "Pro Basketball: Atlanta Total Wins"
export function whoOf(title: string) {
  const [a, b] = title.split(/:\s*/);
  return (b && /^(Pro |NBA|NHL|MLB|NFL|College)/.test(a) ? b.replace(/\s*(Total|Regular Season)\s+\w+$/i, "") : a).trim();
}
export function kalshiShare(x: any, ev: any): Share {
  const final = ["finalized", "settled"].includes(x.status), res = String(x.result ?? "");
  // a win total or milestone: "20+ wins" is Over 19.5; "15+ goals" (strike 14.5, greater) is Over 14.5
  const strike = n(x.floor_strike), point = strike == null ? null : x.strike_type === "greater_or_equal" ? strike - 0.5 : strike;
  return { key: String(x.ticker), name: String(x.yes_sub_title ?? ""), state: x.status === "active" ? "open" : final ? (res === "yes" || res === "no" ? res : "void") : "other",
    ask: n(x.yes_ask_dollars), bid: n(x.yes_bid_dollars), askSize: Number(x.yes_ask_size_fp ?? 1), bidSize: Number(x.yes_bid_size_fp ?? 1), point,
    who: whoOf(String(ev?.title ?? "")) };
}
export function polyShare(x: any): Share | null {
  if (x.active !== true) return null; // placeholder rows ("Player A")
  let prices: number[] = []; try { prices = JSON.parse(x.outcomePrices ?? "[]").map(Number); } catch (_) { /* not final */ }
  const final = x.closed === true && (x.umaResolutionStatus === "resolved" || x.resolutionStatus === "resolved") && // newer markets only have the second one
    prices.length === 2;
  const state = final && prices[0] === 1 && prices[1] === 0 ? "yes" : final && prices[0] === 0 && prices[1] === 1 ? "no" : x.closed !== true && x.acceptingOrders === true ? "open" : "other";
  const p = (v: unknown) => (typeof v === "number" && v > 0 && v < 1 ? v : null);
  return { key: "pm:" + String(x.conditionId ?? x.id), name: String(x.groupItemTitle ?? ""), state, ask: p(x.bestAsk), bid: p(x.bestBid), askSize: 1, bidSize: 1, point: null, who: "" };
}

// ---------- pricing ----------
const r4 = (x: number) => Math.floor(x * 10000 + 1e-6) / 10000; // never round a payout up
export const sharePrice = (ask: number | null) => (ask != null && ask > 0 && ask < 1 && r4(1 / ask) > 1 ? r4(1 / ask) : null);
export type Row = { label: string; player: string | null; point: number | null; price: number; ext: string };
export type Held = { label: string; chance: number | null; why: "sure" | "thin" | "live" };
// shares: one entry per tradable market; label(s) gives the pick's name. paused(name): that team is playing right now.
export function price(spec: Spec, shares: Share[], label: (s: Share) => string, paused: (name: string) => boolean) {
  const rows: Row[] = [], held: Held[] = [], live = new Set<string>();
  for (const s of shares) {
    if (s.state !== "open") continue;
    const tight = s.ask != null && s.ask - (s.bid ?? 0) <= MAX_SPREAD + 1e-9, name = label(s);
    if (spec.kind === "ou") {
      if (paused(name)) { live.add(name); continue; }
      if (!tight || s.point == null) continue;
      const over = s.askSize > 0 ? sharePrice(s.ask) : null, under = s.bid != null && s.bidSize > 0 ? sharePrice(Math.round((1 - s.bid) * 10000) / 10000) : null;
      if (over) rows.push({ label: "Over", player: name, point: s.point, price: over, ext: s.key });
      if (under) rows.push({ label: "Under", player: name, point: s.point, price: under, ext: s.key });
      continue;
    }
    if (paused(name)) { held.push({ label: name, chance: s.bid, why: "live" }); continue; }
    const p = tight && s.askSize > 0 ? sharePrice(s.ask) : null;
    if (p) { rows.push(spec.kind === "yes" ? { label: "Yes", player: name, point: null, price: p, ext: s.key } : { label: name, player: null, point: null, price: p, ext: s.key }); continue; }
    const sure = s.bid != null && s.bid >= 0.9 && (s.ask == null || s.ask >= 1);
    held.push({ label: name, chance: sure || tight ? s.bid : null, why: sure ? "sure" : "thin" });
  }
  for (const label of live) held.push({ label, chance: null, why: "live" });
  // two picks under one name (sel_key): keep neither
  const seen = new Map<string, number>();
  for (const r of rows) { const k = `${r.label}|${r.player ?? ""}|${r.point ?? ""}`; seen.set(k, (seen.get(k) ?? 0) + 1); }
  held.sort((a, b) => (b.chance ?? 0) - (a.chance ?? 0) || a.label.localeCompare(b.label));
  return { rows: rows.filter((r) => seen.get(`${r.label}|${r.player ?? ""}|${r.point ?? ""}`) === 1), held };
}
// Each pick settles on its own market: a Yes (or the winner, or an Over) wins when the share settles yes, an Under when no.
export function result(o: { label: string }, s: Share | undefined): string | null {
  if (!s || !["yes", "no", "void"].includes(s.state)) return null;
  if (s.state === "void") return "void";
  return (s.state === "yes") === (o.label !== "Under") ? "won" : "lost";
}

// ---------- run ----------
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const msg = (e: unknown) => String(e instanceof Error ? e.message : e).slice(0, 200);
async function get(url: string) {
  for (let i = 0; ; i++) {
    const res = await fetch(url, { headers: { "User-Agent": "BetSim/1.0 (play-money sports simulator)", Accept: "application/json" } });
    if (res.ok) return await res.json();
    if (res.status === 404) return null;
    if (i >= 3 || (res.status !== 429 && res.status < 500)) throw new Error(`${new URL(url).hostname} ${res.status}`);
    await new Promise((r) => setTimeout(r, 800 * (i + 1)));
  }
}
async function kalshiEvents(series: string, status: string) {
  const out: any[] = [];
  for (let cur = "", i = 0; i < 10; i++) {
    const d = await get(`${KALSHI}/events?series_ticker=${series}&status=${status}&with_nested_markets=true&limit=200${cur ? "&cursor=" + cur : ""}`);
    out.push(...(d?.events ?? [])); cur = d?.cursor;
    if (!cur || !d?.events?.length) break;
  }
  return out;
}
const chunks = <T>(a: T[], k: number) => Array.from({ length: Math.ceil(a.length / k) }, (_, i) => a.slice(i * k, i * k + k));
// "KXNBAWINS-27ATL" -> "27": the season a per-team or per-player event belongs to
const season = (series: string, ev: string) => (/^(\d{2})/.exec(ev.slice(series.length + 1)) ?? [])[1] ?? "";
// The day the market is decided: Kalshi's expected settlement, or the last trading day
const decided = (ms: any[]) => ms.map((x) => x.expected_expiration_time ?? x.close_time).filter(Boolean).sort().pop() ?? null;
// A market that is decided more than ~10 months from now is for a later season (the current one has settled at Kalshi):
// its title says which season, so it isn't read as this year's race. The year comes from Kalshi's own title or subtitle.
const LATER_DAYS = 300;
const seasonOf = (evs: any[], closes: string | null) => {
  for (const e of evs) for (const t of [e?.title, e?.sub_title]) { const y = /\b(20\d\d)\b/.exec(String(t ?? "")); if (y) return y[1]; }
  return closes ? String(new Date(closes).getUTCFullYear() - 1) : "";
};
const laterTitle = (title: string, evs: any[], closes: string | null) =>
  closes && Date.parse(closes) - Date.now() > LATER_DAYS * 864e5 && seasonOf(evs, closes) ? `${title} · ${seasonOf(evs, closes)} season` : title;
const titleOf = (spec: Spec, ev: any) => {
  if (spec.titled) return spec.titled(ev);
  if (!spec.each) return spec.title;
  const t = String(ev.title ?? "").replace(/^Men'?s\s*/i, "").replace(/\s*Qualifiers?$/i, "");
  // the names fans use; Kalshi's first round (76 teams from 2027) is making the tournament
  const fan: Record<string, string> = { "Opening Round": "play in the Opening Round", "Round of 76": "make the tournament", "Round of 68": "make the tournament",
    "Round of 64": "reach the Round of 64", "Round of 32": "reach the Round of 32", "Round of 16": "reach the Sweet 16", "Round of 8": "reach the Elite Eight",
    "Semifinals": "reach the Final Four", "Championship Game": "reach the title game" };
  return `March Madness: ${fan[t] ?? "reach the " + t}`;
};

async function run(only: string | null) {
  const ts = new Date().toISOString();
  const { data: st } = await db.from("sync_state").select("*").eq("key", "kxfut").maybeSingle();
  if (!only && st?.last_run_at && Date.now() - new Date(st.last_run_at).getTime() < MIN_INTERVAL_MS) return { skipped: true, reason: "refreshed recently" };
  await db.from("sync_state").upsert({ key: "kxfut", last_run_at: ts });
  const { data: cfg } = await db.from("app_config").select("key,value").eq("key", "futures_kalshi").maybeSingle();
  if (cfg && Number(cfg.value) === 0) return { ok: true, off: true };

  const all = specs().filter((s) => !only || s.sport === only);
  // our team names per sport (the sportsbooks' names), and the teams playing right now
  const teams = new Map<string, string[]>(), playing = new Map<string, Set<string>>();
  for (const sp of [...new Set(all.map((s) => s.sport))]) {
    // the names from the sport's latest games (last season's, out of season)
    const { data: ms } = await db.from("matches").select("home,away,commence_time,status").eq("source", "odds_api").eq("sport_key", SPORT[sp].key).order("commence_time", { ascending: false }).limit(5000);
    const got = [...new Set<string>((ms ?? []).flatMap((m: any) => [String(m.home), String(m.away)]))];
    teams.set(sp, got.length ? got : sp === "mlb" ? MLB_TEAMS : []);
    const now = Date.now(), on = new Set<string>();
    for (const m of ms ?? []) { const t = Date.parse(m.commence_time); if (m.status === "open" && t <= now && now - t < GAME_HOURS[sp] * 3600e3) { on.add(m.home); on.add(m.away); } }
    playing.set(sp, on);
  }
  const golf = all.some((s) => s.sport === "golf") ? await golfHold(db) : null;
  // what's on the board now
  const { data: have } = await db.from("matches").select("id,external_id,status,sport_key").eq("source", "futures").like("external_id", "kx:%").eq("status", "open");
  const haveBy = new Map<string, any>((have ?? []).map((m: any) => [String(m.external_id), m]));
  const polyTags = [...new Set(all.filter((s) => s.src === "poly").map((s) => s.poly!.tag))];
  const polyBy = new Map<string, any[]>();
  // (Polymarket gives at most 100 events a call, whatever the limit asked for)
  for (const t of polyTags) { const l: any[] = []; for (let off = 0; off < 1000; off += 100) { const d = await get(`${POLY}/events?tag_slug=${t}&closed=false&limit=100&offset=${off}`).catch(() => null); l.push(...(d ?? [])); if ((d ?? []).length < 100) break; } polyBy.set(t, l); }

  const out: Record<string, unknown> = {}, errors: string[] = [];
  let quoted = 0, graded = 0;
  const titles = new Set<string>(); // UFC: the questions Kalshi has, so Polymarket's version of one is left out
  const seenExt = new Set<string>(), listed: string[] = []; // listed: the Kalshi events seen in this run
  for (const spec of all) {
    const tag = `${spec.sport}:${spec.type}:${spec.name}`;
    try {
      // the markets of this spec: [external id, title, decided by, shares]
      const markets: { ext: string; name: string; title: string; closes: string | null; shares: Share[] }[] = [];
      if (spec.src === "kalshi") {
        if (spec.sport === "soccer" || spec.sport === "tennis" || spec.sport === "golf") await new Promise((r) => setTimeout(r, 200)); // many series in a row: Kalshi limits the pace
        const evs = (await kalshiEvents(spec.series!, "open")).filter((e) => !spec.ev || spec.ev.test(e.event_ticker)); listed.push(...evs.map((e) => String(e.event_ticker)));
        if (spec.kind === "ou") {
          // one event per team or player: grouped by season into one market
          const by = new Map<string, any[]>();
          for (const e of evs) { const s = season(spec.series!, e.event_ticker); if (s) (by.get(s) ?? by.set(s, []).get(s)!).push(e); }
          for (const [s, list] of by){ const closes = decided(list.flatMap((e) => e.markets ?? []));
            markets.push({ ext: `kx:${spec.series}-${s}`, name: spec.name, title: spec.titled ? spec.titled(list[0]) : laterTitle(spec.title, list, closes), closes,
            shares: list.flatMap((e) => (e.markets ?? []).map((x: any) => kalshiShare(x, e))) }); }
        } else {
          for (const e of evs) {
            const ms = e.markets ?? [];
            if (!ms.length || (spec.named && !spec.named(e))) continue;
            if (spec.named) titles.add(person(spec.named(e)!));
            markets.push({ ext: `kx:${e.event_ticker}`, name: spec.each ? (spec.sport === "tennis" ? `${spec.name}-` : "") + String(e.event_ticker).split("-").pop()!.toLowerCase() : spec.name, title: spec.named?.(e) ?? (spec.dated && !spec.titled ? spec.title : spec.titled ? titleOf(spec, e) : laterTitle(titleOf(spec, e), [e], decided(ms))), closes: decided(ms),
              shares: ms.map((x: any) => ({ ...kalshiShare(x, e), ...(spec.as ? { name: spec.as } : {}) })) });
          }
          // one market per spec unless each: the current season (the one decided first); a later season shows only once it has settled
          if (!spec.each && markets.length > 1) { markets.sort((a, b) => String(a.closes).localeCompare(String(b.closes))); markets.splice(1); }
        }
      } else if (spec.each) {
        // (when a Kalshi list couldn't be read, its questions aren't known: Polymarket's wait for the next run)
        if (errors.some((x) => x.startsWith(`${spec.sport}:`))) throw new Error("waiting for Kalshi's list");
        for (const ev of polyBy.get(spec.poly!.tag) ?? []) {
          const t = spec.poly!.title.test(String(ev.title ?? "")) ? spec.named!(ev) : null; if (!t || titles.has(person(t))) continue;
          markets.push({ ext: `kx:pm:${ev.slug}`, name: String(ev.id), title: t, closes: ev.endDate ?? null,
            shares: ((ev.markets ?? []).map(polyShare).filter(Boolean) as Share[]).map((s) => ({ ...s, name: spec.subject?.(ev) || s.name })) });
        }
      } else {
        const ev = (polyBy.get(spec.poly!.tag) ?? []).find((e: any) => spec.poly!.title.test(String(e.title ?? "")));
        const yr = /\b20(\d\d)\b/.exec(String(ev?.title ?? ""))?.[1];
        if (ev && !(spec.unless && listed.some((t) => t.startsWith(`${spec.unless}-${yr}`)))) markets.push({ ext: `kx:pm:${ev.slug}`, name: spec.name, title: spec.named?.(ev) ?? spec.title, closes: ev.endDate ?? null,
          shares: (ev.markets ?? []).map(polyShare).filter(Boolean) as Share[] });
      }
      // markets already on the board that are no longer open at the exchange: read them to grade
      for (const [ext, m] of haveBy) {
        if (!String(m.sport_key).startsWith(`${spec.sport}x:${spec.type}:`) || markets.some((x) => x.ext === ext)) continue;
        if (!spec.each && m.sport_key !== `${spec.sport}x:${spec.type}:${spec.name}`) continue;
        if (spec.each && !ext.startsWith(spec.src === "poly" ? "kx:pm:" : `kx:${spec.series}-`)) continue; // another series' (men's and women's titles are two)
        let shares: Share[] = [];
        if (ext.startsWith("kx:pm:")) {
          const ev = (await get(`${POLY}/events?slug=${ext.slice(6)}`))?.[0];
          shares = (ev?.markets ?? []).map(polyShare).filter(Boolean) as Share[];
        } else if (spec.kind === "ou") {
          const evs = [...(await kalshiEvents(spec.series!, "closed")), ...(await kalshiEvents(spec.series!, "settled"))].filter((e) => `kx:${spec.series}-${season(spec.series!, e.event_ticker)}` === ext);
          shares = evs.flatMap((e) => (e.markets ?? []).map((x: any) => kalshiShare(x, e)));
        } else {
          const e = (await get(`${KALSHI}/events/${ext.slice(3)}?with_nested_markets=true`))?.event;
          shares = (e?.markets ?? []).map((x: any) => kalshiShare(x, e));
        }
        markets.push({ ext, name: String(m.sport_key).split(":")[2], title: "", closes: null, shares });
      }
      const res: Record<string, unknown> = {};
      for (const mk of markets) {
        seenExt.add(mk.ext);
        const byKey = new Map(mk.shares.map((s) => [s.key, s]));
        let m: any = haveBy.get(mk.ext) ?? null;
        // 1) grade what is official
        if (m) {
          const { data: outs } = await db.from("outcomes").select("id,label,ext,result").eq("match_id", m.id).range(0, 9999);
          const results = (outs ?? []).filter((o: any) => !o.result && o.ext).map((o: any) => ({ id: o.id, result: result(o, byKey.get(o.ext)) })).filter((r: any) => r.result) as { id: number; result: string }[];
          if (results.length) {
            for (const c of chunks(results.map((r) => r.id), 200)) await db.from("outcomes").update({ active: false }).in("id", c);
            const { error } = await db.rpc("set_outcome_results", { p_results: results });
            if (error) throw new Error(`set results: ${error.message}`);
            await db.rpc("apply_outcome_results", { p_match: m.id });
            graded += results.length;
          }
          const got = new Set(results.map((r) => r.id));
          const left = (outs ?? []).filter((o: any) => !o.result && !got.has(o.id));
          // every market settled and every pick graded: the market is finished
          const over = mk.shares.length > 0 && mk.shares.every((s) => s.state !== "open" && s.state !== "other");
          if (over && !left.length) {
            await db.from("outcomes").update({ active: false }).eq("match_id", m.id);
            await db.from("matches").update({ status: "settled", settled_at: ts, futures_held: null }).eq("id", m.id);
            res[mk.ext] = "settled"; continue;
          }
          if (!mk.title) { await db.from("outcomes").update({ active: false }).eq("match_id", m.id).eq("active", true); res[mk.ext] = "closed"; continue; }
        }
        if (!mk.title) continue;
        // 2) prices
        const names = spec.comp ? TEAMS[spec.comp] : teams.get(spec.sport) ?? [], ours = memo((t: string) => spec.comp ? clubName(t, names) : teamName(t, names)), on = playing.get(spec.sport) ?? new Set<string>();
        const label = (s: Share) => spec.kind === "ou" ? (spec.who === "team" ? ours(s.who) : s.who) : spec.who === "team" ? ours(s.name) : s.name;
        const anyGame = spec.sport === "ufc" ? [...on].some((x) => person(mk.title).includes(person(x)) || mk.shares.some((s) => person(label(s)) === person(x))) : on.size > 0; // UFC: someone this market is about is on tonight's card
        const onP = new Set([...on].map(person));
        const paused = (name: string) => spec.sport === "tennis" ? onP.has(person(name)) : spec.who === "team" ? on.has(name) : (spec.type === "mile" || spec.sport === "ufc") && anyGame || (spec.sport === "golf" && golf!.paused(spec));
        const priced = price(spec, mk.shares, label, paused);
        const last = spec.sport === "golf" ? golf!.closes(spec, mk.ext, mk.closes) : mk.closes, closes = last && Date.parse(last) > Date.now() ? last : null;
        if (!closes || (!priced.rows.length && !priced.held.length)) {
          if (m) { await db.from("outcomes").update({ active: false }).eq("match_id", m.id).eq("active", true); await db.from("matches").update({ futures_held: null }).eq("id", m.id); }
          res[mk.ext] = closes ? 0 : "closed"; continue;
        }
        if (!m && spec.sport === "tennis" && !priced.rows.length) { res[mk.ext] = 0; continue; } // nobody is selling any of it: not listed until someone does
        const S = SPORT[spec.sport], book = spec.src === "kalshi" ? "Kalshi" : "Polymarket";
        const up = await db.from("matches").upsert({
          source: "futures", external_id: mk.ext, sport_key: `${spec.sport}x:${spec.type}:${mk.name}`, sport: S.sport, league: S.league,
          home: mk.title, away: `${S.league} futures`, commence_time: closes, odds_home: 1.01, odds_away: 1.01, odds_draw: null, bookmaker: book, odds_updated_at: ts,
          futures_held: priced.held,
        }, { onConflict: "external_id" }).select("id,status").single();
        if (up.error) throw new Error(`match upsert: ${up.error.message}`);
        m = up.data; if (m.status !== "open") continue;
        const rows = priced.rows.map((r) => ({ ...r, match_id: m.id, market_key: "outrights", book, sel_key: `outrights|${r.label}|${r.player ?? ""}|${r.point ?? ""}`, active: true, updated_at: ts }));
        for (const c of chunks(rows, 500)) {
          const { error } = await db.from("outcomes").upsert(c, { onConflict: "match_id,sel_key" });
          if (error) throw new Error(`outcomes upsert: ${error.message}`);
        }
        await db.from("outcomes").update({ active: false }).eq("match_id", m.id).eq("active", true).lt("updated_at", ts);
        quoted += rows.length; res[mk.ext] = rows.length;
      }
      out[tag] = Object.keys(res).length ? res : "nothing listed";
    } catch (e) { errors.push(`${tag}: ${msg(e)}`); out[tag] = { error: msg(e) }; }
  }
  await db.from("sync_state").upsert({ key: "kxfut", last_ok_at: ts, last_error: errors.length ? errors.join(" | ").slice(0, 900) : null, games_upserted: quoted });
  return { ok: true, quoted, graded, errors: errors.length, markets: out };
}

// ---------- price history (the charts) ----------
// Kalshi's daily price for a market, as [unix day, chance %] (the midpoint of the closing bid and ask), cached in
// fut_history for 6 hours. Polymarket's history isn't reachable from here, so its picks have no chart.
const HIST_TTL_MS = 6 * 3600e3, HIST_DAYS = 150;
// Series that hardly trade: a lone trade far from any quote draws a crash that never happened. Their charts use quoted days
// only (buyer and seller close), and start after the last break of over a week.
const THIN = ["KXSOCRICKETQUAL"];
export function histDays(candles: any[], thin = false) {
  const out: [number, number][] = [];
  for (const k of candles ?? []) {
    const b = n(k?.yes_bid?.close_dollars), a = n(k?.yes_ask?.close_dollars), p = n(k?.price?.close_dollars);
    const mid = b != null && a != null && a > 0 && a - b <= 0.2 ? (a + b) / 2 : thin ? null : p;
    if (mid == null || !(mid >= 0) || mid > 1) continue;
    const day = Math.floor(Number(k.end_period_ts) / 86400) - 1; // the candle for a day ends at the next midnight (UTC)
    if (out.length && out[out.length - 1][0] === day) out.pop();
    if (thin && out.length && day - out[out.length - 1][0] > 7) out.length = 0;
    out.push([day, Math.round(mid * 1000) / 10]);
  }
  return out;
}
// today (US Eastern, where Kalshi's days end) as a unix day, for the price now
const todayET = () => Math.floor((Date.now() - 5 * 3600e3) / 86400e3);
async function history(exts: string[], ttlMs = HIST_TTL_MS) {
  const want = [...new Set(exts.filter((e) => typeof e === "string" && /^[A-Z0-9][A-Z0-9.\-]{5,80}$/.test(e)))].slice(0, 400);
  if (!want.length) return { ok: true, n: 0 };
  const fresh = new Set<string>();
  for (const c of chunks(want, 150)) {
    const { data } = await db.from("fut_history").select("ext,at").in("ext", c);
    for (const r of data ?? []) if (Date.now() - Date.parse(r.at) < ttlMs) fresh.add(r.ext);
  }
  const todo = want.filter((e) => !fresh.has(e)), end = Math.floor(Date.now() / 1000), start = end - HIST_DAYS * 86400;
  let done = 0, i = 0;
  const t0 = Date.now();
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (i < todo.length && Date.now() - t0 < 100e3) {
      const t = todo[i++];
      const [d, mk] = await Promise.all([get(`${KALSHI}/series/${t.split("-")[0]}/markets/${t}/candlesticks?start_ts=${start}&end_ts=${end}&period_interval=1440`).catch(() => null),
        get(`${KALSHI}/markets/${t}`).catch(() => null)]);
      if (!d) continue;
      // the day in progress isn't a candle yet: its point is the price now
      const days = histDays(d.candlesticks, THIN.includes(t.split("-")[0])), x = mk?.market, b = n(x?.yes_bid_dollars), a = n(x?.yes_ask_dollars);
      if (x?.status === "active" && b != null && a != null && a > 0 && a - b <= 0.2) { const td = todayET(); while (days.length && days[days.length - 1][0] >= td) days.pop(); days.push([td, Math.round((a + b) / 2 * 1000) / 10]); }
      await db.from("fut_history").upsert({ ext: t, at: new Date().toISOString(), days });
      done++;
    }
  }));
  return { ok: true, asked: want.length, cached: fresh.size, fetched: done };
}
// Keep the charts of a sport's markets ready: every Kalshi pick on the board with at least a 2% chance (win totals and
// milestones too: each line's market is one chart, shared by its Over and Under)
async function warm(sport: string) {
  const { data: ms } = await db.from("matches").select("id,sport_key").eq("source", "futures").eq("status", "open").like("sport_key", `${sport}x:%`);
  const ids = (ms ?? []).map((m: any) => m.id);
  const exts: string[] = [];
  for (const c of chunks(ids, 100)) {
    const { data } = await db.from("outcomes").select("ext,price").in("match_id", c).eq("active", true).lte("price", 50).not("ext", "is", null).range(0, 4999);
    for (const o of data ?? []) if (!String(o.ext).startsWith("pm:")) exts.push(String(o.ext));
  }
  return { sport, ...(await history(exts)) };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  let body: any = {};
  try { body = await req.json(); } catch (_) { /* cron sends {} */ }
  const sp = typeof body.sport === "string" && SPORT[body.sport] ? body.sport : null;
  try {
    if (body.action === "history") return json(await history(Array.isArray(body.exts) ? body.exts : [], Math.max(1800e3, Math.min(HIST_TTL_MS, Number(body.ttl_min) * 60e3 || HIST_TTL_MS))));
    if (body.action === "warm") return json(sp ? await warm(sp) : { ok: false, reason: "sport" });
    return json(await run(sp));
  }
  catch (e) { await db.from("sync_state").upsert({ key: "kxfut", last_error: msg(e) }); return json({ error: msg(e) }, 502); }
});
