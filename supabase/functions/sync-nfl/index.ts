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

// The account's remaining credits are kept on the NFL row of sync_state (one Odds API key serves every sport).
const QUOTA_KEY = "americanfootball_nfl";
const API = "https://api.the-odds-api.com/v4";
// ESPN turns away requests that do not say who they are, so every ESPN request names this app.
const espn = (url: string) => fetch(url, { headers: { "User-Agent": "BetSim/1.0 (play-money sports simulator)", Accept: "application/json" } });

type Sport = {
  id: string; key: string; espn: string; sbq: string; sport: string; league: string;
  // how old per-game markets may get: close to the start, and further out
  freshNear: number; freshFar: number;
};
const SPORTS: Record<string, Sport> = {
  nfl: { id: "nfl", key: "americanfootball_nfl", espn: "football/nfl", sbq: "", sport: "American Football", league: "NFL", freshNear: 3600e3, freshFar: 3 * 3600e3 },
  ncaaf: { id: "ncaaf", key: "americanfootball_ncaaf", espn: "football/college-football", sbq: "&groups=80&limit=300", sport: "American Football", league: "NCAAF", freshNear: 3600e3, freshFar: 3 * 3600e3 },
  nba: { id: "nba", key: "basketball_nba", espn: "basketball/nba", sbq: "", sport: "Basketball", league: "NBA", freshNear: 3600e3, freshFar: 3 * 3600e3 },
  mlb: { id: "mlb", key: "baseball_mlb", espn: "baseball/mlb", sbq: "", sport: "Baseball", league: "MLB", freshNear: 3600e3, freshFar: 3 * 3600e3 },
  // "College Basketball" (not "Basketball") so a bet's sport tells the page which of the two it is
  ncaab: { id: "ncaab", key: "basketball_ncaab", espn: "basketball/mens-college-basketball", sbq: "&groups=50&limit=400", sport: "College Basketball", league: "NCAAB", freshNear: 3600e3, freshFar: 3 * 3600e3 },
  nhl: { id: "nhl", key: "icehockey_nhl", espn: "hockey/nhl", sbq: "", sport: "Ice Hockey", league: "NHL", freshNear: 3600e3, freshFar: 3 * 3600e3 },
};
const pick = (id: unknown) => (typeof id === "string" && Object.hasOwn(SPORTS, id) ? SPORTS[id] : SPORTS.nfl);
const sportOf = (key: string) => Object.values(SPORTS).find((s) => s.key === key) ?? SPORTS.nfl;
const espnBase = (sp: Sport) => `https://site.api.espn.com/apis/site/v2/sports/${sp.espn}`;
// Up to 10 bookmakers cost the same as one region; the first book in this list that offers a market is used.
const BOOKS = ["draftkings", "fanduel", "betmgm", "williamhill_us", "espnbet", "fanatics", "betrivers", "hardrockbet", "bovada", "betonlineag"];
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

// ---------- ESPN stats for grading ----------
const norm = (s: string) =>
  (s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, "").replace(/[^a-z]/g, "");

type PS = Record<string, any>; // "<group>.<stat>" -> number, plus "team"
type Play = { team: string; period: number; td: boolean; scorer: string | null; yards: number | null };
type Ctx = {
  sport: Sport; home: string; away: string; final: { home: number; away: number };
  periods: { home: number[]; away: number[] } | null;
  stats: Map<string, PS> | null; tds: string[] | null; scoring: Play[] | null; expired: boolean;
  // NBA: who scored the game's first basket (null: none yet; "ft": the first points were free throws)
  firstBasket?: string | null;
};

// ESPN and the Odds API name most teams the same way; college names sometimes differ ("Hawai'i Rainbow Warriors")
// and the books shorten "State" in college basketball ("Kansas St Wildcats"; "St. John's" keeps its period)
const sameTeam = (espnTeam: any, name: string) => {
  const n = norm(String(name ?? "").replace(/(\w) St(?= )/g, "$1 State"));
  if (norm(espnTeam?.displayName) === n) return true;
  const loc = norm(espnTeam?.location), nick = norm(espnTeam?.name);
  return !!loc && !!nick && n.startsWith(loc) && n.endsWith(nick);
};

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

