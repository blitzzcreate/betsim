'use strict';
// ---------- bet slip (single, parlay or several singles) ----------
const legKey = o => `${o.match_id}|${o.market_key}|${o.player||''}`;
const matchOf = o => S.matches.find(x=>x.id===o.match_id) || (futOf(o.match_id)?.m || null) || (S.game?.id===o.match_id ? S.game : null);
// A parlay's price: picks from different games multiply; a same-game group (sports the BetSim model covers) uses the BetSim model's quote (sgpQuote)
const parlayPrice = () => { let a = 1; const done = new Set();
  for (const L of sgGroups()){ const q = S.sgq[sgKey(L)]; if (q?.price){ a *= q.price; L.forEach(o=>done.add(o.id)); } }
  return S.slip.reduce((x,o)=>done.has(o.id) ? x : x*Number(o.price), a); };
function togglePick(o){
  const i = S.slip.findIndex(x=>x.id===o.id), st = i<0 && pOut(o);
  if (st==='out') return toast(`${o.player} is listed as out, so there are no bets on them`);
  if (st==='doubtful') toast(`${o.player} is listed as doubtful. You get your stake back if they don’t play.`);
  // live bets are placed one at a time (no parlays): a live pick replaces the slip
  if (i<0 && S.slip.length && (isLive(o) || S.slip.some(isLive))){
    S.slip = [o]; $('#slip').classList.add('open'); syncSlip(); render();
    return toast(isLive(o) ? 'Live bets are placed one at a time' : 'Live bets can’t be combined with other picks');
  }
  if (i>=0){ S.slip.splice(i,1); }
  else {
    const j = S.slip.findIndex(x=>legKey(x)===legKey(o));
    if (j>=0){ S.slip[j]=o; toast('Swapped pick in this market'); }
    else { const c = conflictsOf(o);
      if (c.length && S.slipMode==='parlay') return openSwap(o, c);
      S.slip.push(o);
      if (S.slip.length>1 && !$('#slip').classList.contains('open')) toast(`Added — ${S.slip.length}-pick parlay`); }
    if (S.slip.length===1) $('#slip').classList.add('open');
  }
  if (!S.slip.length) $('#slip').classList.remove('open');
  syncSlip(); render();
}
// Same-game picks that depend on each other can't share a parlay (mirrors pick_groups() in the database):
// spread/alt spread/moneyline, total/alt total, a player's stat and its alt line, a player's TD markets...
function pickGroups(key, player){
  const m = key.match(PERIOD_RE), per = m ? '_'+m[1] : '', pl = player || '';
  const b = key.replace(PERIOD_RE,'').replace(/_alternate$/,'').replace(/^alternate_/,'');
  const P = s => `p:${pl}:${s}${per}`;
  if (['h2h','h2h_3_way','spreads','double_chance','draw_no_bet'].includes(b)) return ['side'+per];
  if (b==='totals') return ['total'+per];
  if (b==='correct_score') return ['side'+per, 'total'+per];
  if (b==='halftime_fulltime') return ['side','side_h1'];
  if (b==='team_totals') return [`tt${per}:${pl}`];
  if (b==='total_tds') return ['tds'+per];
  if (['player_anytime_td','player_1st_td','player_last_td','player_tds_over'].includes(b)) return [P('td')];
  if (b==='player_pass_rush_yds') return [P('pass_yds'), P('rush_yds')];
  if (b==='player_rush_reception_yds') return [P('rush_yds'), P('reception_yds')];
  if (b==='player_pass_rush_reception_yds') return [P('pass_yds'), P('rush_yds'), P('reception_yds')];
  const NB = { player_points_rebounds_assists:['points','rebounds','assists'], player_double_double:['points','rebounds','assists'], player_triple_double:['points','rebounds','assists'],
    player_points_rebounds:['points','rebounds'], player_points_assists:['points','assists'], player_rebounds_assists:['rebounds','assists'], player_blocks_steals:['blocks','steals'],
    batter_hits_runs_rbis:['batter_hits','batter_runs_scored','batter_rbis'] };
  if (NB[b]) return NB[b].map(x=>`p:${pl}:${x}`);
  if (b==='player_goals' || b==='player_goal_scorer_anytime') return [`p:${pl}:goals`];
  if (b==='player_goals_assists') return [`p:${pl}:goals`, `p:${pl}:assists`];
  if (b.startsWith('player_')) return [P(b.slice(7))];
  if (/^(batter|pitcher)_/.test(b)) return [P(b)];
  return [`${b}${per}:${pl}`];
}
// Same-game picks win or lose together, so multiplying their odds would overpay. Outside the sports the BetSim model covers
// Outside the sports the BetSim model covers (SIM_SP) a parlay holds one pick per game. There, picks the model covers can share a parlay at a
// same-game price (the model's estimate of how they move together, never more than the real prices multiplied); picks that
// overlap (pickGroups) still can't.
// Mirrors place_parlay() and the sgp edge function.
const SGP_KEYS = /^(h2h|spreads|totals|team_totals|player_(points|rebounds|assists|threes|blocks|steals|turnovers|points_rebounds_assists|points_rebounds|points_assists|rebounds_assists|blocks_steals|double_double|triple_double))$/;
const SGP_NHL = /^(h2h|spreads|totals|team_totals|player_(points|goals|assists|shots_on_goal|total_saves|goal_scorer_anytime))$/;
const SGP_FB = /^(h2h|spreads|totals|team_totals|player_(pass_yds|pass_tds|pass_attempts|pass_completions|pass_interceptions|rush_yds|rush_attempts|rush_tds|reception_yds|receptions|reception_tds|rush_reception_yds|pass_rush_yds|pass_rush_reception_yds|rush_reception_tds|tds_over|anytime_td))$/;
const SGP_BB = /^(h2h|spreads|totals|team_totals|batter_(hits|total_bases|home_runs|rbis|runs_scored|walks|strikeouts|stolen_bases|singles|doubles|triples|hits_runs_rbis)|pitcher_(strikeouts|outs|hits_allowed|walks|earned_runs))$|^(h2h|h2h_3_way|spreads|totals|team_totals)_1st_[1357]_innings$/;
const SGP_SC = /^(h2h_3_way|spreads|totals|team_totals|btts|double_chance|draw_no_bet|correct_score|first_team_to_score|total_corners|team_corners|player_(goal_scorer_anytime|goals|assists|goals_assists|shots|shots_on_target|to_receive_card))$|^(h2h_3_way|spreads|totals|team_totals|btts|correct_score)_h[12]$/;
// sports the BetSim model covers, with the markets it can put in a same-game parlay (mirrors sim/sports.js)
const SIM_SP = { nba: SGP_KEYS, ncaab: SGP_KEYS, nhl: SGP_NHL, nfl: SGP_FB, ncaaf: SGP_FB, soccer: SGP_SC, mlb: SGP_BB };
const simOn = sp => !!SIM_SP[sp];
const sgpBase = k => String(k||'').replace(/_alternate(?=$|_h[12]$|_1st_\d_innings$)/,'').replace(/^alternate_/,'');
const sgpable = o => !!o && !isLive(o) && !isFut(o) && !!SIM_SP[sportId(matchOf(o))]?.test(sgpBase(o.market_key)) && (!/double_double|triple_double|goal_scorer_anytime|anytime_td|receive_card/.test(o.market_key) || /^yes$/i.test(o.label)) && !(Number(o.point)*2 % 1); // quarter goal lines pay in halves
const overlaps = (a, b) => { const g = pickGroups(a.market_key, a.player); return pickGroups(b.market_key, b.player).some(x=>g.includes(x)); };
const related = (a, b) => a.id!==b.id && a.match_id===b.match_id && !(sgpable(a) && sgpable(b) && !overlaps(a, b));
S.sgq = {};
const sgGroups = () => { const g = new Map(); for (const o of S.slip) (g.get(o.match_id) || g.set(o.match_id, []).get(o.match_id)).push(o); return [...g.values()].filter(L=>L.length>1); };
const sgKey = L => L.map(o=>o.id).sort((a,b)=>a-b).join(',');
// a quote is usable while it's fresh and every pick still has the price it was made with
const sgqOk = L => { const q = S.sgq[sgKey(L)]; return !!q?.quote && new Date(q.expires_at) - Date.now() > 4000 && L.every(o=>q.px[o.id]===Number(o.price)); };
async function sgpQuote(L, force){
  const k = sgKey(L), cur = S.sgq[k];
  if (!force && cur && (cur.loading || (cur.error && Date.now()-cur.at < 30e3) || sgqOk(L))) return;
  S.sgq[k] = { ...(cur || {}), loading: true, error: null };
  const px = Object.fromEntries(L.map(o=>[o.id, Number(o.price)]));
  let r;
  for (let i = 0; i < 3; i++){ // a price that failed without a reason (server busy, no signal) is asked for again
    if (i) await new Promise(z=>setTimeout(z, 700*i));
    try { const { data, error } = await sb.functions.invoke('sgp', { body: { player: pid, outcomes: L.map(o=>o.id) } });
    r = data && !error && !data.error ? data : { error: (error?.context?.json ? (await error.context.json().catch(()=>null))?.error : data?.error) || null }; }
    catch { r = { error: null }; }
    if (r.quote || r.error) break;
  }
  if (!r.quote && !r.error) r = { error: 'Couldn’t price these picks right now' };
  S.sgq[k] = { ...r, px, at: Date.now(), loading: false };
  if (S.slip.length) syncSlip();
  return S.sgq[k];
}
// while picks are being added, the price is asked for once, shortly after the last one
const sgSoon = {};
function sgpSoon(L){ const m = L[0].match_id; clearTimeout(sgSoon[m]); sgSoon[m] = setTimeout(()=>{ const G = sgGroups().find(g=>g[0].match_id===m); if (G && S.slipMode==='parlay' && !sgqOk(G)) sgpQuote(G); }, 500); }
const conflictsOf = o => S.slip.filter(x=>related(x,o));
// One futures pick on the slip: its chance over the last 30 days (Kalshi's daily price)
function slipFutChart(o){
  const oo = (S.fut || []).find(f=>f.m.id===o.match_id)?.outs.find(z=>z.id===o.id) || o;
  if (!fhOk(oo.ext)) return '';
  if (!S.fh?.has(oo.ext)){ loadFutHist([oo.ext], 60).then(()=>{ if (S.slip.length===1) syncSlip(); }); return ''; }
  const v = futSeries(oo).slice(-31); if (v.length < 2) return '';
  const vals = v.map(p=>p[1]), d = vals.at(-1) - vals[0], mx = Math.max(...vals), mn = Math.min(...vals), lo = Math.max(0, mn - (mx - mn)*.3 - .5), hi = mx + (mx - mn)*.3 + .5;
  const W = 300, H = 90, Y = c => 6 + (1 - (c - lo)/(hi - lo))*(H - 12);
  return `<div class="slch"><div><small>CHANCE · LAST 30 DAYS</small><b style="color:${fhInk(d)}">${fhDelta(d)} pts</b></div>
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Chance over the last 30 days: ${vals[0]}% to ${vals.at(-1)}%"><polyline points="${vals.map((c, i)=>`${(i/(vals.length-1)*W).toFixed(1)},${Y(c).toFixed(1)}`).join(' ')}" fill="none" stroke="var(--accent-ink)" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>
    <div><small>${fhDay(v[0][0])} · ${vals[0]}%</small><small>Now ${vals.at(-1)}% · Kalshi’s daily price</small></div></div>`;
}
function syncSlip(){
  const n = S.slip.length, multi = n>1, parlay = multi && S.slipMode==='parlay';
  $('#slipTitle').textContent = !n ? '' : !multi ? 'BET SLIP' : parlay ? `${n}-PICK PARLAY  ${fmtOdds(parlayPrice())}` : `${n} SINGLE BETS`;
  const clash = multi && S.slip.some(o=>conflictsOf(o).length);
  const sgs = parlay && !clash ? sgGroups() : [];
  sgs.forEach(L=>{ const q = S.sgq[sgKey(L)]; if (!sgqOk(L) && !q?.loading && !(q?.error && Date.now() - q.at < 30e3)) sgpSoon(L); });
  const sgWait = sgs.some(L=>S.sgq[sgKey(L)]?.loading || !S.sgq[sgKey(L)]?.quote && !S.sgq[sgKey(L)]?.error), sgErr = sgs.map(L=>S.sgq[sgKey(L)]?.error).find(Boolean);
  const needF = S.slip.filter(o=>o.player && !isLive(o) && !isFut(o) && !X.form[o.match_id]).map(o=>o.match_id);
  if (needF.length) formLoad(needF).then(ch=>{ if (ch) syncSlip(); });
  $('#slipLegs').innerHTML = S.slip.map(o=>{ const m=matchOf(o), bad = parlay && conflictsOf(o).length;
    return `<div class="leg ${bad?'bad':o.gone||o.was?'chg':''}"><div class="t"><div>${isFut(o) || o.player ? '' : rkH(o.label, sportId(m))}${esc(fullSel(o))}</div><small>${isFut(o) ? esc(m?.home || marketTitle(o.market_key)) : esc(isLive(o) ? liveName(o) : marketTitle(o.market_key, sportId(m)))+(m?' · '+(ck(m)||uf(m)||tn(m)||gf(m)?esc(vs(m)):esc(rkT(m.away)+nick(m.away))+' @ '+esc(rkT(m.home)+nick(m.home))):'')}</small>${bad?`<small class="why">${isFut(o)?'Same futures market as':'Same game as'} ${esc(conflictsOf(o).map(fullSel).join(', '))}</small>`:''}${o.gone?`<small class="why2">${pOut(o)==='out' ? 'Listed as out. Remove it.' : 'No longer available. Remove it.'}</small>`:o.was?'<small class="why2">Odds changed since you picked this</small>':''}${slipStk(o, n===1)}</div>
      <span class="o">${o.was&&!o.gone?`<s>${fmtOdds(o.was)}</s>`:''}${o.gone?'—':fmtOdds(o.price)}</span><button class="rm" data-rm="${o.id}" aria-label="Remove ${esc(fullSel(o))}">×</button></div>`; }).join('');
  $('#slipChart').innerHTML = n!==1 ? '' : isFut(S.slip[0]) ? slipFutChart(S.slip[0]) : slipStkBox(S.slip[0]) + slipSim(S.slip[0]);
  $('#slipMode').style.display = multi ? 'flex' : 'none';
  $('#slipMode').querySelectorAll('button').forEach(b=>b.classList.toggle('on', b.dataset.mode===S.slipMode));
  if (!S.stakeSet && document.activeElement !== $('#stake')) $('#stake').value = defStake();
  $('#slipQuick').innerHTML = quickStakes().map(v=>`<button data-q="${v}">$${v.toLocaleString()}</button>`).join('') + '<button data-q="max">Max</button>';
  $('#stake').setAttribute('aria-label', multi && !parlay ? 'Stake per bet' : 'Stake');
  const gone = S.slip.some(o=>o.gone), chg = S.slip.some(o=>o.was);
  const lv = n===1 && isLive(S.slip[0]);
  $('#placeBtn').textContent = gone ? 'Remove unavailable picks first' : lv && S.lbet ? `Placing in ${S.lbet.left}s…` : lv ? (chg ? 'Accept new price & bet' : 'Place live bet') : chg && !(parlay && clash) ? 'Accept new odds & place' : !multi ? 'Place bet' : parlay ? (clash ? (S.slip.some(o=>sgpable(o)) ? 'Some picks can’t share a parlay' : 'One pick per game in a parlay') : sgErr ? 'Can’t price same-game picks' : sgWait ? 'Pricing same-game picks…' : 'Place parlay') : `Place ${n} bets`;
  $('#placeBtn').disabled = (parlay && (clash || !!sgErr || sgWait)) || gone || (lv && !!S.lbet);
  $('#slipNote').textContent = parlay && clash ? 'Remove one of the highlighted picks, or switch to Singles to bet them separately.'
    : parlay && sgErr ? `${sgErr}. Remove a pick from that game, or switch to Singles.`
    : lv && S.lbet ? 'Live delay: the price is checked again 5 seconds after you tap.' : lv && chg ? `The price moved from ${fmtOdds(S.slip[0].was)} to ${fmtOdds(S.slip[0].price)} during the delay. Accept it, or remove the pick.`
    : lv ? `Live bet: placed 5 seconds after you tap, at ${exch(S.slip[0])} price then.` : '';
  if (n===1 && isLive(S.slip[0])) $('#slipTitle').textContent = 'LIVE BET';
  $('#rmChanged').style.display = gone || chg ? 'block' : 'none';
  $('#rmChanged').textContent = S.slip.filter(o=>o.gone||o.was).length>1 ? 'Remove changed picks' : 'Remove changed pick';
  $('#addMore').textContent = multi ? '+ Add more picks' : '+ Add picks for a parlay';
  const bar = $('#slipBar');
  bar.classList.toggle('show', n>0 && !$('#slip').classList.contains('open'));
  document.body.classList.toggle('hasbar', bar.classList.contains('show'));
  bar.innerHTML = !n ? '' : `<span><span class="n">${n}</span>${!multi?esc(fullSel(S.slip[0])):parlay?'Parlay':'Singles'}</span><span>${!multi?fmtOdds(S.slip[0].price):parlay?fmtOdds(parlayPrice()):''} · View slip ›</span>`;
  xSlipExtras(); xSlipBE(); ySlipCoach();
  updateRet();
}
// a sensible stake to start from: about 2% of the bankroll, rounded to a clean number
const niceAmt = v => { if (!(v > 1)) return 1; const m = 10**Math.floor(Math.log10(v)); return m === 1 ? Math.round(v) : Math.round(v/m*2)/2*m; };
const defStake = () => niceAmt(Number(S.player?.balance ?? 100)*0.02);
function quickStakes(){
  const bal = Number(S.player?.balance ?? 100), a = new Set([.01, .02, .05, .1].map(p=>niceAmt(bal*p)));
  for (const v of [1, 2, 5, 10]) if (a.size < 4 && v <= bal) a.add(v);
  return [...a].sort((x, y)=>x - y);
}
function updateRet(){
  const v=Number($('#stake').value)||0, n=S.slip.length;
  if (!n) return $('#ret').textContent='—';
  const singles = n>1 && S.slipMode==='singles';
  const total = singles ? v*n : v, bal = Number(S.player?.balance), over = Number.isFinite(bal) && total > bal + 1e-9, pct = bal > 0 ? total/bal*100 : 0, pb = $('#placeBtn');
  $('#retLabel').textContent = singles ? `Return on ${money(total).replace('.00','')} total` : 'Potential return';
  $('#ret').textContent = over ? '—' : money(singles ? S.slip.reduce((a,o)=>a+v*o.price,0) : v*parlayPrice());
  $('#stPct').textContent = over || !v ? '' : `${pct < 1 ? 'under 1' : Math.round(pct)}% of bankroll`; $('#stPct').classList.toggle('hot', pct >= 10);
  // a stake the bankroll can't cover: say so here instead of after the tap
  if (over){ pb.dataset.over = '1'; pb.disabled = true; pb.textContent = 'Not enough balance'; $('#slipNote').textContent = `You have ${money(bal)}${singles ? ` and this is ${n} bets of ${money(v)}` : ''}. Lower the stake to place it.`; }
  else if (pb.dataset.over){ delete pb.dataset.over; return syncSlip(); }
  slipLadder(); exSlipGuide();
}
// 3B: a live bet waits 5 seconds on the server, then takes Kalshi's price at that moment.
// If the price got worse the bet is not placed: the slip shows old → new and asks again.
async function placeLive(stake){
  if (S.lbet) return;
  const { was, ...o } = S.slip[0]; S.slip[0] = o;
  S.lbet = { left: 5 }; syncSlip();
  const tick = setInterval(()=>{ if (S.lbet && S.lbet.left > 1){ S.lbet.left--; syncSlip(); } }, 1000);
  let r;
  try { const { data, error } = await sb.functions.invoke('live', { body: { action:'bet', player: pid, outcome: o.id, stake, expect: Number(o.price) } });
    r = error || !data || data.error ? { ok:false, reason:'busy' } : data; }
  catch { r = { ok:false, reason:'busy' }; }
  clearInterval(tick); S.lbet = null;
  const k = S.slip.findIndex(x=>x.id===o.id);
  if (r.ok){ setPlayer({ ...S.player, balance: r.balance }); closeSlip(true); toast(`Live bet placed at ${fmtOdds(r.price)}: ${money(stake)} ✅`); sfx('placed'); playPlaced(); loadBets().then(render); return; }
  if (r.changed && k>=0){ S.slip[k] = { ...o, was: o.price, price: r.price }; syncSlip(); render(); sfx('odds'); return toast('The price moved during the delay'); }
  if (r.reason==='closed' && k>=0){ S.slip[k] = { ...o, gone: true }; syncSlip(); return toast('This line closed during the delay'); }
  syncSlip();
  toast(r.reason==='funds' ? 'Not enough balance for that stake' : r.message || 'Couldn’t place the bet. Try again.');
}
function closeSlip(clear){ if (clear) S.slip=[]; $('#slip').classList.remove('open'); syncSlip(); render(); }
function openStart(mode){
  const welcome = mode==='welcome';
  $('#startTitle').textContent = welcome ? 'WELCOME TO BETSIM' : 'START OVER';
  $('#startText').innerHTML = welcome
    ? 'Bet on real odds in 11 sports with play money. How much do you want to start with?'
    : '<span class="warn">This deletes all your bets, including open ones, and resets your stats. Your profile will show that you reset.</span> Choose your new starting bankroll.';
  $('#startGo').textContent = welcome ? 'Start betting' : 'Reset bets & stats';
  $('#startCancel').style.display = welcome ? 'none' : 'block';
  $('#startAmt').value = Math.round(S.player?.starting_balance ?? 100);
  $('#startDlg').classList.add('open'); $('#startDlg').dataset.mode = mode;
}

