// BetSim soccer: every competition in leagues.ts, one sport ("soccer") in the app. Every price is a real one; nothing is made up.
// ESPN's schedule says which matches there are, and then:
//  - action "sync" (cron, every minute): closes betting at kickoff, grades, and reads Kalshi for the competitions that are due:
//    every 5 minutes with a match in the next 6 hours, 10 within a day, 30 otherwise; the schedule once an hour.
//  - action "extras" (cron, every 3 minutes): Polymarket's prices, for whatever Kalshi doesn't list on a match, league by league.
//  - action "feed" (cron, every 10 minutes): the sportsbooks' (Odds API, a few credits a match) for what neither lists: shots, assists, cards,
//    double chance, draw no bet. Every competition the feed has, more often as kickoff nears (feedAge).
//  - action "refresh" {outcome_ids}: reads these picks' prices again, for a cash out (Kalshi's are the live function's).
// A pick settles where its price came from: Kalshi's or Polymarket's own result, or ESPN's box score for a sportsbook pick.
// In-game betting is the live function's job (matches.kalshi and info.pre/info.k link the two).
import { createClient } from "npm:@supabase/supabase-js@2";
import * as L from "./lib.ts";
import { byId, type League, LEAGUES } from "./leagues.ts";

const K = "https://api.elections.kalshi.com/trade-api/v2", PM = "https://gamma-api.polymarket.com", OA = "https://api.the-odds-api.com/v4", ES = "https://site.api.espn.com/apis/site/v2/sports/soccer/";
const KEY = "soccer", AHEAD = 10 * 864e5, MIN = 60e3, HOUR = 60 * MIN;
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
    await sleep(Math.max(500 * 2 ** i, Math.min(5000, 1000 * Number(r.headers.get("x-ratelimit-reset") ?? 0))) + Math.random() * 300); // Kalshi says when it will answer again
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
const of = (all: any[], lg: League) => all.filter((m) => m.info?.lg === lg.id), until = (m: any, now: number) => Date.parse(m.commence_time) - now;
// when each competition was last read, by job: "soccer:epl" (Kalshi), "soccer:epl:f" (schedule), "soccer:epl:p" (Polymarket)
async function marks() { const { data, error } = await db.from("sync_state").select("key,last_ok_at,last_run_at,last_error").like("key", `${KEY}:%`); must({ error }, "read marks"); return new Map((data ?? []).map((r: any) => [r.key, r])); }
const mark = async (key: string, err: string | null = null) => must(await db.from("sync_state").upsert({ key, last_run_at: iso(Date.now()), last_error: err, ...(err ? {} : { last_ok_at: iso(Date.now()) }) }), "mark");
// The competitions this job owes a look, the most overdue first. `every` gives how often (ms) for the next match being `h` ms away.
const due = (all: any[], ms: Map<string, any>, tail: string, now: number, every: (h: number | null, lg: League) => number | null) => LEAGUES.map((lg) => {
  const next = Math.min(...of(all, lg).map((m) => until(m, now)).filter((h) => h > 0)), gap = every(Number.isFinite(next) ? next : null, lg), age = now - Date.parse(ms.get(`${KEY}:${lg.id}${tail}`)?.last_run_at ?? 0);
  return { lg, late: gap == null ? 0 : age / gap };
}).filter((x) => x.late >= 0.95).sort((a, b) => b.late - a.late).map((x) => x.lg);
// one run at a time per competition and job
const claim = async (key: string, secs: number) => (await db.rpc("cash_claim", { p_key: key, p_secs: secs })).data === true;

