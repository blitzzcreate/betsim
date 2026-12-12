// BetSim "nba-sim": keeps the NBA game model up to date. Called every 5 minutes by pg_cron.
//  1. box scores: finished games from ESPN's free API go into nba_box (players' recent form)
//  2. models: for the next upcoming game whose lines changed, tune the simulator (sim/nba.js) to the real spread, total and player
//     prop lines, leave out players ESPN lists as out, and store it (sim_models) for same-game parlay prices, live chances and charts
//  3. swings: for settled NBA bets, the bet's chance to win through the game (bet_swings), for the replay chart and achievements
// Body (optional): { action: 'ingest', from: 'YYYYMMDD', to: 'YYYYMMDD' } | { action: 'build', match_id } — anything else runs the cron work.
// No secrets in this file; the service key comes from the function's environment.
import { createClient } from "npm:@supabase/supabase-js@2";
import * as M from "./nba.js";
import * as P from "./nbaprep.js";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const ESPN = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba";
async function espn(path: string) {
  const r = await fetch(ESPN + path, { headers: { "User-Agent": "BetSim/1.0 (play-money simulator)", Accept: "application/json" } });
  if (!r.ok) throw new Error(`ESPN ${r.status} ${path}`);
  return r.json();
}
const etDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(d).replaceAll("-", "");
const seasonOf = (iso: string) => { const d = new Date(iso); return String(d.getUTCMonth() >= 7 ? d.getUTCFullYear() + 1 : d.getUTCFullYear()); };
const nick = (s: string) => String(s || "").trim().split(/\s+/).pop()!.toLowerCase();
const n = (v: any) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const split = (s: any) => { const [a, b] = String(s ?? "0-0").split("-"); return [n(a), n(b)]; };

