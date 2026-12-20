// BetSim live betting: in-game prices from Kalshi, a regulated US exchange. Every price is Kalshi's own; nothing is made up.
//  - action "sync" (cron, every 30 seconds): for each game in progress, copies the open Kalshi markets for it into
//    outcomes (market_key 'live'), then grades live bets whose Kalshi market has settled.
//  - action "bet": waits 5 seconds, reads the market from Kalshi again, and places the bet at that price
//    (or answers { changed, price } when it got worse, so the player can accept the new price).
//  - action "quote": a fresh cash out offer for a live bet (what its side sells for on Kalshi right now).
//  - action "chart": minute-by-minute prices of one market since the start of the game.
// Kalshi's public market data needs no key.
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
    await sleep(400 * 2 ** i);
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
type Ser = { s: string; kind: "team" | "spread" | "total" | "tt" | "prop" | "yesno" | "margin"; cat: string; title: string };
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
      const t = /^TIE$/.test(suffix) ? "Tie" : team(suffix);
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
  const abbr = new Map<string, string>();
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
  const { data: m } = await db.from("matches").select("id,home,away,sport_key,commence_time,kalshi").eq("id", Number(body.match_id)).maybeSingle();
  const id = m && sportOfKey(m.sport_key); if (!m || !id) return { ok: false };
  const sp = SPORTS[id];
  if (!m.kalshi) await mapGames(sp, [m]);
  if (!m.kalshi) return { ok: true, kalshi: null };
  const rows = await gameRows(sp, m, new Date().toISOString());
  const by: Record<string, number> = {};
  for (const r of rows) by[r.grp] = (by[r.grp] ?? 0) + 1;
  return { ok: true, kalshi: m.kalshi, picks: rows.length, offered: rows.filter((r) => r.active).length, by, sample: rows.filter((r) => r.active).slice(0, 6).map((r) => [r.grp, r.label, r.player, r.point, r.price, r.bid]) };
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
    for (const m of on) {
      const rows = all.get(m.id) ?? [];
      // a side nobody is selling has no price: it can't be written as one (price is required), so a pick we already
      // list keeps its last price but stops being offered, and a new one waits until it has a price
      const priced = rows.filter((r) => r.price != null), bare = rows.filter((r) => r.price == null);
      for (let i = 0; i < priced.length; i += 500) {
        const { error } = await db.from("outcomes").upsert(priced.slice(i, i + 500), { onConflict: "match_id,sel_key" });
        if (error) throw new Error(`live upsert: ${error.message}`);
      }
      for (const r of bare) await db.from("outcomes").update({ bid: r.bid, active: false, updated_at: ts }).eq("match_id", r.match_id).eq("sel_key", r.sel_key);
      // markets Kalshi closed (a quarter that ended, a player ruled out) stop being offered
      await db.from("outcomes").update({ active: false }).eq("match_id", m.id).eq("market_key", "live").eq("active", true).lt("updated_at", ts);
      markets += rows.length;
    }
  }
  const graded = await grade();
  return { ok: true, live: games.length, mapped, picks: markets, graded };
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
      const { error } = await db.from("outcomes").update(!mk ? { active: false } : ask ? { price: r4(1 / ask), bid: v!.bid, active: tradable(mk, ask), updated_at: ts } : { bid: v!.bid, active: false, updated_at: ts })
        .eq("market_key", "live").eq("ext", t).eq("side", side);
      if (error) throw new Error(`live refresh: ${error.message}`);
    }
  }
  return got;
}

// Grade live bets from Kalshi's result for their market
async function grade() {
  const { data: open } = await db.from("bets").select("outcome_id, outcomes!inner(id, ext, side, match_id, result)")
    .eq("market_key", "live").in("status", ["pending", "cashed"]).is("outcomes.result", null).limit(2000);
  const outs = new Map<number, any>();
  for (const b of open ?? []) outs.set((b as any).outcomes.id, (b as any).outcomes);
  if (!outs.size) return 0;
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
  if (!results.length) return 0;
  const { error } = await db.rpc("set_live_results", { p_results: results });
  if (error) throw new Error(`live results: ${error.message}`);
  let paid = 0;
  for (const mid of matches) { const { data } = await db.rpc("apply_outcome_results", { p_match: mid }); paid += Number(data ?? 0); }
  return paid;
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
  await refresh([o.ext]);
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
    try { await refresh([...new Set(need.map((n: any) => n.ext as string))]); } catch (_) { return { ok: false, reason: "busy" }; }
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
  const d = await kget(`/series/${series}/markets/${t}/candlesticks?start_ts=${start}&end_ts=${end}&period_interval=1`);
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
    return json(await sync());
  } catch (e) {
    return json({ error: String(e instanceof Error ? e.message : e) }, 502);
  }
});
