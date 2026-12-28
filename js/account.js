'use strict';
// ---------- cash-out insights (My Bets › Cash outs) ----------
// Each cashed bet against what holding it would have paid: the pick's own graded result (get_cash_insights).
// A good call = you took at least what holding paid. Charts: the BetSim model's chance through the game (bet_swings)
// or a futures pick's daily Kalshi price. Amounts all come from the server; the app only adds where the game stood.
async function ciLoad(force){
  if (!pid || X.ciBusy || (!force && X.ciAt && Date.now() - X.ciAt < 60e3)) return;
  X.ciBusy = true;
  try { const { data, error } = await sb.rpc('get_cash_insights', { p_player: pid }); if (!error){ X.ci = (data || []).map(ciRow); X.ciAt = Date.now(); } } catch {}
  X.ciBusy = false;
  if (!X.ci) X.ci = [];
  if (S.tab==='bets') softRender();
}
function ciRow(r){
  const i = r.info || {}, legs = i.legs || null, heldPay = r.held_pay == null ? null : Number(r.held_pay), paid = Number(r.paid);
  const start = legs ? Math.min(...legs.map(l=>+new Date(l.commence_time))) : +new Date(i.commence_time);
  return { ...r, i, legs, heldPay, paid, stake: Number(r.stake), key: (r.kind==='p' ? 'p' : '') + r.id, at: +new Date(r.cashed_at), start,
    fut: !legs && (i.source==='futures' || i.market_key==='outrights'), d: heldPay == null ? null : Math.round((paid - heldPay)*100)/100,
    fair: r.fair == null ? null : Number(r.fair), fee: Number(r.fee_pct) || 0, ctx: r.ctx || {} };
}
const ciAhead = r => r.paid >= r.stake;
// 10: your record on cash outs like this one, under the cash-out offer
function ciNudge(x, amt){
  const g = (X.ci || []).filter(r=>r.d != null); if (g.length < 4 || amt == null) return '';
  const typ = x.legs ? 'p' : isFut(x) ? 'f' : 's', up = Number(amt) >= Number(x.stake);
  const sim = g.filter(r=>(r.legs ? 'p' : r.fut ? 'f' : 's')===typ && ciAhead(r)===up); if (sim.length < 4) return '';
  const good = sim.filter(r=>r.d >= 0).length;
  return `<p class="conudge">Your record on similar cash outs (${typ==='p' ? 'parlays' : typ==='f' ? 'futures' : 'single bets'} cashed ${up ? 'to lock in a win' : 'to cut a loss'}): <b>${good} of ${sim.length} good calls</b></p>`;
}
// where the game stood when you cashed out, for the timing breakdown and the chart marker
function gameFrac(sp, g){
  const P = { nba:[4,12,5], ncaab:[2,20,5], nhl:[3,20,5], nfl:[4,15,10], ncaaf:[4,15,10], mlb:[9,0,0] }[sp], per = Number(g.per);
  if (!P || !per) return null;
  const [n, len, ot] = P;
  if (!len) return { frac: Math.round(Math.min(1, (per - .5)/n)*100)/100, min: null };
  const c = String(g.clk || ''), m = c.match(/(\d+):(\d+)/), left = m ? Number(m[1]) + Number(m[2])/60 : /^\d+(\.\d+)?$/.test(c) ? Number(c)/60 : len/2;
  const el = per > n ? n*len + (per - n - 1)*ot + Math.max(0, ot - left) : (per - 1)*len + Math.max(0, len - left);
  return { frac: Math.round(Math.min(1, el/(n*len))*100)/100, min: Math.round(el) };
}
function ciNote(x, amt){
  if (!pid) return;
  const legs = x.legs || [x], l = legs.find(q=>!['won','lost','void'].includes(q.status) && started(q) && !isFut(q)), ctx = { up: Number(amt) >= Number(x.stake) };
  if (x.legs) ctx.left = legs.filter(q=>!['won','void'].includes(q.status)).length;
  const g = l && S.live?.[l.away + '|' + l.home];
  if (g && g.state==='in'){ ctx.clk = String(g.detail || '').slice(0, 40); ctx.score = `${nick(l.away)} ${g.as}–${nick(l.home)} ${g.hs}`.slice(0, 60);
    const f = gameFrac(g.sp, g); if (f){ ctx.per = Number(g.per); ctx.frac = f.frac; if (f.min != null) ctx.min = f.min; } }
  sb.rpc('cash_note', { p_player: pid, p_kind: x.legs ? 'parlay' : 'single', p_id: Number(String(x.id).replace(/^p/, '')), p_ctx: ctx }).then(()=>ciLoad(true), ()=>{});
}
// ---------- share a bet (ticket image) ----------
function ticketData(x){
  const date = x.created_at ? new Date(x.created_at).toLocaleDateString(undefined,{month:'short',day:'numeric'}).toUpperCase() : '';
  const legs = x.legs ? x.legs.map(l=>[fullSel({market_key:l.market_key,label:l.sel_label,player:l.sel_player,point:l.sel_point}), fmtOdds(l.odds)])
                      : [[betTitle(x).sel, fmtOdds(x.odds)]];
  const head = x.legs ? `${x.legs.length}-PICK PARLAY  ${fmtOdds(x.odds)}` : betTitle(x).market.toUpperCase();
  const foot = x.legs ? '' : vs(x).toUpperCase();
  const stake = Number(x.stake), win = stake*Number(x.odds)-stake;
  const right = x.cashed ? `CASHED OUT ${money(x.payout)}` : x.status==='won' ? `WON +${money(Number(x.payout)-stake)}` : x.status==='lost' ? 'LOST' : x.status==='void' ? 'REFUNDED' : `TO WIN ${money(win)}`;
  return { date, legs, head, foot, left: `STAKE ${money(stake).replace('.00','')}`, right };
}
function drawTicket(x){
  const d = ticketData(x), W = 720, P = 40, LH = 40;
  const H = 150 + 30 + LH*(1+d.legs.length) + (d.foot?LH:0) + 30 + LH + 50;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), mono = '26px ui-monospace, Menlo, Consolas, monospace';
  g.fillStyle = '#F3F1EC'; g.fillRect(0,0,W,H); g.fillStyle = '#16181D'; g.textBaseline = 'alphabetic';
  g.textAlign = 'center'; g.font = '800 68px "Barlow Condensed", "Arial Narrow", sans-serif'; g.fillText('BETSIM', W/2, 84);
  g.font = '22px ui-monospace, Menlo, Consolas, monospace'; g.fillText('PLAY MONEY' + (d.date ? ' · '+d.date : ''), W/2, 120);
  const dash = y => { g.save(); g.setLineDash([8,8]); g.strokeStyle = '#555'; g.lineWidth = 2; g.beginPath(); g.moveTo(P,y); g.lineTo(W-P,y); g.stroke(); g.restore(); };
  let y = 150; dash(y); y += 46;
  g.textAlign = 'left'; g.font = mono; g.fillText(d.head, P, y); y += LH;
  for (let [t, o] of d.legs){
    const ow = g.measureText(o).width, max = W-2*P-ow-30;
    while (g.measureText(t).width > max && t.length > 4) t = t.slice(0,-2)+'…';
    let dots = ' '; while (g.measureText(t+dots+'.').width < max+18) dots += '.';
    g.fillText(t+dots, P, y); g.textAlign = 'right'; g.fillText(o, W-P, y); g.textAlign = 'left'; y += LH;
  }
  if (d.foot){ g.fillText(d.foot, P, y); y += LH; }
  y -= 14; dash(y); y += 48;
  g.fillText(d.left, P, y); g.textAlign = 'right'; g.font = 'bold '+mono; g.fillText(d.right, W-P, y);
  return c;
}
function openShare(id){
  const x = S.bets.find(b=>String(b.id)===String(id)); if (!x) return;
  const c = drawTicket(x), d = ticketData(x);
  S.shareBlob = null; c.toBlob(b=>{ S.shareBlob = b; }, 'image/png');
  openDlg(`<h2 class="cond">SHARE BET</h2>
    <img class="ticket" src="${c.toDataURL('image/png')}" alt="Bet ticket: ${esc(d.legs.map(l=>l.join(' ')).join(', '))}. ${esc(d.left)}, ${esc(d.right)}.">
    <div class="two"><button class="btn" id="shareGo">Share</button><button class="btn ghost" id="shareSave">Save image</button></div>
    <button class="btn ghost" id="dlgClose" style="margin-top:8px">Close</button>`);
}
function saveBlob(){ const a = document.createElement('a'); a.href = URL.createObjectURL(S.shareBlob); a.download = 'betsim-bet.png'; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href), 5000); }