// One player's box score line: "<group>.<stat>" -> number. Split stats ("22/29", "10-17") give both parts.
export function boxStats(s: any): Map<string, PS> {
  const stats = new Map<string, PS>();
  const num = (v: string) => parseFloat(String(v)) || 0; // "-3"->-3, "5.2"->5.2
  for (const team of s.boxscore?.players ?? []) {
    const teamName = norm(team.team?.displayName);
    for (const g of team.statistics ?? []) {
      const grp = g.name ?? g.type ?? "all";
      for (const a of g.athletes ?? []) {
        const name = norm(a.athlete?.displayName);
        // a player who did not play has no stats: he is left out, so his bets are refunded
        if (!name || a.didNotPlay || !(a.stats ?? []).length) continue;
        const p: PS = stats.get(name) ?? {};
        p.team = teamName;
        (g.keys ?? []).forEach((k: string, i: number) => {
          const raw = String(a.stats?.[i] ?? "0");
          const sep = k.includes("/") ? "/" : k.includes("-") && /^\d+-\d+$/.test(raw) ? "-" : null;
          if (sep) {
            const [x, y] = raw.split(sep).map(Number);
            const [kx, ky] = k.split(sep);
            p[`${grp}.${kx}`] = x || 0; p[`${grp}.${ky}`] = y || 0;
          } else p[`${grp}.${k}`] = num(raw);
        });
        stats.set(name, p);
      }
    }
  }
  return stats;
}

// The first basket of an NBA game: the first scoring play. Books settle free throws differently, so a game whose
// first points were free throws is marked "ft" and those bets are refunded.
export function firstBasketOf(s: any): string | null {
  const ids = new Map<string, string>();
  for (const team of s.boxscore?.players ?? []) for (const g of team.statistics ?? []) for (const a of g.athletes ?? [])
    if (a.athlete?.id) ids.set(String(a.athlete.id), norm(a.athlete.displayName));
  const first = (s.plays ?? []).find((p: any) => p.scoringPlay);
  if (!first) return null;
  if (/free throw/i.test(first.type?.text ?? "") || /free throw/i.test(first.text ?? "")) return "ft";
  const who = first.participants?.[0]?.athlete?.id;
  return who ? ids.get(String(who)) ?? null : null;
}

async function espnContext(m: any, sp: Sport): Promise<Partial<Ctx>> {
  const id = await espnEventId(m, sp);
  if (!id) return {};
  const r = await espn(`${espnBase(sp)}/summary?event=${id}`);
  if (!r.ok) return {};
  const s = await r.json();
  return contextFrom(s);
}

// partial: also while the game is on (cash out: picks already decided on the field)
export function contextFrom(s: any, partial = false): Partial<Ctx> {
  const comp = s.header?.competitions?.[0];
  if (!comp?.status?.type?.completed && !partial) return {};
  const periods: any = { home: [], away: [] };
  for (const c of comp.competitors ?? []) periods[c.homeAway] = (c.linescores ?? []).map((l: any) => Number(l.displayValue ?? l.value ?? 0));
  const stats = boxStats(s);
  // Football scoring plays in order ("Chuba Hubbard 3 Yd Rush", "Jalen Coker 15 Yd pass from ...", "... Field Goal")
  const scoring: Play[] = [];
  for (const sp of s.scoringPlays ?? []) {
    const td = sp.scoringType?.name ? sp.scoringType.name === "touchdown" : /touchdown/i.test(sp.type?.text ?? "");
    const mm = String(sp.text ?? "").match(/^(.+?)\s+(\d+)\s+Yd/i);
    scoring.push({
      team: norm(sp.team?.displayName), period: Number(sp.period?.number ?? 0), td,
      scorer: td && mm ? norm(mm[1]) : null, yards: mm ? Number(mm[2]) : null,
    });
  }
  const tds = scoring.filter((p) => p.td && p.scorer).map((p) => p.scorer!);
  return { periods, stats, tds, scoring, firstBasket: (s.plays ?? []).length ? firstBasketOf(s) : undefined };
}

