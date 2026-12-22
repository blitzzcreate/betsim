// BetSim MLS. Every price is a real one; nothing is made up. ESPN's schedule says which matches there are, and then:
//  - action "sync" (cron, every 5 minutes): Kalshi's prices for every bet it lists on a match (result with the draw, spread,
//    total, team totals, both halves, both teams to score, exact score, scorers), closing betting at kickoff, and grading.
//  - action "extras" (cron, every 15 minutes): Polymarket's, for whatever Kalshi doesn't list on that match (corners, goals + assists...).
//  - action "feed" (cron, hourly): the sportsbooks' (Odds API, a few credits a match) for what neither lists: shots, assists,
//    cards, double chance, draw no bet. Nothing is asked for until a match is a day and a half away.
//  - action "refresh" {outcome_ids}: reads these picks' prices again, for a cash out (Kalshi's are the live function's).
// A pick settles where its price came from: Kalshi's or Polymarket's own result, or ESPN's box score for a sportsbook pick.
// In-game betting is the live function's job (matches.kalshi links the two).
import { createClient } from "npm:@supabase/supabase-js@2";
import * as L from "./lib.ts";

const K = "https://api.elections.kalshi.com/trade-api/v2", PM = "https://gamma-api.polymarket.com", OA = "https://api.the-odds-api.com/v4", ES = "https://site.api.espn.com/apis/site/v2/sports/soccer/usa.1";
const KEY = "soccer_usa_mls", PRE = "KXMLS", PM_SERIES = "10189", AHEAD = 10 * 864e5;
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms)), iso = (t: number) => new Date(t).toISOString();
const must = ({ error }: any, what: string) => { if (error) throw new Error(`${what}: ${error.message}`); };
const chunks = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const COLS = "id,home,away,commence_time,status,external_id,kalshi,info,odds_home,odds_draw,odds_away";

