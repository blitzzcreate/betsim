// BetSim football simulator (NFL and college football). Plays a game out snap by snap: run or pass by situation, targets and
// carries by each player's share, sacks, interceptions, fumbles, fourth-down choices, field goals by distance, the clock and
// overtime, many times, to estimate how bets on the same game move together. Like the other models it never sets a single-bet
// price on its own: calibrate() first tunes each offense and every player's share until each single leg matches the real
// market (spread, total, player lines), then the model only decides the joint outcomes.
// Plain ES module with no dependencies: the app (browser) and the Supabase edge functions (Deno) import the same file.
import { rng, qnorm } from './nba.js';

// League constants, fitted to ESPN play-by-play and box scores with DraftKings closing lines (see sim/README.md)
export const NFL = {
  half: 1800, len: 3600, otLen: 600, college: false,
  playSec: 27, hurrySec: 14, incSec: 6, kneel: 120,   // clock per play (incl. the time between snaps), hurry-up and incomplete passes
  start: 70,                                          // yards to the end zone after a kickoff (touchback at the 30/35)
  punt: 42, fgRange: 38,                              // net punt; longest field goal tried = fgRange + 17 yards
  fg: [0.99, 0.97, 0.9, 0.78, 0.6],                   // make chance from <30, 30s, 40s, 50s, 55+ (scaled by the kicker)
  pat: 0.95, fum: 0.009, sackYds: 7, intRet: 10,
  passRate: 0.58, cmp: 0.65, ypc: 4.3, ypr: 10.8, sack: 0.065, int: 0.023,
  yacShape: 1.6, runShape: 1.15,                      // gamma shapes for pass and run yards (heavier tails for runs)
  formSd: 0, paceSd: 0, roleSd: 0.18,
  script: 0.01,                                       // pass rate shift per point of lead/deficit in the 2nd half
  // the night's passing: each offense's own and one both share (defenses, conditions), on yards per catch between the 20s, so a
  // big passing day moves the ball (and wins games) without every yard turning into points. finSd: each offense's red-zone
  // finishing that night (yards inside the 20), so drives that move the same distance don't all end in the same points
  passSd: 0.075, gamePassSd: 0.07, finSd: 0.4, pfRz: 0, pfCmp: 0,
  prSd: 0, gamePrSd: 0, pick6: 0, fumTD: 0, retTD: 0,
  runSd: 0.15, gameRunSd: 0,                          // the night's running: each offense's own (and a shared part, off), on yards per carry between the 20s       // off: pass-rate noise; interception/fumble return and kick/punt return scores
};
// college: its own settings, fitted on 435 FBS games of the 2026 season (sim/README.md): running nights (runSd), less passing noise,
// and team form for the night (formSd), as college margins spread wider than the NFL's
export const NCAAF = { ...NFL, script: 0.015, passSd: 0.08, gamePassSd: 0.08, finSd: 0, runSd: 0.2, formSd: 0.04, college: true, playSec: 23, start: 70, passRate: 0.52, ypc: 4.8, ypr: 12.2, cmp: 0.62, fgRange: 33, fg: [0.97, 0.9, 0.78, 0.62, 0.45], pat: 0.97 };
export const LEAGUES = { nfl: NFL, ncaaf: NCAAF };
export const STATS = ['pyd', 'ptd', 'pint', 'patt', 'pcmp', 'ryd', 'rtd', 'ratt', 'rec', 'reyd', 'retd', 'tgt', 'td'];
const gauss = r => { let u = 0; while (!u) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); };
// gamma(k, 1) (Marsaglia-Tsang; k >= 1 here)
function gam(r, k) { const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d); for (;;) { let x, v; do { x = gauss(r); v = 1 + c * x; } while (v <= 0); v = v * v * v; const u = r(); if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v; } }

