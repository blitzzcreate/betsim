'use strict';
// ---------- extras: leaderboard, friends, leagues, feed, duels, game info, notes, onboarding, limits ----------
const X = { lb:null, lbPeriod:'all', lbMetric:'profit', lbScope:'all', pop:null, feed:null, fr:null, leagues:null, league:null, duels:null, duel:null,
  limits:null, info:{}, infoOpen:false, tags:new Set(), copied:null, edit:null, chal:null, lgMode:'join', intro:0, coach:-1, seen:0, close:null, myRx:null, rxOpen:null, lgTab:'standings', chat:null, chatJ:null };
const DEF_TAGS = ['Gut feel','Research','Tailing','Hedge'];
const KIND = { day:'One-day duel', sunday:'Sunday showdown', week:'Full week', pickem:'Pick’em' };
// a duel's sport: one sport, or every sport on the board (null)
const duelSport = d => d?.sport ? SPORTS[sportOfKey(d.sport)].label : 'All sports';
// the games a duel of this kind and sport would cover, from the board (mirrors priv.duel_games and create_duel)
function chalGames(kind, sp){
  const now = Date.now(), up = S.matches.filter(m=>m.status==='open' && new Date(m.commence_time) > now && (sp==='all' || sportId(m)===sp));
  if (kind==='day'){ const d = up.map(m=>etDay(m.commence_time)).sort()[0]; return d ? up.filter(m=>etDay(m.commence_time)===d) : []; }
  if (kind==='sunday') return up.filter(m=>new Date(m.commence_time).toLocaleDateString('en-US',{ timeZone:'America/New_York', weekday:'short' })==='Sun' && new Date(m.commence_time)-now < 7*864e5);
  const end = new Date(); end.setDate(end.getDate() + ((9 - end.getDay()) % 7 || 7)); end.setHours(0,0,0,0); // through Monday night
  return up.filter(m=>new Date(m.commence_time) < end);
}
const rpc = async (fn, args={}) => { const { data, error } = await sb.rpc(fn, args); if (error){ toast(error.message); return undefined; } return data ?? null; };
const fav = (n, me) => `<span class="fav ${me?'me':''}" aria-hidden="true">${esc(String(n||'?').slice(0,2).toUpperCase())}</span>`;
const pm = (v, txt) => `<b class="xnum ${v>0?'pos':v<0?'neg':''}">${txt ?? sp(v)}</b>`;
const xseg = (items, on, attr) => `<div class="seg">${items.map(([k,n])=>`<button data-${attr}="${k}" class="${on===k?'on':''}">${n}</button>`).join('')}</div>`;
const ord = n => n + (['th','st','nd','rd'][(n%100>10&&n%100<14) ? 0 : n%10] || 'th');
// placeholders in the shape of what is loading; the motion layer melts them into the real thing when it arrives
const bones = (kind = 'rows', label = '') => { const b = (w, h = 14, x = '') => `<span class="sk" style="width:${w};height:${h}px;${x}"></span>`, W = [[46, 62], [58, 40], [38, 55], [52, 48], [42, 60]];
  const body = kind==='chart' ? `<div class="skmk">${b('38%')}${b('58%', 26, 'margin-top:10px')}${b('100%', 130, 'margin-top:14px;border-radius:12px')}<div class="g" style="grid-template-columns:repeat(3,1fr)">${b('100%', 48).repeat(3)}</div></div>`
    : kind==='cards' ? W.slice(0, 3).map(w=>`<div class="skmk">${b(w[0]+'%')}${b(w[1]+20+'%', 12, 'margin-top:12px')}${b(w[0]+30+'%', 12, 'margin-top:8px')}</div>`).join('')
    : kind==='lines' ? W.slice(0, 3).map(w=>`<div class="skmk">${b(w[0]+'%')}<div class="g">${b('100%', 44, 'border-radius:12px').repeat(4)}</div></div>`).join('')
    : kind==='chat' ? W.concat(W.slice(0, 1)).map((w, i)=>b(w[1]+'%', i%3===1 ? 52 : 36, `border-radius:18px;margin:0 0 10px ${i%2 ? 'auto' : '0'}`)).join('')
    : kind==='price' ? `<div style="display:flex;flex-direction:column;align-items:center;gap:12px;padding:14px 0 4px">${b('46%', 46, 'border-radius:12px')}${b('58%')}</div>${b('100%', 48, 'margin-top:16px;border-radius:12px')}`
    : W.map(w=>`<div class="skrow">${b('34px', 34, 'border-radius:50%;flex:none')}<span class="skt">${b(w[0]+'%')}${b(w[1]+'%', 11)}</span>${b('54px', 16)}</div>`).join('');
  return `<div class="bones" data-sk="${kind}" role="status" aria-label="${esc(label || 'Loading')}">${label ? `<small>${esc(label)}</small>` : ''}<div aria-hidden="true">${body}</div></div>`; };
const needLogin = () => S.login ? '' : '<div class="empty"><b>Sign in first</b>Friends, leagues and duels use your username.</div>';

// ----- 1. leaderboard -----
const LB_MIN = 5;
async function xLoadLb(){ X.lb = await rpc('get_leaderboard', { p_player: pid, p_period: X.lbPeriod, p_league: null, p_friends: X.lbScope==='friends' }) ?? []; }
function lbRank(rows, metric, scoped, prev){
  // profit is ranked as a percentage of each player's starting bankroll, since players start with different amounts
  const g = r => prev ? { n:r.prev_n, staked:Number(r.prev_staked), profit:Number(r.prev_profit), w:0, l:0 } : { n:r.n, staked:Number(r.staked), profit:Number(r.profit), w:r.w, l:r.l }, st = r => Number(r.start) || 100;
  const val = r => { const x=g(r); return metric==='profit' ? x.profit/st(r)*100 : metric==='roi' ? (x.staked ? x.profit/x.staked*100 : 0) : (x.w + x.l ? x.w/(x.w + x.l)*100 : 0); };
  const ok = r => metric==='profit' ? (scoped || g(r).n>=1) : g(r).n>=LB_MIN;
  return rows.filter(ok).map(r=>({ ...r, v:Math.round(val(r)*10)/10 })).sort((a,b)=>b.v-a.v || a.name.localeCompare(b.name));
}
const lbT = r => ({ w:r.w, l:r.l, t:r.n - r.w - r.l }); // the leaderboard's n counts every settled bet, cash outs too
const pct1 = v => (v>0.05?'+':v<-0.05?'−':'')+Math.abs(v).toFixed(1)+'%';
const lbVal = (v, metric) => metric==='win' ? Math.round(v)+'%' : pct1(v);
const ptsGap = d => Math.abs(d).toFixed(1)+' pts';
function lbList(rows, metric, scoped, from=0){
  const ranked = lbRank(rows, metric, scoped), was = metric==='win' ? [] : lbRank(rows, metric, scoped, true).map(r=>r.name);
  return ranked.slice(from, LB_TOP).map((r,i)=>{ const k=i+from, p=was.indexOf(r.name), d = p<0 || !r.prev_n ? 0 : p-k;
    return `<div class="lrow ${r.me?'me':''}"><span class="rk">${k+1}</span>${fav(r.name, r.me)}<span class="t"><button class="plink" data-prof="${esc(r.name)}">${esc(r.name)}${r.me?' · you':''}</button><small>${recT(lbT(r))} · ${r.n} bet${r.n===1?'':'s'}</small></span>
      ${d ? `<i class="mvd ${d>0?'up':'dn'}">${d>0?'▲':'▼'}${Math.abs(d)}</i>` : ''}${pm(metric==='win' ? 0 : r.v, lbVal(r.v, metric))}</div>`; }).join('');
}
// periods: seasons differ between sports, so the board runs over all time, the calendar month or the week
const LB_PER = [['all','All time'],['month','Month'],['week','Week']], LB_TOP = 100;
const lbSince = () => X.lbPeriod==='week' ? 'this week (resets Tuesday)' : X.lbPeriod==='month' ? 'this month (resets on the 1st)' : '';
// first place on a gold banner, second and third under it; takes rows that already carry v
function lbSpot(rows, metric, title){
  const nm = r => `<button class="plink" data-prof="${esc(r.name)}">${r.me ? 'You' : esc(r.name)}</button>`, val = r => pm(metric==='win' ? 0 : r.v, lbVal(r.v, metric)), [a, b, c] = rows;
  const half = (r, k) => `<div class="${r.me?'me':''}"><i class="cond tz-${k===2?'s':'b'}">${k}</i><span>${nm(r)}${val(r)}</span></div>`;
  return `<section class="spot" aria-label="Top ${Math.min(3, rows.length)}"><div class="s1"><i class="cond">1</i><span><small>${title}</small>${nm(a)}</span><b class="cond">${lbVal(a.v, metric)}</b></div>${b ? `<div class="s23">${half(b, 2)}${c ? half(c, 3) : ''}</div>` : ''}</section>`;
}
const lbTitle = m => m==='profit' ? { all:'All-time leader', month:'This month’s leader', week:'This week’s leader' }[X.lbPeriod] : m==='win' ? 'Best win rate' : 'Best return per $ bet';
function renderLeadersAll(){
  const segs = '<button class="btn ghost" data-lball="0" style="margin-bottom:4px">‹ Leaders</button>' + xseg(LB_PER, X.lbPeriod, 'lbp') + xseg([['profit','Bankroll %'],['roi','Per $ bet'],['win','Win rate']], X.lbMetric, 'lbm')
    + xseg([['all','Everyone'],['friends','Friends']], X.lbScope, 'lbs');
  if (!X.lb) return segs + bones();
  const m = X.lbMetric, scoped = X.lbScope!=='all', ranked = lbRank(X.lb, m, scoped), me = X.lb.find(r=>r.me), at = ranked.findIndex(r=>r.me);
  const head = { profit:['Return on starting bankroll', X.lbPeriod==='week'?'resets Tuesday':X.lbPeriod==='month'?'resets on the 1st':''], roi:['Return per dollar bet', LB_MIN+'+ settled bets to rank'], win:['Win rate', LB_MIN+'+ settled bets to rank'] }[m];
  let youCard;
  if (at>=0){ const up = ranked[at-1]; youCard = `<div class="card you"><div class="lrow" style="border:0">${fav(me.name,true)}<span class="t"><b>You are ${ord(m==='profit' && me.pos || at+1)}</b><small>${
      !up ? 'Top of the board' : m==='profit' ? `${ptsGap(up.v-ranked[at].v)} behind ${esc(up.name)}` : `Next: ${esc(up.name)} at ${lbVal(up.v,m)}`}</small></span>${pm(m==='win'?0:ranked[at].v, lbVal(ranked[at].v, m))}</div></div>`; }
  else youCard = `<div class="card you"><div class="lrow" style="border:0">${fav(me?.name || S.login || '?', true)}<span class="t"><b>Not ranked yet</b><small>${
      !S.login ? 'Sign in to appear here' : m==='profit' ? 'Your first settled bet puts you on the board' : `${Math.max(1, LB_MIN-(me?.n||0))} more settled bet${LB_MIN-(me?.n||0)===1?'':'s'} to rank`}</small></span></div></div>`;
  if (!ranked.length) return segs + `<div class="empty"><b>Nobody on the board yet</b>${scoped ? 'Your friends have no settled bets in this period.' : 'Rankings appear once bets are graded.'}</div>` + youCard;
  const pod = ranked.length>=3 ? lbSpot(ranked.slice(0,3), m, lbTitle(m)) : '';
  const rest = lbList(X.lb, m, scoped, pod ? 3 : 0);
  return segs + pod + (rest ? `<div class="card"><div class="lmh"><span>${head[0]}</span><span class="muted small">${head[1]}</span></div>${rest}</div>` : '') + youCard
    + '<p class="disclaimer">Counts settled bets only. Bankroll % is profit as a share of each player’s starting bankroll, so players who start with different amounts compare fairly. Play money.</p>';
}

