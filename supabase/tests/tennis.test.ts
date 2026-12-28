// Runs the real tennis function, and live's tennis part, against tables in memory and saved answers from Kalshi, Polymarket and ESPN
// (functions/tennis/fixtures.json; the odds feed's answers are written in the format its documentation gives, as its key isn't here).
//   deno run --no-lock --allow-env --import-map=supabase/tests/import_map_tennis.json supabase/tests/tennis.test.ts
import F from "../functions/tennis/fixtures.json" with { type: "json" };
import { done, eq } from "./check.ts";
import { calls, rpc, tables } from "./memory-supabase.ts";

for (const [k, v] of [["SUPABASE_URL", "http://db.test"], ["SUPABASE_SERVICE_ROLE_KEY", "test"], ["ODDS_API_KEY", "test-key"]]) Deno.env.set(k, v);
let world: any, asked: string[] = [];
globalThis.fetch = (async (u: any, init: any) => {
  const url = decodeURIComponent(String(u)), q = new URL(String(u)).searchParams, mks: any[] = world.markets, all = q.getAll("id"); asked.push(url.replace(/apiKey=[^&]+&?/, ""));
  const r = (() => {
    if (url.includes("/milestones?")) return { milestones: world.milestones.filter((m: any) => m.type === q.get("type")) };
    if (url.includes("/live_data/batch")) return { live_datas: q.getAll("milestone_ids").filter((i) => world.live[i]).map((i) => ({ milestone_id: i, details: world.live[i] })) };
    if (/kalshi.*\/markets\?/.test(url)) { const t = q.get("tickers")?.split(","); return { markets: mks.filter((m) => (t ? t.includes(m.ticker) : q.get("event_ticker") ? m.event_ticker === q.get("event_ticker") : m.ticker.startsWith(q.get("series_ticker") + "-") && m.status === "active")) }; }
    if (url.includes("clob.polymarket.com/prices")) { const out: any = {}; for (const { token_id, side } of JSON.parse(init.body)) { const p = world.book[token_id]; if (p) (out[token_id] ??= {})[side] = String(p[side === "BUY" ? 0 : 1]); } return out; }
    if (url.includes("gamma-api")) return url.includes("/markets?") ? world.poly.flatMap((e: any) => e.markets).filter((m: any) => all.includes(m.id) && !!m.closed === (q.get("closed") === "true")) : all.length ? world.poly.filter((e: any) => all.includes(e.id)) : q.get("series_id") === "10365" ? world.poly : [];
    if (url.includes("site.api.espn.com")) return url.includes("/wta/") ? world.espn : { events: [] };
    if (url.includes("the-odds-api")) return url.includes("/sports?") ? world.sports : url.includes("/events?") ? world.feed.map(({ bookmakers: _, ...e }: any) => e) : world.feed;
  })();
  return r === undefined ? new Response("no", { status: 404 }) : Response.json(r, { headers: { "x-requests-last": /\/odds\?/.test(url) ? "3" : "0", "x-requests-remaining": "9000" } });
}) as typeof fetch;
let handler: any; Object.defineProperty(Deno, "serve", { value: (h: any) => { handler = h; }, configurable: true, writable: true });
await import("../functions/tennis/index.ts"); const tennis = handler; await import("../functions/live/index.ts"); const liveFn = handler;
const run = async (h: any, body: unknown) => (await h(new Request("http://fn.test", { method: "POST", body: JSON.stringify(body) }))).json();
const save = ({ p_results }: any) => { for (const r of p_results) { const o = tables.outcomes.find((x) => x.id === r.id); if (o && o.result == null) o.result = r.result; } };
rpc.set_outcome_results = save; rpc.set_live_results = save; rpc.apply_outcome_results = () => 0; rpc.cash_claim = () => true;

