// BetSim game data service: NFL, NBA, college football, college basketball, NHL and MLB. Each sport runs on its own schedule ({"sport":"nba"} etc.).
//  - action "sync" (cron, every 30 min): game lines (moneyline/spread/total) for all games,
//    final scores, and grading of every pending bet (game lines, halves/quarters, player props, TD scorers).
//  - action "event" (called by the page when a game is opened): every market the US books offer for
//    that game (alt lines, team totals, quarters/halves, all player props), rate-limited and budgeted.
//  - action "preload" (cron, every morning): loads props and alt lines for each game kicking off today, before anyone opens it.
//  - action "quote" (called when a player taps Cash out): makes sure the picks in that bet have a current price,
//    fetching only the markets that need one, at most once a minute per market and within a daily credit budget.
//  - action "cashout" (called when a player confirms): the only way a cash out happens. Live delay, fresh prices,
//    ESPN score check, then cash_out (see supabase/sql/cash_out_guard.sql).
// The Odds API key is read from the Supabase secret ODDS_API_KEY — it is never stored in the repo.
import { createClient } from "npm:@supabase/supabase-js@2";
import { SPORTS, BOOKS, norm, sameTeam, swapped, turned, neverCameIn, contextFrom, isPlayerKey, parseKey, supported, grade, decidedNow, priceFor, otherKey, type Sport, type Ctx, type Want } from "./lib.ts";

// The account's remaining credits are kept on the NFL row of sync_state (one Odds API key serves every sport).
const QUOTA_KEY = "americanfootball_nfl";
const API = "https://api.the-odds-api.com/v4";
// ESPN turns away requests that do not say who they are, so every ESPN request names this app.
const espn = (url: string) => fetch(url, { headers: { "User-Agent": "BetSim/1.0 (play-money sports simulator)", Accept: "application/json" } });

const pick = (id: unknown) => (typeof id === "string" && Object.hasOwn(SPORTS, id) ? SPORTS[id] : SPORTS.nfl);
const sportOf = (key: string) => Object.values(SPORTS).find((s) => s.key === key) ?? SPORTS.nfl;
const espnBase = (sp: Sport) => `https://site.api.espn.com/apis/site/v2/sports/${sp.espn}`;
const FEATURED = ["h2h", "spreads", "totals"];
const SYNC_MIN_INTERVAL_MS = 4 * 60 * 1000;

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const apiKey = Deno.env.get("ODDS_API_KEY") ?? "";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const scrub = (e: unknown) => String(e instanceof Error ? e.message : e).replaceAll(apiKey, "***");

