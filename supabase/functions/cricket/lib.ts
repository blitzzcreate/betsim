// BetSim cricket: the parts with no database or network in them (names, prices, results), so they can be tested on their own.

// ---------- which Kalshi series are matches ----------
// fmt: T20, ODI, Test, Hundred or T10. women: Kalshi names the side "India", we call it "India Women".
export type Ser = { s: string; fmt: string; women?: boolean };
export const MATCHES: Ser[] = [
  { s: "KXT20MATCH", fmt: "T20" }, { s: "KXWT20MATCH", fmt: "T20", women: true }, { s: "KXODIMATCH", fmt: "ODI" }, { s: "KXWODIMATCH", fmt: "ODI", women: true },
  { s: "KXTESTMATCH", fmt: "Test" }, { s: "KXWTESTMATCH", fmt: "Test", women: true },
];
// leagues Kalshi has listed under their own name in season (looked at once an hour)
export const LEAGUES: Ser[] = [
  { s: "KXIPLGAME", fmt: "T20" }, { s: "KXPSLGAME", fmt: "T20" }, { s: "KXCPLMATCH", fmt: "T20" }, { s: "KXLPLMATCH", fmt: "T20" },
  { s: "KXWPLGAME", fmt: "T20", women: true }, { s: "KXHUNDREDMATCH", fmt: "Hundred" }, { s: "KXWHUNDREDMATCH", fmt: "Hundred", women: true },
];
// extra bets, written only while Kalshi has them open with a real price on both sides
export const EXTRAS: { s: string; key: string; women?: boolean }[] = [
  { s: "KXT20TOTAL", key: "totals" }, { s: "KXIPLTOTAL", key: "totals" },
  { s: "KXT20TEAMTOTAL", key: "team_totals" }, { s: "KXIPLTEAMTOTAL", key: "team_totals" }, { s: "KXCPLTEAMTOTAL", key: "team_totals" }, { s: "KXWT20TEAMTOTAL", key: "team_totals", women: true },
  { s: "KXT20SIX", key: "total_sixes" }, { s: "KXT20SIXES", key: "total_sixes" }, { s: "KXIPLSIX", key: "total_sixes" },
  { s: "KXT20FOUR", key: "total_fours" }, { s: "KXIPLFOUR", key: "total_fours" },
];

// ---------- times and names ----------
const MON: Record<string, number> = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };
// a wall-clock time in New York as an instant (the offset is looked up, so summer time is right)
export function fromEt(y: number, mo: number, d: number, h: number, mi: number) {
  for (const off of [5, 4]) {
    const t = new Date(Date.UTC(y, mo, d, h + off, mi));
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(t).map((x) => [x.type, x.value]));
    if (Number(p.hour) === h && Number(p.day) === new Date(Date.UTC(y, mo, d)).getUTCDate()) return t;
  }
  return new Date(Date.UTC(y, mo, d, h + 5, mi));
}
// "KXT20MATCH-26DEC220830SRIIND" -> its start; null when the ticker has no time in it
export function startOf(event: string) {
  const m = /-(\d{2})([A-Z]{3})(\d{2})(\d{2})(\d{2})/.exec(event); if (!m || !(m[2] in MON)) return null;
  const h = Number(m[4]), mi = Number(m[5]); if (h > 23 || mi > 59) return null;
  return fromEt(2000 + Number(m[1]), MON[m[2]], Number(m[3]), h, mi);
}
export const dayOf = (event: string) => { const m = /-(\d{2})([A-Z]{3})(\d{2})/.exec(event); return m && m[2] in MON ? new Date(Date.UTC(2000 + Number(m[1]), MON[m[2]], Number(m[3]))).toISOString().slice(0, 10) : null; };
export const norm = (s: string) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, " and ")
  .replace(/\b(the|cricket|club|cc|men|mens)\b/g, " ").replace(/\bw\b/g, "women").replace(/\bwomens\b/g, "women").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const SAME: [string, string][] = [["uae", "united arab emirates"], ["usa", "united states of america"], ["united states", "united states of america"], ["u s a", "united states of america"], ["png", "papua new guinea"], ["bangalore", "bengaluru"]];
