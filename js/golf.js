'use strict';
// ================= golf =================
// Tournaments and TGL team matches come from the golf function (Kalshi's prices, then Polymarket's for what Kalshi doesn't list). A
// tournament is one row: home is its name, away the tour. Its markets are lists of golfers, so it has a page of its own instead of two
// teams and a line. In play the live function's prices take over, and ESPN's leaderboard (golf_board) is written by the server every minute.
const gf = m => sportId(m)==='golf';
const GF_TOURS = ['PGA Tour', 'DP World Tour', 'LIV Golf', 'LPGA Tour', 'Korn Ferry Tour', 'Champions Tour'];
const gfField = m => !!m && GF_TOURS.includes(m.away); // also for a bet's pick that doesn't carry its sport (a friend's, a cash out)
NAMES_SP.golf = { h2h:'Match winner', golf_winner:'Winner', golf_top5:'Top 5 finish', golf_top10:'Top 10 finish', golf_top20:'Top 20 finish', golf_top40:'Top 40 finish', golf_cut:'Make the cut', golf_h2h:'Matchups', golf_playoff:'Playoff',
  golf_hio:'Hole-in-one', golf_albatross:'Albatross', golf_winscore:'Winning score', golf_margin:'Winning margin', golf_region:'Where the winner is from', golf_cutline:'Cut line', golf_lowscore:'Lowest round', golf_underpar:'Golfers under par', golf_bogeyfree:'Bogey-free rounds' };
for (const r of [1, 2, 3, 4]){ Object.assign(NAMES_SP.golf, { [`golf_h2h_r${r}`]:`Round ${r} matchups`, [`golf_score_r${r}`]:`Round ${r} score`, [`golf_eagle_r${r}`]:`Eagle in round ${r}`, [`golf_r${r}_lead`]:`Leader after round ${r}` }); for (const n of [5, 10, 20]) NAMES_SP.golf[`golf_r${r}_top${n}`] = `Top ${n} after round ${r}`; }
CATS_SP.golf = []; POPULAR_SP.golf = ['h2h'];
// the TGL clubs, by ESPN's abbreviations and colours
addTeams([['Atlanta Drive GC','ATL','E4002B','DBDBDB','Atlanta'],['Boston Common Golf','BOS','004203','AFFF1B','Boston'],['Jupiter Links Golf Club','JUP','1E3A4B','BA0C2F','Jupiter'],['Jupiter Links GC','JUP','1E3A4B','BA0C2F','Jupiter'],['Los Angeles Golf Club','LA','1A1A1A','FFF4E5','Los Angeles'],
  ['Motor City Golf Club','MC','0A0941','FFFFFF','Motor City'],['New York Golf Club','NY','0B0032','277EFC','New York'],['The Bay Golf Club','BAY','28443F','89BFB6','The Bay']].map(([d, a, c, c2, s])=>({ d, l:'', n:'', s, a, c, c2 })));

// ---------- state ----------
function gfState(m){
  const i = m.info || {}, state = m.status!=='open' || i.state==='post' ? 'post' : started(m) ? 'in' : 'pre', wait = state==='in' && (!i.state || i.state==='pre');
  return { gf:true, state, wait, as: i.a==null ? NaN : Number(i.a), hs: i.h==null ? NaN : Number(i.h), detail: state==='post' ? 'Final' : wait ? 'About to start' : i.detail || 'Live' };
}
const gfDay = (t, o = {}) => new Date(t).toLocaleDateString(undefined, { month:'short', day:'numeric', ...o });
// "Nov 19 – 22": the first tee time here, and the last day as ESPN dates it (midnight in New York)
const gfDates = m => { const e = m.info?.ends; if (!e) return dayKey(m.commence_time); const a = new Date(m.commence_time), z = new Date(new Date(e).getTime() + 12*3600e3); return `${gfDay(a)} – ${a.getMonth()===z.getMonth() ? z.getDate() : gfDay(z)}`; };
const gfSrc = L => { const b = [...new Set(L.map(o=>/^kalshi$/i.test(o.book) ? 'Kalshi' : o.book))].sort(); return b.join(' and '); };
const gfPct = o => { const c = 100/Number(o.price); return c < 1.5 ? 'about 1%' : Math.round(c)+'%'; };
const gfPar = p => p==='E' ? 0 : /^[+−-]?\d+$/.test(p || '') ? Number(String(p).replace('−', '-')) : null;
const gfShow = p => String(p || '').replace('-', '−');

