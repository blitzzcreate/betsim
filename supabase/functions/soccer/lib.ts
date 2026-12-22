// BetSim soccer: the parts with no database or network in them (names, prices, results), so they can be tested on their own.

// ---------- names ----------
const plain = (s: string) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ø/gi, "o").replace(/ł/gi, "l").replace(/đ/gi, "d").replace(/ß/g, "ss").replace(/æ/gi, "ae").replace(/ı/g, "i").toLowerCase();
// "St. Louis" and "Paris Saint-Germain" / "Paris St Germain" are the same word; club initials and numbers ("1. FC", "Schalke 04") say little
export const norm = (s: string) => plain(s).replace(/&/g, " and ").replace(/[.'’]/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\b(fc|sc|cf|afc|cd|ac|as|ss|ssc|sv|vfb|vfl|tsg|bk|if|fk|sk|nk|ks|club|\d+)\b/g, " ")
  .replace(/\bst\b/g, "saint").replace(/\butd\b/g, "united").replace(/\s+/g, " ").trim() || plain(s).replace(/[^a-z0-9 ]/g, " ").trim();
// spellings no rule would connect, ESPN's first (Kalshi's, Polymarket's and the odds feed's after it)
const ALIAS: string[][] = [["Deportivo La Coruña", "Deportivo", "Deportivo De La Coruna", "Dep. La Coruna"], ["Queens Park Rangers", "QPR"], ["Go Ahead Eagles", "GA Eagles"], ["Athletico Paranaense", "Athletico-PR", "Paranaense"], ["Atlético-MG", "Atletico Mineiro"], ["United Arab Emirates", "UAE"], ["LAFC", "Los Angeles F", "Los Angeles FC", "Los Angeles Football Club"], ["LA Galaxy", "Los Angeles G", "Los Angeles Galaxy"], ["New York City FC", "NYCFC", "New York City"], ["Red Bull New York", "New York RB", "New York Red Bulls", "NY Red Bulls"],
  ["D.C. United", "DC", "Washington DC"], ["CF Montréal", "Montreal Impact", "Montreal"], ["Inter Miami CF", "Miami"], ["Wolverhampton Wanderers", "Wolves"], ["Internazionale", "Inter", "Inter Milan", "FC Internazionale Milano"], ["AC Milan", "Milan"],
  ["Athletic Club", "Athletic Bilbao", "Bilbao"], ["Atlético Madrid", "Atletico", "Club Atletico de Madrid"], ["FC Twente", "Enschede", "Twente Enschede"], ["Paris Saint-Germain", "PSG"], ["FC Cologne", "Koln", "Cologne", "1. FC Koln"], ["Bayern Munich", "Bayern", "Bayern Munchen", "FC Bayern Munchen"],
  ["Borussia Mönchengladbach", "Gladbach", "Monchengladbach", "M gladbach", "M´gladbach", "Mgladbach"], ["Sporting CP", "Sporting Lisbon", "Sporting Clube de Portugal"], ["Benfica", "SL Benfica", "Sport Lisboa e Benfica"], ["FC Copenhagen", "F.C. København", "FC Kobenhavn", "Kobenhavn", "Copenhagen"], ["Red Star Belgrade", "Crvena Zvezda"], ["Heart of Midlothian", "Hearts"],
  ["Stade Rennais", "Rennes", "Stade Rennes"], ["AGF", "Aarhus", "AGF Aarhus"], ["Inter Club d'Escaldes", "IC Escaldes", "Inter Escaldes"], ["Hapoel Be'er", "Hapoel Be'er Sheva", "Be`er Sheva", "Hapoel Beer Sheva"], ["Lillestrom", "Lillestroem", "Lillestrøm"], ["Neom SC", "AL Suqoor", "Neom"], ["Al Hazem", "Al-Hazm"], ["Al Ettifaq", "Al-Ittifaq"], ["Tijuana", "Tijuana de Caliente", "Club Tijuana"], ["América", "Club America", "CF America"], ["Pumas UNAM", "UNAM", "Pumas"], ["Guadalajara", "Chivas", "CD Guadalajara"], ["Tigres UANL", "Tigres"], ["Royale Union Saint-Gilloise", "Union Saint-Gilloise", "Union Gilloise", "Union SG"],
  ["United States", "USA", "United States of America", "USMNT"], ["South Korea", "Korea Republic", "Republic of Korea"], ["North Korea", "Korea DPR", "DPR Korea"], ["Ivory Coast", "Cote d'Ivoire"], ["Türkiye", "Turkey"], ["Iran", "IR Iran"], ["Czechia", "Czech Republic"], ["China", "China PR"], ["Congo DR", "DR Congo", "Democratic Republic of Congo"],
  ["Cape Verde", "Cabo Verde"], ["Bosnia-Herzegovina", "Bosnia and Herzegovina", "Bosnia"], ["Ireland", "Republic of Ireland"], ["Curacao", "Curaçao"], ["Hong Kong", "Hong Kong China"], ["Chinese Taipei", "Taiwan"]];
const canon = new Map<string, string>(); ALIAS.forEach((l) => l.forEach((n) => canon.set(plain(n).replace(/[^a-z0-9 ]/g, "").trim(), norm(l[0]) + "#")));
const key = (s: string) => canon.get(plain(s).replace(/[^a-z0-9 ]/g, "").trim()) ?? norm(s);
// words many clubs share: on their own they say nothing about which club it is
const COMMON = new Set("united city real atletico athletic sporting deportivo deportes de la el los the town rovers county albion wanderers women racing union saint san santa sao royal olympique stade dynamo dinamo borussia new york los angeles north south east west rangers inter al and e do da del republic".split(" "));
const memo = new Map<string, number>();
// 3: the same name; 2: one is the other cut short; 1: they share a word only a few clubs have; 0: nothing
export function sim(a: string, b: string): number {
  const id = a + "|" + b, had = memo.get(id); if (had != null) return had;
  const x = key(a), y = key(b), p = norm(a).split(" ").filter(Boolean), q = norm(b).split(" ").filter(Boolean); let v = 0;
  if (x === y) v = 3;
  else if (p.length && q.length) {
    const [s, l] = p.length <= q.length ? [p, q] : [q, p];
    if (s.every((w) => l.includes(w)) && (s.some((w) => !COMMON.has(w)) || s.length > 1)) v = 2;
    else if (p.some((w) => w.length >= 4 && !COMMON.has(w) && q.some((z) => z === w || (z.length >= 5 && w.length >= 5 && (z.startsWith(w) || w.startsWith(z)))))) v = 1;
  }
  if (memo.size > 40000) memo.clear(); memo.set(id, v); return v;
}
export type M = { id: number; home: string; away: string; names?: Record<string, string> };
// Which of a match's sides two names are, when they are its sides: a club plays once a day in a competition, so one sure name is
// enough and the other one is then its opponent, however it's spelled. `score` says how sure it is.
export function pair(m: M, names: string[]): { names: Record<string, string>; score: number } | null {
  if (names.length !== 2) return null;
  const [a, b] = names, s = sim(a, m.home) + sim(b, m.away), t = sim(a, m.away) + sim(b, m.home); if (s === t || Math.max(s, t) < 2) return null;
  return { names: s > t ? { [a]: m.home, [b]: m.away } : { [a]: m.away, [b]: m.home }, score: Math.max(s, t) };
}
// the side a name in this match's own markets means
export const sideOf = (t: string, m: M) => { const n = m.names?.[t]; if (n) return n; const h = sim(t, m.home), a = sim(t, m.away); return h === a ? null : h > a ? m.home : m.away; };
const other = (t: string, m: M) => (t === m.home ? m.away : m.home);
export const pnorm = (s: string) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ø/gi, "o").replace(/ł/gi, "l").replace(/đ/gi, "d").toLowerCase().replace(/\b(jr|sr|ii|iii)\b\.?/g, "").replace(/[^a-z]/g, "");

// ---------- days ----------
const MON = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
export const etDay = (t: string | number) => new Date(t).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
// "26DEC18VANNE" -> "2026-12-18"
export const codeDay = (c: string) => { const m = /^(\d{2})([A-Z]{3})(\d{2})/.exec(c), i = m ? MON.indexOf(m[2]) : -1; return i < 0 ? null : `20${m![1]}-${String(i + 1).padStart(2, "0")}-${m![3]}`; };
const DAY = 864e5;
// Kalshi names a game by its two sides and the day it was first set for (US Eastern)
export function kalshiFor(m: M & { commence_time: string }, events: Map<string, any[]>, pre: string) {
  const day = Date.parse(etDay(m.commence_time) + "T00:00:00Z"); let best: { code: string; names: Record<string, string>; abbr: Record<string, string> } | null = null, top = 0;
  for (const [ev, mks] of events) {
    const code = ev.slice(pre.length + 5), d = codeDay(code); if (!d) continue;
    const g = Math.abs(Date.parse(d + "T00:00:00Z") - day) / DAY; if (g > 1) continue;
    const two = mks.filter((x) => !isTie(x.yes_sub_title)), f = pair(m, two.map((x) => clean(x.yes_sub_title))); if (!f) continue;
    const sc = f.score - g / 2; if (sc > top) { top = sc; best = { code, names: f.names, abbr: Object.fromEntries(two.map((x) => [String(x.ticker).split("-").pop()!, f.names[clean(x.yes_sub_title)]])) }; }
  }
  return best;
}

// ---------- picks ----------
export const MIN_ASK = 0.03, MAX_ASK = 0.97;
export type Gate = { line: number; three: number };
export const GATE: Gate = { line: 1.1, three: 1.14 }; // what every side of a market may cost together
const num = (v: any) => { const x = Number(v); return v != null && v !== "" && Number.isFinite(x) ? x : null; };
const ok = (a: number | null): a is number => a != null && a >= MIN_ASK && a <= MAX_ASK;
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
export type Row = { match_id: number; market_key: string; label: string; player: string | null; point: number | null; price: number; book: string; sel_key: string; active: boolean; updated_at: string; ext: string | null; side: string | null };
export const row = (id: number, key: string, label: string, player: string | null, point: number | null, price: number, book: string, ts: string, ext: string | null, side: string | null): Row =>
  ({ match_id: id, market_key: key, label, player, point, price: r4(price), book, sel_key: `${key}|${label}|${player ?? ""}|${point ?? ""}`, active: true, updated_at: ts, ext, side });

// One market on either exchange, in the same shape: what Yes and No cost now, and what Yes sells for
type Q = { ext: string; yes: number | null; no: number | null; bid: number };
type Two = Q & { a: string; b: string; player: string | null; pa: number | null; pb: number | null }; // both sides are picks
type One = Q & { label: string; player: string | null; point: number | null };                       // only Yes is a pick
// what's being built for one match from one exchange
class Board {
  two = new Map<string, Two[]>(); one = new Map<string, One[]>(); all = new Map<string, One[]>();
  put<T>(m: Map<string, T[]>, k: string, v: T) { (m.get(k) ?? m.set(k, []).get(k)!).push(v); }
  // A line (spread, total, team total): the one closest to even is the main line and the rest are the alternates
  line(k: string, v: Two) { this.put(this.two, k, v); }
  // Only Yes is offered, each at its own price (goalscorers, exact scores)
  single(k: string, v: One) { this.put(this.one, k, v); }
  // Exactly one of these comes true, so all of them have to be for sale at a fair total (win/draw/win)
  set(k: string, v: One) { this.put(this.all, k, v); }
}
const alt = (k: string) => (/^player_/.test(k) ? k + "_alternate" : "alternate_" + k);
const MIN_PLAYERS = 4;
export function rowsOf(b: Board, m: M, book: string, ts: string, gate = GATE): Row[] {
  const out: Row[] = [], add = (k: string, q: Q, side: "yes" | "no", label: string, player: string | null, point: number | null) => { const a = side === "yes" ? q.yes : q.no; if (ok(a)) out.push(row(m.id, k, label, player, point, 1 / a, book, ts, q.ext, side)); };
  for (const [key, list] of b.two) {
    const fair = (x: Two) => ok(x.yes) && ok(x.no) && x.yes + x.no <= gate.line, by = new Map<string, Two[]>();
    for (const x of list) (by.get(x.player ?? "") ?? by.set(x.player ?? "", []).get(x.player ?? "")!).push(x);
    if (/^team_/.test(key) && by.size !== 2) continue;
    const mains = [...by.values()].map((l) => l.filter(fair).sort((x, y) => Math.abs(x.yes! - 0.5) - Math.abs(y.yes! - 0.5))[0]);
    // no line is priced well enough (for a team market, on both teams): nothing is offered
    if (/^team_/.test(key) ? mains.some((x) => !x) : !mains[0]) continue;
    for (const [i, l] of [...by.values()].entries()) {
      const main = mains[i]; if (!main) continue;
      const both = (k: string, x: Two) => { add(k, x, "yes", x.a, x.player, x.pa); add(k, x, "no", x.b, x.player, x.pb); };
      both(key, main);
      const more = l.filter((x) => fair(x) || (x.bid > 0 && x.yes != null && x.yes - x.bid <= 0.06)); if (more.length > 1) for (const x of more) both(alt(key), x);
    }
  }
  for (const [key, list] of b.all) {
    const want = key.startsWith("to_advance") ? 2 : 3, sum = list.reduce((a, x) => a + (x.yes ?? 9), 0);
    if (list.length !== want || new Set(list.map((x) => x.label)).size !== want || !list.every((x) => ok(x.yes)) || sum > (want === 2 ? gate.line : gate.three)) continue;
    for (const x of list) add(key, x, "yes", x.label, x.player, x.point);
  }
  for (const [key, list] of b.one) {
    // someone has to be buying near the asking price, or the asking price means nothing
    const good = list.filter((x) => ok(x.yes) && x.bid > 0 && x.yes - x.bid <= Math.max(0.03, Math.min(0.08, x.bid * 0.6)));
    if (/^player_/.test(key) && new Set(good.map((x) => x.player)).size < MIN_PLAYERS) continue;
    for (const x of good) add(key, x, "yes", x.label, x.player, x.point);
  }
  return [...new Map(out.map((r) => [r.sel_key, r])).values()];
}

// ---------- Kalshi ----------
// what each series is, after the league's prefix (KXEPL...)
export const SERIES = ["GAME", "SPREAD", "TOTAL", "BTTS", "TEAMTOTAL", "1H", "1HSPREAD", "1HTOTAL", "1HBTTS", "1HSCORE", "2H", "2HSPREAD", "2HTOTAL", "2HBTTS", "SCORE", "FTTS", "GOAL", "FIRSTGOAL", "ADVANCE", "CORNERS", "TCORNERS", "AST", "SOA", "SOT"];
const clean = (s: any) => String(s ?? "").replace(/^\s*(reg(ulation)? time|1st half|2nd half)\s*:\s*/i, "").replace(/ (wins|advances|to advance|over|under)\b.*$/i, "").trim();
export const isTie = (s: any) => /^(reg(ulation)? time\s*:\s*)?(tie|draw)\b/i.test(String(s ?? ""));
const kq = (mk: any): Q => { const y = num(mk.yes_ask_dollars), b = num(mk.yes_bid_dollars) ?? 0; return { ext: mk.ticker, yes: y, no: num(mk.no_ask_dollars) ?? (b > 0 ? 1 - b : null), bid: b }; };
const per = (s: string) => (s.startsWith("1H") ? "_h1" : s.startsWith("2H") ? "_h2" : "");
export const scoreLabel = (m: M, h: number, a: number) => `${m.home}:${h}|${m.away}:${a}`;
export function kalshiBoard(m: M, get: (series: string) => any[]) {
  const b = new Board();
  for (const s of SERIES) for (const mk of get(s)) {
    if (mk.status !== "active") continue;
    const q = kq(mk), sub = String(mk.yes_sub_title ?? ""), p = per(s), kind = p ? s.slice(2) : s, pt = num(mk.floor_strike), one = { player: null, point: null };
    if (kind === "GAME" || kind === "" || kind === "FTTS") {
      const t = isTie(sub) ? "Draw" : /^no goal/i.test(sub) ? "No goal" : sideOf(clean(sub), m);
      if (t) b.set(kind === "FTTS" ? "first_team_to_score" : "h2h_3_way" + p, { ...q, ...one, label: t });
    } else if (kind === "ADVANCE") { const t = sideOf(clean(sub), m); if (t) b.set("to_advance", { ...q, ...one, label: t }); }
    else if (kind === "SPREAD") { const t = sideOf(clean(sub), m); if (t && pt != null) b.line("spreads" + p, { ...q, a: t, b: other(t, m), player: null, pa: -pt, pb: pt }); }
    else if (kind === "TOTAL" || kind === "CORNERS") { if (pt != null) b.line((kind === "TOTAL" ? "totals" : "total_corners") + p, { ...q, a: "Over", b: "Under", player: null, pa: pt, pb: pt }); }
    else if (kind === "TEAMTOTAL" || kind === "TCORNERS") { const t = sideOf(clean(sub), m); if (t && pt != null) b.line((kind === "TEAMTOTAL" ? "team_totals" : "team_corners") + p, { ...q, a: "Over", b: "Under", player: t, pa: pt, pb: pt }); }
    else if (kind === "BTTS") b.line("btts" + p, { ...q, a: "Yes", b: "No", player: null, pa: null, pb: null });
    else if (kind === "SCORE") {
      const x = /(\d+)\s*-\s*(\d+)\s*\??$/.exec(sub); if (!x) continue;
      const [w, l] = [Number(x[1]), Number(x[2])], t = w === l ? null : sideOf(clean(sub), m); if (w !== l && !t) continue;
      b.single("correct_score" + p, { ...q, ...one, label: t === m.away ? scoreLabel(m, l, w) : scoreLabel(m, w, l) });
    } else if (kind === "GOAL") {
      const who = sub.split(":")[0].trim(); if (!who || pt == null) continue;
      b.single(pt < 1 ? "player_goal_scorer_anytime" : "player_goals_alternate", { ...q, label: pt < 1 ? "Yes" : "Over", player: who, point: pt < 1 ? null : pt });
    } else if (kind === "AST" || kind === "SOT") {
      const who = sub.split(":")[0].trim(); if (who && pt != null) b.single(kind === "AST" ? "player_assists_alternate" : "player_shots_on_target_alternate", { ...q, label: "Over", player: who, point: pt });
    } else if (kind === "SOA") { const who = sub.split(":")[0].trim(); if (who) b.single("player_goals_assists_alternate", { ...q, label: "Over", player: who, point: 0.5 }); // a goal or an assist
    } else if (kind === "FIRSTGOAL") { const who = sub.split(":")[0].trim(); if (who && !/^no goal/i.test(who)) b.single("player_first_goal_scorer", { ...q, label: "Yes", player: who, point: null }); }
  }
  return b;
}

// ---------- Polymarket ----------
const list = (v: any): any[] => { try { return Array.isArray(v) ? v : JSON.parse(v ?? "[]"); } catch { return []; } };
const PM_LINE: Record<string, string> = { totals: "totals", first_half_totals: "totals_h1", second_half_totals: "totals_h2", total_corners: "total_corners", soccer_first_half_total_corners: "total_corners_h1",
  soccer_team_totals: "team_totals", soccer_first_half_team_totals: "team_totals_h1", soccer_team_total_corners: "team_corners", spreads: "spreads", first_half_spreads: "spreads_h1", both_teams_to_score: "btts", both_teams_to_score_first_half: "btts_h1" };
const PM_SET: Record<string, string> = { moneyline: "h2h_3_way", soccer_halftime_result: "h2h_3_way_h1", soccer_first_to_score: "first_team_to_score" };
export function polyBoard(m: M, events: any[]) {
  const b = new Board();
  for (const e of events) for (const mk of e.markets ?? []) {
    if (mk.closed || mk.active === false || mk.acceptingOrders === false) continue;
    const t = String(mk.sportsMarketType ?? ""), o = list(mk.outcomes).map(String), title = String(mk.groupItemTitle ?? ""), pt = num(mk.line), bid = num(mk.bestBid) ?? 0;
    const q: Q = { ext: `pm:${mk.id}`, yes: num(mk.bestAsk), no: bid > 0 ? r4(1 - bid) : null, bid };
    if (t in PM_LINE) {
      const k = PM_LINE[t];
      if (k.startsWith("btts")) { if (o[0] === "Yes") b.line(k, { ...q, a: "Yes", b: "No", player: null, pa: null, pb: null }); }
      else if (pt == null) continue;
      else if (k.startsWith("spreads")) { const s = sideOf(o[0], m); if (s && sideOf(o[1], m) === other(s, m)) b.line(k, { ...q, a: s, b: other(s, m), player: null, pa: pt, pb: -pt }); }
      else if (o[0] === "Over") {
        const who = k.startsWith("team_") ? sideOf(title.replace(/ (1st Half |2nd Half )?(Corners: )?O\/U.*$/i, ""), m) : null;
        if (!k.startsWith("team_") || who) b.line(k, { ...q, a: "Over", b: "Under", player: who, pa: pt, pb: pt });
      }
    } else if (t in PM_SET && o[0] === "Yes") {
      const l = /^draw\b/i.test(title) ? "Draw" : /^neither/i.test(title) ? "No goal" : sideOf(title, m); if (l) b.set(PM_SET[t], { ...q, label: l, player: null, point: null });
    } else if (t === "soccer_exact_score" && o[0] === "Yes") {
      const x = /^(.+?) (\d+) - (\d+) (.+?)\??$/.exec(title), h = x && sideOf(x[1], m); if (!x || !h || sideOf(x[4], m) !== other(h, m)) continue;
      const [n1, n2] = [Number(x[2]), Number(x[3])]; b.single("correct_score", { ...q, player: null, point: null, label: h === m.home ? scoreLabel(m, n1, n2) : scoreLabel(m, n2, n1) });
    } else if (t === "soccer_anytime_goalscorer" && o[0] === "Yes") b.single("player_goal_scorer_anytime", { ...q, label: "Yes", player: title.replace(/^Goalscorer:\s*/i, "").trim(), point: null });
    else if ((t === "soccer_player_goals" || t === "soccer_player_goals_plus_assists") && o[0] === "Yes" && pt != null) {
      if (t === "soccer_player_goals" && pt < 1) continue;
      b.single(t === "soccer_player_goals" ? "player_goals_alternate" : "player_goals_assists_alternate", { ...q, label: "Over", player: title.split(":")[0].trim(), point: pt });
    } else if (t === "soccer_team_to_advance") { const s = sideOf(o[0], m); if (s && sideOf(o[1], m) === other(s, m)) { b.set("to_advance", { ...q, label: s, player: null, point: null }); b.set("to_advance", { ...q, ext: q.ext + ":no", yes: q.no, no: null, label: other(s, m), player: null, point: null }); } }
  }
  return b;
}
// "pm:123:no" is a pick on the second name of a two-name market
export const pmId = (ext: string) => ext.split(":")[1];
// what this pick costs right now, as decimal odds (null when it isn't for sale at a sensible price)
export function polyPrice(mk: any, ext: string, side: string): number | null {
  if (!mk || mk.closed || mk.acceptingOrders === false) return null;
  const bid = num(mk.bestBid) ?? 0, a = side === "no" || ext.endsWith(":no") ? (bid > 0 ? r4(1 - bid) : null) : num(mk.bestAsk); return ok(a) ? 1 / a : null;
}
export function polyResult(mk: any, ext: string, side: string): "won" | "lost" | "void" | null {
  if (!mk?.closed) return null;
  const p = list(mk.outcomePrices).map(Number); if (p.length !== 2 || p.some((x) => !Number.isFinite(x))) return null;
  const no = side === "no" || ext.endsWith(":no"), v = no ? p[1] : p[0];
  return v > 0.99 ? "won" : v < 0.01 ? "lost" : "void";
}
export function kalshiResult(mk: any, side: string): "won" | "lost" | "void" | null {
  if (!mk || !["settled", "finalized"].includes(mk.status)) return null;
  const r = String(mk.result ?? ""); return r === "yes" || r === "no" ? (r === side ? "won" : "lost") : "void";
}

// ---------- sportsbooks (the odds feed) ----------
export const BOOKS = ["draftkings", "fanduel", "betmgm", "betrivers", "williamhill_us", "fanatics", "espnbet", "hardrockbet", "bovada", "betonlineag"];
// always asked for: what neither exchange lists. The others only when neither has them.
export const BOOK_ONLY = ["draw_no_bet", "double_chance", "player_shots_on_target", "player_shots", "player_assists", "player_to_receive_card"];
export const BOOK_FILL = ["h2h_3_way", "totals", "btts", "player_goal_scorer_anytime"];
export const feedKey = (k: string) => (k === "h2h_3_way" ? "h2h" : k);
export function bookRows(m: M, ev: any, want: string[], ts: string, now = Date.now(), maxAge = 6 * 3600e3): Row[] {
  const out: Row[] = [], rank = (k: string) => { const i = BOOKS.indexOf(k); return i < 0 ? 99 : i; };
  const books = [...(ev?.bookmakers ?? [])].sort((x: any, y: any) => rank(x.key) - rank(y.key));
  for (const key of want) {
    const got = new Map<string, Row>(), pl = key.startsWith("player_");
    for (const b of books) {
      const mk = (b.markets ?? []).find((x: any) => x.key === feedKey(key)); if (!mk) continue;
      if (!(now - Date.parse(mk.last_update ?? b.last_update ?? "") <= maxAge)) continue;
      const os = (mk.outcomes ?? []).filter((o: any) => Number(o.price) > 1 && 1 / Number(o.price) <= MAX_ASK && 1 / Number(o.price) >= MIN_ASK), r: Row[] = [];
      const add = (label: string, player: string | null, point: number | null, o: any) => r.push(row(m.id, key, label, player, point, Number(o.price), b.title ?? b.key, ts, null, null));
      for (const o of os) {
        const n = String(o.name ?? "").trim(), who = String(o.description ?? "").trim();
        if (pl) {
          if (/^(over|under)$/i.test(n) && who && num(o.point) != null) add(n, who, num(o.point), o);
          else if (/^(yes|no)$/i.test(n) && who) { if (/^yes$/i.test(n)) add("Yes", who, null, o); }
        } else if (key === "totals") { if (num(o.point) != null && Number(o.point) % 1 === 0.5) add(n, null, num(o.point), o); }
        else if (key === "btts") { if (/^(yes|no)$/i.test(n)) add(n, null, null, o); }
        else if (key === "double_chance") { const l = chance(n, m); if (l) add(l, null, null, o); }
        else { const t = /^(draw|tie)$/i.test(n) ? "Draw" : sideOf(n, m); if (t) add(t, null, null, o); }
      }
      if (!pl) { if (r.length === (key === "h2h_3_way" || key === "double_chance" ? 3 : 2)) { for (const x of r) got.set(x.sel_key, x); break; } continue; }
      // a player's market comes from the first book that has that player
      const have = new Set([...got.values()].map((x) => pnorm(x.player!)));
      for (const x of r) if (!have.has(pnorm(x.player!))) got.set(x.sel_key, x);
    }
    out.push(...got.values());
  }
  return out;
}
export function chance(n: string, m: M) {
  const p = n.split(/\s+or\s+|\s*\/\s*/i).map((x) => (/^(draw|tie)$/i.test(x.trim()) ? "Draw" : sideOf(x, m))); if (p.length !== 2 || p.some((x) => !x) || p[0] === p[1]) return null;
  return p.includes("Draw") ? `${p.find((x) => x !== "Draw")} or Draw` : `${m.home} or ${m.away}`;
}

// ---------- ESPN ----------
export type Ev = { id: string; date: string; home: string; away: string; hs: number; as: number; state: string; name: string; done: boolean; off: boolean; note: string; t: { h: Team; a: Team } };
export type Team = { s: string; a: string; c: string };
const teamOf = (t: any): Team => ({ s: t.shortDisplayName ?? t.displayName, a: t.abbreviation ?? "", c: t.color ?? "" });
// a fixture whose sides aren't known yet ("Group C Winner", "TBD Away")
export const unset = (s: string) => /\b(TBD|winner|runner|loser|place|group [a-l]\b)/i.test(s);
export function espnEvents(d: any): Ev[] {
  return (d?.events ?? []).map((e: any) => {
    const c = e.competitions?.[0], h = c?.competitors?.find((x: any) => x.homeAway === "home"), a = c?.competitors?.find((x: any) => x.homeAway === "away"), s = e.status?.type ?? c?.status?.type ?? {}; if (!h || !a) return null;
    return { id: String(e.id), date: e.date, home: h.team.displayName, away: a.team.displayName, hs: Number(h.score), as: Number(a.score), state: s.state ?? "pre", name: s.name ?? "", done: s.state === "post" && s.completed === true,
      off: /POSTPON|CANCEL|ABANDON|FORFEIT/i.test(s.name ?? ""), note: String(e.season?.slug ?? ""), t: { h: teamOf(h.team), a: teamOf(a.team) } };
  }).filter(Boolean) as Ev[];
}
export type Box = { reg: { h: number; a: number }; h1: { h: number; a: number }; extra: boolean; players: Map<string, Record<string, number>>; pens: { h: number; a: number } | null };
// the score after 90 minutes, and every player's numbers, from ESPN's match summary
export function boxOf(sum: any): Box | null {
  const cs = sum?.header?.competitions?.[0]?.competitors ?? [], h = cs.find((x: any) => x.homeAway === "home"), a = cs.find((x: any) => x.homeAway === "away");
  const l = (x: any) => (x?.linescores ?? []).map((v: any) => Number(v.displayValue ?? v.value)); const [p, q] = [l(h), l(a)];
  if (p.length < 2 || q.length < 2 || [...p, ...q].some((x) => !Number.isFinite(x))) return null;
  const players = new Map<string, Record<string, number>>();
  for (const t of sum.rosters ?? []) for (const r of t.roster ?? []) {
    const s: Record<string, number> = Object.fromEntries((r.stats ?? []).map((x: any) => [x.name, Number(x.value)]));
    s.played = r.starter || r.subbedIn === true || r.subbedIn?.didSub || (s.subIns ?? 0) > 0 ? 1 : 0; players.set(pnorm(r.athlete?.displayName), s);
  }
  const sh = Number(h.shootoutScore), sa = Number(a.shootoutScore), pens = h.shootoutScore != null && a.shootoutScore != null && Number.isFinite(sh + sa) ? { h: sh, a: sa } : null;
  return { reg: { h: p[0] + p[1], a: q[0] + q[1] }, h1: { h: p[0], a: q[0] }, extra: p.length > 2, players, pens };
}
const PLAYER: Record<string, (s: Record<string, number>) => number> = { player_shots_on_target: (s) => s.shotsOnTarget ?? 0, player_shots: (s) => s.totalShots ?? 0, player_assists: (s) => s.goalAssists ?? 0,
  player_goal_scorer_anytime: (s) => s.totalGoals ?? 0, player_to_receive_card: (s) => (s.yellowCards ?? 0) + (s.redCards ?? 0) };
// Sportsbook picks settle on ESPN's box score: match bets on 90 minutes plus stoppage time. A player who doesn't play is refunded,
// and so are player bets on a match that goes to extra time (books count those minutes differently).
export function bookResult(o: { market_key: string; label: string; player: string | null; point: number | null }, m: M, box: Box): "won" | "lost" | "void" | null {
  const { h, a } = box.reg, d = h - a, w = d > 0 ? m.home : d < 0 ? m.away : "Draw", yes = (x: boolean) => (x ? "won" : "lost") as "won" | "lost", ou = (v: number) => v === Number(o.point) ? "void" as const : yes((v > Number(o.point)) === (o.label === "Over"));
  if (o.market_key === "h2h_3_way") return yes(o.label === w);
  if (o.market_key === "draw_no_bet") return w === "Draw" ? "void" : yes(o.label === w);
  if (o.market_key === "double_chance") return yes(w === "Draw" ? / or Draw$/.test(o.label) : o.label === `${w} or Draw` || !/ or Draw$/.test(o.label));
  if (o.market_key === "totals") return ou(h + a);
  if (o.market_key === "btts") return yes((h > 0 && a > 0) === (o.label === "Yes"));
  const f = PLAYER[o.market_key]; if (!f || !o.player) return "void";
  if (box.extra) return "void";
  if (!box.players.size) return null;
  const s = findPlayer(box, o.player); if (!s || !s.played) return "void";
  const v = f(s); return o.point == null ? yes((v > 0) === (o.label === "Yes")) : ou(v);
}
export function findPlayer(box: Box, who: string) {
  const k = pnorm(who); if (box.players.has(k)) return box.players.get(k)!;
  // one name inside the other ("Vinicius" / "Vinicius Junior"), only when a single player fits
  const c = [...box.players.keys()].filter((x) => k.length > 4 && x.length > 4 && (x.startsWith(k) || k.startsWith(x) || x.endsWith(k) || k.endsWith(x)));
  return c.length === 1 ? box.players.get(c[0])! : null;
}
