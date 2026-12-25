// BetSim live betting: in-game prices from Kalshi, a regulated US exchange. Every price is Kalshi's own; nothing is made up.
//  - action "sync" (cron, every 30 seconds): for each game in progress, copies the open Kalshi markets for it into
//    outcomes (market_key 'live'), then grades live bets whose Kalshi market has settled.
//  - action "bet": waits 5 seconds, reads the market from Kalshi again, and places the bet at that price
//    (or answers { changed, price } when it got worse, so the player can accept the new price).
//  - action "quote": a fresh cash out offer for a live bet (what its side sells for on Kalshi right now).
//  - action "chart": minute-by-minute prices of one market since the start of the game.
//  - action "props" {match_id}: in-game player props for college basketball and college football, which Kalshi doesn't list:
//    the sportsbooks' own live prices from the odds feed (Odds API), read when someone is looking at the game (at most once
//    a minute a game) and graded from ESPN's final box score.
//  - action "pregame" {sport} (cron, every 5 minutes a sport): before a game starts, Kalshi's prices for every market it lists
//    well (winner, spreads, totals, team totals, halves/periods, overtime, player milestones) are written as that market's
//    ordinary pregame picks (book 'Kalshi'), and matches.kalshi_keys says which markets they cover, so sync-nfl doesn't pay
//    the odds feed for them. A market whose Kalshi price is too wide (see kalshi_max_overround) is left to the sportsbooks.
//  - action "pregame_refresh" {outcome_ids}: reads those Kalshi pregame picks again (for a cash out).
// Kalshi's public market data needs no key; the odds feed's key is the ODDS_API_KEY secret.
import { LEAGUES } from "../soccer/leagues.ts";
import { isCricket, LIVE_GAP, liveRows } from "../cricket/lib.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const K = "https://api.elections.kalshi.com/trade-api/v2";
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// A side is only offered between 3¢ and 97¢: past that the odds are too lopsided to be worth showing.
export const MIN_ASK = 0.03, MAX_ASK = 0.97;
// How long after the start a game is still looked at
const LIVE_HOURS = 8;

async function kget(path: string): Promise<any> {
  for (let i = 0; ; i++) {
    const r = await fetch(K + path, { headers: { Accept: "application/json" } });
    if (r.ok) return await r.json();
    if (r.status === 404) return null;
    if (i >= 3 || (r.status !== 429 && r.status < 500)) throw new Error(`kalshi ${r.status} ${path.split("?")[0]}`);
    await sleep(Math.max(400 * 2 ** i, Math.min(5000, 1000 * Number(r.headers.get("x-ratelimit-reset") ?? 0)))); // Kalshi says when it will answer again
  }
}
async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

// ---------- which Kalshi series each sport offers live ----------
// kind: team (a winner: one market per team, sometimes a Tie), spread, total, tt (team total), prop (player ladder),
//       yesno (overtime, extra innings), margin (winning margin ranges)
// cat is the section it shows under in the app; title names the market.
type Ser = { s: string; kind: "team" | "spread" | "total" | "tt" | "prop" | "yesno" | "margin"; cat: string; title: string; draw?: boolean };
const P = (s: string, title: string): Ser => ({ s, kind: "prop", cat: "Players", title });
const W = (s: string, title: string): Ser => ({ s, kind: "team", cat: "Periods", title });
const GAMEL = (pre: string, unit: string): Ser[] => [
  { s: pre + "GAME", kind: "team", cat: "Game", title: "Winner" },
  { s: pre + "SPREAD", kind: "spread", cat: "Game", title: "Spread" },
  { s: pre + "TOTAL", kind: "total", cat: "Game", title: `Total ${unit}` },
  { s: pre + "TEAMTOTAL", kind: "tt", cat: "Game", title: "Team totals" },
];
export const SPORTS: Record<string, { key: string; pre: string; series: Ser[] }> = {
  nba: { key: "basketball_nba", pre: "KXNBA", series: [...GAMEL("KXNBA", "points"),
    W("KXNBA1Q", "1st quarter winner"), W("KXNBA2Q", "2nd quarter winner"), W("KXNBA3Q", "3rd quarter winner"), W("KXNBA4Q", "4th quarter winner"),
    W("KXNBA1H", "1st half winner"), W("KXNBA2H", "2nd half winner"), { s: "KXNBAOT", kind: "yesno", cat: "Periods", title: "Overtime" },
    P("KXNBAPTS", "Points"), P("KXNBAREB", "Rebounds"), P("KXNBAAST", "Assists"), P("KXNBA3PT", "Threes")] },
  nfl: { key: "americanfootball_nfl", pre: "KXNFL", series: [...GAMEL("KXNFL", "points"),
    W("KXNFL1Q", "1st quarter winner"), W("KXNFL2Q", "2nd quarter winner"), W("KXNFL3Q", "3rd quarter winner"), W("KXNFL4Q", "4th quarter winner"),
    W("KXNFL1H", "1st half winner"), W("KXNFL2H", "2nd half winner"), { s: "KXNFLOT", kind: "yesno", cat: "Periods", title: "Overtime" },
    P("KXNFLTD", "Touchdowns"), P("KXNFLPASSYDS", "Passing yards"), P("KXNFLRSHYDS", "Rushing yards"), P("KXNFLRECYDS", "Receiving yards"), P("KXNFLREC", "Receptions")] },
  ncaaf: { key: "americanfootball_ncaaf", pre: "KXNCAAF", series: [...GAMEL("KXNCAAF", "points"),
    W("KXNCAAF1Q", "1st quarter winner"), W("KXNCAAF2Q", "2nd quarter winner"), W("KXNCAAF3Q", "3rd quarter winner"), W("KXNCAAF4Q", "4th quarter winner"),
    W("KXNCAAF1H", "1st half winner"), W("KXNCAAF2H", "2nd half winner"), { s: "KXNCAAFOT", kind: "yesno", cat: "Periods", title: "Overtime" },
    { s: "KXNCAAFWINMARGIN", kind: "margin", cat: "Game", title: "Winning margin" }] },
  ncaab: { key: "basketball_ncaab", pre: "KXNCAAMB", series: [...GAMEL("KXNCAAMB", "points"),
    W("KXNCAAMB1H", "1st half winner"), W("KXNCAAMB2H", "2nd half winner"),
    { s: "KXNCAAMB1HSPREAD", kind: "spread", cat: "Periods", title: "1st half spread" }, { s: "KXNCAAMB1HTOTAL", kind: "total", cat: "Periods", title: "1st half total" },
    { s: "KXNCAAMB2HSPREAD", kind: "spread", cat: "Periods", title: "2nd half spread" }, { s: "KXNCAAMB2HTOTAL", kind: "total", cat: "Periods", title: "2nd half total" },
    { s: "KXNCAAMBOT", kind: "yesno", cat: "Periods", title: "Overtime" }, { s: "KXNCAAMBWINMARGIN", kind: "margin", cat: "Game", title: "Winning margin" }] },
  // NHL winner includes overtime and the shootout (no tie); a period winner can be a tie
  nhl: { key: "icehockey_nhl", pre: "KXNHL", series: [...GAMEL("KXNHL", "goals"),
    W("KXNHL1P", "1st period winner"), W("KXNHL2P", "2nd period winner"), W("KXNHL3P", "3rd period winner"),
    { s: "KXNHL1PSPREAD", kind: "spread", cat: "Periods", title: "1st period spread" }, { s: "KXNHL1PTOTAL", kind: "total", cat: "Periods", title: "1st period total" },
    { s: "KXNHL2PSPREAD", kind: "spread", cat: "Periods", title: "2nd period spread" }, { s: "KXNHL2PTOTAL", kind: "total", cat: "Periods", title: "2nd period total" },
    { s: "KXNHL3PSPREAD", kind: "spread", cat: "Periods", title: "3rd period spread" }, { s: "KXNHL3PTOTAL", kind: "total", cat: "Periods", title: "3rd period total" },
    { s: "KXNHLOT", kind: "yesno", cat: "Periods", title: "Overtime" }, { s: "KXNHLF10G", kind: "yesno", cat: "Periods", title: "Goal in the first 10 minutes" },
    P("KXNHLGOAL", "Goals"), P("KXNHLPTS", "Points"), P("KXNHLAST", "Assists"), P("KXNHLSAVE", "Saves")] },
  mlb: { key: "baseball_mlb", pre: "KXMLB", series: [...GAMEL("KXMLB", "runs"),
    W("KXMLBF5", "First 5 innings winner"), { s: "KXMLBEXTRAS", kind: "yesno", cat: "Periods", title: "Extra innings" },
    P("KXMLBHIT", "Hits"), P("KXMLBHR", "Home runs"), P("KXMLBTB", "Total bases"), P("KXMLBRBI", "RBIs"), P("KXMLBKS", "Strikeouts")] },
};
const sportOfKey = (k: string) => Object.entries(SPORTS).find(([, v]) => v.key === k)?.[0];
// Soccer: one sport with a Kalshi prefix per competition (the soccer function links each match: info.pre, info.k). 90 minutes plus
// stoppage time, so a draw is a result of its own. Pregame picks are the soccer function's too.
const SOC: [string, Omit<Ser, "s" | "draw">][] = [["GAME", { kind: "team", cat: "Game", title: "Match result" }], ["SPREAD", { kind: "spread", cat: "Game", title: "Spread" }], ["TOTAL", { kind: "total", cat: "Game", title: "Total goals" }],
  ["TEAMTOTAL", { kind: "tt", cat: "Game", title: "Team totals" }], ["BTTS", { kind: "yesno", cat: "Game", title: "Both teams to score" }], ["FTTS", { kind: "team", cat: "Game", title: "First team to score" }], ["ADVANCE", { kind: "team", cat: "Game", title: "To advance" }],
  ...(["1st", "2nd"] as const).flatMap((h, i): [string, Omit<Ser, "s" | "draw">][] => [[`${i + 1}H`, { kind: "team", cat: "Periods", title: `${h} half result` }], [`${i + 1}HSPREAD`, { kind: "spread", cat: "Periods", title: `${h} half spread` }],
    [`${i + 1}HTOTAL`, { kind: "total", cat: "Periods", title: `${h} half total` }], [`${i + 1}HBTTS`, { kind: "yesno", cat: "Periods", title: `Both teams to score, ${h} half` }]]),
  ["GOAL", { kind: "prop", cat: "Players", title: "Goals" }], ["AST", { kind: "prop", cat: "Players", title: "Assists" }], ["SOT", { kind: "prop", cat: "Players", title: "Shots on target" }]];
