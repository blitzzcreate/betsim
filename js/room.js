'use strict';
// The watch room itself. Loaded the first time one is opened (see load.js); the way in and the click handler are in messages.js.
async function roomOpen(id){
  if (RM.id===id) return; roomShut();
  const m = S.matches.find(x=>x.id===id) || (await sb.from('matches').select('*').eq('id', id).maybeSingle()).data;
  if (!m){ history.replaceState(null, '', location.pathname); return route(); }
  Object.assign(RM, { id, m, d:null, tl:[], P:new Map(), now:{}, shown:RM_STEP, sel:null, col:{}, j:'', g:null, espnAt:0, busy:false, err:false, del:null, loaded:false, opener:document.activeElement });
  const el = document.createElement('div'); el.id = 'room'; el.setAttribute('role','dialog'); el.setAttribute('aria-modal','true'); el.setAttribute('aria-label','Watch room');
  el.innerHTML = `<div class="rmin"><div class="rmbar"><button data-rmback="1" aria-label="Back"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button><h1 class="cond">WATCH ROOM</h1><span id="rmHere"></span></div>
    <div id="rmScore"></div><div id="rmBets"></div><div class="rmfeed" id="rmFeed" tabindex="0" aria-label="Live feed"><div id="rmList" role="log"></div></div><button id="rmNew" hidden>New ↓</button><div id="rmFoot"></div></div>`;
  document.body.append(el); document.documentElement.classList.add('roomon'); roomFit(); roomFoot(); roomDraw();
  el.querySelector('[data-rmback]').focus({ preventScroll:true });
  $('#rmFeed').addEventListener('scroll', ()=>{ if (roomAtEnd()) $('#rmNew').hidden = true; }, { passive:true });
  RM.t1 = setInterval(()=>{ if (!document.hidden) roomSync(); }, 4000); RM.t2 = setInterval(()=>{ if (!document.hidden) roomPlays(); }, 3000);
  await Promise.all([roomSync(), roomPlays()]);
}
function roomShut(){
  if (!RM.id) return; clearInterval(RM.t1); clearInterval(RM.t2); const o = RM.opener; if (X.rooms) delete X.rooms[RM.id];
  RM.id = null; $('#room')?.remove(); document.documentElement.classList.remove('roomon'); if (o?.isConnected) o.focus({ preventScroll:true });
}
const roomBack = () => { if (RM.inApp){ RM.inApp = false; history.back(); } else location.hash = 'game-'+RM.id; };
// the room fills what the keyboard leaves free
function roomFit(){ const el = $('#room'), v = window.visualViewport; if (!el || !v) return; el.style.height = v.height+'px'; el.style.top = v.offsetTop+'px'; }
window.visualViewport?.addEventListener('resize', roomFit); window.visualViewport?.addEventListener('scroll', roomFit);
const roomAtEnd = () => { const f = $('#rmFeed'); return !f || f.scrollTop > -40; };

