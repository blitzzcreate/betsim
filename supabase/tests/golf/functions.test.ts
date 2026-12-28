// The golf function start to finish on the real RSM Classic (fixtures.json), against tables in memory: on the board, priced, bet on, live, graded.
//   deno run --allow-env --import-map=supabase/tests/golf/import_map.json supabase/tests/golf/functions.test.ts
import { tables, writes } from "./db.ts";
import { done, eq } from "../check.ts";
import X from "./fixtures.json" with { type: "json" };
for (const k of ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]) Deno.env.set(k, "http://db.test"); Deno.env.set("ODDS_API_KEY", "secret-key");
const F = X as any, Real = Date; let now = Real.parse("2026-11-18T18:01:00Z"), mks: any[] = F.pre, board: any, poly: any[] = [], down: RegExp | null = null, odds: any = [], paid = 0;
(globalThis as any).Date = class extends Real { constructor(...a: any[]) { a.length ? super(...(a as [any])) : super(now); } static override now() { return now; } };
const st = globalThis.setTimeout; (globalThis as any).setTimeout = (f: any, _ms: number, ...a: any[]) => st(f, 0, ...a); // no waiting between calls
globalThis.fetch = ((u: any) => {
  const url = new URL(String(u)), p = url.searchParams; if (down?.test(String(u))) return Promise.resolve(new Response("", { status: 400 })); let r: any = {};
  if (url.host.includes("kalshi")) { const s = p.get("series_ticker"), t = p.get("tickers")?.split(","); r = { cursor: "", markets: s ? mks.filter((m) => m.ticker.startsWith(s + "-") && m.status === "active") : mks.filter((m) => t?.includes(m.ticker)) }; }
  else if (url.host.includes("gamma")) r = url.pathname.startsWith("/markets/") ? poly.flatMap((e) => e.markets).find((m) => m.id === url.pathname.split("/")[2]) : poly;
  else if (url.host.includes("the-odds-api")) { if (url.pathname.endsWith("/sports")) r = [{ key: "golf_us_open_winner", active: true, has_outrights: true }]; else { paid++; return Promise.resolve(Response.json(odds, { headers: { "x-requests-last": "1", "x-requests-remaining": "90000" } })); } }
  else if (url.pathname.endsWith("/leaderboard")) r = board; else r = { events: url.pathname.includes("/pga/") ? [{ id: "401850981", name: "The RSM Classic", date: "2026-11-19T05:00Z", endDate: "2026-11-23T05:00Z" }] : [] };
  return Promise.resolve(Response.json(r));
}) as typeof fetch;
// ESPN's response as it is before play: the same one without scores
const early = () => { const d = structuredClone(F.espn), e = d.events[0], c = e.competitions[0]; e.status.type = { state: "pre", name: "STATUS_SCHEDULED" }; c.status = { period: 0, type: { state: "pre" } }; delete e.winner; for (const x of c.competitors) { x.linescores = x.linescores.slice(0, 1).map((l: any) => ({ period: 1, teeTime: l.teeTime })); x.status = { type: { state: "pre" } }; } return d; };
const playing = () => { const d = structuredClone(F.espn), e = d.events[0]; e.status.type = { state: "in", name: "STATUS_IN_PROGRESS" }; e.competitions[0].status = { period: 3, type: { state: "in", detail: "Round 3 - Play Complete" } }; delete e.winner; return d; };
let h: any; Object.defineProperty(Deno, "serve", { value: (f: any) => { h = f; }, configurable: true, writable: true }); await import("../../functions/golf/index.ts");
const run = async (action: string, x: any = {}) => (await h(new Request("http://fn.test", { method: "POST", body: JSON.stringify({ action, ...x }) }))).json();
const pick = (k: string, p: string | null, l: string) => tables.outcomes.find((o) => o.market_key === k && o.player === p && o.label === l && !String(o.sel_key).startsWith("pm:"))!, bet = (o: any) => (tables.bets ??= []).push({ id: tables.bets.length + 1, match_id: o.match_id, outcome_id: o.id, market_key: o.market_key, status: "pending" });

// Wednesday: on the board, once, with Polymarket's round leaders next to Kalshi's prices
board = early(); poly = [{ title: "PGA Tour: The RSM Classic First Round Leader", endDate: "2026-11-22T00:00:00Z", markets: ["Brian Harman", "Benjamin James"].map((n, i) => ({ id: "9" + i, active: true, closed: false, acceptingOrders: true, groupItemTitle: n, bestAsk: .05, bestBid: .04 })) }];
const a = await run("sync"), m = tables.matches[0]; eq([a.ok, a.added, m.home, m.away, m.kalshi, m.external_id, m.info.kind, m.info.tee], [true, 1, "The RSM Classic", "PGA Tour", "THRC26", "golf:pga/401850981", "field", true], "the tournament goes on the board");
eq(m.commence_time, board.events[0].competitions[0].competitors.map((c: any) => new Real(c.linescores[0].teeTime).toISOString()).sort()[0], "betting closes at the first tee time");
eq(tables.outcomes.filter((o) => o.market_key === "golf_r1_lead").map((o) => [o.book, o.ext, o.price]), [["Polymarket", "pm:90", 20], ["Polymarket", "pm:91", 20]], "round leaders from Polymarket");
const n0 = writes.outcomes; const b = await run("sync"); eq([b.added, b.written, b.pulled, tables.matches.length, writes.outcomes], [0, 0, 0, 1, n0], "running again writes nothing");
down = /KXPGATOP10/; const c = await run("sync"); eq([c.ok, c.pulled, c.errors.length], [true, 0, 1], "a series that can't be read keeps its picks"); down = /gamma/; eq((await run("sync")).pulled, 0, "so does Polymarket"); down = null;