// players: per-game averages { id, name, pos, gp, patt, pcmp, pyd, ptd, pint, sk, ratt, ryd, rtd, tgt, rec, reyd, retd, fga, fgm }
export function teamModel(players, C = NFL) {
  const P = players.map(p => ({ id: String(p.id), name: p.name, pos: p.pos || '', gp: p.gp || 1, ...Object.fromEntries(['patt', 'pcmp', 'pyd', 'ptd', 'pint', 'sk', 'ratt', 'ryd', 'rtd', 'tgt', 'rec', 'reyd', 'retd', 'fga', 'fgm'].map(k => [k, Number(p[k]) || 0])) }));
  // college box scores have no targets: estimate them from catches
  for (const p of P) if (!p.tgt && p.rec) p.tgt = p.rec / C.cmp;
  const qb = P.filter(p => p.patt > 0).sort((a, b) => b.patt - a.patt)[0] || null;
  const sum = k => P.reduce((s, p) => s + p[k], 0);
  const att = qb ? qb.patt : C.passRate * 34, runs = Math.max(sum('ratt'), 18), tg = Math.max(sum('tgt'), 1);
  const g = qb ? qb.gp : 1, sh = (made, n, lg, k) => (made * g + lg * k) / (n * g + k);
  const team = {
    qb: qb ? qb.id : null, passRate: (att + (qb?.sk || 2.2)) / (att + (qb?.sk || 2.2) + runs), plays: att + (qb?.sk || 2.2) + runs,
    cmp: qb ? sh(qb.pcmp, qb.patt, C.cmp, 120) : C.cmp, int: qb ? sh(qb.pint, qb.patt, C.int, 300) : C.int, sack: qb ? sh(qb.sk || 0, qb.patt + (qb.sk || 0), C.sack, 200) : C.sack,
  };
  const ypcLg = C.ypc, yprLg = C.ypr;
  const R = P.filter(p => p.ratt > 0).map(p => ({ id: p.id, w: p.ratt / runs, ypc: (p.ryd * p.gp + ypcLg * 40) / (p.ratt * p.gp + 40), tdw: (p.rtd + 0.03) }));
  const T = P.filter(p => p.tgt > 0).map(p => ({ id: p.id, w: p.tgt / tg, cr: (p.rec * p.gp + C.cmp * 30) / (p.tgt * p.gp + 30), ypr: (p.reyd * p.gp + yprLg * 25) / (p.rec * p.gp + 25), tdw: (p.retd + 0.03) }));
  const K = P.filter(p => p.fga > 0).sort((a, b) => b.fga - a.fga)[0];
  return { players: P.filter(p => p.patt > 0 || p.ratt > 0 || p.tgt > 0).map(p => ({ id: p.id, name: p.name, pos: p.pos })), team, R, T,
    kick: K ? Math.min(1.08, Math.max(0.9, (K.fgm * K.gp + 0.85 * 15) / (K.fga * K.gp + 15) / 0.85)) : 1, k: 1, run: 1, tilt: { pr: 1, carry: {}, tgt: {}, cr: {}, ypr: {}, ypc: {} } };
}

