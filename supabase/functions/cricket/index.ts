// BetSim cricket: T20s, one-day matches and Tests, men's and women's. Every price is a real one; nothing is made up.
//  - action "sync" (cron, every 5 minutes): the matches Kalshi (a regulated US exchange) is trading and what each side costs
//    there. A Test has three sides: either team or the Draw. Totals, sixes, fours and team totals are written only while
//    Kalshi has them open. Then ESPN's scores for the matches on, and grading.
//  - action "feed" (cron, every 2 hours): what Kalshi doesn't list, from the sportsbooks (Odds API, a few credits): a Test's
//    winner with the draw, and a T20 or one-day match's total runs.
// Kalshi picks settle on Kalshi's own result for that market; sportsbook picks on ESPN's final score. A match with no result
// refunds its bets. Betting closes at the start: there is no in-play betting on cricket.
// matches.info holds what the app needs to show a match: format, competition, the live score, the toss and the result line.
import { createClient } from "npm:@supabase/supabase-js@2";
import * as L from "./lib.ts";

const K = "https://api.elections.kalshi.com/trade-api/v2", OA = "https://api.the-odds-api.com/v4", KEY = "cricket";
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const GATE = 1.10; // the sides of a market may cost at most this together
const BOOKS3 = ["draftkings", "fanduel", "betmgm", "betrivers", "williamhill", "unibet", "paddypower", "ladbrokes_uk", "sport888", "boylesports"];
const BOOKST = ["draftkings", "fanduel", "betmgm", "betrivers", "williamhill", "unibet", "bovada", "betonlineag", "paddypower", "betwhale"];
const must = ({ error }: any, what: string) => { if (error) throw new Error(`${what}: ${error.message}`); };
const chunks = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

async function kget(path: string): Promise<any> {
  for (let i = 0; ; i++) {
    const r = await fetch(K + path, { headers: { Accept: "application/json" } });
    if (r.ok) return await r.json();
    if (r.status === 404) return null;
    if (i >= 3 || (r.status !== 429 && r.status < 500)) throw new Error(`kalshi ${r.status} ${path.split("?")[0]}`);
    await sleep(500 * 2 ** i);
  }
}
async function openMarkets(series: string) {
  const out: any[] = []; let cursor = "";
  for (let i = 0; i < 5; i++) {
    const d = await kget(`/markets?series_ticker=${series}&status=open&limit=1000${cursor ? `&cursor=${cursor}` : ""}`);
    out.push(...(d?.markets ?? [])); cursor = d?.cursor ?? ""; if (!cursor) break;
  }
  return out;
}
// a match row always carries its winner's prices
const oddsOf = (rows: L.Row[], home: string, away: string, ts: string) => { const o = (l: string) => rows.find((r) => r.label === l)?.price ?? null; return { odds_home: o(home), odds_away: o(away), odds_draw: o("Draw"), bookmaker: rows[0]?.book ?? null, odds_updated_at: ts }; };
const byEvent = (mks: any[]) => { const m = new Map<string, any[]>(); for (const x of mks) (m.get(x.event_ticker) ?? m.set(x.event_ticker, []).get(x.event_ticker)!).push(x); return m; };
async function espnDay(day: string) {
  try {
    const r = await fetch(`https://site.api.espn.com/apis/personalized/v2/scoreboard/header?sport=cricket&dates=${day.replaceAll("-", "")}`, { headers: { "User-Agent": "BetSim/1.0 (play-money simulator)" } });
    return r.ok ? L.espnEvents(await r.json()) : [];
  } catch { return []; }
}
const iso = (t: number) => new Date(t).toISOString();
// what an ESPN match adds to ours: its id, whether ESPN has the sides the other way round, the competition and abbreviations
const link = (e: L.Espn, home: string, away: string) => { const flip = L.sameSide(e.home, away) && !L.sameSide(e.home, home); return { esp: `${e.lid}/${e.id}`, flip, comp: e.comp, hab: (flip ? e.aab : e.hab) || null, aab: (flip ? e.hab : e.aab) || null }; };
const COLS = "id,home,away,commence_time,status,external_id,league,info,odds_home,odds_draw,odds_away,kalshi";

