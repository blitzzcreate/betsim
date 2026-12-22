// Glue between BetSim's odds and the NHL simulator (sim/nhl.js): which markets it can price, the market lines it is tuned to,
// the stat spreads kept for charts, live state from ESPN, and the same-game parlay price. Same interface as sim/nbaprep.js.
import * as H from './nhl.js';
import * as M from './nba.js';
import { pnorm, sgpPrice as sgp } from './nbaprep.js';
export { pnorm };

export const LEAGUE = 'nhl';
export const simulate = H.simulate, legHits = M.legHits, chance = M.chance, jointChance = M.jointChance;
export const sgpPrice = sgp;
const PROP = { player_points: ['g', 'a'], player_goals: ['g'], player_assists: ['a'], player_shots_on_goal: ['sog'], player_total_saves: ['sv'] };
// main lines the model is tuned to (and whose changes trigger a rebuild)
export const MAIN_PROPS = { player_shots_on_goal: 'sog', player_points: 'pts', player_goals: 'g', player_assists: 'a', player_total_saves: 'sv' };
export const MARKETS = ['h2h', 'totals', ...Object.keys(MAIN_PROPS)];
export const SGP_KEYS = /^(h2h|spreads|totals|team_totals|player_(points|goals|assists|shots_on_goal|total_saves|goal_scorer_anytime))$/;
// chart stat per market: [stat in dists, label]
export const CHART = { player_points: ['pts', 'points'], player_goals: ['g', 'goals'], player_assists: ['a', 'assists'], player_shots_on_goal: ['sog', 'shots on goal'], player_total_saves: ['sv', 'saves'] };
const baseKey = k => String(k || '').replace(/_alternate$/, '').replace(/^alternate_/, '');

export function playerIndex(game) {
  const ix = new Map();
  for (const side of ['home', 'away']) { for (const p of game[side].players) ix.set(pnorm(p.name), { id: p.id, side }); const g = game[side].goalie; if (g) ix.set(pnorm(g.name), { id: g.id, side, goalie: true }); }
  return ix;
}

// An outcome as a simulator leg, or null when the model can't price it (periods, 3-way, first goal...)
export function legFor(o, m, ix) {
  const k = baseKey(o.market_key), lab = String(o.label || ''), pt = o.point == null ? null : Number(o.point);
  if (/_(p[1-3])$/.test(k) || /3_way/.test(k)) return null;
  const side = lab === m.home ? 'home' : lab === m.away ? 'away' : null, ou = /^over$/i.test(lab) ? 'over' : /^under$/i.test(lab) ? 'under' : null;
  if (k === 'h2h') return side ? { kind: 'h2h', side } : null;
  if (k === 'spreads') return side && pt != null ? { kind: 'spread', side, point: pt } : null;
  if (k === 'totals') return ou && pt != null ? { kind: 'total', side: ou, point: pt } : null;
  if (k === 'team_totals') { const team = o.player === m.home ? 'home' : o.player === m.away ? 'away' : null; return team && ou && pt != null ? { kind: 'team_total', team, side: ou, point: pt } : null; }
  const who = ix?.get(pnorm(o.player)); if (!who) return null;
  if (k === 'player_goal_scorer_anytime') return /^yes$/i.test(lab) ? { kind: 'prop', player: who.id, stats: ['g'], stat: 'g', side: 'over', point: 0.5 } : /^no$/i.test(lab) ? { kind: 'prop', player: who.id, stats: ['g'], stat: 'g', side: 'under', point: 0.5 } : null;
  if (PROP[k] && ou && pt != null) { if ((k === 'player_total_saves') !== !!who.goalie) return null; return { kind: 'prop', player: who.id, stats: PROP[k], stat: PROP[k][0], side: ou, point: pt }; }
  return null;
}

// form rows (sim_form for 'nhl': per-game averages, pos 'G' for goalies) -> model. out: normalised names ruled out.
// The starting goalie isn't announced ahead of time: the one the books post a saves line for, else the team's busiest lately.
export function buildModel(form, m, out = new Set(), now = Date.now(), outs = []) {
  const fresh = p => !out.has(pnorm(p.name)) && now - new Date(p.last_played).getTime() < 21 * 864e5;
  const savesFor = new Set(outs.filter(o => baseKey(o.market_key) === 'player_total_saves').map(o => pnorm(o.player)));
  const side = name => {
    const rows = form.filter(p => p.team === name && fresh(p)).map(p => ({ ...p, ...(p.avg || {}), gp: Number(p.gp) }));
    const sk = rows.filter(p => p.pos !== 'G' && p.toi > 0).sort((a, b) => b.toi - a.toi).slice(0, 18);
    const gs = rows.filter(p => p.pos === 'G').sort((a, b) => (savesFor.has(pnorm(b.name)) - savesFor.has(pnorm(a.name))) || (b.recent || 0) - (a.recent || 0) || b.gp - a.gp);
    return { sk, g: gs[0] || null };
  };
  const h = side(m.home), a = side(m.away);
  if (h.sk.length < 16 || a.sk.length < 16 || !h.g || !a.g) return null;
  return { league: 'nhl', home: H.teamModel(h.sk, h.g), away: H.teamModel(a.sk, a.g), pace: 1, playoff: !!m.playoff };
}

