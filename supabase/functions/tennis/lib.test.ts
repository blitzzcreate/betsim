// Names, picks, scores and results, on real Kalshi, Polymarket and ESPN answers (fixtures.json).
import * as L from "./lib.ts";
import { TENNIS, titleName } from "./futures.ts";
import F from "./fixtures.json" with { type: "json" };
import { done, eq } from "../../tests/check.ts";

// ---------- names ----------
for (const [a, b, w] of [["Cameron Norrie", "Cam Norrie", true], ["Inaki Montes-de la Torre", "Inaki Montes", true], ["Félix Auger-Aliassime", "Felix Auger Aliassime", true], ["Zheng Qinwen", "Qinwen Zheng", true], ["Francisco Cerundolo", "Juan Manuel Cerundolo", false],
  ["Jakub Mensik", "Learner Tien", false], ["Ann Li", "Ann Lin", false], ["AKANSHA GHOSH", "Akansha Ghosh", true], ["Karolina Pliskova", "Kristyna Pliskova", true]] as const) eq(L.samePlayer(a, b), w, `${a} / ${b}`);
eq([L.sameSide("Quentin Halys / Pierre-Hugues Herbert", "Halys/Herbert"), L.sameSide("Quentin Halys / Pierre-Hugues Herbert", "Herbert/Halys"), L.sameSide("Halys/Herbert", "Harrison/Skupski"), L.sameSide("Quentin Halys", "Halys/Herbert")], [true, true, false, false], "doubles pairs");
eq([L.pair({ home: "Yuto Oki", away: "Shaheed Alam" }, "Shaheed Alam", "Yuto Oki"), L.pair({ home: "Yuto Oki", away: "Shaheed Alam" }, "Yuto Oki", "Yu Tanaka")], ["swap", null], "which side is which");
eq(["US Open Men Singles", "ATP Next Gen ATP Finals", "ATP Paris", "ATP Finals", "W35 Pune"].map(L.compName), ["US Open", "Next Gen ATP Finals", "Paris", "ATP Finals", "W35 Pune"], "tournament names");
eq(["Round Of 32", "Semifinal", "Qualifying Round of 16", "Round of 128", "Final"].map(L.roundName), ["Round of 32", "Semifinals", "Qualifying", "Round 1", "Final"], "round names");
eq(["KXATPGTOTAL", "KXATPGAMETOTAL", "KXATPTOTALSETS", "KXATPSSPREAD", "KXATPGSPREAD", "KXWTASETWINNER", "KXBATTLEOFSEXESSET", "KXATPMATCH", "KXATPACES", "KXATP"].map(L.kindOf), ["games", "games", "sets", "setsp", "gamesp", "set", "set", "win", null, null], "what each series is");
eq([L.isTennis("KXATPMATCH-1-A"), L.isTennis("KXITFSETWINNER-1"), L.isTennis("KXT20MATCH-1"), L.isTennis("KXNBAGAME-1")], [true, true, false, false], "tennis tickers");

// ---------- matches ----------
const c = L.milestones(F.milestones), [uso, six, oki, dbl] = c;
eq(c.map((x) => [x.info.tour, x.ser.tier, x.info.comp, x.info.rnd, x.info.bo, x.info.dbl, x.info.women]), [["ATP", 0, "US Open", "Round of 32", 5, false, false], ["Exhibitions", 0, "Six Kings Slam", "Semifinals", 3, false, false], ["ITF", 2, "M25 Bali", "Qualifying", 3, false, false], ["Doubles", 0, "Paris", "Final", 3, true, false]], "tours, rounds");
eq([new Date(uso.at).toISOString(), uso.ev, uso.related.length], ["2026-09-06T02:10:00.000Z", "KXATPMATCH-26SEP05MENTIE", 10], "start, and every event of the match");
eq(L.namesOf(uso, F.uso["KXATPMATCH-26SEP05MENTIE"]), { home: "Jakub Mensik", away: "Learner Tien" }, "the listed first player comes first");
eq(L.milestones([{ ...F.milestones[0], details: { main_game_event_ticker: "KXTTMATCH-1" }, related_event_tickers: ["KXTTMATCH-1"] }]), [], "table tennis isn't tennis");
const X = (tier: number, h: number, vol: number, on = false) => ({ tier, at: h * 3600e3, vol, on }), pick = (l: any[], caps = [0, 1, 2]) => L.choose(l, 0, caps).map((x) => x.vol);
eq(pick([X(0, 70, 1), X(0, 80, 2), X(1, 10, 3), X(1, 10, 9), X(2, 5, 4), X(2, 5, 6), X(2, 5, 5), X(2, 20, 99)]), [1, 9, 6, 5], "every tour match soon, the most traded of the rest");
eq(pick([X(2, 5, 4, true), X(2, 5, 6), X(2, 5, 5)]), [4, 6], "a match on the board stays and counts");