// ---------- leaderboards ----------
// read for the tournaments in play that you're looking at or have a bet on, at most once every 25 seconds
async function gfScores(force){
  const mine = new Set(S.bets.filter(x=>x.status==='pending').flatMap(x=>x.legs || [x]).filter(l=>gfField(l)).map(l=>gfMatch(l)?.id));
  const on = S.matches.filter(m=>gfField(m) && (started(m) || m.info?.state) && (mine.has(m.id) || S.game?.id===m.id)); if (!on.length) return; const B = S.gfb ??= {};
  const ask = on.filter(m=>force || !B[m.id] || (gfState(m).state==='in' && Date.now() - B[m.id].got > 25e3)); if (!ask.length) return;
  const { data } = await sb.from('golf_board').select('*').in('match_id', ask.map(m=>m.id));
  for (const m of ask){ const d = (data || []).find(r=>r.match_id===m.id); B[m.id] = d ? { ...d, got:Date.now() } : { rows: B[m.id]?.rows || [], names:{}, got:Date.now() }; }
}
const gfMatch = l => S.matches.find(m=>m.id===l.match_id) || S.matches.find(m=>m.home===l.home && m.away===l.away && new Date(m.commence_time) - new Date(l.commence_time)===0) || S.matches.find(m=>gf(m) && m.home===l.home && m.away===l.away);
// a golfer's line: { pos, par, thru, today, out, tee }
function gfLine(id, player){ const b = S.gfb?.[id]; if (!b?.rows?.length || !player) return null; const n = b.names?.[player] || player, r = b.rows.find(x=>x[0]===n) || b.rows.find(x=>pnorm(x[0])===pnorm(n)); return r ? { name:r[0], pos:r[1], par:r[2], thru:r[3], today:r[4], out:r[5], tee:r[6] } : null; }
const gfOut = o => ({ CUT:'Missed the cut', MDF:'Missed the second cut', WD:'Withdrew', DQ:'Disqualified', DNS:'Didn’t start' })[o] || '';
const gfThru = (r, i) => r.out ? gfOut(r.out) : r.thru==='F' ? (i?.round ? `after round ${i.round}` : 'finished') : r.thru ? `after ${String(r.thru).replace('*', '')} holes of round ${i?.round || 1}` : r.tee && new Date(r.tee) > new Date() ? `tees off ${timeStr(r.tee)}` : i?.round > 1 ? `after round ${i.round - 1}` : 'yet to start';

// ---------- how a golf bet is doing (My Bets, Sweat) ----------
function gfLeg(l){
  const m = gfMatch(l) || { ...l, status:'open' }, g = gfState(m), i = m.info || {}, clock = g.detail;
  if (!gfField(m)){
    const has = Number.isFinite(g.as) && Number.isFinite(g.hs), score = has ? `${nick(m.home)} ${g.hs} – ${nick(m.away)} ${g.as}` : `${nick(m.home)} v ${nick(m.away)}`, d = has ? (l.sel_label===m.home ? g.hs - g.as : g.as - g.hs) : null;
    if (g.wait) return { k:'pre', text:'Not started yet', close:99, w:0, score };
    if (l.market_key==='live' && g.state!=='post') return gfPrice(l, score, clock) || { k:'unk', text:'In play', close:50, w:50, score, clock };
    return d==null || g.state==='post' ? { k:'unk', text: g.state==='post' ? 'Settling' : 'In play', close:50, w:50, score, clock } : { k:'live', good:d > 0, tie:!d, text: d > 0 ? `Winning by ${d}` : d < 0 ? `Losing by ${-d}` : 'Level', close:Math.abs(d), w:Math.max(6, Math.min(100, 50 + d*8)), score, clock };
  }
  if (g.wait) return { k:'pre', text:'Not teed off yet', close:99, w:0, score:m.home };
  const b = S.gfb?.[m.id], unk = (text, score = m.home) => ({ k:'unk', text, close:50, w:50, score, clock }), lab = String(l.sel_label || ''), pr = l.market_key==='live' ? gfPrice(l, m.home, clock) : null;
  const vsm = /^(.+?) to beat (.+?)(?: in round (\d))?$/.exec(lab), who = vsm ? vsm[1] : l.sel_player, r = gfLine(m.id, who);
  if (!who || !r) return pr || unk(g.state==='post' ? 'Settling' : 'In play');
  const score = r.out ? gfOut(r.out) : `${gfShow(r.par)} ${gfThru(r, i)}`, par = gfPar(r.par), posN = Number(String(r.pos).replace('T', '')) || null, live = (good, text, w, x = {}) => ({ k:'live', good, text, w:Math.max(6, Math.min(100, w)), score, clock:'Live', ...x, close:(x.close ?? 3)*4 }); // two shots or fewer is a close call
  if (g.state==='post') return unk('Settling', score);
  const act = b.rows.filter(x=>!x[5] && x[1]), back = par!=null && act.length ? par - Math.min(...act.map(x=>gfPar(x[2]) ?? 99)) : null, s = n => `${n} shot${n===1 ? '' : 's'}`, aft = /after round (\d)$/.exec(lab), top = /^top (\d+)/.exec(lab);
  if (r.out && !/miss the cut/.test(lab)) return live(false, gfOut(r.out), 6);
  if (lab==='to win'){ const next = act.map(x=>gfPar(x[2])).sort((x, y)=>x - y)[1]; return posN===1 ? live(true, String(r.pos)[0]==='T' ? 'Tied for the lead' : `Leading by ${s(Math.max(0, next - par))}`, 80) : live(false, `${r.pos}, ${back} back`, 60 - back*8, { amber: back <= 3, close:back }); }
  if (top && (!aft || i.round<=Number(aft[1]))){ const n = Number(top[1]), at = act[n - 1], edge = at ? par - gfPar(at[2]) : null; if (!posN) return unk('In play', score);
    return posN <= n ? live(true, `${r.pos}, in the top ${n}`, 65 + Math.max(0, -(edge || 0))*8, { close:Math.abs(edge || 0) }) : live(false, `${r.pos}, ${edge} off top ${n}`, 50 - edge*8, { amber: edge <= 2, close:edge }); }
  if (/^to lead/.test(lab) && i.round<=Number(aft[1])) return posN===1 ? live(true, 'Leading', 75) : live(false, `${r.pos}, ${back} back`, 50 - back*8, { amber: back <= 2 });
  if (/ the cut$/.test(lab)){ const miss = /miss/.test(lab), cut = gfPar(i.cut); if (r.out) return live(miss, gfOut(r.out), 100); if (i.round > 2 && !r.out) return live(!miss, 'Made the cut', miss ? 6 : 100); if (cut==null || par==null || !posN) return unk('In play', score);
    const d = cut - par; return live(miss ? d < 0 : d >= 0, d > 0 ? `${s(d)} inside the cut` : d===0 ? 'On the cut line' : `${s(-d)} outside the cut`, 50 + (miss ? -d : d)*10, { close:Math.abs(d), amber: d===0 }); }
  if (vsm && !vsm[3]){ const q = gfLine(m.id, vsm[2]); if (!q || par==null || gfPar(q.par)==null) return unk('In play', score); if (q.out) return live(true, `${vsm[2].split(' ').at(-1)}: ${gfOut(q.out).toLowerCase()}`, 95); const d = gfPar(q.par) - par; return live(d > 0, d > 0 ? `Ahead by ${d}` : d < 0 ? `Behind by ${-d}` : 'Level', 50 + d*9, { tie:!d, close:Math.abs(d) }); }
  return pr || unk(`${r.pos ? r.pos + ', ' : ''}${gfShow(r.par)}`, score);
}
// a live bet: the chance Kalshi's price gives it now
function gfPrice(l, score, clock){ const o = S.liveO?.get(l.outcome_id), c = o?.active ? pMid(o) : null; return c==null ? null : { k:'live', good:c >= .5, amber:c >= .25 && c < .5, text:`${Math.round(c*100)}% to hit`, close:Math.abs(c - .5)*20, w:Math.max(6, c*100), score, clock }; }

