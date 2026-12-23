// BetSim soccer model. Plays a match out minute by minute (goals that depend on the score, the time and red cards) and gives every
// goal, assist, shot, card and corner to a player or side. Like the other models it never sets a price: tune() first makes the
// chances of each result and of the main total the market's own, and players' shares follow the books' lines where there are any,
// so what the model adds is how picks move together and how chances change during a match. Constants: sim/README.md.
// All match numbers are the 90 minutes plus stoppage time, as bets settle; extra time and shootouts aren't played.
import { rng, chance as M_chance, jointEst, safeJoint, NEVER } from './nba.js';
import { pnorm } from './nbaprep.js';
export { pnorm };
export const chance = M_chance, LEAGUE = 'soccer';
// the chance every pick wins, over the matches where none is refunded (a player who doesn't come on, a level draw-no-bet)
export function jointChance(L) { let w = 0, n = 0; for (let g = 0; g < L[0].length; g++) { let ok = 1; for (const h of L) { if (h[g] === 2) { ok = 2; break; } if (h[g] === 0) ok = 0; } if (ok !== 2) { n++; w += ok; } } return w / Math.max(n, 1); }

const H1 = 48, LEN = 99;                      // minutes played in the model: 45 + 3 and 45 + 6 of stoppage time
export const FIT = {
  // scoring rate against the pre-match one, by lead (-3..3) in the first half, to about the 75th minute, and after it
  lead: [[1, 0.97, 1, 1, 0.98, 0.86, 0.8], [1.1, 1.17, 1.11, 1, 0.91, 0.91, 0.91], [1.1, 1.15, 1.18, 1.05, 0.87, 0.88, 0.84]],
  red: [0.55, 1.6],                          // a side with fewer players / with more, per player
  shLead: 0.09,                               // shots without a goal: more when behind, fewer when ahead (per goal, up to 2)
  shOwn: 0.16, shShare: 0.16, coX: 1.3, ref: 0.28, // the night: a side's shots, who has the ball, corners against shots, the referee
  sub: [1.12, 1.4],                           // substitutes against starters, per minute: shots and goals, cards
  og: 0.031, ast: 0.72,                       // own goals; goals with an assist
};
const PROFILE = (() => { const w = Array.from({ length: LEN }, (_, t) => (t < H1 ? 0.85 + 0.32 * t / H1 : t < 93 ? 1.17 : 1.42)), s = w.reduce((a, b) => a + b, 0); return w.map(x => x / s); })();
const phase = t => (t < H1 ? 0 : t < 78 ? 1 : 2), clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const redX = (own, opp) => (own > opp ? FIT.red[0] ** (own - opp) : opp > own ? FIT.red[1] ** (opp - own) : 1);
// goal rate multiplier for a side leading by `lead` at minute t; `level` (tuned) moves late goals in level matches, and so the draw
const mult = (t, lead, level) => FIT.lead[phase(t)][clamp(lead, -3, 3) + 3] * (lead === 0 && t >= H1 ? level : 1);

// The chance of every final score, exactly: { H, D, A, over(line) }. g: { home: {k}, away: {k}, level }
export function scores(g, from = null, reds = [0, 0]) {
  const N = 11, r = [redX(reds[0], reds[1]), redX(reds[1], reds[0])]; let P = Array.from({ length: N }, () => new Float64Array(N)); const t0 = from ? Math.min(LEN, Math.floor(from.sec / 60)) : 0;
  P[Math.min(N - 1, from?.hs || 0)][Math.min(N - 1, from?.as || 0)] = 1;
  for (let t = t0; t < LEN; t++) {
    const Q = Array.from({ length: N }, () => new Float64Array(N));
    for (let h = 0; h < N; h++) for (let a = 0; a < N; a++) {
      const p = P[h][a]; if (p < 1e-12) continue;
      const x = g.home.k * PROFILE[t] * mult(t, h - a, g.level) * r[0], y = g.away.k * PROFILE[t] * mult(t, a - h, g.level) * r[1];
      Q[h][a] += p * (1 - x - y); Q[Math.min(N - 1, h + 1)][a] += p * x; Q[h][Math.min(N - 1, a + 1)] += p * y;
    }
    P = Q;
  }
  let H = 0, D = 0, A = 0; const tot = new Float64Array(2 * N); for (let h = 0; h < N; h++) for (let a = 0; a < N; a++) { const p = P[h][a]; if (h > a) H += p; else if (h < a) A += p; else D += p; tot[h + a] += p; }
  return { H, D, A, P, over: l => { let o = 0, u = 0; for (let i = 0; i < tot.length; i++) if (i > l) o += tot[i]; else if (i < l) u += tot[i]; return o / (o + u); } };
}
const logit = p => Math.log(p / (1 - p));
// Tune the two sides' goals (and how open a level match stays) until the result and total chances are the market's
export function tune(g, t) {
  let s = Math.log(t.total ? t.total + 0.2 : 2.7), d = 0; g.level = 1;
  for (let i = 0; i < 24; i++) {
    g.home.k = Math.exp(s) / 2 * Math.exp(d); g.away.k = Math.exp(s) / 2 * Math.exp(-d);
    const q = scores(g), e = (t.h - t.a) - (q.H - q.A), e2 = t.pOver == null ? 0 : logit(clamp(t.pOver, 0.03, 0.97)) - logit(clamp(q.over(t.total), 0.03, 0.97)), e3 = t.d - q.D;
    if (Math.abs(e) < 0.001 && Math.abs(e2) < 0.004 && Math.abs(e3) < 0.002) break;
    d = clamp(d + e * 0.85, -2.2, 2.2); s = clamp(s + e2 * 0.28, -0.7, 2.1); g.level = clamp(g.level * Math.exp(-e3 * 3), 0.6, 1.6);
  }
  shotRates(g);
  return g;
}
// shots without a goal, those on target, and corners a side can expect, from both sides' goals
function shotRates(g) {
  for (const [s, o, home] of [[g.home, g.away, g.neutral ? 0.5 : 1], [g.away, g.home, g.neutral ? 0.5 : 0]]) {
    const x = Math.log(clamp(s.k, 0.25, 5)), y = Math.log(clamp(o.k, 0.25, 5));
    s.sh = Math.max(3, 9.7 + 6.16 * x - 0.93 * y + 0.82 * home); s.co = Math.max(1.2, 4.27 + 2.52 * x - 0.87 * y + 0.28 * home) * 1.035 * (g.cor || 1);
  }
}

