// BetSim tennis: ATP and WTA matches, team events, tour doubles, Challengers and ITF. Every price is a real one; nothing is made up.
//  - action "sync" (cron, every 2 minutes): Kalshi's list of matches (who, where, which round, when) and what each side costs there;
//    closes betting at the start, moves a match whose start has changed, and grades. The other bets on a match (sets, games,
//    handicaps, set scores) are read every third run.
//  - action "extras" (cron, every 5 minutes): Polymarket's prices for whatever Kalshi doesn't list on a match, and tour matches only
//    Polymarket has.
//  - action "feed" (cron, hourly): the sportsbooks (Odds API) for a main-tour match neither exchange has a winner, games handicap or
//    total for. One request covers a whole tournament; app_config.tennis_daily_credits caps it.
//  - action "refresh" {outcome_ids}: reads these picks' prices again, for a cash out (Kalshi's are the live function's).
// A pick settles where its price came from: Kalshi's or Polymarket's own result, or the official score for a sportsbook pick.
// In-game prices and the score are the live function's job every 30 seconds (live.ts). matches.info holds what the app shows:
// tour, comp (tournament), rnd, bo (best of), dbl, women, court, sc (the score), and the ids that link the match to its sources.
import { createClient } from "npm:@supabase/supabase-js@2";
import * as A from "./api.ts";
import * as L from "./lib.ts";

const OA = "https://api.the-odds-api.com/v4", ES = "https://site.api.espn.com/apis/site/v2/sports/tennis/", KEY = "tennis", HOUR = 3600e3;
const SERIES: Record<number, { tour: string; women: boolean; dbl: boolean }> = { 10365: { tour: "ATP", women: false, dbl: false }, 10366: { tour: "WTA", women: true, dbl: false }, 11632: { tour: "Doubles", women: false, dbl: true }, 11633: { tour: "Doubles", women: true, dbl: true }, 11634: { tour: "ITF", women: false, dbl: false } }; // Polymarket's
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const iso = (t: number) => new Date(t).toISOString(), sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const must = ({ error }: any, what: string) => { if (error) throw new Error(`${what}: ${error.message}`); };
const COLS = "id,home,away,commence_time,status,external_id,kalshi,info,odds_home,odds_away";
const until = (m: any, now: number) => Date.parse(m.commence_time) - now, tierOf = (m: any) => (m.info?.tour === "ITF" ? 2 : m.info?.tour === "Challenger" ? 1 : 0);
const conf = async () => { const { data, error } = await db.from("app_config").select("key,value").in("key", ["tennis_max_challenger", "tennis_max_itf", "tennis_daily_credits", "quota_reserve"]); must({ error }, "read settings"); const c = Object.fromEntries((data ?? []).map((r: any) => [r.key, Number(r.value)])); return { caps: [Infinity, c.tennis_max_challenger ?? 40, c.tennis_max_itf ?? 20], credits: c.tennis_daily_credits ?? 60, reserve: c.quota_reserve ?? 1500 }; };
async function board() { const { data, error } = await db.from("matches").select(COLS).eq("sport_key", KEY).eq("source", "odds_api").eq("status", "open"); must({ error }, "read matches"); return (data ?? []) as any[]; }

