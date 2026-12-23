// BetSim NBA game simulator. Plays a game out possession by possession, many times, to estimate how bets on the same game
// move together. It never sets a single-bet price on its own: calibrate() first tunes team strength, pace and each player's
// share of the action until every single leg matches the real market line, then the model only decides the joint outcomes.
// Plain ES module with no dependencies: the app (browser) and the Supabase edge functions (Deno) import the same file.

// League-wide constants, fitted to two seasons of ESPN box scores and DraftKings closing lines (see sim/README.md).
export const NBA = {
  quarter: 720, ot: 300,            // seconds
  poss: 102,                        // possessions per team per 48 minutes
  paceSd: 0.025,                    // game-to-game pace spread (shared by both teams)
  formSd: 0.03,                     // each team's shooting form on the night (multiplies make chances)
  script: 0.0075,                   // second-half easing per point of lead (leader's make chance x (1 - script*lead))
  blowout: 18, blowoutRest: 0.35,   // 4th quarter, lead >= 18 with <= 7 min left: starters' share x 0.35
  oreb: 0.255, ast: 0.62, and1: 0.035, blk: 0.085, stlOfTov: 0.52, ftTrip: 2.0,
  minSd: 0.16,                      // a player's minutes on the night (foul trouble, rotation)
  exitP: 0.03, exitMin: 0.4,        // now and then a player leaves early (injury, ejection): plays ~40% of his minutes
  roleSd: 0.12,                     // a player's involvement on the night, shared by his points, rebounds and assists
  starterSd: 0.06,                  // how much a team leans on its starters on the night (shared by all its starters)
  fg2: 0.535, fg3: 0.36, ft: 0.78,  // league make rates, used to steady small samples
  len: 2880, mins: 48,              // game length (seconds) and minutes per player slot
};
// Men's college basketball (D1): two 20-minute halves; constants fitted the same way (see sim/README.md)
export const NCAAB = { ...NBA, quarter: 1200, len: 2400, mins: 40, poss: 68, paceSd: 0.06, formSd: 0.05 };
export const LEAGUES = { nba: NBA, ncaab: NCAAB };
export const leagueOf = game => LEAGUES[game?.league] || NBA;

// --- random numbers: seeded, so the same inputs always give the same price ---
export function rng(seed = 1) {
  let s = (seed >>> 0) || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
const gauss = r => { let u = 0; while (!u) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); };

export const STATS = ['pts', 'reb', 'ast', 'tpm', 'stl', 'blk', 'tov'];

// players: [{ id, name, min, fga, tpa, fta, fgm, tpm, ftm, oreb, dreb, ast, stl, blk, tov, starter, gp }] season (or recent) per-game averages.
// Players ruled out are left out by the caller. Returns a team model with per-minute rates.
export function teamModel(players, C = NBA) {
  const P = players.filter(p => p.min > 0).map(p => {
    const m = Math.max(p.min, 1), shrink = (made, att, lg, k) => (made + lg * k) / (att + k);
    const fg2a = Math.max(p.fga - p.tpa, 0), fg2m = Math.max(p.fgm - p.tpm, 0);
    return { id: String(p.id), name: p.name, starter: !!p.starter, min: p.min,
      use: (p.fga + 0.44 * p.fta + p.tov) / m, tp: p.fga > 0 ? p.tpa / p.fga : 0, ftr: (0.44 * p.fta) / Math.max(p.fga + 0.44 * p.fta + p.tov, 0.1),
      tovr: p.tov / Math.max(p.fga + 0.44 * p.fta + p.tov, 0.1),
      fg2: shrink(fg2m * (p.gp || 10), fg2a * (p.gp || 10), C.fg2, 40), fg3: shrink(p.tpm * (p.gp || 10), p.tpa * (p.gp || 10), C.fg3, 60),
      ft: shrink(p.ftm * (p.gp || 10), p.fta * (p.gp || 10), C.ft, 30),
      oreb: p.oreb / m, dreb: p.dreb / m, ast: p.ast / m, stl: p.stl / m, blk: p.blk / m };
  });
  // minutes add up to 5 players x the game's minutes per team
  const tot = P.reduce((a, p) => a + p.min, 0) || 1;
  for (const p of P) p.min = p.min * 5 * C.mins / tot;
  return { players: P, k: 1, tilt: { pts: {}, reb: {}, ast: {}, tpm: {} } };
}

