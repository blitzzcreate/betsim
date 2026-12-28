// BetSim UFC: every fight on ESPN's UFC schedule in the next five weeks. Every price is a real one; nothing is made up.
//  - action "sync" (cron, every 5 minutes): the cards from ESPN (new fights, moved ones, ones called off), then what each fight's
//    markets cost on Kalshi, and on Polymarket for whatever Kalshi doesn't list on that fight. Then results.
//  - action "feed" (cron, every 30 minutes): the sportsbooks (Odds API, 2 credits for every fight at once) for a winner or a total
//    rounds line neither exchange has, more often as the card gets near (feedGap), within app_config props_budget_ufc a day.
//  - action "refresh" {outcome_ids}: reads these picks' prices again, for a cash out (Kalshi's are the live function's).
// ESPN gives the fights in one part of a card (early prelims, prelims, main card) one start time, so betting before the fight closes
// when that part starts; from then on the live function takes in-game bets at Kalshi's prices (matches.kalshi links the two).
// A pick settles where its price came from: Kalshi's or Polymarket's own result, or ESPN's for a sportsbook pick.
// A fight called off, or with a new opponent, comes off the board; its bets are refunded as soon as the exchange says so, and at the
// latest a day after it should have started. The new pairing is a new fight.
import { createClient } from "npm:@supabase/supabase-js@2";
import { BOOKS, polyPrice } from "../soccer/lib.ts";
import * as L from "./lib.ts";

const K = "https://api.elections.kalshi.com/trade-api/v2", PM = "https://gamma-api.polymarket.com", OA = "https://api.the-odds-api.com/v4", ES = "https://site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard";
const KEY = "ufc", MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR, AHEAD = 35 * DAY;
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms)), iso = (t: number) => new Date(t).toISOString(), msg = (e: unknown) => String((e as Error)?.message ?? e).replace(/apiKey=[^&\s]+/g, "apiKey=…");
const must = ({ error }: any, what: string) => { if (error) throw new Error(`${what}: ${error.message}`); };
const chunks = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const COLS = "id,home,away,commence_time,status,external_id,kalshi,info,odds_home,odds_away";
const TIER: Record<string, number> = { Kalshi: 0, Polymarket: 1 }, tier = (b: string) => TIER[b] ?? 2;
const begun = (m: any, now: number) => Date.parse(m.commence_time) <= now;