async function picksOf(ids: number[]) {
  const out: any[] = [];
  for (const c of A.chunks(ids, 40)) for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("outcomes").select("id,match_id,market_key,sel_key,price,active,book,ext,result").in("match_id", c).neq("market_key", "live").order("id").range(from, from + 999);
    must({ error }, "read picks"); out.push(...(data ?? [])); if ((data ?? []).length < 1000) break;
  }
  return out;
}
// Only picks that changed are written (every write marks a pick as changed for the app). level: the source these come from; its own
// picks that are no longer for sale come off the board (unless `keep` says they weren't read this time), and a market a better source
// lists replaces the others' version of it.
const tier = (b: string) => (b === "Kalshi" ? 0 : b === "Polymarket" ? 1 : 2);
async function store(ids: number[], rows: L.Row[], level: number, keep: (r: any) => boolean = () => false) {
  if (!ids.length) return { written: 0, pulled: 0 };
  const old = await picksOf(ids), k = (r: any) => `${r.match_id}|${r.sel_key}`, mk = (r: any) => `${r.match_id}|${r.market_key}`, at = new Map(old.map((r) => [k(r), r]));
  const better = new Set(old.filter((r) => r.active && tier(r.book) < level).map(mk)), now = rows.filter((r) => !better.has(mk(r))), have = new Set(now.map(k)), cover = new Set(now.map(mk));
  const write = now.filter((r) => { const o = at.get(k(r)); return !o || (o.result == null && (!o.active || o.book !== r.book || o.ext !== r.ext || Math.round(Number(o.price) * 1000) !== Math.round(r.price * 1000))); });
  for (const c of A.chunks(write, 400)) must(await db.from("outcomes").upsert(c, { onConflict: "match_id,sel_key" }), "write picks");
  const gone = old.filter((r) => r.active && !have.has(k(r)) && ((tier(r.book) === level && !keep(r)) || (tier(r.book) > level && cover.has(mk(r))))).map((r) => r.id);
  for (const c of A.chunks(gone, 300)) must(await db.from("outcomes").update({ active: false }).in("id", c), "pull picks");
  return { written: write.length, pulled: gone.length };
}
// a match row always carries its winner's prices
const lead = (m: any, rows: L.Row[], ts: string) => { const w = rows.filter((r) => r.market_key === "h2h"), o = (t: string) => w.find((r) => r.label === t)?.price ?? null; return { odds_home: o(m.home), odds_away: o(m.away), bookmaker: w[0]?.book ?? null, odds_updated_at: ts }; };
async function price(m: any, rows: L.Row[], ts: string) {
  const l = lead(m, rows, ts); if (!l.bookmaker || (Number(m.odds_home ?? 0) === (l.odds_home ?? 0) && Number(m.odds_away ?? 0) === (l.odds_away ?? 0))) return;
  // matches.odds_home and odds_away can't be empty: a side that isn't for sale right now keeps its last one
  must(await db.from("matches").update({ ...l, odds_home: l.odds_home ?? m.odds_home, odds_away: l.odds_away ?? m.odds_away }).eq("id", m.id), "match odds");
}
// info is written by this function and the live one: change only the given fields, on what's there now
async function patch(m: any, more: any, cols: any = {}) {
  const { data } = await db.from("matches").select("info").eq("id", m.id).maybeSingle(), was = (data as any)?.info ?? m.info ?? {}, info = { ...was, ...more }; m.info = info; Object.assign(m, cols);
  if (JSON.stringify(info) !== JSON.stringify(was) || Object.keys(cols).length) must(await db.from("matches").update({ ...cols, info }).eq("id", m.id), "update match");
}
// A match goes on the board once its winner is for sale, never before. `both`: what the two sides cost, for a match so one-sided that
// only the outsider can be offered (the favourite costs over 97c).
async function add(all: any[], x: { home: string; away: string; at: number; ext: string; kalshi: string | null; info: any }, rows: (m: any) => L.Row[], ts: string, both: (m: any) => (number | null)[] = () => []) {
  const w = lead(x, rows({ ...x, id: 0 }), ts), [h, a] = both({ ...x, id: 0 }); if (!w.bookmaker) return null;
  w.odds_home ??= h ? 1 / h : null; w.odds_away ??= a ? 1 / a : null; if (!w.odds_home || !w.odds_away) return null;
  const { data, error } = await db.from("matches").upsert({ sport: "Tennis", league: x.info.comp, home: x.home, away: x.away, status: "open", source: "odds_api", external_id: x.ext, sport_key: KEY, commence_time: iso(x.at), kalshi: x.kalshi, info: x.info, ...w }, { onConflict: "external_id", ignoreDuplicates: true }).select(COLS);
  must({ error }, "add match"); if (data?.length) all.push(data[0]); return data?.[0] ?? null;
}
const known = (all: any[], x: { home: string; away: string; at: number }, hours = 30) => all.find((m) => Math.abs(Date.parse(m.commence_time) - x.at) < hours * HOUR && L.pair(m, x.home, x.away));