// ---------- Kalshi picks ----------
const M = { id: 7, home: "Jakub Mensik", away: "Learner Tien", info: uso.info }, all = Object.values(F.uso).flat() as any[], short = (r: any) => [r.market_key, r.label, r.point, r.price, r.side];
// the markets as they'd be before the match: open, and priced
const live = (list: any[], bid: number, ask: number) => list.map((m) => ({ ...m, status: "active", result: "", yes_bid_dollars: String(bid), yes_ask_dollars: String(ask), no_bid_dollars: String(L.twoPx(bid, ask).no.bid), no_ask_dollars: String(L.twoPx(bid, ask).no.ask) }));
const at = (e: string, bid = 0.48, ask = 0.5) => L.preRows(M, L.kalshiQuotes(M, live(all.filter((m) => m.event_ticker === e + "-26SEP05MENTIE" || m.event_ticker.startsWith(e + "-26SEP05MENTIE-")), bid, ask)), "Kalshi", "t").map(short);
eq(at("KXATPMATCH"), [["h2h", "Learner Tien", null, 2, "yes"], ["h2h", "Jakub Mensik", null, 2, "yes"]], "match winner");
eq(at("KXATPSETWINNER").map((r) => r.slice(0, 2)), [["set1_winner", "Learner Tien"], ["set1_winner", "Jakub Mensik"], ["set2_winner", "Learner Tien"], ["set2_winner", "Jakub Mensik"]], "set winners");
eq(at("KXATPEXACTMATCH", 0.15, 0.17).map((r) => r[1]), ["Learner Tien 3–2", "Learner Tien 3–1", "Learner Tien 3–0", "Jakub Mensik 3–2", "Jakub Mensik 3–1", "Jakub Mensik 3–0"], "set scores");
eq(at("KXATPTOTALSETS"), [["total_sets", "Over", 4.5, 2, "yes"], ["total_sets", "Under", 4.5, 1.9231, "no"], ["total_sets", "Over", 3.5, 2, "yes"], ["total_sets", "Under", 3.5, 1.9231, "no"]], "total sets");
eq(at("KXATPSSPREAD").map((r) => r.slice(0, 3)), [["set_spreads", "Learner Tien", -1.5], ["set_spreads", "Jakub Mensik", 1.5], ["set_spreads", "Jakub Mensik", -1.5], ["set_spreads", "Learner Tien", 1.5]], "set handicap: a No is the other player with a start");
eq(at("KXATPGSPREAD").slice(0, 2).map((r) => r.slice(0, 3)), [["game_spreads", "Learner Tien", -6.5], ["game_spreads", "Jakub Mensik", 6.5]], "games handicap");
eq(at("KXATPGTOTAL").map((r) => r[2]), [43.5, 43.5, 38.5, 38.5, 33.5, 33.5], "every line of total games");
eq([at("KXATPMATCH", 0.4, 0.58).length, at("KXATPGTOTAL", 0.3, 0.5).length, at("KXATPGTOTAL", 0, 0.05).length], [0, 0, 0], "too wide, or nobody buying: not offered");
const fav = live(all.filter((m) => m.event_ticker.startsWith("KXATPMATCH")), 0.97, 0.98).map((m) => (m.yes_sub_title === "Jakub Mensik" ? { ...m, yes_bid_dollars: "0.03", yes_ask_dollars: "0.04" } : m));
eq([L.preRows(M, L.kalshiQuotes(M, fav), "Kalshi", "t").map(short), L.winAsks(M, L.kalshiQuotes(M, fav))], [[["h2h", "Jakub Mensik", null, 25, "yes"]], [0.04, 0.98]], "a big favourite: only the outsider is for sale");
const S6 = { id: 8, ...L.namesOf(six, F.six)!, info: six.info };
eq([S6.home, L.preRows(S6, L.kalshiQuotes(S6, F.six), "Kalshi", "t").length > 3], ["Carlos Alcaraz", true], "real open markets");
const lv = L.liveRows(M, L.kalshiQuotes(M, live(all.filter((m) => m.event_ticker.startsWith("KXATPSSPREAD")), 0.2, 0.4)), "kalshi", "t")[0];
eq([lv.market_key, lv.sel_key, lv.grp, lv.price, lv.bid, lv.active], ["live", "live:KXATPSSPREAD-26SEP05MENTIE-TIE2:yes", "Game|Set handicap", 2.5, 0.2, false], "in-game: kept, but off while the gap is wide");
eq(L.liveRows(M, L.kalshiQuotes(M, live(all.filter((m) => m.event_ticker.endsWith("-2")), 0.6, 0.62)), "kalshi", "t").map((r) => [r.label, r.grp, r.active]), [["Learner Tien", "Game|Set 2 winner", true], ["Jakub Mensik", "Game|Set 2 winner", true]], "in-game set winner");