async function get(url: string, what: string): Promise<any> {
  for (let i = 0; ; i++) {
    const r = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "BetSim/1.0 (play-money simulator)" } });
    if (r.ok) return await r.json();
    await r.body?.cancel(); if (r.status === 404) return null;
    if (i >= 4 || (r.status !== 429 && r.status < 500)) throw new Error(`${what} ${r.status}`);
    await sleep(500 * 2 ** i + Math.random() * 300);
  }
}
async function openMarkets(series: string) {
  const out: any[] = []; let cur = "";
  for (let i = 0; i < 8; i++) {
    const d = await get(`${K}/markets?series_ticker=${series}&status=open&limit=1000${cur ? `&cursor=${cur}` : ""}`, "kalshi");
    out.push(...(d?.markets ?? [])); cur = d?.cursor ?? ""; if (!cur) break;
  }
  return out;
}
const byEvent = (mks: any[], m = new Map<string, any[]>()) => { for (const x of mks) (m.get(x.event_ticker) ?? m.set(x.event_ticker, []).get(x.event_ticker)!).push(x); return m; };
// the active and past picks of these matches (live ones aside), a page at a time
async function picksOf(ids: number[], active = false) {
  const out: any[] = [];
  for (const c of chunks(ids, 40)) for (let from = 0; ; from += 1000) {
    let q = db.from("outcomes").select("id,match_id,market_key,sel_key,player,price,active,book,ext,side,result").in("match_id", c).neq("market_key", "live").order("id").range(from, from + 999);
    if (active) q = q.eq("active", true);
    const { data, error } = await q; must({ error }, "read picks"); out.push(...(data ?? [])); if ((data ?? []).length < 1000) break;
  }
  return out;
}
// Only picks that changed are written (every write marks a pick as changed for the app). `mine`: the books this call speaks for;
// their picks that are no longer for sale come off the board. A market a better source now lists replaces the others' version.
const TIER: Record<string, number> = { Kalshi: 0, Polymarket: 1 }, tier = (b: string) => TIER[b] ?? 2;
async function store(ids: number[], rows: L.Row[], level: number, missed: string[] = []) {
  if (!ids.length) return { written: 0, pulled: 0 };
  const old = await picksOf(ids), at = new Map(old.map((r) => [`${r.match_id}|${r.sel_key}`, r]));
  const better = new Set(old.filter((r) => r.active && tier(r.book) < level).map((r) => `${r.match_id}|${r.market_key}`)), now = rows.filter((r) => !better.has(`${r.match_id}|${r.market_key}`));
  const keep = new Set(now.map((r) => `${r.match_id}|${r.sel_key}`)), cover = new Set(now.map((r) => `${r.match_id}|${r.market_key}`));
  const write = now.filter((r) => { const o = at.get(`${r.match_id}|${r.sel_key}`); return !o || (o.result == null && (!o.active || o.book !== r.book || o.ext !== r.ext || Math.round(Number(o.price) * 1000) !== Math.round(r.price * 1000))); });
  for (const c of chunks(write, 400)) must(await db.from("outcomes").upsert(c, { onConflict: "match_id,sel_key" }), "write picks");
  const gone = old.filter((r) => r.active && !missed.some((s) => r.ext?.startsWith(s)) && !keep.has(`${r.match_id}|${r.sel_key}`) && (tier(r.book) === level || (tier(r.book) > level && cover.has(`${r.match_id}|${r.market_key}`)))).map((r) => r.id);
  for (const c of chunks(gone, 300)) must(await db.from("outcomes").update({ active: false }).in("id", c), "pull picks");
  return { written: write.length, pulled: gone.length };
}
// the row itself carries the result's prices
async function lead(m: any, rows: L.Row[], ts: string) {
  const w = rows.filter((r) => r.market_key === "h2h_3_way"), o = (l: string) => w.find((r) => r.label === l)?.price ?? null; if (w.length !== 3) return;
  if (Number(m.odds_home) !== o(m.home) || Number(m.odds_away) !== o(m.away) || Number(m.odds_draw) !== o("Draw"))
    must(await db.from("matches").update({ odds_home: o(m.home), odds_away: o(m.away), odds_draw: o("Draw"), bookmaker: w[0].book, odds_updated_at: ts }).eq("id", m.id), "match odds");
}
async function board() {
  const { data, error } = await db.from("matches").select(COLS).eq("sport_key", KEY).eq("source", "odds_api").eq("status", "open"); must({ error }, "read matches");
  return (data ?? []) as any[];
}

// Matches on ESPN's schedule in the next few days that aren't in the game yet. One is added once it has a real price for all
// three results, never before. `price` gives a match's picks from one source.
async function fixtures(all: any[], now: number) {
  const months = [...new Set([now, now + AHEAD].map((t) => iso(t).slice(0, 7).replace("-", "")))], evs: L.Ev[] = []; let moved = 0; const fresh: any[] = [];
  for (const m of months) evs.push(...L.espnEvents(await get(`${ES}/scoreboard?dates=${m}&limit=300`, "espn")));
  for (const e of evs) {
    const at = Date.parse(e.date), m = all.find((x) => x.info?.esp === e.id); if (e.state !== "pre" || e.off || at <= now) continue;
    if (m) { if (Date.parse(m.commence_time) !== at) { must(await db.from("matches").update({ commence_time: iso(at) }).eq("id", m.id), "new time"); m.commence_time = iso(at); moved++; } continue; }
    if (at <= now + AHEAD && L.club(e.home) != null && L.club(e.away) != null) fresh.push({ id: 0, home: e.home, away: e.away, commence_time: iso(at), info: { esp: e.id }, kalshi: null });
  }
  return { fresh, moved };
}
async function add(fresh: any[], price: (m: any) => L.Row[], ts: string) {
  const got: any[] = [];
  for (const m of fresh) {
    const w = price(m).filter((r) => r.market_key === "h2h_3_way"), o = (l: string) => w.find((r) => r.label === l)?.price; if (w.length !== 3 || !o(m.home) || !o(m.away) || !o("Draw")) continue;
    const { data, error } = await db.from("matches").upsert({ sport: "Soccer", league: "MLS", home: m.home, away: m.away, status: "open", source: "odds_api", external_id: `mls:${m.info.esp}`, sport_key: KEY, commence_time: m.commence_time, kalshi: m.kalshi, info: m.info,
      odds_home: o(m.home), odds_away: o(m.away), odds_draw: o("Draw"), bookmaker: w[0].book, odds_updated_at: ts }, { onConflict: "external_id", ignoreDuplicates: true }).select(COLS);
    must({ error }, "add match"); if (data?.length) got.push(data[0]);
  }
  return got;
}