// ---------- Kalshi ----------
const claim = async (key: string, secs: number) => (await db.rpc("cash_claim", { p_key: key, p_secs: secs })).data === true; // one run at a time
async function sync(body: any) {
  if (!body.full && !await claim("tennis:sync", 90)) return { ok: true, skipped: "already running" };
  const now = Date.now(), ts = iso(now), full = !!body.full || Math.floor(now / 120e3) % 3 === 0, all = await board(), set = await conf();
  const cands = L.milestones(await A.matchList(now - 12 * HOUR)), byEv = new Map(cands.map((c) => [c.ev, c]));
  // 1. the start: a match that has begun early closes now, one that is running late opens again until its new time
  const near = all.filter((m) => m.info?.ml && until(m, now) < 3 * HOUR), sc = await A.scoresOf(near.map((m) => m.info.ml));
  for (const m of all) {
    const c = byEv.get(m.external_id) ?? byEv.get(m.info?.main), s = sc.has(m.info?.ml) ? L.kalshiScore(sc.get(m.info.ml), m.info.hid) : null, t = Date.parse(m.commence_time);
    if (s) m.now = s;
    if (s && s.st !== "pre" && t > now) await patch(m, { sc: s }, { commence_time: ts });
    else if (c && c.at !== t && (!s || s.st === "pre") && (c.at > now || t > now)) {
      await patch(m, {}, { commence_time: iso(c.at) });
      if (t <= now) must(await db.from("outcomes").update({ active: false }).eq("match_id", m.id).eq("market_key", "live").eq("active", true), "close live"); // not on yet after all
    }
    if (c && c.related.join() !== (m.info?.ev ?? []).join()) await patch(m, { ev: c.related });
  }
  const begun = all.filter((m) => until(m, now) <= 0);
  for (const c of A.chunks(begun.map((m) => m.id), 100)) must(await db.from("outcomes").update({ active: false }).in("match_id", c).neq("market_key", "live").eq("active", true), "close");

  // 2. what the winner of every match costs. Only the series with a match soon are read, so a quiet day is a few calls.
  const open = new Map<string, any[]>(), failed: string[] = [], read = async (series: string) => { try { for (const mk of await A.seriesOpen(series)) (open.get(mk.event_ticker) ?? open.set(mk.event_ticker, []).get(mk.event_ticker)!).push(mk); } catch { failed.push(series + "-"); } await sleep(120); };
  const on = new Map(all.filter((m) => m.info?.main).map((m) => [m.info.main, m])), soon = cands.filter((c) => c.at > now && (on.has(c.ev) || (c.at - now <= L.AHEAD[c.ser.tier] * HOUR && (set.caps[c.ser.tier] ?? 0) > 0)));
  for (const s of new Set(soon.map((c) => L.seriesOf(c.ev)))) await read(s);
  const vol = (c: L.Cand) => (open.get(c.ev) ?? []).reduce((a, k) => a + Number(k.volume_fp ?? 0), 0);
  const count = (t: number) => begun.filter((m) => tierOf(m) === t).length;
  const picked = L.choose(soon.filter((c) => on.has(c.ev) || open.has(c.ev)).map((c) => ({ c, tier: c.ser.tier, at: c.at, vol: vol(c), on: on.has(c.ev) })), now, set.caps.map((n, t) => n - (t ? count(t) : 0)));
  // 3. new matches. One Polymarket or a sportsbook had first is linked instead of added twice.
  let added = 0; const ups: { m: any; c: L.Cand }[] = [];
  for (const { c } of picked) {
    let m = on.get(c.ev);
    if (!m) {
      const mks = open.get(c.ev) ?? [], n = L.namesOf(c, mks); if (!n) continue;
      const info = { ...c.info, main: c.ev };
      m = known(all.filter((x) => !x.info?.main), { ...n, at: c.at });
      if (m) { const swap = L.pair(m, n.home, n.away) === "swap"; await patch(m, { ...info, ...(swap ? { hid: info.aid, aid: info.hid } : {}) }, { commence_time: iso(c.at), kalshi: c.ev.split("-")[1] }); }
      else { m = await add(all, { ...n, at: c.at, ext: c.ev, kalshi: c.ev.split("-")[1], info }, (x) => L.preRows(x, L.kalshiQuotes(x, mks), "Kalshi", ts), ts, (x) => L.winAsks(x, L.kalshiQuotes(x, mks))); if (m) added++; }
    }
    if (m) ups.push({ m, c });
  }
  // 4. the other bets on those matches
  if (full) for (const s of new Set(ups.flatMap((u) => u.c.related.map(L.seriesOf)).filter((x) => L.kindOf(x) !== "win"))) await read(s);
  const rows: L.Row[] = [];
  for (const { m, c } of ups) { const r = L.preRows(m, L.kalshiQuotes(m, [...new Set([c.ev, ...c.related])].flatMap((e) => open.get(e) ?? [])), "Kalshi", ts); rows.push(...r); await price(m, r, ts); }
  const upcoming = all.filter((m) => until(m, now) > 0 && m.info?.main);
  const st = await store(upcoming.map((m) => m.id), rows, 0, (r) => failed.some((f) => String(r.ext).startsWith(f)) || (!full && L.kindOf(L.seriesOf(String(r.ext))) !== "win"));
  // 5. results
  const g = await grade(begun, ts);
  await db.from("sync_state").upsert({ key: KEY, last_run_at: ts, last_error: failed.length ? `not read: ${failed.join(" ")}` : null, ...(failed.length ? {} : { last_ok_at: ts }) });
  return { ok: true, listed: cands.length, soon: soon.length, on_board: all.length, added, full, unread: failed, ...st, ...g };
}

