// BetSim "notify": sends due web-push notifications (kickoff, bet settled, new lines, friends and duels),
// plus live alerts during games (lead changes, close calls, props hit, parlay down to one pick, parlay out).
// injury alerts before games (a player you have an open prop bet on is ruled out, downgraded or cleared; checked every 15 minutes),
// achievement unlocks, NBA swings in a bet's chance to hit (BetSim model), and moves in futures picks a player follows (Kalshi).
// Called every 5 minutes by pg_cron. Live scores come from ESPN's free public feeds (no key, no Odds API credits).
// The signing key lives in Supabase Vault and is read through a service-role-only database function; nothing secret is in this file.
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
import { liveAlerts, parseBox, pnorm } from "./live.ts";
import { injuryAlerts, injuryText } from "./injury.ts";

const VAPID_PUBLIC = "BPDjuGMd8Fr1-GvDB7nukhLo3Kqpf2YgGqvglUYXFBwdcVLZT24eFGEuml5VzHwcTrD9w0xhcWB7u5lvtOK-TGw";
const SITE = "https://blitzzcreate.github.io/betsim/";
const ESPN = "https://site.api.espn.com/apis/site/v2/sports/football/nfl";
// ESPN turns away requests that do not say who they are, so every ESPN request names this app.
const espn = (url: string) => fetch(url, { headers: { "User-Agent": "BetSim/1.0 (NFL play-money simulator)", Accept: "application/json" } });
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

let ready = false;
async function setup() {
  if (ready) return;
  const { data: priv, error } = await db.rpc("vapid_private");
  if (error || !priv) throw error ?? new Error("signing key missing");
  webpush.setVapidDetails(SITE, VAPID_PUBLIC, priv);
  ready = true;
}
async function push(sub: { endpoint: string; p256dh: string; auth: string }, title: string, body: string, tally: Record<string, number>) {
  try {
    await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify({ title, body, url: SITE }), { TTL: 3600 });
    tally.sent++;
  } catch (err) {
    const code = (err as { statusCode?: number })?.statusCode;
    if (code === 404 || code === 410) { await db.rpc("drop_push_sub", { p_endpoint: sub.endpoint }); tally.gone++; } else tally.failed++;
  }
}

async function scheduled(tally: Record<string, number>) {
  const { data: due, error } = await db.rpc("due_notifications");
  if (error) throw error;
  if (!due?.length) return;
  await setup();
  for (const n of due) await push(n, n.title, n.body, tally);
}

async function live(tally: Record<string, number>) {
  const { data: watch, error } = await db.rpc("live_watch");
  if (error) throw error;
  if (!watch?.length) return;
  const sb = await (await espn(`${ESPN}/scoreboard`)).json();
  const games: Record<string, any> = {};
  for (const e of sb.events ?? []) {
    const c = e.competitions?.[0]; if (!c) continue;
    const h = c.competitors.find((x: any) => x.homeAway === "home"), a = c.competitors.find((x: any) => x.homeAway === "away");
    if (h && a) games[`${a.team.displayName}|${h.team.displayName}`] = { id: e.id, state: e.status?.type?.state, period: e.status?.period, as: Number(a.score), hs: Number(h.score) };
  }
  // box scores only for live games that someone has a player prop on
  const need = new Set<string>();
  for (const b of watch) for (const l of b.legs ?? []) {
    const k = `${l.away}|${l.home}`;
    if (String(l.market_key ?? "").startsWith("player_") && games[k] && games[k].state !== "pre") need.add(k);
  }
  const boxes: Record<string, any> = {};
  await Promise.all([...need].slice(0, 16).map(async (k) => {
    try { boxes[k] = parseBox(await (await espn(`${ESPN}/summary?event=${games[k].id}`)).json()); } catch { /* shows as "in play" */ }
  }));
  const { alerts, marks } = liveAlerts(watch, games, boxes, Date.now());
  if (alerts.length) {
    await setup();
    const { data: subs, error: e2 } = await db.rpc("live_subs", { p_players: [...new Set(alerts.map((a: any) => a.player_id))] });
    if (e2) throw e2;
    for (const a of alerts) for (const s of (subs ?? []).filter((s: any) => s.player_id === a.player_id && s.live?.[a.kind] === true)) await push(s, a.title, a.body, tally);
  }
  const { error: e3 } = await db.rpc("live_commit", { p_marks: marks });
  if (e3) throw e3;
  tally.watched = watch.length; tally.live_alerts = alerts.length;
}

