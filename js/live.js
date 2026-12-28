'use strict';
// ===== achievements: worked out from your own bets on this device; nothing is invented =====
const achKey = () => 'betsim_ach_'+pid;
function achMargin(x){
  // how much a won single spread/total cleared by, from the final score
  if (x.legs || !['spreads','totals'].includes(x.market_key) || x.status!=='won' || x.cashed) return null;
  const hs = Number(x.home_score), as = Number(x.away_score), pt = Number(x.sel_point);
  if (x.home_score==null || x.away_score==null || !Number.isFinite(hs) || !Number.isFinite(as) || !Number.isFinite(pt)) return null;
  if (x.market_key==='spreads') return (x.sel_label===x.home ? hs - as : as - hs) + pt;
  return x.sel_label==='Over' ? hs + as - pt : x.sel_label==='Under' ? pt - hs - as : null;
}
function achList(prev = {}){
  const B = S.bets || [], W = B.filter(x=>x.status==='won' && !x.cashed), cnt = f => B.filter(f).length;
  const settled = B.filter(x=>(x.status==='won' || x.status==='lost') && !x.cashed && x.settled_at).sort((a,b)=>new Date(a.settled_at)-new Date(b.settled_at));
  let run = 0, best = 0; for (const x of settled){ run = x.status==='won' ? run + 1 : 0; best = Math.max(best, run); }
  const sports = new Set(B.flatMap(x=>x.legs?.length ? x.legs.map(l=>l.sport) : [x.sport]).filter(Boolean));
  const start = Number(S.player?.starting_balance ?? 100) || 100, bal = Number(S.player?.balance ?? 0), L = X.limits || {};
  const sharp = X.close ? B.filter(x=>clv(x)?.r > 0).length : 0;
  const A = [
    ['first','1','First bet','Place any bet.', B.length, 1],
    ['win','W','Winner','Win bets that you let ride to the end.', W.length, 1],
    ['parlay','+','Parlay builder','Place a parlay.', cnt(x=>x.legs), 1],
    ['parlay3','3L','Parlay hit','Win a parlay with 3 or more legs.', W.filter(x=>x.legs?.length >= 3).length, 1],
    ['long','5×','Long shot','Win a bet at decimal odds of 5.0 (+400) or longer.', W.filter(x=>Number(x.odds) >= 5).length, 1],
    ['dog','UD','Underdog','Win 5 moneyline bets on the underdog (+100 or longer).', W.filter(x=>x.market_key==='h2h' && !x.legs && Number(x.odds) >= 2).length, 5],
    ['heat','5','Heater','Win 5 bets in a row (cash-outs don’t count either way).', best, 5],
    ['fire','10','On fire','Win 10 bets in a row.', best, 10],
    ['props','P','Prop hunter','Win 10 player prop bets.', W.filter(x=>x.sel_player && !x.legs).length, 10],
    ['live','●','In-game','Place a bet while the game is on.', cnt(x=>isLive(x) || x.legs?.some(isLive)), 1],
    ['fut','F','Futures','Place a futures bet.', cnt(x=>isFut(x) || x.legs?.some(isFut)), 1],
    ['cash','$','Took the money','Cash out a bet.', cnt(x=>x.cashed), 1],
    ['sports','4','All-rounder','Bet on 4 different sports.', sports.size, 4],
    ['reg','25','Regular','Place 25 bets.', B.length, 25],
    ['vet','100','Veteran','Place 100 bets.', B.length, 100],
    ['green','↑','In the green','Get your balance to 1.25× what you started with.', prev.green ? 1 : bal >= start * 1.25 ? 1 : 0, 1],
    ['double','2×','Double up','Get your balance to 2× what you started with.', prev.double ? 1 : bal >= start * 2 ? 1 : 0, 1],
    ['hair','½','By a hair','Win a spread or total by half a point.', B.filter(x=>achMargin(x)===0.5).length, 1],
    ['sharp','CL','Sharp','Beat the closing line on 10 bets.', sharp, 10],
    ['beat','BB','Bad beat','Lose a bet the BetSim model had at 90% or better during the game.', B.filter(isBadBeat).length, 1],
    ['comeback','CB','Comeback','Win a bet the BetSim model had under 10% during the game.', B.filter(isComeback).length, 1],
    ['limits','L','Know your limits','Set a daily, bet or parlay limit.', ['daily_limit','max_bet','max_legs'].some(k=>L[k]!=null) || prev.limits ? 1 : 0, 1],
  ];
  return A.map(([k,g,t,d,n,of])=>{ const tiers = TIER[k] || null; return { k, g, t, d, raw:n, n: Math.min(n, of), of, got: n >= of, tiers, tier: tiers ? tiers.filter(v=>n >= v).length : n >= of ? 1 : 0 }; });
}
function achCheck(after = 0){
  if (!pid || !S.bets) return;
  const raw = store.get(achKey()), prev = raw ? JSON.parse(raw) : null, list = achList(prev || {}), now = Date.now(), next = {};
  // sharp and limits need data that loads later (closing lines, limits): the first time that data is seen, record quietly; keep them once earned
  const late = { sharp: ['_clv', !!X.close], limits: ['_lim', !!X.limits] }, quiet = new Set();
  for (const [k, [m, ready]] of Object.entries(late)){ if (prev?.[m] || ready) next[m] = 1; if (!prev?.[m]) quiet.add(k); }
  for (const a of list) if (a.got) next[a.k] = prev?.[a.k] ?? (prev && !quiet.has(a.k) ? now : 0);
  for (const k of Object.keys(late)) if (prev?.[k] != null && next[k] == null) next[k] = prev[k];
  // silver and gold: kept once earned, stamped with the day they were first seen
  for (const a of list) if (a.tiers) for (const i of [2, 3]){ const kk = a.k+'@'+i; if (prev?.[kk] != null) next[kk] = prev[kk]; else if (a.raw >= a.tiers[i-1]) next[kk] = prev ? now : 0; }
  store.set(achKey(), JSON.stringify(next));
  if (!prev) return;   // first look on this device: record what is already earned, quietly
  const fresh = list.filter(a=>a.got && prev[a.k] == null && !quiet.has(a.k));
  const ups = list.filter(a=>a.tiers && prev[a.k] != null).flatMap(a=>[2, 3].filter(i=>prev[a.k+'@'+i] == null && next[a.k+'@'+i]).slice(-1).map(i=>`${a.t}: ${TNAME[i][0] + TNAME[i].slice(1).toLowerCase()}`));
  if (!fresh.length && !ups.length) return;
  const say = () => { const all = [...fresh.map(a=>a.t), ...ups]; toast(all.length === 1 ? (fresh.length ? `Achievement unlocked: ${all[0]}` : `New tier: ${all[0]}`) : `${all.length} achievements unlocked: ${all.join(', ')}`); sfx('win'); };
  after ? setTimeout(say, after) : say();
}
function achEarned(){ try { return JSON.parse(store.get(achKey()) || '{}'); } catch { return {}; } }
async function xLoadAch(){ await Promise.all([xLoadClose(), xLoadLimits()]); achCheck(); }
function renderAch(){
  const have = achEarned(), list = achList(have).map(a=>({ ...a, got: a.got || have[a.k] != null })), n = list.filter(a=>a.got).length;
  const tile = a => { const tr = a.got ? (a.tiers ? Math.max(1, a.tier) : 1) : 0, nx = a.tiers && a.got && tr < 3 ? a.tiers[tr] : null;
    return `<button class="ach${a.got ? ' got' : ''} tr${a.tiers ? tr : 0}" data-achd="${esc(a.k)}" aria-label="${esc(a.t)}${tr ? ', ' + (a.tiers ? TNAME[tr].toLowerCase() : 'earned') : ''}"><div class="achg" aria-hidden="true">${esc(a.g)}</div><div class="acht">${esc(a.t)}</div><div class="achd">${esc(a.d)}</div>
    ${a.got ? (nx ? `<div class="achp t${tr + 1}"><i style="width:${Math.round((a.raw - a.tiers[tr-1])/(nx - a.tiers[tr-1])*100)}%"></i></div><div class="achw">${TNAME[tr]} · ${a.raw.toLocaleString()} / ${nx.toLocaleString()} for ${TNAME[tr + 1][0] + TNAME[tr + 1].slice(1).toLowerCase()}</div>`
        : `<div class="achw">${a.tiers ? TNAME[tr] + ' · ' : ''}${have[a.k] ? 'Earned '+new Date(have[a.k]).toLocaleDateString(undefined,{month:'short',day:'numeric'}) : 'Earned'}</div>`)
      : a.of > 1 ? `<div class="achp"><i style="width:${Math.round(a.n/a.of*100)}%"></i></div><div class="achw">${a.n} / ${a.of}</div>` : `<div class="achw">Locked</div>`}</button>`; };
  return `<button class="back" data-ppage="">‹ Profile</button>
    <div class="card"><div class="lmh"><span>Achievements</span><span>${n} of ${list.length}</span></div><div class="achp big"><i style="width:${Math.round(n/list.length*100)}%"></i></div></div>
    <div class="achgrid">${[...list.filter(a=>a.got), ...list.filter(a=>!a.got).sort((a,b)=>b.n/b.of - a.n/a.of)].map(tile).join('')}</div>
    <p class="disclaimer">Worked out from your own bets. Many have bronze, silver and gold tiers: tap one to see them. Unlock dates are kept on this device; starting over clears them.</p>`;
}
const XPAGES = { explain:[renderExplain, null, 'EXPLAIN BETS'], week:[renderWeek, xLoadClose, 'YOUR WEEK'], recap:[renderRecap, callsLoad, 'YOUR YEAR'], ach:[renderAch, xLoadAch, 'ACHIEVEMENTS'], friends:[renderFriends, xLoadFriends, 'FRIENDS'], leagues:[renderLeagues, xLoadLeagues, 'LEAGUES'], league:[renderLeague, null, 'LEAGUE'], duel:[renderDuel, null, 'DUEL'],
  limits:[renderLimits, xLoadLimits, 'LIMITS'], break:[renderBreak, xLoadLimits, 'TAKE A BREAK'], check:[renderCheck, null, 'REALITY CHECK'], calc:[renderCalc, null, 'CALCULATOR'],
  privacy:[renderPrivacy, yLoadPrefs, 'PUBLIC PROFILE'], pub:[renderPub, null, 'PLAYER'], model:[renderModelAcc, loadModelAcc, 'MODEL ACCURACY'] };