const H = 3600e3, soon = (h: number) => new Date(Date.now() + h * H).toISOString(), [uso, , oki] = F.milestones as any[];
const priced = (m: any, bid: number, ask: number) => ({ ...m, status: "active", result: "", yes_bid_dollars: String(bid), yes_ask_dollars: String(ask), no_bid_dollars: String(1 - ask), no_ask_dollars: String(1 - bid) });
function reset() {
  for (const k of Object.keys(tables)) delete tables[k]; calls.length = 0; asked = [];
  Object.assign(tables, { matches: [], outcomes: [], bets: [], parlay_legs: [], app_config: [], sync_state: [], api_usage_sport: [] });
  world = { milestones: [{ ...uso, start_date: soon(5) }], markets: Object.values(F.uso).flat().map((m: any) => priced(m, m.ticker.endsWith("-MEN") ? 0.4 : 0.58, m.ticker.endsWith("-MEN") ? 0.42 : 0.6)), live: { [uso.id]: { status: "not_started" } }, poly: [], book: {}, espn: { events: [] }, sports: [], feed: [] };
}
const on = (key?: string) => tables.outcomes.filter((o) => o.active && (!key || o.market_key === key)), bet = (o: any) => tables.bets.push({ id: 500 + tables.bets.length, match_id: o.match_id, outcome_id: o.id, market_key: o.market_key, status: "pending" });

// ---------- a tour match from its listing to its result ----------
reset(); const r1 = await run(tennis, { full: true }), m = tables.matches[0];
eq([r1.ok, r1.added, m.home, m.away, m.league, m.info.rnd, m.external_id, m.odds_home > 2, m.info.ev.length], [true, 1, "Jakub Mensik", "Learner Tien", "US Open", "Round of 32", "KXATPMATCH-26SEP05MENTIE", true, 10], "a match goes on the board");
eq([...new Set(on().map((o) => o.market_key))].sort(), ["game_spreads", "h2h", "set1_winner", "set2_winner", "set_score", "set_spreads", "total_games", "total_sets"], "with every market Kalshi has");
eq((await run(tennis, { full: true })).written, 0, "nothing changed, nothing written");
world.markets = world.markets.filter((x: any) => !x.ticker.includes("GTOTAL")); await run(tennis, { full: true }); eq([on("total_games").length, on("h2h").length], [0, 2], "a market no longer for sale comes off");
world.markets.find((x: any) => x.ticker.includes("MATCH-26SEP05MENTIE-TIE") && !x.ticker.includes("EXACT")).yes_ask_dollars = "0.75"; await run(tennis, { full: true }); eq(on("h2h").length, 0, "a winner that costs too much on both sides together isn't offered");
world.markets = world.markets.map((x: any) => priced(x, x.ticker.endsWith("-MEN") ? 0.4 : 0.58, x.ticker.endsWith("-MEN") ? 0.42 : 0.6)); await run(tennis, { full: true });

const tien = on("h2h").find((o) => o.label === "Learner Tien")!, handicap = on("game_spreads").find((o) => o.label === "Learner Tien" && o.point === -3.5)!, s5 = on("total_sets").find((o) => o.label === "Under" && o.point === 4.5)!; [tien, handicap, s5].forEach(bet);
world.milestones[0].start_date = soon(3); await run(tennis, {}); eq(Math.round((Date.parse(m.commence_time) - Date.now()) / H), 3, "a new start time");
world.live[uso.id] = { status: "started", competitor1_id: uso.details.first_competitor_id, competitor1_round_scores: [{ score: 1 }], competitor2_round_scores: [{ score: 0 }] };
await run(tennis, {}); eq([Date.parse(m.commence_time) <= Date.now(), on().length, m.info.sc.st], [true, 0, "in"], "on court before its time: betting before the match closes at once");

