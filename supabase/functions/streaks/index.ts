// BetSim streaks: for every NFL, NBA, college football and MLB game in the next five days (set in streaks_todo) that has player props, looks up each
// player's last 10 games this season on ESPN (free, no key) and saves the stat for each prop they have into prop_form.
// The page pairs those games with the books' current line and price through get_prop_streaks(). Nothing here sets a price
// or predicts anything: a streak is only a count of past games against today's line.
// Runs from cron every 30 minutes. A player is fetched again only after 6 hours, so extra calls cost nothing.
import { createClient } from "npm:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
// ESPN turns away requests that do not say who they are, so every ESPN request names this app.
// One retry: ESPN sometimes drops a request when several go out at once.
const espn = async (url: string, retry = 1): Promise<any> => {
  try {
    const r = await fetch(url, { headers: { "User-Agent": "BetSim/1.0 (play-money sports simulator)", Accept: "application/json" }, signal: AbortSignal.timeout(12000) });
    if (!r.ok) throw new Error(`ESPN ${r.status}`);
    return await r.json();
  } catch (e) {
    if (!retry) throw e;
    await new Promise((z) => setTimeout(z, 800));
    return espn(url, retry - 1);
  }
};
const PATH: Record<string, string> = {
  americanfootball_nfl: "football/nfl",
  americanfootball_ncaaf: "football/college-football",
  basketball_nba: "basketball/nba",
  baseball_mlb: "baseball/mlb",
};
const pnorm = (s: string) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, "").replace(/[^a-z]/g, "");

type G = Record<string, string>;
const has = (g: G, k: string) => g[k] != null && g[k] !== "";
const n1 = (g: G, k: string) => has(g, k) ? (parseFloat(String(g[k]).split("-")[0].replace(/,/g, "")) || 0) : undefined; // "15-26" -> 15
const n2 = (g: G, k: string) => has(g, k) && String(g[k]).includes("-") ? (parseFloat(String(g[k]).split("-")[1].replace(/,/g, "")) || 0) : undefined;
const sum = (g: G, ...ks: string[]) => ks.some((k) => has(g, k)) ? ks.reduce((a, k) => a + (n1(g, k) ?? 0), 0) : undefined;

