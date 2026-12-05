// Syncs real NFL games + moneyline odds from The Odds API into `matches`,
// and settles finished games from official scores.
// The API key is read from the Supabase secret ODDS_API_KEY — never stored in the repo.
import { createClient } from "npm:@supabase/supabase-js@2";

const SPORT = "americanfootball_nfl";
const API = "https://api.the-odds-api.com/v4/sports";
const MIN_INTERVAL_MS = 4 * 60 * 1000; // ignore calls more often than this (protects API quota)
const BOOK_PREFERENCE = ["draftkings", "fanduel", "betmgm", "caesars", "betrivers"];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async () => {
  const apiKey = Deno.env.get("ODDS_API_KEY");
  if (!apiKey) return json({ error: "ODDS_API_KEY secret is not set" }, 500);
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const { data: state } = await db.from("sync_state").select("*").eq("key", SPORT).maybeSingle();
  if (state?.last_run_at && Date.now() - new Date(state.last_run_at).getTime() < MIN_INTERVAL_MS) {
    return json({ skipped: true, reason: "synced recently", last_run_at: state.last_run_at });
  }
  await db.from("sync_state").upsert({ key: SPORT, last_run_at: new Date().toISOString() });

  try {
    // 1) Upcoming games + odds
    const oddsRes = await fetch(`${API}/${SPORT}/odds?apiKey=${apiKey}&regions=us&markets=h2h&oddsFormat=decimal&dateFormat=iso`);
    if (!oddsRes.ok) throw new Error(`odds ${oddsRes.status}: ${(await oddsRes.text()).slice(0, 200)}`);
    const remaining = oddsRes.headers.get("x-requests-remaining");
    const games = await oddsRes.json();

    const rows = [];
    for (const g of games) {
      const books = g.bookmakers ?? [];
      const book = BOOK_PREFERENCE.map((k) => books.find((b: any) => b.key === k)).find(Boolean) ?? books[0];
      const h2h = book?.markets?.find((m: any) => m.key === "h2h");
      const home = h2h?.outcomes?.find((o: any) => o.name === g.home_team)?.price;
      const away = h2h?.outcomes?.find((o: any) => o.name === g.away_team)?.price;
      if (!home || !away) continue;
      rows.push({
        source: "odds_api", external_id: g.id, sport_key: SPORT,
        sport: "American Football", league: "NFL",
        home: g.home_team, away: g.away_team, commence_time: g.commence_time,
        odds_home: home, odds_away: away, odds_draw: null,
        bookmaker: book.title, odds_updated_at: book.last_update ?? new Date().toISOString(),
      });
    }
    // Only refresh odds for games that haven't been settled
    let upserted = 0;
    if (rows.length) {
      const { data: settled } = await db.from("matches").select("external_id")
        .in("external_id", rows.map((r) => r.external_id)).neq("status", "open");
      const skip = new Set((settled ?? []).map((r: any) => r.external_id));
      const fresh = rows.filter((r) => !skip.has(r.external_id));
      if (fresh.length) {
        const { error } = await db.from("matches").upsert(fresh, { onConflict: "external_id" });
        if (error) throw new Error(`upsert: ${error.message}`);
      }
      upserted = fresh.length;
    }

    // 2) Scores for recent games -> settle bets
    const scoresRes = await fetch(`${API}/${SPORT}/scores?apiKey=${apiKey}&daysFrom=3&dateFormat=iso`);
    if (!scoresRes.ok) throw new Error(`scores ${scoresRes.status}: ${(await scoresRes.text()).slice(0, 200)}`);
    const scores = await scoresRes.json();
    let settledCount = 0;
    for (const s of scores) {
      if (!s.completed || !s.scores) continue;
      const hs = Number(s.scores.find((x: any) => x.name === s.home_team)?.score);
      const as = Number(s.scores.find((x: any) => x.name === s.away_team)?.score);
      if (!Number.isFinite(hs) || !Number.isFinite(as)) continue;
      const { data: m } = await db.from("matches").select("id,status").eq("external_id", s.id).maybeSingle();
      if (!m || m.status !== "open") continue;
      const { error } = await db.rpc("settle_match", { p_match: m.id, p_home_score: hs, p_away_score: as });
      if (error) throw new Error(`settle: ${error.message}`);
      settledCount++;
    }

    await db.from("sync_state").upsert({
      key: SPORT, last_run_at: new Date().toISOString(), last_ok_at: new Date().toISOString(), last_error: null,
      requests_remaining: scoresRes.headers.get("x-requests-remaining") ?? remaining,
      games_upserted: upserted, games_settled: settledCount,
    });
    return json({ ok: true, games: upserted, settled: settledCount });
  } catch (e) {
    const msg = String(e instanceof Error ? e.message : e).replace(apiKey, "***");
    await db.from("sync_state").upsert({ key: SPORT, last_run_at: new Date().toISOString(), last_error: msg });
    return json({ error: msg }, 502);
  }
});
