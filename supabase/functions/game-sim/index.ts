// BetSim "game-sim": keeps the game models up to date for every sport the simulator covers (sim/sports.js). pg_cron calls it
// every few minutes, once per sport, with { sport: '<odds sport_key>' }:
//  1. box scores: finished games from ESPN's free API (players' recent form). NBA: nba_box; others: sim_box
//  2. models: for the next upcoming game whose lines changed, tune the simulator to the real lines (spread or moneyline, total,
//     main player lines), leave out players ESPN lists as out, and store it (sim_models) for same-game parlay prices,
//     live chances and charts. It never sets a single-bet price: every leg keeps its real price.
//  3. live chances of open bets (bet_live_chance, for the alerts notify sends)
//  4. swings: for settled bets, the bet's chance to win through the game (bet_swings), for the replay chart and achievements
//  5. NBA only: the Sim Bot's same-game parlay
//  6. accuracy (action 'check'): after each game, the model's chances on every main line and pair against what happened
// Body: { sport, action?: 'ingest' (from, to) | 'build' (match_id) | 'bot' | 'check' (limit) }. No secrets in this file.
//
// Computing time: an edge worker gets about 2 seconds of it over its whole life, however many calls it answers, and when it runs
// out every call it is answering fails. So (a) models are built by a second function, `game-build` (this same file under another
// name): one piece of work per worker, and a long tuning pauses and carries on in the next one; (b) the rest keeps count of what
// it has used and leaves what doesn't fit for the next run; (c) a worker that has used a good part of its time ends itself once it
// has nothing left to answer, so the next call starts with a new one.
import { createClient } from "npm:@supabase/supabase-js@2";
import { SPORTS as RAW } from "./sports.js";
import { byId as SOC_LG, LEAGUES as SOC } from "../soccer/leagues.ts";