export const SOCCER = new Map<string, Sp>(LEAGUES.filter((l) => l.k && l.s.length).map((l) => [l.k!, { key: "soccer", pre: l.k!, series: SOC.filter(([c]) => l.s.includes(c)).map(([c, x]) => ({ s: l.k! + c, ...x, draw: true })) }]));

// ---------- matching a Kalshi game to ours ----------
// Kalshi names teams by place ("Boston", "Los Angeles L", "Montana St.", "Miami (FL)"); ours are full names.
export const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/\((chi|md|oh|fl)\)/g, (_, x) => " " + ({ chi: "chicago", md: "maryland", oh: "ohio", fl: "florida" } as any)[x] + " ")
  .replace(/\bst\.?(?=\s|$)/g, "state").replace(/\(.*?\)/g, " ").replace(/[^a-z0-9& ]/g, " ").replace(/\s+/g, " ").trim();
// the odds feed and Kalshi spell some schools differently (checked against a weekend of college basketball): each of our names
// is also tried with these spellings; a match still needs both teams to fit, on the same date
const ALIAS: [RegExp, string][] = [[/^gw /, "george washington "], [/^se /, "southeastern "], [/^se /, "southeast "], [/^csu /, "cal state "],
  [/ univ /, " university "], [/ int l /, " international "], [/^southern jaguars$/, "southern university"], [/^fairleigh dickinson /, "fdu "],
  [/^loyola chicago /, "loyola chicago "], [/^n colorado /, "northern colorado "], [/^miss valley state /, "mississippi valley state "]];
const variants = (o: string) => [o, ...ALIAS.filter(([re]) => re.test(o)).map(([re, to]) => o.replace(re, to))];
export function nameFits(kal: string, ours: string) {
  const k = norm(kal);
  // "Los Angeles L" ends in the first letter of the nickname
  return variants(norm(ours)).some((o) => o === k || o.startsWith(k + " ") || (/ [a-z]$/.test(k) && o.startsWith(k)));
}
const MON: Record<string, number> = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };
// "26DEC10NYKCHA" or "26OCT282000MILTB" -> "2026-12-10"
export function codeDay(code: string) {
  const m = /^(\d{2})([A-Z]{3})(\d{2})/.exec(code); if (!m) return null;
  return `20${m[1]}-${String(MON[m[2]] + 1).padStart(2, "0")}-${m[3]}`;
}
const etDay = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/New_York" });

// Pick the match whose two teams both fit the Kalshi game's two names, on the same US date
export function findMatch(names: string[], day: string, matches: any[]) {
  let best: any = null, bestScore = -1;
  for (const m of matches) {
    if (etDay(m.commence_time) !== day) continue;
    const ok = names.every((n) => nameFits(n, m.home) || nameFits(n, m.away)) && names.some((n) => nameFits(n, m.home)) && names.some((n) => nameFits(n, m.away));
    if (!ok) continue;
    const score = names.reduce((a, n) => a + norm(n).length, 0) - (norm(m.home).length + norm(m.away).length) / 100;
    if (score > bestScore) { best = m; bestScore = score; }
  }
  return best;
}

// ---------- prices ----------
const num = (v: any) => (v == null || v === "" ? null : Number(v));
// what each side of a market costs to buy (ask) and sells for (bid), in dollars
export function sides(mk: any) {
  const yb = num(mk.yes_bid_dollars) ?? 0, ya = num(mk.yes_ask_dollars), nb = num(mk.no_bid_dollars) ?? (ya != null ? 1 - ya : 0), na = num(mk.no_ask_dollars) ?? (1 - yb);
  return { yes: { ask: ya, bid: yb }, no: { ask: na, bid: nb } };
}
const tradable = (mk: any, ask: number | null) => mk.status === "active" && ask != null && ask >= MIN_ASK && ask <= MAX_ASK;
const r4 = (x: number) => Math.round(x * 10000) / 10000;

// Turn one Kalshi market into our picks (one or two sides)
export function picks(ser: Ser, mk: any, code: string, team: (abbr: string) => string | null, other: (t: string) => string) {
  const suffix = mk.ticker.slice(ser.s.length + code.length + 2); // after "SERIES-CODE-"
  const letters = suffix.replace(/[^A-Z]/g, "");
  const strike = num(mk.floor_strike);
  const out: { side: "yes" | "no"; label: string; player: string | null; point: number | null }[] = [];
  const yesOnly = (label: string, player: string | null = null, point: number | null = null) => out.push({ side: "yes", label, player, point });
  switch (ser.kind) {
    case "team": {
      const t = /^TIE$/.test(suffix) ? (ser.draw ? "Draw" : "Tie") : suffix === "NONE" ? "No goal" : team(suffix);
      if (t) yesOnly(t);
      break;
    }
    case "spread": {
      const t = team(letters); if (!t || strike == null) break;
      out.push({ side: "yes", label: t, player: null, point: -strike }, { side: "no", label: other(t), player: null, point: strike });
      break;
    }
    case "total":
      if (strike == null) break;
      out.push({ side: "yes", label: "Over", player: null, point: strike }, { side: "no", label: "Under", player: null, point: strike });
      break;
    case "tt": {
      const t = team(letters); if (!t || strike == null) break;
      out.push({ side: "yes", label: "Over", player: t, point: strike }, { side: "no", label: "Under", player: t, point: strike });
      break;
    }
    case "prop": {
      const who = String(mk.yes_sub_title ?? "").split(":")[0].trim();
      if (!who || strike == null) break;
      out.push({ side: "yes", label: "Over", player: who, point: strike }, { side: "no", label: "Under", player: who, point: strike });
      break;
    }
    case "yesno":
      out.push({ side: "yes", label: "Yes", player: null, point: null }, { side: "no", label: "No", player: null, point: null });
      break;
    case "margin": {
      const m = /^([A-Z]+)(\d+)(?:TO(\d+)|PLUS)$/.exec(suffix), t = m ? team(m[1]) : null;
      if (!t || !m) break;
      yesOnly(`${t} by ${m[2]}${m[3] ? "–" + m[3] : "+"}`, null, Number(m[2]));
      break;
    }
  }
  return out;
}

export function rowsFor(match: any, code: string, ser: Ser, markets: any[], team: (a: string) => string | null, sOrder: number, ts: string) {
  const other = (t: string) => (t === match.home ? match.away : match.home);
  const rows: any[] = [];
  for (const mk of markets) {
    const px = sides(mk);
    for (const p of picks(ser, mk, code, team, other)) {
      const v = px[p.side];
      rows.push({
        match_id: match.id, market_key: "live", sel_key: `live:${mk.ticker}:${p.side}`, label: p.label, player: p.player, point: p.point,
        price: v.ask && v.ask > 0 ? r4(1 / v.ask) : null, bid: v.bid, book: "kalshi", active: tradable(mk, v.ask), updated_at: ts,
        ext: mk.ticker, side: p.side, grp: `${ser.cat}|${ser.title}`, ord: sOrder * 1000 + Math.min(999, Math.round((Math.abs(num(mk.floor_strike) ?? 0)) * 2)),
      });
    }
  }
  return rows;
}

