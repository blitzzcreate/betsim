// BetSim baseball model. Plays a game out batter by batter: the batting order against the starting pitcher and then the bullpen, runners
// moving up the way they do in real games, extra innings with a runner on second, no bottom of the ninth when the home side leads.
// Like the other models it never sets a price: calibrate() makes the chances of the winner, the total and the main player lines the
// market's own, so what the model adds is how picks move together and how chances change during a game. Constants: sim/README.md.
import { rng, chance as M_chance, jointChance as M_joint, jointEst, safeJoint, NEVER } from './nba.js';
import { pnorm } from './nbaprep.js';
export { pnorm };
export const chance = M_chance, jointChance = M_joint, LEAGUE = 'mlb';
const clamp = (x, a, b) => Math.max(a, Math.min(b, x)), logit = p => Math.log(p / (1 - p));

// league averages per batter faced, and how runners move, from every play of the 2026 season (2,362 games)
export const LG = { k: 0.2216, bb: 0.1004, s1: 0.1425, d2: 0.0408, t3: 0.0037, hr: 0.0305 };
export const FIT = {
  hbp: 0.135, err: 0.0124, air: 0.538,        // walks that are hit batters; balls in play that end in an error; outs in the air
  dp: 0.418, fc: 0.51, g3: 0.54, g2: 0.71,    // ground outs: double play, the lead runner out instead, runner scores from third, moves up to third
  a3: 0.61, a2: 0.22,                         // fly outs: scores from third, moves up to third
  s2: [0.5, 0.79], s13: [0.27, 0.36],         // single: scores from second, first to third (fewer than two outs / two outs)
  d1: [0.31, 0.48],                           // double: scores from first
  sb: 0.05, cs: 0.027, adv: 0.027,           // before each batter: steal of second, caught or picked off, wild pitch / passed ball / balk
  bf: 22.6, bfSd: 2.7, early: 0.055, hook: 0.95, // batters a starter faces, short starts, and how much sooner he goes for each run past three
  day: 0.13, both: 0.05, earned: 0.97, sub: 0.06, tired: 1.03,      // how much a side's hitting swings from day to day, on its own and with the other side's (park, weather);
  // a starter being replaced, for each inning from the seventh; hitting against a starting pitcher the third time through and later
};
export const STATS = ['h', 'tb', 'hr', 'rbi', 'r', 'bb', 'k', 'sb', 's1', 'd2', 't3', 'pk', 'po', 'ph', 'pbb', 'per'];
const MARKS = [1, 3, 5, 7];                   // innings with markets of their own