// market (without "player_") -> the stat in an ESPN game-log row. Same definitions the page uses for NFL streaks.
const FB: Record<string, (g: G) => number | undefined> = {
  pass_yds: (g) => n1(g, "passingYards"), pass_tds: (g) => n1(g, "passingTouchdowns"), pass_completions: (g) => n1(g, "completions"),
  pass_attempts: (g) => n1(g, "passingAttempts"), pass_interceptions: (g) => has(g, "passingYards") ? n1(g, "interceptions") : undefined,
  pass_longest_completion: (g) => n1(g, "longPassing"),
  rush_yds: (g) => n1(g, "rushingYards"), rush_attempts: (g) => n1(g, "rushingAttempts"), rush_tds: (g) => n1(g, "rushingTouchdowns"), rush_longest: (g) => n1(g, "longRushing"),
  receptions: (g) => n1(g, "receptions"), reception_yds: (g) => n1(g, "receivingYards"), reception_tds: (g) => n1(g, "receivingTouchdowns"), reception_longest: (g) => n1(g, "longReception"),
  rush_reception_yds: (g) => sum(g, "rushingYards", "receivingYards"), rush_reception_tds: (g) => sum(g, "rushingTouchdowns", "receivingTouchdowns"),
  pass_rush_yds: (g) => sum(g, "passingYards", "rushingYards"), pass_rush_reception_yds: (g) => sum(g, "passingYards", "rushingYards", "receivingYards"),
  pass_rush_reception_tds: (g) => sum(g, "passingTouchdowns", "rushingTouchdowns", "receivingTouchdowns"),
  sacks: (g) => has(g, "totalTackles") ? n1(g, "sacks") : undefined, solo_tackles: (g) => n1(g, "soloTackles"), tackles_assists: (g) => n1(g, "totalTackles"),
  assists: (g) => n1(g, "assistTackles"), defensive_interceptions: (g) => has(g, "totalTackles") ? n1(g, "interceptions") : undefined,
  field_goals: (g) => n1(g, "fieldGoalsMade-fieldGoalAttempts"), pats: (g) => n1(g, "extraPointsMade-extraPointAttempts"), kicking_points: (g) => n1(g, "totalKickingPoints"),
  td: (g) => sum(g, "rushingTouchdowns", "receivingTouchdowns"),
};
const FG = "fieldGoalsMade-fieldGoalsAttempted", TP = "threePointFieldGoalsMade-threePointFieldGoalsAttempted";
const NBA: Record<string, (g: G) => number | undefined> = {
  points: (g) => n1(g, "points"), rebounds: (g) => n1(g, "totalRebounds"), assists: (g) => n1(g, "assists"), threes: (g) => n1(g, TP),
  steals: (g) => n1(g, "steals"), blocks: (g) => n1(g, "blocks"), turnovers: (g) => n1(g, "turnovers"), blocks_steals: (g) => sum(g, "blocks", "steals"),
  points_rebounds: (g) => sum(g, "points", "totalRebounds"), points_assists: (g) => sum(g, "points", "assists"), rebounds_assists: (g) => sum(g, "totalRebounds", "assists"),
  points_rebounds_assists: (g) => sum(g, "points", "totalRebounds", "assists"), field_goals: (g) => n1(g, FG), field_goals_attempted: (g) => n2(g, FG),
  threes_attempted: (g) => n2(g, TP),
};
// Baseball keeps the whole market key ("batter_hits", "pitcher_strikeouts"): hits, walks and strikeouts mean different
// things for a batter and a pitcher. A batter's game log has at-bats, a pitcher's has innings; the other kind gives no value.
const bat = (f: (g: G) => number | undefined) => (g: G) => has(g, "atBats") ? f(g) : undefined;
const pit = (f: (g: G) => number | undefined) => (g: G) => has(g, "innings") ? f(g) : undefined;
const MLB: Record<string, (g: G) => number | undefined> = {
  batter_hits: bat((g) => n1(g, "hits")), batter_home_runs: bat((g) => n1(g, "homeRuns")), batter_rbis: bat((g) => n1(g, "RBIs")),
  batter_runs_scored: bat((g) => n1(g, "runs")), batter_walks: bat((g) => n1(g, "walks")), batter_strikeouts: bat((g) => n1(g, "strikeouts")),
  batter_hits_runs_rbis: bat((g) => sum(g, "hits", "runs", "RBIs")),
  pitcher_strikeouts: pit((g) => n1(g, "strikeouts")), pitcher_hits_allowed: pit((g) => n1(g, "hits")), pitcher_walks: pit((g) => n1(g, "walks")),
  pitcher_earned_runs: pit((g) => n1(g, "earnedRuns")),
  // "5.2" innings is 5 full innings and 2 outs
  pitcher_outs: pit((g) => { const [a, b] = String(g.innings).split("."); return (parseInt(a) || 0) * 3 + (parseInt(b) || 0); }),
};
const statsFor = (sk: string) => sk === "basketball_nba" ? NBA : sk === "baseball_mlb" ? MLB : FB;

