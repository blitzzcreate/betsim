'use strict';
// ----- 13. game info from ESPN -----
// ESPN's game summary lists at most five injuries a team. The full report comes from each team's roster (everyone's current
// status) plus that player's latest injury record (body part, latest news). All free, no API credits.
const injRank = s => /^out$/i.test(s) ? 0 : /doubt/i.test(s) ? 1 : /question/i.test(s) ? 2 : /reserve|pup|suspen|non-football|exempt/i.test(s) ? 4 : 3;
// long-term: injured reserve and similar lists, or ruled out more than three weeks ago (season-ending, PUP)
const isLT = p => injRank(p.status)===4 || (injRank(p.status)===0 && p.date && Date.now()-new Date(p.date).getTime() > 21*864e5);
const injShort = s => /^out$/i.test(s) ? 'OUT' : /doubt/i.test(s) ? 'D' : /question/i.test(s) ? 'Q' : /reserve/i.test(s) ? 'IR' : '';
async function xTeamInjuries(teamId){
  const [ro, list] = await Promise.all([
    fetch(`https://site.api.espn.com/apis/site/v2/sports/football/nfl/teams/${teamId}/roster`).then(r=>r.json()),
    fetch(`https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/teams/${teamId}/injuries?limit=300`).then(r=>r.json()).catch(()=>({}))]);
  const rec = new Map(); // newest injury record per player
  for (const it of list.items || []){ const x = String(it.$ref).match(/athletes\/(\d+)\/injuries\/(\d+)/); if (x && !(Number(rec.get(x[1])?.n) > Number(x[2]))) rec.set(x[1], { n:x[2], url:it.$ref.replace(/^http:/, 'https:') }); }
  const out = [], roster = [];
  for (const g of ro.athletes || []) for (const a of g.items || []){
    roster.push({ id:String(a.id), name:a.fullName || a.displayName, pos:a.position?.abbreviation });
    const i = a.injuries?.[0]; if (!i?.status) continue;
    out.push({ name:a.fullName || a.displayName, pos:a.position?.abbreviation, status:i.status, date:i.date, what:null, note:null, back:null, url:rec.get(String(a.id))?.url });
  }
  if (!out.length && !(ro.athletes || []).length) throw new Error('no roster');
  // details only for players whose status matters this week; long-term lists stay names only
  await Promise.all(out.filter(p=>p.url && !isLT(p)).map(async p=>{
    try { const d = await (await fetch(p.url)).json(); p.what = d.details?.type || null; p.note = d.shortComment || null; p.back = d.details?.returnDate || null; } catch {}
  }));
  return { inj: out.map(({ url, ...p }) => p), roster };
}
async function xLoadInfo(m){
  if (X.info[m.id] !== undefined) return;
  const ev = m.espn_id || S.live?.[m.away+'|'+m.home]?.id;
  if (!ev){ if (S.live) X.info[m.id] = null; return; }
  X.info[m.id] = 'loading';
  try {
    const s = await (await fetch('https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event='+ev)).json();
    const same = (t, name) => String(t?.displayName).toLowerCase() === name.toLowerCase();
    const side = name => {
      const c = s.header?.competitions?.[0]?.competitors?.find(x=>same(x.team, name)), rec = k => c?.record?.find(r=>r.type===k)?.summary || null;
      const st = Object.fromEntries((s.boxscore?.teams?.find(x=>same(x.team, name))?.statistics || []).map(x=>[x.name, x.displayValue]));
      const l5 = (s.lastFiveGames?.find(x=>same(x.team, name))?.events || []).slice().sort((a,b)=>new Date(a.gameDate)-new Date(b.gameDate)).map(e=>e.gameResult).filter(r=>r==='W'||r==='L'||r==='T');
      let streak = ''; if (l5.length){ const last=l5.at(-1); let n=0; for (let i=l5.length-1; i>=0 && l5[i]===last; i--) n++; streak = last+n; }
      const inj = (s.injuries?.find(x=>same(x.team, name))?.injuries || []).map(i=>({ name:i.athlete?.displayName, pos:i.athlete?.position?.abbreviation, status:i.status, what:i.details?.type })).filter(i=>i.name);
      return { rec: rec('total'), split: rec('home') || rec('road'), ppg: st.totalPointsPerGame, papg: st.totalPointsPerGameAllowed, l5, streak, inj };
    };
    const d = { away: side(m.away), home: side(m.home) };
    const tid = name => s.header?.competitions?.[0]?.competitors?.find(x=>same(x.team, name))?.team?.id;
    await Promise.all(['away','home'].map(async k => { const id = tid(m[k]); if (!id) return;
      try { const { inj: full, roster } = await xTeamInjuries(id), brief = d[k].inj; d[k].roster = roster;
        for (const p of full) if (!p.what) p.what = brief.find(b=>pnorm(b.name)===pnorm(p.name))?.what || null;
        d[k].inj = full; } catch { /* keep the summary's short list */ } }));
    X.info[m.id] = d.away.rec || d.home.rec || d.away.inj.length || d.home.inj.length ? d : null;
  } catch { X.info[m.id] = null; }
  if (S.game?.id === m.id){ render(); plDraw(); }
}
const infoOf = m => { const d = X.info[m.id]; if (d === undefined) xLoadInfo(m); return d && d !== 'loading' ? d : null; };
function matchupCard(m, d){
  const row = (l, k, r) => l || r ? `<div class="cmp"><b>${esc(l ?? '—')}</b><small>${k}</small><b>${esc(r ?? '—')}</b></div>` : '';
  const dots = a => a.map(c=>`<i class="${c==='W'?'w':''}">${c}</i>`).join('');
  return `<div class="card"><div class="lmh"><span>${esc(nick(m.away))} vs ${esc(nick(m.home))}</span><span class="muted small">from ESPN</span></div>
    ${row(d.away.rec, 'Record', d.home.rec)}${row(d.away.split, 'Away / Home', d.home.split)}${row(d.away.ppg, 'Points per game', d.home.ppg)}${row(d.away.papg, 'Points allowed', d.home.papg)}
    ${d.away.l5.length || d.home.l5.length ? `<div class="cmp l5"><span>${dots(d.away.l5)}</span><small>Last ${Math.max(d.away.l5.length, d.home.l5.length)}</small><span>${dots(d.home.l5)}</span></div>` : ''}</div>`;
}
// ----- 14. a player's recent games against a prop line (ESPN game log, free) -----
const gsum = (g, ...ks) => ks.some(k=>g[k]!=null) ? ks.reduce((a,k)=>a+(g[k]||0), 0) : undefined;
const GLSTAT = {
  pass_yds:g=>g.passingYards, pass_tds:g=>g.passingTouchdowns, pass_completions:g=>g.completions, pass_attempts:g=>g.passingAttempts,
  pass_interceptions:g=>g.passingYards!=null ? g.interceptions : undefined, pass_longest_completion:g=>g.longPassing,
  rush_yds:g=>g.rushingYards, rush_attempts:g=>g.rushingAttempts, rush_tds:g=>g.rushingTouchdowns, rush_longest:g=>g.longRushing,
  receptions:g=>g.receptions, reception_yds:g=>g.receivingYards, reception_tds:g=>g.receivingTouchdowns, reception_longest:g=>g.longReception,
  rush_reception_yds:g=>gsum(g,'rushingYards','receivingYards'), rush_reception_tds:g=>gsum(g,'rushingTouchdowns','receivingTouchdowns'),
  pass_rush_yds:g=>gsum(g,'passingYards','rushingYards'), pass_rush_reception_yds:g=>gsum(g,'passingYards','rushingYards','receivingYards'),
  pass_rush_reception_tds:g=>gsum(g,'passingTouchdowns','rushingTouchdowns','receivingTouchdowns'),
  sacks:g=>g.totalTackles!=null ? g.sacks : undefined, solo_tackles:g=>g.soloTackles, tackles_assists:g=>g.totalTackles, assists:g=>g.assistTackles,
  defensive_interceptions:g=>g.totalTackles!=null ? g.interceptions : undefined,
  field_goals:g=>g['fieldGoalsMade-fieldGoalAttempts'], pats:g=>g['extraPointsMade-extraPointAttempts'], kicking_points:g=>g.totalKickingPoints,
  td:g=>gsum(g,'rushingTouchdowns','receivingTouchdowns'),
};
const PSHORT = { pass_yds:'Pass yds', pass_tds:'Pass TDs', pass_completions:'Completions', pass_attempts:'Pass att', pass_interceptions:'INTs thrown', pass_longest_completion:'Long pass',
  rush_yds:'Rush yds', rush_attempts:'Carries', rush_tds:'Rush TDs', rush_longest:'Long rush', receptions:'Receptions', reception_yds:'Rec yds', reception_tds:'Rec TDs', reception_longest:'Long rec',
  rush_reception_yds:'Rush + rec yds', rush_reception_tds:'Rush + rec TDs', pass_rush_yds:'Pass + rush yds', pass_rush_reception_yds:'Pass + rush + rec', pass_rush_reception_tds:'All TDs',
  sacks:'Sacks', solo_tackles:'Solo tackles', tackles_assists:'Tackles', assists:'Assists', defensive_interceptions:'INTs', field_goals:'Field goals', pats:'Extra points', kicking_points:'Kicking pts', td:'Touchdowns' };
