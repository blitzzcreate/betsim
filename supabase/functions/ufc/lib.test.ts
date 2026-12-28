// deno run --allow-read supabase/functions/ufc/lib.test.ts   (the fixtures are real answers from Kalshi, Polymarket and ESPN, trimmed)
import * as L from "./lib.ts";
const eq = (a: any, b: any, w: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.log("FAIL", w, JSON.stringify(a), "want", JSON.stringify(b)); bad++; } else n++; }; let bad = 0, n = 0;
const J = (f: string) => JSON.parse(Deno.readTextFileSync(new URL(`./fixtures/${f}.json`, import.meta.url))), K = J("kalshi"), P = J("polymarket"), E = J("espn"), O = J("odds");
const by = (l: any[]) => { const m = new Map<string, any[]>(); for (const x of l) (m.get(x.event_ticker) ?? m.set(x.event_ticker, []).get(x.event_ticker)!).push(x); return m; };
const of = (l: any[], code: string) => l.filter((x) => L.codeOf(x.event_ticker) === code);

// names
for (const [a, b, w] of [["JunYong Park", "Jun Yong Park", 3], ["Khalil Rountree", "Khalil Rountree Jr.", 3], ["Mateusz Rębecki", "Mateusz Rebecki", 3], ["Song Yadong", "Yadong Song", 2], ["Ian Garry", "Ian Machado Garry", 2], ["Muhammad Mokaev", "Muhammed Mokaev", 1], ["Bruno Silva", "Jean Silva", 0], ["Bruno Silva", "Bruno Silva", 3], ["", "TBA", 0]] as const) eq(L.sim(a, b), w, `${a} / ${b}`);
const M = { home: "Charles Oliveira", away: "Diego Lopes" };
eq(L.pair(M, ["Diego Lopes", "Charles Oliveira"]), { "Diego Lopes": "Diego Lopes", "Charles Oliveira": "Charles Oliveira" }, "either order");
eq([L.pair(M, ["Charles Oliveira", "Max Holloway"]), L.pair(M, ["Charles Oliveira"])], [null, null], "a replacement opponent is another fight");

// ESPN's cards
const bouts = L.cards(E), who = (s: string) => bouts.find((b) => b.h.s === s || b.a.s === s)!, oli = who("Oliveira"), pad = who("Padilla"), taf = who("Tafa");
eq(bouts.length, 6, "a fight without its fighters named is left out");
eq([oli.card, oli.seg, oli.ord, oli.rds, oli.wt, oli.h.a, oli.a.r.split("-").length], ["UFC 335: Oliveira vs. Lopes", "main", 0, 5, "Lightweight", "OLI", 2], "the main event");
eq([pad.seg, taf.seg, bouts.filter((b) => b.card.includes("Garcia")).map((b) => b.seg)], ["pre", "pre", ["pre", "main", "main"]], "parts of the card");
eq([oli.done, oli.win, oli.how, oli.per, oli.clk, L.resultNote(oli)], [true, "away", "KO or TKO", 1, "0:58", "Diego Lopes won by KO or TKO in round 1, 0:58"], "a finished fight");
eq([pad.win, pad.how, L.resultNote(pad)], [null, null, "No winner: a draw or no contest"], "a no contest");
const fight = (b: L.Bout, id = 1): L.Fight => ({ id, home: b.h.n, away: b.a.n, commence_time: b.at, info: L.infoOf(b) }), F = fight(oli), later = (h: number) => ({ ...F, commence_time: new Date(Date.parse(F.commence_time) - h * 3600e3).toISOString() });
eq([L.boutFor(later(24), bouts)?.id, L.boutFor(later(72), bouts)], [oli.id, null], "a day's move is the same fight, a longer one is not");
eq([L.boutFor({ ...F, info: { t: { h: F.info.t.h, a: { id: "1" } } } }, bouts), L.flipped({ ...F, info: L.infoOf(oli, true) }, oli), L.flipped(F, oli)], [null, true, false], "a new opponent; the two swapped round");
eq(L.same({ a: 1, b: { c: 2, d: [1, 2] } }, { b: { d: [1, 2], c: 2 }, a: 1 }), true, "key order doesn't matter");