// Injury status changes for athletes with open prop bets, from ESPN's roster feed (one request per team involved).
async function injuries(tally: Record<string, number>) {
  if (new Date().getUTCMinutes() % 15 >= 5) return; // the function runs every 5 minutes; this job every 15
  const { data: watch, error } = await db.rpc("injury_watch");
  if (error) throw error;
  if (!watch?.length) return;
  const all = await (await espn(`${ESPN}/teams?limit=40`)).json();
  const ids: Record<string, string> = {};
  for (const t of all.sports?.[0]?.leagues?.[0]?.teams ?? []) ids[t.team.displayName] = String(t.team.id);
  const rosters: Record<string, Map<string, { id: string; status: string }>> = {};
  await Promise.all([...new Set(watch.flatMap((w: any) => [w.home, w.away]))].filter((t: any) => ids[t]).map(async (t: any) => {
    try {
      const ro = await (await espn(`${ESPN}/teams/${ids[t]}/roster`)).json();
      const m = new Map<string, { id: string; status: string }>();
      for (const g of ro.athletes ?? []) for (const a of g.items ?? []) m.set(pnorm(a.fullName ?? a.displayName), { id: String(a.id), status: a.injuries?.[0]?.status ?? "" });
      if (m.size) rosters[t] = m;
    } catch { /* this team is skipped until the next run */ }
  }));
  const find = (w: any) => { for (const t of [w.home, w.away]) { const a = rosters[t]?.get(pnorm(w.athlete)); if (a) return { ...a, team: t }; } return null; };
  // a player found on neither roster is unknown, not healthy
  const { alerts, marks } = injuryAlerts(watch, (w: any) => { const a = find(w); return a ? a.status : undefined; });
  if (alerts.length) {
    await setup();
    const { data: subs, error: e2 } = await db.rpc("live_subs", { p_players: [...new Set(alerts.map((a: any) => a.player_id))] });
    if (e2) throw e2;
    const what: Record<string, string | null> = {};
    for (const a of alerts) {
      const who = find(a)!, k = pnorm(a.athlete);
      if (a.status && !(k in what)) { // body part, from the athlete's newest injury record
        what[k] = null;
        try {
          const list = await (await espn(`https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/teams/${ids[who.team]}/injuries?limit=300`)).json();
          const refs = (list.items ?? []).map((i: any) => String(i.$ref)).filter((r: string) => r.includes(`/athletes/${who.id}/`))
            .sort((x: string, y: string) => Number(y.match(/injuries\/(\d+)/)?.[1]) - Number(x.match(/injuries\/(\d+)/)?.[1]));
          if (refs[0]) what[k] = (await (await espn(refs[0].replace(/^http:/, "https:"))).json()).details?.type ?? null;
        } catch { /* sent without the body part */ }
      }
      const { title, body } = injuryText(a, what[k]);
      for (const s of (subs ?? []).filter((s: any) => s.player_id === a.player_id && s.live?.inj !== false)) await push(s, title, body, tally);
    }
  }
  const { error: e3 } = await db.rpc("injury_commit", { p_marks: marks });
  if (e3) throw e3;
  tally.injury_watched = watch.length; tally.injury_alerts = alerts.length;
}

