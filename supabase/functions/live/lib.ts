// The parts of live that need no database or network: Kalshi prices, sportsbook prop prices and grading them from the box score.
// Moved out of index.ts unchanged so they can be tested (lib.test.ts).
// A side is only offered between 3¢ and 97¢: past that the odds are too lopsided to be worth showing.
export const MIN_ASK = 0.03, MAX_ASK = 0.97;

export const num = (v: any) => (v == null || v === "" ? null : Number(v));
// what each side of a market costs to buy (ask) and sells for (bid), in dollars
export function sides(mk: any) {
  const yb = num(mk.yes_bid_dollars) ?? 0, ya = num(mk.yes_ask_dollars), nb = num(mk.no_bid_dollars) ?? (ya != null ? 1 - ya : 0), na = num(mk.no_ask_dollars) ?? (1 - yb);
  return { yes: { ask: ya, bid: yb }, no: { ask: na, bid: nb } };
}

export const r4 = (x: number) => Math.round(x * 10000) / 10000;

export const okAsk = (a: number | null) => a != null && a >= MIN_ASK && a <= MAX_ASK;

// What a pick is worth in a cash out when it can't be bought in a normal market during its game: nearly decided (outside 3c-97c)
// or thinly traded (over 10c between buying and selling), it is worth what somebody is bidding for it right now. A market that
// has closed with a result is decided. Null: the ordinary price stands.
export function cashSide(mk: any, side: string, px: { ask: number | null; bid: number }) {
  if (mk.result === "yes" || mk.result === "no") return { price: null, reason: mk.result === side ? "won" : "lost" };
  if (mk.status !== "active" || (okAsk(px.ask) && px.ask! - px.bid <= 0.1)) return null;
  return px.bid > 0 && px.bid < 1 ? { price: r4(1 / px.bid), reason: null } : { price: null, reason: "no_line" };
}

export const OBOOKS = ["draftkings", "fanduel", "betmgm", "williamhill_us", "espnbet", "fanatics", "betrivers", "hardrockbet", "bovada", "betonlineag"];
export const OMAX_AGE = 2 * 60e3;
// odds feed market -> [title in the app, ESPN box score stats it settles on]
export const OSTAT: Record<string, [string, string[]]> = {
  player_points: ["Points", ["points"]], player_rebounds: ["Rebounds", ["rebounds"]], player_assists: ["Assists", ["assists"]],
  player_threes: ["Threes", ["threePointFieldGoalsMade"]],
  player_pass_yds: ["Passing yards", ["passing.passingYards"]], player_rush_yds: ["Rushing yards", ["rushing.rushingYards"]],
  player_reception_yds: ["Receiving yards", ["receiving.receivingYards"]], player_receptions: ["Receptions", ["receiving.receptions"]],
  // a touchdown the player scores himself (thrown ones don't count), including returns
  player_anytime_td: ["Touchdowns", ["rushing.rushingTouchdowns", "receiving.receivingTouchdowns", "kickReturns.kickReturnTouchdowns",
    "puntReturns.puntReturnTouchdowns", "interceptions.interceptionTouchdowns"]],
};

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
      const k = pnorm(name); raw.set(k, name);
      // did not play: no line, so his bets are refunded. His name stays, so findPlayer can't take a teammate for him
      if (a.didNotPlay || !(a.stats ?? []).length) continue;
      const p = stats.get(k) ?? {}; stats.set(k, p);
      (grp.keys ?? []).forEach((key: string, i: number) => {
        const vs = String(a.stats?.[i] ?? "0").split(/(?<=\d)[/-]/); // "7-14" is two numbers, "-8" is one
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
  return hits.length === 1 ? box.stats.get(hits[0][0]) ?? null : null;
}
// Over wins above the line, loses below it, and is refunded on it; a player who didn't play is refunded
export function oddsResult(o: { ext: string; side: string; point: number }, p: Record<string, number> | null) {
  if (!p) return "void";
  const v = OSTAT[o.ext.split(":")[1]][1].reduce((a, k) => a + (p[k] ?? 0), 0), pt = Number(o.point);
  if (v === pt) return "void";
  return (v > pt) === (o.side === "yes") ? "won" : "lost";
}
