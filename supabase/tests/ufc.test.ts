// Plays the night of UFC 335 (12 Dec 2026) through the real ufc and live functions, with tables in memory and Kalshi's, Polymarket's and
// ESPN's real answers from supabase/functions/ufc/fixtures. Checks what goes on the board, what comes off it, and how each bet ends.
//   deno run --allow-env --allow-read --import-map=supabase/tests/ufc_import_map.json supabase/tests/ufc.test.ts
import { calls, rpc, tables, writes } from "./ufc-db.ts";
import { done, eq } from "./check.ts";
for (const [k, v] of [["SUPABASE_URL", "http://db.test"], ["SUPABASE_SERVICE_ROLE_KEY", "test"], ["ODDS_API_KEY", "test-key"]]) Deno.env.set(k, v);
const J = (f: string) => JSON.parse(Deno.readTextFileSync(new URL(`../functions/ufc/fixtures/${f}.json`, import.meta.url))), K = J("kalshi"), P = J("polymarket"), E = J("espn"), O = J("odds");

// the clock
let now = 0; const Real = Date; const clock = (t: string) => { now = Real.parse(t); };
globalThis.Date = class extends Real { constructor(...a: any[]) { if (a.length) super(...(a as [any])); else super(now); } static now() { return now; } } as DateConstructor;

// the outside world: Kalshi's markets, Polymarket's events, ESPN's cards, and which of them are down
let kalshi: any[] = [], poly: any[] = [], espn: any = E, books: any[] = [], down = ""; const asked: string[] = [];
globalThis.fetch = ((u: string) => {
  const url = new URL(String(u)), q = url.searchParams; asked.push(url.host + url.pathname);
  if (down && url.host.includes(down)) return Promise.resolve(new Response("down", { status: 400 }));
  const say = (x: unknown, h: any = {}) => Promise.resolve(Response.json(x, { headers: h }));
  if (url.host.includes("kalshi")) { const s = q.get("series_ticker"), t = q.get("tickers")?.split(","); return say({ markets: kalshi.filter((m) => (t ? t.includes(m.ticker) : m.ticker.startsWith(s + "-") && m.status === "active")) }); }
  if (url.host.includes("polymarket")) { const id = /markets\/(\d+)/.exec(url.pathname)?.[1]; return say(id ? poly.flatMap((e) => e.markets).find((m) => m.id === id) : poly.filter((e) => e.markets.some((m: any) => !m.closed))); }
  if (url.host.includes("espn")) return say(espn);
  return say(books, { "x-requests-last": "2", "x-requests-remaining": "90000" });
}) as typeof fetch;
let handler: (r: Request) => Promise<Response>;
Object.defineProperty(Deno, "serve", { value: (h: typeof handler) => { handler = h; }, configurable: true, writable: true });
await import("../functions/ufc/index.ts"); const ufc = handler!; await import("../functions/live/index.ts"); const live = handler!;
const run = async (h: typeof handler, body: unknown = {}) => (await h(new Request("http://fn.test", { method: "POST", body: JSON.stringify(body) }))).json();
const save = (lv: boolean) => ({ p_results }: any) => { for (const r of p_results) { const o = tables.outcomes.find((x) => x.id === r.id); if (o && o.result == null && (o.market_key === "live") === lv) o.result = r.result; } return p_results.length; };
rpc.set_outcome_results = save(false); rpc.set_live_results = save(true); rpc.apply_outcome_results = () => 1; rpc.cash_claim = () => true;

// ESPN before the card: the same fights, nothing decided. A fight listed at the last moment is the replacement.
const before = (e: any, st = "pre") => ({ events: e.events.map((v: any) => ({ ...v, competitions: v.competitions.map((c: any) => ({ ...c, details: [], status: { period: 0, displayClock: "0:00", type: { state: st, name: "STATUS_SCHEDULED", completed: false } }, competitors: c.competitors.map((x: any) => ({ ...x, winner: false })) })) })) });
const quoted = (e: any) => ({ ...e, markets: e.markets.map((m: any) => ({ ...m, closed: false, active: true, acceptingOrders: true, bestBid: 0.4, bestAsk: 0.42 })) });
const m = (s: string) => tables.matches.find((x) => x.home.includes(s) || x.away.includes(s))!, on = (x: any, b?: string) => tables.outcomes.filter((o) => o.match_id === x.id && o.active && o.market_key !== "live" && (!b || o.book === b));
const pick = (x: any, key: string, label: string) => tables.outcomes.find((o) => o.match_id === x.id && o.market_key === key && o.label === label)!;
let bid = 0; const bet = (o: any, tbl = "bets") => { (tables[tbl] ??= []).push({ id: ++bid, match_id: o.match_id, outcome_id: o.id, market_key: o.market_key, status: "pending" }); return o; };

