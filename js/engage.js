'use strict';
// ===================== engagement: new highs, slip ladder, badge tiers, team colours, friends, upsets, previews, weekly digest, daily call, season rank, year recap =====================
// Everything here comes from the player's own bets, ESPN's public team feeds, the line history and Kalshi's live prices. Nothing sets or invents a price.
const EN = { fw:null, fwAt:0, pre:{}, calls:null, callsAt:0, season:null, seasonAt:0, tape:{}, ids:{} };
const etDate = t => new Date(t).toLocaleDateString('en-CA', { timeZone:'America/New_York' });
const shortDate = t => new Date(t).toLocaleDateString(undefined, { month:'short', day:'numeric' });
const ordn = n => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th','st','nd','rd'][n % 10] || 'th');
const TRI = up => `<svg class="tri" width="12" height="12" viewBox="0 0 24 24" aria-hidden="true"><path style="fill:var(${up ? '--good' : '--danger'})" d="${up ? 'M12 5l8 14H4z' : 'M12 19L4 5h16z'}"/></svg>`;

// ---- 1A: new all-time bankroll high ----
// the settled bankroll after each settled bet, the same series as the Graphs tab
function bankSeries(){
  const t = x => new Date(x.settled_at || x.commence_time || x.created_at).getTime();
  const settled = (S.bets || []).filter(x=>['won','lost','void'].includes(x.status)).sort((a,b)=>t(a)-t(b)||a.id-b.id);
  let v = Number(S.player?.starting_balance ?? 100) || 100; const out = [{ v, t:null }];
  for (const b of settled){ v += Number(b.payout) - Number(b.stake); out.push({ v: Math.round(v*100)/100, t:t(b), b }); }
  return out;
}
// a new high: the best settled bankroll ever, first reached today (US Eastern), above the best from before today
function bankHigh(){
  const s = bankSeries(); if (s.length < 2) return null;
  const today = etDate(Date.now()); let k = 0, j = 0;
  s.forEach((p, i)=>{ if (p.v > s[k].v + 0.004) k = i; if (i && etDate(p.t)!==today && p.v > s[j].v + 0.004) j = i; });
  if (!k || etDate(s[k].t)!==today || s[k].v <= s[j].v + 0.004) return null;
  return { v:s[k].v, prev:s[j].v, prevAt:s[j].t, up: Math.round((s[k].v - s[j].v)*100)/100 };
}
function hiSync(){
  const el = $('#balance'); if (!el || !S.player) return;
  const h = S.bets?.length ? bankHigh() : null;
  el.classList.toggle('hi', !!h); $('#hiTag')?.classList.toggle('show', !!h);
  if (h && pid){ const k = 'betsim_high_'+pid, was = Number(store.get(k) || 0);
    if (h.v > was + 0.004){ store.set(k, String(h.v)); if (was){ toast(`New all-time high: ${money(h.v)}`); sfx('win'); buzz('bigwin'); } } }
}
const PEAK = '<svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true" style="flex:none"><path d="M2 20l7-11 4 6 2.5-3.5L22 20z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M9 9V3l4.5 1.6L9 6.4" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';
function hiCard(){
  const h = bankHigh(); if (!h) return '';
  const was = h.prevAt ? `Your best was ${money(h.prev)}, on ${shortDate(h.prevAt)}` : `Your best was your starting ${money(h.prev)}`;
  return `<button class="card ecard hicard" data-ehi="1"><span class="ehic">${PEAK}</span><span class="et"><b>New all-time high: ${money(h.v)}</b><small>${esc(was)}</small></span><b class="cond eup">+${money(h.up)}</b></button>`;
}

// ---- 2B: the slip as a ladder: what the parlay wins after each pick ----
// Only for picks from different games, where the parlay's price is the picks' prices multiplied (same-game groups use the
// BetSim model's quote, which has no per-pick steps). The top rung is an example: what one more pick at −110 would make it.
function slipLadder(){
  const el = $('#slipLadder'); if (!el) return;
  const n = S.slip.length, v = Number($('#stake').value) || 0;
  if (n < 2 || S.slipMode!=='parlay' || sgGroups().length || S.slip.some(o=>o.gone || conflictsOf(o).length) || v <= 0){ el.innerHTML = ''; return; }
  let a = 1; const steps = S.slip.map((o, i)=>{ a *= Number(o.price); return { o, i, win: v*a - v }; });
  const next = v*a*(1 + 100/110) - v;
  const r = (cls, num, t, sub, amt) => `<div class="lrung ${cls}"><i>${num}</i><span><b class="cond">${t}</b><small>${sub}</small></span><b class="cond">${amt}</b></div>`;
  const shown = steps.slice(-4).reverse();
  el.innerHTML = `<div class="ladder" role="list" aria-label="What this parlay wins after each pick">`
    + (n < 15 ? r('next', n + 1, `ADD A ${ordn(n + 1).toUpperCase()} PICK`, 'One more pick at −110 would make it', money(next)) : '')
    + shown.map(s=>r(s.i===n-1 ? 'here' : 'done', s.i + 1, esc(fullSel(s.o).toUpperCase()) + ' ' + fmtOdds(s.o.price), s.i===n-1 ? `Your ${ordn(n)} pick · to win` : `${ordn(s.i + 1)} pick`, money(s.win))).join('')
    + (n > 4 ? `<small class="lmore">+ ${n - 4} earlier pick${n - 4===1 ? '' : 's'}</small>` : '') + '</div>';
}