// ---------- Grading ----------
// Periods: quarters and halves (football, basketball), the first N innings (baseball), and hockey's three periods.
// A college basketball game is two halves, so its 1st half is the first period ESPN lists.
const PERIOD_RE = /_(q[1-4]|h[12]|p[1-3]|1st_\d_innings)$/;
function periodIdx(period: string, n: number, sportId = "nfl"): number[] | null {
  const all = Array.from({ length: n }, (_, i) => i);
  if (sportId === "nhl") return ({ p1: [0], p2: [1], p3: [2] } as Record<string, number[]>)[period] ?? null;
  if (/^p[1-3]$/.test(period)) return null;
  if (sportId === "ncaab") return ({ h1: [0], h2: all.slice(1) } as Record<string, number[]>)[period] ?? null; // 2nd half includes overtime
  const inn = period.match(/^1st_(\d)_innings$/);
  if (inn) { const k = Number(inn[1]); return n >= k ? all.slice(0, k) : null; } // a game called early has no result for these
  return ({ q1: [0], q2: [1], q3: [2], q4: [3], h1: [0, 1], h2: all.slice(2) } as Record<string, number[]>)[period] ?? null; // 2nd half includes overtime
}
function periodScore(ctx: Ctx, period: string | null): { home: number; away: number } | null {
  if (!period) return ctx.final;
  if (!ctx.periods) return null;
  const idx = periodIdx(period, Math.min(ctx.periods.home.length, ctx.periods.away.length) || ctx.periods.home.length, ctx.sport.id);
  if (!idx) return null;
  const sum = (arr: number[]) => idx.reduce((a, i) => a + (arr[i] ?? 0), 0);
  return { home: sum(ctx.periods.home), away: sum(ctx.periods.away) };
}
const ou = (label: string, value: number, point: number) => {
  const over = !/^under$/i.test(label) && !/^no$/i.test(label);
  if (value === point) return "void";
  return (value > point) === over ? "won" : "lost";
};

