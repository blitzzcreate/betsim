// BetSim golf: the parts with no database or network in them (tours, names, prices, leaderboards, results), so they can be tested alone.

// ---------- which markets each tour has ----------
// A tournament is one row on the board with many-runner markets (winner, top 10, ...). t: our market key, r: the round it is about.
export type Kind = { t: string; r?: number };
export type Tour = { id: string; name: string; es: string; win: string; more: [string, Kind][] };
const fin = (pre: string, ns: number[]): [string, Kind][] => ns.map((n) => [`${pre}TOP${n}`, { t: `golf_top${n}` }]);
// Left out on purpose, because Kalshi pays a tie for first there 1/N of a win and a bet here can only be won, lost or refunded:
// KX...R1LEAD/R2LEAD/R3LEAD, KX...3BALL and KXPGAWINNERWITHOUT. The round leaders come from Polymarket, which always names one leader.
export const TOURS: Tour[] = [
  { id: "pga", name: "PGA Tour", es: "pga", win: "KXPGATOUR", more: [...fin("KXPGA", [5, 10, 20, 40]), ["KXPGAMAKECUT", { t: "golf_cut" }], ["KXPGAH2H", { t: "golf_h2h" }],
    ...[1, 2, 3].flatMap((r) => [5, 10, 20].map((n): [string, Kind] => [`KXPGAR${r}TOP${n}`, { t: `golf_r${r}_top${n}`, r }])),
    ["KXPGAROUNDSCORE", { t: "golf_score" }], ["KXPGAEAGLE", { t: "golf_eagle" }], ["KXPGAPLAYOFF", { t: "golf_playoff" }], ["KXPGAHOLEINONE", { t: "golf_hio" }], ["KXPGAWINNINGSCORE", { t: "golf_winscore" }],
    ["KXPGASTROKEMARGIN", { t: "golf_margin" }], ["KXPGAWINNERREGION", { t: "golf_region" }], ["KXPGACUTLINE", { t: "golf_cutline" }], ["KXPGALOWSCORE", { t: "golf_lowscore" }],
    ["KXPGAUNDERPAR", { t: "golf_underpar" }], ["KXPGABOGEYFREE", { t: "golf_bogeyfree" }]] },
  { id: "dpwt", name: "DP World Tour", es: "eur", win: "KXDPWORLDTOUR", more: [...fin("KXDPWT", [5, 10, 20]), ["KXDPWORLDTOURMAKECUT", { t: "golf_cut" }], ["KXDPWTH2H", { t: "golf_h2h" }]] },
  { id: "liv", name: "LIV Golf", es: "liv", win: "KXLIVTOUR", more: [...fin("KXLIV", [5, 10]), ["KXLIVH2H", { t: "golf_h2h" }]] },
  { id: "lpga", name: "LPGA Tour", es: "lpga", win: "KXLPGATOUR", more: [] },
  { id: "kft", name: "Korn Ferry Tour", es: "ntw", win: "KXKFTOUR", more: [] },
  { id: "champ", name: "Champions Tour", es: "champions-tour", win: "KXCHAMPTOUR", more: [] },
];
export const TGL = "KXTGLMATCH";
export const tourOf = (id: string) => TOURS.find((t) => t.id === id) ?? null;
// [title in the app, what a winning pick says]; the app shows the same titles (js/golf.js)
export const TITLE: Record<string, string> = {
  golf_winner: "Winner", golf_top5: "Top 5 finish", golf_top10: "Top 10 finish", golf_top20: "Top 20 finish", golf_top40: "Top 40 finish", golf_cut: "Make the cut", golf_h2h: "Matchups",
  golf_eagle: "To make an eagle", golf_playoff: "Playoff", golf_hio: "Hole-in-one", golf_albatross: "Albatross", golf_winscore: "Winning score", golf_margin: "Winning margin", golf_region: "Where the winner is from",
  golf_cutline: "Cut line", golf_lowscore: "Lowest round", golf_underpar: "Golfers under par", golf_bogeyfree: "Bogey-free rounds",
};
export function titleOf(key: string) {
  const r = /^golf_r(\d)_(lead|top(\d+))$/.exec(key); if (r) return r[2] === "lead" ? `Leader after round ${r[1]}` : `Top ${r[3]} after round ${r[1]}`;
  const p = /^golf_(h2h|score|eagle)_r(\d)$/.exec(key); if (p) return p[1] === "h2h" ? `Round ${p[2]} matchups` : p[1] === "score" ? `Round ${p[2]} score` : `Eagle in round ${p[2]}`;
  return TITLE[key] ?? key;
}
const ORDER = Object.keys(TITLE);
export const orderOf = (key: string) => { const i = ORDER.indexOf(key.replace(/_r\d$/, "")); return i >= 0 ? i : 7; };
// every series on the board, for telling a golf market by its ticker
const SERIES = new Map<string, { tour: Tour | null; k: Kind }>([[TGL, { tour: null, k: { t: "h2h" } }], ...TOURS.flatMap((tour) => [[tour.win, { tour, k: { t: "golf_winner" } }], ...tour.more.map(([s, k]) => [s, { tour, k }])] as [string, { tour: Tour; k: Kind }][])]);
export const isGolf = (ticker: unknown) => SERIES.has(String(ticker ?? "").split("-")[0]);
// "KXPGAH2H-HEWC26R3SSCHXSCH" -> tournament HEWC26, round 3
export function eventOf(event: string) {
  const [s, c = ""] = event.split("-"), m = /^([A-Z0-9]*?[A-Z]\d{2})(?!\d)(.*)$/.exec(c), x = SERIES.get(s); if (!m || !x) return null;
  const r = /^R([1-4])/.exec(m[2]); return { series: s, code: m[1], round: r ? Number(r[1]) : null, tour: x.tour, kind: x.k };
}