// ---------- insights ----------
function betType(x){
  if (x.legs) return 'Parlays';
  const b = parseKey(x.market_key).base;
  if (b==='outrights') return 'Futures';
  if (b==='spreads') return 'Spread';
  if (b==='totals' || b==='team_totals') return 'Total';
  if (b.startsWith('h2h')) return 'Moneyline';
  if (/^player_(anytime_td|1st_td|last_td|tds_over)$/.test(b)) return 'TD scorers';
  if (isPlayerKey(b)) return 'Player props';
  return 'Other';
}
const rec = a => recT(a), pct = a => winPct(a)+'%', sm = n => signedMoney(Math.round(n));

// ---------- reminders (web push) ----------
const VAPID_PUBLIC = 'BPDjuGMd8Fr1-GvDB7nukhLo3Kqpf2YgGqvglUYXFBwdcVLZT24eFGEuml5VzHwcTrD9w0xhcWB7u5lvtOK-TGw';
const pushOK = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext;
const b64ToBytes = s => Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')), c=>c.charCodeAt(0));
async function initPush(){
  if (!pushOK() || Notification.permission!=='granted') return;
  const reg = await navigator.serviceWorker.getRegistration(); const sub = await reg?.pushManager.getSubscription(); if (!sub) return;
  const { data } = await sb.rpc('get_push_prefs', { p_player: pid, p_endpoint: sub.endpoint });
  S.pushSub = true;
  if (data){ S.push = { ...data, live:{ lead:true, close:true, prop:true, last:true, out:true, inj:true, ach:true, chance:true, futures:true, digest:true, belt:true, ...(data.live || {}) } }; }
  if (S.tab==='profile') render();
}
async function togglePush(kind){
  const lk = kind.startsWith('live.') ? kind.slice(5) : null, prefs = kind==='allow' ? { ...S.push } : lk ? { ...S.push, live:{ ...S.push.live, [lk]: !S.push.live?.[lk] } } : { ...S.push, [kind]: !S.push[kind] };
  if (kind!=='allow' && !S.pushSub && !(lk ? prefs.live[lk] : prefs[kind])) { S.push = prefs; return render(); } // switching off before notifications are allowed: nothing to ask for
  const any = prefs.kickoff || prefs.settled || prefs.lines || prefs.social || Object.values(prefs.live || {}).some(Boolean);
  if (!pushOK()) return toast(/iPhone|iPad/.test(navigator.userAgent) ? 'Add BetSim to your Home Screen first, then open it from there.' : 'This browser can’t show notifications.');
  if (any && await Notification.requestPermission() !== 'granted') return toast(kind==='allow' ? 'No notifications for now. You can allow them later in your browser settings.' : 'Notifications are blocked for this site in your browser settings.');
  const reg = await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub && any) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(VAPID_PUBLIC) });
  if (!sub) { S.push = prefs; S.pushSub = false; return render(); }
  const j = sub.toJSON();
  const { error } = await sb.rpc('save_push_sub', { p_player: pid, p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_kickoff: prefs.kickoff, p_settled: prefs.settled, p_lines: prefs.lines, p_social: !!prefs.social, p_live: prefs.live || {} });
  if (error) return toast(error.message);
  if (!any) await sub.unsubscribe();
  S.pushSub = any; S.push = prefs; render();
}
function pushCard(){
  const sw = (k, t, s) => `<div class="swrow"><div><b>${t}</b><small>${s}</small></div><button class="sw ${S.push[k]?'on':''}" role="switch" aria-checked="${!!S.push[k]}" aria-label="${t}" data-push="${k}"><i></i></button></div>`;
  const lsw = (k, t, s) => `<div class="swrow"><div><b>${t}</b><small>${s}</small></div><button class="sw ${S.push.live?.[k]?'on':''}" role="switch" aria-checked="${!!S.push.live?.[k]}" aria-label="${t}" data-push="live.${k}"><i></i></button></div>`;
  return `<div class="card"><div class="lmh"><span>Notifications</span></div>
    ${!S.pushSub ? `<p class="muted small" style="margin:4px 0 10px">Every alert is on by default. They start once you allow notifications on this device; switch off any you don’t want.</p><button class="btn" data-push="allow" style="width:100%;margin-bottom:6px">Allow notifications</button>` : ''}
    ${sw('kickoff','Game is starting','About 15 minutes before kickoff, for games you bet on')}
    ${sw('settled','Bet settled','When a bet wins, loses or is refunded')}
    ${sw('lines','Lines are up','When a new batch of games opens')}
    ${sw('social','Friends and duels','Friend requests, duel challenges and duel results')}
    ${lsw('inj','Injury news on your bets','A player you bet on is ruled out, downgraded or cleared before kickoff')}
    ${lsw('ach','Achievements','Every time you unlock one')}
    ${lsw('futures','Futures you follow','When a followed pick’s chance moves')}
    ${lsw('digest','Weekly digest','Tuesdays at 9 AM ET: your week in three numbers, from your own bets')}
    ${lsw('belt','Title belt','When the lead on the all-time board changes hands')}
    <div class="lmh" style="margin-top:14px"><span>During games</span><span class="muted small">live alerts</span></div>
    ${lsw('lead','Lead changes','When one of your picks starts winning or losing, hits or is beaten')}
    ${lsw('close','Close calls late','A pick within one score in the 4th quarter')}
    ${lsw('chance','Big swings','Your bet’s chance to hit moves 20 points or more, from the BetSim model')}
    ${lsw('prop','Props hit','A player prop reaches its line')}
    ${lsw('last','Parlay down to one pick','Every other pick has already hit')}
    ${lsw('out','Parlay is out','A pick in your parlay has lost')}
    <p class="muted small" style="margin:10px 0 0">Live alerts are checked every 5 minutes, so they can arrive a little after the play. At most one alert per bet every 10 minutes.</p>
    <p class="muted small" style="margin:10px 0 0">${pushOK() ? 'Sent to this phone or browser only.' : 'On iPhone, add BetSim to your Home Screen (Share → Add to Home Screen) and open it from there to turn these on.'}</p></div>`;
}