// ---------- generic dialog ----------
function openDlg(html){ $('#dlg2Box').innerHTML = html; $('#dlg2').classList.add('open'); }
function closeDlg(){ $('#dlg2').classList.remove('open'); S.swap = null; }

// ---------- odds movement ----------
const MOVE_WINDOW = 6*3600e3;   // an arrow shows for 6 hours after a price change
function mvOf(o){
  if (!o?.prev_price || !o.price_changed_at || Date.now()-new Date(o.price_changed_at) > MOVE_WINDOW) return 0;
  return Math.sign(Number(o.price)-Number(o.prev_price));
}
const mvIcon = o => { const d=mvOf(o); return d ? `<i class="mv ${d>0?'up':'dn'}" aria-hidden="true">${d>0?'▲':'▼'}</i>` : ''; };
const mvLabel = o => { const d=mvOf(o); return d>0 ? ', odds went up' : d<0 ? ', odds went down' : ''; };
// Re-check the slip against live prices; marks picks whose odds moved (o.was) or that closed (o.gone)
async function refreshSlip(){
  if (!S.slip.length) return false;
  if (S.slip.some(o=>o.player)){ X.outAt = 0; await loadOut(); }
  const { data, error } = await sb.from('outcomes').select('id,price,active,result').in('id', S.slip.map(o=>o.id));
  if (error) return false;
  let changed = false;
  for (const o of S.slip){
    const r = data.find(x=>x.id===o.id);
    if (!r || !r.active || r.result!=null || pOut(o)==='out'){ if (!o.gone){ o.gone = true; changed = true; } }
    else if (Number(r.price)!==Number(o.price)){ S.slip[S.slip.indexOf(o)] = { ...o, was: o.was ?? o.price, price: r.price }; changed = true; }
  }
  return changed;
}
async function loadMovers(){ const { data, error } = await sb.rpc('get_movers'); if (!error) S.movers = data || []; }
function moverRows(){
  const seen = new Set(), rows = [];
  const list = [...(S.movers||[])].sort((a,b)=>(a.market_key==='spreads' && Number(b.to_point)<0 ? 1 : 0) - (b.market_key==='spreads' && Number(a.to_point)<0 ? 1 : 0));
  for (const r of S.movers||[]){
    if (r.market_key==='totals' && r.label!=='Over') continue;
    if (r.market_key==='spreads'){ const fav = list.find(x=>x.match_id===r.match_id && x.market_key==='spreads' && Number(x.to_point)<0) || r; if (fav!==r) continue; }
    const k = r.match_id+'|'+r.market_key+'|'+(r.market_key==='h2h'?r.label:''); if (seen.has(k)) continue; seen.add(k);
    const ptMoved = r.market_key!=='h2h' && Number(r.from_point)!==Number(r.to_point);
    const dir = ptMoved ? Math.sign(r.to_point-r.from_point) : Math.sign(r.to_price-r.from_price);
    const f = p => r.market_key==='spreads' ? signed(Number(p)) : num(p);
    const who = r.market_key==='totals' ? 'Over' : nick(r.label);
    const text = r.market_key==='h2h' ? `${who} ${fmtOdds(r.from_price)} → ${fmtOdds(r.to_price)}`
               : ptMoved ? `${who} ${f(r.from_point)} → ${f(r.to_point)}` : `${who} ${f(r.to_point)}: ${fmtOdds(r.from_price)} → ${fmtOdds(r.to_price)}`;
    rows.push({ r, dir, text, sub: `${r.market_key==='h2h'?'To win':r.market_key==='spreads'?'Spread':'Total'} · ${vs(S.matches.find(x=>x.id===r.match_id) || r)}` });
  }
  return rows;
}
// ----- why did this line move: ESPN injury updates and team news from the two days before the move (free, no key) -----
// Lines also move on betting action and sportsbook models, so this lists what was reported around the move and never claims a cause.
const whyKey = (r, at='') => `${r.match_id}|${r.market_key}|${at}`; // not the side: a refresh can list the other side of the same move
const WHY_HURT = /\b(out|injur\w*|questionable|doubtful|ruled|miss(es|ing)?|surgery|sidelined|day-to-day|illness|concussion|suspend\w*|returns? (from|after)|back from|activated|reserve|IR|sprain\w*|torn|fracture\w*|strain\w*|scratch\w*)\b/i;
async function xLoadWhy(r){
  const id = r.match_id; X.whyM ??= {}; if (X.whyM[id] !== undefined) return;
  X.whyM[id] = 'loading';
  try {
    const m = S.matches.find(x=>x.id===id) || r, sp = sportId(m), SP0 = SPORTS[sp];
    const sb0 = await espn(`${SP0.espn}/scoreboard?dates=${etDay(r.commence_time || m.commence_time)}${SP0.sbq}`);
    const want = new Set([r.home, r.away]);
    const ev = (sb0.events || []).find(e=>{ const c = e.competitions?.[0]?.competitors || []; return c.length===2 && c.every(x=>want.has(bookName(x.team, sp))); });
    if (!ev){ X.whyM[id] = null; return; }
    const teams = ev.competitions[0].competitors.map(x=>({ id:String(x.team.id), name:bookName(x.team, sp), espn:x.team.displayName }));
    const [sum, ...news] = await Promise.all([espn(`${SP0.espn}/summary?event=${ev.id}`).catch(()=>({})), ...teams.map(t=>espn(`${SP0.espn}/news?team=${t.id}&limit=20`).catch(()=>({})))]);
    const inj = [];
    for (const g of sum.injuries || []){ const t = teams.find(x=>x.espn===g.team?.displayName || x.id===String(g.team?.id)); if (!t) continue;
      for (const i of g.injuries || []) if (i.athlete?.displayName && i.date && !/^active$/i.test(i.status || ''))
        inj.push({ team:t.name, name:i.athlete.displayName, pos:i.athlete.position?.abbreviation || '', status:i.status || '', what:i.details?.type || '', at:i.date }); }
    const seen = new Set(), art = [];
    news.forEach(n=>{ for (const a of n.articles || []){
      const tn = (a.categories || []).filter(c=>c.type==='team').length;
      // only stories about these teams: no previews, highlight clips, or league-wide roundups tagged with every team
      if (!a.headline || !a.published || seen.has(a.headline) || /^(Preview|Media|Eticket)$/i.test(a.type || '') || tn > 4) continue;
      seen.add(a.headline); art.push({ h:a.headline, at:a.published, hurt:WHY_HURT.test(a.headline), url:a.links?.web?.href || null, recap:/recap/i.test(a.type || '') }); } });
    X.whyM[id] = { inj, art };
  } catch { X.whyM[id] = null; }
}
// the side the line moved against: more points or a longer price for that side means the market thinks less of it
function whyAgainst(r){
  if (r.market_key==='totals') return null;
  const up = r.market_key==='spreads' && Number(r.to_point)!==Number(r.from_point) ? Number(r.to_point) > Number(r.from_point) : Number(r.to_price) > Number(r.from_price);
  return up ? r.label : r.label===r.home ? r.away : r.home;
}
function whyPanel(r){
  const d = X.whyM?.[r.match_id];
  if (d === undefined || d === 'loading') return '<div class="why"><p style="margin:0">Checking ESPN for injury reports and news…</p></div>';
  if (d === null) return '<div class="why"><p style="margin:0">Couldn’t find this game on ESPN to check the news. Lines also move on betting action alone.</p></div>';
  const t1 = new Date(r.changed_at).getTime(), t0 = t1 - 48*3600e3, near = at => { const t = new Date(at).getTime(); return t >= t0 && t <= t1 + 15*60e3; };
  const when = at => { const h = (t1 - new Date(at).getTime())/3600e3; return h < 0 ? 'right around the move' : h < 1 ? 'under an hour before the move' : `${Math.round(h)} h before the move`; };
  const against = whyAgainst(r);
  const inj = d.inj.filter(i=>near(i.at)).sort((a,b)=>(b.team===against) - (a.team===against) || new Date(b.at) - new Date(a.at)).slice(0, 4);
  const art = d.art.filter(a=>near(a.at)).sort((a,b)=>b.hurt - a.hurt || new Date(b.at) - new Date(a.at)).slice(0, 3);
  if (!inj.length && !art.length) return `<div class="why"><p style="margin:0"><b style="color:var(--text)">No injury report or news for either team in the two days before this move.</b> A move without news usually comes from betting action: sharp bettors, or a lot of money landing on one side.</p></div>`;
  const li = [...inj.map(i=>`<li><b><i class="wtag inj">${esc(i.status.toUpperCase())}</i>${esc(i.name)}${i.pos ? ` (${esc(i.pos)})` : ''}${i.team===against ? ' <i class="wtag fit">FITS THE MOVE</i>' : ''}</b><small>${esc(nick(i.team))}${i.what ? ` · ${esc(i.what.toLowerCase())}` : ''} · status updated ${when(i.at)}</small></li>`),
    ...art.map(a=>`<li><b><i class="wtag">${a.hurt ? 'INJURY NEWS' : a.recap ? 'RESULT' : 'NEWS'}</i>${a.url ? `<a href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.h)}</a>` : esc(a.h)}</b><small>ESPN · ${when(a.at)}</small></li>`)];
  return `<div class="why"><ul>${li.join('')}</ul><p>Reported in the two days before the line moved, from ESPN. Lines also move on betting action, so any of these may or may not be the reason.${inj.some(i=>i.team===against) ? ` “Fits the move” marks injuries on ${esc(nick(against))}, the side the line moved against.` : ''}</p></div>`;
}
function whyBit(r, at=''){
  const k = whyKey(r, at), open = X.whyOpen?.has(k);
  if (open && X.whyM?.[r.match_id] === undefined) xLoadWhy(r).then(()=>{ if (X.whyOpen?.has(k)) render(); }); // once per game, or it would render forever
  return `<button class="mvwhy" data-why="${esc(k)}" aria-expanded="${!!open}">Why did it move? <i aria-hidden="true">⌄</i></button>${open ? whyPanel(r) : ''}`;
}
function renderMovers(){
  const rows = moverRows();
  if (!S.movers) return bones('rows');
  if (!rows.length) return '<div class="empty"><b>No line moves yet</b>Moves from the last 24 hours show up here as sportsbooks change their lines.<br><button class="btn ghost" data-tab="games">All games ›</button></div>';
  return `<div class="card"><div class="lmh"><span>Biggest line moves</span><span class="muted small">last 24 hours</span></div>${rows.map(mvRow).join('')}</div>
    <p class="disclaimer">The number 24 hours ago, and the number now. Biggest change first. Tap a row to open the game.</p>`;
}
function mvParts(r){
    const mt = matchOf(r), game = mt && tn(mt) ? vs(mt) : `${nick(r.away)} at ${nick(r.home)}`, pt = r.market_key!=='h2h' && Number(r.from_point)!==Number(r.to_point), f = v => r.market_key==='spreads' ? signed(Number(v)) : num(v);
    const title = r.market_key==='h2h' ? `${nick(r.label)} to win` : r.market_key==='spreads' ? (pt ? `${nick(r.label)} spread` : `${nick(r.label)} ${f(r.to_point)} price`) : pt ? `${game} total` : `Over ${f(r.to_point)} price`;
    const [a, b] = pt ? [f(r.from_point), f(r.to_point)] : [fmtOdds(r.from_price), fmtOdds(r.to_price)];
    return { game, pt, title, a, b };
}
function mvRow({r}){
    const { game, pt, title, a, b } = mvParts(r);
    return `<button class="mvrow" data-game="${r.match_id}" aria-label="${esc(title)}, ${esc(game)}, from ${esc(a)} to ${esc(b)}"><span class="t"><b style="font-family:inherit;font-size:15px;font-weight:600">${esc(title)}</b><small>${esc(r.market_key==='totals' && pt ? 'Points total' : game)} · moved ${ago(r.changed_at)}</small></span><span class="mvft"><s>${esc(a)}</s><i>→</i>${esc(b)}</span></button>` + whyBit(r);
}

