// Tennis for the live function: in-game prices and the score of every match in progress, every 30 seconds.
// Kalshi first: the match's own markets, read by ticker (100 a call), and every few minutes every event of every match, because a new
// set gets a market of its own. Then Polymarket, for the markets Kalshi doesn't have on that match, at what its order book says right now.
import * as A from "./api.ts";
import * as L from "./lib.ts";
export { isTennis } from "./lib.ts";
export const isPoly = (ext: unknown) => typeof ext === "string" && ext.startsWith("pm:");
type Write = (m: any, rows: any[], ts: string) => Promise<number>;
const ON = 14 * 3600e3; // a match suspended for the night is picked up again while its start is this recent, or its score says it's on

export async function tennisLive(db: any, write: Write) {
  const now = Date.now(), { data, error } = await db.from("matches").select("id,home,away,commence_time,info").eq("source", "odds_api").eq("sport_key", "tennis").eq("status", "open")
    .lte("commence_time", new Date(now).toISOString()).gte("commence_time", new Date(now - 4 * 864e5).toISOString()); if (error) throw new Error(`tennis: ${error.message}`);
  const games = ((data ?? []) as any[]).filter((m) => now - Date.parse(m.commence_time) < ON || m.info?.sc?.st === "in"); if (!games.length) return { ok: true, live: 0 };
  // 1. the score
  const sc = await A.scoresOf(games.map((m) => m.info?.ml).filter(Boolean)), evs = new Map((await A.polyEvents(games.map((m) => m.info?.pm).filter(Boolean)).catch(() => [])).map((e: any) => [String(e.id), e]));
  const flip = (m: any, e: any) => { const o = (e?.markets ?? []).find((k: any) => k.sportsMarketType === "moneyline"), n = (() => { try { return JSON.parse(o?.outcomes ?? "[]"); } catch { return []; } })(); return n.length === 2 ? L.pair(m, n[0], n[1]) : null; };
  for (const m of games) {
    const e = evs.get(String(m.info?.pm)), f = flip(m, e), s = L.kalshiScore(sc.get(m.info?.ml), m.info?.hid) ?? (f ? L.polyScore(e, f === "swap") : null); if (!s || JSON.stringify(s) === JSON.stringify(m.info?.sc)) continue;
    m.info = { ...m.info, sc: s }; const { data: x } = await db.from("matches").select("info").eq("id", m.id).maybeSingle(); // the tennis function writes the rest of info
    await db.from("matches").update({ info: { ...(x?.info ?? m.info), sc: s } }).eq("id", m.id).eq("status", "open");
  }
  // 2. which markets each match has: the ones on the board before the start and those found since
  const on = games.filter((m) => m.info?.sc?.st !== "post"), known = new Map<number, Set<string>>(); let picks = 0, full = false;
  for (let from = 0; on.length; from += 1000) {
    const { data: o, error: e2 } = await db.from("outcomes").select("id,match_id,ext").in("match_id", on.map((m) => m.id)).in("book", ["Kalshi", "kalshi"]).like("ext", "KX%").is("result", null).order("id").range(from, from + 999); if (e2) throw new Error(`tennis picks: ${e2.message}`);
    for (const x of o ?? []) (known.get(x.match_id) ?? known.set(x.match_id, new Set()).get(x.match_id)!).add(x.ext); if ((o ?? []).length < 1000) break;
  }
  const mine = new Map<number, any[]>(), eventsOf = (m: any): string[] => (m.info?.ev?.length ? m.info.ev : m.info?.main ? [m.info.main] : []), all = on.flatMap(eventsOf);
  if (all.length && (await db.rpc("cash_claim", { p_key: "live:tennis", p_secs: 200 })).data === true) try {
    // a few matches: one call for each event; many: each series once, for all of them
    const by = new Map<string, any[]>(), few = all.length <= 12;
    for (const x of few ? all : new Set(all.map(L.seriesOf))) for (const mk of few ? await A.eventMarkets(x) : await A.seriesOpen(x)) (by.get(mk.event_ticker) ?? by.set(mk.event_ticker, []).get(mk.event_ticker)!).push(mk);
    for (const m of on) if (eventsOf(m).length) mine.set(m.id, eventsOf(m).flatMap((e) => by.get(e) ?? [])); full = true;
  } catch { mine.clear(); } // read by ticker below
  const rest = on.filter((m) => !mine.has(m.id));
  const by = await A.byTicker(rest.flatMap((m) => [...(known.get(m.id) ?? [])]));
  for (const m of rest) mine.set(m.id, [...(known.get(m.id) ?? [])].map((t) => by.get(t)).filter(Boolean));
  const px = await A.books(on.flatMap((m) => evs.get(String(m.info?.pm))?.markets ?? [])).catch(() => new Map());
  // 3. the picks. A market Kalshi has open on this match isn't repeated from Polymarket.
  for (const m of on) {
    const ts = new Date().toISOString(), k = L.liveRows(m, L.kalshiQuotes(m, mine.get(m.id) ?? []).filter((q) => q.open), "kalshi", ts), have = new Set(k.filter((r) => r.active).map((r) => r.grp)), e = evs.get(String(m.info?.pm));
    const p = e ? L.liveRows(m, L.polyQuotes(m, e.markets ?? [], px).filter((q) => q.open), "Polymarket", ts).filter((r) => !have.has(r.grp)) : [];
    picks += await write(m, [...k, ...p], ts);
    await db.from("outcomes").update({ active: false }).eq("match_id", m.id).eq("market_key", "live").eq("book", "Polymarket").eq("active", true).lt("updated_at", ts);
  }
  // over: nothing more to bet on, whatever the exchanges still list
  const done = games.filter((m) => m.info?.sc?.st === "post").map((m) => m.id); if (done.length) await db.from("outcomes").update({ active: false }).in("match_id", done).eq("market_key", "live").eq("active", true);
  return { ok: true, live: games.length, full, picks };
}

// Polymarket picks read again, before a live bet or a cash out
export async function refreshPoly(db: any, exts: string[]) {
  const ids = exts.map((e) => e.slice(3)), mks = await A.polyMarkets(ids), px = await A.books([...mks.values()]), ts = new Date().toISOString();
  for (const id of ids) {
    const mk = mks.get(id), b = px.get(id), open = !!mk && !mk.closed && mk.acceptingOrders !== false && !!b, v = L.twoPx(b?.bid ?? null, b?.ask ?? null);
    for (const side of ["yes", "no"] as const) {
      const p = v[side], { error } = await db.from("outcomes").update({ ...(open && p.ask ? { price: Math.round(1e4 / p.ask) / 1e4 } : {}), bid: open ? p.bid : 0, active: open && L.okPx(p), updated_at: ts }).eq("market_key", "live").eq("ext", `pm:${id}`).eq("side", side);
      if (error) throw new Error(`live refresh: ${error.message}`);
    }
  }
}
// Polymarket's results in the shape of Kalshi's, so the live function grades both the same way
export async function polyFinals(exts: string[]) {
  const out = new Map<string, any>();
  for (const [id, mk] of await A.polyMarkets(exts.map((e) => e.slice(3)))) { const r = L.polyResult(mk, "yes"); if (r) out.set(`pm:${id}`, { status: "finalized", result: r === "won" ? "yes" : r === "lost" ? "no" : "fair" }); }
  return out;
}
