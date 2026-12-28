import * as L from "./lib.ts";
import { golfHold, golfSpecs } from "./futures.ts";
import F from "../../tests/golf/fixtures.json" with { type: "json" };
import { done, eq } from "../../tests/check.ts";
const X = F as any, by = (l: any[], t: string) => l.filter((m) => m.ticker.startsWith(t + "-"));

// which market is which
eq([L.eventOf("KXPGAH2H-HEWC26R3SSCHXSCH"), L.eventOf("KXPGATOUR-THRC26")].map((e) => [e?.code, e?.round]), [["HEWC26", 3], ["THRC26", null]], "tournament and round from a ticker");
eq([L.eventOf("KXPGAH2H-HEWC26RHOJMTHO")?.round, L.eventOf("KXNBAGAME-26DEC01BOSMIA")], [null, null], "a golfer's initials aren't a round; other sports aren't golf");
eq(["KXPGATOP10-X", "KXTGLMATCH-X", "KXNBAPTS-X", "pm:12", null].map(L.isGolf), [true, true, false, false, false], "golf tickers");
eq(["KXPGAR1LEAD", "KXPGA3BALL", "KXPGAWINNERWITHOUT"].map((s) => L.isGolf(s + "-THRC26-A")), [false, false, false], "markets that pay a tie 1/N are left out");
eq(L.kalshiPicks(by(X.pre, "KXPGAR1LEAD")).length, 0, "so Kalshi's round leaders give no pick");

// names
const es = X.espn.events[0].competitions[0].competitors.map((c: any) => c.athlete.displayName);
eq(["Zachary Bauchou", "Hao-Tong Li", "Rasmus Hojgaard", "Benjamin James", "Sami Valimaki", "Kevin Yu"].map((n) => L.sameGolfer(n, es)), ["Zach Bauchou", "Haotong Li", "Rasmus Højgaard", "Ben James", "Sami Välimäki", null], "Kalshi's names on ESPN's leaderboard; a golfer who isn't playing matches nobody");
eq([L.sameGolfer("Tom Kim", ["Si Woo Kim", "Tom Kim", "Michael Kim"]), L.sameGolfer("T. Kim", ["Tom Kim", "Tim Kim"]), L.sameGolfer("Rasmus Hojgaard", ["Nicolai Højgaard"])], ["Tom Kim", null, null], "namesakes: no guess when two fit, and never a brother");
const cal = (...n: string[]) => n.map((name, i) => ({ id: String(i), name, start: "2026-11-19T05:00Z", end: "2026-11-23T05:00Z" }));
const link = (n: string, ...c: string[]) => L.linkEvent([n], "2026-11-22T00:00:00Z", cal(...c))?.name ?? null;
eq([link("The RSM Classic", "The RSM Classic", "Puerto Rico Open"), link("The Open Championship", "The Open"), link("The Masters", "Masters Tournament"), link("Mauritius Open", "AfrAsia Bank Mauritius Open", "Nedbank Golf Challenge"), link("Austin Championship presented by Compliance Solutions", "Austin Championship pres. by Compliance Solutions")],
  ["The RSM Classic", "The Open", "Masters Tournament", "AfrAsia Bank Mauritius Open", "Austin Championship pres. by Compliance Solutions"], "tournaments matched by name");
eq([link("U.S. Open", "U.S. Women's Open"), link("U.S. Open", "The Open"), link("BMW Championship", "PGA Championship"), L.linkEvent(["The RSM Classic"], "2027-03-01T00:00:00Z", cal("The RSM Classic"))], [null, null, null, null], "and never by a shared dull word, or a year off");

// prices before the start (real quotes)
eq([L.fair("golf_top10", .32, .31), L.fair("golf_top10", .08, .01), L.fair("golf_top10", .4, .28), L.fair("golf_top10", .02, .018), L.fair("golf_winner", .02, .018), L.fair("golf_winner", .008, .007), L.fair("golf_top10", .5, 0), L.fair("golf_cut", .98, .97)],
  [true, false, false, false, true, false, false, false], "near buyer, in range; only the winner goes down to 1 cent");