// ---------- Odds API helpers ----------
// kind says which daily budget a request counts against besides the overall total: "props" (per-game markets) or "cash" (cash out).
// Budget days run midnight to midnight US Eastern.
async function oddsGet(path: string, params: Record<string, string>, kind: "props" | "cash" | null = null, sportKey: string | null = null) {
  const qs = new URLSearchParams({ apiKey, ...params });
  const res = await fetch(`${API}${path}?${qs}`);
  const cost = Number(res.headers.get("x-requests-last") ?? 0);
  const remaining = res.headers.get("x-requests-remaining");
  if (cost) await db.rpc("add_api_usage", { p_credits: cost });
  if (cost && kind === "cash") await db.rpc("add_cashout_usage", { p_credits: cost });
  if (cost && kind === "props") {
    await db.rpc("add_props_usage", { p_credits: cost });
    if (sportKey) await db.rpc("add_sport_props_usage", { p_sport: sportKey, p_credits: cost });
  }
  if (remaining) await db.from("sync_state").upsert({ key: QUOTA_KEY, requests_remaining: remaining });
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

async function espnEventId(m: any, sp: Sport): Promise<string | null> {
  if (m.espn_id) return m.espn_id;
  const t = new Date(m.commence_time);
  const days = [new Date(t.getTime() - 86400000), t, new Date(t.getTime() + 86400000)]
    .map((d) => d.toISOString().slice(0, 10).replaceAll("-", ""));
  const loose: string[] = [];
  for (const d of [...new Set(days)]) {
    const r = await espn(`${espnBase(sp)}/scoreboard?dates=${d}${sp.sbq}`);
    if (!r.ok) continue;
    const sb = await r.json();
    for (const e of sb.events ?? []) {
      const teams = (e.competitions?.[0]?.competitors ?? []).map((c: any) => c.team);
      if (teams.some((x: any) => sameTeam(x, m.home)) && teams.some((x: any) => sameTeam(x, m.away))) {
        await db.from("matches").update({ espn_id: e.id }).eq("id", m.id);
        return e.id;
      }
      // college: the books spell some schools their own way ("SE Louisiana Lions"). One team that matches, in a game
      // starting within three hours of ours, is the same game: a team doesn't play twice in an evening.
      if (sp.sbq && Math.abs(new Date(e.date).getTime() - t.getTime()) < 3 * 3600e3 && teams.some((x: any) => sameTeam(x, m.home) || sameTeam(x, m.away))) loose.push(e.id);
    }
  }
  if (loose.length === 1) {
    await db.from("matches").update({ espn_id: loose[0] }).eq("id", m.id);
    return loose[0];
  }
  return null;
}

async function espnContext(m: any, sp: Sport): Promise<Partial<Ctx>> {
  const id = await espnEventId(m, sp);
  if (!id) return {};
  const r = await espn(`${espnBase(sp)}/summary?event=${id}`);
  if (!r.ok) return {};
  const s = await r.json();
  const x = contextFrom(s);
  return x.periods && swapped(s, m.home, m.away) ? turned(x) : x;
}

// marks a parlay's picks that are already decided in games in progress (cash_prices reason won / lost)
async function markDecided(parlay: number, games: number[]) {
  for (const mid of games) {
    const { data: m } = await db.from("matches").select("id, home, away, commence_time, sport_key, espn_id").eq("id", mid).maybeSingle();
    const sp = Object.values(SPORTS).find((x) => x.key === m?.sport_key); if (!m || !sp) continue;
    const ev = await espnEventId(m, sp); if (!ev) continue;
    const r = await espn(`${espnBase(sp)}/summary?event=${ev}`); if (!r.ok) throw new Error(`espn ${r.status}`);
    const s = await r.json(), comp = s.header?.competitions?.[0]; if (comp?.status?.type?.state !== "in") continue;
    const { data: legs } = await db.from("parlay_legs").select("outcome_id").eq("parlay_id", parlay).eq("match_id", mid).eq("status", "pending");
    const ids = (legs ?? []).map((l: any) => l.outcome_id); if (!ids.length) continue;
    const { data: outs } = await db.from("outcomes").select("*").in("id", ids);
    const { data: was } = await db.from("cash_prices").select("outcome_id, reason").in("outcome_id", ids).in("reason", ["won", "lost"]);
    // neutral sites: ESPN can have the teams the other way round
    const flip = swapped(s, m.home, m.away), x = flip ? turned(contextFrom(s, true)) : contextFrom(s, true), side = (h: string) => (comp.competitors ?? []).find((c: any) => c.homeAway === h);
    const score = { home: Number(side(flip ? "away" : "home")?.score ?? 0), away: Number(side(flip ? "home" : "away")?.score ?? 0) };
    const ctx: Ctx = { sport: sp, home: m.home, away: m.away, final: score, periods: x.periods ?? null, stats: x.stats ?? null, tds: x.tds ?? null, scoring: x.scoring ?? null, expired: false, firstBasket: x.firstBasket };
    const rows: any[] = [];
    for (const o of outs ?? []) {
      const d = decidedNow(o, ctx, Number(comp.status?.period ?? 0));
      if (d) rows.push({ outcome_id: o.id, price: null, book: "ESPN", reason: d, detail: null });
      else if ((was ?? []).some((w: any) => w.outcome_id === o.id)) rows.push({ outcome_id: o.id, price: null, book: "ESPN", reason: "no_line", detail: null }); // a score taken back
    }
    if (rows.length) { const { error } = await db.rpc("cash_store", { p_rows: rows }); if (error) throw new Error(`cash_store: ${error.message}`); }
  }
}

async function gradeMatch(m: any) {
  const sp = sportOf(m.sport_key);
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
  try { extra = await espnContext(m, sp); } catch (_) { /* retry next run */ }
  const ctx: Ctx = {
    sport: sp, home: m.home, away: m.away, final: { home: m.home_score, away: m.away_score },
    periods: extra.periods ?? null, stats: extra.stats ?? null, tds: extra.tds ?? null, scoring: extra.scoring ?? null, expired: !!expired,
    firstBasket: extra.firstBasket,
  };
  const results = outs.map((o) => ({ id: o.id, result: grade(o, ctx) })).filter((r) => r.result);
  // never played: a refund, also of what a cash out left behind (before the results are saved, so a failure is tried again)
  const dnp = ctx.stats ? outs.filter((o) => isPlayerKey(parseKey(o.market_key).base) && results.some((r) => r.id === o.id && r.result === "void") && (neverCameIn(o, ctx) || (!ctx.stats!.has(norm(o.player || o.label)) && !(ctx.tds ?? []).includes(norm(o.player || o.label))))).map((o) => o.id) : [];
  if (dnp.length) { const { error } = await db.rpc("refund_dnp", { p_outcomes: dnp }); if (error) throw new Error(`refund_dnp: ${error.message}`); }
  if (results.length) {
    const { error } = await db.rpc("set_outcome_results", { p_results: results });
    if (error) throw new Error(`set results: ${error.message}`);
  }
  const { data: paid, error } = await db.rpc("apply_outcome_results", { p_match: m.id });
  if (error) throw new Error(`apply results: ${error.message}`);
  return paid ?? 0;
}

// A game that won't be played: every pick on it is refunded (parlays count it as a void leg)
async function voidMatch(id: number) {
  const { data: pend } = await db.from("bets").select("outcome_id").eq("match_id", id).in("status", ["pending", "cashed"]).not("outcome_id", "is", null);
  const { data: legs } = await db.from("parlay_legs").select("outcome_id").eq("match_id", id).eq("status", "pending");
  const ids = [...new Set([...(pend ?? []), ...(legs ?? [])].map((b: any) => b.outcome_id))];
  if (ids.length) {
    const { error } = await db.rpc("set_outcome_results", { p_results: ids.map((i) => ({ id: i, result: "void" })) });
    if (error) throw new Error(`void results: ${error.message}`);
  }
  await db.from("matches").update({ status: "void" }).eq("id", id).eq("status", "open");
  const { data: paid, error } = await db.rpc("apply_outcome_results", { p_match: id });
  if (error) throw new Error(`void apply: ${error.message}`);
  return paid ?? 0;
}

async function gradePending(sp: Sport) {
  const { data: pendingMatches } = await db.from("bets").select("match_id, matches!inner(status, source, sport_key)")
    .eq("status", "pending").not("outcome_id", "is", null).eq("matches.status", "settled").eq("matches.source", "odds_api").eq("matches.sport_key", sp.key);
  const { data: pendingLegs } = await db.from("parlay_legs").select("match_id, matches!inner(status, source, sport_key)")
    .eq("status", "pending").eq("matches.status", "settled").eq("matches.source", "odds_api").eq("matches.sport_key", sp.key);
  const { data: cashedMatches } = await db.rpc("cashed_ungraded");
  let graded = 0;
  for (const mid of [...new Set([...(pendingMatches ?? []), ...(pendingLegs ?? [])].map((r: any) => r.match_id).concat((cashedMatches ?? []).map(Number)))]) {
    const { data: m } = await db.from("matches").select("*").eq("id", mid).single();
    if (m?.sport_key !== sp.key) continue;
    graded += await gradeMatch(m);
  }
  return graded;
}

// ---------- Game-day check ----------
// Whether a sport has a game today (US Eastern)
const etDate = (d: Date | string) => new Date(d).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
async function gameDayStatus(sp: Sport) {
  const { data } = await db.from("matches").select("commence_time").eq("source", "odds_api").eq("sport_key", sp.key).eq("status", "open");
  const today = etDate(new Date());
  const now = Date.now();
  const games = data ?? [];
  const kickoffToday = games.some((g: any) => etDate(g.commence_time) === today);
  // kicked off in the last 2 days and not settled yet (ignores postponed games stuck in the list)
  const awaitingResult = games.some((g: any) => { const t = new Date(g.commence_time).getTime(); return t <= now && now - t < 48 * 3600e3; });
  return { gameDay: kickoffToday || awaitingResult || games.length === 0, kickoffToday, awaitingResult, none: games.length === 0 };
}

// ---------- Kalshi coverage ----------
// The live function's "pregame" action writes Kalshi's prices for the markets it covers (matches.kalshi_keys) every
// 5 minutes; coverage older than 20 minutes doesn't count, and the books' prices are bought again.
const kalshiFresh = (m: any) => !!m?.kalshi_pre_at && Date.now() - Date.parse(m.kalshi_pre_at) < 20 * 60e3;
const kalshiKeys = (m: any): string[] => (kalshiFresh(m) && Array.isArray(m.kalshi_keys) ? m.kalshi_keys : []);

// ---------- Actions ----------
async function sync(sp: Sport) {
  const SPORT = sp.key;
  const { data: state } = await db.from("sync_state").select("*").eq("key", SPORT).maybeSingle();
  if (state?.last_run_at && Date.now() - new Date(state.last_run_at).getTime() < SYNC_MIN_INTERVAL_MS) {
    return { skipped: true, reason: "synced recently" };
  }
  const ts = new Date().toISOString();
  await db.from("sync_state").upsert({ key: SPORT, last_run_at: ts });

  // 1) The schedule comes from the odds feed's event list, which is free. Game lines: Kalshi's wherever the live function's
  //    "pregame" action covers them (matches.kalshi_keys, refreshed every 5 minutes); the paid request asks only for the
  //    lines of games Kalshi doesn't cover, and is skipped when it covers them all.
  const { data: events } = await oddsGet(`/sports/${SPORT}/events`, { dateFormat: "iso" });
  const games: any[] = events ?? [];
  const { data: known } = await db.from("matches").select("id, external_id, status, home, away, commence_time, kalshi_keys, kalshi_pre_at")
    .eq("source", "odds_api").eq("sport_key", SPORT).gte("commence_time", new Date(Date.now() - 5 * 86400e3).toISOString());
  const byExt = new Map((known ?? []).map((m: any) => [m.external_id, m]));
  let upserted = 0;
  const open: { g: any; m: any }[] = [];
  for (const g of games) {
    let m: any = byExt.get(g.id);
    if (m && m.status !== "open") continue;
    if (!m) {
      const { data, error } = await db.from("matches").insert({
        source: "odds_api", external_id: g.id, sport_key: SPORT, sport: sp.sport, league: sp.league,
        home: g.home_team, away: g.away_team, commence_time: g.commence_time, odds_home: 1.01, odds_away: 1.01, odds_draw: null,
      }).select("id, external_id, status, home, away, commence_time, kalshi_keys, kalshi_pre_at").single();
      if (error) throw new Error(`match insert: ${error.message}`);
      m = data;
    } else if (m.commence_time !== g.commence_time && Date.parse(m.commence_time) !== Date.parse(g.commence_time) || m.home !== g.home_team || m.away !== g.away_team) {
      await db.from("matches").update({ home: g.home_team, away: g.away_team, commence_time: g.commence_time }).eq("id", m.id);
    }
    open.push({ g, m }); upserted++;
  }
  // games already under way keep the lines they had (betting on them closed at the start)
  const ahead = open.filter(({ g }) => Date.parse(g.commence_time) > Date.now());
  const covered = (m: any) => kalshiKeys(m).filter((k) => FEATURED.includes(k));
  // Kalshi coverage that stopped being refreshed: its picks come off, and the books' lines are used again
  const lapsed = ahead.filter(({ m }) => m.kalshi_keys && !kalshiFresh(m)).map(({ m }) => m.id);
  if (lapsed.length) {
    await db.from("outcomes").update({ active: false }).in("match_id", lapsed).eq("book", "Kalshi").neq("market_key", "live").eq("active", true);
    await db.from("matches").update({ kalshi_keys: null }).in("id", lapsed);
  }
  const need = [...new Set(ahead.flatMap(({ m }) => FEATURED.filter((k) => !covered(m).includes(k))))];
  const want = ahead.filter(({ m }) => covered(m).length < FEATURED.length);
  let bookGames = 0;
  const alsoListed: string[] = [];
  if (need.length && want.length) {
    const ev: Record<string, string> = want.length <= 80 ? { eventIds: want.map(({ g }) => g.id).join(",") } : {};
    const { data: lines } = await oddsGet(`/sports/${SPORT}/odds`, {
      bookmakers: BOOKS.join(","), markets: need.join(","), oddsFormat: "decimal", dateFormat: "iso", ...ev,
    });
    const mOf = new Map(want.map(({ g, m }) => [g.id, m]));
    const allRows: Row[] = [];
    for (const g of lines ?? []) {
      alsoListed.push(g.id);
      const m = mOf.get(g.id); if (!m) continue;
      const cov = covered(m);
      const rows0 = outcomeRows(m.id, g.bookmakers, (k) => need.includes(k) && !cov.includes(k), ts);
      allRows.push(...rows0);
      const h = rows0.find((r) => r.market_key === "h2h" && r.label === g.home_team);
      const a = rows0.find((r) => r.market_key === "h2h" && r.label === g.away_team);
      await db.from("matches").update(h && a ? { odds_home: h.price, odds_away: a.price, bookmaker: h.book, odds_updated_at: ts } : { odds_updated_at: ts }).eq("id", m.id);
      bookGames++;
    }
    await upsertRows(allRows);
    // Lines that moved or were pulled are no longer bettable (Kalshi's picks are kept up by the live function)
    for (const { m } of want) {
      const keys = need.filter((k) => !covered(m).includes(k));
      if (keys.length) await db.from("outcomes").update({ active: false }).eq("match_id", m.id).in("market_key", keys).neq("book", "Kalshi").lt("updated_at", ts).eq("active", true);
    }
  }

  // Games the books stopped listing before they started (a playoff matchup that didn't happen, a postponed game):
  // their lines come off the board. One still unlisted a day after its start time with no line left isn't being
  // played, so bets on it are refunded. A game that was on the board at its start keeps waiting for its score.
  const listed = new Set([...games.map((g: any) => g.id), ...alsoListed]);
  const { data: openRows } = await db.from("matches").select("id, external_id, commence_time").eq("source", "odds_api").eq("sport_key", SPORT).eq("status", "open");
  const nowMs = Date.now();
  const unlisted = (openRows ?? []).filter((r: any) => !listed.has(r.external_id));
  const pulled = unlisted.filter((r: any) => new Date(r.commence_time).getTime() > nowMs).map((r: any) => r.id);
  if (pulled.length) await db.from("outcomes").update({ active: false }).in("match_id", pulled).eq("active", true);
  let voided = 0;
  for (const r of unlisted.filter((r: any) => nowMs - new Date(r.commence_time).getTime() > 24 * 3600e3)) {
    const { count } = await db.from("outcomes").select("id", { count: "exact", head: true }).eq("match_id", r.id).eq("active", true);
    if (!count) voided += await voidMatch(r.id);
  }

  // 2) Scores — only when a game has kicked off and isn't settled yet
  let settledCount = 0;
  const { data: live } = await db.from("matches").select("id").eq("source", "odds_api").eq("sport_key", SPORT).eq("status", "open").lt("commence_time", ts).limit(1);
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
  const graded = await gradePending(sp);

  await db.from("sync_state").upsert({
    key: SPORT, last_run_at: new Date().toISOString(), last_ok_at: new Date().toISOString(), last_error: null,
    games_upserted: upserted, games_settled: settledCount,
  });
  return { ok: true, games: upserted, book_lines: bookGames, kalshi_lines: ahead.length - want.length, paid_markets: need.length && want.length ? need : [],
    settled: settledCount, bets_graded: graded, pulled: pulled.length, refunded: voided };
}

async function eventMarkets(matchId: number, force = false) {
  const { data: m } = await db.from("matches").select("*").eq("id", matchId).maybeSingle();
  if (!m || m.source !== "odds_api") return { error: "unknown game" };
  if (["soccer", "cricket", "ufc", "tennis", "golf"].includes(m.sport_key)) return { skipped: "priced by its own function" };
  const sp = sportOf(m.sport_key), SPORT = sp.key;
  if (m.status !== "open" || new Date(m.commence_time) <= new Date()) return { skipped: "game started" };

  // Freshness: every 3h, or every hour in the 6h before the start
  const toKick = new Date(m.commence_time).getTime() - Date.now();
  const maxAge = toKick < 6 * 3600e3 ? sp.freshNear : sp.freshFar;
  // Once a game day (US Eastern), the player markets Kalshi covers are also bought from the books, for the players Kalshi
  // doesn't list (the books list more, mostly long shots): Kalshi keeps pricing its own players every 5 minutes
  const kalP = kalshiKeys(m).filter(isPlayerKey), fillDue = kalP.length > 0 && etDate(new Date()) === etDate(m.commence_time)
    && (!m.kalshi_fill_at || etDate(m.kalshi_fill_at) !== etDate(new Date()));
  if (!force && !fillDue && m.props_updated_at && Date.now() - new Date(m.props_updated_at).getTime() < maxAge) {
    return { fresh: true, updated_at: m.props_updated_at };
  }

  // Budget guard: a daily credit cap for these per-game requests, and a reserve (both off since 2026-12-22: no_credit_limits.sql)
  const { data: cfg } = await db.from("app_config").select("*");
  const conf = Object.fromEntries((cfg ?? []).map((r: any) => [r.key, Number(r.value)]));
  // Only per-game requests count against this cap (not the 30-minute sync or cash out). Each sport has its own;
  // NFL days with a kickoff get a bigger one.
  const { data: usage } = await db.from("api_usage_sport").select("props").eq("day", etDate(new Date())).eq("sport", SPORT).maybeSingle();
  const { data: st } = await db.from("sync_state").select("requests_remaining").eq("key", QUOTA_KEY).maybeSingle();
  const estimate = m.props_markets ?? (sp.id === "nfl" ? 120 : 40);
  const cap = sp.id !== "nfl" ? (conf[`props_budget_${SPORT}`] ?? 600)
    : (await gameDayStatus(sp)).kickoffToday ? (conf.props_gameday_credit_budget ?? 2000) : (conf.props_daily_credit_budget ?? 600);
  if ((usage?.props ?? 0) + estimate > cap) return { skipped: "daily budget reached", updated_at: m.props_updated_at };
  if (st?.requests_remaining && Number(st.requests_remaining) - estimate < (conf.quota_reserve ?? 1500)) return { skipped: "monthly quota reserve", updated_at: m.props_updated_at };

  // Claim the refresh so parallel viewers don't trigger duplicate (paid) requests
  const ts = new Date().toISOString();
  const { data: claimed } = await db.from("matches").update({ props_updated_at: ts }).eq("id", m.id)
    .or(`props_updated_at.is.null,props_updated_at.eq.${m.props_updated_at ?? "1970-01-01T00:00:00Z"}`).select("id");
  if (!claimed?.length) return { fresh: true, updated_at: ts };

  try {
    const { data: avail } = await oddsGet(`/sports/${SPORT}/events/${m.external_id}/markets`, { bookmakers: BOOKS.join(",") }, "props", SPORT);
    const keys = new Set<string>();
    // markets Kalshi covers for this game aren't bought (its prices are already on the board)
    const kal = kalshiKeys(m);
    for (const b of avail.bookmakers ?? []) for (const mk of b.markets ?? []) if (!FEATURED.includes(mk.key) && supported(mk.key, sp) && (!kal.includes(mk.key) || (fillDue && kalP.includes(mk.key)))) keys.add(mk.key);
    if (!keys.size) return { ok: true, markets: 0, kalshi: kal.length };
    const fill = [...keys].filter((k) => kal.includes(k));
    const { data: ev, cost } = await oddsGet(`/sports/${SPORT}/events/${m.external_id}/odds`, {
      bookmakers: BOOKS.join(","), markets: [...keys].join(","), oddsFormat: "decimal", dateFormat: "iso",
    }, "props", SPORT);
    let rows = outcomeRows(m.id, ev.bookmakers, (k) => keys.has(k), ts);
    if (fill.length) {
      // gap fill: only the players Kalshi doesn't list for that market (Kalshi's own are left alone)
      const { data: kr } = await db.from("outcomes").select("market_key, player").eq("match_id", m.id).eq("book", "Kalshi").in("market_key", fill).eq("active", true);
      const has = new Set((kr ?? []).map((r: any) => `${r.market_key}|${norm(r.player)}`));
      rows = rows.filter((r) => !fill.includes(r.market_key) || !has.has(`${r.market_key}|${norm(r.player ?? "")}`));
    }
    await upsertRows(rows);
    await db.from("outcomes").update({ active: false }).eq("match_id", m.id).not("market_key", "in", `(${[...FEATURED, ...kal.filter((k) => !fill.includes(k))].join(",")})`).neq("book", "Kalshi").lt("updated_at", ts);
    if (fill.length) await db.from("matches").update({ kalshi_fill_at: ts }).eq("id", m.id);
    const markets = new Set(rows.map((r) => r.market_key)).size;
    await db.from("matches").update({ props_markets: markets || null }).eq("id", m.id);
    return { ok: true, markets, kalshi: kal.length, gap_fill: fill.length, outcomes: rows.length, credits: cost + 1, updated_at: ts };
  } catch (e) {
    await db.from("matches").update({ props_updated_at: m.props_updated_at }).eq("id", m.id); // allow retry
    throw e;
  }
}

// Morning preload: every game that kicks off today (US Eastern) gets its props and alt lines loaded once,
// earliest kickoff first, so the first person to open a game doesn't wait. Same freshness rules and budget as opening a game.
async function preload(sp: Sport) {
  const { data } = await db.from("matches").select("id, home, away, commence_time").eq("source", "odds_api").eq("sport_key", sp.key).eq("status", "open")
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

async function storePrices(markets: string[], matchId: number | null, events: any[], sportKey: string | null = null) {
  const { data: wanted, error } = await db.rpc("cash_wanted", { p_markets: markets, p_match: matchId, p_sport: sportKey });
  if (error) throw new Error(`cash_wanted: ${error.message}`);
  const byExt = new Map(events.map((g: any) => [g.id, g]));
  const rows = (wanted ?? []).map((w: Want) => priceFor(byExt.get(w.ext), w));
  if (rows.length) { const { error: e2 } = await db.rpc("cash_store", { p_rows: rows }); if (e2) throw new Error(`cash_store: ${e2.message}`); }
}

async function otherListing(asked: any[], claim: (k: string, secs?: number) => Promise<boolean>, release: (k: string[]) => Promise<void>) {
  const ids = asked.filter((n) => otherKey(n.market_key)).map((n) => n.outcome_id); if (!ids.length) return;
  const { data: none } = await db.from("cash_prices").select("outcome_id").in("outcome_id", ids).is("price", null).in("reason", ["no_line", "paused"]).gt("at", new Date(Date.now() - 60e3).toISOString());
  if (!none?.length) return;
  const { data: outs } = await db.from("outcomes").select("id, match_id, market_key, label, player, point, matches!inner(external_id, sport_key)").in("id", none.map((r: any) => r.outcome_id));
  for (const mid of new Set((outs ?? []).map((o: any) => o.match_id))) {
    const mine = (outs ?? []).filter((o: any) => o.match_id === mid), mt: any = (mine[0] as any).matches;
    if (!Object.values(SPORTS).some((x) => x.key === mt.sport_key) || !mt.external_id) continue;
    const got: string[] = []; for (const k of new Set(mine.map((o: any) => otherKey(o.market_key)!))) if (await claim(`e:${mid}:${k}`, 30)) got.push(k);
    if (!got.length) continue;
    try {
      const ev = (await oddsGet(`/sports/${mt.sport_key}/events/${mt.external_id}/odds`, { bookmakers: BOOKS.join(","), markets: got.join(","), oddsFormat: "decimal", dateFormat: "iso" }, "cash")).data;
      const rows = mine.map((o: any) => priceFor(ev, { outcome_id: o.id, ext: mt.external_id, market_key: otherKey(o.market_key)!, label: o.label, player: o.player, point: o.point })).filter((r: any) => r.price);
      if (rows.length) { const { error } = await db.rpc("cash_store", { p_rows: rows }); if (error) throw new Error(`cash_store: ${error.message}`); }
    } catch (e) { if (!/ (404|422): /.test(String((e as Error).message))) { await release(got.map((k) => `e:${mid}:${k}`)); throw e; } } // not listed: no price
  }
}
// how the remaining picks from one game move together (function sgp, action "cash")
async function combos(c: any, id: number, calc: () => Promise<any>) {
  const list = (c?.need ?? []).filter((n: any) => n.market_key === "combo");
  if (!list.length) return c;
  // sgp only takes this from the server, so the key is sent as it is
  // one game a call: playing a game out thousands of times takes most of what one call may compute
  const ask = (n: any) => fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/sgp`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}` },
    body: JSON.stringify({ action: "cash", parlay: id, combos: [{ match_id: n.match_id, outcome_ids: n.outcome_ids }] }) });
  for (const n of list) if (!(await ask(n)).ok && !(await ask(n)).ok) return { ok: false, reason: "busy" };
  c = await calc();
  return (c?.need ?? []).length && !["grading", "lost", "combo"].includes(c?.reason) ? { ok: false, reason: "busy" } : c;
}