// ---------- names ----------
export const norm = (s: string) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ø/gi, "o").replace(/æ/gi, "ae").replace(/ß/g, "ss").replace(/ł/gi, "l").toLowerCase().replace(/&/g, " and ").replace(/['’.]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const SHORT: Record<string, string> = { zachary: "zach", matthew: "matt", cameron: "cam", christopher: "chris", thomas: "tom", samuel: "sam", daniel: "dan", benjamin: "ben", nicholas: "nick", nicolas: "nico", alexander: "alex", michael: "mike", william: "will", robert: "bob", joseph: "joe", joshua: "josh", patrick: "pat", jonathan: "jon", maximilian: "max", kristoffer: "kris", frederick: "fred" };
const parts = (s: string) => norm(s).replace(/\b(jr|sr|ii|iii|iv)\b/g, "").trim().split(" ").filter(Boolean);
// the one name in `list` that is this golfer: the same letters, else the same last name with a matching first name or initial. Null when
// two fit (two Kims with the same initial), so nobody is shown another player's score.
export function sameGolfer(name: string, list: string[]): string | null {
  const flat = (s: string) => parts(s).join(""), a = parts(name); if (!a.length) return null;
  const same = list.filter((x) => flat(x) === a.join("")); if (same.length) return same.length === 1 ? same[0] : null;
  const f = (p: string[]) => p.slice(0, -1).join(""), like = (x: string, y: string) => x === y || SHORT[x] === y || SHORT[y] === x || (SHORT[x] ?? x) === (SHORT[y] ?? y) || (x.length > 2 && y.length > 2 && (x.startsWith(y) || y.startsWith(x))) || ((x.length === 1 || y.length === 1) && x[0] === y[0]);
  const hit = list.filter((x) => { const b = parts(x); return b.length > 1 && a.length > 1 && b[b.length - 1] === a[a.length - 1] && (like(f(a), f(b)) || like(a[0], b[0])); });
  return hit.length === 1 ? hit[0] : null;
}
// the words that tell one tournament from another
const DULL = new Set("the a an of at in by and presented pres driven powered hosted golf tournament championship championships open classic invitational challenge tour winner individual stroke play pga dp world liv lpga korn ferry cup international masters us".split(" "));
const words = (s: string) => norm(s.replace(/\b(presented|pres\.?|driven|powered|hosted) (by|with)\b.*$/i, "")).split(" ").filter((w) => w && !/^(19|20)\d\d$/.test(w));
export function sameEvent(a: string, b: string): number {
  const x = words(a), y = words(b); if (!x.length || !y.length) return 0;
  const plain = (w: string[]) => w.filter((k) => !["the", "tournament", "golf", "championship"].includes(k)).join(" "); if (plain(x) === plain(y)) return 3;
  const kx = x.filter((w) => !DULL.has(w)), ky = y.filter((w) => !DULL.has(w)); if (!kx.length || !ky.length) return 0; // "The Open" and "U.S. Open" share only a dull word
  const both = kx.filter((w) => ky.includes(w)).length; return both ? 1 + both / Math.max(kx.length, ky.length) : 0;
}
export type Cal = { id: string; name: string; start: string; end: string };
// ESPN's event for a tournament: the same tour, ending within three days of the exchange's date, and a name that says so
export function linkEvent(names: string[], end: string | null, cal: Cal[]): Cal | null {
  const near = cal.filter((c) => !end || Math.abs(Date.parse(c.end) - Date.parse(end)) <= 3.5 * 864e5);
  const s = near.map((c) => ({ c, v: Math.max(...names.map((n) => sameEvent(n, c.name))) })).filter((x) => x.v > 0).sort((x, y) => y.v - x.v);
  return s.length && (s.length === 1 || s[0].v > s[1].v) ? s[0].c : null;
}
const club = (t: string) => norm(t).replace(/\b(golf club|gc|golf|the)\b/g, "").replace(/\s+/g, " ").trim();
export const sameClub = (a: string, b: string) => club(a) !== "" && club(a) === club(b);

// ---------- prices ----------
const num = (v: any) => { const x = Number(v); return v != null && v !== "" && Number.isFinite(x) ? x : null; };
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
export const MIN_ASK = 0.03, MAX_ASK = 0.97, MAX_GAP = 0.10, GATE = 1.10;
// Who wins has 60 to 156 runners and even the favourite is often only a 5 cent share, so that one market goes down to 1 cent (odds of 100),
// as the season futures do. Everything else keeps the app's 3 to 97 cents.
export const MIN_WIN = 0.01;
// Is this side fit to offer? Someone sells it in range and someone buys it nearby: within 10 cents, and for a cheap share within about a third
// of its price, because 8 cents asked with 1 cent bid is not a real price.
export function fair(key: string, ask: number | null, bid: number | null): boolean {
  if (ask == null || bid == null || !(bid > 0) || ask < (key === "golf_winner" ? MIN_WIN : MIN_ASK) || ask > MAX_ASK) return false;
  return ask - bid <= Math.min(MAX_GAP, Math.max(0.005, ask * 0.35)) + 1e-9;
}
// the same test by ticker, for the live function's own re-reads (null: not a golf market)
export function fairTicker(ticker: string, ask: number | null, bid: number | null): boolean | null {
  const x = SERIES.get(String(ticker).split("-")[0]); return x ? fair(x.k.t, ask, bid) : null;
}
// one side of a market as we show it, before any price
export type Pick = { key: string; label: string; player: string | null; point: number | null; ask: number | null; bid: number; ext: string; side: "yes" | "no"; grp?: string };
export type Row = { match_id: number; market_key: string; label: string; player: string | null; point: number | null; price: number; book: string; sel_key: string; active: boolean; updated_at: string; ext: string; side: string };
const both = (mk: any) => { const yb = num(mk.yes_bid_dollars) ?? 0, ya = num(mk.yes_ask_dollars), nb = num(mk.no_bid_dollars) ?? (ya != null ? r4(1 - ya) : 0), na = num(mk.no_ask_dollars) ?? r4(1 - yb); return { yes: { ask: ya, bid: yb }, no: { ask: na, bid: nb } }; };
const round = (n: number | null) => (n ? ` in round ${n}` : "");
const signed = (s: string) => s.replace(/-(\d)/g, "−$1");
// what the two sides of a Kalshi market say (one side when the other has no plain meaning)
function say(kind: Kind, r: number | null, mk: any): { key: string; yes: [string, string | null, number | null] | null; no?: [string, string | null, number | null]; grp?: string } | null {
  const sub = String(mk.yes_sub_title ?? "").trim(), rn = r ?? kind.r ?? null, t = kind.t; let m: RegExpExecArray | null;
  const top = /^golf_(?:r\d_)?top(\d+)$/.exec(t); if (top) return { key: t, yes: [`top ${top[1]}${kind.r ? ` after round ${kind.r}` : ""}`, sub, null] };
  switch (t) {
    case "golf_winner": return { key: t, yes: ["to win", sub, null] };
    case "golf_cut": return { key: t, yes: ["to make the cut", sub, null], no: ["to miss the cut", sub, null] };
    case "golf_eagle": return rn ? { key: `${t}_r${rn}`, yes: [`to make an eagle in round ${rn}`, sub, null] } : null;
    case "golf_h2h": m = /^(.+?) beats (.+?) in the (?:full tournament|\d\w\w round)$/i.exec(sub); return m && !/ and /.test(m[2]) ? { key: rn ? `${t}_r${rn}` : t, yes: [`${m[1]} to beat ${m[2]}${round(rn)}`, null, null], grp: mk.event_ticker } : null;
    case "golf_score": m = /^R(\d): (.+?) under ([\d.]+)/i.exec(sub); return m ? { key: `${t}_r${m[1]}`, yes: ["Under", m[2], Number(m[3])], no: ["Over", m[2], Number(m[3])], grp: m[2] } : null;
    case "golf_playoff": return { key: t, yes: ["A playoff", null, null], no: ["No playoff", null, null] };
    case "golf_hio": { const n = num(mk.floor_strike) ?? 1; return { key: t, yes: [n > 1 ? `${n} or more holes-in-one` : "A hole-in-one", null, null], ...(n > 1 ? {} : { no: ["No hole-in-one", null, null] }) } as any; }
    case "golf_winscore": case "golf_cutline": m = /: (.+)$/.exec(sub); return m ? { key: t, yes: [`${t === "golf_cutline" ? "Cut at" : "Winning score"} ${signed(m[1])}`, null, null] } : null;
    case "golf_margin": return /stroke/.test(sub) ? { key: t, yes: [/^Exactly 0/.test(sub) ? "Level after 72 holes" : `Leader ahead by ${sub.replace(/^Exactly /, "").toLowerCase()}`, null, null] } : null;
    case "golf_region": return { key: t, yes: [`Winner from ${/^(United|Rest)/.test(sub) ? "the " + sub.replace("Rest of World", "rest of the world") : sub}`, null, null] };
    case "golf_lowscore": m = /^Under ([\d.]+)$/.exec(sub); return m ? { key: t, yes: [`Lowest round under ${m[1]}`, null, null], no: [`Lowest round over ${m[1]}`, null, null] } : null;
    case "golf_underpar": return { key: t, yes: [`${sub} under par`, null, null] };
    case "golf_bogeyfree": return { key: t, yes: [sub.toLowerCase(), null, null] };
  }
  return null;
}
// every side of these Kalshi markets, priced or not (closed markets are left out)
export function kalshiPicks(mks: any[]): Pick[] {
  const out: Pick[] = [];
  for (const mk of mks) {
    if (mk.status !== "active") continue; const e = eventOf(String(mk.event_ticker ?? mk.ticker)); if (!e?.tour) continue;
    const s = say(e.kind, e.round, mk); if (!s) continue; const px = both(mk);
    for (const side of ["yes", "no"] as const) { const v = s[side]; if (v) out.push({ key: s.key, label: v[0], player: v[1], point: v[2], ask: px[side].ask, bid: px[side].bid, ext: mk.ticker, side, ...(s.grp ? { grp: s.grp } : {}) }); }
  }
  return out;
}
export const rowOf = (id: number, p: Pick, book: string, ts: string): Row => ({ match_id: id, market_key: p.key, label: p.label, player: p.player, point: p.point, price: r4(1 / p.ask!), book,
  // Polymarket's version of a pick is a pick of its own: a bet always settles on the market its price came from
  sel_key: `${book === "Kalshi" ? "" : "pm:"}${p.key}|${p.label}|${p.player ?? ""}|${p.point ?? ""}`, active: true, updated_at: ts, ext: p.ext, side: p.side });
// Before the start: the sides fit to offer. A matchup needs both golfers for sale at 1.10 together at most. A golfer's round score is listed at
// several lines: the one closest to even is used, and the line already on the board (was) stays until another is 4 cents closer.
export function board(id: number, picks: Pick[], book: string, ts: string, was: Set<string> = new Set()): Row[] {
  const ok = picks.filter((p) => fair(p.key, p.ask, p.bid)), out: Pick[] = [], pairs = new Map<string, Pick[]>();
  for (const p of ok) if (/^golf_(h2h|score)/.test(p.key)) { const k = `${p.key}|${p.grp}`; (pairs.get(k) ?? pairs.set(k, []).get(k)!).push(p); } else out.push(p);
  for (const [k, l] of pairs) {
    if (k.startsWith("golf_h2h")) { if (l.length === 2 && l[0].ask! + l[1].ask! <= GATE) out.push(...l); continue; }
    const lines = [...new Set(l.map((p) => p.point))].map((pt) => l.filter((p) => p.point === pt)).filter((x) => x.length === 2 && x[0].ask! + x[1].ask! <= GATE), off = (x: Pick[]) => Math.abs(x[0].ask! - 0.5);
    lines.sort((x, y) => off(x) - off(y)); if (!lines.length) continue;
    const now = lines.find((x) => was.has(rowOf(id, x[0], book, ts).sel_key)); out.push(...(now && off(now) - off(lines[0]) < 0.04 ? now : lines[0]));
  }
  const rows = out.map((p) => rowOf(id, p, book, ts)), seen = new Map<string, number>(); for (const r of rows) seen.set(r.sel_key, (seen.get(r.sel_key) ?? 0) + 1);
  return rows.filter((r) => seen.get(r.sel_key) === 1); // two golfers under one name: neither, since nobody could tell which is which
}
// Kalshi first; Polymarket for a market Kalshi hasn't got going. A field needs a few golfers on sale to count, and a market already showing
// Kalshi's prices keeps them with fewer, so it doesn't flip between the two.
export function choose(kal: Row[], poly: Row[], was: Map<string, string> = new Map()): Row[] {
  const keys = new Set([...kal, ...poly].map((r) => r.market_key)), out: Row[] = [];
  for (const k of keys) { const a = kal.filter((r) => r.market_key === k), b = poly.filter((r) => r.market_key === k), field = !!(a[0] ?? b[0]).player, min = !field ? 1 : was.get(k) === "Kalshi" ? 2 : 5; out.push(...(a.length >= min || a.length >= b.length ? a : b)); }
  return out;
}
// In-game picks (market_key 'live') from Kalshi, same rules as before the start
export function liveRows(id: number, picks: Pick[], ts: string) {
  return picks.filter((p) => p.ask != null && p.ask > 0 && p.ask < 1).map((p) => ({ match_id: id, market_key: "live", sel_key: `live:${p.ext}:${p.side}`, label: p.label, player: p.player, point: p.point, price: r4(1 / p.ask!), bid: p.bid, book: "kalshi",
    active: fair(p.key, p.ask, p.bid), updated_at: ts, ext: p.ext, side: p.side, grp: `Game|${p.key === "h2h" ? "Winner" : titleOf(p.key)}`, ord: orderOf(p.key) * 1000 }));
}
// A TGL match (the indoor team league): two teams, no draw (an overtime shootout decides it)
export function tglPicks(home: string, away: string, mks: any[]): Pick[] {
  const at = (t: string) => mks.find((m) => m.status === "active" && sameClub(m.yes_sub_title, t)), h = at(home), a = at(away); if (!h || !a || h === a) return [];
  return [[home, h], [away, a]].map(([t, m]: any) => { const p = both(m).yes; return { key: "h2h", label: t, player: null, point: null, ask: p.ask, bid: p.bid, ext: m.ticker, side: "yes" as const }; });
}
export const tglRows = (id: number, picks: Pick[], ts: string, gate = GATE): Row[] => picks.length === 2 && picks.every((p) => fair("h2h", p.ask, p.bid)) && picks[0].ask! + picks[1].ask! <= gate ? picks.map((p) => rowOf(id, p, "Kalshi", ts)) : [];

// ---------- Polymarket ----------
const PM_TOUR: [RegExp, string][] = [[/^PGA Tour: /i, "pga"], [/^DP World Tour: /i, "dpwt"], [/^LIV Golf: /i, "liv"], [/^LPGA: /i, "lpga"], [/^Korn Ferry Tour: /i, "kft"], [/^(PGA Tour )?Champions( Tour)?: /i, "champ"]];
const PM_KIND: [RegExp, string][] = [[/ (?:Individual )?Winner$/i, "golf_winner"], [/ (?:Individual )?Top ?(\d+)$/i, "golf_top"], [/ (?:Individual )?(First|Second|Third) Round Leader$/i, "lead"], [/ To Make the Cut$/i, "golf_cut"], [/ Hole[- ]in[- ]One\??$/i, "golf_hio"], [/ Albatross\??$/i, "golf_albatross"]];
// "PGA Tour: The RSM Classic First Round Leader" -> pga, The RSM Classic, golf_r1_lead
export function polyEvent(title: string): { tour: string; name: string; key: string } | null {
  const t = PM_TOUR.find(([re]) => re.test(title)); if (!t) return null; const rest = title.replace(t[0], "");
  for (const [re, k] of PM_KIND) { const m = re.exec(rest); if (!m) continue; const name = rest.slice(0, m.index).trim();
    const key = k === "golf_top" ? `golf_top${m[1]}` : k === "lead" ? `golf_r${["first", "second", "third"].indexOf(m[1].toLowerCase()) + 1}_lead` : k;
    return key === k || /^golf_(top(5|10|20|40)|r\d_lead)$/.test(key) ? { tour: t[1], name, key } : null; }
  return null;
}
export function polyPicks(key: string, mks: any[]): Pick[] {
  const out: Pick[] = [];
  for (const mk of mks ?? []) {
    if (mk.active !== true || mk.closed === true || mk.acceptingOrders === false) continue;
    const who = String(mk.groupItemTitle ?? "").trim(), field = !/^golf_(hio|albatross)$/.test(key); if (field && (!who || /^(other|player [a-z]{1,2}|any other.*)$/i.test(who))) continue;
    const ask = num(mk.bestAsk), bid = num(mk.bestBid) ?? 0, add = (side: "yes" | "no", label: string) => out.push({ key, label, player: field ? who : null, point: null, ask: side === "yes" ? ask : bid > 0 ? r4(1 - bid) : null, bid: side === "yes" ? bid : ask ? r4(1 - ask) : 0, ext: `pm:${mk.id}`, side });
    const n = /^golf_top(\d+)$/.exec(key)?.[1], r = /^golf_r(\d)_lead$/.exec(key)?.[1];
    if (key === "golf_winner") add("yes", "to win"); else if (n) add("yes", `top ${n}`); else if (r) add("yes", `to lead after round ${r}`);
    else if (key === "golf_cut") { add("yes", "to make the cut"); add("no", "to miss the cut"); } else if (key === "golf_hio") { add("yes", "A hole-in-one"); add("no", "No hole-in-one"); } else if (key === "golf_albatross") add("yes", "An albatross");
  }
  return out;
}
export const pmId = (ext: string) => String(ext).split(":")[1];
export const polyQuote = (mk: any, side: string) => { if (!mk || mk.closed || mk.active === false) return { ask: null, bid: 0 }; const a = num(mk.bestAsk), b = num(mk.bestBid) ?? 0; return side === "no" ? { ask: b > 0 ? r4(1 - b) : null, bid: a ? r4(1 - a) : 0 } : { ask: a, bid: b }; };

// ---------- results ----------
export type Res = "won" | "lost" | "void" | null;
// Kalshi's own result. A market that ends in neither yes nor no (a golfer who never tees off, a tied matchup) settles at a price: refunded.
export function kalshiResult(mk: any, side: string): Res {
  if (!mk || !["settled", "finalized"].includes(mk.status)) return null;
  const r = String(mk.result ?? ""); return r === "yes" || r === "no" ? (r === side ? "won" : "lost") : "void";
}
// Polymarket's: only an exact 1/0 once the market is closed (a result still being argued over has no exact price); an even split refunds
export function polyResult(mk: any, side: string): Res {
  if (!mk || mk.closed !== true || (mk.umaResolutionStatus && mk.umaResolutionStatus !== "resolved")) return null;
  let p: number[] = []; try { p = (typeof mk.outcomePrices === "string" ? JSON.parse(mk.outcomePrices) : mk.outcomePrices ?? []).map(Number); } catch { return null; }
  if (p.length !== 2) return null; if (p[0] === 0.5 && p[1] === 0.5) return "void";
  return (p[0] === 1 && p[1] === 0) || (p[0] === 0 && p[1] === 1) ? ((p[0] === 1) === (side !== "no") ? "won" : "lost") : null;
}

// ---------- ESPN ----------
export const calendar = (d: any): Cal[] => (d?.events ?? []).map((e: any) => ({ id: String(e.id), name: String(e.name ?? ""), start: e.date, end: e.endDate ?? e.date })).filter((c: Cal) => c.id && c.start);
// one line of a leaderboard: name, place ("T4"), to par ("-6"), holes played this round ("12", "F", or ""), this round to par, out ("CUT", "WD", "DQ"), next tee time
export type Line = [name: string, pos: string, par: string, thru: string, today: string, out: string, tee: string | null];
export type Lead = { state: "pre" | "in" | "post"; off: boolean; round: number; rounds: number; detail: string; tee: string | null; end: string; course: string; place: string; major: boolean; cut: string | null; winner: string | null; rows: Line[] };
export function leaderboard(d: any): Lead | null {
  const e = d?.events?.[0], c = Array.isArray(e?.competitions?.[0]) ? e.competitions[0][0] : e?.competitions?.[0]; if (!e || !c) return null;
  const st = e.status?.type ?? {}, cs = c.status ?? {}, T = e.tournament ?? {}, rounds = Number(T.numberOfRounds) || 4, state = st.state === "in" || st.state === "post" ? st.state : "pre", rn = Math.min(rounds, Number(cs.period) || 0);
  const host = (e.courses ?? []).find((x: any) => x.host) ?? e.courses?.[0], ad = host?.address ?? {}, tees: string[] = [];
  const rows = [...(c.competitors ?? [])].filter((x: any) => x.athlete?.displayName || x.team?.displayName || x.roster).sort((x: any, y: any) => (x.sortOrder ?? 999) - (y.sortOrder ?? 999)).map((x: any): Line => {
    const s = x.status ?? {}, L = x.linescores ?? [], out = /^(CUT|WD|DQ|MDF|DNS)$/i.test(String(s.displayValue ?? "")) ? String(s.displayValue).toUpperCase() : "", one = L.find((l: any) => Number(l.period) === 1); if (one?.teeTime) tees.push(new Date(one.teeTime).toISOString());
    const cur = L.find((l: any) => Number(l.period) === rn), begun = s.type?.state !== "pre", pos = String(s.position?.displayName ?? "");
    return [String(x.athlete?.displayName ?? x.team?.displayName ?? ""), out || pos === "-" ? "" : pos, String(x.score?.displayValue ?? ""), out || !begun ? "" : state === "post" || s.type?.completed ? "F" : String(s.displayThru ?? s.thru ?? ""), out || !begun ? "" : String(cur?.displayValue ?? ""), out, begun || out ? null : s.teeTime ?? null];
  });
  const cut = Number(T.cutCount) > 0 && T.cutScore != null ? (Number(T.cutScore) === 0 ? "E" : Number(T.cutScore) > 0 ? `+${T.cutScore}` : String(T.cutScore)) : null;
  return { state, off: /CANCEL|POSTPONED/.test(String(st.name ?? "")), round: rn, rounds, detail: state === "in" ? (/playoff/i.test(cs.type?.detail ?? "") || Number(cs.period) > rounds ? "Playoff" : `Round ${rn || 1}${/complete|suspend|delay/i.test(cs.type?.detail ?? "") ? ` · ${/suspend/i.test(cs.type.detail) ? "suspended" : /delay/i.test(cs.type.detail) ? "delayed" : "finished"}` : ""}`) : "",
    tee: tees.sort()[0] ?? null, end: e.endDate ?? e.date, course: String(host?.name ?? "").replace(/ \((.*) Course\)$/, " ($1)"), place: [ad.city, ad.country && ad.country !== "USA" ? ad.country : ad.state].filter(Boolean).join(", "), major: T.major === true, cut,
    winner: state === "post" ? (e.winner?.displayName ?? (() => { const f = rows.filter((r) => r[1] === "1"); return f.length === 1 ? f[0][0] : null; })()) : null, rows };
}
// When betting before the start closes: the first tee time once ESPN has it; until then half a day before the date it gives, because that date
// is midnight in New York and a round in Sydney or Tokyo starts the evening before.
export const startsAt = (l: Lead | null, cal: Cal) => l?.tee ?? new Date(Date.parse(cal.start) - 12 * 3600e3).toISOString();

// ---------- the majors at the sportsbooks (the odds feed), only for one no exchange lists ----------
export const MAJORS = [
  { key: "golf_masters_tournament_winner", name: "masters", title: "The Masters winner", espn: "Masters Tournament", code: /-MAST\d\d$/ },
  { key: "golf_pga_championship_winner", name: "pgachamp", title: "PGA Championship winner", espn: "PGA Championship", code: /-PGC\d\d$/ },
  { key: "golf_us_open_winner", name: "usopen", title: "US Open winner", espn: "U.S. Open", code: /-USO\d\d$/ },
  { key: "golf_the_open_championship_winner", name: "theopen", title: "The Open winner", espn: "The Open", code: /-THOC\d\d$/ },
];
export const BOOKS = ["draftkings", "fanduel", "betmgm", "williamhill_us", "espnbet", "fanatics", "betrivers", "hardrockbet", "bovada", "betonlineag"];
// one book for the whole market: the first in BOOKS that quotes a real field and has looked at it in the last two days
export function outrights(evs: any[], now = Date.now()): { id: string; at: string; book: string; prices: [string, number][] } | null {
  const rank = (k: string) => { const i = BOOKS.indexOf(k); return i < 0 ? 99 : i; };
  for (const e of evs ?? []) for (const b of [...(e.bookmakers ?? [])].filter((b: any) => rank(b.key) < 99).sort((x: any, y: any) => rank(x.key) - rank(y.key))) {
    const mk = (b.markets ?? []).find((m: any) => m.key === "outrights"), at = Date.parse(mk?.last_update ?? b.last_update ?? ""); if (!mk || !(now - at < 48 * 3600e3)) continue;
    const p = new Map<string, number>(); for (const o of mk.outcomes ?? []) if (o.name && Number(o.price) > 1) p.set(String(o.name), Number(o.price));
    if (p.size >= 10) return { id: String(e.id), at: e.commence_time, book: String(b.title), prices: [...p] };
  }
  return null;
}
