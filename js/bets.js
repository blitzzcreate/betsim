'use strict';
// ===== Insights, round 2: breakdown table, luck check, close calls, timing, stakes, parlays, drawdown, tags, headline, filters =====
Object.assign(Y, { insDim:'market', insSort:'p', insDir:-1, insF:{ range:'all', mkt:'all', kind:'all', tag:'any' }, insTags:null });
const INSF0 = { range:'all', mkt:'all', kind:'all', tag:'any' };
const isDone = x => x.status==='won' || x.status==='lost';
// records are won–lost–tied: a cash out is a tie. Win rates count only won and lost bets.
const isW = x => x.status==='won' && !x.cashed, isL = x => x.status==='lost' && !x.cashed;
const tally = (a, x) => { x.cashed ? a.t = (a.t || 0) + 1 : x.status==='won' ? a.w++ : a.l++; };
const wlt = L => { const a = { w:0, l:0, t:0 }; for (const x of L) if (isDone(x)) tally(a, x); return a; };
const recT = a => `${a.w}–${a.l}${Number(a.t) > 0 ? '–' + a.t : ''}`;
const winPct = a => a.w + a.l ? Math.round(a.w/(a.w + a.l)*100) : 0;
const sb0 = () => Number(S.player?.starting_balance) || 100; // profit shown as a percent of the starting bankroll
const sp = v => pct1(v/sb0()*100), pm2 = sp, spa = v => Math.abs(v/sb0()*100).toFixed(1)+'%';

// ----- 12A: filter chips that apply to every card on the tab -----
function insClick(d){
  if (d.idim) Y.insDim = d.idim;
  else if (d.isort){ if (Y.insSort===d.isort) Y.insDir *= -1; else { Y.insSort = d.isort; Y.insDir = d.isort==='k' ? 1 : -1; } }
  else if (d.itag){ const a = Y.insTags || []; Y.insTags = a.includes(d.itag) ? a.filter(k=>k!==d.itag) : [...a, d.itag].slice(-2); }
  else if (d.ifclear) Y.insF = { ...INSF0 };
  else return false;
  return true;
}
document.addEventListener('toggle', e=>{ const d = e.target; if (d.matches?.('details.mk[data-mk]') && S.game) (S.mkOpen ??= {})[`${S.game.id}:${d.dataset.mk}`] = d.open; }, true);
document.addEventListener('change', e=>{ const k = e.target.dataset?.if; if (k){ Y.insF[k] = e.target.value; render(); } });

// ----- 1A + 13A: sortable breakdown table; small groups faded -----

// ----- 4A + 4B: wins and profit the prices implied, margin removed using the other side's real price -----

// ----- 5B: points gained or lost against the closing line, bet by bet -----

// ----- 6A: bets decided by a score or less -----

// ----- 7A: profit by how early you bet -----

// ----- 8B: every stake in order, marked when placed right after a loss -----

// ----- 9B: the same parlay legs as single bets, stake split evenly -----

// ----- 10B: drops from your high, drawn in red -----

// ----- 3C: each tag's running profit -----

// ----- 11A: one headline from the biggest dollar effect -----

// ----- cash out -----
// The amount always comes from a real sportsbook price for the exact pick. The card shows what saved prices imply ("about");
// tapping asks the server for a live price, which is fetched at most once a minute per market and shared by everyone.
const CASHWHY = { paused:'Betting is paused on this game.', closed:'This game is no longer open for betting.', grading:'Waiting for the final result.',
  lost:'A pick in this parlay has lost.', combo:'BetSim can’t work out how the picks left in this game go together right now.', budget:'Live prices are used up for today. Try again tomorrow.', busy:'Couldn’t get a live price. Try again in a minute.',
  low:'This bet has no cash out value right now.', score:'The score changed while your cash out was being checked, so it was cancelled. Get a new offer.', expired:'That offer has expired. Get a new offer.', kickoff:'Picks decided by the first score (first TD scorer, first team to score, first basket) can’t be cashed out after the game starts.', unsupported:'Cash out isn’t offered on this bet.', settled:'This bet has already settled.', gone:'This bet has already settled.' };