// ---------- Polymarket picks ----------
const [pm, itf, pd] = F.poly as any[], P = { id: 9, home: "Marat Sharipov", away: "Hiroki Moriya" }, px = (e: any) => new Map(e.markets.map((m: any) => [m.id, { bid: 0.48, ask: 0.5 }])) as any, opened = (e: any) => e.markets.map((m: any) => ({ ...m, closed: false, acceptingOrders: true }));
const pr = L.preRows(P, L.polyQuotes(P, opened(pm), px(pm)), "Polymarket", "t").map(short);
eq([...new Set(pr.map((r) => r[0]))], ["h2h", "set1_winner", "set2_winner", "total_sets", "total_games", "set_spreads"].concat(pr.some((r) => r[0] === "game_spreads") ? ["game_spreads"] : []), "every market type");
eq(pr.slice(0, 2), [["h2h", "Hiroki Moriya", null, 2, "yes"], ["h2h", "Marat Sharipov", null, 1.9231, "no"]], "our names, whichever comes first there");
eq(pr.filter((r) => r[0] === "set_spreads").slice(0, 2).map((r) => r.slice(0, 3)), [["set_spreads", "Hiroki Moriya", -1.5], ["set_spreads", "Marat Sharipov", 1.5]], "set handicap");
const D = { id: 1, home: "Maria Sanchez / Anna Zaytseva", away: "Weronika Kubka / Justina Mikulskyte" }, dk = [...new Set(L.polyQuotes(D, opened(pd), px(pd)).flatMap((q) => q.picks.map((p) => p.key)))];
eq(["h2h", "set1_games", "set2_games", "total_games"].map((k) => dk.includes(k)), [true, true, true, true], "doubles, with games in a set");
eq(L.polyQuotes(P, opened(pm), new Map()).some((q) => q.open), false, "no order book, no price");
eq(L.polyPicks(P, { sportsMarketType: "moneyline", outcomes: '["Someone Else","Hiroki Moriya"]' }), [], "another match's names are never used");

// ---------- scores ----------
const us = L.kalshiScore((F.live as any)[uso.ml], uso.info.hid)!;
eq([us.st, us.win, us.how, L.scoreText(us, us.win), L.setsWon(us, true)], ["post", "a", "", "6–3, 1–6, 6–7 (2), 6–3, 6–4", { h: 2, a: 3 }], "a finished match, the winner's games first");
const ok = L.kalshiScore((F.live as any)[oki.ml], oki.info.hid)!; eq([ok.st, ok.win, ok.h[0], ok.pts != null, L.setsWon(ok)], ["in", null, [7, 7], true, { h: 1, a: 0 }], "a match in progress: the set being played counts for nobody");
eq(L.kalshiScore((F.live as any)[oki.ml], oki.info.aid)!.h[0], [6, 2], "from the other side");
eq([L.kalshiScore((F.live as any).retired, "x")!.how, L.kalshiScore((F.live as any).cancelled, "x")!.how, L.kalshiScore((F.live as any)[six.ml], six.info.hid)!.st, L.kalshiScore(null, "x")], ["ret", "off", "pre", null], "retired, called off, not started");
const ps = L.polyScore(itf, false)!; eq([ps.st, ps.h[0], ps.a[0], ps.srv != null], ["in", [7, 7], [6, 2], true], "Polymarket's score"); eq([L.polyScore(itf, true)!.h[0], L.polyScore(pm, false)!.st], [[6, 2], "post"], "turned round; finished");
const es = L.espnMatches(F.espn, "WTA"), f = es[0]; eq([f.comp, f.rnd, f.home, f.away, L.scoreText(f.score, "h"), f.score.win], ["Open BLS de Limoges", "Final", "Ekaterina Alexandrova", "Joanna Garland", "7–6 (5), 4–6, 6–3", "h"], "ESPN's");
eq(L.espnFor({ home: "Joanna Garland", away: "E. Alexandrova", commence_time: "2026-12-20T14:55:00Z" }, es)?.id, f.id, "ESPN's match for ours");