// ----- model accuracy: after every game, the BetSim model's chances against what happened (get_model_accuracy) -----
async function loadModelAcc(){ const { data, error } = await sb.rpc('get_model_accuracy', { p_days: X.maDays || 60 }); if (!error) X.ma = data; }
const MA_SP = { soccer:'Soccer', mlb:'MLB', nba:'NBA', ncaab:'College basketball', nhl:'NHL', nfl:'NFL', ncaaf:'College football' };
const MA_PAIR = { 'same player':'Two lines, same player', 'two players':'Two players', 'prop+side':'Player & spread or winner', 'prop+total':'Player & game total',
  'side+total':'Spread or winner & total', 'prop+team':'Player & team total', 'side+team':'Spread or winner & team total', 'team+total':'Team total & game total', 'game+side':'Result & other match picks', 'game+total':'Goals & other match picks', 'game+prop':'Player & other match picks', 'game+team':'Team goals & other match picks' };
function renderModelAcc(){
  const back = `<button class="back" data-ppage="">‹ Profile</button>`, d = X.ma;
  const intro = `<p class="muted small" style="margin:4px 2px 12px">After every game, BetSim compares what its model expected with what happened: every main line it covers, and every pair of those lines (the same-game parlay part). Last ${d?.days || 60} days.</p>`;
  if (!d) return back + intro + bones('chart');
  if (!d.sports.length) return back + intro + '<div class="empty"><b>No games checked yet</b>Games are checked a few hours after they end.</div>';
  const pc = v => v == null ? '—' : Math.round(Number(v)*100) + '%';
  const card = x => {
    const bins = (x.bins || []).map(b=>`<tr><td>${Math.round(b.lo*100)}–${Math.round(b.lo*100) + 20}%</td><td>${Number(b.n).toLocaleString()}</td><td>${pc(b.model)}</td><td><b>${pc(b.actual)}</b></td></tr>`).join('');
    const pairs = (x.pairs || []).map(p=>`<tr><td>${esc(MA_PAIR[p.kind] || p.kind)}</td><td>${Number(p.n).toLocaleString()}</td><td>${Math.round(Number(p.fair ?? p.expected)).toLocaleString()}</td><td><b>${Number(p.happened).toLocaleString()}</b></td></tr>`).join('');
    const vs = x.with_market > 0 ? `<p class="small" style="margin:10px 0 0">Against the market’s own chances on the same ${Number(x.with_market).toLocaleString()} lines: <b>${Number(x.brier_model) <= Number(x.brier_market) ? 'as good or better' : 'slightly worse'}</b> <span class="muted">(error score ${Number(x.brier_model).toFixed(3)} model, ${Number(x.brier_market).toFixed(3)} market; lower is better). On average ${(Number(x.gap_market)*100).toFixed(1)} points from the market.</span></p>` : '';
    return `<div class="card maacc"><div class="lmh"><span>${esc(MA_SP[x.sport] || x.sport)}</span><span class="muted small">${x.games} game${x.games===1?'':'s'} · ${Number(x.lines).toLocaleString()} lines</span></div>
      <div class="gcap" style="margin-top:8px">SINGLE LINES · WHEN THE MODEL SAID…</div>
      <table class="matbl"><thead><tr><th>Chance</th><th>Lines</th><th>Model</th><th>Happened</th></tr></thead><tbody>${bins}</tbody></table>${vs}
      ${pairs ? `<div class="gcap" style="margin-top:14px">PAIRS OF LINES · BOTH HIT</div>
      <table class="matbl"><thead><tr><th>Pair</th><th>Pairs</th><th>Expected</th><th>Happened</th></tr></thead><tbody>${pairs}</tbody></table>
      <p class="muted small" style="margin:8px 0 0">Expected: how many pairs should have hit together, from how often each kind of single line really hit and how strongly the model links the two. Close numbers mean same-game parlays are priced fairly. Pairs from one game rise and fall together, so this needs many games before it means much.</p>` : ''}</div>`; };
  return back + intro + d.sports.map(card).join('')
    + '<p class="disclaimer">Lines are graded from the final score and box score, at the closing line. A player who didn’t play is left out, as the books void those bets. The market’s chance is from when the model was built, with the bookmaker’s margin taken out. The model’s numbers are estimates and never set a single-bet price.</p>';
}
function xProfileRows(row){
  const req = (X.fr?.incoming.length || 0) + (X.duels || []).filter(d=>d.status==='pending' && d.incoming).length, live = (X.duels || []).filter(d=>d.status==='active').length, L = X.limits || {};
  const nl = ['daily_limit','max_bet','max_legs'].filter(k=>L[k]!=null).length;
  return `<div class="list">${row('friends','Friends & duels', req ? req+' waiting' : live ? live+' live duel'+(live>1?'s':'') : X.fr ? X.fr.friends.length+' friend'+(X.fr.friends.length===1?'':'s') : '')}${row('leagues','Leagues', X.leagues ? (X.leagues.length || 'None')+'' : '')}${row('privacy','Public profile', Y.prefs ? (Y.prefs.is_public ? 'On' : 'Off') : '')}</div>
    <div class="list">${row('limits','Limits', nl ? nl+' set' : 'Off')}${row('break','Take a break', onBreak() ? 'Until '+onBreak().toLocaleDateString(undefined,{month:'short',day:'numeric'}) : '')}${row('check','Reality check','')}</div>
    <div class="list">${row('ach','Achievements', (()=>{ const h = achEarned(); return S.bets ? achList(h).filter(a=>a.got || h[a.k] != null).length+' of '+achList().length : ''; })())}${row('calc','Calculator','Payouts and odds')}${row('model','Model accuracy','')}</div>`;
}

