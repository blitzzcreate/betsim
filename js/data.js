'use strict';
// ---------- data ----------
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
function toast(msg, undo){
  const t=$('#toast'); S.undo = undo || null;
  t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button id="toastUndo">Undo</button>' : ''}`;
  t.classList.toggle('top', $('#slip').classList.contains('open') || !!document.querySelector('.dlg.open'));
  t.classList.add('show'); clearTimeout(t._h); t._h=setTimeout(()=>t.classList.remove('show'), undo ? 5000 : 2800);
}
function tweenBal(a, b){
  cancelAnimationFrame(S.balRaf); const el=$('#balance'), t0=performance.now();
  const step = t => { const k=Math.min(1,(t-t0)/750), e=1-Math.pow(1-k,3); el.textContent=money(a+(b-a)*e); if (k<1) S.balRaf=requestAnimationFrame(step); };
  S.balRaf=requestAnimationFrame(step); sfx('count');
}
function setPlayer(p){
  if(!p) return; const old = S.player?.balance; S.player=p;
  if (S.booted && !reduced && old!=null && Number(old)!==Number(p.balance)) tweenBal(Number(old), Number(p.balance));
  else { cancelAnimationFrame(S.balRaf); $('#balance').textContent=money(p.balance); }
}
function index(list){ for (const o of list) S.byId.set(o.id, o); }