// opts.confirm: called while confirming a cash out, so every price must be fresh (cash_need p_confirm) and, for a game in
// progress, read after the live delay (opts.minAt). Those fetches aren't shared for a minute like ordinary quotes.
async function cashQuote(player: string, kind: string, id: number, opts: { minAt?: string | null; confirm?: boolean } = {}) {
  const calc = async () => { const { data, error } = await db.rpc("cash_need", { p_player: player, p_kind: kind, p_id: id, p_min_at: opts.minAt ?? null, p_confirm: !!opts.confirm }); if (error) throw new Error(`cash_need: ${error.message}`); return data as any; };
  const out = (c: any) => { const { need: _n, games: _g, live: _l, ...rest } = c ?? { ok: false, reason: "gone" }; return rest; };
  let c = await calc();
  // picks already decided on the field need no price
  if (kind === "parlay" && (c?.games ?? []).length && ((c.need ?? []).length || c.reason)) {
    try { await markDecided(id, c.games); } catch (_) { return { ok: false, reason: "busy" }; }
    c = await calc();
  }
  const need: any[] = (c?.need ?? []).filter((n: any) => n.market_key !== "combo");
  if (!need.length) return out(await combos(c, id, calc));

  // Kalshi picks (in-game) are read again by the live function; futures by sync-futures (the app asks it first)
  if (need.some((n) => n.market_key === "live")) {
    const { error } = await db.functions.invoke("live", { body: { action: "quote", player, kind, id, min_at: opts.minAt ?? null } });
    if (error) return { ok: false, reason: "busy" };
  }
  let books = need.filter((n) => n.market_key !== "live" && n.market_key !== "outrights");
  const asked = need;
  // picks priced by Kalshi before the start are read again from Kalshi (free), by the live function
  if (books.length) {
    const { data: kr } = await db.from("outcomes").select("id").in("id", books.map((n) => n.outcome_id)).eq("book", "Kalshi");
    const kal = new Set((kr ?? []).map((r: any) => r.id));
    if (kal.size) {
      const { error } = await db.functions.invoke("live", { body: { action: "pregame_refresh", outcome_ids: [...kal] } });
      if (error) return { ok: false, reason: "busy" };
      books = books.filter((n) => !kal.has(n.outcome_id));
    }
  }
  // Soccer and tennis picks that aren't Kalshi's (Polymarket's, or a sportsbook's before the start) are read again by their own function
  for (const own of ["soccer", "tennis"]) {
    const soc = books.filter((n) => n.sport_key === own); if (!soc.length) continue;
    const { error } = await db.functions.invoke(own, { body: { action: "refresh", outcome_ids: soc.map((n) => n.outcome_id) } });
    if (error) return { ok: false, reason: "busy" };
    books = books.filter((n) => !soc.includes(n));
  }
  // and UFC picks by the ufc function
  const uf = books.filter((n) => n.sport_key === "ufc");
  if (uf.length) {
    const { error } = await db.functions.invoke("ufc", { body: { action: "refresh", outcome_ids: uf.map((n) => n.outcome_id) } });
    if (error) return { ok: false, reason: "busy" };
    books = books.filter((n) => !uf.includes(n));
  }
  // and golf's Polymarket picks by the golf function
  const glf = books.filter((n) => n.sport_key === "golf");
  if (glf.length) {
    const { error } = await db.functions.invoke("golf", { body: { action: "refresh", outcome_ids: glf.map((n) => n.outcome_id) } });
    if (error) return { ok: false, reason: "busy" };
    books = books.filter((n) => !glf.includes(n));
  }
  const feat = books.filter((n) => FEATURED.includes(n.market_key)), other = books.filter((n) => !FEATURED.includes(n.market_key));
  // game lines: one request a sport covers every game, its cost the number of markets asked for
  const featBy = new Map<string, Set<string>>();
  for (const n of feat) (featBy.get(n.sport_key) ?? featBy.set(n.sport_key, new Set()).get(n.sport_key)!).add(n.market_key);
  const featKeys = [...featBy.values()].flatMap((v) => [...v]);
  const byMatch = new Map<number, { ext: string; sport: string; keys: Set<string> }>();
  for (const n of other) (byMatch.get(n.match_id) ?? byMatch.set(n.match_id, { ext: n.ext, sport: n.sport_key, keys: new Set() }).get(n.match_id)!).keys.add(n.market_key);

  // Budget guard: cash out has its own daily credit cap, and the monthly reserve is never touched
  const estimate = featKeys.length + [...byMatch.values()].reduce((a, v) => a + v.keys.size, 0);
  const { data: cfg } = await db.from("app_config").select("*");
  const conf = Object.fromEntries((cfg ?? []).map((r: any) => [r.key, Number(r.value)]));
  const { data: usage } = await db.from("api_usage").select("cashout").eq("day", etDate(new Date())).maybeSingle();
  const { data: st } = await db.from("sync_state").select("requests_remaining").eq("key", QUOTA_KEY).maybeSingle();
  if ((usage?.cashout ?? 0) + estimate > (conf.cashout_daily_credit_budget ?? 300)) return { ok: false, reason: "budget" };
  if (st?.requests_remaining && Number(st.requests_remaining) - estimate < (conf.quota_reserve ?? 1500)) return { ok: false, reason: "budget" };

  // Claim each market so that many players asking at once share one paid request
  const claim = async (key: string, secs = 60) => (await db.rpc("cash_claim", { p_key: key, p_secs: opts.minAt ? 3 : secs })).data === true;
  const release = async (keys: string[]) => { if (keys.length) await db.from("cash_refresh").delete().in("key", keys); };
  let waiting = false;
  for (const [sportKey, keys] of featBy) {
    // the NFL keeps its old claim names
    const cn = (k: string) => sportKey === "americanfootball_nfl" ? `f:${k}` : `f:${sportKey}:${k}`;
    const mine: string[] = [];
    for (const k of keys) { if (await claim(cn(k))) mine.push(k); else waiting = true; }
    if (!mine.length) continue;
    try {
      const { data: games } = await oddsGet(`/sports/${sportKey}/odds`, { bookmakers: BOOKS.join(","), markets: mine.join(","), oddsFormat: "decimal", dateFormat: "iso" }, "cash");
      await storePrices(mine, null, games ?? [], sportKey);
    } catch (e) { await release(mine.map(cn)); throw e; }
  }
  for (const [matchId, { ext, sport: sportKey, keys }] of byMatch) {
    const got: string[] = [];
    for (const k of keys) { if (await claim(`e:${matchId}:${k}`)) got.push(k); else waiting = true; }
    if (!got.length) continue;
    try {
      // Props and other markets: one request per game, only the markets open bets are on
      let ev: any = null;
      // (futures are not one of these sports: as before, they are asked for on the NFL path and come back not found)
      const path = Object.values(SPORTS).some((x) => x.key === sportKey) ? sportKey : "americanfootball_nfl";
      try { ev = (await oddsGet(`/sports/${path}/events/${ext}/odds`, { bookmakers: BOOKS.join(","), markets: got.join(","), oddsFormat: "decimal", dateFormat: "iso" }, "cash")).data; }
      catch (e) { if (!/ (404|422): /.test(String((e as Error).message))) throw e; } // the game is no longer listed
      await storePrices(got, matchId, ev ? [ev] : []);
    } catch (e) { await release(got.map((k) => `e:${matchId}:${k}`)); throw e; }
  }
  await otherListing(asked, claim, release);
  c = await calc();
  // someone else's request is in flight: give it a moment to land
  const prices = () => (c?.need ?? []).some((n: any) => n.market_key !== "combo");
  for (let i = 0; waiting && i < 3 && prices(); i++) { await new Promise((r) => setTimeout(r, 1200)); c = await calc(); }
  if (!prices()) c = await combos(c, id, calc);
  if ((c?.need ?? []).length || c?.reason === "tap") return { ok: false, reason: "busy" };
  return out(c);
}

