// The Strategy Lab's plain-words reader (js/lab-rule.js). The page loads that file as a plain script, so it is run here as one.
const src = await Deno.readTextFile(new URL("../../js/lab-rule.js", import.meta.url));
const lab = new Function("fmtOdds", src + "\nreturn { labParse, labName, labFix, labSay };")((d: number) => Number(d).toFixed(2));
let ok = 0, bad = 0;
const eq = (got: unknown, want: unknown, what: string) => { const g = JSON.stringify(got), w = JSON.stringify(want); if (g === w) ok++; else { bad++; console.log(`FAIL ${what}\n  got  ${g}\n  want ${w}`); } };
const sorted = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a < b ? -1 : 1));
const names = [["basketball_nba", "NBA"], ["tennis_atp", "Tennis"]], now = new Date(2026, 11, 28, 12);
const says = (text: string, rule: Record<string, unknown>, unknown: string[] = [], notes = 0) => { const p = lab.labParse(text, names, now); eq(sorted(p.rule), sorted(rule), text); eq(p.unknown, unknown, text + ": not understood"); eq(p.notes.length, notes, text + ": notes"); };
const nba = { sport: "basketball_nba", market: "spreads" }, nfl = { sport: "americanfootball_nfl", market: "spreads" };

says("home underdogs +3 or more in the NBA", { ...nba, role: "dog", venue: "home", line: [3, null] });
says("NFL unders when the total dropped", { sport: "americanfootball_nfl", market: "totals", pick: "under", move: { dir: "down", by: 0.5 } });
says("Home dogs getting 3+ points", { market: "spreads", role: "dog", venue: "home", line: [3, null] });
says("NBA home dogs +3 to +5.5, $5 a bet, 1 hour before the start", { ...nba, role: "dog", venue: "home", line: [3, 5.5], stake: { kind: "flat", amount: 5 }, hours: 1 });
says("road favourites of −7 or bigger in the NFL at the close", { ...nfl, role: "fav", venue: "away", line: [7, null], hours: 0 });
says("nfl favorites laying less than 3", { ...nfl, role: "fav", line: [null, 2.5] });
says("NHL overs", { sport: "icehockey_nhl", market: "totals", pick: "over" });
says("NBA overs when the total is over 230", { sport: "basketball_nba", market: "totals", pick: "over", line: [230.5, null] });
says("nba unders when the total is between 210 and 220", { sport: "basketball_nba", market: "totals", pick: "under", line: [210, 220] });
says("nfl overs after the total rose by 2 or more", { sport: "americanfootball_nfl", market: "totals", pick: "over", move: { dir: "up", by: 2 } });
says("nba underdogs when the line moved against them by 1.5", { ...nba, role: "dog", move: { dir: "against", by: 1.5 } });
says("home teams to win when the line moves toward them", { market: "h2h", venue: "home", move: { dir: "for", by: 1 } });
says("nhl underdogs to win at +150 or longer", { sport: "icehockey_nhl", market: "h2h", role: "dog", price: [2.5, null] });
says("NBA favourites on the moneyline priced between -200 and -120", { sport: "basketball_nba", market: "h2h", role: "fav", price: [1.5, 1.833] });
says("favourites to win shorter than -300", { market: "h2h", role: "fav", price: [null, 1.333] });
says("underdogs to win with odds over 2.5", { market: "h2h", role: "dog", price: [2.5, null] });
says("nba home teams on a back to back", { ...nba, venue: "home", rest: [0, 0] });
says("nhl road teams with 2 or more days off", { sport: "icehockey_nhl", market: "spreads", venue: "away", rest: [2, null] });
says("fade the public", { market: "spreads", crowd: "fade" });
says("all sports, underdogs to win, 24 hours before the start", { sport: "all", market: "h2h", role: "dog", hours: 24 });
says("college basketball away dogs, 2% of my bankroll", { sport: "basketball_ncaab", market: "spreads", role: "dog", venue: "away", stake: { kind: "pct", amount: 2 } });
says("nba favourites since 20 December", { ...nba, role: "fav", from: "2026-12-20" });
says("nba favourites in the last 2 weeks", { ...nba, role: "fav", from: "2026-12-14" });
for (const k of ["tennis", "golf", "ufc"]) { const r = lab.labFix({ sport: k, market: "h2h", venue: "home" }, { h2h: 30 }); eq([r.venue, r.role], [undefined, "dog"], k + ": no home side"); } // the keys those sports are saved under
says("tennis favourites to win", { sport: "tennis_atp", market: "h2h", role: "fav" });
says("+7 or more in the nfl", { ...nfl, role: "dog", line: [7, null] });
says("nba spreads within 3, home side", { ...nba, venue: "home", line: [null, 3] });
// what it can't read is named, never guessed at
says("nba home dogs on Tuesdays with LeBron out", { ...nba, role: "dog", venue: "home", days: [2] }, ["lebron out"]);
says("big nfl underdogs", { ...nfl, role: "dog" }, ["big"]);
says("nba dogs when the line dropped", { ...nba, role: "dog" }, ["the line dropped"], 1);
says("nba over 220", { sport: "basketball_nba", market: "totals", pick: "over" }, ["over 220"]);
says("nba home favourites or road underdogs", { ...nba, role: "fav", venue: "home" }, ["underdogs", "road"]);
says("home overs", { market: "totals", pick: "over" }, [], 1);
says("nba underdogs -3 or more", { ...nba, role: "dog", line: [3, null] }, ["the - sign (that would be the favourite)"]);
says("nhl dogs to win +1.5 or more", { sport: "icehockey_nhl", market: "h2h", role: "dog" }, [], 1);
says("", {}); says("something nice", {}, ["something nice"]);
// text is only ever read, whatever is in it
says("<b>nba</b> [*(", {}, ["<b>nba</b> [*"]);

