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
  'bet bets betting back backing pick picks picking play plays playing put place placed wager i my me we you go going game games match matches team teams side sides line lines point points pts set listed there their they them this vs against odds price priced prices as so please number market start starts starting day days he she his her their them player players prop props when if').split(' '));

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

// ----- what can be bet on besides the full game's winner, spread and total -----
// [sports, market as the books' feed names it, name, how it is written]. The first that fits wins, so the longer ones come first.
const LAB_FB = 'fb', LAB_BB = 'bb', LAB_ICE = 'ice', LAB_MLB = 'mlb';
const labGroup = k => /^americanfootball/.test(k) ? LAB_FB : /^basketball/.test(k) ? LAB_BB : /^icehockey/.test(k) ? LAB_ICE : /^baseball/.test(k) ? LAB_MLB : '';
const LAB_YD = '(?:yards?|yds?|yardage)', LAB_TDW = '(?:tds?|touchdowns?)', LAB_PL = ' ?(?:\\+|and|plus|&|/)? ?';
const LAB_STATS = [
  [LAB_FB, 'player_reception_longest', 'Longest reception', 'longest (?:receptions?|catch(?:es)?)'], [LAB_FB, 'player_rush_longest', 'Longest rush', 'longest (?:rush(?:es)?|runs?|carry)'], [LAB_FB, 'player_pass_longest_completion', 'Longest completion', 'longest (?:completions?|pass(?:es)?)'],
  [LAB_FB, 'longest_td_yds', 'Longest touchdown', `longest ${LAB_TDW}`], [LAB_FB, 'total_td_yds', 'Total touchdown yards', `total ${LAB_TDW} ${LAB_YD}`], [LAB_FB, 'total_tds', 'Total touchdowns', `total ${LAB_TDW}(?: scored)?`],
  [LAB_FB, 'player_pass_rush_reception_yds', 'Pass + rush + receiving yards', `pass(?:ing)?${LAB_PL}rush(?:ing)?${LAB_PL}rec(?:eiving|eption|eptions)? ${LAB_YD}`], [LAB_FB, 'player_pass_rush_yds', 'Pass + rush yards', `pass(?:ing)?${LAB_PL}rush(?:ing)? ${LAB_YD}`],
  [LAB_FB, 'player_rush_reception_yds', 'Rush + receiving yards', `rush(?:ing)?${LAB_PL}rec(?:eiving|eption|eptions)? ${LAB_YD}|scrimmage ${LAB_YD}|${LAB_YD} from scrimmage`],
  [LAB_FB, 'player_reception_yds', 'Receiving yards', `(?:receiving|receptions?|rec|catching) ${LAB_YD}|${LAB_YD} receiving`], [LAB_FB, 'player_pass_yds', 'Passing yards', `(?:pass(?:ing)?|throwing) ${LAB_YD}|${LAB_YD} passing`], [LAB_FB, 'player_rush_yds', 'Rushing yards', `(?:rush(?:ing)?|running|ground) ${LAB_YD}|${LAB_YD} rushing`],
  [LAB_FB, 'player_pass_tds', 'Passing touchdowns', `(?:pass(?:ing)?|throwing) ${LAB_TDW}|${LAB_TDW} pass(?:es)?`], [LAB_FB, 'player_pass_attempts', 'Pass attempts', 'pass(?:ing)? attempts?|throws'], [LAB_FB, 'player_pass_completions', 'Completions', '(?:pass(?:es)? )?completions?|completed passes'],
  [LAB_FB, 'player_rush_attempts', 'Rush attempts', 'carries|rush(?:ing)? attempts?|rushes'], [LAB_FB, 'player_defensive_interceptions', 'Interceptions caught', 'defensive interceptions?|interceptions? caught'], [LAB_FB, 'player_pass_interceptions', 'Interceptions thrown', 'interceptions?(?: thrown)?|ints?'],
  [LAB_FB, 'player_receptions', 'Receptions', 'receptions?|catch(?:es)?'], [LAB_FB, 'player_solo_tackles', 'Solo tackles', 'solo tackles?'], [LAB_FB, 'player_assists', 'Tackle assists', '(?:tackle )?assists?'], [LAB_FB, 'player_tackles_assists', 'Tackles + assists', `(?:total |combined )?tackles?(?:${LAB_PL}assists?)?`], [LAB_FB, 'player_sacks', 'Sacks', 'sacks?'],
  [LAB_FB, 'player_kicking_points', 'Kicking points', 'kicking points?|kicker points?'], [LAB_FB, 'player_field_goals', 'Field goals', '(?:made )?field goals?(?: made)?|fgs?'], [LAB_FB, 'player_pats', 'Extra points', 'extra points?|pats?'],
  [LAB_FB, 'player_1st_td', 'First touchdown scorer', `(?:(?:to )?scor(?:es?|ing) )?(?:the )?(?:first|1st) ${LAB_TDW}(?: scorers?)?`], [LAB_FB, 'player_last_td', 'Last touchdown scorer', `(?:(?:to )?scor(?:es?|ing) )?(?:the )?last ${LAB_TDW}(?: scorers?)?`],
  [LAB_FB, 'player_anytime_td', 'Anytime touchdown', `(?:(?:to )?scor(?:es?|ing) )?(?:an? )?(?:any ?time )?${LAB_TDW}(?: scorers?| scored)?|any ?time scorers?|to score|scores`],
  [LAB_BB, 'player_points_rebounds_assists', 'Points + rebounds + assists', `pra|(?:points?|pts)${LAB_PL}(?:rebounds?|rebs?)${LAB_PL}(?:assists?|asts?)`], [LAB_BB, 'player_points_rebounds', 'Points + rebounds', `(?:points?|pts)${LAB_PL}(?:rebounds?|rebs?)`], [LAB_BB, 'player_points_assists', 'Points + assists', `(?:points?|pts)${LAB_PL}(?:assists?|asts?)`],
  [LAB_BB, 'player_rebounds_assists', 'Rebounds + assists', `(?:rebounds?|rebs?)${LAB_PL}(?:assists?|asts?)`], [LAB_BB, 'player_blocks_steals', 'Blocks + steals', `stocks|(?:blocks?${LAB_PL}steals?|steals?${LAB_PL}blocks?)`],
  [LAB_BB, 'player_threes_attempts', 'Threes attempted', '(?:threes?|3s|3 ?pointers?|three ?pointers?|3 ?pt|three) attempt(?:s|ed)'], [LAB_BB, 'player_threes', 'Threes made', '(?:made )?(?:threes|3s|3[- ]?pointers?|three[- ]?pointers?|3pm|3pts|triples)(?: made)?'], [LAB_BB, 'player_field_goals_attempted', 'Field goals attempted', 'field goals? attempt(?:s|ed)|shot attempts|shots taken'], [LAB_BB, 'player_field_goals', 'Field goals made', '(?:made )?field goals?(?: made)?'],
  [LAB_BB, 'player_double_double', 'Double-double', 'double[- ]doubles?'], [LAB_BB, 'player_triple_double', 'Triple-double', 'triple[- ]doubles?'], [LAB_BB, 'player_first_basket', 'First basket', '(?:(?:to )?scor(?:es?|ing) )?(?:the )?(?:first|1st) (?:basket|bucket|field goal|points?)(?: scorers?)?'],
  [LAB_BB, 'player_rebounds', 'Rebounds', 'rebounds?|rebs?|boards'], [LAB_BB, 'player_assists', 'Assists', 'assists?|asts?|dimes'], [LAB_BB, 'player_blocks', 'Blocks', 'blocks?'], [LAB_BB, 'player_steals', 'Steals', 'steals?'], [LAB_BB, 'player_turnovers', 'Turnovers', 'turnovers?'], [LAB_BB, 'player_points', 'Points', 'points?|pts|scoring'],
  [LAB_ICE, 'player_shots_on_goal', 'Shots on goal', 'shots?(?: on (?:goal|net))?|sog'], [LAB_ICE, 'player_total_saves', 'Saves', '(?:goalie |total )?saves?'], [LAB_ICE, 'player_blocked_shots', 'Blocked shots', 'blocked shots?|blocks?'], [LAB_ICE, 'player_goal_scorer_anytime', 'Anytime goalscorer', '(?:any ?time )?goal ?scorers?|any ?time (?:goals?|scorers?)|to score(?: an?)?(?: goal)?|scores?(?: an? goal)?'],
  [LAB_ICE, 'player_assists', 'Assists', 'assists?'], [LAB_ICE, 'player_goals', 'Goals', 'goals?'], [LAB_ICE, 'player_points', 'Points (goals + assists)', 'points?|pts'],
  [LAB_MLB, 'batter_hits_runs_rbis', 'Hits + runs + RBIs', `hits?${LAB_PL}runs?${LAB_PL}rbis?`], [LAB_MLB, 'batter_home_runs', 'Home runs', 'home ?runs?|homers?|hrs?'], [LAB_MLB, 'pitcher_strikeouts', 'Pitcher strikeouts', 'strike ?outs?|ks'], [LAB_MLB, 'pitcher_outs', 'Pitching outs', '(?:pitching )?outs(?: recorded)?'], [LAB_MLB, 'pitcher_hits_allowed', 'Hits allowed', 'hits? allowed'], [LAB_MLB, 'pitcher_earned_runs', 'Earned runs', 'earned runs?'], [LAB_MLB, 'pitcher_walks', 'Walks allowed', 'walks? allowed'],
  [LAB_MLB, 'batter_rbis', 'RBIs', 'rbis?'], [LAB_MLB, 'batter_hits', 'Hits', 'hits?'], [LAB_MLB, 'batter_walks', 'Walks', 'walks?'] ];
