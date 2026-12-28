// A small in-memory stand-in for the Supabase client that also keeps what is upserted (fake-supabase.ts only writes it down), so a
// whole evening can be played through the ufc and live functions. Only the query steps those two use are here.
type Rec = Record<string, any>;
export const tables: Record<string, Rec[]> = {};
export const calls: { name: string; args: any }[] = [];
export const rpc: Record<string, (args: any) => any> = {};
const PK: Rec = { sync_state: "key", app_config: "key", live_charts: "ticker" }, LINK: Rec = { matches: "match_id", outcomes: "outcome_id" }; let id = 0;
const at = (r: Rec, col: string) => col.split(".").reduce((a: any, k) => a?.[k], r), copy = (v: any) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
export const writes: Rec = {};
class Query {
  private tests: ((r: Rec) => boolean)[] = []; private op = "select"; private patch: any; private opts: any = {}; private join = ""; private a = 0; private b = Infinity; private one = false;
  constructor(private t: string) {}
  select(cols = "*") { this.join = /(\w+)!inner/.exec(cols)?.[1] ?? ""; return this; }
  upsert(v: any, o: any = {}) { this.op = "upsert"; this.patch = v; this.opts = o; return this; }
  update(v: any) { this.op = "update"; this.patch = v; return this; }
  private w(t: (r: Rec) => boolean) { this.tests.push(t); return this; }
  eq(c: string, v: any) { return this.w((r) => at(r, c) === v); } neq(c: string, v: any) { return this.w((r) => at(r, c) !== v); }
  in(c: string, v: any[]) { return this.w((r) => v.includes(at(r, c))); } is(c: string, v: any) { return this.w((r) => (at(r, c) ?? null) === v); }
  not(c: string, _o: string, v: any) { return this.w((r) => (at(r, c) ?? null) !== v); } like(c: string, v: string) { return this.w((r) => new RegExp("^" + v.replaceAll("%", ".*") + "$").test(String(at(r, c) ?? ""))); }
  lt(c: string, v: any) { return this.w((r) => at(r, c) < v); } lte(c: string, v: any) { return this.w((r) => at(r, c) <= v); } gte(c: string, v: any) { return this.w((r) => at(r, c) >= v); }
  order() { return this; } limit(n: number) { this.b = n; return this; } range(a: number, b: number) { this.a = a; this.b = b + 1; return this; }
  single() { this.one = true; return this; } maybeSingle() { this.one = true; return this; }
  private run() {
    const all = (tables[this.t] ??= []); let out: Rec[] = [];
    if (this.op === "upsert") {
      const keys = String(this.opts.onConflict ?? PK[this.t] ?? "id").split(",");
      for (const v of [this.patch].flat()) {
        const had = all.find((r) => keys.every((k) => r[k] === v[k])); writes[this.t] = (writes[this.t] ?? 0) + 1;
        if (had && this.opts.ignoreDuplicates) continue;
        if (had) out.push(Object.assign(had, copy(v))); else { const r = { id: ++id, result: null, ...(this.t === "matches" ? { status: "open" } : {}), ...copy(v) }; all.push(r); out.push(r); }
      }
    } else {
      out = all.filter((r) => { const x = this.join ? { ...r, [this.join]: (tables[this.join] ?? []).find((p) => p.id === r[LINK[this.join]]) } : r; return (!this.join || x[this.join]) && this.tests.every((t) => t(x)); });
      if (this.op === "update") for (const r of out) { Object.assign(r, copy(this.patch)); writes[this.t] = (writes[this.t] ?? 0) + 1; }
    }
    const rows = copy(out.slice(this.a, this.b)).map((r: Rec) => (this.join ? { ...r, [this.join]: copy((tables[this.join] ?? []).find((p) => p.id === r[LINK[this.join]])) } : r));
    return { data: this.one ? rows[0] ?? null : rows, error: null };
  }
  then(ok: (v: any) => any, no?: (e: unknown) => any) { return new Promise((r) => r(this.run())).then(ok, no); }
}
export const createClient = (_u?: string, _k?: string) => ({ from: (t: string) => new Query(t), rpc: (name: string, args: any = {}) => { calls.push({ name, args }); return Promise.resolve({ data: rpc[name]?.(args) ?? null, error: null }); } });
