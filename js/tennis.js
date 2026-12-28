'use strict';
// ================= tennis =================
// Matches and prices come from the tennis function (Kalshi's, Polymarket's for what Kalshi doesn't list, a sportsbook's when neither
// has it); in-game prices and the score from the live function every 30 seconds. The app only reads the match row: its info holds the
// tour, tournament, round and the score by set (info.sc). Two players, no home side: the first name is the one listed first.
const tn = m => sportId(m)==='tennis';
const TN_TOURS = ['ATP','WTA','Team events','Exhibitions','Doubles','Challenger','ITF']; // biggest first, for the chips and the list
const tnTour = m => m.info?.tour || 'ATP', tnRank = m => { const i = TN_TOURS.indexOf(tnTour(m)); return i < 0 ? 9 : i; };
const tnBig = m => tnRank(m) < 5; // main-tour matches: the ones shown on Top games
// ----- names: "de Minaur", "Halys/Herbert"; a badge has the surname's first letters, in a colour of the player's own -----
const TN_PAL = ['2F6DB5','B5442F','2F8F5B','8A4FB0','A3731F','25808F','B03A6B','5B6B2F','3F5AA8','96502E'];
const tnSur = t => { const w = String(t || '').trim().split(/\s+/); let i = w.length - 1; while (i > 1 && /^(de|del|della|di|da|dos|van|von|der|den|la|le|el|al|ben|st\.?)$/i.test(w[i-1])) i--; return w.slice(i).join(' ') || String(t || ''); };
const tnPeople = t => String(t || '').split(/\s*\/\s*/), tnShort = t => tnPeople(t).map(tnSur).join('/');
function tnTeams(ms){
  const L = [];
  for (const m of ms) if (tn(m)) for (const t of [m.home, m.away]) if (t && !SOC[t]){ let h = 0; for (const x of t) h = (h*31 + x.charCodeAt(0)) >>> 0;
    const P = tnPeople(t), a = P.length > 1 ? P.map(p=>tnSur(p)[0]).join('/') : tnSur(t).replace(/^(de|del|di|da|van|von|der|den|la|le)\s+/gi, '').normalize('NFD').replace(/[^A-Za-z]/g, '').slice(0, 3);
    L.push({ d:t, l:'', n:'', s:tnShort(t), a:a.toUpperCase(), c:TN_PAL[h % TN_PAL.length], c2:'FFFFFF' }); }
  addTeams(L);
}
// ----- the score -----
const tnDone = (x, y) => { const hi = Math.max(x, y), lo = Math.min(x, y); return (hi >= 6 && hi - lo >= 2) || (hi===7 && lo >= 5) || (hi===1 && lo===0); };
function tnState(m){
  const s = m.info?.sc, over = m.status!=='open' || (s?.st==='post' && started(m)), H = (s?.h || []).map(x=>x[0]), A = (s?.a || []).map(x=>x[0]), n = Math.max(H.length, A.length);
  let hs = 0, as = 0; for (let i = 0; i < n; i++){ const x = H[i] ?? 0, y = A[i] ?? 0; if (tnDone(x, y) || (over && x!==y && s?.how==='')) x > y ? hs++ : as++; }
  if (over && m.home_score!=null){ hs = m.home_score; as = m.away_score; }
  const state = over ? 'post' : started(m) ? 'in' : 'pre', wait = state==='in' && s?.st!=='in', on = state==='in' && !wait;
  return { tn:true, state, hs: state==='pre' || wait ? null : hs, as: state==='pre' || wait ? null : as, H, A, s, n, wait, per: Math.max(1, n), detail: over ? 'Final' : wait ? 'Not started yet' : on ? `Set ${Math.max(1, n)}` : '' };
}
const tnWon = m => m.result==='home' ? 'h' : m.result==='away' ? 'a' : m.info?.sc?.win || null;
// "Tien leads by a set", "One set all": the match in a few words
function tnSay(m, g = tnState(m)){
  if (g.state==='pre') return ''; if (g.wait) return 'Waiting for the first point'; if (g.state==='post') return m.info?.note || (tnWon(m) ? `${tnWon(m)==='h' ? m.home : m.away} won` : 'Over');
  const d = g.hs - g.as; return d===0 ? (g.hs ? `${g.hs===1 ? 'One set' : 'Two sets'} all` : 'First set') : `${nick(d > 0 ? m.home : m.away)} lead${tnPeople(m.home).length > 1 ? '' : 's'} by ${Math.abs(d)===1 ? 'a set' : 'two sets'}`;
}
// one player's line: badge, name, a dot when serving, games in each set (the tie-break points small) and the points of the game
function tnRow(m, w, g, full){
  const t = w==='h' ? m.home : m.away, me = w==='h' ? g.s?.h : g.s?.a, them = w==='h' ? g.s?.a : g.s?.h, show = g.state!=='pre' && !g.wait && g.n > 0;
  const sets = show ? (me || []).map((x, i)=>{ const o = them?.[i] || [0], done = tnDone(x[0], o[0]) || g.state==='post'; return `<b class="cond ${done && x[0] > o[0] ? 'w' : done ? 'l' : 'on'}">${x[0]}${x[1]!=null && o[1]!=null && x[1] < o[1] ? `<sup>${x[1]}</sup>` : ''}</b>`; }).join('') + (g.s?.pts ? `<em class="cond">${esc(g.s.pts[w==='h' ? 0 : 1])}</em>` : '') : '';
  const srv = g.state==='in' && g.s?.srv===w, won = g.state==='post' && tnWon(m)===w, say = show ? ` role="img" aria-label="${esc(`${t}: ${(me || []).map(x=>x[0]).join(', ')} games${g.s?.pts ? `, ${g.s.pts[w==='h' ? 0 : 1]} points` : ''}${srv ? ', serving' : ''}${won ? ', won' : ''}`)}"` : '';
  return `<div class="tr">${badge(t)}<span class="tn cond${lw(t)}">${esc(full ? t : nick(t))}${srv ? '<i class="tnsv" aria-hidden="true"></i>' : ''}</span>${sets ? `<span class="tns"${say}>${sets}</span>` : ''}</div>`;
}
// ----- the list -----
const tnWin = m => { const L = S.lines[m.id] || [], f = l => L.find(o=>o.market_key==='h2h' && o.label===l); return { h:f(m.home), a:f(m.away) }; };
const tnOff = t => `<span class="hb ckoff"><b>${esc(t)}</b><small>Off</small></span>`;
const tnWhere = m => [m.info?.rnd, m.info?.bo===5 ? 'Best of 5' : ''].filter(Boolean).join(' · ');
function tnCard(m, g = tnState(m), head = false){
  const LV = g.state==='in' ? (S.liveL?.[m.id] || []).filter(o=>o.grp==='Game|Winner') : [], w = g.state==='pre' ? tnWin(m) : { h:LV.find(o=>o.label===m.home), a:LV.find(o=>o.label===m.away) };
  const btn = (o, t) => o ? homeBtn(o, nick(t), nick(t)+' to win') : tnOff(nick(t)), any = w.h || w.a, n = g.state==='post' ? 0 : myBetsOn(m), left = [head ? m.info?.comp || m.league : '', tnWhere(m)].filter(Boolean).join(' · ') || tnTour(m);
  const right = g.state==='in' ? `<span class="live">${g.wait ? '' : '● '}${esc(g.detail)}</span>` : g.state==='post' ? 'Final' : `${S.day==='All' || S.top ? `${esc(dayKey(m.commence_time)===dayKey(Date.now()) ? 'Today' : dayKey(m.commence_time))} · ` : ''}${esc(timeStr(m.commence_time))}`;
  return `<article class="gcard ckc tnc ${S.backTo===m.id?'vt-hero':''}" data-gid="${m.id}"><div class="ckh"><span>${esc(left)}</span><span>${right}</span></div>
    ${tnRow(m, 'h', g)}${tnRow(m, 'a', g)}${any ? `<div class="ckb">${btn(w.h, m.home)}${btn(w.a, m.away)}</div>` : ''}
    <button class="gmore" data-game="${m.id}"><span>${n ? `You have ${n} bet${n===1?'':'s'} on this match` : g.state==='post' ? esc(m.status==='void' ? 'Not played' : m.info?.sc?.how==='ret' ? 'Retirement' : 'Result') : g.state==='in' && !any ? 'No live prices right now' : esc(tnRank(m) > 3 ? 'Winner of the match' : SPORTS.tennis.more)}</span><span class="go">${g.state==='in' && any ? 'Live bets ›' : 'Match page ›'}</span></button></article>`;
}
// upcoming matches by tournament: the main tours first, and within a tour the tournament that starts first
function tnList(up){
  const T = new Map(); for (const x of up){ const k = tnRank(x.m)+'|'+(x.m.info?.comp || x.m.league); (T.get(k) ?? T.set(k, []).get(k)).push(x); }
  return [...T.values()].sort((a, b)=>tnRank(a[0].m) - tnRank(b[0].m) || new Date(a[0].m.commence_time) - new Date(b[0].m.commence_time)).map(L=>{ const m = L[0].m, tour = tnTour(m), comp = m.info?.comp || m.league;
    return `<div class="day cond tnh">${esc(comp)}${comp===tour ? '' : `<small>${esc(tour)}${tour==='Doubles' && m.info?.women ? ' · women' : ''}</small>`}</div>` + L.map(x=>tnCard(x.m, x.g)).join(''); }).join('');
}
// chips: All tours, then the tours with matches
function tnChips(){
  const n = new Map(); for (const m of S.matches) if (tn(m) && gameState(m).state!=='post') n.set(tnTour(m), (n.get(tnTour(m)) || 0) + 1);
  const L = TN_TOURS.filter(t=>n.get(t)), on = lgOn(); if (on!=='all' && !L.includes(on)){ delete S.lg.tennis; return tnChips(); }
  return L.length < 2 ? '' : `<div class="fgrp lgs" role="group" aria-label="Tour">${[['all','All tours'], ...L.map(t=>[t, t])].map(([k, t])=>`<button class="chip cond ${k===on?'on':''}" data-lg="${esc(k)}" aria-pressed="${k===on}">${esc(t)}${n.get(k) ? `<i>${n.get(k)}</i>` : ''}</button>`).join('')}</div>`;
}
// ----- the match page -----
// an in-game market's title is the same market the match page shows before the start
const tnKey = o => isLive(o) ? ({ Winner:'h2h', 'Set score':'set_score', 'Total sets':'total_sets', 'Total games':'total_games', 'Set handicap':'set_spreads', 'Games handicap':'game_spreads', 'How it ends':'completed_match' })[liveName(o).slice(7)] || liveName(o).slice(7).replace(/^Set (\d) (\w+)$/, 'set$1_$2') : o.market_key;
const tnSrc = L => { const b = [...new Set(L.map(o=>kal(o) || o.book==='Kalshi' ? 'Kalshi' : o.book))].sort((x, y)=>(y==='Kalshi') - (x==='Kalshi') || (y==='Polymarket') - (x==='Polymarket')); return b.length > 1 ? b.slice(0, -1).join(', ')+' and '+b.at(-1) : b[0] || ''; };
const TN_SEC = [['Match Winner', k=>k==='h2h'], ['Set Winners', k=>/^set\d_winner$/.test(k)], ['Set Score', k=>k==='set_score'], ['Total Sets', k=>k==='total_sets'], ['Total Games', k=>k==='total_games'], ['Games Handicap', k=>k==='game_spreads'], ['Set Handicap', k=>k==='set_spreads'], ['Games in a Set', k=>/^set\d_games$/.test(k)], ['How It Ends', k=>k==='completed_match']];
function tnMarkets(m, outs){
  const ou = (os, name) => [...new Set(os.map(o=>+o.point))].sort((a, b)=>a - b).map(p=>`<div class="prow"><div class="pname">${esc(name)}</div><div class="ou">${['Over','Under'].map(l=>oddBtn(os.find(o=>o.label===l && +o.point===p), { n:l, v:num(p) })).join('')}</div></div>`).join('');
  const two = (os, f) => `<div class="grid2">${[m.home, m.away].map(t=>{ const o = os.find(x=>x.label===t); return o ? oddBtn(o, f(o, t)) : `<span class="odd tnna"><small>${esc(nick(t))}</small><b>Off</b></span>`; }).join('')}</div>`;
  return TN_SEC.map(([title, is], i)=>{
    const os = outs.filter(o=>is(tnKey(o))); if (!os.length) return ''; const by = new Map(); for (const o of os) (by.get(tnKey(o)) ?? by.set(tnKey(o), []).get(tnKey(o))).push(o); const keys = [...by.keys()].sort();
    let body, note = '', count = os.length;
    if (title==='Match Winner') body = two(os, (_, t)=>nick(t));
    else if (title==='Set Winners') body = keys.map(k=>`<div class="glabel">Set ${k[3]}</div>${two(by.get(k), (_, t)=>nick(t))}`).join('');
    else if (title==='Set Score') body = [m.home, m.away].map(t=>{ const L = os.filter(o=>o.label.startsWith(t+' ')).sort((a, b)=>a.label.localeCompare(b.label)); return L.length ? `<div class="glabel">${esc(nick(t))} to win</div><div class="grid">${L.map(o=>oddBtn(o, { v:o.label.slice(t.length + 1) })).join('')}</div>` : ''; }).join('');
    else if (/^Total/.test(title)){ body = ou(os, title==='Total Sets' ? 'Sets in the match' : 'Games in the match'); count = new Set(os.map(o=>o.point)).size; }
    else if (title==='Games in a Set') body = keys.map(k=>ou(by.get(k), `Games in set ${k[3]}`)).join('');
    else if (/Handicap$/.test(title)){ // a line has two sides: one player's −3.5 is the other's +3.5
      const ps = [...new Set(os.map(o=>o.label===m.home ? +o.point : -o.point))].sort((a, b)=>a - b); count = ps.length; note = `${title==='Set Handicap' ? 'Sets' : 'Games'} added to or taken off a player’s total`;
      body = ps.map(p=>`<div class="grid2">${[[m.home, p], [m.away, -p]].map(([t, v])=>{ const o = os.find(x=>x.label===t && +x.point===v); return oddBtn(o, { n:nick(t), v:signed(v) }); }).join('')}</div>`).join(''); }
    else body = `<div class="grid2">${os.map(o=>oddBtn(o, o.label)).join('')}</div>`;
    const k = 'tn'+i, open = S.mkOpen?.[`${m.id}:${k}`] ?? i < 4;
    return `<details class="mk" data-mk="${k}" ${open ? 'open' : ''}><summary>${title}<span class="n">${count}</span></summary><div class="mkb">${note ? `<p class="lmain">${note}</p>` : ''}${body}</div></details>`; }).join('');
}
function tnPage(m){
  const g = tnState(m), say = tnSay(m, g), LV = S.outs.filter(isLive), pre = S.outs.filter(o=>!isLive(o));
  const line = [m.info?.court, m.info?.bo ? `Best of ${m.info.bo} sets` : ''].filter(Boolean).join(' · ');
  const head = `<button class="back" data-back="1">‹ All matches</button><article class="gcard ckc tnc ckhead vt-hero"><div class="ckh"><span>${esc([m.info?.comp || m.league, m.info?.rnd].filter(Boolean).join(' · '))}</span><span>${g.state==='in' ? `<span class="live">${g.wait ? '' : '● '}${esc(g.detail)}</span>` : g.state==='post' ? 'Final' : `${esc(dayKey(m.commence_time))} · ${esc(timeStr(m.commence_time))}`}</span></div>
    ${tnRow(m, 'h', g, true)}${tnRow(m, 'a', g, true)}${say ? `<p class="cksay">${esc(say)}</p>` : ''}${line ? `<p class="ckv">${esc(line)}${g.state==='pre' ? ' · the start can move with the matches before it' : ''}</p>` : ''}</article>` + roomRow(m);
  let bets = '';
  if (g.state==='pre') bets = pre.length ? `<div class="src">Prices from ${esc(tnSrc(pre))} · ${pre.length} odds</div>` + tnMarkets(m, pre) + lineMoves(m)
    : S.gameLoading ? bones('lines', 'Getting the prices…') : '<div class="empty"><b>No prices right now</b>They come back as soon as someone is selling both sides again.</div>';
  else if (g.state==='in') bets = LV.length ? liveChart(m) + `<div class="src">Live prices from ${esc(tnSrc(LV))} · updated ${ago(LV.reduce((a, o)=>o.updated_at > a ? o.updated_at : a, ''))}</div>` + tnMarkets(m, LV)
      + '<p class="disclaimer">Live bets are placed 5 seconds after you tap, at the price then. If the price gets worse, you choose whether to take it.</p>'
    : S.gameLoading ? bones('lines', 'Getting live prices…') : '<div class="notice">No live prices for this match right now. Bets you placed before the start settle when it ends.</div>';
  return head + bets + `<p class="disclaimer">If a player retires, the match winner is whoever goes through, and a bet that wasn’t decided yet is refunded. If the match never starts, every bet is refunded. A tie-break counts as one game. Each pick settles on the result where its price came from. Real odds, play money only.</p>`;
}
// the match row again (score, start time, result): the live function keeps it up to date
async function tnFresh(m){
  const { data } = await sb.from('matches').select('id,info,status,result,home_score,away_score,commence_time').eq('id', m.id).maybeSingle(); if (!data) return;
  for (const x of new Set([m, S.matches.find(q=>q.id===m.id), S.game?.id===m.id ? S.game : null])) if (x) Object.assign(x, data);
}
async function tnOpen(id){
  const vk = viewKey(), lv = isLiveGame(S.game), hist = sb.from('line_history').select('market_key,label,point,price,at').eq('match_id', id).order('at').order('id').then(r=>{ if (!r.error && S.game?.id===id) S.hist = r.data; });
  S.outs = await (lv ? loadLive(id) : loadOutcomes(id)); if (S.game?.id!==id) return; S.gameLoading = false; softRender(vk);
  await Promise.all([tnFresh(S.game), hist, lv ? liveChartLoad() : null]); if (S.game?.id===id) softRender(vk);
}
setInterval(async ()=>{ const m = S.game; if (!S.booted || document.hidden || S.tab!=='games' || !m || !tn(m) || tnState(m).state!=='in') return; const vk = viewKey(), [outs] = await Promise.all([loadLive(m.id), tnFresh(m), liveChartLoad()]); if (S.game?.id===m.id && outs) S.outs = outs; if (S.game?.id===m.id && !document.querySelector('dialog[open]')) softRender(vk); }, 15000);
// ----- how a tennis bet is doing right now (My Bets, Sweat) -----
function tnLeg(l){
  const m = S.matches.find(x=>x.id===l.match_id) || { ...l, status:'open' }, g = tnState(m), score = g.n ? g.H.map((x, i)=>`${x}–${g.A[i] ?? 0}`).join(', ') : `${tAbbr(l.home)} v ${tAbbr(l.away)}`, // the first name's games first, as on the card
     clock = g.state==='post' ? 'Final' : g.detail;
  if (g.state==='pre' || g.wait) return { k:'pre', text: g.wait ? 'Not started yet' : 'Not started', close:99, w:0, score };
  const out = (k, good, text, w = 50, x = {}) => ({ k, good, text, close: k==='live' ? 1 : 99, w, score, clock, ...x }), unk = t => ({ k:'unk', text:t, close:50, w:50, score, clock }), home = l.sel_label===l.home, pt = Number(l.sel_point), key = l.market_key;
  if (key==='live' && g.state!=='post'){ const o = S.liveO?.get(l.outcome_id), c = o ? pMid(o) : null; if (c==null || !o.active) return unk(tnSay(m, g)); return { k:'live', good:c>=.5, amber:c>=.35 && c<.5, text:`${Math.round(c*100)}% to hit`, close:Math.abs(c-.5)*20, w:Math.max(6, c*100), score, clock }; }
  if (g.state==='post') return unk('Settling');
  const my = home ? g.hs : g.as, op = home ? g.as : g.hs, sum = a => a.reduce((x, y)=>x + y, 0), gm = home ? sum(g.H) - sum(g.A) : sum(g.A) - sum(g.H), cur = (g.H.at(-1) ?? 0) - (g.A.at(-1) ?? 0), lead = home ? cur : -cur, pl = (n, u) => `${n} ${u}${n===1 ? '' : 's'}`;
  if (key==='h2h'){ const d = my - op; return out('live', d > 0 || (!d && lead > 0), d > 0 ? `Ahead by ${pl(d, 'set')}` : d < 0 ? `Behind by ${pl(-d, 'set')}` : lead ? `Level, ${lead > 0 ? 'ahead' : 'behind'} in set ${g.n}` : 'Level', d > 0 ? 75 : d < 0 ? 20 : lead > 0 ? 60 : 45, { amber: d===0 && lead <= 0 }); }
  const sw = /^set(\d)_(winner|games)$/.exec(key);
  if (sw){ const i = Number(sw[1]) - 1, x = g.H[i], y = g.A[i]; if (x==null) return { k:'pre', text:`Starts with set ${i + 1}`, close:60, w:0, score, clock }; const done = tnDone(x, y);
    if (sw[2]==='winner'){ const d = home ? x - y : y - x; return done ? out(d > 0 ? 'won' : 'lost', d > 0, d > 0 ? 'Won the set' : 'Lost the set', 100) : out('live', d > 0, d ? `${d > 0 ? 'Ahead' : 'Behind'} ${Math.max(x, y)}–${Math.min(x, y)}` : `Level at ${x}–${y}`, d > 0 ? 65 : d < 0 ? 30 : 50, { amber: d===0 }); }
    return tnCount(l, x + y, pt, done, 'game', out, pl); }
  if (key==='total_games') return tnCount(l, sum(g.H) + sum(g.A), pt, false, 'game', out, pl);
  if (key==='total_sets') return tnCount(l, g.n, pt, false, 'set', out, pl);
  if (key==='set_spreads' || key==='game_spreads'){ const v = (key==='set_spreads' ? my - op : gm) + pt; return out('live', v > 0, v > 0 ? 'Covering as it stands' : `${pl(Math.ceil(-v) || 1, key==='set_spreads' ? 'set' : 'game')} short`, v > 0 ? 65 : 30, { amber: v <= 0 && v > -2 }); }
  if (key==='set_score'){ const r = / (\d)–(\d)$/.exec(l.sel_label), me = l.sel_label.startsWith(l.home+' '), a = me ? g.hs : g.as, b = me ? g.as : g.hs; if (!r) return unk(tnSay(m, g)); return b > +r[2] || a > +r[1] ? out('lost', false, 'Can’t happen now', 100) : out('live', a >= b, `${a}–${b} now, needs ${r[1]}–${r[2]}`, 25 + a*20, { amber: a < b }); }
  return unk(tnSay(m, g));
}
function tnCount(l, t, pt, done, unit, out, pl){ const over = l.sel_label==='Over'; if (t > pt) return out(over ? 'won' : 'lost', over, over ? `Hit · ${pl(t, unit)}` : `Over the line · ${pl(t, unit)}`, 100);
  return done ? out(over ? 'lost' : 'won', !over, `Finished on ${pl(t, unit)}`, 100) : out('live', !over, over ? `${pl(t, unit)}, needs ${Math.floor(pt) + 1 - t} more` : `${pl(t, unit)} so far, line ${num(pt)}`, over ? Math.max(6, t/(pt || 1)*100) : Math.max(6, 100 - t/(pt || 1)*100), { amber:over }); }
