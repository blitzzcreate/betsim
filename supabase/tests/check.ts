// What the tests share. eq: the two must match. known: a bug we know about, written with the answer the README promises. It is
// listed on every run without failing it, and fails once the answer comes out right, so the marker gets taken off.
let n = 0, bad = 0, open = 0;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export function eq(got: unknown, want: unknown, what: string) {
  if (same(got, want)) n++; else { bad++; console.log("FAIL", what, JSON.stringify(got), "want", JSON.stringify(want)); }
}
export function known(got: unknown, want: unknown, what: string) {
  if (same(got, want)) { bad++; console.log("FAIL", what, "is fixed: change known() to eq()"); } else { open++; console.log("KNOWN BUG", what, JSON.stringify(got), "want", JSON.stringify(want)); }
}
export function done() {
  console.log(n, "passed", bad, "failed", open, "known bugs");
  if (bad) throw new Error(`${bad} failed`);
}
