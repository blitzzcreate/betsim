'use strict';
// My Bets: the Strategy Lab. A player writes a betting rule and sees it replayed over past games at the prices that were on the board.
// The replay itself runs in the database (run_strategy, supabase/sql/strategy_lab.sql); js/lab-rule.js reads and words the rule.
// Loaded the first time the lab is opened (see load.js). Addresses: #lab (home), #lab-new (the builder), #lab-run (a rule not saved yet), #lab-<id>.
const LB = { who:null, sports:null, list:null, err:'', text:'', rule:null, hand:{}, off:new Set(), parse:null, id:null, res:null, busy:false, fail:'', seq:0, memo:new Map(), saved:{}, dim:null, scrub:null };
const LAB_MIN = 20, LAB_FEW = 50, LAB_FAIR = 200;   // games a sport needs to be offered; bets before a result says anything at all, and before it says much
const labNames = () => (LB.sports || []).map(x => [x.sport_key, SPORTS[sportOfKey(x.sport_key)]?.label || x.sport_key.replace(/^[a-z]+_/, '').toUpperCase()]);
const labTeams = () => LB.teams ||= LB.sports && Object.fromEntries(LB.sports.map(x => [x.sport_key, [...new Set(x.teams || [])].sort()]));   // teams with a finished game
const labSp = k => labSport(k, labNames());
const labPct = v => (v > .0005 ? '+' : v < -.0005 ? '−' : '') + (Math.abs(v)*100).toFixed(1) + '%';
const labRec = s => `${s.w}–${s.l}` + (s.p ? `–${s.p}` : '');
const labRet = s => Number(s.staked) ? Number(s.profit)/Number(s.staked) : 0;
const labSize = n => n < LAB_FEW ? ['Too few bets to read', 'low'] : n < LAB_FAIR ? ['Still a small sample', ''] : ['Enough bets to read', 'ok'];
const labInfo = k => { const L = LB.sports; if (!L) return null; const t = m => k === 'all' ? L.reduce((a, x) => a + Number(x[m]), 0) : Number(L.find(x => x.sport_key === k)?.[m] || 0); return { spreads:t('spreads'), h2h:t('h2h'), totals:t('totals'), crowd:t('crowd') }; };
const labStats = k => LB.who?.[k]?.stats || {};
const labOffered = () => (LB.sports || []).filter(x => Number(x.games) >= LAB_MIN);
const labFull = r => labFix(r, labInfo(r.sport));
const labFrom = () => { const d = (LB.sports || []).map(x => x.first).sort()[0]; return d ? new Date(d).toLocaleDateString(undefined, { month:'short', day:'numeric', year:'numeric' }) : ''; };
const LAB_X = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
// the bots' rules (roster_profiles.sql). They bet on every sport, up to a day before the start; the crowd bot in the last hour
const LAB_TPL = [['fav', 'Favourites', 'All sports, favourites to win, 24 hours before the start'], ['dog', 'Underdogs', 'All sports, underdogs to win, 24 hours before the start'], ['over', 'Overs', 'All sports, overs, 24 hours before the start'],
  ['home', 'Home teams', 'All sports, home teams on the spread, 24 hours before the start'], ['fade', 'Fade the public', 'All sports, fade the public']];

const labGo = at => { const h = at ? 'lab-' + at : 'lab'; if (location.hash === '#' + h) route(); else location.hash = h; };
async function labCall(fn, args){
  const { data, error } = await sb.rpc(fn, args);
  if (error) throw new Error(error.code === 'P0001' ? error.message : 'Couldn’t reach the lab. Check your connection and try again.'); // P0001: a sentence written for the player
  return data;
}
async function labLoad(){
  if (LB.loading) return; LB.loading = true; LB.err = '';
  try {
    const [sp, list, who] = await Promise.all([LB.sports || labCall('get_lab_sports', {}), labCall('get_strategies', { p_player: pid }), LB.who || labCall('get_lab_players', {}).catch(() => null)]); // without the players the rest still works
    LB.sports = sp; LB.who = who; LB.list = list;
    if (!LB.rule) labStart('');
  } catch (e) { LB.err = e.message; }
  LB.loading = false; LB.at = Date.now();
  if (S.tab==='bets' && S.bview==='lab') render();
  // new games have finished since: bring the saved ones up to date, one at a time
  for (const s of LB.list || []) if (!(Date.now() - new Date(s.ran_at) < 12*36e5)){
    try { const r = await labCall('run_strategy', { p_player: pid, p_id: s.id }); LB.saved[s.id] = r; s.summary = r; s.ran_at = new Date().toISOString(); } catch { break; }
    if (S.tab==='bets' && S.bview==='lab' && !S.labAt) softRender(viewKey()); }
}

function renderLab(){
  if (!location.hash.startsWith('#lab')) history.replaceState(null, '', '#lab' + (S.labAt ? '-' + S.labAt : ''));
  if (LB.list == null ? !LB.err : !S.labAt && Date.now() - LB.at > 6e5) labLoad();
  if (LB.err && !LB.list) return labHead('') + `<div class="empty"><b>The lab isn’t loading</b>${esc(LB.err)}<br><button class="btn ghost" data-lb="retry">Try again</button></div>`;
  if (!LB.list) return bones('cards', 'Loading the lab…');
  labKeep(); queueMicrotask(()=>{ const c = $('#chips'), on = c.querySelector('.on'); if (on && on.offsetLeft + on.offsetWidth > c.scrollLeft + c.clientWidth) c.scrollLeft = on.offsetLeft - 18; });
  return S.labAt==='new' ? labBuilder() : S.labAt==='run' ? labResults(null) : S.labAt ? labResults(Number(S.labAt)) : labHome();
}
// a redraw of the whole screen puts the cursor back where it was
function labKeep(){
  const a = document.activeElement; if (!a || !/^lab/.test(a.id || '')) return;
  const id = a.id, p = a.type==='text' || a.tagName==='TEXTAREA' ? [a.selectionStart, a.selectionEnd] : null;
  queueMicrotask(()=>{ const n = document.getElementById(id); if (!n || n===a) return; n.focus({ preventScroll:true }); if (p) n.setSelectionRange(...p); });
}
const labHead = back => `<button class="back lbback" data-lb="${back ? 'home' : 'out'}">‹ ${back ? 'Lab' : 'My Bets'}</button>`;

// ----- home -----
function labHome(){
  const L = LB.list, crowd = labInfo('all').crowd, n = labOffered().reduce((a, x) => a + Number(x.games), 0);
  const rows = L.map(s => { const m = s.summary, r = m ? labRet(m) : 0;
    return `<button class="card lbrow" data-lb="open" data-id="${s.id}"><span class="t"><b>${esc(s.name)}</b><small>${esc(labSp(s.rule.sport))}${m ? ` · ${nb(Number(m.n))}${Number(m.n) ? ' · ' + labRec(m) : ''}` : ''}</small>${m && Number(m.n) < LAB_FEW ? '<i class="lbfew">Too few bets to read</i>' : ''}</span>
      ${m?.spark?.length > 2 ? ySpark(m.spark.map(Number), 'sign', 0, 64, 30) : ''}<span class="r">${m && Number(m.n) ? `<b class="cond ${cls(r)}">${labPct(r)}</b><small>per $ bet</small>` : '<small>No bets</small>'}</span></button>`; }).join('');
  return labHead('') + `<p class="lblead">Write a rule, and the lab replays it over every finished game with a recorded price.${n ? ` ${n.toLocaleString()} games so far, since ${esc(labFrom())}.` : ''}</p>
    <button class="btn" data-lb="new">+ New strategy</button>
    <h2 class="lbh">Your strategies</h2>${rows || '<div class="card"><p class="lbnone">None saved yet. Write one, or start from a bot’s rule below.</p></div>'}
    <h2 class="lbh">Start from a bot’s rule</h2><div class="cchips lbtpl">${LAB_TPL.map(([k, t]) => `<button data-lb="tpl" data-k="${k}" ${k==='fade' && !crowd ? 'disabled aria-describedby="labNoCrowd"' : ''}>${t}</button>`).join('')}</div>
    ${crowd ? '' : '<p class="ifoot" id="labNoCrowd">Fade the public needs games where at least 5 players bet the spread and 60% agreed. None has reached that yet, so there is nothing to replay.</p>'}
    <p class="ifoot">Results are estimates from past games at real recorded prices. They don’t predict the next one, and nothing here places a bet.</p>`;
}

