'use strict';
const sb = supabase.createClient('https://lltcxyqoirmglgqdlrxm.supabase.co', 'sb_publishable_N-kRwXRT-xNKAmyrHjFmew_dwSwF-ld');
const FEATURED = ['h2h','spreads','totals'];

// Sports on the board. key: the Odds API sport; espn: ESPN's path for scores and team info; sbq: extra scoreboard query
const SPORTS = {
  nfl:   { key:'americanfootball_nfl',  label:'NFL', menu:'NFL',              src:'NFL',              espn:'football/nfl',              sbq:'',                    start:'kickoff',     more:'TDs, yards, alt lines' },
  nba:   { key:'basketball_nba',        label:'NBA', menu:'NBA',              src:'NBA',              espn:'basketball/nba',            sbq:'',                    start:'tip-off',     more:'Points, rebounds, quarters' },
  ncaaf: { key:'americanfootball_ncaaf',label:'CFB', menu:'College football', src:'college football', espn:'football/college-football', sbq:'&groups=80&limit=300', start:'kickoff',     more:'Props, alt lines, halves' },
  ncaab: { key:'basketball_ncaab',      label:'CBB', menu:'College basketball', src:'college basketball', espn:'basketball/mens-college-basketball', sbq:'&groups=50&limit=400', start:'tip-off', more:'Halves, alt lines, player points' },
  nhl:   { key:'icehockey_nhl',         label:'NHL', menu:'NHL',              src:'NHL',              espn:'hockey/nhl',                sbq:'',                    start:'puck drop',   more:'Goal scorers, shots, periods', spread:'PUCK LINE' },
  mlb:   { key:'baseball_mlb',          label:'MLB', menu:'MLB',              src:'MLB',              espn:'baseball/mlb',              sbq:'',                    start:'first pitch', more:'Hits, strikeouts, innings' },
  cricket: { key:'cricket',              label:'Cricket', menu:'Cricket',      src:'cricket',          espn:'',                          sbq:'',                    start:'the first ball', more:'Winner, draw, totals' },
  soccer: { key:'soccer',                label:'Soccer', menu:'Soccer',        src:'soccer',           espn:'soccer/all',                sbq:'',                    start:'kickoff',     more:'More goals, halves and result bets' },
  ufc:   { key:'ufc',                    label:'UFC', menu:'UFC',              src:'UFC',              espn:'',                          sbq:'',                    start:'the card began', more:'Method, rounds, distance' },
  tennis: { key:'tennis',                label:'Tennis', menu:'Tennis',        src:'tennis',           espn:'',                          sbq:'',                    start:'the first point', more:'Sets, games, handicaps', from:'Kalshi and Polymarket' },
  golf: { key:'golf',                    label:'Golf', menu:'Golf',            src:'golf',             espn:'',                          sbq:'',                    start:'the first tee time', more:'Winner, top 10, the cut' },
};
const sportOfKey = k => Object.keys(SPORTS).find(id=>SPORTS[id].key===k) || (/^[a-z]+x:|^$/.test(k || '') || !k ? 'nfl' : /^(americanfootball|basketball|icehockey|baseball|golf)_/.test(k) ? 'nfl' : 'other');
// a match's sport id (nfl, nba, ncaaf, ncaab, nhl, mlb); bets carry the sport's name instead of its key
const sportId = m => m?.sport_key ? sportOfKey(m.sport_key) : m?.sport==='Basketball' ? 'nba' : m?.sport==='College Basketball' ? 'ncaab' : m?.sport==='Ice Hockey' ? 'nhl' : m?.sport==='Baseball' ? 'mlb' : m?.sport==='Cricket' ? 'cricket' : m?.sport==='Soccer' ? 'soccer' : m?.sport==='UFC' ? 'ufc' : m?.sport==='Tennis' ? 'tennis' : m?.sport==='Golf' ? 'golf' : 'nfl';
// college basketball shares the NBA's markets, names and box score
const hoops = sp => sp==='nba' || sp==='ncaab';
const college = sp => sp==='ncaaf' || sp==='ncaab';
const store = { get:k=>{try{return localStorage.getItem(k)}catch{return null}}, set:(k,v)=>{try{localStorage.setItem(k,v)}catch{}} };
let pid = store.get('betsim_pid');
if (!pid) { pid = crypto.randomUUID(); store.set('betsim_pid', pid); }
if (store.get('betsim_sport')==='mls') store.set('betsim_sport', 'soccer'); // MLS became one of the Soccer tab's leagues
const S = { top:true, lg:{}, sport: SPORTS[store.get('betsim_sport')] ? store.get('betsim_sport') : 'nfl', syncs:{}, player:null, matches:[], lines:{}, bets:[], sync:null, tab:'games', game:null, day:'All',
  cat:'Popular', q:'', outs:[], gameNote:'', gameLoading:false, expanded:new Set(), sel:null,
  fmt: store.get('betsim_fmt') || 'american', byId:new Map(), slip:[], slipMode:'parlay', bview:'list', range:'all', scrub:null, G:null,
  gview:'games', dview:'top', recapArm:true, fut:null, movers:null, openBets:new Set(), ppage:null, pop:null, backTo:null, hist:[], swap:null, push:{kickoff:true,settled:true,lines:true,social:true,live:{lead:true,close:true,prop:true,last:true,out:true,inj:true,ach:true,chance:true,futures:true,digest:true}}, pushSub:false, login:null, code:null };
