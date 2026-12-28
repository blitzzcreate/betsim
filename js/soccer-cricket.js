'use strict';
// ================= soccer =================
// Prices come from the soccer function: Kalshi's, then Polymarket's for what Kalshi doesn't list, then the sportsbooks'. The home side
// is named first, a draw is a result of its own, and match bets count 90 minutes plus stoppage time.
const soc = m => sportId(m)==='soccer';
const homeFirst = m => ck(m) || soc(m) || uf(m) || tn(m) || gf(m);
const scOrd = (o, m) => [m.home, 'Draw', 'No goal', m.away, 'Yes', 'No'].indexOf(o.label) + (o.label.startsWith(m.home + ' or ') ? (o.label.endsWith(' Draw') ? 1 : 2) : / or Draw$/.test(o.label) ? 3 : 0);
const scBtn = (o, base) => { if (base==='double_chance') return o.label.split(' or ').map(t=>t==='Draw' ? 'draw' : nick(t)).join(' or ');
  if (base==='correct_score'){ const [a, b] = String(o.label).split('|').map(x=>x.split(':')); if (a && b) return { n: +a[1]===+b[1] ? 'Draw' : nick(+a[1] > +b[1] ? a[0] : b[0]), v: `${a[1]}–${b[1]}` }; }
  return SOC[o.label] ? nick(o.label) : selText(o); };
function scCard(m, g){
  const lv = !!g, L = (lv ? S.liveL?.[m.id] : S.lines[m.id]) || [], n = lv ? myBetsOn(m) : 0, tt = lv ? liveMain(L, 'Game|Total goals') : null, sc = v => Number.isFinite(v) ? v : '';
  const res = l => L.find(o=>(lv ? o.grp==='Game|Match result' : o.market_key==='h2h_3_way') && o.label===l), ov = lv ? tt?.[0] : L.find(o=>o.market_key==='totals' && o.label==='Over'), un = lv ? tt?.[1] : L.find(o=>o.market_key==='totals' && o.label==='Under');
  const row = (t, v) => `<div class="tr">${badge(t)}<span class="tn cond${lw(t)}">${esc(nick(t))}</span>${lv ? `<b class="cks cond">${sc(v)}</b>` : ''}</div>`, h = res(m.home), d = res('Draw'), a = res(m.away);
  return `<article class="gcard ckc ${lv ? 'lcard' : ''} ${S.backTo===m.id?'vt-hero':''}" data-gid="${m.id}">${lv ? `<div class="lgh"><span class="live">● ${esc(g.detail||'Live')}</span><span class="xpill">LIVE</span></div>` : ''}${S.top || ['all','intl'].includes(lgOn()) ? `<div class="lgn">${esc(lgName(m))}</div>` : ''}
    ${row(m.home, g?.hs)}${row(m.away, g?.as)}${h || d || a ? `<div class="ckb">${homeBtn(h, tAbbr(m.home), nick(m.home)+' to win')}${homeBtn(d, 'DRAW', 'The match to end level')}${homeBtn(a, tAbbr(m.away), nick(m.away)+' to win')}</div>` : ''}
    ${ov || un ? `<div class="ckb">${homeBtn(ov, ov ? `Over ${num(ov.point)} goals` : null, ov ? fullSel(ov) : '')}${homeBtn(un, un ? `Under ${num(un.point)} goals` : null, un ? fullSel(un) : '')}</div>` : ''}
    <button class="gmore" data-game="${m.id}"><span>${n ? `You have ${n} bet${n===1?'':'s'} on this match` : esc(lv ? LIVE_MORE.soccer : SPORTS.soccer.more)}</span><span class="go">${lv ? 'Live bets' : 'More bets'} ›</span></button></article>`;
}
// Every competition, biggest first: [id, name, ESPN's league, national teams]. The server's list is supabase/functions/soccer/leagues.ts.
const LGL = [['epl','Premier League','eng.1'],['ucl','Champions League','uefa.champions'],['laliga','La Liga','esp.1'],['seriea','Serie A','ita.1'],['bundesliga','Bundesliga','ger.1'],['ligue1','Ligue 1','fra.1'],['mls','MLS','usa.1'],['uel','Europa League','uefa.europa'],
  ['uecl','Conference League','uefa.europa.conf'],['ligamx','Liga MX','mex.1'],['facup','FA Cup','eng.fa'],['eflcup','EFL Cup','eng.league_cup'],['copadelrey','Copa del Rey','esp.copa_del_rey'],['coppaitalia','Coppa Italia','ita.coppa_italia'],['dfbpokal','DFB-Pokal','ger.dfb_pokal'],
  ['champ','EFL Championship','eng.2'],['portugal','Liga Portugal','por.1'],['eredivisie','Eredivisie','ned.1'],['scotland','Scottish Premiership','sco.1'],['saudi','Saudi Pro League','ksa.1'],['brazil','Brasileirão','bra.1'],['libertadores','Copa Libertadores','conmebol.libertadores'],['nwsl','NWSL','usa.nwsl'],
  ['worldcup','World Cup','fifa.world',1],['euro','European Championship','uefa.euro',1],['copaamerica','Copa América','conmebol.america',1],['asiancup','AFC Asian Cup','afc.asian.cup',1],['afcon','Africa Cup of Nations','caf.nations',1],['goldcup','Gold Cup','concacaf.gold',1],["wwc","Women’s World Cup",'fifa.wwc',1],
  ['nations','UEFA Nations League','uefa.nations',1],['euroq','Euro qualifying','uefa.euroq',1],['afconq','Africa Cup qualifying','caf.nations_qual',1],['concacafnl','Concacaf Nations League','concacaf.nations.league',1],['friendly','International friendly','fifa.friendly',1]];
const LGS = Object.fromEntries(LGL.map(([id, name, es, intl], i)=>[id, { id, name, es, intl: !!intl, i }]));
const lgName = m => soc(m) ? LGS[m.info?.lg]?.name || m.league || 'Soccer' : '';
// names, abbreviations and colours for teams the table above doesn't have, as ESPN gave them with the match
function scTeams(ms){ for (const m of ms) if (soc(m) && m.info?.t) for (const [t, x] of [[m.home, m.info.t.h], [m.away, m.info.t.a]]) if (x && !SOC[t] && !CRK[t]) SOC[t] = [String(x.a || t.slice(0, 3)).toUpperCase().slice(0, 5), hexOk(x.c) ? x.c : '3F4654', x.s || t]; }
// The filter of the Soccer and Cricket tabs. A match's (or a season market's) group: its league; national teams are one group.
const ckLg = m => { const c = String(m.info?.comp || m.league || 'Other').replace(/\s+(19|20)\d\d(\/\d\d)?$/, '').trim(), nat = t => !!CRK[ckBase(t)] && Object.keys(CRK).indexOf(ckBase(t)) < 18;
  return (nat(m.home) && nat(m.away)) || /\btours? of\b|\bT20Is?\b|\bODIs?\b|^Test Match|\bICC\b|World Cup|Asia Cup|Qualifier/i.test(c) ? (m.info?.women || / Women$/.test(m.home) ? 'wintl' : 'intl') : c; };