const nv = (a, b) => (a && b ? M.noVig(Number(a), Number(b)) : null);
// the market lines the model is tuned to: moneyline, main total (with its over/under prices) and two-way player lines
export function targets(outs, m, ix) {
  const t = { pHome: null, total: null, pOver: null, props: [] };
  const hh = outs.find(o => o.market_key === 'h2h' && o.label === m.home), ha = outs.find(o => o.market_key === 'h2h' && o.label === m.away);
  if (hh && ha) t.pHome = nv(hh.price, ha.price);
  const ov = outs.find(o => o.market_key === 'totals' && /^over$/i.test(o.label));
  const un = ov && outs.find(o => o.market_key === 'totals' && /^under$/i.test(o.label) && Number(o.point) === Number(ov.point));
  if (ov && un) { t.total = Number(ov.point); t.pOver = nv(ov.price, un.price); }
  for (const [mk, stat] of Object.entries(MAIN_PROPS)) {
    for (const o of outs.filter(x => x.market_key === mk && /^over$/i.test(x.label))) {
      const u = outs.find(x => x.market_key === mk && /^under$/i.test(x.label) && x.player === o.player && Number(x.point) === Number(o.point));
      const who = ix.get(pnorm(o.player)); if (!who || !u || (stat === 'sv') !== !!who.goalie) continue;
      t.props.push({ player: who.id, team: who.side, stat, point: Number(o.point), pOver: nv(o.price, u.price) });
    }
  }
  return t;
}
export const ready = t => t.pHome != null && t.total != null;
export const tune = (game, t, o = {}) => H.calibrate(game, t, Object.assign(o, { n: 1200, steps: 8 }));
export const describe = t => ({ moneyline: t.pHome && Math.round(t.pHome * 1000) / 1000, total: t.total, props: t.props.length });

// stat spreads per player for charts
export function dists(res) {
  const d = { n: res.n, players: {}, hs: hist(res.hs), as: hist(res.as) }, ti = res.index.size;
  for (const [id, j] of res.index) {
    const row = {}, c = { g: [], a: [], sog: [], sv: [], pts: [] };
    for (let g = 0; g < res.n; g++) {
      const x = g * ti + j, gg = res.stat.g[x], aa = res.stat.a[x];
      c.g[gg] = (c.g[gg] || 0) + 1; c.a[aa] = (c.a[aa] || 0) + 1; c.pts[gg + aa] = (c.pts[gg + aa] || 0) + 1;
      c.sog[res.stat.sog[x]] = (c.sog[res.stat.sog[x]] || 0) + 1; c.sv[res.stat.sv[x]] = (c.sv[res.stat.sv[x]] || 0) + 1;
    }
    for (const [k, v] of Object.entries(c)) if (v.length > 1 || (v[0] || 0) < res.n) row[k] = Array.from(v, x => x || 0);
    d.players[id] = row;
  }
  return d;
}
function hist(a) { const c = []; for (const v of a) c[v] = (c[v] || 0) + 1; return Array.from(c, x => x || 0); }

// ESPN live: seconds played from a period and its play clock (ESPN's NHL play clock counts time elapsed in the period)
export function secs(per, clk, playoff = false) {
  const [mm, ss] = String(clk || '0:0').split(':'), el = (Number(mm) || 0) * 60 + (parseFloat(ss) || 0);
  if (per <= 3) return (per - 1) * 1200 + Math.min(el, 1200);
  return playoff ? 3600 + (per - 4) * 1200 + Math.min(el, 1200) : per === 4 ? 3600 + Math.min(el, 300) : 3900;
}
// a player's live box (ESPN stat names) in the simulator's stats
export const liveBox = st => { const v = k => Number(st?.[k]) || 0; return { g: v('goals'), a: v('assists'), sog: v('shotsTotal'), sv: v('saves') }; };

export const toJSON = game => JSON.parse(JSON.stringify(game));
export const fromJSON = j => j && ({ league: 'nhl', home: j.home, away: j.away, pace: j.pace || 1, playoff: !!j.playoff });