// a batter against a pitcher: chance to reach, what kind when he does, chance an out is a strikeout
function matchup(b, p) {
  const v = [b.bb * p.bb, b.s1 * p.h, b.d2 * p.h, b.t3 * p.h, b.hr * p.hr], on = v.reduce((a, c) => a + c, 0), k = b.k * p.k, s = Math.max(1, (on + k) / 0.86), c = []; let q = 0; for (const x of v) c.push(q += x / on);
  return { odds: (on / s) / (1 - on / s), c, k: Math.min(0.95, (k / s) / (1 - on / s)) };
}
// game: { home, away: { off, bat: [9 batters], sp, pen }, playoff }. opts.from: see states()
export function simulate(game, n = 5000, opts = {}) {
  const r = rng(opts.seed ?? 7), T = [game.home, game.away], f = opts.from?.inn ? opts.from : null, index = new Map(); let ti = 0; for (const t of T) { for (const b of t.bat) index.set(b.id, ti++); index.set(t.sp.id, ti++); }
  const I = k => new Int16Array(k), out = { n, hs: I(n), as: I(n), inn: Object.fromEntries(MARKS.map(m => [m, [I(n), I(n)]])), stat: {}, index }; for (const s of STATS) out.stat[s] = I(n * ti);
  const S = out.stat, F = FIT, gauss = () => { let u = 0; while (!u) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); };
  const M = T.map((t, s) => [T[1 - s].sp, T[1 - s].pen].map(p => t.bat.map(b => matchup(b, p)))), base = [0, 10], pj = [9, 19];
  const pos = T.map(t => new Map(t.bat.map((b, i) => [b.id, i]))), gone0 = T.map((t, s) => t.bat.map(b => !!f?.box?.[b.id]?.off)), gone = [[], []], box0 = f?.box ? [...index].map(([id, j]) => [j, f.box[id]]).filter(x => x[1]) : [];
  const sc = [0, 0], nx = [0, 0], bf = [0, 0], inSp = [true, true], lim = [0, 0], al = [0, 0], form = [1, 1], B = [0, 0, 0]; let outs = 0, row = 0;
  for (let g = 0; g < n; g++) {
    for (let s = 0; s < 2; s++) for (let i = 0; i < 9; i++) gone[s][i] = gone0[s][i];
    row = g * ti; sc[0] = f?.hs || 0; sc[1] = f?.as || 0; const w = gauss() * F.both;
    for (let s = 0; s < 2; s++) { nx[s] = f?.next?.[s] || 0; bf[s] = f?.bf?.[s] || 0; inSp[s] = f?.sp ? !!f.sp[s] : true; al[s] = f?.box?.[T[s].sp.id]?.per || 0; form[s] = T[s].off * Math.exp(F.day * gauss() + w);
      lim[s] = r() < F.early ? 3 + r() * 12 : T[s].sp.bf + F.bfSd * gauss(); }
    for (const [j, b] of box0) for (const k of STATS) if (b[k]) S[k][row + j] = b[k];
    let inn = f?.inn || 1, h = f?.half || 0, first = !!f; for (const m of MARKS) for (let s = 0; s < 2; s++) if (inn > m || f && inn === m && h > 1 - s) { let x = 0; const l = f?.inns?.[s] || []; for (let i = 0; i < m; i++) x += l[i] || 0; out.inn[m][s][g] = x; }
    for (; inn < 30; inn++, h = 0) {
      for (; h < 2; h++) {
        const s = h ? 0 : 1, d = 1 - s; if (h && inn >= 9 && sc[0] > sc[1]) continue;
        if (inn > 6 && !first) for (let i = 0; i < 9; i++) if (r() < F.sub) gone[s][i] = true;
        outs = 0; B[0] = B[1] = B[2] = 0; const X = base[s], P = row + pj[d], id = i => (i > 0 && i < 10 && !gone[s][i - 1] ? row + X + i - 1 : -1);
        if (first) { first = false; outs = f.outs || 0; for (let i = 0; i < 3; i++) { const q = f.bases?.[i]; B[i] = q ? (pos[s].has(String(q)) ? pos[s].get(String(q)) + 1 : 10) : 0; } if (outs >= 3) { if (h) { if (inn >= 9 && sc[0] !== sc[1]) break; } continue; } }
        else { if (inn > 9 && !game.playoff) B[1] = 11; if (inSp[d] && bf[d] >= lim[d] - 2) inSp[d] = false; }
        const home = (i, bat, rbi) => { sc[s]++; const j = id(i); if (j >= 0) S.r[j]++; if (rbi && bat >= 0) S.rbi[bat]++; if (inSp[d]) { if (i !== 11 && i !== 12 && r() < F.earned) S.per[P]++; al[d]++; if (al[d] > 3) lim[d] -= F.hook; } };
        while (outs < 3) {
          if (B[0] | B[1] | B[2]) {
            const u = r(), q = B[0]; if (q && !B[1]) { const sb = q < 10 ? T[s].bat[q - 1].sb : F.sb; if (u < sb) { B[1] = q; B[0] = 0; const j = id(q); if (j >= 0) S.sb[j]++; } else if (u < sb + F.cs) { B[0] = 0; outs++; if (inSp[d]) S.po[P]++; if (outs > 2) break; } }
            if (r() < F.adv) { if (B[2]) home(B[2], -1, false); B[2] = B[1]; B[1] = B[0]; B[0] = 0; }
          }
          if (h && inn >= 9 && sc[0] > sc[1]) break;
          if (inSp[d] && bf[d] >= lim[d]) inSp[d] = false;
          const sp = inSp[d], i = nx[s]; nx[s] = (i + 1) % 9; bf[d]++; const m = M[s][sp ? 0 : 1][i], o = m.odds * form[s] * (sp && bf[d] > 18 ? F.tired : 1), me = i + 1, bj = id(me); let u = r();
          if (u < o / (1 + o)) {
            u = r(); const c = m.c, two = outs === 2 ? 1 : 0;
            if (u < c[0]) { if (r() > F.hbp) { if (bj >= 0) S.bb[bj]++; if (sp) S.pbb[P]++; } if (B[0]) { if (B[1]) { if (B[2]) home(B[2], bj, true); B[2] = B[1]; } B[1] = B[0]; } B[0] = me; }
            else {
              if (bj >= 0) S.h[bj]++; if (sp) S.ph[P]++; if (B[2]) { home(B[2], bj, true); B[2] = 0; }
              if (u < c[1]) { if (bj >= 0) { S.s1[bj]++; S.tb[bj]++; } if (B[1]) { if (r() < F.s2[two]) home(B[1], bj, true); else B[2] = B[1]; B[1] = 0; } if (B[0]) { if (!B[2] && r() < F.s13[two]) B[2] = B[0]; else B[1] = B[0]; } B[0] = me; }
              else if (u < c[2]) { if (bj >= 0) { S.d2[bj]++; S.tb[bj] += 2; } if (B[1]) home(B[1], bj, true); if (B[0]) { if (r() < F.d1[two]) home(B[0], bj, true); else B[2] = B[0]; } B[0] = 0; B[1] = me; }
              else { if (B[1]) home(B[1], bj, true); if (B[0]) home(B[0], bj, true); B[0] = B[1] = 0;
                if (u < c[3]) { if (bj >= 0) { S.t3[bj]++; S.tb[bj] += 3; } B[2] = me; } else { if (bj >= 0) { S.hr[bj]++; S.tb[bj] += 4; } home(me, bj, true); } }
            }
          } else if (r() < m.k) { outs++; if (bj >= 0) S.k[bj]++; if (sp) { S.pk[P]++; S.po[P]++; } }
          else if (r() < F.err) { if (B[2]) home(B[2], -1, false); B[2] = B[1]; B[1] = B[0]; B[0] = 12; }
          else if (r() < F.air) { if (outs < 2) { if (B[2] && r() < F.a3) { home(B[2], bj, true); B[2] = 0; } if (B[1] && !B[2] && r() < F.a2) { B[2] = B[1]; B[1] = 0; } } outs++; if (sp) S.po[P]++; }
          else {
            if (outs < 2 && B[0] && r() < F.dp) { const last = outs === 1; if (!last) { if (B[2]) { home(B[2], -1, false); B[2] = 0; } B[2] = B[1]; B[1] = 0; } B[0] = 0; outs += 2; if (sp) S.po[P] += 2; }
            else { if (outs < 2) { if (B[2] && r() < F.g3) { home(B[2], bj, true); B[2] = 0; }
                if (B[0]) { const lead = B[0]; if (B[1] && !B[2]) { B[2] = B[1]; B[1] = 0; } if (r() < F.fc || B[1]) B[0] = me; else { B[1] = lead; B[0] = 0; } } else if (B[1] && !B[2] && r() < F.g2) { B[2] = B[1]; B[1] = 0; } }
              outs++; if (sp) S.po[P]++; }
          }
          if (h && inn >= 9 && sc[0] > sc[1]) break;
        }
      }
      if (inn < 8 && inn & 1) { out.inn[inn][0][g] = sc[0]; out.inn[inn][1][g] = sc[1]; }
      if (inn >= 9 && sc[0] !== sc[1]) break;
    }
    out.hs[g] = sc[0]; out.as[g] = sc[1];
  }
  return out;
}