// ---------- Polymarket ----------
const flips = (m: any, e: any) => { const o = (e.teams ?? []).map((x: any) => String(x.name)), t = o.length === 2 ? o : String(e.title ?? "").replace(/^.*?: /, "").split(/ vs\.? /); return t.length === 2 ? L.pair(m, t[0], t[1]) : null; };
export async function polyList(now: number) {
  const out: any[] = [], day = 864e5;
  for (const s of Object.keys(SERIES)) for (let off = 0; off < 1000; off += 100) { // an event ends a week after its match
    const d = await A.get(`${A.PM}/events?series_id=${s}&closed=false&limit=100&offset=${off}&order=id&ascending=true&end_date_min=${iso(now + 5 * day)}&end_date_max=${iso(now + 11 * day)}`, "polymarket");
    for (const e of d ?? []) out.push({ ...e, series: Number(s) }); if ((d ?? []).length < 100) break;
  }
  return out;
}
const espnDays = async (at: number[]) => { const out: L.Espn[] = [], days = [...new Set(at.map((t) => iso(t - 5 * HOUR).slice(0, 10).replaceAll("-", "")))].slice(0, 6); for (const d of days) for (const t of ["atp", "wta"]) out.push(...L.espnMatches(await A.get(`${ES}${t}/scoreboard?dates=${d}`, "espn").catch(() => null), t.toUpperCase())); return out; };
async function extras() {
  if (!await claim("tennis:extras", 200)) return { ok: true, skipped: "already running" };
  const now = Date.now(), ts = iso(now), all = await board(), up = () => all.filter((m) => until(m, now) > 0), evs = (await polyList(now)).filter((e) => Date.parse(e.startTime ?? "") > now), used = new Set<string>(), hit = new Map<number, any>();
  for (const m of up()) { const e = evs.filter((x) => Math.abs(Date.parse(x.startTime) - Date.parse(m.commence_time)) < 30 * HOUR && flips(m, x)).sort((x, y) => Math.abs(Date.parse(x.startTime) - Date.parse(m.commence_time)) - Math.abs(Date.parse(y.startTime) - Date.parse(m.commence_time)))[0]; if (e) { hit.set(m.id, e); used.add(e.id); } }
  // matches only Polymarket has: tour ones ESPN also lists (its list says which tour it is). ITF and Challenger matches come from Kalshi.
  const alone = evs.filter((e) => !used.has(e.id) && SERIES[e.series].tour !== "ITF" && Date.parse(e.startTime) - now < L.AHEAD[0] * HOUR), esp = alone.length ? await espnDays(alone.map((e) => Date.parse(e.startTime))) : [], fresh: { x: any; e: any }[] = [];
  for (const e of alone) {
    const S = SERIES[e.series], o = (() => { try { return JSON.parse((e.markets ?? []).find((k: any) => k.sportsMarketType === "moneyline")?.outcomes ?? "[]"); } catch { return []; } })(); if (o.length !== 2) continue;
    const x = { home: String(o[0]), away: String(o[1]), at: Date.parse(e.startTime) }, es = L.espnFor({ ...x, commence_time: iso(x.at) }, esp); if (!es || known(all, x)) continue;
    fresh.push({ e, x: { ...x, ext: `pm:${e.slug}`, kalshi: null, info: { tour: S.dbl ? "Doubles" : es.tour, women: S.women, dbl: S.dbl, comp: es.comp, rnd: es.rnd, bo: 3, esp: es.id, etour: es.tour.toLowerCase(), pm: e.id } } });
  }
  const px = await A.books([...hit.values(), ...fresh.map((f) => f.e)].flatMap((e) => e.markets ?? [])), rowsOf = (m: any, e: any) => L.preRows(m, L.polyQuotes(m, e.markets ?? [], px), "Polymarket", ts);
  let added = 0; for (const f of fresh) { const m = await add(all, f.x, (y) => rowsOf(y, f.e), ts, (y) => L.winAsks(y, L.polyQuotes(y, f.e.markets ?? [], px))); if (m) { hit.set(m.id, f.e); added++; } }
  const rows: L.Row[] = [];
  for (const m of up()) { const e = hit.get(m.id); if (!e) continue; if (m.info?.pm !== e.id) await patch(m, { pm: e.id }); const r = rowsOf(m, e); rows.push(...r); if (!m.info?.main) await price(m, r, ts); }
  return { ok: true, listed: evs.length, matched: hit.size, added, ...(await store(up().map((m) => m.id), rows, 1)) };
}

