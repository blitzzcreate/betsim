// BetSim golf: the week's tournaments on six tours, and TGL team matches. Every price is a real one; nothing is made up.
//  - action "sync" (cron, every 5 minutes): tournaments starting within 9 days that Kalshi (a regulated US exchange) or Polymarket trades and
//    ESPN has on its schedule, with what each pick costs there: the winner, top 5 to 40, the cut, matchups, round scores and extras.
//    Kalshi first; Polymarket (read every 15 minutes) for the markets Kalshi hasn't got. Then grading and finishing.
//  - action "live" (cron, every minute; returns at once when nothing is on): Kalshi's in-game prices for the tournaments and TGL matches in
//    progress, and ESPN's leaderboard into golf_board. Bets on those prices are placed and graded by the live function, like any live bet.
//  - action "feed" (cron, twice a day): a major neither exchange lists yet, from the sportsbooks (Odds API, 1 credit a major). These are
//    futures rows; they are graded here from ESPN's official winner.
//  - action "refresh" {outcome_ids}: reads Polymarket picks again, for a cash out (Kalshi's are the live function's).
// A pick settles where its price came from: Kalshi's or Polymarket's own result for that market.
// matches: home is the tournament, away the tour (info.kind 'field'), or the two teams of a TGL match (info.kind 'tgl').
import { createClient } from "npm:@supabase/supabase-js@2";
import * as L from "./lib.ts";

const K = "https://api.elections.kalshi.com/trade-api/v2", PM = "https://gamma-api.polymarket.com", OA = "https://api.the-odds-api.com/v4", ES = "https://site.api.espn.com/apis/site/v2/sports/golf", KEY = "golf";
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const DAY = 864e5, AHEAD = 9 * DAY, LATE = 12 * DAY;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const iso = (t: number) => new Date(t).toISOString();
const must = ({ error }: any, what: string) => { if (error) throw new Error(`${what}: ${error.message}`); };
const chunks = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const COLS = "id,home,away,commence_time,status,external_id,league,info,kalshi";

async function get(url: string, who: string): Promise<any> {
  for (let i = 0; ; i++) {
    const r = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "BetSim/1.0 (play-money simulator)" } });
    if (r.ok) return await r.json();
    await r.body?.cancel();
    if (r.status === 404) return null;
    if (i >= 7 || (r.status !== 429 && r.status < 500)) throw new Error(`${who} ${r.status}`);
    await sleep(Math.min(6000, Math.max(400 * 2 ** i, 1000 * Number(r.headers.get("x-ratelimit-reset") ?? 0)) + Math.random() * 400)); // Kalshi says when it will answer again
  }
}
async function openMarkets(series: string) {
  const out: any[] = []; let cur = "";
  for (let i = 0; i < 6; i++) { const d = await get(`${K}/markets?series_ticker=${series}&status=open&limit=1000${cur ? `&cursor=${cur}` : ""}`, "kalshi"); out.push(...(d?.markets ?? [])); cur = d?.cursor ?? ""; if (!cur) break; }
  await sleep(150);
  return out;
}
async function byTicker(t: string[]) { const got = new Map<string, any>(); for (const c of chunks([...new Set(t)], 50)) for (const mk of (await get(`${K}/markets?tickers=${c.map(encodeURIComponent).join(",")}&limit=100`, "kalshi"))?.markets ?? []) got.set(mk.ticker, mk); return got; }
const ymd = (t: number) => iso(t).slice(0, 10).replaceAll("-", "");
const schedule = async (es: string, now: number, back = 5) => L.calendar(await get(`${ES}/${es}/scoreboard?dates=${ymd(now - back * DAY)}-${ymd(now + 14 * DAY)}`, "espn"));
const leaders = async (esp: string) => { const [lg, id] = esp.split("/"); return L.leaderboard(await get(`${ES}/leaderboard?league=${lg}&event=${id}`, "espn")); };
const codeOf = (event: string) => L.eventOf(event)?.code ?? "";
const oneOf = <T,>(m: Map<string, T[]>, k: string) => m.get(k) ?? m.set(k, []).get(k)!;

