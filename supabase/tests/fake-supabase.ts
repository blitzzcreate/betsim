// Stands in for the Supabase client in functions.test.ts (import_map.json points the functions here): tables are plain arrays in
// memory, and rpc calls are written down and answered by the functions in `rpc`. Only the query steps the functions use are here.
type Rec = Record<string, any>;
export const tables: Record<string, Rec[]> = {};
export const calls: { name: string; args: any }[] = [];
export const rpc: Record<string, (args: any) => any> = {};
const get = (r: Rec, col: string) => col.split(".").reduce((a: any, k) => a?.[k], r);
const like = (v: any, p: string) => new RegExp("^" + p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll("%", ".*") + "$").test(String(v ?? ""));

class Query {
  private tests: ((r: Rec) => boolean)[] = [];
  private op = "select"; private patch: any = null; private join = ""; private max = Infinity; private one = false; private counted = false;
  constructor(private table: string) {}
  select(cols = "*", opts: any = {}) { this.join = /(\w+)!inner/.exec(cols)?.[1] ?? ""; this.counted = !!opts.count; return this; }
  insert(v: any) { this.op = "insert"; this.patch = v; return this; }
  upsert(v: any) { this.op = "upsert"; this.patch = v; return this; }
  update(v: any) { this.op = "update"; this.patch = v; return this; }
  eq(c: string, v: any) { return this.where((r) => get(r, c) === v); }
  neq(c: string, v: any) { return this.where((r) => get(r, c) !== v); }
  in(c: string, v: any[]) { return this.where((r) => v.includes(get(r, c))); }
  is(c: string, v: any) { return this.where((r) => (get(r, c) ?? null) === v); }
  not(c: string, _is: string, v: any) { return this.where((r) => (get(r, c) ?? null) !== v); }
  lt(c: string, v: any) { return this.where((r) => get(r, c) < v); }
  lte(c: string, v: any) { return this.where((r) => get(r, c) <= v); }
  gt(c: string, v: any) { return this.where((r) => get(r, c) > v); }
  gte(c: string, v: any) { return this.where((r) => get(r, c) >= v); }
  like(c: string, v: string) { return this.where((r) => like(get(r, c), v)); }
  limit(n: number) { this.max = n; return this; }
  single() { this.one = true; return this; }
  maybeSingle() { this.one = true; return this; }
  private where(t: (r: Rec) => boolean) { this.tests.push(t); return this; }
  private run() {
    const all = (tables[this.table] ??= []);
    if (this.op === "insert" || this.op === "upsert") { all.push(...[this.patch].flat()); return { data: null, error: null }; }
    const parent = this.join && ({ matches: "match_id", outcomes: "outcome_id" } as Rec)[this.join];
    const hits = all.filter((r) => {
      const x = parent ? { ...r, [this.join]: (tables[this.join] ?? []).find((p) => p.id === r[parent]) } : r;
      return (!parent || x[this.join]) && this.tests.every((t) => t(x));
    });
    if (this.op === "update") for (const r of hits) Object.assign(r, this.patch);
    const rows = hits.slice(0, this.max).map((r) => (parent ? { ...r, [this.join]: (tables[this.join] ?? []).find((p) => p.id === r[parent]) } : { ...r }));
    return { data: this.one ? rows[0] ?? null : rows, error: null, count: this.counted ? hits.length : null };
  }
  then(ok: (v: any) => any, no?: (e: unknown) => any) { return new Promise((r) => r(this.run())).then(ok, no); }
}
export const createClient = () => ({
  from: (t: string) => new Query(t),
  rpc: (name: string, args: any = {}) => { calls.push({ name, args }); return Promise.resolve({ data: rpc[name]?.(args) ?? null, error: null }); },
});