// ---------- sync ----------
type Sp = (typeof SPORTS)[string];
// Find Kalshi's code for each game once (the winner series lists every game; it stays open while the game is on)
async function mapGames(sp: Sp, mine: any[]) {
  const evs: any[] = []; let mapped = 0;
  for (let cur = ""; ;) {
    const d = await kget(`/events?series_ticker=${sp.pre}GAME&status=open&with_nested_markets=true&limit=200${cur ? "&cursor=" + cur : ""}`);
    evs.push(...(d?.events ?? [])); cur = d?.cursor;
    if (!cur || !d?.events?.length || evs.length > 2000) break;
  }
  for (const e of evs) {
    const code = String(e.event_ticker).split("-")[1], day = codeDay(code);
    const names = (e.markets ?? []).map((x: any) => x.yes_sub_title).filter((n: string) => n && n !== "Tie");
    if (!day || names.length !== 2) continue;
    const m = findMatch(names, day, mine.filter((x: any) => !x.kalshi));
    if (m) { m.kalshi = code; mapped++; await db.from("matches").update({ kalshi: code }).eq("id", m.id); }
  }
  return mapped;
}
// Every open Kalshi market of one game, as our picks
async function gameRows(sp: Sp, m: any, ts: string) {
  // team abbreviations from the winner market ("...-BOS" is Boston)
  const game = await kget(`/markets?event_ticker=${sp.pre}GAME-${m.kalshi}&limit=50`);
  const abbr = new Map<string, string>(Object.entries(m.info?.k ?? {}));
  for (const mk of game?.markets ?? []) {
    const a = mk.ticker.split("-").pop(), n = mk.yes_sub_title;
    const t = nameFits(n, m.home) ? m.home : nameFits(n, m.away) ? m.away : null;
    if (a && t) abbr.set(a, t);
  }
  const team = (a: string) => abbr.get(a) ?? null;
  const lists = await pool(sp.series, 6, (ser) => ser.s === sp.pre + "GAME" ? Promise.resolve(game) : kget(`/markets?event_ticker=${ser.s}-${m.kalshi}&limit=1000`).catch(() => null));
  const rows: any[] = [];
  sp.series.forEach((ser, i) => rows.push(...rowsFor(m, m.kalshi, ser, (lists[i]?.markets ?? []).filter((x: any) => x.status === "active"), team, i, ts)));
  return rows;
}
// Every open market of every live game of a sport: one listing per series for all games at once (a busy college basketball
// night has dozens of games in progress; asking game by game would be hundreds of calls every 30 seconds)
async function seriesOpen(ser: Ser) {
  const out: any[] = [];
  for (let cur = "", n = 0; n < 10; n++) {
    const d = await kget(`/markets?series_ticker=${ser.s}&status=open&limit=1000${cur ? "&cursor=" + cur : ""}`).catch(() => null);
    out.push(...(d?.markets ?? [])); cur = d?.cursor;
    if (!cur || !d?.markets?.length) break;
  }
  return out;
}
export async function sportRows(sp: Sp, games: any[], ts: string) {
  const lists = await pool(sp.series, 6, seriesOpen);
  const byEvent = new Map<string, any[]>();
  for (const l of lists) for (const mk of l) (byEvent.get(mk.event_ticker) ?? byEvent.set(mk.event_ticker, []).get(mk.event_ticker))!.push(mk);
  const out = new Map<number, any[]>();
  for (const m of games) {
    const abbr = new Map<string, string>();
    for (const mk of byEvent.get(`${sp.pre}GAME-${m.kalshi}`) ?? []) {
      const a = mk.ticker.split("-").pop(), n = mk.yes_sub_title;
      const t = nameFits(n, m.home) ? m.home : nameFits(n, m.away) ? m.away : null;
      if (a && t) abbr.set(a, t);
    }
    const team = (a: string) => abbr.get(a) ?? null, rows: any[] = [];
    sp.series.forEach((ser, i) => rows.push(...rowsFor(m, m.kalshi, ser, (byEvent.get(`${ser.s}-${m.kalshi}`) ?? []).filter((x: any) => x.status === "active"), team, i, ts)));
    out.set(m.id, rows);
  }
  return out;
}
// Check: what live betting would offer for a game today, without writing any pick (Kalshi lists games before they start)
async function preview(body: any) {
  const { data: m } = await db.from("matches").select("id,home,away,sport_key,commence_time,kalshi,info").eq("id", Number(body.match_id)).maybeSingle();
  const sp = m && (m.sport_key === "soccer" ? SOCCER.get((m.info as any)?.pre) : SPORTS[sportOfKey(m.sport_key) ?? ""]); if (!m || !sp) return { ok: false };
  if (!m.kalshi && sp.key !== "soccer") await mapGames(sp, [m]);
  if (!m.kalshi) return { ok: true, kalshi: null };
  const rows = await gameRows(sp, m, new Date().toISOString());
  const by: Record<string, number> = {};
  for (const r of rows) by[r.grp] = (by[r.grp] ?? 0) + 1;
  return { ok: true, kalshi: m.kalshi, picks: rows.length, offered: rows.filter((r) => r.active).length, by, sample: rows.filter((r) => r.active).slice(0, 6).map((r) => [r.grp, r.label, r.player, r.point, r.price, r.bid]) };
}
async function write(m: any, rows: any[], ts: string) {
  // a side nobody is selling has no price: it can't be written as one (price is required), so a pick we already
  // list keeps its last price but stops being offered, and a new one waits until it has a price
  const priced = rows.filter((r) => r.price != null), bare = rows.filter((r) => r.price == null);
  for (let i = 0; i < priced.length; i += 500) {
    const { error } = await db.from("outcomes").upsert(priced.slice(i, i + 500), { onConflict: "match_id,sel_key" });
    if (error) throw new Error(`live upsert: ${error.message}`);
  }
  for (const r of bare) await db.from("outcomes").update({ bid: r.bid, active: false, updated_at: ts }).eq("match_id", r.match_id).eq("sel_key", r.sel_key);
  // markets Kalshi closed (a quarter that ended, a player ruled out) stop being offered
  await db.from("outcomes").update({ active: false }).eq("match_id", m.id).eq("market_key", "live").eq("book", "kalshi").eq("active", true).lt("updated_at", ts);
  return rows.length;
}
// Soccer has dozens of matches in progress on a Saturday, over many competitions, and Kalshi limits how fast it can be asked. So a
// match's markets are read by their tickers (the ones on the board before kickoff and those found since), 100 at a time, and each
// competition's full lists are read now and then for lines added during the match.
async function soccer() {
  const now = Date.now(), { data } = await db.from("matches").select("id,home,away,commence_time,kalshi,info").eq("source", "odds_api").eq("sport_key", "soccer").eq("status", "open").not("kalshi", "is", null)
    .lte("commence_time", new Date(now).toISOString()).gte("commence_time", new Date(now - 3.5 * 3600e3).toISOString());
  const games = (data ?? []).filter((m: any) => SOCCER.has(m.info?.pre)); if (!games.length) return { ok: true, live: 0 };
  const known = new Map<number, Set<string>>(), byT = new Map<string, any>(); let markets = 0, full = 0;
  for (let from = 0; ; from += 1000) {
    const { data: o, error } = await db.from("outcomes").select("id,match_id,ext").in("match_id", games.map((m: any) => m.id)).in("book", ["Kalshi", "kalshi"]).is("result", null).like("ext", "KX%").order("id").range(from, from + 999);
    if (error) throw new Error(`soccer picks: ${error.message}`);
    for (const x of o ?? []) (known.get(x.match_id) ?? known.set(x.match_id, new Set()).get(x.match_id)!).add(x.ext);
    if ((o ?? []).length < 1000) break;
  }
  const ts = new Date().toISOString(), done = new Set<number>();
  for (const pre of [...new Set<string>(games.map((m: any) => m.info.pre))]) {
    if (full >= 2 || (await db.rpc("cash_claim", { p_key: `live:${pre}`, p_secs: 480 })).data !== true) continue;
    const on = games.filter((m: any) => m.info.pre === pre), sp = SOCCER.get(pre)!; full++;
    // a few matches: one call for each of their markets; many: the whole series at once
    const byEvent = new Map<string, any[]>(), asks = on.length < 2 ? sp.series.map((x) => `event_ticker=${x.s}-${on[0].kalshi}`) : sp.series.map((x) => `series_ticker=${x.s}&status=open`);
    const lists = await pool(asks, 2, (q) => kget(`/markets?${q}&limit=1000`).catch(() => undefined)); if (lists.some((l) => l === undefined)) continue; // read by ticker below
    for (const l of lists) for (const mk of l?.markets ?? []) (byEvent.get(mk.event_ticker) ?? byEvent.set(mk.event_ticker, []).get(mk.event_ticker)!).push(mk);
    for (const m of on) { markets += await write(m, soccerRows(sp, m, (ser) => byEvent.get(`${ser.s}-${m.kalshi}`) ?? [], ts), ts); done.add(m.id); }
  }
  const rest = games.filter((m: any) => !done.has(m.id) && known.has(m.id)), all = rest.flatMap((m: any) => [...known.get(m.id)!]), failed = new Set<string>();
  await pool(Array.from({ length: Math.ceil(all.length / 100) }, (_, i) => all.slice(i * 100, i * 100 + 100)), 3, async (t) => {
    try { for (const mk of (await kget(`/markets?limit=1000&tickers=${t.map(encodeURIComponent).join(",")}`))?.markets ?? []) byT.set(mk.ticker, mk); } catch { t.forEach((x) => failed.add(x)); }
  });
  for (const m of rest) {
    const mine = [...known.get(m.id)!]; if (mine.some((t) => failed.has(t))) continue;
    markets += await write(m, soccerRows(SOCCER.get(m.info.pre)!, m, (ser) => mine.filter((t) => t.startsWith(`${ser.s}-`)).map((t) => byT.get(t)).filter(Boolean), ts), ts);
  }
  return { ok: true, live: games.length, full, picks: markets, unread: failed.size };
}
const soccerRows = (sp: Sp, m: any, of: (ser: Ser) => any[], ts: string) => sp.series.flatMap((ser, i) => rowsFor(m, m.kalshi, ser, of(ser).filter((x: any) => x.status === "active"), (a) => m.info?.k?.[a] ?? null, i, ts));
// Cricket: the cricket function found each match's Kalshi markets before the start (a Test has a Draw), so the winners of every match
// in progress are read in one call, by ticker, and a runs market (rarely listed) by its event, for every line. A Test lasts five days.
async function cricket() {
  const now = Date.now(), { data, error } = await db.from("matches").select("id,home,away,commence_time,info").eq("source", "odds_api").eq("sport_key", "cricket").eq("status", "open")
    .lte("commence_time", new Date(now).toISOString()).gte("commence_time", new Date(now - 6 * 864e5).toISOString()); if (error) throw new Error(`cricket: ${error.message}`);
  const games = (data ?? []).filter((m: any) => m.info?.fmt === "Test" || now - Date.parse(m.commence_time) < 14 * 3600e3); if (!games.length) return { on: 0, picks: 0 };
  const { data: o, error: e2 } = await db.from("outcomes").select("match_id,market_key,ext").in("match_id", games.map((m: any) => m.id)).eq("book", "Kalshi").not("ext", "is", null).limit(1000); if (e2) throw new Error(`cricket picks: ${e2.message}`);
  const win = [...new Set((o ?? []).filter((x: any) => /^h2h/.test(x.market_key)).map((x: any) => x.ext as string))], byT = new Map<string, any>(), ts = new Date().toISOString(); let n = 0;
  for (const c of chunks(win, 100)) for (const mk of (await kget(`/markets?limit=1000&tickers=${c.map(encodeURIComponent).join(",")}`))?.markets ?? []) byT.set(mk.ticker, mk);
  for (const m of games) {
    const mine = (o ?? []).filter((x: any) => x.match_id === m.id), w = [...new Set(mine.filter((x: any) => /^h2h/.test(x.market_key)).map((x: any) => x.ext))].map((t) => byT.get(t as string)).filter(Boolean);
    const evs = [...new Set(mine.filter((x: any) => !/^h2h/.test(x.market_key)).map((x: any) => String(x.ext).replace(/-[^-]+$/, "")))];
    const more = await pool(evs, 2, (e) => kget(`/markets?event_ticker=${encodeURIComponent(e)}&limit=1000`)); if (mine.length) n += await write(m, liveRows(m, [w, ...more.map((d) => d?.markets ?? [])], ts), ts);
  }
  return { on: games.length, picks: n };
}
async function sync() {
  const since = new Date(Date.now() - LIVE_HOURS * 3600e3).toISOString(), now = new Date().toISOString();
  const { data: live } = await db.from("matches").select("id,home,away,sport_key,commence_time,kalshi,status")
    .eq("source", "odds_api").eq("status", "open").lte("commence_time", now).gte("commence_time", since);
  const games = (live ?? []).filter((m: any) => sportOfKey(m.sport_key));
  let markets = 0, mapped = 0;
  for (const sp of Object.values(SPORTS)) {
    const mine = games.filter((m: any) => m.sport_key === sp.key);
    if (!mine.length) continue;
    // find Kalshi's code for each game once (the winner series lists every game; it stays open while the game is on)
    if (mine.some((m: any) => !m.kalshi)) mapped += await mapGames(sp, mine);
    const on = mine.filter((x: any) => x.kalshi);
    if (!on.length) continue;
    const ts = new Date().toISOString(), all = await sportRows(sp, on, ts);
    for (const m of on) markets += await write(m, all.get(m.id) ?? [], ts);
  }
  // on its own, so trouble with one never holds up the other
  const ck = await cricket().catch((e) => ({ error: String(e?.message ?? e) }));
  // sportsbook props are only read while someone watches the game: once nobody has for 3 minutes they stop being offered
  await db.from("outcomes").update({ active: false }).eq("market_key", "live").like("ext", "odds:%").eq("active", true)
    .lt("updated_at", new Date(Date.now() - 3 * 60e3).toISOString());
  const graded = await grade();
  return { ok: true, live: games.length, mapped, picks: markets, graded, cricket: ck };
}

