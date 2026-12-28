// BetSim futures: championship winner markets, the only futures the Odds API offers.
// Run by cron twice a day. Each championship costs 1 API credit per refresh. Teams the books stop listing become unbettable.
// Settled from ESPN's results: the champion's bets win, every other team's lose. Nothing is settled unless ESPN names a winner
// that is one of the listed teams.
//  - action "quote" (called when a player taps Cash out on a bet with a futures pick): makes sure those picks have a current
//    price, at most one paid request a minute per championship and within the cash-out daily credit budget.
// The Odds API key is read from the Supabase secret ODDS_API_KEY — it is never stored in the repo.
import { createClient } from "npm:@supabase/supabase-js@2";

// final: matches ESPN's note on the deciding game or series. series: decided over several games.
const CHAMPS = [
  { key: "americanfootball_nfl_super_bowl_winner", league: "NFL", sport: "American Football", title: "Super Bowl winner", espn: "football/nfl", final: /^Super Bowl/i, series: false },
  { key: "basketball_nba_championship_winner", league: "NBA", sport: "Basketball", title: "NBA champion", espn: "basketball/nba", final: /^NBA Finals/i, series: true },
  { key: "icehockey_nhl_championship_winner", league: "NHL", sport: "Ice Hockey", title: "Stanley Cup winner", espn: "hockey/nhl", final: /^Stanley Cup Final/i, series: true },
  { key: "baseball_mlb_world_series_winner", league: "MLB", sport: "Baseball", title: "World Series winner", espn: "baseball/mlb", final: /^World Series/i, series: true },
  { key: "americanfootball_ncaaf_championship_winner", league: "College football", sport: "American Football", title: "College football champion", espn: "football/college-football", final: /College Football Playoff National Championship/i, series: false },
  { key: "basketball_ncaab_championship_winner", league: "College basketball", sport: "Basketball", title: "College basketball champion", espn: "basketball/mens-college-basketball", final: /Men.s Basketball Championship - National Championship/i, series: false },
];
type Champ = typeof CHAMPS[number];
const NFL = "americanfootball_nfl";
const API = "https://api.the-odds-api.com/v4";
const ESPN = "https://site.api.espn.com/apis/site/v2/sports";
const BOOKS = ["draftkings", "fanduel", "betmgm", "williamhill_us", "espnbet", "fanatics", "betrivers", "hardrockbet", "bovada", "betonlineag"];
const MIN_INTERVAL_MS = 6 * 3600 * 1000;

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const apiKey = Deno.env.get("ODDS_API_KEY") ?? "";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const scrub = (e: unknown) => String(e instanceof Error ? e.message : e).replaceAll(apiKey, "***");

const etDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(d).replaceAll("-", "");
async function espn(path: string) {
  const res = await fetch(`${ESPN}/${path}`, { headers: { "User-Agent": "BetSim/1.0 (NFL play-money simulator)", Accept: "application/json" } });
  if (!res.ok) throw new Error(`espn ${res.status}`);
  return await res.json();
}

// What ESPN says about a championship: when the season ends, and whether the deciding game or series is under way or over.
// since: only games after this moment count, so last season's champion is never picked up.
// Exported for tests.
export function readFinal(c: { final: RegExp; series: boolean }, events: any[], since: number) {
  let live = false, winner: string | null = null, gameDate: string | null = null, names: string[] = [];
  for (const e of events ?? []) {
    const comp = e.competitions?.[0];
    if (!comp || !(new Date(e.date).getTime() > since)) continue;
    if (!(comp.notes ?? []).some((n: any) => c.final.test(String(n.headline ?? "")))) continue;
    const state = e.status?.type?.state, done = e.status?.type?.completed === true;
    if (c.series) {
      const s = comp.series;
      if (!s?.completed) continue;
      const top = [...(s.competitors ?? [])].sort((a: any, b: any) => Number(b.wins) - Number(a.wins))[0];
      const second = [...(s.competitors ?? [])].sort((a: any, b: any) => Number(b.wins) - Number(a.wins))[1];
      if (!top || !(Number(top.wins) >= 4) || Number(second?.wins) >= Number(top.wins)) continue;
      const t = (comp.competitors ?? []).find((x: any) => String(x.id) === String(top.id) || String(x.team?.id) === String(top.id));
      if (done && t?.team?.displayName) { winner = t.team.displayName; names = teamNames(t.team); }
    } else {
      gameDate = e.date;
      if (state === "in" || state === "post") live = true;
      const w = done ? (comp.competitors ?? []).filter((x: any) => x.winner === true) : [];
      if (w.length === 1 && w[0].team?.displayName) { winner = w[0].team.displayName; names = teamNames(w[0].team); }
    }
  }
  return { live, winner, gameDate, names };
}
// The sportsbook and ESPN sometimes spell a team differently ("Los Angeles Clippers" / "LA Clippers").
const norm = (t: string) => String(t ?? "").toLowerCase().replace(/\bla\b/g, "los angeles").replace(/&/g, "and").replace(/[^a-z0-9]/g, "");
const teamNames = (t: any) => [t.displayName, `${t.location ?? ""} ${t.name ?? ""}`].filter((x) => norm(x)).map(norm);
// The one listed team that is the champion, or null when it can't be told for certain.
export function pickWinner(labels: string[], names: string[]) {
  const hit = labels.filter((l) => names.includes(norm(l)));
  return hit.length === 1 ? hit[0] : null;
}

