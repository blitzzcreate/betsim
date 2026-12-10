// BetSim NFL season futures: divisions, conferences, #1 seed, playoffs, win totals, awards and stat leaders.
// Run by cron every 10 minutes. None of these feeds needs a key or costs API credits.
// Prices are only ever ones a market is quoting right now:
//  - ESPN's futures feed (DraftKings prices): awards, division and conference winners, to make the playoffs, passing and
//    receiving yards leaders.
//  - Kalshi (a prediction market): win totals and #1 seed. The price is what a share costs to buy right now: a Yes share at
//    40 cents pays 1 dollar, so the odds are 1 / 0.40 = 2.50. The Under on a win total is the No share.
//  - Polymarket (a prediction market): the other stat leaders, priced the same way.
// Results come from Kalshi's and Polymarket's own settled markets, never from a guess. A pick is graded only when the
// matching market there is final. A DraftKings price is withheld when the matching prediction market has closed or has
// moved well past it (the feed is behind), and everything is paused while NFL games are being played.
import { createClient } from "npm:@supabase/supabase-js@2";

const ESPN_SITE = "https://site.api.espn.com/apis/site/v2/sports/football/nfl";
const ESPN_CORE = "https://sports.core.api.espn.com/v2/sports/football/leagues/nfl";
const KALSHI = "https://api.elections.kalshi.com/trade-api/v2";
const POLY = "https://gamma-api.polymarket.com";
const MIN_INTERVAL_MS = 4 * 60 * 1000;
const PAUSE_AFTER_KICKOFF_MS = 5 * 3600 * 1000; // a game and its aftermath
const BEHIND = 0.10; // a sportsbook price this far below the prediction market's bid is out of date
const MAX_SPREAD = 0.10; // a prediction market is only quoted when buyers and sellers are this close: a lone far-off offer is not a price

// ESPN team id, ESPN abbreviation, name. Kalshi uses the same abbreviations except the three in KALSHI_ABBR.
const TEAMS: [string, string, string][] = [["22", "ARI", "Arizona Cardinals"], ["1", "ATL", "Atlanta Falcons"], ["33", "BAL", "Baltimore Ravens"], ["2", "BUF", "Buffalo Bills"],
  ["29", "CAR", "Carolina Panthers"], ["3", "CHI", "Chicago Bears"], ["4", "CIN", "Cincinnati Bengals"], ["5", "CLE", "Cleveland Browns"], ["6", "DAL", "Dallas Cowboys"],
  ["7", "DEN", "Denver Broncos"], ["8", "DET", "Detroit Lions"], ["9", "GB", "Green Bay Packers"], ["34", "HOU", "Houston Texans"], ["11", "IND", "Indianapolis Colts"],
  ["30", "JAX", "Jacksonville Jaguars"], ["12", "KC", "Kansas City Chiefs"], ["13", "LV", "Las Vegas Raiders"], ["24", "LAC", "Los Angeles Chargers"], ["14", "LAR", "Los Angeles Rams"],
  ["15", "MIA", "Miami Dolphins"], ["16", "MIN", "Minnesota Vikings"], ["17", "NE", "New England Patriots"], ["18", "NO", "New Orleans Saints"], ["19", "NYG", "New York Giants"],
  ["20", "NYJ", "New York Jets"], ["21", "PHI", "Philadelphia Eagles"], ["23", "PIT", "Pittsburgh Steelers"], ["25", "SF", "San Francisco 49ers"], ["26", "SEA", "Seattle Seahawks"],
  ["27", "TB", "Tampa Bay Buccaneers"], ["10", "TEN", "Tennessee Titans"], ["28", "WSH", "Washington Commanders"]];
const TEAM_BY_ID = new Map(TEAMS.map((t) => [t[0], t])), TEAM_BY_ABBR = new Map(TEAMS.map((t) => [t[1], t])), TEAM_BY_NAME = new Map(TEAMS.map((t) => [t[2], t]));
const KALSHI_ABBR: Record<string, string> = { WAS: "WSH", JAC: "JAX", LA: "LAR" };
const fromKalshi = (a: string) => KALSHI_ABBR[a] ?? a;
const toKalshi = (a: string) => Object.entries(KALSHI_ABBR).find(([, v]) => v === a)?.[0] ?? a;