// ---------- accounts: transfer code, name + PIN ----------
function switchPlayer(id){ store.set('betsim_pid', id); store.set('betsim_saveasked', '1'); location.reload(); }
const okToReplace = () => !S.bets.length || confirm('This phone will switch to the other player’s bets. The bets on this phone now will no longer show here. Continue?');
function accountCards(part){
  const code = S.code ? `<div class="codebox" aria-label="Transfer code ${S.code.split('').join(' ')}">${S.code.split('').map(c=>`<span class="cond">${c}</span>`).join('')}</div><p class="muted small">Type this in BetSim on your other phone (Profile → Have a code?). It works once and expires in 10 minutes.</p>`
                      : `<p class="muted small" style="margin:4px 0 10px">Get a one-time code, then type it in BetSim on your other phone. No email or sign-up.</p><button class="btn ghost" id="getCode">Get a code</button>`;
  const login = S.login
    ? `<div class="muted small">Signed in as</div><div style="font-weight:600;font-size:16px;margin-bottom:10px">${esc(S.login)}</div>
       <label class="fld">New 4-digit PIN<input id="pinNew" type="password" inputmode="numeric" maxlength="4" autocomplete="new-password"></label>
       <button class="btn ghost" id="saveLogin" data-name="${esc(S.login)}">Change PIN</button>
       <button class="btn ghost" id="signOut" style="margin-top:8px;color:var(--danger)">Sign out</button>`
    : `<label class="fld">Username<input id="loginName" maxlength="20" autocomplete="username" value="${esc((S.player?.name||'').toLowerCase().replace(/[^a-z0-9_]/g,''))}"></label>
       <label class="fld">4-digit PIN<input id="pinNew" type="password" inputmode="numeric" maxlength="4" autocomplete="new-password"></label>
       <button class="btn" id="saveLogin">Save username &amp; PIN</button>
       <p class="muted small" style="margin:10px 0 0">Sign in on another phone with the same username and PIN. Five wrong PINs lock sign-in for 15 minutes.</p>`;
  if (S.login && S.rec===undefined && !S.recBusy){ S.recBusy = true; sb.rpc('get_recovery_status', { p_player: pid }).then(({ data })=>{ S.rec = data || null; S.recBusy = false; if (S.ppage==='account') render(); }); }
  const rec = S.recCode
    ? `<div class="codebox rcode" aria-label="Recovery code ${S.recCode.split('').join(' ')}">${S.recCode.split('-').map(g=>`<span class="cond">${g}</span>`).join('')}</div>
       <p class="muted small" style="margin:8px 0 0"><b>Write this down or take a screenshot now.</b> It’s shown only this once. If you forget your PIN, sign in with “Forgot your PIN?” and this code. It works once; making a new code cancels this one.</p>`
    : `<p class="muted small" style="margin:4px 0 10px">${S.rec ? `You made a recovery code on ${new Date(S.rec).toLocaleDateString([], { month:'short', day:'numeric', year:'numeric' })}. Lost it? Make a new one; the old one stops working.` : 'If you forget your PIN, a recovery code is the only way back into your account. Make one and keep it somewhere safe.'}</p>
       <button class="btn ${S.rec ? 'ghost' : ''}" id="makeRec">${S.rec ? 'Make a new code' : 'Make a recovery code'}</button>`;
  if (part==='move') return `<div class="card"><div class="lmh"><span>Move to another phone</span></div>${code}</div>
    <div class="card"><div class="lmh"><span>Have a code?</span></div>
      <label class="fld">Code from your other phone<input id="codeIn" maxlength="6" autocapitalize="characters" autocomplete="off" style="text-transform:uppercase;letter-spacing:4px"></label>
      <button class="btn ghost" id="useCode">Bring my bets here</button></div>`;
  return `<div class="card" id="acct"><div class="lmh"><span>${S.login ? 'Your sign-in' : 'Make it yours'}</span></div>${login}</div>
    ${S.login ? `<div class="card" id="recCard"><div class="lmh"><span>Recovery code</span></div>${rec}</div>` : ''}
    ${S.login ? '' : `<div class="card"><div class="lmh"><span>Already have an account?</span></div>
      <label class="fld">Username<input id="inName" maxlength="20" autocomplete="username"></label>
      <label class="fld">PIN<input id="inPin" type="password" inputmode="numeric" maxlength="4" autocomplete="current-password"></label>
      <button class="btn ghost" id="pinLogin">Sign in on this phone</button>
      <button class="linkbtn" data-lmode="recover" style="margin-top:6px">Forgot your PIN?</button></div>`}`;
}
function maybeAskSave(){
  if (S.login || store.get('betsim_saveasked') || S.bets.length < 3 || $('#startDlg').classList.contains('open') || $('#dlg2').classList.contains('open')) return;
  store.set('betsim_saveasked', '1');
  openDlg(`<h2 class="cond">KEEP YOUR BETS SAFE</h2>
    <p>You have ${S.bets.length} bets and ${money(S.player?.balance ?? 0).replace('.00','')} riding on this browser. Save them so a cleared browser or a new phone doesn’t wipe them.</p>
    <button class="btn" id="saveGo">Save my bets</button><button class="btn ghost" id="dlgClose" style="margin-top:8px">Not now</button>
    <p class="muted small" style="text-align:center;margin:10px 0 0">Asked once. You can always do it later in Profile.</p>`);
}

