// Glue between BetSim's odds and the football simulator (sim/nfl.js), for the NFL and college football: which markets it can
// price, the market lines it is tuned to, the stat spreads kept for charts, live state from ESPN, and the same-game parlay price.
// Same interface as sim/nbaprep.js and sim/nhlprep.js.
import * as F from './nfl.js';
import * as M from './nba.js';
import { pnorm, sgpPrice as sgp } from './nbaprep.js';
export { pnorm };

export const simulate = F.simulate, legHits = M.legHits, chance = M.chance, jointChance = M.jointChance;
export const sgpPrice = sgp;
// sportsbook market -> simulator stats (summed)
const PROP = {
  player_pass_yds: ['pyd'], player_pass_tds: ['ptd'], player_pass_attempts: ['patt'], player_pass_completions: ['pcmp'], player_pass_interceptions: ['pint'],
  player_rush_yds: ['ryd'], player_rush_attempts: ['ratt'], player_rush_tds: ['rtd'], player_reception_yds: ['reyd'], player_receptions: ['rec'], player_reception_tds: ['retd'],
  player_rush_reception_yds: ['ryd', 'reyd'], player_pass_rush_yds: ['pyd', 'ryd'], player_pass_rush_reception_yds: ['pyd', 'ryd', 'reyd'],
  player_rush_reception_tds: ['td'], player_tds_over: ['td'],
};
// main lines the model is tuned to (and whose changes trigger a rebuild): a quarterback's attempts set his team's pass/run mix, his
// yards its yards per catch, his completions its catch rate; a runner's carries his share of runs, his yards his yards per carry;
// a receiver's catches his share of targets, his yards his yards per catch. Attempts and carries together set the team's plays.
export const MAIN_PROPS = { player_pass_yds: 'pyd', player_pass_attempts: 'patt', player_pass_completions: 'pcmp', player_rush_yds: 'ryd', player_rush_attempts: 'ratt', player_reception_yds: 'reyd', player_receptions: 'rec' };
export const MARKETS = ['spreads', 'totals', ...Object.keys(MAIN_PROPS)];
export const SGP_KEYS = /^(h2h|spreads|totals|team_totals|player_(pass_yds|pass_tds|pass_attempts|pass_completions|pass_interceptions|rush_yds|rush_attempts|rush_tds|reception_yds|receptions|reception_tds|rush_reception_yds|pass_rush_yds|pass_rush_reception_yds|rush_reception_tds|tds_over|anytime_td))$/;
// chart stat per market: [stat in dists, label]
export const CHART = {
  player_pass_yds: ['pyd', 'pass yds'], player_pass_attempts: ['patt', 'pass attempts'], player_pass_completions: ['pcmp', 'completions'], player_pass_tds: ['ptd', 'pass TDs'],
  player_rush_yds: ['ryd', 'rush yds'], player_rush_attempts: ['ratt', 'carries'], player_reception_yds: ['reyd', 'rec yds'], player_receptions: ['rec', 'catches'],
};
const baseKey = k => String(k || '').replace(/_alternate$/, '').replace(/^alternate_/, '');

export function playerIndex(game) {
  const ix = new Map();
  for (const side of ['home', 'away']) for (const p of game[side].players) ix.set(pnorm(p.name), { id: p.id, side });
  return ix;
}

// An outcome as a simulator leg, or null when the model can't price it (quarters, halves, first/last TD, longest...)
export function legFor(o, m, ix) {
  const k = baseKey(o.market_key), lab = String(o.label || ''), pt = o.point == null ? null : Number(o.point);
  if (/_(q[1-4]|h[12])$/.test(k) || /3_way/.test(k)) return null;
  const side = lab === m.home ? 'home' : lab === m.away ? 'away' : null, ou = /^over$/i.test(lab) ? 'over' : /^under$/i.test(lab) ? 'under' : null;
  if (k === 'h2h') return side ? { kind: 'h2h', side } : null;
  if (k === 'spreads') return side && pt != null ? { kind: 'spread', side, point: pt } : null;
  if (k === 'totals') return ou && pt != null ? { kind: 'total', side: ou, point: pt } : null;
  if (k === 'team_totals') { const team = o.player === m.home ? 'home' : o.player === m.away ? 'away' : null; return team && ou && pt != null ? { kind: 'team_total', team, side: ou, point: pt } : null; }
  const who = ix?.get(pnorm(o.player || (k === 'player_anytime_td' ? lab : ''))); if (!who) return null;
  if (k === 'player_anytime_td') return /^yes$/i.test(lab) || (o.player && /^over$/i.test(lab)) ? { kind: 'prop', player: who.id, stats: ['td'], stat: 'td', side: 'over', point: 0.5 }
    : /^no$/i.test(lab) ? { kind: 'prop', player: who.id, stats: ['td'], stat: 'td', side: 'under', point: 0.5 } : null;
  if (PROP[k] && ou && pt != null) return { kind: 'prop', player: who.id, stats: PROP[k], stat: PROP[k][0], side: ou, point: pt };
  return null;
}