// ---------- picks ----------
export function legHits(res, leg) {
  const n = res.n, hit = new Uint8Array(n), ou = v => (v === leg.point ? 2 : (v > leg.point) === (leg.side === 'over') ? 1 : 0);
  if (leg.kind === 'prop') { const j = res.index.get(String(leg.player)), ti = res.index.size; if (j == null) return null; const A = leg.stats.map(s => res.stat[s]); for (let g = 0; g < n; g++) { let v = 0; for (const a of A) v += a[g * ti + j]; hit[g] = ou(v); } return hit; }
  const [H, A] = leg.inn ? res.inn[leg.inn] : [res.hs, res.as];
  for (let g = 0; g < n; g++) {
    const h = H[g], a = A[g], d = leg.side === 'home' ? h - a : a - h;
    hit[g] = leg.kind === 'ml' ? (h === a ? 2 : d > 0 ? 1 : 0) : leg.kind === 'res3' ? (leg.side === 'draw' ? h === a : d > 0) ? 1 : 0 : leg.kind === 'spread' ? (d + leg.point > 0 ? 1 : d + leg.point === 0 ? 2 : 0) : ou(leg.kind === 'total' ? h + a : leg.team === 'home' ? h : a);
  }
  return hit;
}
const PROP = { batter_hits: ['h'], batter_total_bases: ['tb'], batter_home_runs: ['hr'], batter_rbis: ['rbi'], batter_runs_scored: ['r'], batter_walks: ['bb'], batter_strikeouts: ['k'], batter_stolen_bases: ['sb'], batter_singles: ['s1'], batter_doubles: ['d2'], batter_triples: ['t3'],
  batter_hits_runs_rbis: ['h', 'r', 'rbi'], pitcher_strikeouts: ['pk'], pitcher_outs: ['po'], pitcher_hits_allowed: ['ph'], pitcher_walks: ['pbb'], pitcher_earned_runs: ['per'] };
const TUNED = ['batter_hits', 'batter_total_bases', 'batter_home_runs', 'batter_strikeouts', 'batter_walks', 'batter_stolen_bases', 'pitcher_strikeouts', 'pitcher_outs', 'pitcher_hits_allowed', 'pitcher_walks'];
export const MARKETS = ['h2h', 'totals', ...TUNED];
export const SGP_KEYS = /^(h2h|spreads|totals|team_totals|batter_(hits|total_bases|home_runs|rbis|runs_scored|walks|strikeouts|stolen_bases|singles|doubles|triples|hits_runs_rbis)|pitcher_(strikeouts|outs|hits_allowed|walks|earned_runs))$|^(h2h|h2h_3_way|spreads|totals|team_totals)_1st_[1357]_innings$/;
export const CHART = { batter_hits: ['h', 'hits'], batter_total_bases: ['tb', 'total bases'], batter_home_runs: ['hr', 'home runs'], batter_rbis: ['rbi', 'RBIs'], batter_runs_scored: ['r', 'runs'], batter_walks: ['bb', 'walks'], batter_strikeouts: ['k', 'strikeouts'], batter_hits_runs_rbis: ['hrr', 'hits + runs + RBIs'],
  pitcher_strikeouts: ['pk', 'strikeouts'], pitcher_outs: ['po', 'outs'], pitcher_hits_allowed: ['ph', 'hits allowed'], pitcher_walks: ['pbb', 'walks'], pitcher_earned_runs: ['per', 'earned runs'] };