const LAB_LOOSE = /^player_(points|goals)$/; // words a spread or a total uses too: read as a player's only next to a player, "player" or over/under
const LAB_GAME = { spreads:'spread', h2h:'winner', h2h_3_way:'winner (draw possible)', totals:'total', team_totals:'team total', odd_even:'total odd or even', overtime:'Overtime', first_team_to_score:'First team to score', last_team_to_score:'Last team to score', btts:'both teams to score' };
const LAB_PER = { h1:'First half', h2:'Second half', q1:'First quarter', q2:'Second quarter', q3:'Third quarter', q4:'Fourth quarter', p1:'First period', p2:'Second period', p3:'Third period', '1st_1_innings':'First inning', '1st_3_innings':'First 3 innings', '1st_5_innings':'First 5 innings', '1st_7_innings':'First 7 innings' };
const labStatCut = k => { const m = String(k).match(/_(q[1-4]|h[12]|p[1-3]|1st_\d_innings)$/); return m ? [k.slice(0, m.index), m[1]] : [String(k), '']; };
const labIsPl = k => /^(player|batter|pitcher)_/.test(k);
// how it is bet, as priv.lab_kind() has it: side, ou (over or under) or yn (yes or no)
const labKind = k => { const [b] = labStatCut(k); return /^(spreads|h2h|h2h_3_way|first_team_to_score|last_team_to_score)$/.test(b) ? 'side' : /^(overtime|odd_even|btts|player_(anytime_td|1st_td|last_td|double_double|triple_double|first_basket|goal_scorer_anytime))$/.test(b) ? 'yn' : 'ou'; };
function labStatName(k, sport){
  const [b, per] = labStatCut(k), g = labGroup(sport), L = LAB_STATS.filter(x => x[1] === b), n = b === 'player_tds_over' ? 'Touchdowns' : (L.find(x => x[0] === g) || L[0])?.[2] || LAB_GAME[b] || b.replace(/^(player|batter|pitcher)_/, '').replace(/_/g, ' '), t = per ? `${LAB_PER[per]} ${n.charAt(0).toLowerCase() + n.slice(1)}` : n;
  return t.charAt(0).toUpperCase() + t.slice(1);
}

// ----- players -----
// key: the same squeeze as norm() in supabase/functions/sync-nfl/lib.ts, so "Kenneth Walker III" and "Kenneth Walker" are one man
const labKey = t => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, '').replace(/[^a-z]/g, '');
const labName1 = t => labPlain(t).replace(/ (jr|sr|ii|iii|iv|v)$/, '').replace(/^(\w) (\w) /, '$1$2 ');
const LAB_AKA = { 'kevin durant':'kd', 'christian mccaffrey':'cmc', 'victor wembanyama':'wemby|wembanyama', 'stephen curry':'steph|steph curry', 'lebron james':'bron|king james', 'giannis antetokounmpo':'greek freak', 'anthony davis':'ad', 'amon ra st brown':'st brown|sun god|arsb', 'jamarr chase':'chase', 'karl anthony towns':'kat', 'shai gilgeous alexander':'sga', 'jaxon smith njigba':'jsn', 'alex ovechkin':'ovi', 'connor mcdavid':'mcjesus' };
// surnames and first names that are ordinary words here: these need the full name
const LAB_WORDS = new Set('rush price field fields love home best day days week line bets bet will may mark chase hunter grant young smart banks green brown white black gray grey west east north south early battle walks hill wood woods bush rice bell cook king knight page power powers sharp swift walker reed post case cash means money stone waters winters summers brooks pick picks points goals over under win wins loss half quarter total'.split(' '));
let labPIdx = null;
function labPlayerIndex(who){
  if (labPIdx?.of === who) return labPIdx.map;
  const map = new Map(), put = (x, o, lv) => { const L = map.get(x) || map.set(x, []).get(x), was = L.find(y => y.k === o.k && y.key === o.key); if (was) was.lv = Math.min(was.lv, lv); else L.push({ ...o, lv }); };
  for (const [k, v] of Object.entries(who || {})){ const by = new Map(); for (const n of v.players || []){ const key = labKey(n); if (key) (by.get(key) || by.set(key, []).get(key)).push(n); }
    for (const [key, names] of by){ const f = labName1(names[0]), w = f.split(' '), o = { k, key, names }; put(f, o, 0); for (const n of names) put(labName1(n), o, 0);
      for (const x of (LAB_AKA[f] || '').split('|')) if (x) put(x, o, 0);
      if (w.length > 1){ const last = w.slice(1).join(' '); if (!LAB_WORDS.has(last)) put(last, o, 1); if (w.length > 2){ if (w.at(-1).length > 4 && !LAB_WORDS.has(w.at(-1))) put(w.at(-1), o, 1); put(w.map(x => x[0]).join(''), o, 2); }
        if (w[0].length > 3 && !LAB_WORDS.has(w[0])) put(w[0], o, 2); } } }
  labPIdx = { of:who, map }; return map;
}