eq([L.fairTicker("KXPGATOUR-THRC26-A", .02, .018), L.fairTicker("KXPGATOP5-THRC26-A", .02, .018), L.fairTicker("KXNBAGAME-1-2", .5, .49)], [true, false, null], "the same by ticker, for the live function");
const pre = L.board(7, L.kalshiPicks(X.pre), "Kalshi", "t"), row = (k: string, p: string | null, l?: string) => pre.filter((r) => r.market_key === k && r.player === p && (!l || r.label === l)).map((r) => [r.label, r.price]);
eq(row("golf_winner", "Benjamin James"), [["to win", 18.5185]], "winner: a 5.4 cent share is 18.52");
eq([row("golf_top10", "Benjamin James"), row("golf_cut", "Harry Hall").length], [[["top 10", 3.125]], 2], "top 10, and both sides of the cut");
eq(pre.filter((r) => r.player === "Kevin Yu").map((r) => r.market_key).includes("golf_winner"), false, "nobody buys Kevin Yu to win: not offered");
eq([pre.filter((r) => r.market_key === "golf_playoff").length, pre.filter((r) => r.market_key.startsWith("golf_score")).length], [0, 0], "12 bid, 48 asked isn't a price; nor is 22 and 93");
eq(pre.every((r) => r.match_id === 7 && r.price > 1 && r.book === "Kalshi" && r.sel_key === `${r.market_key}|${r.label}|${r.player ?? ""}|${r.point ?? ""}`), true, "rows");
const q = (t: string, ev: string, sub: string, b: number, a: number, x: any = {}) => ({ ticker: t, event_ticker: ev, yes_sub_title: sub, status: "active", yes_bid_dollars: String(b), yes_ask_dollars: String(a), ...x });
const pair = (a: number, b: number) => L.board(1, L.kalshiPicks([q("KXPGAH2H-A26XY-X", "KXPGAH2H-A26XY", "Al X beats Bo Y in the full tournament", a - .02, a), q("KXPGAH2H-A26XY-Y", "KXPGAH2H-A26XY", "Bo Y beats Al X in the full tournament", b - .02, b)]), "Kalshi", "t").map((r) => [r.market_key, r.label, r.price]);
eq([pair(.6, .43), pair(.6, .6), pair(.6, .02)], [[["golf_h2h", "Al X to beat Bo Y", 1.6667], ["golf_h2h", "Bo Y to beat Al X", 2.3256]], [], []], "a matchup needs both golfers at a fair total");
const line = (n: number, a: number) => q(`KXPGAROUNDSCORE-A26R1-AX${n}`, "KXPGAROUNDSCORE-A26R1", `R1: Al X under ${n}.5 strokes`, a - .02, a), sc = (was?: string) => L.board(1, L.kalshiPicks([line(68, .44), line(69, .55)]), "Kalshi", "t", new Set(was ? [was] : [])).map((r) => [r.market_key, r.label, r.point]);
eq([sc(), sc("golf_score_r1|Under|Al X|68.5")], [[["golf_score_r1", "Under", 69.5], ["golf_score_r1", "Over", 69.5]], [["golf_score_r1", "Under", 68.5], ["golf_score_r1", "Over", 68.5]]], "a round score: the line nearest even, and the one on the board stays until another is 4 cents closer");
eq(L.kalshiPicks([q("KXPGAWINNINGSCORE-USO26-46", "KXPGAWINNINGSCORE-USO26", "Winning Score: -4 to -6", .3, .32), q("KXPGACUTLINE-USO26-4", "KXPGACUTLINE-USO26", "Cut Line: +4", .3, .32), q("KXPGASTROKEMARGIN-USO26-1", "KXPGASTROKEMARGIN-USO26", "Exactly 1 stroke", .3, .32), q("KXPGAWINNERREGION-USO26-USA", "KXPGAWINNERREGION-USO26", "United States", .5, .52), q("KXPGALOWSCORE-USO26-64", "KXPGALOWSCORE-USO26", "Under 64.5", .5, .52)]).map((p) => p.label),
  ["Winning score −4 to −6", "Cut at +4", "Leader ahead by 1 stroke", "Winner from the United States", "Lowest round under 64.5", "Lowest round over 64.5"], "extras in plain words");

// in play
const live = L.liveRows(7, L.kalshiPicks(X.r3), "t"), lr = live.find((r) => r.player === "Michael Thorbjornsen" && r.label === "to win")!;
eq([lr.price, lr.bid, lr.active, lr.grp, lr.market_key], [5.5556, .17, true, "Game|Winner", "live"], "live winner"); eq(live.some((r) => /cut/.test(r.label)), false, "a settled market isn't live");

