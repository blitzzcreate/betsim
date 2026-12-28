// What happened in a finished game, in the shape the Strategy Lab replays from (public.lab_facts, supabase/sql/strategy_lab.sql).
// The numbers come from the same functions that settle bets (sync-nfl/lib.ts), so a replayed pick and a real one can't disagree;
// lib.test.ts checks that against grade() itself.
import { type Ctx, FB_STAT, MLB_STAT, NBA_STAT, NHL_STAT, PERIOD_NUM, PERIOD_RE, neverCameIn, norm, periodScore, tens } from "../sync-nfl/lib.ts";

export type Facts = {
  score: Record<string, [number, number]>;      // home and away points: full, and each half, quarter, period or first innings
  x: Record<string, number>;                    // overtime, total_tds, longest_td_yds, total_td_yds; first/last_team_to_score: 1 home, 0 away
  v: Record<string, Record<string, number>>;    // player market -> player, spelled as the books do -> his number (yes or no markets: how many). Not there: didn't play, so no bet
  s: Record<string, number>;                    // player -> 1 home, 0 away
  who: string[];                                // everybody who played, by norm()
};
const PERIODS = ["h1", "h2", "q1", "q2", "q3", "q4", "p1", "p2", "p3", "1st_1_innings", "1st_3_innings", "1st_5_innings", "1st_7_innings"];

// one player's number for a market; null when the market can't be settled for him
export function playerValue(key: string, player: string, ctx: Ctx): number | null {
  if (!ctx.stats) return null;
  const pm = key.match(PERIOD_RE), period = pm ? pm[1] : null, base = pm ? key.replace(PERIOD_RE, "") : key, stat = base.replace(/^player_/, ""), who = norm(player), p = ctx.stats.get(who);
  if (ctx.sport.id === "nfl" || ctx.sport.id === "ncaaf") {
    if (!ctx.scoring || !(p || (ctx.tds ?? []).includes(who))) return null;
    const scorers = ctx.scoring.filter((q) => q.td && q.scorer && (!period || PERIOD_NUM[period]?.includes(q.period))).map((q) => q.scorer!);
    if (stat === "anytime_td") return scorers.filter((t) => t === who).length;
    if (period) return null;
    if (stat === "tds_over") return scorers.filter((t) => t === who).length;
    if (stat === "1st_td") return scorers[0] === who ? 1 : 0;
    if (stat === "last_td") return scorers.at(-1) === who ? 1 : 0;
    if (stat === "pass_longest_completion") { // his team's longest catch: exact only when he was its only passer
      const mates = p ? [...ctx.stats.values()].filter((q) => q.team === p.team) : [];
      return mates.filter((q) => (q["passing.passingAttempts"] ?? 0) > 0).length === 1 ? Math.max(0, ...mates.map((q) => q["receiving.longReception"] ?? 0)) : null;
    }
    return FB_STAT[stat] ? FB_STAT[stat](p ?? {}) : null;
  }
  if (!p || period) return null;
  if (stat === "first_basket") return ctx.firstBasket == null || ctx.firstBasket === "ft" ? null : ctx.firstBasket === who ? 1 : 0;
  if (stat === "double_double") return tens(p) >= 2 ? 1 : 0;
  if (stat === "triple_double") return tens(p) >= 3 ? 1 : 0;
  if (neverCameIn({ player, market_key: key }, ctx)) return null;
  const fn = ctx.sport.id === "mlb" ? MLB_STAT[base] : ctx.sport.id === "nhl" ? NHL_STAT[stat] : NBA_STAT[stat];
  return fn ? fn(p) : null;
}

// wants: { market: [players the books priced] }. home: ESPN's name (norm) of the side we call home
export function factsOf(ctx: Ctx, wants: Record<string, string[]>, home: string): Facts {
  const f: Facts = { score: { full: [ctx.final.home, ctx.final.away] }, x: {}, v: {}, s: {}, who: [...(ctx.stats?.keys() ?? [])] };
  for (const p of PERIODS) { const sc = ctx.periods?.home.length ? periodScore(ctx, p) : null; if (sc) f.score[p] = [sc.home, sc.away]; }
  if (ctx.periods?.home.length && ctx.sport.id !== "mlb" && ctx.sport.id !== "nhl") f.x.overtime = ctx.periods.home.length > (ctx.sport.id === "ncaab" ? 2 : 4) ? 1 : 0;
  if ((ctx.sport.id === "nfl" || ctx.sport.id === "ncaaf") && ctx.scoring) {
    const td = ctx.scoring.filter((p) => p.td), yds = td.map((p) => p.yards ?? 0), first = ctx.scoring[0], last = ctx.scoring.at(-1);
    f.x.total_tds = td.length; f.x.longest_td_yds = Math.max(0, ...yds); f.x.total_td_yds = yds.reduce((a, v) => a + v, 0);
    if (first?.side) f.x.first_team_to_score = first.side === "home" ? 1 : 0;
    if (last?.side) f.x.last_team_to_score = last.side === "home" ? 1 : 0;
  }
  for (const [key, players] of Object.entries(wants)) for (const name of players) {
    const v = playerValue(key, name, ctx); if (v == null || !Number.isFinite(v)) continue;
    (f.v[key] ??= {})[name] = Math.round(v * 100) / 100;
    const team = ctx.stats?.get(norm(name))?.team; if (team) f.s[name] = team === home ? 1 : 0;
  }
  return f;
}