// ---------- the Golf list ----------
const gfWin = m => { const L = gfState(m).state==='in' ? (S.liveL?.[m.id] || []).filter(o=>o.grp==='Game|Winner') : (S.lines[m.id] || []).filter(o=>o.market_key==='golf_winner'); return L.sort((a, b)=>a.price - b.price || String(a.player).localeCompare(b.player)); };
const gfRow = (o, name, sub, pos) => `<div class="gfr">${pos!=null ? `<span class="gfp">${esc(pos)}</span>` : ''}<span class="gfn"><b>${esc(name)}</b>${sub ? `<small>${sub}</small>` : ''}</span>${o ? oddBtn(o) : '<span class="gfx" aria-label="Not on sale">–</span>'}</div>`;
const gfMeta = m => [m.info?.course, m.info?.place].filter(Boolean).join(' · ');
function gfCard(m, g = gfState(m)){
  if (!gfField(m)) return gfTgl(m, g);
  const i = m.info || {}, W = gfWin(m), n = myBetsOn(m), lead = g.state==='pre' ? [] : i.lead || [], find = nm => W.find(o=>o.player===nm || pnorm(o.player)===pnorm(nm) || S.gfb?.[m.id]?.names?.[o.player]===nm);
  const top = lead.length ? lead.slice(0, 3).map(([nm, pos, par, thru])=>gfRow(g.state==='in' ? find(nm) : null, nm, g.state==='in' ? (thru==='F' ? 'Finished the round' : thru ? `${esc(String(thru).replace('*', ''))} holes played` : 'Yet to tee off') : pos==='1' ? 'Winner' : '', `${pos} ${gfShow(par)}`))
    : W.slice(0, 3).map(o=>gfRow(o, o.player, `${gfPct(o)} chance at this price`));
  return `<article class="gcard ckc gfc ${g.state==='in' ? 'lcard' : ''} ${S.backTo===m.id?'vt-hero':''}" data-gid="${m.id}"><div class="ckh"><span>${esc(m.away)} · ${esc(gfDates(m))}</span><span>${g.state==='in' ? `<span class="live">${g.wait ? '' : '● '}${esc(g.detail)}</span>` : g.state==='post' ? 'Final' : i.major ? 'Major' : ''}</span></div>
    <button class="gft cond" data-game="${m.id}">${esc(m.home)}</button>${gfMeta(m) || i.field ? `<p class="gfm">${esc([gfMeta(m), i.field ? `${i.field} golfers` : ''].filter(Boolean).join(' · '))}</p>` : ''}
    ${top.length ? `<div class="gfl"${g.state==='pre' ? ' aria-label="Favourites"' : ''}>${top.join('')}</div>` : ''}
    <button class="gmore" data-game="${m.id}"><span>${n ? `You have ${n} bet${n===1?'':'s'} on this tournament` : g.state==='pre' ? 'Every golfer, top finishes, the cut' : g.state==='in' ? 'Leaderboard and live bets' : 'Final leaderboard'}</span><span class="go">${g.state==='in' && W.length ? 'Live bets' : 'Tournament'} ›</span></button></article>`;
}
function gfTgl(m, g = gfState(m), page){
  const lv = g.state==='in', L = lv ? (S.liveL?.[m.id] || []).filter(o=>o.grp==='Game|Winner') : (S.lines[m.id] || []).filter(o=>o.market_key==='h2h'), at = t => L.find(o=>o.label===t), n = myBetsOn(m), sc = v => Number.isFinite(v) ? v : '';
  const row = (t, v) => `<div class="tr">${badge(t)}<span class="tn cond${lw(t)}">${esc(page ? t : nick(t))}</span>${g.state!=='pre' ? `<b class="cks cond">${sc(v)}</b>` : ''}</div>`;
  const b = t => at(t) ? homeBtn(at(t), tAbbr(t), nick(t)+' to win') : `<span class="hb ckoff"><b>${esc(tAbbr(t))}</b><small>Off</small></span>`;
  return `<article class="gcard ckc ${lv ? 'lcard' : ''} ${page ? 'gfpg' : ''} ${page || S.backTo===m.id?'vt-hero':''}" data-gid="${m.id}"><div class="ckh"><span>TGL · indoor team golf</span><span>${lv ? `<span class="live">${g.wait ? '' : '● '}${esc(g.detail)}</span>` : g.state==='post' ? 'Final' : page ? `${esc(dayKey(m.commence_time))} · ${esc(timeStr(m.commence_time))}` : esc(timeStr(m.commence_time))}</span></div>
    ${row(m.home, g.hs)}${row(m.away, g.as)}${g.state==='post' || !L.length ? '' : `<div class="ckb">${b(m.home)}${b(m.away)}</div>`}
    ${page ? '' : `<button class="gmore" data-game="${m.id}"><span>${n ? `You have ${n} bet${n===1?'':'s'} on this match` : 'Winner of the match, overtime included'}</span><span class="go">${lv ? 'Live bets' : 'Match page'} ›</span></button>`}</article>`;
}
function gfGames(){
  const inDay = m => S.day==='All' || dayKey(m.commence_time)===S.day, all = S.matches.filter(m=>gf(m) && inDay(m)).map(m=>({ m, g:gfState(m) })), by = f => all.filter(f).sort((a, b)=>new Date(a.m.commence_time) - new Date(b.m.commence_time) || (GF_TOURS.indexOf(a.m.away) - GF_TOURS.indexOf(b.m.away)));
  const live = by(x=>x.g.state==='in'), up = by(x=>x.g.state==='pre' && gfField(x.m)), tgl = by(x=>x.g.state==='pre' && !gfField(x.m)), fin = by(x=>x.g.state==='post'), sy = S.syncs.golf;
  let h = dayPills() + xBreakBanner() + (sy?.last_ok_at && all.length ? `<div class="src">Real golf odds from Kalshi and Polymarket · updated ${ago(sy.last_ok_at)}</div>` : '');
  if (live.length) h += '<div class="slot cond"><span><span class="live">● LIVE</span> · BET IN PLAY</span></div>' + live.map(x=>gfCard(x.m, x.g)).join('') + '<div class="src">Live prices from Kalshi, a US prediction market · updated every minute</div>';
  if (up.length) h += `<div class="day cond">Tournaments</div>` + up.map(x=>`<div class="slot cond"><span>${esc(dayKey(x.m.commence_time).toUpperCase())} · ${x.m.info?.tee ? esc(timeStr(x.m.commence_time).toUpperCase()) + esc(untilStr(x.m.commence_time).toUpperCase()) : 'TEE TIMES TO COME'}</span></div>` + gfCard(x.m, x.g)).join('');
  if (tgl.length){ let last = ''; h += '<div class="day cond">TGL matches</div>' + tgl.map(x=>{ const d = dayKey(x.m.commence_time), nd = d!==last; last = d; return (nd ? `<div class="slot cond"><span>${esc(d.toUpperCase())}</span></div>` : '') + gfCard(x.m, x.g); }).join(''); }
  if (fin.length) h += '<div class="day cond">FINAL</div>' + fin.map(x=>gfCard(x.m, x.g)).join('');
  if (!all.length) h += `<div class="empty"><b>No golf on the board${S.day==='All' ? ' right now' : ' this day'}</b>${S.fut || S.futAny ? '<button class="btn ghost" data-gview="futures">Majors and season markets ›</button>' : ''}</div>`;
  if (S.day==='All') h += gameMovers() + (up.length + live.filter(x=>gfField(x.m)).length < 2 ? gfNext() : '');
  return h + '<p class="disclaimer">Real odds, play money only — no real wagering.</p>';
}
// the next tournaments on ESPN's schedule that aren't on the board yet
function gfNext(){
  const F = X.gfNext ??= { at:0 };
  if (Date.now() - F.at > 6*3600e3 && !F.busy){ F.busy = true; (async ()=>{ const d = t => new Date(t).toISOString().slice(0, 10).replace(/-/g, ''), out = [];
      await Promise.all([['pga','PGA Tour'],['eur','DP World Tour'],['lpga','LPGA Tour'],['liv','LIV Golf']].map(async ([es, tour])=>{ for (const e of (await espn(`golf/${es}/scoreboard?dates=${d(Date.now() + 864e5)}-${d(Date.now() + 75*864e5)}`).catch(()=>null))?.events || []) if (e.status?.type?.state==='pre' && new Date(e.date) > new Date()) out.push({ n:e.name, at:e.date, end:e.endDate, tour, id:`${es}/${e.id}` }); }));
      if (out.length) F.rows = out.sort((a, b)=>new Date(a.at) - new Date(b.at)); })().catch(()=>{}).finally(()=>{ F.busy = false; F.at = Date.now(); if (S.tab==='games' && S.sport==='golf' && !S.game) softRender(viewKey()); }); }
  const have = new Set(S.matches.map(m=>m.info?.esp)), R = (F.rows || []).filter(e=>!have.has(e.id) && new Date(e.at) > new Date()).slice(0, 6); if (!R.length) return '';
  const et = (t, o) => new Date(t).toLocaleDateString(undefined, { month:'short', day:'numeric', timeZone:'America/New_York', ...o });
  return `<div class="day cond">Next tournaments</div><div class="list gfnx">${R.map(e=>`<div class="gfr"><span class="gfn"><b>${esc(e.n)}</b><small>${esc(e.tour)}</small></span><small>${esc(et(e.at))} – ${esc(et(e.end))}</small></div>`).join('')}</div><p class="disclaimer">Schedule from ESPN. A tournament goes on the board in the week it’s played, once Kalshi or Polymarket is trading it.</p>`;
}