const canon = (s: string) => { let x = norm(s); for (const [a, b] of SAME) if (!x.includes(b)) x = x.replace(new RegExp(`(^| )${a}(?= |$)`), `$1${b}`); return x; };
// the same side under two spellings: equal, or one is the other with words added at one end ("Hobart Hurricanes" / "Hurricanes").
// "A" sides and women's sides never match the full men's side.
export function sameSide(a: string, b: string) {
  const x = canon(a), y = canon(b); if (!x || !y) return false; if (x === y) return true;
  const mark = (s: string) => [/\bwomen\b/.test(s), / a( women)?$/.test(s), /\b(u19|under 19|under 19s|lions|xi)\b/.test(s)].join();
  if (mark(x) !== mark(y)) return false;
  const [s, l] = x.length < y.length ? [x, y] : [y, x];
  return s.length >= 5 && (l.startsWith(s + " ") || l.endsWith(" " + s));
}
export const teamName = (t: string, women?: boolean) => (women && !/\bwomen\b/i.test(t) ? `${t.trim()} Women` : t.trim());
// "If Sialkot Bisons wins the A vs B men's professional National T20 Silver cricket match originally..." -> A, B, competition
export function ruleInfo(rule: string) {
  const m = /wins the (.+?) vs\.? (.+?) (?:men's|women's|mens|womens) professional (.+?) (?:cricket )?match originally/i.exec(rule ?? "");
  return m ? { a: m[1].trim(), b: m[2].trim(), comp: m[3].replace(/\s*cricket$/i, "").trim() } : null;
}

// ---------- prices ----------
export const MIN_ASK = 0.03, MAX_ASK = 0.97;
const f = (v: any) => { const x = Number(v); return v != null && v !== "" && Number.isFinite(x) ? x : null; };
// what a Yes (or No) share costs right now; null when nobody is selling
export const askOf = (mk: any, side: "yes" | "no") => { const v = f(mk[`${side}_ask_dollars`]); return v != null && v > 0 && v < 1 ? v : null; };
export const okAsk = (a: number | null): a is number => a != null && a >= MIN_ASK && a <= MAX_ASK;
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
export type Row = { match_id: number; market_key: string; label: string; player: string | null; point: number | null; price: number; book: string; sel_key: string; active: boolean; updated_at: string; ext: string | null; side: string | null };
export const row = (id: number, key: string, label: string, player: string | null, point: number | null, price: number, book: string, ts: string, ext: string | null, side: string | null): Row =>
  ({ match_id: id, market_key: key, label, player, point, price: r4(price), book, sel_key: `${key}|${label}|${player ?? ""}|${point ?? ""}`, active: true, updated_at: ts, ext, side });