// ---------- the simulator ----------
export const STATS = ['g', 'a', 'sh', 'sot', 'yc'];
// opts.from: { sec, hs, as, h1: [h, a]?, first?, reds: [h, a]?, cor: [h, a]?, box: { [id]: { g, a, sh, sot, yc, on?, off? } } }; opts.track: [] leaves players out
export function simulate(game, n = 10000, opts = {}) {
  const r = rng(opts.seed ?? 7), T = [game.home, game.away], from = opts.from || null, t0 = from ? Math.min(LEN, Math.floor(from.sec / 60)) : 0, reds = from?.reds || [0, 0], rx = [redX(reds[0], reds[1]), redX(reds[1], reds[0])];
  const on = !opts.track || opts.track.length > 0, L = T.map(t => (on ? t.players || [] : [])), index = new Map(); let ti = 0; for (const l of L) for (const p of l) index.set(p.id, ti++);
  const I = k => new Int16Array(k), out = { n, hs: I(n), as: I(n), h1h: I(n), h1a: I(n), first: new Uint8Array(n), ch: I(n), ca: I(n), stat: {}, play: new Uint8Array(n * ti), index }; for (const s of STATS) out.stat[s] = I(n * ti);
  const S = out.stat, gauss = () => { let u = 0; while (!u) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); };
  const pois = m => { if (m <= 0) return 0; if (m > 30) return Math.max(0, Math.round(m + Math.sqrt(m) * gauss())); const e = Math.exp(-m); let k = 0, p = r(); while (p > e) { k++; p *= r(); } return k; };
  // each minute's goal rate for every lead, worked out once
  const R = [0, 1].map(s => Array.from({ length: 7 }, (_, l) => Float64Array.from({ length: LEN }, (_, t) => T[s].k * PROFILE[t] * mult(t, l - 3, game.level || 1) * rx[s])));
  const shotX = Array.from({ length: 5 }, (_, l) => 1 - FIT.shLead * (l - 2)), base = [0, L[0].length], nP = L.map(l => l.length), A = L.map(l => ({ on: new Float64Array(l.length), off: new Float64Array(l.length) })), gT = [], W = [new Float64Array(LEN + 1), new Float64Array(LEN + 1)];
  // players' shots are shares of the side's: weighted by the time each is expected to be on
  const shK = T.map((t, s) => { const e = L[s].reduce((a, p) => a + p.sh * mins(p) / LEN, 0); return e > 0 ? t.sh / e : 0; });
  for (let g = 0; g < n; g++) {
    let h = from?.hs || 0, a = from?.as || 0, h1 = from?.h1 ? from.h1[0] : t0 < H1 ? 0 : h, a1 = from?.h1 ? from.h1[1] : t0 < H1 ? 0 : a, first = from?.first || (h + a > 0 ? (a === 0 ? 1 : h === 0 ? 2 : 3) : 0); gT.length = 0;
    const z = gauss(), nx = [FIT.shOwn * gauss() + FIT.shShare * z, FIT.shOwn * gauss() - FIT.shShare * z];
    for (let t = t0; t < LEN; t++) {
      if (t === H1) { h1 = h; a1 = a; }
      const d = clamp(h - a, -3, 3), u = r(), x = R[0][d + 3][t];
      const c = clamp(d, -2, 2); W[0][t + 1] = W[0][t] + shotX[c + 2]; W[1][t + 1] = W[1][t] + shotX[2 - c];
      if (u < x) { h++; first ||= 1; gT.push(t * 2); } else if (u < x + R[1][3 - d][t]) { a++; first ||= 2; gT.push(t * 2 + 1); }
    }
    if (t0 < H1 && !from) { /* set above */ } else if (t0 >= H1 && !from?.h1) { h1 = from.hs; a1 = from.as; }
    out.hs[g] = h; out.as[g] = a; out.h1h[g] = h1; out.h1a[g] = a1; out.first[g] = first;
    out.ch[g] = (from?.cor?.[0] || 0) + pois(T[0].co * Math.exp(nx[0] * FIT.coX - 0.045) * (W[0][LEN] - W[0][t0]) / LEN); out.ca[g] = (from?.cor?.[1] || 0) + pois(T[1].co * Math.exp(nx[1] * FIT.coX - 0.045) * (W[1][LEN] - W[1][t0]) / LEN);
    if (!ti) continue;
    const row = g * ti, ref = Math.exp(FIT.ref * gauss() - FIT.ref * FIT.ref / 2);
    for (let s = 0; s < 2; s++) {
      const P = L[s], N = A[s], w = W[s], nt = Math.exp(nx[s] - 0.0256) * shK[s];
      for (let i = 0; i < nP[s]; i++) {
        const p = P[i], j = row + base[s] + i, b = from?.box?.[p.id]; let x = LEN, y = LEN;
        if (b) { // seen on the pitch: his numbers so far, and whether he is still on
          S.g[j] = b.g || 0; S.a[j] = b.a || 0; S.sh[j] = b.sh || 0; S.sot[j] = b.sot || 0; S.yc[j] = b.yc ? 1 : 0; out.play[j] = 1; x = t0; y = b.off ? t0 : t0 < 55 && r() > p.pf ? 58 + r() * 32 : t0 >= 55 && r() > p.pf ? t0 + r() * (LEN - t0) : LEN;
        } else if (!from || t0 === 0) { if (r() < p.ps) { x = 0; y = r() < p.pf ? LEN : 55 + r() * 36; } else if (r() < p.pb) x = 52 + r() * 38; }
        else if (r() < p.pb * Math.max(0, 1 - Math.max(0, t0 - 50) / 42) * (from.box ? 1 : p.ps + p.pb)) x = Math.max(t0, 52) + r() * Math.max(1, 92 - Math.max(t0, 52));
        N.on[i] = x; N.off[i] = y; const m = y - x; if (m <= 0) { if (!b) continue; continue; } out.play[j] = 1;
        const at = v => { const q = Math.min(LEN, v), f = Math.floor(q); return f >= LEN ? w[LEN] : w[f] + (w[f + 1] - w[f]) * (q - f); }, late = x >= 50 && !b, ex = (at(y) - at(x)) / LEN * nt * (late ? FIT.sub[0] : 1);
        const sh = pois(p.sh * (1 - p.ot) * ex), so = pois(p.sh * p.ot * ex); S.sh[j] += sh + so; S.sot[j] += so;
        if (!S.yc[j] && r() < 1 - Math.exp(-p.c * ref * (late ? FIT.sub[1] : 1) * m / LEN)) S.yc[j] = 1;
      }
    }
    for (const e of gT) {
      const s = e & 1, t = e >> 1, P = L[s], N = A[s]; if (!nP[s] || r() < FIT.og) continue; let sum = 0, sa = 0;
      for (let i = 0; i < nP[s]; i++) if (N.on[i] <= t + 0.5 && N.off[i] > t) { sum += P[i].g; sa += P[i].a; }
      if (!sum) continue; let u = r() * sum, w = -1; for (let i = 0; i < nP[s]; i++) if (N.on[i] <= t + 0.5 && N.off[i] > t) { w = i; if ((u -= P[i].g) <= 0) break; }
      const j = row + base[s]; S.g[j + w]++; S.sh[j + w]++; S.sot[j + w]++; sa -= P[w].a;
      if (sa > 0 && r() < FIT.ast) { u = r() * sa; let q = -1; for (let i = 0; i < nP[s]; i++) if (i !== w && N.on[i] <= t + 0.5 && N.off[i] > t) { q = i; if ((u -= P[i].a) <= 0) break; } if (q >= 0) S.a[j + q]++; }
    }
  }
  return out;
}
// minutes a player can expect, over every match and in the ones he plays
const mStart = p => p.pf * LEN + (1 - p.pf) * 73, mSub = LEN - 71, mins = p => p.ps * mStart(p) + (1 - p.ps) * p.pb * mSub, pPlay = p => p.ps + (1 - p.ps) * p.pb, minsIf = p => (pPlay(p) > 0 ? mins(p) / pPlay(p) : 60);