// Write the latest Kalshi price of these markets onto their picks (used before a bet and for cash out)
async function refresh(tickers: string[]) {
  const got = new Map<string, any>();
  for (let i = 0; i < tickers.length; i += 50) {
    const d = await kget(`/markets?tickers=${tickers.slice(i, i + 50).map(encodeURIComponent).join(",")}`);
    for (const mk of d?.markets ?? []) got.set(mk.ticker, mk);
  }
  const ts = new Date().toISOString();
  for (const t of tickers) {
    const mk = got.get(t);
    for (const side of ["yes", "no"] as const) {
      const v = mk ? sides(mk)[side] : null, ask = v?.ask && v.ask > 0 ? v.ask : null;
      // with nobody selling this side there is no price to write (it is required): keep the last one, but stop offering it
      const { error } = await db.from("outcomes").update(!mk ? { active: false } : ask ? { price: r4(1 / ask), bid: v!.bid, active: tradable(mk, ask) && (!isCricket(t) || ask - v!.bid <= LIVE_GAP + 1e-9), updated_at: ts } : { bid: v!.bid, active: false, updated_at: ts })
        .eq("market_key", "live").eq("ext", t).eq("side", side);
      if (error) throw new Error(`live refresh: ${error.message}`);
    }
  }
  return got;
}

// Grade live bets from Kalshi's result for their market
async function grade() {
  const { data: open } = await db.from("bets").select("outcome_id, outcomes!inner(id, ext, side, match_id, result, player, point)")
    .eq("market_key", "live").in("status", ["pending", "cashed"]).is("outcomes.result", null).limit(2000);
  const outs = new Map<number, any>();
  for (const b of open ?? []) outs.set((b as any).outcomes.id, (b as any).outcomes);
  if (!outs.size) return 0;
  const books = [...outs.values()].filter((o) => isOdds(o.ext));
  const paidBooks = books.length ? await gradeOdds(books) : 0;
  for (const o of books) outs.delete(o.id);
  if (!outs.size) return paidBooks;
  const tickers = [...new Set([...outs.values()].map((o) => o.ext))];
  const got = new Map<string, any>();
  for (let i = 0; i < tickers.length; i += 50) {
    const d = await kget(`/markets?tickers=${tickers.slice(i, i + 50).map(encodeURIComponent).join(",")}`);
    for (const mk of d?.markets ?? []) got.set(mk.ticker, mk);
  }
  const results: { id: number; result: string }[] = [], matches = new Set<number>();
  for (const o of outs.values()) {
    const mk = got.get(o.ext); if (!mk) continue;
    const done = ["settled", "finalized", "determined"].includes(mk.status);
    if (!done) continue;
    const r = String(mk.result ?? "");
    // a game that is cancelled settles at a "fair price" rather than yes or no: those bets are refunded
    const res = r === "yes" || r === "no" ? (r === o.side ? "won" : "lost") : mk.status === "determined" ? null : "void";
    if (!res) continue;
    results.push({ id: o.id, result: res }); matches.add(o.match_id);
  }
  return paidBooks + await settle(results, matches);
}
async function settle(results: { id: number; result: string }[], matches: Set<number>) {
  if (!results.length) return 0;
  const { error } = await db.rpc("set_live_results", { p_results: results });
  if (error) throw new Error(`live results: ${error.message}`);
  let paid = 0;
  for (const mid of matches) { const { data } = await db.rpc("apply_outcome_results", { p_match: mid }); paid += Number(data ?? 0); }
  return paid;
}