const lgOf = m => soc(m) ? (LGS[m.info?.lg]?.intl ? 'intl' : m.info?.lg || 'other') : ck(m) ? ckLg(m) : tn(m) ? tnTour(m) : null;
const futLg = f => { if (futSport(f.m)!=='soccer') return null; const k = f.m.sport_key.split(':')[2].split('-')[0]; return LGS[k] ? (LGS[k].intl ? 'intl' : k) : 'other'; };
const lgOn = () => ['soccer','cricket','tennis'].includes(S.sport) && S.lg[S.sport] || 'all';
const inLg = m => { const k = lgOn(); return k==='all' || lgOf(m)===k; };
// chips: All, the leagues with matches (biggest first, with how many), then the quiet ones
function lgChips(){
  if (S.sport==='tennis') return tnChips();
  if (S.sport!=='soccer' && S.sport!=='cricket') return '';
  const n = new Map(); for (const m of S.matches) if (inSport(m) && gameState(m).state!=='post'){ const k = lgOf(m); n.set(k, (n.get(k) || 0) + 1); }
  const names = S.sport==='soccer' ? [...LGL.filter(l=>!l[3]).map(l=>[l[0], l[1]])] : [['intl','International'], ['wintl','Women’s international'], ...[...n.keys()].filter(k=>k!=='intl' && k!=='wintl').sort((a, b)=>CK_LEAGUE.test(b) - CK_LEAGUE.test(a) || a.localeCompare(b)).map(k=>[k, k])];
  if (S.sport==='soccer') names.splice(2, 0, ['intl','International']);
  const list = [...names.filter(x=>n.get(x[0])), ...names.filter(x=>!n.get(x[0]))], on = lgOn();
  if (on!=='all' && !names.some(x=>x[0]===on)){ delete S.lg[S.sport]; return lgChips(); }
  if (names.length < 2) return '';
  return `<div class="fgrp lgs" role="group" aria-label="League">${[['all','All leagues'], ...list].map(([k, t])=>`<button class="chip cond ${k===on?'on':''} ${k==='all' || n.get(k) ? '' : 'quiet'}" data-lg="${esc(k)}" aria-pressed="${k===on}">${esc(t)}${n.get(k) ? `<i>${n.get(k)}</i>` : ''}</button>`).join('')}</div>`;
}
function futLgChips(){ const has = new Set((S.fut || []).map(futLg).filter(Boolean)), L = [['all','All leagues'], ...[...LGL.slice(0, 2), ['intl','International'], ...LGL.slice(2)].filter(l=>!l[3] && (has.has(l[0]) || l[0]===lgOn()))]; return L.length < 3 ? '' : `<div class="fgrp lgs" role="group" aria-label="League">${L.map(l=>`<button class="chip cond ${l[0]===lgOn()?'on':''}" data-lg="${l[0]}">${esc(l[1])}</button>`).join('')}</div>`; }
const lgLabel = k => k==='intl' ? 'international' : k==='wintl' ? 'women’s international' : LGS[k]?.name || k;
// nothing with odds in this league: its next fixtures, from ESPN's schedule
function scEmpty(){
  const k = lgOn(), F = (X.scFix ??= {})[k] ??= { at:0 }, from = k==='all' ? ['epl','ucl','laliga','mls'] : k==='intl' ? LGL.filter(l=>l[3]).map(l=>l[0]) : [k];
  if (Date.now() - F.at > 3600e3 && !F.busy){ F.busy = true; (async ()=>{ const out = [], now = new Date();
      for (let i = 0; i < 4 && !out.length; i++){ const d = new Date(now.getFullYear(), now.getMonth() + i, 1), q = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`;
        const got = await Promise.all(from.map(async id=>[id, (await espn(`soccer/${LGS[id].es}/scoreboard?dates=${q}&limit=300`).catch(()=>null))?.events || []]));
        for (const [id, evs] of got) for (const e of evs){ const c = e.competitions?.[0]?.competitors || [], t = w => c.find(x=>x.homeAway===w)?.team, h = t('home'), a = t('away');
          if (e.status?.type?.state!=='pre' || !(new Date(e.date) > now) || !h || !a || /\b(TBD|winner|runner|loser|place)\b/i.test(h.displayName + ' ' + a.displayName)) continue;
          scTeams([{ sport_key:'soccer', home:h.displayName, away:a.displayName, info:{ t:{ h:{ a:h.abbreviation, c:h.color, s:h.shortDisplayName }, a:{ a:a.abbreviation, c:a.color, s:a.shortDisplayName } } } }]);
          out.push({ at:e.date, h:h.displayName, a:a.displayName, lg:id }); } }
      F.rows = out.sort((a, b)=>new Date(a.at) - new Date(b.at)).slice(0, 10); })().catch(()=>{}).finally(()=>{ F.busy = false; F.at = Date.now(); if (S.tab==='games' && S.sport==='soccer' && !S.game) softRender(viewKey()); }); }
  const R = F.rows || [], days = R.length ? Math.ceil((new Date(R[0].at) - Date.now())/864e5) : 0; let last = '';
  const L = k==='all' ? 'soccer' : lgLabel(k);
  return `<div class="empty"><b>${R.length ? (days > 10 ? `The next ${esc(L)} match is ${esc(new Date(R[0].at).toLocaleDateString(undefined, { weekday:'long', month:'long', day:'numeric' }))}` : `No ${esc(L)} odds posted yet`) : F.at ? `No ${esc(L)} matches with odds right now` : 'Checking the schedule…'}</b>You can bet on a match once real prices are posted for it, from 10 days before kickoff: the result, goals, halves and, for the bigger leagues, scorers, corners and exact scores.${k==='all' ? otherSports() : ''}</div>`
    + (R.length ? `<div class="day cond">NEXT MATCHES</div><div class="list scfx">${R.map(f=>{ const d = dayKey(f.at), nd = d!==last; last = d; return `${nd ? `<div class="scd">${esc(d)}</div>` : ''}<div class="scf">${badge(f.h)}<b class="cond">${esc(nick(f.h))} v ${esc(nick(f.a))}</b>${badge(f.a)}<small>${from.length > 1 ? esc(LGS[f.lg].name) + ' · ' : ''}${esc(timeStr(f.at))}</small></div>`; }).join('')}</div><p class="disclaimer">Schedule from ESPN.</p>` : '');
}
// ESPN's match summary: each player's numbers, the first scorer, the score by half and corners
function scBox(s){
  const stats = {}, cs = s.header?.competitions?.[0]?.competitors || [], half = w => (cs.find(x=>x.homeAway===w)?.linescores || []).map(x=>Number(x.displayValue)), cor = w => { const v = (s.boxscore?.teams || []).find(t=>t.homeAway===w)?.statistics?.find(x=>x.name==='wonCorners'); return v ? Number(v.displayValue) : null; };
  for (const t of s.rosters || []) for (const p of t.roster || []){ const v = Object.fromEntries((p.stats || []).map(x=>[x.name, Number(x.value)])); stats[pnorm(p.athlete?.displayName)] = { goals: v.totalGoals || 0, assists: v.goalAssists || 0, shots: v.totalShots || 0, sot: v.shotsOnTarget || 0, cards: (v.yellowCards || 0) + (v.redCards || 0) }; }
  const ev = (s.keyEvents || []).filter(k=>k.text && !/delay/i.test(k.type?.text || '')), goals = ev.filter(k=>k.scoringPlay && !k.shootout);
  return { stats, scorers: goals.filter(k=>!/own goal/i.test(k.type?.text || '')).map(k=>pnorm(k.participants?.[0]?.athlete?.displayName)), first: goals[0]?.team?.displayName || null, half: { h:half('home'), a:half('away') }, cor: { h:cor('home'), a:cor('away') }, ids:{}, sum: s, // the summary itself, for the BetSim model
    plays: ev.map((k, i)=>({ id:String(k.id ?? i), t:k.text, per:k.period?.number ?? null, clk:k.clock?.displayValue ?? null, hs:NaN, as:NaN, sc:!!k.scoringPlay, ids:[] })) };
}
// how a soccer bet is doing right now
function scLeg(l, g, score, clock){
  const { base, period } = parseKey(l.market_key), b = X.box?.[l.away+'|'+l.home], out = (k, good, text, w = 50, x = {}) => ({ k, good, text, close: k==='live' ? 1 : 99, w, score, clock, ...x }), unk = { k:'unk', text:'In play', close:50, w:50, score, clock };
  const corner = /corners$/.test(base), per = Number(g.per) || 0; let h = g.hs, a = g.as, done = g.state==='post', first = null;
  if (corner){ if (b?.cor.h==null || period) return unk; h = b.cor.h; a = b.cor.a; }
  else if (period==='h1'){ if (per > 1 || done){ if (b?.half.h[0]==null) return unk; h = b.half.h[0]; a = b.half.a[0]; done = true; } }
  else if (period==='h2'){ if (per < 2) return { ...unk, text:'Starts at half-time' }; if (b?.half.h[1]==null) return unk; h = b.half.h[1]; a = b.half.a[1]; }
  else if (per > 2){ if (b?.half.h[1]==null) return unk; h = b.half.h[0] + b.half.h[1]; a = b.half.a[0] + b.half.a[1]; done = true; }
  const home = l.sel_label===l.home, d = home ? h - a : a - h, pt = Number(l.sel_point), st = ok => done ? (ok ? 'won' : 'lost') : 'live', lvl = h===a, unit = corner ? 'corner' : 'goal', pl = n => `${n} ${unit}${n===1 ? '' : 's'}`;
  if (base==='h2h_3_way') return l.sel_label==='Draw' ? out(st(lvl), lvl, lvl ? 'Level' : `Not level: ${Math.max(h, a)}–${Math.min(h, a)}`, lvl ? 60 : 25) : out(st(d > 0), d > 0, d > 0 ? `Winning by ${d}` : d < 0 ? `Losing by ${-d}` : 'Level, needs a goal', d > 0 ? 75 : d < 0 ? 15 : 40, { amber:d===0 });
  if (base==='draw_no_bet') return done && !d ? out('void', false, 'Draw: refunded', 50) : out(st(d > 0), d > 0, d > 0 ? `Winning by ${d}` : d < 0 ? `Losing by ${-d}` : 'Level: refunded as it stands', d > 0 ? 75 : d < 0 ? 15 : 50, { tie:!d });
  if (base==='double_chance'){ const ok = l.sel_label===`${l.home} or Draw` ? h >= a : l.sel_label===`${l.away} or Draw` ? a >= h : !lvl; return out(st(ok), ok, done ? `Finished ${Math.max(h, a)}–${Math.min(h, a)}` : ok ? 'Winning as it stands' : 'Losing as it stands', ok ? 70 : 25); }
  if (base==='spreads'){ const m = d + pt; return out(st(m > 0), m > 0, m > 0 ? 'Covering' : `${Math.ceil(-m)} goal${Math.ceil(-m)===1 ? '' : 's'} short`, m > 0 ? 70 : 25); }
  if (base==='btts'){ const both = h > 0 && a > 0, yes = l.sel_label==='Yes'; if (both) return out(yes ? 'won' : 'lost', yes, 'Both have scored', 100); return done ? out(yes ? 'lost' : 'won', !yes, 'One side didn’t score', 100) : out('live', !yes, h || a ? `Only ${nick(h ? l.home : l.away)} so far` : 'No goals yet', h || a ? 50 : 20, { amber:yes }); }
  if (/^(totals|team_totals|total_corners|team_corners)$/.test(base)){ const t = /^team_/.test(base) ? (l.sel_player===l.home ? h : a) : h + a, over = l.sel_label==='Over';
    if (t > pt) return out(over ? 'won' : 'lost', over, over ? `Hit · ${pl(t)}` : `Over the line · ${pl(t)}`, 100);
    return done ? out(over ? 'lost' : 'won', !over, `Finished on ${pl(t)}`, 100) : out('live', !over, over ? `${pl(t)}, needs ${Math.floor(pt) + 1 - t} more` : `${pl(t)}, line ${num(pt)}`, over ? Math.max(6, t/(pt || 1)*100) : Math.max(6, 100 - t/(pt || 1)*100), { amber:over }); }
  if (base==='correct_score'){ const [x, y] = String(l.sel_label).split('|').map(v=>Number(v.split(':')[1])), ok = x===h && y===a; return !ok && (h > x || a > y) ? out('lost', false, 'Can’t happen now', 100) : out(st(ok), ok, ok ? 'Right on it' : `Needs ${x - h + y - a} more goal${x - h + y - a===1 ? '' : 's'}`, ok ? 70 : 20, { amber:!ok }); }
  if (base==='first_team_to_score'){ if (!(g.hs + g.as)) return done ? out(l.sel_label==='No goal' ? 'won' : 'lost', l.sel_label==='No goal', 'No goals', 100) : out('live', l.sel_label==='No goal', 'No goals yet', 30, { amber:true }); if (l.sel_label==='No goal') return out('lost', false, 'There’s been a goal', 100);
    first = b?.first || (!g.as ? l.home : !g.hs ? l.away : null); return first ? out(first===l.sel_label ? 'won' : 'lost', first===l.sel_label, first===l.sel_label ? 'Scored first' : 'The other side scored first', 100) : unk; }
  return unk;
}

// ================= cricket =================
// Matches and prices come from the cricket function (Kalshi's; a Test's from the sportsbooks when Kalshi hasn't listed it). A Test
// has a third side, the Draw. Once a match starts the live function's in-game prices take over (Kalshi's). Scores and the scorecard are ESPN's, read by the app every 30 seconds.
const ck = m => sportId(m)==='cricket';
// name: [abbreviation, colour, second colour, short name]
const CRK = { 'India':['IND','1B4FBF','FF8F1C'],'Australia':['AUS','FFCD00','00843D'],'England':['ENG','0B2A5B','CE1124'],'New Zealand':['NZ','111111','FFFFFF'],'South Africa':['SA','007A4D','FFB81C'],'Pakistan':['PAK','01411C','FFFFFF'],
  'Sri Lanka':['SL','1B3A8A','F9C80E'],'Bangladesh':['BAN','006A4E','F42A41'],'West Indies':['WI','7B0041','F2A900'],'Afghanistan':['AFG','0066B3','D32011'],'Ireland':['IRE','0C8B4B','FFFFFF'],'Zimbabwe':['ZIM','D40000','FFD200'],
  'Scotland':['SCO','1B2A5C','FFFFFF'],'Netherlands':['NED','FF6B00','21468B'],'United Arab Emirates':['UAE','C8102E','00732F','UAE'],'United States of America':['USA','0A3161','B31942','USA'],'Nepal':['NEP','C8102E','003893'],'Namibia':['NAM','003580','D21034'],
  'Mumbai Indians':['MI','045093','D1AB3E','Mumbai'],'Chennai Super Kings':['CSK','F9CD05','0081E9','Chennai'],'Royal Challengers Bengaluru':['RCB','C8102E','111111','Bengaluru'],'Kolkata Knight Riders':['KKR','3A225D','F2D16B','Kolkata'],'Sunrisers Hyderabad':['SRH','F26522','111111','Hyderabad'],
  'Rajasthan Royals':['RR','D6006E','254AA5','Rajasthan'],'Delhi Capitals':['DC','17479E','EF1B23','Delhi'],'Punjab Kings':['PBKS','D71920','A7A9AC','Punjab'],'Gujarat Titans':['GT','1B2133','C5A46D','Gujarat'],'Lucknow Super Giants':['LSG','0057E2','F28B00','Lucknow'],
  'Sydney Sixers':['SIX','D5148C','111111','Sixers'],'Sydney Thunder':['THU','78BE20','111111','Thunder'],'Melbourne Stars':['STA','00A651','111111','Stars'],'Melbourne Renegades':['REN','D71920','111111','Renegades'],'Perth Scorchers':['SCO','F26722','111111','Scorchers'],
  'Adelaide Strikers':['STR','0084D6','111111','Strikers'],'Brisbane Heat':['HEA','20A39E','E4002B','Heat'],'Hobart Hurricanes':['HUR','6C3FA0','111111','Hurricanes'] };
const CK_OLY = [['Great Britain','GBR','0B2A5B','CE1124'],['Oman','OMA','C8102E','FFFFFF'],['Canada','CAN','C8102E','FFFFFF'],['Trinidad and Tobago','TTO','C8102E','111111'],['Guyana','GUY','00843D','FFD100'],['Barbados','BAR','00267F','FFC726'],['Jamaica','JAM','007749','FFB81C'],
  ['Antigua and Barbuda','ANT','CE1126','0072C6'],['Saint Kitts and Nevis','SKN','009739','C8102E'],['Saint Lucia','LCA','3E7FB1','FFCF00'],['Saint Vincent and the Grenadines','VIN','002674','009E60'],['Grenada','GRN','CE1126','007A5E'],['Dominica','DMA','006B3F','FCD116']];
const CK_PAL = ['2F6DB5','B5442F','2F8F5B','8A4FB0','B0812F','2F8F9B','B03A6B','5B6B2F','3F5AA8','96502E'];
const ckBase = t => String(t || '').replace(/ Women$/, '');
const ckAb = t => { const w = ckBase(t).replace(/[^A-Za-z ]/g, '').split(/\s+/).filter(Boolean); return (w.length > 1 ? w.map(x=>x[0]).join('').slice(0, 4) : (w[0] || '?').slice(0, 3)).toUpperCase(); };
// names, abbreviations and colours for every side on the board (nick, tAbbr, badge and teamColor read them)
function ckTeams(ms){
  const L = [];
  for (const [d, [a, c, c2, s]] of Object.entries(CRK)) for (const w of [0, 1]) L.push({ d: d + (w ? ' Women' : ''), l:'', n:'', s: (s || d) + (w ? ' W' : ''), a, c, c2 });
  // the other countries in the Olympic qualifying market
  for (const [d, a, c, c2] of CK_OLY) L.push({ d, l:'', n:'', s:d, a, c, c2 });
  for (const m of ms) if (ck(m)) for (const [t, ab] of [[m.home, m.info?.hab], [m.away, m.info?.aab]]) if (!CRK[ckBase(t)]){
    let h = 0; for (const x of ckBase(t)) h = (h*31 + x.charCodeAt(0)) >>> 0;
    L.push({ d:t, l:'', n:'', s: t.replace(/ Women$/, ' W'), a: (ab || ckAb(t)).slice(0, 5).toUpperCase(), c: CK_PAL[h % CK_PAL.length], c2:'FFFFFF' }); }
  addTeams(L);
}
// how big a match is, for the order of the list: 0 men's and 1 women's internationals between Test nations, 2 the big leagues, 3 the rest
const CK_NAT = new Set(Object.keys(CRK).slice(0, 12)), CK_LEAGUE = /indian premier|\bIPL\b|big bash|\bBBL\b|\bWPL\b|women's premier league|hundred|pakistan super|\bPSL\b|caribbean premier|\bCPL\b|SA20|ILT20|major league cricket|lanka premier|bangladesh premier/i;
const ckRank = m => CK_NAT.has(ckBase(m.home)) && CK_NAT.has(ckBase(m.away)) ? (m.info?.women ? 1 : 0) : ckTop(m) || CK_LEAGUE.test(`${m.info?.comp || ''} ${m.league || ''}`) ? 2 : 3;
const ckBig = (a, b) => ckRank(a.m) - ckRank(b.m) || (a.m.commence_time < b.m.commence_time ? -1 : a.m.commence_time > b.m.commence_time ? 1 : 0);
const ckTop = m => !!CRK[ckBase(m.home)] && !!CRK[ckBase(m.away)];
const ckFmt = m => (m.info?.fmt==='ODI' ? 'One-day' : m.info?.fmt || 'T20') + (m.info?.women ? ' · Women' : '');
const ckShort = s => String(s || '').replace(/\s*\(.*?\)/g, '');
// the live score: ESPN's own text, newest copy first (the app's, else what the server last saved)
function ckState(m){
  const i = { ...(m.info || {}), ...(S.ck?.[m.info?.esp] || {}) }, over = m.status!=='open' || i.state==='post', state = over ? 'post' : started(m) ? 'in' : 'pre';
  const note = i.note && !/^starts at/i.test(i.note) ? i.note : '';
  return { ck:true, state, at:i.a || '', ht:i.h || '', note, toss:i.toss || '', wait: state==='in' && i.state==='pre', detail: state==='post' ? 'Final' : state==='in' ? (i.state==='pre' ? 'Not started yet' : 'Live') : '' };
}
// {bat: side batting, runs, wkts, balls, max, target, need, left} for a limited-overs match in progress
const ckBalls = o => { const [a, b] = String(o).split('.'); return Number(a)*6 + Number(b || 0); };
function ckChase(m, g = ckState(m)){
  const max0 = { T20:120, ODI:300, Hundred:100, T10:60 }[m.info?.fmt]; if (!max0 || g.state!=='in') return null;
  const read = s => { const r = /^(\d+)(?:\/(\d+))?/.exec(s); if (!r) return null; const ov = /\(([\d.]+)(?:\/([\d.]+))? ov/.exec(s), t = /target (\d+)/.exec(s);
    return { runs:+r[1], wkts: r[2]!=null ? +r[2] : 10, balls: ov ? ckBalls(ov[1]) : null, max: ov?.[2] ? ckBalls(ov[2]) : max0, target: t ? +t[1] : null }; };
  const h = read(g.ht), a = read(g.at), side = h?.target ? 'home' : a?.target ? 'away' : h && !a ? 'home' : a && !h ? 'away' : null; if (!side) return null;
  const x = side==='home' ? h : a, o = side==='home' ? a : h; if (x.balls==null) return x.target ? null : { side, ...x, first:true };
  return { side, ...x, first: !x.target, other: o, need: x.target ? Math.max(0, x.target - x.runs) : null, left: x.max - x.balls };
}
const ckSay = (m, g = ckState(m)) => { const c = ckChase(m, g); if (c?.target && c.need > 0 && c.left > 0) return `${nick(c.side==='home' ? m.home : m.away)} need ${c.need} run${c.need===1?'':'s'} from ${c.left} ball${c.left===1?'':'s'}`; return g.note || (g.wait ? 'Waiting for the first ball' : g.toss ? 'Toss: ' + g.toss.replace(' ,', ',') : ''); };
async function ckScores(){
  const on = S.matches.filter(m=>ck(m) && m.status==='open' && m.info?.esp && new Date(m.commence_time) - Date.now() < 30*60e3); if (!on.length) return;
  const d8 = t => new Date(t).toISOString().slice(0, 10).replace(/-/g, ''), days = [...new Set([d8(Date.now()), ...on.map(m=>d8(m.commence_time))])].slice(0, 4), txt = s => { const t = document.createElement('textarea'); t.innerHTML = String(s ?? '').replace(/<[^>]+>/g, ''); return t.value; };
  const out = { ...(S.ck || {}) };
  await Promise.all(days.map(async d=>{ try {
    const j = await (await fetch('https://site.api.espn.com/apis/personalized/v2/scoreboard/header?sport=cricket&dates='+d)).json();
    for (const l of j.sports?.[0]?.leagues || []) for (const e of l.events || []){ const id = `${l.id}/${e.id}`, m = on.find(x=>x.info.esp===id); if (!m) continue;
      const c = k => (e.competitors || []).find(x=>x.homeAway===k), h = c(m.info.flip ? 'away' : 'home'), a = c(m.info.flip ? 'home' : 'away');
      out[id] = { state:e.status, h:txt(h?.score), a:txt(a?.score), note:txt(e.fullStatus?.summary || e.summary), toss:txt((e.notes || []).find(n=>n.type==='toss')?.text) || m.info.toss }; }
  } catch {} }));
  S.ck = out;
}
// the scorecard: batting and bowling, innings by innings
async function ckLoad(m){
  if (!m?.info?.esp || m.info.fmt==null) return; const T = (S.ckd ??= {}), was = T[m.id]; if (was && Date.now() - was.at < 20e3) return; T[m.id] = { ...(was || {}), at:Date.now() };
  const [lid, id] = m.info.esp.split('/');
  try { const d = await espn(`cricket/${lid}/summary?event=${id}`), inn = [];
    const st = l => Object.fromEntries((l?.statistics?.categories || []).flatMap(c=>c.stats || []).map(s=>[s.name, s.displayValue]));
    for (const t of d.rosters || []) for (const p of t.roster || []) for (const L of p.linescores || []){ const k = (inn[L.period] ??= { bat:[], bowl:[], team:'' }), l2 = L.linescores?.[0] || L, s = st(l2), nm = p.athlete?.displayName || '';
      if (s.batted==='1'){ k.team = t.team?.displayName; k.bat.push({ n:nm, o:+(s.battingPosition || 99), r:s.runs, b:s.ballsFaced, f:s.fours, x:s.sixes, on: s.outs==='0', act: !!l2.batting?.active, how: s.outs==='0' ? 'not out' : String(l2.batting?.outDetails?.shortText || { c:'caught', b:'bowled', st:'stumped', lbw:'lbw', hw:'hit wicket' }[s.dismissalCard] || s.dismissalCard || 'out').replace(/&dagger;/g, '†').replace(/&amp;/g, '&') }); }
      if (s.inningsBowled==='1') k.bowl.push({ n:nm, o:s.overs, m:s.maidens, r:s.conceded, w:s.wickets, e:s.economyRate }); }
    const tot = {}; for (const c of d.header?.competitions?.[0]?.competitors || []) for (const l of c.linescores || []) if (l.isBatting) tot[l.period] = l.score || `${l.runs}/${l.wickets}`;
    T[m.id] = { at:Date.now(), inn, tot, venue:d.gameInfo?.venue?.fullName || '' };
  } catch { T[m.id] = { ...(was || {}), at:Date.now(), err:true }; }
}
function ckCardTable(m){
  const d = S.ckd?.[m.id]; if (!d?.inn) return started(m) && m.info?.esp ? (d?.err ? '' : bones('cards', 'Loading the scorecard…')) : '';
  const list = d.inn.map((x, i)=>x && x.bat.length ? [i, x] : null).filter(Boolean); if (!list.length) return '';
  const cur = list.at(-1)[0];
  return list.reverse().map(([i, x])=>`<details class="mk" data-mk="ck${i}" ${(S.mkOpen?.[`${m.id}:ck${i}`] ?? i===cur) ? 'open' : ''}><summary>${esc(x.team)}<span class="n">${esc(ckShort(d.tot[i] || ''))}</span></summary><div class="mkb">
    <table class="matbl ckt"><thead><tr><th>Batting</th><th>R</th><th>B</th><th>4s</th><th>6s</th></tr></thead><tbody>${x.bat.sort((a, b)=>a.o - b.o).map(p=>`<tr class="${p.on ? 'on' : ''}"><td>${esc(p.n)}${p.act ? ' <i class="live" aria-label="batting now">●</i>' : ''}<small>${esc(p.how)}</small></td><td><b>${esc(p.r)}</b></td><td>${esc(p.b)}</td><td>${esc(p.f)}</td><td>${esc(p.x)}</td></tr>`).join('')}</tbody></table>
    ${x.bowl.length ? `<table class="matbl ckt" style="margin-top:12px"><thead><tr><th>Bowling</th><th>O</th><th>M</th><th>R</th><th>W</th></tr></thead><tbody>${x.bowl.sort((a, b)=>b.w - a.w || a.r - b.r).map(p=>`<tr><td>${esc(p.n)}${/^\d/.test(p.e) ? `<small>${esc(p.e)} an over</small>` : ''}</td><td>${esc(p.o)}</td><td>${esc(p.m)}</td><td>${esc(p.r)}</td><td><b>${esc(p.w)}</b></td></tr>`).join('')}</tbody></table>` : ''}</div></details>`).join('');
}
const ckWin = m => { const L = S.lines[m.id] || [], f = l => L.find(o=>(o.market_key==='h2h' || o.market_key==='h2h_3_way') && o.label===l); return { h:f(m.home), a:f(m.away), d:f('Draw') }; };
function ckRows(m, g){
  const r = (t, s) => `<div class="tr">${badge(t)}<span class="tn cond${lw(t)}">${esc(nick(t))}</span><b class="cks cond">${esc(ckShort(s))}</b></div>`;
  return r(m.home, g.ht) + r(m.away, g.at);
}
function ckCard(m, g = ckState(m)){
  const w = ckWin(m), L = S.lines[m.id] || [], ov = L.find(o=>o.market_key==='totals' && o.label==='Over'), un = L.find(o=>o.market_key==='totals' && o.label==='Under'), say = g.state==='pre' ? '' : ckSay(m, g);
  const pre = g.state==='pre' ? `<div class="ckb">${homeBtn(w.h, tAbbr(m.home), nick(m.home)+' to win')}${w.d ? homeBtn(w.d, 'DRAW', 'The match to be drawn') : ''}${homeBtn(w.a, tAbbr(m.away), nick(m.away)+' to win')}</div>${ov && un ? `<div class="ckb">${homeBtn(ov, 'Over '+num(ov.point)+' runs', fullSel(ov))}${homeBtn(un, 'Under '+num(un.point)+' runs', fullSel(un))}</div>` : ''}` : '';
  // in progress: Kalshi's live winner prices, when both sides (and the draw) aren't all off
  const LV = g.state==='in' ? (S.liveL?.[m.id] || []).filter(o=>o.grp==='Game|Winner') : [], lw = l => LV.find(o=>o.label===l), off = t => `<span class="hb ckoff"><b>${esc(t)}</b><small>Off</small></span>`;
  const lb = (t, top, n) => lw(t) ? homeBtn(lw(t), top, n) : off(top), inb = LV.length ? `<div class="ckb">${lb(m.home, tAbbr(m.home), nick(m.home)+' to win')}${m.info?.fmt==='Test' ? lb('Draw', 'DRAW', 'The match to be drawn') : ''}${lb(m.away, tAbbr(m.away), nick(m.away)+' to win')}</div>` : '', nb = LV.length ? myBetsOn(m) : 0;
  return `<article class="gcard ckc ${S.backTo===m.id?'vt-hero':''}" data-gid="${m.id}"><div class="ckh"><span>${esc(ckFmt(m))} · ${esc(m.info?.comp || 'Cricket')}</span><span>${g.state==='in' ? `<span class="live">${g.wait ? '' : '● '}${esc(g.detail)}</span>` : g.state==='post' ? 'Final' : ''}</span></div>
    ${ckRows(m, g)}${say ? `<p class="cksay">${esc(say)}</p>` : ''}${pre}${inb}
    <button class="gmore" data-game="${m.id}"><span>${g.state==='pre' ? (w.d ? 'Three ways to bet: a Test can be drawn' : 'Winner of the match') : nb ? `You have ${nb} bet${nb===1?'':'s'} on this match` : 'Batting and bowling'}</span><span class="go">${g.state==='pre' ? 'Match page ›' : LV.length ? 'Live bets ›' : 'Scorecard ›'}</span></button></article>`;
}
function ckPage(m){
  const g = ckState(m), d = S.ckd?.[m.id], say = g.state==='pre' ? '' : ckSay(m, g), full = s => /\(/.test(s) ? s.replace(/^.*?\(/, '').replace(/\)$/, '') : '';
  const side = (t, s) => `<div class="tr">${badge(t)}<span class="tn cond${lw(t)}">${esc(t)}</span><span class="cksb"><b class="cond">${esc(ckShort(s))}</b>${full(s) ? `<small>${esc(full(s))}</small>` : ''}</span></div>`;
  const head = `<button class="back" data-back="1">‹ All matches</button><article class="gcard ckc ckhead vt-hero"><div class="ckh"><span>${esc(ckFmt(m))} · ${esc(m.info?.comp || 'Cricket')}</span><span>${g.state==='in' ? `<span class="live">${g.wait ? '' : '● '}${esc(g.detail)}</span>` : g.state==='post' ? 'Final' : `${esc(dayKey(m.commence_time))} · ${esc(timeStr(m.commence_time))}`}</span></div>
    ${side(m.home, g.ht)}${side(m.away, g.at)}${say ? `<p class="cksay">${esc(say)}</p>` : ''}${d?.venue || g.toss ? `<p class="ckv">${esc([d?.venue, g.toss && g.state!=='pre' && !say.startsWith('Toss') ? 'Toss: '+g.toss.replace(' ,', ',') : ''].filter(Boolean).join(' · '))}</p>` : ''}</article>` + roomRow(m);
  const by = new Map(); for (const o of S.outs) (by.get(o.market_key) ?? by.set(o.market_key, []).get(o.market_key)).push(o);
  const order = ['h2h_3_way','h2h','totals','team_totals','total_sixes','total_fours'], keys = [...by.keys()].sort((a, b)=>order.indexOf(a) - order.indexOf(b));
  let bets = '';
  if (g.state==='pre'){
    const w3 = by.get('h2h_3_way') || by.get('h2h') || [], at = l => w3.find(o=>o.label===l), src = [...new Set(S.outs.map(o=>o.book))];
    bets = S.outs.length ? `<div class="src">Prices from ${esc(src.join(' and '))}</div><details class="mk" data-mk="ckw" open><summary>${esc(marketTitle(w3[0]?.market_key || 'h2h', 'cricket'))}</summary><div class="mkb"><div class="${at('Draw') ? 'grid' : 'grid2'}">${[m.home, 'Draw', m.away].map(l=>at(l)).filter(Boolean).map(o=>oddBtn(o, o.label==='Draw' ? 'Draw' : nick(o.label))).join('')}</div></div></details>`
      + keys.filter(k=>!/^h2h/.test(k)).map(k=>renderMarket(k, by.get(k), true)).join('') + lineMoves(m)
      : S.gameLoading ? bones('lines', 'Getting the prices…') : '<div class="empty"><b>No prices right now</b>They come back as soon as both sides are for sale again.</div>';
  } else if (g.state==='in'){
    const LV = S.outs.filter(isLive), gs = new Map(); for (const o of LV) (gs.get(o.grp) ?? gs.set(o.grp, []).get(o.grp)).push(o);
    bets = LV.length ? liveChart(m) + `<div class="src">Live prices from Kalshi, a US prediction market · updated ${ago(LV.reduce((a, o)=>o.updated_at > a ? o.updated_at : a, ''))}</div>` + [...gs.keys()].sort((a, b)=>gs.get(a)[0].ord - gs.get(b)[0].ord).map(k=>liveMarket(k, gs.get(k), true, m)).join('')
      + '<p class="disclaimer">Live bets are placed 5 seconds after you tap, at the price then. If the price gets worse, you choose whether to take it. They settle on Kalshi’s result.</p>'
      : S.gameLoading ? bones('lines', 'Getting live prices…') : '<div class="notice">No live prices for this match right now. Bets you placed before the start settle when it ends.</div>';
  }
  const rule = m.info?.fmt==='Test' ? 'A Test can end in a draw, so the winner has three sides: back the Draw to win if neither team does. A match abandoned before it starts is refunded.' : 'A super over counts for the winner. A tie, a washout or any match without an official result is refunded.';
  return head + (g.state==='pre' ? bets + ckModel(m, g) : ckModel(m, g) + bets) + ckCardTable(m) + `<p class="disclaimer">${rule} ${by.has('totals') || g.state!=='pre' ? 'Total runs bets are refunded when rain shortens the match. ' : ''}Scores from ESPN. Real odds, play money only.</p>`;
}
// how a cricket bet is doing right now (My Bets, Sweat)
function ckLeg(l){
  const m = S.matches.find(x=>x.id===l.match_id) || { ...l, status:'open' }, g = ckState(m), score = `${tAbbr(l.home)} ${ckShort(g.ht) || '–'} · ${tAbbr(l.away)} ${ckShort(g.at) || '–'}`, clock = g.state==='post' ? 'Final' : g.detail;
  if (g.state==='pre' || g.wait) return { k:'pre', text: g.wait ? 'Not started yet' : 'Not started', close:99, w:0, score };
  const unk = t => ({ k:'unk', text:t, close:50, w:50, score, clock });
  if (l.market_key==='live' && g.state!=='post'){ const o = S.liveO?.get(l.outcome_id), c = o ? pMid(o) : null; if (c==null || !o.active) return unk(ckSay(m, g) || 'In play');
    return { k:'live', good:c>=.5, amber:c>=.35 && c<.5, text:`${Math.round(c*100)}% to hit`, close:Math.abs(c-.5)*20, w:Math.max(6, c*100), score, clock }; }
  if (g.state==='post') return unk(g.note || 'Settling');
  if (l.market_key==='totals'){ const c = ckChase(m, g), t = c ? c.runs + (c.other?.runs || 0) : null, pt = Number(l.sel_point); if (t==null) return unk('In play');
    const over = l.sel_label==='Over'; return t > pt ? { k: over ? 'won' : 'lost', good:over, text: over ? `Passed · ${t} runs` : `Over the line · ${t} runs`, close:99, w:100, score, clock } : { k:'live', good:!over, amber:over, text: over ? `${t} runs, needs ${Math.floor(pt) + 1 - t} more` : `${t} runs so far, line ${num(pt)}`, close:20, w:Math.min(100, t/pt*100), score, clock }; }
  if (l.market_key==='h2h'){ const p = ckChance(m, g, l.sel_label); if (p!=null) return { k:'live', good:p>=.5, amber:p>=.35 && p<.5, text:`${Math.round(p*100)}% to win · BetSim estimate`, close:Math.abs(p-.5)*20, w:Math.max(6, p*100), score, clock }; }
  return unk(ckSay(m, g) || 'In play');
}
async function ckOpen(id){
  const vk = viewKey(), lv = isLiveGame(S.game); S.outs = await (lv ? loadLive(id) : loadOutcomes(id)); if (S.game?.id!==id) return; S.gameLoading = false; softRender(vk);
  await Promise.all([ckScores(), ckLoad(S.game), lv ? liveChartLoad() : null]); if (S.game?.id===id) softRender(vk);
}
// an open match page: the score and the scorecard again every 30 seconds while it's on
setInterval(async ()=>{ const m = S.game; if (!S.booted || document.hidden || S.tab!=='games' || !m || !ck(m) || ckState(m).state!=='in') return; const vk = viewKey(), [outs] = await Promise.all([loadLive(m.id), ckScores(), ckLoad(m), liveChartLoad()]); if (S.game?.id===m.id && outs) S.outs = outs; if (S.game?.id===m.id && !document.querySelector('dialog[open]')) softRender(vk); }, 30000);
// ----- the cricket model (sim/cricket.js): likely scores, and each side's chance as the match goes on -----
// Tuned to the last prices before the start, so it adds nothing to the winner before a match; T20s and one-day matches only.
const CKM = { lib:null, by:new Map(), live:new Map() };
const ckLib = () => CKM.lib ??= Promise.all([import('../sim/cricket.js'), fetch('./sim/cricket-tables.json').then(r=>r.json())]).then(([C, T])=>CKM.on = { C, T }).catch(()=>{ CKM.lib = null; });
function ckPrep(m){
  const f = m.info?.fmt, h = Number(m.odds_home), a = Number(m.odds_away); if (!['T20','ODI'].includes(f) || !(h > 1) || !(a > 1)) return null;
  const ov = (S.lines[m.id] || []).find(o=>o.market_key==='totals' && o.label==='Over'), line = ov ? Number(ov.point) : null, p = (1/h)/((1/h) + (1/a)), key = `${m.id}|${p.toFixed(2)}|${line ?? ''}`;
  if (!CKM.on){ ckLib().then(()=>{ if (CKM.on && S.booted) softRender(viewKey()); }); return null; }
  if (CKM.by.has(key)) return CKM.by.get(key);
  CKM.by.set(key, null);
  const ck0 = 'betsim_ckm_'+key; try { const c = JSON.parse(sessionStorage.getItem(ck0)); if (c?.q){ CKM.by.set(key, c); return c; } } catch {}
  setTimeout(()=>{ const { C, T:{ [f]:T } } = CKM.on, F = C.FIT[f], par = C.tiltFor(T, line ? line*.515 : C.parScore({ ...m.info, top:ckTop(m) })), e = C.tuneEdge(T, F, p, par), q = x => [.1, .5, .9].map(k=>C.quant(C.match(T, F, par, x, -x).d1, k));
    const r = { f, par, e, p, line, q:{ h:q(e), a:q(-e) }, over: line ? C.overChance(T, F, par, e, line) : null }; CKM.by.set(key, r); try { sessionStorage.setItem(ck0, JSON.stringify(r)); } catch {} softRender(viewKey()); }, 30);
  return null;
}
// the state of play as the model sees it: { h: the home side's chance, proj: where a first innings may end }
function ckLiveModel(m, g){
  const c = ckChase(m, g), M = c && ckPrep(m); if (!M || !(c.left >= 0) || c.max < 30) return null;
  const k = [m.id, c.side, c.first, c.runs, c.wkts, c.left, c.target, c.max].join(); if (CKM.live.has(k)) return CKM.live.get(k);
  const { C, T:{ [M.f]:T } } = CKM.on, F = C.FIT[M.f], edge = c.side==='home' ? M.e : -M.e, s = { first:c.first, runs:c.runs, wkts:c.wkts, left:c.left, max:c.max, target:c.target };
  const p = C.liveChance(T, F, s, M.par, edge), pr = c.first ? C.projection(T, F, s, M.par, edge) : null, r = { h: c.side==='home' ? p : 1 - p, bat:c.side, proj: pr ? [.1, .5, .9].map(q=>C.quant(pr, q)) : null };
  if (CKM.live.size > 60) CKM.live.clear(); CKM.live.set(k, r); return r;
}
const ckChance = (m, g, label) => { const r = ckLiveModel(m, g); return r ? (label===m.home ? r.h : label===m.away ? 1 - r.h : null) : null; };
function ckModel(m, g){
  if (!['T20','ODI'].includes(m.info?.fmt) || g.state==='post' || g.wait) return '';
  const box = b => `<div class="card ckm"><div class="lmh"><span>BetSim model</span><span class="muted small">Estimate</span></div>${b}</div>`, pc = v => Math.round(v*100);
  if (g.state==='in'){ const r = ckLiveModel(m, g); if (!r) return ''; const h = Math.min(99, Math.max(1, pc(r.h)));
    return box(`<div class="ckbar" role="img" aria-label="${esc(m.home)} ${h}%, ${esc(m.away)} ${100 - h}%"><i style="width:${h}%;background:${h >= 50 ? 'var(--accent-ink)' : 'var(--line)'}"></i><i style="width:${100 - h}%;background:${h >= 50 ? 'var(--line)' : 'var(--accent-ink)'}"></i></div><div class="ckpc"><b>${esc(nick(m.home))} ${h}%</b><b>${100 - h}% ${esc(nick(m.away))}</b></div>
      ${r.proj ? `<p class="small" style="margin:8px 0 0">${esc(nick(r.bat==='home' ? m.home : m.away))} on course for about <b>${r.proj[1]}</b> <span class="muted">(8 times in 10 between ${r.proj[0]} and ${r.proj[2]})</span></p>` : ''}`); }
  const M = ckPrep(m); if (!M) return CKM.on || m.odds_home ? box('<p class="muted small" style="margin:6px 0 0">Working out the likely scores…</p>') : '';
  const row = (t, q) => `<tr><td>${esc(nick(t))} bat first</td><td><b>${q[1]}</b></td><td>${q[0]}–${q[2]}</td></tr>`;
  return box(`<table class="matbl"><thead><tr><th>Likely first innings</th><th>Runs</th><th>8 times in 10</th></tr></thead><tbody>${row(m.home, M.q.h)}${row(m.away, M.q.a)}</tbody></table>${M.over!=null ? `<p class="small" style="margin:8px 0 0">Over ${num(M.line)} runs in the match: <b>${pc(M.over)}%</b></p>` : ''}
    <p class="muted small" style="margin:8px 0 0">From real ball-by-ball records, tuned to the market’s ${pc(M.p)}% for ${esc(nick(m.home))}. It never sets a price.</p>`);
}
function xChecklist(){
  if (store.get('betsim_ck')) return '';
  const items = [['Pick your bankroll','', S.player?.onboarded!==false, ''], ['Place your first bet','Tap any odds, enter a stake', S.bets.length>0, ''], ['Build a parlay','Two or more picks on one ticket', S.bets.some(x=>x.legs), ''],
    ['Turn on reminders','So you never miss a game you bet on', S.pushSub, 'notify'], ['Check your Insights','See what kind of bets work for you', !!store.get('betsim_seen_ins'), 'insights']];
  const n = items.filter(i=>i[2]).length; if (n===items.length){ store.set('betsim_ck','1'); return ''; }
  return `<div class="card ck"><div class="lmh"><span>Getting started</span><span class="muted small">${n} of ${items.length} <button class="ckx" data-ckx="1" aria-label="Hide checklist">✕</button></span></div><div class="ckbar"><i style="width:${n/items.length*100}%"></i></div>
    ${items.map(([t,s,ok,go])=>`<${go&&!ok?`button data-xgo="${go}"`:'div'} class="ckrow ${ok?'done':''}"><i>${ok?'✓':''}</i><span><b>${t}</b>${!ok&&s?`<small>${s}</small>`:''}</span>${go&&!ok?'<em>›</em>':''}</${go&&!ok?'button':'div'}>`).join('')}</div>`;
}

