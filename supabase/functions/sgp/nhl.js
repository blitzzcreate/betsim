// BetSim NHL game simulator. Plays a game out shot by shot (with penalties, power plays, a pulled goalie late, overtime and the
// shootout), many times, to estimate how bets on the same game move together. Like the NBA model it never sets a single-bet
// price on its own: calibrate() first tunes each team's scoring and every player's share until each single leg matches the real
// market (moneyline, total, player lines), then the model only decides the joint outcomes.
// Plain ES module with no dependencies: the app (browser) and the Supabase edge functions (Deno) import the same file.
import { rng, qnorm } from './nba.js';

// League-wide constants, fitted to ESPN box scores and DraftKings closing lines (see sim/README.md)
export const NHL = {
  period: 1200, len: 3600, otLen: 300,      // seconds
  sog: 29.5,                                // shots on goal per team per 60 at full strength
  sh: 0.098,                                // league shooting % (goals per shot on goal, all strengths)
  sv: 0.900,                                // league save % (shrink target for goalies)
  pen: 3.2,                                 // minor penalties per team per game
  ppShots: 1.75, shShots: 0.32, ppFin: 1.25, // power play: shot rate and finish multipliers (and the short-handed team's shots)
  formSd: 0.02, paceSd: 0.02,               // a team's finish on the night; the game's shot pace (shared)
  roleSd: 0.15,                             // a player's involvement on the night
  script: 0.12,                             // a team ahead in the 3rd sits back: its shots x (1 - script*lead), the other's x (1 + ...)
  pull1: 180, pull2: 230,                   // seconds left when a team down 1 / down 2 pulls its goalie
  pullShots: 2.4, en: 0.0042,               // extra attacker shot multiplier; empty-net goals per second for the team ahead
  otShots: 2.0,                             // 3-on-3 overtime: shot rate multiplier
  ast: [0.06, 0.22, 0.72],                  // chance a goal has 0, 1 or 2 assists
  hook: 0.5, hookAt: 4,                     // starter pulled after this many goals against (before the last 10 min), with this chance
  shootoutEdge: 0.03,                       // shootout: the better team wins a bit more than half
};
export const STATS = ['g', 'a', 'sog', 'sv'];
const gauss = r => { let u = 0; while (!u) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); };

// skaters: [{ id, name, gp, toi, pptoi, g, a, sog }] per-game averages; goalie: { id, name, sa, sv, gp } (per-game shots against / saves)
export function teamModel(skaters, goalie, C = NHL) {
  const P = skaters.filter(p => p.toi > 0).map(p => {
    const gp = Math.max(p.gp || 1, 1);
    return { id: String(p.id), name: p.name, toi: p.toi, pp: p.pptoi || 0,
      sog: Math.max(p.sog, 0.1), fin: ((p.g * gp) + C.sh * 60) / ((p.sog * gp) + 60) / C.sh, a: (p.a * gp + 0.3 * 8) / (gp + 8) };
  });
  const ppTot = P.reduce((s, p) => s + p.pp, 0) || 1;
  for (const p of P) { p.ppw = p.sog * (0.35 + 3 * p.pp / ppTot); p.ppa = p.a * (0.35 + 3 * p.pp / ppTot); }
  const sog = P.reduce((s, p) => s + p.sog, 0);
  const g = goalie ? { id: String(goalie.id), name: goalie.name, sv: ((goalie.sv || 0) * (goalie.gp || 0) + C.sv * 800) / ((goalie.sa || 0) * (goalie.gp || 0) + 800) } : null;
  return { players: P, goalie: g, sog, k: 1, tilt: { g: {}, a: {}, sog: {}, sv: {} } };
}