async function get(url: string, what: string): Promise<any> {
  for (let i = 0; ; i++) {
    const r = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "BetSim/1.0 (play-money simulator)" } });
    if (r.ok) return await r.json();
    await r.body?.cancel(); if (r.status === 404) return null;
    if (i >= 4 || (r.status !== 429 && r.status < 500)) throw new Error(`${what} ${r.status}`);
    await sleep(Math.max(500 * 2 ** i, Math.min(5000, 1000 * Number(r.headers.get("x-ratelimit-reset") ?? 0))) + Math.random() * 300);
  }
}
async function openMarkets(series: string) {
  const out: any[] = []; let cur = "";
  for (let i = 0; i < 5; i++) {
    const d = await get(`${K}/markets?series_ticker=${series}&status=open&limit=1000${cur ? `&cursor=${cur}` : ""}`, "kalshi");
    out.push(...(d?.markets ?? [])); cur = d?.cursor ?? ""; if (!cur) break;
  }
  return out;
}
const claim = async (key: string, secs: number) => (await db.rpc("cash_claim", { p_key: key, p_secs: secs })).data === true;
async function board() {
  const { data, error } = await db.from("matches").select(COLS).eq("sport_key", KEY).eq("source", "odds_api").eq("status", "open"); must({ error }, "read fights");
  return (data ?? []) as any[];
}
async function schedule(from: number, to: number) { const d = (t: number) => iso(t).slice(0, 10).replaceAll("-", ""); return L.cards(await get(`${ES}?dates=${d(from)}-${d(to)}&limit=100`, "espn")); }
async function picksOf(ids: number[]) {
  const out: any[] = [];
  for (const c of chunks(ids, 20)) for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("outcomes").select("id,match_id,market_key,sel_key,price,active,book,ext,side,result").in("match_id", c).neq("market_key", "live").order("id").range(from, from + 999);
    must({ error }, "read picks"); out.push(...(data ?? [])); if ((data ?? []).length < 1000) break;
  }
  return out;
}
// Only picks that changed are written (every write marks a pick as changed for the app). `level` is the source this call speaks for:
// its picks that are no longer for sale come off the board, and a market a better source lists replaces the others' version.
const base = (k: string) => k.replace(/^alternate_/, "");
async function store(ids: number[], rows: L.Row[], level: number) {
  if (!ids.length) return { written: 0, pulled: 0 };
  const old = await picksOf(ids), at = new Map(old.map((r) => [`${r.match_id}|${r.sel_key}`, r])), mk = (r: any) => `${r.match_id}|${base(r.market_key)}`;
  const better = new Set(old.filter((r) => r.active && tier(r.book) < level).map(mk)), now = rows.filter((r) => !better.has(mk(r)));
  const keep = new Set(now.map((r) => `${r.match_id}|${r.sel_key}`)), cover = new Set(now.map(mk));
  const write = now.filter((r) => { const o = at.get(`${r.match_id}|${r.sel_key}`); return !o || (o.result == null && (!o.active || o.book !== r.book || o.ext !== r.ext || Math.round(Number(o.price) * 1000) !== Math.round(r.price * 1000))); });
  for (const c of chunks(write, 400)) must(await db.from("outcomes").upsert(c, { onConflict: "match_id,sel_key" }), "write picks");
  const gone = old.filter((r) => r.active && !keep.has(`${r.match_id}|${r.sel_key}`) && (tier(r.book) === level || (tier(r.book) > level && cover.has(mk(r))))).map((r) => r.id);
  for (const c of chunks(gone, 300)) must(await db.from("outcomes").update({ active: false }).in("id", c), "pull picks");
  return { written: write.length, pulled: gone.length };
}
const r2 = (x: number) => Math.round(x * 100) / 100;
const winner = (rows: L.Row[], m: any) => { const o = (l: string) => rows.find((r) => r.market_key === "h2h" && r.label === l), h = o(m.home), a = o(m.away); return h && a ? { odds_home: r2(h.price), odds_away: r2(a.price), bookmaker: h.book } : null; };
// the row itself carries the winner's prices
async function lead(m: any, rows: L.Row[], ts: string) {
  const w = winner(rows, m); if (!w || (Number(m.odds_home) === w.odds_home && Number(m.odds_away) === w.odds_away)) return;
  must(await db.from("matches").update({ ...w, odds_updated_at: ts }).eq("id", m.id), "fight odds"); Object.assign(m, w);
}
// Fights on the schedule that aren't in the app yet. One is added once it has a real price on both fighters, never before.
async function add(all: any[], fresh: any[], price: (m: any) => L.Row[], ts: string) {
  let n = 0;
  for (const f of fresh) {
    if (f.id) continue; const w = winner(price(f), f); if (!w) continue;
    const { data, error } = await db.from("matches").upsert({ sport: "UFC", league: f.info.card, home: f.home, away: f.away, status: "open", source: "odds_api", external_id: f.external_id, sport_key: KEY, commence_time: f.commence_time, kalshi: f.kalshi, info: f.info, ...w, odds_updated_at: ts },
      { onConflict: "external_id", ignoreDuplicates: true }).select(COLS); must({ error }, "add fight");
    if (data?.length) { Object.assign(f, data[0]); all.push(f); n++; }
  }
  return n;
}