// game: { home: teamModel, away: teamModel, pace: 1 }  (k = make-chance multiplier per team, set by calibrate)
// opts.track: player ids whose stats are kept (default: all). opts.from: live state { sec, hs, as, box: { [id]: {pts, reb, ...} } }
export function simulate(game, n = 10000, opts = {}) {
  const r = rng(opts.seed ?? 7), C = leagueOf(game), T = [game.home, game.away], LEN = C.len;
  const track = new Map(); let ti = 0;
  for (const t of T) for (const p of t.players) if (!opts.track || opts.track.includes(p.id)) track.set(p.id, ti++);
  const out = { n, hs: new Int16Array(n), as: new Int16Array(n), ot: new Uint8Array(n), stat: {} };
  for (const s of STATS) out.stat[s] = new Int16Array(n * ti);
  out.index = track;
  const from = opts.from || null, start = from ? Math.max(0, from.sec) : 0;
  // per-team working arrays
  // per team: weights for normal play [0] and for late-blowout play with the starters sitting [1], with their sums
  const W = T.map(t => { const k = t.players.length, f = () => [new Float64Array(k), new Float64Array(k)];
    return { k, use: f(), reb: f(), ast: f(), dreb: new Float64Array(k), stl: new Float64Array(k), blk: new Float64Array(k), tp: new Float64Array(k),
      su: [0, 0], sr: [0, 0], sa: [0, 0], sd: 0, ss: 0, sb: 0, tix: Int32Array.from(t.players.map(p => track.has(p.id) ? track.get(p.id) : -1)) }; });
  const sPts = out.stat.pts, sReb = out.stat.reb, sAst = out.stat.ast, sTpm = out.stat.tpm, sStl = out.stat.stl, sBlk = out.stat.blk, sTov = out.stat.tov;
  const draw = (r, w, n, tot) => { let x = r() * tot, i = 0; for (; i < n - 1; i++) { x -= w[i]; if (x <= 0) break; } return i; };
  for (let g = 0; g < n; g++) {
    const pace = (game.pace || 1) * (1 + C.paceSd * gauss(r));
    const form = [1 + C.formSd * gauss(r), 1 + C.formSd * gauss(r)];
    for (let s = 0; s < 2; s++) {
      const t = T[s], w = W[s], lean = Math.exp(C.starterSd * gauss(r));
      for (let i = 0; i < w.k; i++) {
        const p = t.players[i], role = Math.exp(C.roleSd * gauss(r) - C.roleSd * C.roleSd / 2);
        const mm = Math.max(0, p.min * (p.starter ? lean : 1) * Math.exp(C.minSd * gauss(r) - C.minSd * C.minSd / 2) * (r() < C.exitP ? C.exitMin : 1)) / C.mins * role;
        const sit = p.starter ? C.blowoutRest : 1, tr = t.tilt.reb[p.id] || 1;
        w.use[0][i] = p.use * mm * (t.tilt.pts[p.id] || 1); w.use[1][i] = w.use[0][i] * sit;
        w.reb[0][i] = p.oreb * mm * tr; w.reb[1][i] = w.reb[0][i] * sit; w.dreb[i] = p.dreb * mm * tr;
        w.ast[0][i] = p.ast * mm * (t.tilt.ast[p.id] || 1); w.ast[1][i] = w.ast[0][i] * sit; w.stl[i] = p.stl * mm; w.blk[i] = p.blk * mm;
        w.tp[i] = Math.min(0.95, p.tp * (t.tilt.tpm[p.id] || 1));
      }
      for (let v = 0; v < 2; v++) { let a = 0, b = 0, c = 0; for (let i = 0; i < w.k; i++) { a += w.use[v][i]; b += w.reb[v][i]; c += w.ast[v][i]; } w.su[v] = a; w.sr[v] = b; w.sa[v] = c; }
      let a = 0, b = 0, c = 0; for (let i = 0; i < w.k; i++) { a += w.dreb[i]; b += w.stl[i]; c += w.blk[i]; } w.sd = a; w.ss = b; w.sb = c;
    }
    let hs = from ? from.hs : 0, as = from ? from.as : 0;
    const base = g * ti;
    if (from?.box) for (const [id, b] of Object.entries(from.box)) { const j = track.get(String(id)); if (j == null) continue; for (let si = 0; si < STATS.length; si++) out.stat[STATS[si]][base + j] = b[STATS[si]] || 0; }
    const perSec = (C.poss * 2 * pace) / LEN;           // possessions (both teams) per second
    let sec = start, end = LEN, off = r() < 0.5 ? 0 : 1, ot = 0;
    for (;;) {
      while (sec < end) {
        const t = T[off], w = W[off], d = T[1 - off], dw = W[1 - off];
        const lead = off === 0 ? hs - as : as - hs, left = end - sec;
        // game script: the team ahead eases off in the second half; in a late blowout the starters sit
        let k = t.k * form[off];
        if (sec >= LEN / 2 && lead > 0) k *= 1 - C.script * Math.min(lead, 30);
        const v = ot === 0 && sec >= LEN * 0.75 && left <= 420 && Math.abs(hs - as) >= C.blowout ? 1 : 0;
        const wu = w.use[v], wr = w.reb[v], wa = w.ast[v];
        let alive = true, pts = 0, guard = 0;
        while (alive && guard++ < 6) {
          const i = draw(r, wu, w.k, w.su[v]);
          const p = t.players[i], ix = w.tix[i] >= 0 ? base + w.tix[i] : -1, u = r();
          if (u < p.tovr) { // turnover
            if (ix >= 0) sTov[ix]++;
            if (r() < C.stlOfTov) { const j = draw(r, dw.stl, dw.k, dw.ss); if (dw.tix[j] >= 0) sStl[base + dw.tix[j]]++; }
            alive = false; break;
          }
          if (u < p.tovr + p.ftr) { // free throws
            let m = 0; for (let f = 0; f < C.ftTrip; f++) if (r() < p.ft) m++;
            pts += m; if (ix >= 0) sPts[ix] += m;
            alive = false; break;
          }
          const three = r() < w.tp[i], pm = Math.min(0.92, (three ? p.fg3 : p.fg2) * k);
          if (r() < pm) {
            const made = three ? 3 : 2; pts += made;
            if (ix >= 0) { sPts[ix] += made; if (three) sTpm[ix]++; }
            if (!three && r() < C.and1 / pm) { if (r() < p.ft) { pts++; if (ix >= 0) sPts[ix]++; } }
            if (r() < C.ast) { // assisted: anyone but the shooter
              let y = r() * (w.sa[v] - wa[i]), j = 0; for (; j < w.k; j++) { if (j === i) continue; y -= wa[j]; if (y <= 0) break; }
              if (j < w.k && w.tix[j] >= 0) sAst[base + w.tix[j]]++;
            }
            alive = false; break;
          }
          // miss: maybe blocked, then the rebound
          if (r() < C.blk) { const j = draw(r, dw.blk, dw.k, dw.sb); if (dw.tix[j] >= 0) sBlk[base + dw.tix[j]]++; }
          if (r() < C.oreb) { const j = draw(r, wr, w.k, w.sr[v]); if (w.tix[j] >= 0) sReb[base + w.tix[j]]++; }
          else { const j = draw(r, dw.dreb, dw.k, dw.sd); if (dw.tix[j] >= 0) sReb[base + dw.tix[j]]++; alive = false; }
        }
        if (off === 0) hs += pts; else as += pts;
        off = 1 - off; sec += (1 / perSec) * (0.85 + 0.3 * r());
      }
      if (hs !== as || ot >= 4) break;
      ot++; end += C.ot;
    }
    out.hs[g] = hs; out.as[g] = as; out.ot[g] = ot;
  }
  return out;
}