const $ = s => document.querySelector(s);
const SP = () => SPORTS[S.sport];
const inSport = m => sportId(m)===S.sport;
// the sport a market belongs to: the open game's, else the one picked in the header
const ctxSport = () => S.game ? sportId(S.game) : S.sport;
const money = n => '$' + Number(n).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2});
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const american = d => { d=Number(d); if (d>=2) return '+'+Math.round((d-1)*100); return '−'+Math.round(100/(d-1)); };
const fmtOdds = d => S.fmt==='american' ? american(d) : Number(d).toFixed(2);
const signed = p => (p>0?'+':p<0?'−':'')+Math.abs(p);
const num = p => Number(p) % 1 ? Number(p).toFixed(1) : String(Number(p));
const dayKey = t => new Date(t).toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'});
const timeStr = t => new Date(t).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
const ago = t => { const m=Math.round((Date.now()-new Date(t))/60000); return m<1?'just now':m<60?m+' min ago':m<1440?Math.round(m/60)+' h ago':Math.round(m/1440)+' d ago'; };
const isFut = x => x?.market_key==='outrights';
// live bets: in-game prices from Kalshi (market_key 'live'); grp is "Section|Market"
const isLive = x => x?.market_key==='live';
// the columns the board, game page and futures read (not the sportsbook bookkeeping)
const OUT_COLS = 'id,match_id,market_key,label,player,point,price,prev_price,price_changed_at,book,updated_at,active,changed_at';
// every row of a query, 1000 at a time (the server's most per request), three requests at once. q() builds the ordered query.
async function pages(q, max = 30){
  const all = [];
  for (let at = 0; at < max; at += 3){
    const rs = await Promise.all([0,1,2].filter(i=>at+i < max).map(i=>q().range((at+i)*1000, (at+i)*1000+999)));
    const error = rs.find(r=>r.error)?.error; if (error) return { data: all, error };
    for (const r of rs) all.push(...r.data);
    if (rs.some(r=>r.data.length < 1000)) break;
  }
  return { data: all };
}
const LIVE_COLS = 'id,match_id,market_key,label,player,point,price,bid,ext,side,grp,ord,active,updated_at,prev_price,price_changed_at,book';
const liveName = o => 'Live · ' + (String(o?.grp || '').split('|')[1] || 'In-game');
const vs = x => isFut(x) ? (x.away || 'Futures') : gfField(x) ? x.home : homeFirst(x) ? `${nick(x.home)} v ${nick(x.away)}` : `${nick(x.away)} @ ${nick(x.home)}`;
const started = m => m.commence_time && new Date(m.commence_time) <= new Date();
// Teams outside the NFL: colours, short names and abbreviations from ESPN, matched to the sportsbook's team name
const TI = { raw:[], memo:new Map(), loaded:new Set() };
// sportsbooks shorten "State" in college names ("Kansas St Wildcats"); "St. John's" keeps its period
const stFull = t => String(t || '').replace(/(\w) St(?= )/g, '$1 State');
function tinfo(t0){
  if (!t0 || TEAM[t0]) return null;
  if (TI.memo.has(t0)) return TI.memo.get(t0);
  const t = stFull(t0);
  let r = TI.raw.find(x=>x.d===t);
  if (!r){ const c = TI.raw.filter(x=>x.n && t.endsWith(' '+x.n)); r = c.find(x=>x.l && t.startsWith(x.l+' ')) || (!PRO[t0] && new Set(c.map(x=>x.d)).size===1 ? c[0] : null); } // a pro team is never matched on its nickname alone (New York Rangers, Texas Rangers)
  if (r) TI.memo.set(t0, r);
  return r || null;
}
const slimTeam = t => ({ d:t.displayName, l:t.location, n:t.name, s:t.shortDisplayName, a:t.abbreviation, c:t.color, c2:t.alternateColor, i:t.id ? String(t.id) : undefined });
function addTeams(list){
  const have = new Set(TI.raw.map(x=>x.d)); let added = 0;
  for (const x of list){ if (!x?.d) continue;
    if (!have.has(x.d)){ TI.raw.push(x); have.add(x.d); added++; }
    else if (x.i){ const r = TI.raw.find(y=>y.d===x.d); if (r && !r.i){ r.i = x.i; added++; } } } // an ESPN id from a later source
  if (added) TI.memo.clear();
  return added;
}
const espn = async p => (await fetch('https://site.api.espn.com/apis/site/v2/sports/'+p)).json();
// once per sport: the teams on ESPN's scoreboard (college football: this week's and the bowls'). Checked every 12 hours;
// teams seen before are kept, so the list fills in as the season goes. Colours, short names and abbreviations of the
// pro leagues are also built in (TCOL, PRO), so a team that hasn't shown up yet still looks right.
// the days (US Eastern) this sport has games on the board, at most five, today when there are none
const boardDays = id => { const d = [...new Set(S.matches.filter(m=>sportId(m)===id && m.status==='open').map(m=>etDay(m.commence_time)))].sort().slice(0, 5); return d.length ? d : [etDay(Date.now())]; };
async function loadTeams(id){
  // asked again when the board's days change (a call made before the games loaded only knows today)
  const days = id==='ncaaf' ? '' : boardDays(id).join(), lk = id+':'+days;
  if (id==='nfl' || id==='soccer' || !SPORTS[id].espn || TI.loaded.has(lk)) return 0;
  TI.loaded.add(lk);
  const ck = 'betsim_teams2_'+id; let c = null; try { c = JSON.parse(store.get(ck) || 'null'); } catch {}
  if (c?.t?.length && c.days===days && Date.now()-c.at < 12*3600e3) return addTeams(c.t);
  const sp = SPORTS[id], paths = id==='ncaaf' ? [`${sp.espn}/scoreboard?groups=80&limit=300`, `${sp.espn}/scoreboard?seasontype=3&week=1&groups=80&limit=300`] : days.split(',').map(d=>`${sp.espn}/scoreboard?dates=${d}${sp.sbq}`);
  const out = [...(c?.t || [])];
  await Promise.all(paths.map(async p=>{ try { const d = await espn(p);
    for (const x of d.sports?.[0]?.leagues?.[0]?.teams || []) out.push(slimTeam(x.team));
    for (const e of d.events || []) for (const k of e.competitions?.[0]?.competitors || []) out.push(slimTeam(k.team));
  } catch {} }));
  if (!out.length){ TI.loaded.delete(lk); return 0; }
  const uniq = [...new Map(out.map(x=>[x.d, x])).values()].slice(-700);
  store.set(ck, JSON.stringify({ at:Date.now(), days, t:uniq }));
  return addTeams(uniq);
}
// College rankings from ESPN, per sport (the same school can be ranked in both). Football: the playoff committee's once
// they start, the AP poll before that. Basketball: the AP poll. Kept for 3 hours.
const RK = {};
const rkOf = sp => RK[sp] ||= { map:new Map(), name:'', loading:null };
const rkOn = sp => college(sp) && rkOf(sp).map.size > 0;
const rkKey = t => stFull(t).toLowerCase().replace(/[^a-z0-9 ]/g,'').replace(/^appalachian state /,'app state ');
const rankOf = (t, sp = ctxSport()) => { if (!rkOn(sp)) return 0; const M = RK[sp].map; return M.get(rkKey(t)) || M.get(rkKey(tinfo(t)?.d)) || 0; };
const rkT = (t, sp) => { const r = rankOf(t, sp); return r ? r+' ' : ''; };
const rkH = (t, sp) => { const r = rankOf(t, sp); return r ? `<i class="rk" aria-label="Ranked ${r}">${r}</i>` : ''; };
const ranked = m => { const sp = sportId(m); return !!(rankOf(m.home, sp) || rankOf(m.away, sp)); };
function loadRanks(sp){
  if (!college(sp)) return Promise.resolve(0);
  const R = rkOf(sp), ck = sp==='ncaaf' ? 'betsim_ranks' : 'betsim_ranks_'+sp;
  const use = c => { R.map = new Map(c.r); R.name = c.n; return c.r.length; };
  if (R.loading) return R.loading;
  let c = null; try { c = JSON.parse(store.get(ck) || 'null'); } catch {}
  if (c?.r && Date.now()-c.at < 3*3600e3) return R.loading = Promise.resolve(use(c));
  return R.loading = espn(SPORTS[sp].espn+'/rankings').then(d=>{
    const L = d.rankings || [], k = (sp==='ncaaf' && L.find(x=>x.type==='cfp' && x.ranks?.length)) || L.find(x=>x.type==='ap' && x.ranks?.length);
    if (!k) return 0;
    const out = { at:Date.now(), n:`${k.shortName || k.name}${k.occurrence?.displayValue ? ', '+k.occurrence.displayValue.toLowerCase() : ''}`,
      r:k.ranks.filter(x=>x.current>0 && x.current<=25 && x.team).map(x=>[rkKey(x.team.location+' '+x.team.name), x.current]) };
    store.set(ck, JSON.stringify(out)); return use(out);
  }).catch(()=>{ setTimeout(()=>{ R.loading = null; }, 60e3); return c?.r ? use(c) : 0; });
}
const nick = t => SOC[t]?.[2] || tinfo(t)?.s || PRO[t]?.[1] || String(t||'').split(' ').slice(-1)[0];
// Soccer clubs, by ESPN's names: abbreviation, colour, short name
const SOC = {'Atlanta United FC':['ATL','9D2235','Atlanta'],'Austin FC':['ATX','00B140','Austin'],'CF Montréal':['MTL','003DA6','Montréal'],'Charlotte FC':['CLT','0085CA','Charlotte'],'Chicago Fire FC':['CHI','B8232F','Chicago'],'Colorado Rapids':['COL','8A2432','Colorado'],
  'Columbus Crew':['CLB','FEDD00','Columbus'],'D.C. United':['DC','111111','D.C. United'],'FC Cincinnati':['CIN','003087','Cincinnati'],'FC Dallas':['DAL','C6093B','Dallas'],'Houston Dynamo FC':['HOU','FF6B00','Houston'],'Inter Miami CF':['MIA','F4A6C0','Miami'],
  'LA Galaxy':['LA','00235D','LA Galaxy'],'LAFC':['LAFC','C39E6D','LAFC'],'Minnesota United FC':['MIN','8CD2F4','Minnesota'],'Nashville SC':['NSH','ECE83A','Nashville'],'New England Revolution':['NE','022166','New England'],'New York City FC':['NYC','9FD2FF','NYCFC'],
  'Orlando City SC':['ORL','60269E','Orlando'],'Philadelphia Union':['PHI','051F31','Philadelphia'],'Portland Timbers':['POR','2C5234','Portland'],'Real Salt Lake':['RSL','A32035','Salt Lake'],'Red Bull New York':['RBNY','BA0C2F','Red Bulls'],'San Diego FC':['SD','697A7C','San Diego'],
  'San Jose Earthquakes':['SJ','003DA6','San Jose'],'Seattle Sounders FC':['SEA','2DC84D','Seattle'],'Sporting Kansas City':['SKC','A7C6ED','Kansas City'],'St. Louis CITY SC':['STL','EC1458','St. Louis'],'Toronto FC':['TOR','AA182C','Toronto'],'Vancouver Whitecaps':['VAN','00245E','Vancouver'],
  // Europe's and Mexico's top divisions (the other clubs and the countries come with their matches: scTeams)
  'AFC Bournemouth':['BOU','F42727','Bournemouth'],'Arsenal':['ARS','E20520','Arsenal'],'Aston Villa':['AVL','660E36','Aston Villa'],'Brentford':['BRE','F42727','Brentford'],'Brighton & Hove Albion':['BHA','0606FA','Brighton'],'Chelsea':['CHE','144992','Chelsea'],'Coventry City':['COV','87CCED','Coventry'],
  'Crystal Palace':['CRY','0202FB','C Palace'],'Everton':['EVE','0606FA','Everton'],'Fulham':['FUL','CC0000','Fulham'],'Hull City':['HUL','F28800','Hull'],'Ipswich Town':['IPS','0000FA','Ipswich'],'Leeds United':['LEE','FFCD00','Leeds'],'Liverpool':['LIV','D11317','Liverpool'],
  'Manchester City':['MNC','99C5EA','Man City'],'Manchester United':['MAN','DA020E','Man Utd'],'Newcastle United':['NEW','000000','Newcastle'],'Nottingham Forest':['NFO','C8102E','Nottm Forest'],'Sunderland':['SUN','EB172B','Sunderland'],'Tottenham Hotspur':['TOT','0B1426','Spurs'],'Alavés':['ALA','0000FF','Alavés'],
  'Athletic Club':['ATH','C8142F','Athletic'],'Atlético Madrid':['ATM','CA3624','Atlético'],'Barcelona':['BAR','990000','Barcelona'],'Celta Vigo':['CEL','6CACE4','Celta Vigo'],'Deportivo':['DEP','3366CC','Deportivo'],'Elche':['ELC','288A00','Elche'],'Espanyol':['ESP','3366CC','Espanyol'],
  'Getafe':['GET','0000FF','Getafe'],'Levante':['LEV','C8142F','Levante'],'Málaga':['MCF','B9E8F0','Málaga'],'Osasuna':['OSA','CD0000','Osasuna'],'Racing Santander':['RAC','3B6C1A','Racing'],'Rayo Vallecano':['RAY','CD0000','Rayo'],'Real Betis':['BET','288A00','Betis'],
  'Real Madrid':['RMA','1B4D3E','Real Madrid'],'Real Sociedad':['RSO','3366CC','Real Sociedad'],'Sevilla':['SEV','D81022','Sevilla'],'Valencia':['VAL','FF6F00','Valencia'],'Villarreal':['VIL','FFFF00','Villarreal'],'AC Milan':['MIL','E4002B','Milan'],'AS Roma':['ROMA','990A2C','AS Roma'],
  'Atalanta':['ATA','1157BF','Atalanta'],'Bologna':['BOL','04043D','Bologna'],'Cagliari':['CAG','282846','Cagliari'],'Como':['COMO','4169E1','Como'],'Fiorentina':['FIO','4C1D84','Fiorentina'],'Frosinone':['FRO','FACF08','Frosinone'],'Genoa':['GEN','08305D','Genoa'],
  'Internazionale':['INT','00239C','Inter Milan'],'Juventus':['JUV','000000','Juventus'],'Lazio':['LAZ','74BDE7','Lazio'],'Lecce':['LEC','FCED0B','Lecce'],'Monza':['MON','C8142F','Monza'],'Napoli':['NAP','0677D2','Napoli'],'Parma':['PAR','19161D','Parma'],
  'Sassuolo':['SAS','0FA653','Sassuolo'],'Torino':['TOR','9F0000','Torino'],'Udinese':['UDI','19161D','Udinese'],'Venezia':['VEN','000000','Venezia'],'1. FC Union Berlin':['FCU','DA0308','Union Berlin'],'Bayer Leverkusen':['B04','DA0308','Leverkusen'],'Bayern Munich':['MUN','DC052D','Bayern'],
  'Borussia Dortmund':['DOR','FFEE00','Dortmund'],'Borussia Mönchengladbach':['BMG','03915C','Gladbach'],'Eintracht Frankfurt':['SGE','272726','Frankfurt'],'FC Augsburg':['FCA','03915C','Augsburg'],'FC Cologne':['KOE','DA0308','Cologne'],'Hamburg SV':['HSV','1A26AF','Hamburg'],'Mainz':['M05','DA0308','Mainz'],
  'RB Leipzig':['RBL','740C14','RB Leipzig'],'SC Freiburg':['SCF','DA0308','Freiburg'],'SC Paderborn 07':['SCP','0000DD','Paderborn'],'SV Elversberg':['ELV','000000','Elversberg'],'Schalke 04':['S04','0000DD','Schalke'],'TSG Hoffenheim':['TSG','003399','Hoffenheim'],'VfB Stuttgart':['VFB','DA0308','Stuttgart'],
  'Werder Bremen':['SVW','03915C','Bremen'],'AJ Auxerre':['AUX','1A1A1A','Auxerre'],'AS Monaco':['MON','E91514','Monaco'],'Angers':['ANG','1A1A1A','Angers'],'Brest':['BRE','EF2F24','Brest'],'Le Havre AC':['HAC','011F68','Le Havre AC'],'Le Mans':['MNS','D62B11','Le Mans'],
  'Lens':['RCL','E91514','Lens'],'Lille':['LILL','C2051B','Lille'],'Lorient':['LOR','F46100','Lorient'],'Lyon':['LYON','1A1A1A','Lyon'],'Marseille':['OLM','011F68','Marseille'],'Nice':['NICE','EF2F24','Nice'],'Paris FC':['PAR','000000','Paris FC'],
  'Paris Saint-Germain':['PSG','011F68','PSG'],'Stade Rennais':['REN','EF2F24','Rennes'],'Strasbourg':['STR','0000BF','Strasbourg'],'Toulouse':['TOU','560080','Toulouse'],'Troyes':['TRY','0000BF','Troyes'],'Académico de Viseu':['ACV','000000','Académico'],'Alverca':['ALV','0047AB','Alverca'],
  'Arouca':['FCA','FFEA01','Arouca'],'Benfica':['SLB','CA281D','Benfica'],'Braga':['SCB','DE1F26','Braga'],'C.D. Nacional':['CDN','000000','Nacional'],'Casa Pia':['CPAC','000000','Casa Pia'],'Estoril':['EPF','FFEA01','Estoril'],'Estrela':['EST','3B8132','Estrela'],
  'FC Famalicao':['FCF','183760','FC Famalicao'],'FC Porto':['FCP','0000DD','FC Porto'],'Gil Vicente':['GVFC','DE1F26','Gil Vicente'],'Maritimo':['MAR','008222','Maritimo'],'Moreirense':['MFC','288A00','Moreirense'],'Rio Ave':['RAFC','3B8649','Rio Ave'],'Santa Clara':['CDSC','C60000','Santa Clara'],
  'Sporting CP':['SCP','008127','Sporting'],'Vitória de Guimaraes':['VSC','000000','Vitória '],'AZ Alkmaar':['AZ','EF2F24','AZ Alkmaar'],'Feyenoord Rotterdam':['FEY','EF2F24','Feyenoord'],'NEC Nijmegen':['NEC','EF2F24','NEC'],'PSV Eindhoven':['PSV','EF2F24','PSV'],'Aberdeen':['ABE','C8142F','Aberdeen'],
  'Celtic':['CEL','009921','Celtic'],'Dundee':['DUN','000040','Dundee'],'Dundee United':['DUN','FF621A','Dundee Utd'],'Falkirk':['FALK','000099','Falkirk'],'Heart of Midlothian':['HOM','8E003B','Hearts'],'Hibernian':['HIBS','009F00','Hibernian'],'Kilmarnock':['KIL','0046FF','Kilmarnock'],
  'Motherwell':['MOT','F7AA25','Motherwell'],'Rangers':['RAN','0046FF','Rangers'],'St Johnstone':['STJ','0046FF','St Johnstone'],'St Mirren':['STM','000000','St Mirren'],'Santos':['SAN','000000','Santos'],'América':['AME','FFFF91','América'],'Atlante':['ATL','022789','Atlante'],
  'Atlas':['ATS','EF0107','Atlas'],'Atlético de San Luis':['ASL','EF0107','Atl. San Luis'],'Cruz Azul':['CAZ','0000FF','Cruz Azul'],'FC Juárez':['JUA','89F442','Juárez'],'Guadalajara':['GDL','EF0107','Guadalajara'],'León':['LEO','008000','León'],'Monterrey':['MTY','001C58','Monterrey'],
  'Necaxa':['NCX','EF0107','Necaxa'],'Pachuca':['PAC','001C58','Pachuca'],'Puebla':['PUE','0032A8','Puebla'],'Pumas UNAM':['UNAM','060040','UNAM'],'Querétaro':['QRO','212121','Queretaro'],'Tigres UANL':['UANL','FFD011','Tigres'],'Tijuana':['TIJ','EF0107','Tijuana'],
  'Toluca':['TOL','EF0107','Toluca'],'AEK Athens':['AEK','FFFF00','AEK Athens'],'Bodo/Glimt':['BODO','FCEE33','Bodo/Glimt'],'Club Brugge':['BRU','0081FF','Club Brugge'],'Fenerbahce':['FEN','FFFF00','Fenerbahce'],'Galatasaray':['GAL','AA0031','Galatasaray'],'LASK Linz':['LAS','000000','LASK Linz'],
  'Sabah FK':['SAB','000000','Sabah'],'Shakhtar Donetsk':['SHK','FF5900','Shakhtar'],'Slavia Prague':['SLP','DC1F26','Slavia Prague'],'Slovan Bratislava':['SLB','81C0FF','S Bratislava'],'Viking FK':['VFK','000080','Viking FK'],'Anderlecht':['AND','695196','Anderlecht'],'Ararat-Armenia':['ARA','000000','Ararat-Armenia'],
  'Besiktas':['BES','1A1A1A','Besiktas'],'Dinamo Zagreb':['DZG','0000BB','Dinamo Zagreb'],'Ferencvaros':['FER','239B56','Ferencvaros'],'Hapoel Be\'er':['HBE','FD0000','Hapoel Be\'er'],'Jagiellonia Bialystok':['JAG','FFED00','Jagiellonia '],'Lech Poznan':['LECH','004B92','Lech Poznan'],'Levski Sofia':['LEV','6182CF','Levski Sofia'],
  'Lillestrom':['LSK','E8E337','Lillestrom'],'NK Celje':['NKC','000099','NK Celje'],'OFI Crete':['OFI','000000','OFI Crete'],'Olympiacos':['OLY','D01729','Olympiacos'],'Omonia Nicosia':['OMON','025719','Omonia'],'RB Salzburg':['SLZ','D82C3A','RB Salzburg'],'SK Sturm Graz':['STG','000000','Sturm Graz'],
  'Sparta Prague':['SPP','791B29','Sparta'],'Torreense':['TOR','950025','Torreense'],'Union St.-Gilloise':['USG','FCEE33','Union SG'],'Viktoria Plzen':['PLZ','0000DD','Viktoria Plzen']};