// ---------- the afternoon before ----------
clock("2026-12-12T20:00:00Z"); espn = before(E); kalshi = K.open; poly = P.events.map(quoted); tables.app_config = []; tables.bets = []; tables.parlay_legs = [];
const r1 = await run(ufc), OLI = m("Oliveira"), PAD = m("Padilla"), TAF = m("Tafa");
eq([r1.ok, tables.matches.length, m("Pinas") ?? null], [true, 3, null], "three fights with a price go up; next month's have none yet, and a fight ESPN doesn't list stays off");
eq([OLI.sport, OLI.sport_key, OLI.kalshi, OLI.league, OLI.commence_time, OLI.odds_home, OLI.odds_away, OLI.bookmaker], ["UFC", "ufc", "26DEC12OLILOP", "UFC 335: Oliveira vs. Lopes", "2026-12-13T02:00:00.000Z", 1.69, 2.38, "Kalshi"], "the main event's row");
eq([on(OLI, "Kalshi").length === on(OLI).length, on(PAD, "Kalshi").length > 20, on(TAF).every((o) => o.book === "Polymarket"), TAF.kalshi], [true, true, true, null], "Kalshi first; Polymarket for the fight Kalshi doesn't have");
eq([...new Set(on(PAD, "Polymarket").map((o) => o.market_key))].sort(), ["alternate_totals", "totals"], "and for the one market Kalshi doesn't list");
writes.outcomes = writes.matches = 0; await run(ufc); eq([writes.outcomes, writes.matches], [0, 0], "nothing changed: nothing is written");
down = "kalshi"; const r2 = await run(ufc); eq([r2.ok, on(OLI).length > 20], [false, true], "Kalshi down for a moment: its prices stand");
clock("2026-12-12T20:30:00Z"); await run(ufc); eq([on(OLI, "Kalshi").length, on(TAF).length > 0], [0, true], "down for half an hour: they come off, Polymarket's stay"); down = ""; await run(ufc);
down = "espn"; const r3 = await run(ufc); eq([r3.ok, on(OLI).length > 20, OLI.info.gone ?? null], [true, true, null], "ESPN down: no fight is taken for called off"); down = "";

// ---------- bets ----------
const b = { win: bet(pick(OLI, "h2h", "Diego Lopes")), ko: bet(pick(OLI, "win_method", "Diego Lopes by KO, TKO or disqualification")), dist: bet(pick(OLI, "go_distance", "Goes the distance"), "parlay_legs"), r2: bet(pick(OLI, "ends_before", "Reaches round 2")),
  pad: bet(pick(PAD, "h2h", "Chris Padilla")), sub: bet(pick(PAD, "fight_method", "Ends by submission")), over: bet(tables.outcomes.find((o) => o.match_id === PAD.id && o.market_key === "alternate_totals" && o.label === "Over" && o.point === 0.5)), taf: bet(pick(TAF, "h2h", "Junior Tafa")) };

// ---------- the card ----------
clock("2026-12-13T04:52:00Z"); espn = before(E, "in"); await run(ufc);
eq([on(OLI).length, on(PAD).length, OLI.info.state], [0, 0, "in"], "betting before the fight is closed");
kalshi = K.fight; const l1 = await run(live), L = tables.outcomes.filter((o) => o.market_key === "live");
eq([l1.ufc.on, L.every((o) => o.match_id === OLI.id && o.book === "kalshi"), L.filter((o) => o.active).length > 25, L.find((o) => o.label === "Diego Lopes" && o.grp === "Game|Winner")!.price], [2, true, true, 2.381], "in-game picks at Kalshi's prices");
const lv = bet(L.find((o) => o.label === "Ends before round 2")!);

// ---------- over ----------
clock("2026-12-13T06:00:00Z"); espn = E; kalshi = K.settled; poly = P.events; tables.sync_state.length = 0;
await run(live); eq([lv.result, tables.outcomes.some((o) => o.market_key === "live" && o.active)], ["won", false], "the live bet settles on Kalshi's result and nothing is offered any more");
const r4 = await run(ufc);
eq([b.win, b.ko, b.dist, b.r2].map((o) => o.result), ["won", "won", "lost", "lost"], "Lopes by knockout in round 1");
eq([OLI.status, OLI.result, OLI.info.note, OLI.home_score ?? null], ["settled", "away", "Diego Lopes won by KO or TKO in round 1, 0:58", null], "the row says how it ended");
eq([TAF.status, b.taf.result, r4.settled], ["settled", "won", 2], "the Polymarket pick settles on Polymarket's result");
eq([PAD.status, b.pad.result, b.sub.result], ["open", "void", "lost"], "a no contest: Kalshi's split refunds the winner; the fight stays open until ESPN's 'no winner' is certain");
clock("2026-12-13T13:00:00Z"); await run(ufc); eq([PAD.status, PAD.result, PAD.info.note, b.over.result], ["settled", "draw", "No winner: a draw or no contest", "won"], "half a day later it is");
eq(calls.filter((c) => c.name === "apply_outcome_results").map((c) => c.args.p_match).includes(PAD.id), true, "and the bets are paid");

