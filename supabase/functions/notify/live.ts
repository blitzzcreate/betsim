// Live alert logic for BetSim. Pure functions only (no network, no database) so it can be tested on its own.
// Scores come from ESPN's free public feeds; nothing here uses odds or the Odds API.

export const pnorm = (s: any): string =>
  String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, "").replace(/[^a-z]/g, "");
const pv = (p: any, ...k: string[]) => k.reduce((a, x) => a + (p[x] ?? 0), 0);
const PSTAT: Record<string, [(p: any) => number, string]> = {
  pass_yds: [(p) => pv(p, "passing.passingYards"), "pass yds"], pass_tds: [(p) => pv(p, "passing.passingTouchdowns"), "pass TDs"],
  pass_completions: [(p) => pv(p, "passing.completions"), "completions"], pass_attempts: [(p) => pv(p, "passing.passingAttempts"), "pass attempts"],
  pass_interceptions: [(p) => pv(p, "passing.interceptions"), "INTs thrown"],
  rush_yds: [(p) => pv(p, "rushing.rushingYards"), "rush yds"], rush_attempts: [(p) => pv(p, "rushing.rushingAttempts"), "carries"],
  rush_tds: [(p) => pv(p, "rushing.rushingTouchdowns"), "rush TDs"], rush_longest: [(p) => pv(p, "rushing.longRushing"), "yd long rush"],
  receptions: [(p) => pv(p, "receiving.receptions"), "catches"], reception_yds: [(p) => pv(p, "receiving.receivingYards"), "rec yds"],
  reception_tds: [(p) => pv(p, "receiving.receivingTouchdowns"), "rec TDs"], reception_longest: [(p) => pv(p, "receiving.longReception"), "yd long catch"],
  rush_reception_yds: [(p) => pv(p, "rushing.rushingYards", "receiving.receivingYards"), "rush+rec yds"],
  rush_reception_tds: [(p) => pv(p, "rushing.rushingTouchdowns", "receiving.receivingTouchdowns"), "rush+rec TDs"],
  pass_rush_yds: [(p) => pv(p, "passing.passingYards", "rushing.rushingYards"), "pass+rush yds"],
  pass_rush_reception_yds: [(p) => pv(p, "passing.passingYards", "rushing.rushingYards", "receiving.receivingYards"), "total yds"],
  pass_rush_reception_tds: [(p) => pv(p, "passing.passingTouchdowns", "rushing.rushingTouchdowns", "receiving.receivingTouchdowns"), "total TDs"],
  sacks: [(p) => pv(p, "defensive.sacks"), "sacks"], solo_tackles: [(p) => pv(p, "defensive.soloTackles"), "solo tackles"],
  tackles_assists: [(p) => pv(p, "defensive.totalTackles"), "tackles"],
  assists: [(p) => pv(p, "defensive.totalTackles") - pv(p, "defensive.soloTackles"), "assists"],
  defensive_interceptions: [(p) => pv(p, "interceptions.interceptions"), "INTs"],
  field_goals: [(p) => pv(p, "kicking.fieldGoalsMade"), "field goals"], kicking_points: [(p) => pv(p, "kicking.totalKickingPoints"), "kicking pts"],
  pats: [(p) => pv(p, "kicking.extraPointsMade"), "extra pts"],
};

// ESPN summary -> { stats: { normalisedName: { "rushing.rushingYards": 62, ... } }, scorers: [names in order] }
export function parseBox(s: any) {
  const stats: Record<string, any> = {}, num = (v: any) => parseFloat(String(v)) || 0;
  for (const team of s?.boxscore?.players ?? []) for (const grp of team.statistics ?? []) for (const a of grp.athletes ?? []) {
    const name = pnorm(a.athlete?.displayName); if (!name) continue;
    const p = (stats[name] ??= {});
    (grp.keys ?? []).forEach((key: string, i: number) => {
      const raw = a.stats?.[i] ?? "0";
      if (key.includes("/")) { const [x, y] = String(raw).split("/").map(Number), [kx, ky] = key.split("/"); p[`${grp.name}.${kx}`] = x || 0; p[`${grp.name}.${ky}`] = y || 0; }
      else p[`${grp.name}.${key}`] = num(raw);
    });
  }
  const scorers: string[] = [];
  for (const sp of s?.scoringPlays ?? []) {
    const mm = String(sp.text ?? "").match(/^(.+?)\s+(\d+)\s+Yd/i);
    if (/touchdown/i.test(sp.type?.text ?? "") && mm) scorers.push(pnorm(mm[1]));
  }
  return { stats, scorers };
}