// Our fights against ESPN's cards: a new time, card or place on the card; or gone from them. Returns the fights we don't have yet.
async function cards(all: any[], bouts: L.Bout[], now: number) {
  const seen = new Set<string>(); let moved = 0, off = 0;
  for (const m of all) {
    const b = L.boutFor(m, bouts); if (b) seen.add(b.id);
    if (begun(m, now) && (b ? b.state !== "pre" : !bouts.some((x) => x.ev === m.info?.ev))) continue; // under way or over: the results below
    if (!b) {
      if (!m.info?.gone) { m.info = { ...m.info, gone: iso(now) }; must(await db.from("matches").update({ info: m.info }).eq("id", m.id), "called off"); off++; }
      must(await db.from("outcomes").update({ active: false }).eq("match_id", m.id).eq("active", true), "pull a fight"); continue;
    }
    const { gone: _g, ...was } = m.info ?? {}, info = { ...was, ...L.infoOf(b, L.flipped(m, b)) }, at = b.at;
    if (L.same(info, m.info) && Date.parse(m.commence_time) === Date.parse(at)) continue;
    must(await db.from("matches").update({ info, league: b.card, commence_time: at }).eq("id", m.id), "move a fight"); Object.assign(m, { info, commence_time: at }); moved++;
  }
  const fresh = bouts.filter((b) => !seen.has(b.id) && b.state === "pre" && !b.off && Date.parse(b.at) > now && Date.parse(b.at) < now + AHEAD).map((b) => ({ id: 0, home: b.h.n, away: b.a.n, commence_time: b.at, external_id: L.extId(b), kalshi: null as string | null, info: L.infoOf(b) }));
  return { fresh, moved, off };
}
// Prices that couldn't be read for 20 minutes come off the board rather than go stale
async function stale(source: string, ids: number[], err: string) {
  const { data } = await db.from("sync_state").select("last_ok_at").eq("key", `${KEY}:${source}`).maybeSingle();
  await db.from("sync_state").upsert({ key: `${KEY}:${source}`, last_error: err });
  if (Date.now() - Date.parse(data?.last_ok_at ?? 0) > 20 * MIN) for (const c of chunks(ids, 100)) await db.from("outcomes").update({ active: false }).in("match_id", c).eq("book", source).neq("market_key", "live").eq("active", true);
  return err;
}
const fine = (source: string, ts: string) => db.from("sync_state").upsert({ key: `${KEY}:${source}`, last_ok_at: ts, last_error: null });