async function openMatches() { const { data, error } = await db.from("matches").select(COLS).eq("sport_key", KEY).eq("source", "odds_api").eq("status", "open"); must({ error }, "read matches"); return (data ?? []) as any[]; }
// the picks of these matches that aren't live ones, by match and sel_key
async function stored(ids: number[]) {
  const old = new Map<string, any>();
  for (const c of chunks(ids, 20)) for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("outcomes").select("id,match_id,market_key,label,player,point,sel_key,price,active,book,ext,side,result").in("match_id", c).neq("market_key", "live").order("id").range(from, from + 999); must({ error }, "read picks");
    for (const r of data ?? []) old.set(`${r.match_id}|${r.sel_key}`, r); if ((data ?? []).length < 1000) break;
  }
  return old;
}
// Write only the picks that changed (every write marks a pick as changed for the app); picks no longer for sale stop being offered
async function store(rows: L.Row[], old: Map<string, any>) {
  const keep = new Set(rows.map((r) => `${r.match_id}|${r.sel_key}`));
  const write = rows.filter((r) => { const o = old.get(`${r.match_id}|${r.sel_key}`); return !o || (o.result == null && (!o.active || o.ext !== r.ext || Math.round(Number(o.price) * 1000) !== Math.round(r.price * 1000))); });
  for (const c of chunks(write, 400)) must(await db.from("outcomes").upsert(c, { onConflict: "match_id,sel_key" }), "write picks");
  const gone = [...old.entries()].filter(([k, r]) => r.active && !keep.has(k)).map(([, r]) => r.id);
  for (const c of chunks(gone, 300)) must(await db.from("outcomes").update({ active: false }).in("id", c), "pull picks");
  return { written: write.length, pulled: gone.length };
}

