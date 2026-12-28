'use strict';
// ----- 18. limits, breaks, reality check -----
async function xLoadLimits(){ X.limits = await rpc('get_limits', { p_player: pid }) ?? X.limits; }
const onBreak = () => X.limits?.break_until && new Date(X.limits.break_until) > new Date() ? new Date(X.limits.break_until) : null;
const whenTxt = d => d.toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'}) + ', ' + timeStr(d);
const xBreakBanner = () => onBreak() ? `<div class="notice">You’re on a break until ${esc(whenTxt(onBreak()))}. You can look around, but new bets are paused.</div>` : '';
async function setLimit(k, v){
  const L = X.limits || {}, cur = { daily_limit: L.pending && 'daily_limit' in L.pending ? L.pending.daily_limit : L.daily_limit, max_bet: L.pending && 'max_bet' in L.pending ? L.pending.max_bet : L.max_bet, max_legs: L.pending && 'max_legs' in L.pending ? L.pending.max_legs : L.max_legs };
  if (v==='custom'){ const n = Number(prompt(k==='max_legs' ? 'Most picks in one parlay' : 'Amount in dollars')); if (!(n>0)) return; v = k==='max_legs' ? Math.max(2, Math.round(n)) : Math.round(n); }
  cur[k] = v==='off' ? null : Number(v);
  const r = await rpc('set_limits', { p_player: pid, p_daily: cur.daily_limit ?? null, p_max_bet: cur.max_bet ?? null, p_max_legs: cur.max_legs ?? null });
  if (r){ X.limits = r; toast(r.pending && k in r.pending ? 'Looser limit starts tomorrow' : 'Limit saved'); }
}
function renderLimits(){
  const back = '<button class="back" data-ppage="">‹ Profile</button>', L = X.limits; if (!L) return back + bones('cards');
  const pick = (k, opts, fmt) => { const cur = L[k], pend = L.pending && k in L.pending ? L.pending[k] : undefined, vals = opts.includes(Number(cur)) || cur==null ? opts : [...opts, Number(cur)].sort((a,b)=>a-b);
    return `<div class="tagrow wrap"><button class="tagc ${cur==null?'on':''}" data-lim="${k}|off">Off</button>${vals.map(v=>`<button class="tagc ${Number(cur)===v?'on':''}" data-lim="${k}|${v}">${fmt(v)}</button>`).join('')}<button class="tagc" data-lim="${k}|custom">Custom</button></div>
      ${pend !== undefined ? `<p class="muted small" style="margin:6px 0 0">Changes to ${pend==null ? 'off' : fmt(Number(pend))} tomorrow.</p>` : ''}`; };
  const d = Number(L.daily_limit), used = Number(L.staked_today), usd = v => '$'+v.toLocaleString();
  return back + xBreakBanner() + `<div class="card"><div class="lmh"><span>Daily stake limit</span></div><p class="muted small" style="margin:0 0 4px">Stops new bets once you’ve staked this much in a day.</p>${pick('daily_limit',[100,250,500],usd)}
      ${L.daily_limit!=null ? `<div class="ckbar" style="margin-top:12px"><i style="width:${Math.min(100, used/d*100)}%"></i></div><div class="lmh" style="margin:6px 0 0"><span class="muted small">${money(used).replace('.00','')} staked today</span><span class="muted small">${money(Math.max(0,d-used)).replace('.00','')} left</span></div>` : ''}</div>
    <div class="card"><div class="lmh"><span>Biggest single bet</span></div><p class="muted small" style="margin:0 0 4px">No bet above this amount.</p>${pick('max_bet',[25,50,100],usd)}</div>
    <div class="card"><div class="lmh"><span>Most picks in a parlay</span></div><p class="muted small" style="margin:0 0 4px">Long parlays rarely win.</p>${pick('max_legs',[3,6,10],v=>String(v))}</div>
    <p class="disclaimer">Lowering a limit is instant. Raising or removing one takes effect the next day (US Eastern).</p>`;
}
function renderBreak(){
  const back = '<button class="back" data-ppage="">‹ Profile</button>', b = onBreak(); X.brk ||= '3days';
  const opt = (k, t, s) => `<button class="opt ${X.brk===k?'on':''}" data-brk="${k}"><span><b>${t}</b><small>${s}</small></span><i></i></button>`;
  const until = h => 'Back ' + whenTxt(new Date(Date.now()+h*3600e3));
  return back + (b ? `<div class="card"><div class="lmh"><span>You’re on a break</span></div><p class="muted small" style="margin:0">Betting is paused until <b style="color:var(--text)">${esc(whenTxt(b))}</b>. You can still look at games and your bets. A break can be made longer, not shorter.</p></div>` : '')
    + `<div class="card"><div class="lmh"><span>${b ? 'Extend your break' : 'Take a break'}</span></div><p class="muted small" style="margin:0 0 6px">No new bets until the break ends. It can’t be undone early.</p>
      ${opt('day','24 hours',until(24))}${opt('3days','3 days',until(72))}${opt('week','1 week',until(168))}${opt('season','Rest of the season','Back after the Super Bowl')}
      <button class="btn" id="brkGo" style="margin-top:12px">Start break</button></div>`;
}
const flag = (k, def=true) => { const v = store.get(k); return v==null ? def : v==='1'; };
function weekStats(from, to){
  const b = S.bets.filter(x=>{ const t=new Date(x.created_at); return t>=from && t<to; }), done = b.filter(x=>x.status==='won'||x.status==='lost');
  return { n:b.length, staked:b.reduce((a,x)=>a+Number(x.stake),0), result:done.reduce((a,x)=>a+Number(x.payout)-Number(x.stake),0) };
}
function chaseFinding(){
  const b = S.bets.slice().sort((a,c)=>new Date(a.created_at)-new Date(c.created_at)); if (b.length<6) return null;
  const avg = b.reduce((a,x)=>a+Number(x.stake),0)/b.length, after = b.filter((x,i)=>i>0 && isL(b[i-1])); if (after.length<3) return null;
  const aft = after.reduce((a,x)=>a+Number(x.stake),0)/after.length, f = v => money(v).replace('.00','');
  return aft > avg*1.25 ? ['You stake more after a loss', `Your average bet is ${f(avg)}. Right after a loss it’s ${f(aft)}. Chasing losses is the most common way a bankroll runs out.`]
    : ['Your stakes stay steady after a loss', `Your average bet is ${f(avg)}; right after a loss it’s ${f(aft)}. That’s the disciplined way to play.`];
}
const weekTiles = w => `<div class="tiles three"><div class="tile"><b>${w.n}</b><small>bets</small></div><div class="tile"><b>${money(w.staked).replace('.00','')}</b><small>staked</small></div><div class="tile"><b class="${w.result<0?'neg':w.result>0?'pos':''}">${sm(w.result)}</b><small>result</small></div></div>`;
function renderCheck(){
  const back = '<button class="back" data-ppage="">‹ Profile</button>', w = weekStats(new Date(Date.now()-7*864e5), new Date()), c = chaseFinding();
  const sw = (k, t, s) => `<div class="swrow"><div><b>${t}</b><small>${s}</small></div><button class="sw ${flag(k)?'on':''}" role="switch" aria-checked="${flag(k)}" aria-label="${t}" data-rc="${k}"><i></i></button></div>`;
  return back + `<div class="card"><div class="lmh"><span>Your last 7 days</span></div>${weekTiles(w)}</div>
    ${c ? `<div class="card ins"><div class="say" style="border:0;padding-top:0"><b>${c[0]}</b><small>${c[1]}</small></div></div>` : ''}
    <div class="card">${sw('betsim_remind','Remind me after 30 minutes','A nudge with time spent and how you’re doing').replace('swrow"','swrow" style="border-top:0"')}${sw('betsim_weekly','Weekly summary','Shown when you open the app once a week ends on Monday night')}</div>
    <div class="card"><div class="lmh"><span>If betting stops being fun</span></div><p class="muted small" style="margin:0">BetSim is play money, but real betting isn’t. In the US, call or text 1‑800‑GAMBLER for free, confidential help, any time.</p></div>`;
}
function sessionTick(){
  if (document.hidden || !S.booted) return; X.seen += 1;
  if (X.seen % 30 || !flag('betsim_remind') || document.querySelector('.dlg.open') || $('#slip').classList.contains('open')) return;
  const diff = Number(S.player?.balance ?? 0) - X.bal0, n = S.bets.filter(x=>new Date(x.created_at) >= X.t0).length;
  openDlg(`<h2 class="cond">TIME CHECK</h2><p>You’ve had BetSim open for ${X.seen} minutes.</p>${`<div class="tiles two"><div class="tile"><b>${n}</b><small>bets this visit</small></div><div class="tile"><b class="${diff<0?'neg':diff>0?'pos':''}">${sm(diff)}</b><small>bankroll change</small></div></div>`}
    <button class="btn" id="dlg2Close" style="margin-top:12px">Keep going</button><button class="btn ghost" data-xgo="break" style="margin-top:8px">Take a break</button>`);
}
function maybeWeekly(){
  if (!flag('betsim_weekly') || document.querySelector('.dlg.open')) return;
  const r = weekRange(); if (store.get('betsim_weekly_seen')===r.to) return;
  store.set('betsim_weekly_seen', r.to);
  const B = weekBets(r); if (!B.length) return;
  const w = { n: B.length, staked: B.reduce((a, x)=>a + Number(x.stake), 0), result: B.reduce((a, x)=>a + Number(x.payout) - Number(x.stake), 0) };
  openDlg(`<h2 class="cond">YOUR WEEK</h2><p>Bets settled ${esc(r.label)}, Tuesday to Monday, the same week as the leaderboard.</p>${weekTiles(w)}<button class="btn" id="dlg2Close" style="margin-top:12px">OK</button><button class="btn ghost" data-xgo="check" style="margin-top:8px">Reality check ›</button>`);
}

