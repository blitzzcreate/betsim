// Reading Kalshi and Polymarket for tennis, shared by the tennis and live functions. No key is needed and nothing costs credits.
export const K = "https://api.elections.kalshi.com/trade-api/v2", PM = "https://gamma-api.polymarket.com", CLOB = "https://clob.polymarket.com";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const chunks = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
export async function get(url: string, what: string, init: RequestInit = {}): Promise<any> {
  for (let i = 0; ; i++) {
    const r = await fetch(url, { ...init, headers: { Accept: "application/json", "User-Agent": "BetSim/1.0 (play-money simulator)", ...(init.headers ?? {}) } });
    if (r.ok) return await r.json();
    await r.body?.cancel(); if (r.status === 404) return null;
    if (i >= 5 || (r.status !== 429 && r.status < 500)) throw new Error(`${what} ${r.status}`);
    await sleep(Math.max(500 * 2 ** i, Math.min(5000, 1000 * Number(r.headers.get("x-ratelimit-reset") ?? 0))) + Math.random() * 300); // Kalshi says when it will answer again
  }
}
export async function seriesOpen(series: string) {
  const out: any[] = []; let cur = "";
  for (let i = 0; i < 5; i++) {
    const d = await get(`${K}/markets?series_ticker=${series}&status=open&limit=1000${cur ? `&cursor=${cur}` : ""}`, "kalshi");
    out.push(...(d?.markets ?? [])); cur = d?.cursor ?? ""; if (!cur) break;
  }
  return out;
}
export async function byTicker(tickers: string[]) {
  const out = new Map<string, any>();
  for (const c of chunks([...new Set(tickers)], 100)) for (const mk of (await get(`${K}/markets?limit=1000&tickers=${c.map(encodeURIComponent).join(",")}`, "kalshi"))?.markets ?? []) out.set(mk.ticker, mk);
  return out;
}
export const eventMarkets = async (event: string) => ((await get(`${K}/markets?event_ticker=${encodeURIComponent(event)}&limit=200`, "kalshi"))?.markets ?? []) as any[];
// Kalshi's list of matches from `from` on
export async function matchList(from: number) {
  const out: any[] = [];
  for (const type of ["tennis_tournament_singles", "tennis_tournament_doubles"]) for (let cur = "", i = 0; i < 4; i++) {
    const d = await get(`${K}/milestones?limit=500&type=${type}&minimum_start_date=${new Date(from).toISOString().slice(0, 19)}Z${cur ? `&cursor=${cur}` : ""}`, "kalshi");
    out.push(...(d?.milestones ?? [])); cur = d?.cursor ?? ""; if (!cur || !d?.milestones?.length) break;
  }
  return out;
}
// The official live score of each match, by its id in Kalshi's list
export async function scoresOf(ids: string[]) {
  const out = new Map<string, any>();
  for (const c of chunks([...new Set(ids)], 100)) for (const x of (await get(`${K}/live_data/batch?${c.map((i) => `milestone_ids=${i}`).join("&")}`, "kalshi"))?.live_datas ?? []) out.set(x.milestone_id, x.details);
  return out;
}
// Polymarket's order book for these markets: what the first outcome sells for (bid) and costs (ask) right now
const tokens = (mk: any): string[] => { try { return Array.isArray(mk.clobTokenIds) ? mk.clobTokenIds : JSON.parse(mk.clobTokenIds ?? "[]"); } catch { return []; } };
export async function books(mks: any[]) {
  const out = new Map<string, { bid: number | null; ask: number | null }>(), n = (v: any) => { const x = Number(v); return v != null && x > 0 && x < 1 ? x : null; };
  for (const c of chunks(mks.filter((m) => !m.closed && tokens(m).length === 2), 200)) {
    const d = await get(`${CLOB}/prices`, "polymarket", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(c.flatMap((m) => ["BUY", "SELL"].map((side) => ({ token_id: tokens(m)[0], side })))) });
    for (const m of c) { const p = d?.[tokens(m)[0]]; if (p) out.set(String(m.id), { bid: n(p.BUY), ask: n(p.SELL) }); }
  }
  return out;
}
export async function polyMarkets(ids: string[]) {
  const out = new Map<string, any>(), some = async (l: string[], x: string) => { for (const c of chunks(l, 40)) for (const m of (await get(`${PM}/markets?${c.map((i) => `id=${i}`).join("&")}&limit=100${x}`, "polymarket")) ?? []) out.set(String(m.id), m); };
  await some([...new Set(ids)], ""); const left = [...new Set(ids)].filter((i) => !out.has(i)); if (left.length) await some(left, "&closed=true"); // closed markets are only listed when asked for
  return out;
}
export const polyEvents = async (ids: string[]) => { const out: any[] = []; for (const c of chunks([...new Set(ids)], 40)) out.push(...((await get(`${PM}/events?${c.map((i) => `id=${i}`).join("&")}&limit=100`, "polymarket")) ?? [])); return out; };