const baseKey = k => String(k || '').replace(/_alternate(?=$|_1st_\d_innings$)/, '').replace(/^alternate_/, '');

// names: batters and pitchers apart (Ohtani is both)
class Names extends Map { constructor() { super(); this.p = new Map(); } }
export function playerIndex(game) { const ix = new Names(); for (const side of ['home', 'away']) { for (const b of game[side].bat) if (b.name) ix.set(pnorm(b.name), { id: b.id, side }); const p = game[side].sp; if (p.name) ix.p.set(pnorm(p.name), { id: p.id, side }); } return ix; }
export function legFor(o, m, ix) {
  const inn = Number((String(o.market_key).match(/_1st_(\d)_innings$/) || [])[1]) || null, k = baseKey(o.market_key).replace(/_1st_\d_innings$/, ''), lab = String(o.label || ''), pt = o.point == null ? null : Number(o.point); if (inn && !MARKS.includes(inn)) return null;
  const side = lab === m.home ? 'home' : lab === m.away ? 'away' : null, ou = /^(over|yes)$/i.test(lab) ? 'over' : /^(under|no)$/i.test(lab) ? 'under' : null, team = o.player === m.home ? 'home' : o.player === m.away ? 'away' : null, at = inn ? { inn } : {};
  if (k === 'h2h') return side ? { kind: 'ml', side, ...at } : null;
  if (k === 'h2h_3_way') return side || /^(draw|tie)$/i.test(lab) ? { kind: 'res3', side: side || 'draw', ...at } : null;
  if (k === 'spreads') return side && pt != null ? { kind: 'spread', side, point: pt, ...at } : null;
  if (k === 'totals') return ou && pt != null ? { kind: 'total', side: ou, point: pt, ...at } : null;
  if (k === 'team_totals') return ou && team && pt != null ? { kind: 'team_total', team, side: ou, point: pt, ...at } : null;
  if (inn || !PROP[k] || !ou) return null;
  const who = (/^pitcher/.test(k) ? ix?.p : ix)?.get(pnorm(o.player)); if (!who) return null;
  return { kind: 'prop', player: who.id, stats: PROP[k], stat: k === 'batter_hits_runs_rbis' ? 'hrr' : PROP[k][0], side: ou, point: pt ?? 0.5 };
}

