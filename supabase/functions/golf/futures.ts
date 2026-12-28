// Golf's season markets for sync-kalshi-futures: the majors, the Ryder Cup, TGL, a major in 2027, rankings and awards.
// type: major (who wins one), majwin and slam (yes picks), cup, captain, play (who plays the Ryder Cup or the Masters), tour (who comes
// back to the PGA Tour), rank (two golfers' places in the world ranking), award, mile (majors won in a year).
const Y = (e: any) => /\b(20\d\d)\b/.exec(String(e?.title ?? ""))?.[1] ?? "";
export function golfSpecs() {
  const out: any[] = [], k = (type: string, name: string, title: string, series: string, kind: string, x: any = {}) => out.push({ sport: "golf", type, name, title, kind, who: "person", src: "kalshi", series, dated: true, ...x });
  const p = (name: string, title: string, re: RegExp) => out.push({ sport: "golf", type: "award", name, title, kind: "one", who: "person", src: "poly", poly: { tag: "golf", title: re } });
  // every tournament's winner is in one series: each major is found by its code, and shows up when Kalshi lists it
  for (const [n, t, c] of [["masters", "The Masters winner", "MAST"], ["pgachamp", "PGA Championship winner", "PGC"], ["usopen", "US Open winner", "USO"], ["theopen", "The Open winner", "THOC"]]) k("major", n, t, "KXPGATOUR", "one", { ev: new RegExp(`-${c}\\d\\d$`) });
  // one event a period ("in 2027", "before 2030"), each a market of its own
  k("majwin", "major", "To win a major", "KXGOLFMAJOR", "yes", { each: true, titled: (e: any) => `To win a major ${/before/i.test(e.title ?? "") ? "before" : "in"} ${Y(e)}`.trim() });
  k("mile", "majors", "Majors won", "KXPGAMAJOR", "ou", { unit: "majors", titled: (e: any) => `Majors won in ${Y(e)}` });
  k("slam", "scheffler", "To win all four majors in one year", "KXSCOTTIESLAM", "yes", { as: "Scottie Scheffler" });
  k("cup", "ryder", "Ryder Cup winner", "KXPGARYDER", "one"); k("cup", "tgl", "TGL champion", "KXTGLCHAMPION", "one");
  k("captain", "europe", "Ryder Cup captain: Europe", "KXRYDERCUPCAPTAIN", "one", { ev: /EUR$/ }); k("captain", "usa", "Ryder Cup captain: USA", "KXRYDERCUPCAPTAIN", "one", { ev: /USA$/ });
  k("play", "rc-europe", "To play in the Ryder Cup for Europe", "KXPGACOMPETE", "yes", { ev: /-RCEUR/ }); k("play", "rc-usa", "To play in the Ryder Cup for the USA", "KXPGACOMPETE", "yes", { ev: /-RCUSA/ });
  k("play", "masters", "To play in the Masters", "KXPGACOMPETE", "yes", { ev: /-MAST/ });
  k("tour", "return", "To rejoin the PGA Tour", "KXPGARETURN", "yes", { titled: (e: any) => `To rejoin the PGA Tour${/ before .+$/i.exec(e.title ?? "")?.[0] ?? ""}` });
  k("rank", "h2h", "World ranking", "KXGOLFRANKH2H", "one", { each: true, titled: (e: any) => { const m = /^(.+?) vs\.? (.+?): Higher OWGR rank on (.+)$/i.exec(e.title ?? ""); return m ? `Higher in the world ranking on ${m[3]}: ${m[1]} v ${m[2]}` : "Higher in the world ranking"; } });
  p("poy", "PGA Tour Player of the Year", /^\d{4} PGA TOUR Player of the Year$/i); p("no1", "World No. 1 at the end of the year", /^\d{4} Year-End World No\. 1 Golfer$/i); p("first", "Next first-time major winner", /^First Player to Win Their First Major in \d{4}$/i);
  return out;
}
// A tournament on the week's board sells there, at prices read every minute, so its futures market stops selling (and still grades). While a
// major is being played, the markets it decides pause as well: this sync only looks every five minutes.
const MAJOR_MARKETS = ["major", "majwin", "mile", "slam", "award"];
export async function golfHold(db: any) {
  const { data, error } = await db.from("matches").select("kalshi,commence_time,info").eq("source", "odds_api").eq("sport_key", "golf").eq("status", "open"); if (error) throw new Error(`golf board: ${error.message}`);
  const f = (data ?? []).filter((m: any) => m.info?.kind === "field"), codes = new Set(f.map((m: any) => m.kalshi).filter(Boolean)), on = f.some((m: any) => m.info.major && Date.parse(m.commence_time) <= Date.now() && m.info.state !== "post");
  // Kalshi's date for a major is its last evening: betting on it here ends before the first round, just after midnight in New York
  return { closes: (spec: any, ext: string, at: string | null) => (spec.type !== "major" || !at ? at : codes.has(ext.split("-").pop()) ? null : new Date(Date.parse(at) - 3.75 * 864e5).toISOString()), paused: (spec: any) => on && MAJOR_MARKETS.includes(spec.type) };
}