const L1 = await run(liveFn, { sport: "tennis" }); eq([L1.live, on("live").length > 10, on("live").every((o) => o.book === "kalshi" && o.grp.startsWith("Game|"))], [1, true, true], "in-game picks at Kalshi's prices");
const lb = on("live").find((o) => o.grp === "Game|Set 2 winner" && o.label === "Learner Tien")!; bet(lb);
world.milestones[0].start_date = soon(2); world.live[uso.id] = { status: "not_started" }; await run(tennis, { full: true }); eq([on("live").length, on("h2h").length, Date.parse(m.commence_time) > Date.now()], [0, 2, true], "put back to later: in-game picks go, the ones before the start come back");
m.commence_time = soon(-3); world.live[uso.id] = (F.live as any)[uso.id]; world.markets = Object.values(F.uso).flat();
await run(liveFn, { sport: "tennis" }); eq([on("live").length, m.info.sc.st], [0, "post"], "over: nothing live to bet on");
const g = await run(tennis, {}); eq([tien.result, handicap.result, s5.result, g.settled], ["won", "lost", "lost", 1], "settled on Kalshi's own results");
eq([m.status, m.result, m.home_score, m.away_score, m.info.note], ["settled", "away", 2, 3, "Learner Tien won 6–3, 1–6, 6–7 (2), 6–3, 6–4"], "and how it ended");
eq(calls.filter((c) => /set_outcome|apply/.test(c.name)).map((c) => c.name), ["set_outcome_results", "apply_outcome_results"], "saved, then paid");
await run(liveFn, {}); eq(lb.result, F.uso["KXATPSETWINNER-26SEP05MENTIE-2"].find((x: any) => x.ticker === lb.ext)!.result === "yes" ? "won" : "lost", "the live bet too, by the live function");

// ---------- called off, and small matches ----------
reset(); await run(tennis, { full: true }); bet(on("h2h")[0]); tables.matches[0].commence_time = soon(-1); world.live[uso.id] = (F.live as any).cancelled; world.markets = world.markets.map((x: any) => ({ ...x, status: "finalized", result: "scalar" })); await run(tennis, {});
eq([tables.outcomes.find((o) => o.id === tables.bets[0].outcome_id)!.result, tables.matches[0].status], ["void", "void"], "never played: refunded");
reset(); const small = (i: number) => ({ ...oki, id: "m" + i, start_date: soon(2), details: { ...oki.details, first_competitor_id: "h" + i, second_competitor_id: "a" + i, main_game_event_ticker: "KXITFMATCH-" + i }, related_event_tickers: ["KXITFMATCH-" + i] });
world.milestones = [1, 2, 3].map(small); world.markets = [1, 2, 3].flatMap((i) => ["h", "a"].map((s) => priced({ ticker: `KXITFMATCH-${i}-${s}`, event_ticker: "KXITFMATCH-" + i, yes_sub_title: `Player ${s.toUpperCase()}${"xyz"[i - 1]}`, custom_strike: { tennis_competitor: s + i }, volume_fp: String(i * 100) }, 0.48, 0.5)));
tables.app_config = [{ key: "tennis_max_itf", value: "2" }]; await run(tennis, {}); eq(tables.matches.map((x) => x.external_id).sort(), ["KXITFMATCH-2", "KXITFMATCH-3"], "only the most traded ITF matches, up to the cap");
tables.app_config[0].value = "0"; tables.matches.length = 0; asked = []; await run(tennis, {}); eq([tables.matches.length, asked.some((u) => u.includes("series_ticker=KXITF"))], [0, false], "off: not even asked for");