eq(lab.labName({ ...nba, role: "dog", venue: "home", line: [3, null] }), "Home underdogs +3 or more", "name");
eq(lab.labName({ market: "totals", pick: "under", move: { dir: "down", by: 1 } }), "Unders, total down", "name of a total");
eq(lab.labFix({ sport: "soccer", market: "h2h", role: "fav", rest: [1, null] }, { spreads: 30, h2h: 0, totals: 30 }), { sport: "soccer", market: "spreads", role: "fav", hours: 3, stake: { kind: "flat", amount: 2 } }, "a market the sport has, no days off");
eq(lab.labFix({ sport: "all", market: "totals", role: "dog", move: { dir: "for", by: 1 }, line: [3, null] }), { sport: "all", market: "totals", line: [3, null], pick: "over", hours: 3, stake: { kind: "flat", amount: 2 } }, "a total has no side");
eq(lab.labFix({ sport: "all", market: "spreads", crowd: "fade", hours: 3 }).hours, 0, "the crowd is only known at the close");

// team names: found in any sport with a finished game, pro before college, and never guessed between two of one sport
const teams = { americanfootball_nfl: ["Seattle Seahawks", "San Francisco 49ers", "Los Angeles Rams", "Los Angeles Chargers", "Carolina Panthers", "Buffalo Bills"],
  basketball_nba: ["Los Angeles Lakers", "Boston Celtics", "Philadelphia 76ers", "Portland Trail Blazers", "Milwaukee Bucks", "Golden State Warriors"], icehockey_nhl: ["Seattle Kraken", "Montréal Canadiens", "St Louis Blues", "Florida Panthers", "Boston Bruins"],
  basketball_ncaab: ["UNC Wilmington Seahawks", "Wagner Seahawks", "Michigan St Spartans", "Michigan Wolverines", "St. John's Red Storm", "Kentucky Wildcats", "Arizona Wildcats", "UCLA Bruins", "Miami (OH) RedHawks"], soccer: ["Manchester City", "Manchester United"], tennis: ["Novak Djokovic", "Jannik Sinner"] };