// Kalshi, two hours before the card
const open = by(K.open); F.kalshi = L.kalshiFor(F, open);
eq([F.kalshi, L.kalshiFor(fight(pad), open), L.kalshiFor(fight(taf), open)], ["26DEC12OLILOP", "26DEC12PADHOO", null], "finding the fight");
const kr = L.rowsOf(L.kalshiPicks(F, of(K.open, F.kalshi!)), F, "Kalshi", "t"), k = (key: string) => kr.filter((r) => r.market_key === key).map((r) => [r.label, r.price, r.side]);
eq(k("h2h"), [["Charles Oliveira", 1.6949, "yes"], ["Diego Lopes", 2.381, "yes"]], "winner");
eq(k("win_method").map((r) => r[0]), ["Charles Oliveira by submission", "Charles Oliveira by KO, TKO or disqualification", "Charles Oliveira by decision", "Diego Lopes by submission", "Diego Lopes by KO, TKO or disqualification", "Diego Lopes by decision"], "method (the 2 cent draw is not offered)");
eq(k("go_distance"), [["Goes the distance", 3.125, "yes"], ["Doesn’t go the distance", 1.4493, "no"]], "distance");
eq(k("ends_before").slice(-2), [["Ends before round 2", 3.5714, "yes"], ["Reaches round 2", 1.3514, "no"]], "rounds");
eq([k("win_round").length, k("win_round")[0][0]], [10, "Decision, draw or no contest"], "winning round (Lopes in round 5 costs 2 cents)");
eq([new Set(kr.map((r) => r.sel_key)).size, kr.every((r) => r.ext && r.book === "Kalshi" && r.price >= 1 / 0.97 && r.price <= 1 / 0.03 + 1e-3)], [kr.length, true], "no pick twice, all between 3 and 97 cents");
const sus = { ...F, home: "Baisangur Susurkaev", away: "Damian Pinas" };
eq(L.rowsOf(L.kalshiPicks(sus, of(K.open, "26DEC12SUSPIN")), sus, "Kalshi", "t"), [], "49 and 73 cents for the two sides: not a price");

// Kalshi, during the fight
const lv = L.liveRows(F, K.fight, "t"), lg = (g: string) => lv.filter((r) => r.grp === `Game|${g}`);
eq(lg("Winner").map((r) => [r.label, r.price, r.bid, r.side, r.active, r.ord]), [["Charles Oliveira", 1.6949, 0.58, "yes", true, 0], ["Diego Lopes", 2.381, 0.41, "yes", true, 2]], "live winner");
eq([lg("Goes the distance").map((r) => r.label), lg("When it ends").length, lg("Method of victory").filter((r) => !r.active).map((r) => r.label)], [["Goes the distance", "Doesn’t go the distance"], 8, ["Draw or no contest"]], "live markets");
eq(L.liveRows(F, [{ ...K.fight[0], yes_bid_dollars: "0.4000", yes_ask_dollars: "0.5900" }], "t").map((r) => r.active), [false], "nobody buying near the price: not offered");

// Kalshi's results
const sr = (code: string, sub: RegExp, side = "yes") => L.kalshiResult(of(K.settled, code).find((x) => sub.test(x.ticker)), side);
eq([sr("26DEC12OLILOP", /FIGHT.*LOP$/), sr("26DEC12OLILOP", /FIGHT.*OLI$/), sr("26DEC12OLILOP", /MOV.*LOPKOTKODQ/), sr("26DEC12OLILOP", /ROUNDS.*-2$/), sr("26DEC12OLILOP", /ROUNDS.*-2$/, "no"), sr("26DEC12OLILOP", /DIST$/)], ["won", "lost", "won", "won", "lost", "lost"], "Lopes by TKO in round 1");
eq([sr("26DEC12PADHOO", /FIGHT.*PAD$/), sr("26DEC12PADHOO", /FIGHT.*HOO$/), sr("26DEC12PADHOO", /MOV.*DRAW/), sr("26DEC12PADHOO", /MOV.*PADSUB/), sr("26DEC12SUSPIN", /SUS$/)], ["void", "void", "won", "lost", "void"], "a no contest refunds the winner and pays the no-contest pick; a cancelled fight is refunded");