// --- reading results ---
// A leg: { kind: 'h2h'|'spread'|'total'|'team_total'|'prop', side: 'home'|'away'|'over'|'under', point, player, stat, ['pra' etc via stats array] }
export function legHits(res, leg) {
  const n = res.n, hit = new Uint8Array(n), ti = res.index.size;
  if (leg.kind === 'dd') { // double-double (need 2) or triple-double (need 3) from points, rebounds, assists
    const j = res.index.get(String(leg.player)); if (j == null) return null;
    for (let g = 0; g < n; g++) { let c = 0; for (const s of ['pts', 'reb', 'ast']) if (res.stat[s][g * ti + j] >= 10) c++; hit[g] = c >= leg.need ? 1 : 0; }
    return hit;
  }
  if (leg.kind === 'prop') {
    const j = res.index.get(String(leg.player)); if (j == null) return null;
    const parts = leg.stats || [leg.stat];
    for (let g = 0; g < n; g++) {
      let v = 0; for (const s of parts) v += res.stat[s][g * ti + j];
      hit[g] = leg.side === 'under' ? (v < leg.point ? 1 : v === leg.point ? 2 : 0) : (v > leg.point ? 1 : v === leg.point ? 2 : 0);
    }
    return hit;
  }
  for (let g = 0; g < n; g++) {
    const h = res.hs[g], a = res.as[g];
    if (leg.kind === 'h2h') hit[g] = (leg.side === 'home' ? h > a : a > h) ? 1 : 0;
    else if (leg.kind === 'spread') { const m = (leg.side === 'home' ? h - a : a - h) + leg.point; hit[g] = m > 0 ? 1 : m === 0 ? 2 : 0; }
    else if (leg.kind === 'total') { const t = h + a; hit[g] = leg.side === 'over' ? (t > leg.point ? 1 : t === leg.point ? 2 : 0) : (t < leg.point ? 1 : t === leg.point ? 2 : 0); }
    else if (leg.kind === 'team_total') { const t = leg.team === 'home' ? h : a; hit[g] = leg.side === 'over' ? (t > leg.point ? 1 : t === leg.point ? 2 : 0) : (t < leg.point ? 1 : t === leg.point ? 2 : 0); }
  }
  return hit;
}
// chance a leg wins, with pushes taken out (a push refunds the leg)
export function chance(hits) { let w = 0, l = 0; for (const h of hits) { if (h === 1) w++; else if (h === 0) l++; } return w / Math.max(w + l, 1); }
// chance every leg wins; a pushed leg drops out of the parlay (counts as neither win nor loss)
export function jointChance(hitsList) {
  const n = hitsList[0].length; let all = 0, dead = 0;
  for (let g = 0; g < n; g++) { let ok = true, any = false; for (const h of hitsList) { if (h[g] === 0) { ok = false; break; } if (h[g] === 1) any = true; } if (ok && any) all++; else if (!ok) dead++; }
  return all / Math.max(all + dead, 1);
}