// ===== sweat screen, closing line, calculator, reactions, league chat =====
// ----- 5. sweat: live status of open bets from ESPN scores (full-game winner, spread and total only) -----
const FULL = new Set(['h2h','spreads','totals']);
const ptxt = n => { const a = Math.abs(n); return (Number.isInteger(a) ? a : a.toFixed(1)) + ' pt' + (a===1 ? '' : 's'); };
function legLive(l){
  // returns { k:'pre'|'live'|'won'|'lost'|'void'|'unk', good, text, close, w, score }
  if (['won','lost','void'].includes(l.legStatus)) return { k:l.legStatus, good:l.legStatus==='won', text:l.legStatus==='won'?'Hit':l.legStatus==='lost'?'Lost':'Void', close:99, w:100 };
  if (!started(l)) return { k:'pre', text:'Not started', close:99, w:0, score:`${dayKey(l.commence_time)} · ${timeStr(l.commence_time)}` };
  if (ck(l)) return ckLeg(l);
  if (uf(l)) return ufLeg(l);
  if (tn(l)) return tnLeg(l);
  if (gf(l)) return gfLeg(l);
  const g = S.live?.[l.away+'|'+l.home], has = g && (g.state==='in' || g.state==='post') && Number.isFinite(g.as) && Number.isFinite(g.hs);
  const score = has ? `${nick(l.away)} ${g.as} – ${nick(l.home)} ${g.hs}` : `${nick(l.away)} @ ${nick(l.home)}`, clock = has ? g.detail : 'Live';
  // live bets: the chance Kalshi's price gives the pick right now
  if (l.market_key==='live'){ const o = S.liveO?.get(l.outcome_id), c = o ? pMid(o) : null;
    if (c==null || !o.active) return { k:'unk', text:'In play', close:50, w:50, score, clock };
    return { k:'live', good: c >= .5, amber: c >= .35 && c < .5, text:`${Math.round(c*100)}% to hit`, close: Math.abs(c - .5)*20, w: Math.max(6, c*100), score, clock }; }
  if (has){ const pp = propLive(l, score, clock); if (pp) return pp; }
  if (has && g.sp==='soccer') return scLeg(l, g, score, clock);
  if (!has || !FULL.has(l.market_key) || l.sel_player) return { k:'unk', text:'In play', close:50, w:50, score, clock };
  const mine = l.sel_label===l.home ? g.hs - g.as : g.as - g.hs, tot = g.hs + g.as, pt = Number(l.sel_point);
  let m, text;
  if (l.market_key==='h2h'){ m = mine; text = m>0 ? `Winning by ${m}` : m<0 ? `Losing by ${-m}` : 'Tied'; }
  else if (l.market_key==='spreads'){ m = mine + pt; text = m>0 ? `Covering by ${ptxt(m).replace(/ pts?/,'')}` : m<0 ? `Short by ${ptxt(m).replace(/ pts?/,'')}` : 'Push as it stands'; }
  else if (l.sel_label==='Over'){ m = tot - pt; text = m>0 ? `Hit · ${tot} points` : `Needs ${Math.ceil(-m + 1e-9) || 1} more point${Math.ceil(-m + 1e-9)===1?'':'s'}`;
    return { k: m>0 ? 'won' : 'live', good: m>0, text, close: m>0 ? 99 : -m, w: Math.min(100, tot/pt*100), score, clock, amber: m<=0 }; }
  else { m = pt - tot; text = m>0 ? `${ptxt(m)} under the line` : 'Over the line'; if (m<=0) return { k:'lost', good:false, text, close:99, w:100, score, clock }; }
  return { k:'live', good:m>0, text, close:Math.abs(m), w: Math.max(6, Math.min(100, 50 + m*5)), score, clock, tie:m===0 };
}
// ----- live player props from ESPN's box score (free, no key; one request per live game you have a prop on) -----
const pnorm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g,'').replace(/[^a-z]/g,'');
const pv = (p, ...k) => k.reduce((a,x)=>a + (p[x] ?? 0), 0);
const PSTAT = {
  pass_yds:[p=>pv(p,'passing.passingYards'),'pass yds'], pass_tds:[p=>pv(p,'passing.passingTouchdowns'),'pass TDs'], pass_completions:[p=>pv(p,'passing.completions'),'completions'],
  pass_attempts:[p=>pv(p,'passing.passingAttempts'),'pass attempts'], pass_interceptions:[p=>pv(p,'passing.interceptions'),'INTs thrown'],
  rush_yds:[p=>pv(p,'rushing.rushingYards'),'rush yds'], rush_attempts:[p=>pv(p,'rushing.rushingAttempts'),'carries'], rush_tds:[p=>pv(p,'rushing.rushingTouchdowns'),'rush TDs'], rush_longest:[p=>pv(p,'rushing.longRushing'),'yd long rush'],
  receptions:[p=>pv(p,'receiving.receptions'),'catches'], reception_yds:[p=>pv(p,'receiving.receivingYards'),'rec yds'], reception_tds:[p=>pv(p,'receiving.receivingTouchdowns'),'rec TDs'], reception_longest:[p=>pv(p,'receiving.longReception'),'yd long catch'],
  rush_reception_yds:[p=>pv(p,'rushing.rushingYards','receiving.receivingYards'),'rush+rec yds'], rush_reception_tds:[p=>pv(p,'rushing.rushingTouchdowns','receiving.receivingTouchdowns'),'rush+rec TDs'],
  pass_rush_yds:[p=>pv(p,'passing.passingYards','rushing.rushingYards'),'pass+rush yds'], pass_rush_reception_yds:[p=>pv(p,'passing.passingYards','rushing.rushingYards','receiving.receivingYards'),'total yds'],
  pass_rush_reception_tds:[p=>pv(p,'passing.passingTouchdowns','rushing.rushingTouchdowns','receiving.receivingTouchdowns'),'total TDs'],
  sacks:[p=>pv(p,'defensive.sacks'),'sacks'], solo_tackles:[p=>pv(p,'defensive.soloTackles'),'solo tackles'], tackles_assists:[p=>pv(p,'defensive.totalTackles'),'tackles'],
  assists:[p=>pv(p,'defensive.totalTackles') - pv(p,'defensive.soloTackles'),'assists'], defensive_interceptions:[p=>pv(p,'interceptions.interceptions'),'INTs'],
  field_goals:[p=>pv(p,'kicking.fieldGoalsMade'),'field goals'], kicking_points:[p=>pv(p,'kicking.totalKickingPoints'),'kicking pts'], pats:[p=>pv(p,'kicking.extraPointsMade'),'extra pts'],
};
// basketball and hockey box scores (sportsbook stat name -> how to read it); names differ by sport ("assists" is a tackle in football)
const dbl = p => ['points','rebounds','assists','steals','blocks'].filter(k=>pv(p,k)>=10).length;
const BSTAT = {
  points:[p=>pv(p,'points'),'pts'], rebounds:[p=>pv(p,'rebounds'),'reb'], assists:[p=>pv(p,'assists'),'ast'], threes:[p=>pv(p,'threePointFieldGoalsMade'),'threes'],
  steals:[p=>pv(p,'steals'),'steals'], blocks:[p=>pv(p,'blocks'),'blocks'], blocks_steals:[p=>pv(p,'blocks','steals'),'blk+stl'],
  points_rebounds:[p=>pv(p,'points','rebounds'),'pts+reb'], points_assists:[p=>pv(p,'points','assists'),'pts+ast'], rebounds_assists:[p=>pv(p,'rebounds','assists'),'reb+ast'],
  points_rebounds_assists:[p=>pv(p,'points','rebounds','assists'),'pts+reb+ast'], field_goals:[p=>pv(p,'fieldGoalsMade'),'shots made'], field_goals_attempted:[p=>pv(p,'fieldGoalsAttempted'),'shots taken'],
  threes_attempts:[p=>pv(p,'threePointFieldGoalsAttempted'),'threes taken'], double_double:[p=>dbl(p)>=2?1:0,'double-double'], triple_double:[p=>dbl(p)>=3?1:0,'triple-double'],
};
const HSTAT = {
  goals:[p=>pv(p,'goals'),'goals'], goal_scorer_anytime:[p=>pv(p,'goals'),'goals'], assists:[p=>pv(p,'assists'),'assists'], points:[p=>pv(p,'goals','assists'),'points'],
  shots_on_goal:[p=>pv(p,'shotsTotal'),'shots'], blocked_shots:[p=>pv(p,'blockedShots'),'blocks'], total_saves:[p=>pv(p,'saves'),'saves'],
};
const fam = sp => ({ nba:'bb', ncaab:'bb', nhl:'hk', mlb:'mlb', soccer:'sc' })[sp] || 'fb';
const STATS = { fb:PSTAT, bb:BSTAT, hk:HSTAT, mlb:{}, sc:{ goals:[p=>pv(p,'goals'),'goals'], goal_scorer_anytime:[p=>pv(p,'goals'),'goals'], assists:[p=>pv(p,'assists'),'assists'], goals_assists:[p=>pv(p,'goals','assists'),'goals + assists'],
  shots:[p=>pv(p,'shots'),'shots'], shots_on_target:[p=>pv(p,'sot'),'shots on target'], to_receive_card:[p=>pv(p,'cards'),'cards'] } };