async function sync(body: any) {
  const now = Date.now(), ts = iso(now), hourly = body.full === true || new Date(now).getUTCMinutes() < 5, all = await board();
  // 1. betting before the match closes at kickoff
  const begun = all.filter((m) => Date.parse(m.commence_time) <= now);
  for (const c of chunks(begun.map((m) => m.id), 100)) must(await db.from("outcomes").update({ active: false }).in("match_id", c).neq("market_key", "live").eq("active", true), "close");
  // 2. Kalshi, and once an hour the schedule: new matches, and new times for the ones we have
  const lists = new Map<string, any[]>(), rows: L.Row[] = []; let added = 0, moved = 0, st = { written: 0, pulled: 0 }, on = 0; const missed: string[] = [];
  if (hourly || all.length > begun.length) {
    for (const [k, v] of byEvent(await openMarkets(PRE + "GAME"))) lists.set(k, v);
    const picks = (m: any) => (m.kalshi ? L.rowsOf(L.kalshiBoard(m, (s) => lists.get(`${PRE}${s}-${m.kalshi}`) ?? []), m, "Kalshi", ts) : []), game = new Map(lists);
    if (hourly) {
      const f = await fixtures(all, now); moved = f.moved; for (const m of f.fresh) m.kalshi = L.kalshiFor(m, game, PRE);
      const got = await add(f.fresh, picks, ts); all.push(...got); added = got.length;
    }
    const up = all.filter((m) => Date.parse(m.commence_time) > now);
    for (const m of up) if (!m.kalshi) { const code = L.kalshiFor(m, game, PRE); if (code) { must(await db.from("matches").update({ kalshi: code }).eq("id", m.id), "link"); m.kalshi = code; } }
    const have = up.filter((m) => m.kalshi && game.has(`${PRE}GAME-${m.kalshi}`)); on = have.length;
    if (have.length) for (const s of L.SERIES) if (s !== "GAME") { // one at a time, Kalshi limits how fast it can be asked; a list that couldn't be read leaves its picks as they were until the next run
      await sleep(150); try { byEvent(await openMarkets(PRE + s), lists); } catch { missed.push(`${PRE}${s}-`); } }
    for (const m of have) { const r = picks(m); rows.push(...r); await lead(m, r, ts); }
    st = await store(up.map((m) => m.id), rows, 0, missed);
  }
  // 3. results
  const done = await grade(begun, ts);
  await db.from("sync_state").upsert({ key: KEY, last_ok_at: ts, last_run_at: ts, last_error: null });
  return { ok: true, matches: all.length, added, moved, on_kalshi: on, missed: missed.length, ...st, ...done };
}

async function extras() {
  const now = Date.now(), ts = iso(now), all = await board(), { fresh } = await fixtures(all, now), up = all.filter((m) => Date.parse(m.commence_time) > now); if (!up.length && !fresh.length) return { ok: true, matches: 0 };
  // Polymarket's events for a match: the result, more markets, corners, exact score, halftime, first to score, players
  const far = iso(Math.max(...[...up, ...fresh].map((m) => Date.parse(m.commence_time))) + 864e5), evs: any[] = [];
  for (let off = 0; off < 600; off += 100) {
    const d = await get(`${PM}/events?series_id=${PM_SERIES}&closed=false&limit=100&offset=${off}&order=id&ascending=true&end_date_min=${ts}&end_date_max=${far}`, "polymarket");
    evs.push(...(d ?? [])); if ((d ?? []).length < 100) break;
  }
  const of = (m: any) => evs.filter((e) => { const t = (e.teams ?? []).map((x: any) => x.name); return t.length === 2 && Math.abs(Date.parse(e.startTime ?? e.endDate) - Date.parse(m.commence_time)) < 36 * 3600e3 && t.some((x: string) => L.same(x, m.home)) && t.some((x: string) => L.same(x, m.away)); }), picks = (m: any) => L.rowsOf(L.polyBoard(m, of(m)), m, "Polymarket", ts), got = await add(fresh, picks, ts); up.push(...got);
  const rows: L.Row[] = []; let on = 0;
  for (const m of up) {
    const r = picks(m); if (!r.length) continue; on++; rows.push(...r); if (!m.kalshi) await lead(m, r, ts);
  }
  return { ok: true, matches: up.length, added: got.length, on_polymarket: on, ...(await store(up.map((m) => m.id), rows, 1)) };
}