// game: { league: 'nfl'|'ncaaf', home, away, pace, playoff }. opts.from: live state { sec, hs, as, box: { [id]: {...STATS} }, poss?: 'home'|'away', ytg?, down?, dist? }
export function simulate(game, n = 10000, opts = {}) {
  const r = rng(opts.seed ?? 7), C = LEAGUES[game.league] || NFL, T = [game.home, game.away];
  const track = new Map(); let ti = 0;
  for (const t of T) for (const p of t.players) if (!opts.track || opts.track.includes(p.id)) track.set(p.id, ti++);
  const out = { n, hs: new Int16Array(n), as: new Int16Array(n), ot: new Uint8Array(n), stat: {}, index: track };
  for (const s of STATS) out.stat[s] = new Int16Array(n * ti);
  const S = out.stat, from = opts.from || null;
  // per team working arrays (weights with the night's noise)
  const W = T.map(t => ({ rw: new Float64Array(t.R.length), tw: new Float64Array(t.T.length), rtd: new Float64Array(t.R.length), ttd: new Float64Array(t.T.length),
    rix: Int32Array.from(t.R.map(p => track.has(p.id) ? track.get(p.id) : -1)), tix: Int32Array.from(t.T.map(p => track.has(p.id) ? track.get(p.id) : -1)),
    qix: t.team.qb && track.has(t.team.qb) ? track.get(t.team.qb) : -1, sr: 0, st: 0, srt: 0, stt: 0 }));
  const pick = (w, tot) => { let x = r() * tot, i = 0; for (; i < w.length - 1; i++) { x -= w[i]; if (x <= 0) break; } return i; };
  for (let g = 0; g < n; g++) {
    const pace = (game.pace || 1) * Math.exp(C.paceSd * gauss(r)), form = [Math.exp(C.formSd * gauss(r)), Math.exp(C.formSd * gauss(r))];
    const gp = C.gamePassSd * gauss(r), pf = [Math.exp(gp + C.passSd * gauss(r)), Math.exp(gp + C.passSd * gauss(r))], fin = [Math.exp(C.finSd * gauss(r)), Math.exp(C.finSd * gauss(r))], gpr = C.gamePrSd * gauss(r), prm = [Math.exp(gpr + C.prSd * gauss(r)), Math.exp(gpr + C.prSd * gauss(r))]; const grn = C.gameRunSd ? C.gameRunSd * gauss(r) : 0, rf = C.runSd || C.gameRunSd ? [Math.exp(grn + C.runSd * gauss(r)), Math.exp(grn + C.runSd * gauss(r))] : [1, 1];
    for (let s = 0; s < 2; s++) {
      const t = T[s], w = W[s]; let a = 0, b = 0, c = 0, d = 0;
      for (let i = 0; i < t.R.length; i++) { const p = t.R[i]; w.rw[i] = p.w * (t.tilt.carry[p.id] || 1) * Math.exp(C.roleSd * gauss(r)); w.rtd[i] = w.rw[i] * 0.6 + p.tdw * 0.4; a += w.rw[i]; c += w.rtd[i]; }
      for (let i = 0; i < t.T.length; i++) { const p = t.T[i]; w.tw[i] = p.w * (t.tilt.tgt[p.id] || 1) * Math.exp(C.roleSd * gauss(r)); w.ttd[i] = w.tw[i] * 0.6 + p.tdw * 0.4 * (t.tilt.tgt[p.id] || 1); b += w.tw[i]; d += w.ttd[i]; }
      w.sr = a; w.st = b; w.srt = c; w.stt = d;
    }
    const row = g * ti;
    if (from?.box) for (const [id, bx] of Object.entries(from.box)) { const j = track.get(String(id)); if (j == null) continue; for (const k of STATS) S[k][row + j] = bx[k] || 0; }
    const sc = [from ? from.hs : 0, from ? from.as : 0];
    let sec = from ? Math.max(0, from.sec) : 0, ot = 0;
    // who has the ball: live state, else a coin flip; the other team gets the ball to start the 2nd half
    const firstRecv = r() < 0.5 ? 0 : 1;
    let off = from?.poss === 'home' ? 0 : from?.poss === 'away' ? 1 : firstRecv, ytg = from?.ytg ?? C.start, down = from?.down ?? 1, dist = from?.dist ?? 10;
    let half2 = sec >= C.half, end = sec >= C.len ? C.len + C.otLen : sec >= C.half ? C.len : C.half;
    let otPoss = [0, 0];
    const score = (s, pts) => { sc[s] += pts; };
    const kickoff = to => { off = to; ytg = Math.max(55, Math.min(80, C.start + Math.round(gauss(r) * 4))); down = 1; dist = 10;
      // a kick returned all the way: the receiving team scores and kicks off back (once)
      if (C.retTD && r() < C.retTD) { score(to, 6 + (r() < C.pat ? 1 : 0)); off = 1 - to; ytg = Math.max(55, Math.min(80, C.start + Math.round(gauss(r) * 4))); } };
    const add = (k, j, v = 1) => { if (j >= 0) S[k][row + j] += v; };
    for (let guard = 0; guard < 400; guard++) {
      if (sec >= end) {
        if (end === C.half) { end = C.len; half2 = true; kickoff(1 - firstRecv); sec = C.half; continue; }
        if (end === C.len && sc[0] === sc[1] && ot === 0) { ot = 1; end = C.len + C.otLen; otPoss = [0, 0]; kickoff(r() < 0.5 ? 0 : 1); continue; }
        if (game.playoff && ot >= 1 && sc[0] === sc[1] && ot < 4) { ot++; end += 900; continue; }
        break;
      }
      const t = T[off], w = W[off], tm = t.team, o = 1 - off, lead = sc[off] - sc[o], left = end - sec;
      // kneel out the clock when ahead late
      if (!ot && half2 && lead > 0 && left <= C.kneel && r() < 0.9) { sec = end; continue; }
      const k = t.k * form[off] * ((T[o].defK) || 1);
      // fourth down
      if (down === 4) {
        const fgDist = ytg + 17, trailingLate = half2 && left < 300 && lead < 0, need = -lead;
        const goForIt = (dist <= 1 && ytg <= 60 && r() < 0.55) || (dist <= 3 && ytg <= 45 && r() < 0.25) || (trailingLate && (need > 3 || fgDist > C.fgRange + 17));
        if (!goForIt && fgDist <= C.fgRange + 17 && !(trailingLate && need > 3)) {
          const band = fgDist < 30 ? 0 : fgDist < 40 ? 1 : fgDist < 50 ? 2 : fgDist < 55 ? 3 : 4;
          sec += 5;
          if (r() < Math.min(0.995, C.fg[band] * t.kick)) { score(off, 3); if (ot) otPoss[off]++; kickoff(o); }
          else { if (ot) otPoss[off]++; off = o; ytg = Math.max(20, 100 - (ytg + 7)); down = 1; dist = 10; }
          if (ot && (otPoss[0] && otPoss[1] && sc[0] !== sc[1] || (game.playoff && otPoss[0] + otPoss[1] > 2 && sc[0] !== sc[1]))) break;
          continue;
        }
        if (!goForIt) { // punt
          sec += 7; if (ot) otPoss[off]++;
          const net = C.punt + Math.round(gauss(r) * 7); let land = ytg - net; if (land < 10) land = 20; // touchback
          off = o; ytg = 100 - land; down = 1; dist = 10;
          if (C.retTD && r() < C.retTD) { score(off, 6 + (r() < C.pat ? 1 : 0)); kickoff(1 - off); } // punt returned for a score
          if (ot && otPoss[0] && otPoss[1] && sc[0] !== sc[1]) break;
          continue;
        }
      }
      // run or pass
      // situations move the pass rate relative to the team's own (a run-first option offense still mostly runs on 3rd and long)
      const base = Math.min(0.9, tm.passRate * (t.tilt.pr || 1) * prm[off]), rel = base / C.passRate;
      let pr = base;
      if (down === 3 && dist >= 7) pr = base + (1 - base) * 0.72; else if (down === 3 && dist <= 2) pr *= 0.65; else if (down >= 2 && dist >= 10) pr = Math.min(0.9, pr * 1.15);
      if (half2) { pr += C.script * Math.min(1, rel) * Math.max(-10, Math.min(14, -lead)) * (left < 600 ? 1.8 : 1); }
      if (half2 && left < 150 && lead < 0) pr = base + (1 - base) * 0.8;
      pr = Math.min(0.95, Math.max(0.05, pr));
      const hurry = (half2 && lead < 0 && left < 360) || (!half2 && left < 120);
      let gain = 0, clock = hurry ? C.hurrySec : C.playSec / (t.tilt.vol || 1), td = false, turnover = false, who = -1, kind = 0;
      if (r() < pr) {
        if (r() < tm.sack) { gain = -C.sackYds; clock = hurry ? 8 : 30; add('pyd', -1, 0); }
        else {
          const i = pick(w.tw, w.st), p = t.T[i], j = w.tix[i];
          add('patt', w.qix); add('tgt', j);
          if (r() < tm.int / Math.sqrt(k * pf[off])) { turnover = true; clock = 8; add('pint', w.qix); }
          else if (r() < Math.min(0.92, p.cr * (t.tilt.cr[p.id] || 1) * (t.tilt.cmp || 1) * (tm.cmp / C.cmp) * Math.sqrt(k * (C.pfCmp ? pf[off] : 1)))) {
            const mean = p.ypr * (t.tilt.ypr[p.id] || 1) * (t.tilt.py || 1) * k * pace * (ytg <= 20 ? fin[off] * (C.pfRz ? pf[off] : 1) : pf[off]);
            gain = Math.max(-3, Math.round(gam(r, C.yacShape) * mean / C.yacShape));
            who = j; kind = 1; add('pcmp', w.qix); add('rec', j);
          } else { clock = C.incSec; }
        }
      } else {
        const i = pick(w.rw, w.sr), p = t.R[i], j = w.rix[i];
        add('ratt', j);
        const mean = p.ypc * (t.tilt.ypc[p.id] || 1) * k * t.run * pace * (ytg <= 20 ? fin[off] : rf[off]);
        gain = Math.round(gam(r, C.runShape) * (mean + 1.5) / C.runShape) - 2;
        who = j; kind = 2;
        if (r() < C.fum) { turnover = true; }
      }
      // goal line: the touchdown goes to whoever touched it, but near the end zone the carries and targets lean on the scorers
      if (!turnover && gain >= ytg) { gain = ytg; td = true; }
      if (who >= 0 && kind === 1) { add('reyd', who, gain); add('pyd', w.qix, gain); }
      if (who >= 0 && kind === 2) add('ryd', who, gain);
      sec += clock;
      if (turnover && r() < (kind === 1 ? C.pick6 : C.fumTD)) { // returned for a score
        if (ot) otPoss[off]++; score(o, 6 + (r() < C.pat ? 1 : 0)); if (ot) break; kickoff(off); continue; }
      if (turnover) { if (ot) otPoss[off]++; const at = Math.min(99, Math.max(1, ytg - gain + (kind === 1 ? C.intRet : 0))); off = o; ytg = 100 - at; down = 1; dist = 10;
        if (ot && otPoss[0] && otPoss[1] && sc[0] !== sc[1]) break; continue; }
      if (td) {
        // short scores go to the backs and tight ends more often than yardage alone says
        if (ytg <= 5) { if (kind === 2) { const i2 = pick(w.rtd, w.srt); who = w.rix[i2] >= 0 ? w.rix[i2] : who; } else if (kind === 1) { const i2 = pick(w.ttd, w.stt); who = w.tix[i2] >= 0 ? w.tix[i2] : who; } }
        if (kind === 1) { add('retd', who); add('ptd', w.qix); } else add('rtd', who);
        add('td', who);
        // try: two points when it's worth it late, else the kick
        const lead2 = sc[off] + 6 - sc[o], go2 = half2 && left < 600 && [-2, -5, -10, 1, 5, -9].includes(lead2);
        score(off, 6 + (go2 ? (r() < 0.48 ? 2 : 0) : (r() < C.pat ? 1 : 0)));
        if (ot) { otPoss[off]++; if ((otPoss[0] && otPoss[1]) || game.playoff && false) { if (sc[0] !== sc[1]) break; } }
        kickoff(o); continue;
      }
      ytg -= gain;
      if (ytg >= 100) { score(o, 2); kickoff(o); continue; } // safety (simplified: the other team gets the ball)
      if (gain >= dist) { down = 1; dist = Math.min(10, ytg); } else { down++; dist -= gain; }
      if (down > 4) { if (ot) otPoss[off]++; off = o; ytg = 100 - ytg; down = 1; dist = 10; if (ot && otPoss[0] && otPoss[1] && sc[0] !== sc[1]) break; }
    }
    out.hs[g] = sc[0]; out.as[g] = sc[1]; out.ot[g] = ot;
  }
  return out;
}

