// The parts of sync-nfl that need no database or network: reading ESPN box scores, grading picks, and picking a cash out price.
// Moved out of index.ts unchanged so they can be tested (lib.test.ts).
export type Sport = {
  id: string; key: string; espn: string; sbq: string; sport: string; league: string;
  // how old per-game markets may get: close to the start, and further out
  freshNear: number; freshFar: number;
};
export const SPORTS: Record<string, Sport> = {
  nfl: { id: "nfl", key: "americanfootball_nfl", espn: "football/nfl", sbq: "", sport: "American Football", league: "NFL", freshNear: 3600e3, freshFar: 3 * 3600e3 },
  ncaaf: { id: "ncaaf", key: "americanfootball_ncaaf", espn: "football/college-football", sbq: "&groups=80&limit=300", sport: "American Football", league: "NCAAF", freshNear: 3600e3, freshFar: 3 * 3600e3 },
  nba: { id: "nba", key: "basketball_nba", espn: "basketball/nba", sbq: "", sport: "Basketball", league: "NBA", freshNear: 3600e3, freshFar: 3 * 3600e3 },
  mlb: { id: "mlb", key: "baseball_mlb", espn: "baseball/mlb", sbq: "", sport: "Baseball", league: "MLB", freshNear: 3600e3, freshFar: 3 * 3600e3 },
  // "College Basketball" (not "Basketball") so a bet's sport tells the page which of the two it is
  ncaab: { id: "ncaab", key: "basketball_ncaab", espn: "basketball/mens-college-basketball", sbq: "&groups=50&limit=400", sport: "College Basketball", league: "NCAAB", freshNear: 3600e3, freshFar: 3 * 3600e3 },
  nhl: { id: "nhl", key: "icehockey_nhl", espn: "hockey/nhl", sbq: "", sport: "Ice Hockey", league: "NHL", freshNear: 3600e3, freshFar: 3 * 3600e3 },
};

// Up to 10 bookmakers cost the same as one region; the first book in this list that offers a market is used.
export const BOOKS = ["draftkings", "fanduel", "betmgm", "williamhill_us", "espnbet", "fanatics", "betrivers", "hardrockbet", "bovada", "betonlineag"];

// ---------- ESPN stats for grading ----------
export const norm = (s: string) =>
  (s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, "").replace(/[^a-z]/g, "");

export type PS = Record<string, any>; // "<group>.<stat>" -> number, plus "team"
// side: which of the game's two teams scored (as ESPN lists them; the sportsbook's way round after turned)
export type Play = { team: string; side?: "home" | "away"; period: number; td: boolean; scorer: string | null; yards: number | null };
export type Ctx = {
  sport: Sport; home: string; away: string; final: { home: number; away: number };
  periods: { home: number[]; away: number[] } | null;
  stats: Map<string, PS> | null; tds: string[] | null; scoring: Play[] | null; expired: boolean;
  // NBA: who scored the game's first basket (null: none yet; "ft": the first points were free throws)
  firstBasket?: string | null;
};

// ESPN and the Odds API name most teams the same way; college names sometimes differ ("Hawai'i Rainbow Warriors")
// and the books shorten "State" in college basketball ("Kansas St Wildcats"; "St. John's" keeps its period)
export const sameTeam = (espnTeam: any, name: string) => {
  const n = norm(String(name ?? "").replace(/(\w) St(?= )/g, "$1 State"));
  if (norm(espnTeam?.displayName) === n) return true;
  const loc = norm(espnTeam?.location), nick = norm(espnTeam?.name);
  return !!loc && !!nick && n.startsWith(loc) && n.endsWith(nick);
};
// Neutral sites: ESPN can list the teams the other way round from the sportsbook. College names don't always match ours, so
// one team on the other side is enough to tell, as long as neither is on its own side. Full names decide first, so a name that
// loosely fits both teams can't take the other one's place.
export function swapped(s: any, home: string, away: string): boolean {
  const team = (side: string) => (s.header?.competitions?.[0]?.competitors ?? []).find((c: any) => c.homeAway === side)?.team;
  for (const of of [(t: any) => ({ displayName: t?.displayName }), (t: any) => t]) {
    const is = (side: string, name: string) => sameTeam(of(team(side)), name);
    const other = is("home", away) || is("away", home), own = is("home", home) || is("away", away);
    if (other !== own) return other;
  }
  return false;
}
// The same game with home and away exchanged, for when ESPN has them swapped
export const turned = (x: Partial<Ctx>): Partial<Ctx> => ({
  ...x, periods: x.periods && { home: x.periods.away, away: x.periods.home },
  scoring: x.scoring && x.scoring.map((p) => ({ ...p, side: p.side && (p.side === "home" ? "away" : "home") })),
});