// Polymarket's stat-leader events carry a timestamp in the address, so they are listed per season. Update each summer.
const POLY_SEASON = 2026;
const POLY_SLUG: Record<string, string> = {
  "pass-yds": "pro-football-2026-27-passing-yards-leader-20260715211220967",
  "rec-yds": "pro-football-2026-27-receiving-yards-leader-20260715211950725",
  "rush-yds": "pro-football-2026-27-rushing-yards-leader-20260715211637037",
  "receptions": "pro-football-2026-27-receptions-leader-20260715212154222",
  "pass-tds": "pro-football-2026-27-passing-touchdowns-leader-20260715212611250",
  "rush-tds": "pro-football-2026-27-rushing-touchdowns-leader-20260715212357128",
  "rec-tds": "pro-football-2026-27-receiving-touchdowns-leader-20260715213028160",
  "sacks": "pro-football-2026-27-sacks-leader-20260715213646510",
  "ints": "pro-football-2026-27-interceptions-leader-20260715213239000",
};

// kind: "one" = one winner among many, "yes" = a yes-only pick per team, "ou" = over/under lines per team.
// price: where the price comes from. espn: the feed's market name. oracle: the market whose official result grades the picks.
// closes: "regular" = decided by the end of the regular season, "season" = later (conference titles, awards).
export type Spec = {
  slug: string; title: string; kind: "one" | "yes" | "ou"; who: "team" | "person"; price: "espn" | "kalshi" | "poly"; espn?: RegExp;
  oracle: { src: "kalshi"; series: string; event?: (yy: number) => string } | { src: "poly"; slug: string }; closes: "regular" | "season";
};
export function specs(): Spec[] {
  const k = (series: string, event?: (yy: number) => string) => ({ src: "kalshi" as const, series, event: event ?? ((yy: number) => `${series}-${yy + 1}`) });
  const out: Spec[] = [];
  for (const c of ["AFC", "NFC"]) {
    out.push({ slug: `conf:${c.toLowerCase()}`, title: `${c} champion`, kind: "one", who: "team", price: "espn", espn: new RegExp(`^${c} Champion$`, "i"), oracle: k(`KXNFL${c}CHAMP`), closes: "season" });
    out.push({ slug: `seed:${c.toLowerCase()}`, title: `${c} #1 seed`, kind: "one", who: "team", price: "kalshi", oracle: k("KXNFL1SEED", (yy) => `KXNFL1SEED-${c}${yy}`), closes: "regular" });
    for (const d of ["East", "North", "South", "West"])
      out.push({ slug: `div:${c.toLowerCase()}-${d.toLowerCase()}`, title: `${c} ${d} winner`, kind: "one", who: "team", price: "espn", espn: new RegExp(`^${c} ${d} Division Winner$`, "i"), oracle: k(`KXNFL${c}${d.toUpperCase()}`), closes: "regular" });
  }
  out.push({ slug: "playoffs", title: "To make the playoffs", kind: "yes", who: "team", price: "espn", espn: /To Make the Playoffs$/i, oracle: k("KXNFLPLAYOFF"), closes: "regular" });
  out.push({ slug: "wins", title: "Regular season wins", kind: "ou", who: "team", price: "kalshi", oracle: k("KXNFLWINS"), closes: "regular" });
  const awards: [string, string, RegExp, string][] = [["mvp", "MVP", /^Regular Season MVP$/i, "KXNFLMVP"], ["opoy", "Offensive Player of the Year", /^Offensive Player of the Year$/i, "KXNFLOPOTY"],
    ["dpoy", "Defensive Player of the Year", /^Defensive Player of the Year$/i, "KXNFLDPOTY"], ["oroy", "Offensive Rookie of the Year", /^Offensive Rookie of the Year$/i, "KXNFLOROTY"],
    ["droy", "Defensive Rookie of the Year", /^Defensive Rookie of the Year$/i, "KXNFLDROTY"], ["cpoy", "Comeback Player of the Year", /^Comeback Player of the Year$/i, "KXNFLCPOTY"],
    ["coty", "Coach of the Year", /^Coach of the Year$/i, "KXNFLCOTY"]];
  for (const [slug, title, espn, series] of awards) out.push({ slug: `award:${slug}`, title, kind: "one", who: "person", price: "espn", espn, oracle: k(series), closes: "season" });
  const leaders: [string, string, RegExp | null][] = [["pass-yds", "Most passing yards", /^Most Regular Season Passing Yards$/i], ["rec-yds", "Most receiving yards", /^Most Regular Season Receiving Yards$/i],
    ["rush-yds", "Most rushing yards", null], ["receptions", "Most receptions", null], ["pass-tds", "Most passing touchdowns", null], ["rush-tds", "Most rushing touchdowns", null],
    ["rec-tds", "Most receiving touchdowns", null], ["sacks", "Most sacks", null], ["ints", "Most interceptions", null]];
  for (const [slug, title, espn] of leaders)
    out.push({ slug: `leader:${slug}`, title, kind: "one", who: "person", price: espn ? "espn" : "poly", espn: espn ?? undefined, oracle: { src: "poly", slug: POLY_SLUG[slug] }, closes: "regular" });
  return out;
}