// Polymarket (made-up quotes on real markets)
const quote = (e: any, q: Record<string, [number, number]>) => ({ ...e, markets: e.markets.map((m: any) => { const x = q[m.groupItemTitle] ?? [0.4, 0.42]; return { ...m, closed: false, active: true, acceptingOrders: true, bestBid: x[0], bestAsk: x[1] }; }) });
const T = fight(taf), pe = quote(P.events.find((e: any) => /tafa/i.test(e.title)), { "Junior Tafa vs. Quentin Pasley": [0.23, 0.24], "O/U 0.5 Rounds": [0.7, 0.71], "O/U 1.5 Rounds": [0.48, 0.5], "O/U 2.5 Rounds": [0.1, 0.3], "Tafa in Round 3": [0.01, 0.06] }), pr = L.rowsOf(L.polyPicks(T, pe), T, "Polymarket", "t"), p = (key: string) => pr.filter((r) => r.market_key === key).map((r) => [r.label, r.point, r.price, r.side]);
eq([L.polyFor(T, P.events)?.slug, L.polyFor(F, P.events)], ["ufc-jun4-quepas-2026-12-12", null], "finding the event");
eq(p("h2h"), [["Junior Tafa", null, 4.1667, "yes"], ["Quentin Pasley", null, 1.2987, "no"]], "one market, both fighters");
eq([p("totals"), p("alternate_totals").map((r) => r[1])], [[["Over", 1.5, 2, "yes"], ["Under", 1.5, 1.9231, "no"]], [0.5, 1.5, 0.5, 1.5]], "rounds: the line nearest even, and the others that are fairly priced");
eq([p("win_method").map((r) => r[0]), p("fight_method").map((r) => r[0])], [["Junior Tafa by KO or TKO", "Quentin Pasley by KO or TKO"], ["Ends by KO or TKO", "Ends by submission", "Ends by decision"]], "methods in Polymarket's own terms (a disqualification doesn't count)");
eq([p("win_round").length, p("win_round").at(-1)![0], p("ends_before").map((r) => r[0])], [6, "Decision or draw", ["Ends before round 2", "Reaches round 2", "Ends before round 3", "Reaches round 3"]], "rounds (Tafa in round 3: nobody buying near 6 cents)");
eq(L.rowsOf(L.polyPicks(T, P.events[0]), T, "Polymarket", "t"), [], "closed markets have no price");
const nc = P.events.find((e: any) => /Padilla/.test(e.title)).markets, pm = (e: any, t: string) => e.find((m: any) => m.groupItemTitle === t), at = Date.parse("2026-12-14T00:00:00Z"), tm = P.events.find((e: any) => /tafa/i.test(e.title)).markets;
eq([L.polyResult(nc[0], "yes", at), L.polyResult(pm(nc, "O/U 0.5 Rounds"), "yes", at), L.polyResult(pm(nc, "O/U 0.5 Rounds"), "no", at)], ["void", "won", "lost"], "a no contest: 50-50 is a refund, a total already decided stands");
eq([L.polyResult(tm[0], "yes"), L.polyResult(tm[0], "no")], ["won", "lost"], "Tafa won");
eq([L.polyResult({ closed: true, outcomePrices: '["0.5","0.5"]', closedTime: new Date(at - 3600e3).toISOString() }, "yes", at), L.polyResult({ closed: true, outcomePrices: '["0.9995","0.0005"]' }, "yes", at), L.polyResult({ closed: false, outcomePrices: '["1","0"]' }, "yes", at)], [null, null, null], "closed isn't decided");

// the sportsbooks (the odds feed's documented format; made-up prices)
const S = fight(who("Spann")), ev = L.eventFor(S, O.events), now = Date.parse(O.at), br = L.bookRows(S, ev, ["h2h", "totals"], ["draftkings", "fanduel"], "t", now);
eq(br.map((r) => [r.market_key, r.label, r.point, r.price, r.book]), [["h2h", "Louie Sutherland", null, 2.4, "FanDuel"], ["h2h", "Ryan Spann", null, 1.6, "FanDuel"], ["totals", "Over", 1.5, 2.1, "DraftKings"], ["totals", "Under", 1.5, 1.74, "DraftKings"]], "the first book with a fresh price on both sides");
eq([L.eventFor(F, O.events), L.bookRows(S, ev, ["h2h"], ["draftkings", "fanduel"], "t", now + 864e5)], [null, []], "not listed; old prices");
const R = (key: string, label: string, point: number | null, b: L.Bout, m = F) => L.bookResult({ market_key: key, label, point }, m, b);
eq([R("h2h", M.away, null, oli), R("h2h", M.home, null, oli), R("totals", "Under", 1.5, oli), R("totals", "Over", 0.5, oli)], ["won", "lost", "won", "lost"], "0:58 of round 1");
const dec = { ...oli, per: 3, clk: "5:00", rds: 3, win: "home" as const };
eq([R("totals", "Over", 2.5, dec), R("totals", "Over", 1.5, { ...dec, per: 2, clk: "2:31" }), R("totals", "Over", 1.5, { ...dec, per: 2, clk: "2:30" }), R("totals", "Under", 1.5, { ...dec, per: 2, clk: "2:29" })], ["won", "won", "void", "won"], "half a round is 2:30");
eq([R("h2h", M.home, null, { ...dec, win: null }), R("totals", "Over", 2.5, { ...dec, win: null }), R("totals", "Over", 1.5, pad), R("h2h", M.home, null, { ...dec, done: false })], ["void", "won", "void", null], "a draw, a no contest, a fight still on");
eq(L.bookResult({ market_key: "h2h", label: M.away, point: null }, F, oli, true), "lost", "the two swapped round");
console.log(n, "passed", bad, "failed"); if (bad) Deno.exit(1);
