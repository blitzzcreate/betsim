// BetSim tennis: the parts with no database or network in them (names, prices, scores, results), so they can be tested on their own.
import { type Row, row } from "../soccer/lib.ts";
export type { Row };

// ---------- which Kalshi series are matches, and where they go in the app ----------
// tier: 0 the main tours (every match goes on the board), 1 Challengers, 2 ITF (only the most traded, see choose). women: a women's match.
export type Ser = { tour: string; tier: number; women?: boolean; dbl?: boolean };
const T = (tour: string, tier: number, x: Partial<Ser> = {}): Ser => ({ tour, tier, ...x });
export const MATCHES: Record<string, Ser> = {
  KXATPMATCH: T("ATP", 0), KXWTAMATCH: T("WTA", 0, { women: true }),
  KXUNITEDCUPMATCH: T("Team events", 0), KXDAVISCUPMATCH: T("Team events", 0), KXLAVERCUPMATCH: T("Team events", 0), KXLAVERCUPDOUBLESMATCH: T("Team events", 0, { dbl: true }),
  KXATPDOUBLES: T("Doubles", 0, { dbl: true }), KXWTADOUBLES: T("Doubles", 0, { dbl: true, women: true }), KXMIXEDDOUBLESMATCH: T("Doubles", 0, { dbl: true }),
  KXSIXKINGSMATCH: T("Exhibitions", 0), KXSIXKINGSSLAMMATCH: T("Exhibitions", 0), KXTENNISEXHIBITION: T("Exhibitions", 0), KXEXHIBITIONMEN: T("Exhibitions", 0), KXEXHIBITIONWOMEN: T("Exhibitions", 0, { women: true }), KXBATTLEOFSEXES: T("Exhibitions", 0),
  KXATPCHALLENGERMATCH: T("Challenger", 1), KXCHALLENGERMATCH: T("Challenger", 1), KXWTACHALLENGERMATCH: T("Challenger", 1, { women: true }),
  KXITFMATCH: T("ITF", 2), KXITFWMATCH: T("ITF", 2, { women: true }),
  // Challenger and ITF doubles are left out: hardly anyone trades them
};
// The other bets on a match, by the end of the series name (KXATPGTOTAL, KXWTASETWINNER...)
export type Kind = "win" | "set" | "score" | "sets" | "games" | "setsp" | "gamesp";
const KINDS: [RegExp, Kind][] = [[/SET(WINNER)?$/, "set"], [/EXACTMATCH$/, "score"], [/TOTALSETS$/, "sets"], [/SSPREAD$/, "setsp"], [/G(AME)?SPREAD$/, "gamesp"], [/G(AME)?TOTAL$/, "games"]];
export const seriesOf = (ticker: string) => ticker.split("-")[0];
export const kindOf = (series: string): Kind | null => (series in MATCHES ? "win" : KINDS.find(([re]) => re.test(series))?.[1] ?? null);
export const isTennis = (ticker: string) => { const s = seriesOf(ticker); return s in MATCHES || /^KX(ATP|WTA|ITF|SIXKINGS|UNITEDCUP|DAVISCUP|LAVERCUP|BATTLEOFSEXES)/.test(s); };
// "KXATPSETWINNER-26SEP05MENTIE-2" -> 2
const setOf = (event: string) => Number(/-(\d)$/.exec(event)?.[1] ?? 0);