const TEAM = {'Arizona Cardinals':'#97233F','Atlanta Falcons':'#A71930','Baltimore Ravens':'#241773','Buffalo Bills':'#00338D',
  'Carolina Panthers':'#0085CA','Chicago Bears':'#0B162A','Cincinnati Bengals':'#FB4F14','Cleveland Browns':'#311D00',
  'Dallas Cowboys':'#003594','Denver Broncos':'#FB4F14','Detroit Lions':'#0076B6','Green Bay Packers':'#203731',
  'Houston Texans':'#03202F','Indianapolis Colts':'#002C5F','Jacksonville Jaguars':'#006778','Kansas City Chiefs':'#E31837',
  'Las Vegas Raiders':'#000000','Los Angeles Chargers':'#0080C6','Los Angeles Rams':'#003594','Miami Dolphins':'#008E97',
  'Minnesota Vikings':'#4F2683','New England Patriots':'#002244','New Orleans Saints':'#D3BC8D','New York Giants':'#0B2265',
  'New York Jets':'#125740','Philadelphia Eagles':'#004C54','Pittsburgh Steelers':'#FFB612','San Francisco 49ers':'#AA0000',
  'Seattle Seahawks':'#002244','Tampa Bay Buccaneers':'#D50A0A','Tennessee Titans':'#4B92DB','Washington Commanders':'#5A1414'};