async function espnCheck(c: Champ, since: number) {
  const now = await espn(`${c.espn}/scoreboard`);
  const season = now.leagues?.[0]?.season;
  const events = [...(now.events ?? [])];
  // Outside the regular season, look back a few days so a missed run still finds the result. (ESPN ignores date ranges here.)
  if (Number(season?.type?.type) !== 2 && Number(season?.type?.type) !== 1) {
    for (let i = 1; i <= 4; i++) {
      try { events.push(...((await espn(`${c.espn}/scoreboard?dates=${etDay(new Date(Date.now() - i * 86400 * 1000))}`)).events ?? [])); } catch (_) { /* skip that day */ }
    }
  }
  if (c.league === "NFL") { try { events.push(...((await espn(`${c.espn}/scoreboard?seasontype=3&week=5`)).events ?? [])); } catch (_) { /* not scheduled yet */ } }
  return { end: season?.endDate ? new Date(season.endDate).toISOString() : null, ...readFinal(c, events, since) };
}

async function runOne(c: Champ, ts: string) {
  const { data: st } = await db.from("sync_state").select("*").eq("key", c.key).maybeSingle();
  if (st?.last_run_at && Date.now() - new Date(st.last_run_at).getTime() < MIN_INTERVAL_MS) return { skipped: true, reason: "refreshed recently" };
  await db.from("sync_state").upsert({ key: c.key, last_run_at: ts });

  // 1) settle once ESPN names the champion; close betting while a one-game final is being played
  const { data: open } = await db.from("matches").select("*").eq("sport_key", c.key).eq("status", "open");
  const since = Math.min(Date.now(), ...(open ?? []).map((m: any) => new Date(m.created_at).getTime()));
  let info: Awaited<ReturnType<typeof espnCheck>> | null = null;
  let espnError: string | null = null;
  try { info = await espnCheck(c, since); } catch (e) { info = null; espnError = scrub(e).slice(0, 120); } // ESPN is unreachable: prices still refresh, nothing settles
  if (info?.winner && (open ?? []).length) {
    let settled = 0;
    for (const m of open ?? []) {
      const { data: outs } = await db.from("outcomes").select("id,label").eq("match_id", m.id).is("result", null);
      const champ = pickWinner((outs ?? []).map((o: any) => o.label), info.names);
      if (!champ) throw new Error(`winner "${info.winner}" is not among the listed teams`);
      await db.from("outcomes").update({ active: false }).eq("match_id", m.id);
      await db.rpc("set_outcome_results", { p_results: (outs ?? []).map((o: any) => ({ id: o.id, result: o.label === champ ? "won" : "lost" })) });
      await db.from("matches").update({ status: "settled", settled_at: ts }).eq("id", m.id);
      await db.rpc("apply_outcome_results", { p_match: m.id });
      settled++;
    }
    await db.from("sync_state").upsert({ key: c.key, last_ok_at: ts, last_error: null });
    return { ok: true, settled, winner: info.winner };
  }
  if (info?.live) {
    for (const m of open ?? []) await db.from("outcomes").update({ active: false }).eq("match_id", m.id);
    await db.from("sync_state").upsert({ key: c.key, last_ok_at: ts, last_error: null });
    return { ok: true, closed: true };
  }

  // Championship prices now come from Kalshi (sync-kalshi-futures), free. These sportsbook markets only finish grading the
  // bets already on them; set app_config futures_odds_api = 1 to buy their prices again.
  const { data: fo } = await db.from("app_config").select("value").eq("key", "futures_odds_api").maybeSingle();
  if (!fo || Number(fo.value) !== 1) {
    for (const m of open ?? []) await db.from("outcomes").update({ active: false }).eq("match_id", m.id).eq("active", true);
    await db.from("sync_state").upsert({ key: c.key, last_ok_at: ts, last_error: espnError ? `ESPN: ${espnError}` : null });
    return { ok: true, priced: false, reason: "prices come from Kalshi" };
  }
  // 2) refresh prices: for the market, use the first preferred book that lists it
  const qs = new URLSearchParams({ apiKey, bookmakers: BOOKS.join(","), markets: "outrights", oddsFormat: "decimal", dateFormat: "iso" });
  const res = await fetch(`${API}/sports/${c.key}/odds?${qs}`);
  const cost = Number(res.headers.get("x-requests-last") ?? 0), remaining = res.headers.get("x-requests-remaining");
  if (cost) await db.rpc("add_api_usage", { p_credits: cost });
  if (remaining) await db.from("sync_state").upsert({ key: NFL, requests_remaining: remaining });
  if (!res.ok) throw new Error(`odds ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const events = await res.json();
  let teams = 0;
  for (const g of events ?? []) {
    const books = (g.bookmakers ?? []).filter((b: any) => (b.markets ?? []).some((k: any) => k.key === "outrights"))
      .sort((a: any, b: any) => (BOOKS.indexOf(a.key) + 99) % 99 - (BOOKS.indexOf(b.key) + 99) % 99);
    const book = books[0]; if (!book) continue;
    const market = book.markets.find((k: any) => k.key === "outrights");
    const rows = new Map<string, any>();
    for (const o of market.outcomes ?? []) {
      if (!o.price || o.price <= 1) continue;
      rows.set(o.name, { market_key: "outrights", label: o.name, player: null, point: null, price: o.price, book: book.title, sel_key: `outrights|${o.name}||`, active: true, updated_at: ts });
    }
    if (!rows.size) continue;
    // Betting closes at commence_time. The Odds API's date for a futures market is not the final, so it is never used. ESPN's is:
    // the final's start once it is on the schedule, until then the last day of the season. No date from ESPN yet: try again next run.
    const was = (open ?? []).find((m: any) => m.external_id === g.id)?.commence_time ?? null;
    const future = (d: string | null) => (d && new Date(d).getTime() > Date.now() ? d : null);
    const closes = future(info?.gameDate ?? null) ?? future(info?.end ?? null) ?? future(was);
    if (!closes) continue;
    const { data: m, error } = await db.from("matches").upsert({
      source: "futures", external_id: g.id, sport_key: c.key, sport: c.sport, league: c.league,
      home: c.title, away: `${c.league} futures`, commence_time: closes,
      odds_home: 1.01, odds_away: 1.01, odds_draw: null, bookmaker: book.title, odds_updated_at: ts,
    }, { onConflict: "external_id" }).select("id,status").single();
    if (error) throw new Error(`match upsert: ${error.message}`);
    if (m.status !== "open") continue;
    const { error: e2 } = await db.from("outcomes").upsert([...rows.values()].map((r) => ({ ...r, match_id: m.id })), { onConflict: "match_id,sel_key" });
    if (e2) throw new Error(`outcomes upsert: ${e2.message}`);
    await db.from("outcomes").update({ active: false }).eq("match_id", m.id).lt("updated_at", ts);
    teams += rows.size;
  }
  await db.from("sync_state").upsert({ key: c.key, last_ok_at: ts, last_error: espnError ? `ESPN: ${espnError}` : null, games_upserted: teams });
  return { ok: true, teams, cost, espnError };
}

// One championship failing (a sport out of season, a bad response) never stops the others.
async function run() {
  const ts = new Date().toISOString(), out: Record<string, unknown> = {};
  for (const c of CHAMPS) {
    try { out[c.league] = await runOne(c, ts); }
    catch (e) { const msg = scrub(e); await db.from("sync_state").upsert({ key: c.key, last_error: msg }); out[c.league] = { error: msg }; }
  }
  return out;
}

// ---------- Cash out prices ----------
// Only a price a sportsbook is quoting right now is used. A team no book lists has no offer, never an estimate.
const bookRank = (k: string) => (BOOKS.indexOf(k) === -1 ? 99 : BOOKS.indexOf(k));
function priceFor(ev: any, w: { outcome_id: number; label: string }) {
  if (!ev) return { outcome_id: w.outcome_id, price: null, book: null, reason: "closed", detail: null };
  let offered = false;
  for (const b of [...(ev.bookmakers ?? [])].sort((x: any, y: any) => bookRank(x.key) - bookRank(y.key))) {
    const m = (b.markets ?? []).find((x: any) => x.key === "outrights");
    if (!m) continue;
    offered = true;
    const hit = (m.outcomes ?? []).find((o: any) => o.name === w.label && o.price > 1);
    if (hit) return { outcome_id: w.outcome_id, price: hit.price, book: b.title, reason: null, detail: null };
  }
  return { outcome_id: w.outcome_id, price: null, book: null, reason: offered ? "no_line" : "paused", detail: null };
}

// Returns the offer, or { more: true } when the bet also has game picks that the sync-nfl function must price.
async function quote(player: string, kind: string, id: number) {
  const calc = async () => { const { data, error } = await db.rpc("cash_need", { p_player: player, p_kind: kind, p_id: id }); if (error) throw new Error(`cash_need: ${error.message}`); return data as any; };
  const isFut = (n: any) => n.market_key === "outrights" && (CHAMPS.some((c) => c.key === n.sport_key) || /^golf_\w+_winner$/.test(n.sport_key)); // a golf major the golf function priced from the sportsbooks
  let c = await calc();
  const futs: any[] = (c?.need ?? []).filter(isFut);
  if (futs.length) {
    const keys = new Map<string, Set<number>>();
    for (const n of futs) (keys.get(n.sport_key) ?? keys.set(n.sport_key, new Set()).get(n.sport_key)!).add(Number(n.match_id));
    // Budget guard: cash out has its own daily credit cap, and the monthly reserve is never touched
    const { data: cfg } = await db.from("app_config").select("*");
    const conf = Object.fromEntries((cfg ?? []).map((r: any) => [r.key, Number(r.value)]));
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
    const { data: usage } = await db.from("api_usage").select("cashout").eq("day", today).maybeSingle();
    const { data: st } = await db.from("sync_state").select("requests_remaining").eq("key", NFL).maybeSingle();
    if ((usage?.cashout ?? 0) + keys.size > (conf.cashout_daily_credit_budget ?? 300)) return { ok: false, reason: "budget" };
    if (st?.requests_remaining && Number(st.requests_remaining) - keys.size < (conf.quota_reserve ?? 1500)) return { ok: false, reason: "budget" };
    let waiting = false;
    for (const [sportKey, matchIds] of keys) {
      // one paid request a minute per championship, however many players ask
      if ((await db.rpc("cash_claim", { p_key: `o:${sportKey}`, p_secs: 60 })).data !== true) { waiting = true; continue; }
      try {
        const qs = new URLSearchParams({ apiKey, bookmakers: BOOKS.join(","), markets: "outrights", oddsFormat: "decimal", dateFormat: "iso" });
        const res = await fetch(`${API}/sports/${sportKey}/odds?${qs}`);
        const cost = Number(res.headers.get("x-requests-last") ?? 0), remaining = res.headers.get("x-requests-remaining");
        if (cost) { await db.rpc("add_api_usage", { p_credits: cost }); await db.rpc("add_cashout_usage", { p_credits: cost }); }
        if (remaining) await db.from("sync_state").upsert({ key: NFL, requests_remaining: remaining });
        if (!res.ok) throw new Error(`odds ${res.status}: ${(await res.text()).slice(0, 200)}`);
        const byExt = new Map(((await res.json()) ?? []).map((g: any) => [g.id, g]));
        for (const matchId of matchIds) {
          const { data: wanted, error } = await db.rpc("cash_wanted", { p_markets: ["outrights"], p_match: matchId });
          if (error) throw new Error(`cash_wanted: ${error.message}`);
          const rows = (wanted ?? []).map((w: any) => priceFor(byExt.get(w.ext), w));
          if (rows.length) { const { error: e2 } = await db.rpc("cash_store", { p_rows: rows }); if (e2) throw new Error(`cash_store: ${e2.message}`); }
        }
      } catch (e) { await db.from("cash_refresh").delete().eq("key", `o:${sportKey}`); throw e; }
    }
    c = await calc();
    // someone else's request is in flight: give it a moment to land
    for (let i = 0; waiting && i < 3 && (c?.need ?? []).some(isFut); i++) { await new Promise((r) => setTimeout(r, 1200)); c = await calc(); }
    if ((c?.need ?? []).some(isFut)) return { ok: false, reason: "busy" };
  }
  if ((c?.need ?? []).length) return { more: true };
  if (c?.reason === "tap") return { ok: false, reason: "busy" };
  const { need: _n, ...rest } = c ?? { ok: false, reason: "gone" };
  return rest;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (!apiKey) return json({ error: "ODDS_API_KEY secret is not set" }, 500);
  let body: any = {};
  try { body = await req.json(); } catch (_) { /* cron sends {} */ }
  if (body.action === "quote") {
    if (!/^[0-9a-f-]{36}$/i.test(String(body.player)) || !Number.isFinite(Number(body.id))) return json({ ok: false, reason: "gone" });
    try { return json(await quote(String(body.player), body.kind === "parlay" ? "parlay" : "single", Number(body.id))); }
    catch (e) { return json({ error: scrub(e) }, 502); }
  }
  try { return json(await run()); }
  catch (e) { return json({ error: scrub(e) }, 502); }
});
