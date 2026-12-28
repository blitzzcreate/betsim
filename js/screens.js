'use strict';
// ---------- rendering ----------
// top: a label string, or {n: name, v: line} to show the line (spread/total) big and the odds small
// players ESPN lists as out (no bets: the server refuses them too) or doubtful, by game: get_player_status()
async function loadOut(){ if (Date.now() - (X.outAt || 0) < 240e3) return; X.outAt = Date.now(); const { data, error } = await sb.rpc('get_player_status'); if (error) return void (X.outAt = 0);
  const j = JSON.stringify(data); if (j===X.outJ) return; X.outJ = j; X.outs = new Map((data || []).map(r=>[r[0] + '|' + r[1], r[3] ? 'out' : r[2]])); if (S.booted) softRender(viewKey()); }
const pOut = o => o?.player && X.outs?.size ? X.outs.get(o.match_id + '|' + pnorm(o.player)) || '' : '';
function oddBtn(o, top, disabled, row){
  if (!o) return `<span class="odd na"></span>`;
  if (pOut(o)==='out') return `<span class="odd na outp" role="note" aria-label="${esc(o.player)} is listed as out">OUT</span>`;
  const sel = S.slip.some(x=>x.id===o.id);
  const ln = top && typeof top==='object';
  const lab = ln ? (row ? `<small>${top.n?esc(top.n)+' ':''}<span class="v">${esc(top.v)}</span></small>`
                        : `${top.n?`<small>${esc(top.n)}</small>`:''}<span class="v">${esc(top.v)}</span>`)
                 : top!=null ? `<small>${esc(top)}</small>` : '';
  return `<button class="odd ${row?'row':''} ${ln?'ln':''} ${sel?'sel':''} ${S.pop===o.id?'pop':''}" data-o="${o.id}" ${disabled?'disabled':''} aria-label="${esc(fullSel(o))} at ${fmtOdds(o.price)}${mvLabel(o)}">${lab}<b>${fmtOdds(o.price)}${mvIcon(o)}</b></button>`;
}