// ---------- the sportsbooks, for what neither exchange has ----------
async function odds(path: string, params: Record<string, string> = {}) {
  const key = Deno.env.get("ODDS_API_KEY"); if (!key) throw new Error("odds feed not configured");
  const r = await fetch(`${OA}${path}?${new URLSearchParams({ apiKey: key, ...params })}`), cost = Number(r.headers.get("x-requests-last") ?? 0), left = r.headers.get("x-requests-remaining");
  if (cost) { await db.rpc("add_api_usage", { p_credits: cost }); await db.rpc("add_sport_props_usage", { p_sport: KEY, p_credits: cost }); }
  if (left) await db.from("sync_state").upsert({ key: "americanfootball_nfl", requests_remaining: left });
  if (!r.ok) { await r.body?.cancel(); if (r.status === 404 || r.status === 422) return { data: null, cost }; throw new Error(`odds ${r.status}`); }
  return { data: await r.json(), cost };
}
async function room(want: number) {
  const set = await conf(), day = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const { data: u } = await db.from("api_usage_sport").select("props").eq("day", day).eq("sport", KEY).maybeSingle(), { data: st } = await db.from("sync_state").select("requests_remaining").eq("key", "americanfootball_nfl").maybeSingle();
  if (Number((u as any)?.props ?? 0) + want > set.credits) return false;
  return !((st as any)?.requests_remaining && Number((st as any).requests_remaining) - want < set.reserve);
}
const feedOdds = (sport: string, keys: string[]) => odds(`/sports/${sport}/odds`, { bookmakers: L.BOOKS.join(","), markets: L.FEED.filter(([k]) => keys.includes(k)).map(([, f]) => f).join(","), oddsFormat: "decimal", dateFormat: "iso" });
async function feed() {
  const now = Date.now(), ts = iso(now), all = await board(); let spent = 0, added = 0, asked = 0; const rows: L.Row[] = [], looked = new Set<number>();
  // free: the tournaments the feed has on, and their matches
  const sports = ((await odds("/sports")).data ?? []).filter((s: any) => /^tennis_(atp|wta)_/.test(s.key) && !s.has_outrights);
  for (const s of sports) {
    const evs = ((await odds(`/sports/${s.key}/events`, { dateFormat: "iso" })).data ?? []).filter((e: any) => { const h = (Date.parse(e.commence_time) - now) / HOUR; return h > 0 && h < 36; }); if (!evs.length) continue;
    const mine = evs.map((e: any) => ({ e, m: known(all, { home: e.home_team, away: e.away_team, at: Date.parse(e.commence_time) }) })), old = await picksOf(mine.filter((x: any) => x.m).map((x: any) => x.m.id));
    const lacks = (m: any) => L.FEED.map(([k]) => k).filter((k) => !old.some((r) => r.match_id === m.id && r.market_key === k && r.active && tier(r.book) < 2)), want = [...new Set<string>(mine.flatMap((x: any) => (x.m ? lacks(x.m) : ["h2h", "game_spreads", "total_games"])))];
    if (!want.length || !(await room(want.length))) continue;
    asked++; const d = await feedOdds(s.key, want); spent += d.cost; let esp: L.Espn[] | null = null;
    for (const { e, m: had } of mine) {
      const q = (d.data ?? []).find((x: any) => x.id === e.id); let m = had; if (!q) continue;
      if (!m) { // on neither exchange: only with ESPN's match to settle it
        const x = { home: e.home_team, away: e.away_team, at: Date.parse(e.commence_time) }; esp ??= await espnDays(evs.map((y: any) => Date.parse(y.commence_time))); const es = L.espnFor({ ...x, commence_time: e.commence_time }, esp); if (!es) continue;
        m = await add(all, { ...x, ext: `odds:${e.id}`, kalshi: null, info: { tour: es.tour, women: es.tour === "WTA", dbl: false, comp: es.comp, rnd: es.rnd, bo: 3, esp: es.id, etour: es.tour.toLowerCase() } }, (y) => L.bookRows(y, q, ["h2h"], ts), ts); if (!m) continue; added++;
      }
      const r = L.bookRows(m, q, had ? lacks(m) : want, ts); rows.push(...r); looked.add(m.id); if (!m.info?.main && !m.info?.pm) await price(m, r, ts); if (m.info?.oa !== s.key) await patch(m, { oa: s.key });
    }
  }
  return { ok: true, tournaments: sports.length, asked, credits: spent, added, ...(await store([...looked], rows, 2)) };
}

