'use strict';
// Strategy Lab: the rule itself, with no screen and no network in here. A rule is the object priv.lab_rule() in
// supabase/sql/strategy_lab.sql describes. labParse() reads one out of plain words; the rest puts a rule into words.
// Fetched with the lab the first time it is opened (see load.js). Tested by supabase/tests/lab-rule.test.ts.
const LAB_REST = ['americanfootball_nfl', 'basketball_nba', 'icehockey_nhl'];   // every game of a team is on record, so days off can be counted
const LAB_NOHOME = /^(tennis|golf|mma|ufc)/;                                    // nobody plays at home
const labDec = a => { a = Number(a); return Math.round((a > 0 ? 1 + a/100 : 1 + 100/-a)*1000)/1000; }; // American odds to decimal
const labNum = v => String(Math.round(Number(v)*100)/100);

// the sports' everyday names. Sports added later are found by the names the app gives them (names: [[sport_key, name], ...])
const LAB_SPORTS = [['all', 'all sports|every sport|any sport|all of them'], ['basketball_ncaab', 'college basketball|college hoops|cbb|ncaab|march madness'], ['americanfootball_ncaaf', 'college football|cfb|ncaaf'],
  ['basketball_nba', 'nba|pro basketball|basketball'], ['americanfootball_nfl', 'nfl|pro football|american football|football'], ['icehockey_nhl', 'nhl|ice hockey|hockey'], ['baseball_mlb', 'mlb|baseball'], ['soccer', 'soccer'], ['cricket', 'cricket']];
const LAB_MONTHS = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
// words that carry no condition of their own
const LAB_SKIP = new Set(('a an the and or in on of at to for from by with when whenever where while if only any all every each always just after before then than that which who whose it its it’s it\'s is are was were be been being has have had do does get gets getting give gives giving lay laying take taking takes ' +
  'bet bets betting back backing pick picks picking play plays playing put place placed wager i my me we you go going game games match matches team teams side sides line lines point points pts set listed there their they them this vs against odds price priced prices as so please number market start starts starting day days').split(' '));

// ----- team names -----
// How a team is written: its full name, the nickname ("seahawks", "trail blazers", "blazers"), the place ("seattle", "michigan state") and the
// everyday short forms below. A word that names several teams of one sport is reported, never guessed.
const LAB_TWO = new Set('trail red blue golden maple white green fighting crimson horned demon mean tar scarlet nittany yellow black sun big purple delta screaming rainbow river mountain royal wolf thundering ragin'.split(' ')); // first word of a two-word nickname
const LAB_DULL = new Set('new los las san santa st saint north south east west central golden state city united town county end the red green blue white black big women men club hose pack fc sc cf'.split(' ')); // names nothing alone
const LAB_NICK = { 'philadelphia 76ers':'sixers', 'san francisco 49ers':'niners|sf', 'cleveland cavaliers':'cavs', 'dallas mavericks':'mavs', 'minnesota timberwolves':'wolves|t wolves|twolves', 'golden state warriors':'dubs|gsw', 'oklahoma city thunder':'okc', 'new orleans pelicans':'pels',
  'new england patriots':'pats', 'tampa bay buccaneers':'bucs', 'jacksonville jaguars':'jags', 'green bay packers':'pack|gb', 'kansas city chiefs':'kc', 'arizona cardinals':'cards', 'miami dolphins':'fins',
  'montreal canadiens':'habs', 'pittsburgh penguins':'pens', 'washington capitals':'caps', 'carolina hurricanes':'canes', 'colorado avalanche':'avs', 'nashville predators':'preds', 'ottawa senators':'sens', 'vancouver canucks':'nucks', 'new york islanders':'isles', 'columbus blue jackets':'cbj', 'vegas golden knights':'vgk',
  'manchester city':'man city', 'manchester united':'man united|man utd|man u', 'tottenham hotspur':'spurs', 'wolverhampton wanderers':'wolves', 'nottingham forest':'forest', 'west bromwich albion':'west brom', 'queens park rangers':'qpr', 'preston north end':'preston', 'heart of midlothian':'hearts', 'brighton & hove albion':'brighton',
  'north carolina tar heels':'unc', 'gonzaga bulldogs':'zags', 'missouri tigers':'mizzou', 'alabama crimson tide':'bama', 'florida st seminoles':'fsu', 'pittsburgh panthers':'pitt', 'massachusetts minutemen':'umass', 'kansas st wildcats':'k state', 'charleston cougars':'college of charleston', 'pennsylvania quakers':'penn', 'fort wayne mastodons':'purdue fort wayne' };