// TGL
const tgl = L.tglPicks("The Bay Golf Club", "New York Golf Club", X.tgl); eq(L.tglRows(1, tgl, "t").map((r) => [r.market_key, r.label, r.price]), [["h2h", "The Bay Golf Club", 1.9231], ["h2h", "New York Golf Club", 1.8182]], "a TGL match");
eq([L.sameClub("Motor City GC", "Motor City Golf Club"), L.sameClub("The Bay GC", "The Bay Golf Club"), L.sameClub("New York GC", "Los Angeles GC")], [true, true, false], "ESPN's club names");

// Polymarket
eq(["PGA Tour: The RSM Classic First Round Leader", "LIV Golf: Indianapolis Individual Top 10", "DP World Tour: Mauritius Open Winner", "LPGA: Toto Japan Classic Hole in One?", "TGL: A vs. B", "2027 Ryder Cup Winner"].map((t) => { const e = L.polyEvent(t); return e && [e.tour, e.name, e.key]; }),
  [["pga", "The RSM Classic", "golf_r1_lead"], ["liv", "Indianapolis", "golf_top10"], ["dpwt", "Mauritius Open", "golf_winner"], ["lpga", "Toto Japan Classic", "golf_hio"], null, null], "Polymarket titles");
eq(L.polyPicks("golf_winner", X.poly_open.markets).map((p) => [p.player, p.ask != null, p.ext.startsWith("pm:")]).length, 3, "open Polymarket markets"); eq(L.polyPicks("golf_r1_lead", X.poly[1].markets).length, 0, "closed ones give no pick");
const pr = (n: number, k: string, b: string) => Array.from({ length: n }, (_, i) => L.rowOf(1, { key: k, label: "x", player: "P" + i, point: null, ask: .2, bid: .19, ext: "e", side: "yes" }, b, "t"));
eq([L.choose(pr(6, "golf_top5", "Kalshi"), pr(9, "golf_top5", "Polymarket"))[0].book, L.choose(pr(2, "golf_top5", "Kalshi"), pr(9, "golf_top5", "Polymarket"))[0].book, L.choose(pr(2, "golf_top5", "Kalshi"), pr(9, "golf_top5", "Polymarket"), new Map([["golf_top5", "Kalshi"]]))[0].book, L.choose([], pr(3, "golf_r1_lead", "Polymarket")).length], ["Kalshi", "Polymarket", "Kalshi", 3], "Kalshi first, Polymarket for what it hasn't got going");
eq(pr(1, "golf_top5", "Polymarket")[0].sel_key.startsWith("pm:"), true, "a Polymarket pick is a pick of its own");

// results (real ones)
const won = (s: string, p: string, side = "yes") => L.kalshiResult(by(X.final, s).find((m) => m.yes_sub_title === p), side);
eq([won("KXPGATOUR", "Marco Penge"), won("KXPGATOUR", "Michael Thorbjornsen"), won("KXPGATOUR", "Kevin Yu"), won("KXPGATOP10", "Ricky Castillo"), won("KXPGATOP10", "Kevin Yu"), won("KXPGAMAKECUT", "Zachary Bauchou"), won("KXPGAMAKECUT", "Zachary Bauchou", "no")],
  ["won", "lost", "lost", "won", "void", "lost", "won"], "Kalshi: tied for 10th wins; a golfer who never teed off loses to win and is refunded for a top 10");
eq(X.h2h.map((m: any) => [m.result, L.kalshiResult(m, "yes")]), [["yes", "won"], ["no", "lost"], ["scalar", "void"], ["scalar", "void"]], "a tied matchup is refunded"); eq([L.kalshiResult({ status: "active", result: "" }, "yes"), L.kalshiResult(undefined, "yes")], [null, null], "nothing before the official result");
eq([...X.poly[0].markets.slice(0, 2), X.poly[2].markets[0]].map((m: any) => L.polyResult(m, "yes")), ["won", "lost", "won"], "Polymarket's results"); eq(L.polyResult(X.poly[2].markets[0], "no"), "lost", "the other side");
eq([L.polyResult({ closed: true, outcomePrices: '["0.5","0.5"]' }, "yes"), L.polyResult({ closed: true, outcomePrices: '["0.9995","0.0005"]' }, "yes"), L.polyResult({ closed: true, umaResolutionStatus: "disputed", outcomePrices: '["1","0"]' }, "yes"), L.polyResult({ closed: false, outcomePrices: '["1","0"]' }, "yes")], ["void", null, null, null], "a split refunds, an argument waits");