// ---------- pregame lines from Kalshi ----------
// Each Kalshi market becomes the sportsbook market it is the same bet as (strikes are always .5: "18+ points" is Over 17.5),
// so grading, parlays and cash out work as for any pregame pick. Per game and market:
//  - the main line is the strike closest to even whose two sides together cost at most the overround limit (books' lines
//    cost about 1.045; Kalshi's are often tighter and sometimes much wider), with both sides
//  - every other strike with a side between 3¢ and 97¢ is an alternate line
// A market Kalshi doesn't list well enough isn't written at all: the sportsbooks' version is used for it.
const PRE_PROPS: Record<string, Record<string, string>> = {
  nba: { Points: "player_points", Rebounds: "player_rebounds", Assists: "player_assists", Threes: "player_threes" },
  nfl: { "Passing yards": "player_pass_yds", "Rushing yards": "player_rush_yds", "Receiving yards": "player_reception_yds", Receptions: "player_receptions", Touchdowns: "td" },
  nhl: { Goals: "player_goals", Points: "player_points", Assists: "player_assists", Saves: "player_total_saves" },
  mlb: { Hits: "batter_hits", "Home runs": "batter_home_runs", RBIs: "batter_rbis", Strikeouts: "pitcher_strikeouts" },
};
// a player market only replaces the books' when Kalshi lists enough players for it (the books list more): 4, both
// quarterbacks for passing yards, 8 for touchdown scorers
const MIN_PLAYERS = 4, MIN_TD_PLAYERS = 8;
const PERIOD: Record<string, string> = { "1H": "_h1", "2H": "_h2", "1P": "_p1", "2P": "_p2", "3P": "_p3", "1Q": "_q1", "2Q": "_q2", "3Q": "_q3", "4Q": "_q4" };
const okAsk = (a: number | null) => a != null && a >= MIN_ASK && a <= MAX_ASK;

export function preRows(id: string, sp: Sp, m: any, byEvent: Map<string, any[]>, team: (a: string) => string | null, gate: { line: number; prop: number }, ts: string, was: Set<string> = new Set()) {
  const other = (t: string) => (t === m.home ? m.away : m.home);
  const rows: any[] = [];
  const add = (key: string, label: string, player: string | null, point: number | null, ask: number, mk: any, side: "yes" | "no") =>
    rows.push({ match_id: m.id, market_key: key, label, player, point, price: r4(1 / ask), book: "Kalshi",
      sel_key: `${key}|${label}|${player ?? ""}|${point ?? ""}`, active: true, updated_at: ts, ext: mk.ticker, side });
  for (const ser of sp.series) {
    const mks = (byEvent.get(`${ser.s}-${m.kalshi}`) ?? []).filter((x: any) => x.status === "active");
    if (!mks.length) continue;
    const rest = ser.s.slice(sp.pre.length), per = PERIOD[rest.slice(0, 2)] ?? "", fb = id === "nfl" || id === "ncaaf";
    const each = mks.map((mk: any) => ({ mk, px: sides(mk), p: picks(ser, mk, m.kalshi, team, other) }));
    const sum = (x: any) => (x.px.yes.ask ?? 9) + (x.px.no.ask ?? 9);
    // the main line is the one closest to even money. Kalshi's lines can be 3 points apart, two of them about as close as each
    // other, so the line already on the board (key) stays until another is closer by 4c: otherwise it flips back and forth
    const off = (x: any) => Math.abs(x.px.yes.ask - 0.5);
    const even = (list: any[], lim: number, key = "") => {
      const ok = list.filter((x) => okAsk(x.px.yes.ask) && okAsk(x.px.no.ask) && sum(x) <= lim).sort((a, b) => off(a) - off(b));
      const now = key && ok.find((x) => x.p.some((p: any) => was.has(`${key}|${p.label}|${p.player ?? ""}|${p.point ?? ""}`)));
      return now && off(now) - off(ok[0]) < 0.04 ? now : ok[0];
    };
    const both = (key: string, x: any) => { for (const p of x.p) if (okAsk(x.px[p.side].ask)) add(key, p.label, p.player, p.point, x.px[p.side].ask, x.mk, p.side); };
    if (ser.kind === "team") {
      const tie = each.find((x) => x.p[0]?.label === "Tie");
      if (rest === "GAME") {
        // a winner with a tie market is a different bet from the moneyline (a tie refunds it): left to the books
        const ok = each.filter((x) => x.p[0] && x.p[0].label !== "Tie" && okAsk(x.px.yes.ask));
        if (!tie && ok.length === 2 && ok[0].p[0].label !== ok[1].p[0].label && ok[0].px.yes.ask! + ok[1].px.yes.ask! <= gate.line)
          for (const x of ok) add("h2h", x.p[0].label, null, null, x.px.yes.ask!, x.mk, "yes");
      } else if (per && tie && (id === "nhl" || fb)) {
        // a single period or quarter can end level: that's the books' 3-way line (Draw)
        const ok = each.filter((x) => x.p[0] && okAsk(x.px.yes.ask));
        if (ok.length === 3 && ok.reduce((a, x) => a + x.px.yes.ask!, 0) <= gate.line + 0.04)
          for (const x of ok) add("h2h_3_way" + per, x.p[0].label === "Tie" ? "Draw" : x.p[0].label, null, null, x.px.yes.ask!, x.mk, "yes");
      }
    } else if (ser.kind === "spread" || ser.kind === "total") {
      if (id === "mlb" && per) continue;
      const base = ser.kind === "spread" ? "spreads" : "totals", main = even(each, gate.line, base + per);
      if (!main) continue; // no strike priced well enough: the books' lines are used
      both(base + per, main);
      for (const x of each) both("alternate_" + base + per, x);
    } else if (ser.kind === "tt") {
      const byTeam = new Map<string, any[]>();
      for (const x of each) { const t = x.p[0]?.player; if (t) (byTeam.get(t) ?? byTeam.set(t, []).get(t)!).push(x); }
      if (byTeam.size !== 2) continue;
      const mains = [...byTeam.values()].map((l) => even(l, gate.line, "team_totals"));
      if (mains.some((x) => !x)) continue;
      for (const x of mains) both("team_totals", x);
      for (const x of each) both("alternate_team_totals", x);
    } else if (ser.kind === "yesno") {
      if (rest !== "OT" || !(id === "nba" || id === "ncaab" || fb) || each.length !== 1) continue;
      const x = each[0];
      if (okAsk(x.px.yes.ask) && okAsk(x.px.no.ask) && sum(x) <= gate.line) both("overtime", x);
    } else if (ser.kind === "prop") {
      const key = PRE_PROPS[id]?.[ser.title]; if (!key) continue;
      const byP = new Map<string, any[]>();
      for (const x of each) { const w = x.p[0]?.player; if (w) (byP.get(w) ?? byP.set(w, []).get(w)!).push(x); }
      const before = rows.length;
      for (const [who, list] of byP) {
        if (key === "td") {
          // 1+ touchdowns is the anytime scorer (Yes); 2+ and 3+ are the books' "over" touchdown lines
          for (const x of list) { const y = x.px.yes.ask; if (!okAsk(y)) continue;
            if (x.p[0].point === 0.5) add("player_anytime_td", "Yes", who, null, y, x.mk, "yes"); else add("player_tds_over", "Over", who, x.p[0].point, y, x.mk, "yes"); }
          continue;
        }
        const main = even(list, gate.prop);
        if (main) both(key, main);
        for (const x of list) { const y = x.px.yes.ask; if (okAsk(y)) add(key + "_alternate", "Over", who, x.p[0].point, y, x.mk, "yes"); }
        // a goal scorer: 1+ goals is the books' anytime goal scorer (Yes)
        if (key === "player_goals") { const x = list.find((x) => x.p[0].point === 0.5); if (x && okAsk(x.px.yes.ask)) add("player_goal_scorer_anytime", "Yes", who, null, x.px.yes.ask, x.mk, "yes"); }
      }
      // too few players listed for a market: drop it and let the books cover it
      const mine = rows.slice(before), out = new Set<string>();
      for (const k of new Set(mine.map((r) => r.market_key))) {
        const n = new Set(mine.filter((r) => r.market_key === k).map((r) => r.player)).size;
        if (n < (k === "player_anytime_td" || k === "player_tds_over" ? MIN_TD_PLAYERS : k.startsWith("player_pass_") ? 2 : MIN_PLAYERS)) out.add(k);
      }
      if (out.size) rows.splice(before, rows.length - before, ...mine.filter((r) => !out.has(r.market_key)));
    }
  }
  return [...new Map(rows.map((r) => [r.sel_key, r])).values()];
}

const chunks = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