// ---------- cash out: these picks' prices again ----------
async function refresh(body: any) {
  const ids = (Array.isArray(body.outcome_ids) ? body.outcome_ids : []).map(Number).filter(Number.isFinite).slice(0, 50); if (!ids.length) return { ok: true, n: 0 };
  const { data, error } = await db.from("outcomes").select(`id,match_id,market_key,sel_key,book,ext,side,result,updated_at,matches!inner(${COLS},sport_key)`).in("id", ids).eq("matches.sport_key", KEY).neq("book", "Kalshi").neq("market_key", "live"); must({ error }, "read picks");
  const outs = ((data ?? []) as any[]).filter((o) => o.result == null && Date.now() - Date.parse(o.updated_at) > 10e3), put = async (o: any, p: number | null) => must(await db.from("outcomes").update({ ...(p ? { price: Math.round(p * 1e4) / 1e4 } : {}), active: !!p, updated_at: iso(Date.now()) }).eq("id", o.id), "write price");
  const poly = outs.filter((o) => o.book === "Polymarket"), mks = await A.polyMarkets(poly.map((o) => o.ext.slice(3))), px = await A.books([...mks.values()]);
  for (const o of poly) { const mk = mks.get(o.ext.slice(3)), b = px.get(o.ext.slice(3)), v = b && L.twoPx(b.bid, b.ask)[o.side as "yes" | "no"]; await put(o, mk && !mk.closed && mk.acceptingOrders !== false && v && L.okPx(v) ? 1 / v.ask! : null); }
  // sportsbook picks: only before the start, one request a tournament
  const games = new Map<string, any[]>(); for (const o of outs) if (o.book !== "Polymarket") { const k = Date.parse(o.matches.commence_time) > Date.now() && o.matches.info?.oa ? o.matches.info.oa : ""; (games.get(k) ?? games.set(k, []).get(k)!).push(o); }
  for (const [sport, l] of games) {
    const keys = [...new Set(l.map((o) => o.market_key))], d = sport && (await room(keys.length)) ? (await feedOdds(sport, keys)).data ?? [] : [], ts = iso(Date.now());
    for (const o of l) { const q = d.find((e: any) => L.pair(o.matches, e.home_team, e.away_team)); await put(o, q ? L.bookRows({ ...o.matches, id: o.match_id }, q, keys, ts).find((r) => r.sel_key === o.sel_key)?.price ?? null : null); }
  }
  return { ok: true, n: outs.length };
}

