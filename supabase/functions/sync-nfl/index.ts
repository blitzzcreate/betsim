// BetSim NFL data service.
//  - action "sync" (cron, every 30 min on game days, every 6h on other days): game lines (moneyline/spread/total) for all games,
//    final scores, and grading of every pending bet (game lines, halves/quarters, player props, TD scorers).
//  - action "event" (called by the page when a game is opened): every market the US books offer for
//    that game (alt lines, team totals, quarters/halves, all player props), rate-limited and budgeted.
//  - action "preload" (cron, every morning): loads props and alt lines for each game kicking off today, before anyone opens it.
//  - action "quote" (called when a player taps Cash out): makes sure the picks in that bet have a current price,
//    fetching only the markets that need one, at most once a minute per market and within a daily credit budget.
// The Odds API key is read from the Supabase secret ODDS_API_KEY — it is never stored in the repo.
import { createClient } from "npm:@supabase/supabase-js@2";

const SPORT = "americanfootball_nfl";
const API = "https://api.the-odds-api.com/v4";
const ESPN = "https://site.api.espn.com/apis/site/v2/sports/football/nfl";
// ESPN turns away requests that do not say who they are, so every ESPN request names this app.
const espn = (url: string) => fetch(url, { headers: { "User-Agent": "BetSim/1.0 (NFL play-money simulator)", Accept: "application/json" } });
// Up to 10 bookmakers cost the same as one region; the first book in this list that offers a market is used.
const BOOKS = ["draftkings", "fanduel", "betmgm", "williamhill_us", "espnbet", "fanatics", "betrivers", "hardrockbet", "bovada", "betonlineag"];
const FEATURED = ["h2h", "spreads", "totals"];
const SYNC_MIN_INTERVAL_MS = 4 * 60 * 1000;
// Days with no NFL kickoff (usually Tue/Wed/Fri/Sat): game lines every 6h instead of every 30 min, props every 12h
const OFF_DAY_INTERVAL_MS = 6 * 3600 * 1000;
const OFF_DAY_PROPS_MS = 12 * 3600 * 1000;

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const apiKey = Deno.env.get("ODDS_API_KEY") ?? "";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const scrub = (e: unknown) => String(e instanceof Error ? e.message : e).replaceAll(apiKey, "***");