// NBA, MLB and college (FBS + FCS) colors, taken from ESPN's team lists (browsers can't read those lists: they have no CORS header).
const TCOL = {'Atlanta Hawks':'#C8102E','Boston Celtics':'#008348','Brooklyn Nets':'#000000','Charlotte Hornets':'#008CA8','Chicago Bulls':'#CE1141','Cleveland Cavaliers':'#860038','Dallas Mavericks':'#0064B1','Denver Nuggets':'#0E2240','Detroit Pistons':'#1D428A','Golden State Warriors':'#FDB927','Houston Rockets':'#CE0E2D','Indiana Pacers':'#0C2340','LA Clippers':'#12173F','Los Angeles Clippers':'#12173F','Los Angeles Lakers':'#552583','Memphis Grizzlies':'#5D76A9','Miami Heat':'#98002E','Milwaukee Bucks':'#00471B','Minnesota Timberwolves':'#266092','New Orleans Pelicans':'#0A2240','New York Knicks':'#1D428A','Oklahoma City Thunder':'#007AC1','Orlando Magic':'#0150B5','Philadelphia 76ers':'#1D428A','Phoenix Suns':'#29127A','Portland Trail Blazers':'#E03A3E','Sacramento Kings':'#5A2D81','San Antonio Spurs':'#000000','Toronto Raptors':'#D91244','Utah Jazz':'#4E008E','Washington Wizards':'#E31837',
  'Arizona Diamondbacks':'#AA182C','Athletics':'#003831','Oakland Athletics':'#003831','Atlanta Braves':'#0C2340','Baltimore Orioles':'#DF4601','Boston Red Sox':'#0D2B56','Chicago Cubs':'#0E3386','Chicago White Sox':'#000000','Cincinnati Reds':'#C6011F','Cleveland Guardians':'#002B5C','Colorado Rockies':'#33006F','Detroit Tigers':'#0A2240','Houston Astros':'#002D62','Kansas City Royals':'#004687','Los Angeles Angels':'#BA0021','Los Angeles Dodgers':'#005A9C','Miami Marlins':'#00A3E0','Milwaukee Brewers':'#13294B','Minnesota Twins':'#031F40','New York Mets':'#002D72','New York Yankees':'#132448','Philadelphia Phillies':'#E81828','Pittsburgh Pirates':'#000000','San Diego Padres':'#2F241D','San Francisco Giants':'#000000','Seattle Mariners':'#005C5C','St. Louis Cardinals':'#BE0A14','Tampa Bay Rays':'#092C5C','Texas Rangers':'#003278','Toronto Blue Jays':'#134A8E','Washington Nationals':'#AB0003',
  'Abilene Christian Wildcats':'#592D82','Air Force Falcons':'#003594','Akron Zips':'#041E42','Alabama A&M Bulldogs':'#790000','Alabama Crimson Tide':'#9E1B32','Alabama State Hornets':'#E9A900','Alcorn State Braves':'#4B0058','App State Mountaineers':'#000000','Appalachian State Mountaineers':'#000000','Arizona State Sun Devils':'#FFC627','Arizona Wildcats':'#CC0033','Arkansas Razorbacks':'#A32136','Arkansas State Red Wolves':'#CC092F','Arkansas-Pine Bluff Golden Lions':'#E0AA0F','Army Black Knights':'#000000','Auburn Tigers':'#002B5C','Austin Peay Governors':'#8E0B0B','BYU Cougars':'#0047BA','Ball State Cardinals':'#BA0C2F','Baylor Bears':'#154734','Bethune-Cookman Wildcats':'#7B1831','Boise State Broncos':'#0033A0','Boston College Eagles':'#8C2232','Bowling Green Falcons':'#FD5000','Brown Bears':'#411E09','Bryant Bulldogs':'#000000','Bucknell Bison':'#000060','Buffalo Bulls':'#005BBB','Butler Bulldogs':'#0D1361','Cal Poly Mustangs':'#1E4D2B','California Golden Bears':'#041E42','Campbell Fighting Camels':'#000000','Central Arkansas Bears':'#A7A9AC','Central Connecticut Blue Devils':'#1B49A2','Central Michigan Chippewas':'#4C0027','Charleston Southern Buccaneers':'#2E3192','Charlotte 49ers':'#005035','Chattanooga Mocs':'#00386B','Cincinnati Bearcats':'#000000','Clemson Tigers':'#F56600','Coastal Carolina Chanticleers':'#006F71','Colgate Raiders':'#821019','Colorado Buffaloes':'#CFB87C','Colorado State Rams':'#004C23','Columbia Lions':'#7BA4DB','Cornell Big Red':'#B31B1B','Dartmouth Big Green':'#005730','Davidson Wildcats':'#000000','Dayton Flyers':'#004B8D','Delaware Blue Hens':'#00539F','Delaware State Hornets':'#009CDB','Drake Bulldogs':'#005596','Duke Blue Devils':'#00539B','Duquesne Dukes':'#002D62','East Carolina Pirates':'#582C83','East Tennessee State Buccaneers':'#002D61','East Texas A&M Lions':'#000000','Eastern Illinois Panthers':'#000000','Eastern Kentucky Colonels':'#660819','Eastern Michigan Eagles':'#006938','Eastern Washington Eagles':'#A10022','Elon Phoenix':'#020303','Florida A&M Rattlers':'#F89728','Florida Atlantic Owls':'#003366','Florida Gators':'#0021A5','Florida International Panthers':'#091F3F','Florida State Seminoles':'#782F40','Fordham Rams':'#830032','Fresno State Bulldogs':'#B1102B','Furman Paladins':'#582C83','Gardner-Webb Runnin\' Bulldogs':'#C12535','Georgetown Hoyas':'#110E42','Georgia Bulldogs':'#BA0C2F','Georgia Southern Eagles':'#041E42','Georgia State Panthers':'#0039A6','Georgia Tech Yellow Jackets':'#B3A369','Grambling Tigers':'#EE8601','Hampton Pirates':'#0067AC','Harvard Crimson':'#990000','Hawai\'i Rainbow Warriors':'#005737','Holy Cross Crusaders':'#582C83','Houston Christian Huskies':'#00539C','Houston Cougars':'#C8102E','Howard Bison':'#003A63','Idaho State Bengals':'#EF8C00','Idaho Vandals':'#000000','Illinois Fighting Illini':'#FF5F05','Illinois State Redbirds':'#CE1126','Incarnate Word Cardinals':'#000000','Indiana Hoosiers':'#970310','Indiana State Sycamores':'#00669A','Iowa Hawkeyes':'#231F20','Iowa State Cyclones':'#AE192D','Jackson State Tigers':'#123297','Jacksonville State Gamecocks':'#CC0000','James Madison Dukes':'#450084','Kansas Jayhawks':'#0051BA','Kansas State Wildcats':'#330A57','Kennesaw State Owls':'#FDBB30','Kent State Golden Flashes':'#002664','Kentucky Wildcats':'#0033A0','LSU Tigers':'#461D76','Lafayette Leopards':'#790000','Lamar Cardinals':'#000000','Lehigh Mountain Hawks':'#6C2B2A','Liberty Flames':'#0A254E','Lindenwood Lions':'#000000','Louisiana Ragin Cajuns':'#CE181E','Louisiana Ragin\' Cajuns':'#CE181E','Louisiana Tech Bulldogs':'#003087','Louisville Cardinals':'#C9001F','Maine Black Bears':'#127DBE','Marist Red Foxes':'#E53730','Marshall Thundering Herd':'#00B140','Maryland Terrapins':'#CE1126','Massachusetts Minutemen':'#881C1C','McNeese Cowboys':'#00529C','Memphis Tigers':'#004991','Mercer Bears':'#FF7F29','Mercyhurst Lakers':'#000000','Merrimack Warriors':'#000000','Miami (OH) RedHawks':'#C41230','Miami Hurricanes':'#F47423','Michigan State Spartans':'#173F35','Michigan Wolverines':'#00274C','Middle Tennessee Blue Raiders':'#036EB7','Minnesota Golden Gophers':'#5E0A2F','Mississippi State Bulldogs':'#5D1725','Mississippi Valley State Delta Devils':'#005328','Missouri State Bears':'#5E0009','Missouri Tigers':'#F1B82D','Monmouth Hawks':'#051844','Montana Grizzlies':'#751D4A','Montana State Bobcats':'#00205C','Morehead State Eagles':'#094FA3','Morgan State Bears':'#014786','Murray State Racers':'#002148','NC State Wolfpack':'#CC0000','Navy Midshipmen':'#00225B','Nebraska Cornhuskers':'#E31937','Nevada Wolf Pack':'#041E42','New Hampshire Wildcats':'#004990','New Haven Chargers':'#041E42','New Mexico Lobos':'#BA0C2F','New Mexico State Aggies':'#7E141B','Nicholls Colonels':'#C41230','Norfolk State Spartans':'#0C8968','North Alabama Lions':'#000000','North Carolina A&T Aggies':'#0505AA','North Carolina Central Eagles':'#880023','North Carolina Tar Heels':'#7BAFD4','North Dakota Fighting Hawks':'#00A26B','North Dakota State Bison':'#01402A','North Texas Mean Green':'#068F33','Northern Arizona Lumberjacks':'#003976','Northern Colorado Bears':'#13558D','Northern Illinois Huskies':'#C8102E','Northern Iowa Panthers':'#473282','Northwestern State Demons':'#492F91','Northwestern Wildcats':'#492F92','Notre Dame Fighting Irish':'#062340','Ohio Bobcats':'#154734','Ohio State Buckeyes':'#BA0C2F','Oklahoma Sooners':'#990000','Oklahoma State Cowboys':'#FE5C00','Old Dominion Monarchs':'#003768','Ole Miss Rebels':'#13294B','Oregon Ducks':'#00934B','Oregon State Beavers':'#DC4405','Penn State Nittany Lions':'#061440','Pennsylvania Quakers':'#082A74','Pittsburgh Panthers':'#003594','Portland State Vikings':'#00311E','Prairie View A&M Panthers':'#582C83','Presbyterian Blue Hose':'#194896','Princeton Tigers':'#000000','Purdue Boilermakers':'#CEB888','Rhode Island Rams':'#091F3F','Rice Owls':'#00205B','Richmond Spiders':'#9E0712','Robert Morris Colonials':'#00214D','Rutgers Scarlet Knights':'#CE0E2D','SE Louisiana Lions':'#215732','SMU Mustangs':'#A80000','Sacramento State Hornets':'#00573C','Sacred Heart Pioneers':'#A40012','Sam Houston Bearkats':'#F56423','Samford Bulldogs':'#005485','San Diego State Aztecs':'#A6192E','San Diego Toreros':'#2F99D4','San José State Spartans':'#0038A8','South Alabama Jaguars':'#00205B','South Carolina Gamecocks':'#73000A','South Carolina State Bulldogs':'#7D1315','South Dakota Coyotes':'#CD1241','South Dakota State Jackrabbits':'#0033A0','South Florida Bulls':'#006747','Southeast Missouri State Redhawks':'#C8102E','Southern Illinois Salukis':'#85283D','Southern Jaguars':'#004B97','Southern Miss Golden Eagles':'#FFC72C','Southern Utah Thunderbirds':'#C72026','St. Thomas Tommies':'#000000','Stanford Cardinal':'#8C1515','Stephen F. Austin Lumberjacks':'#393996','Stetson Hatters':'#0A5640','Stonehill Skyhawks':'#000000','Stony Brook Seawolves':'#990000','Syracuse Orange':'#000E54','TCU Horned Frogs':'#4D1979','Tarleton State Texans':'#000000','Temple Owls':'#A41E35','Tennessee State Tigers':'#171796','Tennessee Tech Golden Eagles':'#5A4099','Tennessee Volunteers':'#FF8200','Texas A&M Aggies':'#500000','Texas Longhorns':'#AF5C37','Texas Southern Tigers':'#860038','Texas State Bobcats':'#501214','Texas Tech Red Raiders':'#DA291C','The Citadel Bulldogs':'#7BADD3','Toledo Rockets':'#0B2240','Towson Tigers':'#FFC229','Troy Trojans':'#862633','Tulane Green Wave':'#006747','Tulsa Golden Hurricane':'#003595','UAB Blazers':'#1A5632','UAlbany Great Danes':'#3D2777','UC Davis Aggies':'#002855','UCF Knights':'#000000','UCLA Bruins':'#2774AE','UConn Huskies':'#0C2340','UL Monroe Warhawks':'#840029','UNLV Rebels':'#CF0A2C','USC Trojans':'#9D2235','UT Martin Skyhawks':'#FF6700','UTEP Miners':'#FF8200','UTSA Roadrunners':'#0C2340','Utah State Aggies':'#0F2439','Utah Tech Trailblazers':'#000000','Utah Utes':'#BE0000','VMI Keydets':'#AE122A','Valparaiso Beacons':'#794500','Vanderbilt Commodores':'#000000','Villanova Wildcats':'#00205B','Virginia Cavaliers':'#232D4B','Virginia Tech Hokies':'#6A2C3E','Wagner Seahawks':'#00483A','Wake Forest Demon Deacons':'#CEB888','Washington Huskies':'#33006F','Washington State Cougars':'#A60F2D','Weber State Wildcats':'#18005A','West Georgia Wolves':'#0033A1','West Virginia Mountaineers':'#EAAA00','Western Carolina Catamounts':'#492F91','Western Illinois Leathernecks':'#4E1E8A','Western Kentucky Hilltoppers':'#E13A3E','Western Michigan Broncos':'#532E1F','William & Mary Tribe':'#115740','Wisconsin Badgers':'#A00000','Wofford Terriers':'#533B23','Wyoming Cowboys':'#492F24','Yale Bulldogs':'#004A81','Youngstown State Penguins':'#E51936',
  // NHL, and the Division I basketball schools without a football team above
  'Anaheim Ducks':'#FC4C02','Boston Bruins':'#231F20','Buffalo Sabres':'#00468B','Calgary Flames':'#DD1A32','Carolina Hurricanes':'#E30426','Chicago Blackhawks':'#E31937','Colorado Avalanche':'#860038','Columbus Blue Jackets':'#002D62','Dallas Stars':'#20864C','Detroit Red Wings':'#E30526','Edmonton Oilers':'#00205B','Florida Panthers':'#E51937','Los Angeles Kings':'#121212','Minnesota Wild':'#124734','Montreal Canadiens':'#C41230','Montréal Canadiens':'#C41230','Nashville Predators':'#FDBA31','New Jersey Devils':'#E30B2B','New York Islanders':'#00529B','New York Rangers':'#0056AE','Ottawa Senators':'#DD1A32','Philadelphia Flyers':'#FE5823','Pittsburgh Penguins':'#000000','San Jose Sharks':'#00788A','Seattle Kraken':'#000D33','St. Louis Blues':'#0070B9','St Louis Blues':'#0070B9','Tampa Bay Lightning':'#003E7E','Toronto Maple Leafs':'#003E7E','Utah Mammoth':'#000000','Utah Hockey Club':'#000000','Vancouver Canucks':'#003E7E','Vegas Golden Knights':'#344043','Washington Capitals':'#D71830','Winnipeg Jets':'#002D62','American University Eagles':'#C41130','Bellarmine Knights':'#000000','Belmont Bruins':'#182142','Binghamton Bearcats':'#00614A','Boston University Terriers':'#CC0000','Bradley Braves':'#B70002','Cal State Bakersfield Roadrunners':'#003BAB','Cal State Fullerton Titans':'#003767','Cal State Northridge Matadors':'#B50000','California Baptist Lancers':'#000080','Canisius Golden Griffins':'#004A81','Charleston Cougars':'#7A2531','Chicago State Cougars':'#006700','Cleveland State Vikings':'#006633','Coppin State Eagles':'#2E3192','Creighton Bluejays':'#005CA9','DePaul Blue Demons':'#2D649C','Denver Pioneers':'#98002E','Detroit Mercy Titans':'#165B9E','Drexel Dragons':'#020260','Evansville Purple Aces':'#663399','Fairfield Stags':'#000000','Fairleigh Dickinson Knights':'#72293C','Florida Gulf Coast Eagles':'#00885A','George Mason Patriots':'#016600','George Washington Revolutionaries':'#002843','Gonzaga Bulldogs':'#041E42','Grand Canyon Lopes':'#522398','Green Bay Phoenix':'#006633','High Point Panthers':'#330072','Hofstra Pride':'#003594','IU Indianapolis Jaguars':'#A81F30','Iona Gaels':'#6F2C3E','Jacksonville Dolphins':'#00523E','Kansas City Roos':'#004B87','LSU New Orleans Privateers':'#461D7C','La Salle Explorers':'#003356','Lipscomb Bisons':'#20366C','Little Rock Trojans':'#AD0000','Long Beach State Beach':'#000000','Long Island University Sharks':'#50C9F7','Longwood Lancers':'#003273','Loyola Chicago Ramblers':'#9D1244','Loyola Maryland Greyhounds':'#76A7A0','Loyola Marymount Lions':'#880029','Manhattan Jaspers':'#4F8537','Marquette Golden Eagles':'#003366','Maryland Eastern Shore Hawks':'#5C2301','Milwaukee Panthers':'#000000','Mount St. Mary\'s Mountaineers':'#005596','NJIT Highlanders':'#EE3024','Niagara Purple Eagles':'#69207E','North Florida Ospreys':'#004B8D','Northeastern Huskies':'#CC0001','Northern Kentucky Norse':'#FFC82E','Oakland Golden Grizzlies':'#04091C','Omaha Mavericks':'#E3193E','Oral Roberts Golden Eagles':'#002462','Pacific Tigers':'#F47820','Pepperdine Waves':'#003A72','Portland Pilots':'#330072','Providence Friars':'#000000','Purdue Fort Wayne Mastodons':'#CFB991','Queens University Royals':'#192C66','Quinnipiac Bobcats':'#041B43','Radford Highlanders':'#BC1515','Rider Broncs':'#A80532','SIU Edwardsville Cougars':'#EB1C23','Saint Joseph\'s Hawks':'#9E1B32','Saint Louis Billikens':'#00539C','Saint Mary\'s Gaels':'#D80024','Saint Peter\'s Peacocks':'#004CC2','San Francisco Dons':'#005A36','Santa Clara Broncos':'#690B0B','Seattle U Redhawks':'#BF2E1A','Seton Hall Pirates':'#0857B1','Siena Saints':'#037961','South Carolina Upstate Spartans':'#008545','St. Bonaventure Bonnies':'#70261D','St. John\'s Red Storm':'#D10000','Texas A&M-Corpus Christi Islanders':'#0067C5','UC Irvine Anteaters':'#002B5C','UC Riverside Highlanders':'#14234F','UC San Diego Tritons':'#000000','UC Santa Barbara Gauchos':'#1E1840','UIC Flames':'#001E62','UMBC Retrievers':'#000000','UMass Lowell River Hawks':'#00529C','UNC Asheville Bulldogs':'#003DA5','UNC Greensboro Spartans':'#003559','UNC Wilmington Seahawks':'#00665E','UT Arlington Mavericks':'#004B7C','UT Rio Grande Valley Vaqueros':'#DC6000','Utah Valley Wolverines':'#004812','VCU Rams':'#FFAF00','Vermont Catamounts':'#154734','West Florida Argonauts':'#087DC2','Wichita State Shockers':'#FFCD00','Winthrop Eagles':'#9E0B0E','Wright State Raiders':'#CBA052','Xavier Musketeers':'#21304E'};
