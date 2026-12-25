// BetSim "injuries": keeps player_status, the players ESPN lists as out, on a long-term list, or doubtful (free, no key).
// The database refuses bets on the ones who are out (see supabase/sql/out_players.sql). pg_cron calls this every 5 minutes; a sport is
// read only when a game is near: every time within 6 hours of one, every half hour before that.
import { createClient } from "npm:@supabase/supabase-js@2";
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
// sport_key -> [ESPN path, how old an entry may be in days]. College reports are patchy and can be years old, so only recent ones count.
export const FEEDS: Record<string, [string, number]> = { americanfootball_nfl: ["football/nfl", 400], basketball_nba: ["basketball/nba", 400], icehockey_nhl: ["hockey/nhl", 400],
  baseball_mlb: ["baseball/mlb", 400], americanfootball_ncaaf: ["football/college-football", 14], basketball_ncaab: ["basketball/mens-college-basketball", 14] };
export const pnorm = (s: any): string => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, "").replace(/[^a-z]/g, "");
export function statusOf(i: any): "out" | "ir" | "doubtful" | null {
  const s = String(i?.status ?? ""), f = String(i?.details?.fantasyStatus?.description ?? "");
  if (/^active$/i.test(s)) return null;
  return /reserve|suspen|physically unable|\bpup\b|non-football/i.test(s) ? "ir" : /^out$/i.test(s) ? "out" : /doubt/i.test(s) || /doubt/i.test(f) ? "doubtful" : null;
}
export function rowsOf(feed: any, days: number, now = Date.now()) {
  const out = new Map<string, any>();
  for (const t of feed?.injuries ?? []) for (const i of t.injuries ?? []) {
    const st = statusOf(i), name = i.athlete?.displayName, at = Date.parse(i.date ?? "");
    if (!st || !name || !(now - at < days * 864e5)) continue;
    out.set(`${t.displayName}|${pnorm(name)}`, { team: t.displayName, name, name_key: pnorm(name), status: st });
  }
  return [...out.values()];
}
Deno.serve(async () => {
  const now = Date.now(), done: Record<string, unknown> = {};
  for (const [key, [path, days]] of Object.entries(FEEDS)) {
    try {
      const { data: m } = await db.from("matches").select("commence_time").eq("sport_key", key).eq("source", "odds_api").eq("status", "open").gt("commence_time", new Date(now - 4 * 3600e3).toISOString()).order("commence_time").limit(1).maybeSingle();
      const h = m ? (Date.parse(m.commence_time) - now) / 3600e3 : 1e9;
      if (h > 7 * 24 || (h > 6 && new Date().getUTCMinutes() % 30 >= 5)) continue;
      const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${path}/injuries`, { headers: { "User-Agent": "BetSim/1.0 (play-money simulator)", Accept: "application/json" } });
      if (!r.ok) throw new Error(`espn ${r.status}`);
      const feed = await r.json();
      // a professional league with nobody hurt is a broken answer, not good news: the last list stays
      if (days > 14 && (feed.injuries ?? []).length < 10) throw new Error("short list");
      const rows = rowsOf(feed, days), { error } = await db.rpc("set_player_status", { p_sport: key, p_rows: rows });
      if (error) throw new Error(error.message);
      done[key] = rows.length;
    } catch (e) { done[key] = String((e as Error)?.message ?? e); }
  }
  return Response.json({ ok: true, ...done });
});