// ---- 3C: achievement tiers (bronze, silver, gold) ----
const TIER = { win:[1,25,100], parlay:[1,10,50], parlay3:[1,3,10], long:[1,3,10], dog:[5,15,40], props:[10,25,50], live:[1,10,50], fut:[1,5,20], cash:[1,5,20], sports:[4,5,6], reg:[25,100,250], hair:[1,3,10], sharp:[10,25,50] };
const TUNIT = { win:'wins', parlay:'parlays', parlay3:'parlays won', long:'long shots won', dog:'underdog wins', props:'props won', live:'live bets', fut:'futures bets', cash:'cash-outs', sports:'sports', reg:'bets', hair:'half-point wins', sharp:'bets' };
const TNAME = ['', 'BRONZE', 'SILVER', 'GOLD'];
const TONE = { wins:'win', parlays:'parlay', 'parlays won':'parlay won', 'long shots won':'long shot won', 'underdog wins':'underdog win', 'props won':'prop won', 'live bets':'live bet', 'futures bets':'futures bet', 'cash-outs':'cash-out', sports:'sport', bets:'bet', 'half-point wins':'half-point win' };
function achDlg(k){
  const have = achEarned(), a = achList(have).find(x=>x.k===k); if (!a) return;
  const got = a.got || have[a.k] != null, tier = a.tiers ? a.tier : got ? 1 : 0, u = TUNIT[k] || '';
  const col = (i, req) => { const st = tier >= i ? 'earned' : tier===i-1 ? 'prog' : 'locked', at = i===1 ? have[a.k] : have[a.k+'@'+i];
    return `<div class="tcol ${st}"><span class="medal t${i}">${esc(a.g)}</span><b class="cond">${TNAME[i]}</b><small>${req.toLocaleString()} ${esc(req===1 ? TONE[u] || u : u)}</small>
      <small class="tst">${st==='earned' ? (at ? 'Earned ' + shortDate(at) : 'Earned') : st==='prog' ? `<b>${Math.min(a.raw, req).toLocaleString()} of ${req.toLocaleString()}</b>` : 'Locked'}</small></div>`; };
  const nxt = a.tiers && tier < 3 ? a.tiers[tier] : null, lo = a.tiers && tier ? a.tiers[tier-1] : 0;
  const prog = nxt ? `<div class="tnext"><b class="cond">${(nxt - a.raw).toLocaleString()} MORE ${esc(u.toUpperCase())} TO ${TNAME[tier + 1]}</b><div class="achp big t${tier + 1}"><i style="width:${Math.max(3, Math.round((a.raw - lo)/(nxt - lo)*100))}%"></i></div><div class="tnr"><small>${a.raw.toLocaleString()} ${esc(u)}</small><small>${nxt.toLocaleString()}</small></div></div>`
    : a.tiers ? `<div class="tnext"><b class="cond">ALL THREE TIERS EARNED</b></div>` : '';
  openDlg(`<div class="achdlg"><h2 class="cond">${esc(a.t.toUpperCase())}</h2><p class="muted small" style="margin:2px 0 14px">${esc(a.d)}</p>
    ${a.tiers ? `<div class="tcols">${a.tiers.map((req, i)=>col(i + 1, req)).join('<span class="tarr" aria-hidden="true">›</span>')}</div>${prog}`
      : `<div class="tcols one">${col(1, a.of)}</div><p class="muted small" style="text-align:center;margin:8px 0 0">This one has a single tier.</p>`}
    <button class="btn" id="dlgClose" style="margin-top:14px">Done</button></div>`);
}

// ---- 4C: your team's colours, lightly: a stripe under the header and a band on your team's games ----
const favMain = () => FAV.teams[0]?.t || null;
const favIn = m => isFav(m.home) ? m.home : isFav(m.away) ? m.away : null;
function stripeSync(){
  const el = $('#tstripe'); if (!el) return; const t = favMain();
  if (!t){ el.style.display = 'none'; return; }
  const a = teamColor(t), i = tinfo(t), b = i && hexOk(i.c2) && ('#' + i.c2).toLowerCase()!==a.toLowerCase() ? '#' + i.c2 : null;
  el.style.display = ''; el.style.background = b ? `linear-gradient(90deg, ${a} 0 75%, ${b} 75% 100%)` : a; el.title = `Your team: ${t}`;
}
function favBand(m, t){
  const c = teamColor(t);
  return `<div class="fband" style="background:${c};color:${inkOn(c)}">${STAR(true)}<b class="cond">YOUR TEAM · ${esc(nick(t).toUpperCase())}</b><small>${esc(dayKey(m.commence_time))} · ${esc(timeStr(m.commence_time))}</small></div>`;
}

// ---- 5A: one line on Top games: where you stand among friends this week ----
function fwLoad(){
  if (pid && (!EN.fw || Date.now() - EN.fwAt > 300e3) && !EN.fwBusy){ EN.fwBusy = true;
    sb.rpc('get_leaderboard', { p_player: pid, p_period: 'week', p_league: null, p_friends: true }).then(({ data, error })=>{ EN.fwBusy = false; if (!error){ EN.fw = data || []; EN.fwAt = Date.now(); if (S.tab==='games' && S.top && !S.game) softRender(viewKey()); } }, ()=>{ EN.fwBusy = false; }); }
}
function friendsLine(){
  if (!pid) return ''; fwLoad();
  const R = EN.fw || [], i = R.findIndex(r=>r.me); if (R.length < 2 || i < 0) return '';
  const me = R[i], pf = r => Number(r.profit), pc = r => Number(r.profit)/(Number(r.start) || 100)*100;
  const gap = o => Number(o.start)===Number(me.start) ? money(Math.abs(pf(o) - pf(me))) : `${Math.abs(pc(o) - pc(me)).toFixed(1)} pts`;
  const avs = [...R.slice(0, 3).filter(r=>!r.me), me].slice(0, 3).map(r=>`<i class="fav0">${esc(String(r.name || '?').slice(0, 1).toUpperCase())}</i>`).join('');
  let main, sub;
  if (R.every(r=>!Number(r.n))) { main = `You and ${R.length - 1} friend${R.length===2 ? '' : 's'} have no settled bets yet this week`; sub = 'The week resets on Tuesday'; }
  else if (i===0){ main = `You lead your <b>${R.length - 1} friend${R.length===2 ? '' : 's'}</b> this week`; sub = `${gap(R[1])} ahead of ${esc(R[1].name)}`; }
  else { main = `You’re <b>${ordn(i + 1)} of ${R.length}</b> friends this week`; sub = `${gap(R[i - 1])} behind ${esc(R[i - 1].name)}`; }
  return `<button class="card ecard frline" data-efr="1"><span class="favs">${avs}</span><span class="et"><span>${main}</span><b class="ewarn">${sub}</b></span><span class="chev" aria-hidden="true">›</span></button>`;
}