// whose price a live pick is
const exch = o => kal(o) ? 'Kalshi’s' : o.book==='Polymarket' ? 'Polymarket’s' : 'the sportsbook’s';
// ----- what a tennis pick needs, in plain words (js/explain.js) -----
function tnExplain(o, m, type){
  const notes = [], p = o.point==null ? null : Number(o.point), over = o.label==='Over', b = s => `<b>${esc(s)}</b>`, many = n => over ? `${exOver(n)} or more` : `${exUnder(n)} or fewer`;
  if (type==='fut'){ const t = futType(m), who = o.player || o.label, title = m.home || '', yr = /\b20\d\d\b/.exec(title)?.[0] || 'the year', low = title.charAt(0).toLowerCase() + title.slice(1); let means;
    if (t==='champ') means = `You need ${b(`${who} to win the ${title.replace(/^(.*) winner (20\d\d)$/, '$2 $1').replace(/( singles| doubles)? winner$/, '').replace(/ ((wo)?men)'s$/, " $1's title")}`)}.`;
    else if (/^\d\+? Grand Slam/.test(who)) means = `You need ${b(`${title.split(':')[0]} to win ${/\+/.test(who) ? `${who[0]} or more` : `exactly ${who[0]}`} Grand Slam singles titles in ${yr}`)}.`;
    else if (t==='slam') means = `You need ${b(`${who} to win at least one of the four Grand Slams in ${yr}`)}: the Australian Open, French Open, Wimbledon or US Open, in singles.`;
    else if (t==='top5') means = `You need ${b(`${who} to be in the men's top 5 on the last day of ${yr}`)}.`;
    else if (/^Higher/.test(title)) means = `You need ${b(`${who} to be the higher of the two in the singles rankings at the end of ${yr}`)}.`;
    else means = `You need ${b(`${who} to finish ${yr} as the ${/^Women/.test(title) ? "women's" : "men's"} world No. 1 in singles`)}.`;
    if (t==='slam' || t==='top5') notes.push('More than one pick can win.'); notes.push('It settles when the result is official, which can be months away. You can cash out before then, at the price at that time.'); return { type, means, notes }; }
  const k = tnKey(o), sw = /^set(\d)_(winner|games)$/.exec(k), T = esc(o.label), ret = 'If a player retires before this is decided, your stake is refunded.'; let means;
  if (k==='h2h'){ means = `You need <b>${T} to win the match</b>. The score doesn’t matter, only who goes through.`; notes.push('If the other player retires, that counts as a win.'); }
  else if (sw?.[2]==='winner'){ means = `You need <b>${T} to win set ${sw[1]}</b>.`; notes.push(Number(sw[1]) > 2 ? 'If the match ends before that set, your stake is refunded.' : ret); }
  else if (sw){ means = `You need ${b(`${many(p)} games in set ${sw[1]}`)}, both players’ added together.`; notes.push('A tie-break counts as one game, so a 7–6 set has 13.', ret); }
  else if (k==='total_games'){ means = `You need ${b(`${many(p)} games in the match`)}, both players’ added together.`; notes.push('A tie-break counts as one game: a 7–6 set is 13 games.', ret); }
  else if (k==='total_sets'){ means = `You need ${b(`the match to go to ${many(p)} sets`)}.`; notes.push(ret); }
  else if (k==='set_score'){ const r = /^(.*) (\d)–(\d)$/.exec(o.label); means = r ? `You need <b>${esc(r[1])} to win by exactly ${r[2]} sets to ${r[3]}</b>. Any other score loses.` : `You need <b>${T}</b>.`; notes.push(ret); }
  else if (/_spreads$/.test(k)){ const u = k==='set_spreads' ? 'set' : 'game', n = exOver(Math.abs(p)), a = exUnder(Math.abs(p));
    means = p < 0 ? `You need <b>${T} to win at least ${n} more ${u}s than the other player</b>, over the whole match.` : `You need <b>${T} to win more ${u}s than the other player, or end up no more than ${a} behind</b>.`; if (u==='game') notes.push('It’s games that count, not who wins the match.'); notes.push(ret); }
  else if (k==='completed_match'){ const e = o.label==='Ends early'; means = e ? 'You need <b>the match not to be finished</b>: a retirement, a walkover or a disqualification.' : 'You need <b>the match to be played to the end</b>, with nobody retiring.'; }
  else means = `You need <b>${T}</b>.`;
  if (type==='live') notes.push('This is a live price: it moves as the match goes on. The bet is placed 5 seconds after you tap, at the price then.'); else notes.push('If the match never starts, your stake is refunded.');
  return { type, means, notes };
}
const TN_FUTNOTE = '<p class="disclaimer">The chance is worked out from the price, which includes the seller’s margin. Prices come from Kalshi, and next year’s No. 1 from Polymarket until Kalshi lists it. Both are prediction markets: the price is what a winning share costs there right now, and a pick is only priced while buyers and sellers are close. A title settles when the tournament has a winner. A player’s picks pause while they’re on court. Play money only.</p>';