// Our row for a match: the one with this id, else the same two sides starting about then (a Test can come from the feed first)
function known(all: any[], ext: string, home: string, away: string, at: string, fmt: string) {
  return all.find((m) => m.external_id === ext || m.kalshi === ext) ?? all.find((m) => m.info?.fmt === fmt && Math.abs(Date.parse(m.commence_time) - Date.parse(at)) < (fmt === "Test" ? 20 : 4) * 3600e3
    && ((L.sameSide(m.home, home) && L.sameSide(m.away, away)) || (L.sameSide(m.home, away) && L.sameSide(m.away, home))));
}
// Write only the picks that changed (every write marks a pick as changed for the app); picks no longer for sale stop being offered
async function store(rows: L.Row[], scope: { ids: number[]; book: (b: string) => boolean }) {
  const old = new Map<string, any>();
  for (const c of chunks(scope.ids, 100)) {
    const { data, error } = await db.from("outcomes").select("id,match_id,sel_key,price,active,book,result").in("match_id", c).limit(5000); must({ error }, "read picks");
    for (const r of data ?? []) old.set(`${r.match_id}|${r.sel_key}`, r);
  }
  const keep = new Set(rows.map((r) => `${r.match_id}|${r.sel_key}`));
  const write = rows.filter((r) => { const o = old.get(`${r.match_id}|${r.sel_key}`); return !o || (o.result == null && (!o.active || o.book !== r.book || Math.round(Number(o.price) * 1000) !== Math.round(r.price * 1000))); });
  for (const c of chunks(write, 400)) must(await db.from("outcomes").upsert(c, { onConflict: "match_id,sel_key" }), "write picks");
  const gone = [...old.entries()].filter(([k, r]) => r.active && scope.book(r.book) && !keep.has(k)).map(([, r]) => r.id);
  for (const c of chunks(gone, 300)) must(await db.from("outcomes").update({ active: false }).in("id", c), "pull picks");
  return { written: write.length, pulled: gone.length };
}