// ---------- the model of one game ----------
const PRIOR = { k: 60, bb: 120, s1: 450, d2: 400, t3: 900, hr: 180 }, PP = { k: 70, bb: 180, h: 700, hr: 900 }, PL = { k: 0.219, bb: 0.0885, h: 0.186, hr: 0.03 };
const ORDER = [1.04, 1.06, 1.08, 1.06, 1.02, 0.98, 0.95, 0.92, 0.89]; // an unknown batter, by his place in the order
function batter(f, i) {
  const a = f?.avg, gp = Number(f?.gp) || 0, PA = (a?.pa || 0) * gp * 1.02, x = k => (a?.[k] || 0) * gp, w = ORDER[i] ?? 1, rate = (v, k) => (v + LG[k] * (k === 'k' ? 2 - w : w) * PRIOR[k]) / (PA + PRIOR[k]), s1 = x('h') - x('d2') - x('t3') - x('hr'), on1 = (s1 + x('bb')) * 0.62;
  return { id: String(f?.id ?? 'x' + i), name: f?.name ?? null, k: rate(x('k'), 'k') * 0.98, bb: (x('bb') * 1.12 + LG.bb * w * PRIOR.bb) / (PA + PRIOR.bb), s1: rate(s1, 's1'), d2: rate(x('d2'), 'd2'), t3: rate(x('t3'), 't3'), hr: rate(x('hr'), 'hr'), sb: clamp((x('sb') + FIT.sb * 25) / (on1 + 25), 0.002, 0.5) };
}
const pit = (t, w = 1) => { const v = k => (t[k] * w + PL[k] * PP[k]) / (t.bf * w + PP[k]) / PL[k]; return { k: v('k'), bb: v('bb'), h: v('h'), hr: v('hr') }; };
const sumP = L => L.reduce((s, f) => { const a = f.avg || {}, gp = Number(f.gp) || 0; s.bf += (a.bf || 0) * gp; s.k += (a.pk || 0) * gp; s.bb += (a.pbb || 0) * gp; s.hr += (a.phr || 0) * gp; s.h += ((a.ph || 0) - (a.phr || 0)) * gp; return s; }, { bf: 0, k: 0, bb: 0, h: 0, hr: 0 });
// opts.lineups: { home: { order: [{ id, name }] x 9 }, away } when posted; opts.probables: { home: { id, name }, away }
export function buildModel(form, m, out = new Set(), now = Date.now(), outs = [], opts = {}) {
  const priced = re => new Set(outs.filter(o => re.test(o.market_key)).map(o => pnorm(o.player))), bp = priced(/^batter_/), pp = priced(/^pitcher_/);
  const side = w => {
    const F = form.filter(f => f.team === m[w]), P = F.filter(f => /p$/.test(f.id)), H = F.filter(f => !/p$/.test(f.id)), L = opts.lineups?.[w]?.order, pr = opts.probables?.[w];
    let nine; if (L?.length === 9) nine = L.map((p, i) => batter(H.find(f => f.id === String(p.id)) ?? { id: String(p.id), name: p.name }, i));
    else {
      const has = f => bp.has(pnorm(f.name)), pool = H.filter(f => !out.has(pnorm(f.name)) && (has(f) || (Number(f.recent) > 0 && (f.avg?.pa || 0) > 1.5))).sort((a, b) => (has(b) - has(a)) || (Number(b.recent) * Number(b.starter_rate) - Number(a.recent) * Number(a.starter_rate))).slice(0, 9);
      if (pool.length < 9) return null; nine = pool.sort((a, b) => (a.avg?.ord ?? 9) - (b.avg?.ord ?? 9)).map(batter);
    }
    const st = P.find(f => pp.has(pnorm(f.name))) ?? (pr && (P.find(f => f.id === pr.id + 'p') ?? { id: pr.id + 'p', name: pr.name })), pen = P.filter(f => f !== st && Number(f.starter_rate) < 0.5), s = st ? sumP([st]) : null, gs = (Number(st?.starter_rate) || 0) * (Number(st?.gp) || 0);
    return { off: 1, bat: nine, sp: { id: String(st?.id ?? w + 'p'), name: st?.name ?? null, ...(s ? pit(s) : { k: 0.97, bb: 1.02, h: 1.01, hr: 1.05 }), bf: clamp(((st?.avg?.sbf ?? FIT.bf) * gs + FIT.bf * 4) / (gs + 4) + (st?.avg?.sbf ? 0.9 : 0), 6, 27) }, pen: pit(sumP(pen)) };
  };
  const home = side('home'), away = side('away'); return home && away ? { league: 'mlb', home, away, playoff: !!m.playoff } : null;
}
const nv = (x, y) => (x > 1 && y > 1 ? (1 / x) / (1 / x + 1 / y) : null);
export function targets(outs, m, ix) {
  const t = { pHome: null, total: null, pOver: null, props: [] }, pr = l => Number(outs.find(o => o.market_key === 'h2h' && o.label === l)?.price); t.pHome = nv(pr(m.home), pr(m.away));
  const pairs = L => L.filter(o => /^(over|yes)$/i.test(o.label)).map(o => ({ o, point: o.point == null ? 0.5 : Number(o.point), p: nv(Number(o.price), Number(L.find(u => /^(under|no)$/i.test(u.label) && u.player === o.player && Number(u.point) === Number(o.point))?.price)) })), near = L => L.sort((a, b) => Math.abs(a.p - 0.5) - Math.abs(b.p - 0.5))[0];
  const T = near(pairs(outs.filter(o => o.market_key === 'totals')).filter(x => x.p)); if (T) { t.total = T.point; t.pOver = T.p; }
  for (const k of TUNED) { const by = new Map(); for (const x of pairs(outs.filter(o => o.market_key === k))) { const p = x.p ?? 0.93 / Number(x.o.price); (by.get(x.o.player) ?? by.set(x.o.player, []).get(x.o.player)).push({ ...x, p }); }
    for (const [name, L] of by) { const leg = legFor({ market_key: k, label: 'Over', player: name, point: near(L).point }, m, ix); if (leg) t.props.push({ leg, p: clamp(near(L).p, 0.01, 0.97), team: (/^pitcher/.test(k) ? ix.p : ix).get(pnorm(name)).side }); } }
  return t;
}
export const ready = t => t.pHome != null && t.total != null;
const LEVER = { h: ['s1', 'd2', 't3'], tb: ['d2', 'hr'], hr: ['hr'], k: ['k'], bb: ['bb'], sb: ['sb'] }, GAIN = { h: 0.45, tb: 0.4, hr: 0.95, k: 0.7, bb: 0.85, sb: 0.95, pk: 0.3, po: 0, ph: 0.2, pbb: 0.6 };
export function calibrate(g, t, opt = {}) {
  const n = opt.n || 1500, steps = opt.steps || (t.props.length ? 14 : 7), tail = t.props.length ? 5 : 1, at = p => logit(clamp(p, 0.01, 0.99)), P = new Map(); for (const s of ['home', 'away']) { for (const b of g[s].bat) P.set(b.id, b); P.set(g[s].sp.id, g[s].sp); }
  for (let i = opt.from || 0; i <= steps; i++) {
    if (opt.stop?.()) { opt.at = i; return g; } // (long tunings can pause between rounds, see game-sim)
    // the players' lines first; the last rounds settle the winner and the total, which come before them
    const last = i > steps - tail, props = t.props.length && !last, r = simulate(g, last ? n * 2 : n, { seed: 11 + i }), damp = i < 3 ? 1 : i < 7 ? 0.65 : 0.45;
    if (props) for (const q of t.props) {
      const e = clamp(at(q.p) - at(chance(legHits(r, q.leg))), -1.2, 1.2), p = P.get(q.leg.player), s = q.leg.stat; if (!p) continue;
      if (s === 'po') { p.bf = clamp(p.bf + e * 1.1 * damp, 6, 32); continue; }
      const f = Math.exp(e * GAIN[s] * damp); if (s === 'pk') p.k = clamp(p.k * f, 0.3, 2.5); else if (s === 'ph') p.h = clamp(p.h * f, 0.5, 1.8); else if (s === 'pbb') p.bb = clamp(p.bb * f, 0.2, 3.5); else for (const k of LEVER[s]) p[k] = clamp(p[k] * f, LG[k] ? LG[k] / 8 : 0.0005, LG[k] ? LG[k] * 5 : 0.7);
    }
    // the winner and the total: both sides' hitting
    const e1 = at(t.pHome) - at(chance(legHits(r, { kind: 'ml', side: 'home' }))), e2 = at(t.pOver) - at(chance(legHits(r, { kind: 'total', side: 'over', point: t.total }))), a = e1 * 0.15 * (last ? 0.75 : damp), b = e2 * 0.13 * (last ? 0.75 : damp);
    g.home.off = clamp(g.home.off * Math.exp(a + b), 0.35, 2.8); g.away.off = clamp(g.away.off * Math.exp(b - a), 0.35, 2.8);
  }
  return g;
}
export const tune = (g, t, o) => calibrate(g, t, o);
export const describe = t => ({ home: Math.round(t.pHome * 1000) / 1000, total: t.total, props: t.props.length });
export function dists(res) {
  const h = a => { const c = []; for (const v of a) c[v] = (c[v] || 0) + 1; return Array.from(c, x => x || 0); }, d = { n: res.n, players: {}, hs: h(res.hs), as: h(res.as) }, ti = res.index.size;
  for (const [id, j] of res.index) { if (/^x|^(home|away)p$/.test(id)) continue; const o = {}, keys = /p$/.test(id) ? ['pk', 'po', 'ph', 'pbb', 'per'] : ['h', 'tb', 'hr', 'rbi', 'r', 'bb', 'k', 'sb', 'hrr']; for (const k of keys) { const c = []; for (let g = 0; g < res.n; g++) { const x = g * ti + j, v = k === 'hrr' ? res.stat.h[x] + res.stat.r[x] + res.stat.rbi[x] : res.stat[k][x]; c[v] = (c[v] || 0) + 1; } o[k] = Array.from(c, x => x || 0); } d.players[id] = o; }
  return d;
}
// The same-game price: the real prices multiplied, brought down by how much more often the picks land together, 2% held back, never above the prices multiplied
export function sgpPrice(res, legs) {
  const hits = legs.map(l => legHits(res, l.leg)); if (hits.some(h => !h)) return null;
  const each = hits.map(chance), exact = jointChance(hits), e = jointEst(hits, each, exact); if (e.never || (hits.length === 2 && e.n < 4)) return { error: NEVER };
  const joint = e.joint, safe = hits.length <= 6 && e.n >= 30 ? joint + Math.sqrt(joint * (1 - joint) / res.n) : safeJoint(e), indep = each.reduce((a, b) => a * b, 1), lift = indep > 0 ? safe / indep : 1, product = legs.reduce((a, l) => a * Number(l.price), 1);
  const price = Math.max(1.01, Math.min(product, (product / Math.max(lift, 1)) * 0.98)), weakest = each.map((c, i) => ({ i, c })).sort((a, b) => a.c - b.c)[0]?.i ?? 0;
  return { price: Math.round(price * 1000) / 1000, product: Math.round(product * 1000) / 1000, joint, lift, each, weakest };
}
export const toJSON = g => JSON.parse(JSON.stringify(g, (k, v) => (typeof v === 'number' ? Math.round(v * 1e5) / 1e5 : v)));
export const fromJSON = j => j && ({ ...j, league: 'mlb' });