// the ranked players in order; pos is the true place, also for someone past the rows the server sends
const lbRanked = () => (X.lb || []).filter(r=>r.pos).map(r=>({ ...r, v:Math.round(Number(r.profit)/(Number(r.start) || 100)*1000)/10 })).sort((a,b)=>a.pos-b.pos);
const lbRow = r => `<div class="lrow ${r.me?'me':''}"><span class="rk">${r.pos}</span>${fav(r.name, r.me)}<span class="t"><button class="plink" data-prof="${esc(r.name)}">${r.me ? 'You' : esc(r.name)}</button></span>${pm(r.v, lbVal(r.v,'profit'))}</div>`;
function renderLeaders(){
  if (X.lbAll) return renderLeadersAll();
  const per = xseg(LB_PER, X.lbPeriod, 'lbp');
  if (!X.lb) return per + bones();
  const ranked = lbRanked(), top = ranked.filter(r=>r.pos<=LB_TOP), me = ranked.find(r=>r.me), rest = top.slice(3);
  // outside the top 100, or not ranked yet: a button that stays above the tabs
  const pill = me && me.pos<=LB_TOP ? '' : `<div class="rankpill"><button data-lbme="1" aria-haspopup="dialog">Your ranking${me ? `<b class="cond">${ord(me.pos)}</b>` : ''}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg></button></div>`;
  const more = '<button class="dmore" data-lball="1">Friends, win rate and more ›</button>';
  if (!top.length) return per + `<div class="empty"><b>Nobody on the board yet</b>Rankings appear once bets ${X.lbPeriod==='all' ? 'are graded' : `are graded ${lbSince().split(' (')[0]}`}.</div>` + more + pill;
  return per + lbSpot(top.slice(0,3), 'profit', lbTitle('profit')) + (rest.length ? `<div class="card lb100">${rest.map(lbRow).join('')}</div>` : '') + more
    + `<p class="disclaimer">Top ${LB_TOP} by return on starting bankroll from settled bets${lbSince() ? ' '+lbSince() : ''}. Play money.</p>` + pill;
}
// the panel behind the button: your place and the players around you
function lbMe(){
  const ranked = lbRanked(), at = ranked.findIndex(r=>r.me), close = '<button class="btn ghost" id="dlgClose" style="margin-top:10px">Close</button>';
  if (at<0) return openDlg(`<div class="lbme"><h2 class="cond">Not ranked yet</h2><p>${!S.login ? 'Sign in to appear on the leaderboard.' : `Your first settled bet ${X.lbPeriod==='all' ? '' : lbSince().split(' (')[0]+' '}puts you on the board.`}</p>${close}</div>`);
  const me = ranked[at], up = ranked[at-1], last = ranked.find(r=>r.pos===LB_TOP), gap = r => `<b>${ptsGap(r.v-me.v)}</b>`;
  const near = ranked.filter(r=>Math.abs(r.pos-me.pos)<=3).map(lbRow).join('');
  const line = [up && `${gap(up)} behind ${ord(up.pos)}`, last && last!==up && `${gap(last)} from the top ${LB_TOP}`].filter(Boolean).join(' and ');
  openDlg(`<div class="lbme"><h2 class="cond">${ord(me.pos)}</h2><p class="muted">of ${me.total} players ${X.lbPeriod==='all' ? 'all time' : lbSince().split(' (')[0]}</p><div class="near">${near}</div>${line ? `<p>You’re ${line}.</p>` : ''}${close}</div>`);
}

// ----- 3b. most-picked -----
async function xLoadPop(){ const [p, f] = await Promise.all([rpc('get_popular'), S.login ? rpc('get_friend_picks', { p_player: pid }) : null]); X.pop = p ?? []; X.fpop = f ?? []; index(X.pop); index(X.fpop); }
const popShare = r => r.of_bets ? Math.round(r.bets/r.of_bets*100) : null;
function renderPopular(){
  const v = X.popView || 'all', segs = xseg([['all','Everyone'],['friends','Friends']], v, 'popv');
  if (!X.pop) return segs + bones('cards');
  const team = r => isFut(r) ? r.player || r.label : [r.home, r.away].includes(r.label) ? r.label : r.home;
  if (v==='friends'){
    if (!S.login) return segs + needLogin();
    if (!X.fpop.length) return segs + `<div class="empty"><b>No open picks from friends</b>What your friends are betting shows here before kickoff.<br><button class="btn ghost" data-xgo="friends">Friends ›</button></div>`;
    const names = r => r.names.slice(0,2).join(', ') + (r.names.length>2 ? ' +'+(r.names.length-2) : '');
    // a friends' pick on the other side of a market where most open bets are on one pick
    let clash = null;
    for (const f of X.fpop){ const c = X.pop.find(p=>p.match_id===f.match_id && p.market_key===f.market_key && p.id!==f.id && !p.player && !f.player && popShare(p)>50); if (c){ clash = [c, f]; break; } }
    return segs + `<div class="card">${X.fpop.map(r=>`<div class="prow">${badge(team(r))}<span class="t"><b>${esc(fullSel(r))}</b><small>${esc(vs(r))} · ${esc(names(r))}</small></span>${oddBtn(r, null)}</div>`).join('')}</div>`
      + (clash ? `<div class="card"><b>Your friends disagree with the crowd</b><p class="muted small" style="margin:4px 0 0">${popShare(clash[0])}% of open ${esc(marketTitle(clash[0].market_key).toLowerCase())} bets on ${esc(vs(clash[0]))} are on ${esc(fullSel(clash[0]))}. Your friends have ${esc(fullSel(clash[1]))}.</p></div>` : '')
      + '<p class="disclaimer">Open bets from your friends on games that have not kicked off. Usernames only.</p>';
  }
  if (!X.pop.length) return segs + '<div class="empty"><b>No open picks yet</b>The picks most players are on show up here.</div>';
  return segs + `<div class="card"><div class="lmh"><span>Most bet right now</span><span class="muted small">all BetSim players</span></div>${X.pop.map(popRow).join('')}</div>
    <p class="disclaimer">Tap a price to add it to your slip at today’s odds. Popular is not the same as likely.</p>`;
}
function popRow(r){
    const n = r.bets ?? r.players, sh = popShare(r), team = r => isFut(r) ? r.player || r.label : [r.home, r.away].includes(r.label) ? r.label : r.home;
    return `<div class="prow">${badge(team(r))}<span class="t"><b>${esc(fullSel(r))}</b><small>${esc(isFut(r) ? r.home || 'Futures' : marketTitle(r.market_key)+' · '+vs(r))} · ${n} bet${n===1?'':'s'}</small>
      ${sh==null ? '' : `<span class="popbar blue"><i style="width:${sh}%"></i></span><small>${sh}% of bets on this market</small>`}</span>${oddBtn(r, null)}</div>`;
}