// ---------- before the start ----------
// Polymarket's open golf events, ten at a time: a busy week has dozens with over a hundred golfers each
async function polyEvents() {
  const out: { tour: string; name: string; key: string; mks: any[]; end: string | null }[] = [];
  for (let off = 0; off < 200; off += 10) {
    const d = (await get(`${PM}/events?tag_slug=golf&closed=false&limit=10&offset=${off}&order=id&ascending=true`, "polymarket")) ?? [];
    for (const e of d) { const x = L.polyEvent(String(e.title ?? "")); if (x) out.push({ ...x, end: e.endDate ?? null, mks: (e.markets ?? []).map((m: any) => ({ id: m.id, active: m.active, closed: m.closed, acceptingOrders: m.acceptingOrders, groupItemTitle: m.groupItemTitle, bestAsk: m.bestAsk, bestBid: m.bestBid })) }); }
    if (d.length < 10) break;
  }
  return out;
}
async function sync() {
  const now = Date.now(), ts = iso(now), min = new Date(now).getUTCMinutes(), hourly = min < 5, quarter = min % 15 < 5, all = await openMatches();
  const begun = all.filter((m) => Date.parse(m.commence_time) <= now), errors: string[] = [], note = (w: string, e: unknown) => errors.push(`${w}: ${String((e as Error)?.message ?? e)}`);
  // 1. betting at these prices closes at the first tee time
  if (begun.length) must(await db.from("outcomes").update({ active: false }).in("match_id", begun.map((m) => m.id)).neq("market_key", "live").eq("active", true), "close");

  // 2. what the exchanges trade: tournaments by tour and code. A tour with nothing on the board is looked at once an hour.
  const upTours = new Set(all.filter((m) => m.info?.kind === "field" && Date.parse(m.commence_time) > now).map((m) => m.info.tour));
  type Cand = { tour: L.Tour; names: string[]; code: string | null; end: string | null }; const cands: Cand[] = [], wins = new Map<string, any[]>(), failed = new Set<string>();
  for (const t of L.TOURS) if (hourly || upTours.has(t.id)) {
    let list: any[]; try { list = await openMarkets(t.win); } catch (e) { failed.add(`${t.id}|golf_winner`); note(t.win, e); continue; }
    const by = new Map<string, any[]>(); for (const m of list) oneOf(by, codeOf(m.event_ticker)).push(m);
    wins.set(t.id, [...by.values()].flat());
    for (const [code, l] of by) { const end = l[0].expected_expiration_time ?? null, at = Date.parse(end ?? ""); if (!code || !(at > now - DAY && at < now + AHEAD + 5 * DAY)) continue;
      const name = /^If .+? wins the (?:the )?(.+?), then/i.exec(l[0].rules_primary ?? "")?.[1] ?? String(l[0].title ?? "").split(":")[0]; cands.push({ tour: t, names: [name.trim(), String(l[0].title ?? "").split(":")[0].trim()], code, end }); }
  }
  let poly: Awaited<ReturnType<typeof polyEvents>> | null = null;
  if (quarter && (hourly || upTours.size)) { try { poly = await polyEvents(); } catch (e) { note("polymarket", e); } }
  for (const p of poly ?? []) if (p.key === "golf_winner") { const t = L.tourOf(p.tour)!; if (!cands.some((c) => c.tour === t && c.names.some((n) => L.sameEvent(n, p.name)))) cands.push({ tour: t, names: [p.name], code: null, end: p.end }); }

  // 3. each one's place in ESPN's schedule: without a start time it isn't offered
  let added = 0; const cal = new Map<string, L.Cal[]>();
  for (const c of cands) {
    let m = all.find((x) => x.info?.tour === c.tour.id && c.code && x.kalshi === c.code) ?? all.find((x) => x.info?.tour === c.tour.id && L.sameEvent(c.names[0], x.home) && (!c.end || Math.abs(Date.parse(x.info.ends) - Date.parse(c.end)) < 4 * DAY));
    if (m) { if (c.code && !m.kalshi) { must(await db.from("matches").update({ kalshi: c.code }).eq("id", m.id), "link"); m.kalshi = c.code; } continue; }
    if (!cal.has(c.tour.id)) { try { cal.set(c.tour.id, await schedule(c.tour.es, now)); } catch (e) { note(`espn ${c.tour.id}`, e); cal.set(c.tour.id, []); } }
    const e = L.linkEvent(c.names, c.end, cal.get(c.tour.id)!); if (!e) continue;
    const esp = `${c.tour.es}/${e.id}`, l = await leaders(esp).catch(() => null), at = L.startsAt(l, e); if (Date.parse(at) <= now || Date.parse(at) > now + AHEAD || l?.off) continue;
    // priced, or it isn't put on the board
    const w = L.board(0, L.kalshiPicks((wins.get(c.tour.id) ?? []).filter((x) => c.code && codeOf(x.event_ticker) === c.code)), "Kalshi", ts), pw = (poly ?? []).find((p) => p.tour === c.tour.id && p.key === "golf_winner" && L.sameEvent(p.name, c.names[0]));
    if (w.length < 2 && L.board(0, L.polyPicks("golf_winner", pw?.mks ?? []), "Polymarket", ts).length < 2) continue;
    const info = { kind: "field", tour: c.tour.id, esp, ends: e.end, ...facts(l) };
    const { data, error } = await db.from("matches").upsert({ sport: "Golf", league: c.tour.name, home: e.name, away: c.tour.name, status: "open", source: "odds_api", external_id: `golf:${esp}`, kalshi: c.code, sport_key: KEY, commence_time: at, info, odds_home: 1.01, odds_away: 1.01, bookmaker: w.length >= 2 ? "Kalshi" : "Polymarket", odds_updated_at: ts }, { onConflict: "external_id" }).select(COLS).single();
    must({ error }, "add tournament"); m = data; if (m.status === "open") { all.push(m); added++; }
  }
  let up = all.filter((m) => m.info?.kind === "field" && Date.parse(m.commence_time) > now);
  // the first tee time, once the groups are out (checked every 15 minutes in the last three days, hourly before)
  for (const m of up) if (quarter && (hourly || Date.parse(m.commence_time) - now < 3 * DAY)) {
    try { const l = await leaders(m.info.esp); if (!l) continue; if (l.off) { await refund(m.id); must(await db.from("matches").update({ status: "void", settled_at: ts }).eq("id", m.id), "off"); m.status = "void"; continue; }
      const at = l.tee ?? m.commence_time, info = { ...m.info, ends: l.end, ...facts(l) }; if (Date.parse(at) !== Date.parse(m.commence_time) || JSON.stringify(info) !== JSON.stringify(m.info)) { must(await db.from("matches").update({ commence_time: at, info }).eq("id", m.id), "tee time"); Object.assign(m, { commence_time: at, info }); } }
    catch (e) { note(m.home, e); }
  }
  up = up.filter((m) => m.status === "open");
  // 4. prices. A series that can't be read keeps its picks as they are until the next run.
  const tours = new Set(up.filter((m) => m.kalshi).map((m) => m.info.tour)), mks: any[] = [...wins.values()].flat();
  for (const id of tours) for (const [s, k] of L.tourOf(id)!.more) { try { mks.push(...await openMarkets(s)); } catch (e) { failed.add(`${id}|${k.t}`); note(s, e); } }
  const byCode = new Map<string, any[]>(); for (const mk of mks) oneOf(byCode, codeOf(mk.event_ticker)).push(mk);
  const old = await stored(up.map((m) => m.id)), rows: L.Row[] = [];
  for (const m of up) {
    const mine = [...old.values()].filter((r) => r.match_id === m.id), on = mine.filter((r) => r.active), was = new Map(on.map((r) => [r.market_key as string, r.book as string]));
    const asRow = (r: any): L.Row => ({ ...r, price: Number(r.price), active: true, updated_at: ts }), held = (r: any) => [...failed].some((f) => { const [t, k] = f.split("|"); return t === m.info.tour && r.market_key.startsWith(k); });
    const kal = [...L.board(m.id, L.kalshiPicks(m.kalshi ? byCode.get(m.kalshi) ?? [] : []), "Kalshi", ts, new Set(on.map((r) => r.sel_key))), ...on.filter((r) => r.book === "Kalshi" && held(r)).map(asRow)];
    // Polymarket's picks stay as they are between its looks
    const pol = poly ? poly.filter((p) => p.tour === m.info.tour && L.sameEvent(p.name, m.home) && (!p.end || Math.abs(Date.parse(p.end) - Date.parse(m.info.ends)) < 4 * DAY)).flatMap((p) => L.board(m.id, L.polyPicks(p.key, p.mks), "Polymarket", ts)) : on.filter((r) => r.book === "Polymarket").map(asRow);
    rows.push(...L.choose(kal, pol, was).map((r) => { const { id: _i, result: _r, ...x } = r as any; return x as L.Row; }));
  }
  const st = await store([...new Map(rows.map((r) => [`${r.match_id}|${r.sel_key}`, r])).values()], old);
  if (up.length) must(await db.from("matches").update({ odds_updated_at: ts }).in("id", up.map((m) => m.id)), "stamp");

  const tgl = await tglSync(all, now, ts, hourly).catch((e) => (note("tgl", e), { matches: 0 }));
  const g = await grade(await openMatches(), now, ts);
  await db.from("sync_state").upsert({ key: KEY, last_ok_at: ts, last_error: errors.length ? errors.join(" | ").slice(0, 900) : null });
  return { ok: true, tournaments: up.length, on: begun.length, added, ...st, tgl, ...g, ...(errors.length ? { errors } : {}) };
}
const facts = (l: L.Lead | null) => (l ? { ...(l.course ? { course: l.course, place: l.place } : {}), major: l.major, tee: !!l.tee, ...(l.rows.length ? { field: l.rows.length } : {}) } : {});
// a tournament that won't be played gives every stake back
async function refund(id: number) {
  must(await db.from("outcomes").update({ active: false }).eq("match_id", id).eq("active", true), "close");
  await pay(id, [...(await betOn([id])).keys()].map((o) => ({ id: o, result: "void" })));
}
async function pay(id: number, results: { id: number; result: string }[]) {
  if (!results.length) return 0;
  must(await db.rpc("set_outcome_results", { p_results: results }), "results");
  const { data, error } = await db.rpc("apply_outcome_results", { p_match: id }); must({ error }, "pay"); return Number(data ?? 0);
}