const teamsCache = new Map<string, Promise<Map<string, string>>>();
async function teamId(sk: string, name: string) {
  if (!teamsCache.has(sk)) {
    teamsCache.set(sk, espn(`https://site.api.espn.com/apis/site/v2/sports/${PATH[sk]}/teams?limit=1000`).then((j) => {
      const m = new Map<string, string>();
      for (const { team: t } of j.sports?.[0]?.leagues?.[0]?.teams ?? []) for (const n of [t.displayName, `${t.location} ${t.name}`, t.shortDisplayName]) if (n && !m.has(pnorm(n))) m.set(pnorm(n), String(t.id));
      if (!m.size) throw new Error("no teams");
      return m;
    }));
    teamsCache.get(sk)!.catch(() => teamsCache.delete(sk));
  }
  return (await teamsCache.get(sk)!).get(pnorm(name));
}
// ESPN returns 100 players unless asked for more (college rosters run near 200).
// a roster that fails to load is not cached, so the next player on that team asks again; its players count as failed, not as missing
const rosterCache = new Map<string, Promise<Map<string, string>>>();
function roster(sk: string, id: string) {
  const key = sk + id;
  if (!rosterCache.has(key)) rosterCache.set(key, espn(`https://site.api.espn.com/apis/site/v2/sports/${PATH[sk]}/teams/${id}/roster?limit=300`).then((j) => {
    const m = new Map<string, string>();
    for (const a of j.athletes ?? []) for (const p of a.items ?? [a]) if (p?.id) m.set(pnorm(p.fullName || p.displayName), String(p.id));
    if (!m.size) throw new Error("empty roster");
    return m;
  }));
  rosterCache.get(key)!.catch(() => rosterCache.delete(key));
  return rosterCache.get(key)!;
}
// the player's games this season (no preseason), oldest first, at most the last 10
async function gameLog(sk: string, aid: string) {
  const j = await espn(`https://site.api.espn.com/apis/common/v3/sports/${PATH[sk]}/athletes/${aid}/gamelog`);
  const names: string[] = j.names ?? [], meta = j.events ?? {}, seen = new Set<string>(), out: { d: string; l: string; g: G }[] = [];
  for (const st of j.seasonTypes ?? []) {
    if (/pre/i.test(st.displayName ?? "")) continue;
    for (const c of st.categories ?? []) if (c.type === "event") for (const e of c.events ?? []) {
      const m = meta[e.eventId]; if (!m || seen.has(String(e.eventId))) continue; seen.add(String(e.eventId));
      out.push({ d: m.gameDate, l: (m.atVs === "@" ? "@" : "") + (m.opponent?.abbreviation ?? ""), g: Object.fromEntries(names.map((n, i) => [n, e.stats?.[i]])) });
    }
  }
  return out.sort((a, b) => Date.parse(a.d) - Date.parse(b.d)).filter((x) => Date.parse(x.d) < Date.now() - 3 * 3600e3).slice(-10);
}

Deno.serve(async () => {
  const t0 = Date.now();
  // games that started more than two days ago no longer need their rows
  const { data: old } = await db.from("matches").select("id").lt("commence_time", new Date(Date.now() - 2 * 864e5).toISOString()).gt("commence_time", new Date(Date.now() - 30 * 864e5).toISOString());
  if (old?.length) await db.from("prop_form").delete().in("match_id", old.map((x) => x.id));
  const { data: todo, error } = await db.rpc("streaks_todo", { p_sports: Object.keys(PATH) });
  if (error) return Response.json({ error: error.message }, { status: 500 });
  let done = 0, missing = 0, failed = 0;
  const queue = [...(todo ?? [])];
  async function work() {
    while (queue.length && Date.now() - t0 < 110e3) {
      const t = queue.shift()!;
      try {
        let aid: string | undefined, teams = 0;
        for (const side of [t.away, t.home]) {
          const id = await teamId(t.sport_key, side); if (!id) continue;
          teams++; aid = (await roster(t.sport_key, id)).get(pnorm(t.player)); if (aid) break;
        }
        if (!aid && teams < 2) throw new Error("team not matched"); // retried next run, not marked missing
        const now = new Date().toISOString();
        if (!aid) { missing++; await db.from("prop_form").upsert({ match_id: t.match_id, player: t.player, stat: "", vals: [], labels: [], updated_at: now }); continue; }
        const games = await gameLog(t.sport_key, aid), S = statsFor(t.sport_key);
        const rows = [{ match_id: t.match_id, player: t.player, stat: "", vals: [], labels: [], updated_at: now }];
        for (const st of t.stats as string[]) {
          const f = S[st]; if (!f) continue;
          const g = games.map((x) => ({ v: f(x.g), l: x.l })).filter((x) => x.v !== undefined);
          rows.push({ match_id: t.match_id, player: t.player, stat: st, vals: g.map((x) => x.v) as never[], labels: g.map((x) => x.l) as never[], updated_at: now });
        }
        const { error: e } = await db.from("prop_form").upsert(rows); if (e) throw e;
        done++;
      } catch (_) { failed++; }
    }
  }
  await Promise.all(Array.from({ length: 6 }, work));
  return Response.json({ ok: true, players: done, not_on_espn: missing, failed, left: queue.length, ms: Date.now() - t0 });
});