// ---------- ESPN ----------
const kind = t => (/^(ball|automatic-ball|hit-by-pitch)/.test(t) ? (/hit-by/.test(t) ? 'hbp' : 'bb') : /^(strike-|automatic-strike|strikeout|bunted-foul|foul-ball)/.test(t) ? 'k' : /single/.test(t) ? 's1' : /double$/.test(t) ? 'd2' : t === 'triple' ? 't3' : t === 'home-run' ? 'hr'
  : /reached-on-error|catchers-inter/.test(t) ? 'e' : /fielders-choice/.test(t) && !/runners/.test(t) ? 'out' : /^(fly|line|pop|foul|bunt-pop|ground|bunt-ground).*out|^sacrifice|double-play|triple-play/.test(t) ? 'out' : /stolen-base/.test(t) ? 'sb' : null);
// seconds don't exist in baseball: ten minutes a half inning, so charts have an even axis
const HALF = 600, clock = (inn, h, outs) => ((inn - 1) * 2 + h + Math.min(3, outs) / 3) * HALF;
export function secs(per) { return Math.max(0, (Number(per) || 1) - 1) * 2 * HALF; }
const sides = sum => { const cs = sum.header?.competitions?.[0]?.competitors || []; return ['home', 'away'].map(w => cs.find(c => c.homeAway === w)); };
const zero = p => (p ? { pk: 0, po: 0, ph: 0, pbb: 0, per: 0 } : { pa: 0, ab: 0, h: 0, tb: 0, hr: 0, rbi: 0, r: 0, bb: 0, k: 0, sb: 0, s1: 0, d2: 0, t3: 0 });
// every plate appearance and what happened on it, in order (steals, wild pitches and lineup changes too)
const results = sum => (sum.plays || []).filter(p => p.type?.type === 'play-result' && p.period?.number).map(p => { const w = Object.fromEntries((p.participants || []).map(x => [x.type, String(x.athlete?.id ?? '')])), id = x => (x?.athlete?.id ? String(x.athlete.id) : 0);
  return { p, k: kind(String(p.alternativeType?.type ?? '')), h: /^b/i.test(p.period.type || '') ? 1 : 0, inn: p.period.number, bat: w.batter, pit: w.pitcher, on: [id(p.onFirst), id(p.onSecond), id(p.onThird)], outs: Number(p.outs) || 0, hs: Number(p.homeScore) || 0, as: Number(p.awayScore) || 0 }; });