// ----- Discover: one page -----
// Your spot, the leaders, the race, last week's awards, big moments, line moves and the most-bet picks, from get_discover().
// Full lists (Leaders, Movers, Popular) open from here and lead back.
const etShort = t => new Date(t).toLocaleDateString(undefined, { month:'short', day:'numeric', timeZone:'America/New_York' });
async function dzLoad(){ const { data, error } = await sb.rpc('get_discover', { p_player: pid }); if (!error && data){ X.dz = data; X.dzAt = Date.now(); } }
const dzRow = n => X.dz?.rows.find(r=>r.name===n), dzInk = n => { const o = (X.dz?.rows || []).filter(r=>!r.me).findIndex(r=>r.name===n); return dzRow(n)?.me || o < 0 ? 'var(--p0)' : `var(--p${1 + o%6})`; };
const dzAv = (n, s = 36) => `<span class="dzav" aria-hidden="true" style="width:${s}px;height:${s}px;font-size:${Math.round(s*.42)}px;background:${dzInk(n)}">${esc(String(n).slice(0, 2).toUpperCase())}</span>`;
const dzWho = r => r.me ? 'You' : esc(r.name), dzCls = v => v > 0.05 ? 'sw-ok' : v < -0.05 ? 'sw-no' : '';
const dzMoney = v => v >= 1e6 ? '$' + (v/1e6).toLocaleString(undefined, { maximumFractionDigits:2 }) + 'M' : v >= 1e4 ? '$' + Math.round(v).toLocaleString() : money(v).replace('.00', '');
const dzHead = (t, k, more, sub = '') => `<div class="dzh"><h2 class="cond">${t}</h2>${sub ? `<small>${sub}</small>` : ''}${k ? `<button class="dmore" data-dview="${k}">${more} ›</button>` : ''}</div>`;
// how much of your own starting money it takes to pass someone
const dzGap = (a, b, me) => money(Math.max(0.01, Math.abs(a.now/a.start - b.now/b.start)*me.start));
function dzSpot(){
  const R = X.dz.rows, me = R.find(r=>r.me); if (!me) return `<div class="card dzme"><b>You’re not ranked yet</b><p class="muted small">${S.login ? 'Your first settled bet puts you on the board.' : 'Set a username in Profile and settle a bet to join the board.'}</p></div>`;
  const up = R.find(r=>r.pos===me.pos - 1), dn = R.find(r=>r.pos===me.pos + 1);
  const row = r => `<button class="dzl ${r.me ? 'me' : ''}" data-pcard="${esc(r.name)}"><i class="cond">${r.pos}</i>${dzAv(r.name, 34)}<b>${dzWho(r)}</b><span class="cond ${r.me ? '' : dzCls(r.ret)}">${pct1(r.ret)}</span></button>`;
  const gap = (t, on) => `<div class="dzg ${on ? 'on' : ''}"><i></i><span>${t}</span></div>`;
  return dzHead('Your spot', '', '', `${ord(me.pos)} of ${X.dz.total}`) + `<section class="dzs">${up ? row(up) + gap(`${dzGap(up, me, me)} more to pass ${esc(up.name)}`, 1) : gap('Nobody ahead of you', 1)}${row(me)}${dn ? gap(`${dzGap(me, dn, me)} ahead of ${esc(dn.name)}`) + row(dn) : ''}</section>`;
}
function dzSpark(r){
  if (!r.days?.length) return '';
  const v = [0, ...r.days.map(d=>d[1])], lo = Math.min(...v), hi = Math.max(...v), q = v.map((y, i)=>[3 + i*56/(v.length - 1), 21 - (y - lo)/((hi - lo) || 1)*18]), c = r.ret > 0.05 ? 'var(--good)' : r.ret < -0.05 ? 'var(--danger)' : 'var(--muted)';
  return `<svg width="56" height="24" viewBox="0 0 64 24" aria-hidden="true"><polyline points="${q.map(p=>p.map(z=>z.toFixed(1)).join()).join(' ')}" fill="none" stroke="${c}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${q.at(-1)[0].toFixed(1)}" cy="${q.at(-1)[1].toFixed(1)}" r="3" fill="${c}"/></svg>`;
}
const dzMove = r => r.up == null ? ['New this week', ''] : r.up > 0 ? [`Up ${r.up} place${r.up===1 ? '' : 's'}`, 'sw-ok'] : r.up < 0 ? [`Down ${-r.up} place${r.up===-1 ? '' : 's'}`, 'sw-no'] : ['Holding', ''];
function dzBoard(){
  const all = X.lbPeriod==='all', L = all ? X.dz.rows.filter(r=>r.pos<=10 || r.me) : X.lb ? lbRanked().filter(r=>r.pos<=10 || r.me) : null, belt = X.dz.belt;
  const row = r => { const d = all ? r : { ...r, ret:r.v }, mv = all ? dzMove(r) : [`${recT(lbT(r))} record`, ''];
    return `<button class="dzr ${r.me ? 'me' : ''}" ${dzRow(r.name) ? `data-pcard="${esc(r.name)}"` : `data-prof="${esc(r.name)}"`}><i class="cond">${r.pos}</i>${dzAv(r.name)}<span class="a"><b>${dzWho(r)}</b><small class="${mv[1]}">${mv[0]}</small></span>${all ? dzSpark(r) : ''}
      <span class="m">${all ? `<span><small>${dzMoney(r.start)} →</small> <b class="cond">${dzMoney(r.now)}</b></span>` : `<b class="cond">${signedMoney(Number(r.profit))}</b>`}<em class="${dzCls(d.ret)}">${pct1(d.ret)}</em></span></button>`; };
  return dzHead('Leaders', 'leaders', 'Top 100', all ? 'Starting money → now' : `Won or lost ${X.lbPeriod==='week' ? 'this week' : 'this month'}`) + xseg(LB_PER, X.lbPeriod, 'lbp')
    + (!L ? bones() : L.length ? `<div class="card dzb">${L.map(row).join('')}</div>` : `<div class="empty"><b>Nobody yet</b>No bets have settled ${lbSince().split(' (')[0]}.</div>`)
    + (all && belt ? `<button class="dzbelt" data-belt="1">${beltArt(56)}<span><b>${belt.me ? 'You hold' : esc(belt.name) + ' holds'} the belt</b><small>Day ${Math.max(1, Math.ceil((Date.now() - new Date(belt.since))/864e5))} · best all-time return</small></span><i aria-hidden="true">›</i></button>` : '');
}
// the race: each player's return at the end of each day (US Eastern); drag to go back
function dzRaceData(){
  const R = X.dz.rows.filter(r=>r.days?.length && (r.pos<=6 || r.me)); if (R.length < 2) return null;
  const day = t => Math.floor(Date.parse(t + 'T12:00:00Z')/864e5), today = day(etDate(Date.now())), first = Math.max(today - 59, Math.min(...R.map(r=>day(r.days[0][0])))); if (today - first < 2) return null;
  const n = today - first + 1, at = r => { const m = new Map(r.days.map(d=>[day(d[0]), d[1]])); let v = null; for (const [k, y] of m) if (k < first) v = y; return Array.from({ length:n }, (_, i)=>v = m.get(first + i) ?? v); };
  return { n, date:i=>new Date((first + i)*864e5 + 432e5).toLocaleDateString(undefined, { month:'short', day:'numeric', timeZone:'UTC' }), L:R.map(r=>({ r, v:at(r) })) };
}
const RW = 340, RH = 210, RR = 84, dzX = (i, n) => 6 + i*(RW - RR - 10)/(n - 1);
function dzRace(){
  const D = dzRaceData(); if (!D) return ''; const { n, L } = D, i = Math.min(n - 1, X.dzI ?? n - 1), V = L.flatMap(l=>l.v.filter(v=>v != null)).concat(0), lo = Math.min(...V), hi = Math.max(...V), y = v => 12 + (hi - v)/((hi - lo) || 1)*(RH - 24);
  const path = v => { let o = ''; v.forEach((q, k)=>{ if (q == null) return; o += o ? `H${dzX(k, n).toFixed(1)}V${y(q).toFixed(1)}` : `M${dzX(Math.max(0, k - 1), n).toFixed(1)} ${y(0).toFixed(1)}L${dzX(k, n).toFixed(1)} ${y(q).toFixed(1)}`; }); return o; };
  const lab = L.map(l=>({ l, t:y(l.v.at(-1)) + 4 })).sort((a, b)=>a.t - b.t); lab.forEach((a, k)=>{ if (k) a.t = Math.max(a.t, lab[k - 1].t + 14); }); const over = lab.at(-1).t - (RH - 3); if (over > 0) for (let k = lab.length - 1, m = RH - 3; k >= 0; k--, m -= 14) lab[k].t = Math.min(lab[k].t, m);
  return dzHead('The race', '', '', `<span id="rcLead">${dzLead(D, i)}</span>`) + `<div class="card dzc"><svg id="rcSvg" viewBox="0 0 ${RW} ${RH}" role="img" aria-label="Everyone’s return each day since ${D.date(0)}"><line x1="6" x2="${RW - RR - 4}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}" stroke="var(--muted)" stroke-dasharray="3 5" opacity=".6"/>
    ${[...L].sort((a, b)=>a.r.me - b.r.me).map(l=>`<path d="${path(l.v)}" fill="none" stroke="${dzInk(l.r.name)}" stroke-width="${l.r.me ? 3.6 : 2.2}" stroke-linejoin="round"/>`).join('')}<line id="rcLine" x1="${dzX(i, n)}" x2="${dzX(i, n)}" y1="6" y2="${RH - 6}" stroke="var(--text)" stroke-width="1.5"/>
    ${lab.map(a=>`<text x="${RW - RR + 2}" y="${a.t.toFixed(1)}" fill="${dzInk(a.l.r.name)}">${a.l.r.me ? 'You' : esc(a.l.r.name.length > 11 ? a.l.r.name.slice(0, 10) + '…' : a.l.r.name)}</text>`).join('')}</svg>
    <label class="dzday"><span>Drag through the days</span><b class="cond" id="rcDay">${D.date(i)}</b><input type="range" id="rcIn" min="0" max="${n - 1}" step="1" value="${i}" aria-valuetext="${D.date(i)}"></label><div id="rcTab">${dzStand(D, i)}</div></div>`;
}
const dzOn = (D, i) => D.L.filter(l=>l.v[i] != null).sort((a, b)=>b.v[i] - a.v[i]);
const dzLead = (D, i) => { const f = dzOn(D, i)[0]?.r, now = i===D.n - 1; return !f ? '' : `${dzWho(f)} ${now ? (f.me ? 'are' : 'is') : f.me ? 'were' : 'was'} in front${now ? '' : ' on ' + D.date(i)}`; };
const dzStand = (D, i) => i===D.n - 1 ? '' : dzOn(D, i).map((l, k)=>`<div class="rcr"><i class="cond">${k + 1}</i><s style="background:${dzInk(l.r.name)}"></s><b>${dzWho(l.r)}</b><span class="cond ${dzCls(l.v[i])}">${pct1(l.v[i])}</span></div>`).join('');
function dzScrub(i){ const D = dzRaceData(); if (!D) return; i = Math.max(0, Math.min(D.n - 1, i)); if (i!==(X.dzI ?? D.n - 1)) buzz('tick'); X.dzI = i===D.n - 1 ? null : i;
  const x = dzX(i, D.n), l = $('#rcLine'); l.setAttribute('x1', x); l.setAttribute('x2', x); $('#rcLead').innerHTML = dzLead(D, i); $('#rcDay').textContent = D.date(i); $('#rcTab').innerHTML = dzStand(D, i); const q = $('#rcIn'); q.value = i; q.setAttribute('aria-valuetext', D.date(i)); }
document.addEventListener('input', e=>{ if (e.target.id==='rcIn') dzScrub(Number(e.target.value)); });
{ let on = false; const go = e => { const s = $('#rcSvg'), D = s && dzRaceData(); if (!D) return; const r = s.getBoundingClientRect(); dzScrub(Math.round(((e.clientX - r.left)/r.width*RW - 6)/((RW - RR - 10)/(D.n - 1)))); };
  document.addEventListener('pointerdown', e=>{ if (e.target.closest?.('#rcSvg')){ on = true; S.dragging = true; go(e); } }); document.addEventListener('pointermove', e=>{ if (on) go(e); }); for (const k of ['pointerup', 'pointercancel']) document.addEventListener(k, ()=>{ if (on){ on = false; S.dragging = false; } }); }