// Achievements: the database works out what each player with the alert on has earned (same rules as the app) and returns only new ones.
const ACH: Record<string, [string, string]> = {
  first: ["First bet", "You placed your first bet."], win: ["First win", "You won a bet you let ride to the end."],
  parlay: ["Parlay builder", "You placed your first parlay."], parlay3: ["Parlay hit", "You won a parlay with 3 or more legs."],
  long: ["Long shot", "You won a bet at +400 or longer."], dog: ["Underdog", "You've won 5 moneyline bets on the underdog."],
  heat: ["Heater", "You won 5 bets in a row."], fire: ["On fire", "You won 10 bets in a row."],
  props: ["Prop hunter", "You've won 10 player prop bets."], live: ["In-game", "You placed a bet while the game was on."],
  fut: ["Futures", "You placed a futures bet."], cash: ["Took the money", "You cashed out a bet."],
  sports: ["All-rounder", "You've bet on 4 different sports."], reg: ["Regular", "You've placed 25 bets."], vet: ["Veteran", "You've placed 100 bets."],
  green: ["In the green", "Your balance reached 1.25× what you started with."], double: ["Double up", "Your balance reached 2× what you started with."],
  hair: ["By a hair", "You won a spread or total by half a point."], sharp: ["Sharp", "You've beaten the closing line on 10 bets."],
  limits: ["Know your limits", "You set a betting limit."],
  beat: ["Bad beat", "The BetSim model had your bet at 90% or better, and it still lost."],
  comeback: ["Comeback", "The BetSim model had your bet under 10%, and it won."],
};
// NBA: big swings in a bet's chance to hit, from the BetSim model (nba-sim writes bet_live_chance every 5 minutes during games).
// The first reading of a bet is a quiet baseline; after that, a move of 20 points or more since the last alert sends one.
async function chances(tally: Record<string, number>) {
  const { data: rows, error } = await db.from("bet_live_chance").select("kind,bet_id,player_id,label,chance,sent,sent_at").gt("at", new Date(Date.now() - 8 * 60e3).toISOString());
  if (error) throw error;
  const due: any[] = [];
  for (const r of rows ?? []) {
    const c = Number(r.chance);
    if (r.sent == null) { await db.from("bet_live_chance").update({ sent: c }).eq("kind", r.kind).eq("bet_id", r.bet_id); continue; }
    if (Math.abs(c - Number(r.sent)) >= 0.2 && (!r.sent_at || Date.now() - new Date(r.sent_at).getTime() > 10 * 60e3)) due.push(r);
  }
  if (!due.length) return;
  await setup();
  const { data: subs, error: e2 } = await db.rpc("live_subs", { p_players: [...new Set(due.map(r => r.player_id))] });
  if (e2) throw e2;
  const pct = (x: number) => x >= 0.995 ? "99%+" : x < 0.01 ? "under 1%" : Math.round(x * 100) + "%";
  for (const r of due) {
    const c = Number(r.chance), up = c > Number(r.sent);
    for (const s of (subs ?? []).filter((s: any) => s.player_id === r.player_id && s.live?.chance !== false))
      await push(s, `${up ? "📈" : "📉"} ${r.label}: now ${pct(c)} to hit`, `Was ${pct(Number(r.sent))}. BetSim model estimate from the live score.`, tally);
    await db.from("bet_live_chance").update({ sent: c, sent_at: new Date().toISOString() }).eq("kind", r.kind).eq("bet_id", r.bet_id);
  }
  tally.chance_alerts = (tally.chance_alerts ?? 0) + due.length;
}

async function achievements(tally: Record<string, number>) {
  const { data: due, error } = await db.rpc("ach_due");
  if (error) throw error;
  if (!due?.length) return;
  await setup();
  const { data: subs, error: e2 } = await db.rpc("live_subs", { p_players: due.map((d: any) => d.player_id) });
  if (e2) throw e2;
  for (const d of due) {
    const keys = (d.keys as string[]).filter((k) => ACH[k]);
    if (!keys.length) continue;
    const title = keys.length === 1 ? `Achievement unlocked: ${ACH[keys[0]][0]}` : `${keys.length} achievements unlocked`;
    const body = keys.length === 1 ? ACH[keys[0]][1] : keys.map((k) => ACH[k][0]).join(", ");
    for (const s of (subs ?? []).filter((s: any) => s.player_id === d.player_id && s.live?.ach !== false)) await push(s, title, body, tally);
  }
  tally.achievements = due.length;
}