async function sync() {
  const now = Date.now(), ts = iso(now), hourly = new Date(now).getUTCMinutes() < 5;
  // 1. betting closes at the start
  const { data: mine, error } = await db.from("matches").select(COLS).eq("sport_key", KEY).eq("source", "odds_api").eq("status", "open"); must({ error }, "read matches");
  const all: any[] = mine ?? [], begun = all.filter((m) => Date.parse(m.commence_time) <= now);
  if (begun.length) must(await db.from("outcomes").update({ active: false }).in("match_id", begun.map((m) => m.id)).eq("active", true), "close");

  // 2. the matches Kalshi has open, and ESPN's list for their days (names, home side, competition)
  const evs: { ser: L.Ser; ev: string; mks: any[]; at: string }[] = [];
  for (const ser of hourly ? [...L.MATCHES, ...L.LEAGUES] : L.MATCHES) {
    for (const [ev, mks] of byEvent(await openMarkets(ser.s))) {
      const at = L.startOf(ev); if (!at || at.getTime() <= now || at.getTime() > now + 14 * 864e5) continue;
      evs.push({ ser, ev, mks, at: at.toISOString() });
    }
    await sleep(120);
  }
  const day = (t: string | number) => new Date(t).toISOString().slice(0, 10);
  const days = new Set<string>();
  for (const e of evs) if (Date.parse(e.at) < now + 3 * 864e5 && !all.some((m) => (m.external_id === e.ev || m.kalshi === e.ev) && m.info?.esp)) days.add(day(e.at));
  for (const m of begun) { days.add(day(m.commence_time)); if (m.info?.fmt === "Test" || now - Date.parse(m.commence_time) > 12 * 3600e3) days.add(day(now)); }
  if (begun.length) { days.add(day(now)); }
  const espn = new Map<string, L.Espn>();
  for (const d of [...days].sort().slice(0, 12)) for (const e of await espnDay(d)) espn.set(e.id, e);
  const board = [...espn.values()];

  // 3. matches and their picks
  let added = 0; const rows: L.Row[] = [], onKalshi = new Map<number, any>();
  for (const { ser, ev, mks, at } of evs) {
    const names = mks.filter((m) => !L.isDraw(m)).map((m) => L.teamName(m.yes_sub_title, ser.women)); if (names.length !== 2) continue;
    const info0 = L.ruleInfo(mks[0].rules_primary), first = info0 ? names.find((n) => L.sameSide(n, L.teamName(info0.a, ser.women))) : null;
    let home = first ?? names[0], away = names.find((n) => n !== home)!;
    let m = known(all, ev, home, away, at, ser.fmt);
    const e = L.espnFor({ home, away, commence_time: at, fmt: ser.fmt }, board);
    if (!m) {
      if (!L.worthIt(home, away, e)) continue;
      // priced on every side, or it isn't put on the board
      const w0 = L.winnerRows(0, ser.fmt, home, away, mks, ser.women, GATE, ts); if (!w0.length) continue;
      if (e && L.sameSide(e.home, away)) [home, away] = [away, home];
      const info = { fmt: ser.fmt, women: !!ser.women, comp: info0?.comp ?? ser.fmt, ...(e ? link(e, home, away) : {}) };
      const { data, error } = await db.from("matches").insert({ sport: "Cricket", league: info.comp, home, away, status: "open", source: "odds_api", external_id: ev, kalshi: ev, sport_key: KEY, commence_time: at, info, ...oddsOf(w0, home, away, ts) }).select(COLS).single();
      must({ error }, "add match"); m = data; all.push(m); added++;
    } else {
      const upd: any = {};
      if (!m.kalshi) upd.kalshi = ev;
      if (m.commence_time && Date.parse(m.commence_time) !== Date.parse(at) && m.external_id === ev) upd.commence_time = at;
      if (e && !m.info?.esp) { upd.info = { ...m.info, ...link(e, m.home, m.away) }; upd.league = e.comp; }
      if (Object.keys(upd).length) { must(await db.from("matches").update(upd).eq("id", m.id), "update match"); Object.assign(m, upd); }
    }
    const w = L.winnerRows(m.id, ser.fmt, m.home, m.away, mks, ser.women, GATE, ts);
    onKalshi.set(m.id, { m, women: ser.women }); rows.push(...w);
    const o = (l: string) => w.find((r) => r.label === l)?.price ?? null;
    if (w.length && (Number(m.odds_home) !== o(m.home) || Number(m.odds_away) !== o(m.away))) must(await db.from("matches").update(oddsOf(w, m.home, m.away, ts)).eq("id", m.id), "match odds");
  }
  // 4. extra bets on those matches, matched by the two sides and the day
  if (hourly || new Date(now).getUTCMinutes() % 15 < 5) {
    let any = 0;
    for (const x of L.EXTRAS) {
      for (const [ev, mks] of byEvent(await openMarkets(x.s))) {
        const title = String(mks[0].rules_primary ?? ""), pair = / in the (.+?) vs\.? (.+?) (?:IPL|Major|Caribbean|men's|women's|T20|international|cricket)/i.exec(title), d = L.dayOf(ev); if (!pair || !d) continue;
        const [a, b] = [pair[1], pair[2]].map((t) => L.teamName(t, x.women));
        const hit = [...onKalshi.values()].find(({ m }) => Math.abs(Date.parse(m.commence_time) - Date.parse(d + "T17:00:00Z")) < 30 * 3600e3
          && ((L.sameSide(m.home, a) && L.sameSide(m.away, b)) || (L.sameSide(m.home, b) && L.sameSide(m.away, a))));
        if (hit) { const r = L.ladderRows(hit.m.id, x.key, hit.m.home, hit.m.away, mks, x.women, GATE + 0.02, ts); any += r.length; rows.push(...r); }
      }
      await sleep(120);
    }
    if (any) await db.from("app_config").upsert({ key: "cricket_extras_seen", value: String(now) });
  } else if (onKalshi.size) {
    // between those looks, the extras already on the board stay as they are
    const { data } = await db.from("outcomes").select("match_id,market_key,label,player,point,price,book,sel_key,ext,side").in("match_id", [...onKalshi.keys()]).eq("active", true).eq("book", "Kalshi").not("market_key", "in", "(h2h,h2h_3_way)");
    for (const r of data ?? []) rows.push({ ...(r as any), active: true, updated_at: ts });
  }
  const upcoming = all.filter((m) => Date.parse(m.commence_time) > now).map((m) => m.id);
  // only a full look at every series may take a league match's prices down
  const seen = new Set(onKalshi.keys()), leagueOnly = new Set(all.filter((m) => m.kalshi && L.LEAGUES.some((l) => String(m.kalshi).startsWith(l.s + "-"))).map((m) => m.id));
  const st = await store([...new Map(rows.map((r) => [`${r.match_id}|${r.sel_key}`, r])).values()], { ids: upcoming.filter((id) => seen.has(id) || hourly || !leagueOnly.has(id)), book: (b) => b === "Kalshi" });

  // 5. scores and grading
  const live = await scores(begun, board, ts);
  await db.from("sync_state").upsert({ key: KEY, last_ok_at: ts });
  return { ok: true, events: evs.length, added, ...st, ...live };
}