async function sync() {
  const now = Date.now(), ts = iso(now), all = await board(), out: Record<string, unknown> = {}, on = all.filter((m) => begun(m, now));
  // 1. betting before the fight closes at the start
  for (const c of chunks(on.map((m) => m.id), 100)) must(await db.from("outcomes").update({ active: false }).in("match_id", c).neq("market_key", "live").eq("active", true), "close");
  // 2. the cards. Without ESPN's list nothing is added, moved or called off this time
  let bouts: L.Bout[] = [], fresh: any[] = [];
  try {
    bouts = await schedule(Math.min(now, ...on.map((m) => Date.parse(m.commence_time))) - DAY, now + AHEAD);
    // (an empty schedule is a feed in trouble, not every card called off)
    if (bouts.length) { const c = await cards(all, bouts, now); fresh = c.fresh; Object.assign(out, { bouts: bouts.length, moved: c.moved, off: c.off }); }
  } catch (e) { out.espn = msg(e); }
  const next = () => all.filter((m) => !begun(m, now) && !m.info?.gone), ids = () => next().map((m) => m.id);
  // 3. Kalshi. The other series are read only when it has a fight of ours
  let failed = "";
  try {
    const evs = new Map<string, any[]>(), put = (l: any[]) => { for (const x of l) (evs.get(x.event_ticker) ?? evs.set(x.event_ticker, []).get(x.event_ticker)!).push(x); };
    put(await openMarkets(L.SERIES[0]));
    for (const m of [...next(), ...fresh]) { const c = L.kalshiFor(m, evs); if (c && c !== m.kalshi) { m.kalshi = c; if (m.id) must(await db.from("matches").update({ kalshi: c }).eq("id", m.id), "link"); } }
    if ([...next(), ...fresh].some((m) => m.kalshi)) for (const s of L.SERIES.slice(1)) { await sleep(120); put(await openMarkets(s)); }
    const picks = (m: any) => (m.kalshi ? L.rowsOf(L.kalshiPicks(m, L.SERIES.flatMap((s) => evs.get(`${s}-${m.kalshi}`) ?? [])), m, "Kalshi", ts) : []);
    out.added = await add(all, fresh, picks, ts); const rows: L.Row[] = [];
    for (const m of next()) { const r = picks(m); rows.push(...r); await lead(m, r, ts); }
    out.kalshi = { fights: next().filter((m) => m.kalshi && evs.has(`${L.SERIES[0]}-${m.kalshi}`)).length, ...(await store(ids(), rows, 0)) }; await fine("Kalshi", ts);
  } catch (e) { failed = out.kalshi = await stale("Kalshi", ids(), msg(e)); }
  // 4. Polymarket, for the markets Kalshi doesn't have on a fight
  try {
    const evs = (await get(`${PM}/events?series_id=${L.PM_SERIES}&closed=false&limit=100`, "polymarket")) ?? [], picks = (m: any) => { const e = L.polyFor(m, evs); return e ? L.rowsOf(L.polyPicks(m, e), m, "Polymarket", ts) : []; };
    out.added = Number(out.added ?? 0) + await add(all, fresh, picks, ts); const rows: L.Row[] = [], have = new Set((await picksOf(ids())).filter((r) => r.active && r.book === "Kalshi" && r.market_key === "h2h").map((r) => r.match_id));
    for (const m of next()) { const r = picks(m); rows.push(...r); if (!have.has(m.id)) await lead(m, r, ts); }
    out.polymarket = { fights: evs.length, ...(await store(ids(), rows, 1)) }; await fine("Polymarket", ts);
  } catch (e) { out.polymarket = await stale("Polymarket", ids(), msg(e)); }
  // 5. results
  Object.assign(out, await grade(all.filter((m) => begun(m, now) || m.info?.gone), bouts, ts));
  await db.from("sync_state").upsert({ key: KEY, last_run_at: ts, last_error: failed || null, ...(failed ? {} : { last_ok_at: ts }) });
  return { ok: !failed, matches: all.length, ...out };
}