const FGK = 'fieldGoalsMade-fieldGoalsAttempted', TPK = 'threePointFieldGoalsMade-threePointFieldGoalsAttempted';
const GL_NBA = { points:g=>g.points, rebounds:g=>g.totalRebounds, assists:g=>g.assists, threes:g=>g[TPK], steals:g=>g.steals, blocks:g=>g.blocks, turnovers:g=>g.turnovers,
  blocks_steals:g=>gsum(g,'blocks','steals'), points_rebounds:g=>gsum(g,'points','totalRebounds'), points_assists:g=>gsum(g,'points','assists'), rebounds_assists:g=>gsum(g,'totalRebounds','assists'),
  points_rebounds_assists:g=>gsum(g,'points','totalRebounds','assists'), field_goals:g=>g[FGK], field_goals_attempted:g=>g[FGK+'#2'], threes_attempted:g=>g[TPK+'#2'] };
// baseball: a pitcher's game log has innings, a batter's doesn't
const BAT = f => g => g.innings===undefined && g.atBats!==undefined ? f(g) : undefined, PIT = f => g => g.innings!==undefined ? f(g) : undefined;
const GL_MLB = { batter_hits:BAT(g=>g.hits), batter_home_runs:BAT(g=>g.homeRuns), batter_rbis:BAT(g=>g.RBIs), batter_runs_scored:BAT(g=>g.runs), batter_walks:BAT(g=>g.walks),
  batter_strikeouts:BAT(g=>g.strikeouts), batter_stolen_bases:BAT(g=>g.stolenBases), batter_doubles:BAT(g=>g.doubles), batter_triples:BAT(g=>g.triples),
  batter_singles:BAT(g=>g.hits-g.doubles-g.triples-g.homeRuns), batter_total_bases:BAT(g=>g.hits+g.doubles+2*g.triples+3*g.homeRuns), batter_hits_runs_rbis:BAT(g=>g.hits+g.runs+g.RBIs),
  pitcher_strikeouts:PIT(g=>g.strikeouts), pitcher_hits_allowed:PIT(g=>g.hits), pitcher_walks:PIT(g=>g.walks), pitcher_earned_runs:PIT(g=>g.earnedRuns),
  pitcher_outs:PIT(g=>Math.floor(g.innings)*3+Math.round(g.innings%1*10)) };
const MLB_SHORT = { batter_hits:'Hits', batter_home_runs:'Home runs', batter_rbis:'RBIs', batter_runs_scored:'Runs', batter_walks:'Walks', batter_strikeouts:'Strikeouts', batter_stolen_bases:'Stolen bases',
  batter_singles:'Singles', batter_doubles:'Doubles', batter_triples:'Triples', batter_total_bases:'Total bases', batter_hits_runs_rbis:'Hits + runs + RBIs',
  pitcher_strikeouts:'Strikeouts', pitcher_hits_allowed:'Hits allowed', pitcher_walks:'Walks allowed', pitcher_earned_runs:'Earned runs', pitcher_outs:'Outs recorded' };
const plSport = () => S.game ? sportId(S.game) : 'nfl';
// hockey: a skater's game log has goals, a goalie's has saves
const GL_NHL = { goals:g=>g.goals, assists:g=>g.assists, points:g=>g.points, shots_on_goal:g=>g.shotsTotal, total_saves:g=>g.saves };
const NHL_SHORT = { goals:'Goals', assists:'Assists', points:'Points', shots_on_goal:'Shots on goal', total_saves:'Saves' };
const GLS = (sp = plSport()) => hoops(sp) ? GL_NBA : sp==='nhl' ? GL_NHL : sp==='mlb' ? GL_MLB : GLSTAT;
const PSH = (sp = plSport()) => hoops(sp) ? STK_NBA : sp==='nhl' ? NHL_SHORT : sp==='mlb' ? MLB_SHORT : PSHORT;
const PLONG = { td:'touchdowns', pass_yds:'passing yards', rush_yds:'rushing yards', reception_yds:'receiving yards', receptions:'receptions', pass_tds:'passing touchdowns', pass_completions:'completions', pass_attempts:'pass attempts', rush_attempts:'carries' };
// which game-log stat a market is about; nothing for quarter and half markets (the log is whole games)
function statOf(key){
  const { base, period } = parseKey(key), sp = plSport(); if (period) return null;
  if (sp==='soccer') return null;
  if (sp==='mlb') return base in GL_MLB ? base : null;
  if (!base.startsWith('player_')) return null;
  const st = base.slice(7); if (hoops(sp)) return st in GL_NBA ? st : null;
  if (sp==='nhl') return st in GL_NHL ? st : null;
  return ['anytime_td','1st_td','last_td','tds_over'].includes(st) ? 'td' : st in GLSTAT ? st : null;
}
const PL_IC = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" aria-hidden="true"><path d="M5 20v-7M12 20V5M19 20v-11"/></svg>';
function plBtn(name, key){
  if (!statOf(key) || /^no touchdown/i.test(name)) return esc(name) + injTag(name);
  return `<button class="plb" data-pl="${esc(name)}" data-plk="${esc(key)}" aria-label="${esc(name)}, recent games">${esc(name)}${injTag(name)}${PL_IC}</button>`;
}
const gnum = v => parseFloat(String(v).replace(/,/g,'')) || 0;
// one game-log row: each stat as a number ("15-26" made-attempted keeps 15, and 26 under "<name>#2")
function glRow(names, stats){
  const g = {};
  names.forEach((n,i)=>{ const v = stats?.[i]; g[n] = gnum(v); const two = String(v ?? '').match(/^\d+-(\d+)$/); if (two) g[n+'#2'] = +two[1]; });
  return g;
}
const ESPN_LG = { nfl:['football','nfl'], ncaaf:['football','college-football'], nba:['basketball','nba'], ncaab:['basketball','mens-college-basketball'], nhl:['hockey','nhl'], mlb:['baseball','mlb'] };
const logKey = aid => plSport()+':'+aid;
async function xLoadLog(aid, lite){
  const sp = plSport(), [sport, lg] = ESPN_LG[sp] || ESPN_LG.nfl, key = sp+':'+aid;
  if (sp==='mlb') lite = true; // baseball: no missed-game gaps (starting pitchers sit four games in five; batters get days off)
  X.logs ||= {}; const cur = X.logs[key];
  if (cur === 'loading' || cur === null || (cur && (cur.busy || !(cur.lite && !lite)))) return;
  if (cur) cur.busy = true; else X.logs[key] = 'loading'; // a quick copy stays in use while the full one loads
  try {
    const [gl, el] = await Promise.all([
      fetch(`https://site.api.espn.com/apis/common/v3/sports/${sport}/${lg}/athletes/${aid}/gamelog`).then(r=>r.json()),
      lite ? null : fetch(`https://sports.core.api.espn.com/v2/sports/${sport}/leagues/${lg}/seasons/${seasonYear(sp)}/athletes/${aid}/eventlog?limit=100`).then(r=>r.json()).catch(()=>null)]);
    const names = gl.names || [], meta = gl.events || {}, games = [];
    for (const st of gl.seasonTypes || []){ if (/pre/i.test(st.displayName)) continue;
      for (const c of st.categories || []) if (c.type==='event') for (const e of c.events || []){ const m = meta[e.eventId]; if (!m) continue;
        games.push({ id:String(e.eventId), date:m.gameDate, label:(m.atVs==='@' ? '@' : '') + (m.opponent?.abbreviation || ''), g:glRow(names, e.stats) }); } }
    // games the team played without this player (shown as a gap, never as a zero)
    const have = new Set(games.map(x=>x.id));
    const missed = (el?.events?.items || []).filter(i=>i.played===false).map(i=>({ ref:String(i.event?.$ref || ''), team:String(i.teamId) }))
      .filter(i=>{ const id = i.ref.match(/events\/(\d+)/)?.[1]; return id && !have.has(id); }).slice(-8);
    await Promise.all(missed.map(async i => { try {
      const ev = await (await fetch(i.ref.replace(/^http:/, 'https:'))).json();
      if (!ev.date || new Date(ev.date).getTime() > Date.now() - 5*3600e3) return; // not played yet
      const away = ev.competitions?.[0]?.competitors?.find(c=>c.homeAway==='away')?.id == i.team, [a, h] = String(ev.shortName || '').split(/ @ | vs\.? /i);
      games.push({ id:String(ev.id), date:ev.date, label:(away ? '@'+(h||'') : (a||'')), out:true }); } catch {} }));
    games.sort((a,b)=>new Date(a.date)-new Date(b.date));
    X.logs[key] = { games, lite:!!lite && sp!=='mlb' }; // baseball's quick copy is the whole thing
  } catch { X.logs[key] = cur ? { games:cur.games, lite:false } : null; }
  plDraw(); stkTick();
}
// the NFL season a date belongs to (January and February games are part of the season that began the year before)
// the season a date belongs to: football seasons are named for the year they start (January games belong to the year before),
// NBA, NHL and college basketball seasons for the year they end (October on), baseball for the calendar year
const seasonYear = (sp = plSport()) => { const d = new Date(S.game?.commence_time || Date.now()), y = d.getUTCFullYear(), mo = d.getUTCMonth();
  return hoops(sp) || sp==='nhl' ? (mo >= 9 ? y+1 : y) : sp==='mlb' ? y : (mo < 2 ? y-1 : y); };