// the plays worth showing: no clock stoppages, period markers or single pitches
const PBP_SKIP = /timeout|^(end|start) (of )?(period|game|quarter|half|inning|batter)|^(period|game) (start|end)|^end game|^pitch \d|enters the game for|subbing (in|out)/i;
// one live game's ESPN summary read into X.box: box score and plays (also used by the watch room)
function boxOf(g, s){
  const f = fam(g.sp || 'nfl');
  if (f==='sc') return { at: Date.now(), final: g.state==='post', sp: g.sp, ...scBox(s) };
  const stats = {}, names = {}, ids = {}, num = v => parseFloat(String(v)) || 0;
  for (const team of s.boxscore?.players || []) for (const grp of team.statistics || []) for (const a of grp.athletes || []){
    const name = pnorm(a.athlete?.displayName); if (!name) continue;
    if (a.athlete.id){ names[a.athlete.id] = a.athlete.displayName; ids[name] = String(a.athlete.id); }
    const p = stats[name] ??= {}, pre = f==='fb' ? grp.name+'.' : f==='mlb' ? (grp.type || '')+'.' : '';
    (grp.keys || []).forEach((key, i)=>{ const raw = a.stats?.[i] ?? '0', sep = key.includes('/') ? '/' : key.includes('-') ? '-' : null;
      if (sep){ const [x, y] = String(raw).split(sep).map(Number), [kx, ky] = key.split(sep); p[pre+kx] = x || 0; p[pre+ky] = y || 0; }
      else p[pre+key] = num(raw); });
  }
  const raw = f==='fb' ? [...(s.drives?.previous || []), ...(s.drives?.current ? [s.drives.current] : [])].flatMap(d=>d.plays || []) : s.plays || [];
  const seen = new Set(), plays = [];
  for (const q of raw){ const t = String(q.text ?? '').trim(), id = String(q.id ?? plays.length);
    if (!t || seen.has(id) || (!q.scoringPlay && (PBP_SKIP.test(q.type?.text || '') || PBP_SKIP.test(t)))) continue; seen.add(id);
    plays.push({ id, t, per:q.period?.number ?? null, clk:q.clock?.displayValue ?? null, hs:Number(q.homeScore), as:Number(q.awayScore), sc:!!q.scoringPlay,
      ids:(q.participants || []).map(x=>String(x.athlete?.id ?? '')).filter(Boolean) }); }
  // who scored: football from the scoring summary (touchdowns), basketball from the first made basket
  const scorers = [];
  if (f==='fb') for (const sp of s.scoringPlays || []){ const mm = String(sp.text ?? '').match(/^(.+?)\s+(\d+)\s+Yd/i); if (/touchdown/i.test(sp.type?.text ?? '') && mm) scorers.push(pnorm(mm[1])); }
  if (f==='bb'){ const fb = plays.find(q=>q.sc && q.ids[0]); if (fb && names[fb.ids[0]]) scorers.push(pnorm(names[fb.ids[0]])); }
  return { at: Date.now(), final: g.state==='post', sp: g.sp || 'nfl', stats, scorers, ids, sum: f==='mlb' ? s : null, plays: plays.slice(-500) };
}
async function xBox(k){
  const g = S.live[k], c = (X.box ??= {})[k]; if (c && (c.final || Date.now() - c.at < 20000)) return;
  try { X.box[k] = boxOf(g, await espn(`${SPORTS[g.sp || 'nfl'].espn}/summary?event=${g.id}`)); } catch {}
}
// one ESPN summary per live game you have a bet on: box score (player props) and play-by-play (the tracker on Sweat).
// Games with only game-line bets are fetched while Sweat is open; games with a player prop whenever scores refresh.
async function xLoadBox(){
  const need = new Set(), sweat = S.tab==='bets' && S.bview==='sweat';
  const legs = list => (list || []).filter(x=>x.status==='pending' && !isFut(x)).flatMap(x=>x.legs || [x]);
  // open duel bets on the duel page: their live games' box scores feed the duel projection (market_key marks them as needing one)
  const dl = S.tab==='profile' && S.ppage==='duel' && X.duel?.status==='active' ? X.duel.bets.filter(b=>b.status==='pending').map(b=>{ const g = X.duel.games.find(x=>x.id===b.match_id); return g && { ...b, home:g.home, away:g.away, commence_time:g.commence_time, market_key:'player_duel' }; }).filter(Boolean) : [];
  for (const [l, own] of [...legs(S.bets).map(l=>[l, true]), ...legs(X.feed).map(l=>[l, false]), ...dl.map(l=>[l, false])]){
    if (!started(l)) continue;
    const k = l.away+'|'+l.home, g = S.live?.[k]; if (!g || g.state==='pre' || !g.id) continue;
    if (String(l.market_key || '').startsWith('player_') || (g.sp==='soccer' && own) || (sweat && own)) need.add(k);
  }
  X.box ??= {};
  const before = Object.fromEntries([...need].map(k=>[k, X.box[k]?.plays?.at(-1)?.id]));
  await Promise.all([...need].map(xBox));
  pbpFlips(before);
  if (sweat && Object.values(S.live || {}).some(g=>simOn(g.sp || 'nfl') && g.state==='in')) await xSimLive().catch(()=>false);
}
function propLive(l, score, clock){
  const mk = String(l.market_key || ''); if (!mk.startsWith('player_') || /_(q[1-4]|h[12])$/.test(mk)) return null;
  const b = X.box?.[l.away+'|'+l.home]; if (!b) return null;
  const stat = mk.slice(7).replace(/_alternate$/,''), who = pnorm(l.sel_player || l.sel_label), f = fam(b.sp || 'nfl'), T = STATS[f];
  if (stat==='1st_td' || (stat==='first_basket' && f==='bb') || (stat==='first_goal_scorer' && f==='sc')){
    const what = f==='bb' ? 'basket' : f==='sc' ? 'goal' : 'TD';
    if (!b.scorers.length) return { k:'live', good:false, amber:true, text:`No ${what} yet`, close:1, w:10, score, clock };
    const hit = b.scorers[0]===who; return { k: hit?'won':'lost', good:hit, text: hit ? 'Scored first' : 'Someone else scored first', close:99, w:100, score, clock };
  }
  let v, unit;
  if (f==='fb' && (stat==='anytime_td' || stat==='tds_over')){ v = b.scorers.filter(n=>n===who).length; unit = v===1 ? 'TD' : 'TDs'; }
  else if (T[stat]){ v = T[stat][0](b.stats[who] || {}); unit = T[stat][1]; }
  else return null;
  const pt = l.sel_point==null ? null : Number(l.sel_point), target = pt==null ? 1 : Math.floor(pt) + 1, against = /^(under|no)$/i.test(l.sel_label);
  const prog = pt==null ? (v ? `${v} ${unit}` : `No ${unit.replace(/s$/,'')} yet`) : `${v} / ${pt} ${unit}`;
  if (v >= target) return against ? { k:'lost', good:false, text:`Over the line · ${v} ${unit}`, close:99, w:100, score, clock } : { k:'won', good:true, text:`Hit · ${v} ${unit}`, close:99, w:100, score, clock };
  return against ? { k:'live', prop:true, good:true, text:prog, close:(target - v)/target*10, w:Math.max(6, 100 - v/target*100), score, clock }
                 : { k:'live', prop:true, good:false, amber:true, text:prog, close:(target - v)/target*10, w:Math.max(6, v/target*100), score, clock };
}
const swCls = s => s.k==='pre' ? 'pre' : s.k==='unk' || s.tie || s.amber ? 'warn' : s.good ? 'ok' : 'no';
const isTight = s => s.k==='live' && (s.prop ? s.close<=2.5 : s.close<=8);
// score + how the pick is doing, for one bet (legs = its picks). null until a game has kicked off.
function liveSum(legs, par){
  const ss = legs.map(l=>legLive({ ...l, legStatus: par ? l.status : null }));
  if (!ss.some(s=>s.k!=='pre')) return null;
  if (!par){ const s = ss[0]; return { ss, small:`${esc(s.score || '')}${s.clock ? ` · <em class="lv">● ${esc(s.clock)}</em>` : ''}`, pill:`<span class="xpill sw-${swCls(s)}">${esc(s.text)}</span>` }; }
  const dead = ss.some(s=>s.k==='lost'), ok = ss.filter(s=>s.k==='won' || (s.k==='live' && s.good)).length, live = ss.filter(s=>s.k==='live' || s.k==='unk');
  const risk = live.filter(s=>s.k==='live' && !s.good), pool = risk.length ? risk : live, key = pool.length ? pool.reduce((a,b)=>a.close<=b.close?a:b) : null;
  return { ss, dead, small: dead ? 'A pick has already lost' : `${ok} of ${ss.length} picks on track`, pill: dead ? '<span class="xpill sw-no">Out</span>' : key ? `<span class="xpill sw-${swCls(key)}">${esc(key.text)}</span>` : '' };
}
// card stripe for an open bet: green on track, red unlikely to hit, yellow (default) not started or too close to call
function xTrack(x){
  if (x.status!=='pending' || isFut(x) || !(x.legs ? x.legs.length : x.outcome_id!=null)) return '';
  const ss = (x.legs || [x]).map(l=>legLive({ ...l, legStatus: x.legs ? l.status : null })).filter(q=>q.k!=='void'), c = ss.map(swCls);
  if (!c.length) return '';
  return c.includes('no') ? 'tr-no' : c.every(k=>k==='ok') ? 'tr-ok' : '';
}
function xLiveLine(x){
  if (x.status!=='pending' || isFut(x) || !(x.legs ? x.legs.length : x.outcome_id!=null)) return '';
  const r = liveSum(x.legs || [x], !!x.legs);
  return r ? `<div class="clv livel"><small>${r.small}</small>${r.pill}</div>` : '';
}
// 2A parlay tracker: every pick as a segment, plus a one-line count
function xParlayTrack(x){
  if (x.status!=='pending' || !x.legs) return '';
  const ss = x.legs.map(l=>legLive({ ...l, legStatus:l.status })); if (!ss.some(s=>s.k!=='pre')) return '';
  const n = k => ss.filter(k).length, won = n(s=>s.k==='won'), lost = n(s=>s.k==='lost'), ok = n(s=>s.k==='won' || (s.k==='live' && s.good)), risk = n(s=>s.k==='live' && !s.good), pre = n(s=>s.k==='pre');
  const parts = [lost ? `Out · ${lost} pick${lost===1?'':'s'} lost` : `${ok} of ${ss.length} picks on track`, won ? `${won} won` : '', !lost && risk ? `${risk} at risk` : '', pre ? `${pre} to come` : ''].filter(Boolean);
  const rest = parts.slice(1).join(' · ');
  return `${rest ? `<div class="ptrk">${rest}</div>` : ''}<div class="psegs" role="img" aria-label="${esc(parts.join(', '))}">${ss.map(q=>`<i class="sw-${swCls(q)}"></i>`).join('')}</div>`;
}
// 8A projected bankroll: what today looks like if every live game ended now
function xProjected(){
  const open = S.bets.filter(x=>x.status==='pending' && !isFut(x) && (x.legs ? x.legs.length : x.outcome_id!=null)), rows = [];
  let pre = 0, total = Number(S.player?.balance ?? 0);
  for (const x of open){
    const ss = (x.legs || [x]).map(l=>legLive({ ...l, legStatus: x.legs ? l.status : null })), stake = Number(x.stake), ret = stake*Number(x.odds);
    // a live bet is a price, not a score that can hold: it counts at its stake
    if (!ss.some(s=>s.k!=='pre') || isLive(x)){ pre += stake; continue; }
    const name = x.legs ? `${x.legs.length}-pick parlay` : betTitle(x).sel, bad = ss.find(s=>s.k==='live' && !s.good && !s.tie);
    const r = ss.some(s=>s.k==='lost') ? [0, 'a pick has lost', 'no'] : ss.every(s=>s.k==='won' || (s.k==='live' && s.good)) ? [ret, x.legs ? 'every pick on track' : ss[0].text.toLowerCase(), 'ok']
            : bad ? [0, x.legs ? 'a pick is behind' : bad.text.toLowerCase(), bad.amber ? 'warn' : 'no'] : [stake, 'too early to call', 'pre'];
    total += r[0]; rows.push({ name, v:r[0], why:r[1], c:r[2], back:r[2]==='pre' });
  }
  if (!rows.length) return '';
  total += pre;
  const bal = Number(S.player?.balance ?? 0), m0 = n => money(n).replace('.00',''), shown = rows.slice(0, 5), more = rows.slice(5);
  const line = (k, v, c) => `<div class="pjr"><span>${k}</span><b class="${c ? 'sw-'+c : ''}">${v}</b></div>`;
  return `<div class="card proj"><div class="muted small" style="font-weight:700;letter-spacing:.5px">IF SCORES HOLD</div>
    <div class="clvbig"><b class="cond">${m0(total)}</b><small class="${total>=bal?'sw-ok':'sw-no'}" style="font-weight:700">${signedMoney(total-bal)} on now</small></div>
    <div style="margin-top:8px">${line('Bankroll now', m0(bal))}${shown.map(r=>line(`${esc(r.name)} · ${esc(r.why)}`, r.v ? '+'+m0(r.v)+(r.back?' back':'') : '$0', r.c==='pre'?'':r.c)).join('')}${
      more.length ? line(`${more.length} more live bet${more.length===1?'':'s'}`, '+'+m0(more.reduce((a,r)=>a+r.v,0))) : ''}${pre ? line('Bets not started · stake back', '+'+m0(pre)+' back') : ''}</div>
    <p class="muted small" style="margin:8px 0 0">Counts live bets as they stand now and hands back the stake on bets that have not started or cannot be called yet. Not a prediction.</p></div>`;
}
// ----- live bet tracker: the plays that moved each open bet (ESPN play-by-play, loaded by xLoadBox) -----
const perTxt = (sp, n) => { if (n==null) return ''; const f = fam(sp);
  if (f==='hk') return n<=3 ? `P${n}` : n===4 ? 'OT' : n===5 ? 'SO' : `${n-3}OT`;
  if (sp==='ncaab') return n<=2 ? `H${n}` : n===3 ? 'OT' : `${n-2}OT`;
  if (f==='mlb') return `Inning ${n}`;
  return n<=4 ? `Q${n}` : n===5 ? 'OT' : `${n-4}OT`; };