// Pro teams outside the NFL: abbreviation and short name, for when ESPN's scoreboard hasn't shown the team yet
const PRO = {'Atlanta Hawks':['ATL','Hawks'],'Boston Celtics':['BOS','Celtics'],'Brooklyn Nets':['BKN','Nets'],'Charlotte Hornets':['CHA','Hornets'],'Chicago Bulls':['CHI','Bulls'],'Cleveland Cavaliers':['CLE','Cavaliers'],'Dallas Mavericks':['DAL','Mavericks'],'Denver Nuggets':['DEN','Nuggets'],'Detroit Pistons':['DET','Pistons'],'Golden State Warriors':['GS','Warriors'],'Houston Rockets':['HOU','Rockets'],'Indiana Pacers':['IND','Pacers'],'LA Clippers':['LAC','Clippers'],'Los Angeles Clippers':['LAC','Clippers'],'Los Angeles Lakers':['LAL','Lakers'],'Memphis Grizzlies':['MEM','Grizzlies'],'Miami Heat':['MIA','Heat'],'Milwaukee Bucks':['MIL','Bucks'],'Minnesota Timberwolves':['MIN','Timberwolves'],'New Orleans Pelicans':['NO','Pelicans'],'New York Knicks':['NY','Knicks'],'Oklahoma City Thunder':['OKC','Thunder'],'Orlando Magic':['ORL','Magic'],'Philadelphia 76ers':['PHI','76ers'],'Phoenix Suns':['PHX','Suns'],'Portland Trail Blazers':['POR','Trail Blazers'],'Sacramento Kings':['SAC','Kings'],'San Antonio Spurs':['SA','Spurs'],'Toronto Raptors':['TOR','Raptors'],'Utah Jazz':['UTAH','Jazz'],'Washington Wizards':['WSH','Wizards'],'Arizona Diamondbacks':['ARI','Diamondbacks'],'Athletics':['ATH','Athletics'],'Oakland Athletics':['ATH','Athletics'],'Atlanta Braves':['ATL','Braves'],'Baltimore Orioles':['BAL','Orioles'],'Boston Red Sox':['BOS','Red Sox'],'Chicago Cubs':['CHC','Cubs'],'Chicago White Sox':['CHW','White Sox'],'Cincinnati Reds':['CIN','Reds'],'Cleveland Guardians':['CLE','Guardians'],'Colorado Rockies':['COL','Rockies'],'Detroit Tigers':['DET','Tigers'],'Houston Astros':['HOU','Astros'],'Kansas City Royals':['KC','Royals'],'Los Angeles Angels':['LAA','Angels'],'Los Angeles Dodgers':['LAD','Dodgers'],'Miami Marlins':['MIA','Marlins'],'Milwaukee Brewers':['MIL','Brewers'],'Minnesota Twins':['MIN','Twins'],'New York Mets':['NYM','Mets'],'New York Yankees':['NYY','Yankees'],'Philadelphia Phillies':['PHI','Phillies'],'Pittsburgh Pirates':['PIT','Pirates'],'San Diego Padres':['SD','Padres'],'San Francisco Giants':['SF','Giants'],'Seattle Mariners':['SEA','Mariners'],'St. Louis Cardinals':['STL','Cardinals'],'Tampa Bay Rays':['TB','Rays'],'Texas Rangers':['TEX','Rangers'],'Toronto Blue Jays':['TOR','Blue Jays'],'Washington Nationals':['WSH','Nationals'],'Anaheim Ducks':['ANA','Ducks'],'Boston Bruins':['BOS','Bruins'],'Buffalo Sabres':['BUF','Sabres'],'Calgary Flames':['CGY','Flames'],'Carolina Hurricanes':['CAR','Hurricanes'],'Chicago Blackhawks':['CHI','Blackhawks'],'Colorado Avalanche':['COL','Avalanche'],'Columbus Blue Jackets':['CBJ','Blue Jackets'],'Dallas Stars':['DAL','Stars'],'Detroit Red Wings':['DET','Red Wings'],'Edmonton Oilers':['EDM','Oilers'],'Florida Panthers':['FLA','Panthers'],'Los Angeles Kings':['LA','Kings'],'Minnesota Wild':['MIN','Wild'],'Montreal Canadiens':['MTL','Canadiens'],'Montréal Canadiens':['MTL','Canadiens'],'Nashville Predators':['NSH','Predators'],'New Jersey Devils':['NJ','Devils'],'New York Islanders':['NYI','Islanders'],'New York Rangers':['NYR','Rangers'],'Ottawa Senators':['OTT','Senators'],'Philadelphia Flyers':['PHI','Flyers'],'Pittsburgh Penguins':['PIT','Penguins'],'San Jose Sharks':['SJ','Sharks'],'Seattle Kraken':['SEA','Kraken'],'St. Louis Blues':['STL','Blues'],'St Louis Blues':['STL','Blues'],'Tampa Bay Lightning':['TB','Lightning'],'Toronto Maple Leafs':['TOR','Maple Leafs'],'Utah Mammoth':['UTAH','Mammoth'],'Vancouver Canucks':['VAN','Canucks'],'Vegas Golden Knights':['VGK','Golden Knights'],'Washington Capitals':['WSH','Capitals'],'Winnipeg Jets':['WPG','Jets']};
const hexOk = h => /^[0-9a-f]{6}$/i.test(h || '') && !/^(f{6}|f[0-9a-f]f[0-9a-f]f[0-9a-f])$/i.test(h);
const teamColor = t => { if (SOC[t]) return '#' + SOC[t][1]; if (TEAM[t]) return TEAM[t]; if (TCOL[t] || TCOL[stFull(t)]) return TCOL[t] || TCOL[stFull(t)]; const i = tinfo(t); return i ? '#' + (hexOk(i.c) ? i.c : hexOk(i.c2) ? i.c2 : '3F4654') : '#3F4654'; };
const inkOn = hex => { const n=parseInt(hex.slice(1),16), r=n>>16&255, g=n>>8&255, b=n&255; return (0.299*r+0.587*g+0.114*b) > 165 ? '#111' : '#fff'; };
const abbr = t => { if (SOC[t]) return ''; const i = tinfo(t); if (i) return i.l && i.l!==i.s ? i.l : i.n || ''; if (PRO[t] && t.endsWith(' '+PRO[t][1])) return t.slice(0, -PRO[t][1].length-1); const w=String(t||'').split(' '); return w.length>1 ? w.slice(0,-1).join(' ') : ''; };
const kickPill = m => {
  const g = gameState(m);
  if (g.state==='post') return `<span class="pill">${esc(g.detail.toUpperCase())} · ${soc(m) ? g.hs+'–'+g.as : g.as+'–'+g.hs}</span>`;
  if (started(m)) return `<span class="pill live">${g.as!=null && !Number.isNaN(g.as)?'LIVE · '+(soc(m) ? g.hs+'–'+g.as : g.as+'–'+g.hs):'LIVE'}</span>`;
  const mins = Math.round((new Date(m.commence_time)-Date.now())/60000);
  if (mins < 12*60) return `<span class="pill soon">STARTS IN ${mins>=60?Math.floor(mins/60)+'H ':''}${mins%60}M</span>`;
  return `<span class="pill">${esc(timeStr(m.commence_time).toUpperCase())}</span>`;
};
function splitHead(m, feature){
  const side = (team, home, right = home) => { const c=teamColor(team), nm=nick(team).toUpperCase();
    return `<div class="side ${right?'home':''}" style="background:${c};color:${inkOn(c)}"><small>${home?'HOME':'AWAY'}${abbr(team)?' · '+esc(abbr(team).toUpperCase()):''}</small><span class="nm cond" style="--n:${nm.length + (rankOf(team) ? 2 : 0)}">${rkH(team)}${esc(nm)}</span></div>`; };
  return `<div class="split">${soc(m) ? side(m.home,true,false) + side(m.away,false,true) : side(m.away,false) + side(m.home,true)}${kickPill(m)}</div>`;
}
const ICON_MOON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
const ICON_SUN = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
function applyTheme(){
  const pref = store.get('betsim_theme') || 'dark';
  const t = pref==='auto' ? (matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light') : pref;
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name=theme-color]').content = t==='dark' ? '#101114' : '#F3F1EC';
  const b = $('#themeBtn'); if (b) b.innerHTML = t==='dark' ? ICON_SUN : ICON_MOON; b?.setAttribute('aria-label', t==='dark'?'Switch to light mode':'Switch to dark mode');
}