const nick = (t: any) => String(t ?? "").split(" ").slice(-1)[0];
const signed = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "") + Math.abs(n);
const lower = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);
const FULL = new Set(["h2h", "spreads", "totals"]);

export function selText(l: any): string {
  const pt = l.sel_point == null ? null : Number(l.sel_point), mk = String(l.market_key ?? "");
  if (mk.startsWith("player_")) {
    const who = l.sel_player || l.sel_label;
    if (mk.includes("anytime_td")) return `${who} to score`;
    if (mk.includes("1st_td")) return `${who} first touchdown`;
    return `${who} ${l.sel_label}${pt != null ? " " + pt : ""}`;
  }
  if (mk === "spreads") return `${nick(l.sel_label)} ${signed(pt ?? 0)}`;
  if (mk === "totals") return `${l.sel_label} ${pt}`;
  if (mk === "h2h") return `${nick(l.sel_label)} to win`;
  return String(l.sel_label ?? "Your pick");
}
export const scoreText = (l: any, g: any) => `${nick(l.away)} ${g.as}, ${nick(l.home)} ${g.hs}`;

// Status of one pick against the live score. k: pre | live | won | lost | void | unk
export function legStatus(l: any, g: any, box: any, nowMs: number): any {
  if (["won", "lost", "void"].includes(l.status)) return { k: l.status, good: l.status === "won", text: l.status };
  if (!(Date.parse(l.commence_time) <= nowMs)) return { k: "pre", text: "Not started" };
  const has = g && (g.state === "in" || g.state === "post") && Number.isFinite(g.as) && Number.isFinite(g.hs);
  if (!has) return { k: "unk", text: "In play" };
  const mk = String(l.market_key ?? ""), pt = l.sel_point == null ? null : Number(l.sel_point);
  if (mk.startsWith("player_")) {
    if (/_(q[1-4]|h[12])$/.test(mk) || !box) return { k: "unk", text: "In play" };
    const stat = mk.slice(7).replace(/_alternate$/, ""), who = pnorm(l.sel_player || l.sel_label);
    if (stat === "1st_td") {
      if (!box.scorers.length) return { k: "live", good: false, prop: true, text: "No TD yet", close: 1 };
      const hit = box.scorers[0] === who;
      return { k: hit ? "won" : "lost", good: hit, prop: true, text: hit ? "Scored first" : "Someone else scored first" };
    }
    let v: number, unit: string;
    if (stat === "anytime_td" || stat === "tds_over") { v = box.scorers.filter((n: string) => n === who).length; unit = v === 1 ? "TD" : "TDs"; }
    else if (PSTAT[stat]) { v = PSTAT[stat][0](box.stats[who] ?? {}); unit = PSTAT[stat][1]; }
    else return { k: "unk", text: "In play" };
    const target = pt == null ? 1 : Math.floor(pt) + 1, against = /^(under|no)$/i.test(l.sel_label);
    const prog = pt == null ? (v ? `${v} ${unit}` : `No ${unit.replace(/s$/, "")} yet`) : `${v} of ${pt} ${unit}`;
    if (v >= target) return against ? { k: "lost", good: false, prop: true, text: `Over the line with ${v} ${unit}` } : { k: "won", good: true, prop: true, text: `${v} ${unit}` };
    return { k: "live", good: against, prop: true, text: prog, close: (target - v) / target * 10 };
  }
  if (!FULL.has(mk) || l.sel_player) return { k: "unk", text: "In play" };
  const mine = l.sel_label === l.home ? g.hs - g.as : g.as - g.hs, tot = g.hs + g.as;
  if (mk === "h2h") return { k: "live", good: mine > 0, tie: mine === 0, close: Math.abs(mine), text: mine > 0 ? `Winning by ${mine}` : mine < 0 ? `Losing by ${-mine}` : "Tied" };
  if (mk === "spreads") { const m = mine + (pt ?? 0); return { k: "live", good: m > 0, tie: m === 0, close: Math.abs(m), text: m > 0 ? `Covering by ${Math.abs(m)}` : m < 0 ? `Short by ${Math.abs(m)}` : "Push as it stands" }; }
  if (l.sel_label === "Over") { const m = tot - (pt ?? 0); return m > 0 ? { k: "won", good: true, text: `${tot} points` } : { k: "live", good: false, close: -m, text: `Needs ${Math.ceil(-m + 1e-9) || 1} more` }; }
  const m = (pt ?? 0) - tot;
  return m > 0 ? { k: "live", good: true, close: m, text: `${m} under the line` } : { k: "lost", good: false, text: "Over the line" };
}
const tight = (s: any) => s.k === "live" && (s.prop ? s.close <= 2.5 : s.close <= 8);

