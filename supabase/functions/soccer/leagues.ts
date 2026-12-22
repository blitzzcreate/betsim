// Every competition on the Soccer tab, biggest first. es: ESPN's league, k: Kalshi's series prefix, pm: Polymarket's series,
// oa: the odds feed's sport. intl: national teams (one "International" filter in the app). big: worth paid sportsbook extras.
export type League = { id: string; name: string; es: string; k?: string; pm?: string; oa?: string; intl?: boolean; big?: boolean; s: string[] };
const BASE = ["GAME", "SPREAD", "TOTAL", "BTTS"], HALF = ["TEAMTOTAL", "1H", "1HSPREAD", "1HTOTAL", "1HBTTS"], CUP = [...BASE, ...HALF, "SCORE", "FTTS", "ADVANCE"];
const FULL = [...BASE, ...HALF, "1HSCORE", "2H", "2HSPREAD", "2HTOTAL", "2HBTTS", "SCORE", "FTTS", "GOAL", "FIRSTGOAL", "CORNERS", "TCORNERS"];
const L = (id: string, name: string, es: string, k: string, pm: string, oa: string, s: string[], x: Partial<League> = {}): League => ({ id, name, es, k, pm, oa: oa && "soccer_" + oa, s, ...x });
const big = { big: true }, intl = { intl: true };
export const LEAGUES: League[] = [
  L("epl", "Premier League", "eng.1", "KXEPL", "10188", "epl", [...FULL, "AST", "SOA"], big),
  L("ucl", "Champions League", "uefa.champions", "KXUCL", "10204", "uefa_champs_league", [...FULL, "ADVANCE", "AST", "SOA", "SOT"], big),
  L("laliga", "La Liga", "esp.1", "KXLALIGA", "10193", "spain_la_liga", FULL, big),
  L("seriea", "Serie A", "ita.1", "KXSERIEA", "10203", "italy_serie_a", FULL, big),
  L("bundesliga", "Bundesliga", "ger.1", "KXBUNDESLIGA", "10194", "germany_bundesliga", FULL, big),
  L("ligue1", "Ligue 1", "fra.1", "KXLIGUE1", "10195", "france_ligue_one", FULL, big),
  L("mls", "MLS", "usa.1", "KXMLS", "10189", "usa_mls", [...FULL, "ADVANCE"], big),
  L("uel", "Europa League", "uefa.europa", "KXUEL", "10209", "uefa_europa_league", CUP, big),
  L("uecl", "Conference League", "uefa.europa.conf", "KXUECL", "10437", "uefa_europa_conference_league", CUP),
  L("ligamx", "Liga MX", "mex.1", "KXLIGAMX", "10290", "mexico_ligamx", [...FULL, "ADVANCE"], big),
  L("facup", "FA Cup", "eng.fa", "KXFACUP", "10314", "fa_cup", [...CUP, "1HSCORE", "2H", "2HSPREAD", "2HTOTAL", "2HBTTS"]),
  L("eflcup", "EFL Cup", "eng.league_cup", "KXEFLCUP", "10329", "england_efl_cup", CUP),
  L("copadelrey", "Copa del Rey", "esp.copa_del_rey", "KXCOPADELREY", "10316", "spain_copa_del_rey", CUP),
  L("coppaitalia", "Coppa Italia", "ita.coppa_italia", "KXCOPPAITALIA", "10287", "italy_coppa_italia", CUP),
  L("dfbpokal", "DFB-Pokal", "ger.dfb_pokal", "KXDFBPOKAL", "10317", "germany_dfb_pokal", CUP),
  L("champ", "EFL Championship", "eng.2", "KXEFLCHAMPIONSHIP", "10355", "efl_champ", [...BASE, ...HALF]),
  L("portugal", "Liga Portugal", "por.1", "KXLIGAPORTUGAL", "10330", "portugal_primeira_liga", [...BASE, ...HALF]),
  L("eredivisie", "Eredivisie", "ned.1", "KXEREDIVISIE", "10286", "netherlands_eredivisie", [...BASE, ...HALF]),
  L("scotland", "Scottish Premiership", "sco.1", "KXSCOTTISHPREM", "10674", "spl", [...BASE, ...HALF]),
  L("saudi", "Saudi Pro League", "ksa.1", "KXSAUDIPL", "10361", "saudi_arabia_pro_league", [...BASE, ...HALF]),
  L("brazil", "Brasileirão", "bra.1", "KXBRASILEIRO", "10359", "brazil_campeonato", CUP.filter((x) => x !== "ADVANCE")),
  L("libertadores", "Copa Libertadores", "conmebol.libertadores", "KXCONMEBOLLIB", "10289", "conmebol_copa_libertadores", [...BASE, ...HALF, "ADVANCE"]),
  L("nwsl", "NWSL", "usa.nwsl", "KXNWSL", "11462", "", [...BASE, "ADVANCE"]),
  // national teams
  L("worldcup", "World Cup", "fifa.world", "KXWC", "11433", "fifa_world_cup", [...FULL, "ADVANCE", "AST", "SOA"], { ...intl, ...big }),
  L("euro", "European Championship", "uefa.euro", "", "", "uefa_european_championship", [], { ...intl, ...big }),
  L("copaamerica", "Copa América", "conmebol.america", "", "11429", "conmebol_copa_america", [], { ...intl, ...big }),
  L("asiancup", "AFC Asian Cup", "afc.asian.cup", "KXAFCAC", "10241", "", CUP, intl),
  L("afcon", "Africa Cup of Nations", "caf.nations", "KXAFCON", "10786", "africa_cup_of_nations", CUP, intl),
  L("goldcup", "Gold Cup", "concacaf.gold", "", "11432", "concacaf_gold_cup", [], intl),
  L("wwc", "Women's World Cup", "fifa.wwc", "KXFIFAW", "11448", "fifa_world_cup_womens", ["GAME", "SPREAD", "TOTAL", "BTTS", "1H", "ADVANCE"], intl),
  L("nations", "UEFA Nations League", "uefa.nations", "KXUEFANL", "11446", "uefa_nations_league", [...CUP, "GOAL", "FIRSTGOAL"], intl),
  L("euroq", "Euro qualifying", "uefa.euroq", "", "11431", "uefa_euro_qualification", [], intl),
  L("afconq", "Africa Cup qualifying", "caf.nations_qual", "KXAFCON", "", "", CUP, intl),
  L("concacafnl", "Concacaf Nations League", "concacaf.nations.league", "KXCONCACAFNL", "10673", "", [...BASE, "1H", "1HSPREAD", "1HTOTAL", "1HBTTS", "ADVANCE"], intl),
  L("friendly", "International friendlies", "fifa.friendly", "KXINTLFRIENDLY", "10238", "", [...BASE, ...HALF, "GOAL", "AST"], intl),
];
export const byId = new Map(LEAGUES.map((l) => [l.id, l]));