// ---- 6A: upset watch: an underdog (under 40% before the game, from the last moneyline before the start) ahead late ----
const LATE = { nba:4, ncaab:2, nfl:4, ncaaf:4, nhl:3 };
async function preLoad(ids){
  try {
    const { data } = await sb.from('line_history').select('match_id,label,price,at').in('match_id', ids).eq('market_key', 'h2h').order('at').order('id');
    for (const id of ids) EN.pre[id] = {};
    for (const r of data || []){ const m = S.matches.find(x=>x.id===r.match_id); if (m && new Date(r.at) <= new Date(m.commence_time)) EN.pre[r.match_id][r.label] = Number(r.price); }
  } catch {}
  EN.preBusy = false; if (S.tab==='games' && S.top && !S.game) softRender(viewKey());
}
function upsets(live){
  const need = live.map(x=>x.m.id).filter(id=>!(id in EN.pre));
  if (need.length && !EN.preBusy){ EN.preBusy = true; preLoad(need); }
  return live.map(({ m, g })=>{
    const p = EN.pre[m.id], ph = p?.[m.home], pa = p?.[m.away]; if (!ph || !pa || !Number.isFinite(g.as) || !Number.isFinite(g.hs)) return null;
    const dogHome = ph > pa, chance = (1/(dogHome ? ph : pa))/((1/ph) + (1/pa));
    const ds = dogHome ? g.hs : g.as, fs = dogHome ? g.as : g.hs;
    if (chance >= .4 || ds <= fs || !(Number(g.per) >= (LATE[sportId(m)] || 99))) return null;
    const dog = dogHome ? m.home : m.away, fav = dogHome ? m.away : m.home, now = (S.liveL?.[m.id] || []).find(o=>o.grp==='Game|Winner' && o.label===dog);
    return { m, g, dog, fav, ds, fs, was: dogHome ? ph : pa, now: now ? Number(now.price) : null, chance };
  }).filter(Boolean).sort((a, b)=>a.chance - b.chance);
}
function upStrip(U){
  const chip = u => `<button class="upchip" data-game="${u.m.id}" aria-label="${esc(u.dog)} ${u.ds}, ${esc(u.fav)} ${u.fs}, ${esc(u.g.detail || 'live')}">
    <small class="live">● ${esc(SPORTS[sportId(u.m)].label)} · ${esc(u.g.detail || 'Live')}</small>
    <span class="upr">${badge(u.dog)}<b class="cond">${esc(tAbbr(u.dog))}</b><b class="cond sc">${u.ds}</b></span>
    <span class="upr muted">${badge(u.fav)}<span class="cond">${esc(tAbbr(u.fav))}</span><span class="cond sc">${u.fs}</span></span>
    <small>Was <b>${fmtOdds(u.was)}</b>${u.now ? ` · now <b class="ewarn">${fmtOdds(u.now)}</b>` : ''}</small></button>`;
  return `<div class="tgl uph"><span class="ewarn">UPSET WATCH · LIVE</span><span class="muted">Underdogs ahead late</span></div><div class="upstrip" data-keepx="1">${U.map(chip).join('')}</div>`;
}