// where a full-game pick stands at a given score
function lineAt(l, as, hs){
  const mine = l.sel_label===l.home ? hs - as : as - hs, tot = hs + as, pt = Number(l.sel_point), d = n => ptxt(n).replace(/ pts?$/,'');
  if (l.market_key==='h2h') return { good: mine>0, tie: mine===0, text: mine>0 ? `Winning by ${mine}` : mine<0 ? `Losing by ${-mine}` : 'Tied' };
  if (l.market_key==='spreads'){ const m = mine + pt; return { good: m>0, tie: m===0, text: m>0 ? `Covering by ${d(m)}` : m<0 ? `Short by ${d(m)}` : 'Push as it stands' }; }
  if (l.market_key==='totals'){ const over = l.sel_label==='Over', m = tot - pt;
    return over ? { good: m>0, text: m>0 ? `Over · ${tot} total` : `${tot} of ${pt}` } : { good: m<0, text: m<0 ? `Under · ${tot} of ${pt}` : `Over the line · ${tot}` }; }
  return null;
}
const plain = t => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g,'').replace(/\s+/g,' ').trim();
// does a play involve the pick's player? Basketball and hockey tag players by id; football names them in the text ("J.Addison pass")
function playFor(q, l, b){
  const nm = plain(l.sel_player); if (!nm) return false;
  const id = b.ids?.[pnorm(l.sel_player)]; if (id && q.ids.includes(id)) return true;
  const w = nm.split(' '), t = plain(q.t), last = w.at(-1);
  return t.includes(nm) || (w.length > 1 && (t.includes(`${w[0][0]}.${last}`) || t.includes(`${w[0][0]}. ${last}`)));
}
// the plays that matter to one pick, oldest first: scoring plays for game lines (with where the pick stood after each), the player's plays for a prop
function legPlays(l, b){
  const mk = String(l.market_key || '');
  if (l.sel_player) return b.plays.filter(q=>playFor(q, l, b)).map(q=>({ q }));
  const sc = b.plays.filter(q=>q.sc && Number.isFinite(q.hs) && Number.isFinite(q.as));
  if (!FULL.has(mk)) return sc.map(q=>({ q }));
  let prev = lineAt(l, 0, 0);
  return sc.map(q=>{ const st = lineAt(l, q.as, q.hs), flip = !!prev && st.good!==prev.good && !st.tie; prev = st; return { q, st, flip }; });
}
const gameKey = l => l.away+'|'+l.home;
function pbpBox(x, legs){
  const L = legs.map(q=>q.l).filter(l=>started(l) && X.box?.[gameKey(l)]?.plays?.length);
  if (!L.length) return '';
  const id = String(x.id), open = X.pbpOpen?.has(id), many = (x.legs || []).length > 1;
  const short = l => fullSel({ market_key:l.market_key, label:l.sel_label, player:l.sel_player, point:l.sel_point });
  // newest play of the bet's games: the game whose pick is nearest to the edge comes first
  const b0 = X.box[gameKey(L[0])], last = b0.plays.at(-1), g0 = L[0];
  const lastRow = last ? `<div class="last"><small>LAST PLAY · ${esc([perTxt(b0.sp, last.per), last.clk].filter(Boolean).join(' '))}${L.length > 1 ? ' · ' + esc(vs(g0)) : ''}</small><span>${esc(last.t)}</span></div>` : '';
  const items = [];
  // basketball scores every possession: a game-line pick lists the swings plus the last few baskets
  for (const l of L){ const b = X.box[gameKey(l)], all = legPlays(l, b), busy = fam(b.sp)==='bb' && !l.sel_player;
    all.forEach((it, i)=>{ if (!busy || it.flip || i >= all.length - 6) items.push({ ...it, l, b, i }); }); }
  items.sort((a, c)=>L.indexOf(a.l) - L.indexOf(c.l) || c.i - a.i);
  const n = items.length;
  const row = it => { const q = it.q, cls = it.st ? 'sw-' + (it.st.tie ? 'warn' : it.st.good ? 'ok' : 'no') : '';
    const tag = it.st ? (it.flip ? 'Now ' + it.st.text.charAt(0).toLowerCase() + it.st.text.slice(1) : it.st.text) : many ? short(it.l) : it.l.sel_player ? 'Your player' : '';
    const sc = Number.isFinite(q.as) && Number.isFinite(q.hs) ? ` · ${nick(it.l.away)} ${q.as}–${q.hs} ${nick(it.l.home)}` : '';
    return `<li class="${cls} ${it.flip ? 'flip' : ''}"><small>${esc([perTxt(it.b.sp, q.per), q.clk].filter(Boolean).join(' '))}${esc(sc)}</small><span>${esc(q.t)}</span><em>${esc(tag)}</em></li>`; };
  const list = open ? `<ol class="pbpl">${n ? items.slice(0, 15).map(row).join('') : '<li class="none">No plays for this bet yet.</li>'}</ol>` : '';
  const flips = items.filter(it=>it.flip).length;
  return `<div class="pbp">${lastRow}<button class="more" data-pbp="${esc(id)}" aria-expanded="${!!open}"><span>${n ? `${n} play${n===1?'':'s'} for this bet${flips ? ` · ${flips} swing${flips===1?'':'s'}` : ''}` : 'Play by play'}</span><i aria-hidden="true">⌄</i></button>${list}</div>`;
}
// a scoring play that flips one of your picks (covering → short, winning → losing) gets a toast, while the app is open
function pbpFlips(before){
  if (document.visibilityState!=='visible') return;
  for (const x of S.bets || []){
    if (x.status!=='pending' || isFut(x)) continue;
    for (const l of x.legs || [x]){
      const k = gameKey(l), b = X.box?.[k]; if (!b?.plays?.length || !FULL.has(l.market_key) || before[k]==null || before[k]===b.plays.at(-1).id) continue;
      const at = b.plays.findIndex(q=>q.id===before[k]), fresh = new Set(b.plays.slice(at + 1).map(q=>q.id));
      const hit = legPlays(l, b).filter(it=>it.flip && fresh.has(it.q.id)).at(-1); if (!hit) continue;
      const sel = fullSel({ market_key:l.market_key, label:l.sel_label, player:l.sel_player, point:l.sel_point });
      toast(`${sel}: now ${hit.st.text.charAt(0).toLowerCase() + hit.st.text.slice(1)} · ${hit.q.t.length > 60 ? hit.q.t.slice(0, 58) + '…' : hit.q.t}`);
      sfx(hit.st.good ? 'add' : 'remove'); return;
    }
  }
}
// ----- BetSim model (NBA, NFL, NHL, college basketball and football, soccer, MLB): chance to hit, worked out in the browser -----
// The model for each NBA game (sim_models, tuned before tip-off to the real spread, total and player prop lines) plays the
// rest of the game out from the live score and box score 1,500 times. It's an estimate, labelled as one; it never sets a price.
const SIM = { mods:{}, res:{}, ch:{}, lib:null };
const simLib = () => SIM.lib ??= import('../sim/sports.js').catch(e=>{ SIM.lib = null; throw e; });
async function simModel(mid){
  const c = SIM.mods[mid]; if (c && (c.d || Date.now()-c.at < 300e3)) return c.d;
  let r = {}; try { r = await sb.rpc('get_sim_model', { p_match: mid }); } catch {}
  SIM.mods[mid] = { d: r.data?.model ? r.data : null, at: Date.now() }; return SIM.mods[mid].d;
}
const simLegOf = (P, l, g, ix) => P.legFor({ market_key: l.market_key, label: l.sel_label, point: l.sel_point, player: l.sel_player }, { home: l.home, away: l.away }, ix);
// the simulated rest of one game, from the live state (or from tip-off before it starts); cached per play
async function simGame(l){
  const L = await simLib(), d = await simModel(l.match_id); if (!d) return null;
  const A = L.forGame(d.model), M = A, P = A;
  const k = l.away+'|'+l.home, g = S.live?.[k], b = X.box?.[k], sc = !!A.states, now = sc && b?.sum && g?.state!=='pre' ? A.states(b.sum).at(-1) : null, last = sc ? now && { id:'s'+Math.round(now.sec), hs:now.hs, as:now.as+':'+b.at } : b?.plays?.at(-1);
  if (g && g.state!=='pre' && !last) return null;   // in progress (or over) but no box score yet: no projection
  const tag = g && g.state!=='pre' ? last.id+':'+last.hs+':'+last.as : 'pre', c = SIM.res[l.match_id];
  if (c && c.tag===tag) return c;
  const game = P.fromJSON(d.model), ix = P.playerIndex(game);
  let from = null;
  if (tag!=='pre' && sc) from = now;
  else if (tag!=='pre'){
    const box = {};
    for (const [name, id] of Object.entries(b.ids || {})) box[id] = A.liveBox(b.stats[name]);
    from = { sec: Math.max(0, A.secs(last.per || 1, last.clk, !!d.model.playoff)), hs: Number(last.hs) || 0, as: Number(last.as) || 0, box };
  }
  const res = M.simulate(game, 1500, { seed: 7, from });
  return SIM.res[l.match_id] = { tag, res, ix, M, P };
}
// chance a bet (single or parlay) wins: legs in sports the model covers only; settled parlay legs count as done
async function simChance(x){
  const legs = (x.legs || [x]).filter(l=>l.status!=='won' && l.status!=='void' && l.status!=='push');
  if (legs.some(l=>l.status==='lost')) return 0;
  if (!legs.length || legs.some(l=>!simOn(S.live?.[l.away+'|'+l.home]?.sp || sportId(matchOf(l))))) return null;
  let p = 1;
  for (const mid of [...new Set(legs.map(l=>l.match_id))]){
    const L = legs.filter(l=>l.match_id===mid), sg = await simGame(L[0]); if (!sg) return null;
    const hits = L.map(l=>{ const leg = simLegOf(sg.P, l, null, sg.ix); return leg && sg.M.legHits(sg.res, leg); });
    if (hits.some(h=>!h)) return null;
    p *= sg.M.jointChance(hits);
  }
  return p;
}
async function xSimLive(){
  const open = S.bets.filter(x=>x.status==='pending' && !isFut(x) && (x.legs || [x]).some(l=>{ const g = S.live?.[l.away+'|'+l.home]; return g && g.state==='in' && simOn(g.sp || 'nfl'); }));
  let changed = false;
  for (const x of open){ let p = null; try { p = await simChance(x); } catch {}
    const k = String(x.id), was = SIM.ch[k]?.p; if (p==null){ if (SIM.ch[k]) { delete SIM.ch[k]; changed = true; } continue; }
    if (was==null || Math.round(was*100)!==Math.round(p*100)){ SIM.ch[k] = { p, was: was ?? null, at: Date.now() }; changed = true; } }
  return changed;
}
const simPct = p => p >= .995 ? '99%+' : p > 0 && p < .01 ? 'under 1%' : Math.round(p*100)+'%';
function simChip(x){
  const c = SIM.ch[String(x.id)]; if (!c) return '';
  const d = c.was==null ? 0 : Math.round(c.p*100) - Math.round(c.was*100);
  return `<div class="simch"><span>BetSim model</span><b class="xnum">${simPct(c.p)}</b><small>to hit${d ? ` <em class="${d>0?'up':'dn'}">${d>0?'▲':'▼'} ${Math.abs(d)}</em>` : ''}</small></div>`;
}
// a prop reached its number while you watch: a buzz and the win sound (once each)
function hitFx(){ clearTimeout(S.hitT); S.hitT = setTimeout(()=>{ sfx('win'); }, 60); }
function renderSweat(){
  // props that had already hit when Sweat opened get the stamp, but no buzz
  if (!S.hitSeen){ S.hitSeen = new Set(); setTimeout(()=>{ S.hitNew = new Set(); }, 0); }
  const open = S.bets.filter(x=>x.status==='pending' && !isFut(x) && (x.legs ? x.legs.length : x.outcome_id!=null));
  if (!open.length) return '<div class="empty"><b>Nothing to sweat</b>Your open bets show here with the live score once their games kick off.<br><button class="btn ghost" data-tab="games">Today’s games ›</button></div>';
  const cls = swCls;
  const rows = open.map(x=>{
    const legs = (x.legs || [x]).map(l=>({ l, s: legLive({ ...l, legStatus: x.legs ? l.status : null }) }));
    const dead = legs.some(q=>q.s.k==='lost'), live = legs.filter(q=>q.s.k==='live' || q.s.k==='unk'), anyStarted = legs.some(q=>q.s.k!=='pre');
    const risk = live.filter(q=>q.s.k==='live' && !q.s.good), pool = risk.length ? risk : live;
    const key = live.length ? pool.reduce((a,b)=>a.s.close<=b.s.close?a:b) : legs.find(q=>q.s.k==='pre') || legs[0];
    return { x, legs, dead, key, rank: dead ? 1e6 : live.length ? key.s.close : anyStarted ? 500 : 1000 + new Date(key.l.commence_time).getTime()/1e11 };
  }).sort((a,b)=>a.rank-b.rank);
  const inPlay = rows.filter(r=>r.rank<1000).length;
  const sel = l => fullSel({ market_key:l.market_key, label:l.sel_label, player:l.sel_player, point:l.sel_point });
  const pill = (s, t) => `<span class="xpill sw-${cls(s)}">${esc(t ?? s.text)}</span>`;
  const bar = s => `<span class="swbar sw-${cls(s)}"><i style="width:${Math.round(s.w)}%"></i></span>`;
  const ret = x => `<span class="r"><b class="xnum">${money(Number(x.stake)*Number(x.odds)).replace('.00','')}</b><small>to return</small></span>`;
  const cardOf = ({ x, legs, dead, key })=>{
    if (!x.legs){ const s = legs[0].s, t = betTitle(x);
      if (s.k==='won' && /^Hit · \d/.test(s.text || '')){ const id = String(x.id), fresh = S.hitSeen && !S.hitSeen.has(id); (S.hitNew ??= new Set()); if (fresh){ S.hitNew.add(id); hitFx(); } (S.hitSeen ??= new Set()).add(id);
        const v = (s.text.match(/(\d+)\s+(.+)$/) || []), need = x.sel_point == null ? 1 : Math.floor(Number(x.sel_point)) + 1;
        return `<div class="card swc swhit ${S.hitNew.has(id) ? 'new' : ''}"><div class="top"><span class="t"><b>${esc(t.sel)}</b><small>${esc(t.market)} · ${esc(vs(x))}</small></span></div>
          <div class="hbig"><b class="cond">${esc(v[1] || '')}</b><small>${esc(v[2] || '')} · needed ${need}</small><i class="hstamp" aria-hidden="true">HIT</i></div><span class="swbar sw-ok"><i style="width:100%"></i></span>
          <div class="mid"><small>${esc(s.score || '')}${s.clock ? ` · <em class="lv">● ${esc(s.clock)}</em>` : ''}</small><b class="sw-ok" style="white-space:nowrap">+${money(Number(x.stake)*Number(x.odds) - Number(x.stake))} when it settles</b></div></div>`; }
      return `<div class="card swc"><div class="top"><span class="t"><b>${esc(t.sel)}</b><small>${esc(t.market)} · ${esc(vs(x))}</small></span>${ret(x)}</div>
        <div class="mid"><small>${esc(s.score || '')}${s.clock ? ` · <em class="lv">● ${esc(s.clock)}</em>` : ''}</small>${pill(s)}</div>${s.k==='pre' ? '' : bar(s)}${simChip(x)}${pbpBox(x, legs)}${roomLink(legs)}</div>`; }
    const ok = legs.filter(q=>q.s.k==='won' || (q.s.k==='live' && q.s.good)).length, lost = legs.filter(q=>q.s.k==='lost').length, started1 = legs.some(q=>q.s.k!=='pre');
    const head = dead ? [`${lost} pick${lost===1?'':'s'} already lost`, 'Out'] : !started1 ? ['No picks started yet', 'Not started'] : [`${ok} of ${legs.length} picks on track`, key.s.text];
    return `<div class="card swc ${dead?'dead':''}"><div class="top"><span class="t"><b>${legs.length}-Pick Parlay <i>${fmtOdds(x.odds)}</i></b><small>${money(x.stake).replace('.00','')} stake</small></span>${ret(x)}</div>
      <div class="mid"><small>${esc(head[0])}</small>${dead ? '<span class="xpill sw-no">Out</span>' : pill(key.s, head[1])}</div>
      ${legs.map(({ l, s })=>`<div class="swleg"><span class="d sw-${cls(s)}"></span><span class="t"><b>${esc(sel(l))}</b><small>${esc(s.score || vs(l))}${s.clock ? ' · '+esc(s.clock) : ''}</small></span><em class="sw-${cls(s)}">${esc(s.text)}</em></div>`).join('')}
      ${started1 ? bar(dead ? { k:'lost', w:100 } : key.s) : ''}${dead ? '' : simChip(x)}${pbpBox(x, legs)}${dead ? '' : roomLink(legs)}</div>`;
  };
  const grpOf = r => { if (r.dead) return 'out'; const lv = r.legs.filter(q=>q.s.k==='live' || q.s.k==='unk'); if (!lv.length) return r.legs.some(q=>q.s.k==='won') ? 'ok' : 'pre';
    return lv.some(q=>isTight(q.s)) ? 'close' : lv.every(q=>q.s.k==='unk') ? 'play' : lv.every(q=>q.s.k==='unk' || q.s.good) ? 'ok' : 'back'; };
  const G = { close:[], ok:[], back:[], play:[], pre:[], out:[] }; rows.forEach(r=>G[grpOf(r)].push(r));
  const liveN = G.close.length + G.ok.length + G.back.length + G.play.length, tN = G.close.length;
  const lvl = !liveN ? null : !tN ? ['LOW', 'ok', .22] : tN/liveN >= .5 ? ['HIGH', 'no', .86] : ['MEDIUM', 'warn', .55];
  const dial = !lvl ? `<div class="swhead"><b>${rows.length} open bet${rows.length===1?'':'s'}</b><small>none in play yet</small></div>` : `<div class="card dial sw-${lvl[1]}">
    <svg role="img" aria-label="Sweat level ${lvl[0].toLowerCase()}" viewBox="0 0 220 124" width="220" height="124"><path d="M20 110 A90 90 0 0 1 200 110" fill="none" stroke="var(--card2)" stroke-width="16" stroke-linecap="round"/>
      <path d="M20 110 A90 90 0 0 1 200 110" pathLength="100" stroke-dasharray="${Math.round(lvl[2]*100)} 100" fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round"/>
      <circle cx="${(110 - 90*Math.cos(Math.PI*lvl[2])).toFixed(1)}" cy="${(110 - 90*Math.sin(Math.PI*lvl[2])).toFixed(1)}" r="11" fill="var(--text)"/></svg>
    <b class="cond">${lvl[0]}</b><small>${tN ? `${tN} of your ${liveN} live bet${liveN===1?'':'s'} ${tN===1?'is':'are'} within one score` : `None of your ${liveN} live bet${liveN===1?'':'s'} is within one score`}</small></div>`;
  const sec = (k, t) => G[k].length ? `<div class="slot cond"><span>${t}</span></div>` + G[k].map(cardOf).join('') : '';
  return dial + sec('close','CLOSEST CALLS') + sec('back','NEEDS A COMEBACK') + sec('ok','ON TRACK') + sec('play','IN PLAY') + sec('pre','NOT STARTED') + sec('out','OUT') + '<p class="disclaimer">Live scores from ESPN, refreshed every 30 seconds. Status is shown for the winner, spread, total and most player props; other bets show the score only. Nothing settles until the game is final.</p>';
}