// ---------- a tournament's page ----------
const gfTitle = o => isLive(o) ? String(o.grp).split('|')[1] : marketTitle(o.market_key, 'golf');
const gfSec = t => t==='Winner' ? 'Winner' : /^Top \d+ finish$/.test(t) ? 'Top finish' : t==='Make the cut' ? 'Cut' : /matchups$/i.test(t) ? 'Matchups' : /round \d/.test(t.toLowerCase()) ? 'Rounds' : 'Extras';
function gfCats(m){ const have = new Set(S.outs.map(o=>gfSec(gfTitle(o)))), L = ['Winner','Top finish','Cut','Matchups','Rounds','Extras'].filter(c=>have.has(c)); return gfState(m).state==='pre' ? L : gfState(m).state==='post' ? ['Leaderboard'] : ['Leaderboard', ...L]; }
const gfCat = m => { const C = gfCats(m); return C.includes(S.cat) ? S.cat : C[0]; };
function gfChips(el){
  const m = S.game, C = gfField(m) ? gfCats(m) : [], on = gfCat(m); el.style.display = C.length > 1 ? 'flex' : 'none'; el.classList.add('cats');
  el.innerHTML = C.map(c=>`<button class="chip ${c===on?'on':''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('');
}
// one market's golfers, likeliest first: a price each, or two when both sides are on sale (make or miss the cut, over or under a score)
function gfMarket(m, title, list, open, bare){
  const i = m.info || {}, key = 'gf:'+title, all = S.expanded.has(key) || !!S.q, by = new Map(); for (const o of list) (by.get(o.player || o.label) ?? by.set(o.player || o.label, []).get(o.player || o.label)).push(o);
  let P = [...by.entries()].filter(([n])=>!S.q || n.toLowerCase().includes(S.q)); if (!P.length) return '';
  const two = list.some(o=>/^(to miss the cut|Over|Under)$/.test(o.label)), first = L => L.find(o=>!/^(to miss|Over)/.test(o.label)), pr = L => first(L) ? Number(first(L).price) : 1/(1 - 1/Number(L[0].price)), field = !!list[0].player, live = gfState(m).state==='in';
  if (field) P.sort((a, b)=>pr(a[1]) - pr(b[1]) || a[0].localeCompare(b[0]));
  const shown = all ? P : P.slice(0, bare ? 20 : 10);
  const body = shown.map(([n, L])=>{ const r = live && L[0].player ? gfLine(m.id, n) : null, pos = live && field ? (r ? `${r.pos || '–'} ${gfShow(r.par)}` : '') : null, o1 = first(L), sub = r ? esc(gfThru(r, i)) : field && !two && o1 ? `${gfPct(o1)} chance` : two && L[0].point!=null ? `Strokes in round ${/round (\d)/i.exec(title)?.[1]}` : '';
    if (!two) return gfRow(o1, n, sub, pos);
    const b = o => o ? oddBtn(o, L[0].point!=null ? { n:o.label, v:num(o.point) } : /miss/.test(o.label) ? 'Miss' : 'Make') : '<span class="odd na"></span>';
    return `<div class="gfr two">${pos!=null ? `<span class="gfp">${esc(pos)}</span>` : ''}<span class="gfn"><b>${esc(n)}</b>${sub ? `<small>${sub}</small>` : ''}</span>${b(o1)}${b(L.find(o=>o!==o1))}</div>`; }).join('');
  const more = P.length > shown.length ? `<button class="showall" data-expand="${esc(key)}">Show all ${P.length} ›</button>` : ''; if (bare) return `<div class="card gfb">${body}${more}</div>`;
  const mo = S.mkOpen?.[`${m.id}:${key}`]; if (mo!=null && !S.q) open = mo;
  return `<details class="mk" data-mk="${esc(key)}" ${open?'open':''}><summary>${esc(title)}<span class="n">${field ? `${P.length} golfer${P.length===1?'':'s'}` : P.length}</span></summary><div class="mkb">${body}${more}</div></details>`;
}
// two golfers, side by side; "A to beat B" says it on the slip
function gfPairs(m, title, list){
  const G = new Map(); for (const o of list){ const x = /^(.+?) to beat (.+?)(?: in round \d)?$/.exec(o.label); if (!x || (S.q && !o.label.toLowerCase().includes(S.q))) continue; const k = [x[1], x[2]].sort().join('|'); (G.get(k) ?? G.set(k, []).get(k)).push([x[1], o]); }
  if (!G.size) return ''; const short = n => n.split(' ').slice(1).join(' ') || n;
  return `<details class="mk" data-mk="gf:${esc(title)}" open><summary>${esc(title)}<span class="n">${G.size}</span></summary><div class="mkb">${[...G.values()].map(L=>`<div class="grid2 gfv">${L.sort((a, b)=>a[1].price - b[1].price).map(([n, o])=>oddBtn(o, short(n))).join('')}</div>`).join('')}</div></details>`;
}
function gfBoard(m){
  const b = S.gfb?.[m.id], i = m.info || {}; if (!b) return bones('rows', 'Getting the leaderboard…'); if (!b.rows?.length) return '<div class="empty"><b>No leaderboard yet</b>It appears here once play starts.</div>';
  const mine = new Set(S.bets.filter(x=>x.status==='pending').flatMap(x=>x.legs || [x]).filter(l=>gfField(l) && gfMatch(l)?.id===m.id && l.sel_player).map(l=>gfLine(m.id, l.sel_player)?.name)), all = S.expanded.has('gf:lb') || !!S.q;
  const R = b.rows.filter(r=>!S.q || r[0].toLowerCase().includes(S.q)), shown = all ? R : [...R.slice(0, 20), ...R.slice(20).filter(r=>mine.has(r[0]))], post = gfState(m).state==='post';
  return `<div class="card gfb"><table class="matbl gflb"><thead><tr><th><span class="vh">Place</span></th><th>Golfer</th><th>To par</th><th>${post ? 'Last round' : 'Today'}</th>${post ? '' : '<th>Thru</th>'}</tr></thead><tbody>${shown.map(r=>`<tr class="${mine.has(r[0]) ? 'on' : ''}"><td>${esc(r[5] || r[1] || '–')}</td><td>${esc(r[0])}${mine.has(r[0]) ? '<small>Your bet</small>' : ''}</td><td><b>${esc(gfShow(r[2]) || '–')}</b></td><td>${esc(gfShow(r[4]) || '–')}</td>${post ? '' : `<td>${r[5] ? '' : r[3] ? esc(r[3]) : r[6] ? esc(timeStr(r[6])) : '–'}</td>`}</tr>`).join('')}</tbody></table>
    ${R.length > shown.length ? `<button class="showall" data-expand="gf:lb">Show all ${R.length} ›</button>` : ''}</div>${i.cut && !post && i.round <= 2 ? `<p class="disclaimer">Cut line now: ${esc(gfShow(i.cut))}. It moves until everyone has finished round 2.</p>` : ''}<p class="disclaimer">Leaderboard from ESPN${b.at ? ` · updated ${ago(b.at)}` : ''}</p>`;
}
function gfPage(m){
  const g = gfState(m), i = m.info || {}, back = '<button class="back" data-back="1">‹ All golf</button>';
  if (!gfField(m)){
    const newest = S.outs.reduce((a, o)=>o.updated_at > a ? o.updated_at : a, ''), src = S.outs.length ? `<div class="src">${g.state==='in' ? 'Live prices' : 'Prices'} from Kalshi · updated ${ago(newest)}</div>` : '';
    return back + gfTgl(m, g, true) + src + (g.state==='in' ? liveChart(m) : '') + (!S.outs.length && !S.gameLoading && g.state!=='post' ? '<div class="empty"><b>No prices right now</b>They come back as soon as both teams are on sale near a fair price.</div>' : '')
      + `<p class="disclaimer">TGL is played indoors by teams of three over about two hours. A match level at the end goes to overtime, so one team always wins. Bets settle on Kalshi’s result; a match without one is refunded.${g.state==='in' ? ' Live bets are placed 5 seconds after you tap, at the price then.' : ''}</p>`;
  }
  const cat = gfCat(m), L = S.outs.filter(o=>gfSec(gfTitle(o))===cat), by = new Map(); for (const o of L) (by.get(gfTitle(o)) ?? by.set(gfTitle(o), []).get(gfTitle(o))).push(o);
  const order = Object.values(NAMES_SP.golf), keys = [...by.keys()].sort((a, b)=>order.indexOf(a) - order.indexOf(b)), newest = S.outs.reduce((a, o)=>o.updated_at > a ? o.updated_at : a, '');
  const head = back + `<article class="gcard ckc ckhead gfhd vt-hero"><div class="ckh"><span>${esc(m.away)}${i.major ? ' · Major' : ''}</span><span>${g.state==='in' ? `<span class="live">${g.wait ? '' : '● '}${esc(g.detail)}</span>` : g.state==='post' ? 'Final' : i.tee ? `First tee ${esc(dayKey(m.commence_time))}, ${esc(timeStr(m.commence_time))}` : 'Tee times to come'}</span></div>
    <h2 class="cond">${esc(m.home)}</h2><p class="gfm">${esc([gfDates(m), gfMeta(m), i.field ? `${i.field} golfers` : ''].filter(Boolean).join(' · '))}</p>${g.state==='post' && i.winner ? `<p class="cksay">${esc(i.winner)} won</p>` : g.state==='in' && i.lead?.length ? `<p class="cksay">${esc(gfLeaders(i.lead))}</p>` : ''}</article>`;
  if (g.state!=='pre' && !S.outs.length && cat!=='Leaderboard') return head + gfBoard(m);
  const find = cat==='Extras' ? '' : `<input class="search" id="q" type="search" placeholder="Search golfers" value="${esc(S.q)}" aria-label="Search golfers">`;
  if (cat==='Leaderboard') return head + find + gfBoard(m) + (g.state==='in' && !S.outs.length && !S.gameLoading ? '<div class="notice">No live prices right now. Bets you placed before the start settle on the official result.</div>' : '');
  if (!L.length) return head + (S.gameLoading ? bones('lines', 'Getting the prices…') : `<div class="empty"><b>No prices right now</b>They come back as soon as golfers are on sale near a fair price.</div>`);
  const src = `<div class="src">${g.state==='in' ? 'Live prices' : 'Prices'} from ${esc(gfSrc(L))}${newest ? ` · ${g.state==='in' ? 'updated ' + ago(newest) : S.outs.length.toLocaleString() + ' odds'}` : ''}</div>`;
  let body;
  if (cat==='Top finish'){ const ns = keys.map(k=>k.split(' ')[1]), on = ns.includes(S.gfTop) ? S.gfTop : ns.includes('10') ? '10' : ns[0], t = `Top ${on} finish`; body = (ns.length > 1 ? `<div class="seg" role="group" aria-label="Finish">${ns.map(n=>`<button data-gftop="${n}" class="${n===on?'on':''}" aria-pressed="${n===on}">Top ${n}</button>`).join('')}</div>` : '') + gfMarket(m, t, by.get(t), true, true); }
  else body = keys.map((k, x)=>/matchups$/i.test(k) ? gfPairs(m, k, by.get(k)) : gfMarket(m, k, by.get(k), x < 2 || !!S.q, cat==='Winner' || cat==='Cut')).join('');
  return head + find + src + (body || `<div class="empty">No golfers match “${esc(S.q)}”.</div>`) + `<p class="disclaimer">${gfRule(cat, L)}${g.state==='in' ? ' Live bets are placed 5 seconds after you tap, at the price then.' : ' Betting at these prices closes at the first tee time; live prices follow.'} One pick a tournament in a parlay, because picks in one field win and lose together.</p>`;
}
const gfLeaders = L => { const a = L.filter(r=>r[1]===L[0][1]), n = a.map(r=>r[0].split(' ').slice(1).join(' ') || r[0]); return a.length > 3 ? `${a.length} or more share the lead at ${gfShow(L[0][2])}` : `${n.length > 1 ? n.slice(0, -1).join(', ') + ' and ' + n.at(-1) + ' lead' : L[0][0] + ' leads'} at ${gfShow(L[0][2])}`; };
// how each kind of bet settles, by the rules of the market its price came from
function gfRule(cat, L){
  const pm = L.some(o=>o.book==='Polymarket'), k = L.some(o=>/^kalshi$/i.test(o.book)), few = 'A golfer nobody is selling near a real price isn’t listed.';
  if (cat==='Winner') return `Playoffs count. A golfer who pulls out loses, even before teeing off. ${few}`;
  if (cat==='Top finish') return `Ties count in full: anyone tied for 10th is in the top 10. ${k ? 'A golfer who never tees off is refunded; one who pulls out later loses.' : 'A golfer who pulls out loses.'}`;
  if (cat==='Cut') return k ? 'A golfer who never tees off is refunded. Pulling out after that counts as missing the cut.' : 'A golfer who pulls out counts as missing the cut.';
  if (cat==='Matchups') return 'The better score wins. A tie, or a golfer who never tees off, is refunded.';
  if (cat==='Rounds') return `Places include ties.${pm ? ' The leader after a round is always one golfer: if several are level, Polymarket’s tie-break decides (the better back nine first).' : ''}${k ? ' A golfer who doesn’t finish the round for a score bet is refunded.' : ''}`;
  return `Settled on ${gfSrc(L)}’s own result.`;
}
async function gfOpen(id){
  const vk = viewKey(), lv = isLiveGame(S.game), [outs] = await Promise.all([lv ? loadLive(id) : gfState(S.game).state==='post' ? [] : loadOutcomes(id), gfScores().catch(()=>{}), lv && !gfField(S.game) ? liveChartLoad() : null]);
  if (S.game?.id!==id) return; S.outs = outs; S.gameLoading = false; S.cat = gfField(S.game) ? gfCat(S.game) : S.cat; softRender(vk);
  if (lv && !gfField(S.game)) liveChartLoad().then(()=>softRender(vk));
}
// an open golf page while it's on: prices and the leaderboard every 30 seconds
setInterval(async ()=>{ const m = S.game; if (!S.booted || document.hidden || S.tab!=='games' || !m || !gf(m) || gfState(m).state!=='in' || S.dragging) return; const vk = viewKey(), [outs] = await Promise.all([loadLive(m.id), gfScores(), gfField(m) ? null : liveChartLoad()]);
  if (S.game?.id!==m.id) return; S.outs = outs; S.game = S.matches.find(x=>x.id===m.id) || m; if (!['INPUT','TEXTAREA'].includes(document.activeElement?.tagName) && !document.querySelector('.dlg.open')) softRender(vk); }, 30000);
document.addEventListener('click', e=>{ const t = e.target.closest('[data-gftop]'); if (t){ S.gfTop = t.dataset.gftop; render(); } });

// ---------- the Futures page ----------
const gfFutNote = `<p class="disclaimer">The chance is worked out from the price, which includes the seller’s margin. Prices come from Kalshi, a prediction market, then Polymarket, and from sportsbooks for a major neither lists. A golfer is only priced when buyers and sellers are close.<br>A major’s winner counts a playoff, and a golfer who doesn’t play loses. Betting on it here ends as it starts; in its week it moves to Games, with live prices once play begins. Picks settle on the official result. Play money only.</p>`;

// ---------- on Top games ----------
const gfChip = (m, g) => `<button class="lchip" data-game="${m.id}" aria-label="${esc(m.home)}, ${esc(g.detail)}"><small class="${g.state==='in'?'live':''}">${g.state==='in' ? (g.wait ? '' : '● ') + esc(g.detail) : g.state==='post' ? 'FINAL' : esc(timeStr(m.commence_time))}</small>${(m.info?.lead || []).slice(0, 2).map(r=>`<span>${esc(r[0].split(' ').at(-1))}<b class="cond">${esc(gfShow(r[2]))}</b></span>`).join('') || `<span>${esc(m.home)}</span>`}</button>`;
function gfTile(m){ const o = gfWin(m)[0]; return `<button class="tgtile" data-game="${m.id}" aria-label="${esc(m.home)}, ${esc(m.away)}, ${esc(tgWhen(m))}"><small class="tgtt">${esc(tgWhen(m))} · Golf</small><span class="tgtm"><b class="cond">${esc(m.home)}</b></span><small class="tgtl">${o ? `<b>${esc(o.player.split(' ').at(-1))} ${fmtOdds(o.price)}</b> · favourite` : esc(m.away)}</small></button>`; }

// ---------- what a pick means (explanations on) ----------
function gfExplain(o, m, type){
  const lab = String(o.label), who = `<b>${esc(o.player || '')}`, notes = [], after = / after round (\d)$/.exec(lab), top = /^top (\d+)/.exec(lab), v = /^(.+?) to beat (.+?)(?: in round (\d))?$/.exec(lab), T = m ? esc(m.home) : 'the tournament', k = /^kalshi$/i.test(o.book); let means;
  if (!gfField(m || {})) { means = `You need <b>${esc(lab)} to win the match</b>. The margin doesn’t matter.`; notes.push('A match level at the end goes to overtime, and that counts.'); }
  else if (lab==='to win'){ means = `You need ${who} to win ${T}</b>.`; notes.push('A playoff counts. If they pull out, even before the start, this bet loses.'); }
  else if (top){ means = `You need ${who} to finish ${after ? `round ${after[1]} ` : ''}in the top ${top[1]}</b>.`; notes.push(`Ties count: anyone level with ${inTh(Number(top[1]))} place is in.`, k ? 'If they never tee off, your stake is refunded. If they pull out later, this bet loses.' : 'If they pull out, this bet loses.'); }
  else if (/^to lead/.test(lab)){ means = `You need ${who} to lead after round ${after[1]}</b>.`; notes.push('If several golfers are level, a tie-break picks one: the better back nine first.'); }
  else if (/ the cut$/.test(lab)){ const miss = /miss/.test(lab); means = `You need ${who} to ${miss ? 'miss' : 'make'} the cut</b>.`; notes.push('After two rounds only the leading part of the field plays on. That line is the cut.', k ? 'If they never tee off, your stake is refunded. Pulling out after that counts as missing it.' : 'Pulling out counts as missing it.'); }
  else if (v){ means = `You need <b>${esc(v[1])} to finish ${v[3] ? `round ${v[3]} ` : ''}ahead of ${esc(v[2])}</b>.`; notes.push('Where they finish in the field doesn’t matter. A tie is refunded.'); }
  else if (/^(Over|Under)$/.test(lab)){ const p = Number(o.point); means = `You need ${who} to take ${lab==='Under' ? `${Math.floor(p)} strokes or fewer` : `${Math.ceil(p)} strokes or more`}</b> in the round.`; notes.push('In golf a lower score is better. If they don’t finish the round, your stake is refunded.'); }
  else means = `You need this to happen at ${T}: <b>${esc(o.player ? o.player + ' ' + lab : lab)}</b>.`;
  notes.push(type==='live' ? 'This is a live price: it moves as play goes on. The bet is placed 5 seconds after you tap, at the price then.' : `It settles on ${k ? 'Kalshi' : esc(o.book || 'the exchange')}’s official result.`);
  return { type, means, notes };
}
