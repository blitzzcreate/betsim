'use strict';
// Futures: championship winner markets (real prices from one sportsbook each). S.fut is a list of { m, outs }, soonest first.
// Loaded only while they are on screen: the Futures tab, or My Bets with an open futures bet (see needFut).
async function loadFutures(){
  return S.futBusy ||= (async ()=>{
    const m = await sb.from('matches').select('*').eq('source','futures').eq('status','open').order('commence_time').limit(400);
    if (m.error) return;
    if (!m.data?.length){ S.fut = null; return; }
    const { data: outs } = await pages(()=>sb.from('outcomes').select(OUT_COLS+',ext').in('match_id', m.data.map(x=>x.id)).eq('market_key','outrights').eq('active', true).order('id'), 6);
    index(outs);
    const by = new Map(); for (const o of outs) (by.get(o.match_id) || by.set(o.match_id, []).get(o.match_id)).push(o);
    // season markets stay listed while paused (no prices during games); a sportsbook championship with no prices is dropped
    const fut = m.data.map(x=>({ m: x, outs: (by.get(x.id) || []).sort((a,b)=>a.price-b.price || a.label.localeCompare(b.label)) })).filter(f=>f.outs.length || futNfl(f.m));
    S.fut = fut.some(f=>f.outs.length) ? fut : null;
    if (S.futOpen && !fut.some(f=>f.m.id===S.futOpen)) S.futOpen = null;
  })().finally(()=>{ S.futAt = Date.now(); S.futBusy = null; });
}
const needFut = () => S.tab==='games' ? !S.game && S.gview==='futures' : S.tab==='bets' && S.bets.some(x=>x.status==='pending' && !x.legs && isFut(x));
// called by render: fetch futures the first time they are needed, or when the copy is over a minute old
// (another screen may already be loading them: wait for that load, once, and draw then)
function wantFut(){ if (!needFut() || S.futWait || (S.futAt && !S.futBusy && Date.now()-S.futAt <= 60e3)) return;
  S.futWait = true; loadFutures().finally(()=>{ S.futWait = false; if (needFut()) render(); }); }
const futOf = id => (S.fut || []).find(f=>f.m.id===id);
// season markets (prediction-market prices) carry "<sport>x:<type>:<name>" as their sport key: nflx:div:afc-east, nbax:award:mvp
const futNfl = m => /^([a-z]+x:|golf_)/.test(String(m?.sport_key || ''));
const futSport = m => futNfl(m) ? (/^golf_/.test(m.sport_key) ? 'golf' : m.sport_key.split(':')[0].slice(0, -1)) : null; // golf_us_open_winner: a major priced by the sportsbooks
const futType = m => futNfl(m) ? m.sport_key.split(':')[1] || 'major' : 'champ';
const futKind = m => ({ wins:'ou', mile:'ou', playoffs:'yes', qual:'yes', slam:'yes', top5:'yes', top:'yes', releg:'yes', reach:'yes', majwin:'yes', play:'yes', tour:'yes', again:'yes', say:'yes' })[futType(m)] || 'one';
const futPerson = m => ['award','leader','mile','major','majwin','slam','captain','play','tour','rank'].includes(futType(m)) || ['ufc','tennis'].includes(futSport(m));
const FGROUPS = [['major','Majors'], ['cup','Team golf'], ['tour','Tour and ranking'], ['champ','Champions'], ['slam','Grand Slams'], ['rank','Rankings'], ['qual','Olympics'], ['race','Playoff race'], ['mm','March Madness'], ['wins','Win totals'], ['award','Awards'], ['leader','Stat leaders'], ['mile','Milestones'], ['top','Top 4'], ['reach','How far they go'], ['releg','Relegation'], ['title','Title holders'], ['next','Next fight']];
const futGroup = m => futSport(m)==='golf' && ({ slam:'major', rank:'tour' })[futType(m)] || ({ champ:'champ', slam:'slam', rank:'rank', top5:'rank', wins:'wins', award:'award', leader:'leader', mile:'mile', mm:'mm', round:'mm', qual:'qual', top:'top', reach:'reach', releg:'releg', major:'major', majwin:'major', cup:'cup', captain:'cup', play:'cup', tour:'tour', title:'title', p4p:'title', next:'next', nextpm:'next', again:'next', say:'next' })[futType(m)] || 'race'; // tennis and golf both have a slam and a rank
const FORDER = ['major','majwin','cup','captain','play','tour','champ','slam','rank','top5','qual','conf','seed','playoffs','div','mm','round','award','leader','mile','wins','top','reach','releg','title','p4p','next','nextpm','again','say'];
const AWARDS = ['mvp','opoy','dpoy','oroy','droy','cpoy','coty'], MILES = ['pass-yds','pass-tds','rush-yds','rush-tds','rec-yds','receptions'];
const futRank = m => futNfl(m) ? FORDER.indexOf(futType(m))*100 + Math.max(0, AWARDS.indexOf(m.sport_key.split(':')[2]), MILES.indexOf(m.sport_key.split(':')[2])) : 0;
// what a line counts: wins for a team, yards, touchdowns or catches for a player's milestone
const futUnit = m => { const k = String(m?.sport_key || '').split(':')[2] || ''; return futType(m)!=='mile' ? 'wins' : k==='receptions' ? 'catches' : k.endsWith('-tds') ? 'TDs' : k==='majors' ? 'majors' : k==='goals' || k==='points' ? k : 'yards'; };
const futMarket = m => ['Kalshi','Polymarket'].includes(m.bookmaker);
const futSrc = m => futMarket(m) ? `Live prices from ${esc(m.bookmaker)}, a prediction market` : `Real odds from ${esc(m.bookmaker || 'a US sportsbook')}`;
const futCount = f => futKind(f.m)==='ou' ? new Set(f.outs.map(o=>o.player)).size : f.outs.length + futHeld(f, true).length;
// the chance a price implies: 1 / decimal odds (it includes the sportsbook's margin)
const futChance = p => { const c = 100/Number(p); return c < 1 ? 'Under 1%' : Math.round(c)+'%'; };
const futBy = m => { const d = new Date(m.commence_time); return 'BY ' + d.toLocaleDateString(undefined, { month:'short', day:'numeric', ...(d.getFullYear() !== new Date().getFullYear() && d - Date.now() > 200*864e5 ? { year:'numeric' } : {}) }).toUpperCase(); }; // a later season's market says its year
// teams outside the NFL have no badge colours or short names: use the city's initials, or its first three letters
const futAbbr = t => ABBR[t] || tinfo(t)?.a || (w=>w.length > 1 ? w.map(x=>x[0]).join('').slice(0,3) : (w[0] || t).slice(0,3))(String(t).split(' ').slice(0,-1)).toUpperCase();
const futInit = t => (w=>((w[0]||'')[0]||'') + (w.length > 1 ? w.at(-1)[0] : ''))(String(t).split(' ').filter(w=>!/^(jr|sr|ii|iii|iv|v)\.?$/i.test(w))).toUpperCase();
const futBadge = (t, person) => { const c=teamColor(t); return `<i class="bdg" style="background:${c};color:${inkOn(c)}" aria-hidden="true">${esc(person ? futInit(t) : futAbbr(t))}</i>`; };
// ----- futures price history (Kalshi's daily price, the midpoint of buyers and sellers): S.fh ext -> [[unix day, %], ...]
// Loaded for the picks on screen from fut_history; anything missing or over 6 hours old is fetched by sync-kalshi-futures.
// Polymarket's history can't be read, so its picks have no chart.
const fhOk = e => !!e && !String(e).startsWith('pm:');
// Junk prices in a market's daily history (the same rule as priv.fut_clean): a one-day spike of 15+ points from the days on both sides
// takes the nearer day's price, and in the first 5 days everything up to the last jump of 15+ points is skipped
function fhClean(d){
  if (!d?.length) return d;
  const v = d.map(([t, p], i)=>{ const a = d[i-1]?.[1], b = d[i+1]?.[1]; if (a==null || b==null) return [t, p];
    return [t, Math.min(p - a, p - b) >= 15 ? Math.max(a, b) : Math.max(p - a, p - b) <= -15 ? Math.min(a, b) : p]; });
  let k = 0; for (let i = 1; i <= 5 && i < v.length; i++) if (Math.abs(v[i][1] - v[i-1][1]) >= 15) k = i;
  return v.slice(k);
}
async function loadFutHist(exts, ttlMin = 360, force = false, early = null){
  S.fh ??= new Map(); S.fhAt ??= new Map();
  const want = [...new Set(exts.filter(e=>fhOk(e) && (force || !S.fh.has(e))))];
  if (!want.length) return false;
  for (const e of want) S.fh.set(e, null); // asked for: don't ask again while this runs
  const got = new Map(), read = async list => { for (let i = 0; i < list.length; i += 100){
    const { data } = await sb.from('fut_history').select('ext,at,days').in('ext', list.slice(i, i+100)); for (const r of data || []) got.set(r.ext, { ...r, days: fhClean(r.days) }); } };
  try {
    await read(want);
    const stale = want.filter(e=>{ const r = got.get(e); return !r || Date.now() - new Date(r.at) > ttlMin*60e3; });
    // what's already cached shows at once; the rest follows when Kalshi has been read
    if (stale.length && stale.length < want.length){ for (const e of want) if (!stale.includes(e)){ S.fh.set(e, got.get(e).days || []); S.fhAt.set(e, got.get(e).at); } early?.(); }
    if (stale.length){ try { await sb.functions.invoke('sync-kalshi-futures', { body: { action:'history', exts: stale.slice(0, 150), ttl_min: ttlMin } }); } catch {} await read(stale); }
  } catch {}
  for (const e of want){ S.fh.set(e, got.get(e)?.days || []); S.fhAt.set(e, got.get(e)?.at || 0); }
  return true;
}
// one pick on its own (its page, an open bet) is read again when over an hour old, a list when over 6 hours
function wantFutHist(exts){
  const one = exts.length <= 3; S.fhTry ??= new Set();
  // a list's copy may be up to 6 hours old: one pick on its own gets a fresh read once
  const old = e => one && !S.fhTry.has(e) && S.fh?.get(e) && Date.now() - new Date(S.fhAt?.get(e) || 0) > 3600e3;
  const need = exts.filter(e=>fhOk(e) && (!S.fh?.has(e) || old(e))); if (!need.length) return;
  if (one) need.forEach(e=>S.fhTry.add(e));
  // the copy arriving redraws whichever futures screen is open then (not only the one that asked)
  const redraw = () => { if (S.tab==='games' && S.gview==='futures' || S.tab==='bets') softRender(); };
  setTimeout(()=>loadFutHist(need, one ? 60 : 360, one, redraw).then(ch=>{ if (ch) redraw(); }), 0); }
