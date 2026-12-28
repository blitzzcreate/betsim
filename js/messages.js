'use strict';
// ===== watch room: one live page per game. Plays, chance swings and chat share one timeline (supabase/sql/watch_room.sql) =====
// Chances are the BetSim model's estimate, played on from the state after each play (sim/watch.js); a live bet shows Kalshi's price.
// You see yourself and your friends; stakes are never sent.
const RM = { id:null };
const RM_RX = ['LET’S GO','NO WAY','SWEATING','OOF'], RM_STEP = 30, RM_SIMS = 1000;
const roomOpenFor = m => { if (!m || isFut(m) || uf(m) || gf(m)) return false; const d = new Date(m.commence_time) - Date.now(); return d < 3600e3 && (m.status==='open' || d > -12*3600e3); };
const roomKey = b => b.kind[0]+b.id;
const andList = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ')+' and '+a.at(-1);
// the way in, on the game page
function roomRow(m){
  if (!roomOpenFor(m)) return '';
  const r = X.rooms?.[m.id]?.d, fr = (r?.people || []).filter(p=>!p.me), bets = fr.filter(p=>p.bets.length), here = fr.filter(p=>p.here).length;
  const names = bets.length > 2 ? [bets[0].name, bets[1].name, `${bets.length - 2} more`] : bets.map(p=>p.name);
  const sub = [names.length ? `${andList(names)} ${bets.length===1 ? 'has a bet' : 'have bets'} on this` : 'Plays, chances and chat in one feed', here ? `${here} here now` : ''].filter(Boolean).join(' · ');
  return `<button class="roomrow" data-room="${m.id}"><span class="t"><b class="cond">WATCH ROOM</b><small>${esc(sub)}</small></span>${here ? '<i class="rlive" aria-hidden="true"></i>' : ''}<span class="chev" aria-hidden="true">›</span></button>`;
}
async function roomPeek(m){
  if (!S.login || !roomOpenFor(m)) return; const c = (X.rooms ??= {})[m.id]; if (c && Date.now() - c.at < 25e3) return;
  X.rooms[m.id] = { at:Date.now(), d:c?.d }; const r = await sb.rpc('get_watch_room', { p_player: pid, p_match: m.id, p_here: false }); if (r.error) return;
  X.rooms[m.id].d = r.data; const j = JSON.stringify(r.data); if (S.game?.id===m.id && j!==c?.j) softRender(viewKey()); X.rooms[m.id].j = j;
}
setInterval(()=>{ if (S.booted && !document.hidden && !RM.id && S.tab==='games' && S.game) roomPeek(S.game); }, 30000);
// from Sweat: the first of the bet's games that is on now
const roomLink = legs => { const q = legs.find(q=>!gf(q.l) && !uf(q.l) && (q.s.k==='live' || q.s.k==='unk')); return q && q.l.match_id ? `<button class="roomlink" data-room="${q.l.match_id}">Watch room ›</button>` : ''; };

document.addEventListener('click', async e=>{
  const t = e.target.closest('button'); if (!t || t.disabled) return; const d = t.dataset;
  if (d.room){ RM.inApp = true; sfx('nav'); location.hash = 'room-'+d.room; return; }
  if (!RM.id || !t.closest('#room')) return;
  if (d.rmback) roomBack();
  else if (d.rmsel!=null){ RM.sel = d.rmsel; roomDraw(); [...document.querySelectorAll('#room [data-rmsel]')].find(b=>b.dataset.rmsel===RM.sel)?.focus({ preventScroll:true }); }
  else if (d.rmmore){ RM.shown += RM_STEP; roomDraw(); roomSim(); }
  else if (d.rmmsg){ const id = Number(d.rmmsg); RM.del = RM.del===id ? null : id; roomDraw(); document.querySelector(`#room [data-rmmsg="${id}"]`)?.focus({ preventScroll:true }); }
  else if (d.rmdel){ t.disabled = true; if (await rpc('delete_room_message', { p_player: pid, p_id: Number(d.rmdel) })!==undefined){ RM.del = null; await roomSync(); } else t.disabled = false; }
  else if (d.rmlogin){ roomShut(); history.replaceState(null, '', location.pathname); S.game = null; S.tab = 'profile'; S.ppage = null; render(); window.scrollTo(0, 0); }
  else if (d.rmrx){ t.disabled = true; if (await roomSend('rx', d.rmrx, RM.cards?.at(-1)?.id)) sfx('add', 1); t.disabled = false; }
  else if (t.id==='rmNew'){ $('#rmFeed').scrollTop = 0; t.hidden = true; }
  else if (t.id==='rmSend'){ const el = $('#rmIn'), v = el.value.trim(); if (!v) return el.focus(); t.disabled = true; el.focus(); if (await roomSend('msg', v, RM.tl.at(-1)?.id) && el.value.trim()===v) el.value = ''; t.disabled = false; }
});