// ----- 6. closing line -----
async function xLoadClose(){ const [r, f] = await Promise.all([sb.rpc('get_closing_lines', { p_player: pid }), sb.rpc('get_fair_sides', { p_player: pid })]); if (!r.error) X.close = Object.fromEntries((r.data || []).map(c=>[c.id, c])); if (!f.error) X.fair = Object.fromEntries((f.data || []).map(c=>[c.id, Number(c.opp)])); }
function clv(x){
  const c = X.close?.[x.id]; if (!c || x.legs || !FULL.has(x.market_key)) return null;
  const hasPt = x.market_key!=='h2h', sp = Number(x.sel_point), cp = Number(c.point);
  const d = !hasPt ? 0 : x.market_key==='spreads' ? sp - cp : x.sel_label==='Over' ? cp - sp : sp - cp;
  const dp = Number(x.odds) - Number(c.price), sig = n => (n>0?'+':n<0?'−':'')+Math.abs(n);
  const show = (pt, pr) => !hasPt ? fmtOdds(pr) : x.market_key==='totals' ? `${x.sel_label[0]} ${pt}` + (d===0 ? ' '+fmtOdds(pr) : '') : sig(pt) + (d===0 ? ' '+fmtOdds(pr) : '');
  const r = d!==0 ? (d>0 ? 1 : -1) : Math.abs(dp) < 0.005 ? 0 : dp>0 ? 1 : -1;
  const pp = Math.round(Math.abs(((Number(x.odds) - 1)/(Number(c.price) - 1) - 1)*100));
  return { r, you: show(sp, x.odds), close: show(cp, c.price), text: r===0 ? 'Same as close' : d!==0 ? `${ptxt(d)} ${r>0 ? 'better' : 'worse'}` : `${pp ? pp + '%' : 'Under 1%'} ${r>0 ? 'better' : 'worse'} payout` };
}
function xCloseLine(x){ const c = clv(x); return c ? `<div class="clv">${c.r ? TRI(c.r > 0) : ''}<small class="clvt">You got <b>${esc(c.you)}</b> · closed <b>${esc(c.close)}</b></small><span class="xpill ${c.r>0?'sw-ok':c.r<0?'sw-no':''}">${esc(c.text)}</span></div>` : ''; }