X.ros = {};
function rosterOf(sp, tid){
  const k = sp+':'+tid, cur = X.ros[k];
  if (cur===undefined || cur?.failed && Date.now()-cur.failed > 60e3){ X.ros[k] = 'loading';
    espn(`${SPORTS[sp].espn}/teams/${tid}/roster?limit=300`).then(d=>{ const out = [];
      for (const a of d.athletes || []) for (const p of a.items || [a]) if (p?.id) out.push({ id:String(p.id), name:p.fullName || p.displayName, pos:p.position?.abbreviation });
      X.ros[k] = out.length ? out : { failed:Date.now() }; }).catch(()=>{ X.ros[k] = { failed:Date.now() }; }).finally(()=>plDraw()); }
  return X.ros[k];
}
// ESPN team ids for a game's teams when the team list didn't load (ESPN's /teams answers browsers only some of the time):
// that day's scoreboard lists both teams with their ids. 'loading', 'done' or 'failed' (tried again after a minute).
X.sbTeams = {};
function plTeams(m){
  const sp = sportId(m), d = etDay(m.commence_time), k = sp+':'+d, cur = X.sbTeams[k];
  if (cur && !(cur.st==='failed' && Date.now()-cur.at > 60e3)) return cur.st;
  X.sbTeams[k] = { st:'loading' };
  espn(`${SPORTS[sp].espn}/scoreboard?dates=${d}${SPORTS[sp].sbq}`).then(j=>{
    const list = []; for (const e of j.events || []) for (const c of e.competitions?.[0]?.competitors || []) if (c.team) list.push(slimTeam(c.team));
    addTeams(list); X.sbTeams[k] = { st:'done' };
  }).catch(()=>{ X.sbTeams[k] = { st:'failed', at:Date.now() }; }).finally(()=>plDraw());
  return 'loading';
}
// NFL: rosters come with the game info; other sports: each team's roster from ESPN.
// 'loading' while a team or roster is on its way, 'noteams' when ESPN's ids for the teams couldn't be found.
function plFind(name){
  if (!S.game) return null;
  const sp = sportId(S.game);
  if (sp==='nfl'){ const d = infoOf(S.game); if (!d) return null;
    for (const k of ['away','home']){ const r = (d[k].roster || []).find(x=>pnorm(x.name)===pnorm(name)); if (r) return { ...r, team:S.game[k] }; }
    return null; }
  let wait = false, noTeam = false;
  for (const k of ['away','home']){ const tid = tinfo(S.game[k])?.i;
    if (!tid){ const st = plTeams(S.game); if (st==='loading') wait = true; else noTeam = true; continue; }
    const r = rosterOf(sp, tid);
    if (r==='loading'){ wait = true; continue; } if (!Array.isArray(r)){ noTeam = true; continue; }
    const p = r.find(x=>pnorm(x.name)===pnorm(name)); if (p) return { ...p, team:S.game[k] }; }
  return wait ? 'loading' : noTeam ? 'noteams' : null;
}
const plOuts = (name, stat) => S.outs.filter(o=>o.player && o.active!==false && pnorm(o.player)===pnorm(name) && statOf(o.market_key)===stat);
function plOpen(name, key){
  X.pl = { name, stat:statOf(key), line:null, n:5 };
  openDlg('<div class="plsheet"></div>'); plDraw();
}
function plChart(rows, line, lineLab){
  const W=334, H=150, top=20, bot=22, right=42, pw=W-right, n=rows.length, slot=pw/n, bw=Math.min(36, slot*.64), base=H-bot;
  const hi = Math.max(line, ...rows.filter(r=>!r.out).map(r=>r.v))*1.12 || 1, Y = v => base-(v/hi)*(base-top), fs = n<=6 ? 11 : n<=10 ? 10 : 8;
  let bars = '', labs = '';
  rows.forEach((r,i)=>{ const cx=slot*i+slot/2, x=cx-bw/2;
    labs += `<text x="${cx.toFixed(1)}" y="${H-6}" text-anchor="middle" font-size="${fs}" font-weight="600" style="fill:var(--muted)">${esc(r.label)}</text>`;
    if (r.out){ labs += `<text x="${cx.toFixed(1)}" y="${base-8}" text-anchor="middle" font-size="${Math.min(fs,10)}" font-weight="700" style="fill:var(--muted)">DNP</text>`; return; }
    const y = Math.min(Y(r.v), base-3), q = Math.min(4, bw/2), c = r.v>line ? 'var(--good)' : r.v<line ? 'var(--danger)' : 'var(--muted)';
    bars += `<path d="M${x.toFixed(1)},${base} V${(y+q).toFixed(1)} Q${x.toFixed(1)},${y.toFixed(1)} ${(x+q).toFixed(1)},${y.toFixed(1)} H${(x+bw-q).toFixed(1)} Q${(x+bw).toFixed(1)},${y.toFixed(1)} ${(x+bw).toFixed(1)},${(y+q).toFixed(1)} V${base} Z" style="fill:${c}"/>`;
    labs += `<text x="${cx.toFixed(1)}" y="${(y-5).toFixed(1)}" text-anchor="middle" font-size="${fs+1}" font-weight="700" style="fill:var(--text);stroke:var(--bg);stroke-width:4px;paint-order:stroke">${r.v}</text>`; });
  const ly = Y(line);
  return `<svg class="plchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(rows.map(r=>r.label+' '+(r.out ? 'did not play' : r.v)).join(', '))}. Line ${esc(lineLab)}.">
    <line x1="0" x2="${pw}" y1="${base}" y2="${base}" style="stroke:var(--line)"/>${bars}
    <line x1="0" x2="${pw}" y1="${ly.toFixed(1)}" y2="${ly.toFixed(1)}" stroke-width="1.5" stroke-dasharray="5 4" style="stroke:var(--text)"/>${labs}
    <rect x="${pw+4}" y="${(ly-10).toFixed(1)}" width="${right-4}" height="20" rx="10" style="fill:var(--text)"/><text x="${pw+4+(right-4)/2}" y="${(ly+4).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="800" style="fill:var(--bg)">${esc(lineLab)}</text></svg>`;
}
function plDraw(){
  const box = document.querySelector('#dlg2.open .plsheet'), P = X.pl; if (!box || !P) return;
  const sp = plSport(), nfl = sp==='nfl', NM = PSH(sp), GL = GLS(sp), found = plFind(P.name), who = typeof found==='string' ? null : found;
  const info = nfl && S.game && infoOf(S.game), loadingInfo = found==='loading' || (nfl && S.game && (X.info[S.game.id]===undefined || X.info[S.game.id]==='loading'));
  const stats = [...new Set(S.outs.filter(o=>o.player && pnorm(o.player)===pnorm(P.name)).map(o=>statOf(o.market_key)).filter(Boolean))].sort((a,b)=>Object.keys(NM).indexOf(a)-Object.keys(NM).indexOf(b));
  if (!stats.includes(P.stat)) P.stat = stats[0] || P.stat;
  const ini = P.name.split(' ').filter(w=>!/^(jr|sr|ii|iii|iv|v)\.?$/i.test(w)).map(w=>w[0]).slice(0,2).join('').toUpperCase(), col = who ? teamColor(who.team) : '#444';
  const head = `<div class="plhead"><span class="plav" style="background:${col};color:${inkOn(col)}">${esc(ini)}</span><div><h2 class="cond">${esc(P.name.toUpperCase())}${injTag(P.name)}</h2><small>${esc([who?.pos, who && nick(who.team), S.game && nick(S.game.away)+' @ '+nick(S.game.home)].filter(Boolean).join(' · '))}</small></div><button class="x" id="dlg2Close" aria-label="Close">×</button></div>`
    + (stats.length>1 ? `<div class="plchips">${stats.map(st=>`<button class="${st===P.stat?'on':''}" data-plstat="${st}">${esc(NM[st])}</button>`).join('')}</div>` : '');
  const inj = info && [...info.away.inj, ...info.home.inj].find(x=>pnorm(x.name)===pnorm(P.name));
  const injBox = inj && (injRank(inj.status)<=2 || injRank(inj.status)===4) ? `<div class="plinj"><b>${esc(inj.status)}${inj.what ? ' · '+esc(inj.what) : ''}</b>${inj.note ? ' <span>'+esc(inj.note)+'</span>' : ''}</div>` : '';
  // lines the books offer on this stat right now
  const outs = plOuts(P.name, P.stat), td = P.stat==='td';
  const mainO = outs.filter(o=>!parseKey(o.market_key).alt && (o.label==='Over' || o.label==='Under') && o.point!=null && !td);
  const altO = outs.filter(o=>parseKey(o.market_key).alt && o.label==='Over' && o.point!=null && !td);
  const mainPts = [...new Set(mainO.map(o=>+o.point))].sort((a,b)=>a-b), altPts = [...new Set(altO.map(o=>+o.point))].sort((a,b)=>a-b);
  const pick = pts => pts.slice().sort((a,b)=>{ const pr = p => Math.abs((mainO.find(o=>+o.point===p && o.label==='Over') || altO.find(o=>+o.point===p))?.price - 2 || 9); return pr(a)-pr(b); })[0];
  if (td) P.line = 0.5; else if (P.line==null || ![...mainPts, ...altPts].includes(P.line)) P.line = mainPts.length ? pick(mainPts) : altPts.length ? pick(altPts) : null;
  const isMain = mainPts.includes(P.line), plus = p => p%1 ? Math.ceil(p)+'+' : num(p)+'+', lineLab = td ? '1 TD' : isMain ? num(P.line) : plus(P.line);
  let btns = '';
  if (td){ const f = k => outs.find(o=>parseKey(o.market_key).base==='player_'+k && o.label!=='No' && o.label!=='Under');
    btns = [[f('anytime_td'),'Anytime TD'],[f('1st_td'),'First TD'],[f('last_td'),'Last TD']].filter(x=>x[0]).map(([o,l])=>oddBtn(o, l)).join('')
      + outs.filter(o=>parseKey(o.market_key).base==='player_tds_over' && o.label==='Over' && o.point!=null).slice(0,1).map(o=>oddBtn(o, Math.ceil(+o.point)+'+ TDs')).join(''); }
  else if (P.line!=null){ const ov = mainO.find(o=>+o.point===P.line && o.label==='Over'), un = mainO.find(o=>+o.point===P.line && o.label==='Under'), al = altO.find(o=>+o.point===P.line);
    btns = (ov ? oddBtn(ov, {n:'Over', v:num(P.line)}) : '') + (un ? oddBtn(un, {n:'Under', v:num(P.line)}) : '') + (!ov && al ? oddBtn(al, {v:plus(P.line)+' '+NM[P.stat].toLowerCase()}) : ''); }
  const ladder = !td && altPts.length>1 ? `<div class="plladder" aria-label="Other lines">${[...new Set([...mainPts, ...altPts])].sort((a,b)=>a-b).map(p=>`<button class="${p===P.line?'on':''}" data-plline="${p}">${mainPts.includes(p) ? num(p) : plus(p)}</button>`).join('')}</div>` : '';
  // the games
  let body;
  const log = who && X.logs?.[logKey(who.id)];
  if (!who) body = loadingInfo ? bones('chart') : found==='noteams' ? '<div class="empty"><b>Couldn’t reach ESPN</b>The team rosters didn’t load. Close this and try again in a minute.</div>'
    : '<div class="empty"><b>No recent games</b>ESPN doesn’t list this player on either roster.</div>';
  else if (log===undefined || log==='loading' || log.lite){ xLoadLog(who.id); body = bones('chart'); }
  else if (!log) body = '<div class="empty"><b>Couldn’t load recent games</b>ESPN didn’t answer. Close this and try again.</div>';
  else if (P.line==null) body = '<div class="empty"><b>No line right now</b>The books aren’t offering this prop at the moment.</div>';
  else {
    const all = log.games.map(x=>x.out ? x : { ...x, v:GL[P.stat]?.(x.g) }), known = all.some(x=>!x.out && x.v!==undefined);
    const rows = all.filter(x=>x.out || x.v!==undefined).slice(-P.n), played = rows.filter(r=>!r.out), miss = rows.length-played.length;
    if (!known || !played.length) body = `<div class="empty"><b>No recent games</b>${known ? 'No games played this season yet.' : 'ESPN has no '+esc(NM[P.stat].toLowerCase())+' numbers for this player.'}</div>`;
    else {
      const hits = played.filter(r=>r.v>P.line).length, tot = played.reduce((a,r)=>a+r.v, 0), nG = `${played.length===1 ? 'the last game' : 'the last '+played.length}`;
      const h = td ? `Scored in ${hits} of ${nG}` : isMain ? `Over ${num(P.line)} in ${hits} of ${nG}` : `${plus(P.line).replace('+',' or more')} in ${hits} of ${nG}`;
      const sub = (td ? `${tot} touchdown${tot===1?'':'s'} in ${played.length===1 ? 'that game' : 'those games'}` : `Averaging ${(tot/played.length).toFixed(1)} ${(nfl || sp==='ncaaf') && PLONG[P.stat] || NM[P.stat].toLowerCase()}`) + (miss ? ` · missed ${miss} of the last ${rows.length} games` : '');
      const total = all.filter(x=>x.out || x.v!==undefined).length;
      body = (total>5 ? `<div class="seg plseg">${[[5,'Last 5'],[10,'Last 10'],[99,'Season']].filter(([k])=>k===5 || total>5 && k===10 || total>10).map(([k,l])=>`<button data-pln="${k}" class="${P.n===k?'on':''}">${l}</button>`).join('')}</div>` : '')
        + `<div class="plsay"><b>${h}</b><small>${esc(sub)}</small></div><div class="plbox">${plChart(rows, P.line, lineLab)}
          <div class="plleg"><span><i style="background:var(--good)"></i>${td ? 'Scored' : isMain ? 'Over' : 'Reached it'}</span><span><i style="background:var(--danger)"></i>${td ? 'Did not score' : isMain ? 'Under' : 'Fell short'}</span><span><i class="ln"></i>${td ? 'One touchdown' : 'Selected line, '+esc(lineLab)}</span></div></div>`;
    }
  }
  box.innerHTML = head + injBox + body + ladder + (btns ? `<div class="plbtns">${btns}</div>` : '')
    + `<p class="disclaimer" style="margin-top:10px">Game results from ESPN, this season. Colors compare each game with the line selected here, not the line offered for that game.${td ? ' Counts rushing and receiving touchdowns.' : ''}${injBox ? ' Bets on players who don’t record a stat are refunded.' : ''}${sp==='mlb' ? ' Days a player didn’t appear aren’t shown.' : ''}</p>`;
}
// ----- 15. streaks: props that went over (or under) today's line in at least 4 of the player's last 5 games -----
// The server keeps each player's last 10 games this season (ESPN) next to the books' current main line and prices
// (get_prop_streaks). Only real lines and prices are shown; a streak is a record of past games, never a prediction.
X.stk = { side:'hot', cat:'All' }; X.form = {}; X.formBusy = new Set();
const FLAME = (s=14) => `<svg class="ic-hot" width="${s}" height="${s}" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2c1 3.5 5 6 5 11a5 5 0 0 1-10 0c0-2.2 1-3.7 2.2-5 .2 1.6.9 2.7 2 3.2C11 8.5 11.3 5 12 2z"/></svg>`;
const SNOW = (s=14) => `<svg class="ic-cold" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 2v20M3.3 7l17.4 10M3.3 17L20.7 7"/></svg>`;
const STK_NBA = { points:'Points', rebounds:'Rebounds', assists:'Assists', threes:'Threes', steals:'Steals', blocks:'Blocks', turnovers:'Turnovers', blocks_steals:'Blocks + steals',
  points_rebounds:'Pts + reb', points_assists:'Pts + ast', rebounds_assists:'Reb + ast', points_rebounds_assists:'Pts + reb + ast', field_goals:'Field goals', field_goals_attempted:'FG attempts', threes_attempted:'3-pt attempts' };