async function pregame(body: any) {
  const id = String(body.sport ?? ""), sp = SPORTS[id];
  if (!sp) return { ok: false, reason: "sport" };
  const { data: cfg } = await db.from("app_config").select("key,value").in("key", ["kalshi_pregame", "kalshi_max_overround", "kalshi_prop_overround"]);
  const conf = Object.fromEntries((cfg ?? []).map((r: any) => [r.key, Number(r.value)]));
  const ts = new Date().toISOString(), now = Date.now();
  // games that have started: their Kalshi pregame picks come off the board (live betting takes over)
  const { data: begun } = await db.from("matches").select("id").eq("source", "odds_api").eq("sport_key", sp.key).not("kalshi_keys", "is", null)
    .lte("commence_time", ts);
  for (const c of chunks((begun ?? []).map((r: any) => r.id), 200)) {
    await db.from("outcomes").update({ active: false }).in("match_id", c).eq("book", "Kalshi").neq("market_key", "live").eq("active", true);
    await db.from("matches").update({ kalshi_keys: null }).in("id", c);
  }
  if (conf.kalshi_pregame === 0) return { ok: true, off: true };
  const gate = { line: conf.kalshi_max_overround || 1.10, prop: conf.kalshi_prop_overround || 1.15 };
  const { data: games } = await db.from("matches").select("id,home,away,sport_key,commence_time,kalshi,kalshi_keys,props_updated_at")
    .eq("source", "odds_api").eq("sport_key", sp.key).eq("status", "open").gt("commence_time", ts)
    .lt("commence_time", new Date(now + 10 * 86400e3).toISOString());
  const mine = games ?? [];
  if (!mine.length) return { ok: true, games: 0 };
  let mapped = 0;
  if (mine.some((m: any) => !m.kalshi)) mapped = await mapGames(sp, mine);
  const on = mine.filter((m: any) => m.kalshi);
  const lists = await pool(sp.series, 6, seriesOpen);
  const byEvent = new Map<string, any[]>();
  for (const l of lists) for (const mk of l) (byEvent.get(mk.event_ticker) ?? byEvent.set(mk.event_ticker, []).get(mk.event_ticker))!.push(mk);

  // what's stored, so only picks whose price or line changed are written (every write marks a pick as changed for the app)
  const old = new Map<string, any>();
  for (const c of chunks(on.map((m: any) => m.id), 40)) {
    for (let from = 0; ; from += 1000) {
      const { data } = await db.from("outcomes").select("id,match_id,sel_key,price,active").in("match_id", c).eq("book", "Kalshi").neq("market_key", "live").range(from, from + 999);
      for (const r of data ?? []) old.set(`${r.match_id}|${r.sel_key}`, r);
      if ((data ?? []).length < 1000) break;
    }
  }
  const onBoard = new Map<number, Set<string>>(); // the picks showing now, by game
  for (const [k, r] of old) if (r.active) (onBoard.get(r.match_id) ?? onBoard.set(r.match_id, new Set()).get(r.match_id)!).add(k.slice(k.indexOf("|") + 1));
  const write: any[] = [], keep = new Set<string>(), cover = new Map<number, string[]>(), h2hOf = new Map<number, any[]>(), rowsOf = new Map<number, any[]>();
  for (const m of on) {
    const abbr = new Map<string, string>();
    for (const mk of byEvent.get(`${sp.pre}GAME-${m.kalshi}`) ?? []) {
      const a = mk.ticker.split("-").pop(), t = nameFits(mk.yes_sub_title, m.home) ? m.home : nameFits(mk.yes_sub_title, m.away) ? m.away : null;
      if (a && t) abbr.set(a, t);
    }
    const rows = preRows(id, sp, m, byEvent, (a) => abbr.get(a) ?? null, gate, ts, onBoard.get(m.id));
    cover.set(m.id, [...new Set(rows.map((r) => r.market_key))].sort());
    h2hOf.set(m.id, rows.filter((r) => r.market_key === "h2h"));
    rowsOf.set(m.id, rows);
    for (const r of rows) {
      const k = `${m.id}|${r.sel_key}`, o = old.get(k); keep.add(k);
      // prices are stored to 3 decimals
      if (!o || !o.active || Math.round(Number(o.price) * 1000) !== Math.round(r.price * 1000)) write.push(r);
    }
  }
  for (const c of chunks(write, 500)) {
    const { error } = await db.from("outcomes").upsert(c, { onConflict: "match_id,sel_key" });
    if (error) throw new Error(`pregame upsert: ${error.message}`);
  }
  const gone = [...old.entries()].filter(([k, r]) => r.active && !keep.has(k)).map(([, r]) => r.id);
  for (const c of chunks(gone, 300)) await db.from("outcomes").update({ active: false }).in("id", c);
  for (const m of on) {
    const keys = cover.get(m.id)!, was: string[] = m.kalshi_keys ?? [];
    // the books' picks for a market Kalshi now covers come off the board (the same line was overwritten above); in a player
    // market only those of players Kalshi lists: the rest stay (sync-nfl buys them once a game day to fill the gaps)
    const gameKeys = keys.filter((k) => !/^(player|batter|pitcher)_/.test(k)), playerKeys = keys.filter((k) => !gameKeys.includes(k));
    if (gameKeys.length) await db.from("outcomes").update({ active: false }).eq("match_id", m.id).in("market_key", gameKeys).neq("book", "Kalshi").eq("active", true);
    if (playerKeys.length) {
      const listed = new Set(rowsOf.get(m.id)!.filter((r) => r.player).map((r) => `${r.market_key}|${pnorm(r.player)}`));
      const { data: theirs } = await db.from("outcomes").select("id, market_key, player").eq("match_id", m.id).in("market_key", playerKeys).neq("book", "Kalshi").eq("active", true);
      const off = (theirs ?? []).filter((r: any) => listed.has(`${r.market_key}|${pnorm(r.player)}`)).map((r: any) => r.id);
      for (const c of chunks(off, 300)) await db.from("outcomes").update({ active: false }).in("id", c);
    }
    const upd: any = { kalshi_pre_at: ts, kalshi_keys: keys.length ? keys : null };
    if (keys.some((k) => ["h2h", "spreads", "totals"].includes(k))) upd.odds_updated_at = ts;
    // a market Kalshi stopped covering: the books' version is fetched again the next time the game is opened
    if (was.some((k) => !keys.includes(k) && !["h2h", "spreads", "totals"].includes(k))) upd.props_updated_at = null;
    const h2h = h2hOf.get(m.id)!;
    if (h2h.length === 2) { upd.odds_home = h2h.find((r) => r.label === m.home)?.price; upd.odds_away = h2h.find((r) => r.label === m.away)?.price; upd.bookmaker = "Kalshi"; }
    if (upd.odds_home == null) { delete upd.odds_home; delete upd.odds_away; delete upd.bookmaker; }
    await db.from("matches").update(upd).eq("id", m.id);
  }
  const by: Record<string, number> = {};
  for (const k of cover.values()) for (const x of k) by[x] = (by[x] ?? 0) + 1;
  return { ok: true, games: mine.length, mapped, on_kalshi: on.length, written: write.length, pulled: gone.length, markets: by };
}

// Read Kalshi pregame picks again (before a cash out): their price, or not offered when nobody sells that side
// What a pick is worth in a cash out when it can't be bought in a normal market during its game: nearly decided (outside 3c-97c)
// or thinly traded (over 10c between buying and selling), it is worth what somebody is bidding for it right now. A market that
// has closed with a result is decided. Null: the ordinary price stands.
export function cashSide(mk: any, side: string, px: { ask: number | null; bid: number }) {
  if (mk.result === "yes" || mk.result === "no") return { price: null, reason: mk.result === side ? "won" : "lost" };
  if (mk.status !== "active" || (okAsk(px.ask) && px.ask! - px.bid <= 0.1)) return null;
  return px.bid > 0 && px.bid < 1 ? { price: r4(1 / px.bid), reason: null } : { price: null, reason: "no_line" };
}
async function pregameRefresh(body: any) {
  const ids = (Array.isArray(body.outcome_ids) ? body.outcome_ids : []).map(Number).filter(Number.isFinite).slice(0, 100);
  if (!ids.length) return { ok: true, n: 0 };
  const { data: outs } = await db.from("outcomes").select("id,ext,side,matches!inner(commence_time)").in("id", ids).eq("book", "Kalshi").neq("market_key", "live");
  const tickers = [...new Set((outs ?? []).map((o: any) => o.ext).filter(Boolean))] as string[];
  const got = new Map<string, any>();
  for (const c of chunks(tickers, 50)) {
    const d = await kget(`/markets?tickers=${c.map(encodeURIComponent).join(",")}`);
    for (const mk of d?.markets ?? []) got.set(mk.ticker, mk);
  }
  const ts = new Date().toISOString(), cash: any[] = [];
  for (const o of outs ?? []) {
    const mk = got.get(o.ext), px = mk ? sides(mk)[o.side as "yes" | "no"] : null, ask = px?.ask ?? null;
    if (mk && Date.parse((o as any).matches.commence_time) <= Date.now()) { const c = cashSide(mk, o.side, px!); if (c) cash.push({ outcome_id: o.id, book: "Kalshi", detail: null, ...c }); }
    const ok = mk?.status === "active" && okAsk(ask);
    await db.from("outcomes").update(ok ? { price: r4(1 / ask!), active: true, updated_at: ts } : { active: false, updated_at: ts }).eq("id", o.id);
  }
  if (cash.length) { const { error } = await db.rpc("cash_store", { p_rows: cash }); if (error) throw new Error(`cash_store: ${error.message}`); }
  return { ok: true, n: (outs ?? []).length };
}