// One player's box score line: "<group>.<stat>" -> number. Split stats ("22/29", "10-17") give both parts.
export function boxStats(s: any): Map<string, PS> {
  const stats = new Map<string, PS>();
  const num = (v: string) => (parseFloat(v) || 0) + (/^\d+:\d\d$/.test(v) ? Number(v.split(":")[1]) / 60 : 0); // "-3"->-3, "5.2"->5.2, "0:45"->0.75 (minutes)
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
    // the play has ESPN's id and full name for the team; which side that is comes from the game's header
    const t = sp.team, c = (comp.competitors ?? []).find((c: any) => t?.id != null && c.team?.id != null ? String(c.team.id) === String(t.id) : !!t?.displayName && c.team?.displayName === t.displayName);
    scoring.push({
      team: norm(t?.displayName), side: c?.homeAway, period: Number(sp.period?.number ?? 0), td,
      scorer: td && mm ? norm(mm[1]) : null, yards: mm ? Number(mm[2]) : null,
    });
  }
  const tds = scoring.filter((p) => p.td && p.scorer).map((p) => p.scorer!);
  return { periods, stats, tds, scoring, firstBasket: (s.plays ?? []).length ? firstBasketOf(s) : undefined };
}

// ---------- Grading ----------
// Periods: quarters and halves (football, basketball), the first N innings (baseball), and hockey's three periods.
// A college basketball game is two halves, so its 1st half is the first period ESPN lists.
export const PERIOD_RE = /_(q[1-4]|h[12]|p[1-3]|1st_\d_innings)$/;
export function periodIdx(period: string, n: number, sportId = "nfl"): number[] | null {
  const all = Array.from({ length: n }, (_, i) => i);
  if (sportId === "nhl") return ({ p1: [0], p2: [1], p3: [2] } as Record<string, number[]>)[period] ?? null;
  if (/^p[1-3]$/.test(period)) return null;
  if (sportId === "ncaab") return ({ h1: [0], h2: all.slice(1) } as Record<string, number[]>)[period] ?? null; // 2nd half includes overtime
  const inn = period.match(/^1st_(\d)_innings$/);
  if (inn) { const k = Number(inn[1]); return n >= k ? all.slice(0, k) : null; } // a game called early has no result for these
  return ({ q1: [0], q2: [1], q3: [2], q4: [3], h1: [0, 1], h2: all.slice(2) } as Record<string, number[]>)[period] ?? null; // 2nd half includes overtime
}
export function periodScore(ctx: Ctx, period: string | null): { home: number; away: number } | null {
  if (!period) return ctx.final;
  if (!ctx.periods) return null;
  const idx = periodIdx(period, Math.min(ctx.periods.home.length, ctx.periods.away.length) || ctx.periods.home.length, ctx.sport.id);
  if (!idx) return null;
  const sum = (arr: number[]) => idx.reduce((a, i) => a + (arr[i] ?? 0), 0);
  return { home: sum(ctx.periods.home), away: sum(ctx.periods.away) };
}
export const ou = (label: string, value: number, point: number) => {
  const over = !/^under$/i.test(label) && !/^no$/i.test(label);
  if (value === point) return "void";
  return (value > point) === over ? "won" : "lost";
};