// who's here, bets and messages: every 4 seconds
async function roomSync(){
  const id = RM.id; if (!id || !S.login) return;
  const r = await sb.rpc('get_watch_room', { p_player: pid, p_match: id, p_here: true }); if (RM.id!==id) return;
  if (r.error){ RM.err = !RM.d; if (RM.err) roomDraw(); return; }
  RM.err = false; const j = JSON.stringify(r.data); if (j===RM.j) return; RM.j = j;
  const m = RM.m; for (const p of r.data.people) for (const b of p.bets) b.legs = b.legs.map(l=>({ ...l, ...(l.match_id===id ? { sport:m.sport, sport_key:m.sport_key, info:m.info } : {}) }));
  const was = JSON.stringify(RM.d?.people.map(p=>p.bets.map(roomKey))), wasOpen = RM.d?.open; RM.d = r.data;
  for (const p of r.data.people) if (!p.me && !(p.name in RM.col)) RM.col[p.name] = Object.keys(RM.col).length % 6 + 1; // a colour stays with its person
  if (wasOpen!==r.data.open) roomFoot(); roomDraw();
  if (was!==JSON.stringify(r.data.people.map(p=>p.bets.map(roomKey)))){ await roomPrices(); roomSim(); }
}
const roomBets = () => (RM.d?.people || []).flatMap(p=>p.bets);
async function roomPrices(){
  const ids = [...new Set(roomBets().filter(b=>b.status==='pending').flatMap(b=>b.legs).filter(l=>l.market_key==='live').map(l=>l.outcome_id))]; if (!ids.length) return;
  const r = await sb.from('outcomes').select(LIVE_COLS).in('id', ids); if (!r.error){ S.liveO ??= new Map(); for (const o of r.data || []) S.liveO.set(o.id, o); }
}
// the score and the plays: ESPN every 10 seconds while the game is on, every minute before and after
async function roomPlays(){
  const id = RM.id, m = RM.m; if (!id || RM.busy || Date.now() - RM.espnAt < (RM.g?.state==='in' || (!RM.g && started(m)) ? 10e3 : 60e3)) return;
  RM.busy = true; RM.espnAt = Date.now();
  try {
    if (ck(m)){ await ckScores(); const g = ckState(m); RM.g = { ...g, sp:'cricket' }; await roomPrices(); if (RM.id===id){ RM.loaded = true; roomSimCk(); roomDraw(); } return; }
    if (tn(m)){ await tnFresh(m); RM.g = { ...tnState(m), sp:'tennis' }; await roomPrices(); if (RM.id===id){ RM.loaded = true; roomDraw(); } return; } // sets won, no play-by-play
    const k = gameKey(m), sp = sportId(m); if (!S.live?.[k]) await loadScores();
    // a game that has left the scoreboard: the model knows which ESPN game it was, and which side ESPN calls home
    let ev = S.live?.[k]?.id, flip = false; const meta = !ev && simOn(sp) ? (await simModel(id))?.model?.meta : null; ev ||= meta?.espn_event;
    if (ev){
      const [s, W] = await Promise.all([espn(`${SPORTS[sp].espn}/summary?event=${ev}`), import('../sim/watch.js')]); if (RM.id!==id) return;
      const c = s.header?.competitions?.[0], cs = c?.competitors || [], side = w => cs.find(x=>x.homeAway===w), st = c?.status || {};
      flip = !!meta?.espn_home && sp!=='soccer' && sp!=='mlb' && side('away')?.team?.displayName===meta.espn_home;
      const pts = w => Number(side(w)?.score ?? NaN), g = { id:ev, sp, state: st.type?.state || 'pre', detail: st.type?.shortDetail || '', per: st.period, clk: st.displayClock, hs: pts(flip ? 'away' : 'home'), as: pts(flip ? 'home' : 'away') };
      (S.live ??= {})[k] = { ...S.live[k], ...g }; RM.g = g;
      let tl = g.state==='pre' ? [] : W.timeline(sp, s); const fl = x => ({ ...x, hs:x.as, as:x.hs, ...(x.poss ? { poss: x.poss==='home' ? 'away' : 'home' } : {}) });
      RM.nowS = W.nowState(tl); if (flip){ RM.nowS = RM.nowS && fl(RM.nowS); tl = tl.map(e=>({ ...e, hs:e.as, as:e.hs, state:fl(e.state) })); }
      RM.tl = tl; if (g.state!=='pre') (X.box ??= {})[k] = boxOf(g, s);
    }
    // parlays with a pick in another game that is on now need that game's box score too
    const near = new Set(roomBets().filter(b=>b.status==='pending').flatMap(b=>b.legs).filter(l=>l.match_id!==id && started(l) && S.live?.[gameKey(l)]?.id && S.live[gameKey(l)].state!=='pre').map(gameKey));
    await Promise.all([roomPrices(), ...[...near].map(xBox)]);
    if (RM.id===id){ RM.loaded = true; roomDraw(); await roomSim(); }
  } catch { if (RM.id===id){ RM.loaded = true; roomDraw(); } } finally { RM.busy = false; }
}
// ----- chances -----
const roomProp = e => roomBets().some(b=>b.legs.some(l=>l.match_id===RM.id && l.sel_player && X.box?.[gameKey(RM.m)] && playFor(e, l, X.box[gameKey(RM.m)])));
// plays worth a look at the model: scores and turning points, a bet's player, and every football play
const roomCand = () => { const f = fam(sportId(RM.m)); return RM.tl.filter(e=>e.sc || e.big || f==='fb' || f==='sc' || roomProp(e)); };
const roomPk = e => e.id+':'+e.hs+':'+e.as;
async function roomSim(){
  const id = RM.id, sp = sportId(RM.m); if (!id || !simOn(sp)) return; if (RM.simming){ RM.again = true; return; }
  RM.simming = true;
  try {
    const bets = roomBets().filter(b=>b.legs.every(l=>l.market_key!=='live')), L = await simLib(), d = await simModel(id); if (!d || !bets.length || RM.id!==id) return;
    const A = L.forGame(d.model), game = A.fromJSON(d.model), ix = A.playerIndex(game), plan = [];
    for (const b of bets){
      const mine = b.legs.filter(l=>l.match_id===id && !['void','push'].includes(l.status)), rest = b.kind==='parlay' ? b.legs.filter(l=>l.match_id!==id && !['won','void','push'].includes(l.status)) : [];
      const legs = mine.map(l=>simLegOf(A, l, null, ix)); let k = 1; if (!legs.length || legs.some(l=>!l)) continue;
      if (rest.length) try { k = await simChance({ legs:rest }); } catch { k = null; }
      if (k!=null) plan.push({ key:roomKey(b), legs, k });
    }
    if (RM.id!==id) return;
    const at = from => { const res = A.simulate(game, RM_SIMS, { seed:7, from }), o = {}; for (const q of plan){ const h = q.legs.map(l=>A.legHits(res, l)); if (h.every(Boolean)) o[q.key] = A.jointChance(h) * q.k; } return o; };
    const pre = RM.g?.state!=='in' && RM.g?.state!=='post';
    if (pre || RM.nowS){ RM.now = at(pre ? null : RM.nowS); roomDraw(); }
    // the feed, newest first, a few at a time so the page stays smooth; what is worked out once is kept
    const C = roomCand(), need = q => { const c = RM.P.get(roomPk(q)); return !c || plan.some(x=>!(x.key in c)); };
    let n = 0; for (let i = C.length - 1; i >= Math.max(0, C.length - 1 - roomLook()); i--){
      if (!need(C[i])) continue; RM.P.set(roomPk(C[i]), at(C[i].state)); await new Promise(r=>setTimeout(r)); if (RM.id!==id) return; if (++n % 10===0) roomDraw(); }
    if (n) roomDraw();
  } catch {} finally { RM.simming = false; if (RM.again){ RM.again = false; if (RM.id) roomSim(); } }
}
const roomLook = () => fam(sportId(RM.m))==='fb' ? RM.shown*2 : RM.shown + 1;
// cricket: the win estimate of a chase, for bets on the winner
function roomSimCk(){ const g = ckState(RM.m); RM.now = {}; for (const b of roomBets()) if (b.kind==='single' && b.legs[0].market_key==='h2h'){ const p = ckChance(RM.m, g, b.legs[0].sel_label); if (p!=null) RM.now[roomKey(b)] = p; } }
// { p: 0-1 or null, t: what the ring says, c: colour class }
function roomChance(b){
  if (b.status==='won') return { p:1, t:'Won', c:'ok' }; if (b.status==='lost') return { p:0, t:'Lost', c:'no' }; if (b.status!=='pending') return { p:null, t:'Void', c:'pre' };
  const l = b.legs[0]; if (b.legs.some(x=>x.status==='lost')) return { p:0, t:'Out', c:'no' };
  if (RM.g?.state==='post'){ const f = roomFinal(b); if (f) return f; }
  let p = RM.now[roomKey(b)] ?? null; if (b.kind==='single' && l.market_key==='live'){ const o = S.liveO?.get(l.outcome_id); p = o?.active ? pMid(o) : null; }
  if (p!=null) return { p, t:simPct(p).replace('under ','<'), c:'' };
  const ss = b.legs.map(x=>legLive({ ...x, legStatus: b.kind==='parlay' ? x.status : null })), c = ss.map(swCls);
  if (ss.every(s=>s.k==='pre')) return { p:null, t:'Soon', c:'pre' };
  return ss.some(s=>s.k==='lost') ? { p:null, t:'Out', c:'no' } : c.includes('no') ? { p:null, t:'Behind', c:'no' } : c.every(k=>k==='ok') ? { p:null, t:'Ahead', c:'ok' } : { p:null, t:'Live', c:'warn' };
}
// the game is over but the bet hasn't settled: what the final score says (ESPN's list of plays can stop short, so not the model)
function roomFinal(b){
  const end = l => { if (['won','lost','void','push'].includes(l.status) && b.kind==='parlay') return l.status==='push' ? 'void' : l.status; if (l.match_id!==RM.id || l.market_key==='live') return null;
    const s = legLive({ ...l, legStatus:null }); return ['won','lost','void'].includes(s.k) ? s.k : s.k!=='live' ? null : s.tie || s.text==='Push as it stands' ? 'void' : s.good ? 'won' : 'lost'; };
  const r = b.legs.map(end); return r.includes('lost') ? { p:0, t:'Missed', c:'no' } : r.includes(null) ? null : r.every(x=>x==='void') ? { p:null, t:'Push', c:'pre' } : { p:1, t:'Hit', c:'ok' };
}
const roomBetName = b => { if (b.kind==='parlay') return `${b.legs.length}-pick parlay`; const l = b.legs[0], t = betTitle({ ...l, id:b.id }); return /^h2h(_3_way)?$/.test(l.market_key) && l.sel_label!=='Draw' ? `${nick(l.sel_label)} to win` : FULL.has(l.market_key) ? t.sel : `${t.sel} · ${t.market}`; };
const roomNeed = b => { if (b.status!=='pending') return ''; if (b.kind==='parlay'){ const r = liveSum(b.legs, true); return r ? r.small : 'Not started'; } return esc(legLive({ ...b.legs[0], legStatus:null }).text || ''); };
// the bet a person's ring shows: a pick on the game itself, then a player pick, then a parlay; the newest of those
const roomMain = p => { const r = b => (b.status==='pending' ? 0 : 10) + (b.kind==='parlay' ? 2 : FULL.has(b.legs[0].market_key) ? 0 : 1); return p.bets.length ? p.bets.reduce((a, b)=>r(b) < r(a) ? b : a) : null; };
const roomCol = p => p.me ? 'var(--p0)' : `var(--p${RM.col[p.name] || 1})`;
// how a play moved each person's bets: the one it moved most, when that is 3 points or more
function roomMoves(e, prev){
  const a = prev && RM.P.get(roomPk(prev)), z = RM.P.get(roomPk(e)); if (!a || !z) return [];
  return (RM.d?.people || []).map(p=>{ let best = null; for (const b of p.bets){ const k = roomKey(b), x = a[k], y = z[k]; if (x==null || y==null) continue; const f = Math.round(x*100), t = Math.round(y*100), d = Math.abs(t - f); if (d >= 3 && (!best || d > best.d)) best = { p, b, f, t, d }; } return best; }).filter(Boolean).sort((x, y)=>y.d - x.d);
}
// football play text without the clock, formation and shirt numbers in front of the names
const roomFbText = t => t.replace(/^\(\d*:\d+\)\s*/, '').replace(/^(\((No Huddle|Shotgun)[^)]*\)|No Huddle-Shotgun|No Huddle|Shotgun)\s*/i, '').replace(/#\d+\s+(?=[A-Z])/g, '').replace(/, End Of Play\.?/i, '') || t;
// ----- drawing -----
function roomDraw(){
  if (!RM.id || !$('#room')) return; const m = RM.m, D = RM.d, g = RM.g, put = (id, h) => { const el = $(id); if (el._h!==h){ el._h = h; el.innerHTML = h; return true; } return false; };
  const here = D ? D.people.filter(p=>p.here).length : 0; put('#rmHere', here ? `${here} here` : '');
  // score
  const hf = homeFirst(m), T = hf ? [m.home, m.away] : [m.away, m.home], on = g && g.state!=='pre' && !g.wait, sc = t => { if (!on) return ''; const v = ck(m) ? ckShort(t===m.home ? g.ht : g.at) : t===m.home ? g.hs : g.as; return v==='' || v==null || Number.isNaN(v) ? '–' : v; };
  const d = on && !ck(m) ? g.hs - g.as : null, lead = ck(m) ? ckSay(m) : tn(m) ? tnSay(m) : d==null || Number.isNaN(d) ? '' : d===0 ? 'Tied' : `${nick(d > 0 ? m.home : m.away)} ${g.state==='post' ? 'won ' : ''}by ${Math.abs(d)}`;
  put('#rmScore', `<div class="rmsc ${ck(m) ? 'ck' : ''}"><span class="s">${badge(T[0])}<b class="cond">${esc(sc(T[0]))}</b></span><span class="m"><em class="${g?.state==='in' ? 'lv' : ''}">${esc(on ? g.detail || 'Live' : started(m) ? RM.loaded ? 'Started' : 'Loading' : `${dayKey(m.commence_time)} · ${timeStr(m.commence_time)}`)}</em><small>${esc(on ? lead : `${nick(T[0])} ${hf ? 'v' : '@'} ${nick(T[1])}`)}</small></span><span class="s r"><b class="cond">${esc(sc(T[1]))}</b>${badge(T[1])}</span></div>`);
  // everyone's bets
  const P = D?.people || []; if (!P.some(p=>p.name===RM.sel)) RM.sel = (P.find(p=>p.bets.length) || P[0])?.name ?? null;
  const ring = p => { const b = roomMain(p), c = b ? roomChance(b) : { p:null, t:'No bet', c:'pre' }, R = 20, C = 2*Math.PI*R, name = p.me ? 'You' : p.name;
    return `<button class="rmp ${p.name===RM.sel ? 'on' : ''}" data-rmsel="${esc(p.name)}" aria-pressed="${p.name===RM.sel}" aria-label="${esc(`${name}, ${b ? roomBetName(b)+', '+c.t : 'no bet'}`)}" style="--c:${roomCol(p)}"><span class="ring"><svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="${R}" class="bg"/>${c.p ? `<circle cx="24" cy="24" r="${R}" class="fg" stroke-dasharray="${(C*c.p).toFixed(1)} ${C.toFixed(1)}"/>` : ''}</svg><i>${esc((p.me ? 'You' : p.name).slice(0, 1).toUpperCase())}</i></span><b class="cond ${c.p==null || /[a-z]/i.test(c.t) ? 'w sw-'+c.c : ''}">${esc(c.t)}</b></button>`; };
  const s = P.find(p=>p.name===RM.sel), keep = $('#rmBets .rmstrip')?.scrollLeft || 0, keepY = $('#rmBets .rmsel')?.scrollTop || 0;
  const lines = s ? s.bets.map(b=>{ const c = roomChance(b), nd = roomNeed(b), more = s.bets.length > 1 || (b.kind==='parlay'); return `<div><span class="n"><b>${esc(s.me ? 'You' : s.name)}</b> · ${esc(roomBetName(b))}</span><span class="q">${nd}${more && (c.p!=null || !nd) ? `${nd ? ' · ' : ''}${esc(c.t)}` : ''}</span></div>${b.kind==='parlay' ? `<div class="lg">${b.legs.map(l=>esc(fullSel({ market_key:l.market_key, label:l.sel_label, player:l.sel_player, point:l.sel_point }))).join(' · ')}</div>` : ''}`; }).join('') || `<div><span class="n"><b>${esc(s.me ? 'You' : s.name)}</b> · ${s.me ? 'no bet on this game' : 'watching, no bet'}</span></div>` : '';
  if (put('#rmBets', P.length ? `<div class="rmstrip">${P.map(ring).join('')}</div><div class="rmsel" ${s?.bets.length > 2 ? 'tabindex="0"' : ''}>${lines}</div>` : '')){ const x = $('#rmBets .rmstrip'); if (x) x.scrollLeft = keep; const y = $('#rmBets .rmsel'); if (y) y.scrollTop = keepY; }
  roomFeed();
  const last = RM.cards?.at(-1)?.id ?? null, mine = D?.msgs.findLast(x=>x.kind==='rx' && x.me && x.play===last)?.body; document.querySelectorAll('#rmFoot [data-rmrx]').forEach(b=>{ const v = !!last && b.dataset.rmrx===mine; b.classList.toggle('on', v); b.setAttribute('aria-pressed', v); });
}
function roomFeed(){
  const D = RM.d, C = roomCand(), sp = sportId(RM.m), f = fam(sp), out = [], cards = [];
  const ev = C.map((e, i)=>({ e, mv: roomMoves(e, C[i-1]) })).filter(x=>x.e.sc || x.e.big || x.mv.length), from = Math.max(0, ev.length - RM.shown), win = ev.slice(from);
  const pos = new Map(RM.tl.map((e, i)=>[e.id, i])), msgs = []; let li = -1; for (const x of D?.msgs || []){ if (x.play!=null && pos.has(x.play)) li = pos.get(x.play); msgs.push({ x, i: x.play!=null && pos.has(x.play) ? pos.get(x.play) : li }); }
  const start = from ? pos.get(win[0].e.id) : -Infinity, by = new Map(), slot = i => { let k = -1; for (let j = 0; j < win.length; j++) if (pos.get(win[j].e.id) <= i) k = j; else break; return k; };
  for (const q of msgs) if (q.i >= start || !from){ const k = slot(q.i); (by.get(k) ?? by.set(k, []).get(k)).push(q.x); }
  const who = n => (D?.people || []).find(p=>p.name===n) || { name:n }, nm = x => x.me ? 'You' : x.name, tm = t => new Date(t).toLocaleTimeString([], { hour:'numeric', minute:'2-digit' });
  const bub = x => x.kind==='rx' ? `<p class="rmrxl">${esc(nm(x))}: <b class="cond">${esc(x.body)}</b></p>` : x.me ? `<div class="rmme"><button data-rmmsg="${x.id}" aria-expanded="${RM.del===x.id}" aria-label="${esc(`You: ${x.body}. Show time and delete`)}">${esc(x.body)}</button>${RM.del===x.id ? `<small>${tm(x.at)} · <button data-rmdel="${x.id}">Delete</button></small>` : ''}</div>`
    : `<div class="rmmsg"><span class="av cond" style="--c:${roomCol(who(x.name))}" aria-hidden="true">${esc(x.name.slice(0, 1).toUpperCase())}</span><div><small>${esc(x.name)} · ${tm(x.at)}</small><p>${esc(x.body)}</p></div></div>`;
  const hf = soc(RM.m), score = e => { const h = `${tAbbr(RM.m.home)} ${e.hs}`, a = `${tAbbr(RM.m.away)} ${e.as}`; return hf ? `${h}, ${a}` : `${a}, ${h}`; };
  for (const x of by.get(-1) || []) out.push(bub(x));
  win.forEach(({ e, mv }, j)=>{ const all = by.get(j) || [], rx = all.filter(x=>x.kind==='rx'); cards.push(e);
    out.push(`<article class="rmplay ${e.sc ? 'sc' : ''}"><div class="h"><span>${esc(f==='sc' ? e.clk || '' : [perTxt(sp, e.per), e.clk].filter(Boolean).join(' · '))}</span><span>${esc(score(e))}</span></div><p>${esc(f==='fb' ? roomFbText(e.t) : e.t)}</p>${
      mv.length ? `<div class="mv">${mv.map(q=>`<span><i style="background:${roomCol(q.p)}" aria-hidden="true"></i>${esc(q.p.me ? 'You' : q.p.name)}${q.p.bets.length > 1 ? ` <small>${esc(roomBetName(q.b))}</small>` : ''} <b class="${q.t > q.f ? 'up' : 'dn'}">${q.f} → ${q.t}%</b></span>`).join('')}</div>` : ''}${
      rx.length ? `<div class="rmrxs">${rx.map(x=>`<span>${esc(nm(x))}: <b class="cond">${esc(x.body)}</b></span>`).join('')}</div>` : ''}</article>`);
    for (const x of all) if (x.kind!=='rx') out.push(bub(x)); });
  RM.cards = cards;
  const est = roomBets().some(b=>b.legs.every(l=>l.market_key!=='live')) && (simOn(sp) || ck(RM.m)), top = [];
  if (from) top.push(`<button class="rmmore" data-rmmore="1">Earlier plays</button>`);
  else top.push(`<p class="rmnote">${est ? 'Chances are BetSim’s estimate from the live score. ' : ''}Only you and your friends can see each other here. Stakes are never shown.</p>`);
  if (!win.length){ const on = RM.g?.state==='in' || RM.g?.state==='post';
    top.push(`<p class="rmempty">${!RM.loaded ? 'Loading the game…' : ck(RM.m) ? 'Cricket has no play-by-play here. The score and chances above stay live.' : tn(RM.m) ? 'Tennis has no play-by-play here. The score above stays live.' : !started(RM.m) ? 'Plays show up here once the game starts.' : on ? 'No big plays yet. They land here as they happen.' : 'No play-by-play for this game. You can still chat.'}</p>`); }
  if (RM.err) top.push('<p class="rmempty">Couldn’t load the room. Trying again…</p>');
  else if (S.login && D && D.people.length < 2 && !RM.d.msgs.length) top.push('<p class="rmempty">None of your friends have a bet on this game yet. Anyone who opens this room shows up at the top.</p>');
  const list = $('#rmList'), fd = $('#rmFeed'), h = top.join('') + out.join(''); if (list._h===h) return;
  const end = roomAtEnd(), y = fd.scrollTop, H = fd.scrollHeight, lastKey = `${cards.at(-1)?.id}|${D?.msgs.at(-1)?.id}`; list._h = h; list.innerHTML = h;
  // reading further up: stay on the same lines while new ones land below
  if (!end){ const newer = RM.lastKey!==lastKey; fd.scrollTop = newer ? y - (fd.scrollHeight - H) : y; if (newer) $('#rmNew').hidden = false; }
  RM.lastKey = lastKey;
}
function roomFoot(){
  const el = $('#rmFoot'); if (!el) return;
  el.innerHTML = !S.login ? '<div class="rmlogin"><span>Set a username to see friends’ bets and chat here.</span><button class="rmsend" data-rmlogin="1">Go to Profile</button></div>'
    : RM.d && !RM.d.open ? `<p class="rmempty">${started(RM.m) ? 'This room has closed. You can still read it.' : 'This room opens an hour before the start.'}</p>`
    : `<div class="rmrx">${RM_RX.map(t=>`<button class="cond" data-rmrx="${t}" aria-pressed="false">${t}</button>`).join('')}</div><div class="rmin2"><input id="rmIn" maxlength="280" placeholder="Message the room" aria-label="Message the room" autocomplete="off" enterkeyhint="send"><button class="rmsend" id="rmSend">Send</button></div>`;
}
async function roomSend(kind, body, play){
  if (await rpc('send_room_message', { p_player: pid, p_match: RM.id, p_kind: kind, p_body: body, p_play: play ?? null })===undefined) return false;
  $('#rmFeed').scrollTop = 0; await roomSync(); return true;
}
document.addEventListener('keydown', e=>{ if (!RM.id) return;
  if (e.key==='Enter' && e.target.id==='rmIn' && !e.isComposing){ e.preventDefault(); $('#rmSend')?.click(); }
  else if (e.key==='Escape'){ e.preventDefault(); roomBack(); }
  else if (e.key==='Tab'){ const f = [...document.querySelectorAll('#room button:not([disabled]):not([hidden]),#room input,#room [tabindex="0"]')], i = f.indexOf(document.activeElement); if (i < 0 || (e.shiftKey ? i===0 : i===f.length - 1)){ e.preventDefault(); f.at(e.shiftKey ? -1 : 0)?.focus(); } } });
document.addEventListener('visibilitychange', ()=>{ if (RM.id && !document.hidden){ RM.espnAt = 0; roomSync(); roomPlays(); } });
