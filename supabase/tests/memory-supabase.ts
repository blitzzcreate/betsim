// Stands in for the Supabase client in tennis.test.ts (import_map_tennis.json): like fake-supabase.ts, tables are arrays in memory, and
// here insert, upsert (by its conflict columns) and select-after-write work too, so a whole sync can be run and looked at.
type Rec = Record<string, any>;
export const tables: Record<string, Rec[]> = {};
export const calls: { name: string; args: any }[] = [];
export const rpc: Record<string, (args: any) => any> = {};
const PARENT: Rec = { matches: "match_id", outcomes: "outcome_id" }, KEY: Rec = { sync_state: "key", app_config: "key" };
let next = 1;
const get = (r: Rec, col: string) => col.split(".").reduce((a: any, k) => a?.[k], r);

class Query {
  private tests: ((r: Rec) => boolean)[] = []; private op = "select"; private val: any = null; private join = ""; private one = false; private back = false; private at = 0; private to = Infinity; private keys: string[] = []; private skip = false; private by = "";
  constructor(private table: string) {}
  select(cols = "*") { this.join = /(\w+)!inner/.exec(cols)?.[1] ?? ""; this.back = true; return this; }
  insert(v: any) { this.op = "insert"; this.val = v; this.back = false; return this; }
  upsert(v: any, o: any = {}) { this.op = "upsert"; this.val = v; this.back = false; this.keys = (o.onConflict ?? KEY[this.table] ?? "id").split(","); this.skip = !!o.ignoreDuplicates; return this; }
  update(v: any) { this.op = "update"; this.val = v; this.back = false; return this; }
  eq(c: string, v: any) { return this.where((r) => get(r, c) === v); }
  neq(c: string, v: any) { return this.where((r) => get(r, c) !== v); }
  in(c: string, v: any[]) { return this.where((r) => v.includes(get(r, c))); }
  is(c: string, v: any) { return this.where((r) => (get(r, c) ?? null) === v); }
  not(c: string, _is: string, v: any) { return this.where((r) => (get(r, c) ?? null) !== v); }
  lt(c: string, v: any) { return this.where((r) => get(r, c) < v); }
  lte(c: string, v: any) { return this.where((r) => get(r, c) <= v); }
  gt(c: string, v: any) { return this.where((r) => get(r, c) > v); }
  gte(c: string, v: any) { return this.where((r) => get(r, c) >= v); }
  like(c: string, v: string) { const re = new RegExp("^" + v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll("%", ".*") + "$"); return this.where((r) => re.test(String(get(r, c) ?? ""))); }
  order(c: string) { this.by ||= c; return this; }
  limit(n: number) { this.to = this.at + n; return this; }
  range(a: number, b: number) { this.at = a; this.to = b + 1; return this; }
  single() { this.one = true; return this; }
  maybeSingle() { this.one = true; return this; }
  private where(t: (r: Rec) => boolean) { this.tests.push(t); return this; }
  private run() {
    const all = (tables[this.table] ??= []); let hits: Rec[] = [];
    if (this.op === "insert" || this.op === "upsert") for (const v of [this.val].flat()) {
      const had = this.op === "upsert" ? all.find((r) => this.keys.every((k) => r[k] === v[k])) : null;
      if (had) { if (!this.skip) { Object.assign(had, v); hits.push(had); } } else { const r = { ...("id" in v || KEY[this.table] ? {} : { id: next++ }), ...(this.table === "outcomes" ? { result: null } : this.table === "matches" ? { status: "open" } : {}), ...v }; all.push(r); hits.push(r); }
    } else {
      const parent = this.join && PARENT[this.join], full = (r: Rec) => (parent ? { ...r, [this.join]: (tables[this.join] ?? []).find((p) => p.id === r[parent]) } : r);
      hits = all.filter((r) => { const x = full(r); return (!parent || x[this.join]) && this.tests.every((t) => t(x)); });
      if (this.op === "update") for (const r of hits) Object.assign(r, structuredClone(this.val)); else hits = hits.map(full);
      if (this.by) hits.sort((a, b) => (a[this.by] < b[this.by] ? -1 : 1));
      hits = hits.slice(this.at, this.to);
    }
    const rows = this.back ? hits.map((r) => structuredClone(r)) : null;
    return { data: this.one ? rows?.[0] ?? null : rows, error: null };
  }
  then(ok: (v: any) => any, no?: (e: unknown) => any) { return new Promise((r) => r(this.run())).then(ok, no); }
}
export const createClient = () => ({ from: (t: string) => new Query(t), functions: { invoke: () => Promise.resolve({ error: null }) },
  rpc: (name: string, args: any = {}) => { calls.push({ name, args }); return Promise.resolve({ data: rpc[name]?.(args) ?? null, error: null }); } });