async function scores(begun: any[], board: L.Espn[], ts: string) {
  if (!begun.length) return { on: 0, graded: 0, settled: 0 };
  let settled = 0, graded = 0; const ids = begun.map((m) => m.id);
  // picks someone bet on, still without a result
  const open = new Map<number, any>();
  for (const [tbl, sel] of [["bets", "outcome_id, outcomes!inner(id,match_id,market_key,label,player,point,book,ext,side,result)"], ["parlay_legs", "outcome_id, outcomes!inner(id,match_id,market_key,label,player,point,book,ext,side,result)"]] as const) {
    const { data, error } = await db.from(tbl).select(sel).in("match_id", ids).in("status", ["pending", "cashed"]).is("outcomes.result", null).limit(3000); must({ error }, `read ${tbl}`);
    for (const b of data ?? []) open.set((b as any).outcomes.id, (b as any).outcomes);
  }
  // the winner markets tell when a match is over, bet on or not
  const { data: win, error } = await db.from("outcomes").select("id,match_id,market_key,label,ext,side,book,point,result").in("match_id", ids).in("market_key", ["h2h", "h2h_3_way"]); must({ error }, "read winners");
  const tick = [...new Set([...open.values(), ...(win ?? [])].filter((o: any) => o.book === "Kalshi" && o.ext).map((o: any) => o.ext))] as string[], got = new Map<string, any>();
  for (const c of chunks(tick, 50)) for (const mk of (await kget(`/markets?tickers=${c.map(encodeURIComponent).join(",")}&limit=100`))?.markets ?? []) got.set(mk.ticker, mk);

  for (const m of begun) {
    const fmt = m.info?.fmt ?? "T20", age = Date.now() - Date.parse(m.commence_time);
    const e = (m.info?.esp && board.find((x) => `${x.lid}/${x.id}` === m.info.esp)) || L.espnFor({ home: m.home, away: m.away, commence_time: m.commence_time, fmt }, board);
    const info = { ...(m.info ?? {}) }; let end: string | null = null, runs: number | null = null, reduced = false;
    if (e) {
      const flip = L.sameSide(e.home, m.away) && !L.sameSide(e.home, m.home);
      Object.assign(info, { ...link(e, m.home, m.away), state: e.state, note: e.summary || null, h: (flip ? e.as : e.hs) || null, a: (flip ? e.hs : e.as) || null, toss: e.notes.toss ?? info.toss ?? null });
      end = L.finish(e, flip); reduced = L.isReduced(e.summary, e.notes);
      const inn = [...L.innings(e.hs), ...L.innings(e.as)]; if (inn.length === 2) runs = inn[0].runs + inn[1].runs;
    }
    const results: { id: number; result: string }[] = [], w = (win ?? []).filter((o: any) => o.match_id === m.id);
    const res = (o: any) => o.book === "Kalshi" && o.ext ? L.kalshiResult(got.get(o.ext), o.side) : end ? L.bookResult(o, m, end, runs, reduced) : null;
    for (const o of open.values()) if (o.match_id === m.id) {
      let r = res(o);
      // nothing settled it a week after the start (ten days for a Test): the stake goes back
      if (!r && age > (fmt === "Test" ? 10 : 7) * 864e5) r = "void";
      if (r) results.push({ id: o.id, result: r });
    }
    if (results.length) {
      must(await db.rpc("set_outcome_results", { p_results: results }), "results");
      const { data, error } = await db.rpc("apply_outcome_results", { p_match: m.id }); must({ error }, "pay"); graded += Number(data ?? 0);
    }
    // over when its winner is known (or refunded), and every pick bet on it has a result
    const left = [...open.values()].filter((o) => o.match_id === m.id).length - results.length;
    const wr = w.map((o: any) => ({ o, r: res(o) })), done = wr.length > 0 && wr.every((x) => x.r), old = age > (fmt === "Test" ? 10 : 7) * 864e5;
    if (left <= 0 && (done || end || old)) {
      const won = wr.find((x) => x.r === "won")?.o.label ?? (end === "home" ? m.home : end === "away" ? m.away : end === "draw" ? "Draw" : null);
      const tot = (s: any) => { const i = L.innings(s); return i.length ? i.reduce((a, x) => a + x.runs, 0) : null; };
      info.state = "post"; info.winner = won; if (!info.note) info.note = won ? (won === "Draw" ? "Match drawn" : `${won} won`) : "No result";
      must(await db.from("matches").update({ status: won ? "settled" : "void", result: won === m.home ? "home" : won === m.away ? "away" : won === "Draw" ? "draw" : null,
        home_score: tot(info.h), away_score: tot(info.a), settled_at: ts, info }).eq("id", m.id), "finish"); settled++;
    } else if (JSON.stringify(info) !== JSON.stringify(m.info)) must(await db.from("matches").update({ info }).eq("id", m.id), "score");
  }
  return { on: begun.length, graded, settled };
}