const team = (text: string, rule: Record<string, unknown>, unknown: string[] = [], notes = 0) => { const p = lab.labParse(text, names, now, teams); eq(sorted(p.rule), sorted(rule), text); eq(p.unknown, unknown, text + ": not understood"); eq(p.notes.length, notes, text + ": notes"); };
const sea = { ...nfl, team: "Seattle Seahawks" }, lal = { ...nba, team: "Los Angeles Lakers" }, cbb = { sport: "basketball_ncaab", market: "spreads" };
team("Seahawks spread", sea); team("seahawks", sea); team("the Seahawks to cover", sea); team("Seattle Seahawks against the spread", sea); team("Seahawks’ spread", sea);
team("Seahawks moneyline", { ...sea, market: "h2h" }); team("Seahawks to win at home", { ...sea, market: "h2h", venue: "home" });
team("Seahawks overs", { ...sea, market: "totals", pick: "over" }); team("Seahawks as underdogs of +3 or more", { ...sea, role: "dog", line: [3, null] });
team("Seahawks -3 or more", { ...sea, role: "fav", line: [3, null] }); team("bet against the Seahawks", { ...nfl, opp: "Seattle Seahawks" }); team("fade the seahawks", { ...nfl, opp: "Seattle Seahawks" });
team("Seahawks vs. 49ers", { ...sea, opp: "San Francisco 49ers" }); team("Lakers at Celtics", { ...lal, opp: "Boston Celtics", venue: "away" });
team("LA Lakers spread, $5 a game", { ...lal, stake: { kind: "flat", amount: 5 } }); team("bucks, 5 bucks a game", { ...nba, team: "Milwaukee Bucks", stake: { kind: "flat", amount: 5 } });
team("sixers", { ...nba, team: "Philadelphia 76ers" }); team("blazers", { ...nba, team: "Portland Trail Blazers" }); team("golden state", { ...nba, team: "Golden State Warriors" });
team("montreal to win", { sport: "icehockey_nhl", market: "h2h", team: "Montréal Canadiens" }); team("st. louis blues", { sport: "icehockey_nhl", market: "spreads", team: "St Louis Blues" });
team("michigan state", { ...cbb, team: "Michigan St Spartans" }); team("michigan", { ...cbb, team: "Michigan Wolverines" }); team("saint john's", { ...cbb, team: "St. John's Red Storm" }); team("miami (oh)", { ...cbb, team: "Miami (OH) RedHawks" });
team("man city", { sport: "soccer", market: "spreads", team: "Manchester City" }); team("djokovic to win", { sport: "tennis", market: "h2h", team: "Novak Djokovic" });
team("seattle", sea, [], 1); team("nhl seattle", { sport: "icehockey_nhl", market: "spreads", team: "Seattle Kraken" }); team("panthers", { ...nfl, team: "Carolina Panthers" }, [], 1);
team("panthers vs bruins", { sport: "icehockey_nhl", market: "spreads", team: "Florida Panthers", opp: "Boston Bruins" });
team("wildcats spread", { market: "spreads" }, ["wildcats"], 1); team("college basketball seahawks", { sport: "basketball_ncaab" }, ["seahawks"], 1); team("nba seahawks", { sport: "basketball_nba" }, ["seahawks"], 1);
team("lakers and celtics", lal, ["celtics"], 1); team("Yankees spread", { market: "spreads" }, ["yankees"]);
team("home underdogs +3 or more in the NBA", { ...nba, role: "dog", venue: "home", line: [3, null] }); team("fade the public", { market: "spreads", crowd: "fade" });
eq(lab.labName(sea), "Seattle Seahawks spread", "a team's name"); eq(lab.labName({ ...nfl, opp: "Seattle Seahawks" }), "Against Seattle Seahawks spread", "against a team");
eq(lab.labName({ ...sea, market: "totals", pick: "over" }), "Seattle Seahawks overs", "a team's totals"); eq(lab.labName({ ...sea, role: "dog", line: [3, null] }), "Seattle Seahawks as underdogs +3 or more", "a team as underdogs");
eq(lab.labFix({ ...sea }).role, undefined, "a team needs no other side");
// player props, parts of a game, and conditions about the game
const P = (players: string[], stats: string[]) => ({ players, stats: Object.fromEntries(stats.map((x, i) => [x, 50 - i])), games: 50 });
const who = { americanfootball_nfl: P(["Jaxon Smith-Njigba", "CeeDee Lamb", "Josh Allen", "Keenan Allen", "Patrick Mahomes", "C.J. Stroud", "Kenneth Walker III", "Kenneth Walker"], ["player_reception_yds", "player_anytime_td"]), basketball_nba: P(["LeBron James", "Nikola Jokić", "Jaylen Brown", "Grayson Allen"], ["player_points", "player_assists"]), icehockey_nhl: P(["Connor McDavid"], ["player_goals"]) };
const T2 = { ...teams, basketball_ncaab: [...teams.basketball_ncaab, "Brown Bears"] };
const prop = (text: string, rule: Record<string, unknown>, unknown: string[] = [], notes = 0, wait = false) => { const p = lab.labParse(text, names, now, T2, who); eq(sorted(p.rule), sorted(rule), text); eq(p.unknown, unknown, text + ": not understood"); eq(p.notes.length, notes, text + ": notes"); eq(!!p.wait, wait, text + ": waits"); };
const jsn = { sport: "americanfootball_nfl", market: "prop", players: ["Jaxon Smith-Njigba"], stat: "player_reception_yds", pick: "over" }, bron = { sport: "basketball_nba", market: "prop", players: ["LeBron James"], stat: "player_points", pick: "over" };
const F = { sport: "americanfootball_nfl", market: "prop" }, B = { sport: "basketball_nba", market: "prop" };
prop("Jaxon smith-njigba over receiving yards", jsn); prop("JSN over receiving yards", jsn); prop("JSN receiving yards", jsn); prop("fade JSN receiving yards", { ...jsn, pick: "under" }); prop("Smith-Njigba under receiving yards", { ...jsn, pick: "under" });
prop("JSN over 99.5 receiving yards at home", { ...jsn, at: 99.5, venue: "home" }); prop("JSN 100+ receiving yards", { ...jsn, at: 99.5 }); prop("JSN at least 100 receiving yards", { ...jsn, at: 99.5 }); prop("JSN receiving yards when his line is under 80", { ...jsn, line: [null, 80] });
prop("JSN and CeeDee Lamb over catches", { ...jsn, players: ["Jaxon Smith-Njigba", "CeeDee Lamb"], stat: "player_receptions" }); prop("JSN anytime touchdown", { ...jsn, stat: "player_anytime_td", pick: "yes" }); prop("JSN to score 2 touchdowns", { ...jsn, stat: "player_tds_over", at: 1.5 });
prop("C.J. Stroud passing yards", { ...jsn, players: ["C.J. Stroud"], stat: "player_pass_yds" }); prop("kenneth walker rushing yards", { ...jsn, players: ["Kenneth Walker III", "Kenneth Walker"], stat: "player_rush_yds" }); prop("JSN receiving yards vs the Rams as underdogs", { ...jsn, opp: "Los Angeles Rams", role: "dog" });
prop("LeBron 25+ points", { ...bron, at: 24.5 }); prop("LeBron over 7.5 assists after a loss", { ...bron, stat: "player_assists", at: 7.5, after: "l" }); prop("jokic triple double", { ...bron, players: ["Nikola Jokić"], stat: "player_triple_double", pick: "yes" }); prop("Jaylen Brown over points", { ...bron, players: ["Jaylen Brown"] }); prop("mcdavid to score", { sport: "icehockey_nhl", market: "prop", players: ["Connor McDavid"], stat: "player_goal_scorer_anytime", pick: "yes" });
prop("nba player points overs", { ...B, stat: "player_points", pick: "over" }); prop("Seahawks first half spread", { ...F, team: "Seattle Seahawks", stat: "spreads_h1" }); prop("nfl first half unders", { ...F, stat: "totals_h1", pick: "under" }); prop("Seahawks team total over", { ...F, team: "Seattle Seahawks", stat: "team_totals", pick: "over" });
prop("nfl overtime yes", { ...F, stat: "overtime", pick: "yes" }); prop("nhl first period draw", { sport: "icehockey_nhl", market: "prop", stat: "h2h_3_way_p1", pick: "draw" }); prop("nba total odd", { ...B, stat: "odd_even", pick: "yes" });
prop("Lakers spread without LeBron", { ...lal, absent: { name: "LeBron James", key: "lebronjames" } }); prop("lakers to win when LeBron is out", { ...lal, market: "h2h", absent: { name: "LeBron James", key: "lebronjames" } }); prop("nfl underdogs on monday night football", { ...nfl, role: "dog", days: [1], time: [19, 24] });
prop("nfl favourites when the total is under 42", { ...nfl, role: "fav", gt: [null, 41.5] }); prop("home dogs on weekends", { market: "spreads", role: "dog", venue: "home", days: [0, 6] }); prop("nba underdogs -3 or more", { ...nba, role: "dog", line: [3, null] }, ["the - sign (that would be the favourite)"]);
// what is missing or shared is asked about, and nothing is replayed in its place
prop("JSN", { sport: "americanfootball_nfl", market: "prop", players: ["Jaxon Smith-Njigba"] }, [], 0, true); prop("allen over passing yards", { ...F, stat: "player_pass_yds", pick: "over" }, ["allen"], 1, true); prop("tacos on the moon", {}, ["tacos", "moon"], 0, true); prop("nfl favourites when it rains", { ...nfl, role: "fav" }, ["rains"]);
eq(lab.labName({ ...jsn, at: 99.5 }), "Jaxon Smith-Njigba over 99.5 receiving yards", "a prop's name"); eq(lab.labName({ ...bron, stat: "player_triple_double", pick: "yes" }), "LeBron James triple-double", "a yes's name");
eq(lab.labFix({ ...jsn, hours: 3, rest: [1, null], move: { dir: "for", by: 1 } }), { ...jsn, hours: 0, stake: { kind: "flat", amount: 2 } }, "a prop bets at the last price"); eq(lab.labFix({ ...jsn, market: "spreads" }).stat, undefined, "back to a full-game market");
// spelling: the nearest word the lab knows, and it says so
prop("Jaxon smith-njigba over recieving yards", jsn, [], 1); prop("Jaxson Smith-Njigba over receiving yards", jsn, [], 1); prop("jaxon smith-nijgba over receving yrads", jsn, [], 1); prop("Seahwaks spread", sea, [], 1); prop("Seahawks sprad", sea, [], 1);
prop("LeBron over asists", { ...bron, stat: "player_assists" }, [], 1); prop("JSN anytime touchdwon", { ...jsn, stat: "player_anytime_td", pick: "yes" }, [], 1); prop("nba underdgos on sundys", { ...nba, role: "dog", days: [0] }, [], 1);
prop("home teams to win when the line moves toward them", { market: "h2h", venue: "home", move: { dir: "for", by: 1 } });
for (const w of ["weather", "coach", "rainy", "referee", "streak"]) prop(`nfl favourites ${w}`, { ...nfl, role: "fav" }, [w]);

console.log(`${ok} passed ${bad} failed`);
if (bad) Deno.exit(1);