// watch: rows from live_watch(); games: { "Away|Home": { state, as, hs, period } }; boxes: { "Away|Home": parseBox(...) }
// Returns the alerts to send and the marks to remember, so each alert is sent once.
export function liveAlerts(watch: any[], games: Record<string, any>, boxes: Record<string, any>, nowMs: number) {
  const alerts: any[] = [], marks: any[] = [], iso = new Date(nowMs).toISOString();
  for (const b of watch ?? []) {
    const prev = (b.marks ?? []).find((m: any) => Number(m.leg) === 0), flags = new Set<string>(prev?.flags ?? []);
    const quiet = prev?.alert_at && nowMs - Date.parse(prev.alert_at) < 10 * 60 * 1000;
    const legs = (b.legs ?? []).map((l: any) => { const key = l.away + "|" + l.home; return { l, g: games[key], s: legStatus(l, games[key], boxes[key], nowMs) }; });
    let a: any = null, state: string;
    if (b.kind === "single") {
      const { l, g, s } = legs[0], sc = g && Number.isFinite(g.as) ? " " + scoreText(l, g) + "." : "";
      state = s.k === "won" ? "w" : s.k === "lost" ? "x" : s.k === "live" ? (s.tie ? "t" : s.good ? "g" : "b") : "u";
      const late = g?.state === "in" && Number(g.period) >= 4;
      if (s.k === "won" && !flags.has("ph")) a = s.prop ? { kind: "prop", flag: "ph", title: "Prop hit", body: `${selText(l)} has hit: ${s.text}.` }
        : { kind: "lead", flag: "ph", title: "Pick hit", body: `${selText(l)} has hit with ${s.text}.${sc}` };
      else if (s.k === "lost" && !flags.has("xl")) a = { kind: "lead", flag: "xl", title: "Pick lost", body: `${selText(l)} can no longer win: ${lower(s.text)}.${sc}` };
      else if (!s.prop && prev && ["g", "b"].includes(prev.state) && ["g", "b"].includes(state) && prev.state !== state)
        a = { kind: "lead", title: "Lead change", body: `${selText(l)} is now ${state === "g" ? "winning" : "losing"}: ${lower(s.text)}.${sc}` };
      else if (late && tight(s) && !flags.has("cc")) a = { kind: "close", flag: "cc", title: "Close call", body: `${selText(l)}: ${lower(s.text)} in the 4th quarter.${sc}` };
    } else {
      const n = legs.length, won = legs.filter((x: any) => x.s.k === "won"), lost = legs.filter((x: any) => x.s.k === "lost");
      const rest = legs.filter((x: any) => !["won", "lost", "void"].includes(x.s.k));
      state = `${won.length}-${lost.length}`;
      if (lost.length) { if (!flags.has("out")) a = { kind: "out", flag: "out", title: "Parlay is out", body: `${selText(lost[0].l)} has lost, so your ${n}-pick parlay can no longer win.` }; }
      else if (n > 1 && won.length === n - 1 && rest.length === 1) {
        const r = rest[0], late = r.g?.state === "in" && Number(r.g.period) >= 4;
        if (!flags.has("l1")) a = { kind: "last", flag: "l1", title: "Down to one pick",
          body: `${n - 1} of ${n} picks in your parlay have hit. Only ${selText(r.l)} is left` + (r.s.k === "pre" ? ", and it has not started yet." : r.s.k === "live" ? ` (${lower(r.s.text)}).` : ".") };
        else if (late && tight(r.s) && !flags.has("cc")) a = { kind: "close", flag: "cc", title: "Close call", body: `Your parlay's last pick, ${selText(r.l)}: ${lower(r.s.text)} in the 4th quarter. ${scoreText(r.l, r.g)}.` };
      }
    }
    if (a && quiet) a = null; // at most one alert per bet every 10 minutes; one-time alerts are retried on the next check
    if (a) { alerts.push({ player_id: b.player_id, kind: a.kind, title: a.title, body: a.body }); if (a.flag) flags.add(a.flag); }
    marks.push({ kind: b.kind, bet_id: b.bet_id, leg: 0, player_id: b.player_id, state, flags: [...flags], alert_at: a ? iso : (prev?.alert_at ?? "") });
  }
  return { alerts, marks };
}
