'use strict';
// ================= UFC =================
// Fights and prices come from the ufc function: Kalshi's, then Polymarket's for what Kalshi doesn't list, then the sportsbooks'. In-game
// prices are the live function's (Kalshi's). A fight has two fighters and no home side, no running score and no model, so there are no
// same-game parlays, watch room, duels or streaks here. ESPN gives one start time for each part of a card, so a later fight on it can
// be open for live bets before it begins: gameState says 'pre' with wait until ESPN has it under way.
const uf = m => sportId(m)==='ufc';
Object.assign(NAMES_SP, { ufc: { h2h:'Winner', win_method:'Method of victory', fight_method:'How the fight ends', go_distance:'Goes the distance', ends_before:'When it ends', totals:'Total rounds', win_round:'Winning round' } });
CATS_SP.ufc = []; POPULAR_SP.ufc = ['h2h','win_method','fight_method','go_distance','ends_before','totals','win_round'];
const UF_SEG = { main:'Main card', pre:'Prelims', early:'Early prelims' }, ufSeg = m => UF_SEG[m.info?.seg] || 'Card';
const ufCardName = m => String(m.info?.card || m.league || 'UFC'), ufT = (m, t) => m.info?.t?.[t===m.home ? 'h' : 'a'] || {};
// surnames, letters and a colour for every fighter on the board (nick, tAbbr and badge read them). Fighters have no team colours: the
// badge's is picked from their name, the way cricket does for sides it has no colours for
function ufTeams(ms){
  const L = [];
  for (const m of ms) if (uf(m)) for (const t of [m.home, m.away]){ let h = 0; for (const x of t) h = (h*31 + x.charCodeAt(0)) >>> 0; const i = ufT(m, t);
    L.push({ d:t, l:'', n:'', s: i.s || t.split(' ').slice(-1)[0], a: i.a || t.split(' ').slice(-1)[0].slice(0, 3).toUpperCase(), c: CK_PAL[h % CK_PAL.length], c2:'FFFFFF' }); }
  addTeams(L);
}
// ESPN's word on each fight of the cards that are on: S.uf, by ESPN's id for the fight
async function ufScores(){
  const on = S.matches.filter(m=>uf(m) && m.status==='open' && m.info?.esp && new Date(m.commence_time) - Date.now() < 10*60e3); if (!on.length) return;
  const d8 = t => new Date(t).toISOString().slice(0, 10).replace(/-/g, ''), days = [...new Set(on.flatMap(m=>[d8(new Date(m.commence_time) - 864e5), d8(m.commence_time)]))].sort(), out = { ...(S.uf || {}) };
  try { const d = await espn(`mma/ufc/scoreboard?dates=${days[0]}-${days.at(-1)}`);
    for (const e of d.events || []) for (const c of e.competitions || []){ const st = c.status || {}, w = (c.competitors || []).find(x=>x.winner===true);
      const how = [...new Set((c.details || []).map(x=>/^Unofficial Winner (\w+)/i.exec(x.type?.text || '')?.[1]?.toLowerCase()).filter(Boolean))];
      out[c.id] = { state: st.type?.state || 'pre', per: Number(st.period) || 0, clk: st.displayClock || '', win: w ? String(w.id) : null, how: how.length===1 ? { kotko:'KO or TKO', submission:'submission', decision:'decision' }[how[0]] || '' : '' }; }
  } catch {}
  S.uf = out;
}
// { state: pre | in | post, wait: its part of the card is on but this fight isn't yet, detail, note, per, win: the winner's name }
function ufState(m){
  const i = m.info || {}, x = { state:i.state, per:i.per, clk:i.clk, how:i.how, ...(S.uf?.[i.esp] || {}) }, over = m.status!=='open' || x.state==='post' || Date.now() - new Date(m.commence_time) > 12*3600e3, begun = started(m); // (12 hours on, the card is over whatever ESPN last said)
  if (over){
    const win = m.result ? (m.result==='home' ? m.home : m.result==='away' ? m.away : null) : x.win ? (String(i.t?.h?.id)===x.win ? m.home : String(i.t?.a?.id)===x.win ? m.away : null) : null;
    const note = i.note || (win ? `${win} won${x.how ? ` by ${x.how}` : ''}${x.how==='decision' || !x.per ? '' : ` in round ${x.per}, ${x.clk}`}` : m.status!=='open' ? 'No winner: a draw or no contest' : 'Waiting for the official result');
    return { uf:true, state:'post', detail:'Final', note, per:x.per, win, how:x.how };
  }
  if (begun && x.state==='in') return { uf:true, state:'in', detail: x.per ? `Round ${x.per}` : 'Live', per:x.per || 0 };
  return { uf:true, state:'pre', wait:begun, detail: begun ? 'Later on this card' : '' };
}
const ufWin = m => { const p = L=>[m.home, m.away].map(t=>L.find(o=>o.label===t)), lv = started(m) ? (S.liveL?.[m.id] || []).filter(o=>o.grp==='Game|Winner') : []; return started(m) ? p(lv) : p((S.lines[m.id] || []).filter(o=>o.market_key==='h2h')); };
const ufMan = (m, t, g) => { const i = ufT(m, t), sub = [i.r, i.f].filter(Boolean).join(' · '); return `<div class="tr ${g.win && g.win!==t ? 'uflost' : ''}">${badge(t)}<span class="tn cond${lw(t)}">${esc(t)}${sub ? `<small>${esc(sub)}</small>` : ''}</span>${g.win===t ? '<b class="ufw">WON</b>' : ''}</div>`; };
function ufCard(m, g = ufState(m)){
  const w = ufWin(m), L = S.lines[m.id] || [], ov = !started(m) && L.find(o=>o.market_key==='totals' && o.label==='Over'), un = !started(m) && L.find(o=>o.market_key==='totals' && o.label==='Under'), n = myBetsOn(m), lv = started(m) && g.state!=='post';
  const top = [m.info?.wt, `${m.info?.rds || 3} rounds`, m.info?.ord===0 ? 'Main event' : ''].filter(Boolean).join(' · ');
  return `<article class="gcard ckc ufc ${g.state==='in' ? 'lcard' : ''} ${S.backTo===m.id?'vt-hero':''}" data-gid="${m.id}"><div class="ckh"><span>${esc(top)}</span><span>${g.state==='in' ? `<span class="live">● ${esc(g.detail)}</span>` : esc(g.detail)}</span></div>
    ${ufMan(m, m.home, g)}${ufMan(m, m.away, g)}${g.state==='post' ? `<p class="cksay">${esc(g.note)}</p>` : ''}
    ${g.state!=='post' && (w[0] || w[1]) ? `<div class="ckb">${homeBtn(w[0], nick(m.home), m.home+' to win')}${homeBtn(w[1], nick(m.away), m.away+' to win')}</div>` : ''}
    ${ov && un ? `<div class="ckb">${homeBtn(ov, `Over ${num(ov.point)} rounds`, fullSel(ov))}${homeBtn(un, `Under ${num(un.point)} rounds`, fullSel(un))}</div>` : ''}
    <button class="gmore" data-game="${m.id}"><span>${n ? `You have ${n} bet${n===1?'':'s'} on this fight` : g.state==='post' ? 'Fight page' : lv && !w[0] && !w[1] ? 'No live prices right now' : 'Method, rounds, distance'}</span><span class="go">${lv ? 'Live bets' : g.state==='post' ? 'Open' : 'More bets'} ›</span></button></article>`;
}
// The list: what's on now, then card by card, the main event first
const ufSrc = L => { const b = [...new Set(L.map(o=>/^(Kalshi|Polymarket)$/i.test(o.book) ? o.book[0].toUpperCase() + o.book.slice(1) : 'US sportsbooks'))].sort(); return b.join(', ').replace(/, ([^,]*)$/, ' and $1'); };
function ufList(all){
  const at = S.syncs.ufc?.last_ok_at, L = all.flatMap(x=>S.lines[x.m.id] || []), src = at && L.length ? `<div class="src">Real UFC odds from ${esc(ufSrc(L))} · updated ${ago(at)}</div>` : '';
  if (!all.length) return dayPills() + ufEmpty();
  const on = all.filter(x=>x.g.state==='in'), by = new Map(); for (const x of all) if (x.g.state!=='in'){ const k = x.m.info?.ev || ufCardName(x.m); (by.get(k) ?? by.set(k, []).get(k)).push(x); }
  let html = dayPills() + xBreakBanner() + src, shown = on.length, extras = gameMovers() + xChecklist();
  if (on.length) html += `<div class="slot cond"><span><span class="live">● ON NOW</span>${on.some(x=>S.liveL?.[x.m.id]?.length) ? ' · BET LIVE' : ''}</span></div>` + on.map(x=>ufCard(x.m, x.g)).join('');
  // cards with fights to come first, soonest first; finished ones after them, latest first
  const t = l => Math.min(...l.map(x=>+new Date(x.m.commence_time))), left = l => l.some(x=>x.g.state==='pre');
  for (const l of [...by.values()].sort((a, b)=>left(b) - left(a) || (left(a) ? t(a) - t(b) : t(b) - t(a)))){
    const [name, bout] = ufCardName(l[0].m).split(/:\s*/), ord = { main:0, pre:1, early:2 }; let seg = null;
    html += `<div class="ufh"><h2 class="cond">${esc(bout || name)}</h2><p>${esc([bout ? name : '', dayKey(Math.max(...l.map(x=>+new Date(x.m.commence_time)))), l[0].m.info?.venue].filter(Boolean).join(' · '))}</p></div>`;
    for (const { m, g } of l.sort((a, b)=>(ord[a.m.info?.seg] ?? 0) - (ord[b.m.info?.seg] ?? 0) || (a.m.info?.ord ?? 99) - (b.m.info?.ord ?? 99))){
      const k = `${m.info?.seg}|${m.commence_time}`;
      if (k!==seg){ if (extras && shown >= 3 && seg!=null){ html += extras; extras = ''; } seg = k; html += `<div class="slot cond"><span>${esc(ufSeg(m).toUpperCase())} · ${esc(timeStr(m.commence_time).toUpperCase())}${esc(untilStr(m.commence_time).toUpperCase())}</span></div>`; }
      html += ufCard(m, g); shown++; }
  }
  return html + extras + '<p class="disclaimer">Real odds, play money only — no real wagering. Schedule and results from ESPN.</p>';
}
// nothing priced: the next cards, from ESPN's calendar
function ufEmpty(){
  const F = X.ufNext ??= { at:0 };
  if (Date.now() - F.at > 3600e3 && !F.busy){ F.busy = true;
    espn('mma/ufc/scoreboard').then(d=>{ F.rows = (d.leagues?.[0]?.calendar || []).filter(c=>new Date(c.startDate) > new Date()).slice(0, 6).map(c=>({ n:c.label, at:c.startDate })); }).catch(()=>{}).finally(()=>{ F.busy = false; F.at = Date.now(); if (S.tab==='games' && S.sport==='ufc' && !S.game) softRender(viewKey()); }); }
  return `<div class="empty"><b>No UFC fights with odds right now</b>A fight shows up here once somebody posts a real price on both fighters, usually about two weeks before the card.${otherSports()}</div>`
    + (F.rows?.length ? `<div class="day cond">NEXT CARDS</div><div class="list scfx">${F.rows.map(r=>`<div class="scf"><b class="cond">${esc(r.n)}</b><small>${esc(dayKey(r.at))}</small></div>`).join('')}</div><p class="disclaimer">Schedule from ESPN.</p>` : '');
}
// ----- a fight's page: one block a market, the same before the fight and live -----
const UF_LIVE = { 'Winner':'h2h', 'Method of victory':'win_method', 'How the fight ends':'fight_method', 'Goes the distance':'go_distance', 'When it ends':'ends_before', 'Winning round':'win_round' };
const UF_SAY = { win_method:'Who wins, and how. A disqualification counts with the knockouts on Kalshi.', fight_method:'How it ends, whoever wins.', go_distance:'All the scheduled rounds, then the judges.', totals:'Half a round is 2:30: over 1.5 needs the fight to pass 2:30 of round 2.', win_round:'The round a fighter ends it in. A win on the scorecards has its own pick.' };
function ufMarket(key, outs, open, m, live){
  const title = NAMES_SP.ufc[key], of = t => outs.filter(o=>o.label.startsWith(t + ' ')), rest = outs.filter(o=>!o.label.startsWith(m.home + ' ') && !o.label.startsWith(m.away + ' ')); let body = '', n = outs.length;
  const grid = (list, f, c = 'grid') => list.length ? `<div class="${c}">${list.map(o=>oddBtn(o, f(o))).join('')}</div>` : '';
  if (key==='h2h') body = grid([m.home, m.away].map(t=>outs.find(o=>o.label===t)).filter(Boolean), o=>nick(o.label), 'grid2');
  else if (key==='win_method' || key==='win_round'){
    const rank = o => key==='win_round' ? Number(o.label.slice(-1)) : /KO/.test(o.label) ? 0 : /submission/.test(o.label) ? 1 : 2, name = o => key==='win_round' ? 'Round ' + o.label.slice(-1) : /disqualification/.test(o.label) ? 'KO/TKO/DQ' : /KO/.test(o.label) ? 'KO/TKO' : /submission/.test(o.label) ? 'Submission' : 'Decision';
    body = [m.home, m.away].map(t=>{ const l = of(t).sort((a, b)=>rank(a) - rank(b)); return l.length ? `<div class="glabel">${esc(t)}</div>${grid(l, name)}` : ''; }).join('') + (rest.length ? `<div class="glabel">Either way</div>${grid(rest, o=>o.label, 'grid2 uf1')}` : '');
  } else if (key==='fight_method') body = grid(outs.slice().sort((a, b)=>a.price - b.price), o=>/disqualification/.test(o.label) ? 'KO/TKO/DQ' : /KO/.test(o.label) ? 'KO/TKO' : o.label.replace(/^Ends by (.)/, (_, c)=>c.toUpperCase()), 'grid2');
  else if (key==='go_distance') body = grid(outs.slice().sort((a, b)=>/^Goes/.test(b.label) - /^Goes/.test(a.label)), o=>/^Goes/.test(o.label) ? 'Yes' : 'No', 'grid2');
  else if (key==='ends_before'){
    const r = [...new Set(outs.map(o=>o.label.slice(-1)))].sort(); n = r.length;
    body = r.map(k=>`<div class="prow"><div class="pname">Over before round ${esc(k)}?</div><div class="ou">${oddBtn(outs.find(o=>o.label===`Ends before round ${k}`), 'Yes')}${oddBtn(outs.find(o=>o.label===`Reaches round ${k}`), 'No')}</div></div>`).join('');
  } else if (key==='totals'){
    const pts = [...new Set(outs.map(o=>+o.point))].sort((a, b)=>a - b); n = pts.length;
    body = pts.map(p=>`<div class="prow"><div class="pname">${num(p)} rounds<small>2:30 of round ${Math.ceil(p)}</small></div><div class="ou">${['Over','Under'].map(l=>oddBtn(outs.find(o=>o.label===l && +o.point===p), { n:l, v:num(p) })).join('')}</div></div>`).join('');
  }
  const mk = (live ? 'live:' : '') + 'uf:' + key; open = S.mkOpen?.[`${m.id}:${mk}`] ?? open;
  return body ? `<details class="mk" data-mk="${mk}" ${open ? 'open' : ''}><summary>${esc(title)}<span class="n">${n}</span></summary><div class="mkb">${UF_SAY[key] ? `<p class="ufs">${esc(UF_SAY[key])}</p>` : ''}${body}</div></details>` : '';
}
function ufPage(m){
  const g = ufState(m), begun = started(m), live = begun && g.state!=='post', i = m.info || {}, when = `${dayKey(m.commence_time)} · ${UF_SEG[i.seg] ? ufSeg(m).toLowerCase() + ' from ' : ''}${timeStr(m.commence_time)}`;
  const head = `<button class="back" data-back="1">‹ All fights</button><article class="gcard ckc ckhead ufc vt-hero"><div class="ckh"><span>${esc(ufCardName(m))}</span><span>${g.state==='in' ? `<span class="live">● ${esc(g.detail)}</span>` : esc(g.detail)}</span></div>
    ${ufMan(m, m.home, g)}${ufMan(m, m.away, g)}${g.state==='post' ? `<p class="cksay">${esc(g.note)}</p>` : ''}<p class="ckv">${esc([i.wt, `${i.rds || 3} rounds`, when, i.venue].filter(Boolean).join(' · '))}</p></article>`;
  const outs = live ? S.outs.filter(isLive) : begun ? [] : S.outs.filter(o=>!isLive(o)), by = new Map();
  for (const o of outs){ const k = live ? UF_LIVE[String(o.grp).split('|')[1]] : o.market_key.replace(/^alternate_/, ''); if (k) (by.get(k) ?? by.set(k, []).get(k)).push(o); }
  // the main rounds line is one of the alternates too: one button each
  if (by.has('totals')) by.set('totals', [...new Map(by.get('totals').map(o=>[o.label + o.point, o])).values()]);
  const keys = POPULAR_SP.ufc.filter(k=>by.has(k)); let bets = '';
  if (g.state!=='post') bets = keys.length
    ? (live ? liveChart(m) : '') + `<div class="src">${live ? `Live prices from Kalshi, a US prediction market · updated ${ago(outs.reduce((a, o)=>o.updated_at > a ? o.updated_at : a, ''))}` : `Prices from ${esc(ufSrc(outs))} · ${outs.length} odds`}</div>`
      + keys.map((k, n)=>ufMarket(k, by.get(k), n < 3, m, live)).join('') + (live ? '' : lineMoves(m))
    : S.gameLoading ? bones('lines', 'Getting the prices…') : `<div class="empty"><b>No ${live ? 'live ' : ''}prices right now</b>${live ? 'Live bets use Kalshi’s prices, and Kalshi isn’t trading this fight at the moment. Bets you placed before still settle.' : 'They come back as soon as both fighters are for sale again.'}</div>`;
  const rule = live ? 'Live bets are placed 5 seconds after you tap, at the price then. If the price gets worse, you choose whether to take it. They settle on Kalshi’s result. '
    : begun ? '' : `Betting before the fight closes when ${UF_SEG[i.seg] ? `the ${i.seg==='main' ? 'main card starts' : ufSeg(m).toLowerCase() + ' start'}` : 'the card starts'}. After that you can bet live. `;
  return head + bets + `<p class="disclaimer">${rule}A draw or no contest refunds a bet on the winner; the other bets settle as Kalshi, Polymarket or, for a sportsbook price, ESPN’s result has them. If the fight is called off or an opponent changes, your stake comes back. One pick a fight in a parlay. Real odds, play money only.</p>`;
}
// how a UFC bet is doing right now (My Bets, Sweat). Nobody scores a fight as it goes, so a pick is only called once the rounds decide it
function ufLeg(l){
  const m = S.matches.find(x=>x.id===l.match_id) || S.matches.find(x=>uf(x) && x.home===l.home && x.away===l.away) || { ...l, status:'open' }, g = ufState(m), score = `${nick(l.home)} v ${nick(l.away)}`, clock = g.state==='post' ? 'Final' : g.detail;
  const out = (k, good, text, w = 50, x = {}) => ({ k, good, text, close: k==='live' ? 1 : 99, w, score, clock, ...x }), unk = t => ({ k:'unk', text:t, close:50, w:50, score, clock });
  if (l.market_key==='live' && g.state!=='post'){ const o = S.liveO?.get(l.outcome_id), c = o ? pMid(o) : null; if (c==null || !o.active) return unk(g.wait ? 'This fight is still to come' : clock);
    return out('live', c >= .5, `${Math.round(c*100)}% to hit`, Math.max(6, c*100), { amber: c >= .35 && c < .5, close: 10 }); } // (never a "closest call": those are counted in scores)
  if (g.state==='pre') return { k:'pre', text: g.wait ? 'Later on this card' : 'Not started', close:99, w:0, score };
  if (g.state==='post') return unk(g.note);
  const s = String(l.sel_label), per = g.per || 0, r = Number(/round (\d)$/.exec(s)?.[1]), won = t => out('won', true, t, 100), lost = t => out('lost', false, t, 100);
  if (/^Reaches round/.test(s) && per >= r) return won(`Round ${per} has started`);
  if (/^Ends before round/.test(s) && per >= r) return lost(`Round ${per} has started`);
  if (/ in round \d$/.test(s) && per > r) return lost(`Round ${r} is over`);
  if (l.market_key.replace(/^alternate_/, '')==='totals' && per > Math.ceil(Number(l.sel_point))) return s==='Over' ? won(`Into round ${per}`) : lost(`Into round ${per}`);
  return unk(clock);
}
const ufResult = x => S.matches.find(q=>q.id===x.match_id)?.info?.note || (x.result==='draw' ? 'No winner: a draw or no contest' : `${x.result==='home' ? x.home : x.away} won`);
// what a pick means, in plain words (js/explain.js)
function ufExplain(o, m){
  const s = String(o.label), k = isLive(o) ? UF_LIVE[String(o.grp).split('|')[1]] : o.market_key.replace(/^alternate_/, ''), r = /round (\d)$/.exec(s)?.[1], notes = [], who = [m.home, m.away].find(t=>s.startsWith(t)), rds = m.info?.rds || 3; let means;
  if (k==='h2h'){ means = `You need <b>${esc(s)} to win the fight</b>, by any method.`; notes.push('A draw or a no contest refunds your stake.'); }
  else if (k==='win_method'){ means = who ? `You need <b>${esc(who)} to win ${esc(s.slice(who.length + 1))}</b>. Any other ending loses, a win another way included.` : 'You need <b>the fight to have no winner</b>.'; if (/decision/.test(s)) notes.push('A decision is the judges’ scorecards after the last round.'); }
  else if (k==='fight_method') means = /^Draw/.test(s) ? 'You need <b>the fight to have no winner</b>.' : `You need <b>the fight to end ${esc(s.replace(/^Ends /, ''))}</b>. It doesn’t matter who wins.`;
  else if (k==='go_distance') means = /^Goes/.test(s) ? `You need <b>all ${rds} rounds to be fought</b> and the judges to decide it.` : `You need <b>the fight to be stopped before the end of round ${rds}</b>. It doesn’t matter who wins.`;
  else if (k==='ends_before') means = /^Ends/.test(s) ? `You need <b>the fight to be over before round ${r} starts</b>.` : `You need <b>round ${r} to start</b>.`;
  else if (k==='win_round') means = who ? `You need <b>${esc(who)} to win in round ${r}</b>. A win in any other round, or on the scorecards, loses.` : 'You need <b>nobody to win inside the distance</b>: the judges decide it, or there is no winner.';
  else { const p = Number(o.point); means = `You need <b>the fight to ${s==='Over' ? 'go past' : 'end before'} 2:30 of round ${Math.ceil(p)}</b>.`; notes.push('Half a round is 2:30. Exactly on it refunds your stake.'); }
  notes.push('If the fight is called off, your stake is refunded.');
  if (isLive(o)) notes.push('This is a live price: it moves as the fight goes on. The bet is placed 5 seconds after you tap, at the price then.');
  return { means, notes };
}
// futures: what the title of a UFC market asks (sync-kalshi-futures writes it)
function ufFutMeans(o, m){
  const t = String(m?.home || ''), w = esc(o.player || o.label), x = futType(m);
  if (x==='title') return [`You need <b>${w} to be the ${esc(t.replace(/ champion.*/, '').toLowerCase().replace(/^women's/, 'women’s'))} champion</b> on the last day of ${esc(t.slice(-4))}.`, 'An interim title doesn’t count.'];
  if (x==='p4p') return [`You need <b>${w} to be #1 in the UFC’s pound-for-pound rankings</b> at the end of ${esc(t.slice(-4))}.`];
  if (x==='next') return [`You need <b>${w} to be ${esc(t)}</b>.`, 'The fight has to start. If the opponent is somebody who isn’t listed, or there’s no fight in time, every pick loses.'];
  if (x==='nextpm') return [`You need <b>${w} to be announced as ${esc(t)}</b> by the UFC, with a date.`, 'The announcement decides it, even if the fight then falls through.'];
  return [`You need <b>${w} ${esc(t.charAt(0).toLowerCase() + t.slice(1))}</b>.`];
}
const UF_FUT_NOTE = 'Prices come from Kalshi, and from Polymarket for the fighters and questions Kalshi doesn’t list. Both are prediction markets: the price is what a winning share costs there right now. Picks settle on the official result of the same market. In a next-opponent market every pick loses if the opponent turns out to be somebody who isn’t listed. Picks pause while a fighter they are about is on that night’s card.';
