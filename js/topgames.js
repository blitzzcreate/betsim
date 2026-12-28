'use strict';
// ---------- top games: the screen the app opens on ----------
// Every sport on one screen: the games you have bets on, games in progress, the game of the day, then the best upcoming games
// in start-time order. A game makes the list for a reason, shown as a tag: one of your teams, a ranked matchup, the closest
// line of its sport, the most bets on BetSim, a line that moved, or a game where the BetSim model disagrees with the market.
const FAV = (()=>{ try { const f = JSON.parse(store.get('betsim_favs')); const to = x=>x==='mls' ? 'soccer' : x; return { teams: Array.isArray(f?.teams) ? f.teams.map(x=>({ ...x, sp: to(x.sp) })) : [], sports: Array.isArray(f?.sports) ? [...new Set(f.sports.map(to))] : [] }; } catch { return { teams:[], sports:[] }; } })();
const favSave = () => store.set('betsim_favs', JSON.stringify(FAV));
const isFav = t => FAV.teams.some(x=>x.t===t);
const favSports = () => [...new Set([...FAV.sports, ...FAV.teams.map(x=>x.sp)])];
const STAR = on => `<svg width="16" height="16" viewBox="0 0 24 24" fill="${on ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/></svg>`;
const favBtn = (t, sp) => `<button class="favb ${isFav(t) ? 'on' : ''}" data-fav="${esc(t)}" data-favsport="${sp}" aria-pressed="${isFav(t)}">${STAR(isFav(t))}<span>${esc(nick(t))}</span></button>`;
const favRow = m => `<div class="favrow"><small>Favourite teams always show on Top games</small>${favBtn(m.away, sportId(m))}${favBtn(m.home, sportId(m))}</div>`;
function favToggle(t, sp){
  const i = FAV.teams.findIndex(x=>x.t===t); if (i >= 0) FAV.teams.splice(i, 1); else FAV.teams.push({ t, sp });
  favSave(); toast(i >= 0 ? `${nick(t)} removed from favourites` : `${nick(t)} added to favourites`);
  if ($('#dlg2').classList.contains('open') && $('#favDlg')) favDlg(); render();
}
function favDlg(){
  const sports = Object.keys(SPORTS).map(id=>`<button class="favb ${FAV.sports.includes(id) ? 'on' : ''}" data-favsp="${id}" aria-pressed="${FAV.sports.includes(id)}">${STAR(FAV.sports.includes(id))}<span>${esc(SPORTS[id].label)}</span></button>`).join('');
  const teams = FAV.teams.length ? FAV.teams.map(x=>`<div class="favt">${badge(x.t)}<span><b>${esc(x.t)}</b><small>${esc(SPORTS[x.sp]?.label || '')}</small></span><button class="linkb" data-fav="${esc(x.t)}" data-favsport="${x.sp}">Remove</button></div>`).join('')
    : '<p class="muted small" style="margin:6px 0 0">No teams yet. Open any game and tap a team’s star, or expand a game on Top games.</p>';
  openDlg(`<div id="favDlg"><h2 class="cond">FAVOURITES</h2><div class="gcap">SPORTS · SHOWN FIRST</div><div class="favsp">${sports}</div>
    <div class="gcap" style="margin-top:14px">TEAMS · THEIR GAMES ALWAYS MAKE TOP GAMES</div>${teams}<button class="btn ghost" id="dlgClose" style="margin-top:14px">Done</button></div>`);
}
// 1: games you have open bets on, with the score and how your picks there are doing
function myGames(){
  const G = new Map();
  for (const x of S.bets) if (x.status==='pending') for (const l of (x.legs || [x])){
    if (isFut(l) || !l.home || !l.away) continue;
    const m = S.matches.find(q=>q.id===l.match_id) || S.matches.find(q=>q.home===l.home && q.away===l.away); if (!m) continue;
    const e = G.get(m.id) || { m, bets: new Set(), ss: [] }; e.bets.add(x.id); e.ss.push(legLive({ ...l, legStatus: x.legs ? l.status : null })); G.set(m.id, e);
  }
  return [...G.values()].map(e=>({ ...e, g: gameState(e.m) })).filter(e=>e.g.state!=='post' || e.ss.some(s=>!['won','lost','void'].includes(s.k)))
    .sort((a, b)=>(b.g.state==='in') - (a.g.state==='in') || new Date(a.m.commence_time) - new Date(b.m.commence_time)).slice(0, 12);
}
function myStrip(){
  const L = myGames(); if (!L.length) return '';
  const chip = ({ m, g, bets, ss }) => {
    if (gfField(m)) return gfChip(m, g);
    const live = ss.filter(s=>!['pre','won','lost','void'].includes(s.k)), c = live.map(swCls), n = bets.size;
    const st = !live.length ? ['pre', `${n} bet${n===1?'':'s'}`] : c.includes('no') ? ['no', c.every(v=>v==='no') ? 'Behind' : 'Mixed'] : c.includes('warn') ? ['warn', 'Close'] : ['ok', 'On track'];
    const ok = g.as!=null && !Number.isNaN(g.as), r = (t, sc) => `<span>${badge(t)}${esc(tAbbr(t))}<b class="cond">${ok ? sc : ''}</b></span>`;
    return `<button class="lchip mych" data-game="${m.id}" aria-label="${tn(m) ? esc(m.home)+' v '+esc(m.away) : esc(m.away)+' at '+esc(m.home)}, your bets: ${esc(st[1])}"><small class="${g.state==='in'?'live':''}">${g.state==='in' ? '● '+esc(g.detail||'Live') : g.state==='post' ? 'FINAL' : esc(timeStr(m.commence_time))}</small>${tn(m) ? r(m.home, g.hs) + r(m.away, g.as) : r(m.away, g.as) + r(m.home, g.hs)}<em class="sw-${st[0]}">${esc(st[1])}${live.length && n > 1 ? ` · ${n} bets` : ''}</em></button>`; };
  return `<div class="tgl">YOUR GAMES · ${L.length}</div><div class="lstrip" aria-label="Games you have bets on">${L.map(chip).join('')}</div>`;
}
// 4 + 5: why a game is on the list, and how much that counts
function topPicks(skip){
  const now = Date.now(), out = [], edges = GD[gdKey()]?.edges || {};
  const betsOn = new Map(); for (const r of X.pop || []) if (r.market_key!=='outrights') betsOn.set(r.match_id, (betsOn.get(r.match_id) || 0) + Number(r.bets || 0));
  const moved = new Map(); for (const r of S.movers || []){ if (r.market_key==='h2h' || (r.market_key==='spreads' && Math.sign(Number(r.to_point))!==Math.sign(Number(r.from_point)))) continue; const d = Math.abs(Number(r.to_point) - Number(r.from_point)); if (d > (moved.get(r.match_id) || 0)) moved.set(r.match_id, d); }
  for (const id of Object.keys(SPORTS)){
    const c = S.matches.filter(m=>sportId(m)===id && m.id!==skip && m.status==='open' && !started(m) && (S.lines[m.id] || []).length && (id!=='cricket' || ckTop(m) || isFav(m.home) || isFav(m.away)) && (id!=='tennis' || tnBig(m))).map(m=>{
      const L = S.lines[m.id], a = L.find(o=>/^h2h(_3_way)?$/.test(o.market_key) && o.label===m.away), h = L.find(o=>/^h2h(_3_way)?$/.test(o.market_key) && o.label===m.home);
      return { m, gap: a && h ? Math.abs(1/a.price - 1/h.price) : 1, soon: new Date(m.commence_time) - now < 30*3600e3, fav: isFav(m.home) || isFav(m.away) }; })
      .filter(x=>x.soon || (x.fav && new Date(x.m.commence_time) - now < 4*864e5));
    const soon = c.filter(x=>x.soon), minGap = Math.min(1, ...soon.map(x=>x.gap)), maxBets = Math.max(0, ...soon.map(x=>betsOn.get(x.m.id) || 0));
    const minMove = id==='nhl' || id==='mlb' ? .5 : 1.5;
    for (const x of c){ const m = x.m, tags = []; let sc = 3*Math.max(0, 1 - x.gap/.3);
      if (x.fav){ tags.push(['fav', 'YOUR TEAM']); sc += 100; }
      const rk = rkOn(id) ? [rankOf(m.home, id), rankOf(m.away, id)].filter(Boolean).length : 0;
      if (rk===2){ tags.push(['hot', 'RANKED MATCHUP']); sc += 6; } else if (rk===1){ tags.push(['', 'RANKED TEAM']); sc += 3; }
      const e = edges[m.id]; if (e >= .04){ tags.push(['mod', `MODEL DISAGREES · ${Math.round(e*100)} PTS`]); sc += 5; }
      const mv = moved.get(m.id) || 0; if (mv >= minMove){ tags.push(['warn', `LINE MOVED ${num(mv)}`]); sc += 4 + Math.min(3, mv/2); }
      const nb = betsOn.get(m.id) || 0; if (nb >= 2 && nb===maxBets){ tags.push(['', 'MOST BET']); sc += 4; }
      if (id==='ufc' && m.info?.ord===0){ tags.push(['hot', 'MAIN EVENT']); sc += 6; }
      if (x.soon && x.gap===minGap && x.gap < .08){ tags.push(['', 'CLOSEST LINE']); sc += 2; }
      x.tags = tags; x.sc = sc; }
    const keep = c.sort((a, b)=>b.sc - a.sc || a.m.id - b.m.id).filter((x, i)=>x.fav || (x.soon && i < (id==='cricket' ? 2 : 3) + c.filter(q=>q.fav).length));
    out.push(...keep.map(x=>({ m: x.m, tags: x.tags })));
  }
  return out.sort((a, b)=>new Date(a.m.commence_time) - new Date(b.m.commence_time) || a.m.id - b.m.id);
}
const tgTags = tags => tags.slice(0, 2).map(([c, t])=>`<i class="tgtag ${c==='fav' ? 'yt' : c}">${c==='fav' ? '★ ' : ''}${esc(t)}</i>`).join('');
// 14: one line per game; tap to open the full card
function tgRow(m, tags){
  const open = X.tgOpen?.has(m.id), L = S.lines[m.id] || [], sa = L.find(o=>o.market_key==='spreads' && o.label===m.away), sh = L.find(o=>o.market_key==='spreads' && o.label===m.home);
  const fv = sa && sh ? (Number(sh.point) < 0 ? [m.home, sh] : Number(sa.point) < 0 ? [m.away, sa] : null) : null;
  const line = fv ? `${tAbbr(fv[0])} ${signed(Number(fv[1].point))}` : sa ? 'Pick’em' : '';
  return `<div class="tgrw ${open ? 'open' : ''}"><button class="tgr" data-tgx="${m.id}" aria-expanded="${!!open}">${badge(m.away)}${badge(m.home)}<span class="t"><b class="cond">${esc(vs(m))}</b>${tags.length ? `<span class="tgs">${tgTags(tags)}</span>` : ''}</span><span class="ln cond">${esc(line)}</span><i class="chev" aria-hidden="true">⌄</i></button>
    ${open ? gameCard(m) + favRow(m) : ''}</div>`;
}
// ---------- Top games, take B: rank banner, a short Game of the day, hot streaks, crowd parlay, last night, futures, two-column games ----------
const capT = s => s[0] + s.slice(1).toLowerCase();
const tgWhen = m => (dayKey(m.commence_time)===dayKey(Date.now()) ? '' : new Date(m.commence_time).toLocaleDateString(undefined, { weekday:'short' }) + ' ') + timeStr(m.commence_time);
// your monthly rank (get_season), with three numbers about tonight: open bets, your daily-call run, your place among friends this week
function rankBanner(){
  if (!pid) return '';
  if ((!EN.season || Date.now() - EN.seasonAt > 300e3) && !EN.seasonBusy) setTimeout(seasonLoad, 0);
  if ((!EN.calls || Date.now() - EN.callsAt > 600e3) && !EN.callsBusy) setTimeout(callsLoad, 0);
  fwLoad();
  const d = EN.season; if (!d?.seasons) return '';
  const cur = d.seasons.find(x=>x.k===0) || { n:0, staked:0, profit:0 }, n = Number(cur.n), min = Number(d.min) || 10, ret = seasonRet(cur, d);
  const pc = v => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}%`, i = n >= min ? tierOf(ret) : -1, t = SEASON_T[i], nx = SEASON_T[i + 1];
  let name = 'UNRANKED', cls = 'tz-u', bar = 'tz-b', letter = '–', sub, goal, p, ends = null;
  if (n < min){ letter = '?'; sub = `${n} of ${min} bets settled`; goal = `Settle ${min - n} more bet${min - n===1 ? '' : 's'}`; p = n/min*100; }
  else if (i < 0){ sub = `${pc(ret)} this month`; goal = `${toTier(10, ret, d)} more to Bronze`; p = Math.max(0, ret)/10*100; ends = ['+0%', '+10%']; }
  else { name = t[0]; cls = bar = t[2]; letter = t[0][0]; sub = `${pc(ret)} this month`;
    if (nx){ goal = `${toTier(nx[1], ret, d)} more to ${capT(nx[0])}`; p = (ret - t[1])/(nx[1] - t[1])*100; ends = [`+${t[1]}%`, `+${nx[1]}%`]; } else { goal = 'The top tier'; p = 100; } }
  const days = `${d.days_left} day${d.days_left===1 ? '' : 's'} left`;
  const open = (S.bets || []).filter(x=>x.status==='pending'), st = open.reduce((a, x)=>a + Number(x.stake || 0), 0);
  const c = EN.calls, s = Number(c?.streak) || 0, R = EN.fw || [], me = R.findIndex(r=>r.me);
  const stat = (big, small) => `<span><b class="cond">${big}</b><small>${small}</small></span>`;
  const stats = [stat(open.length, open.length ? `open · ${money(st).replace('.00', '')}` : 'open bets'),
    c ? stat(s, `call${s===1 ? '' : 's'} in a row`) : '',
    R.length >= 2 && me >= 0 ? stat(ordn(me + 1), `of ${R.length} friends this week`) : ''].join('');
  return `<button class="card rkb" data-erank="1" aria-label="${esc(capT(name))}, ${esc(sub)}. ${esc(goal)}, ${esc(days)}. Open your rank">
    <span class="rkt">${SHIELD(cls, letter, 46)}<span class="rkn"><b class="cond ${cls}">${name}</b><small>${esc(sub)}</small></span>
      <span class="rkp"><span class="rkg"><b>${esc(goal)}</b></span><span class="achp ${bar}"><i style="width:${Math.max(3, Math.min(100, Math.round(p)))}%"></i></span><span class="rke">${ends ? `<small>${ends[0]}</small>` : ''}<small>${esc(days)}</small>${ends ? `<small>${ends[1]}</small>` : ''}</span></span></span>
    <span class="rks">${stats}</span></button>`;
}
// the Game of the day's numbers from the 10,000 simulated games (shared by the short card and the full one)
function gdNums(m, s){
  const L = S.lines[m.id] || [], f = (k, l) => L.find(o=>o.market_key===k && o.label===l);
  const home = s.hw >= s.aw, T = home ? m.home : m.away, O = home ? m.away : m.home, wins = home ? s.hw : s.aw, pct = Math.round(wins/s.n*100);
  const sp = f('spreads', T), mlT = f('h2h', T), mlO = f('h2h', O), ov = f('totals', 'Over'); if (!sp || !mlT || !mlO) return null;
  const pT = Number(sp.point), c = -pT, M = s.cnt.map(([mg, k])=>[home ? mg : -mg, k]).sort((a, b)=>a[0] - b[0]), avg = (home ? 1 : -1)*(s.ah - s.aa);
  const z1 = Math.max(0, c), share = t => Math.round(M.reduce((a, [mg, k])=>a + (t(mg) ? k : 0), 0)/s.n*100);
  const left = share(mg=>c >= 0 ? mg <= 0 : mg < c), right = share(mg=>mg > z1 || (c < 0 && mg > 0)), mid = Math.max(0, 100 - left - right);
  const leg = c > 0 ? [['var(--good)', `${nick(T)} cover ${signed(pT)}`, right], ['var(--gdmid)', 'Win, no cover', mid], ['var(--gdlose)', `${nick(O)} win`, left]]
            : c < 0 ? [['var(--good)', `${nick(T)} win`, right], ['var(--gdmid)', `Lose, cover ${signed(pT)}`, mid], ['var(--gdlose)', `${nick(O)} cover`, left]]
            : [['var(--good)', `${nick(T)} win`, right], ['var(--gdlose)', `${nick(O)} win`, left]];
  const mk = Math.round((1/mlT.price)/((1/mlT.price) + (1/mlO.price))*100);
  return { home, T, O, wins, pct, sp, mlT, mlO, ov, pT, c, M, avg, leg, mk };
}
// a small version of the margin curve, coloured like the legend under it (the numbers are in the legend)
function gdMini(M, c){
  const W = 108, H = 42, n = M.reduce((a, x)=>a + x[1], 0), avg = M.reduce((a, x)=>a + x[0]*x[1], 0)/n;
  const sd = Math.sqrt(M.reduce((a, x)=>a + x[1]*(x[0] - avg)**2, 0)/n) || 1, bw = Math.max(.6, sd/4), lo = avg - 2.6*sd, hi = avg + 2.6*sd;
  const dens = x => M.reduce((a, [m, k])=>a + k*Math.exp(-((x - m)**2)/(2*bw*bw)), 0);
  const pk = Math.max(...Array.from({ length: 41 }, (_, i)=>dens(lo + (hi - lo)*i/40))) || 1, X = v => (v - lo)/(hi - lo)*W, Y = p => H - 1 - p/pk*(H - 4);
  const area = (a, b, fill) => { a = Math.max(a, lo); b = Math.min(b, hi); if (b <= a) return '';
    const p = Array.from({ length: 21 }, (_, i)=>a + (b - a)*i/20); return `<path d="M${X(a).toFixed(1)},${Y(0).toFixed(1)} ${p.map(v=>`L${X(v).toFixed(1)},${Y(dens(v)).toFixed(1)}`).join(' ')} L${X(b).toFixed(1)},${Y(0).toFixed(1)} Z" fill="${fill}"/>`; };
  const z0 = Math.min(0, c), z1 = Math.max(0, c), xc = Math.max(0, Math.min(W, X(c))).toFixed(1);
  return `<svg class="gdmini" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">${area(lo, z0, 'var(--gdlose)')}${area(z0, z1, 'var(--gdmid)')}${area(z1, hi, 'var(--good)')}<line x1="${xc}" x2="${xc}" y1="0" y2="${H}" stroke="var(--text)" stroke-width="1.5" stroke-dasharray="3 2"/></svg>`;
}
function gdCallBtn(m){
  if (!pid) return '';
  if ((!EN.calls || Date.now() - EN.callsAt > 600e3) && !EN.callsBusy) setTimeout(callsLoad, 0);
  const c = EN.calls || {}, s = Number(c.streak) || 0, team = c.today==='home' ? m.home : c.today==='away' ? m.away : null;
  return `<button class="hb gdcb2 ${X.gdCall ? 'on' : ''}" data-gdcall="1" aria-expanded="${!!X.gdCall}"><b>${team ? 'YOUR CALL: ' + esc(tAbbr(team)) : 'FREE CALL'}</b><small>${s ? `${s} in a row` : 'Pick winner'}</small></button>`;
}
// the short Game of the day: who the model favours and how often, the three main bets, and your free call; the full card opens from it
function gdShort(){
  const g = GD[gdKey()];
  if (!g || g.st==='load' || X.gdFull) return gameOfDay();
  const m = g.mid && S.matches.find(x=>x.id===g.mid); if (!m) return ''; if (started(m)) return gdLive(m, g);
  const L = S.lines[m.id] || [], f = (k, l) => L.find(o=>o.market_key===k && o.label===l), sa = f('spreads', m.away), sh = f('spreads', m.home), ov = f('totals', 'Over');
  const N = g.st==='ok' ? gdNums(m, g.sum) : null; if (g.st==='ok' && !N) return '';
  const head = `<div class="gdh"><span class="gdhl"><b>GAME OF THE DAY <i class="gdest">${esc(SPORTS[sportId(m)].label)}</i></b><small>${esc(tgWhen(m))}</small></span>${N ? '<button class="gdx" data-gdfull="1" aria-label="Full simulation">Simulation ›</button>' : ''}</div>`;
  const nm = nick(m.away).length + nick(m.home).length > 16 ? tAbbr : nick;
  const match = `<button class="gdm" data-game="${m.id}" aria-label="Open ${esc(m.away)} at ${esc(m.home)}">${badge(m.away)}<b class="cond">${esc(nm(m.away))}</b><i>@</i><b class="cond">${esc(nm(m.home))}</b>${badge(m.home)}</button>`;
  const sh1 = t => t.replace(nick(N.T), tAbbr(N.T)).replace(nick(N.O), tAbbr(N.O));
  const model = N ? `<div class="gdsm"><p class="gdsl"><b>${esc(nick(N.T))} win ${N.pct}%</b><small><span class="gdlab">BetSim model est.</span> · market ${N.mk}%</small></p>${gdMini(N.M, N.c)}</div>
      <div class="gdl3">${N.leg.map(([col, t, p])=>`<span><b class="cond"><i style="background:${col}"></i>${p}%</b><small>${esc(sh1(t))}</small></span>`).join('')}</div>`
    : `<p class="gdsl muted">The BetSim model plays this game once its main lines and player props are posted, usually several hours before ${esc(SPORTS[sportId(m)].start)}.</p>`;
  const bets = sa && sh ? `${homeBtn(sa, `${tAbbr(m.away)} ${signed(Number(sa.point))}`, fullSel(sa))}${homeBtn(sh, `${tAbbr(m.home)} ${signed(Number(sh.point))}`, fullSel(sh))}${ov ? homeBtn(ov, `O ${num(ov.point)}`, fullSel(ov)) : ''}` : '';
  return `<article class="card gotd gds">${head}${match}${model}
    ${bets ? `<div class="gdb">${bets}</div>` : ''}${gdCallBtn(m)}${X.gdCall && pid ? callBox(m) : ''}</article>`;
}
// three players whose prop went over today's line in at least 4 of their last 5 games, each with those games as bars
function tgStreaks(ids){
  ids = [...new Set(ids.filter(Boolean))]; if (!ids.length) return '';
  if (ids.some(id=>!X.form[id] || Date.now() - X.form[id].at > 300e3)) formLoad(ids).then(ch=>{ if (ch && S.tab==='games' && S.top && !S.game) softRender(viewKey()); });
  const all = ids.flatMap(id=>{ const m = S.matches.find(x=>x.id===id); return m && !started(m) ? (X.form[id]?.rows || []).filter(isHot).map(r=>({ ...r, m, s:stkOf(r) })) : []; }).sort(stkRank);
  const seen = new Set(), top = [];
  for (const r of all){ const k = pnorm(r.player); if (seen.has(k) || !stkO(r.over_o)) continue; seen.add(k); top.push(r); if (top.length===3) break; }
  if (!top.length) return '';
  const short = p => { const w = String(p).split(' '); return w.length > 1 ? w[0][0] + '. ' + w.slice(1).join(' ') : p; };
  const card = r => { const o = stkO(r.over_o), td = r.stat==='td', sp = sportId(r.m), s = r.s;
    const what = td ? 'Anytime TD' : `Over ${num(r.line)} ${stkUnit(r.stat, sp)}`, mu = `${tAbbr(r.m.away)} @ ${tAbbr(r.m.home)}`;
    return `<article class="tgsk"><button class="tgskg" data-stkgame="${r.m.id}" aria-label="${esc(r.player)}, ${esc(what)}: ${td ? 'scored' : 'over'} in ${s.k} of the last ${s.n} games, ${esc(stkRun(s))}. Open ${esc(mu)} streaks.">
      <b>${esc(short(r.player))}</b><small>${esc(what)}</small>${stkMini(s.l5, r.line, '', 96, 34)}<small class="tgskr">${FLAME(11)} ${esc(stkRun(s))}</small></button>${oddBtn(o, null, false)}</article>`; };
  return `<div class="tgl tglh"><span>HOT STREAKS</span><small>last 5 games against tonight’s line</small></div><div class="tgsks">${top.map(card).join('')}</div>`;
}
// the most-bet pick in each of three games that haven't started, as one parlay at the real prices multiplied
function tgCrowd(){
  const used = new Set(), legs = [];
  for (const r of [...(X.pop || [])].sort((a, b)=>Number(b.bets) - Number(a.bets))){
    if (r.player || isFut(r) || !['h2h', 'spreads', 'totals'].includes(r.market_key) || used.has(r.match_id) || !(Number(r.bets) >= 1)) continue;
    const m = S.matches.find(x=>x.id===r.match_id), o = S.byId.get(r.id) || r;
    if (!m || m.status!=='open' || started(m) || isLive(o) || o.active===false || !(Number(o.price) > 1)) continue;
    used.add(r.match_id); legs.push(o); if (legs.length===3) break;
  }
  if (legs.length < 3) return '';
  const dec = legs.reduce((a, o)=>a*Number(o.price), 1), on = legs.every(o=>S.slip.some(x=>x.id===o.id));
  return `<div class="card tgcp"><span class="tgcpt"><span><b class="eacc">CROWD PARLAY</b><small>$10 wins ${money(10*dec - 10)}</small></span><span class="tgcpl">${legs.map(o=>esc(fullSel(o))).join(' · ')}</span><small>The most-bet pick in each of 3 games</small></span>
    <b class="cond tgcpp">${fmtOdds(dec)}</b><button class="btn tgcpb ${on ? 'ghost' : ''}" data-crowd="${legs.map(o=>o.id).join(',')}">${on ? 'Added' : 'Add all'}</button></div>`;
}
// yesterday's finals against the last line before each game: upsets first, then who covered
async function lnLoad(ms){
  EN.ln ??= {};
  await Promise.all(ms.map(async m=>{ try {
    const { data } = await sb.from('line_history').select('market_key,label,point,price,at').eq('match_id', m.id).in('market_key', ['h2h', 'spreads']).lte('at', m.commence_time).order('at', { ascending:false }).order('id', { ascending:false }).limit(12);
    const p = { h2h:{}, sp:{} }; for (const r of data || []){ const k = r.market_key==='h2h' ? 'h2h' : 'sp'; if (!(r.label in p[k])) p[k][r.label] = r.market_key==='h2h' ? Number(r.price) : Number(r.point); }
    EN.ln[m.id] = p; } catch { EN.ln[m.id] = { h2h:{}, sp:{} }; } }));
  EN.lnBusy = false; if (S.tab==='games' && S.top && !S.game) softRender(viewKey());
}
function tgLast(){
  const y = etDate(Date.now() - 864e5), fs = favSports(), ord = id => (fs.includes(id) ? 0 : 10) + Object.keys(SPORTS).indexOf(id);
  const G = S.matches.filter(m=>m.status!=='open' && m.home_score!=null && m.away_score!=null && !ck(m) && (!tn(m) || tnBig(m)) && etDate(m.commence_time)===y)
    .sort((a, b)=>ord(sportId(a)) - ord(sportId(b)) || new Date(a.commence_time) - new Date(b.commence_time)).slice(0, 16);
  if (!G.length) return '';
  const need = G.filter(m=>!EN.ln?.[m.id]); if (need.length && !EN.lnBusy){ EN.lnBusy = true; lnLoad(need); }
  const rows = G.map(m=>{
    const hs = Number(m.home_score), as = Number(m.away_score), win = hs > as ? m.home : m.away, lose = win===m.home ? m.away : m.home, ws = Math.max(hs, as), ls = Math.min(hs, as);
    const p = EN.ln?.[m.id], ph = p?.h2h[m.home], pa = p?.h2h[m.away];
    let sub = 'Final', up = false;
    if (p && ph && pa && hs!==as && (win===m.home ? ph > pa : pa > ph)){ up = true; const v = p.sp[win]; sub = `${tAbbr(win)} was ${Number.isFinite(v) ? signed(v) : fmtOdds(win===m.home ? ph : pa)}`; }
    else if (p){ const fav = [m.home, m.away].find(t=>p.sp[t] < 0);
      if (fav){ const pt = p.sp[fav], dog = fav===m.home ? m.away : m.home, mg = (fav===m.home ? hs - as : as - hs) + pt;
        sub = mg > 0 ? `${tAbbr(fav)} covered ${signed(pt)}` : mg < 0 ? `${tAbbr(dog)} covered ${signed(-pt)}` : `Push at ${signed(pt)}`; } }
    return { up, html: `<div class="lchip tgln" aria-label="${esc(win)} ${ws}, ${esc(lose)} ${ls}, final. ${up ? 'Upset. ' : ''}${esc(sub)}"><small>${esc(SPORTS[sportId(m)].label)} · FINAL</small><b class="cond">${esc(tAbbr(win))} ${ws} · ${esc(tAbbr(lose))} ${ls}</b><small>${up ? '<em class="ewarn">Upset</em> · ' : ''}${esc(sub)}</small></div>` };
  }).sort((a, b)=>b.up - a.up);
  return `<div class="tgl">LAST NIGHT</div><div class="lstrip" aria-label="Last night’s finals">${rows.map(r=>r.html).join('')}</div>`;
}
// futures picks whose chance moved most in 30 days (Kalshi's daily price), across every futures market
function tgFut(){
  if (!S.fut){ if (S.futAny && !S.futBusy && !X.tgFutAsk){ X.tgFutAsk = true; setTimeout(()=>loadFutures().then(()=>{ if (S.tab==='games' && S.top && !S.game) softRender(viewKey()); }), 1500); } return ''; }
  const outs = S.fut.filter(f=>futKind(f.m)!=='ou').flatMap(f=>f.outs.map(o=>({ o, f }))).filter(x=>fhOk(x.o.ext) && Number(x.o.price) > 1 && 100/Number(x.o.price) >= 3)
    .sort((a, b)=>a.o.price - b.o.price).slice(0, 60);
  const want = outs.filter(x=>!S.fh?.has(x.o.ext)).map(x=>x.o.ext);
  if (want.length && !X.tgFhBusy){ X.tgFhBusy = true; loadFutHist(want, 24*60).finally(()=>{ X.tgFhBusy = false; if (S.tab==='games' && S.top && !S.game) softRender(viewKey()); }); }
  const c = [];
  for (const { o, f } of outs){ const v = futSeries(o).slice(-31); if (v.length < 8) continue; const a = v[0][1], b = v.at(-1)[1]; if (Math.max(a, b) < 3 || Math.abs(b - a) < 1) continue; c.push({ o, f, a, b, d: b - a }); }
  const top = c.sort((x, y)=>Math.abs(y.d) - Math.abs(x.d)).slice(0, 6); if (top.length < 2) return '';
  return `<div class="tgl">FUTURES ON THE MOVE · 30 DAYS</div><div class="lstrip">${top.map(x=>{ const name = x.o.player || x.o.label, sh = futPerson(x.f.m) ? name.split(' ').slice(-1)[0] : nick(name);
    return `<button class="lchip tgfc" data-futpick="${x.o.id}" aria-label="${esc(name)}, ${esc(x.f.m.home)}: ${x.a}% to ${x.b}% in 30 days"><b class="cond">${esc(sh.toUpperCase())} ${x.b}%</b><small>${esc(x.f.m.home)}</small><em style="color:${fhInk(x.d)}">${fhDelta(x.d)}</em></button>`; }).join('')}</div>`;
}
// one game in the two-column grid: time, sport, why it's here, the matchup and its main line
function tgTile(m, tags){
  if (gfField(m)) return gfTile(m);
  const L = S.lines[m.id] || [], sa = L.find(o=>o.market_key==='spreads' && o.label===m.away), sh = L.find(o=>o.market_key==='spreads' && o.label===m.home), ov = L.find(o=>o.market_key==='totals' && o.label==='Over');
  const fv = sa && sh ? (Number(sh.point) < 0 ? [m.home, sh] : Number(sa.point) < 0 ? [m.away, sa] : null) : null;
  const w = homeFirst(m) ? ckWin(m) : null, cf = w?.h && w?.a ? (w.h.price <= w.a.price ? [m.home, w.h] : [m.away, w.a]) : null;
  const line = cf ? `${tAbbr(cf[0])} ${fmtOdds(cf[1].price)}` : fv ? `${tAbbr(fv[0])} ${signed(Number(fv[1].point))}` : sa ? 'Pick’em' : '', sp = sportId(m), ft = favIn(m);
  const tg = ft ? ['fav', 'YOUR TEAM'] : tags[0];
  return `<button class="tgtile ${ft ? 'fav' : ''}" data-game="${m.id}" aria-label="${tn(m) ? esc(m.home)+' v '+esc(m.away) : esc(m.away)+' at '+esc(m.home)}, ${esc(timeStr(m.commence_time))}${line ? ', ' + esc(line) : ''}"><small class="tgtt">${esc(tgWhen(m))} · ${esc(lgName(m) || SPORTS[sp].label)}</small>
    <span class="tgtm">${homeFirst(m) ? `${badge(m.home)}<b class="cond">${esc(tAbbr(m.home))} v ${esc(tAbbr(m.away))}</b>${badge(m.away)}` : `${badge(m.away)}<b class="cond">${esc(tAbbr(m.away))} @ ${esc(tAbbr(m.home))}</b>${badge(m.home)}`}</span><small class="tgtl">${w?.d ? `Draw ${fmtOdds(w.d.price)}${line ? ' · ' : ''}` : ''}${line ? `<b>${esc(line)}</b>` : ''}${ov ? `${line ? ' · ' : ''}total ${num(ov.point)}` : ''}</small>${tg ? `<i class="tgtag ${tg[0]==='fav' ? 'yt' : tg[0]}">${tg[0]==='fav' ? '★ ' : ''}${esc(tg[1])}</i>` : ''}</button>`;
}
function renderTopGames(){
  if (!X.topInit){ X.topInit = true; // team colours, rankings, bet counts and line moves for every sport on this screen
    Promise.all([...Object.keys(SPORTS).filter(id=>id!=='nfl' && S.matches.some(m=>sportId(m)===id)).flatMap(id=>[loadTeams(id), college(id) ? loadRanks(id) : 0]),
      X.pop ? 0 : xLoadPop().then(()=>1), S.movers ? 0 : loadMovers().then(()=>1)]).then(r=>{ if (r.some(Boolean) && S.top) softRender(); }, ()=>{}); }
  const live = S.matches.map(m=>({ m, g: gameState(m) })).filter(x=>x.g.state==='in' && (!tn(x.m) || tnBig(x.m))); // small tennis matches stay on their own tab
  const gd = gdShort(), picks = topPicks(GD[gdKey()]?.mid), compact = store.get('betsim_topview') !== 'full';
  let html = rankBanner() + xBreakBanner() + myStrip() + hiCard() + weekCard();
  if (live.length) html += `<div class="tgl"><span class="live">● LIVE NOW</span>${live.some(x=>S.liveL?.[x.m.id]?.length) ? ' · BET IN-GAME' : ''}</div>` + liveStrip(live, []);
  const ups = upsets(live); if (ups.length) html += upStrip(ups);
  html += gd + xChecklist() + tgStreaks([GD[gdKey()]?.mid, ...picks.map(x=>x.m.id)]) + tgCrowd() + tgLast() + tgFut();
  if (picks.length) html += `<div class="tgh"><b class="cond">TOP GAMES</b>${xseg([['compact','Compact'],['full','Full']], compact ? 'compact' : 'full', 'tgview')}<button class="favb ${FAV.teams.length || FAV.sports.length ? 'on' : ''}" data-favdlg="1" aria-label="Favourites">${STAR(FAV.teams.length || FAV.sports.length)}</button></div>`;
  let last = '';
  if (compact && picks.length) html += `<div class="tggrid">${picks.map(({ m, tags })=>tgTile(m, tags)).join('')}</div>`;
  else for (let { m, tags } of picks){
    const sp = sportId(m), k = dayKey(m.commence_time) + '|' + m.commence_time + '|' + sp;
    if (k!==last){ last = k; const today = dayKey(m.commence_time)===dayKey(Date.now());
      html += `<div class="slot cond"><span style="white-space:nowrap"><i class="tgsp">${esc(SPORTS[sp].label)}</i>${today ? '' : esc(dayKey(m.commence_time).toUpperCase()) + ' · '}${esc(timeStr(m.commence_time).toUpperCase())}</span>${homeFirst(m) ? '' : `<span class="hbcols"><span>${esc((SPORTS[sp].spread || 'SPREAD').replace(' LINE', ''))}</span><span>TOTAL</span><span>WINNER</span></span>`}</div>`; }
    const ft = favIn(m); if (ft) tags = tags.filter(x=>x[0]!=='fav');
    const row = (tags.length ? `<div class="tgs solo">${tgTags(tags)}</div>` : '') + gameCard(m);
    html += ft ? favBand(m, ft) + `<div class="fbanded">${row}</div>` : row;
  }
  const fs = favSports(), counts = Object.keys(SPORTS).map(id=>[id, S.matches.filter(m=>sportId(m)===id && m.status==='open').length]).filter(x=>x[1]).sort((a, b)=>fs.includes(b[0]) - fs.includes(a[0]));
  if (!live.length && !picks.length && !gd) html += `<div class="empty"><b>No games in the next day</b>Pick a sport to see what’s on the board.</div>`;
  html += `<div class="tgall">${counts.map(([id, n])=>`<button class="btn ghost" data-sport="${id}">All ${esc(SPORTS[id].label)} · ${n} ${id==='ufc' ? 'fight' : 'game'}${n===1?'':'s'} ›</button>`).join('')}</div>`;
  return html + '<p class="disclaimer">Real odds, play money only — no real wagering.</p>';
}
// ---------- game of the day (Top games screen) ----------
// One game for everyone, on the Top games screen, picked once a day by the server (get_game_of_day): the biggest game on the
// slate (playoff games, then top teams playing each other by their title chances in the futures market). The app plays it
// 10,000 times with fixed seeds, so everyone sees the same result, and shows how those games finished next to the market's
// real prices. Everything from the model is an estimate, labelled as one; it never sets a price.
const GD = {};
const gdKey = () => new Date().toLocaleDateString('en-CA', { timeZone:'America/New_York' }); // the server's day (US Eastern)
// how far the model is from the market on the side the model favours, in points of win chance
function gdEdge(m, s){
  const L = S.lines[m.id] || [], f = l => L.find(o=>o.market_key==='h2h' && o.label===l), home = s.hw >= s.aw, a = f(home ? m.home : m.away), b = f(home ? m.away : m.home);
  return a && b ? Math.abs((home ? s.hw : s.aw)/s.n - (1/a.price)/((1/a.price) + (1/b.price))) : 0;
}
async function gdSim(mid, d){
  const ck = `betsim_gd_${mid}_${d.built_at || ''}`;
  try { const c = JSON.parse(sessionStorage.getItem(ck)); if (c?.n) return c; } catch {}
  const L = await simLib(), A = L.forGame(d.model), game = A.fromJSON(d.model), cnt = new Map(); let n = 0, hw = 0, aw = 0, sh = 0, sa = 0;
  for (let k = 0; k < 5; k++){
    const r = A.simulate(game, 2000, { seed: 7 + k, track: [] });
    for (let i = 0; i < r.n; i++){ const mg = r.hs[i] - r.as[i]; cnt.set(mg, (cnt.get(mg) || 0) + 1); if (mg > 0) hw++; else if (mg < 0) aw++; sh += r.hs[i]; sa += r.as[i]; }
    n += r.n; await new Promise(z=>setTimeout(z, 0));
  }
  const sum = { n, hw, aw, ah: sh/n, aa: sa/n, cnt: [...cnt.entries()].sort((a, b)=>a[0] - b[0]) };
  try { sessionStorage.setItem(ck, JSON.stringify(sum)); } catch {}
  return sum;
}
async function gdLoad(){
  const key = gdKey(); if (GD[key]) return; GD[key] = { st:'load', edges:{} }; await gdTry(key, 0);
}
// loads the day's game; if anything fails it tries again by itself (after 10 seconds, then up to every 5 minutes)
async function gdTry(key, n){
  const g = { st:'none', edges:{} }; let again = false;
  try {
    // the server picks one game a day for everyone (get_game_of_day): the biggest game on the slate
    const { data: pick, error } = await sb.rpc('get_game_of_day'); if (error) throw error;
    g.rec = pick?.record || null; g.last = pick?.last || null; g.side = pick?.side || null; g.pct = pick?.pct ?? null; g.why = pick?.reason || '';
    const m = pick?.match_id && S.matches.find(x=>x.id===pick.match_id);
    if (!m) again = true;
    else if (started(m)){ g.mid = m.id; g.st = 'live'; }
    else {
      const d = await simModel(m.id);
      if (!d){ g.st = 'wait'; g.mid = m.id; again = true; n = Math.max(n, 5); }
      else {
        g.sum = await gdSim(m.id, d); g.mid = m.id; g.edges[m.id] = gdEdge(m, g.sum);
        const { data } = await sb.from('line_history').select('label,point,price,at').eq('match_id', g.mid).eq('market_key', 'spreads').order('at').order('id');
        g.hist = data || []; g.st = 'ok';
      }
    }
  } catch { again = true; if (!g.mid) g.st = 'none'; }
  GD[key] = g; if (S.tab==='games' && !S.game && S.top) softRender();
  if (again) setTimeout(()=>{ if (GD[key]===g && gdKey()===key) gdTry(key, n + 1); }, Math.min(300e3, 10e3*2**n));
}
// once the game has started the card stays up until the next pick: the live score, then the final and whether the model's saved call was right
function gdLive(m, g){
  if (!['open','settled'].includes(m.status)) return ''; // called off: the server picks another
  const x = gameState(m), has = Number.isFinite(Number(x.hs ?? NaN)) && Number.isFinite(Number(x.as ?? NaN)), done = x.state==='post', diff = has ? Number(x.hs) - Number(x.as) : 0, win = done && diff ? (diff > 0 ? 'home' : 'away') : null;
  const side = g.side || (g.sum ? (g.sum.hw >= g.sum.aw ? 'home' : 'away') : null), pct = g.pct ?? (g.sum ? Math.round(Math.max(g.sum.hw, g.sum.aw)/g.sum.n*100) : null), mine = EN.calls?.today, nm = s => nick(s==='home' ? m.home : m.away);
  if (pid && (!EN.calls || Date.now() - EN.callsAt > 600e3) && !EN.callsBusy) setTimeout(callsLoad, 0);
  const call = (who, s, note) => `<p class="gdpk">${win ? `<b class="${win===s ? 'sw-ok' : 'sw-no'}" aria-label="${win===s ? 'Right' : 'Wrong'}">${win===s ? '✓' : '✗'}</b> ` : ''}${who} picked <b>${esc(nm(s))}</b>${note}</p>`;
  const row = (t, v, lead) => `<span class="lgr ${lead ? 'w' : ''}">${badge(t)}<span class="tn cond${lw(t)}">${esc(nick(t))}</span><b class="cond">${has ? v : ''}</b></span>`;
  return `<article class="card gotd"><div class="gdh"><span class="gdhl"><b>GAME OF THE DAY <i class="gdest">${esc(SPORTS[sportId(m)].label)}</i></b></span>${done ? '<small>Final</small>' : `<span class="live">● ${esc(x.detail || 'Live')}</span>`}</div>
    <button class="gdlv" data-game="${m.id}" aria-label="Open ${esc(m.away)} at ${esc(m.home)}">${row(m.away, x.as, diff <= 0)}${row(m.home, x.hs, diff >= 0)}</button>
    ${side ? call('BetSim model', side, pct ? ` (${pct}%)` : '') : ''}${mine ? call('You', mine, '') : ''}</article>`;
}
function gdCurve(M, c, avg, W, unit){
  // M: [[margin for the featured team, games]], c: margin needed to cover the market spread, avg: the model's average margin
  const n = M.reduce((a, x)=>a + x[1], 0), sd = Math.sqrt(M.reduce((a, x)=>a + x[1]*(x[0] - avg)**2, 0)/n) || 1, bw = Math.max(.5, sd/4);
  let acc = 0, lo = M[0][0], hi = M.at(-1)[0];
  for (const [m, k] of M){ acc += k; if (acc >= n*.004){ lo = m; break; } } acc = 0;
  for (const [m, k] of [...M].reverse()){ acc += k; if (acc >= n*.004){ hi = m; break; } }
  // few possible margins (hockey, close games): one bar per margin; many (basketball, football): a smoothed curve
  const bars = hi - lo <= 24;
  const step = hi - lo > 44 ? 10 : hi - lo > 20 ? 5 : hi - lo > 9 ? 2 : 1; lo = Math.floor(lo/step)*step - (bars ? 1 : step/2); hi = Math.ceil(hi/step)*step + (bars ? 1 : step/2);
  const dens = x => M.reduce((a, [m, k])=>a + k*Math.exp(-((x - m)**2)/(2*bw*bw)), 0)/(n*bw*2.5066);
  const N = 96, xs = Array.from({ length: N + 1 }, (_, i)=>lo + (hi - lo)*i/N), ys = bars ? [] : xs.map(dens), peak = bars ? Math.max(...M.map(x=>x[1]))/n : Math.max(...ys);
  const ystep = [.005, .01, .02, .05, .1, .2].find(s=>peak/s <= 4) || .2, ymax = Math.ceil(peak/ystep)*ystep*1.04;
  const H = 210, L = 40, R = 8, T = 24, B = 30, X = v => L + (v - lo)/(hi - lo)*(W - L - R), Y = p => H - B - p/ymax*(H - B - T);
  const area = (a, b, fill) => { a = Math.max(a, lo); b = Math.min(b, hi); if (b <= a) return '';
    const p = Array.from({ length: 33 }, (_, i)=>a + (b - a)*i/32); return `<path d="M${X(a).toFixed(1)},${Y(0).toFixed(1)} ${p.map(v=>`L${X(v).toFixed(1)},${Y(dens(v)).toFixed(1)}`).join(' ')} L${X(b).toFixed(1)},${Y(0).toFixed(1)} Z" fill="${fill}"/>`; };
  const z0 = Math.min(0, c), z1 = Math.max(0, c);
  let grid = ''; for (let p = 0; p <= ymax; p += ystep) grid += `<line x1="${L}" x2="${W - R}" y1="${Y(p).toFixed(1)}" y2="${Y(p).toFixed(1)}" stroke="var(--line)"/><text x="${L - 6}" y="${(Y(p) + 3).toFixed(1)}" text-anchor="end" class="cil">${Math.round(p*1000)/10}%</text>`;
  let ticks = ''; for (let v = Math.ceil(lo/step)*step; v <= hi; v += step) if (step < 10 ? v % (step*2)===0 : true) ticks += `<line x1="${X(v).toFixed(1)}" x2="${X(v).toFixed(1)}" y1="${Y(0).toFixed(1)}" y2="${(Y(0) + 4).toFixed(1)}" stroke="var(--muted)"/><text x="${X(v).toFixed(1)}" y="${(Y(0) + 15).toFixed(1)}" text-anchor="middle" class="cil">${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)}</text>`;
  const mkLeft = c <= avg, lab = (v, t, left, cls) => `<text x="${(X(v) + (left ? -5 : 5)).toFixed(1)}" y="${T - 10}" text-anchor="${left ? 'end' : 'start'}" class="cil ${cls}">${t}</text>`;
  return `<svg class="cich" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Share of the 10,000 simulated games by final margin, with the market spread and the model's average marked">${grid}
    ${bars ? M.filter(([m])=>m > lo && m < hi).map(([m, k])=>{ const z = (c >= 0 ? m <= 0 : m < c) ? 'var(--gdlose)' : m > z1 || (c < 0 && m > 0) ? 'var(--good)' : 'var(--gdmid)', bw2 = (X(1) - X(0))*.8;
        return `<rect x="${(X(m) - bw2/2).toFixed(1)}" y="${Y(k/n).toFixed(1)}" width="${bw2.toFixed(1)}" height="${(Y(0) - Y(k/n)).toFixed(1)}" rx="3" fill="${z}"/>`; }).join('')
      : `${area(lo, z0, 'var(--gdlose)')}${area(z0, z1, 'var(--gdmid)')}${area(z1, hi, 'var(--good)')}<path d="${xs.map((v, i)=>`${i ? 'L' : 'M'}${X(v).toFixed(1)},${Y(ys[i]).toFixed(1)}`).join(' ')}" fill="none" stroke="var(--text)" stroke-width="2"/>`}${ticks}
    <line x1="${X(c).toFixed(1)}" x2="${X(c).toFixed(1)}" y1="${T - 6}" y2="${Y(0).toFixed(1)}" stroke="var(--text)" stroke-width="2" stroke-dasharray="4 3"/>${lab(c, `MARKET ${signed(-c)}`, mkLeft, 'gdk')}
    <line x1="${X(avg).toFixed(1)}" x2="${X(avg).toFixed(1)}" y1="${T - 6}" y2="${Y(0).toFixed(1)}" stroke="var(--warn)" stroke-width="2"/>${lab(avg, `MODEL AVG ${signed(Math.round(avg*10)/10)}`, !mkLeft, 'gdw')}
    <text x="${((L + W - R)/2).toFixed(0)}" y="${H - 1}" text-anchor="middle" class="cil">Final margin (${unit})</text><text transform="translate(9 ${((T + H - B)/2).toFixed(0)}) rotate(-90)" text-anchor="middle" class="cil">Share of games</text></svg>`;
}
// the model's public record on games of the day this month, and yesterday's call (from get_game_of_day; calls are saved before tip-off)
function gdRecord(g){
  const r = g.rec, l = g.last, n = r ? Number(r.w) + Number(r.l) : 0;
  const yest = l ? (()=>{ const team = l.side==='home' ? l.home : l.away; return `<span class="${l.won ? 'sw-ok' : 'sw-no'}">${l.won ? '✓' : '✗'}</span> Last time: picked ${esc(nick(team))} (${Number(l.pct)}%), final ${esc(nick(l.away))} ${l.as}–${esc(nick(l.home))} ${l.hs}`; })() : '';
  return `<div class="gdrec"><b class="cond">BETSIM MODEL ${n ? `${r.w}–${r.l}` : '0–0'}</b><span>on Games of the day in ${esc(r?.month || new Date().toLocaleDateString('en-US', { month:'long', timeZone:'America/New_York' }))}${n ? '' : ' · the record starts with today’s game'}</span>${yest ? `<small>${yest}</small>` : ''}</div>`;
}
function gameOfDay(){
  const g = GD[gdKey()];
  if (!g){ setTimeout(gdLoad, 0); return ''; }
  if (g.st==='load') return `<div class="card gotd"><div class="gdh"><b>GAME OF THE DAY</b></div>${bones('price', 'Playing today’s biggest game 10,000 times…')}</div>`;
  const m = g.mid && S.matches.find(x=>x.id===g.mid); if (!m) return ''; if (started(m)) return gdLive(m, g);
  const L = S.lines[m.id] || [], f = (k, l) => L.find(o=>o.market_key===k && o.label===l), s = g.sum;
  if (g.st==='wait'){ const sa = f('spreads', m.away), sh = f('spreads', m.home), ov = f('totals', 'Over'), ha = f('h2h', m.away), hh = f('h2h', m.home);
    return `<article class="card gotd"><div class="gdh"><b>GAME OF THE DAY <i class="gdest">${esc(SPORTS[sportId(m)].label)}</i></b><small>${esc(dayKey(m.commence_time))} · ${esc(timeStr(m.commence_time))}</small>${X.gdFull ? '<button class="gdx" data-gdfull="0">Show less</button>' : ''}</div>
      <button class="gdm" data-game="${m.id}" aria-label="Open ${esc(m.away)} at ${esc(m.home)}">${badge(m.away)}<b class="cond">${esc(nick(m.away))}</b><i>@</i><b class="cond">${esc(nick(m.home))}</b>${badge(m.home)}</button>${g.why ? `<p class="gdwhy">${esc(g.why)}</p>` : ''}${gdRecord(g)}
      <div class="gdmod"><div class="gdt"><span>THE BETSIM MODEL PLAYS THIS GAME 10,000 TIMES</span></div><p class="cis" style="margin:6px 0 0">The simulation appears here once the game’s main lines and player props are posted, usually several hours before ${esc(SPORTS[sportId(m)].start)}.</p></div>${callBox(m)}
      ${ha && hh ? `<div class="gdmk"><span class="gcap">THE MARKET · REAL PRICES</span><div><span><b class="cond">${esc(tAbbr(m.away))} ${Math.round((1/ha.price)/((1/ha.price) + (1/hh.price))*100)}%</b><small>to win · ${fmtOdds(ha.price)}</small></span><span><b class="cond">${esc(tAbbr(m.home))} ${Math.round((1/hh.price)/((1/ha.price) + (1/hh.price))*100)}%</b><small>to win · ${fmtOdds(hh.price)}</small></span>${ov ? `<span><b class="cond">${num(ov.point)}</b><small>total</small></span>` : ''}</div></div>` : ''}
      ${sa && sh ? `<div class="gdb">${homeBtn(sa, `${tAbbr(m.away)} ${signed(Number(sa.point))}`, fullSel(sa))}${homeBtn(sh, `${tAbbr(m.home)} ${signed(Number(sh.point))}`, fullSel(sh))}${ov ? homeBtn(ov, `O ${num(ov.point)}`, fullSel(ov)) : ''}</div>` : ''}
      <button class="gmore" data-game="${m.id}"><span>${esc(SPORTS[sportId(m)].more)}</span><span class="go">More lines ›</span></button></article>`; }
  const N = gdNums(m, s); if (!N) return '';
  const { T, wins, pct, sp, mlT, ov, pT, c, M, avg, leg, mk } = N, W = Math.max(250, Math.min(640, ($('#view')?.clientWidth || 390) - 34));
  const r1 = v => sportId(m)==='nhl' ? (Math.round(v*10)/10).toFixed(1) : Math.round(v), hs = r1(s.ah), as = r1(s.aa), kv = (a, b) => `<span><b class="cond">${a}</b><small>${b}</small></span>`;
  // the spread since it opened, with the news around its last move
  const H = (g.hist || []).filter(h=>h.label===T), a = H[0], z = H.at(-1), moved = a && Number(a.point)!==Number(z.point), ch = moved && [...H].reverse().find((h, i, arr)=>Number(arr[i + 1]?.point)!==Number(h.point));
  const mv = moved ? `<div class="gdmv"><span class="gcap">LINE MOVE</span><p>${esc(nick(T))} opened <b>${signed(Number(a.point))}</b>, now <b>${signed(Number(z.point))}</b>.</p>${whyBit({ match_id:m.id, market_key:'spreads', label:T, home:m.home, away:m.away, commence_time:m.commence_time, from_point:a.point, to_point:z.point, from_price:a.price, to_price:z.price, changed_at:(ch || z).at })}</div>`
    : a ? `<div class="gdmv"><span class="gcap">LINE MOVE</span><p>The spread hasn’t moved since it opened at ${signed(Number(a.point))}.</p></div>` : '';
  const sa = f('spreads', m.away), sh = f('spreads', m.home);
  return `<article class="card gotd"><div class="gdh"><b>GAME OF THE DAY <i class="gdest">${esc(SPORTS[sportId(m)].label)}</i></b><small>${esc(dayKey(m.commence_time))} · ${esc(timeStr(m.commence_time))}</small>${X.gdFull ? '<button class="gdx" data-gdfull="0">Show less</button>' : ''}</div>
    <button class="gdm" data-game="${m.id}" aria-label="Open ${esc(m.away)} at ${esc(m.home)}">${badge(m.away)}<b class="cond">${esc(nick(m.away))}</b><i>@</i><b class="cond">${esc(nick(m.home))}</b>${badge(m.home)}</button>${g.why ? `<p class="gdwhy">${esc(g.why)}</p>` : ''}${gdRecord(g)}
    <div class="gdmod"><div class="gdt"><span>WE PLAYED THIS GAME ${s.n.toLocaleString()} TIMES</span><i class="gdest">BETSIM MODEL · ESTIMATE</i></div>
      <div class="gdhero"><h3 class="cond">${esc(nick(T))} WON ${wins.toLocaleString()} OF THEM.<span> THAT’S ${pct}% OF THE TIME.</span></h3></div>
      ${gdCurve(M, c, avg, W, sportId(m)==='nhl' ? 'goals' : 'points')}
      <div class="gdleg">${leg.map(([col, t, p])=>`<span><i style="background:${col}"></i>${esc(t)} · ${p}%</span>`).join('')}</div>
      <p class="cis">Average simulated score: ${esc(nick(m.away))} ${as}, ${esc(nick(m.home))} ${hs}. The margin is shown from the ${esc(nick(T))}’ side.</p></div>${callBox(m)}
    <div class="gdmk"><span class="gcap">THE MARKET · REAL PRICES</span><div>${kv(`${esc(tAbbr(T))} ${mk}%`, `to win · ${fmtOdds(mlT.price)}`)}${kv(`${esc(tAbbr(T))} ${signed(pT)}`, `spread · ${fmtOdds(sp.price)}`)}${ov ? kv(num(ov.point), 'total') : ''}</div></div>
    ${mv}
    <div class="gdb">${homeBtn(sa, `${tAbbr(m.away)} ${signed(Number(sa.point))}`, fullSel(sa))}${homeBtn(sh, `${tAbbr(m.home)} ${signed(Number(sh.point))}`, fullSel(sh))}${ov ? homeBtn(ov, `O ${num(ov.point)}`, fullSel(ov)) : ''}</div>
    <button class="gmore" data-game="${m.id}"><span>The model’s numbers are estimates and never set a price</span><span class="go">More lines ›</span></button></article>`;
}