function cashWhy(v, x){
  if (v.reason!=='no_line') return CASHWHY[v.reason] || CASHWHY.busy;
  if (x.legs){ const w = v.miss ? `${v.miss.player ? v.miss.player + ' ' : ''}${v.miss.label}${v.miss.point == null ? '' : ' ' + (/spreads/.test(v.miss.market_key) ? signed(Number(v.miss.point)) : num(v.miss.point))}` : ''; return w ? `Nobody is offering a price on ${w} right now, and a cash out needs one for every pick left.` : 'No sportsbook is offering one of these picks right now.'; }
  if (isLive(x)) return kal(S.liveO?.get(x.outcome_id)) ? 'Nobody on Kalshi is buying this pick right now.' : S.liveO?.get(x.outcome_id)?.book==='Polymarket' ? 'Nobody on Polymarket is buying this pick right now.' : 'No sportsbook is pricing this pick right now.';
  const pt = x.sel_point == null ? null : Number(x.sel_point), f = n => x.market_key==='spreads' ? signed(n) : String(n);
  return pt == null || x.sel_player ? 'No sportsbook is offering this pick right now.'
    : `No sportsbook is offering ${f(pt)} right now.` + (v.detail != null && Number(v.detail)!==pt ? ` The line is ${f(Number(v.detail))}.` : '');
}
const cashAgo = at => { const m = Math.round((Date.now() - new Date(at).getTime())/60000); return m < 1 ? 'under a minute ago' : m < 90 ? `${m} min ago` : `${Math.round(m/60)} hr ago`; };
function cashLine(x){
  if (x.status!=='pending') return '';
  const v = S.cash?.get(String(x.id)); if (!v || ['unsupported','settled','gone','lost','grading'].includes(v.reason)) return '';
  const id = esc(String(x.id));
  if (v.amount != null) return `<div class="cob"><button class="cobtn" data-cash="${id}">Cash out · about <b class="${Number(v.amount) >= Number(x.stake) ? 'sw-ok' : 'sw-no'}">${money(v.amount)}</b></button><small>From the price ${cashAgo(v.at)} · tap for a live offer</small></div>`;
  if (v.reason==='tap') return `<div class="cob"><button class="cobtn" data-cash="${id}">Cash out</button><small>Tap for a live offer</small></div>`;
  return `<div class="cob"><button class="cobtn" disabled>Cash out unavailable</button><small>${esc(cashWhy(v, x))}${v.reason==='kickoff' ? '' : ` <button class="linkb" data-cash="${id}">Check again</button>`}</small></div>`;
}
const cashMode = () => ['higher','pct2'].includes(store.get('betsim_comode')) ? store.get('betsim_comode') : 'ask';
const cashKey = x => ({ kind: x.legs ? 'parlay' : 'single', id: Number(String(x.id).replace(/^p/, '')) });
function cashEnd(){ clearInterval(S.coT); S.co = null; }
function cashOpen(id){ const x = S.bets.find(b=>String(b.id)===String(id) && b.status==='pending'); if (!x) return; cashEnd(); S.co = { x, st:'load', pct:100 }; cashQuote(); }
async function cashQuote(){
  const c = S.co; if (!c) return; c.st = 'load'; clearInterval(S.coT); cashDraw();
  let q;
  try {
    const ask = async fn => { const { data, error } = await sb.functions.invoke(fn, { body: { action:'quote', player: pid, ...cashKey(c.x) } }); return error || !data || data.error ? { ok:false, reason:'busy' } : data; };
    // futures picks are priced by the futures function; it says "more" when the bet also has game picks
    q = isLive(c.x) ? await ask('live') : (c.x.legs || [c.x]).some(isFut) ? await ask('sync-futures') : { more:true };
    if (q.more) q = await ask('sync-nfl');
  }
  catch { q = { ok:false, reason:'busy' }; }
  if (S.co !== c) return;
  if (q.ok && q.amount != null){ c.st = 'offer'; c.q = q; c.old = null; cashHold(); }
  else { c.st = 'none'; c.q = q.reason ? q : { ok:false, reason:'busy' };
    if (!['busy','budget'].includes(c.q.reason)){ S.cash?.set(String(c.x.id), { ...c.q, id:String(c.x.id) }); render(); } }
  cashDraw();
}
function cashHold(){ // an offer can be confirmed for 15 seconds
  const c = S.co; c.until = Date.now() + 15000; clearInterval(S.coT);
  S.coT = setInterval(()=>{ const k = S.co; if (!k || !['offer','changed'].includes(k.st) || !$('#dlg2').classList.contains('open')) return clearInterval(S.coT);
    const left = k.until - Date.now(); if (left <= 0){ clearInterval(S.coT); k.st = 'expired'; return cashDraw(); }
    const bar = $('#coBar'), sec = $('#coSec'); if (bar) bar.style.width = (left/150)+'%'; if (sec) sec.textContent = `Offer holds for ${Math.ceil(left/1000)} more second${Math.ceil(left/1000)===1?'':'s'}`; }, 200);
}
function cashPart(){ const c = S.co, st = Number(c.x.stake); let cs = Math.round(st*c.pct)/100; if (cs < 0.01 || st - cs < 0.01) cs = st; return { st, cs, pay: Math.round(Number(c.q.amount)*cs/st*100)/100 }; }
function cashFill(){
  const c = S.co; if (!c || !$('#coAmt')) return; const { st, cs, pay } = cashPart(), d = pay - cs, part = cs < st, kv = (k, v) => `<div class="kv"><span>${k}</span><b>${v}</b></div>`;
  $('#coAmt').textContent = money(pay);
  $('#coSub').className = d >= 0 ? 'sw-ok' : 'sw-no'; $('#coSub').textContent = `${d>=0?'+':'−'}${money(Math.abs(d))} on ${part ? 'that' : 'your'} ${money(cs)} stake`;
  $('#coPctL').textContent = part ? `${c.pct}% of the bet` : 'The whole bet';
  $('#coStay').innerHTML = part ? kv('Cash out now', `<span class="sw-ok">${money(pay)}</span>`) + kv(`Stays on at ${fmtOdds(c.x.odds)}`, money(st-cs)) + kv('Still to win', money((st-cs)*(Number(c.x.odds)-1))) : '';
  $('#coGo').textContent = `${c.st==='changed' ? 'Accept' : 'Cash out'} ${money(pay)}`;
}
function cashDraw(){
  const c = S.co; if (!c) return; const x = c.x;
  const line = `<p class="coline">${esc(x.legs ? `${x.legs.length}-pick parlay` : betTitle(x).sel)} · ${money(x.stake)} at ${fmtOdds(x.odds)}</p>`;
  const keep = t => `<button class="btn ghost" id="dlgClose" style="margin-top:8px">${t}</button>`;
  let h;
  if (c.st==='load') h = `<h2 class="cond">CASH OUT</h2>${line}${bones('price', 'Getting a live price…')}${keep('Cancel')}`;
  else if (c.st==='offer' || c.st==='changed') h = `<h2 class="cond">${c.st==='changed' ? 'OFFER CHANGED' : 'CASH OUT'}</h2>${line}`
    + (c.st==='changed' ? `<div class="cowarn">The price moved while you were deciding${c.old != null ? ` · was ${money(c.old)}` : ''}</div>` : '')
    + `<div class="cobig"><b id="coAmt"></b><small id="coSub"></small></div>${ciNudge(x, c.q?.amount)}
      <label class="cosl"><input type="range" id="coPct" min="5" max="100" step="5" value="${c.pct}" aria-label="Share of the bet to cash out"><span><span>5%</span><b id="coPctL"></b><span>All</span></span></label>
      <div class="costay" id="coStay"></div>
      <div class="gcap" style="margin-top:12px">IF THE PRICE MOVES BEFORE I CONFIRM</div>${xseg([['ask','Ask me'],['higher','Accept higher'],['pct2','Within 2%']], cashMode(), 'comode')}
      <div class="cotimer"><div><i id="coBar"></i></div><small id="coSec" role="status"></small></div>
      <button class="btn" id="coGo"></button>${keep('Keep my bet')}`;
  else if (c.st==='expired') h = `<h2 class="cond">CASH OUT</h2>${line}<p>That offer has expired. Prices move quickly, so an offer only holds for a few seconds.</p><button class="btn" id="coAgain">Get a new offer</button>${keep('Keep my bet')}`;
  else h = `<h2 class="cond">CASH OUT UNAVAILABLE</h2>${line}<p>${esc(cashWhy(c.q, x))} Your bet is still on.</p>`
    + (['no_line','paused','busy','score','expired'].includes(c.q.reason) ? '<button class="btn ghost" id="coAgain">Try again</button>' : '') + keep('Close');
  openDlg(h); cashFill();
}
async function cashGo(){
  const c = S.co; if (!c || c.busy || !c.q) return; c.busy = true; clearInterval(S.coT);
  const go = $('#coGo'); go.disabled = true; go.textContent = 'Confirming…';
  // only the server cashes out: during a game it waits a few seconds (the live delay) and checks the price and score again
  if ((c.x.legs || [c.x]).some(g=>started(g) && !isFut(g)) || isLive(c.x)){ const sec = $('#coSec'); if (sec) sec.textContent = 'Checking the live price and score (a few seconds)…'; }
  let data, error;
  try {
    if ((c.x.legs || [c.x]).some(isFut)) await sb.functions.invoke('sync-futures', { body: { action:'quote', player: pid, ...cashKey(c.x) } });
    ({ data, error } = await sb.functions.invoke('sync-nfl', { body: { action:'cashout', player: pid, ...cashKey(c.x), pct: c.pct, expect: c.q.amount, mode: cashMode() } }));
  } catch (e) { error = e; }
  c.busy = false; if (S.co !== c) return;
  if (error || !data || data.error){ c.st = 'none'; c.q = { ok:false, reason:'busy' }; return cashDraw(); }
  if (data.message){ cashEnd(); closeDlg(); toast(data.message); await loadBets(); return render(); }
  if (data.ok){ const part = Number(data.left) > 0; ciNote(c.x, c.q.amount); cashEnd(); closeDlg(); setPlayer({ ...S.player, balance: data.balance });
    toast(`Cashed out ${money(data.paid)}` + (part ? ` · ${money(data.left)} still on` : ''));
    if (!part){ S.justCashed = String(c.x.id); setTimeout(()=>{ S.justCashed = null; }, 2500); buzz('cash'); sfx('win'); }
    await loadBets(); return render(); }
  if (data.changed){ c.old = c.q.amount; c.q = { ...c.q, amount: data.amount, full: data.full }; c.st = 'changed'; cashHold(); return cashDraw(); }
  if (data.reason==='expired'){ clearInterval(S.coT); c.st = 'expired'; return cashDraw(); }
  clearInterval(S.coT); c.st = 'none'; c.q = data; cashDraw();
}
function cashClick(t){
  const d = t.dataset;
  if (d.cash) cashOpen(d.cash);
  else if (t.id==='coGo') cashGo();
  else if (t.id==='coAgain') cashQuote();
  else if (d.comode && S.co){ store.set('betsim_comode', d.comode); cashDraw(); }
  else { if (t.id==='dlgClose' && S.co) cashEnd(); return false; }
  return true;
}
document.addEventListener('input', e=>{ if (e.target.id==='coPct' && S.co){ if (S.co.pct!==Number(e.target.value)) buzz('tick'); S.co.pct = Number(e.target.value); cashFill(); } });