async function grade(list: any[], bouts: L.Bout[], ts: string) {
  if (!list.length) return { on: 0, graded: 0, settled: 0 };
  const now = Date.now(), ids = list.map((m) => m.id), open = new Map<number, any>(); let graded = 0, settled = 0;
  // picks someone bet on, still without a result (live bets are graded by the live function)
  for (const tbl of ["bets", "parlay_legs"]) {
    const { data, error } = await db.from(tbl).select("outcome_id, outcomes!inner(id,match_id,market_key,label,point,book,ext,side,result)").in("match_id", ids).in("status", ["pending", "cashed"]).is("outcomes.result", null).limit(3000); must({ error }, `read ${tbl}`);
    for (const b of data ?? []) open.set((b as any).outcomes.id, (b as any).outcomes);
  }
  const mine = (m: any) => [...open.values()].filter((o) => o.match_id === m.id), got = new Map<string, any>();
  const k = [...new Set([...open.values()].filter((o) => o.book === "Kalshi" && o.market_key !== "live" && o.ext).map((o) => o.ext))] as string[];
  for (const c of chunks(k, 50)) for (const mk of (await get(`${K}/markets?tickers=${c.map(encodeURIComponent).join(",")}&limit=100`, "kalshi"))?.markets ?? []) got.set(mk.ticker, mk);
  for (const m of list) {
    const b = L.boutFor(m, bouts), age = now - Date.parse(m.commence_time), gone = !!m.info?.gone && !b, late = age > 7 * DAY, off = gone && age > DAY;
    // ESPN marks a fight over before it names the winner, so "no winner" is only believed half a day after the card began
    const over = !!b?.done && (!!b.win || age > 12 * HOUR), flip = !!b && L.flipped(m, b), results: { id: number; result: string }[] = [], all = mine(m);
    for (const o of all) {
      if (o.market_key === "live") continue;
      let r = o.book === "Kalshi" ? L.kalshiResult(got.get(o.ext), o.side) : null;
      if (o.book === "Polymarket" && (over || gone || late)) { const id = L.pmId(o.ext); if (!got.has("pm" + id)) got.set("pm" + id, await get(`${PM}/markets/${id}`, "polymarket").catch(() => null)); r = L.polyResult(got.get("pm" + id), o.side); }
      if (tier(o.book) === 2 && over) r = L.bookResult(o, m, b!, flip);
      // called off and a day past its time, or nothing settled it for a week: the stake goes back
      if (!r && (off || late)) r = "void";
      if (r) results.push({ id: o.id, result: r });
    }
    if (results.length) {
      must(await db.rpc("set_outcome_results", { p_results: results }), "results");
      const { data, error } = await db.rpc("apply_outcome_results", { p_match: m.id }); must({ error }, "pay"); graded += Number(data ?? 0);
    }
    const info = b ? { ...m.info, state: b.state, per: b.per, clk: b.clk } : { ...m.info };
    if (results.length < all.length || !(over || off || late)) { if (!L.same(info, m.info)) must(await db.from("matches").update({ info }).eq("id", m.id), "round"); continue; }
    const res = !over ? null : !b!.win ? "draw" : (b!.win === "home") !== flip ? "home" : "away"; // "draw": no winner, a draw or a no contest
    must(await db.from("matches").update({ status: over ? "settled" : "void", result: res, settled_at: ts, info: { ...info, state: "post", how: b?.how ?? null, note: over ? L.resultNote(b!) : "Called off" } }).eq("id", m.id), "finish"); settled++;
  }
  return { on: list.length, graded, settled };
}

// ---------- the sportsbooks, for what neither exchange lists ----------
async function odds(markets: string) {
  const key = Deno.env.get("ODDS_API_KEY"); if (!key) throw new Error("odds feed not configured");
  const r = await fetch(`${OA}/sports/${L.FEED}/odds?${new URLSearchParams({ apiKey: key, bookmakers: BOOKS.join(","), markets, oddsFormat: "decimal", dateFormat: "iso" })}`), cost = Number(r.headers.get("x-requests-last") ?? 0), left = r.headers.get("x-requests-remaining");
  if (cost) { await db.rpc("add_api_usage", { p_credits: cost }); await db.rpc("add_sport_props_usage", { p_sport: KEY, p_credits: cost }); }
  if (left) await db.from("sync_state").upsert({ key: "americanfootball_nfl", requests_remaining: left });
  if (!r.ok) { await r.body?.cancel(); if (r.status === 404 || r.status === 422) return { data: [], cost }; throw new Error(`odds ${r.status}`); }
  return { data: (await r.json()) as any[], cost };
}
// a daily cap on this sport's credits, and never into the monthly reserve
async function budget(est: number) {
  const { data: cfg } = await db.from("app_config").select("key,value").in("key", ["props_budget_ufc", "quota_reserve"]), conf = Object.fromEntries((cfg ?? []).map((r: any) => [r.key, Number(r.value)]));
  const { data: used } = await db.from("api_usage_sport").select("props").eq("day", L.etDay(Date.now())).eq("sport", KEY).maybeSingle(), { data: st } = await db.from("sync_state").select("requests_remaining").eq("key", "americanfootball_nfl").maybeSingle();
  return Number(used?.props ?? 0) + est <= (conf.props_budget_ufc ?? 60) && !(st?.requests_remaining && Number(st.requests_remaining) - est < (conf.quota_reserve ?? 1500));
}
// how long the books' prices may stand (hours), by hours to the start
export const feedGap = (h: number) => (h <= 24 ? 1 : h <= 72 ? 3 : 12);
const FED = ["h2h", "totals"];
async function feed() {
  const now = Date.now(), ts = iso(now), all = await board(), bouts = await schedule(now - DAY, now + AHEAD), { fresh } = bouts.length ? await cards(all, bouts, now) : { fresh: [] as any[] };
  const up = all.filter((m) => !begun(m, now) && !m.info?.gone), have = new Set((await picksOf(up.map((m) => m.id))).filter((r) => r.active && tier(r.book) < 2).map((r) => `${r.match_id}|${r.market_key}`));
  const lacks = [...fresh, ...up.filter((m) => FED.some((k) => !have.has(`${m.id}|${k}`)))]; if (!lacks.length) return { ok: true, asked: 0 };
  const near = Math.min(...lacks.map((m) => Date.parse(m.commence_time) - now)) / HOUR;
  if (!await budget(FED.length)) return { ok: true, asked: 0, skipped: "budget" };
  if (!await claim(`${KEY}:feed`, feedGap(near) * 3600 - 120)) return { ok: true, asked: 0, skipped: "fresh" };
  const d = await odds(FED.join(",")), picks = (m: any) => { const e = L.eventFor(m, d.data); return e ? L.bookRows(m, e, FED, BOOKS, ts) : []; };
  const added = await add(all, fresh, picks, ts), rows: L.Row[] = [], look = [...up, ...fresh.filter((f) => f.id)];
  for (const m of look) { const r = picks(m); rows.push(...r); if (!have.has(`${m.id}|h2h`)) await lead(m, r, ts); }
  return { ok: true, asked: lacks.length, listed: d.data.length, added, credits: d.cost, ...(await store(look.map((m) => m.id), rows, 2)) };
}

