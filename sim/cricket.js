// BetSim cricket model (T20 and one-day matches). A plain ES module with no dependencies; the app loads it with its tables
// (cricket-tables.json), which hold how often each ball goes for 0, 1, 2, 3, 4, 5, 6 or 7+ runs or takes a wicket, by the stage of the
// innings, the wickets down and, in a chase, the runs needed an over. They come from real ball-by-ball records (Cricsheet, ODC-By).
// Nothing is simulated at random: every score an innings can end on is worked out ball by ball with its exact chance.
// The model never sets a price. Before a match it is tuned so its chance of each side winning is the market's own, so what it adds is
// the rest: likely scores, and how that chance moves as the match goes on. Everything it says is an estimate.
const RUNS = [0, 1, 2, 3, 4, 5, 6, 7], W = 8;
// constants fitted on matches before 2025, tested on 2025-26 (sim/README.md). sd1: how far a first innings strays from par beyond
// luck ball by ball (the pitch, the day); sd: the same for the rest of a chase; pitch: how much of a big first innings was the pitch;
// chase: the chasing side's edge; form: how much an innings' start says about its rest.
export const FIT = {
  T20: { sd1: 0.2, sd: 0.034, pitch: 0.488, chase: 0.139, form: 0.35 },
  ODI: { sd1: 0.2, sd: 0.087, pitch: 0.362, chase: -0.036, form: 0.35 },
};
// typical first innings, 2025-26 results: by competition where it's known, else by the kind of match
export function parScore(m) {
  const comp = String(m.comp || ''), w = !!m.women;
  if (m.fmt === 'ODI') return w ? 240 : m.top ? 256 : 243;
  if (/indian premier|\bipl\b/i.test(comp) && !w) return 192;
  if (/pakistan super/i.test(comp)) return 180;
  if (/big bash/i.test(comp)) return w ? 145 : 165;
  return w ? (m.top ? 145 : 128) : m.top ? 168 : /t20i|tour of|cup|qualif/i.test(comp) ? 150 : 165;
}
// a side's edge t: more runs and fewer wickets every ball (t < 0: the other way)
const VAL = [-0.35, 0, 0.3, 0.45, 0.75, 0.75, 1.05, 1.05, -1.0];
function tilt(p, t) { if (!t) return p; const q = new Float64Array(9); let s = 0; for (let i = 0; i < 9; i++) s += q[i] = p[i] * Math.exp(t * VAL[i]); for (let i = 0; i < 9; i++) q[i] /= s; return q; }
const phase = (T, left, max) => { const l = left * T.max / max; return l > T.ph[0] ? 0 : l > T.ph[1] ? 1 : l > T.ph[2] ? 2 : l > T.ph[3] ? 3 : 4; };
const bin = (T, r) => { let i = 0; while (i < T.rr.length && r >= T.rr[i]) i++; return i; };

// First innings (or the side setting the target): chance of every final score from here
export function finals(T, { left, wkts = 0, runs = 0, max = T.max }, t = 0) {
  const size = runs + Math.min(left * 7, Math.round(max * (max > 150 ? 1.7 : 2.8))) + 1, P = Array.from({ length: 5 }, (_, p) => Array.from({ length: 5 }, (_, w) => tilt(T.first[p][w], t)));
  let cur = Array.from({ length: 11 }, () => new Float64Array(size)); cur[wkts][runs] = 1; let hi = runs;
  for (let l = left; l > 0; l--) {
    const nx = Array.from({ length: 11 }, () => new Float64Array(size)), ph = P[phase(T, l, max)]; nx[10].set(cur[10]);
    for (let w = wkts; w < 10; w++) { const c = cur[w], q = ph[w >> 1], a = nx[w], d = nx[w + 1];
      for (let s = runs; s <= hi; s++) { const x = c[s]; if (x < 1e-12) continue; d[s] += x * q[W]; for (let r = 0; r < 8; r++) { const z = s + r; if (z < size) a[z] += x * q[r]; else a[size - 1] += x * q[r]; } } }
    cur = nx; hi = Math.min(size - 1, hi + 7);
  }
  const out = new Float64Array(size); for (const c of cur) for (let s = 0; s < size; s++) out[s] += c[s];
  return out;
}
// A chase: win(left, wkts, need) for every state up to `need`, worked back from the last ball. A tie counts half (a super over).
export function chaseTable(T, need, left, max = T.max, t = 0) {
  const N = need + 1, P = T.chase.map((a) => a.map((b) => b.map((p) => tilt(p, t)))), out = new Array(left + 1);
  let next = Array.from({ length: 11 }, () => { const x = new Float64Array(N); x[0] = 1; if (N > 1) x[1] = 0.5; return x; }); out[0] = next; // nobody left to bowl: one short is a tie
  const allOut = next[10];
  for (let l = 1; l <= left; l++) {
    const cur = new Array(11), ph = P[phase(T, l, max)]; cur[10] = allOut;
    const bins = new Uint8Array(N); for (let n = 1; n < N; n++) bins[n] = bin(T, n / l * 6);
    for (let w = 9; w >= 0; w--) { const v = new Float64Array(N), a = next[w], d = next[w + 1]; v[0] = 1;
      for (let n = 1; n < N; n++) { const q = ph[bins[n]][w >> 1]; let x = q[W] * d[n]; for (let r = 0; r < 8; r++) x += q[r] * (r >= n ? 1 : a[n - r]); v[n] = x; }
      cur[w] = v; }
    out[l] = next = cur;
  }
  return out;
}
export const mean = (d) => { let m = 0; for (let i = 0; i < d.length; i++) m += i * d[i]; return m; };
export const quant = (d, q) => { let a = 0; for (let i = 0; i < d.length; i++) { a += d[i]; if (a >= q) return i; } return d.length - 1; };
const Z = [-1.732, 0, 1.732], ZW = [1 / 6, 2 / 3, 1 / 6]; // three-point average over a normal