// ---------- prices ----------
const r4 = (x: number) => Math.floor(x * 10000 + 1e-6) / 10000; // never round a payout up
// American odds to decimal: +150 pays 1.5 times the stake on top of it, -200 pays half.
export function american(v: unknown): number | null {
  const n = Number(String(v ?? "").replace("+", ""));
  if (!Number.isFinite(n) || Math.abs(n) < 100) return null;
  return r4(n > 0 ? 1 + n / 100 : 1 + 100 / -n);
}
// What a share costs to buy (0 to 1 dollar) as decimal odds. Null when nobody is selling.
export function sharePrice(ask: unknown): number | null {
  const a = Number(ask);
  if (!Number.isFinite(a) || a <= 0 || a >= 1) return null;
  const d = r4(1 / a);
  return d > 1 ? d : null;
}

// ---------- names ----------
// People are matched across feeds by name: accents, punctuation and suffixes (Jr., III) are ignored.
export const person = (t: string) => String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, "").replace(/[^a-z0-9]/g, "");
type Out = { id?: number; label: string; player: string | null; point: number | null; result?: string | null };
// The key that ties one of our picks to a market at the oracle. Teams go by abbreviation, people by name,
// a win-total line by team and the number of wins it asks for ("CHI:11" is Over/Under 10.5).
export function keyOf(spec: Pick<Spec, "kind" | "who">, o: Out): string | null {
  if (spec.kind === "ou") { const t = TEAM_BY_NAME.get(o.player ?? ""); return t && o.point != null ? `${t[1]}:${Number(o.point) + 0.5}` : null; }
  if (spec.who === "team") return TEAM_BY_NAME.get(spec.kind === "yes" ? (o.player ?? "") : o.label)?.[1] ?? null;
  return person(o.label) || null;
}

// ---------- oracle: what the prediction market says about each pick ----------
// state: open = trading now, yes / no = officially settled, other = closed but not final yet.
export type Entry = { state: "open" | "yes" | "no" | "other"; ask: number | null; askSize: number; bid: number | null; bidSize: number; name: string };
export type Oracle = Map<string, Entry>;
const put = (m: Oracle, dup: Set<string>, key: string | null, e: Entry) => { if (!key) return; if (m.has(key)) dup.add(key); m.set(key, e); };
const clean = (m: Oracle, dup: Set<string>) => { for (const k of dup) m.delete(k); return m; }; // two markets under one name: trust neither

