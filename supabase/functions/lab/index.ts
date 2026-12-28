// Strategy Lab: writes down what happened in each finished game (public.lab_facts), so rules about player props, halves, quarters and
// team totals can be replayed. Cron, every 5 minutes: a few games a call, from ESPN's free box scores. Places no bets, reads no players.
import { createClient } from "npm:@supabase/supabase-js@2";
import { contextFrom, type Ctx, norm, SPORTS, swapped, turned } from "../sync-nfl/lib.ts";
import { factsOf } from "./lib.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function one(m: any) {
  const sp = Object.values(SPORTS).find((x) => x.key === m.sport_key)!;
  const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${sp.espn}/summary?event=${encodeURIComponent(m.espn_id)}`, { headers: { "User-Agent": "BetSim/1.0 (play-money sports simulator)", Accept: "application/json" } });
  if (!r.ok) throw new Error(`espn ${r.status}`);
  const s = await r.json(), flip = swapped(s, m.home, m.away), raw = contextFrom(s); if (!raw.stats) return null; // not marked as finished there yet
  const x = flip ? turned(raw) : raw, home = (s.header?.competitions?.[0]?.competitors ?? []).find((c: any) => c.homeAway === (flip ? "away" : "home"))?.team?.displayName;
  const ctx: Ctx = { sport: sp, home: m.home, away: m.away, final: { home: m.home_score, away: m.away_score }, periods: x.periods ?? null, stats: x.stats?.size ? x.stats : null, tds: x.tds ?? null, scoring: x.scoring ?? null, expired: false, firstBasket: x.firstBasket };
  return factsOf(ctx, m.wants ?? {}, norm(home ?? ""));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const { data, error } = await db.rpc("lab_todo", { p_limit: 6 }); // lab_todo hands a game to one call at a time
  if (error) return json({ error: error.message }, 502);
  let done = 0; const errors: string[] = [];
  for (const m of data ?? []) {
    try {
      const facts = await one(m); if (!facts) continue;
      const w = await db.from("lab_facts").update({ facts, at: new Date().toISOString() }).eq("match_id", m.id); if (w.error) throw new Error(w.error.message);
      done++;
    } catch (e) { errors.push(`${m.id}: ${e instanceof Error ? e.message : e}`); }
  }
  return json({ asked: data?.length ?? 0, done, errors });
});