// TGL: two teams of golfers indoors, two hours, no draw. ESPN has the start; Kalshi's own dates are the fallback.
async function tglSync(all: any[], now: number, ts: string, hourly: boolean) {
  const by = new Map<string, any[]>(); for (const mk of await openMarkets(L.TGL)) oneOf(by, mk.event_ticker).push(mk);
  let cal: any[] | null = null; const rows: L.Row[] = [], up: any[] = [];
  for (const [ev, mks] of by) {
    let m = all.find((x) => x.external_id === ev); const guess = Date.parse(mks[0].expected_expiration_time) - 3 * 3600e3; if (!(guess > now - DAY && guess < now + 21 * DAY)) continue;
    if (!m || (hourly && Date.parse(m.commence_time) > now)) {
      const t = /wins the (.+?) vs\.? (.+?) professional/i.exec(mks[0].rules_primary ?? ""), names = mks.map((x) => String(x.yes_sub_title)); if (names.length !== 2) continue;
      const home = m?.home ?? names.find((n) => t && L.sameClub(n, t[1])) ?? names[0], away = names.find((n) => !L.sameClub(n, home))!; if (!away) continue;
      cal ??= (await get(`${ES}/tgl/scoreboard?dates=${ymd(now - DAY)}-${ymd(now + 21 * DAY)}`, "espn").catch(() => null))?.events ?? [];
      const e = cal!.find((x: any) => { const n = String(x.name).split(/ vs\.? /); return n.length === 2 && Math.abs(Date.parse(x.date) - guess) < 1.5 * DAY && ((L.sameClub(n[0], home) && L.sameClub(n[1], away)) || (L.sameClub(n[0], away) && L.sameClub(n[1], home))); });
      const at = iso(e ? Date.parse(e.date) : guess), info = { kind: "tgl", tour: "tgl", ...(e ? { esp: `tgl/${e.id}` } : {}) };
      if (!m) {
        if (Date.parse(at) <= now || Date.parse(at) > now + 14 * DAY || !L.tglRows(0, L.tglPicks(home, away, mks), ts).length) continue;
        const { data, error } = await db.from("matches").insert({ sport: "Golf", league: "TGL", home, away, status: "open", source: "odds_api", external_id: ev, kalshi: ev, sport_key: KEY, commence_time: at, info, odds_home: 1.01, odds_away: 1.01, bookmaker: "Kalshi", odds_updated_at: ts }).select(COLS).single(); must({ error }, "add match"); m = data; all.push(m);
      } else if (e && Date.parse(at) !== Date.parse(m.commence_time)) { must(await db.from("matches").update({ commence_time: at, info: { ...m.info, ...info } }).eq("id", m.id), "start"); m.commence_time = at; }
    }
    if (Date.parse(m.commence_time) <= now) continue;
    up.push(m); const r = L.tglRows(m.id, L.tglPicks(m.home, m.away, mks), ts); rows.push(...r);
    if (r.length === 2) must(await db.from("matches").update({ odds_home: r[0].price, odds_away: r[1].price, odds_updated_at: ts }).eq("id", m.id), "match odds");
  }
  // a match Kalshi has stopped listing before its start isn't offered either
  const ids = [...new Set([...up, ...all.filter((m) => m.info?.kind === "tgl" && Date.parse(m.commence_time) > now)].map((m) => m.id))];
  return { matches: up.length, ...(await store(rows, await stored(ids))) };
}

