// Rebuild the BetSim NFL model for two past games as of kickoff, and price the parlays placed on them.
// Form: only games played before kickoff. Lines: the last spread/total before kickoff (line_history), props as last posted.
import { SPORTS } from '/home/user/bet-sim/supabase/functions/game-sim/sports.js';
const URL = 'https://lltcxyqoirmglgqdlrxm.supabase.co', KEY = 'sb_publishable_N-kRwXRT-xNKAmyrHjFmew_dwSwF-ld';
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };
const get = async p => { const r = await fetch(`${URL}/rest/v1/${p}`, { headers: H }); if (!r.ok) throw new Error(p + ' ' + r.status + ' ' + await r.text()); return r.json(); };
const rpc = async (f, b) => { const r = await fetch(`${URL}/rest/v1/rpc/${f}`, { method: 'POST', headers: H, body: JSON.stringify(b) }); if (!r.ok) throw new Error(f + ' ' + r.status + ' ' + await r.text()); return r.json(); };
const A = SPORTS.americanfootball_nfl;
const BETS = [
  { parlay: 12, match: 23, legs: [[65, 1.88], [36694, 1.67], [36696, 1.39], [36715, 1.32], [36742, 1.48]] },
  { parlay: 14, match: 25, legs: [[74, 1.39], [6731, 1.38]] },
];
for (const b of BETS) {
  const [m] = await get(`matches?id=eq.${b.match}&select=id,home,away,commence_time,sport_key`);
  const outs = await get(`outcomes?match_id=eq.${m.id}&market_key=in.(${A.MARKETS.join(',')})&select=id,market_key,label,point,player,price,updated_at&limit=1000`);
  // main lines as they stood at kickoff
  const lh = await get(`line_history?match_id=eq.${m.id}&market_key=in.(spreads,totals)&at=lte.${encodeURIComponent(m.commence_time)}&select=market_key,label,point,price,at&order=at.desc,id.desc&limit=200`);
  const pre = {}; for (const r of lh) { const k = r.market_key + '|' + r.label; if (!(k in pre)) pre[k] = r; }
  let fixed = 0;
  for (const o of outs) if (o.market_key === 'spreads' || o.market_key === 'totals') { const p = pre[o.market_key + '|' + o.label]; if (p) { o.point = p.point; o.price = p.price; fixed++; } }
  const late = outs.filter(o => !/spreads|totals/.test(o.market_key) && o.updated_at && new Date(o.updated_at) > new Date(m.commence_time)).length;
  const form = await rpc('tmp_sim_form_before', { p_sport: 'nfl', p_teams: [m.home, m.away], p_n: 8, p_before: m.commence_time });
  const game = A.buildModel(form, { home: m.home, away: m.away, playoff: false }, new Set(), new Date(m.commence_time).getTime(), outs);
  if (!game) { console.log(b.parlay, 'no model'); continue; }
  const ix = A.playerIndex(game), t = A.targets(outs, m, ix);
  if (!A.ready(t)) { console.log(b.parlay, 'lines missing'); continue; }
  A.tune(game, t);
  const legOuts = await get(`outcomes?id=in.(${b.legs.map(l => l[0]).join(',')})&select=id,match_id,market_key,label,point,player,price`);
  const legs = b.legs.map(([id, price]) => { const o = legOuts.find(x => x.id === id); return { id, price, leg: A.legFor(o, m, ix), o }; });
  const miss = legs.filter(l => !l.leg); if (miss.length) { console.log(b.parlay, 'legs not covered', miss.map(l => l.o.player + ' ' + l.o.market_key)); continue; }
  const res = A.simulate(game, 6000, { seed: 31 }), q = A.sgpPrice(res, legs);
  console.log(JSON.stringify({ parlay: b.parlay, form_players: form.length, lines_from_history: fixed, props_updated_after_kickoff: late, targets: A.describe(t), price: q && q.price, product: q && q.product, joint: q && q.joint, each: q && q.each }));
}