function spark(vals, dir){
  if (vals.length<2) vals = [vals[0], vals[0]];
  const mn=Math.min(...vals), mx=Math.max(...vals), W=70, H=26;
  const pts = vals.map((v,i)=>`${(2+i*(W-4)/(vals.length-1)).toFixed(1)},${(mx===mn?H/2:H-4-(v-mn)/(mx-mn)*(H-8)).toFixed(1)}`).join(' ');
  return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${dir>0?'Trending up':dir<0?'Trending down':'No change'}"><polyline points="${pts}" fill="none" stroke="var(${dir>0?'--good':dir<0?'--danger':'--muted'})" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}
function lineMoves(m){
  const H = S.hist || []; if (!H.length) return '';
  const ser = (mk, label) => H.filter(h=>h.market_key===mk && h.label===label);
  const sa = ser('spreads', m.away), sh = ser('spreads', m.home);
  const fav = sh.length && Number(sh.at(-1).point) < 0 ? [m.home, sh] : [m.away, sa];
  const defs = [[`${nick(fav[0])} spread`, 'spreads', fav[1]], [uf(m) ? 'Total rounds' : 'Total points', 'totals', ser('totals','Over')], [`${nick(m.away)} to win`, 'h2h', ser('h2h', m.away)], [`${nick(m.home)} to win`, 'h2h', ser('h2h', m.home)]];
  const rows = defs.filter(d=>d[2].length).map(([name, mk, s])=>{
    const a = s[0], z = s.at(-1), ptMoved = mk!=='h2h' && s.some(x=>Number(x.point)!==Number(a.point));
    const vals = s.map(x=>Number(ptMoved ? x.point : x.price)), dir = Math.sign(vals.at(-1)-vals[0]);
    const f = x => mk==='h2h' ? fmtOdds(x.price) : `${mk==='spreads'?signed(Number(x.point)):num(x.point)} (${fmtOdds(x.price)})`;
    const now = mk==='h2h' ? fmtOdds(z.price) : mk==='spreads' ? signed(Number(z.point)) : num(z.point);
    return `<div class="lmrow"><div class="t"><b>${esc(name)}</b><small>${dir ? `Opened ${f(a)} · now ${f(z)}` : `No movement yet · ${f(z)}`}</small></div>${spark(vals, dir)}<b class="now">${now}</b></div>`;
  }).join('');
  const since = new Date(Math.min(...H.map(h=>new Date(h.at)))).toLocaleDateString(undefined,{month:'short',day:'numeric'});
  return rows ? `<div class="card lm"><div class="lmh"><span>Line moves</span><span class="muted small">since ${since}</span></div>${rows}</div>` : '';
}

// ---------- same-game picks: swap prompt ----------
function openSwap(o, c){
  S.swap = { o, c };
  const box = (cap, x) => `<div class="swbox"><div><small>${cap} · ${esc(marketTitle(x.market_key))}</small><b>${esc(fullSel(x))}</b></div><b>${fmtOdds(x.price)}</b></div>`;
  openDlg(`<h2 class="cond">ONE OR THE OTHER</h2>
    <p>${isFut(o) ? 'These picks are from the same futures market and depend on each other, so a parlay can only hold one of them.' : sgpable(o) && c.every(sgpable) ? 'These picks overlap (the same line, side or stat), so a parlay can only hold one of them.' : simOn(sportId(matchOf(o))) ? 'One of these isn’t a pick the BetSim model can price with others from the same game, so a parlay can only hold one of them.' : 'In this sport a parlay holds one pick per game for now. Picks from the same game tend to win or lose together, so multiplying their odds would pay more than they’re worth.'}</p>
    ${c.map(x=>box('In your slip', x)).join('')}${box('You tapped', o)}
    <button class="btn" id="swapYes">Swap to the new pick</button>
    <button class="btn ghost" id="swapKeep" style="margin-top:8px">Keep what’s in my slip</button>
    <button class="btn ghost" id="swapSingles" style="margin-top:8px">Bet both as singles</button>`);
}

// ---------- moments: a full-screen card for the ticket after a bet, and the recap of results that came in while you were away ----------
const MICON = {
  won: '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="var(--good)"/><path d="M7 12.5l3.2 3.2L17 9" fill="none" stroke="var(--bg)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  lost: '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="var(--danger)"/><path d="M8 8l8 8M16 8l-8 8" stroke="var(--bg)" stroke-width="2.6" stroke-linecap="round"/></svg>',
  void: '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="none" stroke="var(--muted)" stroke-width="2.4"/><path d="M8 12h8" stroke="var(--muted)" stroke-width="2.6" stroke-linecap="round"/></svg>' };
function showMoment(html, label){
  let m = $('#moment'); if (!m){ m = document.createElement('div'); m.id = 'moment'; m.className = 'mom'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); document.body.append(m); }
  m.setAttribute('aria-label', label); m.innerHTML = `<div class="momc">${html}</div>`; m.classList.add('open'); document.documentElement.classList.add('momOpen');
  setTimeout(()=>m.querySelector('[data-mom]')?.focus?.({ preventScroll:true }), 50);
}
function closeMoment(){ $('#moment')?.classList.remove('open'); document.documentElement.classList.remove('momOpen'); S.recapQ = null; }
// 2A: the ticket, printed as the slip closes
function showTicket(t){
  const perf = '<i class="perf" aria-hidden="true"></i>';
  const bars = Array.from({ length: 31 }, (_, i)=>`<i style="width:${[2,1,3,1,1,2,3,1][(i*5 + t.stake*7) % 8]}px"></i>`).join('');
  const picks = t.picks.map(p=>`<div class="tkp">${p.badge}<span><b class="cond">${esc(p.sel)}</b><small>${esc(p.sub)}</small></span>${t.picks.length > 1 ? `<em>${esc(p.odds)}</em>` : ''}</div>`).join('');
  const kv = (k, v) => `<span><small>${k}</small><b class="cond">${v}</b></span>`;
  showMoment(`<div class="tkok">${MICON.won} ${t.n > 1 && !t.parlay ? `${t.n} bets placed` : 'Bet placed'}</div>
    <div class="tk"><div class="tkh"><b class="cond">BETSIM</b><small>${esc(t.when)}</small></div>${picks}${perf}
      <div class="tkg">${kv(t.parlay ? 'PARLAY' : 'ODDS', esc(t.odds))}${kv(t.n > 1 && !t.parlay ? 'EACH' : 'STAKE', money(t.stake))}${kv('TO WIN', money(t.win))}</div>${perf}
      <div class="tkb" aria-hidden="true">${bars}</div><small class="tkf">PLAY MONEY · NOT A REAL WAGER</small></div>${t.note ? `<p class="tknote">${esc(t.note)}</p>` : ''}
    <button class="btn" data-mom="sweat">Watch it live in Sweat</button>
    <div class="momr"><button class="btn ghost" data-mom="share">Share ticket</button><button class="btn ghost" data-mom="close">Done</button></div>`, 'Your bet ticket');
  buzz('placed');
}
// 1C: results that came in while you were away, one card each; a parlay's legs tick off in order, then the stamp lands
function recapCard(){
  const Q = S.recapQ, i = S.recapI || 0, x = Q?.[i]; if (!x) return closeMoment();
  const stake = Number(x.stake), pl = x.status==='won' ? Number(x.payout) - stake : x.status==='lost' ? -stake : 0;
  const amt = x.status==='won' ? money(Number(x.payout)) : x.status==='lost' ? '−' + money(stake) : money(stake) + ' back';
  const stamp = x.status==='won' ? 'PAID' : x.status==='lost' ? 'MISSED' : 'REFUNDED';
  const net = Q.reduce((a, b)=>a + (b.status==='won' ? Number(b.payout) - Number(b.stake) : b.status==='lost' ? -Number(b.stake) : 0), 0);
  const sel = l => fullSel({ market_key:l.market_key, label:l.sel_label, player:l.sel_player, point:l.sel_point });
  let body;
  if (x.legs){
    const legs = x.legs.map((l, k)=>`<div class="rcl" style="animation-delay:${(.25 + k*.35).toFixed(2)}s">${MICON[l.status] || MICON.void}<span><b class="cond">${esc(sel(l))}</b><small>${esc(vs(l))}</small></span><em class="${esc(l.status)}">${l.status==='won' ? 'HIT' : l.status==='lost' ? 'MISSED' : 'VOID'}</em></div>`).join('');
    body = `<h2 class="cond">${x.status==='won' ? 'PARLAY HIT' : x.status==='lost' ? 'PARLAY MISSED' : 'PARLAY REFUNDED'}</h2><div class="rcc">${legs}
      <div class="rcf"><span><small>${money(stake).replace('.00','')} AT ${esc(fmtOdds(x.odds))}</small><b class="cond ${esc(x.status)}">${amt}</b></span><i class="rcs ${esc(x.status)}" style="animation-delay:${(.35 + x.legs.length*.35).toFixed(2)}s">${stamp}</i></div></div>`;
  } else {
    const t = betTitle(x);
    body = `<h2 class="cond">${x.status==='won' ? 'YOU WON' : x.status==='lost' ? 'NOT THIS TIME' : 'REFUNDED'}</h2><div class="rcc"><div class="rcl" style="animation-delay:.25s">${MICON[x.status] || MICON.void}<span><b class="cond">${esc(t.sel)}</b><small>${esc(t.market)} · ${esc(vs(x))}</small></span></div>
      <div class="rcf"><span><small>${money(stake).replace('.00','')} AT ${esc(fmtOdds(x.odds))}</small><b class="cond ${esc(x.status)}">${amt}</b></span><i class="rcs ${esc(x.status)}" style="animation-delay:.7s">${stamp}</i></div></div>`;
  }
  const last = i >= Q.length - 1;
  showMoment(`<div class="rch"><small>WHILE YOU WERE AWAY · ${Q.length} RESULT${Q.length===1?'':'S'}</small><small class="${net >= 0 ? 'sw-ok' : 'sw-no'}">${signedMoney(Math.round(net*100)/100)} in all</small></div>${body}
    <div class="momr">${last ? '<button class="btn ghost" data-mom="bets">See my bets</button><button class="btn" data-mom="close">Done</button>'
      : `<button class="btn ghost" data-mom="close">Skip</button><button class="btn" data-mom="next">Next result (${i + 2} of ${Q.length})</button>`}</div>`, 'Results while you were away');
  if (x.status==='won') setTimeout(()=>buzz('win'), x.legs ? 350 + x.legs.length*350 : 700);
}
function momentClick(k){
  if (k==='close') return closeMoment();
  if (k==='next'){ S.recapI = (S.recapI || 0) + 1; return recapCard(); }
  if (k==='bets' || k==='sweat'){ closeMoment(); S.tab='bets'; S.bview = k==='sweat' ? 'sweat' : 'list'; S.game=null; fadeView(); render(); window.scrollTo(0,0); return; }
  if (k==='share'){ const id = S.ticketBet || S.bets?.find(x=>x.status==='pending')?.id; closeMoment(); if (id != null) openShare(String(id)); }
}
// ---------- haptics ----------
// Android: the Vibration API, with a pattern per moment. iPhone: Safari has no Vibration API, but (iOS 17.4+) it gives a light
// tap when a switch control is toggled, so a hidden one is toggled once per tap; patterns become one, two or three taps.
const HAP = { on: store.get('betsim_haptics') !== 'off', vib: typeof navigator.vibrate==='function', ios: /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform==='MacIntel' && navigator.maxTouchPoints > 1), at: 0 };
const BUZZ = { tick:[[4], 1], tap:[[8], 1], warn:[[30, 50, 30], 2], placed:[[10, 40, 10], 2], good:[[12], 1], bad:[[28], 1], hit:[[12, 60, 12], 2], heart:[[22, 130, 22], 2],
  win:[[12, 60, 12], 2], bigwin:[[15, 60, 15, 60, 34], 3], lost:[[45], 1], cash:[[14, 50, 20], 2] };
