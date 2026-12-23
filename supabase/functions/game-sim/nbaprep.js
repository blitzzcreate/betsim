// Glue between BetSim's odds and the NBA simulator (sim/nba.js): which markets it can price, the market lines it is tuned to,
// the stat spreads kept for charts, and the same-game parlay price. Shared by the app and the edge functions.
import * as M from './nba.js';

export const pnorm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, '').replace(/[^a-z]/g, '');
const PROP = { player_points: ['pts'], player_rebounds: ['reb'], player_assists: ['ast'], player_threes: ['tpm'], player_blocks: ['blk'], player_steals: ['stl'],
  player_turnovers: ['tov'], player_points_rebounds_assists: ['pts', 'reb', 'ast'], player_points_rebounds: ['pts', 'reb'], player_points_assists: ['pts', 'ast'],
  player_rebounds_assists: ['reb', 'ast'], player_blocks_steals: ['blk', 'stl'] };
export const MAIN_PROPS = { player_points: 'pts', player_rebounds: 'reb', player_assists: 'ast', player_threes: 'tpm' };
const baseKey = k => String(k || '').replace(/_alternate$/, '').replace(/^alternate_/, '');

// Which player in the model a name from the odds feed means
export function playerIndex(game) {
  const ix = new Map();
  for (const side of ['home', 'away']) for (const p of game[side].players) ix.set(pnorm(p.name), { id: p.id, side });
  return ix;
}

// An outcome as a simulator leg, or null when the model can't price it (quarters, halves, first basket, odd/even...)
export function legFor(o, m, ix) {
  const k = baseKey(o.market_key), lab = String(o.label || ''), pt = o.point == null ? null : Number(o.point);
  if (/_(q[1-4]|h[12])$/.test(k)) return null;
  const side = lab === m.home ? 'home' : lab === m.away ? 'away' : null, ou = /^over$/i.test(lab) ? 'over' : /^under$/i.test(lab) ? 'under' : null;
  if (k === 'h2h') return side ? { kind: 'h2h', side } : null;
  if (k === 'spreads') return side && pt != null ? { kind: 'spread', side, point: pt } : null;
  if (k === 'totals') return ou && pt != null ? { kind: 'total', side: ou, point: pt } : null;
  if (k === 'team_totals') { const team = o.player === m.home ? 'home' : o.player === m.away ? 'away' : null; return team && ou && pt != null ? { kind: 'team_total', team, side: ou, point: pt } : null; }
  const who = ix?.get(pnorm(o.player)); if (!who) return null;
  if (k === 'player_double_double' || k === 'player_triple_double') return /^yes$/i.test(lab) ? { kind: 'dd', player: who.id, need: k === 'player_double_double' ? 2 : 3 } : null;
  if (PROP[k] && ou && pt != null) return { kind: 'prop', player: who.id, stats: PROP[k], stat: PROP[k][0], side: ou, point: pt };
  return null;
}

// form rows (from nba_form) -> model. out: set of normalised names ruled out (injury report)
export function buildModel(form, m, out = new Set(), now = Date.now(), league = 'nba') {
  const side = name => form.filter(p => p.team === name && !out.has(pnorm(p.name)) && now - new Date(p.last_played).getTime() < 21 * 864e5)
    .map(p => ({ ...p, gp: Number(p.gp) })).sort((a, b) => (b.starter_rate * 100 + b.min) - (a.starter_rate * 100 + a.min))
    .map((p, i) => ({ ...p, starter: i < 5 })).slice(0, 13);
  const h = side(m.home), a = side(m.away);
  if (h.length < 7 || a.length < 7) return null;
  const C = M.LEAGUES[league] || M.NBA;
  return { league, home: M.teamModel(h, C), away: M.teamModel(a, C), pace: 1 };
}