// ---------- picks ----------
// leg kinds: res3 / spread / total / team_total / btts (each for the match, h1 or h2), dc, dnb, cs, first, corners, team_corners, prop
export function legHits(res, leg) {
  const n = res.n, hit = new Uint8Array(n), ou = (v, l) => (v === l.point ? 2 : (v > l.point) === (l.side === 'over') ? 1 : 0);
  if (leg.kind === 'prop') {
    const j = res.index.get(String(leg.player)), ti = res.index.size; if (j == null) return null;
    for (let g = 0; g < n; g++) { const k = g * ti + j; if (!res.play[k]) { hit[g] = 2; continue; } let v = 0; for (const s of leg.stats) v += res.stat[s][k]; hit[g] = ou(v, leg); } // refunded when he doesn't play
    return hit;
  }
  for (let g = 0; g < n; g++) {
    let h = res.hs[g], a = res.as[g]; if (leg.per === 'h1') { h = res.h1h[g]; a = res.h1a[g]; } else if (leg.per === 'h2') { h -= res.h1h[g]; a -= res.h1a[g]; }
    const w = h > a ? 'home' : a > h ? 'away' : 'draw';
    if (leg.kind === 'res3') hit[g] = w === leg.side ? 1 : 0;
    else if (leg.kind === 'spread') { const m = (leg.side === 'home' ? h - a : a - h) + leg.point; hit[g] = m > 0 ? 1 : m === 0 ? 2 : 0; }
    else if (leg.kind === 'total') hit[g] = ou(h + a, leg);
    else if (leg.kind === 'team_total') hit[g] = ou(leg.team === 'home' ? h : a, leg);
    else if (leg.kind === 'btts') hit[g] = (h > 0 && a > 0) === (leg.side === 'yes') ? 1 : 0;
    else if (leg.kind === 'dc') hit[g] = leg.not === w ? 0 : 1;
    else if (leg.kind === 'dnb') hit[g] = w === 'draw' ? 2 : w === leg.side ? 1 : 0;
    else if (leg.kind === 'cs') hit[g] = h === leg.h && a === leg.a ? 1 : 0;
    else if (leg.kind === 'first') { const f = res.first[g]; hit[g] = f === (leg.side === 'home' ? 1 : leg.side === 'away' ? 2 : 0) ? 1 : 0; }
    else if (leg.kind === 'corners') hit[g] = ou(res.ch[g] + res.ca[g], leg);
    else if (leg.kind === 'team_corners') hit[g] = ou(leg.team === 'home' ? res.ch[g] : res.ca[g], leg);
  }
  return hit;
}
const PROP = { player_goals: ['g'], player_assists: ['a'], player_goals_assists: ['g', 'a'], player_shots: ['sh'], player_shots_on_target: ['sot'] };
export const MAIN = ['h2h_3_way', 'totals'];
// what a rebuild is triggered by: the result, the total, corners and the players' lines
export const MARKETS = [...MAIN, 'total_corners', 'player_goal_scorer_anytime', 'player_shots', 'player_shots_on_target', 'player_assists', 'player_to_receive_card'];
export const SGP_KEYS = /^(h2h_3_way|spreads|totals|team_totals|btts|double_chance|draw_no_bet|correct_score|first_team_to_score|total_corners|team_corners|player_(goal_scorer_anytime|goals|assists|goals_assists|shots|shots_on_target|to_receive_card))$|^(h2h_3_way|spreads|totals|team_totals|btts|correct_score)_h[12]$/;
export const CHART = { player_shots: ['sh', 'shots'], player_shots_on_target: ['sot', 'shots on target'], player_goals: ['g', 'goals'], player_assists: ['a', 'assists'], player_goals_assists: ['ga', 'goals + assists'] };
const baseKey = k => String(k || '').replace(/_alternate(?=$|_h[12]$)/, '').replace(/^alternate_/, '');