const STK_NBA_U = { points:'pts', rebounds:'reb', assists:'ast', threes:'threes' };
const stkName = (st, sp) => PSH(sp)[st] || st.replace(/_/g,' ');
const stkUnit = (st, sp) => hoops(sp) ? STK_NBA_U[st] || stkName(st, sp).toLowerCase() : stkName(st, sp).toLowerCase();
const stkCat = (r, sp) => category(isPlayerKey(r.stat) ? r.stat : 'player_'+(r.stat==='td' ? 'anytime_td' : r.stat), sp); // baseball stats keep "batter_"/"pitcher_"
// the stat a prop pick is about (whole-game player props only)
const stkStat = k => { const { base, period } = parseKey(k); if (period || !isPlayerKey(base)) return null; if (!base.startsWith('player_')) return base; const st = base.slice(7); return st==='anytime_td' ? 'td' : st; };
// streak rows for these games, at most every two minutes per game
async function formLoad(ids){
  ids = [...new Set(ids)].filter(id=>!X.formBusy.has(id) && !(X.form[id] && Date.now()-X.form[id].at < 120e3)).slice(0, 60);
  if (!ids.length) return false;
  ids.forEach(id=>X.formBusy.add(id));
  const { data, error } = await sb.rpc('get_prop_streaks', { p_matches: ids });
  ids.forEach(id=>X.formBusy.delete(id));
  for (const id of ids) X.form[id] = { at:Date.now(), rows:[] }; // also after an error, so it waits before asking again
  if (error) return false;
  for (const r of data || []){
    r.line = Number(r.line); r.vals = (r.vals || []).map(Number); r.labels = r.labels || [];
    X.form[r.match_id]?.rows.push(r);
    for (const o of [r.over_o, r.under_o]) if (o){ const cur = S.byId.get(o.id); if (!cur || new Date(o.updated_at) > new Date(cur.updated_at || 0)) S.byId.set(o.id, o); }
  }
  return true;
}
// the latest copy of an outcome (the game page may have newer prices than the streak rows)
const stkO = o => o && (S.byId.get(o.id) || o);
// how the last 5 (and last 10) games went against a line: k = games over it (under it, for an Under), run = in a row, newest first
function stkOf(r, line = r.line, under = false){
  const v = r.vals, hit = x => under ? x<line : x>line, l5 = v.slice(-5), l10 = v.slice(-10);
  let run = 0; for (let i=v.length-1; i>=0 && hit(v[i]); i--) run++;
  return { n:l5.length, k:l5.filter(hit).length, run, n10:l10.length, k10:l10.filter(hit).length, l5, lab5:r.labels.slice(-5), avg:l5.reduce((a,b)=>a+b, 0)/(l5.length || 1) };
}
const isHot = r => r.vals.length>=4 && stkOf(r).k>=4;
const isCold = r => r.vals.length>=4 && r.stat!=='td' && !!r.under_o && stkOf(r, r.line, true).k>=4; // only where the books offer the Under
const stkRank = (a,b) => b.s.k-a.s.k || b.s.run-a.s.run || b.s.k10/(b.s.n10 || 1)-a.s.k10/(a.s.n10 || 1);
const stkRun = s => s.run>=2 ? `${s.run} straight` : `${s.k10} of last ${s.n10}`;
function stkMini(vals, line, lab, W=60, H=32){
  const n=vals.length, slot=W/n, bw=slot*.62, hi=Math.max(line, ...vals)*1.1 || 1, Y=v=>H-1-(v/hi)*(H-4);
  return `<svg class="stkmini" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(lab)}">`
    + vals.map((v,i)=>{ const y=Math.min(Y(v), H-3); return `<rect x="${(slot*i+(slot-bw)/2).toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${(H-1-y).toFixed(1)}" rx="2" style="fill:${v>line ? 'var(--good)' : v<line ? 'var(--danger)' : 'var(--muted)'}"/>`; }).join('')
    + `<line x1="0" x2="${W}" y1="${Y(line).toFixed(1)}" y2="${Y(line).toFixed(1)}" stroke-width="1.2" stroke-dasharray="3 3" style="stroke:var(--text)"/></svg>`;
}
let stkT = 0;
function stkTick(){ if (S.tab==='games' && S.game && S.cat==='Streaks'){ clearTimeout(stkT); stkT = setTimeout(()=>{ if (S.cat==='Streaks' && S.game) render(); }, 150); } }
// one streak line: player, today's line, the last 5 games against it, and the price
function stkLine(r, hot, closed, sp){
  const td = r.stat==='td', o = stkO(hot ? r.over_o : r.under_o), s = r.s;
  const what = td ? 'Anytime touchdown' : `${hot ? 'Over' : 'Under'} ${num(r.line)} ${stkUnit(r.stat, sp)}`;
  const say = td ? `Scored in ${s.k} of ${s.n}` : `${hot ? 'Over' : 'Under'} in ${s.k} of ${s.n}`;
  return `<div class="stkrow"><div class="stkwho"><div class="stkname">${plBtn(r.player, o.market_key)}</div><small>${esc(what)}</small></div>
    <div class="stkviz">${stkMini(s.l5, r.line, `Last ${s.n} games: ${s.l5.join(', ')}. Line ${td ? 'one touchdown' : num(r.line)}.`)}<small>${esc(say)}</small></div>${oddBtn(o, null, closed)}</div>`;
}
function xStreaks(m){
  const F = X.form[m.id], K = X.stk, closed = started(m), sp = sportId(m), hot = K.side==='hot';
  const foot = '<p class="disclaimer">Counts each player’s last 5 games this season against today’s line. Game results from ESPN. A streak is a record of past games, not a prediction, and the books have already moved the line and price for it.</p>';
  const seg = `<div class="seg stkseg"><button data-stkside="hot" class="${hot?'on':''}">Hot</button><button data-stkside="cold" class="${!hot?'on':''}">Cold</button></div>`;
  if (!F) return seg + bones('rows', 'Checking recent games…') + foot;
  const rows = F.rows.filter(hot ? isHot : isCold).map(r=>({ ...r, s:stkOf(r, r.line, !hot), cat:stkCat(r, sp) })).sort(stkRank);
  const cats = ['All', ...CATS.filter(c=>rows.some(x=>x.cat===c))]; if (!cats.includes(K.cat)) K.cat = 'All';
  const chips = cats.length>2 ? `<div class="plchips stkchips">${cats.map(c=>`<button class="${c===K.cat?'on':''}" data-stkcat="${esc(c)}">${esc(c==='TD Scorers' ? 'Touchdowns' : c)}</button>`).join('')}</div>` : '';
  const list = rows.filter(r=>K.cat==='All' || r.cat===K.cat);
  const scope = K.cat==='All' ? 'prop' : (K.cat==='TD Scorers' ? 'touchdown' : K.cat.toLowerCase()) + ' prop';
  const body = list.length ? `<div class="card stkcard">${list.map(r=>stkLine(r, hot, closed, sp)).join('')}</div>`
    : `<div class="empty"><b>No ${hot ? 'hot' : 'cold'} streaks here</b>${F.rows.length ? `No ${scope} in this game has gone ${hot ? 'over' : 'under'} today’s line in at least 4 of the last 5 games.` : 'Recent games for these players haven’t loaded yet. They’re checked every 30 minutes once props are posted.'}</div>`;
  return chips + seg + body + foot;
}
// Popular section: the game's three strongest hot streaks first
function stkTop(m){
  const F = X.form[m.id]; if (!F || S.q) return '';
  const sp = sportId(m), list = F.rows.filter(isHot).map(r=>({ ...r, s:stkOf(r) })).sort(stkRank);
  if (!list.length) return '';
  return `<section class="card stkcard stktop" aria-label="Hot streaks in this game"><div class="stkhd"><span class="cond">${FLAME(16)} HOT STREAKS IN THIS GAME</span><button data-cat="Streaks">All ${list.length} ›</button></div>
    ${list.slice(0, 3).map(r=>stkLine(r, true, started(m), sp)).join('')}</section>`;
}
// Games list: the strongest hot streaks across the games shown, in a row of cards
function stkRail(up){
  if (!['nfl','nba','ncaaf','mlb'].includes(S.sport) || !up.length) return '';
  const ids = up.map(x=>x.m.id);
  if (ids.some(id=>!X.form[id] || Date.now()-X.form[id].at > 300e3)) formLoad(ids).then(ch=>{ if (ch && S.tab==='games' && !S.game) render(); });
  const all = up.flatMap(({ m })=>(X.form[m.id]?.rows || []).filter(isHot).map(r=>({ ...r, m, s:stkOf(r) }))).sort(stkRank);
  if (!all.length) return '';
  const card = r => { const o = stkO(r.over_o), td = r.stat==='td', sp = sportId(r.m), s = r.s;
    const what = td ? 'Anytime TD' : `Over ${num(r.line)} ${stkUnit(r.stat, sp)}`, mu = `${tAbbr(r.m.away)} @ ${tAbbr(r.m.home)}`;
    return `<article class="stkc"><button class="stkgo" data-stkgame="${r.m.id}" aria-label="${esc(r.player)}, ${esc(what)}: ${td ? 'scored' : 'over'} in ${s.k} of the last ${s.n} games, ${esc(stkRun(s))}. Open ${esc(mu)} streaks.">
      <span class="stkt"><span class="stkbadge">${FLAME(12)} ${s.k} of ${s.n}</span><span>${esc(mu)}</span></span><b>${esc(r.player)}</b>
      <span class="stkbar">${stkMini(s.l5, r.line, '')}<small>${esc(stkRun(s))}</small></span></button>${oddBtn(o, what, started(r.m), true)}</article>`; };
  return `<section class="stkrail" aria-label="Hot streaks"><div class="stkhd"><span class="cond">${FLAME(16)} HOT STREAKS</span><small>${all.length} prop${all.length===1?'':'s'}</small></div>
    <div class="stkscroll">${all.slice(0, 10).map(card).join('')}</div>
    <p class="stksub">Props that went over today’s line in at least 4 of the player’s last 5 games. Tap a card for all of that game’s streaks.</p></section>`;
}
// bet slip: how a prop pick's line did in the player's recent games (with a chart when it's the only pick)
const slipStkBox = o => slipStk(o, true, true);
function slipStk(o, big, boxOnly){
  if (!o.player || isLive(o) || isFut(o)) return '';
  const st = stkStat(o.market_key), r = st && X.form[o.match_id]?.rows.find(x=>x.stat===st && pnorm(x.player)===pnorm(o.player));
  if (!r || r.vals.length<4) return '';
  const td = st==='td', under = o.label==='Under';
  if (td ? o.label!=='Yes' : !(o.label==='Over' || under) || o.point==null) return '';
  const line = td ? 0.5 : Number(o.point), alt = parseKey(o.market_key).alt, s = stkOf(r, line, under), streak = s.k>=4;
  const lab = td ? 'Scored' : under ? `Under ${num(line)}` : alt ? `${Math.ceil(line)}+` : `Over ${num(line)}`;
  let h = `<div class="lstk ${streak ? (under ? 'cold' : 'hot') : ''}">${streak ? (under ? SNOW(13) : FLAME(13)) : ''}<span>${esc(lab)} in ${s.k} of the last ${s.n}${s.run>=2 ? ` · ${s.run} straight` : ''}</span></div>`;
  if (big && !boxOnly) return h;
  if (big){
    const unit = td ? 'touchdowns' : stkUnit(st, sportId(matchOf(o)));
    h = `<div class="lstkbox">${plChart(s.l5.map((v,i)=>({ v, label:s.lab5[i] || '' })), line, td ? '1 TD' : alt ? `${Math.ceil(line)}+` : num(line))}
      <small>Averaging ${s.avg.toFixed(1)} ${esc(unit)} · ${td ? 'scored' : under ? 'under' : 'over'} in ${s.k10} of the last ${s.n10} · ESPN, this season</small></div>`;
  }
  return h;
}
// BetSim model: how a player's stat could land tonight, from the game model's simulated games, with the pick's line
const SIM_STAT = { player_points:['pts','points'], player_rebounds:['reb','rebounds'], player_assists:['ast','assists'], player_threes:['tpm','threes'], player_blocks:['blk','blocks'], player_steals:['stl','steals'] };
const SIM_STAT_BY = { nba: SIM_STAT, ncaab: SIM_STAT, nhl: { player_points:['pts','points'], player_goals:['g','goals'], player_assists:['a','assists'], player_shots_on_goal:['sog','shots on goal'], player_total_saves:['sv','saves'] } };
SIM_STAT_BY.nfl = SIM_STAT_BY.ncaaf = { player_pass_yds:['pyd','pass yds'], player_pass_attempts:['patt','pass attempts'], player_pass_completions:['pcmp','completions'], player_pass_tds:['ptd','pass TDs'],
  player_rush_yds:['ryd','rush yds'], player_rush_attempts:['ratt','carries'], player_reception_yds:['reyd','rec yds'], player_receptions:['rec','catches'] };