// ---------- market naming & grouping ----------
const PERIOD_RE = /_(q[1-4]|h[12]|p[1-3]|1st_\d_innings)$/;
const PERIODS = {p1:'1st Period',p2:'2nd Period',p3:'3rd Period',q1:'1st Quarter',q2:'2nd Quarter',q3:'3rd Quarter',q4:'4th Quarter',h1:'1st Half',h2:'2nd Half','1st_1_innings':'1st Inning','1st_3_innings':'First 3 Innings','1st_5_innings':'First 5 Innings','1st_7_innings':'First 7 Innings'};
const PORDER = {'':0,p1:1,p2:2,p3:3,h1:1,h2:2,q1:3,q2:4,q3:5,q4:6,'1st_5_innings':1,'1st_7_innings':2,'1st_3_innings':3,'1st_1_innings':4};
const isPlayerKey = k => /^(player|batter|pitcher)_/.test(String(k || ''));
const NAMES = { outrights:'Futures', live:'Live bet',
  h2h:'Moneyline', h2h_3_way:'3-Way Moneyline', spreads:'Spread', totals:'Total Points', team_totals:'Team Total Points',
  correct_score:'Correct Score', btts:'Both Teams to Score', odd_even:'Total Points Odd/Even', first_team_to_score:'First Team to Score',
  last_team_to_score:'Last Team to Score', halftime_fulltime:'Halftime / Fulltime', overtime:'Will There Be Overtime?',
  total_tds:'Total Touchdowns', longest_td_yds:'Longest Touchdown (yds)', total_td_yds:'Total Touchdown Yards',
  player_anytime_td:'Anytime TD Scorer', player_1st_td:'First TD Scorer', player_last_td:'Last TD Scorer', player_tds_over:'Player Touchdowns',
  player_pass_yds:'Passing Yards', player_pass_tds:'Passing TDs', player_pass_completions:'Pass Completions', player_pass_attempts:'Pass Attempts',
  player_pass_interceptions:'Interceptions Thrown', player_pass_longest_completion:'Longest Completion',
  player_rush_yds:'Rushing Yards', player_rush_attempts:'Rush Attempts', player_rush_tds:'Rushing TDs', player_rush_longest:'Longest Rush',
  player_receptions:'Receptions', player_reception_yds:'Receiving Yards', player_reception_tds:'Receiving TDs', player_reception_longest:'Longest Reception',
  player_rush_reception_yds:'Rush + Rec Yards', player_rush_reception_tds:'Rush + Rec TDs', player_pass_rush_yds:'Pass + Rush Yards',
  player_pass_rush_reception_yds:'Pass + Rush + Rec Yards', player_pass_rush_reception_tds:'Pass + Rush + Rec TDs',
  player_sacks:'Sacks', player_solo_tackles:'Solo Tackles', player_tackles_assists:'Tackles + Assists', player_assists:'Tackle Assists',
  player_defensive_interceptions:'Defensive Interceptions', player_field_goals:'Field Goals Made', player_kicking_points:'Kicking Points', player_pats:'Extra Points Made',
};
// names that differ by sport
const NAMES_SP = {
  soccer: { h2h_3_way:'Match Result', spreads:'Goal Spread', totals:'Total Goals', team_totals:'Team Total Goals', correct_score:'Exact Score', total_corners:'Total Corners', team_corners:'Team Corners', to_advance:'To Advance',
    player_goal_scorer_anytime:'Anytime Goalscorer', player_first_goal_scorer:'First Goalscorer', player_goals:'Two or More Goals', player_goals_assists:'Goals + Assists', player_assists:'Assists', player_shots:'Shots', player_shots_on_target:'Shots on Target', player_to_receive_card:'To Get a Card' },
  tennis: { h2h:'Match Winner', set_score:'Set Score', total_sets:'Total Sets', total_games:'Total Games', set_spreads:'Set Handicap', game_spreads:'Games Handicap', completed_match:'How It Ends', ...Object.fromEntries([1,2,3,4,5].flatMap(n=>[[`set${n}_winner`, `Set ${n} Winner`], [`set${n}_games`, `Games in Set ${n}`]])) },
  cricket: { h2h:'Match Winner', h2h_3_way:'Match Result', totals:'Total Runs', team_totals:'Team Runs', total_sixes:'Total Sixes', total_fours:'Total Fours' },
  nba: { player_points:'Points', player_rebounds:'Rebounds', player_assists:'Assists', player_threes:'Threes Made', player_threes_attempts:'Threes Attempted',
    player_blocks:'Blocks', player_steals:'Steals', player_blocks_steals:'Blocks + Steals', player_turnovers:'Turnovers',
    player_points_rebounds_assists:'Points + Rebounds + Assists', player_points_rebounds:'Points + Rebounds', player_points_assists:'Points + Assists', player_rebounds_assists:'Rebounds + Assists',
    player_field_goals:'Field Goals Made', player_field_goals_attempted:'Field Goals Attempted', player_frees_made:'Free Throws Made', player_frees_attempts:'Free Throws Attempted',
    player_first_basket:'First Basket', player_first_team_basket:'First Team Basket', player_double_double:'Double-Double', player_triple_double:'Triple-Double',
    odd_even:'Total Points Odd/Even' },
  mlb: { spreads:'Run Line', totals:'Total Runs', team_totals:'Team Total Runs', odd_even:'Total Runs Odd/Even',
    batter_hits:'Hits', batter_home_runs:'Home Runs', batter_rbis:'RBIs', batter_runs_scored:'Runs Scored', batter_walks:'Walks', batter_strikeouts:'Batter Strikeouts',
    batter_hits_runs_rbis:'Hits + Runs + RBIs', batter_singles:'Singles', batter_doubles:'Doubles', batter_triples:'Triples', batter_stolen_bases:'Stolen Bases',
    pitcher_strikeouts:'Pitcher Strikeouts', pitcher_hits_allowed:'Hits Allowed', pitcher_walks:'Walks Allowed', pitcher_earned_runs:'Earned Runs', pitcher_outs:'Pitching Outs',
    pitcher_record_a_win:'Pitcher to Win' },
  nhl: { spreads:'Puck Line', totals:'Total Goals', team_totals:'Team Total Goals', odd_even:'Total Goals Odd/Even',
    player_goal_scorer_anytime:'Anytime Goal Scorer', player_goals:'Goals', player_assists:'Assists', player_points:'Points (Goals + Assists)',
    player_shots_on_goal:'Shots on Goal', player_blocked_shots:'Blocked Shots', player_total_saves:'Goalie Saves' },
};
NAMES_SP.ncaab = NAMES_SP.nba;
function parseKey(k){
  const pm = k.match(PERIOD_RE); const period = pm ? pm[1] : '';
  let base = pm ? k.replace(PERIOD_RE,'') : k;
  const alt = /^alternate_|_alternate$/.test(base);
  base = base.replace(/^alternate_/,'').replace(/_alternate$/,'');
  return { base, period, alt };
}
function marketTitle(k, sp = ctxSport()){
  const { base, period, alt } = parseKey(k);
  const name = NAMES_SP[sp]?.[base] || NAMES[base] || base.replace(/^(player|batter|pitcher)_/,'').replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase());
  if (sp==='soccer') return (alt && !isPlayerKey(base) ? 'Alt ' : '') + (period && base==='h2h_3_way' ? 'Result' : name) + (period ? ' · ' + PERIODS[period] : '');
  return (alt ? 'Alt ' : '') + name + (period ? ' · ' + PERIODS[period] : '');
}
const CATS_FB = ['Popular','Streaks','Game Lines','Alt Lines','TD Scorers','Passing','Rushing','Receiving','Combos','Defense','Kicking','Team Totals','Halves','Quarters','Game Props','Info'];
const CATS_SP = { nfl:CATS_FB, ncaaf:CATS_FB.filter(c=>c!=='Info'),
  nba:['Popular','Streaks','Game Lines','Alt Lines','Points','Rebounds','Assists','Threes','Combos','Defense','Shooting','Specials','Team Totals','Halves','Quarters','Game Props'],
  ncaab:['Popular','Game Lines','Alt Lines','Points','Rebounds','Assists','Threes','Combos','Defense','Shooting','Specials','Team Totals','Halves','Game Props'],
  nhl:['Popular','Game Lines','Alt Lines','Goal Scorers','Shots','Points','Assists','Goalies','Team Totals','Periods','Game Props'],
  mlb:['Popular','Streaks','Game Lines','Alt Lines','Batters','Pitchers','Innings','Team Totals','Game Props'], cricket:[], tennis:[],
  soccer:['Popular','Result','Goals','Goalscorers','Players','Halves','Corners','Exact Score'] };