// players by name; the books spell some their own way ("Emiliano Buendia Stati"), so one name inside the other also counts when it fits a single player
const words = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ø/g, 'o').replace(/ł/g, 'l').replace(/đ/g, 'd').replace(/[^a-z ]/g, ' ').split(/\s+/).filter(Boolean);
class Names extends Map {
  get(k) { return super.get(k); }
  find(name) {
    const e = super.get(pnorm(name)); if (e) return e; const a = words(name); if (!a.length) return undefined;
    const c = this.all.filter(x => { const b = x.w, [p, q] = a.length <= b.length ? [a, b] : [b, a]; return p.length > 1 ? p.every(y => q.includes(y)) || (p[0] === q[0] && p.at(-1) === q.at(-1)) : p[0].length > 3 && q.includes(p[0]); });
    return c.length === 1 ? c[0].v : undefined;
  }
}
export function playerIndex(game) { const ix = new Names(); ix.all = []; for (const side of ['home', 'away']) for (const p of game[side].players || []) { const v = { id: p.id, side }; ix.set(pnorm(p.name), v); ix.all.push({ w: words(p.name), v }); } return ix; }

export function legFor(o, m, ix) {
  const per = (String(o.market_key).match(/_(h[12])$/) || [])[1] || null, k = baseKey(o.market_key).replace(/_h[12]$/, ''), lab = String(o.label || ''), pt = o.point == null ? null : Number(o.point);
  const side = lab === m.home ? 'home' : lab === m.away ? 'away' : null, ou = /^over$/i.test(lab) ? 'over' : /^under$/i.test(lab) ? 'under' : null, yn = /^yes$/i.test(lab) ? 'yes' : /^no$/i.test(lab) ? 'no' : null;
  const team = o.player === m.home ? 'home' : o.player === m.away ? 'away' : null, half = v => Math.abs(v * 2 % 1) < 1e-9; // quarter lines pay in halves: left out
  if (k === 'h2h_3_way') return side || lab === 'Draw' ? { kind: 'res3', side: side || 'draw', per } : null;
  if (k === 'spreads') return side && pt != null && half(pt) ? { kind: 'spread', side, point: pt, per } : null;
  if (k === 'totals') return ou && pt != null && half(pt) ? { kind: 'total', side: ou, point: pt, per } : null;
  if (k === 'team_totals') return team && ou && pt != null ? { kind: 'team_total', team, side: ou, point: pt, per } : null;
  if (k === 'btts') return yn ? { kind: 'btts', side: yn, per } : null;
  if (k === 'correct_score') { const x = lab.split('|').map(s => s.match(/^(.*):(\d+)$/)); return x.length === 2 && x[0]?.[1] === m.home && x[1]?.[1] === m.away ? { kind: 'cs', h: +x[0][2], a: +x[1][2], per } : null; }
  if (per) return null;
  if (k === 'double_chance') return lab === `${m.home} or Draw` ? { kind: 'dc', not: 'away' } : lab === `${m.away} or Draw` ? { kind: 'dc', not: 'home' } : lab === `${m.home} or ${m.away}` ? { kind: 'dc', not: 'draw' } : null;
  if (k === 'draw_no_bet') return side ? { kind: 'dnb', side } : null;
  if (k === 'first_team_to_score') return side || lab === 'No goal' ? { kind: 'first', side: side || 'none' } : null;
  if (k === 'total_corners') return ou && pt != null ? { kind: 'corners', side: ou, point: pt } : null;
  if (k === 'team_corners') return team && ou && pt != null ? { kind: 'team_corners', team, side: ou, point: pt } : null;
  if (!/^player_/.test(k)) return null;
  const who = ix?.find ? ix.find(o.player) : ix?.get(pnorm(o.player)); if (!who) return null; const one = s => ({ kind: 'prop', player: who.id, stats: [s], stat: s, side: yn === 'yes' ? 'over' : 'under', point: 0.5 });
  if (k === 'player_goal_scorer_anytime') return yn ? one('g') : null;
  if (k === 'player_to_receive_card') return yn ? one('yc') : null;
  return PROP[k] && ou && pt != null ? { kind: 'prop', player: who.id, stats: PROP[k], stat: k === 'player_goals_assists' ? 'ga' : PROP[k][0], side: ou, point: pt } : null;
}