async function odds(path: string, params: Record<string, string> = {}) {
  const key = Deno.env.get("ODDS_API_KEY"); if (!key) throw new Error("odds feed not configured");
  const r = await fetch(`${OA}${path}?${new URLSearchParams({ apiKey: key, ...params })}`), cost = Number(r.headers.get("x-requests-last") ?? 0), left = r.headers.get("x-requests-remaining");
  if (cost) await db.rpc("add_api_usage", { p_credits: cost });
  if (left) await db.from("sync_state").upsert({ key: "americanfootball_nfl", requests_remaining: left });
  if (!r.ok) { await r.body?.cancel(); if (r.status === 404 || r.status === 422) return { data: null, cost }; throw new Error(`odds ${r.status}`); }
  return { data: await r.json(), cost };
}
const pick = (evs: any[], m: any) => evs.find((x: any) => L.same(x.home_team, m.home) && L.same(x.away_team, m.away) && Math.abs(Date.parse(x.commence_time) - Date.parse(m.commence_time)) < 36 * 3600e3);
// one caller at a time per paid request (the same table the cash out uses)
const claim = async (key: string, secs: number) => (await db.rpc("cash_claim", { p_key: key, p_secs: secs })).data === true;
async function feed() {
  const now = Date.now(), ts = iso(now), all = await board(), { fresh } = await fixtures(all, now), up = all.filter((m) => Date.parse(m.commence_time) > now);
  // a match neither exchange has a price for comes in on the sportsbooks' price, the day before
  const soon = fresh.filter((m) => Date.parse(m.commence_time) - now < 36 * 3600e3 && new Date(now).getUTCHours() % 6 === 0); let extra = 0;
  if (soon.length && await claim("mls:new", 3600)) {
    const d = await odds(`/sports/${KEY}/odds`, { bookmakers: L.BOOKS.join(","), markets: "h2h", oddsFormat: "decimal", dateFormat: "iso" }); extra = d.cost;
    up.push(...await add(soon, (m) => { const e = pick(d.data ?? [], m); return e ? L.bookRows(m, e, ["h2h_3_way"], ts) : []; }, ts));
  }
  // asked again every 3 hours on the day of the match, every 12 the day before
  const due = up.filter((m) => { const h = (Date.parse(m.commence_time) - now) / 3600e3, age = (now - Date.parse(m.info?.fed ?? 0)) / 3600e3; return h <= 36 && age >= (h <= 12 ? 2.9 : 11.9); }).slice(0, 16);
  if (!due.length) return { ok: true, due: 0 };
  const { data: conf } = await db.from("app_config").select("value").eq("key", "quota_reserve").maybeSingle(), { data: q } = await db.from("sync_state").select("requests_remaining").eq("key", "americanfootball_nfl").maybeSingle();
  if (q?.requests_remaining && Number(q.requests_remaining) - due.length * 10 < Number(conf?.value ?? 1500)) return { ok: true, off: "saving credits" };
  const evs = (await odds(`/sports/${KEY}/events`, { dateFormat: "iso" })).data ?? [], old = await picksOf(due.map((m) => m.id), true), rows: L.Row[] = [], looked: number[] = []; let spent = extra;
  for (const m of due) {
    const e = pick(evs, m);
    const have = new Set(old.filter((r) => r.match_id === m.id && tier(r.book) < 2).map((r) => r.market_key)), want = [...L.BOOK_ONLY, ...L.BOOK_FILL.filter((k) => !have.has(k))];
    must(await db.from("matches").update({ info: { ...m.info, fed: ts } }).eq("id", m.id), "mark asked"); if (!e) continue;
    const d = await odds(`/sports/${KEY}/events/${e.id}/odds`, { bookmakers: L.BOOKS.join(","), markets: want.map(L.feedKey).join(","), oddsFormat: "decimal", dateFormat: "iso" });
    spent += d.cost; const r = L.bookRows(m, d.data, want, ts); rows.push(...r); looked.push(m.id); await lead(m, r, ts);
  }
  return { ok: true, due: due.length, credits: spent, ...(await store(looked, rows, 2)) };
}