// The chance many picks all win. A long same-game parlay may not come in once in a few thousand games, so counting says little:
// past 6 picks, or when it came in under 30 times, the chance is built up pick by pick instead, from the most likely down. Each
// pick's chance given the ones before it is counted in the games they won, leaning on how it goes with each of them on its own
// when few such games are left. Returns { joint, n: times it came in, never: they rule each other out }.
export function jointEst(hits, each, exact) {
  const N = hits[0].length, k = hits.length, seen = exact * N, ind = each.reduce((a, b) => a * b, 1);
  if (seen < 4 && ind * N >= 40) return { joint: exact, n: seen, never: true };
  if (k <= 6 && seen >= 30) return { joint: exact, n: seen };
  const ord = each.map((c, i) => i).sort((a, b) => each[b] - each[a]), alive = new Uint8Array(N).fill(1), M = 30;
  const lg = p => Math.log((p + 1e-6) / (1 - p + 1e-6)); let joint = 1;
  ord.forEach((i, q) => {
    const h = hits[i]; let na = 0, w = 0, x = 0;
    for (let g = 0; g < N; g++) if (alive[g] && h[g] !== 2) { na++; if (h[g] === 1) w++; }
    for (let z = 0; z < q; z++) { const o = hits[ord[z]]; let a = 0, b = 0; for (let g = 0; g < N; g++) if (o[g] === 1 && h[g] !== 2) { b++; if (h[g] === 1) a++; } x += lg(Math.min(1, (a + each[i]) / (b + 1))) - lg(each[i]); }
    const lean = 1 / (1 + Math.exp(-(lg(each[i]) + 0.6 * x))); joint *= (w + M * lean) / (na + M);
    for (let g = 0; g < N; g++) if (h[g] === 0) alive[g] = 0;
  });
  return { joint: Math.min(joint, ...each), n: seen };
}
// the same, taken a little higher for a price when it rests on few games
export const safeJoint = e => e.joint * (1 + Math.max(0, 1 / Math.sqrt(e.n + 10) - 0.1));
export const NEVER = 'These picks can hardly ever win together, so there’s no price for them';