const FB_STAT: Record<string, (p: PS) => number> = {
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
const b = (k: string) => (p: PS) => p[`all.${k}`] ?? 0;
const NBA_STAT: Record<string, (p: PS) => number> = {
  points: b("points"), rebounds: b("rebounds"), assists: b("assists"), threes: b("threePointFieldGoalsMade"),
  threes_attempts: b("threePointFieldGoalsAttempted"), blocks: b("blocks"), steals: b("steals"), turnovers: b("turnovers"),
  field_goals: b("fieldGoalsMade"), field_goals_attempted: b("fieldGoalsAttempted"), frees_made: b("freeThrowsMade"), frees_attempts: b("freeThrowsAttempted"),
  blocks_steals: (p) => b("blocks")(p) + b("steals")(p),
  points_rebounds_assists: (p) => b("points")(p) + b("rebounds")(p) + b("assists")(p),
  points_rebounds: (p) => b("points")(p) + b("rebounds")(p),
  points_assists: (p) => b("points")(p) + b("assists")(p),
  rebounds_assists: (p) => b("rebounds")(p) + b("assists")(p),
};
// how many of points, rebounds, assists, steals and blocks reached 10
const tens = (p: PS) => ["points", "rebounds", "assists", "steals", "blocks"].filter((k) => b(k)(p) >= 10).length;
// MLB: batters and pitchers. Outs from innings pitched ("5.2" is 5 innings and 2 outs).
const MLB_STAT: Record<string, (p: PS) => number> = {
  batter_hits: (p) => p["batting.hits"] ?? 0, batter_home_runs: (p) => p["batting.homeRuns"] ?? 0, batter_rbis: (p) => p["batting.RBIs"] ?? 0,
  batter_runs_scored: (p) => p["batting.runs"] ?? 0, batter_walks: (p) => p["batting.walks"] ?? 0, batter_strikeouts: (p) => p["batting.strikeouts"] ?? 0,
  batter_hits_runs_rbis: (p) => (p["batting.hits"] ?? 0) + (p["batting.runs"] ?? 0) + (p["batting.RBIs"] ?? 0),
  pitcher_strikeouts: (p) => p["pitching.strikeouts"] ?? 0, pitcher_hits_allowed: (p) => p["pitching.hits"] ?? 0,
  pitcher_walks: (p) => p["pitching.walks"] ?? 0, pitcher_earned_runs: (p) => p["pitching.earnedRuns"] ?? 0,
  pitcher_outs: (p) => { const v = p["pitching.fullInnings.partInnings"] ?? 0; return Math.floor(v) * 3 + Math.round((v % 1) * 10); },
};

// NHL: skaters are listed as forwards or defenses, goalies apart. Goals and assists leave out the shootout.
const sk = (k: string) => (p: PS) => p[`forwards.${k}`] ?? p[`defenses.${k}`] ?? p[`skaters.${k}`] ?? 0;
const NHL_STAT: Record<string, (p: PS) => number> = {
  goals: sk("goals"), goal_scorer_anytime: sk("goals"), assists: sk("assists"), points: (p) => sk("goals")(p) + sk("assists")(p),
  shots_on_goal: sk("shotsTotal"), blocked_shots: sk("blockedShots"), total_saves: (p) => p["goalies.saves"] ?? 0,
};

const FB_GAME = new Set(["h2h", "h2h_3_way", "spreads", "totals", "team_totals", "correct_score", "btts", "odd_even",
  "first_team_to_score", "last_team_to_score", "halftime_fulltime", "overtime", "total_tds", "longest_td_yds", "total_td_yds"]);
// Basketball and baseball: only lines settled from the score (regulation-only 3-way lines are left out)
const NBA_GAME = new Set(["h2h", "spreads", "totals", "team_totals", "odd_even", "overtime"]);
const MLB_GAME = new Set(["h2h", "spreads", "totals", "team_totals", "odd_even"]);
// NHL: the moneyline, puck line and totals count overtime and the shootout (the winner gets one goal for it);
// the 3-way line is offered for single periods only
const NHL_GAME = new Set(["h2h", "spreads", "totals", "team_totals", "odd_even"]);
const TD_MARKETS = new Set(["anytime_td", "1st_td", "last_td", "tds_over"]);
const PERIOD_NUM: Record<string, number[]> = { q1: [1], q2: [2], q3: [3], q4: [4], h1: [1, 2], h2: [3, 4, 5, 6] };
const isPlayerKey = (k: string) => /^(player|batter|pitcher)_/.test(k);

function parseKey(k: string) {
  const pm = k.match(PERIOD_RE);
  const period = pm ? pm[1] : null;
  const base = (pm ? k.replace(PERIOD_RE, "") : k).replace(/^alternate_/, "").replace(/_alternate$/, "");
  return { base, period };
}
// Markets we can settle from final scores + ESPN box scores. Anything else is never requested or offered.
export function supported(k: string, sp: Sport = SPORTS.nfl) {
  const { base, period } = parseKey(k);
  const innings = !!period && period.includes("innings");
  if (sp.id === "nhl") {
    if (period && !/^p[1-3]$/.test(period)) return false;
    if (!isPlayerKey(base)) return NHL_GAME.has(base) ? !(period && base === "odd_even") : base === "h2h_3_way" && !!period;
    return !period && base.slice(7) in NHL_STAT;
  }
  if (period && /^p[1-3]$/.test(period)) return false;
  if (sp.id === "nba" || sp.id === "ncaab") {
    if (innings || (sp.id === "ncaab" && period && !/^h[12]$/.test(period))) return false;
    if (!isPlayerKey(base)) return NBA_GAME.has(base) && !(period && base === "overtime");
    if (period) return false;
    const stat = base.slice(7);
    return stat in NBA_STAT || stat === "double_double" || stat === "triple_double" || stat === "first_basket";
  }
  if (sp.id === "mlb") {
    if (period && !innings) return false;
    if (!isPlayerKey(base)) return MLB_GAME.has(base) && !(period && base === "team_totals");
    return !period && base in MLB_STAT;
  }
  if (innings) return false;
  if (!base.startsWith("player_")) return FB_GAME.has(base);
  const stat = base.slice(7);
  if (period) return stat === "anytime_td";
  return TD_MARKETS.has(stat) || stat in FB_STAT || stat === "pass_longest_completion";
}

export function grade(o: any, ctx: Ctx): "won" | "lost" | "void" | null {
  const { base: key, period } = parseKey(o.market_key);
  const point = o.point == null ? null : Number(o.point);
  const wait = () => (ctx.expired ? "void" : null);
  const yesNo = (hit: boolean) => (/^no$/i.test(o.label) ? !hit : hit) ? "won" : "lost";
  const inPeriod = (p: Play) => !period || PERIOD_NUM[period].includes(p.period);
  const isHome = (t: string) => norm(t) === norm(ctx.home);
  const isTeam = (t: string) => isHome(t) || norm(t) === norm(ctx.away);
  const fb = ctx.sport.id === "nfl" || ctx.sport.id === "ncaaf";

  if (!isPlayerKey(key)) {
    const sc = periodScore(ctx, period);
    if (!sc) return period && ctx.periods ? "void" : wait();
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
        return yesNo(ctx.periods.home.length > (ctx.sport.id === "ncaab" ? 2 : 4));
      }
      case "halftime_fulltime": {
        const ht = periodScore(ctx, "h1");
        if (!ht) return wait();
        const res = (a: { home: number; away: number }) => a.home > a.away ? norm(ctx.home) : a.away > a.home ? norm(ctx.away) : "draw";
        const [h, f] = String(o.label).split("/").map(norm);
        return h === res(ht) && f === res(ctx.final) ? "won" : "lost";
      }
    }
    if (!fb) return "void";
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
  if (!ctx.stats) return wait();
  const who = norm(o.player || o.label);
  if (!fb) {
    const stat = key.replace(/^player_/, "");
    if (stat === "first_basket") {
      if (ctx.firstBasket === undefined) return wait();
      if (ctx.firstBasket === null || ctx.firstBasket === "ft" || !ctx.stats.has(who)) return "void";
      return yesNo(ctx.firstBasket === who);
    }
    if (!ctx.stats.has(who)) return "void"; // did not play: refunded
    const p = ctx.stats.get(who)!;
    if (stat === "double_double") return yesNo(tens(p) >= 2);
    if (stat === "triple_double") return yesNo(tens(p) >= 3);
    const fn = ctx.sport.id === "mlb" ? MLB_STAT[key] : ctx.sport.id === "nhl" ? NHL_STAT[stat] : NBA_STAT[stat];
    if (!fn) return "void";
    // a goalie who dressed but never came in did not play: refunded
    if (ctx.sport.id === "nhl" && stat === "total_saves" && !(p["goalies.timeOnIce"] > 0) && !(p["goalies.shotsAgainst"] > 0)) return "void";
    const v = fn(p);
    return point == null ? yesNo(v >= 1) : ou(o.label, v, point);
  }
  if (!ctx.scoring) return wait();
  const stat = key.slice("player_".length);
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
    const fn = FB_STAT[stat];
    if (!fn) return "void";
    v = fn(ctx.stats.get(who) ?? {});
  }
  if (point == null) return yesNo(v >= 1);
  return ou(o.label, v, point);
}