// Is this market a draw?
export const isDraw = (mk: any) => /^(draw|tie)\b|draw\/tie/i.test(String(mk.yes_sub_title ?? ""));
// The winner of one match. Two-way for limited overs; with a Draw for a Test. Every side must be for sale and together cost at
// most `gate` (1 + the margin); otherwise nothing is offered. A Test without a Draw market is not offered two-way, because
// its price would mean something else.
export function winnerRows(id: number, fmt: string, home: string, away: string, mks: any[], women: boolean | undefined, gate: number, ts: string): Row[] {
  const on = mks.filter((m) => m.status === "active"), test = fmt === "Test";
  const pick = (t: string) => on.find((m) => !isDraw(m) && sameSide(teamName(m.yes_sub_title, women), t));
  const h = pick(home), a = pick(away), d = on.find(isDraw);
  if (!h || !a || h === a || (test ? !d : !!d)) return [];
  const list = test ? [[home, h], [away, a], ["Draw", d]] : [[home, h], [away, a]];
  const asks = list.map(([, m]: any) => askOf(m, "yes"));
  if (!asks.every(okAsk) || asks.reduce((x: number, y) => x + (y as number), 0) > gate + (test ? 0.04 : 0)) return [];
  return list.map(([label, m]: any, i) => row(id, test ? "h2h_3_way" : "h2h", label, null, null, 1 / (asks[i] as number), "Kalshi", ts, m.ticker, "yes"));
}
// Over/Under ladders (match total, sixes, fours, one team's runs): the line closest to even that is for sale both ways.
export function ladderRows(id: number, key: string, home: string, away: string, mks: any[], women: boolean | undefined, gate: number, ts: string): Row[] {
  const by = new Map<string, any[]>();
  for (const m of mks) {
    if (m.status !== "active" || f(m.floor_strike) == null) continue;
    let who = "";
    if (key === "team_totals") {
      const t = String(m.yes_sub_title ?? "").replace(/ over .*$/i, ""), n = teamName(t, women);
      who = sameSide(n, home) ? home : sameSide(n, away) ? away : ""; if (!who) continue;
    }
    (by.get(who) ?? by.set(who, []).get(who)!).push(m);
  }
  if (key === "team_totals" && by.size !== 2) return [];
  const out: Row[] = [];
  for (const [who, list] of by) {
    const ok = list.map((m) => ({ m, y: askOf(m, "yes"), n: askOf(m, "no") })).filter((x) => okAsk(x.y) && okAsk(x.n) && x.y! + x.n! <= gate)
      .sort((x, y) => Math.abs(x.y! - 0.5) - Math.abs(y.y! - 0.5));
    if (!ok.length) { if (key === "team_totals") return []; continue; }
    const { m, y, n } = ok[0], pt = Number(m.floor_strike);
    out.push(row(id, key, "Over", who || null, pt, 1 / y!, "Kalshi", ts, m.ticker, "yes"), row(id, key, "Under", who || null, pt, 1 / n!, "Kalshi", ts, m.ticker, "no"));
  }
  return out;
}
// In-game picks (market_key 'live') from a match's Kalshi markets, grouped by event. Same rules as before the start for what the
// winner means; a side is offered between 3¢ and 97¢ and only while someone is buying it within 10¢ of its price, because a
// small match can have a seller asking far too much. Every strike of a runs market is kept, not just the main one.
export const LIVE_GRP: Record<string, string> = { totals: "Total runs", team_totals: "Team totals", total_sixes: "Total sixes", total_fours: "Total fours" };
export const LIVE_GAP = 0.10;
export const isCricket = (ticker: string) => [...MATCHES, ...LEAGUES, ...EXTRAS].some((x) => ticker.startsWith(x.s + "-"));
export function liveRows(m: { id: number; home: string; away: string; info?: any }, events: any[][], ts: string) {
  const women = !!m.info?.women, test = m.info?.fmt === "Test", out: any[] = [];
  const add = (mk: any, side: "yes" | "no", label: string, player: string | null, point: number | null, title: string, ord: number) => {
    const ask = askOf(mk, side), bid = f(mk[`${side}_bid_dollars`]) ?? 0;
    out.push({ match_id: m.id, market_key: "live", sel_key: `live:${mk.ticker}:${side}`, label, player, point, price: ask ? r4(1 / ask) : null, bid, book: "kalshi",
      active: mk.status === "active" && okAsk(ask) && ask - bid <= LIVE_GAP + 1e-9, updated_at: ts, ext: mk.ticker, side, grp: `Game|${title}`, ord });
  };
  for (const all of events) {
    const mks = all.filter((x) => x.status === "active"); if (!mks.length) continue;
    const x = EXTRAS.find((e) => mks[0].ticker.startsWith(e.s + "-"));
    if (!x) {
      const at = (t: string) => mks.find((k) => !isDraw(k) && sameSide(teamName(k.yes_sub_title, women), t)), h = at(m.home), a = at(m.away), d = mks.find(isDraw);
      if (!h || !a || h === a || test !== !!d) continue;
      add(h, "yes", m.home, null, null, "Winner", 0); if (d) add(d, "yes", "Draw", null, null, "Winner", 1); add(a, "yes", m.away, null, null, "Winner", 2);
      continue;
    }
    const n = 1000 * (1 + Object.keys(LIVE_GRP).indexOf(x.key));
    for (const k of mks) {
      const pt = f(k.floor_strike); if (pt == null) continue; let who: string | null = null;
      if (x.key === "team_totals") { const t = teamName(String(k.yes_sub_title ?? "").replace(/ over .*$/i, ""), women); who = sameSide(t, m.home) ? m.home : sameSide(t, m.away) ? m.away : null; if (!who) continue; }
      add(k, "yes", "Over", who, pt, LIVE_GRP[x.key], n + Math.min(999, Math.round(pt))); add(k, "no", "Under", who, pt, LIVE_GRP[x.key], n + Math.min(999, Math.round(pt)));
    }
  }
  return out;
}
// Sportsbook prices from the odds feed: one book for a whole market, the first in `books` that quotes every side recently
export function bookRows(id: number, home: string, away: string, ev: any, want: "h2h_3_way" | "totals", books: string[], ts: string, now = Date.now(), maxAge = 6 * 3600e3): Row[] {
  const rank = (k: string) => { const i = books.indexOf(k); return i < 0 ? 99 : i; };
  for (const b of [...(ev?.bookmakers ?? [])].filter((b: any) => rank(b.key) < 99).sort((x: any, y: any) => rank(x.key) - rank(y.key))) {
    const mk = (b.markets ?? []).find((m: any) => m.key === want); if (!mk) continue;
    const at = Date.parse(mk.last_update ?? b.last_update ?? ""); if (!(now - at <= maxAge)) continue;
    const os = (mk.outcomes ?? []).filter((o: any) => Number(o.price) > 1);
    if (want === "h2h_3_way") {
      const h = os.find((o: any) => sameSide(o.name, home)), a = os.find((o: any) => sameSide(o.name, away)), d = os.find((o: any) => /^(draw|tie)$/i.test(o.name));
      if (!h || !a || !d || h === a) continue;
      return [[home, h], [away, a], ["Draw", d]].map(([l, o]: any) => row(id, want, l, null, null, Number(o.price), b.title, ts, null, null));
    }
    const o = os.find((x: any) => x.name === "Over"), u = os.find((x: any) => x.name === "Under" && Number(x.point) === Number(o?.point));
    if (!o || !u || o.point == null) continue;
    return [["Over", o], ["Under", u]].map(([l, x]: any) => row(id, want, l, null, Number(x.point), Number(x.price), b.title, ts, null, null));
  }
  return [];
}