// ---------- called off, and a new opponent ----------
const reset = () => { for (const k of Object.keys(tables)) delete tables[k]; tables.bets = []; tables.parlay_legs = []; };
reset(); clock("2026-12-10T20:00:00Z"); espn = before(E); kalshi = K.open; poly = []; await run(ufc);
const old = m("Oliveira"), k1 = bet(pick(old, "h2h", "Charles Oliveira")), e2 = structuredClone(espn), c = e2.events[0].competitions.find((x: any) => x.competitors.some((y: any) => y.athlete.displayName === "Diego Lopes")).competitors.find((y: any) => y.athlete.displayName === "Diego Lopes");
Object.assign(c, { id: "999", athlete: { displayName: "Max Holloway", shortName: "M. Holloway" } }); espn = e2;
kalshi = [...K.open, ...K.open.filter((x: any) => /FIGHT-26DEC12OLILOP/.test(x.ticker)).map((x: any) => ({ ...x, ticker: x.ticker.replace("OLILOP", "OLIHOL"), event_ticker: "KXUFCFIGHT-26DEC12OLIHOL", yes_sub_title: x.yes_sub_title.replace("Diego Lopes", "Max Holloway") }))];
await run(ufc); const fresh = tables.matches.find((x) => x.away === "Max Holloway" || x.home === "Max Holloway")!;
eq([!!old.info.gone, on(old).length, old.status, fresh?.kalshi, on(fresh).length], [true, 0, "open", "26DEC12OLIHOL", 2], "a new opponent: the old fight is off the board, the new one is its own");
kalshi = kalshi.map((x) => (/OLILOP/.test(x.ticker) ? { ...x, status: "finalized", result: "scalar" } : x)); await run(ufc);
eq([k1.result, old.status], ["void", "open"], "refunded as soon as Kalshi calls it");
clock("2026-12-14T03:00:00Z"); await run(ufc); eq([old.status, old.result], ["void", null], "a day after its time the row is closed");
// a day later on another card is the same fight; the bet stands
reset(); clock("2026-12-10T20:00:00Z"); espn = before(E); kalshi = K.open; await run(ufc); const mv = m("Oliveira"), e3 = structuredClone(espn); const cc = e3.events[0].competitions; const i = cc.findIndex((x: any) => x.competitors.some((y: any) => y.athlete.displayName === "Diego Lopes"));
e3.events[1].competitions.push({ ...cc.splice(i, 1)[0], date: "2026-12-14T02:00Z" }); espn = e3; await run(ufc);
eq([tables.matches.filter((x) => x.home.includes("Oliveira") || x.away.includes("Oliveira")).length, mv.commence_time, mv.league, on(mv).length > 20], [1, "2026-12-14T02:00:00.000Z", "UFC Fight Night: Rodriguez vs. Garcia", true], "moved a day, to another card: the same fight");

// ---------- the sportsbooks ----------
reset(); clock(O.at); espn = before(E); kalshi = []; poly = []; books = O.events; asked.length = 0;
const f1 = await run(ufc, { action: "feed" }), SP = m("Spann");
eq([f1.added, f1.credits, on(SP).map((o) => [o.market_key, o.label, o.book]).length, SP.bookmaker], [1, 2, 4, "FanDuel"], "a fight neither exchange has goes up on the books' price");
eq(calls.filter((c) => c.name === "add_sport_props_usage").at(-1)!.args, { p_sport: "ufc", p_credits: 2 }, "the credits are counted");
tables.api_usage_sport = [{ day: "2027-01-10", sport: "ufc", props: 59 }]; asked.length = 0; const f2 = await run(ufc, { action: "feed" });
eq([f2.skipped, asked.filter((a) => a.includes("odds-api")).length], ["budget", 0], "the daily cap holds");
const ref = on(SP).find((o) => o.label === "Ryan Spann" && o.market_key === "h2h")!; tables.api_usage_sport = []; books = [{ ...O.events[0], bookmakers: [{ ...O.events[0].bookmakers[1], markets: [{ ...O.events[0].bookmakers[1].markets[0], outcomes: [{ name: "Ryan Spann", price: 1.5 }, { name: "Louie Sutherland", price: 2.6 }] }] }] }];
now += 60e3; await run(ufc, { action: "refresh", outcome_ids: [ref.id] }); eq([ref.price, ref.active], [1.5, true], "a cash out reads the price again");
done();
