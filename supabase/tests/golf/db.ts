// Stands in for the Supabase client in the golf tests (import_map.json points the functions here): tables are arrays in memory with ids,
// unique keys, "!inner" joins, paging and the grading functions, enough to run the golf and futures functions start to finish.
type Rec = Record<string, any>;
export const tables: Record<string, Rec[]> = {};
export const calls: { name: string; args: any }[] = [];
export const writes: Record<string, number> = {};
const PARENT: Rec = { matches: "match_id", outcomes: "outcome_id" }, ID = new Set(["matches", "outcomes", "bets", "parlay_legs"]), FILL: Record<string, Rec> = { matches: { status: "open", futures_held: null, kalshi: null, info: null }, outcomes: { result: null, active: true, ext: null, side: null } };
const t = (n: string) => (tables[n] ??= []), get = (r: Rec, c: string) => c.split(".").reduce((a: any, k) => a?.[k], r), copy = (x: any) => structuredClone(x);
class Query {
  private tests: ((r: Rec) => boolean)[] = []; private op = "select"; private patch: any; private keys: string[] = []; private join: string[] = []; private sort: [string, boolean][] = []; private a = 0; private z = 999; private one = 0;
  constructor(private n: string) {}
  select(cols = "*") { this.join = [...cols.matchAll(/(\w+)!inner/g)].map((m) => m[1]); return this; }
  insert(v: any) { this.op = "insert"; this.patch = v; return this; } update(v: any) { this.op = "update"; this.patch = v; return this; } delete() { this.op = "delete"; return this; }
  upsert(v: any, o: any = {}) { this.op = "upsert"; this.patch = v; this.keys = String(o.onConflict ?? ({ golf_board: "match_id", fut_history: "ext" } as Rec)[this.n] ?? "key").split(","); return this; }
  private w(f: (r: Rec) => boolean) { this.tests.push(f); return this; }
  eq(c: string, v: any) { return this.w((r) => get(r, c) === v); } neq(c: string, v: any) { return this.w((r) => get(r, c) !== v); } in(c: string, v: any[]) { return this.w((r) => v.includes(get(r, c))); }
  is(c: string, v: any) { return this.w((r) => (get(r, c) ?? null) === v); } not(c: string, _o: string, v: any) { return this.w((r) => (get(r, c) ?? null) !== v); }
  lt(c: string, v: any) { return this.w((r) => get(r, c) < v); } lte(c: string, v: any) { return this.w((r) => get(r, c) <= v); } gt(c: string, v: any) { return this.w((r) => get(r, c) > v); } gte(c: string, v: any) { return this.w((r) => get(r, c) >= v); }
  like(c: string, p: string) { const re = new RegExp("^" + p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll("%", ".*") + "$"); return this.w((r) => re.test(String(get(r, c) ?? ""))); }
  order(c: string, o: any = {}) { this.sort.push([c, o.ascending !== false]); return this; } range(a: number, z: number) { this.a = a; this.z = Math.min(z, a + 999); return this; } limit(n: number) { this.z = Math.min(999, n - 1); return this; }
  single() { this.one = 1; return this; } maybeSingle() { this.one = 2; return this; }
  private add(v: Rec) { const r = { ...(FILL[this.n] ?? {}), ...(ID.has(this.n) ? { id: t(this.n).reduce((m, x) => Math.max(m, x.id), 0) + 1 } : {}), ...copy(v) }; t(this.n).push(r); return r; }
  private run(): any {
    if (this.op === "insert" || this.op === "upsert") {
      const out = [this.patch].flat().map((v: Rec) => { const was = this.op === "upsert" && t(this.n).find((r) => this.keys.every((k) => r[k] === v[k])); writes[this.n] = (writes[this.n] ?? 0) + 1; return was ? Object.assign(was, copy(v)) : this.add(v); });
      return { data: copy(this.one ? out[0] : out), error: null };
    }
    const full = (r: Rec) => ({ ...r, ...Object.fromEntries(this.join.map((j) => [j, t(j).find((p) => p.id === r[PARENT[j]])])) });
    let hits = t(this.n).filter((r) => { const x = this.join.length ? full(r) : r; return this.join.every((j) => (x as Rec)[j]) && this.tests.every((f) => f(x)); });
    if (this.op === "update") { for (const r of hits) Object.assign(r, copy(this.patch)); writes[this.n] = (writes[this.n] ?? 0) + hits.length; return { data: null, error: null }; }
    if (this.op === "delete") { tables[this.n] = t(this.n).filter((r) => !hits.includes(r)); return { data: null, error: null }; }
    for (const [c, up] of [...this.sort].reverse()) hits = [...hits].sort((x, y) => (get(x, c) < get(y, c) ? -1 : get(x, c) > get(y, c) ? 1 : 0) * (up ? 1 : -1));
    const rows = hits.slice(this.a, this.z + 1).map((r) => copy(this.join.length ? full(r) : r)); return { data: this.one ? rows[0] ?? null : rows, error: this.one === 1 && !rows.length ? { message: "no row" } : null };
  }
  then(ok: (v: any) => any, no?: (e: unknown) => any) { return new Promise((r) => r(this.run())).then(ok, no); }
}
const grade = (live: boolean) => ({ p_results }: any) => { let n = 0; for (const r of p_results) { const o = t("outcomes").find((x) => x.id === r.id); if (o && o.result == null && (o.market_key === "live") === live) { o.result = r.result; n++; } } return n; };
export const rpc: Record<string, (a: any) => any> = { set_outcome_results: grade(false), set_live_results: grade(true),
  apply_outcome_results: ({ p_match }: any) => { let n = 0; for (const b of t("bets")) if (b.match_id === p_match && b.status === "pending") { const o = t("outcomes").find((x) => x.id === b.outcome_id); if (o?.result) { b.status = o.result; n++; } } return n; } };
export const createClient = () => ({ from: (n: string) => new Query(n), functions: { invoke: () => Promise.resolve({ data: null, error: null }) }, rpc: (name: string, args: any = {}) => { calls.push({ name, args }); return Promise.resolve({ data: rpc[name]?.(args) ?? null, error: null }); } });