// ---------- results ----------
async function grade(begun: any[], ts: string) {
  if (!begun.length) return { on: 0, graded: 0, settled: 0 };
  const now = Date.now(), ids = begun.map((m) => m.id), open = new Map<number, any>(); let graded = 0, settled = 0;
  for (const tbl of ["bets", "parlay_legs"]) for (const c of A.chunks(ids, 100)) {
    const { data, error } = await db.from(tbl).select("outcome_id, outcomes!inner(id,match_id,market_key,label,point,book,ext,side,result)").in("match_id", c).in("status", ["pending", "cashed"]).neq("outcomes.market_key", "live").is("outcomes.result", null).limit(1000); must({ error }, `read ${tbl}`); // live bets are graded by the live function
    for (const b of data ?? []) open.set((b as any).outcomes.id, (b as any).outcomes);
  }
  const mine = [...open.values()], kal = await A.byTicker(mine.filter((o) => o.book === "Kalshi" && o.ext).map((o) => o.ext));
  const pm = await A.polyMarkets(mine.filter((o) => o.book === "Polymarket" && o.ext).map((o) => o.ext.slice(3)));
  // the score: Kalshi's official one, else ESPN's, else Polymarket's
  const more = begun.filter((m) => !m.now), esp = more.some((m) => m.info?.esp || !m.info?.ml) ? await espnDays(more.map((m) => Date.parse(m.commence_time))) : [], evs = new Map((await A.polyEvents(more.filter((m) => m.info?.pm && !m.info?.ml).map((m) => m.info.pm))).map((e: any) => [String(e.id), e]));
  for (const m of begun) {
    const age = now - Date.parse(m.commence_time), late = age > 10 * 864e5, e = m.now ? null : esp.find((x) => x.id === m.info?.esp) ?? L.espnFor(m, esp), pe = evs.get(String(m.info?.pm));
    let s: L.Score | null = m.now ?? (e ? (L.pair(m, e.home, e.away) === "swap" ? L.flipScore(e.score) : e.score) : pe ? L.polyScore(pe, flips(m, pe) === "swap") : null) ?? m.info?.sc ?? null, results: { id: number; result: string }[] = [], bets = mine.filter((o) => o.match_id === m.id);
    if (s?.st === "post" && !s.win && s.how !== "off") { // over, and the feed didn't say who won: the winner market does, else the sets
      const ml = pe && L.polyResult((pe.markets ?? []).find((k: any) => k.sportsMarketType === "moneyline"), "yes"), n = L.setsWon(s, true), h = ml === "won" || ml === "lost" ? (ml === "won") === (flips(m, pe) === "same") : n.h !== n.a ? n.h > n.a : null;
      if (h != null) s = { ...s, win: h ? "h" : "a" };
    }
    for (const o of bets) {
      let r = o.book === "Kalshi" ? L.kalshiResult(kal.get(o.ext), o.side) : o.book === "Polymarket" ? L.polyResult(pm.get(String(o.ext).slice(3)), o.side) : s ? L.bookResult(o, m, s) : null;
      if (!r && late) r = "void"; // nothing settled it ten days after the start: the stake goes back
      if (r) results.push({ id: o.id, result: r });
    }
    if (results.length) {
      must(await db.rpc("set_outcome_results", { p_results: results }), "results");
      const { data, error } = await db.rpc("apply_outcome_results", { p_match: m.id }); must({ error }, "pay"); graded += Number(data ?? 0);
    }
    const over = s?.st === "post" && (s.win || s.how === "off");
    if ((over || late) && results.length === bets.length) {
      const n = s ? L.setsWon(s, s.how === "") : { h: 0, a: 0 }, w = s?.win ? (s.win === "h" ? m.home : m.away) : null, won = !!w && s?.how !== "off";
      const note = won ? `${w} won${s!.h.length ? ` ${L.scoreText(s!, s!.win)}` : ""}${s!.how === "ret" ? ", the other player retired" : ""}` : "Not played: bets refunded";
      await patch(m, { sc: s, note }, { status: won ? "settled" : "void", result: won ? (s!.win === "h" ? "home" : "away") : null, home_score: won ? n.h : null, away_score: won ? n.a : null, settled_at: ts }); settled++;
    } else if (s) await patch(m, { sc: s });
  }
  return { on: begun.length, graded, settled };
}

Deno.serve(async (req) => {
  const body = await req.json().catch(() => ({}));
  try { return Response.json(await (body.action === "extras" ? extras() : body.action === "feed" ? feed() : body.action === "refresh" ? refresh(body) : sync(body))); }
  catch (e) {
    const msg = String((e as Error)?.message ?? e).replace(/apiKey=[^&\s]+/g, "apiKey=…"); await db.from("sync_state").upsert({ key: KEY, last_error: msg });
    return Response.json({ ok: false, error: msg }, { status: 500 });
  }
});