function renderChips(){
  const el = $('#chips');
  if (S.tab==='games' && S.game && gf(S.game)) return gfChips(el);
  if (S.tab==='games' && S.game && isLiveGame(S.game)){
    const cats = ck(S.game) || uf(S.game) || tn(S.game) ? [] : ['Game','Periods','Players'].filter(c=>S.outs.some(o=>isLive(o) && o.grp.startsWith(c+'|')));
    if (cats.length && !cats.includes(S.cat)) S.cat = cats[0];
    el.style.display = cats.length ? 'flex' : 'none'; el.classList.add('cats');
    el.innerHTML = cats.map(c=>`<button class="chip ${c===S.cat?'on':''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('');
    return;
  }
  if (S.tab==='games' && S.game){
    const cats = (CATS_SP[ctxSport()] || CATS_FB).filter(c => c==='Popular' || c==='Info' || (c==='Streaks' ? (X.form[S.game.id]?.rows || []).some(r=>isHot(r) || isCold(r)) : S.outs.some(o=>category(o.market_key)===c)));
    if (prevOk(S.game) && !soc(S.game)) cats.unshift('Preview');
    el.style.display='flex'; el.classList.add('cats');
    el.innerHTML = cats.map(c=>`<button class="chip ${c===S.cat?'on':''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('');
    return;
  }
  if (S.tab==='discover'){ el.classList.remove('cats'); el.innerHTML = ''; el.style.display = 'none';
    return;
  }
  if (S.tab==='bets'){
    el.classList.remove('cats'); el.style.display='flex';
    el.innerHTML = [['list','Bets'],['sweat','Sweat'],['graphs','Graphs'],['insights','Insights'],['cash','Cash outs'],['lab','Lab'],['feed','Friends']].map(([k,n])=>`<button class="chip ${S.bview===k?'on':''}" data-bview="${k}">${n}</button>`).join('');
    return;
  }
  if (!gameDays().includes(S.day)) S.day='All';
  el.classList.remove('cats');
  el.style.display = S.tab==='games' ? 'flex' : 'none';
  const sportsOn = Object.keys(SPORTS).filter(id=>S.matches.some(m=>sportId(m)===id));
  if (S.tab==='games' && S.top){ const fs = favSports(); sportsOn.sort((a, b)=>fs.includes(b) - fs.includes(a));
    el.innerHTML = `<button class="chip on" data-top="1">Top games</button>` + sportsOn.map(id=>`<button class="chip" data-sport="${id}">${esc(SPORTS[id].label)}</button>`).join(''); return; }
  // Games and Futures side by side; the day filter sits under Games, in the list itself
  el.innerHTML = `<button class="chip" data-top="1" aria-label="Back to top games">‹ Top</button><button class="chip ${S.gview==='games'?'on':''}" data-gview="games">Games</button>`
    + (rkOn(S.sport) ? `<button class="chip ${S.gview==='top25'?'on':''}" data-gview="top25">Top 25</button>` : '')
    + (S.fut || (!S.futAt && S.futAny) || S.gview==='futures' ? `<button class="chip ${S.gview==='futures'?'on':''}" data-gview="futures">Futures</button>` : '');
}
const gameDays = () => ['All', ...new Set(S.matches.filter(m=>inSport(m) && inLg(m) && gameState(m).state==='pre').map(m=>dayKey(m.commence_time)))];
const dayPills = () => { const days = gameDays(); return days.length > 2 ? `<div class="fgrp" role="group" aria-label="Day">${[...days.slice(1), 'All'].map(d=>`<button class="chip cond ${d===S.day?'on':''}" data-day="${esc(d)}">${esc(d)}</button>`).join('')}</div>` : ''; };

const ABBR = {'Arizona Cardinals':'ARI','Atlanta Falcons':'ATL','Baltimore Ravens':'BAL','Buffalo Bills':'BUF','Carolina Panthers':'CAR','Chicago Bears':'CHI',
  'Cincinnati Bengals':'CIN','Cleveland Browns':'CLE','Dallas Cowboys':'DAL','Denver Broncos':'DEN','Detroit Lions':'DET','Green Bay Packers':'GB',
  'Houston Texans':'HOU','Indianapolis Colts':'IND','Jacksonville Jaguars':'JAX','Kansas City Chiefs':'KC','Las Vegas Raiders':'LV','Los Angeles Chargers':'LAC',
  'Los Angeles Rams':'LAR','Miami Dolphins':'MIA','Minnesota Vikings':'MIN','New England Patriots':'NE','New Orleans Saints':'NO','New York Giants':'NYG',
  'New York Jets':'NYJ','Philadelphia Eagles':'PHI','Pittsburgh Steelers':'PIT','San Francisco 49ers':'SF','Seattle Seahawks':'SEA','Tampa Bay Buccaneers':'TB',
  'Tennessee Titans':'TEN','Washington Commanders':'WAS'};
const tAbbr = t => SOC[t]?.[0] || ABBR[t] || tinfo(t)?.a || PRO[t]?.[0] || nick(t).slice(0,3).toUpperCase();
const badge = t => { const c=teamColor(t); return `<i class="bdg" style="background:${c};color:${inkOn(c)}" aria-hidden="true">${esc(tAbbr(t))}</i>`; };
function untilStr(t){
  const mins = Math.round((new Date(t)-Date.now())/60000);
  return mins > 0 && mins < 12*60 ? ` · in ${mins>=60?Math.floor(mins/60)+'h ':''}${mins%60}m` : '';
}
// team names sized to the space their row has. nameLen: the letters on a name's longest line when it may take two lines
const nameLen = t => { const W = nick(t).split(' '), L = W.map(w=>w.length), join = a => a.reduce((x, y)=>x + y + 1, -1); if (rankOf(t)) L[0] += 2;
  return Math.min(...L.map((_, i)=>i ? Math.max(join(L.slice(0, i)), join(L.slice(i))) : join(L)).slice(W.length > 1 ? 1 : 0)); };
const fitName = (t, n) => `<span class="tn cond fit"><span style="--n:${n}">${rkH(t)}${esc(nick(t))}</span></span>`; // n: the longer of the game's two names, so both are one size
function homeBtn(o, top, name){
  if (!o) return `<span class="hb na"></span>`;
  const sel = S.slip.some(x=>x.id===o.id);
  return `<button class="hb ${sel?'sel':''} ${S.pop===o.id?'pop':''}" data-o="${o.id}" aria-label="${esc(name)} at ${fmtOdds(o.price)}${mvLabel(o)}">${top!=null?`<b>${esc(top)}</b><small>${fmtOdds(o.price)}${mvIcon(o)}</small>`:`<b>${fmtOdds(o.price)}${mvIcon(o)}</b>`}</button>`;
}
function gameCard(m){
  if (gf(m)) return gfCard(m);
  if (ck(m)) return ckCard(m);
  if (uf(m)) return ufCard(m);
  if (tn(m)) return tnCard(m, undefined, true);
  if (soc(m)) return scCard(m);
  const L = S.lines[m.id] || [], f = (mk, lab) => L.find(o=>o.market_key===mk && o.label===lab);
  const ov = f('totals','Over'), un = f('totals','Under'), nl = Math.max(nameLen(m.home), nameLen(m.away));
  const row = (team, tot, pre) => { const sp = f('spreads',team), ml = f('h2h',team);
    return `<div class="tr">${badge(team)}${fitName(team, nl)}<span class="hbs">
      ${homeBtn(sp, sp?signed(Number(sp.point)):null, sp?fullSel(sp):'')}${homeBtn(tot, tot?pre+' '+num(tot.point):null, tot?fullSel(tot):'')}${homeBtn(ml, null, nick(team)+' to win')}</span></div>`; };
  return `<article class="gcard ${S.backTo===m.id?'vt-hero':''}" data-gid="${m.id}">${row(m.away, ov, 'O')}${row(m.home, un, 'U')}
    <button class="gmore" data-game="${m.id}"><span>${esc(SPORTS[sportId(m)].more)}</span><span class="go">More lines ›</span></button></article>`;
}
const hbCols = () => S.sport==='cricket' || S.sport==='tennis' || S.sport==='soccer' ? '' : `<span class="hbcols"><span>${SP().spread || 'SPREAD'}</span><span>TOTAL</span><span>WINNER</span></span>`;
const myBetsOn = m => S.bets.reduce((n, x)=>n + (x.status==='pending' ? (x.legs || [x]).filter(l=>l.match_id===m.id || (l.home===m.home && l.away===m.away)).length : 0), 0);
const LIVE_MORE = { nfl:'Quarters, players, any line', nba:'Quarters, players, any line', ncaaf:'Quarters, margins, any line', mlb:'Innings, players, any line', ncaab:'Game lines', nhl:'Game lines', soccer:'Halves, goalscorers, any line' };
function liveCard(m, g){
  const L = S.liveL?.[m.id] || []; if (!L.length) return liveCardOff(m, g);
  if (soc(m)) return scCard(m, g);
  const n = myBetsOn(m), sc = v => Number.isFinite(v) ? v : '', nl = Math.max(nameLen(m.home), nameLen(m.away)), tight = nl + (Math.max(g.hs, g.as) > 99 ? 2 : 0) > 7;
  const sp = liveMain(L, 'Game|Spread'), tt = liveMain(L, liveTot(L));
  const win = t => L.find(o=>o.grp==='Game|Winner' && o.label===t);
  const row = (t, v, tot, pre) => { const s = sp?.find(o=>o && o.label===t);
    return `<div class="tr">${badge(t)}${fitName(t, nl)}<b class="lsc">${sc(v)}</b><span class="hbs">
      ${homeBtn(s, s?signed(Number(s.point)):null, s?fullSel(s):'')}${homeBtn(tot, tot?pre+' '+num(tot.point):null, tot?fullSel(tot):'')}${homeBtn(win(t), null, nick(t)+' to win')}</span></div>`; };
  return `<article class="gcard lcard ${tight ? 'nobdg' : ''} ${S.backTo===m.id?'vt-hero':''}" data-gid="${m.id}"><div class="lgh"><span class="live">● ${esc(g.detail||'Live')}</span><span class="xpill">LIVE</span></div>
    ${row(m.away, g.as, tt?.[0], 'O')}${row(m.home, g.hs, tt?.[1], 'U')}${g.last ? `<p class="lplay">${esc(g.last)}</p>` : ''}
    <button class="gmore" data-game="${m.id}"><span>${n ? `You have ${n} bet${n===1?'':'s'} on this game` : esc(LIVE_MORE[sportId(m)])}</span><span class="go">Live bets ›</span></button></article>`;
}
// a team name too long for one line of a game card
const lw = t => { const n = nick(t); return n.length > 10 || n.split(' ').some(w=>w.length > 8) ? ' long' : ''; };
function liveCardOff(m, g){
  const n = myBetsOn(m), line = (t, sc, lead) => `<span class="lgr ${lead?'w':''}">${badge(t)}<span class="tn cond${lw(t)}">${rkH(t)}${esc(nick(t))}</span><b class="cond">${sc}</b></span>`;
  return `<button class="lgc ${S.backTo===m.id?'vt-hero':''}" data-game="${m.id}" data-gid="${m.id}" aria-label="${esc(m.away)} ${g.as}, ${esc(m.home)} ${g.hs}, ${esc(g.detail||'live')}">
    <span class="lgh"><span class="live">● ${esc(g.detail||'Live')}</span><span class="xpill">LIVE</span></span>${soc(m) ? line(m.home, g.hs, g.hs>=g.as) + line(m.away, g.as, g.as>=g.hs) : line(m.away, g.as, g.as>=g.hs) + line(m.home, g.hs, g.hs>=g.as)}
    <span class="lgf">No live prices for this game right now${n ? ` · you have ${n} bet${n===1?'':'s'} on it` : ''}</span></button>`;
}
function liveStrip(live, fin){
  const chip = ({ m, g }) => { if (gfField(m)) return gfChip(m, g); const ok = g.ck || (g.as!=null && !Number.isNaN(g.as)), r = (t, sc) => `<span>${badge(t)}${esc(tAbbr(t))}<b class="cond">${ok ? sc : ''}</b></span>`;
    return `<button class="lchip" data-game="${m.id}" aria-label="${homeFirst(m) ? esc(m.home)+' v '+esc(m.away) : esc(m.away)+' at '+esc(m.home)}"><small class="${g.state==='in'?'live':''}">${g.state==='in' ? '● '+esc(g.detail||'Live') : 'FINAL'}</small>${g.ck ? r(m.home, esc(ckShort(g.ht))) + r(m.away, esc(ckShort(g.at))) : homeFirst(m) ? r(m.home, g.hs) + r(m.away, g.as) : r(m.away, g.as) + r(m.home, g.hs)}</button>`; };
  return `<div class="lstrip" aria-label="Live scores">${live.map(chip).join('')}${fin.slice().reverse().map(chip).join('')}</div>`;
}
function gameRow(m, g){
  if (gf(m)) return gfCard(m, g);
  if (ck(m)) return ckCard(m, g);
  if (tn(m)) return tnCard(m, g, g.state!=='pre');
  if (g.state==='pre') return gameCard(m);
  if (g.state==='in' && ((g.as!=null && !Number.isNaN(g.as)) || S.liveL?.[m.id]?.length)) return liveCard(m, g);
  let right; const hf = soc(m), [T1, T2, s1, s2] = hf ? [m.home, m.away, g.hs, g.as] : [m.away, m.home, g.as, g.hs];
  if (g.state==='pre'){
    const L = S.lines[m.id] || [];
    const sa = L.find(o=>o.market_key==='spreads'&&o.label===m.away), sh = L.find(o=>o.market_key==='spreads'&&o.label===m.home);
    const fav = sa && sh ? (Number(sa.point) < 0 ? [m.away, Number(sa.point)] : Number(sh.point) < 0 ? [m.home, Number(sh.point)] : null) : null;
    right = `<span class="gl">${fav ? `${esc(tAbbr(fav[0]))} ${signed(fav[1])}` : sa ? 'Pick’em' : ''}</span>`;
  } else {
    const sc = g.as!=null && !Number.isNaN(g.as) ? `<span class="sc cond"><span class="${s1>=s2?'w':''}">${s1}</span><span class="${s2>=s1?'w':''}">${s2}</span></span>` : '';
    right = `<span class="gd">${g.state==='in'?'<span class="live">● </span>':''}${esc(g.detail||'')}</span>${sc}`;
  }
  return `<button class="grow ${S.backTo===m.id?'vt-hero':''}" data-game="${m.id}" data-gid="${m.id}" aria-label="${esc(m.away)} at ${esc(m.home)}">
      <span class="bdgs">${badge(T1)}${badge(T2)}</span>
      <span class="gt cond"><span>${rkH(T1)}${esc(nick(T1))}</span><span>${hf ? 'v' : '@'} ${rkH(T2)}${esc(nick(T2))}</span></span>
      ${right}<span class="chev" aria-hidden="true">›</span></button>`;
}
// empty board: point to the sports that do have games
function otherSports(){
  const ids = Object.keys(SPORTS).filter(id=>id!==S.sport && S.matches.some(m=>sportId(m)===id && gameState(m).state==='pre'));
  return ids.length ? '<br>' + ids.map(id=>`<button class="btn ghost" data-sport="${id}">${esc(SPORTS[id].label)} games ›</button>`).join(' ') : '';
}
// Games tab: the futures picks of this sport whose chance moved most in 30 days (fut_movers), a tap from the Futures page
function gameMovers(){
  const sp = S.sport, c = (X.gmv ??= {})[sp];
  if (!c || Date.now() - c.at > 10*60e3){ if (!c?.busy){ X.gmv[sp] = { ...(c || {}), busy:true, at: c?.at || 0 };
    sb.rpc('fut_movers', { p_sport: sp, p_n: 3 }).then(({ data })=>{ X.gmv[sp] = { at: Date.now(), rows: data || [] }; if (S.tab==='games' && !S.game && S.sport===sp) softRender(viewKey()); }); } }
  const rows = c?.rows || []; if (rows.length < 2) return '';
  return `<button class="gmv" data-gview="futures" aria-label="Futures: biggest movers in 30 days"><span class="gmvh"><b class="cond">FUTURES · ON THE MOVE</b><em>Futures ›</em></span>${rows.map(r=>{
    const vals = (r.vals || []).map(Number), d = Number(r.now_pct) - Number(r.then_pct), nm = String(r.name), short = /^[A-Z]/.test(nm) && nm.split(' ').length > 2 ? nick(nm) : nm.split(' ').slice(-1)[0];
    return `<span class="gmvr"><b>${esc(short)}</b><small>${esc(r.market)}</small>${fhSpark(vals, 90, 24, '')}<i style="color:${fhInk(d)}">${fhDelta(d)}</i></span>`; }).join('')}</button>`;
}
function renderGames(){
  if (S.sport==='golf') return gfGames();
  const inDay = m => S.day==='All' || dayKey(m.commence_time)===S.day;
  const top = S.gview==='top25' && rkOn(S.sport), RKN = top ? RK[S.sport].name : '';
  const all = S.matches.filter(m=>inSport(m) && inLg(m) && inDay(m) && (!top || ranked(m))).map(m=>({ m, g:gameState(m) }));
  const live = all.filter(x=>x.g.state==='in'), up = all.filter(x=>x.g.state==='pre'), fin = all.filter(x=>x.g.state==='post');
  if (S.sport==='ufc') return ufList(all);
  if (S.sport==='cricket') live.sort(ckBig);
  if (S.sport==='tennis') live.sort((a, b)=>tnRank(a.m) - tnRank(b.m)); // the main tours first
  const sy = S.syncs[SP().key];
  const src = top ? `<div class="src">${esc(RKN)} from ESPN · ${all.length} game${all.length===1?'':'s'} with a ranked team · real odds from Kalshi and US sportsbooks</div>`
    : sy?.last_ok_at ? `<div class="src">Real ${esc(SP().src)} odds from ${SP().from || 'Kalshi and US sportsbooks'} · lines updated ${ago(sy.last_ok_at)}</div>` : '';
  if (top && !all.length) return dayPills() + `<div class="empty"><b>No ranked teams on the board${S.day==='All' ? '' : ' this day'}</b>Games with a team in the ${esc(RKN.split(',')[0] || 'rankings')} show up here when sportsbooks post them.</div>`;
  if (!all.length && S.sport==='soccer') return lgChips() + scEmpty();
  if (S.sport==='soccer') up.sort((a, b)=>new Date(a.m.commence_time) - new Date(b.m.commence_time) || (LGS[a.m.info?.lg]?.i ?? 99) - (LGS[b.m.info?.lg]?.i ?? 99));
  if (!all.length) return lgChips() + dayPills() + src + `<div class="empty"><b>No ${esc(lgOn()==='all' ? SP().src : lgLabel(lgOn()))} ${['cricket','tennis'].includes(S.sport) ? 'matches' : 'games'} on the board</b>Lines show up here as soon as ${S.sport==='tennis' ? 'both players are for sale on Kalshi or Polymarket' : 'sportsbooks post them'}. Pull down to check again.${otherSports()}</div>`;
  let html = top ? dayPills() + src : lgChips() + dayPills() + xBreakBanner() + src + (live.length ? liveStrip(live, fin) : '');
  if (live.length) html += `<div class="slot cond"><span><span class="live">● LIVE</span>${S.sport==='cricket' && !live.some(x=>S.liveL?.[x.m.id]?.length) ? '' : ' · BET IN-GAME'}</span>${live.some(x=>S.liveL?.[x.m.id]?.length) ? hbCols() : ''}</div>` + live.map(x=>gameRow(x.m,x.g)).join('')
    + (live.some(x=>S.liveL?.[x.m.id]?.length) ? `<div class="src">Live prices from ${SP().from ? SP().from + ', two prediction markets' : 'Kalshi, a US prediction market'} · updated every 30 seconds</div>` : '');
  // games come first: the checklist, hot streaks and futures cards wait until three games have been shown
  let lastDay = '', lastSlot = '', shown = live.length, extras = top ? '' : stkRail(up) + gameMovers() + xChecklist();
  const cards = slotKey => { if (!extras || shown < 3 || (slotKey===lastSlot && shown < 5)) return; html += extras; extras = ''; lastSlot = ''; };
  // cricket: the biggest matches first (internationals, then the big leagues), not only by time
  if (S.sport==='tennis') html += tnList(up); // by tournament, the main tours first
  else if (S.sport==='cricket'){
    let lastSec = '';
    for (const { m, g } of up.slice().sort(ckBig)){
      const sec = ['INTERNATIONALS', "WOMEN'S INTERNATIONALS", 'BIG LEAGUES', 'MORE MATCHES'][ckRank(m)], slot = m.commence_time + ckRank(m);
      cards(slot);
      if (sec!==lastSec){ html += `<div class="day cond">${sec}</div>`; lastSec = sec; lastSlot = ''; }
      if (slot!==lastSlot){ html += `<div class="slot cond"><span>${S.day==='All' ? esc(dayKey(m.commence_time).toUpperCase()) + ' · ' : ''}${esc(timeStr(m.commence_time).toUpperCase())}${esc(untilStr(m.commence_time).toUpperCase())}</span></div>`; lastSlot = slot; }
      html += gameRow(m, g); shown++;
    }
  } else for (const { m, g } of up){
    const d = dayKey(m.commence_time);
    cards(m.commence_time);
    if (S.day==='All' && d!==lastDay){ html += `<div class="day cond">${esc(d)}</div>`; lastDay=d; lastSlot=''; }
    if (m.commence_time!==lastSlot){ html += `<div class="slot cond"><span>${esc(timeStr(m.commence_time).toUpperCase())}${esc(untilStr(m.commence_time).toUpperCase())}</span>${hbCols()}</div>`; lastSlot=m.commence_time; }
    html += gameRow(m, g); shown++;
  }
  html += extras;
  if (fin.length) html += `<div class="day cond">FINAL</div>` + fin.slice().reverse().map(x=>gameRow(x.m,x.g)).join('');
  return html + '<p class="disclaimer">Real odds, play money only — no real wagering.</p>';
}
function renderMarket(key, outs, open){
  const { base, alt } = parseKey(key);
  const isPlayer = isPlayerKey(base);
  const labels = new Set(outs.map(o=>o.label));
  const ouOnly = [...labels].every(l=>l==='Over'||l==='Under');
  const yesNo = [...labels].every(l=>l==='Yes'||l==='No');
  const groupKey = o => o.player || (base==='spreads' ? o.label : '');
  const groups = new Map();
  for (const o of outs) { const g=groupKey(o); (groups.get(g) ?? groups.set(g,[]).get(g)).push(o); }
  let gl = [...groups.entries()];
  if (S.q && isPlayer) gl = gl.filter(([g])=>g.toLowerCase().includes(S.q));
  if (!gl.length) return '';
  // players ordered by their shortest price (most likely first)
  if (isPlayer) gl.sort((a,b)=>Math.min(...a[1].map(o=>+o.price))-Math.min(...b[1].map(o=>+o.price)));
  const limit = S.expanded.has(key) || S.q ? Infinity : 12;
  let body = '';
  const shown = gl.slice(0, limit);

  if (ouOnly && (!alt || labels.has('Under'))){
    for (const [g, os] of shown){
      const pts = [...new Set(os.map(o=>+o.point))].sort((a,b)=>a-b);
      for (const p of pts){
        const ov = os.find(o=>o.label==='Over'&&+o.point===p), un = os.find(o=>o.label==='Under'&&+o.point===p);
        body += `<div class="prow"><div class="pname">${isPlayer && g ? plBtn(g, key) : esc(g || (pts.length>1?'Line '+num(p):'Total'))}${g&&pts.length>1?`<small>${num(p)}</small>`:''}</div>
          <div class="ou">${oddBtn(ov,{n:'Over',v:num(p)})}${oddBtn(un,{n:'Under',v:num(p)})}</div></div>`;
      }
    }
  } else if (ouOnly){
    // alternate milestones: "250+" style ladder per player
    for (const [g, os] of shown){
      os.sort((a,b)=>+a.point-+b.point);
      body += `${g?`<div class="glabel">${isPlayer ? plBtn(g, key) : esc(g)}</div>`:''}<div class="grid">${os.map(o=>oddBtn(o, +o.point%1 ? {v:Math.ceil(+o.point)+'+'} : {n:'Over',v:num(o.point)})).join('')}</div>`;
    }
  } else if (yesNo && isPlayer){
    for (const [g, os] of shown){
      const y = os.find(o=>o.label==='Yes'), n = os.find(o=>o.label==='No');
      body += `<div class="prow"><div class="pname">${plBtn(g, key)}</div><div class="ou">${oddBtn(y,'Yes')}${n?oddBtn(n,'No'):'<span></span>'}</div></div>`;
    }
  } else if (isPlayer){
    for (const [g, os] of shown){
      body += `<div class="prow"><div class="pname">${plBtn(g, key)}</div><div class="ou">${os.map(o=>oddBtn(o, selText(o))).join('')}</div></div>`;
    }
  } else if (base==='spreads' && alt){
    for (const [g, os] of shown){
      os.sort((a,b)=>+a.point-+b.point);
      body += `<div class="glabel">${esc(g)}</div><div class="grid">${os.map(o=>oddBtn(o, {v:signed(+o.point)})).join('')}</div>`;
    }
  } else {
    const all = shown.flatMap(([,os])=>os);
    if (base==='correct_score') all.sort((a,b)=>+a.price-+b.price);
    else if (ctxSport()==='soccer' && S.game && outs.every(o=>o.point==null)) all.sort((a,b)=>scOrd(a, S.game)-scOrd(b, S.game));
    else if (outs.some(o=>o.point!=null)) all.sort((a,b)=>(+a.point-+b.point)||a.label.localeCompare(b.label));
    const cls = all.length > 4 || (all.length===3 && ctxSport()==='soccer') ? 'grid' : 'grid2';
    const team = shown.length===1 && shown[0][0] ? `<div class="glabel">${esc(shown[0][0])}</div>` : '';
    body += team + `<div class="${cls}">${all.map(o=>oddBtn(o, base==='spreads' ? {n:rkT(o.label)+nick(o.label),v:signed(+o.point)} : /^h2h/.test(base) && rankOf(o.label) ? rkT(o.label)+selText(o) : /^(Over|Under)$/.test(o.label) && o.point!=null ? {n:(o.player?nick(o.player)+' ':'')+o.label,v:num(o.point)} : ctxSport()==='soccer' ? scBtn(o, base) : selText(o))).join('')}</div>`;
  }
  const more = gl.length > shown.length ? `<button class="showall" data-expand="${esc(key)}">Show all ${gl.length} ›</button>` : '';
  const count = isPlayer ? `${gl.length} player${gl.length>1?'s':''}` : `${outs.length}`;
  const mo = S.mkOpen?.[`${S.game?.id}:${key}`]; if (mo != null && !S.q) open = mo;
  return `<details class="mk" data-mk="${esc(key)}" ${open?'open':''}><summary>${esc(marketTitle(key))}<span class="n">${count}</span></summary><div class="mkb">${body}${more}</div></details>`;
}

// ----- live game page -----
// Player stats from ESPN's live box score (free, no key), per prop market
const LSTAT = {
  nba: { Points:[['points'],'pts'], Rebounds:[['rebounds'],'reb'], Assists:[['assists'],'ast'], Threes:[['threePointFieldGoalsMade'],'threes'] },
  nfl: { Touchdowns:[['rushing.rushingTouchdowns','receiving.receivingTouchdowns'],'TD'], 'Passing yards':[['passing.passingYards'],'pass yds'], 'Rushing yards':[['rushing.rushingYards'],'rush yds'],
         'Receiving yards':[['receiving.receivingYards'],'rec yds'], Receptions:[['receiving.receptions'],'catches'] },
  get ncaab(){ return this.nba; },
  get ncaaf(){ return this.nfl; },
  // ESPN splits hockey skaters into forwards and defensemen
  nhl: { Goals:[['forwards.goals','defenses.goals'],'goals'], Assists:[['forwards.assists','defenses.assists'],'assists'],
         Points:[['forwards.goals','defenses.goals','forwards.assists','defenses.assists'],'points'], Saves:[['goalies.saves'],'saves'] },
  soccer: { Goals:[['goals'],'goals'] },
  mlb: { Hits:[['batting.hits'],'hits'], 'Home runs':[['batting.homeRuns'],'HR'], RBIs:[['batting.RBIs'],'RBI'], Strikeouts:[['pitching.strikeouts'],'K'] },
};
async function liveBox(m){
  const g = gameState(m); if (!g.id) return;
  const sp = sportId(m), c = (X.lbox ??= {})[g.id]; if (c && Date.now() - c.at < 15000) return;
  try {
    const s = await espn(`${SPORTS[sp].espn}/summary?event=${g.id}`), stats = {};
    for (const team of s.boxscore?.players || []) (team.statistics || []).forEach((grp, gi)=>{
      const gname = grp.name || (sp==='mlb' ? ['batting','pitching'][gi] : '');
      for (const a of grp.athletes || []){
        const name = pnorm(a.athlete?.displayName); if (!name) continue;
        const p = stats[name] ??= {};
        (grp.keys || []).forEach((key, i)=>{ const raw = String(a.stats?.[i] ?? '0'), ks = key.split(/[/-]/), vs = raw.split(/[/-]/);
          ks.forEach((k, j)=>{ p[(gname ? gname+'.' : '')+k] = parseFloat(vs[j] ?? vs[0]) || 0; }); });
      }
    });
    if (sp==='soccer') Object.assign(stats, scBox(s).stats);
    const last = sp==='soccer' ? (s.keyEvents || []).filter(k=>k.text && !/delay/i.test(k.type?.text || '')).at(-1)?.text || null : s.situation?.lastPlay?.text || s.plays?.at?.(-1)?.text || s.drives?.current?.plays?.at?.(-1)?.text || null;
    X.lbox[g.id] = { at: Date.now(), stats, last };
  } catch {}
}
function liveStat(m, player, title){
  const def = LSTAT[sportId(m)]?.[title], b = X.lbox?.[gameState(m).id]; if (!def || !b) return null;
  const p = b.stats[pnorm(player)]; if (!p) return null;
  return { v: def[0].reduce((a,k)=>a + (p[k] ?? 0), 0), unit: def[1] };
}
// win chance chart: the home team's Kalshi winner price, minute by minute since the start
async function liveChartLoad(){
  const m = S.game; if (!m) return;
  const o = S.outs.find(x=>isLive(x) && /^Game\|(Winner|Match result)$/.test(x.grp) && x.label===m.home); if (!o) return;
  if (S.lchart?.ticker===o.ext && Date.now() - S.lchart.at < 60000) return;
  try { const { data } = await sb.functions.invoke('live', { body: { action:'chart', ticker:o.ext } });
    if (S.game?.id===m.id && data?.pts) S.lchart = { ticker:o.ext, at:Date.now(), pts:data.pts }; } catch {}
}
function liveChart(m){
  const o = S.outs.find(x=>isLive(x) && /^Game\|(Winner|Match result)$/.test(x.grp) && x.label===m.home); if (!o) return '';
  const now = Math.round(pMid(o)*100), pts = (S.lchart?.ticker===o.ext ? S.lchart.pts : []).map(([t, v])=>[t, v*100]);
  if (pts.length) pts.push([Date.now()/1000, now]);
  const head = `<div class="h"><span><small>${esc(nick(m.home).toUpperCase())} WIN CHANCE</small><br><b id="lcv">${now}%</b></span><small id="lcd">${pts.length > 1 ? (d => `${d>=0?'▲':'▼'} ${Math.abs(d)} since ${esc(SPORTS[sportId(m)].start)}`)(Math.round(now - pts[0][1])) : 'Kalshi price now'}</small></div>`;
  if (pts.length < 3) return `<div class="lchart">${head}<p class="lmain" style="margin:8px 0 2px">The chart fills in as the game goes on.</p></div>`;
  const W = 600, H = 140, t0 = pts[0][0], t1 = pts.at(-1)[0], x = t => 4 + (t - t0)/((t1 - t0) || 1)*(W - 8), y = v => 6 + (100 - v)/100*(H - 12);
  const line = pts.map(([t, v])=>`${x(t).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  S.lcpts = pts.map(([t, v])=>[x(t)/W, v, t]);
  return `<div class="lchart">${head}<svg id="lchart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(nick(m.home))} chance to win over the game, now ${now} percent. Drag to explore.">
    <line x1="0" x2="${W}" y1="${y(50)}" y2="${y(50)}" stroke="var(--muted)" stroke-dasharray="3 5" vector-effect="non-scaling-stroke"/>
    <polyline points="${line}" fill="none" stroke="var(--accent-ink)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
    <line id="lcx" x1="0" x2="0" y1="0" y2="${H}" stroke="var(--text)" stroke-width="1" vector-effect="non-scaling-stroke" opacity="0"/>
    <circle cx="${x(pts.at(-1)[0])}" cy="${y(now)}" r="4" fill="var(--accent-ink)" stroke="var(--bg)" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>
    <div class="ax"><span>${esc(SPORTS[sportId(m)].start[0].toUpperCase() + SPORTS[sportId(m)].start.slice(1))}</span><span>50% line dashed</span><span>Now</span></div></div>`;
}
document.addEventListener('pointermove', e=>{
  const svg = e.target.closest?.('#lchart'); if (!svg || !S.lcpts?.length) return;
  const r = svg.getBoundingClientRect(), f = (e.clientX - r.left)/r.width, p = S.lcpts.reduce((a,b)=>Math.abs(b[0]-f) < Math.abs(a[0]-f) ? b : a);
  if (p!==S.lcAt){ S.lcAt = p; buzz('tick'); }
  const lx = svg.querySelector('#lcx'); lx.setAttribute('x1', p[0]*600); lx.setAttribute('x2', p[0]*600); lx.setAttribute('opacity', 1);
  $('#lcv').textContent = Math.round(p[1]) + '%'; $('#lcd').textContent = new Date(p[2]*1000).toLocaleTimeString(undefined, { hour:'numeric', minute:'2-digit' });
});
document.addEventListener('pointerleave', e=>{ if (e.target.id==='lchart' && S.game) render(); }, true);
document.addEventListener('pointermove', e=>{
  const svg = e.target.closest?.('#fchart'); if (!svg || !S.fpts?.length) return;
  const r = svg.getBoundingClientRect(), f = (e.clientX - r.left)/r.width, p = S.fpts.reduce((a, b)=>Math.abs(b[0]-f) < Math.abs(a[0]-f) ? b : a);
  if (p!==S.fptAt){ S.fptAt = p; buzz('tick'); }
  const lx = svg.querySelector('#fcx'); lx.setAttribute('x1', p[0]*600); lx.setAttribute('x2', p[0]*600); lx.setAttribute('opacity', 1);
  const dot = $('#fcdot'); if (dot){ dot.style.left = (p[0]*100)+'%'; dot.style.top = (p[3]*100)+'%'; }
  $('#fcv').textContent = p[1].toFixed(1) + '%'; $('#fcl').textContent = fhDay(p[2]).toUpperCase();
});
document.addEventListener('pointerleave', e=>{ if (e.target.id==='fchart' && (S.futPick || S.futTeamPg || S.futX)) render(); }, true);
document.addEventListener('pointermove', e=>{
  const svg = e.target.closest?.('#frace'), R = S.frace; if (!svg || !R) return;
  const r = svg.getBoundingClientRect(), x = (e.clientX - r.left)/r.width*R.W, f = Math.max(0, Math.min(1, (x - R.PL)/(R.W - R.PR - R.PL))), day = Math.round(R.first + f*(R.last - R.first)), lxv = R.PL + f*(R.W - R.PR - R.PL);
  if (day!==R.day){ R.day = day; buzz('tick'); }
  const lx = svg.querySelector('#frx'); lx.setAttribute('x1', lxv); lx.setAttribute('x2', lxv); lx.setAttribute('opacity', 1);
  const near = m => { for (let d = day; d >= R.first; d--) if (m.has(d)) return m.get(d); return null; };
  $('#frlab').textContent = fhDay(day) + ' · ' + R.ser.map(s=>{ const v = near(s.m); return v == null ? '' : `${s.name} ${v}%`; }).filter(Boolean).join(' · ');
});
function liveMarket(grp, outs, open, m){
  const [cat, title] = grp.split('|'), key = 'live:'+grp, all = S.expanded.has(key) || !!S.q;
  const tn = t => t==='Tie' || t==='Draw' || t==='No goal' ? t : nick(t);
  let body = '', more = 0, count = outs.length;
  // a window of lines around the even-money one; "Show all" lists every line
  const near = (list, main, n=7) => { if (all || list.length <= n) return list; const i = Math.max(0, list.indexOf(main)), a = Math.max(0, Math.min(list.length - n, i - (n>>1))); more += list.length - n; return list.slice(a, a + n); };
  const ouRows = (ys, mainY, who) => near(ys.sort((a,b)=>+a.point-+b.point), mainY).map(y=>{ const n = outs.find(o=>o.ext===y.ext && o.side==='no');
    return `<div class="prow"><div class="pname">${esc(who || 'Total')} <small>${num(y.point)}</small>${y===mainY ? '<small> · main</small>' : ''}</div><div class="ou">${oddBtn(y,{n:'Over',v:num(y.point)})}${oddBtn(n,{n:'Under',v:num(y.point)})}</div></div>`; }).join('');
  if (/spread$/i.test(title)){   // the game spread and each half's or period's
    const main = liveMain(outs, grp), teams = [m.away, m.home], team = teams.includes(S.ladTeam) ? S.ladTeam : main?.[0].label || m.away;
    const lad = outs.filter(o=>o.label===team).sort((a,b)=>+a.point-+b.point), mp = main?.find(o=>o && o.label===team);
    body = (main ? `<div class="lmain">Main line · closest to even</div><div class="grid2">${teams.map(t=>{ const o = main.find(x=>x && x.label===t); return oddBtn(o, o ? {n:nick(t), v:signed(+o.point)} : null); }).join('')}</div>` : '')
      + `<div class="lmain" style="margin-top:10px">Pick any line</div><div class="seg" role="group" aria-label="Team">${teams.map(t=>`<button data-ladteam="${esc(t)}" class="${t===team?'on':''}">${esc(nick(t))}</button>`).join('')}</div>`
      + `<div class="grid" style="margin-top:6px">${near(lad, mp, 12).map(o=>oddBtn(o, {v:signed(+o.point)})).join('')}</div>`;
    count = new Set(outs.map(o=>o.ext)).size;
  } else if (/^Total|total$/i.test(title)){
    const ys = outs.filter(o=>o.side==='yes'); count = ys.length;
    body = ouRows(ys, liveMain(outs, grp)?.[0]);
  } else if (title==='Team totals'){
    const teams = [...new Set(outs.map(o=>o.player))]; count = outs.filter(o=>o.side==='yes').length;
    body = teams.map(t=>ouRows(outs.filter(o=>o.player===t && o.side==='yes'), liveMain(outs, grp, t)?.[0], nick(t))).join('');
  } else if (cat==='Players'){
    const by = new Map(); for (const o of outs) if (o.side==='yes') (by.get(o.player) ?? by.set(o.player, []).get(o.player)).push(o);
    let ps = [...by.entries()]; if (S.q) ps = ps.filter(([n])=>n.toLowerCase().includes(S.q));
    if (!ps.length) return '';
    ps.sort((a,b)=>Math.max(...b[1].map(pYes)) - Math.max(...a[1].map(pYes)));
    count = ps.length; const shown = all ? ps : ps.slice(0, 10); more = ps.length - shown.length;
    body = shown.map(([name, os])=>{
      os.sort((a,b)=>+a.point-+b.point);
      const st = liveStat(m, name, title), next = st ? os.find(o=>st.v < Math.ceil(+o.point)) : null;
      const bar = st ? `<div class="lbar" aria-hidden="true"><i style="width:${Math.min(100, st.v/Math.max(1, Math.ceil(+(next || os.at(-1)).point))*100)}%"></i></div>` : '';
      return `<div class="lpl"><div class="pn"><b>${esc(name)}</b><small>${st ? `${st.v} ${esc(st.unit)} now${next ? ` · ${Math.ceil(+next.point) - st.v} to ${Math.ceil(+next.point)}+` : ''}` : ''}</small></div>${bar}
        <div class="grid">${os.map(o=>oddBtn(o, {v:Math.ceil(+o.point)+'+'})).join('')}</div></div>`; }).join('');
  } else {
    // winners (with Tie), overtime yes/no, winning margins
    const os = [...outs].sort((a,b)=>soc(m) ? scOrd(a, m)-scOrd(b, m) : (a.ord-b.ord) || a.label.localeCompare(b.label));
    const lab = o => o.label==='Yes' || o.label==='No' ? o.label : / by /.test(o.label) ? o.label.replace(/^(.*) by /, (_, t)=>nick(t)+' by ') : tn(o.label);
    body = `<div class="${os.length > 4 || (soc(m) && os.length===3) ? 'grid' : 'grid2'}">${os.map(o=>oddBtn(o, lab(o))).join('')}</div>`;
  }
  const mo = S.mkOpen?.[`${S.game?.id}:${key}`]; if (mo != null && !S.q) open = mo;
  const btn = more > 0 ? `<button class="showall" data-expand="${esc(key)}">Show all ›</button>` : '';
  return `<details class="mk" data-mk="${esc(key)}" ${open?'open':''}><summary>${esc(title)}<span class="n">${count}</span></summary><div class="mkb">${body}${btn}</div></details>`;
}
function renderLiveGame(m){
  const g = gameState(m), L = S.outs.filter(isLive), sc = v => Number.isFinite(v) ? v : '–', last = X.lbox?.[g.id]?.last || g.last;
  const side = (t, v, home, right = home) => { const c = teamColor(t), nm = nick(t).toUpperCase();
    return `<div class="side ${right?'home':''}" style="background:${c};color:${inkOn(c)}"><small>${home?'HOME':'AWAY'}</small><span class="nm cond" style="--n:${nm.length}">${esc(nm)}</span><span class="lsb">${sc(v)}</span></div>`; };
  const head = `<button class="back" data-back="1">‹ All games</button>
    <article class="game head feature vt-hero lhead"><div class="split" style="height:150px">${soc(m) ? side(m.home, g.hs, true, false) + side(m.away, g.as, false, true) : side(m.away, g.as) + side(m.home, g.hs, true)}<span class="lclock"><span class="live">●</span> ${esc(g.detail || 'Live')}</span></div>
    ${last ? `<div class="gbody"><p class="lplay">${esc(last)}</p></div>` : ''}</article>` + roomRow(m);
  if (!L.length) return head + (S.gameLoading ? bones('lines', 'Getting live prices…')
    : `<div class="empty"><b>No live prices for this game</b>Live bets use Kalshi’s prices, and Kalshi isn’t trading this game right now. Bets you placed before the start settle after the game.</div>`);
  const cats = ['Game','Periods','Players'].filter(c=>L.some(o=>o.grp.startsWith(c+'|'))); if (!cats.includes(S.cat)) S.cat = cats[0];
  const newest = L.reduce((a,o)=>o.updated_at > a ? o.updated_at : a, ''), bk = [...new Set(L.filter(o=>!kal(o)).map(o=>o.book))], hasK = L.some(kal);
  const from = !bk.length ? 'Kalshi, a US prediction market' : `${hasK ? 'Kalshi (game) and ' : ''}sportsbooks${hasK ? ' (player props)' : ''}: ${bk.join(', ')}`;
  let html = head + liveChart(m) + `<div class="src">Live prices from ${esc(from)} · updated ${ago(newest)}</div>`;
  const groups = new Map(); for (const o of L) if (o.grp.startsWith(S.cat+'|')) (groups.get(o.grp) ?? groups.set(o.grp, []).get(o.grp)).push(o);
  if (S.cat==='Players') html += `<input class="search" id="q" type="search" placeholder="Search players" value="${esc(S.q)}" aria-label="Search players">`;
  const keys = [...groups.keys()].sort((a,b)=>Math.min(...groups.get(a).map(o=>o.ord)) - Math.min(...groups.get(b).map(o=>o.ord)));
  const parts = keys.map((k, i)=>liveMarket(k, groups.get(k), i < 3 || !!S.q, m)).filter(Boolean);
  html += parts.join('') || `<div class="empty">${S.q ? 'No players match “'+esc(S.q)+'”.' : 'Nothing open in this section right now.'}</div>`;
  return html + `<p class="disclaimer">Live bets are placed 5 seconds after you tap, at the price then. If the price gets worse, you choose whether to take it. ${hasK ? 'A Kalshi pick settles on Kalshi’s result for that market. ' : ''}${bk.length ? 'A sportsbook player prop settles on the final box score (a player who doesn’t play is refunded).' : ''}</p>`;
}
function renderGame(){
  const m = S.game;
  if (ck(m)) return ckPage(m);
  if (uf(m)) return ufPage(m);
  if (tn(m)) return tnPage(m);
  if (gf(m)) return gfPage(m);
  if (isLiveGame(m)) return renderLiveGame(m);
  const head = `<button class="back" data-back="1">‹ All games</button>
    <article class="game head feature vt-hero">${splitHead(m, true)}${favRow(m)}
    <div class="gbody"><div class="gmeta" style="margin:0"><span>${soc(m) ? `${esc(m.home)} v ${esc(m.away)}` : `${esc(m.away)} @ ${esc(m.home)}`}</span><span>${started(m)?'<span class="live">Betting closed</span>':esc(dayKey(m.commence_time))+' · '+esc(timeStr(m.commence_time))}</span></div></div></article>` + roomRow(m);
  const nfl = sportId(m)==='nfl', pop = popular();
  if (S.cat==='Preview') return head + previewTab(m);
  if (S.cat==='Info' && nfl) return head + xGameInfo(m);
  if (S.cat==='Streaks') return head + xStreaks(m);
  const byMarket = new Map();
  for (const o of S.outs){
    const inCat = S.cat==='Popular' ? pop.includes(o.market_key) : category(o.market_key)===S.cat;
    if (inCat) (byMarket.get(o.market_key) ?? byMarket.set(o.market_key,[]).get(o.market_key)).push(o);
  }
  const keys = [...byMarket.keys()].sort(marketSort);
  const hasPlayers = keys.some(isPlayerKey);
  // where this game's prices come from: Kalshi (a prediction market) for the markets it lists well, the books for the rest
  const nk = S.outs.filter(o=>o.book==='Kalshi').length, srcs = soc(m) ? [...new Set(S.outs.map(o=>/^(Kalshi|Polymarket)$/.test(o.book) ? o.book : 'US sportsbooks'))].sort().join(', ').replace(/, ([^,]*)$/, ' and $1') : nk && nk === S.outs.length ? 'Kalshi' : nk ? 'Kalshi and US sportsbooks' : 'US sportsbooks';
  const updated = m.props_updated_at || nk || (soc(m) && S.outs.length) ? `<div class="src">Prices from ${srcs}${m.props_updated_at ? ` · props updated ${ago(m.props_updated_at)}` : ''} · ${S.outs.length.toLocaleString()} odds</div>` : '';
  let html = head + (nfl ? xInfoStrip(m) : '') + updated + (S.gameNote ? `<div class="notice">${esc(S.gameNote)}</div>` : '') + (S.cat==='Popular' ? stkTop(m) : '');
  if (hasPlayers) html += `<input class="search" id="q" type="search" placeholder="Search players" value="${esc(S.q)}" aria-label="Search players">`;
  const hasMain = keys.some(k=>FEATURED.includes(k));
  const parts = keys.map((k,i)=>renderMarket(k, byMarket.get(k), FEATURED.includes(k) || (soc(m) && i < 3) || !!S.q)).filter(Boolean);
  if (parts.length) html += parts.join('') + (['Popular','Game Lines'].includes(S.cat) && !S.q ? lineMoves(m) : '');
  else if (S.gameLoading) html += '<div aria-hidden="true">' + [0,1,2].map(()=>'<div class="skmk"><span class="sk" style="width:110px"></span><div class="g"><span class="sk" style="height:46px;border-radius:12px"></span><span class="sk" style="height:46px;border-radius:12px"></span></div></div>').join('') + '</div>';
  else html += `<div class="empty">${S.q ? 'No players match “'+esc(S.q)+'”.' : 'No markets in this section yet.'}</div>`;
  if (S.gameLoading && parts.length) html += '<div class="loading small">Refreshing props…</div>';
  if (soc(m)) return html + '<p class="disclaimer">Match, goals and half bets count 90 minutes plus stoppage time, not extra time or penalties. Each pick settles where its price came from: on Kalshi’s or Polymarket’s own result, or on ESPN’s box score for a sportsbook price. If a player doesn’t play, the stake is refunded.</p>';
  return html + `<p class="disclaimer">Lines a game can’t be settled on are not offered. ${['nba','ncaab','nhl','mlb'].includes(sportId(m)) ? 'Bets on players who don’t play are refunded.' : 'Bets on players who don’t record a stat are refunded.'}${sportId(m)==='nhl' ? ' Moneyline, puck line and totals include overtime and the shootout.' : ''}</p>`;
}

function betTitle(x){
  if (x.outcome_id == null){ // legacy home/away bets
    const label = x.pick==='home'?x.home:x.pick==='away'?x.away:'Draw';
    return { sel: label, market: 'Moneyline' };
  }
  const o = { market_key:x.market_key, label:x.sel_label, player:x.sel_player, point:x.sel_point };
  return { sel: fullSel(o), market: isLive(x) ? liveName(S.liveO?.get(x.outcome_id) || (S.byId.get(x.outcome_id))) : marketTitle(x.market_key, sportId(x)) };
}
const legNow = (l, x) => { if (x.status!=='pending') return ''; const s = legLive({ ...l, legStatus:l.status }); return s.k==='pre' || ['won','lost','void'].includes(l.status) ? '' : ` <small class="lvs sw-${swCls(s)}">· ${esc(s.text)}</small>`; };
// 3C: chance the live bet hits, then and now, and its Kalshi price since the bet
function liveBetBox(x){
  const o = S.liveO?.get(x.outcome_id); if (!o) return '';
  const then = 1/Number(x.odds), now = pMid(o), d = Math.round((now - then)*100);
  const ch = S.bchart?.[o.ext], since = new Date(x.created_at).getTime()/1000 - 60;
  let svg = '';
  const pts = (ch?.pts || []).filter(p=>p[0] >= since).map(([t, v])=>[t, o.side==='no' ? 1 - v : v]);
  if (pts.length >= 2){
    pts.push([Date.now()/1000, now]);
    const W = 300, H = 70, t0 = pts[0][0], t1 = pts.at(-1)[0], X = t => 2 + (t - t0)/((t1 - t0) || 1)*(W - 4), Y = v => 4 + (1 - v)*(H - 8);
    svg = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Chance this bet hits since you placed it: from ${Math.round(then*100)}% to ${Math.round(now*100)}%">
      <line x1="0" x2="${W}" y1="${Y(then)}" y2="${Y(then)}" stroke="var(--muted)" stroke-dasharray="3 4" vector-effect="non-scaling-stroke"/>
      <polyline points="${pts.map(([t, v])=>`${X(t).toFixed(1)},${Y(v).toFixed(1)}`).join(' ')}" fill="none" stroke="var(${now >= then ? '--accent-ink' : '--danger'})" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>
      <small>Dashed: the chance when you bet</small>`;
  } else if (ch) svg = '<small>The chart fills in as the price moves.</small>';
  return `<div class="lbet"><div class="h"><small>CHANCE IT HITS</small><b>${Math.round(now*100)}%</b></div>
    <small>${Math.round(then*100)}% when you bet · ${d===0 ? 'no change' : `${d>0?'▲':'▼'} ${Math.abs(d)} point${Math.abs(d)===1?'':'s'}`} · from ${kal(o) ? 'Kalshi’s' : esc(o.book)+'’s'} price</small>${svg}</div>`;
}
async function loadBetChart(x){
  const o = S.liveO?.get(x.outcome_id); if (!o || !kal(o)) return;
  const c = (S.bchart ??= {})[o.ext]; if (c && Date.now() - c.at < 60000) return;
  try { const { data } = await sb.functions.invoke('live', { body: { action:'chart', ticker:o.ext } }); if (data?.pts) S.bchart[o.ext] = { at:Date.now(), pts:data.pts }; } catch {}
}
function renderBets(){
  const b = S.bets;
  const settled = b.filter(isDone);
  const pl = settled.reduce((a,x)=>a+Number(x.payout)-Number(x.stake),0);
  const pending = b.filter(x=>x.status==='pending').reduce((a,x)=>a+Number(x.stake),0);
  const stats = `<div class="stats">
    <div class="stat"><b>${money(pending)}</b><small>Open stakes</small></div>
    <div class="stat"><b>${winPct(wlt(settled))}%</b><small>Win rate</small></div>
    <div class="stat"><b class="${pl>0?'pos':pl<0?'neg':''}">${sp(pl)}</b><small>Settled P/L</small></div></div>`;
  const startLine = `<div class="startedw">Started with ${money(S.player?.starting_balance ?? 100)}</div><a class="card lblink" href="#lab"><span><b>Strategy Lab</b><small>Write a rule and see how it would have done on past games</small></span><i aria-hidden="true">›</i></a>`;
  const reset = `<button class="reset" id="resetAll">Reset bets &amp; stats</button>`;
  const games = '<br><button class="btn ghost" data-tab="games">Today’s games ›</button>';
  if (!b.length) return stats + startLine + `<div class="empty"><b>No bets yet</b>Tap any odds on the Games tab to start a slip.${games}</div>`;
  const nOpen = b.filter(x=>x.status==='pending').length, f = S.bfilter || 'all';
  const shown = xTagFilter(f==='open' ? b.filter(x=>x.status==='pending') : f==='settled' ? b.filter(x=>x.status!=='pending') : b);
  const seg = `<div class="seg">${[['open',`Open (${nOpen})`],['settled',`Settled (${b.length-nOpen})`],['all',`All (${b.length})`]].map(([k,n])=>`<button data-bfilter="${k}" class="${f===k?'on':''}">${n}</button>`).join('')}</div>`;
  const head = yRecapBanner() + `<div class="bsum">${stats}${seg}</div>` + startLine;
  if (!shown.length) return head + `<div class="empty">${f==='open'?`<b>No open bets</b>Everything you’ve placed has settled.${games}`:'<b>No settled bets yet</b>Bets settle on their own after each game.'}</div>` + reset;
  const kv = (k, v) => `<div class="kv"><span>${k}</span><b>${v}</b></div>`;
  return head + (f==='open' ? '' : closeSum()) + (f==='settled' ? '' : xProjected() + yourFutures()) + xTagChips() + shown.map(x=>{
    const stake = Number(x.stake), id = String(x.id), open = S.openBets.has(id);
    const cpl = Number(x.payout)-stake;
    const res = x.cashed ? [(cpl>=0?'+':'−')+money(Math.abs(cpl)), 'Cashed out'] : x.status==='won' ? ['+'+money(Number(x.payout)-stake), 'Won'] : x.status==='lost' ? ['−'+money(stake), 'Lost']
              : x.status==='void' ? [money(x.payout), 'Refunded'] : [money(stake*x.odds), 'To return'];
    let title, sub, detail;
    if (x.legs){
      const sels = x.legs.map(l=>fullSel({market_key:l.market_key,label:l.sel_label,player:l.sel_player,point:l.sel_point}));
      title = `${x.legs.length}-Pick Parlay <i>${fmtOdds(x.odds)}</i>`; sub = esc(sels.join(' · '));
      detail = xParlayTrack(x) + x.legs.map((l,i)=>`<div class="pl"><span class="dot ${esc(l.status)}"></span><span><b>${esc(sels[i])}</b> ${fmtOdds(l.odds)} <small>· ${esc(marketTitle(l.market_key, sportId(l)))} · ${esc(vs(l))}</small>${legNow(l, x)}</span></div>`).join('')
        + kv('Stake', money(stake)) + (x.cashed ? kv('Cashed out for', money(x.payout)) : '') + (x.status==='pending' ? '<p style="margin:6px 0 0">Settles when every pick is decided. One miss loses the parlay; void picks drop out.</p>' : '');
    } else {
      const t = betTitle(x);
      title = `${esc(t.sel)} <i>${fmtOdds(x.odds)}</i>`; sub = isFut(x) ? esc(x.home || t.market) : `${esc(t.market)} · ${esc(vs(x))}`;
      const when = x.result && uf(x) ? esc(ufResult(x)) : x.result && (ck(x) || tn(x)) ? esc(S.matches.find(q=>q.id===x.match_id)?.info?.note || (x.result==='draw' ? 'Match drawn' : `${nick(x.result==='home' ? x.home : x.away)} won`)) : x.result ? `Final: ${esc(nick(x.away))} ${x.away_score}, ${esc(nick(x.home))} ${x.home_score}`
                 : x.commence_time ? (isFut(x) ? esc(new Date(x.commence_time).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'})) : new Date(x.commence_time)>new Date() ? esc(dayKey(x.commence_time))+' · '+timeStr(x.commence_time) : 'In progress') : '';
      const note = x.status==='pending' && x.result ? 'Final score is in. Waiting for official stats to settle.' : x.status==='pending' ? (isFut(x) ? 'Settles when the result is official.' : isLive(x) ? (kal(S.liveO?.get(x.outcome_id)) ? 'Settles on Kalshi’s result for this market.' : S.liveO?.get(x.outcome_id)?.book==='Polymarket' ? 'Settles on Polymarket’s result for this market.' : 'Settles on the final box score.') : gf(x) ? 'Settles on the official result.' : 'Settles automatically after the game.') : '';
      detail = (isLive(x) && x.status==='pending' ? liveBetBox(x) : '') + (isFut(x) ? kv('Market', esc(x.home || 'Futures')) : gfField(x) ? kv('Tournament', esc(x.home)) : kv(uf(x) ? 'Fight' : homeFirst(x) ? 'Match' : 'Game', homeFirst(x) ? `${esc(x.home)} v ${esc(x.away)}` : `${esc(x.away)} @ ${esc(x.home)}`)) + (when ? kv(x.result ? (ck(x) || uf(x) || tn(x) ? 'Result' : 'Score') : isFut(x)? (gf(x) ? 'Betting until' : 'Decided by') : ck(x) || uf(x) || tn(x) || gf(x) ? 'Starts' : 'Kickoff', when) : '') + kv('Stake', money(stake))
        + (x.status==='pending' ? kv('To win', money(stake*x.odds-stake)) : x.cashed ? kv('Cashed out for', money(x.payout)) : x.status==='won' ? kv('Returned', money(x.payout)) : '') + (note ? `<p style="margin:6px 0 0">${note}</p>` : '');
    }
    return `<div class="bc st-${esc(x.status)} ${xTrack(x)} ${x.legs?'pcard':''} ${open?'open':''}">
      <button class="bch" data-bet="${esc(id)}" aria-expanded="${open}">
        <span class="bt"><b>${title}</b><small>${sub}</small></span>
        <span class="res ${esc(x.status)}"><b>${res[0].replace('.00','')}</b><small>${res[1]}</small></span></button>${x.cashed ? `<span class="cstamp ${cpl >= 0 ? 'up' : 'dn'} ${S.justCashed===id ? 'slam' : ''}" aria-hidden="true">CASHED OUT<br>${cpl >= 0 ? '+' : '−'}${money(Math.abs(cpl))}</span><div class="clv"><span class="xpill">CASHED OUT · ${money(x.payout)}</span></div>` : ''}${xLiveLine(x)}${futLine(x)}${cashLine(x)}${xNoteLine(x)}${xCloseLine(x)}${swLine(x)}${xMyRx(x)}
      <div class="bcd">${detail}${open ? swChart(x) : ''}<button class="share" data-share="${esc(id)}">Share</button><button class="share" data-note="${esc(id)}">${x.note || x.tags?.length ? 'Edit note' : 'Add note'}</button></div></div>`;
  }).join('') + reset;
}

// ----- bad beat replay: the bet's chance to win through the game (NBA, BetSim model, worked out after it settles) -----
const swOf = x => !x.cashed && (x.status==='won' || x.status==='lost') ? X.sw?.[String(x.id)] : null;
const isBadBeat = x => { const v = swOf(x); return !!v && x.status==='lost' && v.hi >= .9; };
const isComeback = x => { const v = swOf(x); return !!v && x.status==='won' && v.lo < .1; };
// the chart's clock per sport: marks along the bottom, how often the model looked, and a moment in words
const SW_AX = { nba:[[[12,'Q2'],[24,'Q3'],[36,'Q4']],'Tip','2 minutes of game time'], ncaab:[[[20,'2nd half']],'Tip','2 minutes of game time'], nhl:[[[20,'P2'],[40,'P3']],'Start','3 minutes of game time'], nfl:[[[15,'Q2'],[30,'Q3'],[45,'Q4']],'Kickoff','5 minutes of game time'],
  soccer:[[[48,'Half-time']],'Kickoff','3 minutes'], mlb:[[[60,'4th'],[120,'7th']],'1st inning','half inning'] }; SW_AX.ncaaf = SW_AX.nfl;
const swSp = x => sportId(matchOf((x.legs || [x])[0])), inTh = n => n + (n===1 ? 'st' : n===2 ? 'nd' : n===3 ? 'rd' : 'th');
const swAt = (x, m) => { const sp = swSp(x); return sp==='mlb' ? `in the ${inTh(Math.max(1, Math.ceil(m/20)))} inning` : sp==='soccer' ? (m <= 48 ? `at ${Math.min(45, m)}′` : `at ${Math.min(90, m - 3)}′`) : `at ${m}′`; };
function swLine(x){
  const v = swOf(x); if (!v) return '';
  const t = isBadBeat(x) ? `Bad beat · was ${Math.round(v.hi*100)}% to win ${swAt(x, v.hi_at)}` : isComeback(x) ? `Comeback · was down to ${Math.max(1, Math.round(v.lo*100))}% ${swAt(x, v.lo_at)}` : '';
  return t ? `<div class="clv"><span class="xpill ${isBadBeat(x) ? 'swbad' : 'swgood'}">${t}</span></div>` : '';
}
function swChart(x){
  const v = swOf(x), pts = v?.series; if (!pts?.length) return '';
  const W=334, H=120, top=10, bot=20, left=38, end = Math.max(1, pts.at(-1)[0]), X_ = m => left + (m/end)*(W-left-4), Y = c => top + (1-c)*(H-top-bot);
  const d = pts.map((q,i)=>(i?'L':'M')+X_(q[0]).toFixed(1)+','+Y(q[1]).toFixed(1)).join(' ');
  const mark = (m, c, lab) => `<circle cx="${X_(m).toFixed(1)}" cy="${Y(c).toFixed(1)}" r="5" style="fill:var(--text);stroke:var(--card);stroke-width:2"/><text x="${Math.min(W-4, Math.max(left+4, X_(m))).toFixed(1)}" y="${(c > .5 ? Y(c)+17 : Y(c)-9).toFixed(1)}" font-size="11" font-weight="700" text-anchor="middle" style="fill:var(--text);stroke:var(--card);stroke-width:4px;paint-order:stroke">${lab}</text>`;
  const grid = [0, .5, 1].map(c=>`<line x1="${left}" x2="${W-4}" y1="${Y(c)}" y2="${Y(c)}" style="stroke:var(--line)${c===.5 ? ';stroke-dasharray:3 3' : ''}"/><text x="${left-6}" y="${Y(c)+4}" font-size="11" text-anchor="end" style="fill:var(--muted)">${c*100}%</text>`).join('');
  const ax = SW_AX[swSp(x)] || SW_AX.nba, qs = ax[0].filter(q=>q[0] < end).map(([m, t])=>`<text x="${X_(m)}" y="${H-5}" font-size="11" text-anchor="middle" style="fill:var(--muted)">${t}</text>`).join('') + `<text x="${left}" y="${H-5}" font-size="11" style="fill:var(--muted)">${ax[1]}</text>`;
  const key = isBadBeat(x) ? mark(v.hi_at, v.hi, Math.round(v.hi*100)+'%') : isComeback(x) ? mark(v.lo_at, v.lo, Math.max(1, Math.round(v.lo*100))+'%') : '';
  return `<div class="swrep"><b>Chance to win through the game</b><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Chance to win: high ${Math.round(v.hi*100)}% ${swAt(x, v.hi_at)}, low ${Math.round(v.lo*100)}% ${swAt(x, v.lo_at)}, final ${x.status==='won' ? 'won' : 'lost'}.">${grid}${qs}
    <path d="${d}" fill="none" style="stroke:var(--up);stroke-width:2;stroke-linejoin:round"/>${key}</svg><small>BetSim model estimate every ${ax[2]}, from the score and box score then.</small></div>`;
}

// ---------- graphs ----------
const signedMoney = n => (n>0?'+':n<0?'−':'')+money(Math.abs(n)).replace('.00','');
// ----- graph extras: callouts, projected range, luck, close trend, profit by type -----
const gTime = x => new Date(x.settled_at || x.commence_time || x.created_at).getTime();
// ----- Coin-Flip Bot: a real account that bets $2 on a random side of every game's spread. Its history is never backfilled. -----
document.addEventListener('pointerdown', e=>{
  const c = e.target.closest('#chart'); if (!c) return;
  const move = ev => { const r = c.getBoundingClientRect(), f = (ev.clientX - r.left)/r.width;
    setScrub(Math.round((f*S.G.W - 14)/(((S.G.PW || S.G.W)-28)/(S.G.pts.length-1)))); };
  S.dragging = true; move(e); c.setPointerCapture?.(e.pointerId);
  const up = () => { S.dragging = false; c.removeEventListener('pointermove', move); c.removeEventListener('pointerup', up); c.removeEventListener('pointercancel', up); };
  c.addEventListener('pointermove', move); c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
});

function renderProfile(){
  const used = S.sync?.requests_remaining ? `<p class="disclaimer">Odds API requests left this month: ${Number(S.sync.requests_remaining).toLocaleString()}</p>` : '';
  const theme = store.get('betsim_theme') || 'dark', back = `<button class="back" data-ppage="">‹ Profile</button>`;
  const pg = S.ppage;
  if (XPAGES[pg]) return XPAGES[pg][0]();
  if (pg==='account') return back + `<div class="card">
      <div class="muted small">Display name</div>
      <input class="name" id="nameIn" maxlength="24" value="${esc(S.player?.name)}">
      <button class="btn ghost" id="saveName">Save name</button></div>` + accountCards('login');
  if (pg==='move') return back + accountCards('move');
  if (pg==='notify') return back + pushCard();
  if (pg==='look') return back + `<div class="card"><div class="lmh"><span>Appearance</span></div>
      <div class="seg"><button data-theme-set="light" class="${theme==='light'?'on':''}">Light</button><button data-theme-set="dark" class="${theme==='dark'?'on':''}">Dark</button><button data-theme-set="auto" class="${theme==='auto'?'on':''}">Match phone</button></div></div>`;
  if (pg==='sound') return back + `<div class="card"><div class="lmh"><span>Sound</span></div>
      <div class="swrow" style="border-top:0"><div><b>Sound effects</b><small>Picks, placing a bet, wins and losses, odds changes, the bankroll counting, and a kickoff whistle</small></div><button class="sw ${SND.on?'on':''}" role="switch" aria-checked="${SND.on}" aria-label="Sound effects" data-sound="${SND.on?'off':'on'}"><i></i></button></div>
      <div class="muted small" style="margin-top:10px">Volume</div>
      <div class="seg">${[['low','Low'],['med','Medium'],['high','High']].map(([k,n])=>`<button data-vol="${k}" class="${SND.vol===k?'on':''}" ${SND.on?'':'disabled'}>${n}</button>`).join('')}</div>
      <p class="muted small" style="margin:10px 0 0">Your phone’s silent switch and volume buttons also apply.</p></div>
    <div class="card"><div class="lmh"><span>Vibration</span></div>
      <div class="swrow" style="border-top:0"><div><b>Vibrations</b><small>Adding a pick, placing a bet, odds changes, scores in games you bet on, picks hitting, wins and losses, and dragging charts</small></div><button class="sw ${HAP.on?'on':''}" role="switch" aria-checked="${HAP.on}" aria-label="Vibrations" data-hap="${HAP.on?'off':'on'}"><i></i></button></div>
      ${HAP.vib || HAP.ios ? '' : '<p class="muted small" style="margin:10px 0 0">This browser can’t vibrate the phone.</p>'}</div>`;
  if (pg==='odds') return back + `<div class="card"><div class="lmh"><span>Odds format</span></div>
      <div class="seg"><button data-fmt="american" class="${S.fmt==='american'?'on':''}">American (+150)</button><button data-fmt="decimal" class="${S.fmt==='decimal'?'on':''}">Decimal (2.50)</button></div>
      <p class="muted small" style="margin:10px 0 0">American: +150 wins $150 on a $100 bet; −150 means bet $150 to win $100. Decimal: your stake × the number is the total returned.</p></div>`;
  if (pg==='reset') return back + `<div class="card"><div class="muted small">Balance</div>
      <div class="cond" style="font-size:36px;margin:2px 0 12px">${money(S.player?.balance ?? 0)}</div>
      <p class="muted small" style="margin:0 0 12px">Started with ${money(S.player?.starting_balance ?? 100)}. Starting over deletes every bet and resets your stats. Your profile will show that you reset.</p>
      <button class="btn ghost" id="resetAll" style="color:var(--danger)">Start over</button></div>`;
  const row = (k, label, val, cls='') => `<button class="srow ${cls}" data-ppage="${k}"><span>${label}</span><small>${esc(val)}</small><i aria-hidden="true">›</i></button>`;
  const n = ['kickoff','settled','lines','social'].filter(k=>S.push[k]).length, name = S.player?.name || 'Player';
  return `<div class="who"><span class="av" aria-hidden="true">${esc(name.slice(0,1).toUpperCase())}</span><div><b>${esc(name)}</b><small>${S.login ? '@'+esc(S.login) : 'Not signed in'} · ${S.bets.length} bet${S.bets.length===1?'':'s'}</small></div></div>
    ${wagCard(myWagered())}${engProfile(row)}<div class="list">${row('account','Account', S.login || 'Set up sign-in')}${row('move','Move to another phone','')}</div>
    ${xProfileRows(row)}
    <div class="list">${row('explain','Explain the bets', EX.on ? 'On' : 'Off')}${row('notify','Notifications', n ? n+' on' : 'Off')}${row('sound','Sound & vibration', (SND.on ? ({low:'Low',med:'Medium',high:'High'})[SND.vol] : 'Sound off') + (HAP.on ? '' : ' · no vibration'))}${row('look','Appearance', theme==='auto'?'Match phone':theme==='light'?'Light':'Dark')}${row('odds','Odds format', S.fmt==='american'?'American':'Decimal')}</div>
    <div class="list">${row('reset','Balance & start over', money(S.player?.balance ?? 0))}</div>
    <p class="disclaimer">Play money only. Player ID: ${pid.slice(0,8)}…</p>${used}`;
}

const CHEV_DN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9.5l6 6 6-6"/></svg>';
const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
// what the sport menu says under each sport: live games, then how many games and when
function sportLine(id){
  const ms = S.matches.filter(m=>sportId(m)===id), live = ms.filter(m=>gameState(m).state==='in').length;
  const up = ms.filter(m=>gameState(m).state==='pre').sort((a,b)=>new Date(a.commence_time)-new Date(b.commence_time));
  if (!up.length) return live ? `${live} live now` : 'No games on the board yet';
  const today = dayKey(Date.now()), first = dayKey(up[0].commence_time), last = dayKey(up.at(-1).commence_time);
  const nFirst = up.filter(m=>dayKey(m.commence_time)===first).length;
  const lead = live ? `${live} live · ` : '';
  if (first===today) return lead + `${nFirst} game${nFirst===1?'':'s'} today` + (up.length > nFirst ? ` · ${up.length} on the board` : '');
  return lead + `${up.length} game${up.length===1?'':'s'} · ${first}${last!==first ? ' to '+last : ''}`;
}
function openSportMenu(){
  const el = $('#smenu'), b = $('#sportBtn'); if (!el || !b) return;
  S.smenu = true; b.setAttribute('aria-expanded','true'); const top = Math.round(b.getBoundingClientRect().bottom + 8); // eleven sports don't fit a small phone: the list scrolls
  el.innerHTML = `<div class="box" role="menu" aria-label="Sport" style="top:${top}px;max-height:calc(100dvh - ${top + 12}px)"><button role="menuitemradio" aria-checked="${!!S.top}" class="${S.top?'on':''}" data-top="1"><span><b class="cond">Top games</b><small>Every sport · game of the day</small></span>${S.top ? CHECK : ''}</button>${Object.entries(SPORTS).map(([id, sp])=>
    `<button role="menuitemradio" aria-checked="${!S.top && id===S.sport}" class="${!S.top && id===S.sport?'on':''}" data-sport="${id}"><span><b class="cond">${esc(sp.menu)}</b><small>${esc(sportLine(id))}</small></span>${!S.top && id===S.sport ? CHECK : ''}</button>`).join('')}</div>`;
  el.classList.add('open');
  el.querySelector('button.on')?.focus();
}
function closeSportMenu(refocus){
  if (!S.smenu) return; S.smenu = false;
  $('#smenu')?.classList.remove('open'); $('#sportBtn')?.setAttribute('aria-expanded','false');
  if (refocus) $('#sportBtn')?.focus();
}
async function setSport(id){
  closeSportMenu();
  if (!SPORTS[id]) return;
  if (location.hash) history.replaceState(null,'',location.pathname);
  const same = id===S.sport && !S.top;
  S.top = false; S.sport = id; store.set('betsim_sport', id); S.game = null; S.tab = 'games'; S.gview = 'games'; S.day = 'All'; S.cat = 'Popular'; S.futOpen = null;
  if (!same) fadeView();
  render(); window.scrollTo(0,0); $('#sportBtn')?.focus();
  if (college(id)) loadRanks(id).then(n=>{ if (n && S.sport===id) render(); });
  if (await loadTeams(id)) render();
}
function render(){
  wantFut(); if (S.tab==='bets') loadPart('stats').catch(()=>{});
  document.querySelectorAll('nav.tabs button').forEach(b=>b.classList.toggle('on', b.dataset.tab===S.tab));
  const pickSport = S.tab==='games' && !S.game;
  if (pickSport) $('#pageTitle').innerHTML = `<button class="sportbtn" id="sportBtn" aria-haspopup="true" aria-expanded="${!!S.smenu}" aria-label="${esc(S.top ? 'Top games' : SP().menu)}. Change sport">${esc(S.top ? 'TOP GAMES' : SP().label)}${CHEV_DN}</button>`;
  else $('#pageTitle').textContent = S.tab==='bets' ? (S.bview==='lab' ? 'STRATEGY LAB' : 'MY BETS') : S.tab==='messages' ? 'MESSAGES' : S.tab==='discover' ? 'DISCOVER' : S.tab==='profile' ? ({account:'ACCOUNT',move:'MOVE PHONES',notify:'NOTIFICATIONS',look:'APPEARANCE',sound:'SOUND & VIBRATION',odds:'ODDS FORMAT',reset:'BALANCE'}[S.ppage] || XPAGES[S.ppage]?.[2] || 'PROFILE') : S.game ? (ck(S.game) || tn(S.game) ? 'MATCH' : uf(S.game) ? 'FIGHT' : gfField(S.game) ? 'TOURNAMENT' : 'GAME') : 'GAME DAY';
  $('#eyebrow').textContent = pickSport && S.top ? 'Play money · All sports' : pickSport ? (S.day!=='All' ? 'Play money · '+S.day : 'Play money · Tap to switch') : S.tab==='games' && S.game ? SPORTS[sportId(S.game)].label+' · Play money' : S.tab==='profile' ? (S.player?.name || 'Play money') : 'Play money';
  if (S.booted) $('#pbar').classList.toggle('on', !!(S.game && S.gameLoading));
  const nOpen = S.bets.filter(x=>x.status==='pending').length, ob = $('#openBadge'); ob.textContent = nOpen; ob.classList.toggle('show', nOpen>0);
  const nMsg = Number(X.inbox?.unread || 0), mb = $('#msgBadge'); mb.textContent = nMsg; mb.classList.toggle('show', nMsg>0);
  renderChips();
  const focused = document.activeElement?.id === 'q';
  const vkey = viewKey(), same = vkey === S.lastView, keep = same ? keepRows() : null, y0 = scrollY; S.lastView = vkey;
  $('#view').innerHTML = S.tab==='games' ? exBar() + (S.game ? renderGame() : S.top ? renderTopGames() : S.gview==='futures' ? renderFutures() : renderGames()) : S.tab==='discover' ? (S.dview==='top' ? renderDisc() : '<button class="back" data-dview="top">‹ Discover</button>' + (S.dview==='leaders' ? renderLeaders() : S.dview==='popular' ? renderPopular() : renderMovers())) : S.tab==='messages' ? renderMessages() : S.tab==='bets' ? (S.bview==='lab' ? partOr('stats', () => partOr('labrule', () => partOr('lab', () => renderLab()))) : S.bview==='graphs' ? partOr('stats', () => renderGraphs()) : S.bview==='sweat' ? renderSweat() : S.bview==='insights' ? (store.set('betsim_seen_ins','1'), partOr('stats', () => renderInsightsTab())) : S.bview==='feed' ? renderFeed() : S.bview==='cash' ? partOr('stats', () => renderCashTab()) : renderBets()) : renderProfile();
  if (keep) keepRows(keep);
  if (same && Math.abs(scrollY - y0) > 1) window.scrollTo(0, y0);
  if (focused) { const q=$('#q'); q.focus({ preventScroll:true }); q.setSelectionRange(q.value.length, q.value.length); }
  try { hiSync(); stripeSync(); exTick(); } catch {}
}
// which screen is showing: a redraw of the same screen keeps its scroll positions, a new screen starts at the top
function viewKey(){ return [S.tab, S.top, S.game?.id, S.ppage, S.gview, S.futOpen, S.futPick, S.futTeamPg, S.dview, S.bview, S.labAt, X.dmWith, X.lgTab].join('|'); }
// sideways-scrolling rows inside the view are rebuilt on each redraw; note where each was scrolled to, then put it back
function keepRows(saved){
  const v = $('#view'), rows = [...v.querySelectorAll('.ichips,.lstrip,.dmq,.fgrp,.tagrow,.plchips,.plladder,.stkscroll,[data-keepx]')];
  const key = (el, i) => el.id || el.className + '#' + rows.filter(r => r.className === el.className).indexOf(el);
  if (!saved) return rows.filter(el => el.scrollLeft > 0).map(el => [key(el), el.scrollLeft]);
  const m = new Map(saved); rows.forEach(el => { const x = m.get(key(el)); if (x) el.scrollLeft = x; });
}
// redraws that come from timers and background loads wait until the finger is off the screen and scrolling has stopped,
// so the page doesn't move under the player; they also skip if the player has moved to another screen meanwhile
S.touchAt = 0; S.touching = false;
addEventListener('touchstart', ()=>{ S.touching = true; S.touchAt = Date.now(); }, { passive:true });
addEventListener('touchend', ()=>{ S.touching = false; S.touchAt = Date.now(); }, { passive:true });
addEventListener('touchcancel', ()=>{ S.touching = false; S.touchAt = Date.now(); }, { passive:true });
addEventListener('scroll', ()=>{ S.touchAt = Date.now(); }, { passive:true });
function softRender(onlyFor){
  if (onlyFor != null && onlyFor !== viewKey()) return;
  clearTimeout(S.softT);
  if (S.touching || Date.now() - S.touchAt < 700){ S.softT = setTimeout(()=>softRender(onlyFor), 400); return; }
  render();
}