// ---- last week's awards ----
const AWI = { win:'<path d="M7 4h10v6a5 5 0 0 1-10 0zM7 6H4c0 3 1 5 3.5 5M17 6h3c0 3-1 5-3.5 5M12 15v3M8 20h8"/>', long:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>', record:'<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>', bold:'<path d="M5 19l3-1 9-9c2-2 2-5 2-5s-3 0-5 2l-9 9zM9 9H5l-2 3 4 1M15 15v4l-3 2-1-4"/>', climb:'<path d="M4 17l6-6 4 4 6-8M15 7h5v5"/>' };
const dzSel = a => a.n > 1 ? (a.n===2 ? a.sel.teams.map(x=>nick(x)).join(' + ') + ' parlay' : `${a.n}-pick parlay`) : dzPick(a.sel);
const dzPick = x => { const td = /anytime_td/.test(x.market_key), t = fullSel({ market_key:x.market_key, label:x.sel_label, player:x.sel_player, point:x.sel_point }); return td && x.sel_player ? `${x.sel_player} touchdown` : t; };
function dzAwards(){
  const A = X.dz.awards; if (A.length < 2) return ''; const w = X.dz.week, f = { win:['Biggest win', a=>signedMoney(Number(a.amount))], long:['Longest shot', a=>fmtOdds(a.odds)], record:['Best record', recT], bold:['Boldest try', a=>fmtOdds(a.odds)], climb:['Biggest climb', a=>`${a.from - a.to} place${a.from - a.to===1 ? '' : 's'}`] };
  const sub = a => a.k==='record' ? `${a.w + a.l + (a.t || 0)} bets, ${a.w} winners` : a.k==='climb' ? `${ord(a.from)} to ${ord(a.to)}` : dzSel(a) + (a.k==='bold' ? '. Lost.' : ''), big = A.length % 2;
  return dzHead('Weekly awards', '', '', `${etShort(w.from)} to ${etShort(w.to)}`) + `<div class="dza">${A.map((a, i)=>`<button class="${big && !i ? 'big' : ''}" ${dzRow(a.name) ? `data-pcard="${esc(a.name)}"` : `data-prof="${esc(a.name)}"`}><span><svg viewBox="0 0 24 24" aria-hidden="true">${AWI[a.k]}</svg>${f[a.k][0]}</span><b class="cond">${f[a.k][1](a)}</b><em>${dzAv(a.name, 26)}${dzWho(a)}</em><small>${esc(sub(a))}</small></button>`).join('')}</div>`;
}
// ---- big moments: the best win, the biggest miss and one more, then a friend's pick that is still open ----
function dzMoments(){
  const M = X.dz.moments, by = (w, f) => M.filter(m=>m.won===w).sort(f)[0], a = by(true, (x, y)=>y.odds - x.odds), b = by(false, (x, y)=>y.odds - x.odds), c = M.filter(m=>m.won && m!==a).sort((x, y)=>new Date(y.at) - new Date(x.at))[0], L = [a, b, c].filter(Boolean);
  const op = X.dz.open && !X.dz.open.me ? X.dz.open : null; if (!L.length && !op) return '';
  const when = t => { const d = (Date.now() - new Date(t))/864e5; return d < 6.5 ? new Date(t).toLocaleDateString(undefined, { weekday:'long' }) : shortDate(t); };
  const card = m => { const st = m.stake != null, pay = st ? money(m.stake*m.odds).replace('.00', '') : '', what = m.n > 1 ? `${m.n}-pick parlay` : dzPick(m.sel);
    const act = m.me ? '' : !m.fr ? (S.login ? `<button data-pfadd="${esc(m.name)}">Add friend</button>` : '') : m.won ? `<button data-say="${esc(m.name)}">Say something</button>` : `<button data-oof="${m.kind}|${m.id}" ${m.oof ? 'disabled' : ''}>${m.oof ? 'OOF sent' : 'Send an OOF'}</button>`;
    return `<article class="dzm ${m.won ? 'w' : 'l'}"><div class="dzhd"><i aria-hidden="true">${esc(m.name.slice(0, 2).toUpperCase())}</i><b>${dzWho(m)}</b><span>${when(m.at)}</span></div><h3 class="cond">${esc(m.won ? (st ? `${what} hits. ${money(m.stake).replace('.00', '')} becomes ${pay}` : `${what} hits at ${fmtOdds(m.odds)}`) : `${what} goes down`)}</h3><p>${esc(m.won ? (m.n > 1 ? m.sel.teams.map(x=>nick(x)).join(', ') + (m.n > 3 ? ` +${m.n - 3}` : '') : `${nick(m.sel.away)} at ${nick(m.sel.home)}`) + (st ? ` · ${fmtOdds(m.odds)}` : '') : st ? `${money(m.stake)} would have paid ${pay}` : `It was ${fmtOdds(m.odds)}`)}</p>${act}</article>`; };
  if (op) index([op.pick]);
  return dzHead('Big moments', '', '', 'Last 7 days') + L.map(card).join('') + (op ? `<article class="card dzo"><div class="dzhd">${dzAv(op.name, 30)}<b>${esc(op.name)}</b><span class="sw-ok">Still open</span></div><h3 class="cond">${esc(fullSel(op.pick))}${isFut(op.pick) ? ' · ' + esc(op.pick.home) : ''}</h3>${oddBtn(op.pick, 'Add to slip')}</article>` : '');
}
// ---- line moves in one slim row; a tap opens the line's chart and what may have moved it ----
function dzLines(){
  const L = moverRows().filter(x=>mvParts(x.r).pt).slice(0, 8); if (!L.length) return ''; X.dzL = L.map(x=>x.r);
  return dzHead('Lines on the move', 'movers', 'See all') + `<div class="dzp" data-keepx="lines">${L.map(({ r }, i)=>{ const p = mvParts(r); return `<button data-lpill="${i}" aria-label="${esc(p.title)}, from ${esc(p.a)} to ${esc(p.b)}">${esc(r.market_key==='totals' ? p.game : p.title.replace(/ spread$/, ''))}<b class="cond">${esc(p.b)}</b></button>`; }).join('')}</div>`;
}
async function linePill(i){
  const r = X.dzL?.[i]; if (!r) return; const p = mvParts(r), me = X.lpOn = {};
  const draw = H => { let ch = H ? '' : bones('chart');
    if (H?.length){ const t0 = new Date(H[0].at).getTime(), t1 = Date.now(), v = H.map(h=>Number(h.point)), lo = Math.min(...v), hi = Math.max(...v), x = t => 4 + (new Date(t) - t0)/((t1 - t0) || 1)*322, y = q => 14 + (hi - q)/((hi - lo) || 1)*82; let d = `M4 ${y(v[0])}`; H.forEach((h, k)=>{ if (k) d += `H${x(h.at).toFixed(1)}V${y(v[k]).toFixed(1)}`; }); d += 'H326';
      ch = `<svg class="lpc" viewBox="0 0 332 110" role="img" aria-label="The line since ${ago(H[0].at)}"><path d="${d}" fill="none" stroke="var(--warn)" stroke-width="3" stroke-linejoin="round"/><circle cx="326" cy="${y(v.at(-1)).toFixed(1)}" r="4.5" fill="var(--warn)"/></svg><div class="lpt"><span>${ago(H[0].at)}</span><span>Now</span></div>`; }
    openDlg(`<h2 class="cond">${esc(p.title.toUpperCase())}</h2><p>${esc(p.game)}</p><div class="lpn"><s class="cond">${esc(p.a)}</s><i>→</i><b class="cond">${esc(p.b)}</b></div>${ch}<div class="gcap" style="margin-top:14px">WHY IT MAY HAVE MOVED</div>${whyPanel(r)}<button class="btn" data-lpgame="${r.match_id}" style="margin-top:14px">Go to the game</button><button class="btn ghost" id="dlgClose" style="margin-top:8px">Close</button>`); };
  draw(null); let H = [];
  await Promise.all([sb.from('line_history').select('point,at').eq('match_id', r.match_id).eq('market_key', r.market_key).eq('label', r.label).gt('at', new Date(Date.now() - 48*36e5).toISOString()).order('at').order('id').limit(1000).then(q=>{ H = (q.data || []).filter((h, k, a)=>!k || Number(h.point)!==Number(a[k - 1].point)); }), xLoadWhy(r)]);
  if (X.lpOn===me && $('#dlg2').classList.contains('open')) draw(H);
}
// ---- a player's card ----
function playerCard(name){
  const r = dzRow(name); if (!r) return openProfile(name); const me = X.dz.rows.find(x=>x.me), n = r.w + r.l, box = (k, v, c = '') => `<div><small>${k}</small><b class="${c}">${v}</b></div>`;
  const g = r.days?.length ? yLines([{ v:[100, ...r.days.map(d=>100 + Number(d[1]))], col:dzInk(name), w:3 }], 100, `${name}’s money over time, from the start to now`, 110) : '<p class="muted small">This player keeps their graph private.</p>';
  const fr = r.fr, line = !me || r.me ? '' : r.now/r.start > me.now/me.start ? `You trail by ${dzGap(r, me, me)}` : `You lead by ${dzGap(r, me, me)}`;
  openDlg(`<div class="pcard"><div class="dzhd">${dzAv(name, 56)}<span><h2 class="cond">${r.me ? 'YOU' : esc(name)}</h2><small>${ord(r.pos)} all time · ${recT(r)}</small></span><b class="cond ${dzCls(r.ret)}">${pct1(r.ret)}</b></div>
    <p class="pcm">${dzMoney(r.start)} → <b>${dzMoney(r.now)}</b></p>${g}<div class="pcs">${box('Best win', r.best > 0 ? '+' + money(r.best).replace('.00', '') : '—', r.best > 0 ? 'sw-ok' : '')}${r.avg != null ? box('Average bet', money(r.avg)) : box('Win rate', n ? Math.round(r.w/n*100) + '%' : '—')}${box('Longest hit', r.long ? fmtOdds(r.long) : '—')}</div>
    ${line ? `<p class="pcl">${line}</p>` : ''}${r.me || !S.login ? '' : fr ? `<button class="btn" data-chal="${esc(name)}">Challenge</button>` : `<button class="btn" data-pfadd="${esc(name)}">Add friend</button>`}<button class="btn ghost" data-prof="${esc(name)}" style="margin-top:8px">Full profile</button><button class="btn ghost" id="dlgClose" style="margin-top:8px">Close</button></div>`);
}
// ---- the title belt changing hands ----
const beltArt = (w, t = '') => `<svg width="${w}" height="${Math.round(w*.46)}" viewBox="0 0 300 138" aria-hidden="true" style="flex:none"><path d="M0 48C40 40 62 44 92 40V98C62 94 40 98 0 90ZM300 48C260 40 238 44 208 40V98C238 94 260 98 300 90Z" fill="#3A3F4A"/><g fill="#D9971A"><rect x="52" y="46" width="34" height="46" rx="8"/><rect x="214" y="46" width="34" height="46" rx="8"/><path d="M150 4l20 11 23-1 9 21 18 14-5 20 5 20-18 14-9 21-23-1-20 11-20-11-23 1-9-21-18-14 5-20-5-20 18-14 9-21 23 1z"/></g><g fill="#FFBF2E"><rect x="58" y="52" width="22" height="34" rx="5"/><rect x="220" y="52" width="22" height="34" rx="5"/><circle cx="150" cy="69" r="50"/></g><circle cx="150" cy="69" r="41" fill="none" stroke="#8A5C08" stroke-width="2.5"/>${t ? `<text x="150" y="82" text-anchor="middle" fill="#101114" style="font:800 38px var(--num)">${esc(t)}</text>` : '<path d="M150 46l7 14.500 16 2.300-11.500 11.200 2.700 15.900L150 82.400l-14.200 7.500 2.700-15.900L127 62.800l16-2.300z" fill="#101114"/>'}</svg>`;
function beltDlg(fresh){
  const b = X.dz?.belt; if (!b) return; store.set('betsim_belt', b.id); const days = Math.max(1, Math.ceil((Date.now() - new Date(b.since))/864e5));
  const act = b.me ? '' : !S.login ? '' : b.fr ? `<div class="two"><button class="btn ghost" data-say="${esc(b.name)}">Congratulate</button><button class="btn" data-chal="${esc(b.name)}">Challenge</button></div>` : `<button class="btn" data-pfadd="${esc(b.name)}">Add friend</button>`;
  openDlg(`<div class="bltd ${fresh && !reduced ? 'go' : ''}"><small>${fresh ? 'New champion' : `Champion · day ${days}`}</small><div>${beltArt(280, b.name.slice(0, 2).toUpperCase())}</div><h2 class="cond">${b.me ? (fresh ? 'You take the belt' : 'You hold the belt') : esc(b.name) + (fresh ? ' takes the belt' : ' holds the belt')}</h2>
    ${b.prev ? `<div class="bltv"><span>${dzAv(b.prev, 44)}<small>${b.prevMe ? 'You' : esc(b.prev)}</small></span><i class="cond" aria-hidden="true">→</i><span>${dzAv(b.name, 56)}<small>${b.me ? 'You' : esc(b.name)}</small></span></div>` : ''}<p>${pct1(Number(b.ret))} took it on ${etShort(b.since)}. Whoever has the best all-time return holds the belt.</p>${act}<button class="btn ghost" id="dlgClose" style="margin-top:8px">Close</button></div>`);
  if (fresh){ sfx('win'); buzz(b.me ? 'bigwin' : 'win'); }
}
// a new holder is announced once, on whatever screen is open, unless something else is; one from before you looked is not news
function beltCheck(){
  const b = X.dz?.belt; if (!b || !S.booted) return; const seen = store.get('betsim_belt');
  if (seen == null || Date.now() - new Date(b.since) > 7*864e5) return void store.set('betsim_belt', b.id);
  if (Number(seen)===Number(b.id) || document.hidden || document.querySelector('.dlg.open,dialog[open],#splash,#xIntro') || $('#slip').classList.contains('open') || RM.id != null) return; beltDlg(true);
}
function renderDisc(){
  if (!X.dz) return bones('rows') + bones('chart');
  const pop = X.pop?.length ? dzHead('Most bet', 'popular', 'See all') + `<div class="card">${X.pop.slice(0, 3).map(popRow).join('')}</div>` : '';
  return `<div class="dz">${dzSpot()}${dzBoard()}${dzRace()}${dzAwards()}${dzMoments()}${dzLines()}${pop}<p class="disclaimer">Counts settled bets from each player’s starting money, so everyone compares fairly. Bet sizes show only for players who share them. Play money.</p></div>`;
}
async function dzClick(d, t){
  if (d.pcard){ playerCard(d.pcard); return true; }
  if (d.lpill){ linePill(Number(d.lpill)); return true; }
  if (d.lpgame){ closeDlg(); location.hash = 'game-' + d.lpgame; return true; }
  if (d.belt){ beltDlg(false); return true; }
  if (d.say){ closeDlg(); S.ppage = null; S.game = null; S.tab = 'messages'; X.dmWith = d.say; X.dm = null; X.dmJ = null; fadeView(); render(); window.scrollTo(0, 0); await mLoadDm(); render(); $('#dmIn')?.focus({ preventScroll:true }); return true; }
  if (d.oof){ const [k, id] = d.oof.split('|'); t.disabled = true; if (await rpc('toggle_reaction', { p_player: pid, p_kind: k, p_id: Number(id), p_emoji: '😬' })){ const m = X.dz.moments.find(m=>m.kind===k && m.id===Number(id)); if (m) m.oof = true; buzz('tap'); toast('OOF sent'); } render(); return true; }
  return false;
}

// ----- Discover tab: loading, and the dot that says something changed -----
async function discLoad(){ if (S.dview==='top'){ if (X.lbScope!=='all' || X.lbMetric!=='profit'){ X.lbScope = 'all'; X.lbMetric = 'profit'; X.lb = null; } await Promise.all([dzLoad(), loadMovers(), xLoadLb(), xLoadPop()]); setTimeout(beltCheck, 600); return; }
  await (S.dview==='leaders' ? xLoadLb() : S.dview==='popular' ? xLoadPop() : loadMovers()); }
// what the dot watches: line moves on games you have an open bet on, and your place on this week's board
function discSig(){
  if (!S.movers || !S.dlb) return null;
  const mine = new Set(S.bets.filter(x=>x.status==='pending').flatMap(x=>(x.legs?.length ? x.legs : [x]).map(l=>l.match_id)));
  const mv = S.movers.filter(r=>mine.has(r.match_id)).map(r=>[r.match_id, r.market_key, r.label, r.to_point, r.to_price].join('|')).sort();
  return JSON.stringify([mv, lbRank(S.dlb, 'profit', false).findIndex(r=>r.me)]);
}
function discDot(){ const sig = discSig(), seen = store.get('betsim_disc'); if (sig && seen==null) store.set('betsim_disc', sig); $('#discDot')?.classList.toggle('show', !!sig && seen!=null && sig!==seen && S.tab!=='discover'); }
function discSeen(){ const sig = discSig(); if (sig) store.set('betsim_disc', sig); $('#discDot')?.classList.remove('show'); }
async function discCheck(){
  if (S.discAt && Date.now()-S.discAt < 300000) return discDot(); S.discAt = Date.now();
  const [m, l] = await Promise.all([sb.rpc('get_movers'), S.login ? sb.rpc('get_leaderboard', { p_player: pid, p_period: 'week', p_league: null, p_friends: false }) : { data: [] }]);
  if (S.login) dzLoad().then(beltCheck, ()=>{});
  if (m.error || l.error) return; S.movers = m.data || []; S.dlb = l.data || [];
  S.tab==='discover' ? discSeen() : discDot();
}

// ----- 2. friends, 4. duels -----
async function xLoadFriends(){ if (!S.login) return; [X.fr, X.duels] = await Promise.all([rpc('get_friends', { p_player: pid }), rpc('get_duels', { p_player: pid })]); }
const duelPct = (v, d) => pct1(Number(v)/(Number(d.budget) || 100)*100);
function duelLine(d){
  const st = d.status==='pending' ? (d.incoming ? 'Challenged you' : 'Waiting for them') : d.status==='done' ? (d.won==='me' ? 'You won' : d.won==='tie' ? 'Tie' : 'They won')
    : d.kind==='pickem' ? `${d.me.score}–${d.them.score}` : `${duelPct(d.me.score, d)} vs ${duelPct(d.them.score, d)}`;
  return `<div class="lrow">${fav(d.them.name)}<span class="t"><b>${esc(KIND[d.kind])} vs ${esc(d.them.name)}</b><small>${esc(duelSport(d))} · ${esc(st)}</small></span>${
    d.status==='pending' && d.incoming ? `<button class="mini on" data-dacc="${d.id}">Accept</button><button class="mini" data-ddec="${d.id}" aria-label="Decline">✕</button>`
    : `<button class="mini" data-duel="${d.id}">Open</button>`}</div>`;
}
function renderFriends(){
  const back = '<button class="back" data-ppage="">‹ Profile</button>';
  if (!S.login) return back + needLogin();
  if (!X.fr) return back + bones();
  const f = X.fr, duels = X.duels || [];
  return back + `<div class="xadd"><input class="xin" id="frName" maxlength="20" placeholder="Find a username" autocapitalize="none" autocomplete="off" aria-label="Friend’s username"><button class="mini on" id="frAdd">Add</button></div>
    ${f.incoming.length ? `<div class="card"><div class="lmh"><span>Requests</span><span class="muted small">${f.incoming.length}</span></div>${f.incoming.map(n=>
      `<div class="lrow">${fav(n)}<span class="t"><b>${esc(n)}</b><small>wants to be friends</small></span><button class="mini on" data-fracc="${esc(n)}">Accept</button><button class="mini" data-frdel="${esc(n)}" aria-label="Decline">✕</button></div>`).join('')}</div>` : ''}
    ${duels.length ? `<div class="card"><div class="lmh"><span>Duels</span><span class="muted small">${duels.filter(d=>d.status==='active').length} live</span></div>${duels.map(duelLine).join('')}</div>` : ''}
    <div class="card"><div class="lmh"><span>Friends</span><span class="muted small">${f.friends.length}</span></div>${f.friends.length ? f.friends.map(r=>
      `<div class="lrow">${fav(r.name)}<span class="t"><button class="plink" data-prof="${esc(r.name)}">${esc(r.name)}</button><small>${r.open} open bet${r.open===1?'':'s'} · ${recT(r)} this week · <span class="${r.ret>0?'pos':r.ret<0?'neg':''}">${pct1(Number(r.ret ?? 0))}</span></small></span>
        <button class="mini on" data-chal="${esc(r.name)}">Challenge</button><button class="mini" data-frrm="${esc(r.name)}" aria-label="Remove ${esc(r.name)}">✕</button></div>`).join('')
      : '<p class="muted small" style="margin:6px 0 0">No friends yet. Add someone by their username.</p>'}
      ${f.outgoing.map(n=>`<div class="lrow">${fav(n)}<span class="t"><b>${esc(n)}</b><small>Request sent</small></span></div>`).join('')}</div>
    <p class="disclaimer">Friends can see your bets, record and return. Your username is @${esc(S.login)}.</p>`;
}
function openChallenge(name){
  X.chal = { name, kind: X.chal?.kind || 'day', sport: X.chal?.sport || 'all' };
  const C = X.chal, sports = ['all', ...Object.keys(SPORTS).filter(id=>id!=='cricket' && id!=='soccer' && id!=='ufc' && id!=='tennis' && id!=='golf' && S.matches.some(m=>sportId(m)===id && m.status==='open' && !started(m)))];
  if (!sports.includes(C.sport)) C.sport = 'all';
  const g = k => chalGames(k, C.sport), cnt = k => { const n = g(k).length; return n ? ` · ${n} game${n===1?'':'s'}` : ''; };
  const dayG = g('day'), dayWhen = dayG.length ? (etDay(dayG[0].commence_time)===etDay(Date.now()) ? 'today’s games' : 'games on '+dayKey(dayG[0].commence_time)) : 'one day’s games';
  const opt = (k, txt) => { const none = !g(k).length;
    return `<button class="opt ${C.kind===k?'on':''}" data-ckind="${k}" ${none?'disabled style="opacity:.5"':''}><span><b>${KIND[k]}</b><small>${none ? 'No games for this yet' : txt + cnt(k)}</small></span><i></i></button>`; };
  openDlg(`<h2 class="cond">CHALLENGE ${esc(name.toUpperCase())}</h2>
    <div class="cchips" role="group" aria-label="Sport" style="margin:4px 0 6px">${sports.map(id=>`<button class="${C.sport===id?'on':''}" data-csport="${id}">${id==='all' ? 'All sports' : esc(SPORTS[id].label)}</button>`).join('')}</div>
    ${opt('day', `You each get $100 of duel money for ${dayWhen}`)}${opt('sunday','$100 each for Sunday’s games')}${opt('week','Every game until Tuesday, $250 each')}${opt('pickem','Pick each game against the spread. No stakes.')}
    <button class="btn" id="chalSend" style="margin-top:12px" ${g(C.kind).length ? '' : 'disabled'}>Send challenge</button><button class="btn ghost" id="dlg2Close" style="margin-top:8px">Cancel</button>
    <p class="muted small" style="margin:10px 0 0;text-align:center">Duel money is separate from your bankroll. Spread, total and moneyline bets only, at the real odds.</p>`);
}
async function xLoadDuel(id){ X.duel = await rpc('get_duel', { p_player: pid, p_duel: id }) ?? null; }
const pickTxt = b => fullSel({ market_key:b.market_key, label:b.market_key==='h2h'||b.market_key==='spreads' ? nick(b.sel_label) : b.sel_label, point:b.sel_point });
function xDuelLive(d){
  if (d.status!=='active') return '';
  const pk = d.kind==='pickem', items = pk
    ? d.picks.filter(p=>p.status==='pending').map(p=>{ const g = d.games.find(x=>x.id===p.match_id); return g && { mine:p.mine, l:{ market_key:'spreads', sel_label:p.team, sel_point:p.point, home:g.home, away:g.away, commence_time:g.commence_time }, stake:0, odds:0 }; }).filter(Boolean)
    : d.bets.filter(b=>b.status==='pending').map(b=>{ const g = d.games.find(x=>x.id===b.match_id); return g && { mine:b.mine, l:{ ...b, home:g.home, away:g.away, commence_time:g.commence_time }, stake:Number(b.stake), odds:Number(b.odds) }; }).filter(Boolean);
  const rows = items.map(it=>({ ...it, s: legLive(it.l) })).filter(r=>r.s.k==='live' || r.s.k==='won' || r.s.k==='lost');
  if (!rows.length) return '';
  const delta = mine => rows.filter(r=>r.mine===mine).reduce((a, r)=>{ const good = r.s.k==='won' || (r.s.k==='live' && r.s.good), flat = r.s.k==='live' && r.s.tie; return a + (pk ? (good ? 1 : 0) : good ? r.stake*(r.odds-1) : flat ? 0 : -r.stake); }, 0);
  const pm = Number(d.me.score) + delta(true), pt = Number(d.them.score) + delta(false), sc = v => pk ? String(v) : duelPct(v, d);
  const list = mine => rows.filter(r=>r.mine===mine).map(r=>`<div class="swleg"><span class="d sw-${swCls(r.s)}"></span><span class="t"><b>${esc(pk ? `${nick(r.l.sel_label)} ${signed(Number(r.l.sel_point))}` : pickTxt(r.l))}</b><small>${esc(r.s.score || '')}${r.s.clock ? ' · '+esc(r.s.clock) : ''}</small></span><em class="sw-${swCls(r.s)}">${esc(r.s.text)}</em></div>`).join('');
  const block = (t, mine) => list(mine) ? `<div class="card"><div class="lmh"><span>${t}</span><span class="live small">● LIVE</span></div>${list(mine)}</div>` : '';
  return `<div class="card duel"><div class="lmh"><span class="muted small">IF LIVE GAMES ENDED NOW</span><span class="live small">● LIVE</span></div>
    <div class="vs"><div><small>${esc(d.me.name)}</small><b class="cond ${pk||pm>0?'pos':pm<0?'neg':''}">${sc(pm)}</b></div><span class="cond">VS</span><div><small>${esc(d.them.name)}</small><b class="cond ${pk||pt>0?'pos':pt<0?'neg':''}">${sc(pt)}</b></div></div>
    <div class="muted small" style="text-align:center">${pk ? 'Correct picks if every live game ended now' : 'Return on duel money if every live game ended now'}. Decided when the last game is final.</div></div>${block('Your live picks', true)}${block(`${esc(d.them.name)}’s live picks`, false)}`;
}
// BetSim model: how often each side wins the duel, playing every open game out (draw g of each game's simulation
// is one possible night; games are independent). Only when every open duel bet or pick is on a game the model covers.
async function duelProj(d){
  const pk = d.kind==='pickem', open = pk ? d.picks.filter(p=>p.status==='pending').map(p=>({ mine:p.mine, match_id:p.match_id, market_key:'spreads', sel_label:p.team, sel_point:p.point, w:1, l:0 }))
    : d.bets.filter(b=>b.status==='pending').map(b=>({ ...b, w:Number(b.stake)*(Number(b.odds)-1), l:-Number(b.stake) }));
  if (!open.length) return null;
  const items = [];
  for (const b of open){ const g = d.games.find(x=>x.id===b.match_id); if (!g || !simOn(sportOfKey(g.sport_key))) return null;
    const l = { ...b, home:g.home, away:g.away }, sg = await simGame(l); if (!sg) return null;
    const leg = simLegOf(sg.P, l, null, sg.ix), h = leg && sg.M.legHits(sg.res, leg); if (!h) return null;
    items.push({ mine:b.mine, h, w:b.w, l:b.l }); }
  const n = Math.min(...items.map(i=>i.h.length)); let me = 0, them = 0, tie = 0;
  for (let k=0; k<n; k++){ let a = Number(d.me.score), b = Number(d.them.score);
    for (const i of items){ const v = i.h[k]===1 ? i.w : i.h[k]===0 ? (pk ? 0 : i.l) : 0; if (i.mine) a += v; else b += v; }
    if (Math.abs(a-b) < 1e-9) tie++; else if (a > b) me++; else them++; }
  return { me: me/n, them: them/n, tie: tie/n, n };
}
function duelProjCard(d){
  if (d.status!=='active') return '';
  const c = X.dproj?.[d.id];
  if (!c || Date.now()-c.at > 60e3){ X.dproj ??= {}; X.dproj[d.id] = { ...(c || {}), at: Date.now() };
    duelProj(d).then(v=>{ X.dproj[d.id] = { v, at: Date.now() }; if (S.ppage==='duel' && X.duel?.id===d.id && v) render(); }).catch(()=>{}); }
  const v = c?.v; if (!v) return '';
  return `<div class="card simduel"><div class="lmh"><span>BetSim model</span><span class="muted small">${v.n.toLocaleString()} simulated finishes</span></div>
    <div class="pjr"><span>You win the duel</span><b>${simPct(v.me)}</b></div><div class="pjr"><span>${esc(d.them.name)} wins</span><b>${simPct(v.them)}</b></div>${v.tie >= .005 ? `<div class="pjr"><span>Tie</span><b>${simPct(v.tie)}</b></div>` : ''}
    <p class="muted small" style="margin:6px 0 0">An estimate from the NBA game model, playing the open games out from the live score. Not a price.</p></div>`;
}
function renderDuel(){
  const back = '<button class="back" data-ppage="friends">‹ Friends</button>', d = X.duel;
  if (!d) return back + bones('cards');
  const pk = d.kind==='pickem', sc = x => pk ? String(x.score) : duelPct(x.score, d);
  const state = d.status==='pending' ? 'Not accepted yet' : d.status==='done' ? (d.won==='me' ? 'You won' : d.won==='tie' ? 'Ended in a tie' : `${d.them.name} won`) : `${d.games_left} game${d.games_left===1?'':'s'} left`;
  let html = back + `<div class="card duel"><div class="lmh"><span class="muted small">${esc(KIND[d.kind]+' · '+duelSport(d)).toUpperCase()}</span><span class="small ${d.status==='active'?'livec':'muted'}">${esc(state)}</span></div>
    <div class="vs"><div>${fav(d.me.name,true)}<small>${esc(d.me.name)}</small><b class="cond ${pk||d.me.score>0?'pos':d.me.score<0?'neg':''}">${sc(d.me)}</b></div><span class="cond">VS</span>
      <div>${fav(d.them.name)}<small>${esc(d.them.name)}</small><b class="cond ${pk||d.them.score>0?'pos':d.them.score<0?'neg':''}">${sc(d.them)}</b></div></div>
    ${!pk && d.status==='active' ? `<div class="muted small" style="text-align:center">You have ${money(d.me.left)} of duel money left · they have ${money(d.them.left)}</div>` : ''}</div>`;
  if (d.status==='pending') return html + (d.incoming ? `<button class="btn" data-dacc="${d.id}">Accept challenge</button><button class="btn ghost" data-ddec="${d.id}" style="margin-top:8px">Decline</button>`
    : `<div class="empty">Waiting for ${esc(d.them.name)} to accept.</div><button class="btn ghost" data-ddec="${d.id}">Cancel challenge</button>`);
  html += xDuelLive(d) + duelProjCard(d);
  // several sports: chips to show one at a time, and each game says its sport
  const gsp = [...new Set(d.games.map(g=>sportOfKey(g.sport_key)))], multi = gsp.length > 1;
  if (!gsp.includes(X.dsp)) X.dsp = 'all';
  const shown = d.games.filter(g=>X.dsp==='all' || sportOfKey(g.sport_key)===X.dsp), spTag = g => multi ? esc(SPORTS[sportOfKey(g.sport_key)].label)+' · ' : '';
  const dchips = multi ? `<div class="cchips" role="group" aria-label="Sport" style="margin:10px 0">${['all', ...gsp].map(id=>`<button class="${X.dsp===id?'on':''}" data-dsp="${id}">${id==='all' ? 'All' : esc(SPORTS[id].label)} <span class="muted">${(id==='all' ? d.games : d.games.filter(g=>sportOfKey(g.sport_key)===id)).length}</span></button>`).join('')}</div>` : '';
  const stat = s => s==='won' ? '<i class="ok">✓</i>' : s==='lost' ? '<i class="no">✕</i>' : s==='void' ? '<i>push</i>' : '';
  if (pk){
    html += `<div class="card"><div class="lmh"><span>Against the spread</span><span class="muted small">${d.hidden ? d.hidden+' of their picks hidden until kickoff' : 'real lines'}</span></div>${dchips}${shown.map(g=>{
      const mine = d.picks.find(p=>p.mine && p.match_id===g.id), theirs = d.picks.find(p=>!p.mine && p.match_id===g.id), open = g.outs.length>0;
      const sp = t => g.outs.find(o=>o.market_key==='spreads' && o.label===t);
      const btn = t => { const o=sp(t), on = mine?.team===t; return open && o ? `<button class="mini ${on?'on':''}" data-dpick="${g.id}|${esc(t)}">${tAbbr(t)} ${signed(Number(on?mine.point:o.point))}</button>`
        : on ? `<span class="mini on">${tAbbr(t)} ${signed(Number(mine.point))} ${stat(mine.status)}</span>` : ''; };
      return `<div class="lrow"><span class="t"><b>${esc(nick(g.away))} @ ${esc(nick(g.home))}</b><small>${spTag(g)}${open ? esc(dayKey(g.commence_time))+' · '+esc(timeStr(g.commence_time)) : g.home_score!=null ? `Final ${g.away_score}–${g.home_score}` : 'Started'}${
        theirs ? ` · them: ${tAbbr(theirs.team)} ${signed(Number(theirs.point))} ${theirs.status==='won'?'✓':theirs.status==='lost'?'✕':''}` : ''}</small></span>${btn(g.away)}${btn(g.home)}</div>`; }).join('')}</div>
      <p class="disclaimer">You can change a pick until that game kicks off. Most correct picks wins; a push counts for nobody.</p>`;
    return html;
  }
  const col = mine => d.bets.filter(b=>b.mine===mine).map(b=>`<div><b>${esc(pickTxt(b))}</b><small>${money(b.stake).replace('.00','')} at ${fmtOdds(b.odds)} · ${b.status==='pending'?'open':b.status==='won'?'won '+sm(b.payout-b.stake):b.status==='void'?'refunded':'lost'}</small></div>`).join('') || '<small class="muted">No bets yet</small>';
  html += `<div class="card"><div class="lmh"><span>Bets</span><span class="muted small">${d.hidden ? d.hidden+' of theirs hidden until kickoff' : 'side by side'}</span></div><div class="cols"><div>${col(true)}</div><div>${col(false)}</div></div></div>`;
  const open = shown.filter(g=>g.outs.length);
  if (d.status==='active' && d.games.some(g=>g.outs.length)) html += `<div class="slot cond"><span>PLACE DUEL BETS</span><span>${money(d.me.left)} LEFT</span></div>` + dchips + open.map(g=>{
    const o = (k, l) => g.outs.find(x=>x.market_key===k && x.label===l), b = (x, top) => x ? `<button class="hb" data-dbet="${x.id}"><b>${esc(top)}</b><small>${fmtOdds(x.price)}</small></button>` : '<span class="hb na"></span>';
    const line = (t, ou) => { const s=o('spreads',t), tt=o('totals',ou), h=o('h2h',t);
      return `<div class="drow">${badge(t)}<span class="cond">${esc(nick(t))}</span>${b(s, s?signed(Number(s.point)):'')}${b(tt, tt?ou[0]+' '+num(tt.point):'')}${b(h, 'Win')}</div>`; };
    return `<div class="card dgame"><div class="muted small">${spTag(g)}${esc(dayKey(g.commence_time))} · ${esc(timeStr(g.commence_time))}</div>${line(g.away,'Over')}${line(g.home,'Under')}</div>`; }).join('');
  return html + '<p class="disclaimer">Duel bets use duel money, not your bankroll, and settle from the final score. Both players get the same duel money; the higher return wins.</p>';
}
function openDuelBet(id){
  const o = X.duel?.games.flatMap(g=>g.outs.map(x=>({ ...x, g }))).find(x=>x.id===id); if (!o) return;
  X.dbet = o; const left = Number(X.duel.me.left);
  openDlg(`<h2 class="cond">DUEL BET</h2><div class="lrow" style="border:0"><span class="t"><b>${esc(pickTxt({ market_key:o.market_key, sel_label:o.label, sel_point:o.point }))}</b><small>${esc(marketTitle(o.market_key, sportOfKey(o.g.sport_key)))} · ${esc(nick(o.g.away))} @ ${esc(nick(o.g.home))}</small></span>${pm(0, fmtOdds(o.price))}</div>
    <input class="xin" id="dStake" type="number" inputmode="decimal" min="1" value="${Math.min(10, Math.floor(left))}" aria-label="Stake">
    <div class="quick">${[10,25,50].filter(v=>v<=left).map(v=>`<button data-dq="${v}">$${v}</button>`).join('')}<button data-dq="${Math.floor(left)}">All</button></div>
    <button class="btn" id="dbetGo">Place duel bet</button><button class="btn ghost" id="dlg2Close" style="margin-top:8px">Cancel</button>
    <p class="muted small" style="margin:10px 0 0;text-align:center">${money(left)} of duel money left</p>`);
}

// ----- 2. leagues -----
async function xLoadLeagues(){ if (S.login) X.leagues = await rpc('get_leagues', { p_player: pid }) ?? []; }
async function xLoadLeague(id){ X.league = null; X.lgTab = 'standings'; X.chat = null; X.chatJ = null; const [meta, rows] = await Promise.all([rpc('get_league', { p_player: pid, p_league: id }), rpc('get_leaderboard', { p_player: pid, p_period: 'week', p_league: id })]); X.league = meta ? { ...meta, rows: rows || [] } : null; }
function renderLeagues(){
  const back = '<button class="back" data-ppage="">‹ Profile</button>';
  if (!S.login) return back + needLogin();
  if (!X.leagues) return back + bones('cards');
  return back + (X.leagues.length ? `<div class="list">${X.leagues.map(l=>`<button class="srow" data-league="${l.id}"><span>${esc(l.name)}</span><small>${l.members} member${l.members===1?'':'s'}</small><i aria-hidden="true">›</i></button>`).join('')}</div>` : '')
    + `<div class="card">${xseg([['join','Join'],['create','Create']], X.lgMode, 'lgmode')}
      ${X.lgMode==='join' ? `<div class="muted small" style="margin-top:12px">League code from a friend</div><input class="xin code" id="lgCode" maxlength="6" placeholder="ABC123" autocapitalize="characters" autocomplete="off" aria-label="League code"><button class="btn" id="lgJoin">Join league</button>`
        : `<div class="muted small" style="margin-top:12px">League name</div><input class="xin" id="lgNameIn" maxlength="24" placeholder="Sunday Crew" aria-label="League name"><button class="btn" id="lgCreate">Create league</button>`}</div>
    <p class="disclaimer">A league is a private leaderboard. Members see your username, record and return — never your PIN.</p>`;
}
// BetSim model: what your open bets the model covers (SIM_SP) are worth on average, for the league table (other members' open bets stay private)
function leagueProjCard(){
  const c = X.lproj;
  if (!c || Date.now()-c.at > 60e3){ X.lproj = { ...(c || {}), at: Date.now() };
    (async()=>{ const open = S.bets.filter(x=>x.status==='pending' && !isFut(x) && !isLive(x)); let ev = 0, n = 0, stake = 0;
      for (const x of open){ let p = null; try { p = await simChance(x); } catch {} if (p==null) continue; n++; stake += Number(x.stake); ev += p*Number(x.stake)*Number(x.odds) - Number(x.stake); }
      X.lproj = { v: n ? { ev, n, stake } : null, at: Date.now() }; if (S.ppage==='league' && n) render(); })();
  }
  const v = c?.v; if (!v) return '';
  return `<div class="card"><div class="lmh"><span>BetSim model</span><span class="muted small">your ${v.n} open bet${v.n===1?'':'s'} it covers</span></div>
    <div class="pjr"><span>Expected result on ${money(v.stake).replace('.00','')} staked</span><b class="${v.ev>=0?'sw-ok':'sw-no'}">${signedMoney(v.ev)}</b></div>
    <p class="muted small" style="margin:6px 0 0">The average over the model’s simulated games, added to this week’s standing. An estimate, not a promise.</p></div>`;
}
function renderLeague(){
  const back = '<button class="back" data-ppage="leagues">‹ Leagues</button>', l = X.league;
  if (!l) return back + bones();
  const wk = t => new Date(t).toLocaleDateString(undefined,{month:'short',day:'numeric'});
  return back + `<div class="card"><div class="lrow" style="border:0"><span class="t"><b class="cond" style="font-size:24px;text-transform:uppercase">${esc(l.name)}</b><small>${l.members} member${l.members===1?'':'s'} · code ${esc(l.code)}</small></span><button class="mini on" id="lgInvite">Invite</button></div></div>
    ${xseg([['standings','Standings'],['chat','Chat']], X.lgTab, 'lgtab')}
    ${X.lgTab==='chat' ? renderChat() : `<div class="card"><div class="lmh"><span>Standings</span><span class="muted small">this week · return</span></div>${lbList(l.rows, 'profit', true)}</div>${leagueProjCard()}
    ${l.past.length ? `<div class="card"><div class="lmh"><span>Past weeks</span></div>${l.past.map(p=>`<div class="lrow"><span class="t"><b>Week of ${esc(wk(p.week_start))}</b><small>Won by ${p.me?'you':esc(p.winner)}</small></span>${pm(Number(p.ret), pct1(Number(p.ret)))}</div>`).join('')}</div>` : ''}
    <button class="btn ghost" id="lgLeave" style="color:var(--danger)">Leave league</button>`}`;
}

// ----- 3. friends' bets + copy -----
async function xLoadFeed(){ if (!S.login) return; if (!X.fr) await xLoadFriends(); X.feed = await rpc('get_friend_feed', { p_player: pid }) ?? []; await xLoadBox(); }
function renderFeed(){
  if (!S.login) return needLogin();
  if (!X.feed) return bones('cards');
  if (!X.fr?.friends.length) return '<div class="empty"><b>No friends yet</b>Add friends to see what they’re betting and copy their picks.<br><button class="btn ghost" data-xgo="friends">Add friends ›</button></div>';
  if (!X.feed.length) return '<div class="empty"><b>Quiet week</b>Your friends haven’t placed a bet in the last 7 days.</div>';
  const lsum = X.feed.map(x=>x.status==='pending' ? liveSum(x.legs || [], x.kind==='parlay') : null), nLive = new Set(X.feed.filter((x,i)=>lsum[i]).map(x=>x.name)).size;
  return (nLive ? `<div class="swhead"><b>${nLive} friend${nLive===1?' has':'s have'} bets in play</b><small>live now</small></div>` : '') + xSides() + X.feed.map((x,i)=>{
    const legs = x.legs || [], sel = l => fullSel({ market_key:l.market_key, label:l.sel_label, player:l.sel_player, point:l.sel_point });
    const live = x.status==='pending' && legs.every(l=>new Date(l.commence_time) > new Date());
    const title = x.kind==='parlay' ? `${legs.length}-Pick Parlay` : sel(legs[0]), sub = x.kind==='parlay' ? legs.map(sel).join(' · ') : `${marketTitle(legs[0].market_key)} · ${vs(legs[0])}`;
    return `<div class="card feed"><div class="fh">${fav(x.name)}<b>${esc(x.name)}</b><small>${ago(x.at)}</small></div>
      <div class="fb"><span class="t"><b>${esc(title)} <i>${fmtOdds(x.odds)}</i></b><small>${esc(sub)} · ${money(x.stake).replace('.00','')}</small></span>${
        live ? `<button class="mini on" data-copy="${i}">Copy bet</button>` : lsum[i] ? '' : `<span class="xpill ${esc(x.status)}">${x.status==='pending'?'Game started':x.status==='won'?'Won':x.status==='lost'?'Lost':x.status==='cashed'?'Cashed out':'Refunded'}</span>`}</div>${
        lsum[i] ? `<div class="clv livel" style="padding:8px 0 0"><small>${lsum[i].small}</small>${lsum[i].pill}</div>` : ''}${x.id!=null ? rxRow(x, i) : ''}</div>`; }).join('')
    + '<p class="disclaimer">Copying uses today’s real odds, which may differ from what your friend got.</p>';
}
// 6B: for each live game, which friends (and you) are on which side
function xSides(){
  const games = new Map(), add = (who, me, l) => {
    if (!FULL.has(l.market_key) || l.sel_player || !started(l)) return; const g = S.live?.[l.away+'|'+l.home]; if (!g || g.state!=='in') return;
    const gk = l.away+'|'+l.home, sk = `${l.market_key}|${l.sel_label}|${l.sel_point ?? ''}`;
    if (!games.has(gk)) games.set(gk, { l, g, sides:new Map() });
    const S2 = games.get(gk).sides; if (!S2.has(sk)) S2.set(sk, { l, who:new Map() }); S2.get(sk).who.set(who, me); };
  for (const x of X.feed || []) if (x.status==='pending') for (const l of x.legs || []) add(x.name, false, l);
  const friendGames = new Set(games.keys());
  for (const x of S.bets || []) if (x.status==='pending') for (const l of (x.legs || [x])) if (friendGames.has(l.away+'|'+l.home)) add('You', true, l);
  const ord = { h2h:0, spreads:1, totals:2 };
  return [...games.values()].map(({ l, g, sides })=>`<div class="card"><div class="sgh">${badge(l.away)}<b class="cond">${g.as}</b><em class="live">● ${esc(g.detail || 'Live')}</em><b class="cond">${g.hs}</b>${badge(l.home)}</div>
    <div class="muted small" style="font-weight:700;letter-spacing:.5px;margin-top:10px">WHO IS ON WHAT</div><div class="sides">${[...sides.values()].sort((a,b)=>ord[a.l.market_key]-ord[b.l.market_key] || String(a.l.sel_point).localeCompare(String(b.l.sel_point))).map(sd=>{
      const st = legLive(sd.l); return `<div class="side"><b class="sw-${swCls(st)}">${esc(fullSel({ market_key:sd.l.market_key, label:sd.l.sel_label, point:sd.l.sel_point }))}</b><small class="muted">${esc(st.text)}</small><span>${[...sd.who].map(([n, me])=>fav(n, me)).join('')}</span></div>`; }).join('')}</div></div>`).join('');
}
async function xCopy(i){
  const x = X.feed?.[i]; if (!x) return;
  const ids = x.legs.map(l=>l.outcome_id), { data, error } = await sb.from('outcomes').select('*').in('id', ids).eq('active', true);
  if (error) return toast(error.message);
  if (!data.length) return toast('Those picks are no longer available');
  if (data.length < ids.length) toast('Some picks are no longer available');
  index(data); S.slip = data; S.slipMode = 'parlay';
  X.copied = { name: x.name, was: Object.fromEntries(x.legs.map(l=>[l.outcome_id, l.odds])) }; X.tags = new Set(['Tailing']);
  $('#slip').classList.add('open'); syncSlip(); sfx('add', data.length);
}

// ----- 15. notes and tags -----
const allTags = () => [...new Set([...DEF_TAGS, ...JSON.parse(store.get('betsim_tags') || '[]')])];
function newTag(){ const t = (prompt('New tag (up to 20 letters)') || '').trim().slice(0,20); if (!t) return null; store.set('betsim_tags', JSON.stringify([...new Set([...JSON.parse(store.get('betsim_tags') || '[]'), t])].slice(-12))); return t; }
const tagBtns = (sel, attr) => [...new Set([...allTags(), ...sel])].map(t=>`<button class="tagc ${sel.has(t)?'on':''}" data-${attr}="${esc(t)}">${esc(t)}</button>`).join('') + `<button class="tagc" data-${attr}="+">+ New</button>`;
function toggleTag(set, t){ if (t==='+'){ t = newTag(); if (!t) return; set.delete(t); } if (set.has(t)) set.delete(t); else if (set.size>=4) toast('Up to 4 tags per bet'); else set.add(t); }
function xSlipExtras(){
  if (!S.slip.length){ X.copied = null; X.tags.clear(); $('#slipNoteIn').value = ''; }
  const c = X.copied, moved = c ? S.slip.filter(o=>c.was[o.id] && Number(c.was[o.id]).toFixed(3)!==Number(o.price).toFixed(3)) : [];
  $('#slipCopied').innerHTML = !c ? '' : `<span>Copied from <b>${esc(c.name)}</b></span>` + (moved.length ? `<span class="warn">The price moved since ${esc(c.name)} bet${moved.length===1 ? ` (was ${fmtOdds(c.was[moved[0].id])})` : ''}. You get today’s odds.</span>` : '');
  $('#slipTags').innerHTML = S.slip.length ? tagBtns(X.tags, 'tag') : '';
}
const xTakeNote = () => { const note = $('#slipNoteIn').value.trim(), tags = [...X.tags]; return note || tags.length ? { note, tags } : null; };
async function saveNote(x, note, tags){
  const parlay = !!x.legs, r = await rpc('set_bet_note', { p_player: pid, p_kind: parlay?'parlay':'single', p_id: parlay ? Number(String(x.id).slice(1)) : x.id, p_note: note, p_tags: tags });
  if (r !== undefined){ x.note = note || null; x.tags = tags; } return r !== undefined;
}
async function xSaveNote(xn, parlay, count){ if (!xn) return; for (const x of S.bets.filter(b=>parlay ? b.legs : !b.legs).slice(0, count)) await saveNote(x, xn.note, xn.tags); }
const xNoteLine = x => x.note || x.tags?.length ? `<div class="bnote">${(x.tags||[]).map(t=>`<span class="xpill">${esc(t)}</span>`).join('')}${x.note ? `<small>“${esc(x.note)}”</small>` : ''}</div>` : '';
function xTagChips(){
  const c = new Map(); for (const x of S.bets) for (const t of x.tags || []) c.set(t, (c.get(t)||0)+1);
  if (!c.size){ S.btag = null; return ''; }
  if (S.btag && !c.has(S.btag)) S.btag = null;
  return `<div class="tagrow">${`<button class="tagc ${!S.btag?'on':''}" data-btag="">All</button>` + [...c].sort((a,b)=>b[1]-a[1]).map(([t,n])=>`<button class="tagc ${S.btag===t?'on':''}" data-btag="${esc(t)}">${esc(t)} · ${n}</button>`).join('')}</div>`;
}
const xTagFilter = list => S.btag ? list.filter(x=>(x.tags||[]).includes(S.btag)) : list;
function openNote(id){
  const x = S.bets.find(b=>String(b.id)===id); if (!x) return;
  X.edit = { x, tags: new Set(x.tags || []), note: x.note || '' };
  const draw = () => openDlg(`<h2 class="cond">NOTE</h2><div class="muted small">Tags</div><div class="tagrow wrap">${tagBtns(X.edit.tags, 'ntag')}</div>
    <input class="xin" id="noteIn" maxlength="200" placeholder="Why did you make this bet?" value="${esc(X.edit.note)}" aria-label="Note">
    <button class="btn" id="noteSave">Save</button><button class="btn ghost" id="dlg2Close" style="margin-top:8px">Cancel</button>`);
  X.edit.draw = draw; draw();
}