// ---------- sign-in screen (shown at start until this phone is signed in) ----------
function openLogin(mode){
  S.lmode = mode || S.lmode || 'create';
  const nb = S.bets.length, m = S.lmode;
  const fld = (id, label, attrs) => `<label class="fld">${label}<input id="${id}" ${attrs}></label>`;
  const body = m==='code'
    ? `${fld('lgCode','Code from your other phone','maxlength="6" autocapitalize="characters" autocomplete="off" style="text-transform:uppercase;letter-spacing:4px"')}
       <button class="btn" id="lgUseCode">Bring my bets here</button>
       <p class="lgnote">On your other phone: Profile → Move to another phone → Get a code.</p>
       <button class="linkbtn" data-lmode="signin">‹ Back to sign in</button>`
    : m==='signin'
    ? `${fld('lgName','Username','maxlength="20" autocomplete="username" autocapitalize="none"')}
       ${fld('lgPin','4-digit PIN','type="password" inputmode="numeric" maxlength="4" autocomplete="current-password"')}
       <button class="btn" id="lgIn">Sign in</button>
       <button class="linkbtn" data-lmode="recover">Forgot your PIN?</button>
       <button class="linkbtn" data-lmode="code">Have a code from another phone?</button>`
    : m==='recover'
    ? `${fld('lgName','Username','maxlength="20" autocomplete="username" autocapitalize="none"')}
       ${fld('lgRec','Recovery code','maxlength="14" autocapitalize="characters" autocomplete="off" placeholder="XXXX-XXXX-XXXX" style="text-transform:uppercase;letter-spacing:2px"')}
       ${fld('lgPin','New 4-digit PIN','type="password" inputmode="numeric" maxlength="4" autocomplete="new-password"')}
       ${fld('lgPin2','Type the new PIN again','type="password" inputmode="numeric" maxlength="4" autocomplete="new-password"')}
       <button class="btn" id="lgRecover">Reset PIN and sign in</button>
       <p class="lgnote">Use the recovery code you made in Profile → Account. Without one the PIN can’t be reset, because BetSim keeps no email or phone number.</p>
       <button class="linkbtn" data-lmode="signin">‹ Back to sign in</button>`
    : `${nb ? `<p class="lgnote hl">This phone has ${nb} bet${nb>1?'s':''}. Create an account to keep ${nb>1?'them':'it'}.</p>` : ''}
       ${fld('lgName','Pick a username','maxlength="20" autocomplete="username" autocapitalize="none" placeholder="3–20 letters, numbers or _"')}
       ${fld('lgPin','Pick a 4-digit PIN','type="password" inputmode="numeric" maxlength="4" autocomplete="new-password"')}
       ${fld('lgPin2','Type the PIN again','type="password" inputmode="numeric" maxlength="4" autocomplete="new-password"')}
       <button class="btn" id="lgNew">Create account</button>
       <p class="lgnote">No email needed. Your username and PIN are how you get back in on any phone.</p>`;
  $('#loginBox').innerHTML = `<div class="lgwrap"><h1 class="cond lgbrand">BETSIM</h1><p class="lgtag">Real sportsbook odds. Play money.</p>
    ${m==='code' || m==='recover' ? '' : `<div class="seg"><button data-lmode="create" class="${m==='create'?'on':''}">Create account</button><button data-lmode="signin" class="${m==='signin'?'on':''}">Sign in</button></div>`}
    ${body}</div>`;
  $('#loginDlg').classList.add('open');
  setTimeout(()=>$('#loginBox input')?.focus(), 50);
}
function closeLogin(){ $('#loginDlg').classList.remove('open'); }
// a signed-in account taking over this phone: the anonymous bets here (if any) stop showing
const okToLeave = () => !S.bets.length || confirm(`This phone has ${S.bets.length} bet${S.bets.length>1?'s':''} that aren’t saved to an account. Signing in will hide them. Continue?`);