// ---------- Odds API helpers ----------
// kind says which daily budget a request counts against besides the overall total: "props" (per-game markets) or "cash" (cash out).
// Budget days run midnight to midnight US Eastern.
async function oddsGet(path: string, params: Record<string, string>, kind: "props" | "cash" | null = null) {
  const qs = new URLSearchParams({ apiKey, ...params });
  const res = await fetch(`${API}${path}?${qs}`);
  const cost = Number(res.headers.get("x-requests-last") ?? 0);
  const remaining = res.headers.get("x-requests-remaining");
  if (cost) await db.rpc("add_api_usage", { p_credits: cost });
  if (cost && kind === "cash") await db.rpc("add_cashout_usage", { p_credits: cost });
  if (cost && kind === "props") await db.rpc("add_props_usage", { p_credits: cost });
  if (remaining) await db.from("sync_state").upsert({ key: SPORT, requests_remaining: remaining });
  if (!res.ok) throw new Error(`${path} ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return { data: await res.json(), cost, remaining: remaining ? Number(remaining) : null };
}

type Row = { match_id: number; market_key: string; label: string; player: string | null; point: number | null; price: number; book: string; sel_key: string; active: boolean; updated_at: string };

// For each market, take the outcomes from the most-preferred book that offers it.
function outcomeRows(matchId: number, bookmakers: any[], keep: (k: string) => boolean, ts: string): Row[] {
  const byMarket = new Map<string, { rank: number; book: any; market: any }>();
  for (const b of bookmakers ?? []) {
    const rank = BOOKS.indexOf(b.key) === -1 ? 99 : BOOKS.indexOf(b.key);
    for (const m of b.markets ?? []) {
      if (!keep(m.key)) continue;
      const cur = byMarket.get(m.key);
      if (!cur || rank < cur.rank) byMarket.set(m.key, { rank, book: b, market: m });
    }
  }
  const rows: Row[] = [];
  for (const [key, { book, market }] of byMarket) {
    for (const o of market.outcomes ?? []) {
      if (!o.price || o.price <= 1) continue;
      const player = o.description ?? null;
      const point = o.point ?? null;
      rows.push({
        match_id: matchId, market_key: key, label: o.name, player, point, price: o.price, book: book.title,
        sel_key: `${key}|${o.name}|${player ?? ""}|${point ?? ""}`, active: true, updated_at: ts,
      });
    }
  }
  // de-duplicate (some books repeat lines)
  return [...new Map(rows.map((r) => [r.sel_key, r])).values()];
}

async function upsertRows(rows: Row[]) {
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await db.from("outcomes").upsert(rows.slice(i, i + 500), { onConflict: "match_id,sel_key" });
    if (error) throw new Error(`outcomes upsert: ${error.message}`);
  }
}

// ---------- ESPN stats for grading ----------
const norm = (s: string) =>
  (s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, "").replace(/[^a-z]/g, "");

type PS = Record<string, any>; // "<group>.<stat>" -> number, plus "team"
type Play = { team: string; period: number; td: boolean; scorer: string | null; yards: number | null };
type Ctx = {
  home: string; away: string; final: { home: number; away: number };
  periods: { home: number[]; away: number[] } | null;
  stats: Map<string, PS> | null; tds: string[] | null; scoring: Play[] | null; expired: boolean;
};

async function espnEventId(m: any): Promise<string | null> {
  if (m.espn_id) return m.espn_id;
  const t = new Date(m.commence_time);
  const days = [new Date(t.getTime() - 86400000), t, new Date(t.getTime() + 86400000)]
    .map((d) => d.toISOString().slice(0, 10).replaceAll("-", ""));
  for (const d of [...new Set(days)]) {
    const r = await espn(`${ESPN}/scoreboard?dates=${d}`);
    if (!r.ok) continue;
    const sb = await r.json();
    for (const e of sb.events ?? []) {
      const names = (e.competitions?.[0]?.competitors ?? []).map((c: any) => norm(c.team?.displayName));
      if (names.includes(norm(m.home)) && names.includes(norm(m.away))) {
        await db.from("matches").update({ espn_id: e.id }).eq("id", m.id);
        return e.id;
      }
    }
  }
  return null;
}

async function espnContext(m: any): Promise<Partial<Ctx>> {
  const id = await espnEventId(m);
  if (!id) return {};
  const r = await espn(`${ESPN}/summary?event=${id}`);
  if (!r.ok) return {};
  const s = await r.json();
  const comp = s.header?.competitions?.[0];
  if (!comp?.status?.type?.completed) return {};
  const periods: any = { home: [], away: [] };
  for (const c of comp.competitors ?? []) periods[c.homeAway] = (c.linescores ?? []).map((l: any) => Number(l.displayValue ?? l.value ?? 0));

  const stats = new Map<string, PS>();
  const num = (v: string) => parseFloat(String(v)) || 0; // "22/29"->22, "2-5"->2, "-3"->-3
  for (const team of s.boxscore?.players ?? []) {
    const teamName = norm(team.team?.displayName);
    for (const g of team.statistics ?? []) {
      for (const a of g.athletes ?? []) {
        const name = norm(a.athlete?.displayName);
        if (!name) continue;
        const p: PS = stats.get(name) ?? {};
        p.team = teamName;
        (g.keys ?? []).forEach((k: string, i: number) => {
          const raw = a.stats?.[i] ?? "0";
          if (k.includes("/")) {
            const [x, y] = String(raw).split("/").map(Number);
            const [kx, ky] = k.split("/");
            p[`${g.name}.${kx}`] = x || 0; p[`${g.name}.${ky}`] = y || 0;
          } else p[`${g.name}.${k}`] = num(raw);
        });
        stats.set(name, p);
      }
    }
  }
  // Scoring plays in order ("Chuba Hubbard 3 Yd Rush", "Jalen Coker 15 Yd pass from ...", "... Field Goal")
  const scoring: Play[] = [];
  for (const sp of s.scoringPlays ?? []) {
    const td = /touchdown/i.test(sp.type?.text ?? "");
    const mm = String(sp.text ?? "").match(/^(.+?)\s+(\d+)\s+Yd/i);
    scoring.push({
      team: norm(sp.team?.displayName), period: Number(sp.period?.number ?? 0), td,
      scorer: td && mm ? norm(mm[1]) : null, yards: mm ? Number(mm[2]) : null,
    });
  }
  const tds = scoring.filter((p) => p.td && p.scorer).map((p) => p.scorer!);
  return { periods, stats, tds, scoring };
}

// ---------- Grading ----------
const PERIOD_RE = /_(q[1-4]|h[12])$/;
function periodScore(ctx: Ctx, period: string | null): { home: number; away: number } | null {
  if (!period) return ctx.final;
  if (!ctx.periods) return null;
  const sum = (arr: number[], idx: number[]) => idx.reduce((a, i) => a + (arr[i] ?? 0), 0);
  const all = (arr: number[]) => arr.map((_, i) => i);
  const idx: Record<string, (a: number[]) => number[]> = {
    q1: () => [0], q2: () => [1], q3: () => [2], q4: () => [3], h1: () => [0, 1], h2: (a) => all(a).slice(2), // 2nd half includes OT
  };
  return { home: sum(ctx.periods.home, idx[period](ctx.periods.home)), away: sum(ctx.periods.away, idx[period](ctx.periods.away)) };
}
const ou = (label: string, value: number, point: number) => {
  const over = !/^under$/i.test(label) && !/^no$/i.test(label);
  if (value === point) return "void";
  return (value > point) === over ? "won" : "lost";
};

const STAT: Record<string, (p: PS) => number> = {
  pass_yds: (p) => p["passing.passingYards"] ?? 0,
  pass_tds: (p) => p["passing.passingTouchdowns"] ?? 0,
  pass_completions: (p) => p["passing.completions"] ?? 0,
  pass_attempts: (p) => p["passing.passingAttempts"] ?? 0,
  pass_interceptions: (p) => p["passing.interceptions"] ?? 0,
  rush_yds: (p) => p["rushing.rushingYards"] ?? 0,
  rush_attempts: (p) => p["rushing.rushingAttempts"] ?? 0,
  rush_tds: (p) => p["rushing.rushingTouchdowns"] ?? 0,
  rush_longest: (p) => p["rushing.longRushing"] ?? 0,
  receptions: (p) => p["receiving.receptions"] ?? 0,
  reception_yds: (p) => p["receiving.receivingYards"] ?? 0,
  reception_tds: (p) => p["receiving.receivingTouchdowns"] ?? 0,
  reception_longest: (p) => p["receiving.longReception"] ?? 0,
  rush_reception_yds: (p) => (p["rushing.rushingYards"] ?? 0) + (p["receiving.receivingYards"] ?? 0),
  rush_reception_tds: (p) => (p["rushing.rushingTouchdowns"] ?? 0) + (p["receiving.receivingTouchdowns"] ?? 0),
  pass_rush_yds: (p) => (p["passing.passingYards"] ?? 0) + (p["rushing.rushingYards"] ?? 0),
  pass_rush_reception_yds: (p) => (p["passing.passingYards"] ?? 0) + (p["rushing.rushingYards"] ?? 0) + (p["receiving.receivingYards"] ?? 0),
  pass_rush_reception_tds: (p) => (p["passing.passingTouchdowns"] ?? 0) + (p["rushing.rushingTouchdowns"] ?? 0) + (p["receiving.receivingTouchdowns"] ?? 0),
  sacks: (p) => p["defensive.sacks"] ?? 0,
  solo_tackles: (p) => p["defensive.soloTackles"] ?? 0,
  tackles_assists: (p) => p["defensive.totalTackles"] ?? 0,
  assists: (p) => (p["defensive.totalTackles"] ?? 0) - (p["defensive.soloTackles"] ?? 0),
  defensive_interceptions: (p) => p["interceptions.interceptions"] ?? 0,
  field_goals: (p) => p["kicking.fieldGoalsMade"] ?? 0,
  kicking_points: (p) => p["kicking.totalKickingPoints"] ?? 0,
  pats: (p) => p["kicking.extraPointsMade"] ?? 0,
};

const GAME_MARKETS = new Set(["h2h", "h2h_3_way", "spreads", "totals", "team_totals", "correct_score", "btts", "odd_even",
  "first_team_to_score", "last_team_to_score", "halftime_fulltime", "overtime", "total_tds", "longest_td_yds", "total_td_yds"]);
const TD_MARKETS = new Set(["anytime_td", "1st_td", "last_td", "tds_over"]);
const PERIOD_NUM: Record<string, number[]> = { q1: [1], q2: [2], q3: [3], q4: [4], h1: [1, 2], h2: [3, 4, 5, 6] };

function parseKey(k: string) {
  const pm = k.match(PERIOD_RE);
  const period = pm ? pm[1] : null;
  const base = (pm ? k.replace(PERIOD_RE, "") : k).replace(/^alternate_/, "").replace(/_alternate$/, "");
  return { base, period };
}
// Markets we can settle from final scores + ESPN box scores. Anything else is never requested or offered.
function supported(k: string) {
  const { base, period } = parseKey(k);
  if (!base.startsWith("player_")) return GAME_MARKETS.has(base);
  const stat = base.slice(7);
  if (period) return stat === "anytime_td";
  return TD_MARKETS.has(stat) || stat in STAT || stat === "pass_longest_completion";
}

function grade(o: any, ctx: Ctx): "won" | "lost" | "void" | null {
  const { base: key, period } = parseKey(o.market_key);
  const point = o.point == null ? null : Number(o.point);
  const wait = () => (ctx.expired ? "void" : null);
  const yesNo = (hit: boolean) => (/^no$/i.test(o.label) ? !hit : hit) ? "won" : "lost";
  const inPeriod = (p: Play) => !period || PERIOD_NUM[period].includes(p.period);
  const isHome = (t: string) => norm(t) === norm(ctx.home);
  const isTeam = (t: string) => isHome(t) || norm(t) === norm(ctx.away);

  if (!key.startsWith("player_")) {
    const sc = periodScore(ctx, period);
    if (!sc) return wait();
    const teamScore = (t: string) => (isHome(t) ? sc.home : norm(t) === norm(ctx.away) ? sc.away : null);
    const oppScore = (t: string) => (isHome(t) ? sc.away : sc.home);
    switch (key) {
      case "h2h": case "h2h_3_way": {
        if (/^draw$/i.test(o.label)) return sc.home === sc.away ? "won" : "lost";
        if (!isTeam(o.label)) return "void";
        if (sc.home === sc.away) return key === "h2h" ? "void" : "lost";
        return teamScore(o.label)! > oppScore(o.label) ? "won" : "lost";
      }
      case "spreads": {
        if (!isTeam(o.label) || point == null) return "void";
        const margin = teamScore(o.label)! + point - oppScore(o.label);
        return margin === 0 ? "void" : margin > 0 ? "won" : "lost";
      }
      case "totals": return point == null ? "void" : ou(o.label, sc.home + sc.away, point);
      case "team_totals": {
        const t = teamScore(o.player ?? "");
        return t == null || point == null ? "void" : ou(o.label, t, point);
      }
      case "btts": return yesNo(sc.home > 0 && sc.away > 0);
      case "odd_even": return ((sc.home + sc.away) % 2 === 1) === /^odd$/i.test(o.label) ? "won" : "lost";
      case "correct_score": {
        const parts = String(o.label).split("|").map((x) => x.split(":"));
        if (parts.length !== 2) return "void";
        const ok = parts.every(([t, pts]) => teamScore(t) === Number(pts));
        return ok ? "won" : "lost";
      }
      case "overtime": {
        if (!ctx.periods) return wait();
        return yesNo(ctx.periods.home.length > 4);
      }
      case "halftime_fulltime": {
        const ht = periodScore(ctx, "h1");
        if (!ht) return wait();
        const res = (a: { home: number; away: number }) => a.home > a.away ? norm(ctx.home) : a.away > a.home ? norm(ctx.away) : "draw";
        const [h, f] = String(o.label).split("/").map(norm);
        return h === res(ht) && f === res(ctx.final) ? "won" : "lost";
      }
    }
    // Markets built from scoring plays
    if (!ctx.scoring) return wait();
    const plays = ctx.scoring.filter(inPeriod);
    const tdPlays = plays.filter((p) => p.td);
    switch (key) {
      case "first_team_to_score": return plays.length ? (plays[0].team === norm(o.label) ? "won" : "lost") : "void";
      case "last_team_to_score": return plays.length ? (plays[plays.length - 1].team === norm(o.label) ? "won" : "lost") : "void";
      case "total_tds": return point == null ? "void" : ou(o.label, tdPlays.length, point);
      case "longest_td_yds": return point == null ? "void" : ou(o.label, Math.max(0, ...tdPlays.map((p) => p.yards ?? 0)), point);
      case "total_td_yds": return point == null ? "void" : ou(o.label, tdPlays.reduce((a, p) => a + (p.yards ?? 0), 0), point);
    }
    return "void";
  }

  // Player markets
  if (!ctx.stats || !ctx.scoring) return wait();
  const stat = key.slice("player_".length);
  const who = norm(o.player || o.label);
  const scorers = ctx.scoring.filter((p) => p.td && p.scorer && inPeriod(p)).map((p) => p.scorer!);
  if (/^no touchdown/i.test(o.player || o.label)) {
    return (stat === "1st_td" || stat === "last_td") ? (scorers.length === 0 ? "won" : "lost") : "void";
  }
  const played = ctx.stats.has(who) || (ctx.tds ?? []).includes(who);
  if (!played) return "void"; // did not record a stat — treated like a non-participant
  if (stat === "anytime_td") return yesNo(scorers.includes(who));
  if (period) return "void";
  if (stat === "1st_td") return yesNo(scorers[0] === who);
  if (stat === "last_td") return yesNo(scorers[scorers.length - 1] === who);
  if (stat === "tds_over") {
    const n = scorers.filter((t) => t === who).length;
    return point == null ? yesNo(n >= 1) : ou(o.label, n, point);
  }
  let v: number;
  if (stat === "pass_longest_completion") {
    // Longest catch on his team — exact only when he was the team's only passer
    const me = ctx.stats.get(who)!;
    const passers = [...ctx.stats.values()].filter((p) => p.team === me.team && (p["passing.passingAttempts"] ?? 0) > 0);
    if (passers.length !== 1) return "void";
    v = Math.max(0, ...[...ctx.stats.values()].filter((p) => p.team === me.team).map((p) => p["receiving.longReception"] ?? 0));
  } else {
    const fn = STAT[stat];
    if (!fn) return "void";
    v = fn(ctx.stats.get(who) ?? {});
  }
  if (point == null) return yesNo(v >= 1);
  return ou(o.label, v, point);
}

async function gradeMatch(m: any) {
  const { data: pend } = await db.from("bets").select("outcome_id").eq("match_id", m.id).eq("status", "pending").not("outcome_id", "is", null);
  const { data: legs } = await db.from("parlay_legs").select("outcome_id").eq("match_id", m.id).eq("status", "pending");
  // cashed-out bets are graded too, so the app can show what letting them ride would have done
  const { data: cashed } = await db.from("bets").select("outcome_id").eq("match_id", m.id).eq("status", "cashed").not("outcome_id", "is", null);
  const ids = [...new Set([...(pend ?? []), ...(legs ?? []), ...(cashed ?? [])].map((b: any) => b.outcome_id))];
  if (!ids.length) return 0;
  const outs: any[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await db.from("outcomes").select("*").in("id", ids.slice(i, i + 200)).is("result", null);
    outs.push(...(data ?? []));
  }
  const expired = m.settled_at && Date.now() - new Date(m.settled_at).getTime() > 72 * 3600 * 1000;
  let extra: Partial<Ctx> = {};
  try { extra = await espnContext(m); } catch (_) { /* retry next run */ }
  const ctx: Ctx = {
    home: m.home, away: m.away, final: { home: m.home_score, away: m.away_score },
    periods: extra.periods ?? null, stats: extra.stats ?? null, tds: extra.tds ?? null, scoring: extra.scoring ?? null, expired: !!expired,
  };
  const results = outs.map((o) => ({ id: o.id, result: grade(o, ctx) })).filter((r) => r.result);
  if (results.length) {
    const { error } = await db.rpc("set_outcome_results", { p_results: results });
    if (error) throw new Error(`set results: ${error.message}`);
  }
  const { data: paid, error } = await db.rpc("apply_outcome_results", { p_match: m.id });
  if (error) throw new Error(`apply results: ${error.message}`);
  return paid ?? 0;
}

async function gradePending() {
  const { data: pendingMatches } = await db.from("bets").select("match_id, matches!inner(status, source)")
    .eq("status", "pending").not("outcome_id", "is", null).eq("matches.status", "settled").eq("matches.source", "odds_api");
  const { data: pendingLegs } = await db.from("parlay_legs").select("match_id, matches!inner(status, source)")
    .eq("status", "pending").eq("matches.status", "settled").eq("matches.source", "odds_api");
  const { data: cashedMatches } = await db.rpc("cashed_ungraded");
  let graded = 0;
  for (const mid of [...new Set([...(pendingMatches ?? []), ...(pendingLegs ?? [])].map((r: any) => r.match_id).concat((cashedMatches ?? []).map(Number)))]) {
    const { data: m } = await db.from("matches").select("*").eq("id", mid).single();
    graded += await gradeMatch(m);
  }
  return graded;
}

// ---------- Game-day check ----------
// Only spend API credits on days with an NFL kickoff (US Eastern), or while a game is still awaiting its result.
const etDate = (d: Date | string) => new Date(d).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
async function gameDayStatus() {
  const { data } = await db.from("matches").select("commence_time").eq("source", "odds_api").eq("status", "open");
  const today = etDate(new Date());
  const now = Date.now();
  const games = data ?? [];
  const kickoffToday = games.some((g: any) => etDate(g.commence_time) === today);
  // kicked off in the last 2 days and not settled yet (ignores postponed games stuck in the list)
  const awaitingResult = games.some((g: any) => { const t = new Date(g.commence_time).getTime(); return t <= now && now - t < 48 * 3600e3; });
  return { gameDay: kickoffToday || awaitingResult || games.length === 0, kickoffToday, awaitingResult };
}

// ---------- Actions ----------
async function sync() {
  const { data: state } = await db.from("sync_state").select("*").eq("key", SPORT).maybeSingle();
  if (state?.last_run_at && Date.now() - new Date(state.last_run_at).getTime() < SYNC_MIN_INTERVAL_MS) {
    return { skipped: true, reason: "synced recently" };
  }
  const day = await gameDayStatus();
  if (!day.gameDay && state?.last_ok_at && Date.now() - new Date(state.last_ok_at).getTime() < OFF_DAY_INTERVAL_MS) {
    // Off day: refresh lines less often — but still grade finished games whose box scores just arrived (ESPN is free)
    const graded = await gradePending();
    return { skipped: true, reason: "no NFL games today (lines refresh every 6h)", bets_graded: graded };
  }
  const ts = new Date().toISOString();
  await db.from("sync_state").upsert({ key: SPORT, last_run_at: ts });

  // 1) Game lines for every game
  const { data: games } = await oddsGet(`/sports/${SPORT}/odds`, {
    bookmakers: BOOKS.join(","), markets: FEATURED.join(","), oddsFormat: "decimal", dateFormat: "iso",
  });
  const { data: settledRows } = await db.from("matches").select("external_id").eq("source", "odds_api").neq("status", "open");
  const settled = new Set((settledRows ?? []).map((r: any) => r.external_id));
  let upserted = 0;
  const allRows: Row[] = [];
  for (const g of games) {
    if (settled.has(g.id)) continue;
    const rows0 = outcomeRows(0, g.bookmakers, (k) => FEATURED.includes(k), ts);
    const h = rows0.find((r) => r.market_key === "h2h" && r.label === g.home_team);
    const a = rows0.find((r) => r.market_key === "h2h" && r.label === g.away_team);
    const { data: m, error } = await db.from("matches").upsert({
      source: "odds_api", external_id: g.id, sport_key: SPORT, sport: "American Football", league: "NFL",
      home: g.home_team, away: g.away_team, commence_time: g.commence_time,
      odds_home: h?.price ?? 1.01, odds_away: a?.price ?? 1.01, odds_draw: null,
      bookmaker: h?.book ?? null, odds_updated_at: ts,
    }, { onConflict: "external_id" }).select("id").single();
    if (error) throw new Error(`match upsert: ${error.message}`);
    allRows.push(...rows0.map((r) => ({ ...r, match_id: m.id })));
    upserted++;
  }
  await upsertRows(allRows);
  // Lines that moved or were pulled are no longer bettable
  const ids = [...new Set(allRows.map((r) => r.match_id))];
  if (ids.length) await db.from("outcomes").update({ active: false }).in("match_id", ids).in("market_key", FEATURED).lt("updated_at", ts);

  // 2) Scores — only when a game has kicked off and isn't settled yet
  let settledCount = 0;
  const { data: live } = await db.from("matches").select("id").eq("source", "odds_api").eq("status", "open").lt("commence_time", ts).limit(1);
  if (live?.length) {
    const { data: scores } = await oddsGet(`/sports/${SPORT}/scores`, { daysFrom: "3", dateFormat: "iso" });
    for (const s of scores) {
      if (!s.completed || !s.scores) continue;
      const hs = Number(s.scores.find((x: any) => x.name === s.home_team)?.score);
      const as = Number(s.scores.find((x: any) => x.name === s.away_team)?.score);
      if (!Number.isFinite(hs) || !Number.isFinite(as)) continue;
      const { data: m } = await db.from("matches").select("id,status").eq("external_id", s.id).maybeSingle();
      if (!m || m.status !== "open") continue;
      const { error } = await db.rpc("settle_match", { p_match: m.id, p_home_score: hs, p_away_score: as });
      if (error) throw new Error(`settle: ${error.message}`);
      await db.from("outcomes").update({ active: false }).eq("match_id", m.id);
      settledCount++;
    }
  }

  // 3) Grade every finished game that still has pending bets (props may wait for ESPN's final box score)
  const graded = await gradePending();

  await db.from("sync_state").upsert({
    key: SPORT, last_run_at: new Date().toISOString(), last_ok_at: new Date().toISOString(), last_error: null,
    games_upserted: upserted, games_settled: settledCount,
  });
  return { ok: true, games: upserted, settled: settledCount, bets_graded: graded };
}

async function eventMarkets(matchId: number, force = false) {
  const { data: m } = await db.from("matches").select("*").eq("id", matchId).maybeSingle();
  if (!m || m.source !== "odds_api") return { error: "unknown game" };
  if (m.status !== "open" || new Date(m.commence_time) <= new Date()) return { skipped: "game started" };

  // Freshness: refresh every 6h, or every hour in the 6h before kickoff
  const toKick = new Date(m.commence_time).getTime() - Date.now();
  const maxAge = toKick < 6 * 3600e3 ? 60 * 60e3 : 6 * 3600e3;
  if (!force && m.props_updated_at && Date.now() - new Date(m.props_updated_at).getTime() < maxAge) {
    return { fresh: true, updated_at: m.props_updated_at };
  }
  // On days without NFL games, refresh props less often (every 12h)
  if (!force && m.props_updated_at && Date.now() - new Date(m.props_updated_at).getTime() < OFF_DAY_PROPS_MS && !(await gameDayStatus()).gameDay) {
    return { fresh: true, updated_at: m.props_updated_at };
  }

  // Budget guard: a daily credit cap for these per-game requests, and a reserve that is never touched
  const { data: cfg } = await db.from("app_config").select("*");
  const conf = Object.fromEntries((cfg ?? []).map((r: any) => [r.key, Number(r.value)]));
  // Only per-game requests count against this cap (not the 30-minute sync or cash out). Days with a kickoff get a bigger cap.
  const { data: usage } = await db.from("api_usage").select("props").eq("day", etDate(new Date())).maybeSingle();
  const { data: st } = await db.from("sync_state").select("requests_remaining").eq("key", SPORT).maybeSingle();
  const estimate = m.props_markets ?? 120;
  const cap = (await gameDayStatus()).kickoffToday ? (conf.props_gameday_credit_budget ?? 2000) : (conf.props_daily_credit_budget ?? 600);
  if ((usage?.props ?? 0) + estimate > cap) return { skipped: "daily budget reached", updated_at: m.props_updated_at };
  if (st?.requests_remaining && Number(st.requests_remaining) - estimate < (conf.quota_reserve ?? 1500)) return { skipped: "monthly quota reserve", updated_at: m.props_updated_at };

  // Claim the refresh so parallel viewers don't trigger duplicate (paid) requests
  const ts = new Date().toISOString();
  const { data: claimed } = await db.from("matches").update({ props_updated_at: ts }).eq("id", m.id)
    .or(`props_updated_at.is.null,props_updated_at.eq.${m.props_updated_at ?? "1970-01-01T00:00:00Z"}`).select("id");
  if (!claimed?.length) return { fresh: true, updated_at: ts };

  try {
    const { data: avail } = await oddsGet(`/sports/${SPORT}/events/${m.external_id}/markets`, { bookmakers: BOOKS.join(",") }, "props");
    const keys = new Set<string>();
    for (const b of avail.bookmakers ?? []) for (const mk of b.markets ?? []) if (!FEATURED.includes(mk.key) && supported(mk.key)) keys.add(mk.key);
    if (!keys.size) return { ok: true, markets: 0 };
    const { data: ev, cost } = await oddsGet(`/sports/${SPORT}/events/${m.external_id}/odds`, {
      bookmakers: BOOKS.join(","), markets: [...keys].join(","), oddsFormat: "decimal", dateFormat: "iso",
    }, "props");
    const rows = outcomeRows(m.id, ev.bookmakers, (k) => !FEATURED.includes(k) && supported(k), ts);
    await upsertRows(rows);
    await db.from("outcomes").update({ active: false }).eq("match_id", m.id).not("market_key", "in", `(${FEATURED.join(",")})`).lt("updated_at", ts);
    const markets = new Set(rows.map((r) => r.market_key)).size;
    await db.from("matches").update({ props_markets: markets || null }).eq("id", m.id);
    return { ok: true, markets, outcomes: rows.length, credits: cost + 1, updated_at: ts };
  } catch (e) {
    await db.from("matches").update({ props_updated_at: m.props_updated_at }).eq("id", m.id); // allow retry
    throw e;
  }
}

// Morning preload: every game that kicks off today (US Eastern) gets its props and alt lines loaded once,
// earliest kickoff first, so the first person to open a game doesn't wait. Same freshness rules and budget as opening a game.
async function preload() {
  const { data } = await db.from("matches").select("id, home, away, commence_time").eq("source", "odds_api").eq("status", "open")
    .gt("commence_time", new Date().toISOString()).order("commence_time");
  const today = etDate(new Date());
  const games = (data ?? []).filter((g: any) => etDate(g.commence_time) === today);
  const out: any[] = [];
  // four games at a time keeps a full Sunday slate well inside the function's time limit
  for (let i = 0; i < games.length; i += 4) {
    const batch = await Promise.all(games.slice(i, i + 4).map(async (g: any) => {
      try { return { game: `${g.away} at ${g.home}`, ...(await eventMarkets(g.id)) }; }
      catch (e) { return { game: `${g.away} at ${g.home}`, error: scrub(e) }; }
    }));
    out.push(...batch);
    if (batch.some((r: any) => r.skipped === "daily budget reached" || r.skipped === "monthly quota reserve")) break;
  }
  return { games: games.length, results: out };
}

// ---------- Cash out prices ----------
// A cash out offer needs the current price of the exact pick. Only a price a sportsbook is quoting right now is used:
// if no book has that pick (line moved, betting paused, game over) the answer is "unavailable", never an estimate.
type Want = { outcome_id: number; ext: string; market_key: string; label: string; player: string | null; point: number | null };
const bookRank = (k: string) => (BOOKS.indexOf(k) === -1 ? 99 : BOOKS.indexOf(k));
const samePoint = (a: unknown, b: unknown) => (a == null && b == null) || (a != null && b != null && Number(a) === Number(b));

function priceFor(ev: any, w: Want) {
  if (!ev) return { outcome_id: w.outcome_id, price: null, book: null, reason: "closed", detail: null };
  const books = [...(ev.bookmakers ?? [])].sort((a: any, b: any) => bookRank(a.key) - bookRank(b.key));
  let offered = false, line: string | null = null;
  for (const b of books) {
    const m = (b.markets ?? []).find((x: any) => x.key === w.market_key);
    if (!m) continue;
    offered = true;
    const mine = (m.outcomes ?? []).filter((o: any) => o.name === w.label && (o.description ?? null) === (w.player ?? null));
    const hit = mine.find((o: any) => samePoint(o.point, w.point) && o.price > 1);
    if (hit) return { outcome_id: w.outcome_id, price: hit.price, book: b.title, reason: null, detail: null };
    if (line == null && mine[0]?.point != null) line = String(mine[0].point);
  }
  return { outcome_id: w.outcome_id, price: null, book: null, reason: offered ? "no_line" : "paused", detail: line };
}

async function storePrices(markets: string[], matchId: number | null, events: any[]) {
  const { data: wanted, error } = await db.rpc("cash_wanted", { p_markets: markets, p_match: matchId });
  if (error) throw new Error(`cash_wanted: ${error.message}`);
  const byExt = new Map(events.map((g: any) => [g.id, g]));
  const rows = (wanted ?? []).map((w: Want) => priceFor(byExt.get(w.ext), w));
  if (rows.length) { const { error: e2 } = await db.rpc("cash_store", { p_rows: rows }); if (e2) throw new Error(`cash_store: ${e2.message}`); }
}

async function cashQuote(player: string, kind: string, id: number) {
  const calc = async () => { const { data, error } = await db.rpc("cash_need", { p_player: player, p_kind: kind, p_id: id }); if (error) throw new Error(`cash_need: ${error.message}`); return data as any; };
  const out = (c: any) => { const { need: _n, ...rest } = c ?? { ok: false, reason: "gone" }; return rest; };
  let c = await calc();
  const need: any[] = c?.need ?? [];
  if (!need.length) return out(c);

  const feat = need.filter((n) => FEATURED.includes(n.market_key)), other = need.filter((n) => !FEATURED.includes(n.market_key));
  const featKeys = [...new Set(feat.map((n) => n.market_key))];
  const byMatch = new Map<number, { ext: string; keys: Set<string> }>();
  for (const n of other) (byMatch.get(n.match_id) ?? byMatch.set(n.match_id, { ext: n.ext, keys: new Set() }).get(n.match_id)!).keys.add(n.market_key);

  // Budget guard: cash out has its own daily credit cap, and the monthly reserve is never touched
  const estimate = featKeys.length + [...byMatch.values()].reduce((a, v) => a + v.keys.size, 0);
  const { data: cfg } = await db.from("app_config").select("*");
  const conf = Object.fromEntries((cfg ?? []).map((r: any) => [r.key, Number(r.value)]));
  const { data: usage } = await db.from("api_usage").select("cashout").eq("day", etDate(new Date())).maybeSingle();
  const { data: st } = await db.from("sync_state").select("requests_remaining").eq("key", SPORT).maybeSingle();
  if ((usage?.cashout ?? 0) + estimate > (conf.cashout_daily_credit_budget ?? 300)) return { ok: false, reason: "budget" };
  if (st?.requests_remaining && Number(st.requests_remaining) - estimate < (conf.quota_reserve ?? 1500)) return { ok: false, reason: "budget" };

  // Claim each market so that many players asking at once share one paid request
  const claim = async (key: string) => (await db.rpc("cash_claim", { p_key: key, p_secs: 60 })).data === true;
  const release = async (keys: string[]) => { if (keys.length) await db.from("cash_refresh").delete().in("key", keys); };
  let waiting = false;
  const mine: string[] = [];
  for (const k of featKeys) { if (await claim(`f:${k}`)) mine.push(k); else waiting = true; }
  if (mine.length) {
    try {
      // Game lines: one request covers every game, and its cost is the number of markets asked for
      const { data: games } = await oddsGet(`/sports/${SPORT}/odds`, { bookmakers: BOOKS.join(","), markets: mine.join(","), oddsFormat: "decimal", dateFormat: "iso" }, "cash");
      await storePrices(mine, null, games ?? []);
    } catch (e) { await release(mine.map((k) => `f:${k}`)); throw e; }
  }
  for (const [matchId, { ext, keys }] of byMatch) {
    const got: string[] = [];
    for (const k of keys) { if (await claim(`e:${matchId}:${k}`)) got.push(k); else waiting = true; }
    if (!got.length) continue;
    try {
      // Props and other markets: one request per game, only the markets open bets are on
      let ev: any = null;
      try { ev = (await oddsGet(`/sports/${SPORT}/events/${ext}/odds`, { bookmakers: BOOKS.join(","), markets: got.join(","), oddsFormat: "decimal", dateFormat: "iso" }, "cash")).data; }
      catch (e) { if (!/ (404|422): /.test(String((e as Error).message))) throw e; } // the game is no longer listed
      await storePrices(got, matchId, ev ? [ev] : []);
    } catch (e) { await release(got.map((k) => `e:${matchId}:${k}`)); throw e; }
  }
  c = await calc();
  // someone else's request is in flight: give it a moment to land
  for (let i = 0; waiting && i < 3 && (c?.need ?? []).length; i++) { await new Promise((r) => setTimeout(r, 1200)); c = await calc(); }
  if ((c?.need ?? []).length || c?.reason === "tap") return { ok: false, reason: "busy" };
  return out(c);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (!apiKey) return json({ error: "ODDS_API_KEY secret is not set" }, 500);
  let body: any = {};
  try { body = await req.json(); } catch (_) { /* cron sends {} */ }
  try {
    if (body.action === "event") return json(await eventMarkets(Number(body.match_id)));
    if (body.action === "preload") return json(await preload());
    if (body.action === "quote") {
      if (!/^[0-9a-f-]{36}$/i.test(String(body.player)) || !Number.isFinite(Number(body.id))) return json({ ok: false, reason: "gone" });
      return json(await cashQuote(String(body.player), body.kind === "parlay" ? "parlay" : "single", Number(body.id)));
    }
    return json(await sync());
  } catch (e) {
    const msg = scrub(e);
    await db.from("sync_state").upsert({ key: SPORT, last_error: msg });
    return json({ error: msg }, 502);
  }
});