// ---------- results ----------
eq(["GTOTAL-26SEP05MENTIE-44", "PMATCH-26SEP05MENTIE-TIE", "PMATCH-26SEP05MENTIE-MEN"].map((t) => { const m = all.find((x) => x.ticker.endsWith(t)); return [L.kalshiResult(m, "yes"), L.kalshiResult(m, "no")]; }), [["won", "lost"], ["won", "lost"], ["lost", "won"]], "Kalshi's results");
eq([["finalized", "scalar"], ["active", ""], ["determined", "yes"]].map(([status, result]) => L.kalshiResult({ status, result }, "yes")), ["void", null, null], "a fair price is a refund; undecided waits");
const [w1] = pm.markets; eq([L.polyResult(w1, "yes"), L.polyResult(w1, "no"), L.polyResult({ ...w1, resolutionStatus: "proposed" }, "yes"), L.polyResult({ ...w1, outcomePrices: '["0.32","0.68"]' }, "yes"), L.polyResult({ ...w1, closed: false }, "no")], ["lost", "won", null, "void", null], "Polymarket's results: only once resolved");
// our own grading of sportsbook picks gives the answers Kalshi settled the same bets with
const B = (k: string, l: string, p: number | null, s: any = us) => L.bookResult({ market_key: k, label: l, point: p }, M, s);
for (const mk of all) { const o = L.kalshiPicks(M, mk)[0]; if (o && ["h2h", "total_games", "game_spreads"].includes(o.key)) eq(B(o.key, o.label, o.point), L.kalshiResult(mk, "yes"), `graded like Kalshi: ${mk.ticker}`); }
eq([B("total_games", "Over", 48), B("h2h", "Learner Tien", null, { ...us, how: "ret" }), B("total_games", "Over", 20.5, { ...us, how: "ret" }), B("h2h", "Learner Tien", null, { ...us, how: "off" }), B("h2h", "Learner Tien", null, { ...us, st: "in" })], ["void", "won", "void", "void", null], "on the line, retired, called off, still on");

// ---------- sportsbooks: made up in the format the-odds-api.com documents (its key isn't available to tests) ----------
const now = Date.parse("2027-01-04T10:00:00Z"), bk = (key: string, title: string, markets: any[], mins = 5) => ({ key, title, last_update: new Date(now - mins * 60e3).toISOString(), markets });
const ev = { bookmakers: [bk("fanduel", "FanDuel", [{ key: "h2h", outcomes: [{ name: "Learner Tien", price: 1.8 }, { name: "Jakub Mensik", price: 2.05 }] }, { key: "totals", outcomes: [{ name: "Over", price: 1.9, point: 22.5 }, { name: "Under", price: 1.9, point: 22.5 }] }]),
  bk("draftkings", "DraftKings", [{ key: "h2h", outcomes: [{ name: "Learner Tien", price: 1.77 }] }, { key: "spreads", outcomes: [{ name: "Learner Tien", price: 1.95, point: -2.5 }, { name: "Jakub Mensik", price: 1.87, point: 2.5 }] }]), bk("someone", "Unknown", [{ key: "h2h", outcomes: [] }])] };
eq(L.bookRows(M, ev, ["h2h", "game_spreads", "total_games"], "t", now).map((r) => [r.market_key, r.label, r.point, r.price, r.book]), [["h2h", "Learner Tien", null, 1.8, "FanDuel"], ["h2h", "Jakub Mensik", null, 2.05, "FanDuel"], ["game_spreads", "Learner Tien", -2.5, 1.95, "DraftKings"], ["game_spreads", "Jakub Mensik", 2.5, 1.87, "DraftKings"], ["total_games", "Over", 22.5, 1.9, "FanDuel"], ["total_games", "Under", 22.5, 1.9, "FanDuel"]], "one book for both sides, the first that has them");
eq([L.bookRows(M, ev, ["total_games"], "t", now).length, L.bookRows(M, ev, ["h2h"], "t", now + 7 * 3600e3).length], [2, 0], "only what's asked for, and nothing stale");

// ---------- futures ----------
eq([titleName({ title: "Australian Open Women's Singles Winner" }), titleName({ title: "Brisbane International" })], ["Australian Open women's singles winner", "Brisbane International winner"], "titles");
const named = (n: string, type: string, ev: any) => TENNIS.find((s) => s.name === n && s.type === type)!.named!(ev);
eq([named("no1-m", "rank", { event_ticker: "KXATP1RANK-26DEC31" }), named("m", "slam", { event_ticker: "KXATPGRANDSLAM-27" }), named("h2h-m", "rank", { event_ticker: "KXATPRANKH2H-27DEC31RUUNAK", markets: [{ yes_sub_title: "Casper Ruud" }, { yes_sub_title: "Brandon Nakashima" }] }), named("no1-w-next", "rank", { title: "2027 WTA Year-End No. 1" })],
  ["Men's year-end No. 1, 2026", "To win a men's Grand Slam in 2027", "Higher ranked at the end of 2027: Brandon Nakashima or Casper Ruud", "Women's year-end No. 1, 2027"], "futures titles");
eq(dbl.ser.dbl, true, "doubles"); done();