// bets, then Saturday night
const B = { win: pick("golf_winner", "Michael Thorbjornsen", "to win"), penge: pick("golf_top10", "Marco Penge", "top 10"), cut: pick("golf_cut", "Harry Hall", "to make the cut"), miss: pick("golf_cut", "Zachary Bauchou", "to miss the cut"), yu: pick("golf_top20", "Kevin Yu", "top 20"), lead: tables.outcomes.find((o) => o.ext === "pm:90")! };
eq(Object.entries(B).filter(([, o]) => !o).map(([k]) => k), [], "every pick was on sale"); for (const o of Object.values(B)) bet(o);
now = Real.parse("2026-11-22T03:01:00Z"); mks = F.r3; board = playing(); const v = await run("live");
eq([v.ok, tables.outcomes.some((o) => o.market_key === "live" && o.active && o.label === "to win" && o.player === "Michael Thorbjornsen"), tables.matches[0].info.detail, tables.matches[0].info.lead.length, tables.golf_board[0].names["Zachary Bauchou"]], [true, true, "Round 3 · finished", 5, "Zach Bauchou"], "live prices, the leaders and the names");
const n1 = tables.outcomes.filter((o) => o.market_key === "live").length; eq([(await run("live")).written, tables.outcomes.filter((o) => o.market_key === "live").length], [0, n1], "only what moves is written");

// the end: Kalshi's and Polymarket's own results
mks = F.final; board = F.espn; now = Real.parse("2026-11-23T20:01:00Z"); Object.assign(poly[0].markets[0], { closed: true, active: true, outcomePrices: '["0","1"]', umaResolutionStatus: "resolved" });
await run("live"); const g = await run("sync"); eq(tables.bets.map((x) => x.status), ["lost", "won", "won", "won", "void", "lost"], "graded: Penge won it, Yu never teed off and is refunded, Bauchou missed the cut");
eq([g.graded, tables.matches[0].status, tables.matches[0].info.state, tables.matches[0].info.winner, tables.outcomes.some((o) => o.active)], [6, "open", "post", "Marco Penge", false], "the final leaderboard stays up, with nothing on sale");
now += 21 * 3600e3; await run("sync"); eq(tables.matches[0].status, "settled", "and comes down the next day");

// called off before it starts: every stake goes back
for (const k of Object.keys(tables)) delete tables[k]; now = Real.parse("2026-11-18T18:01:00Z"); mks = F.pre; poly = []; board = early(); await run("sync"); bet(pick("golf_winner", "Benjamin James", "to win")); board.events[0].status.type.name = "STATUS_CANCELED"; await run("sync");
eq([tables.bets[0].status, tables.matches[0].status, tables.outcomes.some((o) => o.active)], ["void", "void", false], "a cancelled tournament is refunded");

// a major only the sportsbooks list
for (const k of Object.keys(tables)) delete tables[k]; now = Real.parse("2027-01-10T12:00:00Z"); const names = ["Marco Penge", "Scottie Scheffler", ...Array.from({ length: 20 }, (_, i) => `Golfer ${i}`)];
odds = [{ id: "ev1", commence_time: "2027-06-17T11:00:00Z", bookmakers: [{ key: "draftkings", title: "DraftKings", last_update: "2027-01-10T11:00:00Z", markets: [{ key: "outrights", outcomes: names.map((name, i) => ({ name, price: 5 + i })) }] }] }];
const f1 = await run("feed"); eq([f1.credits, f1.majors, tables.matches[0].home, tables.matches[0].sport_key, tables.outcomes.length, tables.outcomes[0].book], [1, { masters: "not listed", pgachamp: "not listed", usopen: 22, theopen: "not listed" }, "US Open winner", "golf_us_open_winner", 22, "DraftKings"], "one credit for the one major in season");
tables.matches.push({ id: 99, source: "futures", status: "open", sport_key: "golfx:major:usopen" }); eq([(await run("feed")).majors.usopen, paid, tables.outcomes.some((o) => o.active)], ["on Kalshi", 1, false], "once Kalshi lists it nothing is bought and the books' prices come down");
tables.app_config = [{ key: "golf_odds_api", value: "0" }]; tables.matches.pop(); eq([(await run("feed")).majors.usopen, paid], ["off", 1], "and app_config golf_odds_api = 0 turns it off");
done();