function kalshiEntry(x: any): Entry {
  const final = ["finalized", "settled"].includes(x.status) && (x.result === "yes" || x.result === "no");
  const n = (v: unknown) => (Number.isFinite(Number(v)) && v !== "" && v != null ? Number(v) : null);
  return { state: x.status === "active" ? "open" : final ? x.result : "other", ask: n(x.yes_ask_dollars), askSize: Number(x.yes_ask_size_fp ?? 0), bid: n(x.yes_bid_dollars), bidSize: Number(x.yes_bid_size_fp ?? 0), name: String(x.yes_sub_title ?? "") };
}
export function kalshiOracle(spec: Spec, events: any[], yy: number): Oracle | null {
  if (spec.oracle.src !== "kalshi") return null;
  const m: Oracle = new Map(), dup = new Set<string>(), want = spec.oracle.event!(yy);
  if (spec.kind === "ou") {
    const evs = (events ?? []).filter((e: any) => String(e.event_ticker).startsWith(want));
    if (!evs.length) return null;
    for (const e of evs) {
      const abbr = fromKalshi(String(e.event_ticker).slice(want.length));
      if (!TEAM_BY_ABBR.has(abbr)) continue;
      for (const x of e.markets ?? []) if (x.strike_type === "greater_or_equal" && Number.isInteger(Number(x.floor_strike))) put(m, dup, `${abbr}:${Number(x.floor_strike)}`, kalshiEntry(x));
    }
    return clean(m, dup);
  }
  const ev = (events ?? []).find((e: any) => e.event_ticker === want);
  if (!ev) return null;
  for (const x of ev.markets ?? []) {
    const tail = String(x.ticker).slice(want.length + 1);
    put(m, dup, spec.who === "team" ? (TEAM_BY_ABBR.has(fromKalshi(tail)) ? fromKalshi(tail) : null) : person(x.yes_sub_title), kalshiEntry(x));
  }
  return clean(m, dup);
}
export function polyOracle(ev: any): Oracle | null {
  if (!ev?.markets) return null;
  const m: Oracle = new Map(), dup = new Set<string>();
  for (const x of ev.markets) {
    if (x.active !== true) continue; // placeholder rows ("Player A")
    let prices: number[] = []; try { prices = JSON.parse(x.outcomePrices ?? "[]").map(Number); } catch (_) { /* unreadable: not final */ }
    const final = x.closed === true && x.umaResolutionStatus === "resolved" && prices.length === 2;
    const state = final && prices[0] === 1 && prices[1] === 0 ? "yes" : final && prices[0] === 0 && prices[1] === 1 ? "no" : x.closed !== true && x.acceptingOrders === true ? "open" : "other";
    const n = (v: unknown) => (typeof v === "number" && v > 0 && v < 1 ? v : null);
    put(m, dup, person(x.groupItemTitle), { state, ask: n(x.bestAsk), askSize: 1, bid: n(x.bestBid), bidSize: 1, name: String(x.groupItemTitle ?? "") });
  }
  return clean(m, dup);
}

// ---------- grading ----------
// Which picks can be graded now. Nothing is graded on a name that did not match exactly.
// done: every pick has a result, so the market is finished.
export function grade(spec: Pick<Spec, "kind" | "who">, outs: Out[], oracle: Oracle): { results: { id: number; result: string }[]; done: boolean; error: string | null } {
  const results: { id: number; result: string }[] = [], open = outs.filter((o) => !o.result);
  let error: string | null = null;
  const set = (o: Out, r: string) => { results.push({ id: o.id!, result: r }); };
  if (spec.kind === "ou" || spec.kind === "yes") {
    for (const o of open) {
      const e = oracle.get(keyOf(spec, o) ?? "");
      if (e?.state !== "yes" && e?.state !== "no") continue;
      const yesSide = o.label !== "Under";
      set(o, (e.state === "yes") === yesSide ? "won" : "lost");
    }
  } else {
    const winners = [...oracle.entries()].filter(([, e]) => e.state === "yes").map(([k]) => k);
    if (winners.length > 1) return { results: [], done: false, error: `more than one winner at the oracle: ${winners.join(", ")}` };
    const ours = winners.length === 1 && outs.some((o) => keyOf(spec, o) === winners[0]);
    const unmatched = open.filter((o) => !oracle.has(keyOf(spec, o) ?? ""));
    for (const o of open) {
      const e = oracle.get(keyOf(spec, o) ?? "");
      if (e?.state === "yes") set(o, "won");
      else if (e?.state === "no") set(o, "lost");
      else if (winners.length === 1 && e) set(o, "lost"); // someone else has officially won
      else if (winners.length === 1 && !e && ours) set(o, "lost"); // the winner is one of our other picks
    }
    if (winners.length === 1 && !ours && unmatched.length) error = `winner ${winners[0]} is not one of the listed picks and ${unmatched.length} pick(s) could not be matched by name`;
  }
  const got = new Set(results.map((r) => r.id));
  return { results, done: outs.length > 0 && outs.every((o) => o.result || got.has(o.id!)), error };
}