function iosTap(){
  try { const l = document.createElement('label'), i = document.createElement('input'); l.ariaHidden = 'true'; l.style.display = 'none'; i.type = 'checkbox'; i.setAttribute('switch', '');
    l.append(i); document.head.append(l); l.click(); l.remove(); } catch {}
}
function buzz(kind){
  const b = BUZZ[kind]; if (!b || !HAP.on || reduced || document.hidden) return;
  const now = Date.now(); if (kind==='tick' && now - HAP.at < 45) return; HAP.at = now;   // a fast drag doesn't turn into one long buzz
  if (HAP.vib){ try { navigator.vibrate(b[0]); } catch {} return; }
  if (HAP.ios) for (let k = 0; k < b[1]; k++) k ? setTimeout(iosTap, k*120) : iosTap();
}
// scores and picks in the games you have bets on: a tap when a score goes your way, a duller one when it goes against you,
// a double tap when a pick is reached, and a heartbeat when a parlay is down to its last pick
function liveBuzz(){
  const sc = {}, lk = {}; let ev = null; const rank = { heart:4, hit:3, good:2, bad:1 }, up = k => { if (!ev || rank[k] > rank[ev]) ev = k; };
  for (const x of S.bets) if (x.status==='pending'){
    const legs = (x.legs || [x]).filter(l=>!isFut(l) && l.home && l.away); let left = 0, hitNow = false;
    legs.forEach((l, i)=>{ const key = l.away + '|' + l.home, g = S.live?.[key], id = x.id + ':' + i;
      const st = legLive({ ...l, legStatus: x.legs ? l.status : null }); lk[id] = st.k; if (st.k!=='won' && st.k!=='void') left++;
      if (S.buzzL && S.buzzL[id] && S.buzzL[id]!=='won' && st.k==='won') hitNow = true;
      if (!g || g.state!=='in' || !Number.isFinite(g.as) || !Number.isFinite(g.hs)) return;
      sc[key] = [g.as, g.hs]; const was = S.buzzS?.[key]; if (!was) return;
      const da = g.as - was[0], dh = g.hs - was[1]; if (da <= 0 && dh <= 0) return;
      const mk = String(l.market_key || ''), lab = l.sel_label;
      if (/total/.test(mk) && !l.sel_player) up(/^over$/i.test(lab) ? 'good' : /^under$/i.test(lab) ? 'bad' : 'good');
      else if (lab===l.home || lab===l.away){ const mine = lab===l.home ? dh : da, theirs = lab===l.home ? da : dh; up(mine > 0 && mine >= theirs ? 'good' : 'bad'); }
    });
    if (hitNow) up(x.legs && left===1 ? 'heart' : 'hit');
  }
  const first = !S.buzzS; S.buzzS = { ...(S.buzzS || {}), ...sc }; S.buzzL = lk;
  if (ev && !first) buzz(ev);
}
// iPhone: Safari taps only during a click, so a quick tap on a chart taps (a slide makes no click, so it stays silent there)
addEventListener('click', e=>{ if (HAP.ios && !HAP.vib && e.target.closest?.('#chart,#frace,#fchart,#lchart')) buzz('tap'); });