// ---------- Polymarket ----------
reset(); const pe = structuredClone(F.poly[0]) as any; pe.startTime = soon(5); pe.title = "New York: Learner Tien vs Jakub Mensik"; pe.teams = [{ name: "Learner Tien" }, { name: "Jakub Mensik" }]; pe.closed = false;
for (const k of pe.markets) { k.closed = false; k.acceptingOrders = true; k.resolutionStatus = "active"; k.outcomes = k.outcomes.replace("Hiroki Moriya", "Learner Tien").replace("Marat Sharipov", "Jakub Mensik"); world.book[JSON.parse(k.clobTokenIds)[0]] = [0.55, 0.57]; }
world.poly = [pe]; world.markets = world.markets.filter((x: any) => /^KXATP(MATCH|SETWINNER)-/.test(x.ticker)); await run(tennis, { full: true }); const e1 = await run(tennis, { action: "extras" }), mp = tables.matches[0];
eq([e1.matched, e1.added, mp.info.pm, [...new Set(on().filter((o) => o.book === "Polymarket").map((o) => o.market_key))].sort()], [1, 0, pe.id, ["game_spreads", "set_spreads", "total_games", "total_sets"].filter((k) => k !== "game_spreads" || pe.markets.some((x: any) => x.sportsMarketType === "tennis_game_handicap"))], "only what Kalshi doesn't list on the match");
eq([...new Set(on("h2h").map((o) => o.book))], ["Kalshi"], "the winner stays Kalshi's");
const pt = on("total_games").find((o) => o.label === "Over" && o.book === "Polymarket")!, pid = pt.ext.slice(3), tok = JSON.parse(pe.markets.find((x: any) => x.id === pid).clobTokenIds)[0]; bet(pt); pt.updated_at = soon(-1);
world.book[tok] = [0.6, 0.62]; await run(tennis, { action: "refresh", outcome_ids: [pt.id] }); eq([pt.price, pt.active], [1.6129, true], "read again for a cash out"); world.book[tok] = [0.3, 0.7]; pt.updated_at = soon(-1); await run(tennis, { action: "refresh", outcome_ids: [pt.id] }); eq(pt.active, false, "nobody near the price: no offer");
mp.commence_time = soon(-1); world.live[uso.id] = { status: "started", competitor1_id: uso.details.first_competitor_id }; world.markets = world.markets.filter((x: any) => x.ticker.startsWith("KXATPMATCH-")); await run(liveFn, { sport: "tennis" });
const pl = on("live").filter((o) => o.book === "Polymarket"); eq([pl.length > 4, pl.some((o) => o.grp === "Game|Winner"), on("live").some((o) => o.grp === "Game|Winner" && o.book === "kalshi")], [true, false, true], "in-game too: Polymarket only where Kalshi has nothing");
const p1 = pl.find((o) => o.grp === "Game|Set 1 winner" && o.side === "yes")!, mk1 = pe.markets.find((x: any) => `pm:${x.id}` === p1.ext); bet(p1); mk1.closed = true; mk1.resolutionStatus = "resolved"; mk1.outcomePrices = '["1","0"]'; await run(liveFn, {}); eq(p1.result, "won", "a live Polymarket bet settles on Polymarket's result");
Object.assign(pe.markets.find((x: any) => x.id === pid), { closed: true, resolutionStatus: "resolved", outcomePrices: '["0.5","0.5"]' }); world.live[uso.id] = (F.live as any)[uso.id]; await run(tennis, {}); eq([pt.result, mp.status], ["void", "settled"], "a 50-50 result is a refund");