// ---------- pricing ----------
export type Row = { label: string; player: string | null; point: number | null; price: number; book: string };
// DraftKings prices from ESPN's feed. names: athlete id to name. Withheld when the oracle disagrees (see top of file).
export function espnRows(spec: Spec, market: any, names: Map<string, string>, oracle: Oracle): Row[] {
  const rows: Row[] = [], f = (market?.futures ?? []).find((x: any) => (x.books ?? []).length);
  if (!f) return rows;
  const book = String(f.provider?.name ?? "DraftKings");
  for (const b of f.books ?? []) {
    const price = american(b.value); if (!price || price <= 1) continue;
    const tid = /\/teams\/(\d+)/.exec(b.team?.$ref ?? "")?.[1], aid = /\/athletes\/(\d+)/.exec(b.athlete?.$ref ?? "")?.[1];
    const name = spec.who === "team" ? TEAM_BY_ID.get(tid ?? "")?.[2] : names.get(aid ?? "");
    if (!name) continue;
    const o: Out = spec.kind === "yes" ? { label: "Yes", player: name, point: null } : { label: name, player: null, point: null };
    const e = oracle.get(keyOf(spec, o) ?? "");
    if (e && (e.state !== "open" || (e.bid != null && e.bid - 1 / price > BEHIND))) continue;
    rows.push({ ...o, price, book });
  }
  return rows;
}
// Prediction-market prices: only shares someone is offering right now, in a market where buyers and sellers nearly agree.
export function marketRows(spec: Spec, oracle: Oracle, book: string): Row[] {
  const rows: Row[] = [];
  for (const [key, e] of oracle) {
    if (e.state !== "open" || e.ask == null || e.ask - (e.bid ?? 0) > MAX_SPREAD + 1e-9) continue;
    if (spec.kind === "ou") {
      const [abbr, n] = key.split(":"), team = TEAM_BY_ABBR.get(abbr)?.[2]; if (!team) continue;
      const over = e.askSize > 0 ? sharePrice(e.ask) : null, under = e.bid != null && e.bidSize > 0 ? sharePrice(Math.round((1 - e.bid) * 10000) / 10000) : null;
      if (over) rows.push({ label: "Over", player: team, point: Number(n) - 0.5, price: over, book });
      if (under) rows.push({ label: "Under", player: team, point: Number(n) - 0.5, price: under, book });
    } else {
      const price = e.askSize > 0 ? sharePrice(e.ask) : null, label = spec.who === "team" ? TEAM_BY_ABBR.get(key)?.[2] : e.name;
      if (price && label) rows.push({ label, player: null, point: null, price, book });
    }
  }
  return rows;
}
// Paused while any game is in progress or kicked off within the last few hours.
export function gamesOn(events: any[], now = Date.now()) {
  return (events ?? []).some((e: any) => e.status?.type?.state === "in" || (new Date(e.date).getTime() <= now && new Date(e.date).getTime() > now - PAUSE_AFTER_KICKOFF_MS));
}

// ---------- run ----------
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const msg = (e: unknown) => String(e instanceof Error ? e.message : e).slice(0, 200);
async function get(url: string) {
  for (let i = 0; ; i++) {
    const res = await fetch(url, { headers: { "User-Agent": "BetSim/1.0 (NFL play-money simulator)", Accept: "application/json" } });
    if (res.ok) return await res.json();
    if (i >= 3 || (res.status !== 429 && res.status < 500)) throw new Error(`${new URL(url).hostname} ${res.status}`);
    await new Promise((r) => setTimeout(r, 800 * (i + 1))); // asked to slow down
  }
}
const settled = async <T>(p: Promise<T>): Promise<T | null> => { try { return await p; } catch (_) { return null; } };
async function inBatches<T, R>(list: T[], size: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < list.length; i += size) out.push(...(await Promise.all(list.slice(i, i + size).map(fn))));
  return out;
}