// how much better than par a finished first innings was, in tilt units (par: mean score at each tilt)
const curves = new WeakMap();
function parCurve(T, max) { let c = curves.get(T); if (!c) curves.set(T, c = new Map()); if (!c.has(max)) { const x = []; for (let t = -1.2; t <= 1.21; t += 0.2) x.push([t, mean(finals(T, { left: max, max }, t))]); c.set(max, x); } return c.get(max); }
export function tiltFor(T, score, max = T.max) { const c = parCurve(T, max); if (score <= c[0][1]) return c[0][0]; for (let i = 1; i < c.length; i++) if (score <= c[i][1]) { const [a, x] = c[i - 1], [b, y] = c[i]; return a + (b - a) * (score - x) / (y - x); } return c.at(-1)[0]; }

// A chase from its first ball, for every target at once: worked out once per format on a grid of edges, then read off
const GRID = Array.from({ length: 13 }, (_, i) => -1.2 + i * 0.2), starts = new WeakMap(), topNeed = (max) => Math.round(max * (max > 150 ? 1.45 : 2.45));
function startGrid(T, max) { let c = starts.get(T); if (!c) starts.set(T, c = new Map()); if (!c.has(max)) c.set(max, GRID.map((t) => chaseTable(T, topNeed(max), max, max, t)[max][0])); return c.get(max); }
function fromStart(T, need, max, t) { const g = startGrid(T, max), x = Math.min(11.999, Math.max(0, (t + 1.2) / 0.2)), i = Math.floor(x), n = Math.min(need, topNeed(max)), a = g[i][n], b = g[i + 1][n]; return a + (b - a) * (x - i); }
const afterFirst = (T, F, score, max, par) => par + F.pitch * (tiltFor(T, score, max) - par) + F.chase;

