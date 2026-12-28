'use strict';
// quick: the minute refresh (changed lines only). Returns true when something the screens show changed.
const snap = () => JSON.stringify([S.player, S.matches, S.syncs, S.lineVer, S.liveL, S.live, S.bets, [...(S.cash || [])], S.fut?.map(f=>f.outs.map(o=>o.id+':'+o.price).join()).join('|')]);
async function refreshAll(quick){
  const before = S.snap ?? snap();
  await Promise.all([loadPlayer(), loadGames(quick), needFut() ? loadFutures() : null, loadBets(), loadScores()]); discCheck();
  S.snap = snap(); return S.snap !== before;
}

// ---------- routing & events ----------
async function route(){
  const g = location.hash.match(/^#game-(\d+)$/), rm = location.hash.match(/^#room-(\d+)$/);
  if (rm) return partIn('room') ? roomOpen(Number(rm[1])) : roomFirst(Number(rm[1]));
  if (RM.id){ const id = RM.id; roomShut(); if (S.game?.id===id && g && Number(g[1])===id) return softRender(); if (!g && !S.game) return render(); }
  const lb = location.hash.match(/^#lab(?:-(new|run|\d+))?$/);
  if (lb){ S.game = null; S.tab = 'bets'; S.bview = 'lab'; S.labAt = lb[1] || ''; fadeView(); render(); window.scrollTo(0,0); return; }
  if (S.bview==='lab') S.bview = 'list';
  if (g){ S.tab='games'; await openGame(Number(g[1])); }
  else if (S.game){ S.backTo = S.game.id; S.game=null; morph(()=>{ render(); S.backTo = null; }); }
  else { S.game=null; render(); }
}
window.addEventListener('hashchange', route);

document.addEventListener('click', e=>{ if (S.smenu && e.target.id==='smenu') closeSportMenu(true); });
// a followed pick's alert settings: the two checkboxes
document.addEventListener('change', e=>{ const d = e.target.dataset; if (!S.ffDraft || !(d.ffhl || d.ffdl)) return; if (d.ffhl) S.ffDraft.h = e.target.checked; if (d.ffdl) S.ffDraft.d = e.target.checked; });
document.addEventListener('click', async e=>{
  const t = e.target.closest('button'); if (!t || t.disabled) return;
  // iPhone only gives its tap while the touch is being handled, so taps that follow a tap go first, before anything is awaited
  if (t.dataset.hap==='on') HAP.on = true;
  if (t.dataset.o || t.dataset.hap==='on') buzz('tap'); else if (t.dataset.tgx || t.dataset.rm) buzz('tick');
  // iPhone can't tap once the server answers, so placing a bet and cashing out tap on the press there (Android buzzes on success)
  else if (HAP.ios && !HAP.vib && (t.id==='placeBtn' || t.id==='coGo')) buzz('placed');
  if (t.dataset.mom){ momentClick(t.dataset.mom); return; }
  if (t.dataset.cigo){ ciGo(t.dataset.cigo, t.dataset.ciid); return; }
  if (t.dataset.tab || t.dataset.bview || t.dataset.dview || t.dataset.gview || t.dataset.day || t.dataset.lg || t.dataset.cat || t.dataset.ppage!=null || t.dataset.bet || t.dataset.bfilter || t.dataset.game || t.dataset.back || ['slipBar','closeSlip','addMore'].includes(t.id)) sfx('nav');
  if (await xClick(t)) return;
  if (t.id==='sportBtn'){ S.smenu ? closeSportMenu(true) : openSportMenu(); return; }
  if (t.dataset.tgx){ const id = Number(t.dataset.tgx); X.tgOpen ??= new Set(); X.tgOpen.has(id) ? X.tgOpen.delete(id) : X.tgOpen.add(id); render(); return; }
  if (t.dataset.tgview){ store.set('betsim_topview', t.dataset.tgview); render(); return; }
  if (t.dataset.favdlg){ favDlg(); return; }
  if (t.dataset.favsp){ const k = t.dataset.favsp, i = FAV.sports.indexOf(k); i >= 0 ? FAV.sports.splice(i, 1) : FAV.sports.push(k); favSave(); favDlg(); render(); return; }
  if (t.dataset.fav){ favToggle(t.dataset.fav, t.dataset.favsport); return; }
  if (t.dataset.top){ closeSportMenu(); if (location.hash) history.replaceState(null,'',location.pathname); const was = S.top && S.tab==='games' && !S.game;
    S.top = true; S.tab = 'games'; S.game = null; S.gview = 'games'; S.day = 'All'; S.futOpen = null; if (!was) fadeView(); render(); window.scrollTo(0,0); return; }
  if (t.dataset.sport){ await setSport(t.dataset.sport); return; }
  if (t.dataset.why){ const k = t.dataset.why; X.whyOpen ??= new Set(); X.whyOpen.has(k) ? X.whyOpen.delete(k) : X.whyOpen.add(k); render(); return; }
  if (t.dataset.pbp){ const k = t.dataset.pbp; X.pbpOpen ??= new Set(); X.pbpOpen.has(k) ? X.pbpOpen.delete(k) : X.pbpOpen.add(k); render(); return; }
  if (t.id==='toastUndo'){ const u=S.undo; S.undo=null; $('#toast').classList.remove('show'); u?.(); }
  else if (t.dataset.tab){ if (t.dataset.tab==='games' && S.tab==='games' && !S.game) S.top = true; S.ppage=null; fadeView(); S.tab=t.dataset.tab; if (location.hash) history.replaceState(null,'',location.pathname); S.game=null; render(); window.scrollTo(0,0);
    const vk = viewKey();
    if (S.tab==='bets') loadBets().then(()=>softRender(vk)).catch(e=>console.warn(e));
    if (S.tab==='discover') discLoad().then(()=>{ if (viewKey()===vk){ discSeen(); softRender(vk); } }).catch(e=>console.warn(e)); }
  else if (t.dataset.bet){ const k=t.dataset.bet; S.openBets.has(k) ? S.openBets.delete(k) : S.openBets.add(k); render();
    const x = S.bets.find(b=>String(b.id)===k); if (x && isLive(x) && x.status==='pending' && S.openBets.has(k)){ await loadBetChart(x); render(); } }
  else if (t.dataset.ladteam){ S.ladTeam=t.dataset.ladteam; render(); }
  else if (t.dataset.ppage!=null){ S.ppage=t.dataset.ppage || null; fadeView(); render(); window.scrollTo(0,0); }
  else if (t.dataset.bfilter){ S.bfilter=t.dataset.bfilter; render(); }
  else if (t.dataset.bview){ S.bview=t.dataset.bview; S.scrub=null; render(); if (S.bview==='sweat') xLoadBox().then(()=>{ if (S.tab==='bets' && S.bview==='sweat') render(); }).catch(()=>{}); }
  else if (t.dataset.range){ S.range=t.dataset.range; S.scrub=null; render(); }
  else if (t.dataset.pt){ setScrub(Number(t.dataset.pt)); }
  else if (t.dataset.lg){ S.lg[S.sport] = t.dataset.lg; S.day = 'All'; S.futOpen = null; render(); }
  else if (t.dataset.day){ S.day=t.dataset.day; if (S.gview!=='top25') S.gview='games'; render(); }
  else if (t.dataset.futjump){ const id = t.dataset.futjump; S.openBets.add(id); render(); requestAnimationFrame(()=>document.querySelector(`[data-bet="${CSS.escape(id)}"]`)?.closest('.bc')?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' })); }
  else if (t.dataset.gview){ if (S.gview===t.dataset.gview && !S.futOpen && !S.futPick && !S.futTeamPg) return; S.gview=t.dataset.gview; S.futOpen=null; S.futPick=null; S.futTeamPg=null; S.futX=null; if (t.dataset.fgo) S.futGroup=t.dataset.fgo; fadeView(); render(); window.scrollTo(0,0); }
  else if (t.dataset.fgroup){ S.futGroup=t.dataset.fgroup; S.futOpen=null; S.futTeam=null; fadeView(); render(); window.scrollTo(0,0); }
  else if (t.dataset.futteam){ S.futTeam = S.futTeam===t.dataset.futteam ? null : t.dataset.futteam; render(); }
  else if (t.dataset.fut){ S.futOpen=Number(t.dataset.fut); fadeView(); render(); window.scrollTo(0,0); }
  else if (t.dataset.futback){ S.futOpen=null; S.futX=null; fadeView(); render(); window.scrollTo(0,0); }
  else if (t.dataset.futpick){ S.futPick=Number(t.dataset.futpick); S.frange='season'; S.ffOpen=null; if (S.tab!=='games' || S.gview!=='futures'){ S.tab='games'; S.gview='futures'; S.game=null; } fadeView(); render(); window.scrollTo(0,0); }
  else if (t.dataset.futx){ const id = Number(t.dataset.futx); S.futX = S.futX===id ? null : id; S.frange='season'; const o = S.byId.get(id); if (o && S.futX) wantFutHist([o.ext]); render(); }
  else if (t.dataset.futteampg){ S.futTeamPg=t.dataset.futteampg; S.frange=null; S.ffOpen=null; fadeView(); render(); window.scrollTo(0,0); }
  else if (t.dataset.futteamback){ S.futTeamPg=null; fadeView(); render(); window.scrollTo(0,0); }
  else if (t.dataset.ffopen){ const id = Number(t.dataset.ffopen); S.ffOpen = S.ffOpen===id ? null : id; S.ffDraft = null; render(); }
  else if (t.dataset.ffth){ if (S.ffDraft){ S.ffDraft.t = Number(t.dataset.ffth); render(); } }
  else if (t.dataset.ffsave){ futFollowSave(Number(t.dataset.ffsave), true); }
  else if (t.dataset.ffun){ futFollowSave(Number(t.dataset.ffun), false); }
  else if (t.dataset.futpickback){ S.futPick=null; fadeView(); render(); window.scrollTo(0,0); }
  else if (t.dataset.frange){ S.frange=t.dataset.frange; render(); }
  else if (t.dataset.dview){ S.dview=t.dataset.dview; X.lbAll=false; render(); window.scrollTo(0,0); await discLoad(); render(); }
  else if (t.dataset.cat){ S.cat=t.dataset.cat; render(); }
  else if (t.dataset.game){ location.hash = 'game-'+t.dataset.game; }
  else if (t.dataset.stkgame){ S.wantCat = 'Streaks'; location.hash = 'game-'+t.dataset.stkgame; }
  else if (t.dataset.back){ history.length > 1 && location.hash ? history.back() : (location.hash=''); }
  else if (t.dataset.expand){ S.expanded.add(t.dataset.expand); render(); }
  else if (t.dataset.sound){ SND.on = t.dataset.sound==='on'; store.set('betsim_sound', t.dataset.sound); if (!SND.on){ SND.tag?.pause(); if (navigator.audioSession) try { navigator.audioSession.type = 'auto'; } catch {} } render(); sfx('add'); }
  else if (t.dataset.hap){ HAP.on = t.dataset.hap==='on'; store.set('betsim_haptics', t.dataset.hap); render(); }
  else if (t.dataset.vol){ SND.vol = t.dataset.vol; store.set('betsim_vol', SND.vol); render(); sfx('add'); }
  else if (t.dataset.themeSet){ store.set('betsim_theme', t.dataset.themeSet); applyTheme(); render(); }
  else if (t.id==='themeBtn'){ store.set('betsim_theme', document.documentElement.dataset.theme==='dark'?'light':'dark'); applyTheme(); if (S.tab==='profile') render(); }
  else if (t.dataset.fmt){ S.fmt=t.dataset.fmt; store.set('betsim_fmt',S.fmt); render(); }
  else if (t.dataset.o){ const o=S.byId.get(Number(t.dataset.o)); if (o){ if (exWants(o)) exOpen(o); else pickTap(o); } }
  else if (t.dataset.rm){ const i=S.slip.findIndex(x=>x.id===Number(t.dataset.rm)), o=S.slip[i]; if (o){ const open=$('#slip').classList.contains('open'); togglePick(o); sfx('remove');
    toast('Pick removed', ()=>{ if (S.slip.some(x=>x.id===o.id)) return; S.slip.splice(Math.min(i,S.slip.length),0,o); if (open) $('#slip').classList.add('open'); syncSlip(); render(); }); } }
  else if (t.dataset.mode){ S.slipMode=t.dataset.mode; syncSlip(); }
  else if (t.id==='slipBar'){ $('#toast').classList.remove('show'); $('#slip').classList.add('open'); syncSlip(); if (await refreshSlip()){ syncSlip(); sfx('odds'); } }
  else if (t.id==='rmChanged'){ S.slip = S.slip.filter(o=>!o.gone && !o.was); if (!S.slip.length) closeSlip(true); else { syncSlip(); render(); } }
  else if (t.id==='addMore'){ closeSlip(false); toast('Tap more odds to add them to your parlay'); }
  else if (t.id==='clearSlip'){ const old=[...S.slip]; closeSlip(true); toast('Slip cleared', ()=>{ if (S.slip.length) return; S.slip=old; syncSlip(); render(); }); }
  else if (t.dataset.q){ S.stakeSet = true; $('#stake').value = t.dataset.q==='max' ? Math.floor(S.player.balance) : t.dataset.q; updateRet(); ySlipCoach(); }
  else if (t.id==='closeSlip') closeSlip(false);
  else if (t.id==='placeBtn'){
    const stake = Number($('#stake').value);
    if (!(stake>0)) return toast('Enter a stake');
    if (S.slip.length===1 && isLive(S.slip[0])) return placeLive(stake);
    t.disabled = true;
    // odds may have moved since the pick was tapped: show the new price and ask before placing
    const moved = await refreshSlip(), dead = S.slip.find(o=>o.gone);
    if (dead){ t.disabled = false; syncSlip(); return toast(pOut(dead)==='out' ? `${dead.player} is listed as out, so there are no bets on them` : 'A pick is no longer available'); }
    if (moved){ t.disabled = false; syncSlip(); sfx('odds'); return toast('Odds changed — check the new price'); }
    S.slip = S.slip.map(({ was, ...o })=>o);
    const n = S.slip.length, parlay = n>1 && S.slipMode==='parlay';
    // same-game groups: make sure the model's quote is fresh; if the price it gives is new, show it and ask again
    if (parlay) for (const L of sgGroups()){ if (sgqOk(L)) continue;
      const was = S.sgq[sgKey(L)]?.price, q = await sgpQuote(L, true);
      if (!q?.quote){ t.disabled = false; syncSlip(); return toast(q?.error || 'Couldn’t price these picks right now'); }
      if (was && Math.abs(was - q.price) > 1e-9){ t.disabled = false; syncSlip(); sfx('odds'); return toast('Same-game price updated — check the new price'); } }
    let data, error, placed = 0;
    const picks0 = [...S.slip];
    if (n===1 || parlay){
      ({ data, error } = n===1 ? await sb.rpc('place_outcome_bet', { p_player: pid, p_outcome: S.slip[0].id, p_stake: stake })
                               : await sb.rpc('place_parlay', { p_player: pid, p_outcomes: S.slip.map(o=>o.id), p_stake: stake, p_quotes: sgGroups().map(L=>S.sgq[sgKey(L)]?.quote).filter(Boolean) }));
      if (error && /same-game price|get a new price/i.test(error.message)) S.sgq = {};
      if (!error) placed = n;
    } else {
      for (const o of [...S.slip]){
        const r = await sb.rpc('place_outcome_bet', { p_player: pid, p_outcome: o.id, p_stake: stake });
        if (r.error){ error = r.error; break; }
        data = r.data; placed++; S.slip = S.slip.filter(x=>x.id!==o.id);
      }
    }
    t.disabled = false;
    if (data) setPlayer(data);
    if (error){ syncSlip(); render(); loadBets(); return toast(placed ? `${placed} placed — ${error.message}` : error.message); }
    const xn = xTakeNote();
    // the ticket: what was on the slip, as placed
    const tk = { parlay, n, stake, picks: picks0.map(o=>{ const m = matchOf(o), team = !o.player && !isFut(o) && [m?.home, m?.away].includes(o.label) ? o.label : null;
        return { sel: fullSel(o), sub: isFut(o) ? (m?.home || 'Futures') : `${marketTitle(o.market_key, sportId(m))} · ${m ? (ck(m) || uf(m) || tn(m) || gf(m) ? vs(m) : m.away + ' @ ' + m.home) : ''}`, odds: fmtOdds(o.price), badge: team ? badge(team) : '' }; }),
      odds: n===1 ? fmtOdds(picks0[0].price) : 'Singles',
      win: picks0.reduce((a, o)=>a + stake*Number(o.price) - stake, 0),
      when: new Date().toLocaleString(undefined, { month:'short', day:'numeric', hour:'numeric', minute:'2-digit' }) };
    if (EX.guide){ tk.note = 'That’s your first bet. It settles by itself after the game: find it any time under My Bets.'; exGuideEnd('done'); }
    S.ticketBet = null;
    loadBets().then(async ()=>{ await xSaveNote(xn, parlay, parlay ? 1 : n); S.ticketBet = S.bets?.find(x=>x.status==='pending')?.id ?? null; maybeAskSave(); render();
      if (parlay && S.ticketOn !== false){ // the booked price (same-game legs are not priced as a plain product)
        const pb = (S.bets || []).filter(x=>x.legs && x.status==='pending').sort((u, v)=>new Date(v.created_at) - new Date(u.created_at))[0];
        if (pb){ S.ticketBet = pb.id; tk.odds = fmtOdds(pb.odds); tk.win = Number(pb.stake)*Number(pb.odds) - Number(pb.stake); setTimeout(()=>showTicket(tk), 150); } else toast(`${n}-pick parlay placed: ${money(stake)} ✅`); } }); closeSlip(true); sfx('placed'); playPlaced();
    if (S.ticketOn === false) toast(parlay ? `${n}-pick parlay placed: ${money(stake)} ✅` : n>1 ? `${n} bets placed ✅` : `Bet placed: ${money(stake)} ✅`); else if (!parlay) setTimeout(()=>showTicket(tk), 450);
  }
  else if (t.dataset.lmode) openLogin(t.dataset.lmode);
  else if (t.id==='lgNew'){
    const name = $('#lgName').value.trim().toLowerCase(), pin = $('#lgPin').value.trim();
    if (!/^[a-z0-9_]{3,20}$/.test(name)) return toast('Username: 3–20 letters, numbers or _');
    if (!/^\d{4}$/.test(pin)) return toast('PIN must be 4 digits');
    if (pin !== $('#lgPin2').value.trim()) return toast('The two PINs don’t match');
    t.disabled = true; const { data, error } = await sb.rpc('set_login', { p_player: pid, p_name: name, p_pin: pin }); t.disabled = false;
    if (error) return toast(error.message);
    S.login = data || name; store.set('betsim_saveasked', '1'); closeLogin(); await applyWantPublic(); await loadPlayer(); render();
    exAskMaybe(true, ()=>{ if (S.player?.onboarded === false) openStart('welcome'); else toast(`Welcome, ${S.login}!`); });
  }
  else if (t.id==='lgIn'){
    const name = $('#lgName').value.trim().toLowerCase(), pin = $('#lgPin').value.trim();
    if (!name || !/^\d{4}$/.test(pin)) return toast('Enter your username and 4-digit PIN');
    t.disabled = true; const { data, error } = await sb.rpc('login_with_pin', { p_name: name, p_pin: pin }); t.disabled = false;
    if (error || !data) return toast(error?.message || 'Wrong username or PIN');
    if (data===pid){ S.login = name; closeLogin(); return render(); }
    if (okToLeave()) switchPlayer(data);
  }
  else if (t.id==='lgRecover'){
    const name = $('#lgName').value.trim().toLowerCase(), code = $('#lgRec').value.trim(), pin = $('#lgPin').value.trim();
    if (!name || code.replace(/[^A-Za-z0-9]/g,'').length!==12) return toast('Enter your username and the 12-character recovery code');
    if (!/^\d{4}$/.test(pin)) return toast('PIN must be 4 digits');
    if (pin !== $('#lgPin2').value.trim()) return toast('The two PINs don’t match');
    t.disabled = true; const { data, error } = await sb.rpc('recover_with_code', { p_name: name, p_code: code, p_pin: pin }); t.disabled = false;
    if (error || !data) return toast(error?.message || 'Wrong username or recovery code');
    S.rec = null; S.recCode = null;
    if (data===pid){ S.login = name; closeLogin(); render(); return toast('PIN reset. That recovery code is used up — make a new one in Profile → Account.'); }
    store.set('betsim_recnote','1'); switchPlayer(data);
  }
  else if (t.id==='makeRec'){
    if (S.rec && !confirm('Make a new recovery code? Your old code will stop working.')) return;
    t.disabled = true; const { data, error } = await sb.rpc('make_recovery_code', { p_player: pid }); t.disabled = false;
    if (error || !data) return toast(error?.message || 'Couldn’t make a code. Try again.');
    S.recCode = data; S.rec = new Date().toISOString(); render();
  }
  else if (t.id==='lgUseCode'){
    const code = $('#lgCode').value.trim().toUpperCase(); if (code.length!==6) return toast('Enter the 6-character code');
    if (!okToLeave()) return;
    const { data, error } = await sb.rpc('redeem_transfer_code', { p_code: code }); if (error || !data) return toast(error?.message || 'That code didn’t work');
    switchPlayer(data);
  }
  else if (t.id==='signOut'){
    if (!confirm('Sign out of this phone? You’ll need your username and PIN to get back in.')) return;
    store.set('betsim_pid', crypto.randomUUID()); location.hash=''; location.reload();
  }
  else if (t.id==='dlgClose') closeDlg();
  else if (t.id==='swapYes' || t.id==='swapSingles'){ const { o, c } = S.swap; closeDlg();
    if (t.id==='swapYes') S.slip = S.slip.filter(x=>!c.includes(x)); else S.slipMode = 'singles';
    S.slip.push(o); syncSlip(); render(); toast(t.id==='swapYes' ? 'Swapped pick' : 'Added — betting these as singles'); }
  else if (t.id==='swapKeep') closeDlg();
  else if (t.dataset.share) openShare(t.dataset.share);
  else if (t.id==='shareSave'){ if (S.shareBlob) saveBlob(); }
  else if (t.id==='shareGo'){
    const f = S.shareBlob && new File([S.shareBlob], 'betsim-bet.png', { type:'image/png' });
    try { if (f && navigator.canShare?.({ files:[f] })) await navigator.share({ files:[f], title:'My BetSim bet' });
          else if (navigator.share) await navigator.share({ title:'My BetSim bet', text:'My play-money bet on BetSim', url: location.origin+location.pathname });
          else if (f) { saveBlob(); toast('Image saved — share it from your photos'); } } catch {}
  }
  else if (t.dataset.push) await togglePush(t.dataset.push);
  else if (t.id==='saveGo'){ closeDlg(); S.tab='profile'; S.ppage='account'; S.game=null; if (location.hash) history.replaceState(null,'',location.pathname); render(); $('#acct')?.scrollIntoView({ block:'center' }); $('#pinNew')?.focus(); }
  else if (t.id==='getCode'){ const { data, error } = await sb.rpc('create_transfer_code', { p_player: pid }); if (error) return toast(error.message); S.code = data; render(); }
  else if (t.id==='useCode'){
    const code = $('#codeIn').value.trim().toUpperCase(); if (code.length!==6) return toast('Enter the 6-character code');
    if (!okToReplace()) return;
    const { data, error } = await sb.rpc('redeem_transfer_code', { p_code: code }); if (error || !data) return toast(error?.message || 'That code didn’t work');
    switchPlayer(data);
  }
  else if (t.id==='saveLogin'){
    const name = t.dataset.name || $('#loginName').value.trim().toLowerCase(), pin = $('#pinNew').value.trim();
    if (!/^[a-z0-9_]{3,20}$/.test(name)) return toast('Username: 3–20 letters, numbers or _');
    if (!/^\d{4}$/.test(pin)) return toast('PIN must be 4 digits');
    const { data, error } = await sb.rpc('set_login', { p_player: pid, p_name: name, p_pin: pin }); if (error) return toast(error.message);
    const first = !S.login; S.login = data || name; store.set('betsim_saveasked', '1'); await applyWantPublic(); await loadPlayer(); render(); toast(first ? 'Saved — sign in anywhere with your username and PIN' : 'PIN changed');
  }
  else if (t.id==='pinLogin'){
    const name = $('#inName').value.trim().toLowerCase(), pin = $('#inPin').value.trim();
    if (!name || !/^\d{4}$/.test(pin)) return toast('Enter your username and 4-digit PIN');
    const { data, error } = await sb.rpc('login_with_pin', { p_name: name, p_pin: pin }); if (error || !data) return toast(error?.message || 'Wrong username or PIN');
    if (data===pid) return toast('You’re already signed in as '+name);
    if (okToReplace()) switchPlayer(data);
  }
  else if (t.id==='saveName'){ await loadPlayer($('#nameIn').value); toast('Name saved'); render(); }
  else if (t.id==='resetAll') openStart('reset');
  else if (t.dataset.startAmt){ $('#startAmt').value = t.dataset.startAmt; }
  else if (t.id==='startCancel') $('#startDlg').classList.remove('open');
  else if (t.id==='startGo'){
    const amt = Number($('#startAmt').value);
    if (!(amt>=1 && amt<=1000000)) return toast('Pick an amount from $1 to $1,000,000');
    if (S.slip.length) closeSlip(true);
    t.disabled = true;
    const { data, error } = await sb.rpc('start_over', { p_player: pid, p_amount: amt });
    t.disabled = false;
    if (error) return toast(error.message);
    try { localStorage.removeItem(achKey()); } catch {}
    const welcome = $('#startDlg').dataset.mode==='welcome';
    $('#startDlg').classList.remove('open'); setPlayer(data); await loadBets(); render();
    toast(welcome ? `You're starting with ${money(data.balance)} — good luck!` : `Fresh start: ${money(data.balance)}`);
  }
});
document.addEventListener('keydown', e=>{
  if (S.smenu && e.key==='Escape'){ e.preventDefault(); closeSportMenu(true); return; }
  if (S.smenu && (e.key==='ArrowDown' || e.key==='ArrowUp')){ e.preventDefault(); const bs = [...document.querySelectorAll('#smenu button')], i = bs.indexOf(document.activeElement);
    bs[(i + (e.key==='ArrowDown' ? 1 : -1) + bs.length) % bs.length]?.focus(); return; }
  if (e.key==='Enter' && e.target.closest?.('#loginBox')){ e.preventDefault(); $('#loginBox .btn')?.click(); }
});
document.addEventListener('input', e=>{
  if (e.target.id==='stake'){ S.stakeSet = true; updateRet(); }
  if (e.target.id==='q'){ S.q = e.target.value.trim().toLowerCase(); render(); }
});

// Refresh lines, results and balance every minute while the page is open
// Only changed lines are fetched, and the screen is redrawn only when something changed (or every 5 minutes, for the "updated" times)
async function minuteTick(){
  if (!S.booted || document.hidden || $('#slip').classList.contains('open') || S.dragging || S.ticking) return;
  S.ticking = true; S.lastTick = Date.now();
  try {
    const changed = await refreshAll(true);
    wantFut(); // futures on screen: read again every minute
    if ((changed || ++S.idle >= 5) && !S.game && document.activeElement?.id !== 'q' && !['INPUT','TEXTAREA'].includes(document.activeElement?.tagName)){ S.idle = 0; softRender(); }
  } finally { S.ticking = false; }
}
S.idle = 0;
setInterval(minuteTick, 60000);
// 6. coming back to the app after a while refreshes at once instead of waiting for the next minute
document.addEventListener('visibilitychange', ()=>{
  if (document.hidden){ S.hiddenAt = Date.now(); return; }
  if (Date.now() - (S.hiddenAt || Date.now()) > 120e3) S.recapArm = true; // back after a while: results that came in get a recap
  // a new version loads only after the app has been away 10+ minutes, so a quick look at another app never restarts it mid-use
  if (S.newVer && Date.now() - (S.hiddenAt || Date.now()) > 600e3 && !$('#slip').classList.contains('open') && !document.querySelector('.dlg.open')) return location.reload();
  if (S.booted && Date.now() - (S.lastTick || 0) > 45e3) minuteTick();
});
setInterval(()=>{ if (S.booted && !document.hidden) checkKickoffs(); }, 15000);
setInterval(()=>{ if (S.booted && !document.hidden) loadOut(); }, 60000);
// a live game page refreshes its prices every 10 seconds (Kalshi's are copied every 30), the score and stats every 20
setInterval(async ()=>{
  const m = S.game; if (!S.booted || document.hidden || S.tab!=='games' || !isLiveGame(m) || ck(m) || tn(m) || gf(m) || S.dragging) return;
  const vk = viewKey();
  S.ltick = (S.ltick || 0) + 1;
  const [outs] = await Promise.all([liveProps(m).then(()=>loadLive(m.id)), S.ltick % 2 ? null : loadScores(), S.ltick % 2 ? null : liveBox(m), liveChartLoad()]);
  if (S.game?.id!==m.id) return;
  S.outs = outs;
  if (!['INPUT','TEXTAREA'].includes(document.activeElement?.tagName) && !document.querySelector('#lchart:hover')) softRender(vk);
}, 10000);
// refresh live scores every 30 seconds on the screens that show them, while something is in play
setInterval(async ()=>{
  if (!S.booted || document.hidden || $('#slip').classList.contains('open') || document.querySelector('dialog[open]')) return;
  const inPlay = l => started(l) && S.live?.[l.away+'|'+l.home]?.state!=='post';
  const mine = S.bets.some(x=>x.status==='pending' && !isFut(x) && (x.legs || [x]).some(l=>inPlay(l) && !['won','lost','void'].includes(x.legs ? l.status : '')));
  const onBets = S.tab==='bets' && (((S.bview==='list' || S.bview==='sweat' || !S.bview) && mine) || (S.bview==='feed' && (X.feed || []).some(x=>x.status==='pending' && (x.legs || []).some(inPlay))));
  const onDuel = S.tab==='profile' && S.ppage==='duel' && X.duel?.status==='active';
  const onGames = S.tab==='games' && !S.game && S.gview!=='futures' && Object.values(S.live || {}).some(g=>g.state==='in');
  if (!onBets && !onDuel && !onGames) return;
  const vk = viewKey(); await Promise.all([loadScores(), onGames ? loadLiveLines() : null, onBets ? loadBets() : null]);
  if (!['INPUT','TEXTAREA'].includes(document.activeElement?.tagName) && !S.dragging) softRender(vk);
}, 30000);
function fadeView(){ const v=$('#view'); v.classList.remove('fade'); void v.offsetWidth; v.classList.add('fade'); clearTimeout(v._f); v._f=setTimeout(()=>v.classList.remove('fade'), 700); }
// header collapses with the scroll (see the header CSS); where the browser can't drive that itself, --p follows the scroll each frame
{ const h = document.querySelector('header'), sp = $('#hsp');
  if (!CSS.supports('animation-timeline: scroll()')){ let last = -1;
    // scroll events arrive once per frame, just before it is drawn: setting --p here keeps the header in step with that frame
    const set = ()=>{ const v = Math.min(1, Math.max(0, scrollY / 43)); if (v !== last){ last = v; h.style.setProperty('--p', v.toFixed(3)); } };
    addEventListener('scroll', set, { passive:true }); set(); }
  // the spacer takes the header's full height (its layout never changes while scrolling, only when its contents do)
  new ResizeObserver(()=>{ sp.style.height = h.offsetHeight+'px'; }).observe(h); }
// swipe the bet slip down to minimize it
{ const slip=$('#slip'), grab=$('#slipGrab'); let y0=null, dy=0;
  grab.addEventListener('pointerdown', e=>{ y0=e.clientY; dy=0; grab.setPointerCapture(e.pointerId); slip.style.transition='none'; });
  grab.addEventListener('pointermove', e=>{ if (y0==null) return; dy=Math.max(0, e.clientY-y0); slip.style.transform=`translateY(${dy}px)`; });
  const end = ()=>{ if (y0==null) return; y0=null; slip.style.transition=''; slip.style.transform=''; if (dy>70){ closeSlip(false); sfx('nav'); } };
  grab.addEventListener('pointerup', end); grab.addEventListener('pointercancel', end); }
// pull down at the top of the page to refresh
{ const ptr=$('#ptr'); let p=null, busy=false;
  const blocked = ()=> busy || $('#slip').classList.contains('open') || !!document.querySelector('.dlg.open') || !!$('#xIntro') || S.dragging;
  const set = d => { ptr.style.opacity = Math.min(1, d/50); ptr.style.transform = `translateY(${Math.min(d,70)-40}px) rotate(${d*4}deg)`; };
  addEventListener('touchstart', e=>{ p = scrollY<=0 && !blocked() ? { y:e.touches[0].clientY, d:0 } : null; }, { passive:true });
  addEventListener('touchmove', e=>{ if (!p) return; if (scrollY>0){ p=null; ptr.classList.add('rest'); ptr.style.opacity=''; ptr.style.transform=''; return; }
    const was = p.d; p.d = Math.max(0, (e.touches[0].clientY-p.y)*.5); if (was < 60 && p.d >= 60) buzz('tap'); if (p.d>4){ ptr.classList.remove('rest'); set(p.d); } }, { passive:true });
  addEventListener('touchend', async ()=>{ if (!p) return; const d=p.d; p=null; ptr.classList.add('rest');
    if (d>=60){ busy=true; ptr.style.transform='translateY(20px)'; ptr.classList.add('spin'); await refreshAll(); if (!S.game) render(); ptr.classList.remove('spin'); busy=false; }
    ptr.style.opacity=''; ptr.style.transform=''; }); }