// ---------- the model of one match ----------
// A player's rates per 99 minutes, from his last matches pulled toward an ordinary player's in his position (worth PRIOR minutes:
// more for the rarer things, which say less about him)
const PRIOR = { g: 500, a: 700, sh: 350, sot: 500, yc: 2000 };
const ORD = { D: { g: 0.045, a: 0.055, sh: 0.6, sot: 0.17, yc: 0.21 }, M: { g: 0.12, a: 0.12, sh: 1.35, sot: 0.43, yc: 0.2 }, F: { g: 0.33, a: 0.14, sh: 2.4, sot: 0.94, yc: 0.15 }, X: { g: 0.13, a: 0.1, sh: 1.4, sot: 0.46, yc: 0.22 } };
const posOf = p => { const x = String(p || '').replace(/-.*/, ''); return x === 'G' ? 'G' : /^(CD|LB|RB|SW|D|LWB|RWB)$/.test(x) ? 'D' : /^(F|CF|LF|RF|RCF|LCF|S|ST)$/.test(x) ? 'F' : /M/.test(x) ? 'M' : 'X'; };
function player(f, starts, squad) {
  const a = f.avg || f, gp = Number(f.gp) || 1, M = Math.max(1, (a.min || 0) * gp), gk = posOf(f.pos) === 'G', O = ORD[posOf(f.pos)] || ORD.X, per = k => ((a[k] || 0) * gp * LEN + O[k] * PRIOR[k]) / (M + PRIOR[k]);
  const sh = per('sh'), sot = Math.min(sh * 0.7, per('sot')), st = Number(f.starter_rate) || 0, rec = Math.min(1, (Number(f.recent) || 0) / 5);
  const ps = starts ? (starts.has(String(f.id)) ? 1 : 0) : clamp(st * rec, 0, 0.97), pb = starts && squad && !squad.has(String(f.id)) ? 0 : clamp((1 - st) * rec * (starts ? 0.9 : 1) + (ps ? 0 : 0.1), 0, 0.8);
  const ms = st > 0.25 ? ((a.min || 0) - (1 - st) * 24) / st : 80;
  // goals to come are said better by shots (on target above all) than by the few goals scored
  const g0 = 0.4 * per('g') + 0.6 * (0.045 * sh + 0.2 * sot), g = gk ? 0.001 : g0 * (g0 / 0.13) ** 0.1;
  return { id: String(f.id), name: f.name, ps, pb: gk ? (ps ? 0 : 0.01) : pb, pf: gk ? 0.99 : clamp((ms - 73) / (LEN - 77), 0.08, 0.97), g, a: gk ? 0.004 : 0.5 * per('a') + 0.5 * (0.055 * sh + 0.03), sh: gk ? 0.01 : Math.max(0.05, sh - g), ot: gk ? 0.2 : clamp((sot - g) / Math.max(0.1, sh - g), 0.1, 0.5), c: gk ? 0.06 : per('yc') };
}
// opts.lineups: { home: { starts: [{ id, name, pos }], squad: [the same, everyone else named] }, away } once ESPN has them (about an hour before the start)
export function buildModel(form, m, out = new Set(), now = Date.now(), outs = [], opts = {}) {
  const side = name => {
    const L = opts.lineups?.[name === m.home ? 'home' : 'away'], starts = L?.starts?.length === 11 ? new Set(L.starts.map(p => String(p.id))) : null, squad = starts && L.squad?.length ? new Set(L.squad.map(p => String(p.id))) : null;
    let P = form.filter(p => p.team === name && !out.has(pnorm(p.name)) && (starts?.has(String(p.id)) || (squad ? squad.has(String(p.id)) : (Number(p.recent) || 0) > 0 && now - Date.parse(p.last_played) < 200 * 864e5))).map(p => player(p, starts, squad));
    if (starts) { // someone named who hasn't played in the matches kept here counts as an ordinary player in his position
      const seen = new Set(P.map(p => p.id)); for (const [l, st] of [[L.starts, 1], [squad ? L.squad : [], 0]]) for (const p of l) if (!seen.has(String(p.id)) && p.name) { seen.add(String(p.id)); P.push(player({ id: p.id, name: p.name, pos: p.pos, gp: 1, starter_rate: st, recent: st ? 5 : 2, avg: { min: st ? 82 : 25 } }, starts, squad)); P.at(-1).fresh = 1; }
    }
    if (P.length < 11 || starts && P.filter(p => p.fresh && p.ps).length > 6 || P.reduce((a, p) => a + p.ps, 0) < 5) return [];
    if (!starts) { // about eleven start and four come on: chances are scaled to that
      const k = P.reduce((a, p) => a + p.ps, 0), q = P.reduce((a, p) => a + p.pb * (1 - p.ps), 0); for (const p of P) { p.ps = clamp(p.ps * 10.8 / k, 0, 0.97); if (p.pb > 0.01) p.pb = clamp(p.pb * 4.4 / Math.max(q, 1), 0, 0.85); } }
    else { const q = P.reduce((a, p) => a + p.pb * (1 - p.ps), 0); for (const p of P) { delete p.fresh; if (!p.ps) p.pb = clamp(p.pb * 4.4 / Math.max(q, 0.5), 0, 0.85); } }
    return P.filter(p => pPlay(p) > 0.04).sort((a, b) => mins(b) - mins(a)).slice(0, 24);
  };
  const g = { league: 'soccer', home: { k: 1.5, players: side(m.home) }, away: { k: 1.2, players: side(m.away) }, level: 1, neutral: !!m.neutral };
  if (!g.home.players.length || !g.away.players.length) { g.home.players = []; g.away.players = []; } // too little known about the players: results, goals and corners only
  shotRates(g); return g;
}
const nv = (x, y) => (x > 1 && y > 1 ? (1 / x) / (1 / x + 1 / y) : null);
export function targets(outs, m, ix) {
  const t = { h: null, d: null, a: null, total: null, pOver: null, corners: null, props: [] }, pr = (k, l) => Number(outs.find(o => o.market_key === k && o.label === l)?.price);
  const x = [m.home, 'Draw', m.away].map(l => 1 / pr('h2h_3_way', l)), s = x[0] + x[1] + x[2]; if (s > 0.9 && s < 1.25) { t.h = x[0] / s; t.d = x[1] / s; t.a = x[2] / s; }
  const pair = k => { const c = outs.filter(o => o.market_key === k && /^over$/i.test(o.label)).map(o => ({ pt: Number(o.point), p: nv(Number(o.price), Number(outs.find(u => u.market_key === k && /^under$/i.test(u.label) && Number(u.point) === Number(o.point))?.price)) })).filter(c => c.p && Math.abs(c.pt * 2 % 1) < 1e-9); return c.sort((a, b) => Math.abs(a.p - 0.5) - Math.abs(b.p - 0.5))[0]; };
  const T = pair('totals'), C = pair('total_corners'); if (T) { t.total = T.pt; t.pOver = T.p; } if (C) t.corners = { point: C.pt, pOver: C.p };
  const P = { player_goal_scorer_anytime: 'g', player_shots: 'sh', player_shots_on_target: 'sot', player_assists: 'a', player_to_receive_card: 'yc' };
  for (const o of outs) { const stat = P[o.market_key]; if (!stat || !/^(yes|over)$/i.test(o.label)) continue; const who = ix.find(o.player); if (who) t.props.push({ player: who.id, team: who.side, stat, point: o.point == null ? 0.5 : Number(o.point), p: 1 / Number(o.price) }); }
  return t;
}
export const ready = t => t.h != null && t.total != null;
// mean of a count from the chance it passes a line
function meanFor(point, p) { const need = Math.floor(point) + 1; let lo = 0.001, hi = 15; for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; let q = Math.exp(-m), c = q; for (let k = 1; k < need; k++) c += q *= m / k; if (1 - c < p) lo = m; else hi = m; } return (lo + hi) / 2; }
// books show players one-sided prices: the usual margin taken off each kind
const CUT = { g: 0.87, sh: 0.93, sot: 0.93, a: 0.87, yc: 0.85 };
export function tunePlayers(game, props) {
  for (const s of ['home', 'away']) {
    const P = game[s].players; if (!P.length) continue; const by = new Map(P.map(p => [p.id, p])), want = {};
    for (const pr of props) if (pr.team === s && by.has(String(pr.player))) ((want[pr.stat] ??= new Map()).get(String(pr.player)) || want[pr.stat].set(String(pr.player), []).get(String(pr.player))).push(pr);
    // the line nearest an even chance says the most about his mean; turned into a rate over the minutes he can expect when he plays
    const rate = (stat, id) => { const l = want[stat]?.get(id); if (!l) return null; const b = l.map(x => ({ ...x, p: x.p * CUT[stat] })).sort((a, c) => Math.abs(a.p - 0.45) - Math.abs(c.p - 0.45))[0]; return meanFor(b.point, clamp(b.p, 0.005, 0.97)) * LEN / minsIf(by.get(id)); };
    const med = v => { v.sort((a, b) => a - b); return v.length ? v[v.length >> 1] : 1; };
    for (const [stat, key] of [['g', 'g'], ['a', 'a'], ['yc', 'c']]) {
      const got = P.map(p => [p, rate(stat, p.id)]).filter(x => x[1]); if (got.length < 3) continue; const k = clamp(med(got.map(([p, x]) => x / p[key])), 0.3, 3), hit = new Map(got);
      for (const p of P) p[key] = hit.get(p) ?? p[key] * k; // the rest keep their size next to the priced ones
    }
    // shots: the players' lines also say how many the side as a whole will have, when most of the regulars have one
    const S = P.map(p => [p, rate('sh', p.id), rate('sot', p.id)]).filter(x => x[1] || x[2]); if (S.length < 3) continue;
    const kg = game[s].k * (1 - FIT.og) / Math.max(0.1, P.reduce((a, p) => a + p.g * mins(p) / LEN, 0)), old = new Map(P.map(p => [p, p.sh]));
    const e0 = P.reduce((a, p) => a + p.sh * mins(p) / LEN, 0), f = game[s].sh / Math.max(0.5, e0);
    for (const [p, sh, sot] of S) { const g = p.g * kg, all = sh ?? sot / clamp(p.ot + 0.08, 0.2, 0.5), on = sot ?? null; p.sh = Math.max(0.05, all - g); if (on != null) p.ot = clamp((on - g) / Math.max(0.1, all - g), 0.08, 0.6); p.fix = 1; }
    for (const p of P) { if (!p.fix) p.sh = old.get(p) * f; delete p.fix; }
    game[s].sh = clamp(P.reduce((a, p) => a + p.sh * mins(p) / LEN, 0), game[s].sh * 0.7, game[s].sh * 1.4);
  }
}
export function calibrate(game, t) {
  tune(game, t);
  if (t.corners) { const want = clamp(t.corners.pOver, 0.05, 0.95); let lo = 0.5, hi = 2; for (let i = 0; i < 9; i++) { game.cor = Math.sqrt(lo * hi); shotRates(game); const r = simulate(game, 1200, { seed: 5, track: [] }); chance(legHits(r, { kind: 'corners', side: 'over', point: t.corners.point })) < want ? (lo = game.cor) : (hi = game.cor); } }
  tunePlayers(game, t.props); return game;
}
export const describe = t => ({ home: Math.round(t.h * 1000) / 1000, draw: Math.round(t.d * 1000) / 1000, total: t.total, props: t.props.length });