const nv = (a, b) => (a && b ? M.noVig(Number(a), Number(b)) : null);
// the market lines the model is tuned to: main spread and total, and each player's main points/rebounds/assists/threes line
export function targets(outs, m, ix) {
  const t = { spread: null, total: null, pCover: null, pOver: null, props: [] };
  const hs = outs.find(o => o.market_key === 'spreads' && o.label === m.home); if (hs?.point != null) t.spread = Number(hs.point);
  const as = hs && outs.find(o => o.market_key === 'spreads' && o.label === m.away && Number(o.point) === -Number(hs.point)); if (as) t.pCover = nv(hs.price, as.price);
  const ov = outs.find(o => o.market_key === 'totals' && /^over$/i.test(o.label)); if (ov?.point != null) t.total = Number(ov.point);
  const un = ov && outs.find(o => o.market_key === 'totals' && /^under$/i.test(o.label) && Number(o.point) === Number(ov.point)); if (un) t.pOver = nv(ov.price, un.price);
  for (const [mk, stat] of Object.entries(MAIN_PROPS)) {
    for (const o of outs.filter(x => x.market_key === mk && /^over$/i.test(x.label))) {
      const u = outs.find(x => x.market_key === mk && /^under$/i.test(x.label) && x.player === o.player && Number(x.point) === Number(o.point));
      const who = ix.get(pnorm(o.player)); if (!who || !u) continue;
      t.props.push({ player: who.id, team: who.side, stat, point: Number(o.point), pOver: nv(o.price, u.price) });
    }
  }
  return t;
}
// a fingerprint of the inputs, so a model is rebuilt only when the lines it was tuned to change
export const inputsKey = t => JSON.stringify([t.spread, t.total, t.props.map(p => [p.player, p.stat, p.point, Math.round((p.pOver || 0) * 100)]).sort()]);

// stat spreads per player for charts: { [playerId]: { pts: [counts by value], ... } }
export function dists(res, game) {
  const d = { n: res.n, players: {}, hs: hist(res.hs), as: hist(res.as) }, ti = res.index.size;
  for (const [id, j] of res.index) {
    const row = {};
    for (const s of ['pts', 'reb', 'ast', 'tpm', 'blk', 'stl']) { const c = []; for (let g = 0; g < res.n; g++) { const v = res.stat[s][g * ti + j]; c[v] = (c[v] || 0) + 1; } row[s] = Array.from(c, x => x || 0); }
    d.players[id] = row;
  }
  return d;
}
function hist(a) { const c = []; for (const v of a) c[v] = (c[v] || 0) + 1; return Array.from(c, x => x || 0); }

// Same-game parlay price. legs: [{ leg, price }] (decimal prices). The model only supplies how the legs move together ("lift":
// joint chance / product of each leg's chance); the price starts from the real leg prices, a 2% model allowance is held back,
// and it never pays more than the legs multiplied.
export function sgpPrice(res, legs) {
  const hits = legs.map(l => M.legHits(res, l.leg));
  if (hits.some(h => !h)) return null;
  const each = hits.map(M.chance), e = M.jointEst(hits, each, M.jointChance(hits)); if (e.never) return { error: M.NEVER };
  const joint = hits.length <= 6 && e.n >= 30 ? e.joint : M.safeJoint(e);
  const indep = each.reduce((a, b) => a * b, 1), lift = indep > 0 ? joint / indep : 1;
  const product = legs.reduce((a, l) => a * Number(l.price), 1);
  const price = Math.max(1.01, Math.min(product, (product / Math.max(lift, 1)) * 0.98));
  // which leg is most likely to sink it: the one that misses most often when the others hit
  const weakest = each.map((c, i) => ({ i, miss: 1 - c })).sort((a, b) => b.miss - a.miss)[0]?.i ?? 0;
  return { price: Math.round(price * 1000) / 1000, product: Math.round(product * 1000) / 1000, joint, lift, each, weakest };
}

export const toJSON = game => JSON.parse(JSON.stringify(game));
export const fromJSON = j => j && ({ league: j.league || 'nba', home: j.home, away: j.away, pace: j.pace || 1 });