SIM_STAT_BY.soccer = { player_shots:['sh','shots'], player_shots_on_target:['sot','shots on target'], player_goals:['g','goals'], player_assists:['a','assists'], player_goals_assists:['ga','goals + assists'] };
SIM_STAT_BY.mlb = { batter_hits:['h','hits'], batter_total_bases:['tb','total bases'], batter_home_runs:['hr','home runs'], batter_rbis:['rbi','RBIs'], batter_runs_scored:['r','runs'], batter_walks:['bb','walks'], batter_strikeouts:['k','strikeouts'], batter_hits_runs_rbis:['hrr','hits + runs + RBIs'],
  pitcher_strikeouts:['pk','strikeouts'], pitcher_outs:['po','outs'], pitcher_hits_allowed:['ph','hits allowed'], pitcher_walks:['pbb','walks'], pitcher_earned_runs:['per','earned runs'] };
// the books spell some footballers their own way: every word of the shorter name in the longer one, when that fits one player
const simName = (L, name) => { const e = L.find(p=>pnorm(p.name)===pnorm(name)); if (e) return e; const W = s => String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().split(/[^a-z]+/).filter(Boolean), a = W(name), c = L.filter(p=>{ const b = W(p.name), [x, y] = a.length <= b.length ? [a, b] : [b, a]; return x.length > 1 && x.every(w=>y.includes(w)); }); return c.length===1 ? c[0] : undefined; };
function slipSim(o){
  if (!o.player || isLive(o) || isFut(o) || !simOn(sportId(matchOf(o))) || o.point==null) return '';
  const st = SIM_STAT_BY[sportId(matchOf(o))][sgpBase(o.market_key)], under = /^under$/i.test(o.label); if (!st || !(under || /^over$/i.test(o.label))) return '';
  const c = SIM.mods[o.match_id]; if (!c){ SIM.mods[o.match_id] = { d:null, at:0, busy:1 }; simModel(o.match_id).then(d=>{ if (d && S.slip.some(x=>x.match_id===o.match_id)) syncSlip(); }); return ''; }
  const d = c.d, pl = d && ['home','away'].flatMap(w=>{ const t = d.model[w]; return t.bat ? (/^pitcher/.test(o.market_key) ? [t.sp] : t.bat) : [...t.players, t.goalie]; }).filter(p=>p?.name), pq = pl && simName(pl, o.player), h = pq && d.dists?.players?.[pq.id]?.[st[0]];
  if (!h?.length) return '';
  const n = h.reduce((a,b)=>a+b,0), line = Number(o.point), wins = v => under ? v < line : v > line;
  const p = h.reduce((a,c,v)=>a+(wins(v)?c:0),0)/n;
  return `<div class="lstkbox simsp">${distChart(h, line, wins, st[1])}<small>BetSim model: ${esc(o.player)} ${under ? 'stays under' : 'goes over'} ${num(line)} ${esc(st[1])} in about <b>${Math.round(p*100)}%</b> of ${n.toLocaleString()} simulated games${sportId(matchOf(o))==='soccer' ? ' he plays in' : ''}. An estimate, not a price.</small></div>`;
}
// a histogram of simulated values; bars where the pick wins are filled, the line is marked
function distChart(h, line, wins, unit){
  const n = h.reduce((a,b)=>a+b,0); let lo = 0, hi = h.length-1, acc = 0;
  for (let v=0; v<h.length; v++){ acc += h[v]; if (acc/n >= .005){ lo = v; break; } }
  acc = 0; for (let v=h.length-1; v>=0; v--){ acc += h[v]; if (acc/n >= .005){ hi = v; break; } }
  lo = Math.min(lo, Math.floor(line)); hi = Math.max(hi, Math.ceil(line));
  // wide ranges (football yards) go in 5- or 10-wide bins, with a bin edge right after the line so each bin wins or loses whole
  const bw0 = hi-lo+1 > 200 ? 10 : hi-lo+1 > 60 ? 5 : 1, edge = Math.floor(line)+1;
  if (bw0 > 1){ lo = edge - Math.ceil((edge-lo)/bw0)*bw0; hi = edge + Math.ceil((hi+1-edge)/bw0)*bw0 - 1; }
  const bins = []; for (let v=lo; v<=hi; v+=bw0){ let c = 0; for (let u=v; u<v+bw0; u++) c += h[u]||0; bins.push({ v, c }); }
  const W=334, H=130, top=14, bot=22, k = bins.length, slot = W/k, bw = Math.max(1, slot-2), base = H-bot, mx = Math.max(...bins.map(x=>x.c)) || 1;
  let bars = '', labs = '';
  const step = k > 40 ? 10 : k > 20 ? 5 : k > 10 ? 2 : 1;
  bins.forEach(({ v, c }, i)=>{ const x = i*slot+1, y = base-(c/mx)*(base-top), q = Math.min(3, bw/2, base-y);
    const fill = wins(v) ? 'var(--good)' : 'var(--line)', name = bw0 > 1 ? `${v}–${v+bw0-1}` : v;
    bars += `<path d="M${x.toFixed(1)},${base} V${(y+q).toFixed(1)} Q${x.toFixed(1)},${y.toFixed(1)} ${(x+q).toFixed(1)},${y.toFixed(1)} H${(x+bw-q).toFixed(1)} Q${(x+bw).toFixed(1)},${y.toFixed(1)} ${(x+bw).toFixed(1)},${(y+q).toFixed(1)} V${base} Z" style="fill:${fill}"><title>${name} ${esc(unit)}: ${(c/n*100).toFixed(1)}%</title></path>`;
    if (bw0 > 1 ? i % (k > 20 ? 4 : 2) === 0 : v % step === 0) labs += `<text x="${Math.min(x+bw/2, W-1).toFixed(1)}" y="${H-6}" text-anchor="${x+bw/2 > W-10 ? 'end' : 'middle'}" font-size="11" font-weight="600" style="fill:var(--muted)">${v}</text>`; });
  const lx = bw0 > 1 ? ((edge-lo)/bw0)*slot : ((line-lo)+.5)*slot;
  return `<svg class="plchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Simulated ${esc(unit)}, from ${lo} to ${hi}. Line ${num(line)}.">
    <line x1="0" x2="${W}" y1="${base}" y2="${base}" style="stroke:var(--line)"/>${bars}
    <line x1="${lx.toFixed(1)}" x2="${lx.toFixed(1)}" y1="${top-6}" y2="${base}" style="stroke:var(--text);stroke-width:2;stroke-dasharray:4 3"/>
    <text x="${Math.min(W-4, lx+4).toFixed(1)}" y="${top}" font-size="11" font-weight="700" text-anchor="${lx > W-60 ? 'end' : 'start'}" style="fill:var(--text)">${num(line)}</text>${labs}</svg>`;
}
// key players: quarterbacks, and anyone the books offer props on for this game
function keyPlayers(m){
  const set = new Set();
  if (S.game?.id === m.id) for (const o of S.outs) if (o.player && o.market_key.startsWith('player_')) set.add(pnorm(o.player));
  return set;
}
const isKey = (p, keys) => p.pos==='QB' || keys.has(pnorm(p.name));
const weekInj = d => [...d.away.inj, ...d.home.inj].filter(p=>!isLT(p));
// injury status of a player in the game that's open, for the prop rows
function injTag(name){
  const m = S.game, st = m && name ? pOut({ player:name, match_id:m.id }) : '';
  if (st) return ` <span class="itag ${st==='out' ? 'no' : 'warn'}" title="${st==='out' ? 'Listed as out' : 'Listed as doubtful'}">${st==='out' ? 'OUT' : 'D'}</span>`;
  const d = m && sportId(m)==='nfl' && infoOf(m); if (!d || !name) return '';
  const p = [...d.away.inj, ...d.home.inj].find(x=>pnorm(x.name)===pnorm(name)); if (!p || injRank(p.status)>2 && injRank(p.status)!==4) return '';
  return ` <span class="itag ${injRank(p.status)<=1 || injRank(p.status)===4 ? 'no' : 'warn'}" title="${esc(p.status+(p.what?' · '+p.what:''))}">${injShort(p.status)}</span>`;
}
function xInfoStrip(m){
  const d = infoOf(m); if (!d) return '';
  const wk = weekInj(d), n = wk.length, keys = keyPlayers(m);
  const top = wk.filter(p=>isKey(p, keys) && injRank(p.status)<=2).sort((a,b)=>(b.pos==='QB')-(a.pos==='QB') || injRank(a.status)-injRank(b.status))[0];
  const last = s => s.split(' ').filter(w=>!/^(jr|sr|ii|iii|iv|v)\.?$/i.test(w)).slice(1).join(' ') || s;
  const mid = top ? `<b>${esc([top.pos, last(top.name)].filter(Boolean).join(' '))}</b> ${esc(top.status.toLowerCase())}${n>1 ? ` +${n-1} more` : ''}` : n ? `${n} injur${n===1?'y':'ies'}` : 'Matchup';
  return `<button class="istrip" data-xinfo="1" aria-expanded="${X.infoOpen}"><span><b>${esc(d.away.rec || '')}</b>${d.away.streak ? ' · '+d.away.streak : ''}</span><span class="${n?'warn':'muted'}">${mid} ${X.infoOpen?'⌃':'⌄'}</span><span>${d.home.streak ? d.home.streak+' · ' : ''}<b>${esc(d.home.rec || '')}</b></span></button>`
    + (X.infoOpen ? matchupCard(m, d) + (n ? '<button class="linkbtn" data-cat="Info" style="display:block;margin:0 auto 8px">See the injury report ›</button>' : '') : '');
}
function xGameInfo(m){
  const d = infoOf(m);
  if (!d) return X.info[m.id]===null ? '<div class="empty"><b>No info yet</b>ESPN posts records and injuries closer to game week.</div>' : bones('cards');
  const tone = s => injRank(s)<=1 || injRank(s)===4 ? 'no' : injRank(s)===2 ? 'warn' : '';
  const keys = keyPlayers(m);
  const inj = (t, list) => {
    const wk = list.filter(p=>!isLT(p)).sort((a,b)=>isKey(b, keys)-isKey(a, keys) || (b.pos==='QB')-(a.pos==='QB') || injRank(a.status)-injRank(b.status) || a.name.localeCompare(b.name));
    const lt = list.filter(isLT);
    const row = i => { const k = isKey(i, keys);
      return `<div class="irow${k?' key':''}"><div class="lrow"><span class="t"><b>${esc(i.name)}${k ? ' <span class="ikey">KEY</span>' : ''}</b><small>${esc([i.pos, i.what].filter(Boolean).join(' · '))}</small></span><span class="xpill ${tone(i.status)}">${esc(i.status)}</span></div>`
        + (i.note && (k || injRank(i.status)<=1) ? `<p class="inote">${esc(i.note)}</p>` : '') + '</div>'; };
    return `<div class="card"><div class="lmh"><span>${badge(t)} ${esc(nick(t))}</span><span class="muted small">${wk.length} this week</span></div>`
      + (wk.length ? wk.map(row).join('') : '<p class="muted small" style="margin:6px 0 0">Nobody on this week’s report.</p>')
      + (lt.length ? `<p class="inote lt"><b>Injured reserve and long-term (${lt.length}):</b> ${lt.map(p=>esc(p.name)+(p.pos?' ('+esc(p.pos)+')':'')).join(', ')}</p>` : '') + '</div>'; };
  return matchupCard(m, d) + inj(m.away, d.away.inj) + inj(m.home, d.home.inj) + '<p class="disclaimer">Records, stats and injury report from ESPN. Key players are quarterbacks and anyone with props in this game. Bets on players who don’t record a stat are refunded.</p>';
}