// ----- spelling -----
// A word the lab doesn't know is read as the nearest one it does ("recieving", "seahwaks"), and the screen says so. The first letter has to
// be right; one slip is allowed, two in a long word; and a word equally near two others is left alone.
const LAB_VOCAB = ('receiving reception receptions rushing passing yards yardage touchdown touchdowns completions completion attempts interceptions interception carries catches catch tackles tackle sacks kicking field goals goal scorer scorers anytime longest extra points point rebounds rebound assists assist threes pointers blocks steals turnovers double triple basket ' +
  'shots saves blocked goalscorer strikeouts innings homers overtime spread spreads moneyline total totals handicap favourite favourites favorite favorites favoured favored underdog underdogs against without over under overs unders home away road first second third fourth half quarter period team player players priced price prices longer shorter ' +
  'sunday sundays monday mondays tuesday tuesdays wednesday wednesdays thursday thursdays friday fridays saturday saturdays weekend weekends weekdays primetime afternoon night after before between least more less than when line dropped moved toward towards public crowd bankroll hours start close closing since until last week weeks month months ' +
  'college basketball football hockey baseball soccer cricket tennis score scores scoring').split(' ');
const LAB_REAL = new Set(('weather windy rainy raining snowy snow coach coaches referee referees season seasons streak division divisional conference rivalry rivals playoff playoffs winter summer grass turf injured injury healthy veteran rookie rookies tired travel travelling stadium indoor indoors outdoor outdoors national television worst better great really never often usually maybe think should would could there where which their these those about because every other going thing things money parlay parlays trends trend history record records leading trailing winning losing defence defense offence offense starter starters bench minutes under ' +
  'move moves moving shift shifts shifted drops dropping rises risen jumps jumped climbs climbed falls fallen decreased increased comes coming going gives giving laying getting takes taking placed placing stake stakes staking percent dollars bucks winner winners outright straight hosts visitor visitors visiting ' +
  'chalk faves favor favors fading fades follows following majority shots games match matches bigger smaller higher lower fewer greater within exactly around nearly almost large small early later latest night nights today tomorrow yesterday early daily weekly power strong chance chances value close closer sharp sharps steam middle quick start starts started first final finals title series point pointer sides total three seven eight nine eleven twelve twenty thirty forty fifty hundred good player loser losers loses beats beating versus having makes making scored allow allows allowed under').split(' '));