// A pick that can't change any more while its game is still on: a count that only goes up has passed the line, a finished
// period, or the first score has been made. Yards can go back down, so yardage picks are never decided early. Null: still open.
export function decidedNow(o: any, ctx: Ctx, periodOn: number): "won" | "lost" | null {
  const { base, period } = parseKey(o.market_key), r = grade(o, { ...ctx, expired: false });
  if (r !== "won" && r !== "lost") return null;
  const up = /^(over|yes)$/i.test(o.label) || (isPlayerKey(base) && o.point == null && !/^(under|no)$/i.test(o.label)), down = /^(under|no)$/i.test(o.label);
  if (/^(first_team_to_score|player_1st_td|player_first_basket)$/.test(base) && !period) {
    const made = base === "player_first_basket" ? !!ctx.firstBasket && ctx.firstBasket !== "ft" : base === "player_1st_td" ? !!ctx.scoring?.some((p) => p.td && p.scorer) : !!ctx.scoring?.length;
    return made ? r : null;
  }
  if (period && !isPlayerKey(base)) {
    const idx = periodIdx(period, Math.min(ctx.periods?.home.length ?? 0, ctx.periods?.away.length ?? 0), ctx.sport.id);
    if (!idx?.length || /^h2$/.test(period) || !(periodOn > idx[idx.length - 1] + 1)) return null;
    return ["h2h", "h2h_3_way", "spreads", "totals", "team_totals", "btts"].includes(base) ? r : null;
  }
  const counts = isPlayerKey(base) ? !/yds|yards|longest|last_|win|era/.test(base) : ["totals", "team_totals", "btts", "total_tds"].includes(base);
  return counts && ((up && r === "won") || (down && r === "lost")) ? r : null;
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
    const x = contextFrom(s, true), side = (h: string) => (comp.competitors ?? []).find((c: any) => c.homeAway === h);
    let score = { home: Number(side("home")?.score ?? 0), away: Number(side("away")?.score ?? 0) }, periods = x.periods ?? null;
    // neutral sites: ESPN can have the teams the other way round
    if (sameTeam(side("home")?.team, m.away) && !sameTeam(side("home")?.team, m.home)) { score = { home: score.away, away: score.home }; periods = periods && { home: periods.away, away: periods.home }; }
    const ctx: Ctx = { sport: sp, home: m.home, away: m.away, final: score, periods, stats: x.stats ?? null, tds: x.tds ?? null, scoring: x.scoring ?? null, expired: false, firstBasket: x.firstBasket };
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
  const dnp = ctx.stats ? outs.filter((o) => isPlayerKey(parseKey(o.market_key).base) && results.some((r) => r.id === o.id && r.result === "void") && !ctx.stats!.has(norm(o.player || o.label)) && !(ctx.tds ?? []).includes(norm(o.player || o.label))).map((o) => o.id) : [];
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
  if (["soccer", "cricket"].includes(m.sport_key)) return { skipped: "priced by its own function" };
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

// ---------- Cash out prices ----------
// A cash out offer needs the current price of the exact pick. Only a price a sportsbook is quoting right now is used:
// if no book has that pick (line moved, betting paused, game over) the answer is "unavailable", never an estimate.
type Want = { outcome_id: number; ext: string; market_key: string; label: string; player: string | null; point: number | null };
const bookRank = (k: string) => (BOOKS.indexOf(k) === -1 ? 99 : BOOKS.indexOf(k));
const samePoint = (a: unknown, b: unknown) => (a == null && b == null) || (a != null && b != null && Number(a) === Number(b));

// Once a game has started, a book's price only counts if the book updated that market after kickoff and in the last
// 5 minutes. Books stop pricing many props when a game starts, but the feed can keep listing the last pre-game price
// (a first TD scorer was once cashed out at a pre-game price after another player had already scored).
const LIVE_MAX_AGE_MS = 5 * 60e3;
export function currentFor(ev: any, b: any, m: any, now = Date.now()) {
  const start = Date.parse(ev?.commence_time ?? "");
  if (!Number.isFinite(start) || start > now) return true;
  const at = Date.parse(m?.last_update ?? b?.last_update ?? "");
  return Number.isFinite(at) && at >= start && now - at <= LIVE_MAX_AGE_MS;
}

export function priceFor(ev: any, w: Want, now = Date.now()) {
  if (!ev) return { outcome_id: w.outcome_id, price: null, book: null, reason: "closed", detail: null };
  const books = [...(ev.bookmakers ?? [])].sort((a: any, b: any) => bookRank(a.key) - bookRank(b.key));
  let offered = false, line: string | null = null;
  for (const b of books) {
    const m = (b.markets ?? []).find((x: any) => x.key === w.market_key);
    if (!m || !currentFor(ev, b, m, now)) continue;
    offered = true;
    const mine = (m.outcomes ?? []).filter((o: any) => o.name === w.label && (o.description ?? null) === (w.player ?? null));
    const hit = mine.find((o: any) => samePoint(o.point, w.point) && o.price > 1);
    if (hit) return { outcome_id: w.outcome_id, price: hit.price, book: b.title, reason: null, detail: null };
    if (line == null && mine[0]?.point != null) line = String(mine[0].point);
  }
  return { outcome_id: w.outcome_id, price: null, book: null, reason: offered ? "no_line" : "paused", detail: line };
}

async function storePrices(markets: string[], matchId: number | null, events: any[], sportKey: string | null = null) {
  const { data: wanted, error } = await db.rpc("cash_wanted", { p_markets: markets, p_match: matchId, p_sport: sportKey });
  if (error) throw new Error(`cash_wanted: ${error.message}`);
  const byExt = new Map(events.map((g: any) => [g.id, g]));
  const rows = (wanted ?? []).map((w: Want) => priceFor(byExt.get(w.ext), w));
  if (rows.length) { const { error: e2 } = await db.rpc("cash_store", { p_rows: rows }); if (e2) throw new Error(`cash_store: ${e2.message}`); }
}

// Books list the same pick in two places: the main line and the alternate lines. When the line has moved off a pick, its exact
// line is often still offered as an alternate (or the other way round), at a real price.
export function otherKey(k: string): string | null {
  const per = k.match(PERIOD_RE)?.[0] ?? "", b = per ? k.slice(0, -per.length) : k;
  if (/^alternate_(spreads|totals|team_totals)$/.test(b)) return b.slice(10) + per;
  if (/^(spreads|totals|team_totals)$/.test(b)) return `alternate_${b}${per}`;
  if (per || !isPlayerKey(b)) return null;
  if (b.endsWith("_alternate")) return b.slice(0, -10);
  return /^player_(points|rebounds|assists|threes|blocks|steals|points_rebounds_assists|points_rebounds|points_assists|rebounds_assists|pass_yds|pass_tds|rush_yds|reception_yds|receptions|goals|shots_on_goal)$/.test(b) ? `${b}_alternate` : null;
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
  // Soccer picks that aren't Kalshi's (Polymarket's, or a sportsbook's before kickoff) are read again by the soccer function
  const soc = books.filter((n) => n.sport_key === "soccer");
  if (soc.length) {
    const { error } = await db.functions.invoke("soccer", { body: { action: "refresh", outcome_ids: soc.map((n) => n.outcome_id) } });
    if (error) return { ok: false, reason: "busy" };
    books = books.filter((n) => !soc.includes(n));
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
