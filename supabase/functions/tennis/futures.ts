// Tennis futures for sync-kalshi-futures: Grand Slam and other titles, year-end rankings and Grand Slams won in a year.
// Players go by Kalshi's own names ("person"), the same ones its matches use, so a player's picks pause while they are on court.
import type { Spec } from "../sync-kalshi-futures/index.ts";

const T: Omit<Spec, "type" | "name" | "title"> = { sport: "tennis", kind: "one", who: "person", src: "kalshi", each: true, dated: true };
const year = (ev: any) => "20" + (/-[A-Z]*(\d\d)/.exec(String(ev?.event_ticker ?? ""))?.[1] ?? "");
// "Australian Open Women's Singles Winner" -> "Australian Open women's singles winner"
export const titleName = (ev: any) => String(ev?.title ?? "").replace(/\b((?:Wom|M)en's) (Singles|Doubles)\b/, (_, a, b) => `${a.toLowerCase()} ${b.toLowerCase()}`).replace(/\s*Winner$/i, "") + " winner";
export const TENNIS: Spec[] = [
  { ...T, type: "champ", name: "m", title: "Men's titles", series: "KXATP", named: titleName },
  { ...T, type: "champ", name: "w", title: "Women's titles", series: "KXWTA", named: titleName },
  { ...T, type: "champ", name: "finals-m", title: "ATP Finals winner", series: "KXATPFINALS", named: (e) => `ATP Finals winner ${year(e)}` },
  { ...T, type: "champ", name: "finals-w", title: "WTA Finals winner", series: "KXWTAFINALS", named: (e) => `WTA Finals winner ${year(e)}` },
  { ...T, type: "champ", name: "united", title: "United Cup winner", series: "KXUNITEDCUP", named: (e) => `United Cup winner ${year(e)}` },
  { ...T, type: "champ", name: "davis", title: "Davis Cup winner", series: "KXDAVISCUP", named: (e) => `Davis Cup winner ${year(e)}` },
  { ...T, type: "champ", name: "laver", title: "Laver Cup winner", series: "KXLAVERCUP", named: (e) => `Laver Cup winner ${year(e)}` },
  { ...T, type: "champ", name: "sixkings", title: "Six Kings Slam winner", series: "KXSIXKINGS", named: (e) => `Six Kings Slam winner ${year(e)}` },
  { ...T, type: "slam", name: "m", title: "To win a men's Grand Slam", series: "KXATPGRANDSLAM", kind: "yes", named: (e) => `To win a men's Grand Slam in ${year(e)}` },
  { ...T, type: "slam", name: "w", title: "To win a women's Grand Slam", series: "KXWTAGRANDSLAM", kind: "yes", named: (e) => `To win a women's Grand Slam in ${year(e)}` },
  // "Jannik Sinner: Grand Slam wins in 2027": 1+, 2+..., so more than one can come true
  { ...T, type: "slam", name: "count", title: "Grand Slams won", series: "KXGRANDSLAM", kind: "yes", named: (e) => String(e?.title ?? "") },
  { ...T, type: "rank", name: "no1-m", title: "Men's year-end No. 1", series: "KXATP1RANK", named: (e) => `Men's year-end No. 1, ${year(e)}` },
  { ...T, type: "rank", name: "no1-w", title: "Women's year-end No. 1", series: "KXWTA1RANK", named: (e) => `Women's year-end No. 1, ${year(e)}` },
  { ...T, type: "top5", name: "m", title: "To end the year in the men's top 5", series: "KXATPT5RANK", kind: "yes", named: (e) => `To end ${year(e)} in the men's top 5` },
  { ...T, type: "rank", name: "h2h-m", title: "Higher ranked", series: "KXATPRANKH2H", named: (e) => pairTitle(e) },
  { ...T, type: "rank", name: "h2h-w", title: "Higher ranked", series: "KXWTARANKH2H", named: (e) => pairTitle(e) },
  // next year's No. 1, until Kalshi lists it
  ...([["m", "ATP", "Men's", "KXATP1RANK"], ["w", "WTA", "Women's", "KXWTA1RANK"]] as const).map(([n, t, who, unless]): Spec => ({ ...T, each: false, src: "poly", type: "rank", name: `no1-${n}-next`, title: `${who} year-end No. 1`, unless,
    poly: { tag: "tennis", title: new RegExp(`^20\\d\\d ${t} Year-End No\\. 1$`) }, named: (e) => `${who} year-end No. 1, ${/^20\d\d/.exec(String(e?.title ?? ""))?.[0] ?? ""}` })),
];
function pairTitle(e: any) {
  const n = (e?.markets ?? []).map((m: any) => String(m.yes_sub_title ?? "")).filter(Boolean).sort();
  return `Higher ranked at the end of ${year(e)}: ${n.join(" or ")}`;
}