// ---------- results ----------
// Kalshi's own result for a pick. A match with no official result settles at a fair price instead of yes or no: refunded.
export function kalshiResult(mk: any, side: string): "won" | "lost" | "void" | null {
  if (!mk || !["settled", "finalized"].includes(mk.status)) return null;
  const r = String(mk.result ?? "");
  return r === "yes" || r === "no" ? (r === side ? "won" : "lost") : "void";
}
// ESPN's innings text: "363 & 273 (88.1 ov, target 351)" -> [{runs, wkts, dec}]
export function innings(score: string) {
  return String(score ?? "").replace(/\(.*?\)/g, "").split("&").map((x) => x.trim()).filter(Boolean).map((x) => {
    const m = /^(\d+)(?:\/(\d+))?(d)?/.exec(x); return m ? { runs: Number(m[1]), wkts: m[2] != null ? Number(m[2]) : 10, dec: !!m[3] } : null;
  }).filter(Boolean) as { runs: number; wkts: number; dec: boolean }[];
}
export type Espn = { id: string; lid: string; comp: string; state: string; summary: string; date: string; home: string; away: string; hs: string; as: string; hw: boolean; aw: boolean; notes: Record<string, string>; hab?: string; aab?: string; hc?: string; ac?: string };
const plain = (s: any) => String(s ?? "").replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/<[^>]+>/g, "").trim();
export function espnEvents(d: any): Espn[] {
  const out: Espn[] = [];
  for (const l of d?.sports?.[0]?.leagues ?? []) for (const e of l.events ?? []) {
    const h = (e.competitors ?? []).find((c: any) => c.homeAway === "home"), a = (e.competitors ?? []).find((c: any) => c.homeAway === "away"); if (!h || !a) continue;
    out.push({ id: String(e.id), lid: String(l.id), comp: plain(l.name), state: String(e.status ?? ""), summary: plain(e.fullStatus?.summary ?? e.summary), date: e.date, home: plain(h.displayName), away: plain(a.displayName),
      hs: plain(h.score), as: plain(a.score), hw: h.winner === true || h.winner === "true", aw: a.winner === true || a.winner === "true",
      notes: Object.fromEntries((e.notes ?? []).map((n: any) => [n.type, plain(n.text)])), hab: h.abbreviation, aab: a.abbreviation, hc: h.color, ac: a.color });
  }
  return out;
}
export function espnFor(m: { home: string; away: string; commence_time: string; fmt: string }, list: Espn[]) {
  const t = Date.parse(m.commence_time);
  return list.filter((e) => Math.abs(Date.parse(e.date) - t) <= (m.fmt === "Test" ? 20 : 5) * 3600e3
    && ((sameSide(e.home, m.home) && sameSide(e.away, m.away)) || (sameSide(e.home, m.away) && sameSide(e.away, m.home))))
    .sort((x, y) => Math.abs(Date.parse(x.date) - t) - Math.abs(Date.parse(y.date) - t))[0] ?? null;
}
// How a finished match ended, from ESPN: home, away, draw, tie or none (no result, abandoned)
export function finish(e: Espn, flip: boolean): "home" | "away" | "draw" | "tie" | "none" | null {
  if (e.state !== "post") return null;
  const s = e.summary.toLowerCase();
  if (/no result|abandon|cancel|postpon|not played/.test(s)) return "none";
  if (e.hw !== e.aw) return (e.hw !== flip) ? "home" : "away";
  if (/drawn|draw\b/.test(s)) return "draw";
  if (/tied|tie\b/.test(s)) return "tie";
  return null;
}
// Sportsbook picks: the 3-way winner (a tie or an abandoned match refunds) and the match total (refunded when rain cut the
// match short or there was no result, since the line was set for a full one)
export function bookResult(o: { market_key: string; label: string; point: number | null }, m: { home: string; away: string }, end: string, runs: number | null, reduced: boolean): "won" | "lost" | "void" {
  if (o.market_key === "h2h_3_way" || o.market_key === "h2h") {
    if (end === "none" || end === "tie" || (o.market_key === "h2h" && end === "draw")) return "void";
    const win = end === "home" ? m.home : end === "away" ? m.away : "Draw"; return o.label === win ? "won" : "lost";
  }
  if (o.market_key === "totals") {
    if (end === "none" || reduced || runs == null || o.point == null || runs === Number(o.point)) return "void";
    return (runs > Number(o.point)) === (o.label === "Over") ? "won" : "lost";
  }
  return "void";
}
export const isReduced = (summary: string, notes: Record<string, string>) => /d\/l|dls|\bvjd\b/i.test(summary) || /reduced|\b\d+ overs? (a|per) side/i.test(Object.values(notes).join(" "));

// Worth a place on the board: a match ESPN scores, or two sides everyone knows (their match is linked to ESPN nearer the day).
// Kalshi also lists company and district matches, where there is no scorecard and hardly anyone trades.
const KNOWN = new Set(["India","Australia","England","New Zealand","South Africa","Pakistan","Sri Lanka","Bangladesh","West Indies","Afghanistan","Ireland","Zimbabwe","Scotland","Netherlands",
  "Mumbai Indians","Chennai Super Kings","Royal Challengers Bengaluru","Kolkata Knight Riders","Sunrisers Hyderabad","Rajasthan Royals","Delhi Capitals","Punjab Kings","Gujarat Titans","Lucknow Super Giants",
  "Sydney Sixers","Sydney Thunder","Melbourne Stars","Melbourne Renegades","Perth Scorchers","Adelaide Strikers","Brisbane Heat","Hobart Hurricanes"]);
export const worthIt = (home: string, away: string, e: Espn | null) => !!e || [home, away].every((t) => KNOWN.has(t.replace(/ Women$/, "")));