// ---- 7A: matchup preview: a tale of the tape from ESPN's team schedules (this season's games before this one) ----
// ESPN's team id: from the team list the app already has (college), else from ESPN's list of the league's teams (pro leagues)
async function teamIdOf(t, sp){
  const i = tinfo(t)?.i; if (i) return i;
  EN.ids ??= {};
  if (!EN.ids[sp]){ EN.ids[sp] = {}; try { const d = await espn(`${SPORTS[sp].espn}/teams?limit=1000`);
    for (const x of d.sports?.[0]?.leagues?.[0]?.teams || []) for (const n of [x.team.displayName, `${x.team.location} ${x.team.name}`]) EN.ids[sp][n] = String(x.team.id); } catch { delete EN.ids[sp]; } }
  return EN.ids[sp]?.[t] || null;
}
function tapeOf(d, id, m){
  const t0 = new Date(m.commence_time).getTime(), G = [];
  for (const e of d.events || []){
    const c = e.competitions?.[0]; if (!c?.status?.type?.completed) continue;
    const me = c.competitors.find(x=>String(x.team?.id)===String(id)), op = c.competitors.find(x=>String(x.team?.id)!==String(id)); if (!me || !op) continue;
    const ms = Number(me.score?.value ?? me.score), os = Number(op.score?.value ?? op.score), at = new Date(e.date).getTime();
    if (!Number.isFinite(ms) || !Number.isFinite(os) || at >= t0) continue;
    G.push({ at, ms, os, w: ms > os, home: me.homeAway==='home', opp: op.team?.abbreviation || '', oppId: String(op.team?.id || '') });
  }
  G.sort((a, b)=>a.at - b.at);
  const n = G.length, w = G.filter(g=>g.w).length, l5 = G.slice(-5), H = G.filter(g=>g.home), A = G.filter(g=>!g.home), wn = L => L.filter(g=>g.w).length;
  return { n, w, l: n - w, l5, l5w: wn(l5), ppg: n ? G.reduce((s, g)=>s + g.ms, 0)/n : null, opg: n ? G.reduce((s, g)=>s + g.os, 0)/n : null,
    hw: wn(H), hl: H.length - wn(H), rw: wn(A), rl: A.length - wn(A), rest: n ? Math.max(0, Math.round((t0 - G.at(-1).at)/864e5) - 1) : null, G };
}
async function tapeLoad(m){
  if (EN.tape[m.id]) return; EN.tape[m.id] = { st:'load' };
  const sp = sportId(m);
  try {
    const ids = await Promise.all([teamIdOf(m.away, sp), teamIdOf(m.home, sp)]); if (!ids[0] || !ids[1]) throw 0;
    const [a, h] = await Promise.all(ids.map(id=>espn(`${SPORTS[sp].espn}/teams/${id}/schedule`)));
    const A = tapeOf(a, ids[0], m), Hh = tapeOf(h, ids[1], m); if (!A.n || !Hh.n) throw 0;
    EN.tape[m.id] = { st:'ok', a:A, h:Hh, ids };
  } catch { EN.tape[m.id] = { st:'none' }; setTimeout(()=>{ if (EN.tape[m.id]?.st==='none') delete EN.tape[m.id]; }, 120e3); }
  if (S.game?.id===m.id && S.cat==='Preview') softRender(viewKey());
}
const prevOk = m => !!m && !started(m) && m.source!=='futures' && !!SPORTS[sportId(m)]?.espn && sportId(m)!=='mlb';
function previewTab(m){
  const T = EN.tape[m.id]; if (!T) tapeLoad(m);
  if (!T || T.st==='load') return bones('chart', 'Loading both teams’ seasons…');
  if (T.st!=='ok') return '<div class="empty"><b>No preview for this game</b>ESPN hasn’t posted either team’s results yet this season.</div>';
  const a = T.a, h = T.h, f1 = v => v==null ? '—' : v.toFixed(1), pct = (w, l) => w + l ? w/(w + l) : 0, unit = sportId(m)==='nhl' ? 'GOALS' : 'POINTS';
  const rows = [
    ['RECORD', `${a.w}–${a.l}`, `${h.w}–${h.l}`, Math.sign(pct(a.w, a.l) - pct(h.w, h.l)), ''],
    ['LAST FIVE', `${a.l5w}–${a.l5.length - a.l5w}`, `${h.l5w}–${h.l5.length - h.l5w}`, Math.sign(a.l5w/(a.l5.length || 1) - h.l5w/(h.l5.length || 1)), ''],
    [`${unit} A GAME`, f1(a.ppg), f1(h.ppg), Math.sign(Math.round(a.ppg*10) - Math.round(h.ppg*10)), ''],
    [`${unit} ALLOWED`, f1(a.opg), f1(h.opg), Math.sign(Math.round(h.opg*10) - Math.round(a.opg*10)), 'lower is better'],
    ['ON THE ROAD · AT HOME', `${a.rw}–${a.rl}`, `${h.hw}–${h.hl}`, Math.sign(pct(a.rw, a.rl) - pct(h.hw, h.hl)), `${nick(m.away)} away, ${nick(m.home)} at home`],
    ['REST', a.rest==null ? '—' : a.rest===0 ? 'None' : `${a.rest} day${a.rest===1 ? '' : 's'}`, h.rest==null ? '—' : h.rest===0 ? 'None' : `${h.rest} day${h.rest===1 ? '' : 's'}`, a.rest==null || h.rest==null ? 0 : Math.sign(Math.min(a.rest, 4) - Math.min(h.rest, 4)), 'days off before this game']];
  const better = { a: rows.filter(r=>r[3] > 0).length, h: rows.filter(r=>r[3] < 0).length };
  const cell = (v, on, right) => `<b class="cond tcell ${on ? 'on' : ''} ${right ? 'r' : ''}">${esc(v)}</b>`;
  const tape = rows.map(([k, va, vh, s, sub])=>`<div class="tape">${cell(va, s > 0)}<span>${k}${sub ? `<small>${esc(sub)}</small>` : ''}</span>${cell(vh, s < 0, true)}</div>`).join('');
  const sum = better.a===better.h ? `Even: each team has the better number in ${better.a} of ${rows.length}` : `${esc(nick(better.a > better.h ? m.away : m.home))} have the better number in ${Math.max(better.a, better.h)} of ${rows.length}`;
  const meet = a.G.filter(g=>g.oppId===String(T.ids[1])).map(g=>`${g.w ? nick(m.away) : nick(m.home)} won ${Math.max(g.ms, g.os)}–${Math.min(g.ms, g.os)} on ${shortDate(g.at)}`);
  const L = S.lines[m.id] || [], f = (k, l) => L.find(o=>o.market_key===k && o.label===l), sa = f('spreads', m.away), sh = f('spreads', m.home), ov = f('totals', 'Over');
  return `<div class="card tapecard"><div class="lmh"><span>Tale of the tape</span><span class="muted small">Shaded = the better number</span></div>
      <div class="tape th"><b class="cond">${esc(nick(m.away).toUpperCase())}</b><span></span><b class="cond r">${esc(nick(m.home).toUpperCase())}</b></div>${tape}
      <p class="tsum">${sum}</p></div>
    <div class="card tapemeta"><div class="tmr"><span>THIS SEASON</span><b>${meet.length ? esc(meet.join(' · ')) : 'First meeting this season'}</b></div>
      <div class="tmr"><span>FORM</span><b>${esc(tAbbr(m.away))} ${a.l5.map(g=>g.w ? 'W' : 'L').join('')} · ${esc(tAbbr(m.home))} ${h.l5.map(g=>g.w ? 'W' : 'L').join('')} <small class="muted">(oldest first)</small></b></div></div>
    ${sa && sh ? `<div class="gdb">${homeBtn(sa, `${tAbbr(m.away)} ${signed(Number(sa.point))}`, fullSel(sa))}${homeBtn(sh, `${tAbbr(m.home)} ${signed(Number(sh.point))}`, fullSel(sh))}${ov ? homeBtn(ov, `O ${num(ov.point)}`, fullSel(ov)) : ''}</div>` : ''}
    <p class="disclaimer">Team results from ESPN, this season’s regular-season games before this one. The prices are the real lines; tap Popular or Game Lines for every market.</p>`;
}