// Matches on ESPN's schedule in the next few days that aren't in the game yet. One is added once it has a real price for all
// three results, never before. `price` gives a match's picks from one source.
async function fixtures(lg: League, all: any[], now: number) {
  const months = [...new Set([now, now + AHEAD].map((t) => iso(t).slice(0, 7).replace("-", "")))], evs: L.Ev[] = []; let moved = 0; const fresh: any[] = [], mine = of(all, lg);
  for (const m of months) evs.push(...L.espnEvents(await get(`${ES}${lg.es}/scoreboard?dates=${m}&limit=400`, "espn")));
  for (const e of evs) {
    const at = Date.parse(e.date), m = mine.find((x) => x.info?.esp === e.id); if (e.state !== "pre" || e.off || at <= now) continue;
    if (m) { if (Date.parse(m.commence_time) !== at) { must(await db.from("matches").update({ commence_time: iso(at) }).eq("id", m.id), "new time"); m.commence_time = iso(at); moved++; } continue; }
    if (at <= now + AHEAD && !L.unset(e.home) && !L.unset(e.away)) fresh.push({ id: 0, home: e.home, away: e.away, commence_time: iso(at), info: { esp: e.id, lg: lg.id, t: e.t }, kalshi: null });
  }
  return { fresh, moved };
}
async function add(lg: League, fresh: any[], price: (m: any) => L.Row[], ts: string) {
  const got: any[] = [];
  for (const m of fresh) {
    const w = price(m).filter((r) => r.market_key === "h2h_3_way"), o = (l: string) => w.find((r) => r.label === l)?.price; if (w.length !== 3 || !o(m.home) || !o(m.away) || !o("Draw")) continue;
    const { data, error } = await db.from("matches").upsert({ sport: "Soccer", league: lg.name, home: m.home, away: m.away, status: "open", source: "odds_api", external_id: `soc:${lg.id}:${m.info.esp}`, sport_key: KEY, commence_time: m.commence_time, kalshi: m.kalshi, info: m.info,
      odds_home: o(m.home), odds_away: o(m.away), odds_draw: o("Draw"), bookmaker: w[0].book, odds_updated_at: ts }, { onConflict: "external_id", ignoreDuplicates: true }).select(COLS);
    must({ error }, "add match"); if (data?.length) got.push({ ...data[0], names: m.names });
  }
  return got;
}

// Kalshi's prices for one competition, and (when `sched`) its schedule
async function league(lg: League, all: any[], sched: boolean) {
  const now = Date.now(), ts = iso(now), pre = lg.k!, lists = byEvent(await openMarkets(pre + "GAME")), game = new Map(lists), missed: string[] = []; let added = 0, moved = 0;
  const picks = (m: any) => (m.kalshi ? L.rowsOf(L.kalshiBoard(m, (s) => lists.get(`${pre}${s}-${m.kalshi}`) ?? []), m, "Kalshi", ts) : []);
  // the names Kalshi uses for this match's sides are read from its own result market every time
  const link = (m: any) => { const f = L.kalshiFor(m, game, pre); if (f) m.names = f.names; return f; };
  if (sched) {
    const f = await fixtures(lg, all, now); moved = f.moved;
    for (const m of f.fresh) { const x = link(m); if (x) { m.kalshi = x.code; m.info = { ...m.info, pre, k: x.abbr }; } }
    const got = await add(lg, f.fresh, picks, ts); all.push(...got); added = got.length; await mark(`${KEY}:${lg.id}:f`);
  }
  const up = of(all, lg).filter((m) => until(m, now) > 0);
  for (const m of up) { const x = link(m); if (x && (x.code !== m.kalshi || m.info?.pre !== pre)) { m.info = { ...m.info, pre, k: x.abbr }; must(await db.from("matches").update({ kalshi: x.code, info: m.info }).eq("id", m.id), "link"); m.kalshi = x.code; } }
  const have = up.filter((m) => m.kalshi && game.has(`${pre}GAME-${m.kalshi}`)), rows: L.Row[] = [];
  // one at a time, Kalshi limits how fast it can be asked; a list that couldn't be read leaves its picks as they were until the next run
  if (have.length) for (const s of lg.s) if (s !== "GAME") { await sleep(120); try { byEvent(await openMarkets(pre + s), lists); } catch { missed.push(`${pre}${s}-`); } }
  for (const m of have) { const r = picks(m); rows.push(...r); await lead(m, r, ts); }
  const st = await store(up.map((m) => m.id), rows, 0, missed); await mark(`${KEY}:${lg.id}`);
  return { matches: up.length, added, moved, on_kalshi: have.length, missed: missed.length, ...st };
}
async function sync(body: any) {
  const now = Date.now(), ts = iso(now), all = await board(), begun = all.filter((m) => until(m, now) <= 0), out: Record<string, unknown> = {};
  // 1. betting before the match closes at kickoff
  for (const c of chunks(begun.map((m) => m.id), 100)) must(await db.from("outcomes").update({ active: false }).in("match_id", c).neq("market_key", "live").eq("active", true), "close");
  // 2. results
  const done = new Date(now).getUTCMinutes() % 5 === 0 || body.full || body.grade ? await grade(begun, ts) : { on: begun.length };
  // 3. Kalshi, for the competitions that are due (body.league: this one now)
  const ms = await marks(), stale = (lg: League) => now - Date.parse(ms.get(`${KEY}:${lg.id}:f`)?.last_run_at ?? 0) > 58 * MIN;
  const todo = body.league ? [byId.get(String(body.league))].filter(Boolean) as League[] : due(all, ms, "", now, (h, lg) => (!lg.k ? null : h == null ? 60 * MIN : h < 6 * HOUR ? 5 * MIN : h < 24 * HOUR ? 10 * MIN : 30 * MIN));
  let failed = "", n = 0;
  for (const lg of todo) {
    if (n && (n >= 4 || Date.now() - now > 35e3)) break;
    if (!lg.k || !await claim(`${KEY}:${lg.id}`, 110)) continue;
    try { const x = await league(lg, all, stale(lg) || !!body.league); out[lg.id] = x; n += x.matches > 6 ? 2 : 1; }
    catch (e) {
      failed = `${lg.id}: ${String((e as Error)?.message ?? e)}`; out[lg.id] = failed; n++; await mark(`${KEY}:${lg.id}`, failed);
      // prices that couldn't be read for 45 minutes (20 on the day of a match) come off the board rather than go stale
      const ok = Date.parse(ms.get(`${KEY}:${lg.id}`)?.last_ok_at ?? ""), up = of(all, lg).filter((m) => until(m, now) > 0), near = up.some((m) => until(m, now) < 24 * HOUR);
      if (now - ok > (near ? 20 : 45) * MIN) for (const c of chunks(up.map((m) => m.id), 100)) await db.from("outcomes").update({ active: false }).in("match_id", c).eq("book", "Kalshi").neq("market_key", "live").eq("active", true);
    }
  }
  await db.from("sync_state").upsert({ key: KEY, last_run_at: ts, last_error: failed || null, ...(failed ? {} : { last_ok_at: ts }) });
  return { ok: !failed, matches: all.length, ...done, leagues: out };
}

