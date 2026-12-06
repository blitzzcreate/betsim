// BetSim futures: the Super Bowl winner market (the one NFL futures market the Odds API offers).
// Run by cron twice a day. Costs 1 API credit per refresh. Teams the books stop listing become unbettable.
// Settled from ESPN's Super Bowl result: the winner's bets win, every other team's lose.
// The Odds API key is read from the Supabase secret ODDS_API_KEY — it is never stored in the repo.
import { createClient } from "npm:@supabase/supabase-js@2";

const FUT = "americanfootball_nfl_super_bowl_winner";
const NFL = "americanfootball_nfl";
const API = "https://api.the-odds-api.com/v4";
const ESPN = "https://site.api.espn.com/apis/site/v2/sports/football/nfl";
const BOOKS = ["draftkings", "fanduel", "betmgm", "williamhill_us", "espnbet", "fanatics", "betrivers", "hardrockbet", "bovada", "betonlineag"];
const MIN_INTERVAL_MS = 6 * 3600 * 1000;

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const apiKey = Deno.env.get("ODDS_API_KEY") ?? "";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const scrub = (e: unknown) => String(e instanceof Error ? e.message : e).replaceAll(apiKey, "***");

async function run() {
  const { data: st } = await db.from("sync_state").select("*").eq("key", FUT).maybeSingle();
  if (st?.last_run_at && Date.now() - new Date(st.last_run_at).getTime() < MIN_INTERVAL_MS) return { skipped: true, reason: "refreshed recently" };
  const ts = new Date().toISOString();
  await db.from("sync_state").upsert({ key: FUT, last_run_at: ts });

  // 1) settle once the Super Bowl has been played
  const { data: open } = await db.from("matches").select("*").eq("sport_key", FUT).eq("status", "open");
  let settled = 0;
  for (const m of open ?? []) {
    if (!m.commence_time || new Date(m.commence_time).getTime() - 12 * 3600 * 1000 > Date.now()) continue;
    const sb = await (await fetch(`${ESPN}/scoreboard?seasontype=3&week=5`)).json();
    const ev = (sb.events ?? []).find((e: any) => Math.abs(new Date(e.date).getTime() - new Date(m.commence_time).getTime()) < 5 * 86400 * 1000);
    const state = ev?.status?.type?.state;
    if (state === "in" || state === "post") await db.from("outcomes").update({ active: false }).eq("match_id", m.id);
    const winner = ev?.status?.type?.completed ? ev.competitions?.[0]?.competitors?.find((c: any) => c.winner)?.team?.displayName : null;
    if (!winner) continue;
    const { data: outs } = await db.from("outcomes").select("id,label").eq("match_id", m.id).is("result", null);
    if (!(outs ?? []).some((o: any) => o.label === winner)) throw new Error(`winner "${winner}" is not among the listed teams`);
    await db.rpc("set_outcome_results", { p_results: (outs ?? []).map((o: any) => ({ id: o.id, result: o.label === winner ? "won" : "lost" })) });
    await db.from("matches").update({ status: "settled", settled_at: ts }).eq("id", m.id);
    await db.rpc("apply_outcome_results", { p_match: m.id });
    settled++;
  }
  if (settled) { await db.from("sync_state").upsert({ key: FUT, last_ok_at: ts, last_error: null }); return { ok: true, settled }; }

  // 2) refresh prices: for the market, use the first preferred book that lists it
  const qs = new URLSearchParams({ apiKey, bookmakers: BOOKS.join(","), markets: "outrights", oddsFormat: "decimal", dateFormat: "iso" });
  const res = await fetch(`${API}/sports/${FUT}/odds?${qs}`);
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
    const { data: m, error } = await db.from("matches").upsert({
      source: "futures", external_id: g.id, sport_key: FUT, sport: "American Football", league: "NFL",
      home: "Super Bowl winner", away: "NFL futures", commence_time: g.commence_time,
      odds_home: 1.01, odds_away: 1.01, odds_draw: null, bookmaker: book.title, odds_updated_at: ts,
    }, { onConflict: "external_id" }).select("id,status").single();
    if (error) throw new Error(`match upsert: ${error.message}`);
    if (m.status !== "open") continue;
    const { error: e2 } = await db.from("outcomes").upsert([...rows.values()].map((r) => ({ ...r, match_id: m.id })), { onConflict: "match_id,sel_key" });
    if (e2) throw new Error(`outcomes upsert: ${e2.message}`);
    await db.from("outcomes").update({ active: false }).eq("match_id", m.id).lt("updated_at", ts);
    teams += rows.size;
  }
  await db.from("sync_state").upsert({ key: FUT, last_ok_at: ts, last_error: null, games_upserted: teams });
  return { ok: true, teams, cost };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (!apiKey) return json({ error: "ODDS_API_KEY secret is not set" }, 500);
  try { return json(await run()); }
  catch (e) {
    const msg = scrub(e);
    await db.from("sync_state").upsert({ key: FUT, last_error: msg });
    return json({ error: msg }, 502);
  }
});