// ---------- Cash out: confirming ----------
// The app can't cash out by itself: cash_out runs only from here. A bet with a pick in a game in progress waits 5 seconds
// (the live delay), its prices are read again, and the ESPN score must be the same before and after, with the game not over.
const LIVE_DELAY_MS = 5000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function gameNow(matchId: number): Promise<{ state: string; score: string } | null> {
  const { data: m } = await db.from("matches").select("id, home, away, commence_time, sport_key, espn_id").eq("id", matchId).maybeSingle();
  const sp = Object.values(SPORTS).find((x) => x.key === m?.sport_key);
  if (!m || !sp) return null;
  const id = await espnEventId(m, sp);
  if (!id) return null; // ESPN doesn't list this game: the prices alone decide
  const r = await espn(`${espnBase(sp)}/summary?event=${id}`);
  if (!r.ok) throw new Error(`espn ${r.status}`);
  const comp = (await r.json()).header?.competitions?.[0];
  if (!comp) throw new Error("espn: no game");
  return { state: comp.status?.type?.state ?? "", score: (comp.competitors ?? []).map((t: any) => `${t.homeAway}:${t.score}`).sort().join(" ") };
}
async function cashOut(body: any) {
  const player = String(body.player), kind = body.kind === "parlay" ? "parlay" : "single", id = Number(body.id);
  const pct = Number(body.pct ?? 100), expect = Number(body.expect), mode = ["higher", "pct2"].includes(body.mode) ? body.mode : "ask";
  if (!/^[0-9a-f-]{36}$/i.test(player) || !Number.isFinite(id) || !(expect > 0) || !Number.isFinite(pct)) return { ok: false, reason: "gone" };
  const { data: c0, error: e0 } = await db.rpc("cash_need", { p_player: player, p_kind: kind, p_id: id });
  if (e0) throw new Error(`cash_need: ${e0.message}`);
  if (!c0 || ["settled", "gone", "lost", "kickoff", "unsupported", "grading"].includes(c0.reason)) return { ok: false, reason: c0?.reason ?? "gone" };
  let minAt: string | null = null;
  if (c0.live) {
    const games: number[] = c0.games ?? [];
    const look = async () => { try { return await Promise.all(games.map(gameNow)); } catch (_) { return null; } };
    const before = await look();
    if (!before) return { ok: false, reason: "busy" };
    if (before.some((g) => g?.state === "post")) return { ok: false, reason: "grading" };
    const t0 = Date.now();
    await sleep(LIVE_DELAY_MS);
    minAt = new Date(t0 + LIVE_DELAY_MS - 1000).toISOString(); // prices read after the delay (a second's allowance for clocks)
    const q = await cashQuote(player, kind, id, { minAt, confirm: true });
    if (q.reason === "busy" || q.reason === "budget") return q;
    const after = await look();
    if (!after) return { ok: false, reason: "busy" };
    if (after.some((g) => g?.state === "post")) return { ok: false, reason: "grading" };
    if (after.some((g, i) => g && before[i] && g.score !== before[i]!.score)) return { ok: false, reason: "score" };
  } else {
    const q = await cashQuote(player, kind, id, { confirm: true });
    if (q.reason === "busy" || q.reason === "budget") return q;
  }
  const { data, error } = await db.rpc("cash_out", { p_player: player, p_kind: kind, p_id: id, p_pct: pct, p_expect: expect, p_mode: mode, p_min_at: minAt });
  if (error) return { ok: false, reason: "settled", message: error.message };
  return data;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (!apiKey) return json({ error: "ODDS_API_KEY secret is not set" }, 500);
  let body: any = {};
  try { body = await req.json(); } catch (_) { /* cron sends {} */ }
  try {
    if (body.action === "event") return json(await eventMarkets(Number(body.match_id)));
    if (body.action === "preload") return json(await preload(pick(body.sport)));
    if (body.action === "quote") {
      if (!/^[0-9a-f-]{36}$/i.test(String(body.player)) || !Number.isFinite(Number(body.id))) return json({ ok: false, reason: "gone" });
      return json(await cashQuote(String(body.player), body.kind === "parlay" ? "parlay" : "single", Number(body.id)));
    }
    if (body.action === "cashout") return json(await cashOut(body));
    return json(await sync(pick(body.sport)));
  } catch (e) {
    const msg = scrub(e);
    await db.from("sync_state").upsert({ key: pick(body.sport).key, last_error: msg });
    return json({ error: msg }, 502);
  }
});
