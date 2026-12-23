// BetSim "sgp": prices a same-game parlay with the game model (sim/sports.js) and holds the price for 2 minutes.
// Body: { player: uuid, outcomes: [ids from one game] }. Returns { quote, price, product, chance, legs: [{ id, chance }], weakest, expires_at }.
// The price starts from the real price of each pick: the model only says how the picks move together, a 2% model allowance is
// held back, and it never pays more than the picks multiplied. place_parlay() accepts the quote while every pick's price is unchanged.
import { createClient } from "npm:@supabase/supabase-js@2";
import { SPORTS } from "./sports.js";
import { timeline, nowState } from "./watch.js";
import { jointEst } from "./nba.js";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const say = (status: number, body: unknown) => Response.json(body, { status, headers: CORS });

// ---------- cash out: how a parlay's remaining picks from one game move together ----------
// Body: { action: "cash", parlay, combos: [{ match_id, outcome_ids }] }, from sync-nfl only. Each pick's own chance stays the
// market's; this only stores how the picks go together (cash_combos, see supabase/sql/cash_out_parlays.sql): before the game
// the same-game price against the picks multiplied, as when it was placed; during it, from the game played on from its state now.
const ESPN: Record<string, [string, string]> = { basketball_nba: ["nba", "basketball/nba"], basketball_ncaab: ["ncaab", "basketball/mens-college-basketball"], icehockey_nhl: ["nhl", "hockey/nhl"],
  americanfootball_nfl: ["nfl", "football/nfl"], americanfootball_ncaaf: ["ncaaf", "football/college-football"], baseball_mlb: ["mlb", "baseball/mlb"], soccer: ["soccer", "soccer/all"] };