// ---------- results ----------
// the picks someone bet on, still without a result (live bets are graded by the live function)
async function betOn(ids: number[]) {
  const open = new Map<number, any>();
  for (const tbl of ["bets", "parlay_legs"]) {
    const { data, error } = await db.from(tbl).select("outcome_id, outcomes!inner(id,match_id,market_key,label,book,ext,side,result)").in("match_id", ids).in("status", ["pending", "cashed"]).neq("market_key", "live").is("outcomes.result", null).limit(3000); must({ error }, `read ${tbl}`);
    for (const b of data ?? []) open.set((b as any).outcomes.id, (b as any).outcomes);
  }
  return open;
}
async function grade(all: any[], now: number, ts: string) {
  if (!all.length) return { graded: 0, settled: 0 };
  const open = await betOn(all.map((m) => m.id)); let graded = 0, settled = 0;
  // a TGL match is over when its winner's market is, bet on or not
  const tgl = all.filter((m) => m.info?.kind === "tgl" && Date.parse(m.commence_time) <= now); let win: any[] = [];
  if (tgl.length) { const { data, error } = await db.from("outcomes").select("id,match_id,label,book,ext,side,result").in("match_id", tgl.map((m) => m.id)).eq("market_key", "h2h"); must({ error }, "read winners"); win = data ?? []; }
  const got = await byTicker([...open.values(), ...win].filter((o) => o.book === "Kalshi" && o.ext).map((o) => o.ext));
  const pm = new Map<string, any>(); for (const o of open.values()) if (o.book === "Polymarket") { const id = L.pmId(o.ext); if (!pm.has(id)) pm.set(id, await get(`${PM}/markets/${id}`, "polymarket").catch(() => null)); }
  const res = (o: any): L.Res => (o.book === "Kalshi" ? L.kalshiResult(got.get(o.ext), o.side) : o.book === "Polymarket" ? L.polyResult(pm.get(L.pmId(o.ext)), o.side) : null);
  for (const m of all) {
    const mine = [...open.values()].filter((o) => o.match_id === m.id), old = now - Date.parse(m.commence_time) > (m.info?.kind === "tgl" ? 7 * DAY : LATE), results: { id: number; result: string }[] = [];
    // nothing settled it long after the end: the stake goes back
    for (const o of mine) { const r = res(o) ?? (old ? "void" : null); if (r) results.push({ id: o.id, result: r }); }
    graded += await pay(m.id, results);
    if (Date.parse(m.commence_time) > now || results.length < mine.length) continue;
    if (m.info?.kind === "tgl") {
      const w = win.filter((o) => o.match_id === m.id).map((o) => ({ o, r: o.result ?? res(o) })); if (!old && !(w.length && w.every((x) => x.r))) continue;
      const won = w.find((x) => x.r === "won")?.o.label ?? null; must(await db.from("matches").update({ status: won ? "settled" : "void", result: won === m.home ? "home" : won === m.away ? "away" : null, home_score: m.info.h ?? null, away_score: m.info.a ?? null, settled_at: ts, info: { ...m.info, state: "post", winner: won } }).eq("id", m.id), "finish"); settled++;
    } else if (old || (m.info?.over && now - Date.parse(m.info.over) > 20 * 3600e3)) { // the final leaderboard stays on the board for most of a day
      must(await db.from("matches").update({ status: m.info?.off ? "void" : "settled", settled_at: ts }).eq("id", m.id), "finish"); settled++;
    }
  }
  return { graded, settled };
}

