// One interface over every sport the BetSim game model covers, used by the app and the edge functions (game-sim, sgp).
// Each entry: simulate / legHits / chance / jointChance, playerIndex, legFor, buildModel, targets, ready, tune (which can stop
// between rounds: { stop, from } in, `at` out; soccer's is short and ignores it), describe, dists,
// sgpPrice, MARKETS (lines the model is tuned to), SGP_KEYS, CHART (stat per prop market for the charts), secs (ESPN clock ->
// seconds played), liveBox (ESPN box stats -> simulator stats), fromJSON / toJSON.
import * as M from './nba.js';
import * as P from './nbaprep.js';
import * as N from './nhlprep.js';
import * as FP from './nflprep.js';
import * as SC from './soccer.js';
import * as BB from './mlb.js';

const HOOPS_SGP = /^(h2h|spreads|totals|team_totals|player_(points|rebounds|assists|threes|blocks|steals|turnovers|points_rebounds_assists|points_rebounds|points_assists|rebounds_assists|blocks_steals|double_double|triple_double))$/;
const HOOPS_CHART = { player_points: ['pts', 'points'], player_rebounds: ['reb', 'rebounds'], player_assists: ['ast', 'assists'], player_threes: ['tpm', 'threes'], player_blocks: ['blk', 'blocks'], player_steals: ['stl', 'steals'] };
const flat = form => form.map(f => (f.avg ? { ...f, ...f.avg } : f));
function hoops(league) {
  const C = M.LEAGUES[league], per = C.quarter, regs = C.len / per;
  return {
    league, pnorm: P.pnorm, simulate: M.simulate, legHits: M.legHits, chance: M.chance, jointChance: M.jointChance, sgpPrice: P.sgpPrice,
    playerIndex: P.playerIndex, legFor: P.legFor, targets: P.targets, dists: P.dists, toJSON: P.toJSON, fromJSON: P.fromJSON,
    MAIN_PROPS: P.MAIN_PROPS, MARKETS: ['spreads', 'totals', ...Object.keys(P.MAIN_PROPS)], SGP_KEYS: HOOPS_SGP, CHART: HOOPS_CHART,
    buildModel: (form, m, out, now) => P.buildModel(flat(form), m, out, now, league),
    ready: t => t.spread != null && !!t.total,
    tune: (game, t, o = {}) => M.calibrate(game, t, Object.assign(o, { n: 1500, steps: 8 })),
    describe: t => ({ spread: t.spread, total: t.total, props: t.props.length }),
    // ESPN basketball clocks count down
    secs: (p, clk) => { const [mm, ss] = String(clk || '0:0').split(':'), left = (Number(mm) || 0) * 60 + (parseFloat(ss) || 0);
      return p <= regs ? (p - 1) * per + (per - left) : C.len + (p - regs - 1) * C.ot + (C.ot - left); },
    liveBox: st => { const v = k => Number(st?.[k]) || 0; return { pts: v('points'), reb: v('rebounds'), ast: v('assists'), tpm: v('threePointFieldGoalsMade'), stl: v('steals'), blk: v('blocks'), tov: v('turnovers') }; },
  };
}
const nhl = { ...N, buildModel: (form, m, out, now, outs) => N.buildModel(form, m, out, now, outs) };
const football = league => ({ ...FP, league, buildModel: (form, m, out, now, outs) => FP.buildModel(form, m, out, now, outs, league),
  secs: (p, clk, playoff) => FP.secs(p, clk, playoff, league) });

// keyed by the odds feed's sport_key
export const SPORTS = { basketball_nba: hoops('nba'), basketball_ncaab: hoops('ncaab'), icehockey_nhl: nhl, americanfootball_nfl: football('nfl'), americanfootball_ncaaf: football('ncaaf'), soccer: SC, baseball_mlb: BB };
// the app's sport ids
export const BY_ID = { nba: SPORTS.basketball_nba, ncaab: SPORTS.basketball_ncaab, nhl: SPORTS.icehockey_nhl, nfl: SPORTS.americanfootball_nfl, ncaaf: SPORTS.americanfootball_ncaaf, soccer: SC, mlb: BB };
export const forGame = j => BY_ID[j?.league] || BY_ID.nba;