// 0: unrelated. 1: all win as often as the least likely one does. -1: all win as rarely as their chances allow.
export function tieOf(each: number[], joint: number) {
  const ind = each.reduce((a, b) => a * b, 1), mn = Math.min(...each), lo = Math.max(0, each.reduce((a, b) => a + b, 0) - (each.length - 1));
  const t = joint >= ind ? (mn - ind > 1e-4 ? (joint - ind) / (mn - ind) : 0) : (ind - lo > 1e-4 ? -(ind - joint) / (ind - lo) : 0);
  return Math.round(Math.max(-1, Math.min(1, t)) * 1e4) / 1e4;
}
// the game right now, with "home" the model's home side (ESPN sometimes has the teams the other way round)
export function stateNow(key: string, sum: any, espnHome?: string) {
  const s = nowState(timeline(ESPN[key][0], sum)); if (!s || (SPORTS as any)[key].states) return s;
  const flip = !!espnHome && (sum.header?.competitions?.[0]?.competitors ?? []).find((x: any) => x.team?.displayName === espnHome)?.homeAway === "away";
  return flip ? { ...s, hs: s.as, as: s.hs, ...(s.poss ? { poss: s.poss === "home" ? "away" : "home" } : {}) } : s;
}
async function cash(parlay: number, combos: any[]) {
  const { data: all } = await db.from("parlay_legs").select("outcome_id,match_id,market_key,sel_label,sel_player,sel_point,odds").eq("parlay_id", parlay).eq("status", "pending");
  let done = 0;
  for (const cb of combos) {
    const ids = [...new Set((cb.outcome_ids ?? []).map(Number))].sort((a: any, b: any) => a - b) as number[], mid = Number(cb.match_id);
    const legs = ids.map((id) => (all ?? []).find((l: any) => Number(l.outcome_id) === id && Number(l.match_id) === mid));
    if (legs.length < 2 || legs.some((l) => !l)) continue;
    const { data: m } = await db.from("matches").select("id,home,away,commence_time,sport_key,status,espn_id").eq("id", mid).maybeSingle();
    const { data: mod } = await db.from("sim_models").select("model,built_at").eq("match_id", mid).maybeSingle();
    const P = m && (SPORTS as any)[m.sport_key], live = !!m && new Date(m.commence_time) <= new Date(), row: any = { parlay_id: parlay, match_id: mid, outcome_ids: ids, ratio: null, tie: null };
    let from: any = null;
    if (P && live) {
      const ev = mod?.model?.meta?.espn_event ?? m.espn_id; if (!ev) throw new Error("no game state");
      const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${ESPN[m.sport_key][1]}/summary?event=${ev}`, { headers: { "User-Agent": "BetSim/1.0 (play-money simulator)", Accept: "application/json" } }); if (!r.ok) throw new Error(`espn ${r.status}`);
      const sum = await r.json(), st = sum.header?.competitions?.[0]?.status?.type?.state;
      if (st === "post") continue; // over: the picks are being graded
      if (st === "in") { from = stateNow(m.sport_key, sum, mod?.model?.meta?.espn_home); if (!from && (sum.header?.competitions?.[0]?.competitors ?? []).some((c: any) => Number(c.score) > 0)) throw new Error("no game state"); }
    }
    row.at = new Date().toISOString();
    if (P && mod?.model?.home) {
      const game = P.fromJSON(mod.model), ix = P.playerIndex(game);
      const L = legs.map((l: any) => ({ price: Number(l.odds), leg: P.legFor({ market_key: l.market_key, label: l.sel_label, player: l.sel_player, point: l.sel_point }, m, ix) }));
      if (L.every((l) => l.leg)) {
        const res = from ? P.simulate(game, 4000, { seed: 31, from }) : pregame(P, mid, mod.built_at, game), hits = L.map((l) => P.legHits(res, l.leg));
        if (hits.every(Boolean)) {
          const each = hits.map((h: any) => P.chance(h)); row.tie = tieOf(each, jointEst(hits, each, P.jointChance(hits)).joint);
          const q = P.sgpPrice(res, L); row.ratio = q?.price ? Math.min(1, q.price / q.product) : null;
        }
      }
    }
    const { error } = await db.from("cash_combos").upsert(row, { onConflict: "parlay_id,match_id" }); if (error) throw error;
    done++;
  }
  return done;
}

// A game played out before it starts, kept while this worker lives: pricing a slip again after every added pick then costs next
// to nothing (a worker may only compute for about 2 seconds in all).
const played = new Map<string, any>();
function pregame(P: any, mid: number, built: string, game: any) {
  const k = `${mid}:${built}`; let r = played.get(k);
  if (!r) { r = P.simulate(game, 6000, { seed: 31 }); if (played.size >= 3) played.delete(played.keys().next().value!); played.set(k, r); }
  return r;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const body = await req.json(), { player, outcomes } = body;
    if (body.action === "cash") {
      if (req.headers.get("authorization") !== `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`) return say(403, { error: "not allowed" });
      return say(200, { done: await cash(Number(body.parlay), body.combos ?? []) });
    }
    const ids = [...new Set((outcomes ?? []).map(Number))].filter(Number.isFinite) as number[];
    if (!player || ids.length < 2) return say(400, { error: "A same-game parlay needs at least 2 picks" });
    const { data: pl } = await db.from("players").select("id").eq("id", player).maybeSingle();
    if (!pl) return say(400, { error: "Player not found" });
    const { data: outs } = await db.from("outcomes").select("id,match_id,market_key,label,point,player,price,active,result").in("id", ids);
    if (!outs || outs.length !== ids.length || outs.some((o: any) => !o.active || o.result != null)) return say(409, { error: "A pick is no longer available — odds may have moved" });
    if (new Set(outs.map((o: any) => o.match_id)).size !== 1) return say(400, { error: "All picks must be from the same game" });
    const { data: m } = await db.from("matches").select("id,home,away,commence_time,sport_key,status").eq("id", outs[0].match_id).maybeSingle();
    const P = m && (SPORTS as any)[m.sport_key];
    if (!P) return say(400, { error: "Same-game parlays aren’t offered in this sport yet" });
    if (m.status !== "open" || new Date(m.commence_time) <= new Date()) return say(400, { error: "Betting has closed for this game" });
    // picks that overlap (same side, same total, a player's stat and its alt line) still can't be combined
    const groups = await Promise.all(outs.map(async (o: any) => (await db.rpc("pick_groups", { p_key: o.market_key, p_player: o.player })).data ?? []));
    for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++)
      if (groups[i].some((g: string) => groups[j].includes(g))) return say(400, { error: "Two of these picks overlap and can't be in the same parlay" });
    let { data: mod } = await db.from("sim_models").select("model,built_at").eq("match_id", m.id).maybeSingle();
    if (!mod?.model?.home) {
      await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/game-sim`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}` },
        body: JSON.stringify({ sport: m.sport_key, action: "build", match_id: m.id }) });
      mod = (await db.from("sim_models").select("model,built_at").eq("match_id", m.id).maybeSingle()).data;
    }
    if (!mod?.model?.home) return say(409, { error: "This game's model isn't ready yet — try again in a few minutes" });
    const game = P.fromJSON(mod.model), ix = P.playerIndex(game), order = ids.map(id => outs.find((o: any) => o.id === id));
    const legs = order.map((o: any) => ({ id: o.id, price: Number(o.price), leg: P.legFor(o, m, ix) }));
    const bad = legs.find(l => !l.leg);
    if (bad) { const o: any = order.find((x: any) => x.id === bad.id); return say(400, { error: `${o.player ? o.player + " " : ""}${o.label} (${o.market_key.replaceAll("_", " ")}) can't be in a same-game parlay yet` }); }
    const res = pregame(P, m.id, mod.built_at, game);
    const q = P.sgpPrice(res, legs);
    if (q?.error) return say(409, { error: q.error });
    if (!q) return say(409, { error: "This game's model doesn't cover one of these players yet" });
    const expires = new Date(Date.now() + 120e3).toISOString();
    const { data: row, error } = await db.from("sgp_quotes").insert({ player_id: player, match_id: m.id, outcome_ids: ids, prices: legs.map(l => l.price), price: q.price,
      p_joint: q.joint, lift: q.lift, legs: legs.map((l, i) => ({ id: l.id, chance: q.each[i] })), expires_at: expires }).select("id").single();
    if (error) throw error;
    return say(200, { quote: row.id, price: q.price, product: q.product, chance: q.joint, lift: q.lift, legs: legs.map((l, i) => ({ id: l.id, chance: q.each[i] })),
      weakest: legs[q.weakest].id, expires_at: expires, model_built_at: mod.built_at });
  } catch (e) {
    console.error("sgp:", String((e as Error)?.message ?? e));
    return say(500, { error: String((e as Error)?.message ?? e) });
  }
});