const CATS = [...new Set(Object.values(CATS_SP).flat())];
function category(k, sp = ctxSport()){
  const { base, period, alt } = parseKey(k);
  if (sp==='soccer') return /corners/.test(base) ? 'Corners' : base==='correct_score' ? 'Exact Score' : period ? 'Halves' : /^player_(goal|first_goal)/.test(base) ? 'Goalscorers' : isPlayerKey(base) ? 'Players' : /^(totals|team_totals|btts)$/.test(base) ? 'Goals' : 'Result';
  if (sp==='nhl' && base.startsWith('player_')){
    const s = base.slice(7);
    if (/^goal/.test(s)) return 'Goal Scorers';
    if (/shots/.test(s)) return 'Shots';
    if (s==='points') return 'Points';
    if (s==='assists') return 'Assists';
    if (/saves/.test(s)) return 'Goalies';
    return 'Game Props';
  }
  if (hoops(sp) && base.startsWith('player_')){
    const s = base.slice(7);
    if (/^(first_basket|first_team_basket|double_double|triple_double|method_of_first_basket)$/.test(s)) return 'Specials';
    if (/^(points_rebounds_assists|points_rebounds|points_assists|rebounds_assists|blocks_steals)$/.test(s)) return 'Combos';
    if (s==='points') return 'Points';
    if (s==='rebounds') return 'Rebounds';
    if (s==='assists') return 'Assists';
    if (/^threes/.test(s)) return 'Threes';
    if (/^(blocks|steals|turnovers)$/.test(s)) return 'Defense';
    if (/^(field_goals|frees)/.test(s)) return 'Shooting';
    return 'Game Props';
  }
  if (base.startsWith('batter_')) return 'Batters';
  if (base.startsWith('pitcher_')) return 'Pitchers';
  if (/innings$/.test(period)) return base==='team_totals' ? 'Team Totals' : 'Innings';
  if (base.startsWith('player_')){
    const s = base.slice(7);
    if (/^(anytime_td|1st_td|last_td|tds_over)$/.test(s)) return 'TD Scorers';
    if (/^pass_rush|^rush_reception/.test(s)) return 'Combos';
    if (/^pass_/.test(s)) return 'Passing';
    if (/^rush_/.test(s)) return 'Rushing';
    if (/^reception|^receptions/.test(s)) return 'Receiving';
    if (/^(sacks|solo_tackles|tackles_assists|assists|defensive_interceptions)$/.test(s)) return 'Defense';
    if (/^(field_goals|kicking_points|pats)$/.test(s)) return 'Kicking';
    return 'Game Props';
  }
  if (base === 'team_totals') return 'Team Totals';
  if (period) return /^q/.test(period) ? 'Quarters' : /^p/.test(period) ? 'Periods' : 'Halves';
  if (/^(h2h|spreads|totals|h2h_3_way)$/.test(base)) return alt ? 'Alt Lines' : 'Game Lines';
  return 'Game Props';
}
const POPULAR_SP = {
  nfl:['h2h','spreads','totals','player_anytime_td','player_1st_td','player_pass_yds','player_rush_yds','player_reception_yds','player_receptions'],
  nba:['h2h','spreads','totals','player_points','player_rebounds','player_assists','player_threes','player_points_rebounds_assists','player_first_basket','player_double_double'],
  mlb:['h2h','spreads','totals','h2h_1st_5_innings','totals_1st_5_innings','batter_home_runs','batter_hits','batter_total_bases','pitcher_strikeouts','batter_rbis'] };