// how a player's numbers could land in the matches he plays, for charts
export function dists(res) {
  const h = a => { const c = []; for (const v of a) c[v] = (c[v] || 0) + 1; return Array.from(c, x => x || 0); }, d = { n: res.n, players: {}, hs: h(res.hs), as: h(res.as) }, ti = res.index.size;
  for (const [id, j] of res.index) { const c = { g: [], a: [], sh: [], sot: [], ga: [] }; let n = 0; for (let g = 0; g < res.n; g++) { const x = g * ti + j; if (!res.play[x]) continue; n++; const v = { g: res.stat.g[x], a: res.stat.a[x], sh: res.stat.sh[x], sot: res.stat.sot[x] }; v.ga = v.g + v.a; for (const k in c) c[k][v[k]] = (c[k][v[k]] || 0) + 1; } if (n > 200) d.players[id] = Object.fromEntries(Object.entries(c).map(([k, v]) => [k, Array.from(v, x => x || 0)])); }
  return d;
}
// The same-game price: the real prices multiplied, brought down by how much more often the picks land together, 2% held back,
// never above the prices multiplied. Picks that never land together get no price.
export function sgpPrice(res, legs) {
  const hits = legs.map(l => legHits(res, l.leg)); if (hits.some(h => !h)) return null;
  const each = hits.map(chance), exact = jointChance(hits), e = jointEst(hits, each, exact); if (e.never || (hits.length === 2 && e.n < 4)) return { error: NEVER };
  // a rare combination is counted from few matches: its chance is taken one standard error higher
  const joint = e.joint, safe = hits.length <= 6 && e.n >= 30 ? joint + Math.sqrt(joint * (1 - joint) / res.n) : safeJoint(e), indep = each.reduce((a, b) => a * b, 1), lift = indep > 0 ? safe / indep : 1, product = legs.reduce((a, l) => a * Number(l.price), 1);
  const price = Math.max(1.01, Math.min(product, (product / Math.max(lift, 1)) * 0.98)), weakest = each.map((c, i) => ({ i, c })).sort((a, b) => a.c - b.c)[0]?.i ?? 0;
  return { price: Math.round(price * 1000) / 1000, product: Math.round(product * 1000) / 1000, joint, lift, each, weakest };
}

