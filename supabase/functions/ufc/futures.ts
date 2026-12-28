// The UFC's long-dated markets for sync-kalshi-futures (sport key "ufcx:<type>:<name>"), all by fighter:
//  title  who holds each division's belt at the end of the year (Kalshi); p4p  the pound-for-pound #1 (Polymarket)
//  next   who a fighter meets next (Kalshi); nextpm  the same on Polymarket, for fighters Kalshi doesn't ask about
//  again  a named fighter to fight before a date (Kalshi); say  a yes/no question about one fighter (Polymarket)
// `named` reads each event's own title, so a new division, fighter or year comes up without a change here.
const DIV: Record<string, string> = { "Women's Bantamweight": "", "Women's Flyweight": "", "Women's Strawweight": "", Flyweight: "", Bantamweight: "", Featherweight: "", Lightweight: "", Welterweight: "", Middleweight: "", "Light Heavyweight": "", Heavyweight: "" };
const year = (t: string) => /\b(20\d\d)\b/.exec(t)?.[1] ?? "";
type Ev = { title?: string; sub_title?: string };
// "Heavyweight Title on Dec 31, 2027?" -> "Heavyweight champion at the end of 2027"
export const titleName = (e: Ev) => { const t = String(e.title ?? ""), d = t.replace(/ Title\b.*$/i, "").trim(); return d in DIV && year(t) ? `${d} champion at the end of ${year(t)}` : null; };
// "Who will Ciryl Gane fight next?", "UFC: Who Will Petr Yan Fight Next?" -> "Petr Yan’s next opponent"
export const nextName = (e: Ev) => { const x = /Who will (.+?) fight next\?/i.exec(String(e.title ?? "")); return x ? `${x[1]}’s next opponent` : null; };
export const againName = (e: Ev) => { const x = /^(.+?) to fight again before (20\d\d)/i.exec(String(e.title ?? "")); return x ? `To fight again before ${x[2]}` : null; };
export const p4pName = (e: Ev) => `Pound-for-pound #1 at the end of ${year(String(e.title ?? ""))}`;
// "Will Islam Makhachev retire from the UFC by the end of 2027?" -> the fighter, and "To retire from the UFC by the end of 2027"
const SAY = /^Will (.+?) (retire from|return to) the UFC by (.+?)\?$/i;
export const sayName = (e: Ev) => { const x = SAY.exec(String(e.title ?? "")); return x ? `To ${x[2].toLowerCase()} the UFC by ${x[3]}` : null; };
export const sayWho = (e: Ev) => SAY.exec(String(e.title ?? ""))?.[1] ?? "";
export const UFC_FUTURES = [
  { sport: "ufc", type: "title", name: "title", title: "UFC champion", kind: "one", who: "person", src: "kalshi", series: "KXUFCTITLE", each: true, named: titleName },
  { sport: "ufc", type: "p4p", name: "p4p", title: "Pound-for-pound #1", kind: "one", who: "person", src: "poly", poly: { tag: "ufc", title: /Pound-For-Pound #1 at the end of 20\d\d/i }, each: true, named: p4pName },
  { sport: "ufc", type: "next", name: "next", title: "Next opponent", kind: "one", who: "person", src: "kalshi", series: "KXMMAFIGHTNEXT", each: true, named: nextName },
  { sport: "ufc", type: "nextpm", name: "next", title: "Next opponent", kind: "one", who: "person", src: "poly", poly: { tag: "ufc", title: /Who will .+? fight next\?/i }, each: true, named: nextName },
  { sport: "ufc", type: "again", name: "again", title: "To fight again", kind: "yes", who: "person", src: "kalshi", series: "KXUFCFIGHTOCCUR", each: true, named: againName },
  { sport: "ufc", type: "say", name: "say", title: "Yes or no", kind: "yes", who: "person", src: "poly", poly: { tag: "ufc", title: SAY }, each: true, named: sayName, subject: sayWho },
] as const;