// the box score: batters by athlete id, pitchers by athlete id + "p" (one player can be both). Extra-base hits and steals come from the plays.
function box(sum) {
  const out = {}, L = results(sum), bases = new Map();
  for (const t of sum.boxscore?.players || []) for (const q of t.statistics || []) { let first = true; for (const a of q.athletes || []) {
    if (!a.athlete?.id || !a.stats?.length) continue; const v = Object.fromEntries((q.keys || []).map((k, i) => [k, a.stats[i]])), n = k => Number(v[k]) || 0, pit = q.type === 'pitching', id = String(a.athlete.id) + (pit ? 'p' : ''), base = { team_id: String(t.team.id), team: t.team.displayName, name: a.athlete.displayName, off: a.active === false ? 1 : 0 };
    if (pit) { const [i, f] = String(v['fullInnings.partInnings'] ?? '0').split('.').map(Number), po = i * 3 + (f || 0), st = first; first = false; const bf = po + n('hits') + n('walks'); out[id] = { ...base, pos: 'P', starter: st, stats: { bf, po, ph: n('hits'), pbb: n('walks'), pk: n('strikeouts'), phr: n('homeRuns'), per: n('earnedRuns'), ...(st ? { sbf: bf } : {}) } }; }
    else out[id] = { ...base, pos: a.position?.abbreviation ?? null, starter: !!a.starter, ord: Number(a.batOrder) || null, stats: { ...zero(), ab: n('atBats'), pa: n('atBats') + n('walks'), h: n('hits'), hr: n('homeRuns'), bb: n('walks'), k: n('strikeouts'), r: n('runs'), rbi: n('RBIs'), ...(a.starter && a.batOrder ? { ord: Number(a.batOrder) } : {}) } };
  } }
  let was = [0, 0, 0]; for (const x of L) { const b = out[x.bat]?.stats; if (b && (x.k === 'd2' || x.k === 't3')) b[x.k]++; if (x.k === 'sb') for (let i = 0; i < 3; i++) { const q = was[i]; if (q && x.on.indexOf(q) !== i && out[q]) out[q].stats.sb++; } was = x.outs >= 3 ? [0, 0, 0] : x.on; }
  for (const x of Object.values(out)) if (x.stats.pa != null) { const v = x.stats; v.s1 = Math.max(0, v.h - v.d2 - v.t3 - v.hr); v.tb = v.s1 + 2 * v.d2 + 3 * v.t3 + 4 * v.hr; }
  return out;
}
export const boxRows = sum => Object.entries(box(sum)).filter(([, x]) => x.stats.pa == null || x.stats.pa > 0 || x.starter || x.stats.r > 0 || x.stats.sb > 0).map(([player_id, { off, ord, ...x }]) => ({ player_id, ...x }));
// the game so far: a state after every result, the last one with ESPN's own box score
export function states(sum) {
  const T = sides(sum), st = sum.header?.competitions?.[0]?.status || {}, B = box(sum), cur = {}, out = [], next = [0, 0], bf = [0, 0], sp = [true, true], inns = [[], []], sPit = [null, null]; let last = [0, 0, 0], sc = [0, 0], prevHalf = '';
  for (const [id, x] of Object.entries(B)) if (x.starter) { cur[id] = { ...zero(/p$/.test(id)), off: 0 }; if (/p$/.test(id)) sPit[x.team_id === String(T[0]?.team?.id) ? 0 : 1] = id; }
  const push = (inn, half, outs, on) => out.push({ sec: clock(inn, half, outs), hs: sc[0], as: sc[1], inn, half, outs, bases: [...on], next: [...next], bf: [...bf], sp: [...sp], inns: inns.map(l => [...l]), box: JSON.parse(JSON.stringify(cur)) });
  const L = results(sum); if (L.length || st.type?.state === 'in') push(1, 0, 0, [0, 0, 0]);
  for (const x of L) {
    const s = x.h ? 0 : 1, d = 1 - s, key = x.inn + '|' + x.h, runs = Math.max(0, (s ? x.as : x.hs) - sc[s]); if (key !== prevHalf) { last = [0, 0, 0]; prevHalf = key; }
    const b = x.bat && (cur[x.bat] ||= { ...zero(), off: 0 }), pid = x.pit && x.pit + 'p', pa = x.k && x.k !== 'sb'; if (pid && sPit[d] && pid !== sPit[d]) sp[d] = false; const p = sp[d] ? cur[sPit[d]] : null, before = out.at(-1), o0 = before && before.inn === x.inn && before.half === x.h ? before.outs : 0;
    if (pa) { next[s] = (next[s] + 1) % 9; bf[d]++; if (b) { const h = ['s1', 'd2', 't3', 'hr'].indexOf(x.k) + 1; b.pa++; if (h) { b.h++; b[x.k]++; b.tb += h; } else if (x.k === 'bb') b.bb++; else if (x.k === 'k') b.k++; if (x.k !== 'e') b.rbi += runs; if (p) { if (h) p.ph++; else if (x.k === 'bb') p.pbb++; else if (x.k === 'k') p.pk++; } } }
    if (x.k === 'sb') last.forEach((q, i) => { if (q && x.on.indexOf(q) !== i && cur[q]) cur[q].sb++; });
    if (p) { p.po += Math.max(0, x.outs - o0); if (x.k !== 'e') p.per += runs; }
    if (runs) { let m = runs; for (const q of [last[2], last[1], last[0], x.bat]) if (m && q && !x.on.includes(q)) { m--; if (cur[q]) cur[q].r++; } }
    sc = [x.hs, x.as]; inns[s][x.inn - 1] = (inns[s][x.inn - 1] || 0) + runs; last = x.outs >= 3 ? [0, 0, 0] : x.on; push(x.inn, x.h, x.outs, last);
  }
  if (!out.length) return out;
  const e = { ...out.at(-1), box: {} }; for (const [id, x] of Object.entries(B)) e.box[id] = { ...x.stats, off: x.off };
  const s = T.map(t => Number(t?.score)); if (s.every(Number.isFinite)) { e.hs = s[0]; e.as = s[1]; } const ls = T.map(t => (t?.linescores || []).map(x => Number(x.displayValue) || 0)); if (ls.some(l => l.length)) e.inns = ls;
  if (st.type?.completed) e.sec = clock(Math.max(9, Number(st.period) || 9), 1, 3); out.push(e); return out;
}
// the batting orders once posted, and the probable starting pitchers
export function lineups(sum, m) { const f = name => { const t = (sum.rosters || []).find(x => x.team?.displayName === name); return { order: (t?.roster || []).filter(p => p.starter && Number(p.batOrder) >= 1 && p.athlete?.id).sort((a, b) => a.batOrder - b.batOrder).map(p => ({ id: String(p.athlete.id), name: p.athlete.displayName })) }; }, x = { home: f(m.home), away: f(m.away) }; return x.home.order.length === 9 && x.away.order.length === 9 ? x : null; }
export function probables(sum) { const f = t => { const a = t?.probables?.[0]?.athlete; return a?.id ? { id: String(a.id), name: a.displayName } : null; }, [h, a] = sides(sum); return { home: f(h), away: f(a) }; }
// a finished game as a one-game "simulation", to grade picks the way the model counts them
export function realRes(x) { const n = x.box.length, res = { n: 1, hs: [x.hs], as: [x.as], inn: Object.fromEntries(MARKS.map(m => [m, [0, 1].map(s => [(x.inns?.[s] || []).slice(0, m).reduce((a, b) => a + (b || 0), 0)])])), stat: {}, index: new Map(x.box.map((b, i) => [String(b.player_id), i])) }; for (const s of STATS) res.stat[s] = x.box.map(b => Number(b.stats?.[s]) || 0); return res; }