// ---------- in progress ----------
// The leaderboards, each with the golfers the exchanges spell differently ("Zachary Bauchou" is ESPN's Zach Bauchou), so a bet finds its line.
// A golfer who is out loses their market, so names found before are kept.
async function names(boards: Map<number, L.Line[]>, live: any[], ts: string) {
  if (!boards.size) return; const ids = [...boards.keys()], { data: was, error } = await db.from("golf_board").select("match_id,names").in("match_id", ids); must({ error }, "read board");
  for (const id of ids) {
    const rows = boards.get(id)!, espn = rows.map((r) => r[0]), known = { ...((was ?? []).find((b: any) => b.match_id === id)?.names ?? {}) } as Record<string, string>, have = new Set(espn);
    const { data: pre } = Object.keys(known).length ? { data: [] } : await db.from("outcomes").select("player").eq("match_id", id).in("market_key", ["golf_winner", "golf_top20", "golf_r1_lead"]).not("player", "is", null).limit(1000);
    for (const n of new Set<string>([...live.filter((r) => r.match_id === id && r.player).map((r) => r.player), ...(pre ?? []).map((r: any) => r.player)])) if (!have.has(n) && !known[n]) { const e = L.sameGolfer(n, espn); if (e) known[n] = e; }
    must(await db.from("golf_board").upsert({ match_id: id, at: ts, rows, names: known }), "leaderboard");
  }
}
async function live() {
  const now = Date.now(), ts = iso(now), on = (await openMatches()).filter((m) => Date.parse(m.commence_time) <= now && now - Date.parse(m.commence_time) < LATE); if (!on.length) return { ok: true, on: 0 };
  const errors: string[] = [], field = on.filter((m) => m.info?.kind === "field"), playing: any[] = [], boards = new Map<number, L.Line[]>();
  // the leaderboard, and a short version of it in matches.info for the list (written only when something in it moved)
  for (const m of field) {
    if (m.info.state === "post" && now - Date.parse(m.info.over) > 3600e3) continue;
    try { const l = await leaders(m.info.esp); if (l) {
        boards.set(m.id, l.rows);
        const info: any = { ...m.info, ...facts(l), state: l.off ? "post" : l.state, round: l.round, detail: l.detail, cut: l.cut, lead: l.rows.filter((r) => r[1]).slice(0, 5).map((r) => [r[0], r[1], r[2], r[3]]), winner: l.winner, ...(l.off ? { off: true } : {}) };
        if (info.state === "post") info.over ??= ts; else delete info.over;
        if (JSON.stringify(info) !== JSON.stringify(m.info)) { must(await db.from("matches").update({ info }).eq("id", m.id), "score"); m.info = info; } } }
    catch (e) { errors.push(`${m.home}: ${String((e as Error)?.message ?? e)}`); }
  }
  for (const m of field) if (m.kalshi && m.info.state !== "post") playing.push(m);
  // Kalshi, one list a market for every tournament of a tour at once; the slower markets every third minute
  const mks: any[] = [], read = new Set<string>(), third = new Date(now).getUTCMinutes() % 3 === 0;
  for (const t of L.TOURS) if (playing.some((m) => m.info.tour === t.id)) for (const [s, k] of [[t.win, { t: "golf_winner" }] as [string, L.Kind], ...t.more]) if (third || /^golf_(winner|top\d+|h2h)$/.test(k.t)) {
    try { mks.push(...await openMarkets(s)); read.add(s); } catch (e) { errors.push(`${s}: ${String((e as Error)?.message ?? e)}`); }
  }
  const byCode = new Map<string, any[]>(); for (const mk of mks) oneOf(byCode, codeOf(mk.event_ticker)).push(mk);
  const rows: any[] = []; for (const m of playing) rows.push(...L.liveRows(m.id, L.kalshiPicks(byCode.get(m.kalshi) ?? []), ts));
  await names(boards, rows, ts).catch((e) => errors.push(`leaderboard: ${String((e as Error)?.message ?? e)}`));
  // TGL: the two winners of each match, and ESPN's score
  const tgl = on.filter((m) => m.info?.kind === "tgl" && now - Date.parse(m.commence_time) < 6 * 3600e3);
  if (tgl.length) try {
    read.add(L.TGL); const by = new Map<string, any[]>(); for (const mk of await openMarkets(L.TGL)) oneOf(by, mk.event_ticker).push(mk);
    for (const m of tgl) rows.push(...L.liveRows(m.id, L.tglPicks(m.home, m.away, by.get(m.kalshi) ?? []), ts));
    const d = await get(`${ES}/tgl/scoreboard?dates=${ymd(now - DAY)}-${ymd(now + DAY)}`, "espn");
    for (const m of tgl) { const c = (d?.events ?? []).find((e: any) => `tgl/${e.id}` === m.info.esp)?.competitions?.[0]; if (!c) continue; const s = (t: string) => { const x = (c.competitors ?? []).find((k: any) => L.sameClub(k.team?.displayName ?? "", t)), v = Number(x?.score?.displayValue ?? x?.score); return Number.isFinite(v) ? v : null; };
      const info = { ...m.info, state: c.status?.type?.state === "post" ? "post" : "in", detail: c.status?.type?.state === "in" ? c.status.type.shortDetail ?? "" : "", h: s(m.home), a: s(m.away) }; if (JSON.stringify(info) !== JSON.stringify(m.info)) must(await db.from("matches").update({ info }).eq("id", m.id), "score"); }
  } catch (e) { errors.push(`tgl: ${String((e as Error)?.message ?? e)}`); }
  // only what moved is written: a field of 156 has hundreds of picks and most sit still from one minute to the next
  const old = new Map<string, any>(), ids = on.map((m) => m.id);
  for (let from = 0; ; from += 1000) { const { data, error } = await db.from("outcomes").select("id,match_id,sel_key,price,bid,active,ext").in("match_id", ids).eq("market_key", "live").is("result", null).order("id").range(from, from + 999); must({ error }, "read live"); for (const r of data ?? []) old.set(`${r.match_id}|${r.sel_key}`, r); if ((data ?? []).length < 1000) break; }
  const same = (a: any, b: any) => Math.abs(Number(a ?? 0) - Number(b ?? 0)) < 5e-4, key = (r: any) => `${r.match_id}|${r.sel_key}`, now_ = new Set(rows.map(key));
  const write = rows.filter((r) => { const o = old.get(key(r)); return o ? o.active !== r.active || (r.active && !(same(o.price, r.price) && same(o.bid, r.bid))) : r.active; });
  for (const c of chunks(write, 400)) must(await db.from("outcomes").upsert(c, { onConflict: "match_id,sel_key" }), "live picks");
  const still = [...old.entries()].filter(([k, r]) => r.active && r.ext && now_.has(k) && !write.some((w) => key(w) === k)).map(([, r]) => r.id); // unchanged, but seen just now
  for (const c of chunks(still, 300)) must(await db.from("outcomes").update({ updated_at: ts }).in("id", c), "seen");
  // a market Kalshi closed stops being offered, as does everything once the tournament is over
  const over = new Set(on.filter((m) => m.info?.state === "post").map((m) => m.id)), gone = [...old.entries()].filter(([k, r]) => r.active && !now_.has(k) && (over.has(r.match_id) || read.has(String(r.ext).split("-")[0]))).map(([, r]) => r.id);
  for (const c of chunks(gone, 300)) must(await db.from("outcomes").update({ active: false }).in("id", c), "live off");
  return { ok: true, on: on.length, picks: rows.length, offered: rows.filter((r) => r.active).length, written: write.length, pulled: gone.length, ...(errors.length ? { errors } : {}) };
}