// --- calibration: offense strength (both teams) and pace to the spread and total chances, then player shares to their lines ---
// market: { spread (home), total, pCover, pOver, props: [{ player, team, stat: 'pyd'|'ryd'|'reyd'|'rec'|'patt'|'pcmp'|'ratt'|'ptd', point, pOver }] }
const logit = p => Math.log(p / (1 - p));
export function calibrate(game, { spread, total, pCover = null, pOver = null, props = [] }, opts = {}) {
  const n = opts.n || 1500, steps = opts.steps || 7;
  game.pace = game.pace || 1; game.home.k = game.home.k || 1; game.away.k = game.away.k || 1;
  for (let s = opts.from || 0; s < steps; s++) {
    if (opts.stop?.()) { opts.at = s; return game; } // (long tunings can pause between rounds, see game-sim)
    const res = simulate(game, n, { seed: 100 + s });
    let mt = 0, mm = 0, st2 = 0, sm2 = 0, ov = 0, un = 0, cv = 0, ls = 0;
    for (let g = 0; g < n; g++) { mt += res.hs[g] + res.as[g]; mm += res.hs[g] - res.as[g]; }
    mt /= n; mm /= n;
    for (let g = 0; g < n; g++) { const h = res.hs[g], a = res.as[g], t = h + a, m = h - a; st2 += (t - mt) ** 2; sm2 += (m - mm) ** 2;
      if (total != null) { if (t > total) ov++; else if (t < total) un++; } if (spread != null) { const c = m + spread; if (c > 0) cv++; else if (c < 0) ls++; } }
    const sdT = Math.sqrt(st2 / n), sdM = Math.sqrt(sm2 / n), cl = x => Math.min(0.97, Math.max(0.03, x));
    const wantT = total == null ? mt : pOver != null ? mt + (qnorm(cl(pOver)) - qnorm(cl(ov / Math.max(ov + un, 1)))) * sdT : total;
    const wantM = spread == null ? mm : pCover != null ? mm + (qnorm(cl(pCover)) - qnorm(cl(cv / Math.max(cv + ls, 1)))) * sdM : -spread;
    // points per team: split the wanted total by the wanted margin, and move each offense toward its share
    const hw = (wantT + wantM) / 2, aw = (wantT - wantM) / 2, hm = (mt + mm) / 2, am = (mt - mm) / 2;
    // the last steps move less, so the levers settle instead of swinging around the target
    const damp = s >= steps - 3 ? 0.5 : 1;
    game.home.k *= Math.pow(Math.max(hw, 3) / Math.max(hm, 3), 0.55 * damp); game.away.k *= Math.pow(Math.max(aw, 3) / Math.max(am, 3), 0.55 * damp);
    const ti = res.index.size;
    // which lines each player has: with both a volume line (attempts, carries, catches) and a yardage line, volume sets his share and
    // yardage his yards per play; with only one, it sets both
    const has = new Set(props.map(q => q.stat + '|' + q.player)), vol = { home: [0, 0], away: [0, 0] };
    for (const pr of props) {
      const t = game[pr.team], j = res.index.get(String(pr.player)); if (j == null) continue;
      let m1 = 0, m2 = 0, o = 0, u = 0; for (let g = 0; g < n; g++) { const v = res.stat[pr.stat][g * ti + j]; m1 += v; m2 += v * v; if (v > pr.point) o++; else if (v < pr.point) u++; }
      const mu = m1 / n, sd = Math.sqrt(Math.max(m2 / n - mu * mu, 0.25)), want = cl(pr.pOver ?? 0.5), p = cl(o / Math.max(o + u, 1));
      // where his mean should be for the line to split as priced, as a ratio (damped)
      const goal = Math.max(0.3, mu + (qnorm(want) - qnorm(p)) * sd), f = Math.pow(goal / Math.max(mu, 0.3), 0.7 * damp);
      const id = String(pr.player);
      // attempts and carries lines together say how many plays the team runs
      if (pr.stat === 'patt' || pr.stat === 'ratt') { vol[pr.team][0] += goal; vol[pr.team][1] += mu; }
      // passing lines move the team's pass/run mix (its points stay matched through k)
      const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
      if (pr.stat === 'patt') t.tilt.pr = clamp((t.tilt.pr || 1) * f, 0.3, 1.6);
      else if (pr.stat === 'pyd') { if (has.has('patt|' + id)) t.tilt.py = clamp((t.tilt.py || 1) * Math.pow(f, 0.35), 0.7, 1.4); else t.tilt.pr = clamp((t.tilt.pr || 1) * f, 0.3, 1.6); }
      else if (pr.stat === 'pcmp') t.tilt.cmp = clamp((t.tilt.cmp || 1) * f, 0.75, 1.3);
      else if (pr.stat === 'ratt') t.tilt.carry[id] = (t.tilt.carry[id] || 1) * f;
      else if (pr.stat === 'ryd') { if (has.has('ratt|' + id)) t.tilt.ypc[id] = clamp((t.tilt.ypc[id] || 1) * f, 0.4, 2.5); else t.tilt.carry[id] = (t.tilt.carry[id] || 1) * f; }
      else if (pr.stat === 'rec') t.tilt.tgt[id] = (t.tilt.tgt[id] || 1) * f;
      else if (pr.stat === 'reyd') { if (has.has('rec|' + id)) t.tilt.ypr[id] = clamp((t.tilt.ypr[id] || 1) * f, 0.4, 2.5);
        else { t.tilt.tgt[id] = (t.tilt.tgt[id] || 1) * Math.pow(f, 0.6); t.tilt.ypr[id] = (t.tilt.ypr[id] || 1) * Math.pow(f, 0.4); } }
      void logit;
    }
    for (const side of ['home', 'away']) { const [g2, m2] = vol[side]; if (m2 > 5) game[side].tilt.vol = Math.min(1.3, Math.max(0.75, (game[side].tilt.vol || 1) * Math.pow(g2 / m2, 0.6 * damp))); }
    // yards per play by player only move yards between teammates (the team's yards stay with k, which matches its points)
    for (const t of [game.home, game.away]) {
      let a = 0, b = 0; for (const p of t.T) { const w = p.w * (t.tilt.tgt[p.id] || 1); a += w * (t.tilt.ypr[p.id] || 1); b += w; }
      if (b > 0 && a > 0) for (const p of t.T) if (t.tilt.ypr[p.id]) t.tilt.ypr[p.id] /= a / b;
      a = 0; b = 0; for (const p of t.R) { const w = p.w * (t.tilt.carry[p.id] || 1); a += w * (t.tilt.ypc[p.id] || 1); b += w; }
      if (b > 0 && a > 0) for (const p of t.R) if (t.tilt.ypc[p.id]) t.tilt.ypc[p.id] /= a / b;
    }
  }
  return game;
}