// ESPN: minutes of the match (in seconds, stoppage time included) from the half and the clock ("45'+2'", or seconds)
export function secs(per, clk) { const x = String(clk ?? '0').match(/(\d+)(?:\D+(\d+))?/) || [0, 0], m = (Number(x[1]) || 0), s = Number(x[2]) || 0; return (Number(per) || 1) <= 1 ? Math.min(m + (m >= 45 ? s : 0), H1 - 0.2) * 60 : Number(per) === 2 ? Math.min(H1 + Math.max(0, m - 45) + (m >= 90 ? s : 0), LEN - 0.5) * 60 : LEN * 60; }
// A match so far from ESPN's summary: a state after every goal, shot, card, corner and substitution, the last one with ESPN's own totals.
// { sec, hs, as, h1?, first, reds, cor, box: { [athlete id]: { g, a, sh, sot, yc, off } } } (box: players who have been on)
export function states(sum) {
  const comp = sum.header?.competitions?.[0], cs = comp?.competitors || [], T = ['home', 'away'].map(w => cs.find(c => c.homeAway === w)), nm = T.map(t => t?.team?.displayName), ids = T.map(t => String(t?.team?.id ?? '')), st = comp?.status || {};
  const box = {}, byName = new Map(), out = [], cur = { hs: 0, as: 0, first: 0, reds: [0, 0], cor: [0, 0], h1: undefined }, live = () => ({ g: 0, a: 0, sh: 0, sot: 0, yc: 0, off: 0 });
  const R = (sum.rosters || []).flatMap(t => (t.roster || []).map(p => ({ p, id: String(p.athlete?.id ?? ''), name: p.athlete?.displayName }))).filter(x => x.id);
  for (const x of R) { byName.set(x.name, x.id); if (x.p.starter) box[x.id] = live(); }
  const who = (q, i) => { const a = q.participants?.[i]?.athlete; return a && (a.id ? String(a.id) : byName.get(a.displayName)); }, add = (id, k) => { if (id) { box[id] ||= live(); box[id][k]++; } };
  const push = sec => out.push({ sec, hs: cur.hs, as: cur.as, first: cur.first, reds: [...cur.reds], cor: [...cur.cor], ...(cur.h1 ? { h1: cur.h1 } : {}), box: JSON.parse(JSON.stringify(box)) });
  const plays = new Map(); for (const q of [...(sum.commentary || []).map(c => c.play), ...(sum.keyEvents || [])]) if (q?.id) plays.set(String(q.id), { ...plays.get(String(q.id)), ...q }); // key events name players by id
  const L = [...plays.values()].filter(q => (q.period?.number ?? 9) <= 2 && !q.shootout).map(q => ({ q, sec: secs(q.period.number, q.clock?.displayValue) })).sort((a, b) => a.sec - b.sec);
  if (L.length || st.type?.state === 'in') push(0);
  for (const { q, sec } of L) {
    const ty = String(q.type?.text || ''), tm = q.team?.id ? ids.indexOf(String(q.team.id)) : nm.indexOf(q.team?.displayName), own = /own goal/i.test(ty);
    if (sec >= H1 * 60 && !cur.h1) { cur.h1 = [cur.hs, cur.as]; push(H1 * 60); }
    if (q.scoringPlay) { if (tm < 0) continue; if (tm) cur.as++; else cur.hs++; cur.first ||= tm + 1; if (!own) { const p = who(q, 0); add(p, 'g'); add(p, 'sh'); add(p, 'sot'); if (/assisted by/i.test(q.text || '')) add(who(q, 1), 'a'); } }
    else if (/^shot|penalty.*(sav|miss)/i.test(ty)) { const p = who(q, 0); add(p, 'sh'); if (/on target|sav/i.test(ty)) add(p, 'sot'); }
    else if (/yellow|red card/i.test(ty)) { const p = who(q, 0); if (p) { box[p] ||= live(); box[p].yc = 1; if (/red/i.test(ty)) box[p].off = 1; } if (/red/i.test(ty) && tm >= 0) cur.reds[tm]++; }
    else if (/^corner/i.test(ty)) { const c = String(q.text || '').match(/^Corner,\s*(.+?)\.\s/)?.[1], i = nm.indexOf(c); if (i < 0) continue; cur.cor[i]++; }
    else if (/^substitution/i.test(ty)) { const a = who(q, 0), b = who(q, 1); if (a) box[a] ||= live(); if (b && box[b]) box[b].off = 1; }
    else continue;
    push(sec);
  }
  if (!out.length) return out;
  // now: ESPN's own totals
  const per = Number(st.period) || 1, done = st.type?.completed || per > 2, half = /half/i.test(st.type?.name || '') && per <= 1 || /halftime/i.test(st.type?.name || ''), sec = done ? LEN * 60 : half ? H1 * 60 : Math.max(secs(per, st.displayClock), out.at(-1).sec);
  const ls = T.map(t => (t?.linescores || []).map(x => Number(x.displayValue))), last = { ...out.at(-1), sec };
  if (ls.every(l => l.length)) { const f = l => l.slice(0, 2).reduce((a, b) => a + (b || 0), 0); last.hs = f(ls[0]); last.as = f(ls[1]); if (sec >= H1 * 60) last.h1 = [ls[0][0] || 0, ls[1][0] || 0]; } else if (per <= 2 && T.every(t => t?.score != null)) { last.hs = Number(T[0].score) || 0; last.as = Number(T[1].score) || 0; if (sec >= H1 * 60) last.h1 = cur.h1 || (half ? [last.hs, last.as] : undefined); }
  if (last.hs + last.as > 0 && !last.first) last.first = !last.as ? 1 : !last.hs ? 2 : 3;
  const co = ['home', 'away'].map(w => (sum.boxscore?.teams || []).find(t => t.homeAway === w)?.statistics?.find(x => x.name === 'wonCorners')?.displayValue); if (per <= 2 && co.every(x => x != null)) last.cor = co.map(Number);
  if (per <= 2) { last.box = {}; for (const { p, id } of R) if (played(p) && (p.stats || []).length) last.box[id] = boxStats(p); else if (box[id]) last.box[id] = box[id]; }
  out.push(last); return out;
}
const flag = x => x === true || (typeof x === 'object' && !!x?.didSub), played = p => !!p.starter || flag(p.subbedIn);
// one player's line in ESPN's roster
export function boxStats(p) { const v = Object.fromEntries((p.stats || []).map(x => [x.name, Number(x.value) || 0])); return { g: v.totalGoals || 0, a: v.goalAssists || 0, sh: v.totalShots || 0, sot: v.shotsOnTarget || 0, yc: v.yellowCards || v.redCards ? 1 : 0, off: flag(p.subbedOut) || v.redCards ? 1 : 0 }; }
// rows for sim_box: everyone who was on the pitch, with the minutes he got
export function boxRows(sum) {
  const at = q => { const m = String(q?.clock?.displayValue ?? '').match(/\d+/); return m ? Math.min(95, Number(m[0])) : null; };
  return (sum.rosters || []).flatMap(t => (t.roster || []).filter(p => p.athlete?.id && played(p)).map(p => { const s = at((p.plays || []).find(q => q.substitution)), { off, ...st } = boxStats(p);
    return { team_id: String(t.team.id), team: t.team.displayName, player_id: String(p.athlete.id), name: p.athlete.displayName, pos: p.position?.abbreviation ?? null, starter: !!p.starter, stats: { min: Math.max(1, p.starter ? s ?? 95 : 95 - (s ?? 80)), ...st } }; }));
}
// the line-ups once they're out (about an hour before the start): { home: { starts, squad }, away } or null
export function lineups(sum, m) {
  const f = name => { const t = (sum.rosters || []).find(x => x.team?.displayName === name), l = (t?.roster || []).filter(p => p.athlete?.id).map(p => ({ id: String(p.athlete.id), name: p.athlete.displayName, pos: p.position?.abbreviation, s: !!p.starter })); return { starts: l.filter(p => p.s), squad: l.filter(p => !p.s) }; }, x = { home: f(m.home), away: f(m.away) };
  return x.home.starts.length === 11 && x.away.starts.length === 11 ? x : null;
}
// a finished match as a one-game "simulation", to grade picks the way the model counts them
export function realRes(x) { const n = x.box.length, res = { n: 1, hs: [x.hs], as: [x.as], h1h: [x.h1?.[0] ?? 0], h1a: [x.h1?.[1] ?? 0], first: [x.first ?? 0], ch: [x.cor?.[0] ?? 0], ca: [x.cor?.[1] ?? 0], stat: {}, play: new Uint8Array(n).fill(1), index: new Map(x.box.map((b, i) => [String(b.player_id), i])) }; for (const s of STATS) res.stat[s] = x.box.map(b => Number(b.stats?.[s]) || 0); return res; }
export const toJSON = g => JSON.parse(JSON.stringify(g, (k, v) => (typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : v)));
export const fromJSON = j => j && ({ ...j, league: 'soccer' });