async function refresh(body: any) {
  const ids = (Array.isArray(body.outcome_ids) ? body.outcome_ids : []).map(Number).filter(Number.isFinite).slice(0, 50); if (!ids.length) return { ok: true, n: 0 };
  const { data, error } = await db.from("outcomes").select("id,match_id,market_key,sel_key,book,ext,side,result,updated_at,matches!inner(" + COLS + ",sport_key)").in("id", ids).eq("matches.sport_key", KEY).neq("book", "Kalshi").neq("market_key", "live"); must({ error }, "read picks");
  const outs = ((data ?? []) as any[]).filter((o) => o.result == null && Date.now() - Date.parse(o.updated_at) > 15e3), put = async (o: any, p: number | null) => must(await db.from("outcomes").update({ ...(p ? { price: Math.round(p * 1e4) / 1e4 } : {}), active: !!p, updated_at: iso(Date.now()) }).eq("id", o.id), "write price");
  const seen = new Map<string, any>(), books = outs.filter((o) => o.book !== "Polymarket");
  for (const o of outs) if (o.book === "Polymarket") { const id = L.pmId(o.ext); if (!seen.has(id)) seen.set(id, await get(`${PM}/markets/${id}`, "polymarket")); await put(o, polyPrice(seen.get(id), o.ext, o.side)); }
  if (!books.length) return { ok: true, n: outs.length };
  // sportsbook picks: only before the start (the books' prices during a fight come and go); one read answers for every fight
  const soon = books.filter((o) => !begun(o.matches, Date.now())); for (const o of books) if (!soon.includes(o)) await put(o, null);
  if (soon.length && await budget(FED.length) && await claim(`${KEY}:feed:cash`, 45)) { const d = await odds(FED.join(",")); for (const o of soon) { const e = L.eventFor(o.matches, d.data); await put(o, (e ? L.bookRows(o.matches, e, FED, BOOKS, iso(Date.now())) : []).find((r) => r.sel_key === o.sel_key)?.price ?? null); } }
  return { ok: true, n: outs.length };
}

Deno.serve(async (req) => {
  const body = await req.json().catch(() => ({}));
  try { return Response.json(body.action === "feed" ? await feed() : body.action === "refresh" ? await refresh(body) : await sync()); }
  catch (e) { await db.from("sync_state").upsert({ key: KEY, last_error: msg(e) }); return Response.json({ ok: false, error: msg(e) }, { status: 500 }); }
});