// ---------- sound (generated in the browser, no audio files) ----------
const SND = { on: store.get('betsim_sound')!=='off', vol: store.get('betsim_vol') || 'med', ctx: null };
const VOL = { low:.35, med:.7, high:1 };
// what plays: 'add' (pick selected; pass the pick's place in the slip so a parlay climbs), 'remove', 'nav' (tabs, slip, pages),
// 'placed', 'odds' (price moved), 'win', 'loss', 'refund', 'count' (bankroll rolling), 'whistle' (kickoff)
const CLIMB = [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98];
// iPhones mute web sounds with the ringer switch unless the page says its sounds are media playback.
// iOS 17+ has navigator.audioSession for that; older iOS switches over once an <audio> element is playing, so a silent one loops while sound is on.
const SILENT_WAV = 'data:audio/wav;base64,UklGRkQDAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YSADAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==';
function playThroughSilent(){
  if (navigator.audioSession){ try { navigator.audioSession.type = 'playback'; } catch {} return; }
  if (!/iPhone|iPad|iPod/.test(navigator.userAgent) && !(navigator.platform==='MacIntel' && navigator.maxTouchPoints>1)) return;
  if (!SND.tag){ SND.tag = document.createElement('audio'); SND.tag.src = SILENT_WAV; SND.tag.loop = true; SND.tag.setAttribute('playsinline', ''); SND.tag.setAttribute('x-webkit-airplay', 'deny'); }
  if (SND.tag.paused && !document.hidden) SND.tag.play().catch(()=>{});
}
if (navigator.audioSession && SND.on) try { navigator.audioSession.type = 'playback'; } catch {}
document.addEventListener('visibilitychange', ()=>{ if (document.hidden) SND.tag?.pause(); else if (SND.on && SND.ctx) playThroughSilent(); });
function sfx(kind, n){
  if (kind==='odds') buzz('warn'); else if (kind==='nav' || kind==='remove') buzz('tick');
  if (!SND.on) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    playThroughSilent();
    const ac = SND.ctx ??= new AC(); if (ac.state==='suspended') ac.resume();
    if (!SND.out){ SND.out = ac.createGain(); SND.out.connect(ac.destination); }
    SND.out.gain.value = VOL[SND.vol];
    const tone = (f, at, dur, type='sine', peak=.2, f1) => { const t=ac.currentTime+at, o=ac.createOscillator(), g=ac.createGain();
      o.type=type; o.frequency.setValueAtTime(f, t); if (f1) o.frequency.exponentialRampToValueAtTime(f1, t+dur);
      g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(peak, t+Math.min(.012, dur/4)); g.gain.exponentialRampToValueAtTime(.0001, t+dur);
      o.connect(g).connect(SND.out); o.start(t); o.stop(t+dur+.03); };
    const noise = (at, dur, freq, q, peak, rise=.01) => { const t=ac.currentTime+at, len=Math.ceil(ac.sampleRate*dur), buf=ac.createBuffer(1, len, ac.sampleRate), d=buf.getChannelData(0);
      for (let i=0;i<len;i++) d[i]=Math.random()*2-1;
      const s=ac.createBufferSource(), fl=ac.createBiquadFilter(), g=ac.createGain(); s.buffer=buf; fl.type='bandpass'; fl.frequency.value=freq; fl.Q.value=q;
      g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(peak, t+rise); g.gain.exponentialRampToValueAtTime(.0001, t+dur);
      s.connect(fl).connect(g).connect(SND.out); s.start(t); };
    const blast = (at, dur) => { const t=ac.currentTime+at, o=ac.createOscillator(), g=ac.createGain(), lfo=ac.createOscillator(), lg=ac.createGain();
      o.frequency.setValueAtTime(2050, t); o.frequency.linearRampToValueAtTime(2250, t+.05); o.frequency.setValueAtTime(2250, t+dur-.06); o.frequency.linearRampToValueAtTime(2000, t+dur);
      lfo.type='square'; lfo.frequency.value=34; lg.gain.value=.07; lfo.connect(lg).connect(g.gain);
      g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(.16, t+.02); g.gain.setValueAtTime(.16, t+dur-.05); g.gain.exponentialRampToValueAtTime(.0001, t+dur);
      o.connect(g).connect(SND.out); o.start(t); lfo.start(t); o.stop(t+dur+.03); lfo.stop(t+dur+.03); noise(at, dur, 2400, 3, .05, .02); };
    if (kind==='add') tone(CLIMB[Math.max(0, Math.min(CLIMB.length, n||1)-1)], 0, .12, 'triangle', .2);
    else if (kind==='remove') tone(520, 0, .09, 'triangle', .13, 330);
    else if (kind==='nav') tone(420, 0, .035, 'sine', .05, 380);
    else if (kind==='placed'){ tone(1318.51, 0, .09, 'square', .07); tone(2093, .09, .5, 'triangle', .18); tone(1567.98, .09, .5, 'sine', .1); noise(0, .05, 5000, 2, .08); }
    else if (kind==='odds'){ tone(1000, 0, .03, 'square', .07); tone(760, .16, .03, 'square', .07); }
    else if (kind==='win') [523.25, 659.25, 783.99, 1046.5].forEach((f,i)=>tone(f, i*.09, .3, 'triangle', .18));
    else if (kind==='loss'){ tone(329.63, 0, .18, 'triangle', .14); tone(261.63, .17, .4, 'triangle', .14); }
    else if (kind==='refund'){ tone(320, 0, .08, 'sine', .3, 180); noise(0, .03, 700, 2, .1); }
    else if (kind==='count'){ for (let i=0;i<16;i++) noise(i*.045, .03, 3200, 6, .12); tone(1046.5, 16*.045, .25, 'triangle', .16); }
    else if (kind==='whistle'){ blast(0, .18); blast(.26, .4); }
    window.__sfx?.push(kind + (kind==='add' ? ':'+(n||1) : ''));
  } catch {}
}
// a game you have an open bet on kicks off while the app is open
function checkKickoffs(first){
  S.kicked ||= new Set();
  const games = new Map();
  for (const x of S.bets) if (x.status==='pending') for (const g of (x.legs || [x])) if (g.commence_time && !isFut(g)) games.set(`${g.away}|${g.home}|${g.commence_time}`, g);
  const now = Date.now(), fresh = [];
  for (const [k, g] of games) if (new Date(g.commence_time) <= now && !S.kicked.has(k)){ S.kicked.add(k); if (now - new Date(g.commence_time) < 120000) fresh.push(g); }
  if (first || !fresh.length) return;
  sfx('whistle'); toast(`${uf(fresh[0]) ? 'Card under way: ' : tn(fresh[0]) ? 'Starting: ' : gf(fresh[0]) ? 'Under way: ' : 'Kickoff: '}${vs(fresh[0])}${fresh.length>1 ? ` +${fresh.length-1} more` : ''}`);
}
// ---------- motion ----------
// run a DOM update as a view transition; `from` is the element that should morph into .vt-hero in the new view
function morph(update, from){
  if (!document.startViewTransition || reduced || !S.booted) return update();
  document.querySelectorAll('.vt-hero').forEach(e=>{ if (e!==from && from) e.classList.remove('vt-hero'); });
  from?.classList.add('vt-hero');
  // the browser aborts a transition when the viewport resizes (the address bar showing or hiding): the update still runs, so its rejections are expected
  try { const vt = document.startViewTransition(update); vt.updateCallbackDone.catch(e=>setTimeout(()=>{ throw e; })); for (const p of [vt.ready, vt.finished]) p.catch(()=>{}); } catch { update(); }
}
// Screens are rebuilt from scratch on each change, so CSS transitions between two states never get to play. This layer notes
// what was tapped, finds the same control in the new screen and moves it from its old state to its new one:
//  - toggle squash: a switch's knob stretches as it slides and lands with a small squash
//  - tap pill guide: in a row of choices the highlight glides to the one tapped (tabs, filters, segments, the bottom bar)
//  - skeleton handoff: see handoff()
// Nothing here changes state, and with "reduce motion" on none of it runs.
const PILLS = '.seg,.chips,.fgrp,.ranges,nav.tabs', dsig = e => e.tagName + JSON.stringify(e.dataset), pface = b => b.closest('nav.tabs') ? b.querySelector('.ti') : b;
function until(ms, find, go){ const t0 = performance.now(); const step = () => { const x = find(); if (x) return go(x); if (performance.now() - t0 < ms) requestAnimationFrame(step); }; requestAnimationFrame(step); }
// plays make(el) on the control find() returns, and carries on where it was if the screen is rebuilt meanwhile
function carry(find, make, ms){ const t0 = performance.now(); let el = null, end = null;
  const step = () => { const t = performance.now() - t0, now = t < ms ? find() : null;
    if (now !== el){ end?.(); el = now; end = el ? make(el, t) : null; }
    if (t < ms && now) requestAnimationFrame(step); else { end?.(); end = null; } };
  step(); }
