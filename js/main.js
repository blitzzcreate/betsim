const dropSplash = () => { const sp = $('#splash'); if (!sp || sp.classList.contains('out')) return; sp.classList.add('out'); setTimeout(()=>sp.remove(), 600); };
setTimeout(dropSplash, 12000); // never leave the loading screen stuck over the app
applyTheme();
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', ()=>{ if (store.get('betsim_theme')==='auto') applyTheme(); });
// 5. keep the app shell and fonts on the phone (sw.js); a new version is picked up the next time the app is reopened
if ('serviceWorker' in navigator && window.isSecureContext){
  navigator.serviceWorker.register('sw.js').catch(()=>{});
  navigator.serviceWorker.addEventListener('message', e=>{ if (e.data?.type==='update') S.newVer = true; });
}
const loginP = sb.rpc('get_login', { p_player: pid });
await Promise.all([loadPlayer(), loadGames(), loadBets(), loadTeams(S.sport), loginP]);
const scoresP = loadScores();
S.booted = true; S.snap = snap(); S.lastTick = Date.now(); loadOut();
dropSplash();
fadeView();
await route();
xLoadBox().then(()=>{ if (S.tab==='bets') render(); });
discCheck();
$('#pbar').classList.toggle('on', !!(S.game && S.gameLoading));
const lr = await loginP; S.login = lr.error ? null : lr.data;
scoresP.then(()=>{ S.snap = snap(); if (!S.game || isLiveGame(S.game)) render(); });
{ const u = new URLSearchParams(location.search).get('u'); if (u) openProfile(u); }
if (!lr.error && !S.login) xIntro(()=>openLogin('create'));
else exAskMaybe(false, ()=>{ if (S.player && S.player.onboarded === false) openStart('welcome'); });
initPush().catch(()=>{});
xBoot().catch(()=>{});
for (const id of ['ncaaf','ncaab']) if (S.matches.some(m=>sportId(m)===id)) loadRanks(id).then(n=>{ if (n) { render(); syncSlip(); } });
Promise.all(Object.keys(SPORTS).filter(id=>S.matches.some(m=>sportId(m)===id) || S.bets.some(x=>sportId(x)===id)).map(loadTeams)).then(n=>{ if (n.some(Boolean)) render(); });