// form rows (sim_form: per-game averages over recent games) -> model. out: normalised names ruled out (injury report).
// The starting quarterback: the one the books post a passing line for, else the one who threw most in the team's latest game.
export function buildModel(form, m, out = new Set(), now = Date.now(), outs = [], league = 'nfl') {
  const fresh = p => !out.has(pnorm(p.name)) && now - new Date(p.last_played).getTime() < 24 * 864e5;
  const lines = new Set(outs.filter(o => /^player_pass_(yds|attempts|completions|tds)/.test(baseKey(o.market_key))).map(o => pnorm(o.player)));
  const C = F.LEAGUES[league] || F.NFL;
  const side = name => {
    const rows = form.filter(p => p.team === name && fresh(p)).map(p => ({ ...p, ...(p.avg || {}), gp: Number(p.gp) }))
      .filter(p => (p.patt || 0) + (p.ratt || 0) + (p.tgt || 0) + (p.rec || 0) + (p.fga || 0) > 0);
    const qbs = rows.filter(p => p.patt >= 5).sort((a, b) => (lines.has(pnorm(b.name)) - lines.has(pnorm(a.name))) || (new Date(b.last_played) - new Date(a.last_played)) || b.patt - a.patt);
    const qb = qbs[0];
    // backups keep their runs, not their throws
    return { qb, rows: rows.map(p => (qb && p !== qb && p.patt > 0 ? { ...p, patt: 0, pcmp: 0, pyd: 0, ptd: 0, pint: 0, sk: 0 } : p)) };
  };
  const h = side(m.home), a = side(m.away);
  const skill = s => s.rows.filter(p => p.tgt > 0.5 || p.rec > 0.3 || p.ratt > 0.5).length;
  if (!h.qb || !a.qb || skill(h) < 5 || skill(a) < 5) return null;
  const home = F.teamModel(h.rows, C), away = F.teamModel(a.rows, C);
  if (!home.T.length || !away.T.length || !home.R.length || !away.R.length) return null;
  return { league, home, away, pace: 1, playoff: !!m.playoff };
}

const nv = (a, b) => (a && b ? M.noVig(Number(a), Number(b)) : null);
// the market lines the model is tuned to: main spread and total (with their prices) and the main player yardage and catch lines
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
export const ready = t => t.spread != null && !!t.total;
export const tune = (game, t, o = {}) => F.calibrate(game, t, Object.assign(o, { n: 800, steps: 10 }));
export const describe = t => ({ spread: t.spread, total: t.total, props: t.props.length });

// stat spreads per player for charts (yards below zero count as zero)
const DSTATS = ['pyd', 'patt', 'pcmp', 'ptd', 'ryd', 'ratt', 'reyd', 'rec', 'td'];
export function dists(res) {
  const d = { n: res.n, players: {}, hs: hist(res.hs), as: hist(res.as) }, ti = res.index.size;
  for (const [id, j] of res.index) {
    const row = {};
    for (const s of DSTATS) {
      const c = []; let any = false;
      for (let g = 0; g < res.n; g++) { const v = Math.max(0, res.stat[s][g * ti + j]); if (v) any = true; c[v] = (c[v] || 0) + 1; }
      if (any) row[s] = Array.from(c, x => x || 0);
    }
    d.players[id] = row;
  }
  return d;
}
function hist(a) { const c = []; for (const v of a) c[v] = (c[v] || 0) + 1; return Array.from(c, x => x || 0); }

// ESPN live: seconds played from the quarter and its clock (football clocks count down; college overtime has no clock)
export function secs(per, clk, playoff = false, league = 'nfl') {
  const [mm, ss] = String(clk || '0:0').split(':'), left = (Number(mm) || 0) * 60 + (parseFloat(ss) || 0);
  if (per <= 4) return (per - 1) * 900 + (900 - Math.min(left, 900));
  if (league === 'ncaaf') return 3600 + 300;
  const ot = playoff ? 900 : 600;
  return 3600 + (per - 5) * ot + (ot - Math.min(left, ot));
}
// a player's live box (the app's ESPN stat names, group-prefixed) in the simulator's stats
export const liveBox = st => {
  const v = k => Number(st?.[k]) || 0;
  const rtd = v('rushing.rushingTouchdowns'), retd = v('receiving.receivingTouchdowns');
  return { pyd: v('passing.passingYards'), ptd: v('passing.passingTouchdowns'), pint: v('passing.interceptions'), patt: v('passing.passingAttempts'), pcmp: v('passing.completions'),
    ryd: v('rushing.rushingYards'), rtd, ratt: v('rushing.rushingAttempts'), rec: v('receiving.receptions'), reyd: v('receiving.receivingYards'), retd, tgt: v('receiving.receivingTargets'), td: rtd + retd };
};

export const toJSON = game => JSON.parse(JSON.stringify(game));
export const fromJSON = j => j && ({ league: j.league || 'nfl', home: j.home, away: j.away, pace: j.pace || 1, playoff: !!j.playoff });