// Futures a player follows: an alert when the pick's chance has moved by their threshold (2, 5 or 10 points) since the
// last alert, or reaches a new season high or low; at most once a day when they ask for that. The chance is Kalshi's price
// now (midpoint of buy and sell), read for the followed markets only.
async function futures(tally: Record<string, number>) {
  const { data: rows, error } = await db.rpc("fut_follow_watch");
  if (error) throw error;
  if (!rows?.length) return;
  const exts = [...new Set(rows.map((r: any) => String(r.ext)))], now = new Map<string, number>();
  for (let i = 0; i < exts.length; i += 100) {
    const r = await fetch(`https://api.elections.kalshi.com/trade-api/v2/markets?tickers=${exts.slice(i, i + 100).map(encodeURIComponent).join(",")}`, { headers: { Accept: "application/json" } });
    if (!r.ok) continue;
    for (const m of (await r.json()).markets ?? []) {
      const b = Number(m.yes_bid_dollars), a = Number(m.yes_ask_dollars);
      if (m.status === "active" && a > 0 && b >= 0 && a - b <= 0.2) now.set(m.ticker, Math.round((a + b) / 2 * 1000) / 10);
    }
  }
  const due: any[] = [];
  for (const r of rows as any[]) {
    let c = now.get(r.ext); if (c == null) continue;
    const under = r.label === "Under"; if (under) c = Math.round((100 - c) * 10) / 10;
    const key = { player_id: r.player_id, outcome_id: r.outcome_id };
    if (r.base == null) { await db.from("fut_follows").update({ base: c }).match(key); continue; }
    if (r.daily && r.last_at && Date.now() - Date.parse(r.last_at) < 20 * 3600e3) continue;
    const base = Number(r.base), lo = r.lo == null ? null : under ? 100 - Number(r.hi) : Number(r.lo), hi = r.hi == null ? null : under ? 100 - Number(r.lo) : Number(r.hi);
    const high = r.hilo && hi != null && c > hi && base <= hi, low = r.hilo && lo != null && c < lo && base >= lo;
    if (Math.abs(c - base) >= Number(r.threshold) || high || low) due.push({ ...r, c, base, why: high ? "high" : low ? "low" : "move" });
  }
  if (!due.length) return;
  await setup();
  const { data: subs, error: e2 } = await db.rpc("live_subs", { p_players: [...new Set(due.map((d) => d.player_id))] });
  if (e2) throw e2;
  const f = (x: number) => (Math.round(x * 10) / 10).toString();
  for (const d of due) {
    const pts = Math.abs(d.c - d.base), up = d.c > d.base;
    const title = d.why === "high" ? `${d.name}: season high, ${f(d.c)}%` : d.why === "low" ? `${d.name}: season low, ${f(d.c)}%` : `${d.name}: ${up ? "up" : "down"} ${f(pts)} pts`;
    for (const s of (subs ?? []).filter((s: any) => s.player_id === d.player_id && s.live?.futures !== false))
      await push(s, title, `Now ${f(d.c)}% chance (was ${f(d.base)}% at your last alert). Kalshi's price.`, tally);
    await db.from("fut_follows").update({ base: d.c, last_at: new Date().toISOString() }).match({ player_id: d.player_id, outcome_id: d.outcome_id });
  }
  tally.futures_alerts = due.length;
}

// The title belt (best all-time return): told to everyone with a username when it changes hands. The database keeps the holders.
async function belt(tally: Record<string, number>) {
  const { data: b, error } = await db.rpc("belt_due");
  if (error) throw error;
  if (!b) return;
  await setup();
  const ret = `${b.ret > 0 ? "+" : b.ret < 0 ? "\u2212" : ""}${Math.abs(Number(b.ret)).toFixed(1)}%`;
  for (const s of b.subs ?? []) {
    const [title, body] = s.player_id === b.player_id ? ["You took the belt", `${ret} is the best return on BetSim. Hold on to it.`]
      : s.player_id === b.prev_id ? [`${b.name} took the belt from you`, `${ret} is the new number to beat.`] : [`New champion: ${b.name}`, `${ret}${b.prev ? ` beats ${b.prev}` : " is the best return on BetSim"}.`];
    await push(s, title, body, tally);
  }
  tally.belt = 1;
}

Deno.serve(async () => {
  const tally: Record<string, number> = { sent: 0, gone: 0, failed: 0 }, errors: string[] = [];
  for (const job of [scheduled, live, injuries, achievements, chances, futures, belt]) {
    try { await job(tally); } catch (e) { errors.push(String((e as Error)?.message ?? e)); }
  }
  return Response.json({ ok: !errors.length, ...tally, ...(errors.length ? { errors } : {}) }, { status: errors.length ? 500 : 200 });
});