// ----- the rule being written -----
// Start again: the words, then what was set by hand (kept until the words say otherwise)
function labStart(text, hand = {}, id = null){ const best = labOffered()[0]; Object.assign(LB, { base: labOffered().some(x => x.sport_key===SPORTS[S.sport]?.key) ? SPORTS[S.sport].key : best?.sport_key || 'all', hand:{ ...hand }, id, res:null, fail:'', parse:null }); LB.off.clear(); labRead(text); }
function labRead(text){
  // a different sentence is a new rule: what was tapped for the old one goes with it (not while a saved one is being edited)
  const had = LB.text.toLowerCase().match(/[a-z]{3,}/g) || [], now = new Set(text.toLowerCase().match(/[a-z]{3,}/g) || []); if (!LB.id && had.length && !had.some(w => now.has(w)) && (now.size || !text.trim())){ LB.hand = {}; LB.off.clear(); }
  const was = LB.parse?.rule || {}, p = labParse(text, labNames(), new Date(), labTeams(), LB.who); LB.text = text; LB.parse = p;
  const have = p.rule.sport === undefined || p.rule.sport === 'all' || labInfo(p.rule.sport).spreads + labInfo(p.rule.sport).h2h + labInfo(p.rule.sport).totals > 0;
  if (!have){ p.notes.push(`There are no finished ${labSp(p.rule.sport)} games with recorded prices yet.`); p.parts = p.parts.filter(x => x.k!=='sport'); delete p.rule.sport; }
  if (p.rule.crowd && !labInfo('all').crowd){ p.notes.push('No game has had enough players on it to say which side the public took, so that part was left out.'); p.parts = p.parts.filter(x => x.k!=='crowd'); delete p.rule.crowd; }
  // a tap holds until the words change what they say about the same thing; a side named anew replaces a side tapped before
  const news = Object.keys(p.rule).filter(k => JSON.stringify(p.rule[k]) !== JSON.stringify(was[k])), let_ = k => { delete LB.hand[k]; LB.off.delete(k); };
  news.forEach(let_); if (news.some(k => /role|venue|pick/.test(k))) ['role', 'venue', 'pick'].forEach(let_); if (news.some(k => /^(stat|players)$/.test(k))) ['stat', 'players', 'market', 'at', 'pick'].forEach(let_); if (news.includes('market')) let_('line');
  if (news.some(k => /^(team|opp|sport)$/.test(k))) ['team', 'opp', 'sport'].forEach(let_); // a team comes with its sport
  LB.rule = labFull({ sport:LB.base, ...LB.hand, ...p.rule, ...Object.fromEntries([...LB.off].map(k => [k, LB.hand[k]])) });
  if (p.rule.market && p.rule.market!=='prop' && !LB.off.has('market') && LB.rule.market !== p.rule.market){ p.notes.push(`${labSp(LB.rule.sport)} has no recorded ${({ spreads:'spreads', h2h:'winner prices', totals:'totals' })[p.rule.market]}, so this uses the ${LAB_MK[LB.rule.market].toLowerCase()}.`); p.parts = p.parts.filter(x => x.k!=='market' && x.k!=='line'); }
  if (p.rule.rest && !LB.off.has('rest') && !LB.rule.rest) p.notes.push('Days off can only be counted for an NFL, NBA or NHL team.');
  if (p.rule.venue && LAB_NOHOME.test(LB.rule.sport)) p.notes.push('Nobody plays at home in this sport.');
  if (!p.wait) p.parts = p.parts.filter(x => x.k in LB.rule);
}
// a tap on a control
function labSet(patch){
  if (patch.market && patch.market!==LB.rule.market){ patch = { ...patch, line:null, move:null, at:null }; if (patch.market==='prop'){ const sport = labStatList(LB.rule.sport).length ? LB.rule.sport : labOffered().map(x => x.sport_key).find(k => labStatList(k).length); if (!sport) return toast('No finished games to replay props over yet'); patch = { ...patch, sport, stat:labStatList(sport)[0], role:null, venue:null, pick:null }; } }
  if (patch.stat && patch.stat!==LB.rule.stat) patch = { ...patch, at:null, line:null, ...(labKind(patch.stat)===labKind(LB.rule.stat || 'totals') ? {} : { role:null, venue:null, pick:null }) };
  if (patch.sport && patch.sport!==LB.rule.sport) patch = { ...patch, team:null, opp:null, players:null, absent:null, ...(LB.rule.market==='prop' && patch.sport!=='all' && labStatList(patch.sport).includes(LB.rule.stat) ? {} : LB.rule.market==='prop' ? { stat:labStatList(patch.sport)[0] || null, at:null, line:null } : {}) };
  for (const [k, v] of Object.entries(patch)){ LB.off.add(k); LB.hand[k] = v; }
  LB.rule = labFull({ ...LB.rule, ...patch });
  labDrawCtl(); labRun();
}
// Something is still missing from the words, and no tap has filled it in: say so instead of showing a graph of something else
const labWait = () => LB.parse?.wait && !LB.off.size && LB.text.trim() ? LB.parse.wait : '';
const labDrawSaid = () => { const el = $('#labSaid'); if (el) el.innerHTML = labSaid(); };
const labDrawCtl = () => {
  const el = $('#labCtl'), a = document.activeElement, id = a && el?.contains(a) ? a.id : '', key = !id && a && el?.contains(a) ? JSON.stringify({ ...a.dataset }) : '';
  labDrawSaid(); if (!el) return; el.innerHTML = labCtl();
  const n = id ? document.getElementById(id) : key ? [...el.querySelectorAll('button')].find(b => JSON.stringify({ ...b.dataset })===key) : null; if (id || key) (n || el.querySelector('#labAdd button') || el.querySelector('button'))?.focus({ preventScroll:true });
};
function labSaid(){
  const p = LB.parse, said = p.parts.filter(x => !LB.off.has(x.k) && (labWait() || x.k in LB.rule));
  if (!LB.text.trim()) return '<p class="ifoot">Say it however you like: “Seahawks spread after a loss”, “Jaxon Smith-Njigba over receiving yards”, “LeBron 25+ points at home”, “NBA first quarter unders”. Or tap the choices below.</p>';
  return (said.length ? `<div class="lbsaid"><small>Understood</small>${said.map(x => `<span>${esc(x.t)}</span>`).join('')}</div>` : '')
    + (p.unknown.length ? `<div class="lbsaid no"><small>Not understood</small>${p.unknown.map(x => `<span>${esc(x)}</span>`).join('')}</div>` : '')
    + p.notes.map(x => `<p class="lbnote">${esc(x)}</p>`).join('') + (!said.length && !p.unknown.length && !p.notes.length ? '<p class="ifoot">Changed below since you typed it.</p>' : '')
    + (p.unknown.length ? '<p class="ifoot">Words that weren’t understood don’t change the result.</p>' : '');
}
function labBuilder(){
  queueMicrotask(()=>labRun(0));
  return labHead('Lab') + `<h2 class="lbh first">${LB.id ? 'Edit strategy' : 'New strategy'}</h2>
    <div class="card"><label class="gcap" for="labText">YOUR RULE, IN PLAIN WORDS</label><textarea class="xin" id="labText" rows="2" maxlength="300" placeholder="Jaxon Smith-Njigba over receiving yards" autocapitalize="sentences" spellcheck="false">${esc(LB.text)}</textarea><div id="labSaid" aria-live="polite">${labSaid()}</div></div>
    <div class="card" id="labLive">${labLive()}</div>
    <div id="labCtl">${labCtl()}</div>
    <button class="btn" data-lb="run">Run it</button>
    <p class="ifoot">Estimates from past games at real recorded prices. Nothing here places a bet.</p>`;
}
const labSeg = (label, items, on, k) => `<div class="seg" role="group" aria-label="${label}">${items.map(([v, t, dis]) => `<button data-lb="set" data-k="${k}" data-v="${v}" class="${on===v ? 'on' : ''}" aria-pressed="${on===v}" ${dis ? 'disabled' : ''}>${t}</button>`).join('')}</div>`;
const labSel = (id, label, opts, val) => `<label class="ichip lbsel"><select id="${id}" aria-label="${label}">${opts.map(([v, t]) => `<option value="${esc(v)}"${String(v)===String(val) ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
const labIn = (id, label, val, ph = 'any') => `<input class="xin lbnum" id="${id}" type="number" inputmode="decimal" step="0.5" min="0" max="500" placeholder="${ph}" value="${val ?? ''}" aria-label="${label}">`;
const LAB_PRICES = [1.1, 1.2, 1.25, 1.333, 1.4, 1.5, 1.667, 1.8, 1.909, 2, 2.1, 2.25, 2.5, 3, 3.5, 4, 5, 7.5, 11];
const LAB_BY = [.5, 1, 1.5, 2, 3, 4, 5, 7, 10], LAB_RESTS = [['0,0', 'none (back to back)'], ['1,', '1 day or more'], ['2,', '2 days or more'], ['3,', '3 days or more'], [',1', '1 day or fewer']];
const labWith = (list, v) => v == null || list.includes(v) ? list : [...list, v].sort((a, b) => a - b);
// the markets of a sport that can be replayed: the players' own (the ones with results on record), then the parts of a game
function labStatList(k){
  const g = labGroup(k), st = labStats(k); if (!g || !LB.who?.[k]) return [];
  const mine = [...new Set([...LAB_STATS.filter(x => x[0]===g && labIsPl(x[1])).map(x => x[1]), 'player_tds_over'])].filter(x => st[x]).sort((a, b) => st[b] - st[a]), per = k==='basketball_ncaab' ? ['h1', 'h2'] : g===LAB_ICE ? ['p1', 'p2', 'p3'] : g===LAB_MLB ? ['1st_5_innings'] : ['h1', 'h2', 'q1', 'q2', 'q3', 'q4'];
  return [...mine, 'team_totals', ...per.flatMap(p => ['spreads', 'h2h', 'totals', ...(g===LAB_MLB ? [] : ['team_totals'])].map(b => `${b}_${p}`)), ...(g===LAB_ICE ? per.map(p => 'h2h_3_way_' + p) : []), 'odd_even', ...(g===LAB_FB || g===LAB_BB ? ['overtime'] : []), ...(g===LAB_FB ? ['total_tds', 'longest_td_yds', 'total_td_yds', 'first_team_to_score', 'last_team_to_score'] : [])];
}
const LAB_WHEN = { days:[['0', 'Sundays'], ['1', 'Mondays'], ['2', 'Tuesdays'], ['3', 'Wednesdays'], ['4', 'Thursdays'], ['5', 'Fridays'], ['6', 'Saturdays'], ['0,6', 'weekends'], ['1,2,3,4,5', 'weekdays']], time:[['0,18', 'before 6 pm ET'], ['18,24', '6 pm ET or later'], ['20,24', '8 pm ET or later'], ['22,24', '10 pm ET or later']] };
function labCtl(){
  const r = LB.rule, prop = r.market==='prop', kind = prop ? labKind(r.stat) : '', info = labInfo(r.sport), tot = r.market==='totals' || prop && kind!=='side', side = tot ? r.pick : r.role || r.venue || '', homeOk = !LAB_NOHOME.test(r.sport);
  const sports = [['all', 'All sports'], ...labOffered().map(x => [x.sport_key, labSp(x.sport_key)])]; if (!sports.some(x => x[0]===r.sport)) sports.push([r.sport, labSp(r.sport)]);
  const row = (k, name, body) => `<div class="lbcond"><div class="w"><span>${name}</span><div>${body}</div></div><button data-lb="drop" data-k="${k}" aria-label="Remove condition: ${esc(name)}">${LAB_X}</button></div>`;
  const pr = (id, label, v) => labSel(id, label, [['', 'any'], ...labWith(LAB_PRICES, v).map(x => [x, fmtOdds(x)])], v ?? '');
  const own = prop && kind!=='side' && (labIsPl(r.stat) || /^team_totals/.test(r.stat)); // a bet on a player's or a team's number still has a team
  const on = [], add = [], has = (k, name, body, ok = true) => { if (r[k]!=null) on.push(row(k, name, body())); else if (ok) add.push([k, name]); };
  const T = labTeams()?.[r.sport] || [], who = homeOk ? 'Team' : 'Player', tm = (id, label, v) => labSel(id, label, (v && !T.includes(v) ? [v, ...T] : T).map(x => [x, x]), v);
  has('team', who, () => tm('labTeam', who, r.team), T.length > 0); has('opp', 'Playing against', () => tm('labOpp', 'Playing against', r.opp), T.length > 0);
  if (own) has('role', 'His team is'.replace('His', labIsPl(r.stat) ? 'His' : 'The'), () => labSel('labRole', 'Favourite or underdog', [['fav', 'the favourite'], ['dog', 'the underdog']], r.role));
  if (own || !tot && r.role) has('venue', own ? 'Playing' : 'Team is', () => labSel('labVenue', 'Home or away', [['home', 'at home'], ['away', 'away']], r.venue), homeOk);
  if (prop && (kind==='ou' || /^spreads/.test(r.stat))) has('at', 'Exact line', () => labIn('labAtN', 'Bet at', r.at, '')); 
  if (prop ? kind==='ou' && r.at==null || /^spreads/.test(r.stat) && r.at==null : r.market!=='h2h') has('line', prop && kind==='ou' ? 'Main line is' : tot ? 'Total is' : 'Spread size', () => `${labIn('labLineA', 'From', r.line?.[0])}<i>to</i>${labIn('labLineB', 'To', r.line?.[1])}`);
  has('price', 'Price', () => pr('labPriceA', 'Shortest price', r.price?.[0]) + '<i>to</i>' + pr('labPriceB', 'Longest price', r.price?.[1]));
  if (!prop) has('move', tot ? 'Total moved' : r.market==='h2h' ? 'Chance moved' : 'Line moved', () => labSel('labMoveD', 'Which way', tot ? [['down', 'down'], ['up', 'up']] : [['for', 'towards them'], ['against', 'against them']], r.move.dir) + labSel('labMoveB', 'By at least', labWith(LAB_BY, r.move.by).map(x => [x, r.market==='h2h' ? `${x}% or more` : `${x}+ point${x===1 ? '' : 's'}`]), r.move.by));
  if (!tot) has('rest', 'Days off', () => { const v = r.rest.map(x => x ?? '').join(','); return labSel('labRest', 'Days off before the game', LAB_RESTS.some(x => x[0]===v) ? LAB_RESTS : [...LAB_RESTS, [v, labRest(r)]], v); }, LAB_REST.includes(r.sport));
  if (r.market==='spreads') has('crowd', 'Most players are', () => labSel('labCrowd', 'Players’ share', [['fade', 'on the other side'], ['with', 'on this side']], r.crowd), info.crowd > 0);
  const pk = (k, id, name, opts, v, t) => has(k, name, () => labSel(id, name, opts.some(x => x[0]===v) ? opts : [...opts, [v, t]], v));
  pk('days', 'labDays', 'Played on', LAB_WHEN.days, r.days?.join(), r.days && labDays(r)); pk('time', 'labTime', 'Starts', LAB_WHEN.time, r.time?.map(x => x ?? '').join(), r.time && labTime(r));
  if (!tot || own) has('after', 'Last game', () => labSel('labAfter', 'The team’s last game', [['w', 'they won'], ['l', 'they lost']], r.after));
  if (r.market!=='totals') has('gt', 'Game total', () => `${labIn('labGtA', 'From', r.gt?.[0])}<i>to</i>${labIn('labGtB', 'To', r.gt?.[1])}`);
  if (r.absent) has('absent', 'Without', () => `<b>${esc(r.absent.name)}</b>`);
  const stats = labStatList(r.sport), men = labMen(r), folk = prop && labIsPl(r.stat) ? LB.who?.[r.sport]?.players || [] : [], mv = (r.players || []).join('|');
  const hrs = labWith([0, 1, 3, 6, 12, 24, 48], r.hours).map(h => [h, labHours(h)]), today = new Date().toLocaleDateString('en-CA');
  return `<div class="card"><div class="gcap">BET ON</div><div class="cchips lbsp" data-keepx role="group" aria-label="Sport">${sports.map(([k, t]) => `<button data-lb="set" data-k="sport" data-v="${esc(k)}" class="${r.sport===k ? 'on' : ''}" aria-pressed="${r.sport===k}">${esc(t)}</button>`).join('')}</div>
      ${labSeg('Market', [['spreads', 'Spread', !info.spreads], ['h2h', 'Winner', !info.h2h], ['totals', 'Total', !info.totals], ['prop', 'Props', !LB.who]], r.market, 'market')}
      ${prop ? `<div class="lbset"><span>Bet on</span><div>${labSel('labStat', 'What to bet on', (stats.includes(r.stat) ? stats : [r.stat, ...stats]).map(x => [x, labStatName(x, r.sport)]), r.stat)}</div></div>${folk.length ? `<div class="lbset"><span>Player</span><div>${labSel('labMan', 'Player', [['', 'Every player'], ...(men.length && !folk.includes(mv) ? [[mv, labList(men)]] : []), ...folk.map(x => [x, x])], mv)}</div></div>` : ''}` : ''}
      ${prop && kind==='yn' ? labSeg('Side', /^odd_even/.test(r.stat) ? [['yes', 'Odd'], ['no', 'Even']] : [['yes', 'Yes'], ['no', 'No']], side, 'pick') : tot ? labSeg('Side', [['over', 'Over'], ['under', 'Under']], side, 'pick') : labSeg('Side', [['fav', 'Favourite'], ['dog', 'Underdog'], ...(homeOk ? [['home', 'Home'], ['away', 'Away']] : [])], side, 'side')}</div>
    <div class="card"><div class="gcap">ONLY WHEN</div>${on.join('') || `<p class="lbnone">Every ${tot && !prop ? 'total' : 'game'} counts. Add a condition to narrow it down.</p>`}
      ${r.move ? '<p class="ifoot">Counted from the line 4 hours after it was first recorded, because the first prices can be far off.</p>' : ''}${r.rest ? '<p class="ifoot">Counted from the games on record, so a team’s first one never matches.</p>' : ''}${r.crowd ? '<p class="ifoot">BetSim players, counted once in the last hour before the start, in games where at least 5 bet the spread and 60% agreed.</p>' : ''}
      ${add.length ? `<div class="cchips" id="labAdd">${add.map(([k, t]) => `<button data-lb="add" data-k="${k}">+ ${({ venue:'Home or away', crowd:'Players’ share', line: prop && kind==='ou' ? 'Main line between' : tot ? 'Total between' : '', days:'Day of the week', time:'Time of day', after:'After a win or loss', gt:'Game total', role:'Favourite or underdog', at:'Exact line' })[k] || t.replace(/ is$/, '')}</button>`).join('')}</div>` : ''}</div>
    <div class="card"><div class="lbset"><span>Stake</span><div>${labSel('labStakeK', 'Stake type', [['flat', '$ flat'], ['pct', '% of bankroll']], r.stake.kind)}<input class="xin lbnum" id="labStake" type="number" inputmode="decimal" min="${r.stake.kind==='pct' ? .1 : 1}" max="${r.stake.kind==='pct' ? 25 : 1000000}" step="${r.stake.kind==='pct' ? .5 : 1}" value="${r.stake.amount}" aria-label="Stake"></div></div>
      <div class="lbset"><span>Bet placed</span><div>${r.crowd || prop ? '<b>at the last price before the start</b>' : labSel('labHours', 'When the bet is placed', hrs, r.hours)}</div></div>
      <div class="lbset"><span>Games from</span><div><input class="xin lbdate" id="labFrom" type="date" max="${today}" value="${r.from || ''}" aria-label="First day of games"></div></div>
      <div class="lbset"><span>Games to</span><div><input class="xin lbdate" id="labTo" type="date" max="${today}" value="${r.to || ''}" aria-label="Last day of games"></div></div>
      <p class="ifoot">${r.stake.kind==='pct' ? `Starts from your starting bankroll, ${f$(sb0())}, and follows the results in the order the games started. ` : ''}Leave a date empty for everything on record${labFrom() ? `, from ${esc(labFrom())}` : ''}.</p></div>`;
}

// ----- the replay: a moment after the last change, newest answer wins -----
function labRun(wait = 350){
  const key = JSON.stringify(LB.rule), n = ++LB.seq; clearTimeout(LB.t); LB.fail = '';
  const show = r => { LB.res = r; LB.busy = false; LB.fail = ''; LB.scrub = null; labDrawLive(); };
  if (!labWait() && LB.memo.has(key)) return show(LB.memo.get(key));
  if (labWait()){ LB.busy = false; LB.res = null; return labDrawLive(); }
  LB.busy = true; labDrawLive();
  return new Promise(done => { LB.t = setTimeout(async () => {
    try { const r = await labCall('run_strategy', { p_player: pid, p_rule: JSON.parse(key) }); LB.memo.set(key, r); if (LB.memo.size > 30) LB.memo.delete(LB.memo.keys().next().value); if (n===LB.seq) show(r); }
    catch (e) { if (n===LB.seq){ LB.busy = false; LB.res = null; LB.fail = e.message; labDrawLive(); } }
    done(); }, wait); });
}
function labDrawLive(){ const el = $('#labLive'); if (el){ el.innerHTML = labLive(); el.classList.toggle('busy', LB.busy); el.setAttribute('aria-busy', LB.busy); } else if (S.tab==='bets' && S.bview==='lab' && S.labAt==='run') render(); }
function labLive(){
  const r = LB.res; if (labWait()) return `<p class="lbnone">${esc(labWait())}</p>`; if (LB.fail) return `<p class="lbnote">${esc(LB.fail)}</p>`;
  if (!r) return `<div class="bones"><small role="status">Replaying past games…</small><span class="sk" style="width:100%;height:150px"></span></div>`;
  const n = r.n, [say, c] = labSize(n);
  return `<div class="lbcount"><span role="status"><b class="cond">${n.toLocaleString()}</b> ${r.rule.market==='prop' ? `bet${n===1 ? '' : 's'} from ${r.games.toLocaleString()} priced game${r.games===1 ? '' : 's'}` : `of ${r.games.toLocaleString()} game${r.games===1 ? '' : 's'} match${n===1 ? 'es' : ''}`}</span><i class="lbfew ${c}">${say}</i></div>
    ${n ? labGraph(r, 150) + `<div class="lbsum"><b class="${cls(Number(r.profit))}">${labPct(labRet(r))} per $ bet</b><span>${labRec(r)} · ${signedMoney(r2(Number(r.profit)))} on ${f$(Number(r.staked))}</span></div>` : `<p class="lbnone">No finished game fits this rule. Try a wider range or fewer conditions.</p>`}
    ${LB.parse.unknown.length && !LB.off.size ? `<p class="lbnote">This leaves out ${LB.parse.unknown.map(x => `“${esc(x)}”`).join(' and ')}.</p>` : ''}${labSkips(r)}`;
}
const labSkips = r => [r.skipped && r.rule.market==='prop' ? `${nb(r.skipped)} left out: the player didn’t play, or there is no result on record.` : r.skipped ? `${r.skipped} game${r.skipped===1 ? ' was' : 's were'} skipped: no price was recorded for both sides at that time.` : '', r.capped ? `Only the newest ${r.rule.market==='prop' ? '3,000 bets were counted' : r.games.toLocaleString() + ' games were read'}.` : '', r.broke ? `The bankroll ran out with ${nb(r.broke)} to go.` : ''].filter(Boolean).map(t => `<p class="ifoot">${t}</p>`).join('');

// ----- graph: profit after each bet -----
function labSeries(r){ let a = 0; const A = [0]; for (const x of r.bets) A.push(a += Number(x[1])); return A; }
const LGW = 330;
function labGraph(r, H, scrub){
  const A = labSeries(r), n = A.length, all = [...A, 0], pad = Math.max((Math.max(...all) - Math.min(...all))*.08, .5), lo = Math.min(...all) - pad, hi = Math.max(...all) + pad;
  const X = j => 4 + j*(LGW - 10)/Math.max(1, n - 1), Yy = v => 8 + (hi - v)/(hi - lo)*(H - 16), every = Math.max(1, Math.ceil(n/400));
  const pts = v => v.map((q, j) => j % every && j!==n-1 ? '' : `${X(j).toFixed(1)},${Yy(q).toFixed(1)}`).filter(Boolean).join(' '), col = A[n-1] < 0 ? 'var(--danger)' : 'var(--accent-ink)', i = scrub ?? n - 1;
  const raw = (hi - lo)/4, mag = 10**Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map(q => q*mag).find(q => q >= raw), marks = []; for (let v = Math.ceil(lo/step)*step; v <= hi; v += step) if (Math.abs(v) > step/2) marks.push(v);
  return `<svg class="lbg" id="labG" viewBox="0 0 ${LGW} ${H}" role="img" aria-label="Profit after each of ${n - 1} bets. The strategy ends at ${esc(signedMoney(r2(A[n-1])))}.">
    ${marks.map(v => `<line x1="0" x2="${LGW}" y1="${Yy(v).toFixed(1)}" y2="${Yy(v).toFixed(1)}" stroke="var(--line)"/><text x="2" y="${(Yy(v) - 3).toFixed(1)}">${v > 0 ? '+' : '−'}$${labNum(Math.abs(v))}</text>`).join('')}
    <line x1="0" x2="${LGW}" y1="${Yy(0).toFixed(1)}" y2="${Yy(0).toFixed(1)}" stroke="var(--muted)" stroke-dasharray="3 5"/>
    <polyline points="${pts(A)}" fill="none" stroke="${col}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
    <line id="labGl" x1="${X(i)}" x2="${X(i)}" y1="4" y2="${H - 4}" stroke="var(--text)" opacity="${scrub==null ? 0 : 1}"/><circle id="labGa" cx="${X(i)}" cy="${Yy(A[i])}" r="4.5" fill="${col}" stroke="var(--card)" stroke-width="2"/></svg>`;
}
const labAt = (r, i) => { const A = labSeries(r), x = r.bets[i-1]; return i ? `Bet ${i}, ${new Date(x[0]*1000).toLocaleDateString(undefined, { month:'short', day:'numeric' })}: ${signedMoney(r2(A[i]))}` : 'Before the first bet: $0'; };

// ----- results -----
function labResults(id){
  let r, s = null;
  if (id){ s = LB.list.find(x => Number(x.id)===id); if (!s) return labHead('Lab') + '<div class="empty"><b>That strategy is gone</b>It may have been deleted.</div>';
    r = LB.saved[id]; if (!r){ if (LB.fetching!==id){ LB.fetching = id; LB.fail = ''; labCall('run_strategy', { p_player: pid, p_id: id }).then(d => { LB.saved[id] = d; s.summary = d; s.ran_at = new Date().toISOString(); }, e => { LB.fail = e.message; }).finally(() => { LB.fetching = LB.fail ? 'failed' + id : null; if (S.labAt===String(id)) render(); }); }
      if (LB.fetching==='failed' + id || LB.fail) return labHead('Lab') + `<div class="empty"><b>Couldn’t replay it</b>${esc(LB.fail)}<br><button class="btn ghost" data-lb="again">Try again</button></div>`;
      return labHead('Lab') + bones('chart', 'Replaying past games…'); } }
  else { r = LB.res; if (!r && !LB.busy && !LB.fail) queueMicrotask(()=>labRun(0));
    if (!r || LB.busy) return labHead('Lab') + (LB.fail ? `<div class="empty"><b>Couldn’t replay it</b>${esc(LB.fail)}<br><button class="btn ghost" data-lb="edit">Edit the rule</button></div>` : bones('chart', 'Replaying past games…')); }
  LB.shown = r; const u = r.rule, name = s ? s.name : labName(u), n = r.n, ret = labRet(r), d = t => new Date(t).toLocaleDateString(undefined, { month:'short', day:'numeric', year:'numeric' });
  const conds = ['players', 'team', 'opp', 'role', 'venue', 'pick', 'line', 'price', 'move', 'rest', 'crowd', 'at', 'days', 'time', 'gt', 'after', 'absent'].filter(k => u[k]!=null).map(k => labSay(k, u, labNames()));
  const top = `<div class="lbtop"><small>${esc([labSp(u.sport), u.market==='prop' ? labStatName(u.stat, u.sport) : LAB_MK[u.market], labStake(u.stake)].join(' · '))}</small><h2 class="cond">${esc(name)}</h2><p>${esc(conds.join(' · '))}</p><p>${n ? `${nb(n)}, ${n===r.bets.length ? `${d(r.bets[0][0]*1000)} to ${d(r.bets.at(-1)[0]*1000)}` : ''}, at the ${u.hours ? `price ${labHours(u.hours)}` : labHours(0)}` : `${r.games} games checked`}</p></div>`;
  const acts = `<div class="lbacts">${s ? '' : `<button class="btn" data-lb="save">${LB.id ? 'Save the changes' : 'Save this strategy'}</button>`}<button class="btn ${s ? '' : 'ghost'}" data-lb="edit">Edit the rule</button>${s ? '<div class="two"><button class="btn ghost" data-lb="rename">Rename</button><button class="btn ghost" data-lb="del">Delete</button></div>' : ''}</div>`;
  if (!n) return labHead('Lab') + top + `<div class="empty"><b>No bets to show</b>None of the ${r.games} finished games fits this rule.</div>${labSkips(r)}` + acts;
  const i = LB.scrub ?? n;
  return labHead('Lab') + top + `<div class="tiles"><div class="tile"><b${labRec(r).length > 7 ? ' class="long"' : ''}>${labRec(r)}</b><small>Won–lost${r.p ? '–refunded' : ''}</small></div><div class="tile"><b class="${cls(ret)}">${labPct(ret)}</b><small>Per $ bet</small></div><div class="tile"><b class="${cls(Number(r.profit))}">${signedMoney(r2(Number(r.profit)))}</b><small>On ${f$(Number(r.staked))} bet</small></div></div>
    ${n < LAB_FEW ? `<div class="card lbwarn"><b>Too few bets to read</b><p>With ${nb(n)}, one or two results decide which way this points. Treat it as a start, not an answer.</p></div>` : ''}
    <div class="card"><div class="gcap">PROFIT, BET BY BET</div>${labGraph(r, 170, LB.scrub)}<div class="lbscrub"><output id="labAt" for="labScrub">${labAt(r, i)}</output><input id="labScrub" type="range" min="0" max="${n}" value="${i}" aria-label="Go through the bets" aria-valuetext="${esc(labAt(r, i))}"></div>${labSkips(r)}</div>
    ${labLuck(r)}${labClose(r)}${labWhere(r)}${labLast(r)}${acts}
    <p class="ifoot">An estimate from past games. Real recorded prices only; nothing here is a prediction. A push or a tied game is a refund, and its stake still counts in the total bet.</p>`;
}
// What a rule with no edge does on the same bets: every bet wins as often as its two prices imply once the book's margin is taken out.
// Up to 600 bets are played out 4,000 times (the same way every time); beyond that the bell curve gives the same answer.
function labNoEdge(r){
  const L = r.bets.filter(x => x[3]!==0).map(x => ({ st:Number(x[2]), up:Number(x[2])*(Number(x[4]) - 1), q:Number(x[6]) })), T = Number(r.staked);
  if (!L.length || !T) return null;
  if (L.length > 600){ let m = 0, v = 0; for (const b of L){ m += b.q*b.up - (1 - b.q)*b.st; v += b.q*(1 - b.q)*(b.up + b.st)**2; } const sd = Math.sqrt(v); return { lo:(m - 1.96*sd)/T, hi:(m + 1.96*sd)/T }; }
  let z = 0x9e3779b9; const rnd = () => { z = z + 0x6D2B79F5 | 0; let t = Math.imul(z ^ z >>> 15, 1 | z); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0)/4294967296; };
  const N = 4000, out = new Float64Array(N); for (let k = 0; k < N; k++){ let p = 0; for (const b of L) p += rnd() < b.q ? b.up : -b.st; out[k] = p; } out.sort();
  return { lo:out[Math.floor(N*.025)]/T, hi:out[Math.ceil(N*.975) - 1]/T };
}
function labLuck(r){
  const e = r.edge ??= labNoEdge(r); if (!e) return '';
  const v = labRet(r), lo = Math.min(e.lo, v), hi = Math.max(e.hi, v), pad = (hi - lo)*.12 || .1, pos = q => ((q - lo + pad)/(hi - lo + 2*pad)*100).toFixed(1), P = q => labPct(q).replace(/\.\d/, m => Math.abs(q) >= .1 ? '' : m);
  const inside = v <= e.hi + 1e-9 && v >= e.lo - 1e-9, [t, s] = v > e.hi + 1e-9 ? ['Better than luck usually gives', `Yours is above that range. That is worth watching, not proof: try enough rules and about one in 40 lands up here by chance. See if it holds on new games.`]
    : v < e.lo - 1e-9 ? ['Worse than luck usually gives', 'Yours is below that range. Betting the other side isn’t a sure thing either: it pays the book’s margin too.'] : ['This could still be luck', 'Yours is inside that range.'];
  return `<div class="card lbluck ${inside ? 'in' : ''}"><h3>${t}</h3><p>A rule with no edge lands between ${P(e.lo)} and ${P(e.hi)} per $ on ${r.n===1 ? 'a bet like this' : `${r.n.toLocaleString()} bets at these prices`}, 19 times in 20. ${s}</p>
    <div class="lkm" role="img" aria-label="The no-edge range runs from ${P(e.lo)} to ${P(e.hi)}; this strategy is at ${labPct(v)}"><i class="band" style="left:${pos(e.lo)}%;width:${(pos(e.hi) - pos(e.lo)).toFixed(1)}%"></i><i class="dot" style="left:${pos(v)}%"></i></div>
    <div class="lbscale"><span style="left:${pos(e.lo)}%">${P(e.lo)}</span><span style="left:${pos(e.hi)}%">${P(e.hi)}</span></div><p class="ifoot">The dot is this strategy, at ${labPct(v)}. The range is an estimate: each bet wins as often as ${r.rule.market==='prop' && labKind(r.rule.stat)==='yn' && !/^(overtime|odd_even|btts)/.test(r.rule.stat) ? 'its price implies. Only one side of this market is usually priced, so the book’s margin can’t be taken out and a rule with no edge would really do a little worse' : 'the two sides’ prices imply, with the book’s margin taken out'}.</p></div>`;
}
function labClose(r){
  if (!r.rule.hours) return ''; const mk = r.rule.market, L = r.bets.filter(x => x[8]!=null); if (!L.length) return '';
  let up = 0, dn = 0, sum = 0; for (const x of L){ const p = Number(x[4]), cp = Number(x[8]), d = mk==='h2h' ? 0 : mk==='spreads' ? x[5] - x[9] : r.rule.pick==='over' ? x[9] - x[5] : x[5] - x[9]; sum += mk==='h2h' ? (1/cp - 1/p)*100 : d; const g = d || (Math.abs(p - cp) < .005 ? 0 : p - cp); if (g > 0) up++; else if (g < 0) dn++; }
  const a = sum/L.length, say = Math.abs(a) < .05 ? 'On average it came out level' : `On average it was ${Math.abs(a).toFixed(1)} ${mk==='h2h' ? 'percentage points of chance' : 'points'} ${a > 0 ? 'better' : 'worse'}`;
  return `<div class="card"><h3>Against the closing line</h3><p>Got a better ${mk==='h2h' ? 'price' : 'number'} than the last one before the start on <b>${Math.round(up/L.length*100)}%</b> of bets, and a worse one on <b>${Math.round(dn/L.length*100)}%</b>. ${say}.</p><p class="ifoot">Beating the close bet after bet is a better sign than wins and losses, because luck plays less of a part.</p></div>`;
}
function labDims(r){
  const u = r.rule, L = r.bets, sg = labSigned(u), D = {};
  const cut = (get, edges, name) => x => { const v = get(x); if (v==null) return null; const i = edges.findIndex(e => v < e); return [i < 0 ? edges.length : i, name(i < 0 ? edges.length : i)]; };
  if (u.market==='prop' && r.players?.length > 1) D.who = ['Player', x => x[13]==null ? null : [x[13], r.players[x[13]]]];
  if (u.sport==='all') D.sport = ['Sport', x => [x[10], labSp(r.sports[x[10]])]];
  if (u.market==='spreads'){ const big = L.some(x => Math.abs(x[5]) > 3), E = big ? [3, 6, 10] : [2], T = big ? [`Under ${sg}3`, `${sg}3 to ${sg}5.5`, `${sg}6 to ${sg}9.5`, `${sg}10 or more`] : [`${sg}1.5 or less`, `${sg}2 or more`]; D.line = ['Spread', cut(x => Math.abs(x[5]), E, i => T[i])]; }
  if (u.market==='totals' && u.sport!=='all' || u.market==='prop' && labKind(u.stat)==='ou' && u.at==null && L.some(x => x[5]!=null)){ const v = L.map(x => Number(x[5])).sort((a, b) => a - b), a = v[Math.floor(v.length/3)], b = v[Math.floor(v.length*2/3)]; if (a < b) D.line = [u.market==='prop' ? 'Line' : 'Total', cut(x => Number(x[5]), [a, b], i => [`Under ${labNum(a)}`, `${labNum(a)} to ${labNum(b - .5)}`, `${labNum(b)} or more`][i])]; }
  if (u.market==='h2h' || u.market==='prop' && labKind(u.stat)!=='ou' && !/^spreads/.test(u.stat)){ const E = [1.5, 2, 3], T = [`Shorter than ${fmtOdds(1.5)}`, `${fmtOdds(1.5)} to ${fmtOdds(1.99)}`, `${fmtOdds(2)} to ${fmtOdds(2.99)}`, `${fmtOdds(3)} or longer`]; D.price = ['Price', cut(x => Number(x[4]), E, i => T[i])]; }
  if (u.market!=='totals' && u.market!=='prop' && !u.role) D.role = ['Favourite or underdog', x => x[11]==null ? null : x[11] > 0 ? [0, 'Favourites'] : [1, 'Underdogs']];
  if (u.market!=='totals' && !u.venue && !LAB_NOHOME.test(u.sport)) D.venue = ['Home or away', x => x[12]==null ? null : x[12] ? [0, 'At home'] : [1, 'Away']];
  const wk = x => { const d = new Date(x[0]*1000); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return d.getTime(); }, long = L.length && L.at(-1)[0] - L[0][0] > 70*86400;
  D.when = [long ? 'Month' : 'Week', x => { const t = long ? new Date(new Date(x[0]*1000).getFullYear(), new Date(x[0]*1000).getMonth(), 1).getTime() : wk(x); return [t, long ? new Date(t).toLocaleDateString(undefined, { month:'short', year:'numeric' }) : 'From ' + new Date(t).toLocaleDateString(undefined, { month:'short', day:'numeric' })]; }];
  return Object.entries(D).map(([k, [t, f]]) => { const m = new Map(); for (const x of L){ const g = f(x); if (!g) continue; const q = m.get(g[0]) || m.set(g[0], { at:g[0], k:g[1], n:0, st:0, p:0 }).get(g[0]); q.n++; q.st += Number(x[2]); q.p += Number(x[1]); } return { k, t, G:[...m.values()].sort((a, b) => a.at - b.at) }; }).map(d => d.k==='who' ? { ...d, G:d.G.sort((a, b) => b.n - a.n || b.p - a.p).slice(0, 12) } : d).filter(d => d.G.length > 1);
}
function labWhere(r){
  const D = labDims(r); if (!D.length) return ''; const d = D.find(x => x.k===LB.dim) || D[0], mx = Math.max(...d.G.map(g => Math.abs(g.p/g.st)), .01), faded = d.G.some(g => few(g.n));
  return `<div class="card ins"><h3>Where it came from</h3>${D.length > 1 ? `<div class="idims" role="group" aria-label="Split by">${D.map(x => `<button class="ichip2 ${x===d ? 'on' : ''}" data-lb="dim" data-k="${x.k}" aria-pressed="${x===d}">${x.t}</button>`).join('')}</div>` : ''}
    ${d.G.map(g => { const v = g.p/g.st; return `<div class="ibar lbbar ${few(g.n) ? 'few' : ''}"><span class="l">${esc(g.k)}<small>${nb(g.n)}</small></span><span class="trk" aria-hidden="true"><i class="${v >= 0 ? 'pos' : 'neg'}" style="width:${(Math.abs(v)/mx*48).toFixed(1)}%"></i></span><b class="${cls(v)}">${labPct(v)}</b></div>`; }).join('')}
    <p class="ifoot">Return per $ bet.${faded ? ` Rows with fewer than ${IMIN} bets are faded: one result can flip them.` : ''} Picking out the best row afterwards is how lucky runs get mistaken for rules.</p></div>`;
}
const labLastSay = (x, u) => { const k = labKind(u.stat), n = labStatName(u.stat, u.sport), lo = n.charAt(0).toLowerCase() + n.slice(1), P = { over:'Over', under:'Under', yes:'Yes', no:'No' };
  return k==='side' ? `${x.label==='Draw' ? 'Draw' : nick(x.label)}${x.point!=null ? ' ' + (signed(Number(x.point)) || 'PK') : ''}, ${lo}` : k==='yn' ? (x.player ? `${x.player}, ${lo}${x.label==='no' ? ': no' : ''}` : `${n}: ${labPick(u).toLowerCase()}`) : `${x.player ? (/^team_totals/.test(u.stat) ? nick(x.player) : x.player) + ' ' : ''}${x.player ? x.label : P[x.label]} ${num(x.point)} ${lo}`; };