// ----- 17. onboarding -----
const SLIDES = [['$0','REAL ODDS.<br>PLAY MONEY.','NFL, NBA, college, NHL, MLB, soccer, cricket, UFC, tennis and golf. Prices come from real US sportsbooks and Kalshi, a prediction market. Your bankroll is pretend, so nothing here can cost you anything.'],
  ['+1','BUILD YOUR SLIP.','Tap any odds to pick it. Add more picks to make a parlay, or bet them one by one. Bets settle on their own after the game.'],
  ['VS','PLAY WITH FRIENDS.','Leaderboards, private leagues and head-to-head duels. Set your own limits any time in Profile.']];
// last intro slide asks for notifications, when this device can show them and hasn't been asked yet
const NOTIFY_SLIDE = ['🔔','NEVER MISS<br>A SWEAT.','Kickoff reminders, results, lead changes and close calls on the bets you make. Every alert is on to start; switch off any of them in Profile.'];
// the tour ends by asking who can see your profile; friends can always see it
const VIS_SLIDE = ['','WHO CAN SEE<br>YOUR PROFILE?','You can change this any time in Profile.'];
const VIS_IC = { private:'<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>', public:'<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.8 3 2.8 15 0 18M12 3c-2.8 3-2.8 15 0 18"/>',
  people:'<circle cx="9" cy="9" r="3.2"/><path d="M3 19c.8-3 3-4.4 6-4.4s5.2 1.4 6 4.4"/><circle cx="17" cy="8" r="2.4"/><path d="M16.5 14.2c2.4.2 3.9 1.5 4.5 3.8"/>' };