// game: { league: 'nhl', home, away, pace, playoff }. opts.from: live state { sec, hs, as, box: { [id]: {g, a, sog, sv} } }
export function simulate(game, n = 10000, opts = {}) {
  const r = rng(opts.seed ?? 7), C = NHL, T = [game.home, game.away];
  const track = new Map(); let ti = 0;
  for (const t of T) { for (const p of t.players) if (!opts.track || opts.track.includes(p.id)) track.set(p.id, ti++); if (t.goalie && (!opts.track || opts.track.includes(t.goalie.id))) track.set(t.goalie.id, ti++); }
  const out = { n, hs: new Int16Array(n), as: new Int16Array(n), ot: new Uint8Array(n), stat: {}, index: track };
  for (const s of STATS) out.stat[s] = new Int16Array(n * ti);
  const sG = out.stat.g, sA = out.stat.a, sS = out.stat.sog, sV = out.stat.sv;
  const from = opts.from || null;
  const W = T.map(t => { const k = t.players.length; return { k, ev: new Float64Array(k), pp: new Float64Array(k), aev: new Float64Array(k), app: new Float64Array(k), fin: new Float64Array(k),
    sev: 0, spp: 0, tix: Int32Array.from(t.players.map(p => track.has(p.id) ? track.get(p.id) : -1)), gix: t.goalie && track.has(t.goalie.id) ? track.get(t.goalie.id) : -1 }; });
  const draw = (w, n, tot, skip = -1, skip2 = -1) => { let x = r() * tot, i = 0, last = -1; for (; i < n; i++) { if (i === skip || i === skip2) continue; last = i; x -= w[i]; if (x <= 0) return i; } return last; };
  // league-average team shot rate and the goalie factor of each side
  const base = C.sog / 3600;
  for (let g = 0; g < n; g++) {
    const pace = (game.pace || 1) * Math.exp(C.paceSd * gauss(r));
    const fin = [Math.exp(C.formSd * gauss(r)), Math.exp(C.formSd * gauss(r))];
    for (let s = 0; s < 2; s++) {
      const t = T[s], w = W[s]; let a = 0, b = 0;
      for (let i = 0; i < w.k; i++) {
        const p = t.players[i], role = Math.exp(C.roleSd * gauss(r) - C.roleSd * C.roleSd / 2), ts = t.tilt.sog[p.id] || 1, ta = t.tilt.a[p.id] || 1;
        w.ev[i] = p.sog * role * ts; w.pp[i] = p.ppw * role * ts; w.aev[i] = p.a * role * ta; w.app[i] = p.ppa * role * ta;
        w.fin[i] = p.fin * (t.tilt.g[p.id] || 1); a += w.ev[i]; b += w.pp[i];
      }
      // player tilts move shares only: the team's expected finish stays where calibrate() set it (via k)
      let f1 = 0, f0 = 0; for (let i = 0; i < w.k; i++) { f1 += w.ev[i] * w.fin[i]; f0 += w.ev[i] * t.players[i].fin; }
      const fn = f0 > 0 && f1 > 0 ? f0 / f1 : 1; for (let i = 0; i < w.k; i++) w.fin[i] *= fn;
      w.sev = a; w.spp = b; w.sa = w.aev.reduce((x, y) => x + y, 0); w.sap = w.app.reduce((x, y) => x + y, 0);
    }
    const row = g * ti;
    if (from?.box) for (const [id, b] of Object.entries(from.box)) { const j = track.get(String(id)); if (j == null) continue; for (const s of STATS) out.stat[s][row + j] = b[s] || 0; }
    let hs = from ? from.hs : 0, as = from ? from.as : 0, sec = from ? Math.max(0, from.sec) : 0, ot = 0;
    const ga = [0, 0], inNet = [true, true];  // goals against each starter; is the starter still in
    let pen = [0, 0];                           // seconds of power play left against each team (team s is short-handed while pen[s] > 0)
    const playoff = !!game.playoff;
    let end = C.len;
    const goal = (s, i, pp, en) => {
      const w = W[s];
      if (s === 0) hs++; else as++;
      if (w.tix[i] >= 0) sG[row + w.tix[i]]++;
      const u = r(), na = u < C.ast[0] ? 0 : u < C.ast[0] + C.ast[1] ? 1 : 2;
      const wa = pp ? w.app : w.aev, tot = pp ? w.sap : w.sa;
      let j1 = -1;
      if (na >= 1) { j1 = draw(wa, w.k, tot - wa[i], i); if (j1 >= 0 && w.tix[j1] >= 0) sA[row + w.tix[j1]]++; }
      if (na >= 2 && j1 >= 0) { const j2 = draw(wa, w.k, tot - wa[i] - wa[j1], i, j1); if (j2 >= 0 && w.tix[j2] >= 0) sA[row + w.tix[j2]]++; }
      if (!en) ga[1 - s]++;
    };
    for (;;) {
      // ---- regulation (or a playoff overtime period) ----
      while (sec < end) {
        const inOT = sec >= C.len, threeOnThree = inOT && !playoff;
        const lead = hs - as, left = end - sec;
        // who has pulled the goalie (regulation only)
        let pulled = -1;
        if (!inOT) { if (lead === -1 && left <= C.pull1 || lead === -2 && left <= C.pull2) pulled = 0; else if (lead === 1 && left <= C.pull1 || lead === 2 && left <= C.pull2) pulled = 1; }
        const rate = [0, 0], ppOf = [false, false];
        for (let s = 0; s < 2; s++) {
          const t = T[s], o = 1 - s;
          let x = base * pace * (t.sog / C.sog) * (T[o].sogA || 1);
          if (threeOnThree) x *= C.otShots;
          if (pen[o] > 0 && pen[s] <= 0) { x *= C.ppShots; ppOf[s] = true; } else if (pen[s] > 0 && pen[o] <= 0) x *= C.shShots;
          if (!inOT && sec >= 2 * C.period) { const l = s === 0 ? lead : -lead; if (l > 0) x *= Math.max(0.6, 1 - C.script * l); else if (l < 0) x *= 1 + C.script * Math.min(-l, 3); }
          if (pulled === s) x *= C.pullShots;
          rate[s] = x;
        }
        const enRate = pulled >= 0 ? C.en : 0, penRate = threeOnThree ? 0 : (C.pen / 3600) * (pen[0] > 0 || pen[1] > 0 ? 0.5 : 1);
        const tot = rate[0] + rate[1] + enRate + 2 * penRate;
        let dt = -Math.log(1 - r()) / tot;
        // the next change of state: a penalty running out, the end of the period, or the next pull time
        let cap = end - sec;
        for (let s = 0; s < 2; s++) if (pen[s] > 0) cap = Math.min(cap, pen[s]);
        if (!inOT && pulled < 0 && Math.abs(lead) >= 1 && Math.abs(lead) <= 2) { const at = (Math.abs(lead) === 1 ? C.pull1 : C.pull2); if (left > at) cap = Math.min(cap, left - at); }
        if (!inOT && sec < 2 * C.period) cap = Math.min(cap, 2 * C.period - sec);
        if (dt >= cap) { sec += cap; for (let s = 0; s < 2; s++) pen[s] = Math.max(0, pen[s] - cap); continue; }
        sec += dt; for (let s = 0; s < 2; s++) pen[s] = Math.max(0, pen[s] - dt);
        let u = r() * tot;
        if (u < enRate) { // empty-net goal for the team ahead
          const s = 1 - pulled, w = W[s], i = draw(w.ev, w.k, w.sev);
          if (w.tix[i] >= 0) sS[row + w.tix[i]]++;
          goal(s, i, false, true);
          if (inOT) break; continue;
        }
        u -= enRate;
        if (u < 2 * penRate) { const s = u < penRate ? 0 : 1; if (pen[s] <= 0) pen[s] = 120; continue; }
        u -= 2 * penRate;
        const s = u < rate[0] ? 0 : 1, o = 1 - s, w = W[s], pp = ppOf[s];
        const i = pp ? draw(w.pp, w.k, w.spp) : draw(w.ev, w.k, w.sev);
        if (w.tix[i] >= 0) sS[row + w.tix[i]]++;
        const gsv = (inNet[o] ? T[o].goalie?.sv : null) ?? (C.sv - 0.008);
        const p = Math.min(0.5, C.sh * w.fin[i] * T[s].k * fin[s] * ((1 - gsv) / (1 - C.sv)) * (pp ? C.ppFin : 1) / (T[o].sogA || 1));
        if (r() < p) {
          goal(s, i, pp, false);
          if (pen[o] > 0 && pp) pen[o] = 0; // a power-play goal ends the minor
          if (inNet[o] && ga[o] >= C.hookAt && sec < C.len - 600 && r() < C.hook) inNet[o] = false;
          if (inOT) break;
        } else if (inNet[o] && W[o].gix >= 0) sV[row + W[o].gix]++;
      }
      if (hs !== as) break;
      if (playoff) { if (ot >= 6) break; ot++; end = C.len + ot * C.period; pen = [0, 0]; continue; }
      if (ot === 0 && sec <= C.len + C.otLen && end === C.len) { ot = 1; end = C.len + C.otLen; pen = [0, 0]; continue; }
      // shootout: the winner gets one goal on the final score (player stats don't count it)
      ot = 2;
      const edge = Math.max(-0.1, Math.min(0.1, C.shootoutEdge * Math.log((T[0].k * T[0].sog) / (T[1].k * T[1].sog)) * 3));
      if (r() < 0.5 + edge) hs++; else as++;
      break;
    }
    out.hs[g] = hs; out.as[g] = as; out.ot[g] = ot;
  }
  return out;
}