async function refresh(body: any) {
  const ids = (Array.isArray(body.outcome_ids) ? body.outcome_ids : []).map(Number).filter(Number.isFinite).slice(0, 50); if (!ids.length) return { ok: true, n: 0 };
  const { data, error } = await db.from("outcomes").select("id,match_id,market_key,label,player,point,sel_key,book,ext,side,result,updated_at,matches!inner(" + COLS + ",sport_key)").in("id", ids).eq("matches.sport_key", KEY).neq("book", "Kalshi").neq("market_key", "live"); must({ error }, "read picks");
  const outs = ((data ?? []) as any[]).filter((o) => o.result == null && Date.now() - Date.parse(o.updated_at) > 15e3), put = async (o: any, p: number | null) => must(await db.from("outcomes").update({ ...(p ? { price: Math.round(p * 1e4) / 1e4 } : {}), active: !!p, updated_at: iso(Date.now()) }).eq("id", o.id), "write price");
  const seen = new Map<string, any>(), games = new Map<number, any[]>();
  for (const o of outs) {
    if (o.book === "Polymarket") { const id = L.pmId(o.ext); if (!seen.has(id)) seen.set(id, await get(`${PM}/markets/${id}`, "polymarket")); await put(o, L.polyPrice(seen.get(id), o.ext, o.side)); }
    else (games.get(o.match_id) ?? games.set(o.match_id, []).get(o.match_id)!).push(o);
  }
  // sportsbook picks: only before kickoff (the books' in-game prices for these markets come and go)
  for (const list of games.values()) {
    const m = list[0].matches, keys = [...new Set(list.map((o) => o.market_key))] as string[]; let rows: L.Row[] = [];
    if (Date.parse(m.commence_time) > Date.now()) {
      if (!await claim(`mls:${m.id}:${keys.sort().join()}`, 45)) continue;
      const e = pick((await odds(`/sports/${KEY}/events`, { dateFormat: "iso" })).data ?? [], m);
      if (e) rows = L.bookRows(m, (await odds(`/sports/${KEY}/events/${e.id}/odds`, { bookmakers: L.BOOKS.join(","), markets: keys.map(L.feedKey).join(","), oddsFormat: "decimal", dateFormat: "iso" })).data, keys, iso(Date.now()));
    }
    for (const o of list) await put(o, rows.find((r) => r.sel_key === o.sel_key)?.price ?? null);
  }
  return { ok: true, n: outs.length };
}