// ---------- sportsbook player props (college basketball and college football) ----------
// Kalshi and Polymarket list no in-game player props for college games, so these come from the sportsbooks through the
// odds feed. Only a price a book posted after the start and in the last 2 minutes is used; nothing is estimated.
const OA = "https://api.the-odds-api.com/v4";
const OBOOKS = ["draftkings", "fanduel", "betmgm", "williamhill_us", "espnbet", "fanatics", "betrivers", "hardrockbet", "bovada", "betonlineag"];
const OMAX_AGE = 2 * 60e3;
// odds feed market -> [title in the app, ESPN box score stats it settles on]
const OSTAT: Record<string, [string, string[]]> = {
  player_points: ["Points", ["points"]], player_rebounds: ["Rebounds", ["rebounds"]], player_assists: ["Assists", ["assists"]],
  player_threes: ["Threes", ["threePointFieldGoalsMade"]],
  player_pass_yds: ["Passing yards", ["passing.passingYards"]], player_rush_yds: ["Rushing yards", ["rushing.rushingYards"]],
  player_reception_yds: ["Receiving yards", ["receiving.receivingYards"]], player_receptions: ["Receptions", ["receiving.receptions"]],
  // a touchdown the player scores himself (thrown ones don't count), including returns
  player_anytime_td: ["Touchdowns", ["rushing.rushingTouchdowns", "receiving.receivingTouchdowns", "kickReturns.kickReturnTouchdowns",
    "puntReturns.puntReturnTouchdowns", "interceptions.interceptionTouchdowns"]],
};
export const OPROPS: Record<string, { markets: string[]; espn: string }> = {
  basketball_ncaab: { markets: ["player_points", "player_rebounds", "player_assists", "player_threes"], espn: "basketball/mens-college-basketball" },
  americanfootball_ncaaf: { markets: ["player_pass_yds", "player_rush_yds", "player_reception_yds", "player_receptions", "player_anytime_td"], espn: "football/college-football" },
};
export const isOdds = (ext: unknown) => typeof ext === "string" && ext.startsWith("odds:");
const etDate = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "America/New_York" });

// Credits: counted with the rest of the feed's use, and under "live:<sport>" so a daily cap (app_config live_props_budget)
// can hold them; the monthly reserve (quota_reserve) is never touched.
async function oddsBudget(estimate: number) {
  const { data: cfg } = await db.from("app_config").select("key,value").in("key", ["live_props_budget", "quota_reserve"]);
  const conf = Object.fromEntries((cfg ?? []).map((r: any) => [r.key, Number(r.value)]));
  const { data: used } = await db.from("api_usage_sport").select("props").eq("day", etDate(new Date())).like("sport", "live:%");
  const { data: st } = await db.from("sync_state").select("requests_remaining").eq("key", "americanfootball_nfl").maybeSingle();
  if ((used ?? []).reduce((a: number, r: any) => a + Number(r.props), 0) + estimate > (conf.live_props_budget ?? 3000)) return false;
  if (st?.requests_remaining && Number(st.requests_remaining) - estimate < (conf.quota_reserve ?? 1500)) return false;
  return true;
}
async function oddsGet(path: string, params: Record<string, string>, sport: string) {
  const key = Deno.env.get("ODDS_API_KEY"); if (!key) throw new Error("odds feed not configured");
  const res = await fetch(`${OA}${path}?${new URLSearchParams({ apiKey: key, ...params })}`);
  const cost = Number(res.headers.get("x-requests-last") ?? 0), remaining = res.headers.get("x-requests-remaining");
  if (cost) { await db.rpc("add_api_usage", { p_credits: cost }); await db.rpc("add_sport_props_usage", { p_sport: "live:" + sport, p_credits: cost }); }
  if (remaining) await db.from("sync_state").upsert({ key: "americanfootball_nfl", requests_remaining: remaining });
  if (res.status === 404 || res.status === 422) return { data: null, cost };
  if (!res.ok) throw new Error(`odds ${res.status}`);
  return { data: await res.json(), cost };
}

// One game's sportsbook props as live picks: for each player and line, the first book (in OBOOKS order) with a current
// price. Over is the YES side, Under the NO side (a touchdown: Yes is Over 0.5). bid is what the pick sells for: the
// chance the book gives it through the other side's price (1 - 1/Under), or none when the book shows only one side.
export function oddsRows(m: any, ev: any, markets: string[], ts: string, now = Date.now()) {
  const start = Date.parse(m.commence_time), best = new Map<string, any>();
  for (const b of ev?.bookmakers ?? []) {
    const rank = OBOOKS.indexOf(b.key) === -1 ? 99 : OBOOKS.indexOf(b.key);
    for (const mk of b.markets ?? []) {
      if (!markets.includes(mk.key)) continue;
      const at = Date.parse(mk.last_update ?? b.last_update ?? "");
      if (!(at >= start && now - at <= OMAX_AGE)) continue;
      const td = mk.key === "player_anytime_td", got = new Map<string, any>();
      for (const o of mk.outcomes ?? []) {
        const who = String(o.description ?? "").trim(), point = td ? 0.5 : num(o.point), price = Number(o.price);
        const side = td ? ({ Yes: "yes", No: "no" } as any)[o.name] : ({ Over: "yes", Under: "no" } as any)[o.name];
        if (!who || point == null || !side || !(price > 1)) continue;
        const k = `${mk.key}:${who}:${point}`;
        (got.get(k) ?? got.set(k, { mk: mk.key, who, point }).get(k))[side] = price;
      }
      for (const [k, v] of got) { const cur = best.get(k); if (v.yes && (!cur || rank < cur.rank)) best.set(k, { ...v, rank, book: b.title ?? b.key }); }
    }
  }
  const rows: any[] = [];
  for (const [k, v] of best) {
    const ext = "odds:" + k, ord = (50 + markets.indexOf(v.mk)) * 1000 + Math.min(999, Math.round(v.point * 2));
    const base = { match_id: m.id, market_key: "live", player: v.who, point: v.point, book: v.book, updated_at: ts, ext, grp: `Players|${OSTAT[v.mk][0]}`, ord };
    const ok = (p: number) => 1 / p >= MIN_ASK && 1 / p <= MAX_ASK;
    rows.push({ ...base, sel_key: `live:${ext}:yes`, side: "yes", label: "Over", price: r4(v.yes), bid: v.no ? r4(1 - 1 / v.no) : null, active: ok(v.yes) });
    if (v.no) rows.push({ ...base, sel_key: `live:${ext}:no`, side: "no", label: "Under", price: r4(v.no), bid: r4(1 - 1 / v.yes), active: ok(v.no) });
  }
  return rows;
}

// Read the books for these markets of one game and write the picks; a pick no book quotes now stops being offered
async function oddsFetch(m: any, markets: string[], ts: string) {
  const { data: ev, cost } = await oddsGet(`/sports/${m.sport_key}/events/${m.external_id}/odds`,
    { bookmakers: OBOOKS.join(","), markets: markets.join(","), oddsFormat: "decimal", dateFormat: "iso" }, m.sport_key);
  const rows = oddsRows(m, ev, markets, ts);
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await db.from("outcomes").upsert(rows.slice(i, i + 500), { onConflict: "match_id,sel_key" });
    if (error) throw new Error(`props upsert: ${error.message}`);
  }
  for (const k of markets) await db.from("outcomes").update({ active: false }).eq("match_id", m.id).eq("market_key", "live").like("ext", `odds:${k}:%`).lt("updated_at", ts);
  return { picks: rows.length, offered: rows.filter((r) => r.active).length, cost };
}

const liveGame = (m: any) => m && OPROPS[m.sport_key] && m.external_id && m.status === "open"
  && Date.parse(m.commence_time) <= Date.now() && Date.now() - Date.parse(m.commence_time) < LIVE_HOURS * 3600e3;
const MCOLS = "id,sport_key,external_id,commence_time,status,live_props_at";

// The app asks while someone is looking at a live college game: at most one read a minute a game, shared by everyone
async function oddsProps(body: any) {
  const { data: m } = await db.from("matches").select(MCOLS).eq("id", Number(body.match_id)).maybeSingle();
  if (!liveGame(m)) return { ok: false, reason: "not_live" };
  if (m.live_props_at && Date.now() - Date.parse(m.live_props_at) < 60e3) return { ok: true, fresh: true };
  const markets = OPROPS[m.sport_key].markets;
  if (!(await oddsBudget(markets.length))) return { ok: false, reason: "budget" };
  const ts = new Date().toISOString();
  const q = db.from("matches").update({ live_props_at: ts }).eq("id", m.id);
  const { data: claimed } = await (m.live_props_at ? q.eq("live_props_at", m.live_props_at) : q.is("live_props_at", null)).select("id");
  if (!claimed?.length) return { ok: true, fresh: true };
  return { ok: true, ...(await oddsFetch(m, markets, ts)) };
}

// Before a bet or a cash out: read these picks' markets again (one credit a market). false: not possible now.
async function oddsRefresh(need: { match_id: number; ext: string }[]) {
  const by = new Map<number, Set<string>>();
  for (const n of need) (by.get(n.match_id) ?? by.set(n.match_id, new Set()).get(n.match_id)!).add(n.ext.split(":")[1]);
  const est = [...by.values()].reduce((a, v) => a + v.size, 0);
  if (!(await oddsBudget(est))) return false;
  for (const [id, keys] of by) {
    const { data: m } = await db.from("matches").select(MCOLS).eq("id", id).maybeSingle();
    if (!liveGame(m)) return false;
    await oddsFetch(m, [...keys].filter((k) => OPROPS[m.sport_key].markets.includes(k)), new Date().toISOString());
  }
  return true;
}