// a tour match only Polymarket has, which ESPN lists too; then Kalshi lists it
reset(); world.milestones = []; const pw = structuredClone(pe), es = structuredClone(F.espn) as any, ec = es.events[0].groupings[0].competitions[0]; ec.date = soon(5); ec.status.type = { state: "pre", name: "STATUS_SCHEDULED" }; world.espn = es;
for (const k of pw.markets) { Object.assign(k, { closed: false, resolutionStatus: "active", outcomes: k.outcomes.replace("Learner Tien", "Joanna Garland").replace("Jakub Mensik", "Ekaterina Alexandrova") }); world.book[JSON.parse(k.clobTokenIds)[0]] = [0.55, 0.57]; } pw.teams = [{ name: "Joanna Garland" }, { name: "Ekaterina Alexandrova" }]; world.poly = [pw];
eq((await run(tennis, { action: "extras" })).added, 1, "added from Polymarket"); eq([tables.matches[0].info.tour, tables.matches[0].info.comp, tables.matches[0].home, on("h2h")[0].book], ["WTA", "Open BLS de Limoges", "Joanna Garland", "Polymarket"], "ESPN says which tour");
world.milestones = [{ ...uso, start_date: soon(5), details: { ...uso.details, main_game_event_ticker: "KXWTAMATCH-1", first_competitor_id: "ea", second_competitor_id: "jg" }, related_event_tickers: ["KXWTAMATCH-1"] }]; world.markets = [["ea", "Ekaterina Alexandrova", 0.4], ["jg", "Joanna Garland", 0.58]].map(([id, n, p]: any) => priced({ ticker: "KXWTAMATCH-1-" + id, event_ticker: "KXWTAMATCH-1", yes_sub_title: n, custom_strike: { tennis_competitor: id } }, p, p + 0.02));
await run(tennis, { full: true }); eq([tables.matches.length, tables.matches[0].info.hid, on("h2h").map((o) => [o.label, o.book, o.price]).sort()], [1, "jg", [["Ekaterina Alexandrova", "Kalshi", 2.381], ["Joanna Garland", "Kalshi", 1.6667]]], "linked, not added twice, and priced by Kalshi from then on");

// ---------- the sportsbooks ----------
reset(); world.milestones = []; world.espn = es; world.sports = [{ key: "tennis_wta_limoges", has_outrights: false }, { key: "tennis_wta_aus_open_winner", has_outrights: true }, { key: "tennis_wta_other", has_outrights: false }];
world.feed = [{ id: "o1", sport_key: "tennis_wta_limoges", commence_time: soon(5), home_team: "Ekaterina Alexandrova", away_team: "Joanna Garland", bookmakers: [{ key: "draftkings", title: "DraftKings", last_update: soon(0), markets: [{ key: "h2h", outcomes: [{ name: "Ekaterina Alexandrova", price: 1.5 }, { name: "Joanna Garland", price: 2.6 }] }, { key: "totals", outcomes: [{ name: "Over", price: 1.9, point: 21.5 }, { name: "Under", price: 1.9, point: 21.5 }] }] }] }];
tables.app_config = [{ key: "tennis_daily_credits", value: "3" }]; tables.api_usage_sport = []; const f1 = await run(tennis, { action: "feed" });
eq([f1.added, f1.asked >= 1, on().map((o) => o.book).every((b) => b === "DraftKings"), on("total_games").length], [1, true, true, 2], "a match on neither exchange comes from the sportsbooks"); eq(calls.filter((c) => c.name === "add_sport_props_usage").map((c) => c.args.p_sport)[0], "tennis", "its credits are counted");
tables.api_usage_sport = [{ day: new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" }), sport: "tennis", props: 3 }]; asked = []; world.feed[0].id = "o2"; tables.outcomes.length = 0; await run(tennis, { action: "feed" }); eq(asked.some((u) => u.includes("/odds?")), false, "the day's credits are used up: nothing is bought");
const ov = { id: 900, match_id: tables.matches[0].id, market_key: "total_games", label: "Over", point: 21.5, book: "DraftKings", ext: null, side: null, result: null, active: true }, ww = { ...ov, id: 901, market_key: "h2h", label: "Ekaterina Alexandrova", point: null }; tables.outcomes.push(ov, ww); [ov, ww].forEach(bet);
tables.matches[0].commence_time = soon(-3); world.espn = structuredClone(F.espn); world.espn.events[0].groupings[0].competitions[0].date = soon(-3); tables.matches[0].info.esp = world.espn.events[0].groupings[0].competitions[0].id; await run(tennis, {});
eq([ov.result, ww.result, tables.matches[0].info.note], ["won", "won", "Ekaterina Alexandrova won 7–6 (5), 4–6, 6–3"], "settled on ESPN's score: 32 games");
done();