// ---------- 1. box scores ----------
function boxRows(d: any, id: string) {
  const comp = d.header?.competitions?.[0]; if (!comp?.status?.type?.completed) return [];
  const names: Record<string, string> = {}; for (const c of comp.competitors) names[c.team.id] = c.team.displayName;
  const rows: any[] = [];
  for (const t of d.boxscore?.players ?? []) for (const g of t.statistics ?? []) {
    const keys: string[] = g.keys ?? [];
    for (const a of g.athletes ?? []) {
      if (a.didNotPlay || !a.stats?.length) continue;
      const s: Record<string, string> = Object.fromEntries(keys.map((k, i) => [k, a.stats[i]]));
      const [fgm, fga] = split(s["fieldGoalsMade-fieldGoalsAttempted"]), [tpm, tpa] = split(s["threePointFieldGoalsMade-threePointFieldGoalsAttempted"]), [ftm, fta] = split(s["freeThrowsMade-freeThrowsAttempted"]);
      const min = n(s.minutes); if (!min) continue;
      rows.push({ game_id: id, played_at: comp.date, season: seasonOf(comp.date), team_id: t.team.id, team: names[t.team.id] ?? t.team.displayName, player_id: a.athlete.id, name: a.athlete.displayName,
        starter: !!a.starter, min, pts: n(s.points), reb: n(s.rebounds), ast: n(s.assists), fgm, fga, tpm, tpa, ftm, fta, oreb: n(s.offensiveRebounds), dreb: n(s.defensiveRebounds),
        stl: n(s.steals), blk: n(s.blocks), tov: n(s.turnovers) });
    }
  }
  return rows;
}
async function ingest(days: string[], cap = 30) {
  let added = 0;
  for (const day of days) {
    const sb = await espn(`/scoreboard?dates=${day}`);
    const ids = (sb.events ?? []).filter((e: any) => e.status?.type?.completed && [2, 3, 5].includes(e.season?.type)).map((e: any) => String(e.id));
    if (!ids.length) continue;
    const { data: have } = await db.from("nba_box").select("game_id").in("game_id", ids);
    const seen = new Set((have ?? []).map((r: any) => r.game_id));
    for (const id of ids.filter((i: string) => !seen.has(i)).slice(0, cap - added)) {
      const rows = boxRows(await espn(`/summary?event=${id}`), id);
      if (rows.length) { const { error } = await db.from("nba_box").upsert(rows, { onConflict: "game_id,player_id" }); if (error) throw error; added++; }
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
async function ingestRecent() {
  const { data } = await db.from("nba_box").select("played_at").order("played_at", { ascending: false }).limit(1);
  const last = data?.[0]?.played_at ? new Date(data[0].played_at) : new Date(Date.now() - 3 * 864e5);
  const from = etDay(new Date(Math.max(last.getTime() - 864e5, Date.now() - 6 * 864e5)));
  return ingest(dayRange(from, etDay(new Date())), 12);
}

// ---------- 2. models ----------
async function findEvent(m: any) {
  for (const off of [0, -1, 1]) {
    const sb = await espn(`/scoreboard?dates=${etDay(new Date(new Date(m.commence_time).getTime() + off * 864e5))}`);
    for (const e of sb.events ?? []) {
      const cs = e.competitions?.[0]?.competitors ?? [], h = cs.find((c: any) => c.homeAway === "home"), a = cs.find((c: any) => c.homeAway === "away");
      if (!h || !a) continue;
      const hn = nick(h.team.displayName), an = nick(a.team.displayName), mh = nick(m.home), ma = nick(m.away);
      if ((hn === mh && an === ma) || (hn === ma && an === mh)) return { id: String(e.id), home: hn === mh ? h.team.displayName : a.team.displayName, away: hn === mh ? a.team.displayName : h.team.displayName };
    }
  }
  return null;
}
const OUT_STATUS = /^(out|doubtful|suspension|suspended)$/i;
function inputsFromOutcomes(outs: any[]) {
  const main = outs.filter(o => ["spreads", "totals", ...Object.keys(P.MAIN_PROPS)].includes(o.market_key));
  return JSON.stringify(main.map(o => [o.market_key, o.player ?? "", o.label, Number(o.point), Math.round(100 / Number(o.price))]).sort());
}
async function build(matchId: number) {
  const { data: m } = await db.from("matches").select("id,home,away,commence_time,sport_key,status").eq("id", matchId).maybeSingle();
  if (!m || m.sport_key !== "basketball_nba") return { skipped: "not an NBA game" };
  // only the markets the model is tuned to (a game can have 2,000+ outcomes and a query returns at most 1,000 rows)
  const { data: outs } = await db.from("outcomes").select("id,market_key,label,point,player,price,active").eq("match_id", matchId).eq("active", true)
    .in("market_key", ["spreads", "totals", ...Object.keys(P.MAIN_PROPS)]).limit(1000);
  const ev = await findEvent(m); if (!ev) return { skipped: "ESPN game not found" };
  const sum = await espn(`/summary?event=${ev.id}`);
  const out = new Set<string>();
  for (const t of sum.injuries ?? []) for (const i of t.injuries ?? []) if (OUT_STATUS.test(i.status ?? "")) out.add(P.pnorm(i.athlete?.displayName));
  const { data: form, error } = await db.rpc("nba_form", { p_teams: [ev.home, ev.away] }); if (error) throw error;
  const game: any = P.buildModel(form ?? [], { home: ev.home, away: ev.away }, out);
  if (!game) return { skipped: "not enough player data" };
  const ix = P.playerIndex(game), t = P.targets(outs ?? [], m, ix);
  if (t.spread == null || !t.total) return { skipped: "no spread or total yet" };
  M.calibrate(game, t, { n: 1500, steps: 6 });
  const res = M.simulate(game, 5000, { seed: 5 });
  const meta = { espn_event: ev.id, espn_home: ev.home, espn_away: ev.away, out: [...out], targets: { spread: t.spread, total: t.total, props: t.props.length } };
  const { error: e2 } = await db.from("sim_models").upsert({ match_id: matchId, model: { ...P.toJSON(game), meta }, dists: P.dists(res, game), inputs: inputsFromOutcomes(outs ?? []), built_at: new Date().toISOString() });
  if (e2) throw e2;
  return { built: matchId, props: t.props.length, out: out.size };
}
async function buildNext() {
  const { data: ms } = await db.from("matches").select("id,commence_time").eq("sport_key", "basketball_nba").eq("status", "open")
    .gt("commence_time", new Date().toISOString()).lt("commence_time", new Date(Date.now() + 30 * 3600e3).toISOString()).order("commence_time");
  if (!ms?.length) return null;
  const { data: mods } = await db.from("sim_models").select("match_id,inputs,built_at").in("match_id", ms.map((x: any) => x.id));
  const by = new Map((mods ?? []).map((x: any) => [x.match_id, x]));
  for (const m of ms) {
    const mod: any = by.get(m.id), age = mod ? Date.now() - new Date(mod.built_at).getTime() : Infinity;
    if (mod && age < 10 * 60e3) continue;
    let stale = !mod;
    if (!stale) {
      const { data: outs } = await db.from("outcomes").select("market_key,label,point,player,price").eq("match_id", m.id).eq("active", true)
        .in("market_key", ["spreads", "totals", ...Object.keys(P.MAIN_PROPS)]);
      stale = inputsFromOutcomes(outs ?? []) !== mod.inputs || (age > 3 * 3600e3 && new Date(m.commence_time).getTime() - Date.now() < 6 * 3600e3);
    }
    if (stale) return await build(m.id);
  }
  return null;
}

// ---------- 3. swings of settled bets ----------
const clockSecs = (per: number, clock: string) => { const [mm, ss] = String(clock || "0:0").split(":"); const left = n(mm) * 60 + n(ss); return per <= 4 ? (per - 1) * 720 + (720 - left) : 2880 + (per - 5) * 300 + (300 - left); };
// score and running box (by ESPN athlete id) at each play
function states(sum: any) {
  const plays = sum.plays ?? [], box: Record<string, any> = {}, out: any[] = [];
  const add = (id: any, k: string, v = 1) => { if (!id) return; const b = (box[id] ||= { pts: 0, reb: 0, ast: 0, tpm: 0, stl: 0, blk: 0, tov: 0 }); b[k] += v; };
  for (const p of plays) {
    const ids = (p.participants ?? []).map((x: any) => x.athlete?.id), txt = String(p.text ?? ""), ty = String(p.type?.text ?? "");
    if (p.scoringPlay && p.scoreValue) { add(ids[0], "pts", p.scoreValue); if (p.scoreValue === 3) add(ids[0], "tpm"); if (/assist/i.test(txt) && ids[1]) add(ids[1], "ast"); }
    if (/rebound/i.test(ty) && ids[0]) add(ids[0], "reb");
    if (/steal/i.test(txt) && ids[1]) add(ids[1], "stl");
    if (/block/i.test(txt) && ids[1]) add(ids[1], "blk");
    out.push({ sec: clockSecs(p.period?.number ?? 1, p.clock?.displayValue), hs: n(p.homeScore), as: n(p.awayScore), box: JSON.parse(JSON.stringify(box)) });
  }
  return out;
}
async function swings(limit = 1) {
  const since = new Date(Date.now() - 4 * 864e5).toISOString();
  const { data: singles } = await db.from("bets").select("id,player_id,match_id,market_key,sel_label,sel_player,sel_point,status,matches!inner(home,away,sport_key)")
    .in("status", ["won", "lost"]).gt("settled_at", since).eq("matches.sport_key", "basketball_nba").limit(200);
  const { data: parl } = await db.from("parlays").select("id,player_id,status,parlay_legs(match_id,market_key,sel_label,sel_player,sel_point,matches(home,away,sport_key))")
    .in("status", ["won", "lost"]).gt("settled_at", since).limit(200);
  const { data: done } = await db.from("bet_swings").select("kind,bet_id").gt("computed_at", new Date(Date.now() - 10 * 864e5).toISOString());
  const have = new Set((done ?? []).map((d: any) => d.kind + d.bet_id));
  const jobs = new Map<number, any[]>(); // match -> [{ kind, id, player, legs }]
  for (const b of singles ?? []) if (!have.has("b" + b.id)) (jobs.get(b.match_id) ?? jobs.set(b.match_id, []).get(b.match_id))!.push({ kind: "b", id: b.id, player: b.player_id, legs: [b], m: b.matches });
  for (const p of parl ?? []) {
    const L = p.parlay_legs ?? []; if (have.has("p" + p.id) || !L.length || new Set(L.map((l: any) => l.match_id)).size !== 1 || L[0].matches?.sport_key !== "basketball_nba") continue;
    (jobs.get(L[0].match_id) ?? jobs.set(L[0].match_id, []).get(L[0].match_id))!.push({ kind: "p", id: p.id, player: p.player_id, legs: L, m: L[0].matches });
  }
  let doneN = 0;
  for (const [mid, list] of jobs) {
    if (doneN >= limit) break;
    const { data: mod } = await db.from("sim_models").select("model").eq("match_id", mid).maybeSingle();
    if (!mod?.model?.meta?.espn_event) continue;
    const game = P.fromJSON(mod.model), ix = P.playerIndex(game);
    const bets = list.map(b => ({ ...b, legs: b.legs.map((l: any) => P.legFor({ market_key: l.market_key, label: l.sel_label, point: l.sel_point, player: l.sel_player }, b.m, ix)) }))
      .filter(b => b.legs.every((l: any) => l));
    if (!bets.length) continue;
    const sum = await espn(`/summary?event=${mod.model.meta.espn_event}`);
    if (!sum.header?.competitions?.[0]?.status?.type?.completed) continue;
    const st = states(sum), end = st.length ? st[st.length - 1].sec : 2880;
    const series = bets.map(() => [] as number[][]);
    for (let sec = 0; sec <= end; sec += 120) {
      let s = { sec: 0, hs: 0, as: 0, box: {} as any }; for (const x of st) { if (x.sec <= sec) s = x; else break; }
      const res = M.simulate(game, 300, { seed: 9 + sec, from: { ...s, sec } });
      bets.forEach((b, i) => series[i].push([Math.round(sec / 60), Math.round(M.jointChance(b.legs.map((l: any) => M.legHits(res, l))) * 1000) / 1000]));
    }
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
async function liveChances() {
  const since = new Date(Date.now() - 4 * 3600e3).toISOString(), now = new Date().toISOString();
  const { data: ms } = await db.from("matches").select("id,home,away").eq("sport_key", "basketball_nba").gt("commence_time", since).lt("commence_time", now);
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
      if (!open.length || L.some((l: any) => l.status === "lost") || open.some((l: any) => !byId.has(l.match_id))) continue; // only parlays whose open picks are all NBA games today
      bets.push({ kind: "p", id: pid, player: (legs ?? []).find((l: any) => l.parlay_id === pid).parlays.player_id, legs: open, label: `${L.length}-pick parlay` });
    }
  }
  if (!bets.length) return 0;
  const sims = new Map<number, any>();
  for (const mid of [...new Set(bets.flatMap(b => b.legs.map((l: any) => l.match_id)))].slice(0, 8)) {
    const { data: mod } = await db.from("sim_models").select("model").eq("match_id", mid).maybeSingle();
    if (!mod?.model?.meta?.espn_event) continue;
    const sum = await espn(`/summary?event=${mod.model.meta.espn_event}`), st = sum.header?.competitions?.[0]?.status?.type;
    if (st?.state !== "in") continue;
    const S = states(sum), last = S[S.length - 1]; if (!last) continue;
    const game = P.fromJSON(mod.model);
    sims.set(mid, { res: M.simulate(game, 800, { seed: 3, from: last }), ix: P.playerIndex(game) });
  }
  const rows: any[] = [];
  for (const b of bets) {
    let p = 1, ok = true;
    for (const mid of [...new Set(b.legs.map((l: any) => l.match_id))]) {
      const sm = sims.get(mid as number), m = byId.get(mid);
      if (!sm) { ok = false; break; }
      const hits = b.legs.filter((l: any) => l.match_id === mid).map((l: any) => { const leg = P.legFor({ market_key: l.market_key, label: l.sel_label, point: l.sel_point, player: l.sel_player }, m, sm.ix); return leg && M.legHits(sm.res, leg); });
      if (hits.some((h: any) => !h)) { ok = false; break; }
      p *= M.jointChance(hits);
    }
    if (ok) rows.push({ kind: b.kind, bet_id: b.id, player_id: b.player, label: b.label, chance: Math.round(p * 1000) / 1000, at: now });
  }
  if (rows.length) { const { error } = await db.from("bet_live_chance").upsert(rows, { onConflict: "kind,bet_id" }); if (error) throw error; }
  return rows.length;
}

// ---------- 5. Sim Bot: one same-game parlay per NBA game, at the model's same-game price (the same quote a player gets) ----------
// Its pick: the favourite covers the spread, and that team's player with the highest points line goes over. $2 a parlay.
async function simBot() {
  const { data: bot } = await db.rpc("sim_bot_id"); if (!bot) return null;
  const { data: ms } = await db.from("matches").select("id,home,away,commence_time").eq("sport_key", "basketball_nba").eq("status", "open")
    .gt("commence_time", new Date(Date.now() + 10 * 60e3).toISOString()).lt("commence_time", new Date(Date.now() + 6 * 3600e3).toISOString()).order("commence_time");
  if (!ms?.length) return null;
  const { data: mine } = await db.from("parlay_legs").select("match_id,parlays!inner(player_id)").eq("parlays.player_id", bot).in("match_id", ms.map((m: any) => m.id));
  const done = new Set((mine ?? []).map((l: any) => l.match_id));
  for (const m of ms) {
    if (done.has(m.id)) continue;
    const { data: mod } = await db.from("sim_models").select("model").eq("match_id", m.id).maybeSingle(); if (!mod) continue;
    const { data: outs } = await db.from("outcomes").select("id,market_key,label,point,player,price").eq("match_id", m.id).eq("active", true).is("result", null).in("market_key", ["spreads", "player_points"]);
    const fav = (outs ?? []).find((o: any) => o.market_key === "spreads" && Number(o.point) < 0); if (!fav) continue;
    const game = P.fromJSON(mod.model), ix = P.playerIndex(game), side = fav.label === m.home ? "home" : "away";
    const star = (outs ?? []).filter((o: any) => o.market_key === "player_points" && /^over$/i.test(o.label) && ix.get(P.pnorm(o.player))?.side === side)
      .sort((a: any, b: any) => Number(b.point) - Number(a.point))[0];
    if (!star) continue;
    const legs = [fav, star].map((o: any) => ({ id: o.id, price: Number(o.price), leg: P.legFor(o, m, ix) }));
    if (legs.some(l => !l.leg)) continue;
    const q = P.sgpPrice(M.simulate(game, 6000, { seed: 31 }), legs); if (!q) continue;
    const { data: row, error } = await db.from("sgp_quotes").insert({ player_id: bot, match_id: m.id, outcome_ids: legs.map(l => l.id), prices: legs.map(l => l.price), price: q.price,
      p_joint: q.joint, lift: q.lift, legs: legs.map((l, i) => ({ id: l.id, chance: q.each[i] })), expires_at: new Date(Date.now() + 120e3).toISOString() }).select("id").single();
    if (error) throw error;
    const { error: e2 } = await db.rpc("place_parlay", { p_player: bot, p_outcomes: legs.map(l => l.id), p_stake: 2, p_quotes: [row.id] });
    return e2 ? { match: m.id, skipped: e2.message } : { match: m.id, price: q.price };
  }
  return null;
}

Deno.serve(async (req) => {
  const body = await req.json().catch(() => ({}));
  const out: Record<string, unknown> = {}, errors: string[] = [];
  const run = async (k: string, f: () => Promise<unknown>) => { try { out[k] = await f(); } catch (e) { errors.push(`${k}: ${(e as Error)?.message ?? e}`); } };
  if (body.action === "ingest") await run("ingested", () => ingest(dayRange(String(body.from), String(body.to ?? body.from)), Number(body.cap ?? 30)));
  else if (body.action === "build") await run("build", () => build(Number(body.match_id)));
  else if (body.action === "bot") await run("bot", simBot);
  else {
    // edge functions get ~2 s of CPU per call: build one model, or else work through bet swings
    await run("live", liveChances); await run("ingested", ingestRecent); await run("model", buildNext);
    if (!out.model) await run("swings", () => swings(1));
    if (!out.model && !out.swings) await run("bot", simBot);
  }
  return Response.json({ ok: !errors.length, ...out, ...(errors.length ? { errors } : {}) }, { status: errors.length ? 500 : 200 });
});
