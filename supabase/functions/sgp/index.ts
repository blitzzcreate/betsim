// BetSim "sgp": prices a same-game parlay with the game model (sim/sports.js: NBA, college basketball, NHL) and holds the price for 2 minutes.
// Body: { player: uuid, outcomes: [ids from one game] }. Returns { quote, price, product, chance, legs: [{ id, chance }], weakest, expires_at }.
// The price starts from the real price of each pick: the model only says how the picks move together, a 2% model allowance is
// held back, and it never pays more than the picks multiplied. place_parlay() accepts the quote while every pick's price is unchanged.
import { createClient } from "npm:@supabase/supabase-js@2";
import { SPORTS } from "./sports.js";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const say = (status: number, body: unknown) => Response.json(body, { status, headers: CORS });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const { player, outcomes } = await req.json();
    const ids = [...new Set((outcomes ?? []).map(Number))].filter(Number.isFinite) as number[];
    if (!player || ids.length < 2 || ids.length > 6) return say(400, { error: "A same-game parlay needs 2 to 6 picks" });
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
    const res = P.simulate(game, 6000, { seed: 31 });
    const q = P.sgpPrice(res, legs);
    if (!q) return say(409, { error: "This game's model doesn't cover one of these players yet" });
    const expires = new Date(Date.now() + 120e3).toISOString();
    const { data: row, error } = await db.from("sgp_quotes").insert({ player_id: player, match_id: m.id, outcome_ids: ids, prices: legs.map(l => l.price), price: q.price,
      p_joint: q.joint, lift: q.lift, legs: legs.map((l, i) => ({ id: l.id, chance: q.each[i] })), expires_at: expires }).select("id").single();
    if (error) throw error;
    return say(200, { quote: row.id, price: q.price, product: q.product, chance: q.joint, lift: q.lift, legs: legs.map((l, i) => ({ id: l.id, chance: q.each[i] })),
      weakest: legs[q.weakest].id, expires_at: expires, model_built_at: mod.built_at });
  } catch (e) {
    return say(500, { error: String((e as Error)?.message ?? e) });
  }
});