async function loadPlayer(name){
  const { data, error } = await sb.rpc('get_or_create_player', { p_id: pid, p_name: name ?? null });
  if (error) return toast(error.message);
  setPlayer(data);
}
// Live and final scores from ESPN's public scoreboard (no key needed)
// ESPN's team name to the sportsbook's (ESPN says "LA Clippers", the books "Los Angeles Clippers")
function bookName(t, id){
  const names = [...new Set(S.matches.filter(m=>sportId(m)===id).flatMap(m=>[m.home, m.away]))];
  if (names.includes(t.displayName)) return t.displayName;
  const full = names.find(n=>stFull(n)===t.displayName); if (full) return full;
  const c = names.filter(n=>t.name && n.endsWith(' '+t.name));
  return c.find(n=>t.location && stFull(n).startsWith(t.location+' ')) || (c.length===1 ? c[0] : t.displayName);
}
const etDay = t => new Date(t).toLocaleDateString('en-CA', { timeZone:'America/New_York' }).replace(/-/g,'');
// Live and final scores from ESPN's public scoreboards (no key needed). NFL always; other sports on the days a game of theirs is on.
async function loadScores(){
  ckScores().catch(()=>{}); gfScores().catch(()=>{});
  await ufScores().catch(()=>{});
  const jobs = [['nfl', 'football/nfl/scoreboard']], now = Date.now();
  // soccer: one scoreboard per league and day with a match on
  const soon = S.matches.filter(m=>soc(m) && LGS[m.info?.lg] && m.status==='open' && new Date(m.commence_time)-now < 30*60e3 && now-new Date(m.commence_time) < 4*3600e3);
  for (const k of new Set(soon.map(m=>`${LGS[m.info.lg].es}/scoreboard?dates=${etDay(m.commence_time)}`))) jobs.push(['soccer', 'soccer/'+k]);
  for (const [id, sp] of Object.entries(SPORTS)) if (id!=='nfl' && id!=='soccer' && sp.espn){
    const days = new Set(S.matches.filter(m=>sportId(m)===id && m.status==='open' && new Date(m.commence_time)-now < 30*60e3 && now-new Date(m.commence_time) < 8*3600e3).map(m=>etDay(m.commence_time)));
    for (const d of days) jobs.push([id, `${sp.espn}/scoreboard?dates=${d}${sp.sbq}`]);
  }
  const res = await Promise.all(jobs.map(([id, p])=>espn(p).then(d=>[id, d], ()=>[id, null])));
  if (!res[0][1]) return;
  const L = {};
  for (const [id, d] of res) for (const e of d?.events || []){
    const c = e.competitions?.[0]; if (!c) continue;
    const h = c.competitors.find(x=>x.homeAway==='home'), a = c.competitors.find(x=>x.homeAway==='away');
    if (!h || !a) continue;
    if (id!=='nfl' && id!=='soccer') addTeams([slimTeam(h.team), slimTeam(a.team)]);
    const an = id==='nfl' ? a.team.displayName : bookName(a.team, id), hn = id==='nfl' ? h.team.displayName : bookName(h.team, id);
    L[an+'|'+hn] = { id:e.id, sp:id, state:e.status.type.state, detail:e.status.type.shortDetail, per:e.status.period, clk:e.status.displayClock, as:Number(a.score), hs:Number(h.score), last:c.situation?.lastPlay?.text || null };
  }
  S.live = L;
  try { await xLoadBox(); } catch {}
  try { liveBuzz(); } catch {}
}
function gameState(m){
  if (ck(m)) return ckState(m);
  if (uf(m)) return ufState(m);
  if (tn(m)) return tnState(m);
  if (gf(m)) return gfState(m);
  if (m.status!=='open' && m.home_score!=null) return { state:'post', as:m.away_score, hs:m.home_score, detail:'Final' };
  const l = S.live?.[m.away+'|'+m.home];
  if (l && l.state==='post' && started(m)) return { ...l, detail: l.detail.replace(/^Final/,'Final') };
  if (l && l.state==='in') return l;
  if (started(m)) return { state:'in', detail:'Live' };
  return { state:'pre' };
}
// quick (the minute refresh): only the lines changed since the last look, using changed_at, which the
// database stamps on every write, a pulled line included. A full reload every 10 minutes is the safety net.
async function loadGames(quick){
  const since = new Date(Date.now()-30*3600e3).toISOString();
  const [m, s, f] = await Promise.all([
    sb.from('matches').select('*').eq('source','odds_api').or(`status.eq.open,commence_time.gte.${since}`).order('commence_time').order('id'),
    sb.from('sync_state').select('*').in('key', Object.values(SPORTS).map(x=>x.key)),
    sb.from('matches').select('id').eq('source','futures').eq('status','open').limit(1)
  ]);
  if (m.error) return toast(m.error.message);
  if (!f.error) S.futAny = !!f.data.length;
  S.matches = m.data.filter(x=>sportId(x)!=='other'); ckTeams(S.matches); scTeams(S.matches); ufTeams(S.matches); tnTeams(S.matches); S.syncs = Object.fromEntries((s.data || []).map(r=>[r.key, r])); S.sync = S.syncs.americanfootball_nfl || null;
  const ids = m.data.map(x=>x.id), sig = ids.join();
  if (!ids.length) { S.lines = {}; S.lineMap = new Map(); return; }
  const chunks = Array.from({ length:Math.ceil(ids.length/120) }, (_, i)=>ids.slice(i*120, i*120+120));
  const delta = quick && S.lineAt && S.lineSig===sig && Date.now()-S.lineFull < 10*60e3;
  const cut = delta ? new Date(new Date(S.lineAt).getTime() - 120e3).toISOString() : null;
  // a busy college Saturday has more lines than one request returns: games are asked for 120 at a time
  const parts = await Promise.all(chunks.map(c=>{
    const q = sb.from('outcomes').select(OUT_COLS).in('match_id', c).in('market_key', [...FEATURED, 'h2h_3_way', 'golf_winner']);
    return (delta ? q.gte('changed_at', cut) : q.eq('active', true)).limit(1000);
  }));
  const error = parts.find(r=>r.error)?.error, outs = parts.flatMap(r=>r.data || []);
  if (error) return toast(error.message);
  if (delta && parts.some(r=>r.data.length >= 1000)) return loadGames(false);
  const map = delta ? S.lineMap : new Map();
  for (const o of outs){
    const was = map.get(o.id);
    if (!o.active){ if (was){ map.delete(o.id); S.lineVer = (S.lineVer || 0) + 1; } continue; }
    if (!was || was.price!==o.price || was.point!==o.point) S.lineVer = (S.lineVer || 0) + 1;
    map.set(o.id, o);
    if (!S.lineAt || o.changed_at > S.lineAt) S.lineAt = o.changed_at;
  }
  if (!delta){ S.lineFull = Date.now(); S.lineSig = sig; S.lineVer = (S.lineVer || 0) + 1; }
  S.lineMap = map;
  index([...map.values()]);
  S.lines = {};
  for (const o of map.values()) (S.lines[o.match_id] ??= []).push(o);
  // games the books pulled before they started (no line left) and games that won't be played stay off the board
  S.matches = S.matches.filter(x=>x.status!=='void' && (x.status!=='open' || started(x) || S.lines[x.id]));
  await loadLiveLines();
}
// Games in progress: Kalshi's live winner, spread and total for the list (everything else loads on the game page)
const liveNow = m => m.status==='open' && started(m) && Date.now()-new Date(m.commence_time) < (ck(m) ? (m.info?.fmt==='Test' ? 144 : 14) : tn(m) ? 14 : gfField(m) ? 168 : 8)*3600e3; // a Test lasts five days, a tournament four and sometimes a Monday
async function loadLiveLines(){
  const ids = S.matches.filter(liveNow).map(x=>x.id), L = {};
  if (ids.length){
    const r = await sb.from('outcomes').select(LIVE_COLS).in('match_id', ids).eq('market_key','live').eq('active', true)
      .in('grp', ['Game|Winner','Game|Spread','Game|Total points','Game|Total runs','Game|Total goals']).limit(2000);
    index(r.data || []);
    for (const o of r.data || []) (L[o.match_id] ??= []).push(o);
  }
  S.liveL = L;
}
// every live pick of one game
async function loadLive(id){
  const { data } = await pages(()=>sb.from('outcomes').select(LIVE_COLS).eq('match_id', id).eq('market_key','live').eq('active', true).order('ord').order('id'), 6);
  index(data);
  return data;
}
// college games: Kalshi has no player props, so the sportsbooks' live ones are read while someone is on the game page
// (the server reads at most once a minute a game, whoever asks)
const kal = o => !o?.book || o.book==='kalshi';
async function liveProps(m){
  if (!m || !['ncaab','ncaaf'].includes(sportId(m))) return;
  const t = (X.lprops ??= {}); if (Date.now() - (t[m.id] || 0) < 45000) return; t[m.id] = Date.now();
  try { await sb.functions.invoke('live', { body: { action:'props', match_id:m.id } }); } catch {}
}
// the chance a side implies: halfway between what it costs and what it sells for
const pYes = o => o?.price ? 1/Number(o.price) : 0;
const pMid = o => { const a = pYes(o), b = Number(o?.bid ?? 0); return a && b ? (a+b)/2 : a || b; };
// the line closest to even money, as [the pick, its other side]
function liveMain(list, grp, who){
  const ys = list.filter(o=>o.grp===grp && o.side==='yes' && (who==null || (o.player || o.label)===who || o.player===who));
  if (!ys.length) return null;
  const y = ys.reduce((a,b)=>Math.abs(pYes(a)-.5) <= Math.abs(pYes(b)-.5) ? a : b);
  return [y, list.find(o=>o.ext===y.ext && o.side==='no') || null];
}
const liveTot = list => ['Game|Total runs','Game|Total goals'].find(g=>list.some(o=>o.grp===g)) || 'Game|Total points';
const isLiveGame = m => !!m && m.status==='open' && started(m) && gameState(m).state!=='post';