// ----- 8. calculator -----
const toDec = s => { s = String(s).trim().replace('−','-'); const v = Number(s); if (!s || !Number.isFinite(v)) return null;
  if (/^[+-]/.test(s) || Math.abs(v)>=100) return Math.abs(v)<100 ? null : v>0 ? 1+v/100 : 1+100/-v; return v>1 ? v : null; };
const toFrac = d => { const x = d-1; let best = [1,1], err = 9; for (let q=1;q<=100;q++){ const p = Math.round(x*q), e = Math.abs(x-p/q); if (p>0 && e<err-1e-9){ best=[p,q]; err=e; if (e<1e-6) break; } } return best.join('/'); };
const beRate = (d, n = 1) => d > 1000 ? `1 in ${Math.round(d).toLocaleString()}` : (100/d).toFixed(n)+'%';
function calcOut(){
  const d = toDec($('#cOdds')?.value ?? ''), st = Number($('#cStake')?.value) || 0, o = $('#cOut'); if (!o) return;
  o.innerHTML = !d ? '<p class="muted small" style="margin:10px 0 0">Type odds like −110, +150 or 2.50.</p>' : `<div class="tiles two" style="margin-top:12px"><div class="tile"><small>To win</small><b style="color:var(--accent-ink)">${money(st*(d-1))}</b></div><div class="tile"><small>Total return</small><b>${money(st*d)}</b></div></div>
    <div class="berow"><span>Break-even win rate</span><b class="xnum">${beRate(d)}</b></div><span class="popbar amber"><i style="width:${Math.min(100,100/d).toFixed(1)}%"></i></span>
    <p class="muted small" style="margin:6px 0 0">You need to win more than ${beRate(d)} of bets at ${american(d)} just to stay level.</p>`;
}
function convFrom(id){
  const v = $('#'+id).value.trim().replace('−','-'); let d = null;
  if (id==='cvA'){ const n = Number(v); d = Number.isFinite(n) && Math.abs(n)>=100 ? (n>0 ? 1+n/100 : 1+100/-n) : null; }
  else if (id==='cvD'){ const n = Number(v); d = n>1 ? n : null; }
  else if (id==='cvF'){ const m = v.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/); d = m && Number(m[2])>0 && Number(m[1])>0 ? 1+Number(m[1])/Number(m[2]) : null; }
  else { const n = Number(v.replace('%','')); d = n>0 && n<100 ? 100/n : null; }
  if (!d) return $('#cvSay').innerHTML = '';
  const set = (k, val) => { if (k!==id) $('#'+k).value = val; };
  set('cvA', american(d).replace('−','-')); set('cvD', d.toFixed(2)); set('cvF', toFrac(d)); set('cvP', (100/d).toFixed(1));
  $('#cvSay').innerHTML = `<b>What ${american(d)} means</b><small>A $100 bet wins ${money(100*(d-1)).replace('.00','')}. The sportsbook is pricing this as about a ${(100/d).toFixed(0)}% chance, so it has to hit more often than that to be worth it.</small>`;
}
function renderCalc(){
  const f = (id, label, val, attrs='') => `<label class="cf">${label}<input class="xin" id="${id}" value="${val}" autocomplete="off" ${attrs}></label>`;
  setTimeout(()=>{ calcOut(); if ($('#cvA')) convFrom('cvA'); }, 0);
  return `<button class="back" data-ppage="">‹ Profile</button>
    <div class="card"><div class="lmh"><span>Payout calculator</span></div><div class="cfrow">${f('cStake','Stake ($)','25','type="number" inputmode="decimal" min="0"')}${f('cOdds','Odds','-110','inputmode="text"')}</div>
      <div id="cOut"></div><div class="muted small" style="margin:12px 0 6px">Try another price</div><div class="tagrow">${['-110','+100','+150','+250','+500'].map(p=>`<button class="tagc" data-cprice="${p}">${p.replace('-','−')}</button>`).join('')}</div></div>
    <div class="card"><div class="lmh"><span>Odds converter</span><span class="muted small">type in any box</span></div>
      <div class="cfrow">${f('cvA','American','+150','inputmode="text"')}${f('cvD','Decimal','','inputmode="decimal"')}</div><div class="cfrow">${f('cvF','Fraction','','inputmode="text"')}${f('cvP','Chance it implies (%)','','inputmode="decimal"')}</div>
      <div class="say" id="cvSay" style="border:0;padding-bottom:0"></div></div>
    <p class="disclaimer">Plain arithmetic on the price you type. Nothing here is a prediction.</p>`;
}
// Parlay breakdown for same-game picks: legs multiplied vs the same-game price, the model's chance to hit, weakest leg
function sgBreakdown(){
  return sgGroups().map(L=>{ const q = S.sgq[sgKey(L)], m = matchOf(L[0]); if (!q?.price) return '';
    const ch = id => q.legs?.find(l=>String(l.id)===String(id))?.chance, wk = L.find(o=>String(o.id)===String(q.weakest));
    const corr = q.lift > 1.02 ? 'These picks tend to win together, so the price is lower than the legs multiplied.' : q.lift < 0.98 ? 'These picks tend to pull against each other, but the price never goes above the legs multiplied.' : 'These picks barely affect each other.';
    return `<div class="sgb"><div class="berow"><span>Same game${m ? ' · '+esc(nick(m.away))+' @ '+esc(nick(m.home)) : ''}</span><b class="xnum">${fmtOdds(q.price)}</b></div>
      <small>Legs multiplied ${fmtOdds(q.product)} → same-game price ${fmtOdds(q.price)}. ${corr}</small>
      ${L.map(o=>{ const c = ch(o.id); return `<div class="sgleg${wk && o.id===wk.id ? ' wk' : ''}"><span>${esc(fullSel(o))}${wk && o.id===wk.id ? ' <em>weakest leg</em>' : ''}</span><b>${c!=null ? Math.round(c*100)+'%' : '—'}</b></div>`; }).join('')}
      <div class="berow"><span>All of them hit</span><b class="xnum">${beRate(1/q.chance, q.chance < .1 ? 1 : 0)}</b></div>
      <small class="muted">BetSim model estimate from 6,000 simulated games tuned to the real lines; 2% is held back for model error.</small></div>`; }).join('');
}
function xSlipBE(){
  const el = $('#slipBE'); if (!el) return; const n = S.slip.length, singles = n>1 && S.slipMode==='singles';
  if (!n || singles || S.slip.some(o=>o.gone)){ el.innerHTML = ''; return; }
  const d = n>1 ? parlayPrice() : Number(S.slip[0].price);
  el.innerHTML = (n>1 ? sgBreakdown() : '') + `<div class="berow"><span>Needs to win</span><b class="xnum">${beRate(d)}</b></div><span class="popbar amber"><i style="width:${Math.min(100,100/d).toFixed(1)}%"></i></span><small>of the time to break even at this price</small>`;
}