// a pick's chance each day: an Under is the No side
const futSeries = o => (S.fh?.get(o?.ext) || []).map(([d, v])=>[d, o.label==='Under' ? Math.round((100 - v)*10)/10 : v]);
const fhDay = d => new Date(d*86400e3).toLocaleDateString(undefined, { month:'short', day:'numeric', timeZone:'UTC' });
const fhDelta = d => d > 0 ? `▲ +${d.toFixed(1)}` : d < 0 ? `▼ −${Math.abs(d).toFixed(1)}` : 'No change';
const fhInk = d => d > 0 ? 'var(--good)' : d < 0 ? 'var(--danger)' : 'var(--muted)';
function fhSpark(vals, w, h, label){
  if (vals.length < 2) return `<span class="fspark" aria-hidden="true"></span>`;
  const mn = Math.min(...vals), mx = Math.max(...vals), r = (mx - mn) || 1, d = vals.at(-1) - vals[0];
  const pts = vals.map((v, i)=>`${(2 + i/(vals.length-1)*(w-4)).toFixed(1)},${(h - 3 - (v - mn)/r*(h - 6)).toFixed(1)}`).join(' ');
  return `<svg class="fspark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="${esc(label)}"><polyline points="${pts}" fill="none" stroke="${fhInk(d)}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>`;
}
// ----- futures charts in the list -----
// Open futures bets on a pick, with a cash out button each (the offer comes from get_cash_values, refreshed with My Bets)
const futBetsOn = ids => (S.bets || []).filter(x=>x.status==='pending' && !x.legs && ids.includes(x.outcome_id));
function futHeldBets(ids){
  const list = futBetsOn(ids); if (!list.length) return '';
  return `<div class="fyb">${list.map(x=>{ const v = S.cash?.get(String(x.id)), amt = v?.amount != null ? ` about ${money(v.amount)}` : '';
    return `<div class="fybr"><span><b>Your bet</b> ${money(Number(x.stake)).replace('.00','')} at ${fmtOdds(Number(x.odds))}</span><button class="fycash" data-cash="${esc(String(x.id))}">Cash out${amt}</button></div>`; }).join('')}</div>`;
}
// One pick's chart card: chance now, change over the range, 1W / 1M / Season, drag across for any day, low and high
function futChartCard(o, name, label){
  const all = futSeries(o), rg = S.frange || 'season';
  const n = { week:8, month:31, quarter:91, season:all.length }[rg] || all.length, v = all.slice(-n), words = { week:'this week', month:'in 30 days', quarter:'in 3 months', season: all.length ? 'since ' + fhDay(all[0][0]) : '' }[rg];
  if (v.length < 2) return `<div class="empty"><b>No price history yet</b>${S.fh?.get(o.ext) === null || !S.fh?.has(o.ext) ? 'Loading Kalshi’s prices…' : 'Kalshi has no daily prices for this pick yet.'}</div>`;
  const vals = v.map(p=>p[1]), d = vals.at(-1) - vals[0], mx = Math.max(...vals), mn = Math.min(...vals);
  const step = [1, 2, 5, 10, 20, 25, 50].find(s=>Math.ceil(mx*1.1/s) <= 4) || 25, top = Math.min(100, Math.max(step, Math.ceil(mx*1.1/step)*step));
  const W = 600, H = 200, X = i => i/(v.length-1)*W, Y = c => 8 + (1 - c/top)*(H - 16);
  const grid = []; for (let c = 0; c <= top + 1e-9; c += step) grid.push(c);
  S.fpts = v.map((p, i)=>[i/(v.length-1), p[1], p[0], Y(p[1])/H]);
  const pills = [['week','1W'],['month','1M'],['quarter','3M'],['season','Season']].map(([k, l])=>`<button class="${k===rg?'on':''}" data-frange="${k}" aria-pressed="${k===rg}">${l}</button>`).join('');
  return `<div class="fpcard"><div class="fptop"><span><small id="fcl">${esc(label || 'CHANCE NOW')}</small><b id="fcv">${vals.at(-1).toFixed(1)}%</b></span><em style="color:${fhInk(d)}">${fhDelta(d)} pts ${esc(words)}</em></div>
    <div class="seg fpseg" role="group" aria-label="Time range">${pills}</div>
    <div class="fpchart"><svg id="fchart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(name)}: chance ${esc(words)}, from ${vals[0]}% to ${vals.at(-1)}%. Drag to see any day.">
      ${grid.map(c=>`<line x1="0" x2="${W}" y1="${Y(c)}" y2="${Y(c)}" stroke="var(--line)" vector-effect="non-scaling-stroke"/>`).join('')}
      <polyline points="${v.map((p, i)=>`${X(i).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(' ')}" fill="none" stroke="var(--accent-ink)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
      <line id="fcx" x1="${W}" x2="${W}" y1="0" y2="${H}" stroke="var(--muted)" stroke-dasharray="3 4" vector-effect="non-scaling-stroke" opacity="0"/></svg>
      <i id="fcdot" style="left:100%;top:${(Y(vals.at(-1))/H*100).toFixed(1)}%" aria-hidden="true"></i>
      <div class="fpy" aria-hidden="true">${grid.map(c=>`<span style="top:${(Y(c)/H*100).toFixed(1)}%">${c}%</span>`).join('')}</div></div>
    <div class="fpx"><span>${fhDay(v[0][0])}</span><span>${fhDay(v.at(-1)[0])}</span></div><small class="fphint">Drag across the chart to see any day.</small>
    <div class="fplh"><span><small>LOW</small><b>${mn.toFixed(1)}% · ${fhDay(v[vals.indexOf(mn)][0])}</b></span><span><small>HIGH</small><b>${mx.toFixed(1)}% · ${fhDay(v[vals.lastIndexOf(mx)][0])}</b></span></div></div>`;
}
// A pick's row: the whole row (all but the price) opens its chart in place; the price places a bet
const futRow = (o, closed, person) => { const name = o.player || o.label, v = futSeries(o).map(p=>p[1]), w = v.slice(-61);
  if (!fhOk(o.ext)) return `<div class="frow">${futBadge(name, person)}<span class="cond">${esc(name)}<small>${futChance(o.price)} chance at this price</small></span>${oddBtn(o, o.player ? o.label : null, closed)}</div>` + futHeldBets([o.id]);
  const d = w.length > 1 ? w.at(-1) - w[0] : null, open = S.futX===o.id;
  const sub = `${futChance(o.price)} chance${d != null && Math.abs(d) >= .5 ? ` · <em style="color:${fhInk(d)}">${fhDelta(d)}</em>` : ''}`;
  return `<div class="frow ${open?'fopen':''}"><button class="fpick" data-futx="${o.id}" aria-expanded="${open}" aria-label="${esc(name)}: ${open ? 'hide' : 'show'} its chart">${futBadge(name, person)}<span class="fnm cond">${esc(name)}<small>${sub}</small></span>${fhSpark(w, 60, 26, '')}<i class="fchev" aria-hidden="true">${open ? '▴' : '›'}</i></button>${oddBtn(o, o.player ? o.label : null, closed)}</div>`
    + (open ? `<div class="fexp">${futChartCard(o, name)}<button class="fmore" data-futpick="${o.id}">Full chart and alerts ›</button></div>` : '') + futHeldBets([o.id]); };
// The race: the top four picks of a market on one chart, labelled at the end; drag across it on the market's own page
const RACE_INK = ['var(--accent-ink)', '#60A5FA', '#F5A524', '#F472B6'];
function futRace(F, big){
  if (futKind(F.m)==='ou') return '';
  const lines = [...F.outs].filter(o=>fhOk(o.ext)).sort((a, b)=>a.price - b.price).slice(0, 4).map(o=>({ o, v: futSeries(o) })).filter(x=>x.v.length >= 8);
  if (lines.length < 2) return '';
  // the race opens on the last 3 months: over a whole season the early months, when every pick sat low and close together,
  // squeeze into a tangle at the bottom
  const rg = big ? (S.frange || 'quarter') : 'quarter', last = Math.max(...lines.map(x=>x.v.at(-1)[0])), start = Math.min(...lines.map(x=>x.v[0][0]));
  const first = Math.max(start, rg==='week' ? last - 7 : rg==='month' ? last - 30 : rg==='quarter' ? last - 90 : start);
  const short = full => { const n = futPerson(F.m) ? full.split(' ').slice(-1)[0] : nick(full); return n.length > 9 ? (futPerson(F.m) ? n.slice(0, 8) + '.' : futAbbr(full)) : n; };
  const ser = lines.map((x, i)=>({ ...x, ink: RACE_INK[i], name: short(x.o.player || x.o.label), pts: x.v.filter(p=>p[0] >= first) })).filter(x=>x.pts.length >= 2);
  if (ser.length < 2) return '';
  // the scale fits the lines shown (it needn't start at 0), so close picks spread over the whole height
  const vals = ser.flatMap(s=>s.pts.map(p=>p[1])), mx = Math.max(...vals), mn = Math.min(...vals);
  const step = [1, 2, 5, 10, 20, 25, 50].find(s=>Math.ceil(mx*1.05/s) - Math.floor(mn*.95/s) <= 4) || 25;
  const bot = Math.max(0, Math.floor(mn*.95/step)*step), top = Math.min(100, Math.max(bot + step, Math.ceil(mx*1.05/step)*step));
  // PL: a column for the axis labels, so they never sit on a line
  const W = 360, PL = 30, PR = 104, H = big ? 214 : 156, X = d => PL + (d - first)/((last - first) || 1)*(W - PR - PL), Y = c => 10 + (1 - (c - bot)/(top - bot))*(H - 28);
  const grid = []; for (let c = bot; c <= top + 1e-9; c += step) grid.push(c);
  // end labels, nudged apart
  const ends = ser.map((s, i)=>({ i, y: Y(s.pts.at(-1)[1]) })).sort((a, b)=>a.y - b.y); let prev = -99; for (const e of ends){ e.y = Math.max(e.y, prev + 14); prev = e.y; }
  const labY = Object.fromEntries(ends.map(e=>[e.i, e.y]));
  if (big) S.frace = { first, last, W, PL, PR, ser: ser.map(s=>({ name: s.name, m: new Map(s.pts.map(p=>[p[0], p[1]])) })) };
  const svg = `<svg ${big ? 'id="frace" ' : ''}viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(F.m.home)}: ${ser.map(s=>`${s.name} ${s.pts.at(-1)[1]}%`).join(', ')}">
    ${grid.map(c=>`<line x1="${PL}" x2="${W - PR}" y1="${Y(c).toFixed(1)}" y2="${Y(c).toFixed(1)}" stroke="var(--line)"/><text x="${PL - 5}" y="${(Y(c) + 3.5).toFixed(1)}" class="frt" text-anchor="end">${c}%</text>`).join('')}
    ${ser.map(s=>`<polyline points="${s.pts.map(p=>`${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(' ')}" fill="none" stroke="${s.ink}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${X(s.pts.at(-1)[0]).toFixed(1)}" cy="${Y(s.pts.at(-1)[1]).toFixed(1)}" r="3.5" fill="${s.ink}"/>`).join('')}
    ${ser.map((s, i)=>`<text x="${W - PR + 8}" y="${(labY[i] + 4).toFixed(1)}" class="frl" fill="${s.ink}">${esc(s.name)} <tspan class="frv">${s.pts.at(-1)[1]}%</tspan></text>`).join('')}
    ${big ? `<line id="frx" x1="0" x2="0" y1="0" y2="${H - 18}" stroke="var(--muted)" stroke-dasharray="3 4" opacity="0"/>` : ''}
    <text x="${PL}" y="${H - 3}" class="frt">${fhDay(first)}</text><text x="${W - PR}" y="${H - 3}" class="frt" text-anchor="end">${fhDay(last)}</text></svg>`;
  const pills = big ? `<div class="seg fpseg" role="group" aria-label="Time range">${[['week','1W'],['month','1M'],['quarter','3M'],['season','Season']].map(([k, l])=>`<button class="${k===rg?'on':''}" data-frange="${k}" aria-pressed="${k===rg}">${l}</button>`).join('')}</div>` : '';
  return big ? `<div class="frace">${pills}${svg}<small class="fphint" id="frlab">Drag across to see any day</small></div>`
    : `<button class="frace small" data-fut="${F.m.id}" aria-label="${esc(F.m.home)}: open the race chart">${svg}</button>`;
}
// the three picks whose chance moved most in 30 days, among the markets on screen
function futMovers(list){
  const c = [], mineOnly = list.filter(f=>futSport(f.m)===S.sport);
  for (const f of mineOnly.length ? mineOnly : list) if (futKind(f.m)!=='ou') for (const o of f.outs){ const v = futSeries(o).slice(-31); if (v.length < 8) continue;
    const a = v[0][1], b = v.at(-1)[1]; if (Math.max(a, b) < 3) continue; c.push({ o, f, a, b, d: b - a, vals: v.map(p=>p[1]) }); }
  const top = c.filter(x=>Math.abs(x.d) >= 1).sort((x, y)=>Math.abs(y.d) - Math.abs(x.d)).slice(0, 3);
  if (top.length < 2) return '';
  return `<div class="fmvh"><b class="cond">BIGGEST MOVERS · 30 DAYS</b><small>chance</small></div><div class="fmvs">${top.map(x=>{ const name = x.o.player || x.o.label;
    return `<button class="fmv" data-futpick="${x.o.id}" aria-label="${esc(name)}, ${esc(x.f.m.home)}: ${x.a}% to ${x.b}% in 30 days"><span>${futBadge(name, futPerson(x.f.m))}<b>${esc(futPerson(x.f.m) ? name.split(' ').slice(-1)[0] : nick(name))}</b></span>${fhSpark(x.vals, 96, 26, '')}<em style="color:${fhInk(x.d)}">${fhDelta(x.d)}</em><small>${x.a}% → ${x.b}%</small><small>${esc(x.f.m.home)}</small></button>`; }).join('')}</div>`;
}
// ----- follow a pick: an alert when its chance moves -----
const BELL = '<svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10 21h4" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
async function loadFollows(){ if (S.ffAt && Date.now() - S.ffAt < 120e3) return; S.ffAt = Date.now();
  const { data } = await sb.rpc('get_fut_follows', { p_player: pid }); S.ff = new Map((data || []).map(r=>[Number(r.outcome_id), r])); }
function futFollowBox(o, name){
  if (!fhOk(o.ext)) return '';
  if (!S.ff){ loadFollows().then(()=>softRender(viewKey())); return ''; }
  const f = S.ff.get(o.id), open = S.ffOpen===o.id, dr = S.ffDraft?.id===o.id ? S.ffDraft : { id:o.id, t: Number(f?.threshold || 5), h: f ? !!f.hilo : true, d: f ? !!f.daily : true };
  if (open) S.ffDraft = dr;
  const head = `<div class="ffh"><span><b>${f ? 'Following' : 'Alerts'}</b><small>${f ? `An alert when it moves ${Number(f.threshold)}+ points${f.hilo ? ' or hits a season high or low' : ''}` : 'Get an alert when this chance moves'}</small></span>
    <button class="ffbtn ${f ? 'on' : ''}" data-ffopen="${o.id}" aria-expanded="${open}">${BELL}${f ? 'Following' : 'Follow'}</button></div>`;
  if (!open) return `<div class="ffbox">${head}</div>`;
  return `<div class="ffbox">${head}<div class="ffset"><b class="cond">ALERT ME WHEN THE CHANCE MOVES</b>
    <div class="seg" role="group" aria-label="Move size">${[2, 5, 10].map(t=>`<button class="${dr.t===t?'on':''}" data-ffth="${t}" aria-pressed="${dr.t===t}">${t}+ pts</button>`).join('')}</div>
    <label class="ffck"><input type="checkbox" data-ffhl="1" ${dr.h ? 'checked' : ''}> A new season high or low</label>
    <label class="ffck"><input type="checkbox" data-ffdl="1" ${dr.d ? 'checked' : ''}> Once a day at most</label>
    <button class="btn" data-ffsave="${o.id}">${f ? 'Save alert' : 'Follow and alert me'}</button>${f ? `<button class="linkbtn" data-ffun="${o.id}">Stop following</button>` : ''}
    <small class="muted">Alerts come as notifications on this device; turn them off in Profile › Notifications.</small></div></div>`;
}
async function futFollowSave(id, on){
  const o = S.byId.get(id); if (!o) return;
  if (!on){ await sb.rpc('fut_unfollow', { p_player: pid, p_outcome: id }); S.ff?.delete(id); S.ffOpen = null; toast('Stopped following'); return render(); }
  const d = S.ffDraft || { t:5, h:true, d:true };
  const { data, error } = await sb.rpc('fut_follow', { p_player: pid, p_outcome: id, p_threshold: d.t, p_hilo: d.h, p_daily: d.d });
  if (error || !data?.ok) return toast('Couldn’t follow this pick. Try again.');
  (S.ff ??= new Map()).set(id, { outcome_id:id, threshold:d.t, hilo:d.h, daily:d.d, base:data.base }); S.ffOpen = null; render();
  if (!S.pushSub) togglePush('allow').catch(()=>{});
  toast(`Following: an alert when it moves ${d.t}+ points`);
}
// One pick's own page: its chart, alerts, your bets with cash out, and a bet button
function futPickPage(){
  const o = S.byId.get(S.futPick), F = o && futOf(o.match_id);
  if (!o || !F){ S.futPick = null; return ''; }
  const name = o.player || o.label, person = futPerson(F.m);
  const what = o.label==='Under' ? `Under ${num(o.point)}` : o.label==='Over' ? `Over ${num(o.point)}` : o.label==='Yes' ? 'Yes' : '';
  return `<button class="back" data-futpickback="1">‹ ${esc(F.m.home)}</button>
    <div class="fph">${futBadge(name, person)}<div><h2 class="cond">${esc(name)}${what ? ' · ' + esc(what) : ''}</h2><small>Chance: ${esc(F.m.home)}</small></div></div>`
    + futChartCard(o, name) + futFollowBox(o, name) + futHeldBets([o.id])
    + `<div class="fpbet">${oddBtn(o, { n: 'Bet ' + name + (what ? ' ' + what : ''), v: '' }, started(F.m))}</div>`
    + `<p class="disclaimer">Each day’s chance is Kalshi’s price that day, halfway between what buyers pay and sellers ask. A bet uses Kalshi’s price now.</p>`;
}
// Win totals and milestones: one team's (or player's) page: the main line's chart and every line with its chance
function futTeamPage(){
  const [mid, team] = String(S.futTeamPg).split('|'), F = futOf(Number(mid));
  if (!F){ S.futTeamPg = null; return ''; }
  const outs = F.outs.filter(o=>o.player===team); if (!outs.length){ S.futTeamPg = null; return ''; }
  const person = futPerson(F.m), unit = futUnit(F.m), closed = started(F.m), T = new Map(outs.map(o=>[o.point+'|'+o.label, o]));
  const pts = [...new Set(outs.map(o=>Number(o.point)))].sort((a, b)=>a - b);
  const gap = pt => { const a = T.get(pt+'|Over'), b = T.get(pt+'|Under'); return Math.abs((a ? 1/a.price : 1 - 1/b.price) - .5) + (a && b ? 0 : .15); };
  const main = [...pts].sort((a, b)=>gap(a) - gap(b))[0], mo = T.get(main+'|Over') || T.get(main+'|Under');
  wantFutHist([mo.ext]); wantFutHist(outs.map(o=>o.ext)); // the main line's chart first, on its own
  const overPct = pt => { const o = T.get(pt+'|Over') || T.get(pt+'|Under'), s = o && (S.fh?.get(o.ext) || []); return s?.length ? s.at(-1)[1] : T.get(pt+'|Over') ? 100/T.get(pt+'|Over').price : 100 - 100/T.get(pt+'|Under').price; };
  const overO = { ...mo, label:'Over' };
  return `<button class="back" data-futteamback="1">‹ ${esc(F.m.home)}</button>
    <div class="fph">${person ? futBadge(team, true) : badge(team)}<div><h2 class="cond">${esc(person ? team : nick(team))}</h2><small>${esc(F.m.home)}</small></div></div>`
    + futChartCard(overO, team, `OVER ${num(main)} ${unit.toUpperCase()} · CHANCE NOW`) + futFollowBox(T.get(main+'|Over') || mo, team)
    + `<div class="slot cond"><span>EVERY LINE · CHANCE OF OVER</span></div>`
    + pts.map(pt=>{ const c = overPct(pt); return `<div class="fline"><b class="cond">${num(pt)}</b><span class="fbar" aria-hidden="true"><i style="width:${Math.max(2, Math.min(100, c)).toFixed(0)}%"></i></span><b class="fpc">${c.toFixed(c < 10 ? 1 : 0)}%</b><span class="fou">${['Over','Under'].map(k=>{ const o = T.get(pt+'|'+k); return o ? oddBtn(o, {n:k, v:num(pt)}, closed) : '<span class="odd na"></span>'; }).join('')}</span></div>`; }).join('')
    + futHeldBets(outs.map(o=>o.id))
    + `<p class="disclaimer">The chance of each Over is Kalshi’s price, halfway between what buyers pay and sellers ask. An Under is the other side.</p>`;
}
// Win totals and milestones list: one row a team or player at the line closest to even; tap the name for its page
// Teams go A to Z; players by their main line, highest first, so the stars lead. lim: show only the first few (the overview).
function futWins(F, closed, lim){
  const person = futPerson(F.m), unit = futUnit(F.m);
  const teams = new Map(); for (const o of F.outs) (teams.get(o.player) || teams.set(o.player, new Map()).get(o.player)).set(o.point+'|'+o.label, o);
  const line = (T, pt) => `<span class="fou">${['Over','Under'].map(k=>{ const o = T.get(pt+'|'+k); return o ? oddBtn(o, {n:k, v:num(pt)}, closed) : '<span class="odd na"></span>'; }).join('')}</span>`;
  const pts = T => [...new Set([...T.values()].map(o=>Number(o.point)))].sort((a,b)=>a-b);
  // the main line: the one whose Over is nearest even money, a line with both sides preferred
  const mainOf = T => { const gap = pt => { const a = T.get(pt+'|Over'), b = T.get(pt+'|Under'); return Math.abs((a ? 1/a.price : 1 - 1/b.price) - .5) + (a && b ? 0 : .15); };
    return pts(T).sort((a,b)=>gap(a)-gap(b))[0]; };
  const overOf = (T, pt) => T.get(pt+'|Over') ? 1/T.get(pt+'|Over').price : 1 - 1/T.get(pt+'|Under').price;
  const order = [...teams.keys()].sort((a,b)=>{ if (!person) return a.localeCompare(b); const A = teams.get(a), B = teams.get(b), ma = mainOf(A), mb = mainOf(B);
    return mb - ma || overOf(B, mb) - overOf(A, ma) || a.localeCompare(b); });
  return (lim ? order.slice(0, lim) : order).map(team=>{ const T = teams.get(team), main = mainOf(T), mo = T.get(main+'|Over') || T.get(main+'|Under');
    const v = futSeries({ ...mo, label:'Over' }).map(p=>p[1]).slice(-61), d = v.length > 1 ? v.at(-1) - v[0] : null;
    const sub = `${pts(T).length} line${pts(T).length > 1 ? 's' : ''}${d != null && Math.abs(d) >= .5 ? ` · Over <em style="color:${fhInk(d)}">${fhDelta(d)}</em>` : ''}`;
    return `<div class="frow two">${person ? futBadge(team, true) : badge(team)}<button class="cond fteam" data-futteampg="${esc(F.m.id+'|'+team)}" aria-label="${esc(team)}: chart and every line">${esc(person ? team : nick(team))}<small>${sub} ›</small></button>${line(T, main)}</div>`
      + futHeldBets([...T.values()].map(o=>o.id)); }).join('');
}
// Picks still alive that have no price someone is offering. Shown, never priced.
const futHeld = (F, all) => (F.m.futures_held || []).filter(h=>all || h.why==='sure');
const futHeldRow = (h, person) => `<div class="frow held">${futBadge(h.label, person)}<span class="cond">${esc(h.label)}<small>${h.why==='sure'
    ? `About ${Math.floor(Number(h.chance)*100)}% · no one is selling it` : h.why==='live' ? 'Paused while they’re playing' : 'Too little trading for a fair price'}</small></span><span class="fna" aria-label="Not available">—</span></div>`;
const futList = (F, closed, top) => { const held = futHeld(F, !top);
  if (!F.outs.length && !held.length) return '<p class="fpause">No prices right now. A pick is only shown while someone is selling it, and a team’s picks pause while it’s playing.</p>';
  if (futKind(F.m)==='ou') return futWins(F, closed, top ? 3 : 0) + futLiveNote(F);
  const row = h=>futHeldRow(h, futPerson(F.m));
  // near-certain picks lead (they are the favourites); thin ones go last
  return futThinNote(F) + held.filter(h=>h.why==='sure').map(row).join('') + (top || F.outs).map(o=>futRow(o, closed, futPerson(F.m))).join('') + held.filter(h=>h.why!=='sure').map(row).join(''); };
// over/under markets: who is missing from the list because they're on the field
const futLiveNote = F => { const L = (F.m.futures_held || []).filter(h=>h.why==='live').map(h=>futPerson(F.m) ? h.label : nick(h.label)); return L.length ? `<p class="fpause">Paused while playing: ${esc(L.slice(0, 6).join(', '))}${L.length > 6 ? ` and ${L.length - 6} more` : ''}</p>` : ''; };
// When the likely winners aren't trading (no seller near a buyer), the priced picks are only long shots: say so and name them,
// so a list topped by 5% picks isn't read as a wide-open race
function futThinNote(F){
  const thin = (F.m.futures_held || []).filter(h=>h.why==='thin'), best = Math.max(0, ...F.outs.map(o=>100/Number(o.price)));
  if (thin.length < 3 || best >= 20 || (F.m.futures_held || []).some(h=>h.why==='sure')) return '';
  const names = thin.map(h=>futPerson(F.m) ? h.label : nick(h.label)), shown = names.slice(0, 8).join(', ') + (names.length > 8 ? ` and ${names.length - 8} more` : '');
  return `<p class="fthin"><b>The favourites aren’t trading right now</b>, so the prices below are only for long shots. Not trading: ${esc(shown)}.</p>`;
}
function renderFutures(){
  if (!S.futAt) return '<div class="empty"><b>Loading futures…</b>Getting the latest prices.</div>';
  if (S.futPick){ const o = S.byId.get(S.futPick); if (o) wantFutHist([o.ext]); const pg = futPickPage(); if (pg) return pg; }
  if (S.futTeamPg){ const pg = futTeamPage(); if (pg) return pg; }
  // this sport's season markets; champions of every sport (this one first)
  // (soccer has a dozen champions of its own: only on the Soccer tab, by league; tennis's titles only on the Tennis tab)
  const lgc = S.sport==='soccer' ? futLgChips() : '', L = S.fut?.filter(f=>futSport(f.m)==='soccer' ? S.sport==='soccer' && (lgOn()==='all' || futLg(f)===lgOn()) : S.sport==='ufc' || futSport(f.m)==='ufc' ? S.sport===futSport(f.m) : S.sport!=='soccer' && (futSport(f.m)!=='tennis' || S.sport==='tennis') && (!futNfl(f.m) || futType(f.m)==='champ' || futSport(f.m)===S.sport) && (futSport(f.m)!=='golf' || f.outs.length)); // golf: a market nobody is pricing (or a major that's on the board now) isn't listed
  if (!L?.length && lgc) return lgc + `<div class="empty"><b>No ${esc(lgOn()==='all' ? 'soccer' : lgLabel(lgOn()))} futures on the board</b>Prices show up here when Kalshi lists them.</div>`;
  if (!L?.length) return '<div class="empty"><b>No futures on the board</b>No market is being priced right now. Pull down to check again.</div>';
  const F = S.futOpen ? futOf(S.futOpen) : null;
  const groups = FGROUPS.filter(g=>L.some(f=>futGroup(f.m)===g[0]));
  const G = F ? futGroup(F.m) : groups.some(g=>g[0]===S.futGroup) ? S.futGroup : groups[0][0];
  const note = S.sport==='tennis' ? TN_FUTNOTE : S.sport==='golf' && G!=='champ' ? gfFutNote : G==='qual' ? '<p class="disclaimer">The chance is worked out from the price, which includes the seller’s margin. Several countries qualify, so more than one pick can win. A pick wins if the country receives and accepts a place in men’s cricket at the 2028 Los Angeles Olympics before 2028. Prices come from Kalshi, a prediction market, and bets settle from its official result. A country no one is selling, like one that is nearly certain, is listed without a price. Play money only.</p>'
    : `<p class="disclaimer">The chance is worked out from the price. The chances in one market add up to more than 100% because the price includes the seller’s margin.<br>`
    + (S.sport==='ufc' ? UF_FUT_NOTE : G==='champ' ? 'Champion prices come from Kalshi, a prediction market: the price is what a winning share costs there right now. Futures settle when the champion is decided: that team’s bets win, every other team’s lose. A team’s picks pause while it’s playing.'
      : 'Prices come from Kalshi, and a few markets it doesn’t list from Polymarket. Both are prediction markets: the price is what a winning share costs there right now (an Under is the No share), and a pick is only priced when buyers and sellers are close. A pick no one is selling, like a near-certain division winner, is listed without a price. Picks are graded from the official result on the same market, some before the season ends. A team’s picks pause while it’s playing (NFL futures pause during NFL games).')
    + ' Play money only.</p>';
  const head = f => `<div class="slot cond"><span>${esc(f.m.home.toUpperCase())}</span><span>${started(f.m) ? 'BETTING CLOSED' : (futType(f.m)==='major' ? 'BET ' : 'DECIDED ') + futBy(f.m)}</span></div>`;
  const chips = lgc + (groups.length > 1 ? `<div class="fgrp">${groups.map(g=>`<button class="chip ${g[0]===G?'on':''}" data-fgroup="${g[0]}">${g[1]}</button>`).join('')}</div>` : '');
  const mine = f => (futSport(f.m) || '') === S.sport || String(f.m.sport_key || '').startsWith(SP().key) ? 0 : 1;
  const list = L.filter(f=>futGroup(f.m)===G).sort((a,b)=>mine(a)-mine(b) || futRank(a.m)-futRank(b.m) || a.m.commence_time.localeCompare(b.m.commence_time));
  wantFutHist((F ? [F] : list).flatMap(f=>f.outs.map(o=>o.ext)));
  if (F && list.length > 1)
    return `<button class="back" data-futback="1">‹ ${esc(groups.find(g=>g[0]===G)[1])}</button>
      <div class="src">${futSrc(F.m)} · updated ${ago(F.m.odds_updated_at)}</div>` + head(F) + futRace(F, true) + futList(F, started(F.m)) + note;
  if (list.length===1) return chips + `<div class="src">${futSrc(list[0].m)} · updated ${ago(list[0].m.odds_updated_at)}</div>` + head(list[0]) + futRace(list[0], true) + futList(list[0], started(list[0].m)) + note;
  const newest = list.map(f=>f.m.odds_updated_at).sort().pop();
  return chips + `<div class="src">Real market prices · updated ${ago(newest)}</div>` + futMovers(list)
    + list.map(f=>{ const closed = started(f.m), n = futCount(f), shown = Math.max(0, 3 - futHeld(f).length), top = n > 4 ? f.outs.slice(0, shown) : f.outs;
      return head(f) + (G==='champ' ? '' : `<div class="fsrc">${esc(f.m.bookmaker || '')}</div>`) + (mine(f) === 0 ? futRace(f, false) : '') + futList(f, closed, n > 4 ? top : null) + (n > 4 ? `<button class="fall" data-fut="${f.m.id}">All ${n} ›</button>` : ''); }).join('') + note;
}
// The pick's chance every day since the bet, against the chance its price gave when you bet (dashed)
function futBetChart(x, o){
  // the futures list's copy of the pick carries its Kalshi market id (other loads of it may not)
  o = (S.fut || []).find(f=>f.m.id===o?.match_id)?.outs.find(z=>z.id===x.outcome_id) || o;
  if (!o || !fhOk(o.ext)) return '';
  wantFutHist([o.ext]);
  const all = futSeries(o), day0 = Math.floor((new Date(x.created_at).getTime() - 5*3600e3)/86400e3); // Kalshi's days are US Eastern
  let v = all.filter(p=>p[0] >= day0 - 1); if (v.length < 2) v = all.slice(-3); // a bet from today: the last few days
  // the chance then: Kalshi's price on the day of the bet, the same measure as now (not the price paid, which includes the spread)
  const then = all.filter(p=>p[0] <= day0).at(-1)?.[1] ?? 100/Number(x.odds); if (v.length < 2) return '';
  const vals = v.map(p=>p[1]), top = Math.max(...vals, then)*1.15, W = 300, H = 70, Y = c => H - 4 - c/top*(H - 10), up = vals.at(-1) >= then;
  return `<div class="futch"><div><span><small>CHANCE THEN</small><b>${then}%</b></span><span><small>CHANCE NOW</small><b style="color:${up ? 'var(--good)' : 'var(--danger)'}">${vals.at(-1)}%</b></span></div>
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Chance this pick wins: ${then}% when you bet, ${vals.at(-1)}% now">
    <line x1="0" x2="${W}" y1="${Y(then).toFixed(1)}" y2="${Y(then).toFixed(1)}" stroke="var(--muted)" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/>
    <polyline points="${vals.map((c, i)=>`${(i/(vals.length-1)*W).toFixed(1)},${Y(c).toFixed(1)}`).join(' ')}" fill="none" stroke="var(${up ? '--good' : '--danger'})" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>
    <small>${fhDay(v[0][0])} · dashed: the chance when you bet · Kalshi’s daily price</small></div>`;
}
// An open futures bet: the price you took next to the sportsbook's price now
function futLine(x){
  if (x.status!=='pending' || x.legs || !isFut(x) || x.outcome_id == null || !S.fut) return '';
  const o = S.byId.get(x.outcome_id), got = Number(x.odds), now = o?.active ? Number(o.price) : null;
  const same = now != null && fmtOdds(now) === fmtOdds(got);
  const say = now == null ? ['', 'This pick isn’t being priced right now.'] : same ? ['', 'Same price as when you bet.'] : now < got ? ['sw-ok', 'This pick now pays less, so you got the better price.']
            : ['sw-no', 'This pick now pays more than when you bet.'];
  return `<div class="futc"><div><span><small>YOU GOT</small><b>${fmtOdds(got)}</b></span><span><small>PRICE NOW</small><b>${now == null ? '—' : fmtOdds(now)}</b></span></div>${futBetChart(x, o)}<small class="${say[0]}">${say[1]}</small></div>`;
}
// My Bets: every open futures bet in one card, the price you took next to the price now. Tap a row to jump to the bet.
function yourFutures(){
  if (!S.fut) return '';
  const list = S.bets.filter(x=>x.status==='pending' && !x.legs && isFut(x) && x.outcome_id != null);
  if (!list.length) return '';
  const rows = list.map(x=>{ const o = S.byId.get(x.outcome_id), got = Number(x.odds), now = o?.active ? Number(o.price) : null;
    const [cls, tag] = now == null ? ['sw-pre', 'Not priced now'] : now < got ? ['sw-ok', 'You got the better price'] : now > got ? ['sw-no', 'Pays more now'] : ['sw-pre', 'Same price'];
    const cv = S.cash?.get(String(x.id)), cash = cv?.amount != null ? `Cash out about ${money(cv.amount)}` : 'Cash out';
    return `<div class="yfw"><button class="yfr" data-futjump="${esc(String(x.id))}"><span class="t"><b>${esc(fullSel({ market_key:x.market_key, label:x.sel_label, player:x.sel_player, point:x.sel_point }))}</b><small>${esc(x.home || 'Futures')} · ${money(Number(x.stake)).replace('.00','')} bet</small></span>`
      + `<span class="p"><b>Got ${fmtOdds(got)}<i>·</i>now ${now == null ? '—' : fmtOdds(now)}</b><small class="${cls}">${tag}</small></span></button><button class="fycash" data-cash="${esc(String(x.id))}">${cash}</button></div>`; }).join('');
  return `<div class="yfut"><div class="yfh"><b class="cond">YOUR FUTURES</b><small>${list.length} open</small></div>${rows}</div>`;
}
function loadBets(){ return S.betsP ||= loadBets1().finally(()=>{ S.betsP = null; }); }
async function loadBets1(){
  const [b, p, cv, , sw] = await Promise.all([sb.rpc('get_my_bets', { p_player: pid }), sb.rpc('get_my_parlays', { p_player: pid }), sb.rpc('get_cash_values', { p_player: pid }), loadBots(), sb.rpc('get_my_swings', { p_player: pid })]);
  if (b.error) return toast(b.error.message);
  if (!sw.error) X.sw = Object.fromEntries((sw.data || []).map(v=>[(v.kind==='p' ? 'p' : '')+v.id, v]));
  S.cash = new Map((cv.data || []).map(v=>[String(v.id), v]));
  // a cashed-out bet is a tie in every record (isW, isL, tally). Its status here only says whether it made or lost money; x.cashed marks it
  const norm = x => x.status==='cashed' ? { ...x, cashed:true, status: Number(x.payout) >= Number(x.stake) ? 'won' : 'lost' } : x;
  const parlays = (p.data || []).map(x=>norm({ ...x, id: 'p'+x.id, legs: x.legs || [] }));
  S.bets = [...b.data.map(norm), ...parlays].sort((x,y)=>new Date(y.created_at)-new Date(x.created_at));
  setTimeout(()=>ciLoad(), 0);
  const lids = [...new Set(S.bets.filter(x=>isLive(x) && x.outcome_id && x.status==='pending').map(x=>x.outcome_id))].slice(0, 300);
  if (lids.length){ const r = await sb.from('outcomes').select(LIVE_COLS).in('id', lids); S.liveO = new Map((r.data || []).map(o=>[o.id, o])); }
  // 1C: bets that settled since you last had the app open (not ones you cashed out yourself): a recap, once
  { const sk = 'betsim_settled_'+pid, sp = store.get(sk), done = S.bets.filter(x=>['won','lost','void'].includes(x.status) && !x.cashed);
    if (sp != null && S.recapArm){ const seen = new Set(JSON.parse(sp)), fresh = done.filter(x=>!seen.has(String(x.id))).slice(0, 12);
      if (fresh.length){ S.recapQ = fresh; S.recapI = 0; const go = () => (!S.booted || $('#loginDlg')?.classList.contains('open') || $('#slip')?.classList.contains('open')) ? setTimeout(go, 700) : recapCard(); setTimeout(go, 900); } }
    S.recapArm = false; store.set(sk, JSON.stringify(done.slice(0, 600).map(x=>String(x.id)))); }
  const key = 'betsim_won_'+pid, prev = store.get(key), won = S.bets.filter(x=>x.status==='won' && !x.cashed);
  let cheered = false;
  if (prev != null){ const seen = new Set(JSON.parse(prev)), fresh = won.filter(x=>!seen.has(String(x.id)));
    if (fresh.length){ cheered = true; celebrate(fresh.reduce((a,x)=>a+Number(x.payout)-Number(x.stake),0), fresh.length); } }
  store.set(key, JSON.stringify(won.slice(0,400).map(x=>String(x.id))));
  // losses and refunds get a sound only (no message), and never on top of a win
  const key2 = 'betsim_done_'+pid, prev2 = store.get(key2), done = S.bets.filter(x=>(x.status==='lost'||x.status==='void') && !x.cashed);
  if (prev2 != null && !cheered){ const seen = new Set(JSON.parse(prev2)), fresh = done.filter(x=>!seen.has(String(x.id)));
    if (fresh.length){ sfx(fresh.some(x=>x.status==='lost') ? 'loss' : 'refund'); if (fresh.some(x=>x.status==='lost')) buzz('lost'); } }
  store.set(key2, JSON.stringify(done.slice(0,400).map(x=>String(x.id))));
  try { achCheck(cheered ? 3000 : 0); } catch (e) { console.warn(e); }   // after a win message, not over it
  checkKickoffs(!S.kicked);
}
async function loadOutcomes(matchId){
  const { data, error } = await pages(()=>sb.from('outcomes').select(OUT_COLS).eq('match_id', matchId).eq('active', true).order('id'));
  if (error) toast(error.message);
  index(data);
  return data;
}
async function openGame(id){
  S.game = S.matches.find(m=>m.id===id) || (await sb.from('matches').select('*').eq('id',id).maybeSingle()).data;
  if (!S.game) { location.hash=''; return; }
  S.cat = isLiveGame(S.game) ? 'Game' : S.wantCat || 'Popular'; S.wantCat = null; S.q=''; S.expanded=new Set(); S.gameLoading=true; S.gameNote=''; S.ladTeam=null; S.lchart=null;
  S.hist = []; S.outs = []; roomPeek(S.game);
  if (gf(S.game)){ morph(()=>{ render(); window.scrollTo(0,0); }, document.querySelector(`[data-gid="${id}"]`)); return gfOpen(id); }
  if (ck(S.game)){ morph(()=>{ render(); window.scrollTo(0,0); }, document.querySelector(`[data-gid="${id}"]`)); return ckOpen(id); }
  if (tn(S.game)){ morph(()=>{ render(); window.scrollTo(0,0); }, document.querySelector(`[data-gid="${id}"]`)); return tnOpen(id); }
  morph(()=>{ render(); window.scrollTo(0,0); }, document.querySelector(`[data-gid="${id}"]`));
  sb.from('line_history').select('market_key,label,point,price,at').eq('match_id', id).order('at').order('id').then(r=>{ if (!r.error && S.game?.id===id){ S.hist = r.data; render(); } });
  if (isLiveGame(S.game)){
    S.outs = await loadLive(id); S.gameLoading=false; render();
    await Promise.all([liveBox(S.game), liveChartLoad(), liveProps(S.game)]);
    if (S.game?.id===id){ const vk = viewKey(); S.outs = await loadLive(id); if (S.game?.id===id) softRender(vk); }
    return;
  }
  S.outs = await loadOutcomes(id); render();
  formLoad([id]).then(ch=>{ if (ch && S.game?.id===id) render(); });
  if (!started(S.game) && !soc(S.game) && !uf(S.game)){ // soccer's and UFC's prices are kept fresh by their own functions
    const { data, error } = await sb.functions.invoke('sync-nfl', { body: { action:'event', match_id:id } });
    if (S.game?.id !== id) return;
    if (error) S.gameNote = 'Couldn’t refresh all markets right now — showing the latest saved odds.';
    else if (data?.skipped === 'daily budget reached' || data?.skipped === 'monthly quota reserve')
      S.gameNote = S.outs.length > 20 ? `Odds refresh limit reached for today — props last updated ${data.updated_at?ago(data.updated_at):'earlier'}.` : 'Player props for this game will load once today’s odds refresh limit resets.';
    else if (data?.ok) S.outs = await loadOutcomes(id);
    if (data?.updated_at) S.game.props_updated_at = data.updated_at;
  }
  S.gameLoading=false; render();
}