// ---- 8B: your week in three numbers (the same numbers as Tuesday's digest notification; the week runs Tuesday to Monday, like the leaderboard) ----
function weekRange(){
  const d = new Date(etDate(Date.now()) + 'T12:00:00Z'), dow = (d.getUTCDay() + 5) % 7, a = new Date(d.getTime() - (dow + 7)*864e5), z = new Date(a.getTime() + 6*864e5);
  return { from: a.toISOString().slice(0, 10), to: z.toISOString().slice(0, 10), label: `${shortDate(a.getTime() + 6*3600e3)} – ${shortDate(z.getTime() + 6*3600e3)}` };
}
const btype = x => x.legs ? 'Parlays' : x.sel_player ? 'Player props' : x.market_key==='spreads' ? 'Spreads' : x.market_key==='totals' ? 'Totals' : x.market_key==='h2h' ? 'Moneylines' : isLive(x) ? 'Live bets' : isFut(x) ? 'Futures' : 'Other bets';
const weekBets = r => (S.bets || []).filter(x=>(x.status==='won' || x.status==='lost') && x.settled_at && etDate(x.settled_at) >= r.from && etDate(x.settled_at) <= r.to);
function weekNums(){
  const r = weekRange(), B = weekBets(r);
  if (B.length < 3) return { r, few: B.length };
  const q = wlt(B), pl = B.reduce((s, x)=>s + Number(x.payout) - Number(x.stake), 0), seq = [...B].sort((a, b)=>new Date(a.settled_at) - new Date(b.settled_at)).map(x=>x.cashed ? 'T' : x.status==='won' ? 'W' : 'L');
  const types = new Map(); for (const x of B){ const k = btype(x), v = types.get(k) || { k, w:0, l:0, t:0, p:0 }; tally(v, x); v.p += Number(x.payout) - Number(x.stake); types.set(k, v); }
  const best = [...types.values()].filter(v=>v.w + v.l + v.t >= 2 && v.p > 0).sort((a, b)=>b.p - a.p)[0] || null;
  const cl = B.map(clv).filter(Boolean), beat = cl.filter(c=>c.r > 0).length;
  return { r, n:B.length, ...q, pl, seq, best, cn:cl.length, cb:beat };
}
function weekCard(){
  const dow = new Date(etDate(Date.now()) + 'T12:00:00Z').getUTCDay(); if (dow!==2 && dow!==3) return '';
  const k = weekNums(); if (k.few!=null) return '';
  return `<button class="card ecard wkline" data-eweek="1"><span class="et"><small class="gcap">YOUR WEEK · ${esc(k.r.label.toUpperCase())}</small><span><b>${recT(k)}</b> · <b class="${k.pl >= 0 ? 'eup' : 'edn'}">${signedMoney(Math.round(k.pl*100)/100)}</b>${k.best ? ` · best on ${esc(k.best.k.toLowerCase())}` : ''}</span></span><span class="chev" aria-hidden="true">›</span></button>`;
}
function renderWeek(){
  const back = `<button class="back" data-ppage="">‹ Profile</button>`, k = weekNums();
  if (k.few!=null) return back + `<div class="empty"><b>Not enough bets last week</b>Your week appears once 3 or more bets settle between ${esc(k.r.label)}.</div>`;
  const wl = k.seq.slice(-12).map(s=>`<i class="wl ${s==='W' ? 'w' : s==='T' ? 't' : 'l'}">${s}</i>`).join('');
  const nc = (big, cls, t, sub, viz) => `<div class="card wkn"><b class="cond ${cls}">${big}</b><span><b>${t}</b><small>${sub}</small>${viz}</span></div>`;
  return back + `<div class="wkhead"><small class="gcap">${esc(k.r.label.toUpperCase())}</small><h2 class="cond">YOUR WEEK</h2></div>`
    + nc(recT(k), '', 'Settled bets', `${signedMoney(Math.round(k.pl*100)/100)} for the week`, `<div class="wls">${wl}</div>`)
    + (k.best ? nc(signedMoney(Math.round(k.best.p*100)/100), 'eup', `${esc(k.best.k)} were your best`, `${recT(k.best)} on ${esc(k.best.k.toLowerCase())}`, `<span class="popbar"><i style="width:${winPct(k.best)}%"></i></span>`)
      : nc('—', '', 'No bet type in profit', 'Nothing made money with 2 or more bets', ''))
    + (k.cn ? nc(`${Math.round(k.cb/k.cn*100)}%`, '', 'Beat the closing price', `${k.cb} of your ${k.cn} winner, spread and total bets`, `<span class="popbar"><i style="width:${Math.round(k.cb/k.cn*100)}%"></i></span>`) : '')
    + `<div class="list"><button class="srow" data-ppage="notify"><span>Weekly digest notification</span><small>${S.push.live?.digest===false ? 'Off' : 'Tuesdays 9 AM ET'}</small><i aria-hidden="true">›</i></button></div>
    <p class="disclaimer">Tuesday to Monday, US Eastern, the same week as the leaderboard. Worked out from your own settled bets.</p>`;
}

// ---- 9A: a free daily call on the Game of the day: pick the winner, no stake, locks at the start; builds a streak ----
async function callsLoad(){
  if (!pid || EN.callsBusy) return; EN.callsBusy = true;
  try { const { data, error } = await sb.rpc('get_calls', { p_player: pid }); if (!error){ EN.calls = data || {}; EN.callsAt = Date.now(); } } catch {}
  EN.callsBusy = false; if (S.tab==='games' && S.top && !S.game) softRender(viewKey());
}
function callBox(m){
  if (!pid) return '';
  if ((!EN.calls || Date.now() - EN.callsAt > 600e3) && !EN.callsBusy) setTimeout(callsLoad, 0);
  const c = EN.calls || {}, mine = c.today, s = Number(c.streak) || 0, lock = timeStr(m.commence_time);
  const b = (side, t) => `<button class="cbtn ${mine===side ? 'on' : ''}" data-call="${side}" aria-pressed="${mine===side}">${badge(t)}<b class="cond">${esc(nick(t).toUpperCase())}</b></button>`;
  const dots = Array.from({ length: Math.min(Math.max(s + 1, 5), 10) }, (_, i)=>i < s ? '<i class="cd ok" aria-hidden="true">✓</i>' : '<i class="cd" aria-hidden="true"></i>').join('');
  const team = mine==='home' ? m.home : mine==='away' ? m.away : null;
  const msg = team ? `<b>Locked in: ${esc(nick(team))}.</b> Change it until ${esc(lock)}.` : s ? `<b>${s} right in a row.</b> Make it ${s + 1} tonight.` : c.last && !c.last.won ? 'Last call missed. Start a new streak tonight.' : '<b>Call the winner.</b> Get it right to start a streak.';
  return `<div class="gdcall"><div class="gdt"><span>YOUR CALL · FREE</span><small>No stake · locks at ${esc(lock)}</small></div><div class="gdcb">${b('away', m.away)}${b('home', m.home)}</div>
    <div class="gdst"><span class="cds" aria-label="${s} right in a row">${dots}</span><span>${msg}</span></div>${c.w || c.l ? `<small class="cis">Your calls: ${c.w}–${c.l} · best streak ${c.best}</small>` : ''}</div>`;
}

// ---- 10A: a line on each bet: your price against the closing price ----
function closeSum(){
  const rows = (S.bets || []).filter(x=>(x.status==='won' || x.status==='lost') && clv(x) && clv(x).r!==0).sort((a, b)=>new Date(b.settled_at || b.created_at) - new Date(a.settled_at || a.created_at)).slice(0, 4).reverse();
  if (rows.length < 2) return '';
  const up = rows.filter(x=>clv(x).r > 0).length;
  return `<div class="clsum"><span class="tris">${rows.map(x=>TRI(clv(x).r > 0)).join('')}</span><span><b>${up} of your last ${rows.length}</b> bets got a better price than the close</span></div>`;
}