// ===== bot roster, crowd vs fade, bet sizing, weekly recap, public profiles =====
const Y = { story:null, shareOpt:{ dollars:false, best:true, bot:true }, prefs:null, pub:undefined, pubName:null, coachOk:null };
S.botKey = store.get('betsim_bot2') || 'off'; // no bot on the graph until you pick one (a new key, so earlier picks start fresh too)
const botShort = n => String(n||'').replace(/ Bot$/,'');
const f$ = v => money(v).replace('.00','');
const pctTxt = v => (v>0?'+':v<0?'−':'')+Math.abs(v).toFixed(1).replace('.0','')+'%';
async function loadBots(force){
  if (!force && Date.now() - (S.botsAt || 0) < 60000) return; S.botsAt = Date.now();
  const [bots, bot, crowd] = await Promise.all([sb.rpc('get_bots'), S.botKey==='off' ? { data:null } : sb.rpc('get_bot', { p_key: S.botKey }), sb.rpc('get_crowd')]);
  if (!bots.error && bots.data) S.bots = bots.data;
  if (!bot.error) S.bot = bot.data || null;
  if (!crowd.error && crowd.data) S.crowd = crowd.data;
}
let yClipN = 0;
function yLines(series, base, label, H=150){
  const W = 340, all = series.flatMap(s=>s.v).concat(base), lo = Math.min(...all), hi = Math.max(...all), pad = Math.max((hi-lo)*.08, .5), n = Math.max(2, ...series.map(s=>s.v.length));
  const X = j => 6+j*(W-12)/(n-1), Yy = v => 10+(hi+pad-v)/((hi-lo)+2*pad)*(H-20);
  const yb = Yy(base), line = (s, col, clip) => `<polyline points="${s.v.map((v,j)=>`${X(j).toFixed(1)},${Yy(v).toFixed(1)}`).join(' ')}" fill="none" stroke="${col}" stroke-width="${s.w || 2.5}"${s.dash ? ' stroke-dasharray="5 5"' : ''} stroke-linejoin="round" stroke-linecap="round"${clip ? ` clip-path="url(#${clip})"` : ''}/>`;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}" style="display:block;width:100%;height:auto"><line x1="0" x2="${W}" y1="${yb.toFixed(1)}" y2="${yb.toFixed(1)}" stroke="var(--muted)" stroke-width="1" stroke-dasharray="3 5"/>${series.map(s=>{
    if (s.col!=='sign') return line(s, s.col);
    const id = 'yc' + (++yClipN);
    return `<clipPath id="${id}a"><rect x="0" y="0" width="${W}" height="${yb.toFixed(1)}"/></clipPath><clipPath id="${id}b"><rect x="0" y="${yb.toFixed(1)}" width="${W}" height="${(H-yb).toFixed(1)}"/></clipPath>${line(s,'var(--accent-ink)',id+'a')}${line(s,'var(--danger)',id+'b')}`; }).join('')}</svg>`;
}

// ----- 5A: pick the bot drawn on your graph -----

// ----- 6C: following the crowd against fading it -----

// ----- 9A: your stakes against the same picks at one flat stake -----

// ----- 9C: a nudge in the bet slip when a stake is far above your usual -----
function ySlipCoach(){
  const el = $('#slipCoach'); if (!el) return;
  const n = S.slip.length, v = Number($('#stake').value) || 0, bal = Number(S.player?.balance ?? 0), per = n>1 && S.slipMode==='singles' ? n : 1, total = v*per;
  const hist = S.bets.slice(0, 20).map(x=>Number(x.stake)).sort((a,b)=>a-b), usual = hist.length >= 5 ? hist[Math.floor(hist.length/2)] : null;
  const pct = bal > 0 ? total/bal*100 : 0;
  if (!n || !(total > 0) || total > bal || Y.coachOk === total || !(usual ? total >= usual*2 && pct >= 5 : pct >= 10)){ el.innerHTML = ''; return; }
  const sugg = (usual ? [usual, usual*1.5] : [bal*0.02, bal*0.05]).map(x=>Math.max(1, Math.round(x))).filter((x,i,a)=>x < total && a.indexOf(x)===i);
  const at = x => Math.min(100, x/bal*100/Math.max(pct, 10)*100*0.9);
  el.innerHTML = `<div class="coachbox" role="status"><b>That is ${Math.round(pct)}% of your bankroll</b>
    <small>${usual ? `Your usual bet is about ${f$(usual)} (${Math.max(1, Math.round(usual/bal*100))}%). ` : 'Most players keep one bet under 5% of their bankroll. '}Lose ${per>1 ? 'these' : 'this one'} and you are down to ${money(bal-total)}.</small>
    <div class="cmeter"><i style="width:${at(usual || bal*0.05).toFixed(1)}%"></i><u style="left:${at(total).toFixed(1)}%"></u></div>
    <div class="cchips">${sugg.map((x,i)=>`<button class="${i===0?'on':''}" data-cstake="${(x/per).toFixed(2).replace(/\.00$/,'')}">${f$(x)}${i===0 && usual ? ' · your usual' : ''}</button>`).join('')}<button data-ckeep="${total}">Keep ${f$(total)}</button></div></div>`;
}

// ----- 10B / 10C: last week's recap as story cards, ending in a share image -----
function recapData(){
  const R = weekRange(), from = new Date(R.from + 'T12:00:00Z'), inW = t => etDate(t) >= R.from && etDate(t) <= R.to; // the same week as the leaderboard and the digest
  const pl = x => Number(x.payout)-Number(x.stake);
  const b = weekBets(R).sort((a,c)=>gTime(a)-gTime(c)); if (!b.length) return null;
  const q = wlt(b), profit = b.reduce((a,x)=>a+pl(x),0), staked = b.reduce((a,x)=>a+Number(x.stake),0);
  const before = S.bets.filter(x=>['won','lost','void'].includes(x.status) && etDate(gTime(x)) < R.from).reduce((a,x)=>a+pl(x), Number(S.player?.starting_balance ?? 100));
  const days = Array(7).fill(0); for (const x of b) days[Math.max(0, Math.min(6, Math.round((new Date(etDate(gTime(x)) + 'T12:00:00Z') - from)/864e5)))] += pl(x);
  const best = b.reduce((a,x)=>pl(x) > pl(a) ? x : a), cl = b.map(clv).filter(Boolean);
  const bb = (S.bot?.bets || []).filter(x=>(x.status==='won'||x.status==='lost') && x.settled_at && inW(new Date(x.settled_at).getTime()));
  const bot = bb.length ? { name:S.bot.name, w:bb.filter(x=>x.status==='won').length, l:bb.filter(x=>x.status==='lost').length, ret: bb.reduce((a,x)=>a+pl(x),0)/Number(S.bot.start || 100)*100 } : null;
  const dd = d => d.toLocaleDateString(undefined,{month:'short',day:'numeric'});
  return { key: R.to, label: `${dd(from)} to ${dd(new Date(R.to + 'T12:00:00Z'))}`, from, n:b.length, ...q, profit, staked, ret: before > 0 ? profit/before*100 : 0, days, best, bestPl: pl(best), cl: cl.length, beat: cl.filter(c=>c.r>0).length, bot };
}
const recapTitle = x => x.legs ? `${x.legs.length}-pick parlay` : betTitle(x).sel;
function yRecapBanner(){
  const R = recapData(); if (!R || store.get('betsim_recap_seen')===R.key) return '';
  return `<div class="recapb"><button class="go" data-recap="open"><b>Your week in review is ready</b><small>${esc(R.label)} · ${recT(R)}, ${sm(R.profit)}</small></button><button class="x2" data-recap="x" aria-label="Dismiss recap">✕</button></div>`;
}
function storyCards(R){
  const pos = v => v>=0 ? 'sw-ok' : 'sw-no', mx = Math.max(1, ...R.days.map(Math.abs)), dn = i => new Date(R.from.getTime()+i*864e5).toLocaleDateString(undefined,{weekday:'short'});
  const bars = `<svg viewBox="0 0 300 90" role="img" aria-label="Profit for each day of the week" style="display:block;width:100%;height:auto;margin-top:10px"><line x1="0" x2="300" y1="38" y2="38" stroke="var(--line)"/>${R.days.map((v,i)=>{ const h = Math.abs(v)/mx*30, x = 8+i*42;
    return (v ? `<rect x="${x}" y="${v>0 ? 38-h : 40}" width="30" height="${Math.max(2, h-2).toFixed(1)}" rx="4" fill="var(${v>0?'--accent-ink':'--danger'})"/>` : '') + `<text x="${x+15}" y="88" text-anchor="middle" font-size="11" font-weight="600" fill="var(--muted)">${dn(i)}</text>`; }).join('')}</svg>`;
  const c = clv(R.best), out = [];
  out.push(`<div class="k">YOUR RECORD</div><div class="big">${recT(R)}</div><p>${R.n} bet${R.n===1?'':'s'} settled this week${R.w + R.l ? ` and you won ${winPct(R)}% of ${R.t ? 'the ones you didn’t cash out' : 'them'}` : ''}.</p>`);
  out.push(`<div class="k">${R.profit>=0 ? 'YOU FINISHED UP' : 'YOU FINISHED DOWN'}</div><div class="big ${pos(R.profit)}">${signedMoney(Math.round(R.profit*100)/100)}</div><p>${pctTxt(R.ret)} on your bankroll, from ${f$(R.staked)} staked.</p>${bars}`);
  if (R.bestPl > 0) out.push(`<div class="k">YOUR BEST CALL</div><div class="t">${esc(recapTitle(R.best))}</div><div class="big sw-ok">${signedMoney(Math.round(R.bestPl*100)/100)}</div><p>${c ? `You took <b>${esc(c.you)}</b>. It closed at <b>${esc(c.close)}</b>${c.r>0 ? ', so you beat the closing line too' : ''}.` : `At ${fmtOdds(R.best.odds)}${R.best.legs ? '' : ' · '+esc(vs(R.best))}.`}</p>`);
  if (R.bot){ const ah = R.ret >= R.bot.ret; out.push(`<div class="k">YOU VS ${esc(R.bot.name.toUpperCase())}</div><div class="t">${ah ? 'You won the week' : 'The bot won the week'}</div><div class="big ${ah?'sw-ok':'sw-no'}">${pctTxt(R.ret)}</div><p>The bot went ${R.bot.w}–${R.bot.l} for <b>${pctTxt(R.bot.ret)}</b> on its bankroll.${R.cl ? ` You beat the closing line on ${R.beat} of ${R.cl} tracked bets.` : ''}</p>`); }
  out.push('share');
  return out;
}
function drawRecap(R){
  const o = Y.shareOpt, W = 1080, c = document.createElement('canvas'); c.width = c.height = W;
  const g = c.getContext('2d'), F = (w, s) => `${w} ${s}px "Barlow Condensed", "Arial Narrow", sans-serif`, T = s => `${s}px Inter, system-ui, sans-serif`, GR = '#39F27F', RD = '#F87171', MU = '#9BA1AE', TX = '#F3F1EC';
  const rr = (x, y, w, h, r) => { g.beginPath(); g.moveTo(x+r, y); g.arcTo(x+w, y, x+w, y+h, r); g.arcTo(x+w, y+h, x, y+h, r); g.arcTo(x, y+h, x, y, r); g.arcTo(x, y, x+w, y, r); g.closePath(); };
  g.fillStyle = '#101114'; g.fillRect(0, 0, W, W); rr(24, 24, W-48, W-48, 56); g.strokeStyle = GR; g.lineWidth = 6; g.stroke();
  g.textBaseline = 'alphabetic'; g.textAlign = 'left'; g.fillStyle = GR; g.font = F(800, 56); g.fillText('BETSIM', 84, 140);
  g.textAlign = 'right'; g.fillStyle = MU; g.fillText(R.label.toUpperCase(), W-84, 140);
  g.textAlign = 'left'; g.fillStyle = TX; g.font = '600 '+T(46); g.fillText(S.login ? '@'+S.login : (S.player?.name || 'Player'), 84, 240);
  const v = o.dollars ? R.profit : R.ret; g.fillStyle = v >= 0 ? GR : RD; g.font = F(800, 250); g.fillText(o.dollars ? signedMoney(Math.round(R.profit*100)/100) : pctTxt(R.ret), 76, 500);
  g.fillStyle = MU; g.font = T(40); g.fillText(o.dollars ? 'profit this week' : 'return this week', 84, 570);
  const tiles = [['Record', recT(R)], R.cl ? ['Beat the close', `${R.beat} of ${R.cl}`] : ['Win rate', winPct(R)+'%'],
    o.bot && R.bot ? ['vs '+botShort(R.bot.name), R.ret >= R.bot.ret ? 'Ahead' : 'Behind'] : ['Bets', String(R.n)]];
  tiles.forEach(([k, val], i)=>{ const x = 84 + i*312, w = 288; rr(x, 640, w, 190, 28); g.fillStyle = '#1A1C21'; g.fill(); g.textAlign = 'center'; g.fillStyle = TX; g.font = F(700, 84); g.fillText(val, x+w/2, 740); g.fillStyle = MU; g.font = T(30); g.fillText(k, x+w/2, 795); });
  g.textAlign = 'left';
  if (o.best && R.bestPl > 0){ let t = `Best call: ${recapTitle(R.best)} ${fmtOdds(R.best.odds)}`; g.font = '600 '+T(38); while (g.measureText(t).width > W-168 && t.length > 8) t = t.slice(0,-2)+'…'; g.fillStyle = TX; g.fillText(t, 84, 910); }
  g.fillStyle = MU; g.font = T(30); g.fillText('Play money · '+location.host+location.pathname.replace(/\/$/,''), 84, 990);
  return c;
}
function openStory(i){
  const R = recapData(); if (!R) return toast('No settled bets last week');
  const cards = storyCards(R); i = Math.max(0, Math.min(cards.length-1, i)); Y.story = { i, R }; store.set('betsim_recap_seen', R.key);
  let body = cards[i];
  if (body==='share'){
    const c = drawRecap(R), o = Y.shareOpt; S.shareBlob = null; c.toBlob(b=>{ S.shareBlob = b; }, 'image/png');
    const sw = (k, t, s) => `<div class="swrow"><div><b>${t}</b><small>${s}</small></div><button class="sw ${o[k]?'on':''}" role="switch" aria-checked="${o[k]}" aria-label="${t}" data-ropt="${k}"><i></i></button></div>`;
    body = `<img class="recimg" src="${c.toDataURL('image/png')}" alt="Recap image: ${R.w} wins, ${R.l} losses, ${R.t ? `${R.t} cashed out, ` : ''}${o.dollars ? signedMoney(Math.round(R.profit*100)/100) : pctTxt(R.ret)+' return'} for ${esc(R.label)}.">
      ${sw('dollars','Dollar amounts','Off shows percentages only')}${sw('best','Best call','Your top bet of the week')}${R.bot ? sw('bot','Result against the bot', esc(R.bot.name)) : ''}
      <div class="cchips" style="margin-top:10px"><button class="on" id="recShare">Share</button><button id="recSave">Save image</button><button id="recCopy">Copy link</button></div>`;
  }
  openDlg(`<div class="story"><div class="segs" aria-hidden="true">${cards.map((_, j)=>`<i class="${j<=i?'on':''}"></i>`).join('')}</div>
    <div class="hd"><span>WEEK IN REVIEW · ${esc(R.label.toUpperCase())}</span><span>${i+1} OF ${cards.length}</span></div>
    <div class="body">${body}</div>
    <div class="two"><button class="btn ghost" ${i ? `data-story="${i-1}"` : 'id="dlg2Close"'}>${i ? 'Back' : 'Close'}</button>${i < cards.length-1 ? `<button class="btn" data-story="${i+1}">${i===cards.length-2 ? 'Share' : 'Next'}</button>` : '<button class="btn" id="dlg2Close">Done</button>'}</div></div>`);
}

// ----- 13A / 13B / 13C: public profile, privacy controls, side by side with you -----
const profLink = n => location.origin + location.pathname + '?u=' + encodeURIComponent(n);
async function yLoadPrefs(){ if (S.login) Y.prefs = await rpc('get_profile_prefs', { p_player: pid }) ?? Y.prefs; }
async function openProfile(name){
  Y.pub = undefined; Y.pubName = String(name).replace(/^@/,''); S.tab = 'profile'; S.ppage = 'pub'; S.game = null; closeDlg(); render(); window.scrollTo(0,0);
  const r = await sb.rpc('get_profile', { p_player: pid, p_name: Y.pubName }); Y.pub = r.error ? null : (r.data ?? null);
  if (S.ppage==='pub') render();
}
function myStats(){
  const done = S.bets.filter(isDone), st = Number(S.player?.starting_balance ?? 100);
  const m = new Map(); for (const x of done) m.set(betType(x), (m.get(betType(x)) || 0) + 1);
  return { ...wlt(done), n: done.length, ret: st > 0 ? done.reduce((a,x)=>a+Number(x.payout)-Number(x.stake),0)/st*100 : 0, fav: [...m].sort((a,b)=>b[1]-a[1])[0]?.[0] || '—' };
}
// every stake ever placed (open bets too, refunds not), and the return on the settled ones; get_profile counts it the same way
function myWagered(){
  const all = S.bets.filter(x=>x.status!=='void'), done = all.filter(x=>x.status==='won' || x.status==='lost'), sum = (l, f) => l.reduce((a, x)=>a + f(x), 0), st = sum(done, x=>Number(x.stake));
  return { wagered: sum(all, x=>Number(x.stake)), roi: st ? sum(done, x=>Number(x.payout) - Number(x.stake))/st*100 : null };
}
const wagCard = ({ wagered, roi }) => `<div class="tile wag"><small>Total wagered</small><span><b>${f$(Number(wagered) || 0)}</b>${roi==null ? '' : `<em class="${Number(roi)>=0.05?'sw-ok':Number(roi)<=-0.05?'sw-no':''}">${pct1(Number(roi))} on bets</em>`}</span></div>`;
const BADGES = { streak5:['5','5 wins in a row'], parlay:['P','Parlay hit'], bets25:['25','25 settled bets'], beatbot:['B','Ahead of the Coin-Flip Bot'] };
const stWord = s => s==='won' ? 'Won' : s==='lost' ? 'Lost' : s==='void' ? 'Refunded' : s==='cashed' ? 'Cashed out' : 'Open', stCls = s => s==='won' ? 'sw-ok' : s==='lost' ? 'sw-no' : '';
function renderPrivacy(){
  const back = '<button class="back" data-ppage="">‹ Profile</button>';
  if (!S.login) return back + '<div class="empty"><b>Sign in first</b>A public profile uses your username. Set one up under Profile › Account.</div>';
  if (!Y.prefs) return back + bones();
  const P = Y.prefs, me = myStats(), dis = !P.is_public, nf = X.fr?.friends.length;
  const sw = (k, t, s, off) => `<div class="swrow"><div><b>${t}</b><small>${s}</small></div><button class="sw ${P[k]?'on':''}" role="switch" aria-checked="${!!P[k]}" aria-label="${t}" data-pp="${k}" ${off?'disabled':''}><i></i></button></div>`;
  return back + `<div class="card"><div class="lrow" style="border:0;padding:0">${fav(S.login, true)}<span class="t"><b>@${esc(S.login)}</b><small>${recT(me)} · ${pctTxt(me.ret)} return</small></span><span class="xpill ${P.is_public?'sw-ok':''}">${P.is_public?'Public':'Private'}</span></div></div>
    <div class="card">${sw('is_public','Public profile','Anyone with your link can see the items you switch on').replace('swrow"','swrow" style="border-top:0"')}</div>
    ${dis ? `<div class="card frnote">${visIc('people', 20)}<span><small>${nf ? `Your ${nf} friend${nf===1?'':'s'} can` : 'Friends you accept can'} see your profile even while it is private.</small></span></div>` : ''}
    <div class="card"><div class="lmh"><span>${dis ? 'What your friends can see' : 'What others can see'}</span></div>${sw('show_record','Record and return','Wins, losses, percentage return, total wagered and badges')}${sw('show_graph','Bankroll graph','Shape only, no dollar amounts')}${sw('show_picks','Picks','Shown after the game kicks off')}${sw('show_stakes','Stake sizes','How much you put on each bet',!P.show_picks)}${sw('show_friends','Friends','Usernames of your friends')}</div>
    <div class="cchips"><button class="on" data-prof="${esc(S.login)}">Preview my page</button><button id="profCopy" ${dis?'disabled':''}>Copy link</button></div>
    <p class="disclaimer">Picks stay hidden until kickoff so nobody can copy them. Switching the profile off hides the page from everyone except your friends straight away. Your balance is never shown.</p>`;
}
// a reset wipes every bet, so the profile says it happened
const RESET_IC = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5v5h5M4.6 10A8 8 0 1 1 4 13"/></svg>';
const resetNote = r => r?.n ? `<p class="rstn">${RESET_IC}<span>${r.n===1 ? 'Bets reset once' : r.n===2 ? 'Bets reset twice' : `Bets reset ${r.n} times`} · ${r.n===1 ? '' : 'last '}${r.approx ? 'by ' : ''}${etShort(r.at)}</span></p>` : '';
function renderPub(){
  const back = '<button class="back" data-ppage="">‹ Profile</button>', P = Y.pub;
  if (P === undefined) return back + bones('chart');
  if (!P) return back + `<div class="empty"><b>No player called @${esc(Y.pubName)}</b>Check the spelling of the username.</div>`;
  if (P.private){ const sent = X.fr?.outgoing.includes(P.name), inc = X.fr?.incoming.includes(P.name);
    return back + `<div class="card lockc">${visIc('private', 34)}<b>This profile is private</b><p>Only friends of @${esc(P.name)} can see their record, graph and picks.</p>
      ${!S.login ? '<p>Set up a username under Profile › Account to add friends.</p>' : sent ? '<button class="btn" disabled>Request sent</button>' : `<button class="btn" data-pfadd="${esc(P.name)}">${inc ? 'Accept @'+esc(P.name)+'’s friend request' : 'Add @'+esc(P.name)+' as a friend'}</button>`}</div>
      <p class="disclaimer">${inc ? 'Accepting opens their profile for you, and yours for them.' : 'After @'+esc(P.name)+' accepts, their profile opens for you, and yours opens for them.'}</p>`; }
  const frNote = P.friend && !P.public ? `<div class="card frnote">${visIc('people', 20)}<span><b>You’re friends with @${esc(P.name)}</b><small>This profile is private. You can see it because you are friends.</small></span></div>` : '';
  const pick = p => ({ sel: fullSel({ market_key:p.market_key, label:p.sel_label, player:p.sel_player, point:p.sel_point }), market: marketTitle(p.market_key) });
  const top = P.own ? (P.public ? `<div class="linkbar"><span>${esc(profLink(P.name).replace(/^https?:\/\//,''))}</span><button class="mini on" id="profCopy">Copy link</button></div>`
      : `<div class="linkbar"><span>Only you and your friends can see this page.</span><button class="mini on" data-ppage="privacy">Make it public</button></div>`) : '';
  const isFr = X.fr?.friends.some(f=>f.name===P.name), sent = X.fr?.outgoing.includes(P.name);
  const acts = P.own || !S.login ? '' : `<div class="cchips" style="margin-top:10px">${isFr ? `<button class="on" data-chal="${esc(P.name)}">Challenge to a duel</button>` : sent ? '<button disabled>Request sent</button>' : `<button class="on" data-pfadd="${esc(P.name)}">Add friend</button>`}</div>`;
  const gv = P.graph?.length ? [100, ...P.graph.map(Number)] : null, end = gv ? gv.at(-1) - 100 : 0;
  const graph = gv && gv.length > 1 ? `${yLines([{ v:gv, col:'var(--accent-ink)', w:3 }], 100, `${P.name}’s bankroll over time`, 110)}<div class="pjr" style="border:0;padding:0;font-size:12px"><span>Start</span><span>Now · ${end>=0?'up':'down'} ${Math.abs(end).toFixed(1).replace('.0','')}% from the start</span></div>` : '';
  const head = `<div class="card"><div class="lrow" style="border:0;padding:0"><span class="fav big" aria-hidden="true">${esc(P.name.slice(0,2).toUpperCase())}</span><span class="t"><b class="cond" style="font-size:24px;line-height:1">${esc(P.name.toUpperCase())}</b><small>Playing since ${new Date(P.since).toLocaleDateString(undefined,{month:'short',day:'numeric'})} · ${P.n} settled bet${P.n===1?'':'s'}</small></span></div>${resetNote(P.resets)}${acts}${graph}</div>`;
  const n = (P.w ?? 0) + (P.l ?? 0), wr = n ? winPct(P)+'%' : '—';
  const tiles = P.w != null ? `<div class="tiles"><div class="tile"><b>${recT(P)}</b><small>Record</small></div><div class="tile"><b class="${P.ret>0?'sw-ok':P.ret<0?'sw-no':''}">${pctTxt(Number(P.ret))}</b><small>Return</small></div><div class="tile"><b>${wr}</b><small>Win rate</small></div></div>${P.wagered != null ? wagCard(P) : ''}` : '';
  const badges = P.badges?.length ? `<div class="card"><div class="gcap">BADGES</div><div class="badges">${P.badges.filter(b=>BADGES[b]).map(b=>`<div><i>${BADGES[b][0]}</i><small>${BADGES[b][1]}</small></div>`).join('')}</div></div>` : '';
  const me = myStats(), favName = k => !k ? '—' : k==='parlay' ? 'Parlays' : betType({ market_key:k });
  const h2 = (k, a, b) => `<div class="h2h"><b>${a}</b><small>${k}</small><b>${b}</b></div>`;
  const cmp = !P.own && P.w != null ? `<div class="card"><div class="h2h" style="border:0"><b>${esc(P.name)}</b><small></small><b>You</b></div>${h2('Return', pctTxt(Number(P.ret)), pctTxt(me.ret))}${h2('Record', recT(P), recT(me))}${P.wagered != null ? h2('Wagered', f$(Number(P.wagered)), f$(myWagered().wagered)) : ''}${h2('Win rate', wr, me.w + me.l ? winPct(me)+'%' : '—')}${h2('Favourite bet', esc(favName(P.fav)), esc(me.fav))}</div>` : '';
  const both = P.both?.length ? `<div class="card"><div class="gcap">GAMES YOU BOTH BET</div>${P.both.map(g=>`<div class="bvr"><small>${esc(vs(g))} · ${new Date(g.commence_time).toLocaleDateString(undefined,{month:'short',day:'numeric'})}</small><div><span><b>${esc(fullSel({ market_key:g.t_market, label:g.t_label, player:g.t_player, point:g.t_point }))}</b> <b class="${stCls(g.t_status)}">${stWord(g.t_status)}</b></span><span class="bb">You: ${esc(fullSel({ market_key:g.m_market, label:g.m_label, player:g.m_player, point:g.m_point }))} <b class="${stCls(g.m_status)}">${stWord(g.m_status)}</b></span></div></div>`).join('')}</div>` : '';
  const picks = P.picks ? `<div class="card"><div class="lmh"><span>Recent picks</span><span class="muted small">${P.shows?.stakes ? 'with stakes' : 'amounts hidden'}</span></div>${P.picks.length ? P.picks.map(p=>{ const t = pick(p);
      return `<div class="lrow"><span class="t"><b>${esc(t.sel)} <span class="muted">${fmtOdds(p.odds)}</span></b><small>${esc(t.market)} · ${esc(vs(p))}${p.stake != null ? ' · '+f$(Number(p.stake))+' stake' : ''}</small></span><b class="${stCls(p.status)}">${p.stake != null && (p.status==='won'||p.status==='lost') ? signedMoney(Number(p.payout)-Number(p.stake)) : stWord(p.status)}</b></div>`; }).join('')
      : '<p class="muted small" style="margin:6px 0 0">No picks to show yet. Picks appear after kickoff.</p>'}</div>` : '';
  const frs = P.friends?.length ? `<div class="card"><div class="gcap">FRIENDS</div><div class="cchips" style="margin-top:8px">${P.friends.map(f=>`<button data-prof="${esc(f)}">@${esc(f)}</button>`).join('')}</div></div>` : '';
  return back + top + head + frNote + tiles + badges + cmp + both + picks + frs + `<p class="disclaimer">A profile shows a username, record, any resets, and picks after kickoff. It also shows the total wagered, never a balance, and the stake on each bet only if the player switched them on.</p>`;
}

async function yClick(t){
  const d = t.dataset;
  if (insClick(d)){ render(); return true; }
  if (d.bot){ S.botKey = d.bot; store.set('betsim_bot2', d.bot); S.scrub = null; if (d.bot==='off') S.bot = null; else { const r = await sb.rpc('get_bot', { p_key: d.bot }); if (!r.error) S.bot = r.data || null; } render(); }
  else if (d.cstake){ S.stakeSet = true; $('#stake').value = d.cstake; updateRet(); xSlipBE(); ySlipCoach(); }
  else if (d.ckeep != null){ Y.coachOk = Number(d.ckeep); ySlipCoach(); }
  else if (d.recap==='open'){ openStory(0); render(); }
  else if (d.recap==='x'){ const R = recapData(); if (R) store.set('betsim_recap_seen', R.key); render(); }
  else if (d.story != null) openStory(Number(d.story));
  else if (d.ropt){ Y.shareOpt[d.ropt] = !Y.shareOpt[d.ropt]; openStory(Y.story.i); }
  else if (t.id==='recShare'){ const f = S.shareBlob && new File([S.shareBlob], 'betsim-week.png', { type:'image/png' });
    try { if (f && navigator.canShare?.({ files:[f] })) await navigator.share({ files:[f], title:'My week on BetSim' }); else if (f){ saveBlob(); toast('Image saved — share it from your photos'); } } catch {} }
  else if (t.id==='recSave'){ if (S.shareBlob){ saveBlob(); toast('Image saved'); } }
  else if (t.id==='recCopy' || t.id==='profCopy'){ const url = S.login && (t.id==='profCopy' || Y.prefs?.is_public) ? profLink(S.login) : location.origin+location.pathname;
    try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch { toast(url); } }
  else if (d.prof) await openProfile(d.prof);
  else if (d.pp){ const P = Y.prefs; if (!P) return true; P[d.pp] = !P[d.pp]; render();
    const r = await rpc('set_profile_prefs', { p_player: pid, p_public: P.is_public, p_record: P.show_record, p_graph: P.show_graph, p_picks: P.show_picks, p_stakes: P.show_stakes, p_friends: P.show_friends });
    if (r) Y.prefs = r; else await yLoadPrefs(); render(); }
  else if (d.pfadd){ const r = await rpc('friend_request', { p_player: pid, p_name: d.pfadd }); if (r){ toast(r==='friends' ? `You and ${d.pfadd} are now friends` : 'Request sent'); await xLoadFriends(); if (r==='friends' && Y.pubName) await openProfile(d.pfadd); else render(); } }
  else return false;
  return true;
}