const visIc = (k, n=22) => `<svg width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${VIS_IC[k]}</svg>`;
const introSlides = () => [...SLIDES, ...(pushOK() && Notification.permission==='default' ? [NOTIFY_SLIDE] : []), VIS_SLIDE];
// a public profile needs a username, so the choice made in the tour is applied once the player has one
async function applyWantPublic(){
  if (!S.login || !store.get('betsim_wantpublic')) return;
  const { error } = await sb.rpc('set_profile_prefs', { p_player: pid, p_public: true, p_record: true, p_graph: true, p_picks: true, p_stakes: false, p_friends: false });
  if (!error){ store.set('betsim_wantpublic', ''); Y.prefs = null; }
}
function xIntro(done){
  if (store.get('betsim_intro')) return done();
  X.introDone = done; let el = $('#xIntro'); if (!el){ el = document.createElement('div'); el.id = 'xIntro'; el.className = 'intro'; document.body.appendChild(el); }
  document.documentElement.classList.add('introOpen');
  const all = introSlides(), s = all[X.intro], ask = s===NOTIFY_SLIDE;
  if (s===VIS_SLIDE){ const v = X.introVis || 'public';
    const ch = (k, t, d) => `<button class="vis ${v===k?'on':''}" data-introvis="${k}" role="radio" aria-checked="${v===k}">${visIc(k)}<span><b>${t}</b><small>${d}</small></span><i></i></button>`;
    el.innerHTML = `<div class="mid"><div class="tile">${visIc('people', 52)}</div><h2 class="cond">${s[1]}</h2><p>${s[2]}</p>
      <div class="visgrp" role="radiogroup" aria-label="Who can see your profile">${ch('public','Public','Anyone with your link can see your record, graph and picks. Stakes stay hidden unless you switch them on.')}${ch('private','Private','Only friends you accept can see your profile.')}</div>
      ${!S.login ? `<p class="small vis-note ${v==='public'?'':'off'}" aria-live="polite">A public profile needs a username. It goes public when you save your account under Profile.</p>` : ''}</div>
      <div class="dots">${all.map((_,i)=>`<i class="${i===X.intro?'on':''}"></i>`).join('')}</div><button class="btn" data-intro="vis">Continue</button>`;
    return; }
  el.innerHTML = `<div class="mid"><div class="tile cond">${s[0]}</div><h2 class="cond">${s[1]}</h2><p>${s[2]}</p></div>
    <div class="dots">${all.map((_,i)=>`<i class="${i===X.intro?'on':''}"></i>`).join('')}</div>
    ${ask ? `<button class="btn" data-intro="allow">Allow notifications</button><button class="linkbtn" data-intro="skip" style="display:block;margin:12px auto 0">Not now</button>`
      : `<button class="btn" data-intro="next">${X.intro===all.length-1 ? 'Get started' : 'Next'}</button><button class="linkbtn" data-intro="skip" style="display:block;margin:12px auto 0">Skip</button>`}`;
}
function introStep(k){
  if (k==='next' && X.intro < introSlides().length-1){ X.intro++; return xIntro(X.introDone); }
  const all = introSlides(), ni = all.indexOf(NOTIFY_SLIDE), at = all[X.intro];
  if (k==='skip' && at!==NOTIFY_SLIDE && ni > X.intro){ X.intro = ni; return xIntro(X.introDone); } // skipping the tour still offers notifications
  if (k==='allow') togglePush('allow').catch(()=>toast('Couldn’t turn on notifications. Try again in Profile → Notifications.')); // asks for permission inside this tap
  if (k!=='vis'){ X.intro = all.length-1; return xIntro(X.introDone); } // then the profile question, which always comes last
  store.set('betsim_wantpublic', (X.introVis || 'public')==='public' ? '1' : ''); applyWantPublic();
  store.set('betsim_intro','1'); $('#xIntro')?.remove(); document.documentElement.classList.remove('introOpen'); X.introDone?.();
}
const COACH = [['[data-gid]','Tap a game','See every bet on it: spread, total, touchdown scorers and more.'],
  ['nav.tabs [data-tab=discover]','Discover','Your spot on the leaderboard, the race, weekly awards and lines on the move.'],
  ['nav.tabs [data-tab=bets]','Your bets live here','Open and settled bets, your graph, and Insights on what works for you.'],
  ['nav.tabs [data-tab=profile]','Profile','Friends, leagues and duels, plus reminders and your own betting limits.']];