// ===== messages: one-to-one chats between friends (text, a shared bet, mute, block and report) =====
const M_IC = { chat:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5h16v10.5H9.5L4.5 20z"/></svg>', tkt:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8a2 2 0 0 0 0 4v4h16v-4a2 2 0 0 0 0-4V6H4z"/><path d="M14 6v12" stroke-dasharray="2 3"/></svg>',
  send:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12l16-8-6 16-3-7z"/></svg>', dots:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/></svg>',
  mute:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 9.5-4.9M18 11v5l2 2H8"/><path d="M4 4l16 16"/></svg>', bell:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 21h4"/></svg>',
  user:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8.5" r="3.6"/><path d="M5 19.5c1-3.6 3.8-5 7-5s6 1.4 7 5"/></svg>', block:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M6 6l12 12"/></svg>', flag:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V4h11l-2 4 2 4H5"/></svg>' };
const mShort = t => { const m = Math.round((Date.now()-new Date(t))/60000); return m<1 ? 'now' : m<60 ? m+'m' : m<1440 ? Math.round(m/60)+'h' : m<10080 ? new Date(t).toLocaleDateString(undefined,{weekday:'short'}) : new Date(t).toLocaleDateString(undefined,{month:'short',day:'numeric'}); };
async function mLoadInbox(){ if (!S.login) return false; const r = await sb.rpc('get_inbox', { p_player: pid }); if (r.error) return false; const j = JSON.stringify(r.data); if (j===X.inboxJ) return false; X.inboxJ = j; X.inbox = r.data; return true; }
async function mLoadDm(){ const n = X.dmWith; if (!n) return false; const r = await sb.rpc('get_dm', { p_player: pid, p_name: n }); if (X.dmWith!==n) return false;
  if (r.error){ X.dmWith = null; X.dm = null; toast(r.error.message); return true; }
  const j = JSON.stringify(r.data); if (j===X.dmJ) return false; X.dmJ = j; X.dm = r.data; return true; }