// PostgREST returns at most 1000 rows a request.
async function pages(q: (from: number, to: number) => PromiseLike<{ data: any[] | null; error: any }>) {
  const rows: any[] = [];
  for (let i = 0; i < 20; i++) { const { data, error } = await q(i * 1000, i * 1000 + 999); if (error) throw new Error(error.message); rows.push(...(data ?? [])); if ((data ?? []).length < 1000) break; }
  return rows;
}
const chunks = <T>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

async function athleteNames(markets: any[]) {
  const ids = new Set<string>();
  for (const m of markets) for (const f of m.futures ?? []) for (const b of f.books ?? []) { const id = /\/athletes\/(\d+)/.exec(b.athlete?.$ref ?? "")?.[1]; if (id) ids.add(id); }
  const known = await pages((a, b) => db.from("espn_names").select("id,name").order("id").range(a, b));
  const names = new Map<string, string>(known.map((r: any) => [r.id, r.name]));
  const missing = [...ids].filter((id) => !names.has(id)).slice(0, 120); // the rest are picked up next run
  const got = await inBatches(missing, 10, async (id) => { const a: any = await settled(get(`${ESPN_CORE}/athletes/${id}`)); const name = a?.displayName ?? a?.fullName ?? null; return name ? { id, name: String(name) } : null; });
  const fresh = got.filter((x): x is { id: string; name: string } => !!x);
  if (fresh.length) await db.from("espn_names").upsert(fresh);
  for (const f of fresh) names.set(f.id, f.name);
  return names;
}