function xCoach(){
  let el = $('#xCoach'); if (X.coach < 0 || X.coach >= COACH.length){ el?.remove(); return; }
  const [q, t, s] = COACH[X.coach], tg = document.querySelector(q); if (!tg){ X.coach++; return xCoach(); }
  if (!el){ el = document.createElement('div'); el.id = 'xCoach'; el.className = 'coach'; document.body.appendChild(el);
    for (const ev of ['wheel','touchmove']) el.addEventListener(ev, e=>e.preventDefault(), { passive:false }); } // the page holds still under the tip, so the cut-out stays on its target
  // the target can sit below the fold (the checklist and streaks come first): bring it into view, or the tip and its buttons land off screen
  let r = tg.getBoundingClientRect();
  const top = ($('header')?.getBoundingClientRect().bottom || 0) + 8, bot = ($('nav.tabs')?.getBoundingClientRect().top || innerHeight) - 8;
  if (getComputedStyle(tg.closest('nav') || tg).position !== 'fixed' && (r.top < top || r.bottom > bot)){
    window.scrollBy(0, r.top - top - Math.max(0, (bot - top - r.height) / 2)); r = tg.getBoundingClientRect(); }
  const below = r.bottom < innerHeight*0.55, pad = 6;
  el.innerHTML = `<div class="hole" style="top:${r.top-pad}px;left:${Math.max(4, r.left-pad)}px;width:${Math.min(innerWidth-8, r.width+pad*2)}px;height:${r.height+pad*2}px"></div>
    <div class="tip" role="dialog" aria-label="${esc(t)}" style="${below ? `top:${r.bottom+16}px` : `bottom:${innerHeight-r.top+16}px`}"><b>${t}</b><p>${s}</p>
      <div><small>${X.coach+1} of ${COACH.length}</small><span><button class="linkbtn" data-coach="skip">Skip</button><button class="mini dark" data-coach="next">${X.coach===COACH.length-1?'Done':'Got it'}</button></span></div></div>`;
}
function coachStep(k){ X.coach = k==='skip' ? COACH.length : X.coach+1; if (X.coach >= COACH.length) store.set('betsim_coach','1'); xCoach(); }
function maybeCoach(){
  if (store.get('betsim_coach')){ clearInterval(X.coachT); return; }
  if (X.coach >= 0) return;
  if (EX.guide || $('#xIntro') || ['pending'].includes(store.get('betsim_guide'))) return;
  if (S.bets.length){ store.set('betsim_coach','1'); return; }
  if (!S.login || S.player?.onboarded===false || S.tab!=='games' || S.game || S.gview!=='games' || document.querySelector('.dlg.open') || $('#xIntro') || $('#slip').classList.contains('open') || !document.querySelector('[data-gid]')) return;
  window.scrollTo(0,0); X.coach = 0; xCoach();
}