function renderMessages(){
  if (!S.login) return '<div class="empty"><b>Sign in first</b>Messages use your username. Set one in Profile, then add friends.<br><button class="btn ghost" data-tab="profile">Go to Profile ›</button></div>';
  if (X.dmWith) return renderDm();
  const I = X.inbox; if (!I) return bones();
  const row = c => `<button class="mrow ${c.unread?'un':''}" data-dm="${esc(c.name)}">${fav(c.name)}<span class="t"><span><b>${esc(c.name)}</b><span class="wn">${c.at ? mShort(c.at) : ''}</span></span>
    <span><span class="pv">${c.at ? esc((c.me ? 'You: ' : '') + (c.last || (c.bet ? 'Shared a bet' : ''))) : 'Say something'}</span>${c.unread ? `<span class="ubadge" aria-label="${c.unread} unread">${c.unread}</span>` : c.muted ? '<span class="wn">Muted</span>' : ''}</span></span></button>`;
  return (I.chats.length ? `<div class="card" style="padding:2px 14px">${I.chats.map(row).join('')}</div>`
      : '<div class="empty"><b>No friends yet</b>You can message anyone you are friends with.<br><button class="btn ghost" data-mfriends="1">Add friends ›</button></div>')
    + (I.blocked.length ? `<div class="card"><div class="lmh"><span>Blocked</span><span class="muted small">${I.blocked.length}</span></div>${I.blocked.map(n=>`<div class="lrow">${fav(n)}<span class="t"><b>${esc(n)}</b></span><button class="mini" data-unblock="${esc(n)}">Unblock</button></div>`).join('')}</div>` : '')
    + '<p class="disclaimer">Only friends can message each other. Nobody else can read your chats.</p>';
}
function dmBet(m){
  const b = m.bet, t = fullSel({ market_key:b.market_key, label:b.sel_label, player:b.sel_player, point:b.sel_point }), started = !isFut(b) && new Date(b.commence_time) <= new Date();
  return `<div class="dmbet"><div class="k">${M_IC.tkt}SHARED BET</div><b>${esc(t)} <i>${fmtOdds(b.odds)}</i></b><small>${esc(marketTitle(b.market_key))} · ${esc(vs(b))}${isFut(b) ? '' : ' · '+esc(dayKey(b.commence_time))+' '+timeStr(b.commence_time)}</small>
    ${m.me ? '' : started ? '<small style="margin-top:6px">This game has started.</small>' : `<button class="btn" data-dmadd="${m.id}">Add to my slip</button><small>Uses the sportsbook’s price right now, which may differ from ${fmtOdds(b.odds)}.</small>`}</div>`;
}
function renderDm(){
  const D = X.dm, n = X.dmWith, fr = X.fr?.friends?.find(f=>f.name===n);
  const head = `<div class="dmhead"><button class="ib" data-dmback="1" aria-label="Back to messages">‹</button>${fav(n)}<span class="t"><b>${esc(n)}</b>${fr ? `<small>${recT(fr)} this week · <span class="${fr.ret>0?'pos':fr.ret<0?'neg':''}">${pct1(Number(fr.ret ?? 0))}</span>${D?.muted ? ' · Muted' : ''}</small>` : D?.muted ? '<small>Muted</small>' : ''}</span>
    <button class="ib" data-dmmenu="1" aria-label="More options">${M_IC.dots}</button></div>`;
  if (!D) return head + bones('chat');
  const day = t => new Date(t).toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'}), tm = t => new Date(t).toLocaleTimeString([], { hour:'numeric', minute:'2-digit' });
  let last = ''; const c = D.msgs, lastMine = c.length && c.at(-1).me ? c.at(-1) : null;
  setTimeout(()=>{ const b = $('#dmList'); if (b) b.scrollTop = b.scrollHeight; }, 0);
  const body = c.length ? c.map(m=>{ const d = day(m.at), sep = d!==last ? `<div class="cday">${esc(d)}</div>` : ''; last = d;
      return sep + `<div class="msg ${m.me?'me':''}"><div class="bub">${m.body ? `<span>${esc(m.body)}</span>` : ''}${m.bet ? dmBet(m) : ''}<small class="tm">${tm(m.at)}</small></div></div>`; }).join('') + (lastMine ? `<div class="seen">${lastMine.seen ? 'Seen' : 'Delivered'}</div>` : '')
    : `<div class="dmempty"><span class="tl">${M_IC.chat.replace('<svg','<svg fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"')}</span><h2>SAY SOMETHING<br>TO ${esc(n.toUpperCase())}</h2><p>Only friends can message each other. Nobody else can read this chat.</p></div>`;
  const quick = c.length ? '' : `<div class="dmq">${['Good luck','Who you got?','Duel me','Rematch?'].map(q=>`<button data-dmquick="${esc(q)}">${esc(q)}</button>`).join('')}</div>`;
  return head + `<div class="chat dm ${S.slip.length?'wslip':''}" id="dmList">${body}</div>${quick}
    <div class="dmin ${S.slip.length?'wslip':''}"><button class="ib" data-dmbet="1" aria-label="Share one of your open bets">${M_IC.tkt}</button><input class="xin" id="dmIn" maxlength="500" placeholder="Message ${esc(n)}" aria-label="Message" autocomplete="off"><button class="snd" id="dmSend" aria-label="Send">${M_IC.send}</button></div>`;
}
async function dmPoll(){
  if (document.hidden || !S.login) return;
  if (S.tab==='messages' && X.dmWith){ if (await mLoadDm()){ const el = $('#dmIn'), v = el?.value, f = document.activeElement===el; render(); const n = $('#dmIn'); if (n && v!=null){ n.value = v; if (f) n.focus(); } } return; }
  if ((X.dmTick = (X.dmTick || 0) + 1) % 8 === 0 || S.tab==='messages'){ if (await mLoadInbox() && !['INPUT','TEXTAREA'].includes(document.activeElement?.tagName)) softRender(); }
}
async function dmSend(body, bet){
  if (await rpc('send_dm', { p_player: pid, p_name: X.dmWith, p_body: body, p_bet: bet ?? null }) === undefined) return false;
  sfx('add', 1); await mLoadDm(); render(); $('#dmIn')?.focus(); mLoadInbox(); return true;
}
function dmMenu(){
  const n = X.dmWith, mu = !!X.dm?.muted, row = (k, ic, t, s, bad) => `<button class="arow ${bad?'bad':''}" ${k}>${ic}<span><b>${t}</b><small>${s}</small></span></button>`;
  openDlg(`<h2 class="cond">${esc(n.toUpperCase())}</h2><div>${row('data-dmmute="1"', mu ? M_IC.bell : M_IC.mute, mu ? 'Unmute alerts' : 'Mute alerts', mu ? 'Get alerts for new messages again' : 'Messages still arrive; your phone stays quiet')}
    ${row(`data-prof="${esc(n)}"`, M_IC.user, 'View profile', 'Record, graph and picks')}${row('data-dmblock="0"', M_IC.block, 'Block', 'Removes the friendship, deletes this chat and stops all messages', true)}
    ${row('data-dmblock="1"', M_IC.flag, 'Report and block', 'Also sends the last 10 messages for review', true)}</div><button class="btn ghost" id="dlg2Close" style="width:100%;margin-top:10px">Cancel</button>`);
}
function dmPicker(){
  const mine = S.bets.filter(x=>x.status==='pending' && !x.legs && x.outcome_id!=null);
  openDlg(`<h2 class="cond">SHARE A BET</h2>${mine.length ? `<p class="muted small" style="margin:0 0 6px">Your friend sees the pick and the odds you took. Your stake is not shared.</p><div>${mine.map(x=>{ const t = betTitle(x);
      return `<button class="arow" data-dmshare="${x.id}"><span style="flex:1"><b>${esc(t.sel)} <span class="muted">${fmtOdds(x.odds)}</span></b><small>${esc(t.market)} · ${esc(vs(x))}</small></span></button>`; }).join('')}</div>`
    : '<div class="empty" style="padding:16px 0"><b>No open bets to share</b>Single bets that have not settled show up here.</div>'}<button class="btn ghost" id="dlg2Close" style="width:100%;margin-top:10px">Cancel</button>`);
}
async function dmAdd(id){
  const m = X.dm?.msgs.find(x=>String(x.id)===String(id)); if (!m?.bet) return;
  const { data, error } = await sb.from('outcomes').select('*').eq('id', m.bet.outcome_id).eq('active', true);
  if (error) return toast(error.message);
  if (!data.length) return toast('That pick is no longer offered');
  const o = data[0]; index(data);
  if (S.slip.some(x=>x.id===o.id)) toast('Already in your slip');
  else if (!S.slip.length){ S.slip = [o]; S.slipMode = 'parlay'; X.copied = { name: X.dmWith, was: { [o.id]: m.bet.odds } }; X.tags = new Set(['Tailing']); }
  else togglePick(o);
  $('#slip').classList.add('open'); syncSlip(); sfx('add', 1);
}
async function mClick(t){
  const d = t.dataset;
  if (d.tab==='messages'){ S.ppage = null; fadeView(); S.tab = 'messages'; S.game = null; X.dmWith = null; X.dm = null; if (location.hash) history.replaceState(null,'',location.pathname); render(); window.scrollTo(0,0);
    if (S.login){ await Promise.all([mLoadInbox(), X.fr ? null : xLoadFriends()]); if (S.tab==='messages') render(); } }
  else if (d.dm){ X.dmWith = d.dm; X.dm = null; X.dmJ = null; render(); window.scrollTo(0,0); await mLoadDm(); render(); $('#dmIn')?.focus({ preventScroll:true }); mLoadInbox().then(()=>{ if (S.tab==='messages') { const b = $('#msgBadge'), u = Number(X.inbox?.unread || 0); b.textContent = u; b.classList.toggle('show', u>0); } }); }
  else if (d.dmback){ X.dmWith = null; X.dm = null; render(); await mLoadInbox(); if (S.tab==='messages' && !X.dmWith) render(); }
  else if (t.id==='dmSend' || t.closest?.('#dmSend')){ const el = $('#dmIn'), v = el.value.trim(); if (!v) return true; el.value = ''; if (!await dmSend(v)){ const e2 = $('#dmIn'); if (e2) e2.value = v; } }
  else if (d.dmquick) await dmSend(d.dmquick);
  else if (d.dmbet) dmPicker();
  else if (d.dmshare){ const v = $('#dmIn')?.value.trim() || ''; closeDlg(); if ($('#dmIn')) $('#dmIn').value = ''; await dmSend(v, Number(d.dmshare)); }
  else if (d.dmadd) await dmAdd(d.dmadd);
  else if (d.dmmenu) dmMenu();
  else if (d.dmmute){ const on = !X.dm?.muted; closeDlg(); if (await rpc('dm_mute', { p_player: pid, p_name: X.dmWith, p_on: on }) !== undefined){ toast(on ? 'Muted' : 'Alerts back on'); X.dmJ = null; await mLoadDm(); render(); mLoadInbox(); } }
  else if (d.dmblock){ const n = X.dmWith, rep = d.dmblock==='1';
    if (!confirm(rep ? `Report and block ${n}? The last 10 messages are sent for review, the friendship ends and this chat is deleted.` : `Block ${n}? The friendship ends and this chat is deleted.`)) return true;
    closeDlg(); if (await rpc('block_player', { p_player: pid, p_name: n, p_report: rep }) !== undefined){ X.dmWith = null; X.dm = null; toast(rep ? 'Reported and blocked' : 'Blocked'); await Promise.all([mLoadInbox(), xLoadFriends()]); render(); } }
  else if (d.unblock){ if (await rpc('unblock_player', { p_player: pid, p_name: d.unblock }) !== undefined){ toast('Unblocked. Send a friend request to chat again.'); await mLoadInbox(); render(); } }
  else if (d.mfriends){ S.tab = 'profile'; S.ppage = 'friends'; render(); window.scrollTo(0,0); await xLoadFriends(); if (S.ppage==='friends') render(); }
  else return false;
  return true;
}
async function xClick(t){
  const d = t.dataset;
  if (await exClick(t)) return true;
  if (await eClick(t)) return true;
  if (d.pl){ plOpen(d.pl, d.plk); return true; }
  if (d.plstat){ X.pl.stat = d.plstat; X.pl.line = null; plDraw(); return true; }
  if (d.pln){ X.pl.n = Number(d.pln); plDraw(); return true; }
  if (d.plline){ X.pl.line = Number(d.plline); plDraw(); return true; }
  if (d.stkside){ X.stk.side = d.stkside; render(); return true; }
  if (d.stkcat){ X.stk.cat = d.stkcat; render(); return true; }
  if (d.o && X.pl && t.closest('.plsheet')){ closeDlg(); return false; } // picking a price closes the sheet; the pick goes on as usual
  if (cashClick(t)) return true;
  if (await mClick(t)) return true;
  if (await yClick(t)) return true;
  if (await xClick2(t)) return true;
  if (await dzClick(d, t)) return true;
  if (d.lbme) lbMe();
  else if (d.lball){ X.lbAll = d.lball==='1'; if (!X.lbAll && (X.lbScope!=='all' || X.lbMetric!=='profit')){ X.lbScope='all'; X.lbMetric='profit'; X.lb=null; render(); await xLoadLb(); } render(); window.scrollTo(0,0); }
  else if (d.popv){ X.popView=d.popv; render(); }
  else if (d.lbp || d.lbm || d.lbs){ if (d.lbm){ X.lbMetric=d.lbm; render(); return true; } if (d.lbp) X.lbPeriod=d.lbp; else X.lbScope=d.lbs; X.lb=null; render(); await xLoadLb(); render(); }
  else if (d.bview==='feed'){ S.bview='feed'; render(); await xLoadFeed(); render(); }
  else if (d.xgo) await xGo(d.xgo);
  else if (d.copy!=null) await xCopy(Number(d.copy));
  else if (d.tag){ toggleTag(X.tags, d.tag); xSlipExtras(); }
  else if (d.btag!=null){ S.btag = d.btag || null; render(); }
  else if (d.note) openNote(d.note);
  else if (d.ntag){ X.edit.note = $('#noteIn').value; toggleTag(X.edit.tags, d.ntag); X.edit.draw(); }
  else if (t.id==='noteSave'){ if (await saveNote(X.edit.x, $('#noteIn').value.trim(), [...X.edit.tags])){ closeDlg(); render(); toast('Note saved'); } }
  else if (t.id==='dlg2Close') closeDlg();
  else if (t.id==='frAdd'){ const n = $('#frName').value.trim().replace(/^@/,''); if (!n) return true; const r = await rpc('friend_request', { p_player: pid, p_name: n }); if (r){ toast(r==='friends' ? `You and ${n} are now friends` : 'Request sent'); await xLoadFriends(); render(); } }
  else if (d.fracc || d.frdel){ await rpc('friend_respond', { p_player: pid, p_name: d.fracc || d.frdel, p_accept: !!d.fracc }); await xLoadFriends(); render(); }
  else if (d.frrm){ if (confirm(`Remove ${d.frrm} from your friends?`)){ await rpc('friend_remove', { p_player: pid, p_name: d.frrm }); await xLoadFriends(); render(); } }
  else if (d.chal) openChallenge(d.chal);
  else if (d.ckind){ X.chal.kind = d.ckind; openChallenge(X.chal.name); }
  else if (d.csport){ X.chal.sport = d.csport; openChallenge(X.chal.name); }
  else if (t.id==='chalSend'){ const id = await rpc('create_duel', { p_player: pid, p_name: X.chal.name, p_kind: X.chal.kind, p_sport: X.chal.sport==='all' ? null : SPORTS[X.chal.sport].key }); if (id){ closeDlg(); toast('Challenge sent'); await xLoadFriends(); render(); } }
  else if (d.duel){ X.duel=null; S.tab='profile'; S.ppage='duel'; render(); window.scrollTo(0,0); await xLoadDuel(Number(d.duel)); render(); }
  else if (d.dacc || d.ddec){ const id = Number(d.dacc || d.ddec); if (await rpc('respond_duel', { p_player: pid, p_duel: id, p_accept: !!d.dacc }) !== undefined){ await xLoadFriends(); if (d.dacc){ S.ppage='duel'; await xLoadDuel(id); } else S.ppage='friends'; render(); } }
  else if (d.dbet) openDuelBet(Number(d.dbet));
  else if (d.dsp){ X.dsp = d.dsp; render(); }
  else if (d.dq) $('#dStake').value = d.dq;
  else if (t.id==='dbetGo'){ const st = Number($('#dStake').value); if (!(st>0)) return toast('Enter a stake'), true; t.disabled = true;
    if (await rpc('place_duel_bet', { p_player: pid, p_duel: X.duel.id, p_outcome: X.dbet.id, p_stake: st }) !== undefined){ closeDlg(); sfx('placed'); toast('Duel bet placed'); await xLoadDuel(X.duel.id); render(); } else t.disabled = false; }
  else if (d.dpick){ const [m, team] = d.dpick.split('|'); if (await rpc('place_duel_pick', { p_player: pid, p_duel: X.duel.id, p_match: Number(m), p_team: team }) !== undefined){ sfx('add', 1); await xLoadDuel(X.duel.id); render(); } }
  else if (d.lgmode){ X.lgMode = d.lgmode; render(); }
  else if (t.id==='lgJoin' || t.id==='lgCreate'){ const join = t.id==='lgJoin', v = $(join ? '#lgCode' : '#lgNameIn').value.trim(); if (!v) return true;
    const r = join ? await rpc('join_league', { p_player: pid, p_code: v }) : await rpc('create_league', { p_player: pid, p_name: v }); if (r){ const id = join ? r : r.id; await xLoadLeagues(); S.ppage='league'; X.league=null; render(); await xLoadLeague(id); render(); } }
  else if (d.league){ S.ppage='league'; X.league=null; render(); window.scrollTo(0,0); await xLoadLeague(Number(d.league)); render(); }
  else if (t.id==='lgInvite'){ const text = `Join my BetSim league “${X.league.name}” with code ${X.league.code}: ${location.origin+location.pathname}`;
    try { if (navigator.share) await navigator.share({ text }); else { await navigator.clipboard.writeText(text); toast('Invite copied'); } } catch {} }
  else if (t.id==='lgLeave'){ if (confirm(`Leave ${X.league.name}?`)){ await rpc('leave_league', { p_player: pid, p_league: X.league.id }); await xLoadLeagues(); S.ppage='leagues'; render(); } }
  else if (d.xinfo){ X.infoOpen = !X.infoOpen; render(); }
  else if (d.introvis){ X.introVis = d.introvis;   // flip the choice in place: rebuilding the screen could drop a quick second tap
    document.querySelectorAll('#xIntro [data-introvis]').forEach(b=>{ const on = b.dataset.introvis===d.introvis; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); });
    $('#xIntro .vis-note')?.classList.toggle('off', d.introvis!=='public'); }
  else if (d.intro) introStep(d.intro);
  else if (d.coach) coachStep(d.coach);
  else if (d.ckx){ store.set('betsim_ck','1'); render(); }
  else if (d.lim){ const [k, v] = d.lim.split('|'); await setLimit(k, v); render(); }
  else if (d.brk){ X.brk = d.brk; render(); }
  else if (t.id==='brkGo'){ if (confirm('Start the break? You won’t be able to place bets until it ends, and it can’t be undone.')){ const r = await rpc('start_break', { p_player: pid, p_kind: X.brk }); if (r){ X.limits = r; toast('Break started'); render(); } } }
  else if (d.rc){ store.set(d.rc, flag(d.rc) ? '0' : '1'); render(); }
  else { if (d.ppage && XPAGES[d.ppage]?.[1]) XPAGES[d.ppage][1]().then(()=>{ if (S.ppage===d.ppage) render(); }); return false; }
  return true;
}
async function xBoot(){
  X.t0 = new Date(); X.bal0 = Number(S.player?.balance ?? 0);
  setInterval(sessionTick, 60000); X.coachT = store.get('betsim_coach') ? null : setInterval(maybeCoach, 2000);
  setInterval(chatPoll, 15000); setInterval(dmPoll, 8000); mLoadInbox().then(render); setInterval(()=>{ if (!document.hidden && S.tab==='bets') xLoadClose(); }, 300000);
  await Promise.all([xLoadLimits(), xLoadFriends(), xLoadLeagues(), xLoadClose(), xLoadMyRx(), yLoadPrefs()]);
  if (S.tab==='bets') render();
  if (S.tab==='profile' || onBreak()) render();
  maybeWeekly();
  if (store.get('betsim_recnote')){ store.set('betsim_recnote',''); setTimeout(()=>toast('PIN reset. That recovery code is used up — make a new one in Profile → Account.'), 800); }
}

