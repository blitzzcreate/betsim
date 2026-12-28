// BetSim UFC: the parts with no database or network in them (names, prices, results), so they can be tested on their own.
import { codeDay, etDay, kalshiResult, MAX_ASK, MIN_ASK, type Row, row } from "../soccer/lib.ts";
export { etDay, kalshiResult, type Row };

// ---------- names ----------
const plain = (s: string) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ø/gi, "o").replace(/ł/gi, "l").replace(/đ/gi, "d").replace(/ß/g, "ss").replace(/æ/gi, "ae").replace(/ı/g, "i").toLowerCase();
export const norm = (s: string) => plain(s).replace(/[.'’`]/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\b(jr|sr|ii|iii|iv)\b/g, " ").replace(/\s+/g, " ").trim();
// letters to change to turn one word into the other
function edits(a: string, b: string) {
  let p = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const q = [i]; for (let j = 1; j <= b.length; j++) q[j] = Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = q; }
  return p[b.length];
}
// Is this the same fighter? 3: the same letters ("JunYong Park" / "Jun Yong Park"); 2: the same words in another order, or one name
// has words the other leaves out ("Ian Garry" / "Ian Machado Garry"); 1: a surname and an initial in common, or a letter or two apart.
// Two fighters called Silva are not the same fighter.
export function sim(a: string, b: string): number {
  const x = norm(a), y = norm(b); if (!x || !y) return 0;
  const j = x.replaceAll(" ", ""), k = y.replaceAll(" ", ""); if (j === k) return 3;
  const p = x.split(" "), q = y.split(" "), [s, l] = p.length <= q.length ? [p, q] : [q, p];
  if (s.every((w) => l.includes(w)) && (s.length > 1 || l.length === 1)) return 2;
  if (p.length > 1 && q.length > 1 && p.at(-1) === q.at(-1) && p[0][0] === q[0][0]) return 1;
  return Math.min(j.length, k.length) >= 8 && edits(j, k) <= 2 ? 1 : 0;
}
export type Fight = { id: number; home: string; away: string; commence_time: string; kalshi?: string | null; info?: any };
// Which of a fight's two fighters two names are. Both have to fit: with a late replacement one name still does, and it's another fight.
export function pair(m: { home: string; away: string }, names: string[]): Record<string, string> | null {
  if (names.length !== 2) return null;
  const [a, b] = names, s = [sim(a, m.home), sim(b, m.away)], t = [sim(a, m.away), sim(b, m.home)], v = (x: number[]) => (x[0] && x[1] && x[0] + x[1] > 2 ? x[0] + x[1] : 0);
  if (v(s) === v(t)) return null;
  return v(s) > v(t) ? { [a]: m.home, [b]: m.away } : { [a]: m.away, [b]: m.home };
}
const sideOf = (t: string, m: Fight) => { const h = sim(t, m.home), a = sim(t, m.away); return h === a ? null : h > a ? m.home : m.away; };

// ---------- the cards, from ESPN's schedule ----------
export type Man = { id: string; n: string; s: string; a: string; r: string; f: string }; // name, surname, three letters, record, country
export type Bout = { id: string; ev: string; card: string; at: string; h: Man; a: Man; wt: string; rds: number; seg: "main" | "pre" | "early" | null; ord: number; venue: string;
  state: string; done: boolean; off: boolean; per: number; clk: string; win: "home" | "away" | null; how: string | null };
const man = (c: any): Man => {
  const n = String(c.athlete?.displayName ?? "").trim(), s = String(c.athlete?.shortName ?? n).replace(/^\S+\. /, "") || n;
  return { id: String(c.id ?? ""), n, s, a: plain(s).replace(/ (jr|sr|ii|iii|iv)\.?$/, "").replace(/[^a-z]/g, "").slice(0, 3).toUpperCase(), r: String((c.records ?? []).find((x: any) => x.name === "overall")?.summary ?? "").replace(/-0$/, ""), f: String(c.athlete?.flag?.alt ?? "") };
};
const HOW: Record<string, string> = { kotko: "KO or TKO", submission: "submission", decision: "decision" };
// ESPN gives every fight in one part of a card the same time, the start of that part, so the last time on a card is the main card's.
// Fights are listed in running order; ord counts back from the main event (0).
export function cards(d: any): Bout[] {
  const out: Bout[] = [];
  for (const e of d?.events ?? []) {
    const cs = (e.competitions ?? []).filter((c: any) => (c.competitors ?? []).length === 2), times = [...new Set<string>(cs.map((c: any) => String(c.date)))].sort();
    cs.forEach((c: any, i: number) => {
      const two = [...c.competitors].sort((x: any, y: any) => Number(x.order) - Number(y.order)), h = man(two[0]), a = man(two[1]), st = c.status ?? {}, t = st.type ?? {}, back = times.length - 1 - times.indexOf(String(c.date));
      if ([h.n, a.n].some((n) => !n || /\bTB[AD]\b/i.test(n))) return;
      if (h.s === a.s) for (const x of [h, a]) if (x.n !== x.s) x.s = `${x.n[0]}. ${x.s}`;
      // how it ended, when ESPN's feed names one way (now and then it lists two, or none)
      const how = [...new Set<string>((c.details ?? []).map((x: any) => /^Unofficial Winner (\w+)/i.exec(String(x.type?.text ?? ""))?.[1]?.toLowerCase()).filter(Boolean))];
      out.push({ id: String(c.id), ev: String(e.id), card: String(e.name ?? "UFC"), at: new Date(c.date).toISOString(), h, a, wt: String(c.type?.abbreviation ?? "").replace(/^W /, "Women's "), rds: Number(c.format?.regulation?.periods) || 3,
        seg: times.length < 2 ? null : back === 0 ? "main" : back === 1 ? "pre" : "early", ord: cs.length - 1 - i, venue: String(c.venue?.fullName ?? ""),
        state: String(t.state ?? "pre"), done: t.state === "post" && t.completed === true, off: /POSTPON|CANCEL|FORFEIT/i.test(String(t.name ?? "")), per: Number(st.period) || 0, clk: String(st.displayClock ?? ""),
        win: two[0].winner === true ? "home" : two[1].winner === true ? "away" : null, how: how.length === 1 ? HOW[how[0]] ?? null : null });
    });
  }
  return out;
}
const HOUR = 3600e3;
// The same two fighters within two days: the same fight, maybe on another part of the card or a day later. The exchanges call a fight
// that moves further than that off and list it again, so here too it's refunded and comes back as a new fight.
export const MOVED = 48 * HOUR;
export const boutFor = (m: Fight, list: Bout[]) => list.find((b) => !b.off && Math.abs(Date.parse(b.at) - Date.parse(m.commence_time)) <= MOVED && [m.info?.t?.h?.id, m.info?.t?.a?.id].sort().join() === [b.h.id, b.a.id].sort().join()) ?? null;
export const extId = (b: Bout) => `ufc:${[b.h.id, b.a.id].sort().join("-")}:${etDay(b.at)}`;
// A row keeps its own order of the two fighters if ESPN swaps them, so go by ESPN's id for each
export const flipped = (m: Fight, b: Bout) => !!m.info?.t?.h?.id && m.info.t.h.id !== b.h.id;
export const infoOf = (b: Bout, flip = false) => ({ esp: b.id, ev: b.ev, card: b.card, wt: b.wt, rds: b.rds, seg: b.seg, ord: b.ord, venue: b.venue, t: flip ? { h: b.a, a: b.h } : { h: b.h, a: b.a } });
export const roundsGone = (b: { per: number; clk: string }) => { const [m, s] = b.clk.split(":").map(Number); return b.per > 0 && Number.isFinite(m + s) ? b.per - 1 + (m * 60 + s) / 300 : null; };
// the same data, whatever order the keys come back from the database in
export const same = (a: any, b: any): boolean => { const flat = (v: any): any => (Array.isArray(v) ? v.map(flat) : v && typeof v === "object" ? Object.keys(v).sort().map((k) => [k, flat(v[k])]) : v); return JSON.stringify(flat(a)) === JSON.stringify(flat(b)); };
export const resultNote = (b: Bout) => (!b.win ? "No winner: a draw or no contest" : `${(b.win === "home" ? b.h : b.a).n} won${b.how ? ` by ${b.how}` : ""}${b.how === "decision" ? "" : ` in round ${b.per}, ${b.clk}`}`);

// ---------- picks ----------
export const GATE = 1.1; // what the two sides of a market may cost together
const num = (v: any) => { const x = Number(v); return v != null && v !== "" && Number.isFinite(x) ? x : null; };
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const ok = (a: number | null): a is number => a != null && a >= MIN_ASK && a <= MAX_ASK;
type Q = { ext: string; yes: number | null; no: number | null; bid: number };
// a: the Yes side's pick; b: the No side's, when that is a pick as well
type P = Q & { key: string; a: string; b: string | null; pt: number | null; ord: number };
// The app's markets: h2h (winner), win_method and win_round (one fighter, one way or one round), fight_method (how it ends, either
// fighter), go_distance, ends_before (each round), totals (rounds; half a round is 2:30).
export const KEYS = ["h2h", "win_method", "fight_method", "go_distance", "ends_before", "totals", "win_round"];
const METHOD: Record<string, string> = { "KO/TKO/DQ": "KO, TKO or disqualification", "KO/TKO": "KO or TKO", SUBMISSION: "Submission", DECISION: "Decision", "DRAW/NO CONTEST": "Draw or no contest" };
// every label says the whole bet, since it's read on its own in My Bets and in notifications
const DIST = { a: "Goes the distance", b: "Doesn’t go the distance" }, ends = (how: string) => (/^Draw/.test(how) ? how : `Ends by ${/^KO/.test(how) ? how : how.toLowerCase()}`);
const by = (who: string, how: string) => `${who} by ${/^KO/.test(how) ? how : how.toLowerCase()}`;
const before = (n: number) => ({ a: `Ends before round ${n}`, b: `Reaches round ${n}` });
// Written: both sides of a two-sided market when they're for sale at a fair total. Anything else stands alone (its chance next to the
// other methods or rounds), so somebody has to be buying near the asking price, or the asking price means nothing.
export function rowsOf(ps: P[], m: Fight, book: string, ts: string): Row[] {
  const out: Row[] = [], add = (key: string, p: P, side: "yes" | "no") => { const a = side === "yes" ? p.yes : p.no, l = side === "yes" ? p.a : p.b; if (l && ok(a)) out.push(row(m.id, key, l, null, p.pt, 1 / a, book, ts, p.ext, side)); };
  const fair = (p: P) => ok(p.yes) && ok(p.no) && p.yes + p.no <= GATE;
  for (const key of KEYS) {
    const list = ps.filter((p) => p.key === key);
    if (key === "h2h") {
      // Kalshi has a market for each fighter, Polymarket one with both
      const one = list.find((p) => p.b); if (one) { if (fair(one)) { add(key, one, "yes"); add(key, one, "no"); } continue; }
      if (list.length === 2 && list[0].a !== list[1].a && list.every((p) => ok(p.yes)) && list[0].yes! + list[1].yes! <= GATE) for (const p of list) add(key, p, "yes");
    } else if (key === "totals") {
      const good = list.filter(fair), main = good.slice().sort((x, y) => Math.abs(x.yes! - 0.5) - Math.abs(y.yes! - 0.5))[0]; if (!main) continue;
      for (const s of ["yes", "no"] as const) { add(key, main, s); if (good.length > 1) for (const p of good) add("alternate_totals", p, s); }
    } else for (const p of list) {
      if (p.b) { if (fair(p)) { add(key, p, "yes"); add(key, p, "no"); } }
      else if (ok(p.yes) && p.bid > 0 && p.yes - p.bid <= Math.max(0.03, Math.min(0.08, p.bid * 0.6)) + 1e-9) add(key, p, "yes");
    }
  }
  return [...new Map(out.map((r) => [r.sel_key, r])).values()];
}

// ---------- Kalshi ----------
// one series a market; every series names a fight the same way ("26DEC12OLILOP")
export const SERIES = ["KXUFCFIGHT", "KXUFCMOV", "KXUFCMOF", "KXUFCDISTANCE", "KXUFCROUNDS", "KXUFCVICROUND"];
export const isUfc = (ticker: string) => SERIES.some((s) => ticker.startsWith(s + "-"));
export const codeOf = (event: string) => event.slice(event.indexOf("-") + 1);
// Kalshi's code for a fight: its two names, within a day of the date it was first set for (US Eastern)
export function kalshiFor(m: Fight, events: Map<string, any[]>): string | null {
  const day = Date.parse(etDay(m.commence_time)); let best: string | null = null, top = 2;
  for (const [ev, mks] of events) {
    const d = codeDay(codeOf(ev)), g = d ? Math.abs(Date.parse(d) - day) / 864e5 : 9; if (!ev.startsWith("KXUFCFIGHT-") || g >= top || !pair(m, mks.map((x) => String(x.yes_sub_title ?? "")))) continue;
    top = g; best = codeOf(ev);
  }
  return best;
}
const kq = (mk: any): Q => { const b = num(mk.yes_bid_dollars) ?? 0; return { ext: mk.ticker, yes: num(mk.yes_ask_dollars), no: num(mk.no_ask_dollars) ?? (b > 0 ? r4(1 - b) : null), bid: b }; };
export function kalshiPicks(m: Fight, mks: any[]): P[] {
  const out: P[] = [];
  for (const mk of mks) {
    if (mk.status !== "active") continue;
    const s = String(mk.ticker).split("-")[0], sub = String(mk.yes_sub_title ?? "").trim(), put = (key: string, a: string | null, b: string | null = null, ord = 0) => { if (a) out.push({ ...kq(mk), key, a, b, pt: null, ord }); };
    if (s === "KXUFCFIGHT") put("h2h", sideOf(sub, m), null, sideOf(sub, m) === m.home ? 0 : 1);
    else if (s === "KXUFCDISTANCE") put("go_distance", DIST.a, DIST.b);
    else if (s === "KXUFCROUNDS") { const n = Number(/before round (\d)/i.exec(sub)?.[1]); if (n) put("ends_before", before(n).a, before(n).b, n); }
    else if (s === "KXUFCMOF") put("fight_method", METHOD[sub.toUpperCase()] ? ends(METHOD[sub.toUpperCase()]) : null, null, Object.keys(METHOD).indexOf(sub.toUpperCase()));
    else if (s === "KXUFCMOV") {
      const x = /^(.+) by (KO\/TKO\/DQ|KO\/TKO|Submission|Decision)$/i.exec(sub), who = x && sideOf(x[1], m), w = x ? METHOD[x[2].toUpperCase()] : METHOD[sub.toUpperCase()];
      put("win_method", x ? who && by(who, w) : /^Draw/.test(sub) ? w ?? null : null, null, x ? (who === m.home ? 0 : 10) + Object.values(METHOD).indexOf(w) : 20);
    } else if (s === "KXUFCVICROUND") {
      const x = /^(.+) to win in Round (\d)$/i.exec(sub), who = x && sideOf(x[1], m);
      put("win_round", x ? who && `${who} in round ${x[2]}` : /^Decision/i.test(sub) ? "Decision, draw or no contest" : null, null, x ? (who === m.home ? 0 : 10) + Number(x[2]) : 20);
    }
  }
  return out;
}
// In-game picks (market_key 'live') from a fight's Kalshi markets, the same bets as before the start. A side is offered between 3¢ and
// 97¢ and only while someone is buying it within 10¢ of that (the live function's own rule for cricket, checked again before a bet).
export const LIVE_GRP: Record<string, string> = { h2h: "Winner", win_method: "Method of victory", fight_method: "How the fight ends", go_distance: "Goes the distance", ends_before: "When it ends", win_round: "Winning round" };
export function liveRows(m: Fight, mks: any[], ts: string, gap = 0.1) {
  const ps = kalshiPicks(m, mks), out: any[] = [];
  for (const p of ps) for (const side of ["yes", "no"] as const) {
    const label = side === "yes" ? p.a : p.b; if (!label) continue;
    const ask = side === "yes" ? p.yes : p.no, bid = side === "yes" ? p.bid : p.yes != null ? r4(1 - p.yes) : 0;
    out.push({ match_id: m.id, market_key: "live", sel_key: `live:${p.ext}:${side}`, label, player: null, point: null, price: ask && ask > 0 ? r4(1 / ask) : null, bid: Math.max(0, bid), book: "kalshi",
      active: ok(ask) && ask - bid <= gap + 1e-9, updated_at: ts, ext: p.ext, side, grp: `Game|${LIVE_GRP[p.key]}`, ord: KEYS.indexOf(p.key) * 1000 + p.ord * 2 + (side === "no" ? 1 : 0) });
  }
  return out;
}

// ---------- Polymarket ----------
const list = (v: any): any[] => { try { return Array.isArray(v) ? v : JSON.parse(v ?? "[]"); } catch { return []; } };
export const PM_SERIES = 38; // "ufc"
export const polyFor = (m: Fight, events: any[]) => events.find((e) => Math.abs(Date.parse(e.startTime ?? e.endDate) - Date.parse(m.commence_time)) <= MOVED && pair(m, (e.teams ?? []).map((t: any) => String(t.name)))) ?? null;
export function polyPicks(m: Fight, e: any): P[] {
  const out: P[] = [];
  for (const mk of e?.markets ?? []) {
    if (mk.closed || mk.active === false || mk.acceptingOrders === false) continue;
    const t = String(mk.sportsMarketType ?? ""), o = list(mk.outcomes).map(String), q = String(mk.question ?? ""), bid = num(mk.bestBid) ?? 0;
    const put = (key: string, a: string | null, b: string | null = null, pt: number | null = null, ord = 0) => { if (a) out.push({ ext: `pm:${mk.id}`, yes: num(mk.bestAsk), no: bid > 0 ? r4(1 - bid) : null, bid, key, a, b, pt, ord }); };
    if (t === "moneyline") { const f = pair(m, o); if (f) put("h2h", f[o[0]], f[o[1]]); }
    else if (t === "totals") { const p = num(mk.line); if (p != null && o[0] === "Over") put("totals", "Over", "Under", p); }
    else if (o[0] !== "Yes") continue;
    else if (t === "ufc_go_the_distance") put("go_distance", DIST.a, DIST.b);
    else if (t === "ufc_round_of_finish") { const n = Number(/before Round (\d)/i.exec(q)?.[1]); if (n) put("ends_before", before(n).a, before(n).b, null, n); }
    else if (/^ufc_(method_of|round_of)/.test(t)) {
      const x = /^Will (.+?) (?:be won|win) (by KO or TKO|by submission|by decision|in Round (\d))\?$/i.exec(q);
      if (!x) { if (/decision or draw/i.test(q)) put("win_round", "Decision or draw", null, null, 20); continue; }
      const any = /^the fight$/i.test(x[1]), who = any ? null : sideOf(x[1], m), how = /KO/.test(x[2]) ? METHOD["KO/TKO"] : /sub/i.test(x[2]) ? METHOD.SUBMISSION : METHOD.DECISION;
      if (x[3]) put("win_round", who && `${who} in round ${x[3]}`, null, null, (who === m.home ? 0 : 10) + Number(x[3]));
      else put(any ? "fight_method" : "win_method", any ? ends(how) : who && by(who, how));
    }
  }
  return out;
}
export const pmId = (ext: string) => ext.split(":")[1];
// What Polymarket says a pick came to. A market can close to trading before it is decided, still showing a last price, so only an exact
// 1, 0 or 50-50 counts, and an even split (a draw, no contest or cancelled fight: refunded) only once it's final or 6 hours old.
export function polyResult(mk: any, side: string, now = Date.now()): "won" | "lost" | "void" | null {
  if (!mk?.closed) return null;
  const p = list(mk.outcomePrices).map(Number); if (p.length !== 2) return null;
  const v = side === "no" ? p[1] : p[0], closed = Date.parse(String(mk.closedTime ?? "").replace(" ", "T").replace(/\+00$/, "Z"));
  if (p[0] === 0.5 && p[1] === 0.5) return mk.umaResolutionStatus === "resolved" || now - closed > 6 * HOUR ? "void" : null;
  return v === 1 && p[0] + p[1] === 1 ? "won" : v === 0 && p[0] + p[1] === 1 ? "lost" : null;
}

// ---------- sportsbooks (the odds feed) ----------
export const FEED = "mma_mixed_martial_arts";
export function bookRows(m: Fight, ev: any, want: string[], books: string[], ts: string, now = Date.now(), maxAge = 6 * HOUR): Row[] {
  const out: Row[] = [], rank = (k: string) => { const i = books.indexOf(k); return i < 0 ? 99 : i; }, all = (ev?.bookmakers ?? []).filter((b: any) => rank(b.key) < 99).sort((x: any, y: any) => rank(x.key) - rank(y.key));
  for (const key of want) for (const b of all) {
    const mk = (b.markets ?? []).find((x: any) => x.key === key); if (!mk || !(now - Date.parse(mk.last_update ?? b.last_update ?? "") <= maxAge)) continue;
    const os = (mk.outcomes ?? []).filter((o: any) => Number(o.price) > 1 && ok(1 / Number(o.price))), put = (l: string, pt: number | null, o: any) => out.push(row(m.id, key, l, null, pt, Number(o.price), b.title ?? b.key, ts, null, null));
    if (key === "h2h") { const f = os.length === 2 ? pair(m, os.map((o: any) => String(o.name))) : null; if (!f) continue; for (const o of os) put(f[o.name], null, o); break; }
    const ov = os.find((o: any) => o.name === "Over"), un = os.find((o: any) => o.name === "Under" && Number(o.point) === Number(ov?.point)); if (!ov || !un || Number(ov.point) % 1 !== 0.5) continue;
    put("Over", Number(ov.point), ov); put("Under", Number(un.point), un); break;
  }
  return out;
}
export const eventFor = (m: Fight, evs: any[]) => evs.find((e) => Math.abs(Date.parse(e.commence_time) - Date.parse(m.commence_time)) <= MOVED && pair(m, [e.home_team, e.away_team])) ?? null;
// Sportsbook picks settle on ESPN's result. A draw or no contest refunds the winner; half a round is 2:30, and a fight stopped on the
// line exactly, or called off with no result before the distance, refunds the rounds.
export function bookResult(o: { market_key: string; label: string; point: number | null }, m: { home: string; away: string }, b: Bout, flip = false): "won" | "lost" | "void" | null {
  if (!b.done) return null;
  const win = !b.win ? null : (b.win === "home") !== flip ? m.home : m.away;
  if (o.market_key === "h2h") return win ? (o.label === win ? "won" : "lost") : "void";
  if (o.market_key !== "totals") return "void";
  const r = roundsGone(b); if (r == null) return null;
  if (r === Number(o.point) || (!win && r < b.rds)) return "void";
  return (r > Number(o.point)) === (o.label === "Over") ? "won" : "lost";
}