export const FB_STAT: Record<string, (p: PS) => number> = {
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
export const b = (k: string) => (p: PS) => p[`all.${k}`] ?? 0;
export const NBA_STAT: Record<string, (p: PS) => number> = {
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
export const tens = (p: PS) => ["points", "rebounds", "assists", "steals", "blocks"].filter((k) => b(k)(p) >= 10).length;
// MLB: batters and pitchers. Outs from innings pitched ("5.2" is 5 innings and 2 outs).
export const MLB_STAT: Record<string, (p: PS) => number> = {
  batter_hits: (p) => p["batting.hits"] ?? 0, batter_home_runs: (p) => p["batting.homeRuns"] ?? 0, batter_rbis: (p) => p["batting.RBIs"] ?? 0,
  batter_runs_scored: (p) => p["batting.runs"] ?? 0, batter_walks: (p) => p["batting.walks"] ?? 0, batter_strikeouts: (p) => p["batting.strikeouts"] ?? 0,
  batter_hits_runs_rbis: (p) => (p["batting.hits"] ?? 0) + (p["batting.runs"] ?? 0) + (p["batting.RBIs"] ?? 0),
  pitcher_strikeouts: (p) => p["pitching.strikeouts"] ?? 0, pitcher_hits_allowed: (p) => p["pitching.hits"] ?? 0,
  pitcher_walks: (p) => p["pitching.walks"] ?? 0, pitcher_earned_runs: (p) => p["pitching.earnedRuns"] ?? 0,
  pitcher_outs: (p) => { const v = p["pitching.fullInnings.partInnings"] ?? 0; return Math.floor(v) * 3 + Math.round((v % 1) * 10); },
};

// NHL: skaters are listed as forwards or defenses, goalies apart. Goals and assists leave out the shootout.
export const sk = (k: string) => (p: PS) => p[`forwards.${k}`] ?? p[`defenses.${k}`] ?? p[`skaters.${k}`] ?? 0;
export const NHL_STAT: Record<string, (p: PS) => number> = {
  goals: sk("goals"), goal_scorer_anytime: sk("goals"), assists: sk("assists"), points: (p) => sk("goals")(p) + sk("assists")(p),
  shots_on_goal: sk("shotsTotal"), blocked_shots: sk("blockedShots"), total_saves: (p) => p["goalies.saves"] ?? 0,
};

export const FB_GAME = new Set(["h2h", "h2h_3_way", "spreads", "totals", "team_totals", "correct_score", "btts", "odd_even",
  "first_team_to_score", "last_team_to_score", "halftime_fulltime", "overtime", "total_tds", "longest_td_yds", "total_td_yds"]);
// Basketball and baseball: only lines settled from the score (regulation-only 3-way lines are left out)
export const NBA_GAME = new Set(["h2h", "spreads", "totals", "team_totals", "odd_even", "overtime"]);
export const MLB_GAME = new Set(["h2h", "spreads", "totals", "team_totals", "odd_even"]);
// NHL: the moneyline, puck line and totals count overtime and the shootout (the winner gets one goal for it);
// the 3-way line is offered for single periods only
export const NHL_GAME = new Set(["h2h", "spreads", "totals", "team_totals", "odd_even"]);
export const TD_MARKETS = new Set(["anytime_td", "1st_td", "last_td", "tds_over"]);
export const PERIOD_NUM: Record<string, number[]> = { q1: [1], q2: [2], q3: [3], q4: [4], h1: [1, 2], h2: [3, 4, 5, 6] };
export const isPlayerKey = (k: string) => /^(player|batter|pitcher)_/.test(k);

export function parseKey(k: string) {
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

// A saves pick on a goalie who dressed but never came in: ESPN can list him, with no time on ice and no shots faced
export function neverCameIn(o: any, ctx: Ctx): boolean {
  const p = ctx.stats?.get(norm(o.player || o.label));
  return ctx.sport.id === "nhl" && parseKey(o.market_key).base === "player_total_saves" && !!p && !(p["goalies.timeOnIce"] > 0) && !(p["goalies.shotsAgainst"] > 0);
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
    // by side, as the two sources can spell a school differently; by name only if ESPN's header doesn't have the play's team
    const scored = (p: Play) => (p.side && isTeam(o.label) ? (p.side === "home") === isHome(o.label) : p.team === norm(o.label));
    switch (key) {
      case "first_team_to_score": return plays.length ? (scored(plays[0]) ? "won" : "lost") : "void";
      case "last_team_to_score": return plays.length ? (scored(plays[plays.length - 1]) ? "won" : "lost") : "void";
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
    if (neverCameIn(o, ctx)) return "void"; // did not play: refunded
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

// ---------- Cash out prices ----------
// A cash out offer needs the current price of the exact pick. Only a price a sportsbook is quoting right now is used:
// if no book has that pick (line moved, betting paused, game over) the answer is "unavailable", never an estimate.
export type Want = { outcome_id: number; ext: string; market_key: string; label: string; player: string | null; point: number | null };
export const bookRank = (k: string) => (BOOKS.indexOf(k) === -1 ? 99 : BOOKS.indexOf(k));
export const samePoint = (a: unknown, b: unknown) => (a == null && b == null) || (a != null && b != null && Number(a) === Number(b));

// Once a game has started, a book's price only counts if the book updated that market after kickoff and in the last
// 5 minutes. Books stop pricing many props when a game starts, but the feed can keep listing the last pre-game price
// (a first TD scorer was once cashed out at a pre-game price after another player had already scored).
export const LIVE_MAX_AGE_MS = 5 * 60e3;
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