// ---- 11A: the monthly rank: this month's profit as a percent of your starting bankroll, the same number as the month leaderboard ----
// a return under +10% is unranked
const SEASON_T = [['BRONZE', 10, 'tz-b'], ['SILVER', 25, 'tz-s'], ['GOLD', 75, 'tz-g'], ['PLATINUM', 100, 'tz-p'], ['DIAMOND', 200, 'tz-d']];
const seasonRet = (x, d) => Number(x.profit)/(Number(d.start) || Number(S.player?.starting_balance) || 100)*100;
const toTier = (pct, ret, d) => money(Math.max(0.01, (pct - ret)/100*(Number(d.start) || Number(S.player?.starting_balance) || 100))).replace('.00', '');
const tierOf = r => { let i = -1; SEASON_T.forEach((t, k)=>{ if (r >= t[1]) i = k; }); return i; };
async function seasonLoad(){
  if (!pid || EN.seasonBusy) return; EN.seasonBusy = true;
  try { const { data, error } = await sb.rpc('get_season', { p_player: pid }); if (!error){ EN.season = data; EN.seasonAt = Date.now(); } } catch {}
  EN.seasonBusy = false; if ((S.tab==='profile' && !S.ppage) || (S.tab==='games' && S.top && !S.game)) softRender(viewKey());
}
const SHIELD = (cls, letter, s = 64) => `<svg class="shield ${cls}" width="${s}" height="${s}" viewBox="0 0 72 72" aria-hidden="true"><path d="M36 5l25 9v19c0 15-10 26-25 33C21 59 11 48 11 33V14z"/><text x="36" y="45" text-anchor="middle">${letter}</text></svg>`;
function seasonCard(){
  if ((!EN.season || Date.now() - EN.seasonAt > 300e3) && !EN.seasonBusy) setTimeout(seasonLoad, 0);
  const d = EN.season; if (!d?.seasons) return '';
  const cur = d.seasons.find(x=>x.k===0) || { n:0, staked:0, profit:0 }, n = Number(cur.n), min = Number(d.min) || 10, ret = seasonRet(cur, d);
  const head = `<div class="lmh"><span class="eacc">${esc(String(d.month).toUpperCase())} RANK</span><span class="muted small">${d.days_left} day${d.days_left===1 ? '' : 's'} left</span></div>`;
  const ladder = `<div class="sladder">${SEASON_T.map((t, k)=>`<div><i class="${n >= min && k <= tierOf(ret) ? t[2] : ''}"></i><b class="cond ${n >= min && k===tierOf(ret) ? 'on' : ''}">${t[0]}</b><small>+${t[1]}%</small></div>`).join('')}</div>`;
  const past = d.seasons.filter(x=>x.k > 0 && Number(x.n) >= min).map(x=>{ const r = seasonRet(x, d), t = SEASON_T[tierOf(r)] || ['UNRANKED', 0, 'tz-u'];
    return `<div>${SHIELD(t[2], t[2]==='tz-u' ? '–' : t[0][0], 40)}<b class="cond">${esc(String(x.month).toUpperCase())}</b><small>${t[0][0] + t[0].slice(1).toLowerCase()} · ${r >= 0 ? '+' : '−'}${Math.abs(r).toFixed(1)}%</small></div>`; }).join('');
  let body;
  if (n < min) body = `<div class="srank">${SHIELD('tz-u', '?')}<div><b class="cond muted" style="font-size:36px">UNRANKED</b><small>Settle ${min - n} more bet${min - n===1 ? '' : 's'} this month to get a rank</small></div></div>
      <div class="achp big"><i style="width:${Math.round(n/min*100)}%"></i></div><div class="tnr"><small>${n} settled</small><small>${min}</small></div>`;
  else if (tierOf(ret) < 0) body = `<div class="srank">${SHIELD('tz-u', '–')}<div><b class="cond muted" style="font-size:36px">UNRANKED</b><small><b>${ret >= 0 ? '+' : '−'}${Math.abs(ret).toFixed(1)}% this month</b> · ${n} bets</small></div></div>
      <div class="tnr"><small>${ret >= 0 ? '+' : '−'}${Math.abs(ret).toFixed(1)}%</small><small>Bronze · +10%</small></div><div class="achp big tz-b"><i style="width:${Math.max(3, Math.round(Math.max(0, ret)/10*100))}%"></i></div>
      <p class="small" style="margin:6px 0 0"><b>Win ${toTier(10, ret, d)} more</b> <span class="muted">to reach Bronze</span></p>`;
  else { const i = tierOf(ret), t = SEASON_T[i], nx = SEASON_T[i + 1], lo = t[1], p = nx ? Math.max(3, Math.min(100, Math.round((ret - lo)/(nx[1] - lo)*100))) : 100;
    body = `<div class="srank">${SHIELD(t[2], t[0][0])}<div><b class="cond ${t[2]}" style="font-size:44px">${t[0]}</b><small><b>${ret >= 0 ? '+' : '−'}${Math.abs(ret).toFixed(1)}% this month</b> · ${n} bets</small></div></div>
      ${nx ? `<div class="tnr"><small>${t[0][0] + t[0].slice(1).toLowerCase()} · +${t[1]}%</small><small>${nx[0][0] + nx[0].slice(1).toLowerCase()} · +${nx[1]}%</small></div><div class="achp big ${t[2]}"><i style="width:${p}%"></i></div>
        <p class="small" style="margin:6px 0 0"><b>Win ${toTier(nx[1], ret, d)} more</b> <span class="muted">to reach ${nx[0][0] + nx[0].slice(1).toLowerCase()}</span></p>` : '<p class="small" style="margin:6px 0 0"><b>The top tier.</b> <span class="muted">Hold it to the end of the month.</span></p>'}`; }
  return `<div class="card season">${head}${body}${ladder}${past ? `<div class="gcap" style="margin-top:14px">PAST MONTHS</div><div class="spast">${past}</div>` : ''}
    <p class="muted small" style="margin:12px 0 0">Your rank is this month’s profit as a percent of the ${money(Number(d.start) || Number(S.player?.starting_balance) || 100).replace('.00','')} you started with: the same number as the month leaderboard. Settle ${min} bets and be up 10% to get your first rank. It resets on the 1st, and you keep the badge you finish with.</p></div>`;
}