async function run() {
  const ts = new Date().toISOString();
  const { data: st } = await db.from("sync_state").select("*").eq("key", "nflx").maybeSingle();
  if (st?.last_run_at && Date.now() - new Date(st.last_run_at).getTime() < MIN_INTERVAL_MS) return { skipped: true, reason: "refreshed recently" };
  await db.from("sync_state").upsert({ key: "nflx", last_run_at: ts });

  const board = await get(`${ESPN_SITE}/scoreboard`);
  const league = board.leagues?.[0], year = Number(league?.season?.year), yy = year % 100;
  if (!year) throw new Error("ESPN did not say which season it is");
  const regularEnd = (league.calendar ?? []).find((c: any) => String(c.value) === "2")?.endDate ?? null, seasonEnd = league.season?.endDate ?? null;
  const paused = gamesOn(board.events ?? []);
  const all = specs().filter((s) => s.oracle.src !== "poly" || (year === POLY_SEASON && s.oracle.slug));

  const series = [...new Set(all.map((s) => (s.oracle.src === "kalshi" ? s.oracle.series : "")).filter(Boolean))];
  const slugs = [...new Set(all.map((s) => (s.oracle.src === "poly" ? s.oracle.slug : "")).filter(Boolean))];
  const [espn, kal, pol] = await Promise.all([
    settled(get(`${ESPN_CORE}/seasons/${year}/futures?limit=200`)),
    inBatches(series, 2, async (s) => [s, (await settled(get(`${KALSHI}/events?series_ticker=${s}&with_nested_markets=true&limit=200`)))?.events ?? null] as const),
    inBatches(slugs, 3, async (s) => [s, (await settled(get(`${POLY}/events?slug=${s}`)))?.[0] ?? null] as const),
  ]);
  const kalBy = new Map(kal), polBy = new Map(pol), markets: any[] = espn?.items ?? [];
  const names = await athleteNames(markets);

  const ext = (s: Spec) => `nflx:${year}:${s.slug}`;
  const { data: have } = await db.from("matches").select("id,external_id,status").in("external_id", all.map(ext));
  const haveBy = new Map((have ?? []).map((m: any) => [m.external_id, m]));
  const out: Record<string, unknown> = {}, errors: string[] = [];
  let quoted = 0, graded = 0;

  for (const spec of all) {
    try {
      const oracle = spec.oracle.src === "kalshi" ? kalshiOracle(spec, kalBy.get(spec.oracle.series) ?? [], yy) : polyOracle(polBy.get(spec.oracle.slug));
      let m: any = haveBy.get(ext(spec)) ?? null;
      if (m && m.status !== "open") { out[spec.slug] = "settled"; continue; }
      if (!oracle) { // no way to check or grade right now: take the picks off the board until it is back
        if (m) await db.from("outcomes").update({ active: false }).eq("match_id", m.id).eq("active", true);
        throw new Error("the settling market could not be read");
      }
      // 1) grade what is official
      let done = false;
      const gone = new Set<string>();
      if (m) {
        const outs = await pages((a, b) => db.from("outcomes").select("id,label,player,point,result,sel_key").eq("match_id", m.id).order("id").range(a, b));
        const g = grade(spec, outs as Out[], oracle);
        if (g.error) errors.push(`${spec.slug}: ${g.error}`);
        if (g.results.length) {
          for (const c of chunks(g.results.map((r) => r.id), 200)) await db.from("outcomes").update({ active: false }).in("id", c);
          const { error: e1 } = await db.rpc("set_outcome_results", { p_results: g.results });
          if (e1) throw new Error(`set results: ${e1.message}`);
          await db.rpc("apply_outcome_results", { p_match: m.id });
          graded += g.results.length;
        }
        const final = new Set(g.results.map((r) => r.id));
        for (const o of outs) if (o.result || final.has(o.id)) gone.add(o.sel_key);
        done = g.done;
        if (done) { await db.from("outcomes").update({ active: false }).eq("match_id", m.id); await db.from("matches").update({ status: "settled", settled_at: ts }).eq("id", m.id); out[spec.slug] = "settled now"; continue; }
      }
      // 2) prices
      const closes = spec.closes === "regular" ? regularEnd : seasonEnd;
      if (paused || !closes || new Date(closes).getTime() <= Date.now()) {
        if (m) await db.from("outcomes").update({ active: false }).eq("match_id", m.id).eq("active", true);
        out[spec.slug] = paused ? "paused: games on" : "closed"; continue;
      }
      const src = spec.price === "espn" ? markets.find((x: any) => spec.espn!.test(String(x.displayName ?? x.name ?? "")) || spec.espn!.test(String(x.name ?? ""))) : null;
      const rows = (spec.price === "espn" ? espnRows(spec, src, names, oracle) : marketRows(spec, oracle, spec.price === "kalshi" ? "Kalshi" : "Polymarket"))
        .map((r) => ({ ...r, market_key: "outrights", sel_key: `outrights|${r.label}|${r.player ?? ""}|${r.point ?? ""}`, active: true, updated_at: ts }))
        .filter((r) => !gone.has(r.sel_key));
      if (!rows.length) { if (m) await db.from("outcomes").update({ active: false }).eq("match_id", m.id).eq("active", true); out[spec.slug] = 0; continue; }
      const up = await db.from("matches").upsert({
        source: "futures", external_id: ext(spec), sport_key: `nflx:${spec.slug}`, sport: "American Football", league: "NFL",
        home: spec.title, away: "NFL futures", commence_time: closes, odds_home: 1.01, odds_away: 1.01, odds_draw: null, bookmaker: rows[0].book, odds_updated_at: ts,
      }, { onConflict: "external_id" }).select("id,status").single();
      if (up.error) throw new Error(`match upsert: ${up.error.message}`);
      m = up.data; if (m.status !== "open") continue;
      const { error: e2 } = await db.from("outcomes").upsert(rows.map((r) => ({ ...r, match_id: m.id })), { onConflict: "match_id,sel_key" });
      if (e2) throw new Error(`outcomes upsert: ${e2.message}`);
      await db.from("outcomes").update({ active: false }).eq("match_id", m.id).eq("active", true).lt("updated_at", ts);
      quoted += rows.length; out[spec.slug] = rows.length;
    } catch (e) { errors.push(`${spec.slug}: ${msg(e)}`); out[spec.slug] = { error: msg(e) }; }
  }
  await db.from("sync_state").upsert({ key: "nflx", last_ok_at: ts, last_error: errors.length ? errors.join(" | ").slice(0, 900) : null, games_upserted: quoted });
  return { ok: true, year, paused, quoted, graded, espn: !!espn, markets: out };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try { return json(await run()); }
  catch (e) { await db.from("sync_state").upsert({ key: "nflx", last_error: msg(e) }); return json({ error: msg(e) }, 502); }
});