const boxIn = (b, g) => { const r = b.getBoundingClientRect(), q = g.getBoundingClientRect(); return { l:r.left - q.left - g.clientLeft + g.scrollLeft, t:r.top - q.top - g.clientTop + g.scrollTop, w:r.width, h:r.height }; };
function pillTap(g, b){
  const old = [...g.children].find(x=>x.classList.contains('on')); if (!old || old===b || b.disabled || !g.contains(b)) return;
  const line = g.matches('.chips:not(.cats)'), from = boxIn(pface(old), g), key = dsig(b), many = g.children.length > 3, ms = 340;
  const find = () => [...document.querySelectorAll(PILLS)].flatMap(x=>[...x.children]).find(x=>x.classList.contains('on') && dsig(x)===key && x.offsetWidth) || null;
  until(700, find, ()=>carry(find, (on, at)=>{
    const g = on.parentElement, f = pface(on); f.style.transition = 'none'; const c = getComputedStyle(f), to = boxIn(f, g), p = document.createElement('i'), right = to.l > from.l;
    if (Math.abs(to.t - from.t) > 4){ f.style.transition = ''; return null; } // wrapped onto another line: no glide
    p.className = 'gp'; p.style.cssText = line ? `background:${c.borderBottomColor};border-radius:2px` : `background:${c.backgroundColor};border-radius:${c.borderRadius};box-shadow:${c.boxShadow}`;
    const far = Math.min(1, 90/Math.max(1, Math.abs(to.l - from.l))), lead = .86, trail = Math.max(.3, lead - .5*far), at1 = (k, a, z) => a + (z - a)*k;
    const box = (l, r, sq) => line ? { left:l+'px', width:r - l+'px', top:to.t + to.h - 3+'px', height:'3px' } : { left:l+'px', width:r - l+'px', top:to.t + to.h*(1 - sq)/2+'px', height:to.h*sq+'px' };
    const a0 = from.l, a1 = from.l + from.w, z0 = to.l, z1 = to.l + to.w, q = many ? .9 : .8;
    const frames = [box(a0, a1, 1), { ...box(at1(right ? trail : lead, a0, z0), at1(right ? lead : trail, a1, z1), q), offset:.42 }, { ...box(z0 + (right ? 2 : 0), z1 - (right ? 0 : 2), 1.03), offset:.78 }, box(z0, z1, 1)];
    const ink = c.color; g.classList.add('gping'); f.classList.add('gpon'); g.append(p);
    const an = p.animate(frames, { duration:ms, easing:'cubic-bezier(.3,.7,.3,1)', fill:'both' }), tx = line ? null : f.animate([{ color:getComputedStyle(document.documentElement).getPropertyValue('--muted').trim() || ink }, { color:ink }], { duration:ms*.7 });
    an.currentTime = at; if (tx) tx.currentTime = at;
    return ()=>{ p.remove(); g.classList.remove('gping'); f.classList.remove('gpon'); void f.offsetWidth; f.style.transition = ''; };
  }, ms));
}
function switchTap(b){
  if (b.disabled) return; const id = x => x.getAttribute('aria-label') + Object.keys(x.dataset), was = b.classList.contains('on'), key = id(b), bg = getComputedStyle(b).backgroundColor, dot = getComputedStyle(b.firstElementChild).backgroundColor, ms = 380;
  const find = () => [...document.querySelectorAll('.sw')].find(x=>id(x)===key && x.classList.contains('on')!==was) || null;
  until(2500, find, ()=>carry(find, (sw, at)=>{
    const i = sw.firstElementChild, a = was ? 20 : 0, z = 20 - a, d = z > a ? 1 : -1, T = (x, sx, sy) => `translateX(${x}px) scale(${sx},${sy})`, c = getComputedStyle(sw), ci = getComputedStyle(i);
    const an = [i.animate([{ transform:T(a, 1, 1), backgroundColor:dot }, { transform:T(10, 1.42, .74), offset:.38 }, { transform:T(z - d, .84, 1.12), offset:.66 }, { transform:T(z, 1.06, .96), offset:.84 }, { transform:T(z, 1, 1), backgroundColor:ci.backgroundColor }], { duration:ms, easing:'ease-out' }),
      sw.animate([{ backgroundColor:bg }, { backgroundColor:c.backgroundColor }], { duration:ms*.6 })];
    an.forEach(x=>{ x.currentTime = at; }); return ()=>an.forEach(x=>x.cancel());
  }, ms));
}
// Skeleton handoff: when a placeholder is replaced by what it stood for, it fades out on top while the real content rises in under it.
function handoff(root, ghost, at){
  const lay = document.createElement('div'); lay.className = 'skghost'; lay.setAttribute('aria-hidden', 'true'); lay.style.cssText = `left:${at.l}px;top:${at.t}px;width:${at.w}px;height:${at.h}px`;
  ghost.removeAttribute('data-sk'); ghost.removeAttribute('role'); lay.append(ghost);
  if (!root.classList.contains('fade')){ const top = at.t, rq = root.getBoundingClientRect(); let k = 0;
    const walk = (el, deep) => { for (const c of el.children){ const q = c.getBoundingClientRect(), t = q.top - rq.top - root.clientTop + root.scrollTop; if (!q.height || t + q.height <= top + 2) continue;
      if (t < top - 2 && deep < 3 && c.children.length) walk(c, deep + 1);
      else if (q.top < innerHeight) c.animate([{ opacity:0, transform:'translateY(6px)' }, { opacity:1, transform:'none' }], { duration:300, delay:Math.min(k++, 5)*25, easing:'cubic-bezier(.2,.8,.2,1)', fill:'backwards' }); } };
    walk(root, 0); }
  root.classList.add('skroot'); root.append(lay); const an = lay.animate([{ opacity:1 }, { opacity:0 }], { duration:260, easing:'ease-out', fill:'forwards' }); an.finished.catch(()=>{}).then(()=>{ lay.remove(); if (!root.querySelector('.skghost')) root.classList.remove('skroot'); });
}
if (!reduced){
  document.addEventListener('click', e=>{ const sw = e.target.closest?.('.sw'); if (sw) return switchTap(sw); const g = e.target.closest?.(PILLS), b = g && e.target.closest('button'); if (b && b.parentElement===g) pillTap(g, b); }, true);
  const seen = new WeakMap(), rootOf = n => n.closest?.('#view,.box'), sks = n => n.nodeType!==1 ? [] : n.matches('[data-sk]') ? [n] : [...n.querySelectorAll('[data-sk]')];
  new MutationObserver(L=>{
    const gone = []; for (const m of L){ for (const n of m.removedNodes) for (const k of sks(n)) if (seen.has(k) && !k.isConnected) gone.push(k); }
    for (const m of L) for (const n of m.addedNodes) for (const k of sks(n)){ const root = k.isConnected && rootOf(k); if (!root) continue;
      k.style.setProperty('--d', `-${Math.round(performance.now()%1200)}ms`); seen.set(k, { root, at:boxIn(k, root), key:viewKey(), t:performance.now() }); }
    for (const k of gone){ const s = seen.get(k); seen.delete(k); if (!s.at.w || s.root.querySelector('[data-sk]') || s.root.querySelector('.skghost') || (s.root.id==='view' && s.key!==viewKey())) continue; handoff(s.root, k, s.at); }
  }).observe(document.body, { childList:true, subtree:true });
}
function playPlaced(){
  if (reduced) return;
  const fx = document.createElement('div'); fx.className = 'fx';
  fx.innerHTML = '<div class="fxc"><svg viewBox="0 0 52 52" aria-hidden="true"><path d="M14 27l9 9 16-19"/></svg></div>';
  document.body.append(fx);
  setTimeout(()=>{
    const c = fx.firstChild, r = c.getBoundingClientRect(), tb = document.querySelector('nav.tabs [data-tab=bets] .ti').getBoundingClientRect();
    const dx = tb.left+tb.width/2-(r.left+r.width/2), dy = tb.top+tb.height/2-(r.top+r.height/2);
    c.animate([{ transform:'none', opacity:1 }, { transform:`translate(${dx}px,${dy}px) scale(.18)`, opacity:.3 }], { duration:420, easing:'cubic-bezier(.5,0,.75,.35)', fill:'forwards' })
      .onfinish = ()=>{ fx.remove(); const b=$('#openBadge'); b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump'); };
  }, 700);
}
function celebrate(profit, n){
  if (!S.booted || $('#loginDlg').classList.contains('open')) return setTimeout(()=>celebrate(profit, n), 600);
  toast(`${n>1 ? n+' bets won' : 'Bet won'}: +${money(profit)}`); sfx('win'); buzz(profit >= 3*Math.max(1, Number(S.player?.starting_balance || 100))/10 ? 'bigwin' : 'win');
  if (reduced) return;
  const fx = document.createElement('div'); fx.className = 'winfx'; document.body.append(fx); setTimeout(()=>fx.remove(), 1400);
  const b = $('#balance'); b.classList.add('win'); setTimeout(()=>b.classList.remove('win'), 1600);
}