// ---------- a major from the sportsbooks ----------
async function feed() {
  const now = Date.now(), ts = iso(now), out: Record<string, unknown> = {}, scrub = (e: unknown) => String((e as Error)?.message ?? e).replace(/apiKey=[^&\s]+/g, "apiKey=…");
  const { data: rows, error } = await db.from("matches").select("id,sport_key,external_id,commence_time,home").eq("source", "futures").eq("status", "open").in("sport_key", [...L.MAJORS.map((x) => x.key), ...L.MAJORS.map((x) => `golfx:major:${x.name}`)]); must({ error }, "read majors");
  const { data: cfg } = await db.from("app_config").select("key,value").in("key", ["golf_odds_api", "quota_reserve"]), conf = Object.fromEntries((cfg ?? []).map((r: any) => [r.key, Number(r.value)]));
  const { data: st } = await db.from("sync_state").select("requests_remaining").eq("key", "americanfootball_nfl").maybeSingle();
  const cal = L.calendar(await get(`${ES}/pga/scoreboard?dates=${ymd(now - 10 * DAY)}-${ymd(now + 14 * DAY)}`, "espn").catch(() => null));
  const key = Deno.env.get("ODDS_API_KEY"), buy = conf.golf_odds_api !== 0 && !!key && !(st?.requests_remaining && Number(st.requests_remaining) - 4 < (conf.quota_reserve ?? 1500)); let season: Set<string> | null = null, left: string | null = null, spent = 0;
  const odds = async (path: string, q: Record<string, string> = {}) => { const r = await fetch(`${OA}${path}?${new URLSearchParams({ apiKey: key!, ...q })}`), cost = Number(r.headers.get("x-requests-last") ?? 0); left = r.headers.get("x-requests-remaining") ?? left; spent += cost; if (cost) await db.rpc("add_api_usage", { p_credits: cost }); if (r.status === 404 || r.status === 422) return null; if (!r.ok) throw new Error(`odds ${r.status}`); return r.json(); };
  for (const M of L.MAJORS) try {
    const mine = (rows ?? []).filter((r: any) => r.sport_key === M.key), e = cal.find((c) => L.sameEvent(M.espn, c.name) >= 3), l = mine.length && e ? await leaders(`pga/${e.id}`).catch(() => null) : null;
    // graded from ESPN's official winner, who has to be one of the listed golfers (otherwise nothing is settled); everyone else loses,
    // including a golfer who didn't start
    for (const m of mine) {
      const begun = Date.parse(m.commence_time) <= now || (!!l && l.state !== "pre"); if (begun) must(await db.from("outcomes").update({ active: false }).eq("match_id", m.id).eq("active", true), "close");
      if (!l?.winner || !begun) continue; const { data: o, error } = await db.from("outcomes").select("id,label").eq("match_id", m.id).is("result", null).limit(1000); must({ error }, "read major");
      const w = L.sameGolfer(l.winner, (o ?? []).map((x: any) => x.label)); if (!w && (o ?? []).length) throw new Error(`winner "${l.winner}" is not among the listed golfers`); await pay(m.id, (o ?? []).map((x: any) => ({ id: x.id, result: w === x.label ? "won" : "lost" })));
      must(await db.from("matches").update({ status: "settled", settled_at: ts }).eq("id", m.id), "finish"); out[M.name] = `settled: ${l.winner}`;
    }
    if (out[M.name]) continue;
    // on Kalshi (sync-kalshi-futures writes golfx:major:...): the books' prices come down, the bets on them wait for the result
    if ((rows ?? []).some((r: any) => r.sport_key === `golfx:major:${M.name}`)) { for (const m of mine) must(await db.from("outcomes").update({ active: false }).eq("match_id", m.id).eq("active", true), "off"); out[M.name] = "on Kalshi"; continue; }
    if (!buy) { out[M.name] = "off"; continue; }
    season ??= new Set(((await odds("/sports")) ?? []).map((s: any) => s.key)); if (!season.has(M.key)) { out[M.name] = "not listed"; continue; } // the list is free
    const p = L.outrights((await odds(`/sports/${M.key}/odds`, { bookmakers: L.BOOKS.join(","), markets: "outrights", oddsFormat: "decimal", dateFormat: "iso" })) ?? [], now); if (!p) { out[M.name] = "no prices"; continue; }
    const starts = e ? L.startsAt(await leaders(`pga/${e.id}`).catch(() => null), e) : p.at; if (!(Date.parse(starts) > now)) { out[M.name] = "started"; continue; }
    const { data: m, error } = await db.from("matches").upsert({ source: "futures", external_id: p.id, sport_key: M.key, sport: "Golf", league: "Golf", home: M.title, away: "Golf futures", commence_time: starts, odds_home: 1.01, odds_away: 1.01, bookmaker: p.book, odds_updated_at: ts }, { onConflict: "external_id" }).select("id").single(); must({ error }, "major");
    for (const c of chunks(p.prices, 400)) must(await db.from("outcomes").upsert(c.map(([label, price]) => ({ match_id: m!.id, market_key: "outrights", label, player: null, point: null, price, book: p.book, sel_key: `outrights|${label}||`, active: true, updated_at: ts })), { onConflict: "match_id,sel_key" }), "major prices");
    must(await db.from("outcomes").update({ active: false }).eq("match_id", m!.id).eq("active", true).lt("updated_at", ts), "gone"); out[M.name] = p.prices.length;
  } catch (e) { out[M.name] = scrub(e); }
  if (left) await db.from("sync_state").upsert({ key: "americanfootball_nfl", requests_remaining: left });
  return { ok: true, credits: spent, majors: out };
}