const LAB_CITY = { 'los angeles':'la', 'new york':'ny', 'philadelphia':'philly', 'oklahoma city':'okc' };
const labPlain = t => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[().]/g, ' ').replace(/[’'`]/g, '').replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
// the sports a bare name is looked for in, first to last: a pro team before a college one. The number is who it could be mixed up with
const LAB_RANK = { americanfootball_nfl:[0, 0], basketball_nba:[1, 0], icehockey_nhl:[2, 0], baseball_mlb:[3, 0], basketball_ncaab:[4, 1], americanfootball_ncaaf:[5, 1], soccer:[6, 2] };
const labRank = k => LAB_RANK[k] || [9, 3];
// teams: { sport_key: [full names] } -> Map(words -> [{ k, name, full }]), kept for as long as the same list is passed
let labIdx = null;
function labTeamIndex(teams){
  if (labIdx?.of === teams) return labIdx.map;
  const map = new Map();
  for (const [k, list] of Object.entries(teams || {})) for (const name of new Set(list)){
    const p = labPlain(name), w = p.split(' '), n = w.length, says = new Set();
    const cut = n > 2 && LAB_TWO.has(w[n-2]) ? n - 2 : n - 1, place = w.slice(0, cut).join(' '), nick = w.slice(cut).join(' ');
    if (n > 1){ for (const x of [place, nick, w[n-1]]) if (x.length > 1 && !LAB_DULL.has(x)) says.add(x);
      if (LAB_CITY[place]){ says.add(LAB_CITY[place]); says.add(`${LAB_CITY[place]} ${nick}`); } }
    for (const x of (LAB_NICK[p] || '').split('|')) if (x) says.add(x);
    for (const x of [p, ...says]){ // "st" is state at the end of a place and saint at the start of one; a last s can be left off a nickname
      for (const y of [x, x.replace(/(\S) st(?= |$)/, '$1 state'), x.replace(/^st /, 'saint '), x.replace(/^saint /, 'st '), n > 1 && x !== place && /[^s]s$/.test(x) ? x.slice(0, -1) : x]){
        const L = map.get(y) || map.set(y, []).get(y); if (!L.some(o => o.k === k && o.name === name)) L.push({ k, name, full:x === p }); } } }
  labIdx = { of:teams, map }; return map;
}

// text -> { rule: only the fields the words named, parts: [{ k, t }] (what was understood, k = the field), unknown: [phrases], notes: [sentences] }
// teams: { sport_key: [team names] }, the ones with a finished game
function labParse(text, names = [], today = new Date(), teams = null){
  const rule = {}, parts = [], unknown = [], notes = [];
  let s = ' ' + String(text || '').toLowerCase().normalize('NFC').replace(/\b(st|vs|v|mt)\. /g, '$1 ').replace(/[−–—]/g, '-').replace(/½/g, '.5').replace(/[“”"()!?;:]/g, ' ').replace(/,(?=\d{3}\b)/g, '').replace(/,/g, ' , ').replace(/\.(?!\d)/g, ' , ').replace(/\s+/g, ' ') + ' ';
  // takes the first match of re out of the text and hands it to fn; a match fn turns down (returns false) is reported as not understood
  const eat = (re, fn) => { const m = s.match(re); if (!m) return false; s = s.slice(0, m.index) + ' | ' + s.slice(m.index + m[0].length); if (fn(m) === false) unknown.push(m[0].trim()); return true; };
  const set = (k, v) => { if (k in rule && JSON.stringify(rule[k]) !== JSON.stringify(v)) return false; rule[k] = v; if (!parts.some(p=>p.k===k)) parts.push({ k }); };
  const N = '(\\d+(?:\\.\\d+)?|\\.\\d+)', W = '(?=[ ,|])';
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  // dates
  eat(new RegExp(` (?:in |over |from )?(?:the )?(?:last|past) (\\d+)? ?(day|week|month)s?${W}`), m => { const d = new Date(today), n = Number(m[1] || 1); if (!n || n > 400) return false; if (m[2]==='month') d.setMonth(d.getMonth() - n); else d.setDate(d.getDate() - n*(m[2]==='week' ? 7 : 1)); return set('from', iso(d)); });
  const mon = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*', day = '(\\d{1,2})(?:st|nd|rd|th)?';
  const dated = (dd, mm, yy, k) => { const d = new Date(Number(yy) || today.getFullYear(), LAB_MONTHS.indexOf(mm), Number(dd)); if (d.getDate() !== Number(dd)) return false; if (!yy && d > today) d.setFullYear(d.getFullYear() - 1); return set(k, iso(d)); };
  for (const [w, k] of [['since|from|after', 'from'], ['until|till|up to|before', 'to']]){
    eat(new RegExp(` (?:${w}) (?:the )?${day}(?: of)? ${mon}(?: (20\\d\\d))?${W}`), m => dated(m[1], m[2], m[3], k));
    eat(new RegExp(` (?:${w}) ${mon} ${day}(?: (20\\d\\d))?${W}`), m => dated(m[2], m[1], m[3], k)); }
  // when the bet goes in
  eat(new RegExp(` (?:bet |placed |put on )?(?:at (?:the )?(?:close|closing (?:line|price|number)|last minute)|(?:right|just) before (?:the )?(?:start|game|tip(?:-?off)?|kick-?off|puck drop))${W}`), () => set('hours', 0));
  eat(new RegExp(` (?:bet |placed |put on )?(an?|\\d+(?:\\.\\d+)?) ?(hours?|hrs?|h|days?) (?:before(?: (?:the )?(?:start|game|games|tip(?:-?off)?|kick-?off|puck drop|it starts|they start))?|out|early|ahead)${W}`), m => { const h = (/^a/.test(m[1]) ? 1 : Number(m[1]))*(m[2][0]==='d' ? 24 : 1); return h <= 72 ? set('hours', h) : false; });
  // stake
  eat(new RegExp(` (?:stak(?:e|ing) |bet(?:ting)? |risk(?:ing)? |with |at )?${N} ?(?:%|per ?cent|percent)(?: of (?:my |the |your )?(?:bankroll|bank|roll|balance|money))?(?: (?:stakes?|a (?:bet|game)|per (?:bet|game)|each(?: (?:bet|game|time))?))?${W}`), m => Number(m[1]) >= .1 && Number(m[1]) <= 25 ? set('stake', { kind:'pct', amount:Number(m[1]) }) : false);
  eat(new RegExp(` (?:stak(?:e|ing) |bet(?:ting)? |risk(?:ing)? |with |flat )*(?:\\$ ?${N}|${N} (?:dollars|bucks))(?: (?:flat|stakes?|a (?:bet|game)|per (?:bet|game)|each(?: (?:bet|game|time))?))*${W}`), m => { const v = Number(m[1] || m[2]); return v >= 1 && v <= 1e6 ? set('stake', { kind:'flat', amount:v }) : false; });
  // days off
  eat(new RegExp(` (?:on |off |playing |in )?(?:the second (?:night|game|half|leg) of )?(?:a )?(?:back[- ]to[- ]backs?|b2bs?|(?:no|zero|0) (?:days? )?(?:rest|off))${W}`), () => set('rest', [0, 0]));
  eat(new RegExp(` (?:on |with |after |off )?(?:at least |(\\d+)-)?(\\d+)(\\+| or more| plus)? days?(?:'|’)?(?: of)? (?:rest|off)${W}`), m => { const a = Number(m[1] ?? m[2]), b = Number(m[2]); return b > 30 || a > b ? false : set('rest', m[1] ? [a, b] : m[3] || / at least /.test(m[0]) ? [b, null] : [b, b]); });
  // players' share
  eat(new RegExp(` (?:fad(?:e|es|ing) |against |opposite )(?:to )?(?:the |what )?(?:public|crowd|most players|majority)${W}`), () => set('crowd', 'fade'));
  eat(new RegExp(` (?:follow(?:s|ing)? |with |same as )(?:the )?(?:public|crowd|most players|majority)${W}`), () => set('crowd', 'with'));

  // the line moving. "dropped" and "rose" are about a total; for a side it has to be towards or against it
  let mv = null;
  const by = `(?: (?:by )?(?:at least |over |more than )?${N}(?: or more|\\+)?(?: points?| pts?| goals?| runs?)?)?`, who = '(?:them|the team|the side|the pick|the bet|us|me|my side|my pick|my team|the underdog|the dog|the favou?rite|it)';
  const lead = '(?:(?:the )?(total|over[- ]?under|o\\/u|line|spread|number|price|odds) )?(?:has |have |had |is |was |were )?(?:been )?';
  eat(new RegExp(` ${lead}(?:mov(?:es?|ed|ing)|shift(?:s|ed)?|go(?:es|ing)?|went|came?|comes)${by} (toward|towards|for|with|in favou?r of|against|away from)(?: ${who}|(?=[ ,|]))${by}${W}`), m => { mv = { dir:/^(against|away)/.test(m[3]) ? 'against' : 'for', by:m[2] || m[4], said:m[0].trim() }; });
  if (!mv) eat(new RegExp(` ${lead}(?:(drop(?:s|ped)?|fell|falls?|fallen|(?:went|goes|go|gone|mov(?:es|ed|e)|com(?:es|e)|came) down|down|decreas(?:es|ed))|(rose|rises?|risen|jump(?:s|ed)|climb(?:s|ed)|(?:went|goes|go|gone|mov(?:es|ed|e)|com(?:es|e)|came) up|up|increas(?:es|ed)))${by}${W}`), m => { mv = { dir:m[2] ? 'down' : 'up', by:m[4], total:/total|over|o\/u/.test(m[1] || ''), said:m[0].trim() }; });
  if (!mv) eat(new RegExp(` (?:(?:a|the) )?(total|line)(?: (?:has|is|was))? (drop|fall|rise|jump|increase)(?: of)?${by}${W}`), m => { mv = { dir:/drop|fall/.test(m[2]) ? 'down' : 'up', by:m[3], total:m[1]==='total', said:m[0].trim() }; });

  // market and side. "over 7" can be a comparison, so the words over and under wait until the numbers have been read
  eat(new RegExp(` (?:the )?(?:money ?lines?|ml|outright|straight up|to win|winners?|win bets?)${W}`), () => set('market', 'h2h'));
  eat(new RegExp(` (?:against the spread|ats|to cover|cover(?:s|ing)?|handicaps?|puck ?lines?|run ?lines?)${W}`), () => set('market', 'spreads'));
  const sides = () => { for (const [re, k, v] of [['(?:the )?(?:favou?rites?|favou?red|favs?|faves?|chalk)', 'role', 'fav'], ['(?:the )?(?:under-?dogs?|dogs?)', 'role', 'dog'],
    ['(?:the )?(?:at home|home[- ](?:teams?|sides?)|hosts?|home)', 'venue', 'home'], ['(?:on )?(?:the )?(?:road[- ](?:teams?|sides?)|away[- ](?:teams?|sides?)|visitors?|visiting|road|away)', 'venue', 'away']])
    while (eat(new RegExp(` ${re}${W}`), () => set(k, v))); };
  sides();

  // sports, longest names first
  const all = LAB_SPORTS.map(([k, w]) => [k, w]); for (const [k, n] of names) if (n) all.push([k, String(n).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')]);
  const words = all.flatMap(([k, w]) => w.split('|').map(x => [k, x])).sort((a, b) => b[1].length - a[1].length);
  for (const [k, w] of words) while (eat(new RegExp(` (?:in |on |for )?(?:the )?${w}(?: games?| teams?)?${W}`), () => set('sport', k)));

  // teams. "against", "fade" or "vs" in front makes it the other side; "Lakers at Celtics" is the Lakers, away
  const found = [], idx = labTeamIndex(teams);
  if (idx.size){
    const tk = s.trim().split(/ +/), out = [];
    for (let i = 0; i < tk.length; i++){
      let hit = null; for (let n = Math.min(5, tk.length - i); n && !hit; n--){ const said = tk.slice(i, i + n); if (said.some(x => x === '|' || x === ',')) continue; const w = labPlain(said.join(' ')), own = labPlain(said.join(' ').replace(/['’]s$/, '')), L = idx.get(w) || idx.get(own); if (L) hit = { n, L, said:said.join(' ') }; }
      if (!hit){ out.push(tk[i]); continue; }
      while (/^(the|a|an)$/.test(out.at(-1))) out.pop();
      let how = ''; const last = out.at(-1) || '';
      if (/^(against|vs?|versus|fad(?:e|es|ing)|opposite|facing|opposing|@)$/.test(last)){ how = 'opp'; out.pop(); while (/^(bet|bets|betting|play|plays|playing|go|going)$/.test(out.at(-1))) out.pop(); }
      else if (last === 'at' && found.length){ how = 'at'; out.pop(); }
      found.push({ ...hit, how }); out.push('|'); i += hit.n - 1;
    }
    s = ' ' + out.join(' ') + ' ';
  }
  if (found.length){
    const only = rule.sport && rule.sport !== 'all' ? rule.sport : null, ks = [...new Set(found.flatMap(f => f.L.map(x => x.k)))].sort((a, b) => labRank(a)[0] - labRank(b)[0] || (a < b ? -1 : 1));
    const k = only || ks.find(q => found.every(f => f.L.some(x => x.k === q))) || ks.find(q => found[0].L.some(x => x.k === q));
    for (const f of found){
      let L = f.L.filter(x => x.k === k); if (L.some(x => x.full)) L = L.filter(x => x.full);
      if (L.length !== 1){ unknown.push(f.said); notes.push(L.length ? `“${f.said}” could be ${L.slice(0, 3).map(x => x.name).join(', ')}${L.length > 3 ? ` or ${L.length - 3} more` : ''}. Write the full name.` : `No finished ${labSport(k, names)} game on record has a team called “${f.said}”.`); continue; }
      const slot = f.how ? 'opp' : 'team';
      if (L[0].name === rule.team || L[0].name === rule.opp) continue;
      if (set(slot, L[0].name) === false){ unknown.push(f.said); notes.push('One team at a time. Write a rule for each.'); continue; }
      if (f.how === 'at') set('venue', 'away');
      const alt = only ? [] : ks.filter(q => q !== k && labRank(q)[1] === labRank(k)[1] && found.every(g => g.L.some(x => x.k === q)));
      if (alt.length && found.length === 1) notes.push(`“${f.said}” is read as the ${L[0].name} (${labSport(k, names)}). For ${alt.map(q => labSport(q, names)).join(' or ')}, add the sport.`);
      if (!rule.sport) set('sport', k);
    }
  }

  // prices: American (+150, -200), or decimal when the words say it is a price
  const cmp = '(at least|over|above|more than|longer than|higher than|bigger than|greater than|better than|from|under|below|less than|shorter than|lower than|smaller than|worse than|at most|up to|no more than|no longer than)', tail = '( or (?:more|better|longer|higher|bigger|over|above|less|fewer|shorter|lower|smaller|worse|under|below)|\\+)?';
  const low = c => /^(under|below|less|shorter|lower|smaller|worse|at most|up to|no )/.test(c), lowT = c => /(less|fewer|shorter|lower|smaller|worse|under|below)/.test(c);
  const pre = '(?:(?:are |is )?(?:priced?|odds|paying|at odds|at a price)(?: (?:is|are|of|at))? ?)', A = '([+-][1-9]\\d{2,4})', D = '(\\d{1,2}\\.\\d{1,3})';
  const price = (lo, hi) => { if (lo != null && hi != null && lo > hi) [lo, hi] = [hi, lo]; return (lo ?? 2) < 1.01 || (hi ?? 2) < 1.01 ? false : set('price', [lo ?? null, hi ?? null]); };
  const side = (v, c, t, amer) => { // which way "or more" goes: for -200, "or more" is a shorter price
    let shorter = c ? low(c) : t ? lowT(t) : false; if (amer && v < 2 && (c ? /more|bigger|greater|higher|less|lower|smaller/.test(c) : /more|bigger|higher|less|lower|smaller/.test(t || ''))) shorter = !shorter;
    return shorter ? price(null, v) : price(v, null); };
  eat(new RegExp(` ${pre}?(?:between |from )?${A} (?:and|to|or) ${A}${W}`), m => price(labDec(m[1]), labDec(m[2])))
    || eat(new RegExp(` ${pre}?(?:${cmp} )?${A}${tail}${W}`), m => !m[1] && !m[3] ? false : side(labDec(m[2]), m[1], m[3], true))
    || eat(new RegExp(` ${pre}(?:between |from )?${D} (?:and|to) ${D}${W}`), m => price(Number(m[1]), Number(m[2])))
    || eat(new RegExp(` ${pre}(?:${cmp} )?${D}${tail}${W}`), m => !m[1] && !m[3] ? false : side(Number(m[2]), m[1], m[3]));

  // the size of the spread, or the total
  const T = '(?:(?:the )?(?:spreads?|lines?|totals?|numbers?|over[- ]?unders?)(?: (?:is|are|was|were|of|at|set at|has been))* )?(?:by |of |getting |giving |laying )?', P = '(?: ?(?:points?|pts|goals?|runs?))?';
  let ln = null, sign = '';
  const line = (lo, hi, sg, m) => { if (ln) return false; if (/total|over[- ]?under/.test(m[0]) && !('market' in rule)) set('market', 'totals'); else if (/spread/.test(m[0]) && !('market' in rule)) set('market', 'spreads'); if (lo != null && hi != null && lo > hi) [lo, hi] = [hi, lo]; ln = [lo, hi]; sign = sg || ''; };
  eat(new RegExp(` ${T}(?:between |from )?([+-]?)${N} ?(?:and|to|-) ?([+-]?)${N}${P}${W}`), m => line(Number(m[2]), Number(m[4]), m[1] || m[3], m))
    || eat(new RegExp(` ${T}within ()${N}${P}${W}`), m => line(null, Number(m[2]), '', m))
    || eat(new RegExp(` ${T}${cmp} ([+-]?)${N}${P}${W}`), m => { // "overs 220" and "over 220" name a side, "total over 220" and "over 7 points" a size
        if (/^(over|under)$/.test(m[1]) && !/spread|line|total|number|by |of |getting|giving|laying|point|pts|goal|run/.test(m[0]) && !m[2]){ s = s.replace(' | ', ` ${m[1]} | `); return false; }
        const v = Number(m[3]), up = !low(m[1]), strict = /over|above|than|under|below/.test(m[1]) && !/^no /.test(m[1]); return line(up ? v + (strict ? .5 : 0) : null, up ? null : v - (strict ? .5 : 0), m[2], m); })
    || eat(new RegExp(` ${T}([+-]?)${N}${P}( or (?:more|better|longer|higher|bigger|over|above|less|fewer|shorter|lower|smaller|under|below)|\\+)${P}${W}`), m => line(lowT(m[3]) ? null : Number(m[2]), lowT(m[3]) ? Number(m[2]) : null, m[1], m))
    || eat(new RegExp(` ${T}([+-])${N}${P}${W}`), m => line(Number(m[2]), Number(m[2]), m[1], m));
  if (sign && !rule.role && rule.market !== 'totals') set('role', sign === '+' ? 'dog' : 'fav');
  else if (sign && rule.role && (sign === '+') !== (rule.role === 'dog')) unknown.push(`the ${sign} sign (that would be the ${sign === '+' ? 'underdog' : 'favourite'})`);

  while (eat(new RegExp(` (?:the )?overs?${W}`), () => set('pick', 'over')));
  while (eat(new RegExp(` (?:the )?unders?${W}`), () => set('pick', 'under')));
  eat(new RegExp(` (?:the )?(?:spreads?)${W}`), () => 'market' in rule ? undefined : set('market', 'spreads'));
  eat(new RegExp(` (?:the )?(?:totals?|over\\/under|o\\/u)${W}`), () => 'market' in rule ? undefined : set('market', 'totals'));
  if (rule.pick && !rule.market) rule.market = 'totals';
  if (mv?.total && !rule.market && !rule.role && !rule.venue) rule.market = 'totals';
  if ((rule.role || rule.venue || rule.team || rule.opp) && !rule.market) rule.market = 'spreads';

  // conditions that only fit one kind of market
  const drop = k => { delete rule[k]; const i = parts.findIndex(p => p.k === k); if (i >= 0) parts.splice(i, 1); };
  if (rule.market === 'totals'){ if (rule.role || rule.venue){ notes.push('A total has no favourite, underdog or home side, so that part was left out.'); drop('role'); drop('venue'); }
    if (rule.crowd){ notes.push('Players’ share is only kept for spreads.'); drop('crowd'); } if (rule.rest){ notes.push('Days off need a team to bet on, not a total.'); drop('rest'); }
    if (!rule.pick) notes.push('Say over or under, or pick one below.'); }
  else if (rule.pick){ notes.push('Over and under only go with totals.'); drop('pick'); }
  if (rule.crowd && rule.market !== 'spreads'){ if (rule.market) notes.push('Players’ share is only kept for spreads.'); if (rule.market) drop('crowd'); else rule.market = 'spreads'; }
  if (rule.crowd && rule.hours){ notes.push('Players’ share is counted in the last hour, so this bet goes in at the last price before the start.'); drop('hours'); }
  if (ln){ if (rule.market === 'h2h') notes.push('A winner bet has no spread. Use a price instead, such as +150 or longer.'); else set('line', ln); }
  if (mv){ const tot = rule.market === 'totals', ud = /up|down/.test(mv.dir);
    if (tot === ud) set('move', { dir:mv.dir, by:Number(mv.by) || (rule.market === 'h2h' ? 1 : .5) });
    else { unknown.push(mv.said); notes.push(tot ? 'For a total, say whether it went up or down.' : 'For a side, say whether the line moved towards or against it.'); } }

  for (const seg of s.split(/[|,]/)){ let run = []; for (const w of seg.trim().split(' ').concat('')){ if (w && !LAB_SKIP.has(w)) run.push(w); else if (run.length){ unknown.push(run.join(' ')); run = []; } } }
  for (const p of parts) p.t = labSay(p.k, rule, names);
  return { rule, parts, unknown:[...new Set(unknown)], notes };
}

// ----- a rule in words -----
const labSport = (k, names = []) => k === 'all' ? 'All sports' : names.find(n => n[0] === k)?.[1] || String(k || '').replace(/^[a-z]+_/, '').toUpperCase();
const LAB_MK = { spreads:'Spread', h2h:'Winner', totals:'Total' };
const labSigned = r => r.market === 'spreads' && r.role ? (r.role === 'dog' ? '+' : '−') : '';
function labLine(r){ const [a, b] = r.line || [], g = labSigned(r), f = v => g + labNum(v); return a != null && b != null ? (a === b ? `exactly ${f(a)}` : `${f(a)} to ${f(b)}`) : a != null ? `${f(a)} or more` : `${f(b)} or less`; }
function labPrice(r){ const [a, b] = r.price || []; return a != null && b != null ? `${fmtOdds(a)} to ${fmtOdds(b)}` : a != null ? `${fmtOdds(a)} or longer` : `${fmtOdds(b)} or shorter`; }
function labMove(r){ const v = labNum(r.move.by), u = r.market === 'h2h' ? `${v}%` : `${v} point${v === '1' ? '' : 's'}`;
  return { up:`up ${u} or more`, down:`down ${u} or more`, for:`${u} or more towards them`, against:`${u} or more against them` }[r.move.dir]; }
function labRest(r){ const [a, b] = r.rest, d = n => `${n} day${n === 1 ? '' : 's'}`; return b === 0 ? 'none (back to back)' : a != null && b != null ? (a === b ? d(a) : `${a} to ${d(b)}`) : a != null ? `${d(a)} or more` : `${d(b)} or fewer`; }
const labHours = h => h === 0 ? 'last price before the start' : h % 24 === 0 && h ? `${h/24} day${h === 24 ? '' : 's'} before the start` : `${labNum(h)} hour${h === 1 ? '' : 's'} before the start`;
const labStake = s => s.kind === 'pct' ? `${labNum(s.amount)}% of bankroll` : `$${Number(s.amount).toLocaleString('en-US')} flat`;
const labDay = d => new Date(d + 'T12:00:00').toLocaleDateString(undefined, { month:'short', day:'numeric', year:'numeric' });
function labSay(k, r, names){
  return ({ sport:()=>labSport(r.sport, names), team:()=>r.team, opp:()=>'Against ' + r.opp, market:()=>({ spreads:'Spread', h2h:'To win', totals:'Total' })[r.market], pick:()=>r.pick === 'over' ? 'Over' : 'Under', role:()=>r.role === 'fav' ? 'Favourite' : 'Underdog', venue:()=>r.venue === 'home' ? 'At home' : 'Away',
    line:()=>(r.market === 'totals' ? 'Total ' : 'Spread ') + labLine(r), price:()=>'Price ' + labPrice(r), move:()=>(r.market === 'totals' ? 'Total ' : r.market === 'h2h' ? 'Chance moved ' : 'Line moved ') + labMove(r), rest:()=>'Days off: ' + labRest(r),
    crowd:()=>r.crowd === 'fade' ? 'Against most players' : 'With most players', stake:()=>labStake(r.stake), hours:()=>labHours(r.hours).replace(/^./, c => c.toUpperCase()), from:()=>'From ' + labDay(r.from), to:()=>'Until ' + labDay(r.to) })[k]?.() ?? k;
}
// a short name for the rule: "Home underdogs +3 or more"
function labName(r){
  let t;
  const duo = r.team && r.opp ? `${r.team} v ${r.opp}` : r.team || r.opp;
  if (r.market === 'totals') t = (duo ? duo + ' ' : '') + (r.pick === 'over' ? 'Overs' : 'Unders')[duo ? 'toLowerCase' : 'toString']();
  else if (duo) t = (r.team ? duo : 'Against ' + duo) + (r.role ? (r.role === 'fav' ? ' as favourites' : ' as underdogs') : '') + (r.venue ? (r.venue === 'home' ? ' at home' : ' away') : '') + (r.crowd ? (r.crowd === 'fade' ? ', against the public' : ', with the public') : '') + (r.market === 'h2h' ? ' to win' : r.line || r.role ? '' : ' spread');
  else { const v = r.venue === 'home' ? 'Home' : r.venue === 'away' ? 'Away' : '', w = r.role === 'fav' ? 'favourites' : r.role === 'dog' ? 'underdogs' : v ? 'teams' : ''; t = [v, w].filter(Boolean).join(' ');
    if (r.crowd) t = (r.crowd === 'fade' ? 'Fade the public' : 'With the public') + (t ? `, ${t}` : ''); if (r.market === 'h2h') t += ' to win'; }
  if (r.line) t += r.market === 'totals' ? `, total ${labLine(r)}` : ` ${labSigned(r) ? '' : 'spread '}${labLine(r)}`;
  if (r.price) t += `, ${labPrice(r)}`;
  if (r.move) t += r.market === 'totals' ? `, total ${r.move.dir}` : `, line moved ${r.move.dir === 'for' ? 'towards' : 'against'}`;
  if (r.rest) t += r.rest[1] === 0 ? ', back to back' : ', rested ' + labRest(r);
  t = t.charAt(0).toUpperCase() + t.slice(1); return t.length > 60 ? t.slice(0, 59).trimEnd() + '…' : t;
}

// Makes a rule whole after a change: every field fits the market and the sport. info: what the lab knows about the sport's games
function labFix(r, info){
  r = { ...r }; const has = m => !info || info[m] > 0;
  if (!r.market || !has(r.market)) r.market = ['spreads', 'h2h', 'totals'].find(has) || 'spreads';
  if (r.market === 'totals'){ delete r.role; delete r.venue; delete r.crowd; delete r.rest; r.pick ||= 'over'; if (r.move && /for|against/.test(r.move.dir)) delete r.move; }
  else { delete r.pick; if (LAB_NOHOME.test(r.sport)) delete r.venue; if (r.market !== 'spreads') delete r.crowd; if (!r.role && !r.venue && !r.crowd && !r.team && !r.opp) r.role = 'dog'; if (r.move && /up|down/.test(r.move.dir)) delete r.move; }
  if (r.market === 'h2h') delete r.line;
  if (!LAB_REST.includes(r.sport)) delete r.rest;
  if (r.crowd) r.hours = 0;
  r.hours ??= 3; r.stake ||= { kind:'flat', amount:2 };
  for (const k of ['line', 'price', 'rest']) if (r[k] && r[k][0] == null && r[k][1] == null) delete r[k];
  for (const k of Object.keys(r)) if (r[k] == null || r[k] === '') delete r[k];
  return r;
}