// ESPN names: no accents, no punctuation, no Jr./III
export const pnorm = (s: string) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, "").replace(/[^a-z]/g, "");
// every player's box score line, keyed by pnorm(name): { "passing.passingYards": 212, points: 14, ... }
export function boxStats(summary: any) {
  const stats = new Map<string, Record<string, number>>(), raw = new Map<string, string>();
  for (const team of summary?.boxscore?.players ?? []) for (const grp of team.statistics ?? []) {
    const gname = grp.name ? grp.name + "." : "";
    for (const a of grp.athletes ?? []) {
      const name = a.athlete?.displayName; if (!name) continue;
      const k = pnorm(name), p = stats.get(k) ?? {}; stats.set(k, p); raw.set(k, name);
      (grp.keys ?? []).forEach((key: string, i: number) => {
        const vs = String(a.stats?.[i] ?? "0").split(/[/-]/);
        key.split(/[/-]/).forEach((kk, j) => { p[gname + kk] = parseFloat(vs[j] ?? vs[0]) || 0; });
      });
    }
  }
  return { stats, raw };
}
// The player's line: same name, or (for "Cam" vs "Cameron") the only one with the same last name and first initial
export function findPlayer(box: ReturnType<typeof boxStats>, who: string) {
  const k = pnorm(who); if (box.stats.has(k)) return box.stats.get(k)!;
  const parts = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, "").replace(/[^a-z ]/g, "").trim().split(/\s+/);
  const w = parts(who), hits = [...box.raw].filter(([, n]) => { const p = parts(n); return p.at(-1) === w.at(-1) && p[0]?.[0] === w[0]?.[0]; });
  return hits.length === 1 ? box.stats.get(hits[0][0])! : null;
}
// Over wins above the line, loses below it, and is refunded on it; a player who didn't play is refunded
export function oddsResult(o: { ext: string; side: string; point: number }, p: Record<string, number> | null) {
  if (!p) return "void";
  const v = OSTAT[o.ext.split(":")[1]][1].reduce((a, k) => a + (p[k] ?? 0), 0), pt = Number(o.point);
  if (v === pt) return "void";
  return (v > pt) === (o.side === "yes") ? "won" : "lost";
}

// Grade sportsbook props once ESPN calls the game final (a cancelled or postponed game refunds them)
async function gradeOdds(outs: any[]) {
  const byMatch = new Map<number, any[]>();
  for (const o of outs) (byMatch.get(o.match_id) ?? byMatch.set(o.match_id, []).get(o.match_id)!).push(o);
  const { data: ms } = await db.from("matches").select("id,sport_key,espn_id").in("id", [...byMatch.keys()]);
  const results: { id: number; result: string }[] = [], matches = new Set<number>(), dnp: number[] = [];
  for (const m of ms ?? []) {
    const cfg = OPROPS[m.sport_key]; if (!cfg || !m.espn_id) continue;
    const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${cfg.espn}/summary?event=${m.espn_id}`).catch(() => null);
    if (!r?.ok) continue;
    const s = await r.json(), st = s?.header?.competitions?.[0]?.status?.type ?? {};
    const off = /CANCEL|POSTPONED|FORFEIT/.test(String(st.name ?? ""));
    if (!off && !(st.completed && st.state === "post")) continue;
    const box = boxStats(s);
    if (!off && !box.stats.size) continue; // final, but the box score isn't up yet
    for (const o of byMatch.get(m.id)!) {
      const p = off ? null : findPlayer(box, o.player);
      results.push({ id: o.id, result: off ? "void" : oddsResult(o, p) }); matches.add(m.id);
      if (!off && !p) dnp.push(o.id);
    }
  }
  // never played: a refund, also of what a cash out left behind
  if (dnp.length) { const { error } = await db.rpc("refund_dnp", { p_outcomes: dnp }); if (error) throw new Error(`refund_dnp: ${error.message}`); }
  return settle(results, matches);
}

// ---------- player actions ----------
const isUuid = (s: unknown) => typeof s === "string" && /^[0-9a-f-]{36}$/i.test(s);

async function bet(body: any) {
  const player = body.player, oid = Number(body.outcome), stake = Number(body.stake), expect = Number(body.expect);
  if (!isUuid(player) || !Number.isFinite(oid) || !(stake > 0) || !(expect > 1)) return { ok: false, reason: "bad" };
  const { data: o } = await db.from("outcomes").select("id, ext, market_key, active, match_id").eq("id", oid).maybeSingle();
  if (!o || o.market_key !== "live" || !o.ext) return { ok: false, reason: "closed" };
  const { data: pl } = await db.from("players").select("balance").eq("id", player).maybeSingle();
  if (!pl) return { ok: false, reason: "bad" };
  if (Number(pl.balance) < stake) return { ok: false, reason: "funds" };
  // the live delay: the price is read again 5 seconds after the tap, so nobody can bet on a play they already saw
  await sleep(5000);
  if (isOdds(o.ext)) { if (!(await oddsRefresh([{ match_id: o.match_id, ext: o.ext }]))) return { ok: false, reason: "closed" }; }
  else await refresh([o.ext]);
  const { data, error } = await db.rpc("place_live_bet", { p_player: player, p_outcome: oid, p_stake: stake, p_expect: expect });
  if (error) return { ok: false, reason: "error", message: error.message };
  return data;
}

async function quote(body: any) {
  if (!isUuid(body.player) || !Number.isFinite(Number(body.id))) return { ok: false, reason: "gone" };
  // min_at: while a cash out is being confirmed (sync-nfl "cashout"), prices must be read after the live delay
  const minAt = typeof body.min_at === "string" && !Number.isNaN(Date.parse(body.min_at)) ? body.min_at : null;
  const args = { p_player: body.player, p_kind: body.kind === "parlay" ? "parlay" : "single", p_id: Number(body.id), p_min_at: minAt, p_confirm: !!minAt };
  let { data: c } = await db.rpc("cash_need", args);
  const need = ((c as any)?.need ?? []).filter((n: any) => n.market_key === "live" && n.ext);
  if (need.length) {
    try {
      const k = [...new Set(need.filter((n: any) => !isOdds(n.ext)).map((n: any) => n.ext as string))];
      if (k.length) await refresh(k);
      const b = need.filter((n: any) => isOdds(n.ext));
      if (b.length && !(await oddsRefresh(b))) return { ok: false, reason: "busy" };
    } catch (_) { return { ok: false, reason: "busy" }; }
    ({ data: c } = await db.rpc("cash_need", args));
  }
  const { need: _n, games: _g, live: _l, ...rest } = (c as any) ?? { ok: false, reason: "gone" };
  return rest;
}

// Minute prices of a market since the game started: [[unix seconds, price of the YES side]]
async function chart(body: any) {
  const t = String(body.ticker ?? "");
  if (!/^[A-Z0-9-]{8,80}$/.test(t)) return { pts: [] };
  const { data: o } = await db.from("outcomes").select("match_id, matches!inner(commence_time)").eq("market_key", "live").eq("ext", t).limit(1).maybeSingle();
  if (!o) return { pts: [] };
  const { data: c } = await db.from("live_charts").select("*").eq("ticker", t).maybeSingle();
  if (c && Date.now() - new Date(c.at).getTime() < 60e3) return { pts: c.pts };
  const start = Math.floor(new Date((o as any).matches.commence_time).getTime() / 1000) - 600, end = Math.floor(Date.now() / 1000);
  const series = t.split("-")[0];
  const d = await kget(`/series/${series}/markets/${t}/candlesticks?start_ts=${start}&end_ts=${end}&period_interval=${end - start > 3 * 86400 ? 60 : 1}`); // a Test's five days are too many minutes for one call
  const f = (x: any) => num(x?.close_dollars);
  const pts: number[][] = [];
  for (const k of d?.candlesticks ?? []) {
    const b = f(k.yes_bid), a = f(k.yes_ask);
    if (b == null || a == null || a - b > 0.2 || a <= 0) continue;
    pts.push([k.end_period_ts, r4((a + b) / 2)]);
  }
  await db.from("live_charts").upsert({ ticker: t, at: new Date().toISOString(), pts });
  return { pts };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  let body: any = {};
  try { body = await req.json(); } catch (_) { /* cron sends {} */ }
  try {
    if (body.action === "bet") return json(await bet(body));
    if (body.action === "quote") return json(await quote(body));
    if (body.action === "chart") return json(await chart(body));
    if (body.action === "preview") return json(await preview(body));
    if (body.action === "props") return json(await oddsProps(body));
    if (body.action === "pregame") return json(await pregame(body));
    if (body.action === "pregame_refresh") return json(await pregameRefresh(body));
    return json(await (body.sport === "soccer" ? soccer() : sync()));
  } catch (e) {
    return json({ error: String(e instanceof Error ? e.message : e) }, 502);
  }
});