// ---- 12C: your year on BetSim, as one card to share ----
function yrData(){
  const yr = etDate(Date.now()).slice(0, 4), inYr = x => etDate(x.settled_at || x.created_at).slice(0, 4)===yr;
  const B = (S.bets || []).filter(x=>(x.status==='won' || x.status==='lost') && inYr(x)).sort((a, b)=>new Date(a.settled_at || a.created_at) - new Date(b.settled_at || b.created_at));
  if (B.length < 10) return { yr, few: B.length };
  const q = wlt(B), pl = B.reduce((s, x)=>s + Number(x.payout) - Number(x.stake), 0);
  const tc = new Map(); for (const x of B) for (const l of x.legs || [x]) if (!l.sel_player && [l.home, l.away].includes(l.sel_label)) tc.set(l.sel_label, (tc.get(l.sel_label) || 0) + 1);
  const team = [...tc.entries()].sort((a, b)=>b[1] - a[1])[0] || null;
  const sp = new Map(); for (const x of B){ if (x.legs) continue; const k = sportId(x); if (!SPORTS[k]) continue; const v = sp.get(k) || { k, n:0, st:0, p:0 }; v.n++; v.st += Number(x.stake); v.p += Number(x.payout) - Number(x.stake); sp.set(k, v); }
  const bestSp = [...sp.values()].filter(v=>v.n >= 5).sort((a, b)=>b.p/b.st - a.p/a.st)[0] || null;
  let run = 0, best = { n:0 }, st = null; for (const x of B){ if (x.cashed) continue; if (x.status==='won'){ if (!run) st = x; run++; if (run > best.n) best = { n:run, a:st, b:x }; } else run = 0; }
  const big = B.filter(isW).sort((a, b)=>(Number(b.payout) - Number(b.stake)) - (Number(a.payout) - Number(a.stake)))[0];
  const s = bankSeries(); let peak = null, highs = 0, top = -Infinity;
  for (const p of s){ if (p.t && etDate(p.t).slice(0, 4)===yr){ if (p.v > top + 0.004){ highs++; } if (!peak || p.v > peak) peak = p.v; } top = Math.max(top, p.v); }
  const c = EN.calls || {};
  return { yr, n:B.length, ...q, pl, team, bestSp, streak: best, big, bigT: big ? (big.legs ? `${big.legs.length}-pick parlay` : betTitle(big).sel) : '', peak, highs, calls: { w:Number(c.yw) || 0, l:Number(c.yl) || 0, mw:Number(c.mw) || 0, ml:Number(c.ml) || 0 } };
}
function yrCells(d){
  const sl = d.streak.n ? `${shortDate(new Date(d.streak.a.settled_at || d.streak.a.created_at))} to ${shortDate(new Date(d.streak.b.settled_at || d.streak.b.created_at))}` : '';
  return [['MOST-BET TEAM', d.team ? nick(d.team[0]).toUpperCase() : '—', d.team ? `${d.team[1]} bet${d.team[1]===1 ? '' : 's'}` : 'Spreads and moneylines'],
    ['BEST SPORT', d.bestSp ? SPORTS[d.bestSp.k].label : '—', d.bestSp ? `${d.bestSp.p >= 0 ? '+' : '−'}${Math.abs(Math.round(d.bestSp.p/d.bestSp.st*100))}% return` : '5+ bets in one sport'],
    ['LONGEST STREAK', `${d.streak.n} WIN${d.streak.n===1 ? '' : 'S'}`, sl],
    ['BIGGEST WIN', d.big ? '+' + money(Number(d.big.payout) - Number(d.big.stake)) : '—', d.bigT],
    ['DAILY CALLS', d.calls.w + d.calls.l ? `${d.calls.w}–${d.calls.l}` : '—', d.calls.mw + d.calls.ml ? `The model went ${d.calls.mw}–${d.calls.ml}` : 'No calls yet this year'],
    ['PEAK BANKROLL', d.peak ? money(d.peak) : '—', d.highs ? `${d.highs} new high${d.highs===1 ? '' : 's'} this year` : '']];
}
function yrCard(){
  const dt = etDate(Date.now()); if (dt.slice(5, 7)!=='12' || Number(dt.slice(8)) < 15) return '';
  const d = yrData(); if (d.few!=null) return '';
  return `<button class="card ecard yrline" data-ppage-go="recap"><span class="et"><small class="gcap">YOUR ${d.yr} ON BETSIM</small><span><b class="${d.pl >= 0 ? 'eup' : 'edn'}">${signedMoney(Math.round(d.pl*100)/100)}</b> · ${recT(d)} · ${d.n} bets</span></span><span class="chev" aria-hidden="true">›</span></button>`;
}
function renderRecap(){
  const back = `<button class="back" data-ppage="">‹ Profile</button>`, d = yrData();
  if (!EN.calls && !EN.callsBusy) setTimeout(callsLoad, 0);
  if (d.few!=null) return back + `<div class="empty"><b>Your ${d.yr} recap isn’t ready</b>It appears once 10 or more of this year’s bets have settled. ${d.few} so far.</div>`;
  return back + `<div class="card yrcard"><div class="yrh"><i class="yrb" aria-hidden="true">B</i><b class="cond">BETSIM · ${d.yr}</b><span class="xpill">PLAY MONEY</span></div>
      <div class="yrtop"><b class="cond ${d.pl >= 0 ? 'eup' : 'edn'}">${signedMoney(Math.round(d.pl*100)/100)}</b><span><b class="cond">${recT(d)}</b><small>${d.n} bets</small></span></div>
      <div class="yrgrid">${yrCells(d).map(([k, v, s])=>`<div><small>${k}</small><b class="cond">${esc(v)}</b><span>${esc(s)}</span></div>`).join('')}</div></div>
    <div class="yrbtns"><button class="btn ghost" data-yr="save">Save image</button><button class="btn" data-yr="share">Share</button></div>
    <p class="disclaimer">Your settled bets in ${d.yr}, US Eastern dates. Play money: nothing here was real money.</p>`;
}
// the share image: the same card, drawn at 1080 × 1350
async function yrImage(){
  const d = yrData(); if (d.few!=null) return null;
  try { await document.fonts.load('800 60px "Barlow Condensed"'); await document.fonts.load('600 30px Inter'); } catch {}
  const W = 1080, H = 1350, c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
  const BG = '#101114', CARD = '#1A1C21', C2 = '#262A31', TX = '#F3F1EC', MU = '#9BA1AE', GOOD = '#4ADE80', BAD = '#F87171', ACC = '#39F27F', COND = '"Barlow Condensed", "Arial Narrow", sans-serif', INT = 'Inter, system-ui, sans-serif';
  const rr = (X, Y, w, h, r, fill, stroke) => { x.beginPath(); x.roundRect(X, Y, w, h, r); if (fill){ x.fillStyle = fill; x.fill(); } if (stroke){ x.lineWidth = 3; x.strokeStyle = stroke; x.stroke(); } };
  const tx = (s, X, Y, font, col, al = 'left') => { x.font = font; x.fillStyle = col; x.textAlign = al; x.fillText(s, X, Y); };
  x.fillStyle = BG; x.fillRect(0, 0, W, H); rr(48, 48, W - 96, H - 96, 48, CARD, ACC);
  rr(96, 96, 72, 72, 18, ACC); tx('B', 132, 152, `800 52px ${COND}`, BG, 'center'); tx(`BETSIM · ${d.yr}`, 192, 148, `800 46px ${COND}`, TX);
  x.font = `700 24px ${INT}`; const pw = x.measureText('PLAY MONEY').width + 40; rr(W - 96 - pw, 106, pw, 52, 12, null, MU); tx('PLAY MONEY', W - 96 - pw/2, 141, `700 24px ${INT}`, MU, 'center');
  tx(signedMoney(Math.round(d.pl*100)/100), 96, 330, `800 150px ${COND}`, d.pl >= 0 ? GOOD : BAD); tx(recT(d), W - 96, 280, `800 64px ${COND}`, TX, 'right'); tx(`${d.n} bets`, W - 96, 320, `500 30px ${INT}`, MU, 'right');
  yrCells(d).forEach(([k, v, s], i)=>{ const X = 96 + (i % 2)*(W - 192 + 24)/2, Y = 390 + Math.floor(i/2)*270, w = (W - 192 - 24)/2;
    rr(X, Y, w, 246, 28, C2); tx(k, X + 32, Y + 58, `700 24px ${INT}`, MU); tx(v.length > 14 ? v.slice(0, 13) + '…' : v, X + 32, Y + 140, `800 66px ${COND}`, TX);
    x.font = `500 26px ${INT}`; let t = s; while (t && x.measureText(t).width > w - 64) t = t.slice(0, -2); tx(t !== s ? t + '…' : s, X + 32, Y + 196, `500 26px ${INT}`, MU); });
  tx('Play-money sports betting with real odds · BetSim', W/2, H - 92, `500 26px ${INT}`, MU, 'center');
  return await new Promise(res=>c.toBlob(res, 'image/png'));
}
async function yrShare(mode){
  const b = await yrImage(); if (!b) return;
  const f = new File([b], `betsim-${etDate(Date.now()).slice(0, 4)}.png`, { type:'image/png' });
  if (mode==='share' && navigator.canShare?.({ files:[f] })){ try { await navigator.share({ files:[f], title:'My year on BetSim' }); return; } catch (e){ if (e?.name==='AbortError') return; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; document.body.append(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(a.href), 5000);
  if (mode==='share') toast('Sharing isn’t available here, so the image was saved instead');
}

// ---- profile: the season rank, then your week and your year ----
function engProfile(row){
  const wk = weekNums(), yr = yrData();
  return seasonCard() + `<div class="list">${row('week', 'Your week', wk.few!=null ? 'Not enough bets' : `${recT(wk)} · ${signedMoney(Math.round(wk.pl*100)/100)}`)}${row('recap', `Your ${yr.yr} recap`, yr.few!=null ? `${yr.few} of 10 bets` : recT(yr))}</div>`;
}

// ---- taps for everything above ----
async function eClick(t){
  const d = t.dataset;
  if (d.erank){ S.tab = 'profile'; S.ppage = null; S.game = null; fadeView(); render(); window.scrollTo(0, 0); return true; }
  if (d.gdfull){ X.gdFull = d.gdfull==='1'; softRender(viewKey()); if (!X.gdFull) document.querySelector('#view .gotd')?.scrollIntoView({ block:'nearest' }); return true; }
  if (d.gdcall){ X.gdCall = !X.gdCall; softRender(viewKey()); return true; }
  if (d.crowd){ const os = d.crowd.split(',').map(id=>S.byId.get(Number(id))).filter(Boolean); if (!os.length) return true;
    if (S.slip.some(isLive)) S.slip = [];
    for (const o of os) if (!S.slip.some(x=>x.id===o.id)){ const j = S.slip.findIndex(x=>legKey(x)===legKey(o)); if (j >= 0) S.slip[j] = o; else S.slip.push(o); }
    S.slipMode = 'parlay'; $('#slip').classList.add('open'); syncSlip(); sfx('add', S.slip.length); softRender(viewKey()); return true; }
  if (d.ehi){ S.tab = 'bets'; S.bview = 'graphs'; S.range = 'all'; S.scrub = null; S.ppage = null; fadeView(); render(); window.scrollTo(0, 0); return true; }
  if (d.efr){ S.tab = 'discover'; S.dview = 'leaders'; X.lbAll = true; X.lbScope = 'friends'; X.lbPeriod = 'week'; X.lbMetric = 'profit'; X.lb = null; fadeView(); render(); window.scrollTo(0, 0); await xLoadLb(); render(); return true; }
  if (d.eweek || d.ppageGo){ S.tab = 'profile'; S.ppage = d.eweek ? 'week' : d.ppageGo; S.game = null; fadeView(); render(); window.scrollTo(0, 0); return true; }
  if (d.achd){ achDlg(d.achd); return true; }
  if (d.yr){ t.disabled = true; try { await yrShare(d.yr); } finally { t.disabled = false; } return true; }
  if (d.call){
    const prev = EN.calls?.today; EN.calls = { ...(EN.calls || {}), today: d.call }; buzz('tap'); render();
    const { data, error } = await sb.rpc('make_call', { p_player: pid, p_side: d.call });
    if (error || !data?.ok){ EN.calls.today = prev ?? null; toast(data?.reason==='locked' ? 'The game has started, so calls are locked' : 'Couldn’t save your call. Try again.'); }
    else sfx('placed');
    render(); return true;
  }
  return false;
}