// --- calibration: tune both teams' finish (and the game's pace) until the moneyline and total chances match the market,
// then nudge each player's share until his main line matches. market: { pHome (no-vig, OT included), total, pOver, props }
// props: [{ player, team: 'home'|'away', stat: 'g'|'a'|'sog'|'sv'|'pts', point, pOver }]
const logit = p => Math.log(p / (1 - p));
const GAIN = { sog: 0.55, g: 0.7, a: 0.7, pts: 0.7, sv: 0.09 }; // logit gap -> log tilt, per stat (saves move fast with shots faced)
export function calibrate(game, { pHome, total, pOver, props = [] }, opts = {}) {
  const n = opts.n || 2500, steps = opts.steps || 6;
  game.pace = game.pace || 1; game.home.k = game.home.k || 1; game.away.k = game.away.k || 1;
  for (let s = opts.from || 0; s < steps; s++) {
    if (opts.stop?.()) { opts.at = s; return game; } // (long tunings can pause between rounds, see game-sim)
    const res = simulate(game, n, { seed: 100 + s });
    let hw = 0, ov = 0, un = 0;
    for (let g = 0; g < n; g++) { const h = res.hs[g], a = res.as[g]; if (h > a) hw++; if (total != null) { if (h + a > total) ov++; else if (h + a < total) un++; } }
    const ph = Math.min(0.97, Math.max(0.03, hw / n));
    if (total != null && pOver != null) {
      const po = Math.min(0.97, Math.max(0.03, ov / Math.max(ov + un, 1)));
      const f = Math.exp(Math.max(-0.25, Math.min(0.25, (logit(pOver) - logit(po)) * 0.22)));
      game.pace *= Math.sqrt(f); game.home.k *= Math.sqrt(f); game.away.k *= Math.sqrt(f);
    }
    if (pHome != null) { const d = Math.max(-0.3, Math.min(0.3, (logit(pHome) - logit(ph)) * 0.7)); game.home.k *= Math.exp(d / 2); game.away.k *= Math.exp(-d / 2); }
    const ti = res.index.size;
    for (const pr of props) {
      const t = game[pr.team], j = res.index.get(String(pr.player)); if (j == null) continue;
      const parts = pr.stat === 'pts' ? ['g', 'a'] : [pr.stat];
      let o = 0, u = 0; for (let g = 0; g < n; g++) { let v = 0; for (const x of parts) v += res.stat[x][g * ti + j]; if (v > pr.point) o++; else if (v < pr.point) u++; }
      const p = Math.min(0.98, Math.max(0.02, o / Math.max(o + u, 1))), want = pr.pOver ?? 0.5;
      const gap = Math.max(-0.4, Math.min(0.4, (logit(want) - logit(p)) * (GAIN[pr.stat] || 0.5)));
      const id = String(pr.player);
      if (pr.stat === 'sog') t.tilt.sog[id] = (t.tilt.sog[id] || 1) * Math.exp(gap);
      else if (pr.stat === 'g') t.tilt.g[id] = (t.tilt.g[id] || 1) * Math.exp(gap);
      else if (pr.stat === 'a') t.tilt.a[id] = (t.tilt.a[id] || 1) * Math.exp(gap);
      else if (pr.stat === 'pts') { t.tilt.g[id] = (t.tilt.g[id] || 1) * Math.exp(gap / 2); t.tilt.a[id] = (t.tilt.a[id] || 1) * Math.exp(gap / 2); }
      else if (pr.stat === 'sv') { // more or fewer shots faced by this goalie's team (goals against unchanged): move his mean saves to where the line splits as priced
        let m1 = 0, m2 = 0; for (let g = 0; g < n; g++) { const v = res.stat.sv[g * ti + j]; m1 += v; m2 += v * v; }
        const mu = m1 / n, sd = Math.sqrt(Math.max(m2 / n - mu * mu, 1)), want2 = Math.min(0.97, Math.max(0.03, want));
        const goal = Math.max(5, pr.point + 0.5 + sd * qnorm(want2) - 0.5);
        t.sogA = (t.sogA || 1) * Math.pow(goal / Math.max(mu, 1), 0.85);
      }
    }
  }
  return game;
}