// ---------- the sportsbooks, for what Kalshi doesn't list ----------
async function odds(path: string, params: Record<string, string> = {}) {
  const key = Deno.env.get("ODDS_API_KEY"); if (!key) throw new Error("odds feed not configured");
  const r = await fetch(`${OA}${path}?${new URLSearchParams({ apiKey: key, ...params })}`), cost = Number(r.headers.get("x-requests-last") ?? 0), left = r.headers.get("x-requests-remaining");
  if (cost) await db.rpc("add_api_usage", { p_credits: cost });
  if (left) await db.from("sync_state").upsert({ key: "americanfootball_nfl", requests_remaining: left });
  if (r.status === 404 || r.status === 422) return null;
  if (!r.ok) throw new Error(`odds ${r.status}`);
  return r.json();
}
async function feed() {
  const now = Date.now(), ts = iso(now); let added = 0, asked = 0; const rows: L.Row[] = [], looked: number[] = [];
  const { data: conf } = await db.from("app_config").select("key,value").eq("key", "quota_reserve").maybeSingle();
  const { data: q } = await db.from("sync_state").select("requests_remaining").eq("key", "americanfootball_nfl").maybeSingle();
  if (q?.requests_remaining && Number(q.requests_remaining) - 40 < Number(conf?.value ?? 1500)) return { ok: true, off: "saving credits" };
  const { data: mine, error } = await db.from("matches").select(COLS).eq("sport_key", KEY).eq("source", "odds_api").eq("status", "open").gt("commence_time", ts); must({ error }, "read matches");
  const all: any[] = mine ?? [];
  // free: which cricket the feed has in season, and its matches
  const active = ((await odds("/sports")) ?? []).filter((s: any) => String(s.key).startsWith("cricket_") && !s.has_outrights);
  for (const s of active) {
    const fmt = /test/.test(s.key) ? "Test" : /odi|icc_world_cup|icc_trophy/.test(s.key) ? "ODI" : /hundred/.test(s.key) ? "Hundred" : "T20", women = /women/.test(s.key);
    for (const ev of (await odds(`/sports/${s.key}/events`)) ?? []) {
      const at = Date.parse(ev.commence_time); if (at <= now || at > now + (fmt === "Test" ? 8 : 1.5) * 864e5 || asked >= 14) continue;
      const home = L.teamName(ev.home_team, women), away = L.teamName(ev.away_team, women); let m = known(all, `odds:${ev.id}`, home, away, ev.commence_time, fmt);
      if (!m && fmt !== "Test") continue; // a limited-overs match comes from Kalshi, which has its winner
      const want = fmt === "Test" ? "h2h_3_way" : "totals";
      if (m) {
        const { count } = await db.from("outcomes").select("id", { count: "exact", head: true }).eq("match_id", m.id).eq("market_key", want).eq("book", "Kalshi").eq("active", true);
        if (count) continue; // Kalshi has it
      }
      asked++;
      const d = await odds(`/sports/${s.key}/events/${ev.id}/odds`, { bookmakers: (want === "totals" ? BOOKST : BOOKS3).join(","), markets: want, oddsFormat: "decimal", dateFormat: "iso" });
      if (!m) {
        const w0 = L.bookRows(0, home, away, d, want, BOOKS3, ts); if (!w0.length) continue;
        const e = L.espnFor({ home, away, commence_time: ev.commence_time, fmt }, await espnDay(ev.commence_time.slice(0, 10)));
        const info = { fmt, women, comp: s.title, ...(e ? link(e, home, away) : {}) };
        const { data, error } = await db.from("matches").insert({ sport: "Cricket", league: info.comp, home, away, status: "open", source: "odds_api", external_id: `odds:${ev.id}`, sport_key: KEY, commence_time: ev.commence_time, info, ...oddsOf(w0, home, away, ts) }).select(COLS).single();
        must({ error }, "add match"); m = data; all.push(m); added++;
      }
      const r = L.bookRows(m.id, m.home, m.away, d, want, want === "totals" ? BOOKST : BOOKS3, ts); rows.push(...r); looked.push(m.id);
      if (want === "h2h_3_way" && r.length) must(await db.from("matches").update(oddsOf(r, m.home, m.away, ts)).eq("id", m.id), "match odds");
    }
  }
  const st = looked.length ? await store(rows, { ids: looked, book: (b) => b !== "Kalshi" }) : { written: 0, pulled: 0 };
  return { ok: true, asked, added, ...st };
}

Deno.serve(async (req) => {
  const body = await req.json().catch(() => ({}));
  try { return Response.json(body.action === "feed" ? await feed() : await sync()); }
  catch (e) { return Response.json({ ok: false, error: String((e as Error)?.message ?? e) }, { status: 500 }); }
});
