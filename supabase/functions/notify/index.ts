// BetSim "notify": sends due web-push notifications (kickoff, bet settled, new lines, friends and duels),
// plus live alerts during games (lead changes, close calls, props hit, parlay down to one pick, parlay out).
// and injury alerts before games (a player you have an open prop bet on is ruled out, downgraded or cleared; checked every 15 minutes).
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

Deno.serve(async () => {
  const tally: Record<string, number> = { sent: 0, gone: 0, failed: 0 }, errors: string[] = [];
  for (const job of [scheduled, live, injuries]) {
    try { await job(tally); } catch (e) { errors.push(String((e as Error)?.message ?? e)); }
  }
  return Response.json({ ok: !errors.length, ...tally, ...(errors.length ? { errors } : {}) }, { status: errors.length ? 500 : 200 });
});