// slips between two words: a letter wrong, missing, extra, or two swapped. Stops counting above max
function labSlips(a, b, max){
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let p2 = [], p1 = Array.from({ length:b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++){ const c = [i]; for (let j = 1; j <= b.length; j++){ const same = a[i-1] === b[j-1]; c[j] = Math.min(p1[j] + 1, c[j-1] + 1, p1[j-1] + (same ? 0 : 1)); if (i > 1 && j > 1 && a[i-1] === b[j-2] && a[i-2] === b[j-1]) c[j] = Math.min(c[j], p2[j-2] + 1); }
    if (Math.min(...c) > max) return max + 1; p2 = p1; p1 = c; }
  return p1[b.length];
}
let labNear = null;
function labSpell(w, idx, pidx){
  if (labNear?.a !== idx || labNear.b !== pidx){ const names = new Set(); for (const m of [idx, pidx]) for (const k of m.keys()) for (const x of k.split(' ')) if (x.length > 4) names.add(x); labNear = { a:idx, b:pidx, names, words:new Set(LAB_VOCAB), seen:new Map() }; }
  const N = labNear; if (w.length < 5 || LAB_REAL.has(w) || LAB_SKIP.has(w) || N.words.has(w) || N.names.has(w) || N.names.has(w.replace(/s$/, ''))) return '';
  if (N.seen.has(w)) return N.seen.get(w);
  // the nearest wins; when a name and one of the lab's own words are equally near, the word does
  let got = '', at = 9;
  for (const [set, min] of [[LAB_VOCAB, 5], [N.names, 6]]){ if (w.length < min) continue; let best = w.length > 7 ? 2 : 1, hits = []; for (const x of set){ if (x[0] !== w[0] || x.length < 4) continue; const d = labSlips(w, x, best); if (d < best || d === best && !hits.length){ best = d; hits = [x]; } else if (d === best) hits.push(x); }
    if (!hits.length || best >= at) continue; at = best; got = hits.length === 1 ? hits[0] : hits.length === 2 && hits.some(x => hits.includes(x + 's')) ? hits.find(x => w.endsWith('s') === x.endsWith('s')) || hits[0] : ''; }
  N.seen.set(w, got); return got;
}

// text -> { rule: only the fields the words named, parts: [{ k, t }] (what was understood, k = the field), unknown: [phrases], notes: [sentences],
//   wait: what is still missing before there is anything to replay }
// teams: { sport_key: [team names] }, the ones with a finished game. who: { sport_key: { players: [names], stats: { market: games } } }
function labParse(text, names = [], today = new Date(), teams = null, who = null){
  const rule = {}, parts = [], unknown = [], notes = []; let wait = '';
  let s = ' ' + String(text || '').toLowerCase().normalize('NFC').replace(/\b([a-z])\. ?([a-z])\.(?= )/g, '$1$2').replace(/\b(st|vs|v|mt|jr|sr)\. /g, '$1 ').replace(/\bw\/o\b/g, 'without').replace(/\bw\//g, 'with ').replace(/[−–—]/g, '-').replace(/½/g, '.5').replace(/[“”"()!?;:]/g, ' ').replace(/,(?=\d{3}\b)/g, '').replace(/,/g, ' , ').replace(/\.(?!\d)/g, ' , ').replace(/\s+/g, ' ') + ' ';
  // takes the first match of re out of the text and hands it to fn; a match fn turns down (returns false) is reported as not understood
  const spelt = []; { const a = labTeamIndex(teams), b = labPlayerIndex(who), known = new RegExp(`^(?:${LAB_SPORTS.map(x => x[1]).join('|')}|${names.map(n => labPlain(n[1])).join('|') || 'nba'}|${LAB_STATS.map(x => x[3]).join('|')})$`);
    s = s.replace(/[a-z\u00c0-\u024f]{5,}/g, w => { if (known.test(w)) return w; const x = labSpell(labPlain(w), a, b); if (x) spelt.push([w, x]); return x || w; }); }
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
  // the day, the time of the start, and the team's last game
  const DAY = ['sun(?:day)?s?', 'mon(?:day)?s?', 'tue(?:s|sday)?s?', 'wed(?:nesday)?s?', 'thu(?:r|rs|rsday)?s?', 'fri(?:day)?s?', 'sat(?:urday)?s?'], addDay = d => { rule.days = [...new Set([...(rule.days || []), ...d])].sort(); if (!parts.some(p => p.k === 'days')) parts.push({ k:'days' }); };
  eat(new RegExp(` (?:on )?(sunday|monday|thursday) night football${W}`), m => { addDay([{ sunday:0, monday:1, thursday:4 }[m[1]]]); set('time', [19, 24]); set('sport', 'americanfootball_nfl'); });
  DAY.forEach((d, i) => { while (eat(new RegExp(` (?:on |every )?${d}(?: (nights?|afternoons?|evenings?))?(?: games?)?${W}`), m => { addDay([i]); if (m[1]) set('time', /after/.test(m[1]) ? [12, 18] : [18, 24]); })); });
  eat(new RegExp(` (?:on |at |over )?(?:the )?week-?ends?${W}`), () => addDay([0, 6])); eat(new RegExp(` (?:on |during )?(?:the )?week-?days?${W}`), () => addDay([1, 2, 3, 4, 5]));
  eat(new RegExp(` (?:in |on )?(?:prime ?time|(?:at |late )?night(?: games?|s)?|evenings?(?: games?)?|late games?)${W}`), () => set('time', [18, 24])); eat(new RegExp(` (?:in |on )?(?:the )?(?:afternoons?(?: games?)?|early games?|day ?(?:time )?games?|matinees?)${W}`), () => set('time', [0, 18]));
  eat(new RegExp(` (?:when )?(?:they(?:’|')?re |they are |coming |fresh )?(?:off|after|following)(?: of)? (?:an? |their |his )?(?:last |previous )?(loss|losing|lost|defeat|win|winning|won|victory)(?: (?:their |the |his )?(?:last|previous) (?:game|one|time out))?${W}`), m => set('after', /^(lo|def)/.test(m[1]) ? 'l' : 'w'));
  eat(new RegExp(` (?:when |if |who )?(?:they |he |the team )?(?:just )?(lost|won) (?:their |the |his )?(?:last|previous)(?: (?:game|one|time out))?${W}`), m => set('after', m[1] === 'lost' ? 'l' : 'w'));

  // sports, longest names first
  const all = LAB_SPORTS.map(([k, w]) => [k, w]); for (const [k, n] of names) if (n) all.push([k, String(n).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')]);
  const words = all.flatMap(([k, w]) => w.split('|').map(x => [k, x])).sort((a, b) => b[1].length - a[1].length);
  for (const [k, w] of words) while (eat(new RegExp(` (?:in |on |for )?(?:the )?${w}(?: games?| teams?)?${W}`), () => set('sport', k)));

  // teams. "against", "fade" or "vs" in front makes it the other side; "Lakers at Celtics" is the Lakers, away
  let lost = '', fade = false;
  const found = [], idx = labTeamIndex(teams), pidx = labPlayerIndex(who);
  // the sports whose own words are in the text ("rebounds"), which settles who a shared name is
  const talk = new Set(LAB_STATS.filter(x => !LAB_LOOSE.test(x[1]) && new RegExp(` (?:${x[3]})${W}`).test(s)).map(x => x[0]));
  if (idx.size || pidx.size){
    const tk = s.trim().split(/ +/), out = [];
    for (let i = 0; i < tk.length; i++){
      let hit = null; for (let n = Math.min(5, tk.length - i); n && !hit; n--){ const said = tk.slice(i, i + n); if (said.some(x => x === '|' || x === ',')) continue; const w = labPlain(said.join(' ')), own = labPlain(said.join(' ').replace(/['’]s$/, '')), T = idx.get(w) || idx.get(own), pl = pidx.get(labName1(w)) || pidx.get(labName1(own)) || (n > 1 ? null : pidx.get(own.replace(/s$/, '')));
        const full = pl?.some(x => !x.lv), L = T && !(pl && (full || talk.size) && !T.some(x => x.full)) ? T : pl || T; if (L) hit = { n, L, said:said.join(' '), man:L === pl }; }
      if (!hit){ out.push(tk[i]); continue; }
      while (/^(the|a|an)$/.test(out.at(-1))) out.pop();
      let how = ''; const last = out.at(-1) || '', next = tk.slice(i + hit.n, i + hit.n + 3).join(' ');
      if (last === 'without' && hit.man){ how = 'absent'; out.pop(); }
      else if (hit.man && /^(?:(?:is|was|are|has been) )?(?:out|sits?|sitting|injured|missing|inactive|sidelined|rests|resting)\b/.test(next)){ how = 'absent'; const m = next.match(/^(?:(?:is|was|are|has been) )?\S+/)[0]; tk.splice(i + hit.n, m.split(' ').length); }
      else if (hit.man && !/^(against|vs?|versus|fad(?:e|es|ing)|@)$/.test(last)) how = 'man';
      else if (/^(against|vs?|versus|fad(?:e|es|ing)|opposite|facing|opposing|@)$/.test(last) && !/^(mov|shift|went|go|came|come)/.test(out.at(-2) || '')){ how = hit.man ? 'fade' : 'opp'; out.pop(); while (/^(bet|bets|betting|play|plays|playing|go|going)$/.test(out.at(-1))) out.pop(); }
      else if (last === 'at' && found.length){ how = 'at'; out.pop(); }
      found.push({ ...hit, how }); out.push('|'); i += hit.n - 1;
    }
    s = ' ' + out.join(' ') + ' ';
  }
  if (found.length){
    let only = rule.sport && rule.sport !== 'all' ? rule.sport : null, ks = [...new Set(found.flatMap(f => f.L.map(x => x.k)))]; const fit = ks.filter(q => talk.has(labGroup(q))); if (fit.length && fit.length < ks.length) ks = fit;
    ks.sort((a, b) => labRank(a)[0] - labRank(b)[0] || (a < b ? -1 : 1));
    const k = only || ks.find(q => found.every(f => f.L.some(x => x.k === q))) || ks.find(q => found[0].L.some(x => x.k === q));
    for (const f of found){
      if (f.man){
        let L = f.L.filter(x => x.k === k); const best = Math.min(...L.map(x => x.lv)); L = L.filter(x => x.lv === best);
        if (L.length !== 1){ unknown.push(f.said); notes.push(L.length ? `“${f.said}” could be ${L.slice(0, 3).map(x => x.names[0]).join(', ')}${L.length > 3 ? ` or ${L.length - 3} more` : ''}. Write the full name.` : `No ${labSport(k, names)} player called “${f.said}” has a finished game on record.`); lost = f.said; continue; }
        if (!rule.sport) set('sport', k);
        if (f.how === 'absent') set('absent', { name:L[0].names[0], key:L[0].key });
        else { if (f.how === 'fade') fade = true; rule.players = [...new Set([...(rule.players || []), ...L[0].names])].slice(0, 12); if (!parts.some(p => p.k === 'players')) parts.push({ k:'players' }); }
        continue; }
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

  // a player's numbers, team totals, and parts of a game
  let stat = '', per = '', tt = false, tie = false, no = false; const grp = rule.sport && rule.sport !== 'all' ? labGroup(rule.sport) : '', loose = rule.players || new RegExp(` (?:players?|props?|scorers?)${W}| (?:points|goals) (?:overs?|unders?|props?)${W}`).test(s);
  eat(new RegExp(` (?:in |for |during |after |at )?(?:the )?(?:(first|1st|second|2nd) half|(1h|2h)|half ?time|the half)${W}`), m => { per = /^(second|2nd)$/.test(m[1]) || m[2] === '2h' ? 'h2' : 'h1'; });
  if (!per) eat(new RegExp(` (?:in |for |during |after )?(?:the )?(?:(first|1st|second|2nd|third|3rd|fourth|4th) quarter|q([1-4])|([1-4])q)${W}`), m => { per = 'q' + (m[2] || m[3] || { f:1, '1':1, s:2, '2':2, t:3, '3':3, '4':4 }[m[1][0] === 'f' && m[1][1] === 'o' ? '4' : m[1][0]]); });
  if (!per) eat(new RegExp(` (?:in |for |during |after )?(?:the )?(first|1st|second|2nd|third|3rd) period${W}`), m => { per = 'p' + { f:1, '1':1, s:2, '2':2, t:3, '3':3 }[m[1][0]]; });
  if (!per) eat(new RegExp(` (?:in |for |through |after )?(?:the )?(?:first|1st) (?:(1|3|5|7|three|five|seven) innings?|inning)${W}| f5${W}`), m => { per = `1st_${{ three:3, five:5, seven:7 }[m[1]] || m[1] || (/f5/.test(m[0]) ? 5 : 1)}_innings`; });
  eat(new RegExp(` (?:the )?(?:(?:first|1st) (?:team )?to score|score[sd]? first|scoring first)${W}`), () => { if (!rule.players) stat = 'first_team_to_score'; else return false; }); if (!stat) eat(new RegExp(` (?:the )?(?:last (?:team )?to score|score[sd]? last)${W}`), () => { stat = 'last_team_to_score'; });
  if (!stat) eat(new RegExp(` (no |not )?(?:(?:to )?go(?:es|ing)? (?:in)?to |in(?:to)? )?(?:overtime|ot)( no)?${W}`), m => { stat = 'overtime'; no = !!(m[1] || m[2]); });
  if (!stat) eat(new RegExp(` (?:(?:the )?totals? (?:is |to be )?(odd|even)|(odd|even) (?:totals?|scores?|points))${W}`), m => { stat = 'odd_even'; no = (m[1] || m[2]) === 'even'; });
  if (!stat) eat(new RegExp(` (?:the )?(?:team|their|its) totals?${W}`), () => { tt = true; });
  if (!stat && !tt) for (const [g, k, , re] of LAB_STATS.filter(x => (grp ? x[0] === grp : true) && (loose || !LAB_LOOSE.test(x[1])))){ // what the player is under counts too: "over his receiving yards"
      if (eat(new RegExp(` (?:to (?:have|record|get|make) )?(?:(?:his|her|their|the|a|an) )?(?:player )?(?:${re})(?: props?| lines?)?${W}`), () => {})){ stat = k; if (!rule.sport) set('sport', { fb:'americanfootball_nfl', bb:'basketball_nba', ice:'icehockey_nhl', mlb:'baseball_mlb' }[g]); break; } }
  if (per || !stat) eat(new RegExp(` (?:the )?(?:draws?|ties?|tied|level)${W}`), () => { if (!per) return false; tie = true; });
  // the number: "over 99.5" and "100+" are the line to bet at, "when his line is under 60" is a condition
  const prop = stat || tt || per, near = '(?:(?:when|if|where|with) )?(?:(?:his|her|their|the|a) )?(?:line|number|prop)(?: (?:is|was|set|of|at))*'; let at = null, way = '';
  if (prop && labKind(stat || 'totals') !== 'side'){
    eat(new RegExp(` ${near} (at least|over|above|more than|under|below|less than|at most) ${N}(?: ${LAB_YD}| points?)?${W}`), m => { const lo = /^(at least|over|above|more)/.test(m[1]); set('line', lo ? [Number(m[2]), null] : [null, Number(m[2])]); });
    const unit = `(?: ?(?:${LAB_YD}|points?|pts))?`, WN = { one:1, two:2, three:3, four:4, five:5 }, whole = v => Number.isInteger(v) ? v - .5 : v;
    eat(new RegExp(` (?:for |to have |with )?(overs?|unders?|o|u|more than|less than|fewer than) ?${N}${unit}${W}`), m => { way = /^(o|m)/.test(m[1]) ? 'over' : 'under'; at = Number(m[2]); })
      || eat(new RegExp(` (?:for |to have |with )?(?:at least )(${N}|one|two|three|four|five)${unit}${W}`), m => { way = 'over'; at = whole(WN[m[1]] || Number(m[1])); })
      || eat(new RegExp(` (?:for |to have |with )?(?:${N}|(one|two|three|four|five)) ?(?:\\+|or more|plus)${unit}(?: or more)?${W}`), m => { way = 'over'; at = whole(WN[m[2]] || Number(m[1])); })
      || (stat === 'player_anytime_td' && eat(new RegExp(` (?:score )?(two|three|2|3)${W}`), m => { way = 'over'; at = whole(WN[m[1]] || Number(m[1])); }));
  }
  if (stat === 'player_anytime_td') eat(new RegExp(` ${LAB_TDW}${W}`), () => {});
  if (stat && labKind(stat) === 'yn'){ eat(new RegExp(` yes${W}`), () => {}); eat(new RegExp(` (?:not|no|won’t|won't|doesn’t|doesn't|don't|don’t|never)${W}`), () => { no = true; }); }

  // players' share
  eat(new RegExp(` (?:fad(?:e|es|ing) |against |opposite )(?:to )?(?:the |what )?(?:public|crowd|most players|majority)${W}`), () => set('crowd', 'fade'));
  eat(new RegExp(` (?:follow(?:s|ing)? |with |same as )(?:the )?(?:public|crowd|most players|majority)${W}`), () => set('crowd', 'with'));

  // the line moving. "dropped" and "rose" are about a total; for a side it has to be towards or against it
  let mv = null; const sidey = () => stat || per || rule.role || rule.venue || rule.team || rule.opp || /spreads|h2h/.test(rule.market || '');
  const by = `(?: (?:by )?(?:at least |over |more than )?${N}(?: or more|\\+)?(?: points?| pts?| goals?| runs?)?)?`, whom = '(?:them|the team|the side|the pick|the bet|us|me|my side|my pick|my team|the underdog|the dog|the favou?rite|it)';
  const lead = '(?:(?:the )?(total|over[- ]?under|o\\/u|line|spread|number|price|odds) )?(?:has |have |had |is |was |were )?(?:been )?';
  eat(new RegExp(` ${lead}(?:mov(?:es?|ed|ing)|shift(?:s|ed)?|go(?:es|ing)?|went|came?|comes)${by} (toward|towards|for|with|in favou?r of|against|away from)(?: ${whom}|(?=[ ,|]))${by}${W}`), m => { mv = { dir:/^(against|away)/.test(m[3]) ? 'against' : 'for', by:m[2] || m[4], said:m[0].trim() }; });
  if (!mv) eat(new RegExp(` ${lead}(?:(drop(?:s|ped)?|fell|falls?|fallen|(?:went|goes|go|gone|mov(?:es|ed|e)|com(?:es|e)|came) down|down|decreas(?:es|ed))|(rose|rises?|risen|jump(?:s|ed)|climb(?:s|ed)|(?:went|goes|go|gone|mov(?:es|ed|e)|com(?:es|e)|came) up|up|increas(?:es|ed)))${by}${W}`), m => { mv = { dir:m[2] ? 'down' : 'up', by:m[4], total:/total|over|o\/u/.test(m[1] || ''), said:m[0].trim() }; });
  if (!mv) eat(new RegExp(` (?:(?:a|the) )?(total|line)(?: (?:has|is|was))? (drop|fall|rise|jump|increase)(?: of)?${by}${W}`), m => { mv = { dir:/drop|fall/.test(m[2]) ? 'down' : 'up', by:m[3], total:m[1]==='total', said:m[0].trim() }; });

  // market and side. "over 7" can be a comparison, so the words over and under wait until the numbers have been read
  eat(new RegExp(` (?:the )?(?:money ?lines?|ml|outright|straight up|to win|winners?|win bets?)${W}`), () => set('market', 'h2h'));
  eat(new RegExp(` (?:against the spread|ats|to cover|cover(?:s|ing)?|handicaps?|puck ?lines?|run ?lines?)${W}`), () => set('market', 'spreads'));
  const sides = () => { for (const [re, k, v] of [['(?:the )?(?:favou?rites?|favou?red|favs?|faves?|chalk)', 'role', 'fav'], ['(?:the )?(?:under-?dogs?|dogs?)', 'role', 'dog'],
    ['(?:the )?(?:at home|home[- ](?:teams?|sides?)|hosts?|home)', 'venue', 'home'], ['(?:on )?(?:the )?(?:road[- ](?:teams?|sides?)|away[- ](?:teams?|sides?)|visitors?|visiting|road|away)', 'venue', 'away']])
    while (eat(new RegExp(` ${re}${W}`), () => set(k, v))); };
  sides();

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
  const line = (lo, hi, sg, m) => { if (/total/.test(m[0]) && rule.market !== 'totals' && sidey() && !/ (?:overs?|unders?) /.test(s)) return lo != null && hi != null && lo > hi ? set('gt', [hi, lo]) : set('gt', [lo, hi]); if (ln) return false; if (/total|over[- ]?under/.test(m[0]) && !('market' in rule)) set('market', 'totals'); else if (/spread/.test(m[0]) && !('market' in rule)) set('market', 'spreads'); if (lo != null && hi != null && lo > hi) [lo, hi] = [hi, lo]; ln = [lo, hi]; sign = sg || ''; };
  eat(new RegExp(` ${T}(?:between |from )?([+-]?)${N} ?(?:and|to|-) ?([+-]?)${N}${P}${W}`), m => line(Number(m[2]), Number(m[4]), m[1] || m[3], m))
    || eat(new RegExp(` ${T}within ()${N}${P}${W}`), m => line(null, Number(m[2]), '', m))
    || eat(new RegExp(` ${T}${cmp} ([+-]?)${N}${P}${W}`), m => { // "overs 220" and "over 220" name a side, "total over 220" and "over 7 points" a size
        if (/^(over|under)$/.test(m[1]) && !/spread|line|total|number|by |of |getting|giving|laying|point|pts|goal|run/.test(m[0]) && !m[2]){ s = s.replace(' | ', ` ${m[1]} | `); return false; }
        const v = Number(m[3]), up = !low(m[1]), strict = /over|above|than|under|below/.test(m[1]) && !/^no /.test(m[1]); return line(up ? v + (strict ? .5 : 0) : null, up ? null : v - (strict ? .5 : 0), m[2], m); })
    || eat(new RegExp(` ${T}([+-]?)${N}${P}( or (?:more|better|longer|higher|bigger|over|above|less|fewer|shorter|lower|smaller|under|below)|\\+)${P}${W}`), m => line(lowT(m[3]) ? null : Number(m[2]), lowT(m[3]) ? Number(m[2]) : null, m[1], m))
    || eat(new RegExp(` ${T}([+-])${N}${P}${W}`), m => line(Number(m[2]), Number(m[2]), m[1], m));
  if (sign && !(stat && labKind(stat) !== 'side') && !rule.role && rule.market !== 'totals') set('role', sign === '+' ? 'dog' : 'fav');
  else if (sign && rule.role && (sign === '+') !== (rule.role === 'dog')) unknown.push(`the ${sign} sign (that would be the ${sign === '+' ? 'underdog' : 'favourite'})`);

  while (eat(new RegExp(` (?:the )?overs?${W}`), () => set('pick', 'over')));
  while (eat(new RegExp(` (?:the )?unders?${W}`), () => set('pick', 'under')));
  eat(new RegExp(` (?:the )?(?:spreads?)${W}`), () => 'market' in rule ? undefined : set('market', 'spreads'));
  eat(new RegExp(` (?:the )?(?:totals?|over\\/under|o\\/u)${W}`), () => 'market' in rule ? undefined : set('market', 'totals'));
  // any market but the full game's three
  if (prop || rule.players){
    const u = () => { stat = ''; };
    if (stat && per){ if (/^player_anytime_td$/.test(stat)) stat += '_' + per; else { notes.push(`${labStatName(stat, rule.sport)} is only priced for the full game, so “${LAB_PER[per].toLowerCase()}” was left out.`); per = ''; } }
    else if (!stat && !rule.players && prop) stat = (tt ? 'team_totals' : rule.pick || way || rule.market === 'totals' ? 'totals' : tie ? 'h2h_3_way' : rule.market === 'h2h' ? 'h2h' : 'spreads') + (per ? '_' + per : '');
    if (!stat){ const L = { fb:'receiving yards, rushing yards, passing yards or touchdowns', bb:'points, rebounds, assists or threes', ice:'goals, assists, points or shots on goal', mlb:'hits, home runs or strikeouts' }[labGroup(rule.sport)]; wait = `Say what to bet on${L ? `, such as ${L}` : ''}.`; }
    if (way) set('pick', way); if (/^player_anytime_td/.test(stat) && at != null){ if (at >= 1){ stat = 'player_tds_over'; } else at = null; }
    const kind = stat && labKind(stat); if (fade) rule.pick = rule.pick === 'over' || !rule.pick ? 'under' : rule.pick;
    if (kind === 'yn'){ if (rule.pick === 'under') no = true; rule.pick = no || fade ? 'no' : 'yes'; } else if (kind === 'ou') rule.pick ||= 'over'; else if (tie){ rule.pick = 'draw'; } else if (kind) delete rule.pick;
    if (stat && kind !== 'side' && !parts.some(p => p.k === 'pick')) parts.push({ k:'pick' });
    rule.market = 'prop'; if (stat) rule.stat = stat; const i = parts.findIndex(p => p.k === 'market'); if (i >= 0) parts.splice(i, 1); parts.push({ k:'stat' });
    if (kind === 'side' && rule.venue == null && !rule.role && !rule.team && !rule.opp && !tie && sign) set('role', sign === '+' ? 'dog' : 'fav');
    if (at != null && kind === 'ou') set('at', at); else if (at != null) unknown.push(`${way} ${at}`);
    if (rule.absent && !stat && !rule.players) u();
  }
  if (rule.pick && !rule.market) rule.market = 'totals';
  if (mv?.total && !rule.market && !rule.role && !rule.venue) rule.market = 'totals';
  if ((rule.role || rule.venue || rule.team || rule.opp) && !rule.market) rule.market = 'spreads';

  // conditions that only fit one kind of market
  const drop = k => { delete rule[k]; const i = parts.findIndex(p => p.k === k); if (i >= 0) parts.splice(i, 1); };
  if (rule.market === 'prop'){ for (const [k, t] of [['crowd', 'Players’ share is'], ['rest', 'Days off are']]) if (rule[k]){ notes.push(`${t} only counted for full-game bets, so that part was left out.`); drop(k); } if (rule.hours) notes.push('Only the last price before the start is kept for this market, so the bet goes in then.'); drop('hours'); }
  else if (rule.market === 'totals'){ if (rule.after){ notes.push('“After a win or loss” needs a team to bet on, not a total.'); drop('after'); }
    if (rule.role || rule.venue){ notes.push('A total has no favourite, underdog or home side, so that part was left out.'); drop('role'); drop('venue'); }
    if (rule.crowd){ notes.push('Players’ share is only kept for spreads.'); drop('crowd'); } if (rule.rest){ notes.push('Days off need a team to bet on, not a total.'); drop('rest'); }
    if (!rule.pick) notes.push('Say over or under, or pick one below.'); }
  else if (rule.pick){ notes.push('Over and under only go with totals.'); drop('pick'); }
  if (rule.crowd && rule.market !== 'spreads'){ if (rule.market) notes.push('Players’ share is only kept for spreads.'); if (rule.market) drop('crowd'); else rule.market = 'spreads'; }
  if (rule.crowd && rule.hours){ notes.push('Players’ share is counted in the last hour, so this bet goes in at the last price before the start.'); drop('hours'); }
  if (ln && rule.market === 'prop'){ if (rule.at == null && !rule.line && labKind(rule.stat || '') !== 'yn') set('line', ln); }
  else if (ln){ if (rule.market === 'h2h') notes.push('A winner bet has no spread. Use a price instead, such as +150 or longer.'); else set('line', ln); }
  if (mv && rule.market === 'prop'){ unknown.push(mv.said); notes.push('How the line moved is only on record for full-game bets.'); }
  else if (mv){ const tot = rule.market === 'totals', ud = /up|down/.test(mv.dir);
    if (tot === ud) set('move', { dir:mv.dir, by:Number(mv.by) || (rule.market === 'h2h' ? 1 : .5) });
    else { unknown.push(mv.said); notes.push(tot ? 'For a total, say whether it went up or down.' : 'For a side, say whether the line moved towards or against it.'); } }

  for (const seg of s.split(/[|,]/)){ let run = []; for (const w of seg.trim().split(' ').concat('')){ if (w && !LAB_SKIP.has(w)) run.push(w); else if (run.length){ unknown.push(run.join(' ')); run = []; } } }
  for (const p of parts) p.t = labSay(p.k, rule, names);
  for (let i = parts.length; i--;) if (!parts[i].t) parts.splice(i, 1);
  if (spelt.length && parts.length) notes.unshift(`Read ${labList(spelt.map(([a, b]) => `“${a}” as “${b}”`))}.`);
  if (lost && !rule.players && !rule.team && !rule.opp) wait = notes.find(x => x.includes(`“${lost}”`)) || '';
  if (!wait && unknown.length && !Object.keys(rule).length) wait = 'Nothing here could be read as a bet yet. Name a team, a player or a sport, and what to bet on.';
  return { rule, parts, unknown:[...new Set(unknown)], notes, wait };
}

// ----- a rule in words -----
const labSport = (k, names = []) => k === 'all' ? 'All sports' : names.find(n => n[0] === k)?.[1] || String(k || '').replace(/^[a-z]+_/, '').toUpperCase();
const LAB_MK = { spreads:'Spread', h2h:'Winner', totals:'Total', prop:'Props' };
const LAB_DAYS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
const labList = L => L.length < 3 ? L.join(' and ') : `${L.slice(0, -1).join(', ')} and ${L.at(-1)}`;
const labMen = r => [...new Map((r.players || []).map(n => [labKey(n), n])).values()];
const labDays = r => r.days.join() === '0,6' ? 'weekends' : r.days.join() === '1,2,3,4,5' ? 'weekdays' : labList(r.days.map(d => LAB_DAYS[d]));
const labHr = h => h === 0 || h === 24 ? 'midnight' : h === 12 ? 'noon' : `${h % 12} ${h < 12 ? 'am' : 'pm'}`;
const labTime = r => { const [a, b] = r.time; return !a ? `before ${labHr(b)} ET` : b == null || b === 24 ? `${labHr(a)} ET or later` : `${labHr(a)} to ${labHr(b)} ET`; };
const labGt = r => { const [a, b] = r.gt; return a != null && b != null ? `${labNum(a)} to ${labNum(b)}` : a != null ? `${labNum(a)} or more` : `${labNum(b)} or less`; };
const labPick = r => ({ over:'Over', under:'Under', yes: r.stat?.startsWith('odd_even') ? 'Odd' : 'Yes', no: r.stat?.startsWith('odd_even') ? 'Even' : 'No', draw:'Draw' })[r.pick];
const labSigned = r => (r.market === 'spreads' || r.market === 'prop' && /^spreads/.test(r.stat)) && r.role ? (r.role === 'dog' ? '+' : '−') : '';
function labLine(r){ const [a, b] = r.line || [], g = labSigned(r), f = v => g + labNum(v); return a != null && b != null ? (a === b ? `exactly ${f(a)}` : `${f(a)} to ${f(b)}`) : a != null ? `${f(a)} or more` : `${f(b)} or less`; }
function labPrice(r){ const [a, b] = r.price || []; return a != null && b != null ? `${fmtOdds(a)} to ${fmtOdds(b)}` : a != null ? `${fmtOdds(a)} or longer` : `${fmtOdds(b)} or shorter`; }
function labMove(r){ const v = labNum(r.move.by), u = r.market === 'h2h' ? `${v}%` : `${v} point${v === '1' ? '' : 's'}`;
  return { up:`up ${u} or more`, down:`down ${u} or more`, for:`${u} or more towards them`, against:`${u} or more against them` }[r.move.dir]; }
function labRest(r){ const [a, b] = r.rest, d = n => `${n} day${n === 1 ? '' : 's'}`; return b === 0 ? 'none (back to back)' : a != null && b != null ? (a === b ? d(a) : `${a} to ${d(b)}`) : a != null ? `${d(a)} or more` : `${d(b)} or fewer`; }
const labHours = h => h === 0 ? 'last price before the start' : h % 24 === 0 && h ? `${h/24} day${h === 24 ? '' : 's'} before the start` : `${labNum(h)} hour${h === 1 ? '' : 's'} before the start`;
const labStake = s => s.kind === 'pct' ? `${labNum(s.amount)}% of bankroll` : `$${Number(s.amount).toLocaleString('en-US')} flat`;
const labDay = d => new Date(d + 'T12:00:00').toLocaleDateString(undefined, { month:'short', day:'numeric', year:'numeric' });
function labSay(k, r, names){
  return ({ sport:()=>labSport(r.sport, names), team:()=>r.team, opp:()=>'Against ' + r.opp, market:()=>({ spreads:'Spread', h2h:'To win', totals:'Total' })[r.market], pick:()=>labPick(r), stat:()=>labStatName(r.stat || '', r.sport), players:()=>labList(labMen(r)), at:()=>`At ${labNum(r.at)}`, days:()=>'On ' + labDays(r), time:()=>'Starts ' + labTime(r), gt:()=>'Game total ' + labGt(r), after:()=>r.after === 'w' ? 'After a win' : 'After a loss', absent:()=>'Without ' + r.absent.name, role:()=>r.role === 'fav' ? 'Favourite' : 'Underdog', venue:()=>r.venue === 'home' ? 'At home' : 'Away',
    line:()=>(r.market === 'totals' ? 'Total ' : r.market === 'prop' && !/^spreads/.test(r.stat) ? 'Line ' : 'Spread ') + labLine(r), price:()=>'Price ' + labPrice(r), move:()=>(r.market === 'totals' ? 'Total ' : r.market === 'h2h' ? 'Chance moved ' : 'Line moved ') + labMove(r), rest:()=>'Days off: ' + labRest(r),
    crowd:()=>r.crowd === 'fade' ? 'Against most players' : 'With most players', stake:()=>labStake(r.stake), hours:()=>labHours(r.hours).replace(/^./, c => c.toUpperCase()), from:()=>'From ' + labDay(r.from), to:()=>'Until ' + labDay(r.to) })[k]?.() ?? k;
}
// a short name for the rule: "Home underdogs +3 or more"
function labName(r){
  let t;
  const duo = r.team && r.opp ? `${r.team} v ${r.opp}` : r.team || r.opp;
  if (r.market === 'prop'){ const men = labMen(r), kind = labKind(r.stat), n = labStatName(r.stat, r.sport), low = labIsPl(r.stat) && !/RBI/.test(n) ? n.charAt(0).toLowerCase() + n.slice(1) : n.charAt(0).toLowerCase() + n.slice(1);
    const w = men.length ? (men.length > 2 ? `${men[0]} and ${men.length - 1} more` : men.join(' and ')) : r.team ? r.team : r.opp ? 'Against ' + r.opp : '';
    t = `${w ? w + ' ' : ''}${kind === 'ou' ? `${r.pick}${r.at != null ? ' ' + labNum(r.at) : ''} ${low}` : kind === 'yn' ? (r.stat.startsWith('odd_even') ? `total ${r.pick === 'yes' ? 'odd' : 'even'}` : `${r.pick === 'no' ? 'no ' : ''}${low}`) : low + (r.pick === 'draw' ? ', draw' : '')}`;
    if (men.length && r.opp) t += ` v ${r.opp}`; if (r.role) t += r.role === 'fav' ? ', favourites' : ', underdogs'; if (r.venue) t += r.venue === 'home' ? ', at home' : ', away'; }
  else if (r.market === 'totals') t = (duo ? duo + ' ' : '') + (r.pick === 'over' ? 'Overs' : 'Unders')[duo ? 'toLowerCase' : 'toString']();
  else if (duo) t = (r.team ? duo : 'Against ' + duo) + (r.role ? (r.role === 'fav' ? ' as favourites' : ' as underdogs') : '') + (r.venue ? (r.venue === 'home' ? ' at home' : ' away') : '') + (r.crowd ? (r.crowd === 'fade' ? ', against the public' : ', with the public') : '') + (r.market === 'h2h' ? ' to win' : r.line || r.role ? '' : ' spread');
  else { const v = r.venue === 'home' ? 'Home' : r.venue === 'away' ? 'Away' : '', w = r.role === 'fav' ? 'favourites' : r.role === 'dog' ? 'underdogs' : v ? 'teams' : ''; t = [v, w].filter(Boolean).join(' ');
    if (r.crowd) t = (r.crowd === 'fade' ? 'Fade the public' : 'With the public') + (t ? `, ${t}` : ''); if (r.market === 'h2h') t += ' to win'; }
  if (r.line) t += r.market === 'prop' ? `, line ${labLine(r)}` : r.market === 'totals' ? `, total ${labLine(r)}` : ` ${labSigned(r) ? '' : 'spread '}${labLine(r)}`;
  if (r.price) t += `, ${labPrice(r)}`;
  if (r.move) t += r.market === 'totals' ? `, total ${r.move.dir}` : `, line moved ${r.move.dir === 'for' ? 'towards' : 'against'}`;
  if (r.after) t += r.after === 'w' ? ', after a win' : ', after a loss'; if (r.absent) t += `, without ${r.absent.name}`; if (r.days) t += `, ${labDays(r)}`; if (r.time) t += `, ${labTime(r)}`; if (r.gt) t += `, total ${labGt(r)}`;
  if (r.rest) t += r.rest[1] === 0 ? ', back to back' : ', rested ' + labRest(r);
  t = t.charAt(0).toUpperCase() + t.slice(1); return t.length > 60 ? t.slice(0, 59).trimEnd() + '…' : t;
}

// Makes a rule whole after a change: every field fits the market and the sport. info: what the lab knows about the sport's games
function labFix(r, info){
  r = { ...r }; const has = m => m === 'prop' ? !!r.stat : !info || info[m] > 0;
  if (!r.market || !has(r.market)) r.market = ['spreads', 'h2h', 'totals'].find(has) || 'spreads';
  if (r.market === 'prop'){ const g = labGroup(r.sport), kind = labKind(r.stat); for (const k of ['crowd', 'rest', 'move']) delete r[k]; r.hours = 0;
    if (!g) r.sport = { fb:'americanfootball_nfl', bb:'basketball_nba', ice:'icehockey_nhl', mlb:'baseball_mlb' }[LAB_STATS.find(x => x[1] === labStatCut(r.stat)[0])?.[0]] || 'basketball_nba';
    if (!labIsPl(r.stat)) delete r.players; if (kind === 'side'){ if (r.pick !== 'draw' || !/^h2h_3_way/.test(r.stat)) delete r.pick; if (!r.pick && !r.role && !r.venue && !r.team && !r.opp) r.role = 'fav'; }
    else if (kind === 'ou'){ if (!/^(over|under)$/.test(r.pick)) r.pick = r.pick === 'no' ? 'under' : 'over'; } else { if (!/^(yes|no)$/.test(r.pick)) r.pick = r.pick === 'under' ? 'no' : 'yes'; }
    if (kind === 'yn' || kind === 'side' && !/^spreads/.test(r.stat)){ delete r.at; delete r.line; } if (r.at != null) delete r.line; if (!/^(over|under|yes|no|draw)$/.test(r.pick || '')) delete r.pick;
    if (!labIsPl(r.stat) && labStatCut(r.stat)[0] !== 'team_totals' && kind !== 'side' || r.pick === 'draw'){ delete r.role; delete r.venue; delete r.after; } }
  else { delete r.stat; delete r.players; delete r.at; if (!/^(over|under)$/.test(r.pick || '')) delete r.pick; }
  if (r.market === 'prop'); else if (r.market === 'totals'){ delete r.after; delete r.gt; delete r.role; delete r.venue; delete r.crowd; delete r.rest; r.pick ||= 'over'; if (r.move && /for|against/.test(r.move.dir)) delete r.move; }
  else { delete r.pick; if (LAB_NOHOME.test(r.sport)) delete r.venue; if (r.market !== 'spreads') delete r.crowd; if (!r.role && !r.venue && !r.crowd && !r.team && !r.opp) r.role = 'dog'; if (r.move && /up|down/.test(r.move.dir)) delete r.move; }
  if (r.market === 'h2h') delete r.line;
  if (!LAB_REST.includes(r.sport)) delete r.rest;
  if (r.crowd) r.hours = 0;
  r.hours ??= 3; r.stake ||= { kind:'flat', amount:2 };
  for (const k of ['line', 'price', 'rest', 'gt', 'time']) if (r[k] && r[k][0] == null && r[k][1] == null) delete r[k];
  for (const k of ['days', 'players']) if (r[k] && !r[k].length) delete r[k];
  for (const k of Object.keys(r)) if (r[k] == null || r[k] === '') delete r[k];
  return r;
}