// Polymarket's events for a match: the result, more markets, corners, exact score, halftime, first to score, players
async function extras(body: any) {
  const now = Date.now(), all = await board(), ms = await marks(), out: Record<string, unknown> = {}; let n = 0;
  const todo = body.league ? [byId.get(String(body.league))].filter(Boolean) as League[] : due(all, ms, ":p", now, (h, lg) => (!lg.pm ? null : h == null ? 60 * MIN : h < 24 * HOUR ? 12 * MIN : 40 * MIN));
  for (const lg of todo) {
    if (n >= 3 || Date.now() - now > 35e3) break;
    if (!lg.pm || !await claim(`${KEY}:${lg.id}:p`, 110)) continue;
    try { const x = await poly(lg, all); out[lg.id] = x; n += x.on_polymarket ? 1.5 : 0.5; await mark(`${KEY}:${lg.id}:p`); } catch (e) { n++; out[lg.id] = String((e as Error)?.message ?? e); await mark(`${KEY}:${lg.id}:p`, String(out[lg.id])); }
  }
  return { ok: true, leagues: out };
}
async function poly(lg: League, all: any[]) {
  const now = Date.now(), ts = iso(now), { fresh } = await fixtures(lg, all, now), up = of(all, lg).filter((m) => until(m, now) > 0); if (!up.length && !fresh.length) return { matches: 0, on_polymarket: 0 };
  const far = iso(Math.max(...[...up, ...fresh].map((m) => Date.parse(m.commence_time))) + 864e5), games = new Map<string, any[]>();
  for (let off = 0; off < 1000; off += 100) {
    const d = await get(`${PM}/events?series_id=${lg.pm}&closed=false&limit=100&offset=${off}&order=id&ascending=true&end_date_min=${ts}&end_date_max=${far}`, "polymarket");
    for (const e of d ?? []) { const t = (e.teams ?? []).map((x: any) => String(x.name)); if (t.length !== 2) continue; const k = `${[...t].sort().join("|")}|${String(e.startTime ?? e.endDate).slice(0, 10)}`; (games.get(k) ?? games.set(k, []).get(k)!).push(e); }
    if ((d ?? []).length < 100) break;
  }
  const picks = (m: any) => {
    let best: any = null, top = 0;
    for (const evs of games.values()) { if (Math.abs(Date.parse(evs[0].startTime ?? evs[0].endDate) - Date.parse(m.commence_time)) > 20 * HOUR) continue; const f = L.pair(m, evs[0].teams.map((x: any) => String(x.name))); if (f && f.score > top) { top = f.score; best = { evs, names: f.names }; } }
    return best ? L.rowsOf(L.polyBoard({ ...m, names: best.names }, best.evs), m, "Polymarket", ts) : [];
  };
  const got = await add(lg, fresh, picks, ts); all.push(...got); up.push(...got); const rows: L.Row[] = []; let on = 0;
  for (const m of up) { const r = picks(m); if (!r.length) continue; on++; rows.push(...r); if (!m.kalshi) await lead(m, r, ts); }
  return { matches: up.length, added: got.length, on_polymarket: on, ...(await store(up.map((m) => m.id), rows, 1)) };
}