// ESPN
const l = L.leaderboard(X.espn)!; eq([l.state, l.tee, l.winner, l.cut, l.place], ["post", "2026-11-19T13:30:00.000Z", "Marco Penge", "-2", "Saint Simons Island, GA"], "the tournament"); eq([l.rows[0].slice(0, 5), l.rows.find((r) => r[0] === "Camilo Villegas")?.[5]], [["Marco Penge", "1", "-16", "F", "-5"], "WD"], "the leaderboard");
eq([L.startsAt(l, { id: "", name: "", start: "2026-11-19T05:00Z", end: "" }) === l.tee, L.startsAt(null, { id: "", name: "", start: "2026-11-26T05:00Z", end: "" })], [true, "2026-11-25T17:00:00.000Z"], "without tee times betting closes half a day before ESPN's date: Sydney's first group went off at 19:55 UTC the evening before");

// the majors at the sportsbooks (the documented response of /v4/sports/{key}/odds?markets=outrights)
const NOW = Date.parse("2027-01-10T12:00:00Z"), odds = (n: number, at = "2027-01-10T11:00:00Z", key = "fanduel", title = "FanDuel") => ({ key, title, last_update: at, markets: [{ key: "outrights", last_update: at, outcomes: Array.from({ length: n }, (_, i) => ({ name: `Golfer ${i}`, price: 5 + i })) }] });
const ev = (...bookmakers: any[]) => [{ id: "abc", sport_key: "golf_us_open_winner", sport_title: "US Open Winner", commence_time: "2027-06-17T11:00:00Z", home_team: null, away_team: null, bookmakers }];
eq([L.outrights(ev(odds(60), odds(60, undefined, "draftkings", "DraftKings")), NOW)?.book, L.outrights(ev(odds(60, "2027-01-01T00:00:00Z", "draftkings", "DraftKings"), odds(60)), NOW)?.book, L.outrights(ev(odds(3)), NOW), L.outrights([], NOW)], ["DraftKings", "FanDuel", null, null], "one book for the whole field: the first with fresh prices");

// season markets
const S = golfSpecs(), spec = (t: string, n: string) => S.find((s) => s.type === t && s.name === n); eq([spec("major", "masters").ev.test("KXPGATOUR-MAST27"), spec("major", "usopen").ev.test("KXPGATOUR-THOC27"), S.length === new Set(S.map((s) => s.type + s.name)).size], [true, false, true], "each major by its code");
eq([spec("majwin", "major").titled({ title: "Golfers to win a PGA Tour Major before 2030 " }), spec("mile", "majors").titled({ title: "Jon Rahm: Golf Majors in 2027" }), spec("rank", "h2h").titled({ title: "Young vs Fitzpatrick: Higher OWGR rank on Dec 31, 2027" })], ["To win a major before 2030", "Majors won in 2027", "Higher in the world ranking on Dec 31, 2027: Young v Fitzpatrick"], "titles");
const hold = (info: any, at: string) => golfHold({ from: () => { const c: any = { select: () => c, eq: () => c, then: (f: any) => f({ data: [{ kalshi: "MAST27", commence_time: at, info: { kind: "field", ...info } }], error: null }) }; return c; } });
const on = await hold({ major: true, state: "in" }, "2020-01-01T00:00:00Z"), off = await hold({ major: true, state: "pre" }, "2999-01-01T00:00:00Z"), M = spec("major", "masters");
eq([on.closes(M, "kx:KXPGATOUR-MAST27", "2027-04-11T23:00:00Z"), on.closes(M, "kx:KXPGATOUR-MAST28", "2028-04-09T23:00:00Z"), on.closes(spec("cup", "ryder"), "kx:X", "a"), on.paused(spec("majwin", "major")), off.paused(M), on.paused(spec("cup", "ryder"))], [null, "2028-04-06T05:00:00.000Z", "a", true, false, false], "a major on the week's board sells there only; what it decides pauses while it's played");
done();