POPULAR_SP.ncaaf = POPULAR_SP.nfl; POPULAR_SP.ncaab = POPULAR_SP.nba;
POPULAR_SP.nhl = ['h2h','spreads','totals','player_goal_scorer_anytime','player_shots_on_goal','player_points','player_assists','player_total_saves'];
POPULAR_SP.soccer = ['h2h_3_way','totals','btts','player_goal_scorer_anytime','spreads','first_team_to_score','double_chance','total_corners'];
const popular = (sp = ctxSport()) => POPULAR_SP[sp] || POPULAR_SP.nfl;
function marketSort(a,b){
  const pa=parseKey(a), pb=parseKey(b), POPULAR = popular();
  const ia = POPULAR.indexOf(a), ib = POPULAR.indexOf(b);
  if (ia!==ib) return (ia<0?99:ia)-(ib<0?99:ib);
  return (PORDER[pa.period]-PORDER[pb.period]) || (pa.alt-pb.alt) || marketTitle(a).localeCompare(marketTitle(b));
}

// selection text shown on buttons, slip and bet history
function selText(o){
  const { base } = parseKey(o.market_key);
  const pt = o.point==null ? null : Number(o.point);
  if (o.market_key==='live'){
    if (pt==null || / by \d/.test(o.label)) return o.label;
    return /^(Over|Under)$/.test(o.label) ? `${o.label} ${num(pt)}` : `${o.label} ${signed(pt)}`;
  }
  if (base === 'correct_score'){
    const [a,b] = String(o.label).split('|').map(x=>x.split(':'));
    return a&&b ? `${nick(a[0])} ${a[1]} – ${b[1]} ${nick(b[0])}` : o.label;
  }
  if (base === 'halftime_fulltime') return String(o.label).split('/').map(x=>x==='Draw'?'Draw':nick(x)).join(' / ');
  if (/^((set|game)_)?spreads$/.test(base)) return `${o.label} ${signed(pt)}`;
  if (/^(Over|Under)$/.test(o.label) && pt!=null) return `${o.label} ${num(pt)}`;
  return o.label + (pt!=null ? ' '+num(pt) : '');
}
function fullSel(o){
  if (o.player && /^(to |top \d)/.test(o.label)) return `${o.player} ${o.label}`; // golf: "Scottie Scheffler top 10"
  const who = o.player ? o.player + ' — ' : '';
  const { base } = parseKey(o.market_key);
  if (/^player_(anytime_td|1st_td|last_td|goal_scorer_anytime|first_goal_scorer|to_receive_card)$/.test(base) && o.label==='Yes') return o.player;
  if (base==='btts') return `Both teams to score: ${o.label}`;
  return who + selText(o);
}