// inverse normal CDF (Acklam's approximation, good to ~1e-9)
export function qnorm(p) {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239],
    b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572],
    c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783],
    d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416], lo = 0.02425;
  if (p < lo) { const q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  if (p > 1 - lo) return -qnorm(1 - p);
  const q = p - 0.5, r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

// --- calibration: make every single leg match the market ---
const median = a => { const b = Float64Array.from(a).sort(); return b[b.length >> 1]; };
// spread: home spread (e.g. -5.5); total: game total. props: [{ player, team: 'home'|'away', stat: 'pts'|'reb'|'ast'|'tpm', point, pOver }]
export function calibrate(game, { spread, total, pCover = null, pOver = null, props = [] }, opts = {}) {
  const n = opts.n || 2500, steps = opts.steps || 6;
  game.pace = game.pace || 1; game.home.k = game.home.k || 1; game.away.k = game.away.k || 1;
  for (let s = opts.from || 0; s < steps; s++) {
    if (opts.stop?.()) { opts.at = s; return game; } // (long tunings can pause between rounds, see game-sim)
    const res = simulate(game, n, { seed: 100 + s });
    let mt = 0, mm = 0; for (let g = 0; g < n; g++) { mt += res.hs[g] + res.as[g]; mm += res.hs[g] - res.as[g]; }
    mt /= n; mm /= n;
    // first steps match the average margin and total to the lines; the last ones (when the prices are known) match the chance
    // of covering and of going over to the market's no-vig chances, which also handles the skew of the scoring spread
    const late = s >= Math.min(3, steps - 2);
    let wantT = total, wantM = spread != null ? -spread : null;
    if (late && (pOver != null || pCover != null)) {
      let ov = 0, un = 0, cv = 0, ls = 0, st2 = 0, sm2 = 0;
      for (let g = 0; g < n; g++) { const h = res.hs[g], a = res.as[g], t = h + a, m = h - a + (spread ?? 0); st2 += (t - mt) ** 2; sm2 += (h - a - mm) ** 2;
        if (total) { if (t > total) ov++; else if (t < total) un++; } if (m > 0) cv++; else if (m < 0) ls++; }
      const cl = x => Math.min(0.97, Math.max(0.03, x));
      if (total && pOver != null) wantT = mt + (qnorm(cl(pOver)) - qnorm(cl(ov / Math.max(ov + un, 1)))) * Math.sqrt(st2 / n);
      if (spread != null && pCover != null) wantM = mm + (qnorm(cl(pCover)) - qnorm(cl(cv / Math.max(cv + ls, 1)))) * Math.sqrt(sm2 / n);
    }
    if (total) { const want = wantT, f = Math.pow(want / mt, 0.5); game.pace *= f; game.home.k *= Math.pow(want / mt, 0.5); game.away.k *= Math.pow(want / mt, 0.5); }
    if (spread != null) { const want = wantM, d = (want - mm) / 2; const th = (mt / 2 + d) / (mt / 2), ta = (mt / 2 - d) / (mt / 2); game.home.k *= Math.pow(th, 0.9); game.away.k *= Math.pow(ta, 0.9); }
    // player props: nudge each player's share until P(over) matches the market (no-vig) chance
    const ti = res.index.size;
    for (const pr of props) {
      const t = game[pr.team], j = res.index.get(String(pr.player)); if (j == null || !t.tilt[pr.stat]) continue;
      let ov = 0, un = 0; for (let g = 0; g < n; g++) { const v = res.stat[pr.stat][g * ti + j]; if (v > pr.point) ov++; else if (v < pr.point) un++; }
      const p = ov / Math.max(ov + un, 1), want = pr.pOver ?? 0.5;
      const gap = Math.max(-0.35, Math.min(0.35, (want - p) * 1.6));
      t.tilt[pr.stat][String(pr.player)] = (t.tilt[pr.stat][String(pr.player)] || 1) * Math.exp(gap);
    }
  }
  return game;
}

// no-vig chance from two decimal prices (over, under)
export const noVig = (a, b) => (1 / a) / (1 / a + 1 / b);