async function odds(path: string, params: Record<string, string> = {}) {
  const key = Deno.env.get("ODDS_API_KEY"); if (!key) throw new Error("odds feed not configured");
  const r = await fetch(`${OA}${path}?${new URLSearchParams({ apiKey: key, ...params })}`), cost = Number(r.headers.get("x-requests-last") ?? 0), left = r.headers.get("x-requests-remaining");
  if (cost) await db.rpc("add_api_usage", { p_credits: cost });
  if (left) await db.from("sync_state").upsert({ key: "americanfootball_nfl", requests_remaining: left });
  if (!r.ok) { await r.body?.cancel(); if (r.status === 404 || r.status === 422) return { data: null, cost }; throw new Error(`odds ${r.status}`); }
  return { data: await r.json(), cost };
}
const pick = (evs: any[], m: any) => { let best: any = null, top = 0; for (const x of evs) { if (Math.abs(Date.parse(x.commence_time) - Date.parse(m.commence_time)) > 20 * HOUR) continue; const f = L.pair(m, [x.home_team, x.away_team]); if (f && f.score > top) { top = f.score; best = x; m.names = f.names; } } return best; };
// How old a match's sportsbook prices may get before they're read again (hours), by hours to kickoff
export const feedAge = (h: number) => (h <= 3 ? 0.5 : h <= 24 ? 2 : h <= 72 ? 6 : 12);
const FEED_MS = 90e3; // one run's time; matches it doesn't reach are still due in the next run
async function feed() {
  const now = Date.now(), ts = iso(now), all = await board(); let spent = 0, added = 0, asked = 0; const out: Record<string, unknown> = {};
  for (const lg of LEAGUES) {
    if (!lg.oa || Date.now() - now > FEED_MS) continue;
    try {
      // a match neither exchange has a price for comes in on the sportsbooks' price, as soon as they list it (looked at hourly)
      const { fresh: soon } = await claim(`${KEY}:${lg.id}:new`, 3500) ? await fixtures(lg, all, now) : { fresh: [] }; let up = of(all, lg).filter((m) => until(m, now) > 0);
      if (soon.length) {
        const d = await odds(`/sports/${lg.oa}/odds`, { bookmakers: L.BOOKS.join(","), markets: "h2h", oddsFormat: "decimal", dateFormat: "iso" }); spent += d.cost;
        const got = await add(lg, soon, (m) => { const e = pick(d.data ?? [], m); return e ? L.bookRows(m, e, ["h2h_3_way"], ts) : []; }, ts); all.push(...got); up = [...up, ...got]; added += got.length;
      }
      const list = up.filter((m) => { const h = until(m, now) / HOUR, age = (now - Date.parse(m.info?.fed ?? 0)) / HOUR; return age >= feedAge(h) - 0.05; }).sort((a, b) => until(a, now) - until(b, now));
      if (!list.length) continue;
      const evs = (await odds(`/sports/${lg.oa}/events`, { dateFormat: "iso" })).data ?? [], old = await picksOf(list.map((m) => m.id), true), rows: L.Row[] = [], looked: number[] = [];
      for (const m of list) {
        if (Date.now() - now > FEED_MS) break;
        asked++; const e = pick(evs, m), base = (k: string) => k.replace(/_alternate$/, "");
        const have = new Set(old.filter((r) => r.match_id === m.id && tier(r.book) < 2).map((r) => base(r.market_key))), want = [...L.BOOK_ONLY, ...L.BOOK_FILL].filter((k) => !have.has(k));
        m.info = { ...m.info, fed: ts }; must(await db.from("matches").update({ info: m.info }).eq("id", m.id), "mark asked"); if (!e) { if (evs.length) looked.push(m.id); continue; } if (!want.length) continue; // no longer listed: its prices come off
        const d = await odds(`/sports/${lg.oa}/events/${e.id}/odds`, { bookmakers: L.BOOKS.join(","), markets: want.map(L.feedKey).join(","), oddsFormat: "decimal", dateFormat: "iso" });
        spent += d.cost; const r = L.bookRows(m, d.data, want, ts); rows.push(...r); looked.push(m.id); if (!m.kalshi) await lead(m, r, ts);
      }
      out[lg.id] = { asked: list.length, ...(await store(looked, rows, 2)) };
    } catch (e) { out[lg.id] = String((e as Error)?.message ?? e).replace(/apiKey=[^&\s]+/g, "apiKey=…"); }
  }
  return { ok: true, asked, added, credits: spent, leagues: out };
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
    const m = list[0].matches, lg = byId.get(m.info?.lg), keys = [...new Set(list.map((o) => o.market_key))] as string[]; let rows: L.Row[] = [];
    if (lg?.oa && Date.parse(m.commence_time) > Date.now()) {
      if (!await claim(`${KEY}:${m.id}:${keys.sort().join()}`, 45)) continue;
      const e = pick((await odds(`/sports/${lg.oa}/events`, { dateFormat: "iso" })).data ?? [], m);
      if (e) rows = L.bookRows(m, (await odds(`/sports/${lg.oa}/events/${e.id}/odds`, { bookmakers: L.BOOKS.join(","), markets: keys.map(L.feedKey).join(","), oddsFormat: "decimal", dateFormat: "iso" })).data, keys, iso(Date.now()));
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
  const evs = new Map<string, L.Ev>(), days = [...new Set(begun.map((m) => `${byId.get(m.info?.lg)?.es}/scoreboard?dates=${L.etDay(m.commence_time).replaceAll("-", "")}&limit=200`))].slice(0, 40);
  for (const d of days) for (const e of L.espnEvents(await get(ES + d, "espn").catch(() => null))) evs.set(e.id, e);
  const got = new Map<string, any>(), k = [...new Set([...open.values()].filter((o) => o.book === "Kalshi" && o.ext).map((o) => o.ext))] as string[];
  for (const c of chunks(k, 50)) for (const mk of (await get(`${K}/markets?tickers=${c.map(encodeURIComponent).join(",")}&limit=100`, "kalshi"))?.markets ?? []) got.set(mk.ticker, mk);
  for (const m of begun) {
    const e = evs.get(m.info?.esp), age = now - Date.parse(m.commence_time), mine = [...open.values()].filter((o) => o.match_id === m.id), over = !!e?.done && !e.off, off = !!e?.off, late = age > 7 * 864e5;
    const box = over && (mine.some((o) => tier(o.book) === 2) || !m.info?.reg) ? L.boxOf(await get(`${ES}${byId.get(m.info?.lg)?.es}/summary?event=${m.info.esp}`, "espn").catch(() => null)) : null, results: { id: number; result: string }[] = [];
    for (const o of mine) {
      let r = o.book === "Kalshi" ? L.kalshiResult(got.get(o.ext), o.side) : null;
      if (o.book === "Polymarket" && (over || off || late)) { const id = L.pmId(o.ext); if (!got.has("pm" + id)) got.set("pm" + id, await get(`${PM}/markets/${id}`, "polymarket").catch(() => null)); r = L.polyResult(got.get("pm" + id), o.ext, o.side); }
      if (tier(o.book) === 2) r = off && age > 48 * 3600e3 ? "void" : box ? L.bookResult(o, m, box) : null;
      // nothing settled it a week after kickoff: the stake goes back
      if (!r && late) r = "void";
      if (r) results.push({ id: o.id, result: r });
    }
    // never played: a refund, also of what a cash out left behind
    const dnp = box && !box.extra ? mine.filter((o) => o.player && tier(o.book) === 2 && results.some((r) => r.id === o.id && r.result === "void") && !L.findPlayer(box, o.player)?.played).map((o) => o.id) : [];
    if (dnp.length) must(await db.rpc("refund_dnp", { p_outcomes: dnp }), "refund");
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
  try { return Response.json(body.action === "extras" ? await extras(body) : body.action === "feed" ? await feed() : body.action === "refresh" ? await refresh(body) : await sync(body)); }
  catch (e) {
    const msg = String((e as Error)?.message ?? e).replace(/apiKey=[^&\s]+/g, "apiKey=…"); await db.from("sync_state").upsert({ key: KEY, last_error: msg });
    return Response.json({ ok: false, error: msg }, { status: 500 });
  }
});