// ----- 16. reactions and league chat -----
const RX = ['🔥','👀','🤞','👏','😬','💀'];
function rxRow(x, i){
  const r = x.reactions || [];
  return `<div class="rxrow">${r.map(a=>`<button class="rx ${a.mine?'on':''}" data-rx="${i}|${a.e}" aria-pressed="${!!a.mine}" aria-label="${a.e} ${a.n}">${a.e} ${a.n}</button>`).join('')}
    ${X.rxOpen===i ? RX.filter(e=>!r.some(a=>a.e===e)).map(e=>`<button class="rx pick" data-rx="${i}|${e}" aria-label="React ${e}">${e}</button>`).join('') : `<button class="rx add" data-rxopen="${i}" aria-label="Add a reaction">+</button>`}</div>`;
}
async function xReact(i, e){
  const x = X.feed?.[i]; if (!x) return;
  const r = await rpc('toggle_reaction', { p_player: pid, p_kind: x.kind, p_id: x.id, p_emoji: e }); if (r){ x.reactions = r; X.rxOpen = null; sfx('add', 1); render(); }
}
async function xLoadMyRx(){ if (!S.login) return; const r = await sb.rpc('get_my_reactions', { p_player: pid }); if (!r.error) X.myRx = Object.fromEntries((r.data || []).map(a=>[(a.kind==='parlay'?'p':'')+a.id, a.r])); }
const xMyRx = x => { const r = X.myRx?.[x.id]; return r?.length ? `<div class="bnote rxmine">${r.map(a=>`<span class="xpill">${a.e} ${a.n}</span>`).join('')}<small>from friends</small></div>` : ''; };
async function xLoadChat(){ const id = X.league?.id; if (!id) return false; const r = await sb.rpc('get_league_chat', { p_player: pid, p_league: id }); if (r.error || X.league?.id!==id) return false;
  const j = JSON.stringify(r.data); if (j===X.chatJ) return false; X.chatJ = j; X.chat = r.data || []; return true; }
function renderChat(){
  const c = X.chat; if (!c) return bones('chat');
  const day = t => new Date(t).toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'}), tm = t => new Date(t).toLocaleTimeString([], { hour:'numeric', minute:'2-digit' });
  let last = '';
  setTimeout(()=>{ const b = $('#chatList'); if (b) b.scrollTop = b.scrollHeight; }, 0);
  return `<div class="chat" id="chatList">${c.length ? c.map(m=>{ const d = day(m.at), sep = d!==last ? `<div class="cday">${esc(d)}</div>` : ''; last = d;
      return sep + `<div class="msg ${m.me?'me':''}">${m.me ? '' : fav(m.name)}<div class="bub">${m.me ? '' : `<small class="who2">${esc(m.name)}</small>`}<span>${esc(m.body)}</span><small class="tm">${tm(m.at)}${m.can_delete ? ` · <button class="del" data-msgdel="${m.id}">Delete</button>` : ''}</small></div></div>`; }).join('')
      : '<div class="empty" style="margin:0"><b>No messages yet</b>Say something to your league.</div>'}</div>
    <div class="xadd chatin"><input class="xin" id="chatIn" maxlength="280" placeholder="Message ${esc(X.league.name)}" aria-label="Message" autocomplete="off"><button class="mini on" id="chatSend">Send</button></div>
    <p class="disclaimer">Everyone in this league can read this. You can delete your own messages; the league’s creator can delete any.</p>`;
}
async function chatPoll(){
  if (document.hidden || S.tab!=='profile' || S.ppage!=='league' || X.lgTab!=='chat') return;
  if (await xLoadChat()){ const el = $('#chatIn'), v = el?.value, f = document.activeElement===el; render(); const n = $('#chatIn'); if (n && v!=null){ n.value = v; if (f) n.focus(); } }
}
async function xClick2(t){
  const d = t.dataset;
  if (d.bview==='sweat'){ S.bview='sweat'; render(); await loadScores(); if (S.bview==='sweat') render(); }
  else if (d.rxopen!=null){ X.rxOpen = Number(d.rxopen); render(); }
  else if (d.rx){ const k = d.rx.indexOf('|'); await xReact(Number(d.rx.slice(0,k)), d.rx.slice(k+1)); }
  else if (d.lgtab){ X.lgTab = d.lgtab; render(); if (d.lgtab==='chat'){ X.chat = null; X.chatJ = null; render(); await xLoadChat(); render(); } }
  else if (t.id==='chatSend'){ const el = $('#chatIn'), v = el.value.trim(); if (!v) return true; t.disabled = true;
    if (await rpc('send_league_message', { p_player: pid, p_league: X.league.id, p_body: v }) !== undefined){ await xLoadChat(); render(); $('#chatIn')?.focus(); } else t.disabled = false; }
  else if (d.msgdel){ if (confirm('Delete this message for everyone?') && await rpc('delete_league_message', { p_player: pid, p_id: Number(d.msgdel) }) !== undefined){ await xLoadChat(); render(); } }
  else if (d.cprice){ $('#cOdds').value = d.cprice; calcOut(); }
  else return false;
  return true;
}
document.addEventListener('input', e=>{ const id = e.target.id; if (id==='cStake' || id==='cOdds') calcOut(); else if (/^cv[ADFP]$/.test(id)) convFrom(id); else if (id==='stake'){ xSlipBE(); ySlipCoach(); } });
document.addEventListener('keydown', e=>{ if (e.key==='Enter' && e.target.id==='chatIn'){ e.preventDefault(); $('#chatSend')?.click(); } if (e.key==='Enter' && e.target.id==='dmIn'){ e.preventDefault(); $('#dmSend')?.click(); } });

async function xGo(k){
  closeDlg(); $('#slip').classList.remove('open');
  if (k==='insights'){ S.tab='bets'; S.bview='insights'; }
  else { S.tab='profile'; S.ppage=k; XPAGES[k]?.[1]?.().then(render); }
  S.game=null; if (location.hash) history.replaceState(null,'',location.pathname); render(); window.scrollTo(0,0);
}