function labLast(r){
  const L = [...r.last].reverse().slice(0, 8);
  return `<div class="card"><h3>The latest bets it would have made</h3>${L.map(x => `<div class="crow"><span class="t"><b>${esc(r.rule.market==='prop' ? labLastSay(x, r.rule) : r.rule.market==='spreads' ? `${nick(x.label)} ${signed(Number(x.point)) || 'PK'}` : r.rule.market==='totals' ? `${x.label} ${num(x.point)}` : `${nick(x.label)} to win`)} <i>${fmtOdds(x.price)}</i></b><small>${esc(vs(x))}${x.val!=null ? ` · had ${num(x.val)}` : ''} · ${new Date(x.at).toLocaleDateString(undefined, { month:'short', day:'numeric' })}</small></span><span class="r"><b class="${x.res > 0 ? 'sw-ok' : x.res < 0 ? 'sw-no' : ''}">${x.res ? signedMoney(Number(x.profit)) : 'Refunded'}</b></span></div>`).join('')}</div>`;
}

// ----- save, rename, delete -----
function labAskName(kind){
  const s = LB.list.find(x => String(x.id)===(kind==='rename' ? S.labAt : String(LB.id))), v = s ? s.name : labName(LB.shown.rule);
  openDlg(`<h2 class="cond">${kind==='rename' ? 'RENAME' : 'SAVE STRATEGY'}</h2><label class="muted small" for="labNameIn">Name</label><input class="xin" id="labNameIn" type="text" maxlength="60" value="${esc(v)}"><button class="btn" data-lb="${kind==='rename' ? 'renameGo' : 'saveGo'}">Save</button><button class="btn ghost" id="dlg2Close" style="margin-top:8px">Cancel</button>`);
  $('#labNameIn').focus(); $('#labNameIn').select();
}
async function labSave(b, rename){
  const name = $('#labNameIn').value.trim(); if (!name) return toast('Give it a name');
  b.disabled = true;
  try {
    const at = rename ? Number(S.labAt) : LB.id, r = LB.shown, id = Number(await labCall('save_strategy', { p_player: pid, p_name: name, p_rule: rename ? null : r.rule, p_id: at }));
    if (!rename) LB.saved[id] = r;
    LB.list = await labCall('get_strategies', { p_player: pid }); closeDlg(); toast(rename ? 'Renamed' : 'Saved');
    if (rename) render(); else { LB.id = null; history.replaceState(null, '', '#lab-' + id); S.labAt = String(id); render(); }
  } catch (e) { toast(e.message); b.disabled = false; }
}
document.addEventListener('click', async e => {
  // another part of My Bets was picked: the address goes with it
  const v = e.target.closest('[data-bview]'); if (v?.dataset.bview==='lab'){ if (S.labAt) labGo(''); return; }
  if (v && location.hash.startsWith('#lab')){ history.replaceState(null, '', location.pathname + location.search); S.labAt = ''; return; }
  const b = e.target.closest('[data-lb]'); if (!b || b.disabled) return; const d = b.dataset, r = LB.rule;
  if (d.lb==='out'){ S.bview = 'list'; S.labAt = ''; history.replaceState(null, '', location.pathname + location.search); fadeView(); render(); window.scrollTo(0, 0); }
  else if (d.lb==='home') labGo('');
  else if (d.lb==='retry'){ LB.err = ''; render(); }
  else if (d.lb==='again'){ LB.fail = ''; LB.fetching = null; render(); }
  else if (d.lb==='new'){ labStart(''); labGo('new'); }
  else if (d.lb==='tpl'){ labStart(LAB_TPL.find(x => x[0]===d.k)[2]); labGo('new'); }
  else if (d.lb==='open'){ LB.dim = null; LB.scrub = null; labGo(d.id); }
  else if (d.lb==='run' && labWait()) toast(labWait());
  else if (d.lb==='run'){ LB.dim = null; LB.scrub = null; labGo('run'); }
  else if (d.lb==='edit'){ if (/^\d+$/.test(S.labAt)) labStart('', { ...LB.list.find(x => String(x.id)===S.labAt).rule }, Number(S.labAt)); labGo('new'); }
  else if (d.lb==='dim'){ LB.dim = d.k; render(); }
  else if (d.lb==='save' || d.lb==='rename') labAskName(d.lb);
  else if (d.lb==='saveGo' || d.lb==='renameGo') await labSave(b, d.lb==='renameGo');
  else if (d.lb==='del'){ const s = LB.list.find(x => String(x.id)===S.labAt); if (!s || !confirm(`Delete “${s.name}”? This can’t be undone.`)) return;
    try { await labCall('delete_strategy', { p_player: pid, p_id: s.id }); LB.list = LB.list.filter(x => x!==s); toast('Deleted'); labGo(''); } catch (err) { toast(err.message); } }
  else if (d.lb==='set'){ if (d.k==='side' && (r.team || r.opp) && (r.role || r.venue)===d.v) labSet(r.role ? { role:null } : { venue:null }); // with a team picked, no side is needed: a second tap takes it off
    else if (d.k==='side') labSet(/fav|dog/.test(d.v) ? { role:d.v, ...(r.role ? {} : { venue:null }) } : { venue:d.v, role:null }); else labSet({ [d.k]:d.v }); }
  else if (d.lb==='drop') labSet({ [d.k]:null });
  else if (d.lb==='add') labSet({ [d.k]: ({ team:labTeams()[r.sport]?.[0], opp:labTeams()[r.sport]?.find(x => x!==r.team), venue:'home', line: r.market==='totals' ? [labMid(), null] : [3, null], price: r.role==='fav' ? [1.5, null] : [null, 2.5], move:{ dir: r.market==='totals' ? 'down' : 'for', by: r.market==='h2h' ? 2 : 1 }, rest:[1, null], crowd:'fade', role:'fav', days:[0], time:[18, 24], after:'l', gt:[null, labGtMid()], at: labMid() })[d.k] });
});
// a total to start from: the middle one of the games now on screen
const labGtMid = () => ({ fb:45, bb:225, ice:6, mlb:8 })[labGroup(LB.rule.sport)] || 3;
const labMid = () => { const v = (LB.res?.bets || []).map(x => Number(x[5])).sort((a, b) => a - b); return v[v.length >> 1] || 1; };
document.addEventListener('input', e => {
  const id = e.target.id;
  if (id==='labText'){ labRead(e.target.value); labDrawCtl(); labRun(); }
  else if (id==='labScrub'){ const r = LB.shown, i = Number(e.target.value), A = labSeries(r), H = 170, all = [...A, 0], pad = Math.max((Math.max(...all) - Math.min(...all))*.08, .5), lo = Math.min(...all) - pad, hi = Math.max(...all) + pad, y = v => 8 + (hi - v)/(hi - lo)*(H - 16), x = 4 + i*(LGW - 10)/Math.max(1, A.length - 1);
    LB.scrub = i; $('#labGa').setAttribute('cx', x); $('#labGa').setAttribute('cy', y(A[i])); $('#labGl').setAttribute('x1', x); $('#labGl').setAttribute('x2', x); $('#labGl').setAttribute('opacity', 1); $('#labAt').textContent = labAt(r, i); e.target.setAttribute('aria-valuetext', labAt(r, i)); }
});
document.addEventListener('change', e => {
  const t = e.target, id = t.id, r = LB.rule, v = t.value, n = v==='' ? null : Number(v); if (!/^lab[A-Z]/.test(id) || !r) return;
  const pair = (k, i) => { const p = [...(r[k] || [null, null])]; p[i] = n; if (p[0]!=null && p[1]!=null && p[0] > p[1]) p[1 - i] = n; return { [k]:p }; }, within = (x, a, b) => Math.min(b, Math.max(a, x || a));
  if (id==='labTeam' || id==='labOpp'){ const [k, o] = id==='labTeam' ? ['team', 'opp'] : ['opp', 'team']; labSet({ [k]:v, ...(r[o]===v ? { [o]:null } : {}) }); }
  else if (id==='labStat') labSet({ stat:v }); else if (id==='labMan') labSet({ players:v ? v.split('|') : null, at:null, line:null }); else if (id==='labRole') labSet({ role:v }); else if (id==='labAfter') labSet({ after:v });
  else if (id==='labDays') labSet({ days:v.split(',').map(Number) }); else if (id==='labTime') labSet({ time:v.split(',').map(Number) }); else if (id==='labAtN') labSet({ at:n!=null && n >= 0 && n <= 1000 ? n : null });
  else if (id==='labGtA' || id==='labGtB') labSet(pair('gt', id==='labGtA' ? 0 : 1));
  else if (id==='labVenue') labSet({ venue:v }); else if (id==='labCrowd') labSet({ crowd:v }); else if (id==='labHours') labSet({ hours:n });
  else if (id==='labLineA' || id==='labLineB'){ if (n!=null && !(n >= 0 && n <= 500)) return labDrawCtl(); labSet(pair('line', id==='labLineA' ? 0 : 1)); }
  else if (id==='labPriceA' || id==='labPriceB') labSet(pair('price', id==='labPriceA' ? 0 : 1));
  else if (id==='labMoveD') labSet({ move:{ ...r.move, dir:v } }); else if (id==='labMoveB') labSet({ move:{ ...r.move, by:n } });
  else if (id==='labRest') labSet({ rest:v.split(',').map(x => x==='' ? null : Number(x)) });
  else if (id==='labStakeK') labSet({ stake:{ kind:v, amount:2 } });
  else if (id==='labStake') labSet({ stake:{ ...r.stake, amount: r.stake.kind==='pct' ? within(n, .1, 25) : within(n, 1, 1e6) } });
  else if (id==='labFrom' || id==='labTo'){ const k = id==='labFrom' ? 'from' : 'to', o = k==='from' ? 'to' : 'from'; labSet({ [k]:v || null, ...(v && r[o] && (k==='from' ? v > r[o] : v < r[o]) ? { [o]:v } : {}) }); }
});
document.addEventListener('keydown', e => { if (e.key==='Enter' && e.target.id==='labNameIn'){ e.preventDefault(); document.querySelector('#dlg2Box [data-lb]')?.click(); } });