// The chasing side's chance from here. par: this match's typical first innings as a tilt; edge: the chasing side's edge
export function chaseChance(T, F, { need, left, wkts, target, max = T.max }, par = 0, edge = 0) {
  if (need <= 0) return 1; if (left <= 0 || wkts >= 10) return need === 1 ? 0.5 : 0; if (need > left * 7) return 0;
  // a big first innings says something about the pitch as well as the side that made it
  const t = afterFirst(T, F, target - 1, max, par) + edge;
  if (left === max && wkts === 0) return Z.reduce((a, z, i) => a + ZW[i] * fromStart(T, need, max, t + z * F.sd), 0);
  let p = 0; for (let i = 0; i < 3; i++) p += ZW[i] * chaseTable(T, need, left, max, t + Z[i] * F.sd * Math.sqrt(left / max))[left][wkts][need];
  return p;
}
// the first innings' score from here, with what isn't known about the day spread in
function spread(T, F, st, t) { let out = null; const k = Math.sqrt(st.left / (st.max || T.max)); for (let i = 0; i < 3; i++) { const d = finals(T, st, t + Z[i] * F.sd1 * k); out ??= new Float64Array(d.length); for (let s = 0; s < d.length; s++) out[s] += ZW[i] * d[s]; } return out; }
const held = (T, F, d, par, e2, max) => { let w = 0; for (let s = 0; s < d.length; s++) if (d[s] > 1e-9) w += d[s] * (1 - chaseChance(T, F, { need: s + 1, left: max, wkts: 0, target: s + 1, max }, par, e2)); return w; };
// Before the match: { first: chance the side batting first wins, d1: the chances of each first-innings score }
export function match(T, F, par, e1, e2, max = T.max) { const d1 = spread(T, F, { left: max, max }, par + e1); return { first: held(T, F, d1, par, e2, max), d1 }; }
// Tune the sides' edges so that side A's chance (either side may bat first) is the market's. Returns A's edge; B's is minus that.
export function tuneEdge(T, F, pA, par = 0, max = T.max) {
  let lo = -0.9, hi = 0.9; const at = (e) => (match(T, F, par, e, -e, max).first + 1 - match(T, F, par, -e, e, max).first) / 2;
  // the chance is close to a straight line in the edge, so stepping along it takes three or four tries
  let a = 0, fa = 0.5 - pA, b = pA > 0.5 ? 0.15 : -0.15, fb = at(b) - pA;
  for (let i = 0; i < 5 && Math.abs(fb) > 0.002 && fb !== fa; i++) { const c = Math.max(lo, Math.min(hi, b - fb * (b - a) / (fb - fa))); a = b; fa = fb; b = c; fb = at(b) - pA; }
  return b;
}
// The chance the side batting now wins, from the state of the match. s: { first, runs, wkts, left, max, target }; edge: the batting side's
export function liveChance(T, F, s, par, edge) {
  const max = s.max || T.max;
  if (!s.first) return chaseChance(T, F, { need: s.target - s.runs, left: s.left, wkts: s.wkts, target: s.target, max }, par, edge);
  return held(T, F, projection(T, F, s, par, edge), par, -edge, max);
}
// Where a first innings in progress may end: what it has shown so far counts for a share of what's left
export function projection(T, F, s, par, edge) {
  const max = s.max || T.max, seen = 1 - s.left / max, st = { left: s.left, wkts: s.wkts, runs: s.runs, max }, t = par + edge;
  const form = seen > 0.08 ? F.form * seen * (tiltFor(T, mean(finals(T, st, t)), max) - t) : 0;
  return spread(T, F, st, t + form);
}
// Chance the two innings together pass `line`, whichever side bats first: the chase's own score distribution at a spread of targets
export function overChance(T, F, par, e, line, max = T.max) {
  let p = 0;
  for (const s of [e, -e]) { const d1 = spread(T, F, { left: max, max }, par + s), n = 12; for (let k = 0; k < n; k++) { const a = quant(d1, (k + 0.5) / n); p += passes(T, F, a, line - a, max, afterFirst(T, F, a, max, par) - s) / n / 2; } }
  return p;
}
// chance a chase of first + 1 scores more than `more` runs before it wins or ends
function passes(T, F, first, more, max, t) {
  if (more < 0) return 1; const need = first + 1, stop = Math.floor(more) + 1;
  // a chase ends when the target is reached, so the last hit can carry it at most 6 past
  const P = T.chase.map((a) => a.map((b) => b.map((p) => tilt(p, t)))), size = need + 7; if (stop >= size) return 0;
  let cur = Array.from({ length: 10 }, () => new Float64Array(need)), done = new Float64Array(size); cur[0][0] = 1;
  for (let l = max; l > 0; l--) { const nx = Array.from({ length: 10 }, () => new Float64Array(need)), ph = P[phase(T, l, max)];
    for (let w = 0; w < 10; w++) for (let s = 0; s < need; s++) { const x = cur[w][s]; if (x < 1e-10) continue; const q = ph[bin(T, (need - s) / l * 6)][w >> 1]; if (w < 9) nx[w + 1][s] += x * q[W]; else done[s] += x * q[W]; for (let r = 0; r < 8; r++) { const z = s + r; if (z >= need) done[Math.min(size - 1, z)] += x * q[r]; else nx[w][z] += x * q[r]; } }
    cur = nx; }
  for (const c of cur) for (let s = 0; s < need; s++) done[s] += c[s];
  let p = 0; for (let s = stop; s < size; s++) p += done[s]; return p;
}