const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, db = createClient(Deno.env.get("SUPABASE_URL")!, KEY);
let used = 80, from = 0, inflight = 0, claimed = false; // ms of computing so far (80: starting up)
const spent = () => used + (from ? performance.now() - from : 0);
function cpu<T>(f: () => T): T { if (from) return f(); from = performance.now(); try { return f(); } finally { used += (performance.now() - from) * 1.1; from = 0; } }
// ends this worker shortly after its last answer (an uncaught error is the only way a function can; it shows in the logs as "worker retired")
const retire = () => setTimeout(() => { if (!inflight) throw new Error("worker retired: its computing time is used"); }, 60);
// the sports' simulators, with everything they compute counted
const SPORTS = Object.fromEntries(Object.entries(RAW).map(([k, A]) => [k, Object.fromEntries(Object.entries(A as any).map(([n, v]) => [n, typeof v === "function" ? (...a: any[]) => cpu(() => (v as any)(...a)) : v]))]));
type Cfg = { id: string; espn: string; sbq: string; nbaTable: boolean; step: number; college: boolean; fb?: boolean; soc?: boolean; bb?: boolean };
const CFG: Record<string, Cfg> = {
  basketball_nba: { id: "nba", espn: "basketball/nba", sbq: "", nbaTable: true, step: 120, college: false },
  basketball_ncaab: { id: "ncaab", espn: "basketball/mens-college-basketball", sbq: "&groups=50&limit=400", nbaTable: false, step: 120, college: true },
  icehockey_nhl: { id: "nhl", espn: "hockey/nhl", sbq: "", nbaTable: false, step: 180, college: false },
  americanfootball_nfl: { id: "nfl", espn: "football/nfl", sbq: "", nbaTable: false, step: 300, college: false, fb: true },
  americanfootball_ncaaf: { id: "ncaaf", espn: "football/college-football", sbq: "&groups=80&limit=400", nbaTable: false, step: 300, college: true, fb: true },
  soccer: { id: "soccer", espn: "soccer/all", sbq: "", nbaTable: false, step: 180, college: false, soc: true }, // every competition, by ESPN's match id
  baseball_mlb: { id: "mlb", espn: "baseball/mlb", sbq: "", nbaTable: false, step: 600, college: false, bb: true }, // step: one half inning
};
async function espn(c: Cfg, path: string) {
  const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${c.espn}${path}`, { headers: { "User-Agent": "BetSim/1.0 (play-money simulator)", Accept: "application/json" } });
  if (!r.ok) throw new Error(`ESPN ${r.status} ${path}`);
  const t = await r.text(); return cpu(() => JSON.parse(t));
}
const etDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(d).replaceAll("-", "");
const seasonOf = (iso: string) => { const d = new Date(iso); return String(d.getUTCMonth() >= 7 ? d.getUTCFullYear() + 1 : d.getUTCFullYear()); };
const n = (v: any) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const split = (s: any) => { const [a, b] = String(s ?? "0-0").split("-"); return [n(a), n(b)]; };
const slash = (s: any) => { const [a, b] = String(s ?? "0/0").split(/[/-]/); return [n(a), n(b)]; };
const mins = (t: any) => { const [m, s] = String(t ?? "0:0").split(":"); return n(m) + n(s) / 60; };
const norm = (s: string) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]/g, "");
// ESPN and the Odds API name most teams the same way; the books shorten "State" in college ("Kansas St Wildcats")
const sameTeam = (t: any, name: string) => {
  const x = norm(String(name ?? "").replace(/(\w) St(?= )/g, "$1 State"));
  if (norm(t?.displayName) === x) return true;
  const loc = norm(t?.location), nick = norm(t?.name);
  return !!loc && !!nick && x.startsWith(loc) && x.endsWith(nick);
};

// ---------- 1. box scores ----------
function boxRows(c: Cfg, d: any, id: string) {
  const comp = d.header?.competitions?.[0]; if (!comp?.status?.type?.completed) return [];
  const names: Record<string, string> = {}; for (const t of comp.competitors) names[t.team.id] = t.team.displayName;
  // baseball: one row as a batter and one as a pitcher (id + "p"); form runs on from one season to the next
  if (c.bb) return (SPORTS as any).baseball_mlb.boxRows(d).map((r: any) => ({ sport: c.id, game_id: id, played_at: comp.date, season: "all", ...r }));
  if (c.fb) return footballRows(c, d, id, comp, names);
  const rows: any[] = [], base = (t: any, a: any) => ({ game_id: id, played_at: comp.date, season: seasonOf(comp.date), team_id: t.team.id, team: names[t.team.id] ?? t.team.displayName,
    player_id: a.athlete.id, name: a.athlete.displayName, starter: !!a.starter });
  for (const t of d.boxscore?.players ?? []) for (const g of t.statistics ?? []) {
    const keys: string[] = g.keys ?? [];
    for (const a of g.athletes ?? []) {
      if (a.didNotPlay || !a.stats?.length) continue;
      const s: Record<string, string> = Object.fromEntries(keys.map((k, i) => [k, a.stats[i]]));
      if (c.id === "nhl") {
        const toi = mins(s.timeOnIce); if (!toi) continue;
        if (g.name === "goalies") rows.push({ ...base(t, a), pos: "G", stats: { toi, sa: n(s.shotsAgainst), sv: n(s.saves), ga: n(s.goalsAgainst) } });
        else rows.push({ ...base(t, a), pos: g.name === "defenses" ? "D" : "F", stats: { toi, pptoi: mins(s.powerPlayTimeOnIce), g: n(s.goals), a: n(s.assists), sog: n(s.shotsTotal), bs: n(s.blockedShots) } });
        continue;
      }
      const [fgm, fga] = split(s["fieldGoalsMade-fieldGoalsAttempted"]), [tpm, tpa] = split(s["threePointFieldGoalsMade-threePointFieldGoalsAttempted"]), [ftm, fta] = split(s["freeThrowsMade-freeThrowsAttempted"]);
      const min = n(s.minutes); if (!min) continue;
      const st = { min, pts: n(s.points), reb: n(s.rebounds), ast: n(s.assists), fgm, fga, tpm, tpa, ftm, fta, oreb: n(s.offensiveRebounds), dreb: n(s.defensiveRebounds), stl: n(s.steals), blk: n(s.blocks), tov: n(s.turnovers) };
      rows.push(c.nbaTable ? { ...base(t, a), ...st } : { ...base(t, a), pos: null, stats: st });
    }
  }
  return c.nbaTable ? rows : rows.map(r => ({ sport: c.id, ...r }));
}
// football: one row per player per game, his passing, rushing, receiving and kicking lines merged
function footballRows(c: Cfg, d: any, id: string, comp: any, names: Record<string, string>) {
  const by: Record<string, any> = {};
  for (const t of d.boxscore?.players ?? []) for (const g of t.statistics ?? []) {
    const keys: string[] = g.keys ?? [];
    for (const a of g.athletes ?? []) {
      if (!a.athlete?.id || !a.stats?.length) continue;
      const s: Record<string, string> = Object.fromEntries(keys.map((k, i) => [k, a.stats[i]]));
      const r = (by[a.athlete.id] ||= { sport: c.id, game_id: id, played_at: comp.date, season: seasonOf(comp.date), team_id: t.team.id, team: names[t.team.id] ?? t.team.displayName,
        player_id: a.athlete.id, name: a.athlete.displayName, pos: a.athlete.position?.abbreviation ?? null, starter: false, stats: {} as Record<string, number> }).stats;
      if (g.name === "passing") { const [cmp, att] = slash(s["completions/passingAttempts"]); Object.assign(r, { pcmp: cmp, patt: att, pyd: n(s.passingYards), ptd: n(s.passingTouchdowns), pint: n(s.interceptions), sk: slash(s["sacks-sackYardsLost"])[0] }); }
      else if (g.name === "rushing") Object.assign(r, { ratt: n(s.rushingAttempts), ryd: n(s.rushingYards), rtd: n(s.rushingTouchdowns) });
      else if (g.name === "receiving") Object.assign(r, { rec: n(s.receptions), reyd: n(s.receivingYards), retd: n(s.receivingTouchdowns), tgt: n(s.receivingTargets) });
      else if (g.name === "kicking") { const [m, a2] = slash(s["fieldGoalsMade/fieldGoalAttempts"]); Object.assign(r, { fgm: m, fga: a2 }); }
    }
  }
  return Object.values(by).filter((r: any) => Object.keys(r.stats).length);
}
async function ingest(c: Cfg, days: string[], cap = 30) {
  let added = 0;
  const table = c.nbaTable ? "nba_box" : "sim_box", conflict = c.nbaTable ? "game_id,player_id" : "sport,game_id,player_id";
  for (const day of days) {
    const sb = await espn(c, `/scoreboard?dates=${day}${c.sbq}`);
    const ids = (sb.events ?? []).filter((e: any) => e.status?.type?.completed && [2, 3, 5].includes(e.season?.type)).map((e: any) => String(e.id));
    if (!ids.length) continue;
    let q = db.from(table).select("game_id").in("game_id", ids); if (!c.nbaTable) q = q.eq("sport", c.id);
    const { data: have } = await q.limit(5000);
    const seen = new Set((have ?? []).map((r: any) => r.game_id));
    for (const id of ids.filter((i: string) => !seen.has(i)).slice(0, cap - added)) {
      if (spent() > 1300) return added; // the rest next time
      const rows = boxRows(c, await espn(c, `/summary?event=${id}`), id);
      if (rows.length) { const { error } = await db.from(table).upsert(rows, { onConflict: conflict }); if (error) throw error; added++; }
    }
    if (added >= cap) break;
  }
  return added;
}
function dayRange(from: string, to: string) {
  const out: string[] = []; const d = new Date(`${from.slice(0, 4)}-${from.slice(4, 6)}-${from.slice(6)}T12:00:00Z`), e = new Date(`${to.slice(0, 4)}-${to.slice(4, 6)}-${to.slice(6)}T12:00:00Z`);
  for (; d <= e && out.length < 40; d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10).replaceAll("-", ""));
  return out;
}
async function ingestRecent(c: Cfg, cap?: number) {
  let q = db.from(c.nbaTable ? "nba_box" : "sim_box").select("played_at").order("played_at", { ascending: false }).limit(1);
  if (!c.nbaTable) q = q.eq("sport", c.id);
  const { data } = await q;
  const last = data?.[0]?.played_at ? new Date(data[0].played_at) : new Date(Date.now() - 3 * 864e5);
  const from = etDay(new Date(Math.max(last.getTime() - 864e5, Date.now() - 6 * 864e5)));
  return ingest(c, dayRange(from, etDay(new Date())), cap ?? (c.college ? 25 : 12));
}

// soccer: one competition a call, in turn (all of them come round in about two hours), or the one asked for (league, month).
// National teams are kept apart (soccerint), so a player still belongs to his club; form runs on across seasons (season "all").
const socSport = (l?: { intl?: boolean }) => (l?.intl ? "soccerint" : "soccer");
async function ingestSoccer(cap: number, es?: string, month?: string) {
  const l = es ? SOC.find((x) => x.es === es) : SOC[Math.floor(Date.now() / 180e3) % SOC.length]; if (!l) return "unknown league";
  const now = new Date(), ym = (d: Date) => d.toISOString().slice(0, 7).replace("-", ""), sport = socSport(l), A = (SPORTS as any).soccer;
  const months = month ? [month] : [...new Set([ym(now), ym(new Date(now.getTime() - 3 * 864e5))])]; let added = 0;
  for (const mo of months) {
    const sb = await espn({ espn: `soccer/${l.es}` } as Cfg, `/scoreboard?dates=${mo}&limit=400`);
    const ids: string[] = (sb.events ?? []).filter((e: any) => e.status?.type?.completed && !/POSTPONED|CANCELED|ABANDONED|FORFEIT/.test(e.status.type.name) && (month || now.getTime() - Date.parse(e.date) < 4 * 864e5)).map((e: any) => String(e.id));
    if (!ids.length) continue;
    const { data: have } = await db.from("sim_box").select("game_id").eq("sport", sport).in("game_id", ids).eq("starter", true).eq("pos", "G").limit(1000);
    const seen = new Set((have ?? []).map((r: any) => r.game_id));
    for (const id of ids.filter((i) => !seen.has(i)).slice(0, cap - added)) {
      const sum = await espn(CFG.soccer, `/summary?event=${id}`), date = sum.header?.competitions?.[0]?.date;
      const rows = A.boxRows(sum).map((r: any) => ({ sport, game_id: id, played_at: date, season: "all", ...r }));
      // some cups post no line-ups, or no player numbers: nothing to learn from those
      if (rows.length < 22 || !rows.some((r: any) => r.stats.sh > 0)) continue;
      const { error } = await db.from("sim_box").upsert(rows, { onConflict: "sport,game_id,player_id" }); if (error) throw error; added++;
    }
    if (added >= cap) break;
  }
  return added ? { league: l.id, added } : 0;
}

// ---------- 2. models ----------
async function findEvent(c: Cfg, m: any) {
  const pick = (e: any) => {
    const cs = e.competitions?.[0]?.competitors ?? [], h = cs.find((x: any) => sameTeam(x.team, m.home)), a = cs.find((x: any) => sameTeam(x.team, m.away));
    return { id: String(e.id), home: h?.team.displayName, away: a?.team.displayName, cs };
  };
  if (m.espn_id) { try { const s = await espn(c, `/summary?event=${m.espn_id}`); const e = s.header; if (e) { const p = pick(e); if (p.home && p.away) return p; } } catch (_) { /* fall back to the scoreboard */ } }
  const loose: any[] = [];
  for (const off of [0, -1, 1]) {
    const sb = await espn(c, `/scoreboard?dates=${etDay(new Date(new Date(m.commence_time).getTime() + off * 864e5))}${c.sbq}`);
    for (const e of sb.events ?? []) {
      const p = pick(e);
      // baseball: a doubleheader is the same two teams twice in a day
      if (c.bb && p.home && p.away && Math.abs(new Date(e.date).getTime() - new Date(m.commence_time).getTime()) > 2 * 3600e3) { loose.push(p); continue; }
      if (p.home && p.away) return p;
      // college: the books spell some schools their own way. One team that matches, in a game starting within three hours of ours, is the same game
      if (c.college && (p.home || p.away) && Math.abs(new Date(e.date).getTime() - new Date(m.commence_time).getTime()) < 3 * 3600e3) {
        const other = p.cs.find((x: any) => x.team.displayName !== (p.home || p.away))?.team.displayName;
        loose.push({ id: p.id, home: p.home || other, away: p.away || other });
      }
    }
  }
  return loose.length === 1 ? loose[0] : null;
}
const OUT_STATUS = /^(out|doubtful|suspension|suspended|injured reserve|ir)$/i;
const inputsFromOutcomes = (outs: any[]) => JSON.stringify(outs.map(o => [o.market_key, o.player ?? "", o.label, Number(o.point), Math.round(100 / Number(o.price))]).sort());
// One worker's share of building a model (game-build). Returns { built } or { skipped }, or { next } with everything the next worker
// needs to carry on: the tuning uses fixed seeds, so where it is split makes no difference to the result.
const PIECE = 850; // ms: after this the rest goes to the next worker (one more round of tuning, or nothing, still fits)
async function build(key: string, matchId: number, st?: any) {
  if (st) return buildOn(key, matchId, st);
  const c = CFG[key], A = (SPORTS as any)[key];
  const { data: m } = await db.from("matches").select("id,home,away,commence_time,sport_key,status,espn_id,info").eq("id", matchId).maybeSingle();
  if (!m || m.sport_key !== key) return { skipped: "wrong sport" };
  // only the markets the model is tuned to (a game can have 2,000+ outcomes and a query returns at most 1,000 rows)
  const { data: outs } = await db.from("outcomes").select("id,market_key,label,point,player,price,active").eq("match_id", matchId).eq("active", true).in("market_key", A.MARKETS).limit(1000);
  if (c.soc) m.espn_id ??= m.info?.esp ?? null; if (c.soc && !m.espn_id) return { skipped: "ESPN game not found" };
  const ev = await findEvent(c, m); if (!ev) return { skipped: "ESPN game not found" };
  const sum = await espn(c, `/summary?event=${ev.id}`);
  const out = new Set<string>();
  for (const t of sum.injuries ?? []) for (const i of t.injuries ?? []) if (OUT_STATUS.test(i.status ?? "")) out.add(A.pnorm(i.athlete?.displayName));
  const { data: form, error } = c.nbaTable ? await db.rpc("nba_form", { p_teams: [ev.home, ev.away] }) : await db.rpc("sim_form", { p_sport: c.soc ? socSport(SOC_LG.get(m.info?.lg)) : c.id, p_teams: [ev.home, ev.away], p_n: c.fb ? 8 : c.bb ? 100 : 20 });
  if (error) throw error;
  const lineups = A.lineups ? A.lineups(sum, ev) : null;
  const game: any = A.buildModel(form ?? [], { home: ev.home, away: ev.away, playoff: sum.header?.season?.type === 3, neutral: !!sum.header?.competitions?.[0]?.neutralSite }, out, Date.now(), outs ?? [], { lineups, probables: A.probables?.(sum) });
  if (!game) return { skipped: "not enough player data" };
  const ix = A.playerIndex(game), t = A.targets(outs ?? [], m, ix);
  if (!A.ready(t)) return { skipped: "main lines not posted yet" };
  const meta = { espn_event: ev.id, espn_home: ev.home, espn_away: ev.away, out: [...out], targets: A.describe(t), ...(lineups ? { lineups: true } : {}) };
  return buildOn(key, matchId, { game, t, meta, at: 0, inputs: inputsFromOutcomes(outs ?? []), link: !m.espn_id || !!c.soc });
}
async function buildOn(key: string, matchId: number, st: any) {
  const A = (SPORTS as any)[key], { game, t, meta } = st;
  if (st.at != null) {
    const o: any = { from: st.at, stop: () => spent() > PIECE }; A.tune(game, t, o);
    if (o.at != null) return { next: { ...st, at: o.at } };
    if (spent() > PIECE - 200) return { next: { ...st, at: null } }; // tuned; the last simulation is a piece of its own
  }
  const res = A.simulate(game, 5000, { seed: 5 });
  const { error: e2 } = await db.from("sim_models").upsert({ match_id: matchId, model: { ...A.toJSON(game), meta }, dists: A.dists(res, game), inputs: st.inputs, built_at: new Date().toISOString() });
  if (e2) throw e2;
  if (st.link) await db.from("matches").update({ espn_id: meta.espn_event }).eq("id", matchId);
  return { built: matchId, props: t.props.length, out: meta.out.length };
}
// Has a model built by game-build, piece by piece. A worker that is taken (or ending) says so, and the piece is offered again.
async function buildAway(key: string, matchId: number): Promise<any> {
  let st: any, tries = 0, pieces = 0; const t0 = Date.now();
  while (Date.now() - t0 < 40e3 && tries < 12 && pieces < 8) {
    const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/game-build`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${KEY}` }, body: JSON.stringify({ sport: key, match_id: matchId, st }) }).catch(() => null);
    const txt = r ? await r.text() : "", d = r?.ok ? cpu(() => JSON.parse(txt)) : null;
    if (r?.status === 500) throw new Error(`build ${matchId}: ${txt.slice(0, 200)}`);
    if (!d) { tries++; await new Promise((ok) => setTimeout(ok, 400 + Math.random() * 600)); continue; }
    pieces++; if (!d.next) return { ...d, pieces }; st = d.next;
  }
  throw new Error(`build ${matchId}: no worker free after ${tries} tries, ${pieces} pieces`);
}
async function buildNext(key: string, budget: number) {
  const A = (SPORTS as any)[key];
  const { data: ms } = await db.from("matches").select("id,commence_time").eq("sport_key", key).eq("status", "open")
    .gt("commence_time", new Date().toISOString()).lt("commence_time", new Date(Date.now() + 30 * 3600e3).toISOString()).order("commence_time").limit(200);
  if (!ms?.length) return null;
  // the game of the day (picked for everyone by get_game_of_day) is built first, so its card is ready early
  const day = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const { data: gd } = await db.from("game_of_day").select("match_id").eq("day", day).maybeSingle();
  if (gd) ms.sort((a: any, b: any) => (b.id === gd.match_id ? 1 : 0) - (a.id === gd.match_id ? 1 : 0));
  const { data: mods } = await db.from("sim_models").select("match_id,inputs,built_at,lu:model->meta->lineups").in("match_id", ms.map((x: any) => x.id));
  const by = new Map((mods ?? []).map((x: any) => [x.match_id, x]));
  const built: any[] = [], skipped: any[] = [], t0 = Date.now();
  for (const m of ms) {
    if (built.length >= budget || Date.now() - t0 > 20e3) break;
    const mod: any = by.get(m.id), age = mod ? Date.now() - new Date(mod.built_at).getTime() : Infinity;
    if (mod && age < 10 * 60e3) continue;
    let stale = !mod;
    if (!stale) {
      const { data: outs } = await db.from("outcomes").select("market_key,label,point,player,price").eq("match_id", m.id).eq("active", true).in("market_key", A.MARKETS).limit(1000);
      stale = inputsFromOutcomes(outs ?? []) !== mod.inputs || (age > 3 * 3600e3 && new Date(m.commence_time).getTime() - Date.now() < 6 * 3600e3);
    }
    // line-ups (soccer about an hour before the start, baseball two to three) say more about the players than anything else
    if (A.lineups && mod && !mod.lu && new Date(m.commence_time).getTime() - Date.now() < (key === "soccer" ? 80 : 150) * 60e3) stale = true;
    if (stale) {
      const r: any = await buildAway(key, m.id); if (r.built) built.push(r); else skipped.push({ id: m.id, ...r });
      // a game that can't be modelled yet is marked so the queue moves on (retried in 10 minutes)
      // (a game with a model keeps it; one without gets a placeholder that get_sim_model and the other readers ignore)
      if (!r.built) await (mod ? db.from("sim_models").update({ built_at: new Date().toISOString() }).eq("match_id", m.id)
        : db.from("sim_models").upsert({ match_id: m.id, model: { skipped: r.skipped }, inputs: "", built_at: new Date().toISOString() })).then(() => 0, () => 0);
    }
  }
  return built.length ? built : skipped.length ? { skipped } : null;
}

// ---------- the game of the day: the model's call, saved before tip-off for its public record ----------
// Played exactly as the app plays it (the stored model, 5 x 2,000 games, seeds 7 to 11), so the record matches the card people saw.
async function gotdCall() {
  const day = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const { data: gd } = await db.from("game_of_day").select("match_id,model_built_at").eq("day", day).maybeSingle();
  if (!gd) return "no pick";
  const { data: m } = await db.from("matches").select("sport_key,commence_time").eq("id", gd.match_id).maybeSingle();
  if (!m || new Date(m.commence_time).getTime() <= Date.now()) return "started";
  const A = (SPORTS as any)[m.sport_key]; if (!A) return "no model for this sport";
  const { data: sm } = await db.from("sim_models").select("model,built_at").eq("match_id", gd.match_id).maybeSingle();
  if (!sm?.model?.home) return "model not built yet";
  if (gd.model_built_at && new Date(gd.model_built_at).getTime() >= new Date(sm.built_at).getTime()) return "up to date";
  const game = A.fromJSON(sm.model); let hw = 0, aw = 0, n = 0;
  for (let k = 0; k < 5; k++) { const r = A.simulate(game, 2000, { seed: 7 + k, track: [] }); for (let i = 0; i < r.n; i++) { if (r.hs[i] > r.as[i]) hw++; else if (r.hs[i] < r.as[i]) aw++; } n += r.n; }
  const side = hw >= aw ? "home" : "away";
  const { error } = await db.from("game_of_day").update({ model_side: side, model_wins: side === "home" ? hw : aw, model_n: n, model_built_at: sm.built_at, model_at: new Date().toISOString() }).eq("day", day);
  if (error) throw error;
  return { match: gd.match_id, side, wins: side === "home" ? hw : aw, n };
}

// ---------- live states from ESPN play-by-play: score and running box (by ESPN athlete id) after each play ----------
// football: ESPN's play-by-play names players only in the text ("J.Allen pass short right to K.Shakir for 12 yards"), so each
// play is read against the box score's roster. The last state takes the real box score.
const FB_ZERO = { pyd: 0, ptd: 0, pint: 0, patt: 0, pcmp: 0, ryd: 0, rtd: 0, ratt: 0, rec: 0, reyd: 0, retd: 0, tgt: 0, td: 0 };
const abbr = (full: string) => { const w = String(full ?? "").replace(/\s+(Jr\.?|Sr\.?|II|III|IV|V)$/, "").split(" "); return w.length > 1 ? `${w[0][0]}.${w.slice(1).join(" ")}` : w[0]; };
const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function fbStates(key: string, sum: any) {
  const A = (SPORTS as any)[key], playoff = sum.header?.season?.type === 3, comp = sum.header?.competitions?.[0];
  const homeId = String(comp?.competitors?.find((x: any) => x.homeAway === "home")?.team?.id ?? "");
  const roster: Record<string, Record<string, string>> = {}, real: Record<string, any> = {};
  for (const t of sum.boxscore?.players ?? []) for (const g of t.statistics ?? []) for (const a of g.athletes ?? []) {
    if (!a.athlete?.id) continue;
    (roster[String(t.team.id)] ||= {})[abbr(a.athlete.displayName)] = String(a.athlete.id);
    const st: Record<string, number> = (real[a.athlete.id] ||= {}), keys: string[] = g.keys ?? [];
    keys.forEach((k, i) => { const v = String(a.stats?.[i] ?? "0"); if (/[/-]/.test(k)) { const ks = k.split(/[/-]/), vs = v.split(/[/-]/); ks.forEach((kk, j) => { st[`${g.name}.${kk}`] = n(vs[j]); }); } else st[`${g.name}.${k}`] = n(v); });
  }
  const res: Record<string, RegExp> = {};
  for (const [tid, r] of Object.entries(roster)) { const names = Object.keys(r).sort((a, b) => b.length - a.length).map(esc); if (names.length) res[tid] = new RegExp(`(?:^|[\\s(])(${names.join("|")})(?=[\\s,.;)]|$)`, "g"); }
  const box: Record<string, any> = {}, out: any[] = [];
  const add = (id: any, k: string, v = 1) => { if (!id) return; const b = (box[id] ||= { ...FB_ZERO }); b[k] += v; };
  const plays = [...(sum.drives?.previous ?? []), ...(sum.drives?.current ? [sum.drives.current] : [])].flatMap((d: any) => d.plays ?? []);
  const seen = new Set<string>();
  for (const p of plays) {
    const pid = String(p.id ?? ""); if (pid && seen.has(pid)) continue; seen.add(pid);
    const ty = String(p.type?.text ?? ""), tid = String(p.start?.team?.id ?? ""), r = roster[tid] ?? {}, rx = res[tid];
    let txt = String(p.text ?? "").replace(/\S+ reported in as eligible\.\s*/gi, "");
    const yds = n(p.statYardage), noPlay = /no play/i.test(txt) || /two-point|conversion attempt/i.test(txt);
    if (rx && !noPlay) {
      const hits = [...txt.matchAll(rx)].map(x => ({ name: x[1], at: (x.index ?? 0) + x[0].indexOf(x[1]) }));
      const passAt = txt.search(/ pass /), qb = passAt >= 0 ? hits.filter(h => h.at < passAt).pop() : undefined;
      const tgt = passAt >= 0 ? hits.find(h => h.at > passAt && /\bto\s+$/.test(txt.slice(Math.max(0, h.at - 4), h.at))) : undefined;
      if (/pass/i.test(ty) || /interception/i.test(ty)) {
        const q = qb && r[qb.name], w = tgt && r[tgt.name];
        if (q && !/sack/i.test(ty)) {
          add(q, "patt"); if (w) add(w, "tgt");
          if (/intercept/i.test(ty) || /INTERCEPTED/.test(txt)) add(q, "pint");
          else if (!/incomplet/i.test(ty) && w) { add(q, "pcmp"); add(q, "pyd", yds); add(w, "rec"); add(w, "reyd", yds); if (/touchdown/i.test(ty)) { add(q, "ptd"); add(w, "retd"); add(w, "td"); } }
        }
      } else if (/^rush/i.test(ty) || /rushing touchdown/i.test(ty)) {
        const who = hits[0] && r[hits[0].name];
        if (who) { add(who, "ratt"); add(who, "ryd", yds); if (/touchdown/i.test(ty)) { add(who, "rtd"); add(who, "td"); } }
      }
    }
    const e = p.end ?? {}, poss = e.team?.id ? (String(e.team.id) === homeId ? "home" : "away") : undefined;
    out.push({ sec: A.secs(p.period?.number ?? 1, p.clock?.displayValue, playoff), hs: n(p.homeScore), as: n(p.awayScore), box: JSON.parse(JSON.stringify(box)),
      ...(poss && e.yardsToEndzone > 0 && e.down > 0 ? { poss, ytg: n(e.yardsToEndzone), down: n(e.down), dist: Math.max(1, n(e.distance)) } : {}) });
  }
  // the latest state uses the real box score
  if (out.length) { const lb: Record<string, any> = {}; for (const [id, st] of Object.entries(real)) lb[id] = A.liveBox(st); out[out.length - 1].box = lb; }
  return out;
}
// ESPN sometimes lists the teams the other way round from the odds feed (neutral sites, feed errors): the model's "home" is
// our match's home team, so ESPN's scores (and possession) are swapped to match it
function states(key: string, sum: any, ourHome?: string) {
  if ((SPORTS as any)[key].states) return (SPORTS as any)[key].states(sum); // baseball and our soccer matches are ESPN's own, home side included
  const cs = sum.header?.competitions?.[0]?.competitors ?? [];
  const flip = !!ourHome && cs.find((x: any) => x.team?.displayName === ourHome)?.homeAway === "away";
  const st = states0(key, sum);
  return flip ? st.map((x: any) => ({ ...x, hs: x.as, as: x.hs, ...(x.poss ? { poss: x.poss === "home" ? "away" : "home" } : {}) })) : st;
}
function states0(key: string, sum: any) {
  if (CFG[key]?.fb) return fbStates(key, sum);
  const A = (SPORTS as any)[key], plays = sum.plays ?? [], box: Record<string, any> = {}, out: any[] = [];
  const playoff = sum.header?.season?.type === 3;
  const zero = key === "icehockey_nhl" ? { g: 0, a: 0, sog: 0, sv: 0 } : { pts: 0, reb: 0, ast: 0, tpm: 0, stl: 0, blk: 0, tov: 0 };
  const add = (id: any, k: string, v = 1) => { if (!id) return; const b = (box[id] ||= { ...zero }); b[k] += v; };
  for (const p of plays) {
    const parts = p.participants ?? [], ids = parts.map((x: any) => x.athlete?.id), txt = String(p.text ?? ""), ty = String(p.type?.text ?? "");
    if (key === "icehockey_nhl") {
      const who = (t: string) => parts.filter((x: any) => x.type === t).map((x: any) => x.athlete?.id);
      if (ty === "Goal" && n(p.period?.number) <= (playoff ? 99 : 4)) { for (const s of who("scorer")) { add(s, "g"); add(s, "sog"); } for (const a of who("assister")) add(a, "a"); }
      else if (ty === "Shot") { for (const s of who("shooter")) add(s, "sog"); for (const g of who("saver")) add(g, "sv"); }
    } else {
      if (p.scoringPlay && p.scoreValue) { add(ids[0], "pts", p.scoreValue); if (p.scoreValue === 3) add(ids[0], "tpm"); if (/assist/i.test(txt) && ids[1]) add(ids[1], "ast"); }
      if (/rebound/i.test(ty) && ids[0]) add(ids[0], "reb");
      if (/steal/i.test(txt) && ids[1]) add(ids[1], "stl");
      if (/block/i.test(txt) && ids[1]) add(ids[1], "blk");
    }
    out.push({ sec: A.secs(p.period?.number ?? 1, p.clock?.displayValue, playoff), hs: n(p.homeScore), as: n(p.awayScore), box: JSON.parse(JSON.stringify(box)) });
  }
  return out;
}

// ---------- 3. swings of settled bets ----------
async function swings(key: string, limit = 1) {
  const c = CFG[key], A = (SPORTS as any)[key];
  const since = new Date(Date.now() - 4 * 864e5).toISOString();
  // cashed-out bets too: their chart shows what holding would have done, so "won" is the pick's own graded result
  const { data: singles } = await db.from("bets").select("id,player_id,match_id,market_key,sel_label,sel_player,sel_point,status,outcomes(result),matches!inner(home,away,sport_key)")
    .in("status", ["won", "lost", "cashed"]).gt("settled_at", since).eq("matches.sport_key", key).order("settled_at", { ascending: false }).limit(1000);
  const { data: parl } = await db.from("parlays").select("id,player_id,status,parlay_legs(match_id,market_key,sel_label,sel_player,sel_point,outcomes(result),matches(home,away,sport_key))")
    .in("status", ["won", "lost", "cashed"]).gt("settled_at", since).order("settled_at", { ascending: false }).limit(1000);
  // which of these already have a chart: asked by id, a few hundred at a time (a plain read stops at 1,000 rows)
  const have = new Set<string>();
  for (const [kind, ids] of [["b", (singles ?? []).map((b: any) => b.id)], ["p", (parl ?? []).map((p: any) => p.id)]] as [string, number[]][])
    for (let i = 0; i < ids.length; i += 300) {
      const { data: done } = await db.from("bet_swings").select("bet_id").eq("kind", kind).in("bet_id", ids.slice(i, i + 300));
      for (const d of done ?? []) have.add(kind + d.bet_id);
    }
  const jobs = new Map<number, any[]>();
  const heldWon = (b: any) => b.status === "cashed" ? (b.outcomes?.result === "won" ? true : b.outcomes?.result === "lost" ? false : null) : b.status === "won";
  const parlWon = (p: any) => { if (p.status !== "cashed") return p.status === "won"; const r = (p.parlay_legs ?? []).map((l: any) => l.outcomes?.result);
    return r.includes("lost") ? false : r.length && r.every((x: any) => x === "won" || x === "void") && r.includes("won") ? true : null; };
  for (const b of singles ?? []) if (!have.has("b" + b.id) && heldWon(b) !== null && (b.status !== "cashed" || (b as any).market_key !== "live")) (jobs.get(b.match_id) ?? jobs.set(b.match_id, []).get(b.match_id))!.push({ kind: "b", id: b.id, player: b.player_id, legs: [b], m: b.matches, won: heldWon(b) });
  for (const p of parl ?? []) {
    const L = p.parlay_legs ?? []; if (have.has("p" + p.id) || parlWon(p) === null || !L.length || new Set(L.map((l: any) => l.match_id)).size !== 1 || (L[0] as any).matches?.sport_key !== key) continue;
    (jobs.get(L[0].match_id) ?? jobs.set(L[0].match_id, []).get(L[0].match_id))!.push({ kind: "p", id: p.id, player: p.player_id, legs: L, m: L[0].matches, won: parlWon(p) });
  }
  let doneN = 0;
  for (const [mid, list] of jobs) {
    if (doneN >= limit || spent() > 1000) break;
    const { data: mod } = await db.from("sim_models").select("model").eq("match_id", mid).maybeSingle();
    if (!mod?.model?.meta?.espn_event) continue;
    const game = A.fromJSON(mod.model), ix = A.playerIndex(game);
    const bets = list.map(b => ({ ...b, legs: b.legs.map((l: any) => A.legFor({ market_key: l.market_key, label: l.sel_label, point: l.sel_point, player: l.sel_player }, b.m, ix)) }))
      .filter(b => b.legs.every((l: any) => l));
    if (!bets.length) continue;
    const sum = await espn(c, `/summary?event=${mod.model.meta.espn_event}`);
    if (!sum.header?.competitions?.[0]?.status?.type?.completed) continue;
    const st = states(key, sum, mod.model.meta.espn_home), end = st.length ? st[st.length - 1].sec : 0;
    const series = bets.map(() => [] as number[][]);
    for (let sec = 0; sec <= end; sec += c.step) {
      let s = { sec: 0, hs: 0, as: 0, box: {} as any }; for (const x of st) { if (x.sec <= sec) s = x; else break; }
      const res = A.simulate(game, 300, { seed: 9 + sec, from: { ...s, sec } });
      bets.forEach((b, i) => series[i].push([Math.round(sec / 60), Math.round(A.jointChance(b.legs.map((l: any) => A.legHits(res, l))) * 1000) / 1000]));
    }
    // the last point is the settled result (overtime and shootouts can run past the last play-by-play state)
    bets.forEach((b, i) => { const pts = series[i], fin = [Math.max(Math.ceil(end / 60), pts.length ? pts[pts.length - 1][0] : 0), b.won ? 1 : 0];
      if (pts.length && pts[pts.length - 1][0] === fin[0]) pts[pts.length - 1] = fin; else pts.push(fin); });
    const rows = bets.map((b, i) => {
      const pts = series[i], body = pts.slice(0, -1), hi = body.reduce((a, p) => (p[1] > a[1] ? p : a), [0, 0]), lo = body.reduce((a, p) => (p[1] < a[1] ? p : a), [0, 1]);
      return { kind: b.kind, bet_id: b.id, player_id: b.player, hi: hi[1], lo: lo[1], hi_at: hi[0], lo_at: lo[0], series: pts };
    });
    const { error } = await db.from("bet_swings").upsert(rows); if (error) throw error;
    doneN++;
  }
  return doneN;
}

// ---------- 4. live chances of open bets (for the "now 71% to hit" alerts sent by notify) ----------
const ptxt = (v: any) => v == null ? "" : " " + (Number(v) > 0 ? "+" : "") + Number(v);
const legLabel = (l: any) => `${l.sel_player ? l.sel_player + " " : ""}${l.sel_label}${l.market_key?.includes("spread") ? ptxt(l.sel_point) : l.sel_point != null ? " " + Number(l.sel_point) : ""}`;
// ---------- 6. accuracy: after each game, the model's chances against what happened ----------
// Every main line the model covers (home side, the over, each player's over or "yes"), with the market's no-vig chance from
// when the model was built, and every pair of those picks: how often the model expected both to hit, and whether they did.
const pkind = (k: string) => /^(h2h|h2h_3_way|spreads|double_chance|draw_no_bet)$/.test(k) ? "side" : k === "totals" ? "total" : k === "team_totals" ? "team" : /^(player|batter|pitcher)_/.test(k) ? "prop" : "game";
async function check(key: string, limit = 2) {
  const A = (SPORTS as any)[key], since = new Date(Date.now() - 21 * 864e5).toISOString();
  const { data: ms } = await db.from("matches").select("id,home,away,commence_time,sport_key,home_score,away_score,info").eq("sport_key", key).neq("status", "open").not("home_score", "is", null)
    .gte("commence_time", since).lte("commence_time", new Date(Date.now() - 4 * 3600e3).toISOString()).order("commence_time", { ascending: false }).limit(200);
  if (!ms?.length) return [];
  const { data: done } = await db.from("model_checks").select("match_id").in("match_id", ms.map((m: any) => m.id));
  const seen = new Set((done ?? []).map((d: any) => d.match_id)), out: unknown[] = [];
  for (const m of ms) {
    if (seen.has(m.id) || out.length >= limit) continue;
    const { data: mod } = await db.from("sim_models").select("model,inputs,built_at").eq("match_id", m.id).maybeSingle();
    const mark = (lines: number) => db.from("model_checks").upsert({ match_id: m.id, sport: CFG[key].id, played_at: m.commence_time, built_at: mod?.built_at ?? null, lines });
    if (!mod?.model?.home) { await mark(0); continue; }
    // only the main lines (a game also holds thousands of alternate, period and live lines, which are skipped here: reading them
    // all for every game was heavy on the database)
    const os: any[] = [];
    for (let from = 0; from < 3000; from += 1000) {
      const { data } = await db.from("outcomes").select("id,market_key,label,point,player,price,updated_at").eq("match_id", m.id).neq("market_key", "live")
        .not("market_key", "ilike", "%alternate%").not("market_key", "ilike", "%\\_h_").not("market_key", "ilike", "%\\_q_").not("market_key", "ilike", "%\\_p_")
        .order("id").range(from, from + 999);
      os.push(...(data ?? [])); if (!data || data.length < 1000) break;
    }
    // the real game as a one-game "simulation", so each line is graded the same way the model counts it (results are only
    // recorded for picks someone bet on). A player missing from the box score didn't play: books void those lines.
    const ev = mod.model.meta?.espn_event; if (!ev) { await mark(0); continue; }
    const { data: box } = CFG[key].nbaTable ? await db.from("nba_box").select("*").eq("game_id", ev) : await db.from("sim_box").select("player_id,stats").eq("sport", CFG[key].soc ? socSport(SOC_LG.get((m.info as any)?.lg)) : CFG[key].id).eq("game_id", ev);
    // box score not in yet: try again on a later run (some cups never get one: marked after three days)
    if (!box?.length) { if (CFG[key].soc && Date.now() - new Date(m.commence_time).getTime() > 3 * 864e5) await mark(0); continue; }
    let real: any = { n: 1, hs: Int32Array.of(Number(m.home_score)), as: Int32Array.of(Number(m.away_score)), index: new Map(), stat: {} };
    box.forEach((b: any, j: number) => real.index.set(String(b.player_id), j));
    const val = (b: any, k: string) => { const st = b.stats ?? b; if (k === "td" && st.td == null) return Number(st.rtd || 0) + Number(st.retd || 0); return Number(st[k] || 0); };
    for (const k of new Set([...Object.keys(box[0].stats ?? box[0]), "td", "sv", "pts", "reb", "ast", "tpm", "stl", "blk", "tov", "g", "a", "sog", ...["pyd","ptd","pint","patt","pcmp","ryd","rtd","ratt","rec","reyd","retd","tgt"]]))
      real.stat[k] = Float64Array.from(box, (b: any) => val(b, k));
    if (A.states) { const st = A.states(await espn(CFG[key], `/summary?event=${ev}`)).at(-1); if (!st) { await mark(0); continue; } real = A.realRes({ ...st, box }); }
    // the closing line: lines keep changing during the game (and old ones stay stored), so the spread and total are the last
    // ones recorded before the start (line_history), and every other line its last version from before the start
    const start = new Date(m.commence_time).getTime();
    const { data: lh } = await db.from("line_history").select("market_key,label,point,at").eq("match_id", m.id).in("market_key", ["spreads", "totals"])
      .lte("at", m.commence_time).order("at", { ascending: false }).order("id", { ascending: false }).limit(50);
    const close = new Map<string, number>(); for (const r of lh ?? []) { const k = `${r.market_key}|${r.label}`; if (!close.has(k)) close.set(k, Number(r.point)); }
    const last = new Map<string, any>();
    for (const o of os) if (A.SGP_KEYS.test(o.market_key) && !/alternate/.test(o.market_key)
      && (o.market_key === "h2h_3_way" ? true : /^(h2h|spreads|draw_no_bet)$/.test(o.market_key) ? o.label === m.home : o.market_key === "totals" || o.market_key === "team_totals" ? o.label === "Over" : /^(over|yes)$/i.test(o.label))) {
      const k = `${o.market_key}|${o.player ?? ""}|${o.label}`, was = last.get(k), cl = close.get(`${o.market_key}|${o.label}`);
      if (!CFG[key].soc && (o.market_key === "spreads" || o.market_key === "totals")) { if (cl != null && Number(o.point) === cl && !was) last.set(k, o); continue; }
      if (o.market_key !== "h2h" && new Date(o.updated_at).getTime() > start) continue; // the winner has no line to move
      if (!was || new Date(o.updated_at) > new Date(was.updated_at) || (o.updated_at === was.updated_at && o.id > was.id)) last.set(k, o);
    }
    const pick = [...last.values()];
    const game = A.fromJSON(mod.model), ix = A.playerIndex(game), res = A.simulate(game, 3000, { seed: 77 });
    // the market when the model was built: implied chances of both sides, without the bookmaker's margin
    const inp: any[] = (() => { try { return JSON.parse(mod.inputs || "[]"); } catch { return []; } })();
    const imp = (k: string, pl: string, lab: string, pt: number) => inp.find(r => r[0] === k && r[1] === pl && r[2] === lab && (k === "h2h" || Number(r[3]) === pt))?.[4];
    const other = (o: any) => o.market_key === "h2h" || o.market_key === "spreads" ? m.away : o.label === "Over" ? "Under" : "No";
    const three = (l: string) => { const v = [m.home, "Draw", m.away].map((x) => inp.find((r) => r[0] === "h2h_3_way" && r[2] === x)?.[4]); return v.every(Boolean) ? inp.find((r) => r[0] === "h2h_3_way" && r[2] === l)[4] / (v[0] + v[1] + v[2]) : null; };
    const L: any[] = [];
    for (const o of pick) {
      const leg = A.legFor(o, m, ix); if (!leg) continue; const h = A.legHits(res, leg); if (!h) continue;
      if (leg.player != null && !real.index.has(String(leg.player))) continue;
      const r = A.legHits(real, leg); if (!r || r[0] === 2) continue;
      const pt = o.market_key === "spreads" ? -Number(o.point) : Number(o.point);
      const a = imp(o.market_key, o.player ?? "", o.label, Number(o.point)), b = imp(o.market_key, o.player ?? "", other(o), o.market_key === "spreads" ? pt : Number(o.point));
      L.push({ o, h, p: A.chance(h), mkt: o.market_key === "h2h_3_way" ? three(o.label) : a && b ? a / (a + b) : null, hit: r[0] === 1 ? 1 : 0 });
    }
    const pairs: Record<string, { n: number; mb: number; ind: number; ab: number }> = {};
    for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
      const x = L[i], y = L[j], kx = pkind(x.o.market_key), ky = pkind(y.o.market_key);
      if (kx !== "prop" && ky !== "prop" && (kx === ky)) continue;
      const kind = kx === "prop" && ky === "prop" ? (x.o.player === y.o.player ? "same player" : "two players") : [kx, ky].sort().join("+");
      let w = 0, t = 0; for (let g = 0; g < res.n; g++) { const a = x.h[g], b = y.h[g]; if (a === 2 || b === 2) continue; t++; if (a === 1 && b === 1) w++; }
      if (!t) continue;
      const P = (pairs[kind] ||= { n: 0, mb: 0, ind: 0, ab: 0 }); P.n++; P.mb += w / t; P.ind += x.p * y.p; P.ab += x.hit && y.hit ? 1 : 0;
    }
    const sp = CFG[key].id;
    await db.from("model_check_lines").delete().eq("match_id", m.id);
    if (L.length) await db.from("model_check_lines").insert(L.map(x => ({ match_id: m.id, sport: sp, played_at: m.commence_time, kind: pkind(x.o.market_key), market_key: x.o.market_key,
      player: x.o.player, label: x.o.label, point: x.o.point, model_p: Math.round(x.p * 10000) / 10000, market_p: x.mkt == null ? null : Math.round(x.mkt * 10000) / 10000, hit: x.hit })));
    const pr = Object.entries(pairs).map(([kind, v]) => ({ match_id: m.id, sport: sp, played_at: m.commence_time, kind, n: v.n, model_both: Math.round(v.mb * 1000) / 1000, indep: Math.round(v.ind * 1000) / 1000, actual_both: v.ab }));
    if (pr.length) await db.from("model_check_pairs").upsert(pr);
    await mark(L.length);
    out.push({ match: m.id, lines: L.length, pairs: pr.reduce((a, r) => a + r.n, 0) });
  }
  return out;
}

let liveGames = 0;
async function liveChances(key: string) {
  const c = CFG[key], A = (SPORTS as any)[key];
  const since = new Date(Date.now() - 4 * 3600e3).toISOString(), now = new Date().toISOString();
  const { data: ms } = await db.from("matches").select("id,home,away").eq("sport_key", key).gt("commence_time", since).lt("commence_time", now);
  if (!ms?.length) return 0;
  const ids = ms.map((m: any) => m.id), byId = new Map(ms.map((m: any) => [m.id, m]));
  const { data: singles } = await db.from("bets").select("id,player_id,match_id,market_key,sel_label,sel_player,sel_point").eq("status", "pending").in("match_id", ids).limit(500);
  const { data: legs } = await db.from("parlay_legs").select("parlay_id,match_id,market_key,sel_label,sel_player,sel_point,status,parlays!inner(id,player_id,status)").in("match_id", ids).eq("parlays.status", "pending").limit(1000);
  const bets: any[] = (singles ?? []).map((b: any) => ({ kind: "b", id: b.id, player: b.player_id, legs: [b], label: legLabel(b) }));
  const pids = [...new Set((legs ?? []).map((l: any) => l.parlay_id))];
  if (pids.length) {
    const { data: all } = await db.from("parlay_legs").select("parlay_id,match_id,market_key,sel_label,sel_player,sel_point,status").in("parlay_id", pids);
    for (const pid of pids) {
      const L = (all ?? []).filter((l: any) => l.parlay_id === pid), open = L.filter((l: any) => l.status === "pending");
      if (!open.length || L.some((l: any) => l.status === "lost") || open.some((l: any) => !byId.has(l.match_id))) continue; // only parlays whose open picks are all in this sport's games today
      bets.push({ kind: "p", id: pid, player: ((legs ?? []).find((l: any) => l.parlay_id === pid) as any)?.parlays?.player_id, legs: open, label: `${L.length}-pick parlay` });
    }
  }
  if (!bets.length) return 0;
  const sims = new Map<number, any>();
  for (const mid of [...new Set(bets.flatMap(b => b.legs.map((l: any) => l.match_id)))].slice(0, 8)) {
    if (spent() > 1500) break; // these bets keep their last chance until the next run
    const { data: mod } = await db.from("sim_models").select("model").eq("match_id", mid).maybeSingle();
    if (!mod?.model?.meta?.espn_event) continue;
    const sum = await espn(c, `/summary?event=${mod.model.meta.espn_event}`), st = sum.header?.competitions?.[0]?.status?.type;
    if (st?.state !== "in") continue;
    const S = states(key, sum, mod.model.meta.espn_home), last = S[S.length - 1]; if (!last) continue;
    const game = A.fromJSON(mod.model);
    sims.set(mid, { res: A.simulate(game, 800, { seed: 3, from: last }), ix: A.playerIndex(game) }); liveGames++;
  }
  const rows: any[] = [];
  for (const b of bets) {
    let p = 1, ok = true;
    for (const mid of [...new Set(b.legs.map((l: any) => l.match_id))]) {
      const sm = sims.get(mid as number), m = byId.get(mid);
      if (!sm) { ok = false; break; }
      const hits = b.legs.filter((l: any) => l.match_id === mid).map((l: any) => { const leg = A.legFor({ market_key: l.market_key, label: l.sel_label, point: l.sel_point, player: l.sel_player }, m, sm.ix); return leg && A.legHits(sm.res, leg); });
      if (hits.some((h: any) => !h)) { ok = false; break; }
      p *= A.jointChance(hits);
    }
    if (ok) rows.push({ kind: b.kind, bet_id: b.id, player_id: b.player, label: b.label, chance: Math.round(p * 1000) / 1000, at: now });
  }
  if (rows.length) { const { error } = await db.from("bet_live_chance").upsert(rows, { onConflict: "kind,bet_id" }); if (error) throw error; }
  return rows.length;
}

// ---------- 5. Sim Bot (NBA): one same-game parlay per game at the model's same-game price (the same quote a player gets) ----------
// Its pick: the favourite covers the spread, and that team's player with the highest points line goes over. $2 a parlay.
async function simBot() {
  const key = "basketball_nba", A = (SPORTS as any)[key];
  const { data: bot } = await db.rpc("sim_bot_id"); if (!bot) return null;
  const { data: ms } = await db.from("matches").select("id,home,away,commence_time").eq("sport_key", key).eq("status", "open")
    .gt("commence_time", new Date(Date.now() + 10 * 60e3).toISOString()).lt("commence_time", new Date(Date.now() + 6 * 3600e3).toISOString()).order("commence_time");
  if (!ms?.length) return null;
  const { data: mine } = await db.from("parlay_legs").select("match_id,parlays!inner(player_id)").eq("parlays.player_id", bot).in("match_id", ms.map((m: any) => m.id));
  const done = new Set((mine ?? []).map((l: any) => l.match_id));
  for (const m of ms) {
    if (done.has(m.id)) continue;
    const { data: mod } = await db.from("sim_models").select("model").eq("match_id", m.id).maybeSingle(); if (!mod?.model?.meta) continue;
    const { data: outs } = await db.from("outcomes").select("id,market_key,label,point,player,price").eq("match_id", m.id).eq("active", true).is("result", null).in("market_key", ["spreads", "player_points"]);
    const fav = (outs ?? []).find((o: any) => o.market_key === "spreads" && Number(o.point) < 0); if (!fav) continue;
    const game = A.fromJSON(mod.model), ix = A.playerIndex(game), side = fav.label === m.home ? "home" : "away";
    const star = (outs ?? []).filter((o: any) => o.market_key === "player_points" && /^over$/i.test(o.label) && ix.get(A.pnorm(o.player))?.side === side)
      .sort((a: any, b: any) => Number(b.point) - Number(a.point))[0];
    if (!star) continue;
    const legs = [fav, star].map((o: any) => ({ id: o.id, price: Number(o.price), leg: A.legFor(o, m, ix) }));
    if (legs.some(l => !l.leg)) continue;
    const q = A.sgpPrice(A.simulate(game, 6000, { seed: 31 }), legs); if (!q?.price) continue;
    const { data: row, error } = await db.from("sgp_quotes").insert({ player_id: bot, match_id: m.id, outcome_ids: legs.map(l => l.id), prices: legs.map(l => l.price), price: q.price,
      p_joint: q.joint, lift: q.lift, legs: legs.map((l, i) => ({ id: l.id, chance: q.each[i] })), expires_at: new Date(Date.now() + 120e3).toISOString() }).select("id").single();
    if (error) throw error;
    const { error: e2 } = await db.rpc("place_parlay", { p_player: bot, p_outcomes: legs.map(l => l.id), p_stake: 2, p_quotes: [row.id] });
    return e2 ? { match: m.id, skipped: e2.message } : { match: m.id, price: q.price };
  }
  return null;
}

// game-build: one piece of one model per worker. Only game-sim may call it (it accepts half-built models).
async function builder(req: Request) {
  if (req.headers.get("authorization") !== `Bearer ${KEY}`) return Response.json({ error: "not allowed" }, { status: 403 });
  const b = await req.json().catch(() => ({}));
  if (!CFG[b.sport] || !Number(b.match_id)) return Response.json({ error: "bad request" }, { status: 400 });
  if (claimed) { retire(); return Response.json({ busy: true }, { status: 409 }); }
  claimed = true;
  try { return Response.json(await build(b.sport, Number(b.match_id), b.st)); }
  catch (e) { return Response.json({ error: String((e as any)?.message ?? e) }, { status: 500 }); }
  finally { retire(); }
}
Deno.serve(async (req) => {
  inflight++;
  try { return await (new URL(req.url).pathname.includes("game-build") ? builder(req) : serve(req)); }
  finally { inflight--; if (spent() > 700) retire(); }
});
async function serve(req: Request) {
  const body = await req.json().catch(() => ({}));
  const key = String(body.sport ?? "basketball_nba"), c = CFG[key];
  if (!c) return Response.json({ ok: false, error: "unsupported sport" }, { status: 400 });
  const out: Record<string, unknown> = { sport: key }, errors: string[] = [];
  const run = async (k: string, f: () => Promise<unknown>) => { try { out[k] = await f(); } catch (e) { errors.push(`${k}: ${(e as Error)?.message ?? e}`); } };
  if (body.action === "ingest") await run("ingested", () => c.soc ? ingestSoccer(Number(body.cap ?? 15), String(body.league ?? "") || undefined, String(body.month ?? "") || undefined) : ingest(c, dayRange(String(body.from), String(body.to ?? body.from)), Number(body.cap ?? 30)));
  else if (body.action === "build") await run("build", () => buildAway(key, Number(body.match_id)));
  else if (body.action === "bot") await run("bot", simBot);
  else if (body.action === "gotd") await run("gotd", gotdCall);
  // its own call for sports where a model is built on nearly every regular call (college basketball), so swings still get a turn
  else if (body.action === "swings") await run("swings", () => swings(key, 1));
  else if (body.action === "check") await run("check", () => check(key, Math.min(4, Number(body.limit ?? 2))));
  else {
    liveGames = 0;
    await run("live", () => liveChances(key));
    const busy = liveGames >= 3;
    await run("ingested", () => c.soc ? ingestSoccer(busy ? 2 : 6) : ingestRecent(c, busy ? 4 : undefined));
    await run("model", () => buildNext(key, key === "icehockey_nhl" ? 3 : c.soc ? 4 : 1));
    const builtAny = Array.isArray(out.model) || busy;
    if (!builtAny) await run("swings", () => swings(key, 1));
    if (key === "basketball_nba" && !builtAny && !out.swings) await run("bot", simBot);
  }
  return Response.json({ ok: !errors.length, ...out, ...(errors.length ? { errors } : {}) }, { status: errors.length ? 500 : 200 });
}