async function grade(begun: any[], ts: string) {
  if (!begun.length) return { on: 0, graded: 0, settled: 0 };
  const now = Date.now(), ids = begun.map((m) => m.id), open = new Map<number, any>(); let graded = 0, settled = 0;
  for (const tbl of ["bets", "parlay_legs"]) {
    const { data, error } = await db.from(tbl).select("outcome_id, outcomes!inner(id,match_id,market_key,label,player,point,book,ext,side,result)").in("match_id", ids).in("status", ["pending", "cashed"]).neq("outcomes.market_key", "live").is("outcomes.result", null).limit(3000); must({ error }, `read ${tbl}`);
    for (const b of data ?? []) open.set((b as any).outcomes.id, (b as any).outcomes);
  }
  const days = [...new Set(begun.map((m) => L.etDay(m.commence_time).replaceAll("-", "")))].slice(0, 8), evs = new Map<string, L.Ev>();
  for (const d of days) for (const e of L.espnEvents(await get(`${ES}/scoreboard?dates=${d}&limit=60`, "espn").catch(() => null))) evs.set(e.id, e);
  const got = new Map<string, any>(), k = [...new Set([...open.values()].filter((o) => o.book === "Kalshi" && o.ext).map((o) => o.ext))] as string[];
  for (const c of chunks(k, 50)) for (const mk of (await get(`${K}/markets?tickers=${c.map(encodeURIComponent).join(",")}&limit=100`, "kalshi"))?.markets ?? []) got.set(mk.ticker, mk);
  for (const m of begun) {
    const e = evs.get(m.info?.esp), age = now - Date.parse(m.commence_time), mine = [...open.values()].filter((o) => o.match_id === m.id), over = !!e?.done && !e.off, off = !!e?.off, late = age > 7 * 864e5;
    const box = over && (mine.some((o) => tier(o.book) === 2) || !m.info?.reg) ? L.boxOf(await get(`${ES}/summary?event=${m.info.esp}`, "espn").catch(() => null)) : null, results: { id: number; result: string }[] = [];
    for (const o of mine) {
      let r = o.book === "Kalshi" ? L.kalshiResult(got.get(o.ext), o.side) : null;
      if (o.book === "Polymarket" && (over || off || late)) { const id = L.pmId(o.ext); if (!got.has("pm" + id)) got.set("pm" + id, await get(`${PM}/markets/${id}`, "polymarket").catch(() => null)); r = L.polyResult(got.get("pm" + id), o.ext, o.side); }
      if (tier(o.book) === 2) r = off && age > 48 * 3600e3 ? "void" : box ? L.bookResult(o, m, box) : null;
      // nothing settled it a week after kickoff: the stake goes back
      if (!r && late) r = "void";
      if (r) results.push({ id: o.id, result: r });
    }
    if (results.length) {
      must(await db.rpc("set_outcome_results", { p_results: results }), "results");
      const { data, error } = await db.rpc("apply_outcome_results", { p_match: m.id }); must({ error }, "pay"); graded += Number(data ?? 0);
    }
    if (results.length < mine.length) continue;
    if (over && (box || late)) {
      const g = box?.reg ?? { h: e!.hs, a: e!.as }, w = g.h > g.a ? "home" : g.h < g.a ? "away" : "draw";
      must(await db.from("matches").update({ status: "settled", result: w, home_score: e!.hs, away_score: e!.as, settled_at: ts, info: { ...m.info, reg: g, extra: !!box?.extra, pens: box?.pens ?? null } }).eq("id", m.id), "finish"); settled++;
    } else if (late || (off && age > 48 * 3600e3)) { must(await db.from("matches").update({ status: "void", settled_at: ts }).eq("id", m.id), "call off"); settled++; }
  }
  return { on: begun.length, graded, settled };
}

Deno.serve(async (req) => {
  const body = await req.json().catch(() => ({}));
  try { return Response.json(body.action === "extras" ? await extras() : body.action === "feed" ? await feed() : body.action === "refresh" ? await refresh(body) : await sync(body)); }
  catch (e) {
    const msg = String((e as Error)?.message ?? e).replace(/apiKey=[^&\s]+/g, "apiKey=…"); await db.from("sync_state").upsert({ key: KEY, last_error: msg });
    // prices that couldn't be read for 20 minutes come off the board rather than go stale
    if (!["extras", "feed", "refresh"].includes(body.action)) {
      const { data: st } = await db.from("sync_state").select("last_ok_at").eq("key", KEY).maybeSingle();
      if (st?.last_ok_at && Date.now() - Date.parse(st.last_ok_at) > 20 * 60e3) for (const c of chunks((await board()).map((m) => m.id), 100)) await db.from("outcomes").update({ active: false }).in("match_id", c).eq("book", "Kalshi").neq("market_key", "live").eq("active", true);
    }
    return Response.json({ ok: false, error: msg }, { status: 500 });
  }
});