// ---------- names ----------
export const norm = (s: string) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ø/gi, "o").replace(/ł/gi, "l").replace(/đ/gi, "d").replace(/ß/g, "ss").replace(/ı/g, "i").toLowerCase()
  .replace(/['’.]/g, "").replace(/\((.*?)\)/g, " ").replace(/\b(jr|sr|ii|iii)\b/g, " ").replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
// one player under two spellings: the same words in any order, one name cut short ("Inaki Montes" / "Inaki Montes-de la Torre"),
// or the same surname with first names that start alike ("Cam Norrie" / "Cameron Norrie")
export function samePlayer(a: string, b: string) {
  const p = norm(a).split(" ").filter(Boolean), q = norm(b).split(" ").filter(Boolean); if (!p.length || !q.length) return false;
  const [s, l] = p.length <= q.length ? [p, q] : [q, p];
  if (s.every((w) => l.includes(w)) && (s.length > 1 || s[0] === l.at(-1) || s[0] === l[0])) return true;
  return p.at(-1) === q.at(-1) && p[0][0] === q[0][0];
}
// a side is a player, or a doubles pair in either order ("Quentin Halys / Pierre-Hugues Herbert", "Halys/Herbert")
const people = (s: string) => String(s ?? "").split(/\s*[/&]\s*/).filter(Boolean);
export function sameSide(a: string, b: string) {
  const p = people(a), q = people(b); if (!p.length || p.length !== q.length) return false;
  if (p.length === 1) return samePlayer(p[0], q[0]);
  return (samePlayer(p[0], q[0]) && samePlayer(p[1], q[1])) || (samePlayer(p[0], q[1]) && samePlayer(p[1], q[0]));
}
// Which of a match's sides two names are: both have to fit, in one way only
export type M = { id: number; home: string; away: string; info?: any };
export function pair(m: { home: string; away: string }, a: string, b: string): "same" | "swap" | null {
  const s = sameSide(a, m.home) && sameSide(b, m.away), t = sameSide(a, m.away) && sameSide(b, m.home);
  return s === t ? null : s ? "same" : "swap";
}
const sideOf = (t: string, m: M) => { const h = sameSide(t, m.home), a = sameSide(t, m.away); return h === a ? null : h ? m.home : m.away; };
// Kalshi names the player of a market by its own id, the same in every market of the match; the name is the fallback
export function whoIs(mk: any, m: M) {
  const s = mk.custom_strike ?? {}, id = s.tennis_competitor ?? s.tennis_doubles_competitor;
  if (id && m.info?.hid && id === m.info.hid) return m.home; if (id && m.info?.aid && id === m.info.aid) return m.away;
  return sideOf(String(mk.yes_sub_title ?? "").replace(/ (wins?\b|-\d).*$/i, ""), m);
}

// ---------- the matches ----------
const plain = (s: any) => String(s ?? "").trim();
// "US Open Men Singles" -> "US Open"; "ATP Next Gen ATP Finals" -> "Next Gen ATP Finals"; "ATP Paris" -> "Paris"
export const compName = (t: any) => plain(t).replace(/\s*(Men'?s?|Women'?s?|Mixed)?\s*(Singles|Doubles)$/i, "").replace(/^(ATP|WTA)\s+(?=\S)(?!Finals)/, "").trim();
const ROUND: Record<string, string> = { "round of 128": "Round 1", "round of 256": "Round 1", "qualifying round of 128": "Qualifying", "qualifying round of 64": "Qualifying", "qualifying round of 32": "Qualifying", "qualifying round of 16": "Qualifying" };
export const roundName = (r: any) => { const s = plain(r), l = s.toLowerCase(); return ROUND[l] ?? (/^qualif/.test(l) ? "Qualifying" : /^(quarter|semi)-?finals?$/.test(l) ? l.replace("-", "").replace(/s?$/, "s").replace(/^./, (c) => c.toUpperCase()) : s.replace(/\bOf\b/g, "of")); };
export type Cand = { ml: string; ev: string; ser: Ser; at: number; related: string[]; info: any };
// Kalshi's list of matches ("milestones"): who plays whom, where, when, and every event that belongs to the match
export function milestones(list: any[]): Cand[] {
  const out: Cand[] = [];
  for (const x of list ?? []) {
    const d = x.details ?? {}, rel: string[] = x.related_event_tickers ?? [], ev = MATCHES[seriesOf(d.main_game_event_ticker ?? "")] ? d.main_game_event_ticker : rel.find((e) => seriesOf(e) in MATCHES), at = Date.parse(x.start_date);
    if (!ev || !Number.isFinite(at)) continue;
    const ser = MATCHES[seriesOf(ev)], court = d.venue?.name && d.venue.name !== d.venue.city ? d.venue.name : null;
    out.push({ ml: x.id, ev, ser, at, related: rel.filter((e) => kindOf(seriesOf(e))),
      info: { tour: ser.tour, women: !!ser.women || d.gender === "women", dbl: !!ser.dbl, comp: compName(d.tournament_name) || ser.tour, rnd: roundName(d.round), bo: Number(d.best_of) === 5 ? 5 : 3, hid: d.first_competitor_id, aid: d.second_competitor_id, court, ml: x.id, ev: rel.filter((e) => kindOf(seriesOf(e))) } });
  }
  return out;
}
// The two names of a Kalshi match, first the one its list puts first
export function namesOf(c: { info: any }, mks: any[]) {
  const id = (k: any) => k.custom_strike?.tennis_competitor ?? k.custom_strike?.tennis_doubles_competitor, h = mks.find((k) => id(k) === c.info.hid), a = mks.find((k) => id(k) === c.info.aid);
  return h && a && h !== a ? { home: plain(h.yes_sub_title), away: plain(a.yes_sub_title) } : null;
}
// Which matches go on the board: every main-tour match, and the most traded Challenger and ITF ones up to a cap each, so a quiet
// week's hundreds of small matches don't bury the rest. A match already on the board stays, and counts towards its cap.
export const AHEAD = [72, 36, 14]; // hours before the start a match of each tier can be added
export function choose<X extends { tier: number; at: number; vol: number; on: boolean }>(list: X[], now: number, caps: number[]) {
  const out: X[] = [];
  for (const tier of [0, 1, 2]) {
    const mine = list.filter((x) => x.tier === tier), on = mine.filter((x) => x.on), room = tier ? Math.max(0, (caps[tier] ?? 0) - on.length) : Infinity;
    out.push(...on, ...mine.filter((x) => !x.on && x.at > now && x.at - now <= AHEAD[tier] * 3600e3).sort((a, b) => b.vol - a.vol).slice(0, room));
  }
  return out;
}

// ---------- prices ----------
export const MIN_ASK = 0.03, MAX_ASK = 0.97, GAP = 0.10;
const num = (v: any) => { const x = Number(v); return v != null && v !== "" && Number.isFinite(x) ? x : null; };
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
export type Px = { ask: number | null; bid: number };
// what Yes and No cost, and what they sell for. A No is the other side of a Yes, so either side's price gives the other.
export function kalshiPx(mk: any): { yes: Px; no: Px } {
  const yb = num(mk.yes_bid_dollars) ?? 0, ya = num(mk.yes_ask_dollars), nb = num(mk.no_bid_dollars) ?? (ya != null ? 1 - ya : 0), na = num(mk.no_ask_dollars) ?? (yb > 0 ? 1 - yb : null);
  return { yes: { ask: ya, bid: yb }, no: { ask: na, bid: nb } };
}
export const twoPx = (bid: number | null, ask: number | null): { yes: Px; no: Px } => ({ yes: { ask, bid: bid ?? 0 }, no: { ask: bid ? r4(1 - bid) : null, bid: ask != null ? r4(1 - ask) : 0 } });
// A side is offered between 3c and 97c, and only while somebody is buying it within 10c of that: a small match can have one
// seller asking far too much.
export const okPx = (p: Px) => p.ask != null && p.ask >= MIN_ASK && p.ask <= MAX_ASK && p.bid > 0 && p.ask - p.bid <= GAP + 1e-9;

// One pick of one market, before it has a price. key is the market before the start, title the same market during the match.
type Pick = { key: string; title: string; ord: number; side: "yes" | "no"; label: string; point: number | null };
const TITLE: Record<Kind, string> = { win: "Winner", set: "Set winner", score: "Set score", sets: "Total sets", games: "Total games", setsp: "Set handicap", gamesp: "Games handicap" };
const ORD: Record<Kind, number> = { win: 0, set: 1000, score: 3000, sets: 4000, games: 5000, setsp: 6000, gamesp: 7000 };
const other = (t: string, m: M) => (t === m.home ? m.away : m.home);
const ou = (key: string, title: string, ord: number, pt: number): Pick[] => (["Over", "Under"] as const).map((label, i) => ({ key, title, ord: ord + Math.min(900, Math.round(pt * 2)), side: i ? "no" : "yes", label, point: pt }));
const hcap = (key: string, title: string, ord: number, t: string, pt: number, m: M): Pick[] => [[t, -pt, "yes"], [other(t, m), pt, "no"]].map(([label, point, side]: any) => ({ key, title, ord: ord + Math.min(900, Math.round(pt * 2)), side, label, point }));
export function kalshiPicks(m: M, mk: any): Pick[] {
  const kind = kindOf(seriesOf(mk.ticker)), pt = num(mk.floor_strike), t = kind && !["sets", "games"].includes(kind) ? whoIs(mk, m) : null; if (!kind) return [];
  const o = ORD[kind], ti = TITLE[kind];
  if (kind === "win") return t ? [{ key: "h2h", title: ti, ord: o + (t === m.home ? 0 : 1), side: "yes", label: t, point: null }] : [];
  if (kind === "set") { const n = setOf(mk.event_ticker); return t && n >= 1 && n <= 5 ? [{ key: `set${n}_winner`, title: `Set ${n} winner`, ord: o + n * 10 + (t === m.home ? 0 : 1), side: "yes", label: t, point: null }] : []; }
  if (kind === "score") { const x = /(\d)\s*-\s*(\d)/.exec(mk.custom_strike?.["Set Score"] ?? mk.yes_sub_title ?? ""); return t && x ? [{ key: "set_score", title: ti, ord: o + (t === m.home ? 0 : 10) + Number(x[2]), side: "yes", label: `${t} ${x[1]}–${x[2]}`, point: null }] : []; }
  if (pt == null) return [];
  if (kind === "sets") return ou("total_sets", ti, o, pt); if (kind === "games") return ou("total_games", ti, o, pt);
  return t ? hcap(kind === "setsp" ? "set_spreads" : "game_spreads", ti, o, t, pt, m) : [];
}
const list = (v: any): any[] => { try { return Array.isArray(v) ? v : JSON.parse(v ?? "[]"); } catch { return []; } };
// Polymarket's markets on a match: each has two outcomes, the first of them its "Yes"
export function polyPicks(m: M, mk: any): Pick[] {
  const t = String(mk.sportsMarketType ?? ""), [a, b] = list(mk.outcomes).map(String), pt = num(mk.line); if (a == null || b == null) return [];
  const ha = pair(m, a, b), A = ha === "same" ? m.home : m.away, two = (key: string, title: string, ord: number, pa: number | null = null): Pick[] => ha ? [{ key, title, ord, side: "yes", label: A, point: pa }, { key, title, ord: ord + 1, side: "no", label: other(A, m), point: pa == null ? null : -pa }] : [];
  const over = /^over\b/i.test(a), n = t === "tennis_first_set_winner" ? 1 : pt;
  if (t === "moneyline") return two("h2h", TITLE.win, ORD.win);
  if ((t === "tennis_first_set_winner" || t === "tennis_set_winner") && n && n >= 1 && n <= 5) return two(`set${n}_winner`, `Set ${n} winner`, ORD.set + n * 10);
  if (t === "tennis_completed_match" && /^yes$/i.test(a)) return [{ key: "completed_match", title: "How it ends", ord: 8000, side: "yes", label: "Played to a finish", point: null }, { key: "completed_match", title: "How it ends", ord: 8001, side: "no", label: "Ends early", point: null }];
  if (pt == null) return [];
  if (t === "tennis_set_handicap" || t === "tennis_game_handicap") { const g = t === "tennis_game_handicap"; return two(g ? "game_spreads" : "set_spreads", g ? TITLE.gamesp : TITLE.setsp, (g ? ORD.gamesp : ORD.setsp) + Math.min(900, Math.round(Math.abs(pt) * 2)), pt); }
  if (!over) return [];
  if (t === "tennis_set_totals") return ou("total_sets", TITLE.sets, ORD.sets, pt);
  if (t === "tennis_match_totals") return ou("total_games", TITLE.games, ORD.games, pt);
  if (t === "tennis_first_set_totals") return ou("set1_games", "Set 1 games", 2100, pt);
  if (t === "tennis_set_games_totals") { const s = Number(/\bSet (\d)\b/i.exec(`${mk.question ?? ""} ${mk.groupItemTitle ?? ""}`)?.[1]); return s >= 1 && s <= 5 ? ou(`set${s}_games`, `Set ${s} games`, 2000 + s * 100, pt) : []; }
  return [];
}
export type Quote = { ext: string; px: { yes: Px; no: Px }; open: boolean; picks: Pick[] };
export const kalshiQuotes = (m: M, mks: any[]): Quote[] => mks.map((mk) => ({ ext: mk.ticker, px: kalshiPx(mk), open: mk.status === "active", picks: kalshiPicks(m, mk) })).filter((q) => q.picks.length);
// px: what the order book says now (the market list's own prices can be minutes old), by market id
export const polyQuotes = (m: M, mks: any[], px: Map<string, { bid: number | null; ask: number | null }>): Quote[] => mks.map((mk) => { const p = px.get(String(mk.id)); return { ext: `pm:${mk.id}`, px: twoPx(p?.bid ?? null, p?.ask ?? null), open: !mk.closed && mk.active !== false && mk.acceptingOrders !== false && !!p, picks: polyPicks(m, mk) }; }).filter((q) => q.picks.length);
// Picks before the start. The match winner needs its two sides to cost at most `gate` together; then every side stands on its own
// (against a big favourite only the outsider may be for sale). Set scores: only sides somebody is buying.
export function preRows(m: M, qs: Quote[], book: string, ts: string, gate = 1.1): Row[] {
  const out = new Map<string, Row>();
  const win = qs.filter((q) => q.picks[0].key === "h2h"), asks = win.length === 1 ? [win[0].px.yes.ask, win[0].px.no.ask] : win.map((q) => q.px.yes.ask), wide = win.length > 0 && (asks.length !== 2 || asks.some((x) => x == null) || asks[0]! + asks[1]! > gate + 1e-9);
  for (const q of qs) if (q.open) for (const p of q.picks) {
    if (p.key === "h2h" && wide) continue;
    const v = q.px[p.side]; if (!okPx(v)) continue;
    const r = row(m.id, p.key, p.label, null, p.point, 1 / v.ask!, book, ts, q.ext, p.side), had = out.get(r.sel_key); if (!had || r.price > had.price) out.set(r.sel_key, r);
  }
  return [...out.values()];
}
// what the two sides of the winner cost, home first
export function winAsks(m: M, qs: Quote[]) { const at = (t: string) => { for (const q of qs) for (const p of q.picks) if (q.open && p.key === "h2h" && p.label === t) return q.px[p.side].ask; return null; }; return [at(m.home), at(m.away)]; }
// Picks during the match (market_key 'live'). A side nobody sells keeps its row without a price, so the function can switch it off.
export const liveRows = (m: M, qs: Quote[], book: string, ts: string) => qs.flatMap((q) => q.picks.map((p) => { const v = q.px[p.side];
  return { match_id: m.id, market_key: "live", sel_key: `live:${q.ext}:${p.side}`, label: p.label, player: null, point: p.point, price: v.ask && v.ask > 0 ? r4(1 / v.ask) : null, bid: v.bid, book, active: q.open && okPx(v), updated_at: ts, ext: q.ext, side: p.side, grp: `Game|${p.title}`, ord: p.ord }; }));

// ---------- scores ----------
// h and a: games per set, with the tie-break points when there was one ([[7,7],[4]] and [[6,2],[6]]). pts: the game in progress.
export type Score = { st: "pre" | "in" | "post"; h: number[][]; a: number[][]; pts: [string, string] | null; srv: "h" | "a" | null; win: "h" | "a" | null; how: "" | "ret" | "off" };
export function kalshiScore(d: any, hid: string): Score | null {
  if (!d?.status) return null;
  const one = d.competitor1_id === hid || !d.competitor1_id, set = (l: any[]) => (l ?? []).map((r: any) => (r.tiebreak_score != null ? [Number(r.score), Number(r.tiebreak_score)] : [Number(r.score)])), pt = (n: number) => String(d[`competitor${n}_statistics`]?.gamescore ?? "");
  const [h, a] = one ? [1, 2] : [2, 1], id = (x: any) => (!x ? null : x === d[`competitor${h}_id`] ? "h" : "a") as "h" | "a" | null, off = d.status === "cancelled", post = d.status === "closed" || off;
  const st = post ? "post" : d.status === "started" ? "in" : "pre";
  const H = set(d[`competitor${h}_round_scores`]), A = set(d[`competitor${a}_round_scores`]), tie = (H.at(-1)?.[0] ?? 0) === (A.at(-1)?.[0] ?? 0); // plain numbers are only points in a tie-break
  return { st, h: H, a: A, pts: st === "in" && pt(h) && pt(a) && (tie || [pt(h), pt(a)].every((x) => /^(0|15|30|40|A|AD)$/i.test(x))) ? [pt(h), pt(a)] : null, srv: st === "in" ? id(d.server) : null, win: post ? id(d.winner) : null, how: off ? "off" : /retired|walkover|default|disqual/.test(d.match_status ?? "") ? (d.match_status === "walkover" ? "off" : "ret") : "" };
}
// "7-6(7-2), 3-2" (the first name's games first), as Polymarket writes it
export function polyScore(e: any, flip: boolean): Score | null {
  if (!e) return null;
  const x: number[][] = [], y: number[][] = [];
  for (const s of String(e.score ?? "").split(",")) { const r = /(\d+)-(\d+)(?:\((\d+)-(\d+)\))?/.exec(s); if (!r) continue; x.push(r[3] ? [+r[1], +r[3]] : [+r[1]]); y.push(r[4] ? [+r[2], +r[4]] : [+r[2]]); }
  const t = e.liveState?.tennis, st = e.ended ? "post" : e.live ? "in" : "pre", pts = st === "in" && t?.homePoints != null && t?.awayPoints != null ? [String(t.homePoints), String(t.awayPoints)] as [string, string] : null;
  const s = t?.serving === "home" ? "h" : t?.serving === "away" ? "a" : null;
  return { st, h: flip ? y : x, a: flip ? x : y, pts: pts && flip ? [pts[1], pts[0]] : pts, srv: st !== "in" || !s ? null : flip ? (s === "h" ? "a" : "h") : s, win: null, how: "" };
}
// ESPN's scoreboard: tournaments, each with its draws and matches
export type Espn = { id: string; at: number; comp: string; rnd: string; tour: string; dbl: boolean; home: string; away: string; score: Score };
export function espnMatches(d: any, tour: string): Espn[] {
  const out: Espn[] = [];
  for (const e of d?.events ?? []) for (const g of e.groupings ?? []) for (const c of g.competitions ?? []) {
    const p = c.competitors ?? [], h = p.find((x: any) => x.homeAway === "home"), a = p.find((x: any) => x.homeAway === "away"), nm = (x: any) => plain(x?.athlete?.displayName ?? x?.roster?.displayName ?? x?.team?.displayName); if (!nm(h) || !nm(a) || /^(TBD|BYE)$/i.test(nm(h)) || /^(TBD|BYE)$/i.test(nm(a))) continue;
    const set = (x: any) => (x.linescores ?? []).map((l: any) => (l.tiebreak != null ? [Number(l.value), Number(l.tiebreak)] : [Number(l.value)])), s = c.status?.type ?? {}, n = String(s.name ?? "") + " " + (c.notes ?? []).map((x: any) => x.text).join(" "), off = /CANCEL|WALKOVER|W\/O|POSTPON/i.test(n), post = s.state === "post";
    out.push({ id: String(c.id), at: Date.parse(c.date), comp: plain(e.name), rnd: roundName(c.round?.displayName), tour, dbl: /doubles/.test(g.grouping?.slug ?? c.type?.slug ?? ""), home: nm(h), away: nm(a),
      score: { st: post ? "post" : s.state === "in" ? "in" : "pre", h: set(h), a: set(a), pts: null, srv: null, win: post ? (h.winner ? "h" : a.winner ? "a" : null) : null, how: off ? "off" : /RETIRED|\bret\b/i.test(n) ? "ret" : "" } });
  }
  return out;
}
export function espnFor(m: { home: string; away: string; commence_time: string }, all: Espn[]) {
  const t = Date.parse(m.commence_time);
  return all.filter((e) => Math.abs(e.at - t) < 30 * 3600e3 && pair(m, e.home, e.away)).sort((x, y) => Math.abs(x.at - t) - Math.abs(y.at - t))[0] ?? null;
}
export const flipScore = (s: Score): Score => ({ ...s, h: s.a, a: s.h, pts: s.pts ? [s.pts[1], s.pts[0]] : null, srv: s.srv ? (s.srv === "h" ? "a" : "h") : null, win: s.win ? (s.win === "h" ? "a" : "h") : null });
// Sets won so far. A set in progress counts for nobody: it is over at 6 games two clear, at 7, or (a match tie-break) at 10 two clear
const setDone = (x: number, y: number) => { const [hi, lo] = x > y ? [x, y] : [y, x]; return (hi >= 6 && hi - lo >= 2) || (hi === 7 && lo >= 5) || (hi === 1 && lo === 0); };
export function setsWon(s: Pick2, last = false) { let h = 0, a = 0; const n = Math.max(s.h.length, s.a.length);
  for (let i = 0; i < n; i++) { const x = s.h[i]?.[0] ?? 0, y = s.a[i]?.[0] ?? 0; if ((setDone(x, y) || (last && x !== y))) x > y ? h++ : a++; } return { h, a }; }
type Pick2 = { h: number[][]; a: number[][] };

// ---------- results ----------
export function kalshiResult(mk: any, side: string): "won" | "lost" | "void" | null {
  if (!mk || !["settled", "finalized"].includes(mk.status)) return null;
  const r = String(mk.result ?? ""); return r === "yes" || r === "no" ? (r === side ? "won" : "lost") : "void"; // "scalar": settled at a fair price
}
// Resolved markets only (a closed one can still show its last price). Anything but a clear yes or no is a refund: Polymarket pays
// the last fair price, or 50-50, when a match is called off or a player stops before the bet is decided.
export function polyResult(mk: any, side: string): "won" | "lost" | "void" | null {
  if (!mk?.closed || (mk.resolutionStatus !== "resolved" && mk.umaResolutionStatus !== "resolved")) return null;
  const p = list(mk.outcomePrices).map(Number); if (p.length !== 2 || p.some((x) => !Number.isFinite(x))) return null;
  const v = side === "no" ? p[1] : p[0]; return v === 1 ? "won" : v === 0 ? "lost" : "void";
}
// Sportsbook picks settle on the official score. The winner is whoever goes through, also when the other player retires. Games bets
// need the match played to a finish; one called off before it starts refunds everything.
export function bookResult(o: { market_key: string; label: string; point: number | null }, m: { home: string; away: string }, s: Score): "won" | "lost" | "void" | null {
  if (s.st !== "post") return null; if (s.how === "off") return "void"; if (!s.win) return null;
  const yes = (x: boolean) => (x ? "won" : "lost") as "won" | "lost";
  if (o.market_key === "h2h") return yes((o.label === m.home) === (s.win === "h"));
  if (s.how === "ret" || !s.h.length || o.point == null) return "void";
  const g = (l: number[][]) => l.reduce((x, y) => x + y[0], 0), h = g(s.h), a = g(s.a), p = Number(o.point);
  if (o.market_key === "total_games") return h + a === p ? "void" : yes((h + a > p) === (o.label === "Over"));
  if (o.market_key === "game_spreads") { const d = (o.label === m.home ? h - a : a - h) + p; return d === 0 ? "void" : yes(d > 0); }
  return "void";
}
export const scoreText = (s: Pick2, w: "h" | "a" | null) => s.h.map((x, i) => { const y = s.a[i] ?? [0], [p, q] = w === "a" ? [y, x] : [x, y]; return `${p[0]}–${q[0]}${p.length > 1 || q.length > 1 ? ` (${Math.min(p[1] ?? 99, q[1] ?? 99)})` : ""}`; }).join(", ");

// ---------- sportsbooks (the odds feed), for what neither exchange has on a main-tour match ----------
export const BOOKS = ["draftkings", "fanduel", "betmgm", "betrivers", "williamhill_us", "fanatics", "espnbet", "hardrockbet", "bovada", "betonlineag"];
export const FEED: [string, string][] = [["h2h", "h2h"], ["game_spreads", "spreads"], ["total_games", "totals"]]; // ours, the feed's
export function bookRows(m: M, ev: any, want: string[], ts: string, now = Date.now(), maxAge = 6 * 3600e3): Row[] {
  const out: Row[] = [], rank = (k: string) => { const i = BOOKS.indexOf(k); return i < 0 ? 99 : i; }, books = [...(ev?.bookmakers ?? [])].filter((b: any) => rank(b.key) < 99).sort((x: any, y: any) => rank(x.key) - rank(y.key));
  for (const [key, theirs] of FEED) if (want.includes(key)) for (const b of books) {
    const mk = (b.markets ?? []).find((x: any) => x.key === theirs); if (!mk || !(now - Date.parse(mk.last_update ?? b.last_update ?? "") <= maxAge)) continue;
    const os = (mk.outcomes ?? []).filter((o: any) => Number(o.price) > 1 && 1 / Number(o.price) >= MIN_ASK && 1 / Number(o.price) <= MAX_ASK), r: Row[] = [];
    if (key === "total_games") { const o = os.find((x: any) => x.name === "Over"), u = os.find((x: any) => x.name === "Under" && num(x.point) === num(o?.point)); if (o && u && num(o.point) != null) for (const [l, x] of [["Over", o], ["Under", u]] as any) r.push(row(m.id, key, l, null, Number(x.point), Number(x.price), b.title ?? b.key, ts, null, null)); }
    else for (const o of os) { const t = sideOf(o.name, m); if (t && (key === "h2h" || num(o.point) != null)) r.push(row(m.id, key, t, null, key === "h2h" ? null : Number(o.point), Number(o.price), b.title ?? b.key, ts, null, null)); }
    if (r.length === 2 && (r[0].label !== r[1].label) && (key !== "game_spreads" || r[0].point === -r[1].point!)) { out.push(...r); break; } // one book for both sides
  }
  return out;
}