// Polymarket picks read again for a cash out. Once play has started the price is only for that cash out: the pick isn't offered again.
async function refresh(body: any) {
  const ids = (Array.isArray(body.outcome_ids) ? body.outcome_ids : []).map(Number).filter(Number.isFinite).slice(0, 50); if (!ids.length) return { ok: true, n: 0 };
  const { data, error } = await db.from("outcomes").select("id,market_key,ext,side,result,matches!inner(sport_key,commence_time)").in("id", ids).eq("matches.sport_key", KEY).eq("book", "Polymarket"); must({ error }, "read picks"); let n = 0;
  for (const o of (data ?? []) as any[]) { if (o.result != null) continue;
    const q = L.polyQuote(await get(`${PM}/markets/${L.pmId(o.ext)}`, "polymarket"), o.side), ok = L.fair(o.market_key, q.ask, q.bid), ts = iso(Date.now()), begun = Date.parse(o.matches.commence_time) <= Date.now(); n++;
    if (begun) must(await db.rpc("cash_store", { p_rows: [{ outcome_id: o.id, book: "Polymarket", price: ok ? Math.round(1e4 / q.ask!) / 1e4 : null, reason: ok ? null : "no_line", detail: null }] }), "cash price");
    else must(await db.from("outcomes").update({ ...(ok ? { price: Math.round(1e4 / q.ask!) / 1e4 } : {}), active: ok, updated_at: ts }).eq("id", o.id), "write price"); }
  return { ok: true, n };
}

Deno.serve(async (req) => {
  const body = await req.json().catch(() => ({}));
  try { return Response.json(body.action === "live" ? await live() : body.action === "feed" ? await feed() : body.action === "refresh" ? await refresh(body) : await sync()); }
  catch (e) { return Response.json({ ok: false, error: String((e as Error)?.message ?? e).replace(/apiKey=[^&\s]+/g, "apiKey=…") }, { status: 500 }); }
});
