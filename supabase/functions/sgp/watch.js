// The watch room's timeline: the plays of one game worth showing, from ESPN's summary, each with the state of the game right
// after it, so the BetSim model can work out every bet's chance play by play. Runs in the browser.
//   timeline(sport, sum) -> [{ id, t, per, clk, hs, as, sc, big, ids, state }], oldest first
// sc: it scored. big: it changes the game without a score (turnover, card, half-time). ids: ESPN athletes in it. state: what the
// model's simulate() takes as `from` ({ sec, hs, as, box, ... }); the last play's state has ESPN's own box score.
// Basketball, hockey and football read plays the way states() in supabase/functions/game-sim does; keep the two in step.
import { BY_ID } from './sports.js';
const n = v => Number(v) || 0;
const SKIP = /timeout|^(end|start) (of )?(period|game|quarter|half|inning|batter)|^(period|game) (start|end)|^end game|^pitch \d|enters the game for|subbing (in|out)|challenge|coin toss|two-minute warning/i;
const copy = b => { const o = {}; for (const k in b) o[k] = { ...b[k] }; return o; };

function realBox(A, sum, fb) {
  const real = {};
  for (const t of sum.boxscore?.players || []) for (const g of t.statistics || []) for (const a of g.athletes || []) {
    if (!a.athlete?.id) continue;
    const st = real[a.athlete.id] ||= {}, pre = fb ? g.name + '.' : '';
    (g.keys || []).forEach((k, i) => { const v = String(a.stats?.[i] ?? '0');
      if (/[/-]/.test(k)) { const ks = k.split(/[/-]/), vs = v.split(/[/-]/); ks.forEach((kk, j) => { st[pre + kk] = n(vs[j]); }); } else st[pre + k] = n(v); });
  }
  const out = {}; for (const id in real) out[id] = A.liveBox(real[id]); return out;
}
const row = (p, i, x) => ({ id: String(p.id ?? i), t: String(p.text ?? '').trim(), per: p.period?.number ?? null, clk: p.clock?.displayValue ?? null, sc: !!p.scoringPlay, big: false,
  ids: (p.participants || []).map(q => String(q.athlete?.id ?? '')).filter(Boolean), ...x });

function court(sport, sum, A) {
  const hk = sport === 'nhl', playoff = sum.header?.season?.type === 3, box = {}, out = [], zero = hk ? { g: 0, a: 0, sog: 0, sv: 0 } : { pts: 0, reb: 0, ast: 0, tpm: 0, stl: 0, blk: 0, tov: 0 };
  const add = (id, k, v = 1) => { if (id) (box[id] ||= { ...zero })[k] += v; };
  (sum.plays || []).forEach((p, i) => {
    const parts = p.participants || [], ids = parts.map(x => x.athlete?.id), txt = String(p.text ?? ''), ty = String(p.type?.text ?? '');
    if (hk) {
      const who = t => parts.filter(x => x.type === t).map(x => x.athlete?.id);
      if (ty === 'Goal' && n(p.period?.number) <= (playoff ? 99 : 4)) { for (const s of who('scorer')) { add(s, 'g'); add(s, 'sog'); } for (const a of who('assister')) add(a, 'a'); }
      else if (ty === 'Shot') { for (const s of who('shooter')) add(s, 'sog'); for (const g of who('saver')) add(g, 'sv'); }
    } else {
      if (p.scoringPlay && p.scoreValue) { add(ids[0], 'pts', p.scoreValue); if (p.scoreValue === 3) add(ids[0], 'tpm'); if (/assist/i.test(txt) && ids[1]) add(ids[1], 'ast'); }
      if (/rebound/i.test(ty) && ids[0]) add(ids[0], 'reb');
      if (/steal/i.test(txt) && ids[1]) add(ids[1], 'stl');
      if (/block/i.test(txt) && ids[1]) add(ids[1], 'blk');
    }
    if (!txt.trim() || (!p.scoringPlay && (SKIP.test(ty) || SKIP.test(txt)))) return;
    const hs = n(p.homeScore), as = n(p.awayScore);
    out.push(row(p, i, { hs, as, state: { sec: A.secs(p.period?.number ?? 1, p.clock?.displayValue, playoff), hs, as, box: copy(box) } }));
  });
  if (out.length) out.at(-1).state.box = realBox(A, sum, false);
  return out;
}

// football names players only in the text ("J.Allen pass short right to K.Shakir for 12 yards"): read against the box score's roster
const FB0 = { pyd: 0, ptd: 0, pint: 0, patt: 0, pcmp: 0, ryd: 0, rtd: 0, ratt: 0, rec: 0, reyd: 0, retd: 0, tgt: 0, td: 0 };
const abbr = full => { const w = String(full ?? '').replace(/\s+(Jr\.?|Sr\.?|II|III|IV|V)$/, '').split(' '); return w.length > 1 ? `${w[0][0]}.${w.slice(1).join(' ')}` : w[0]; };
const rxe = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function field(sum, A) {
  const playoff = sum.header?.season?.type === 3, homeId = String(sum.header?.competitions?.[0]?.competitors?.find(x => x.homeAway === 'home')?.team?.id ?? ''), roster = {}, res = {};
  for (const t of sum.boxscore?.players || []) for (const g of t.statistics || []) for (const a of g.athletes || []) if (a.athlete?.id) (roster[String(t.team.id)] ||= {})[abbr(a.athlete.displayName)] = String(a.athlete.id);
  for (const [tid, r] of Object.entries(roster)) { const names = Object.keys(r).sort((a, b) => b.length - a.length).map(rxe); if (names.length) res[tid] = new RegExp(`(?:^|[\\s(])(${names.join('|')})(?=[\\s,.;)]|$)`, 'g'); }
  const box = {}, out = [], seen = new Set(), add = (id, k, v = 1) => { if (id) (box[id] ||= { ...FB0 })[k] += v; };
  const plays = [...(sum.drives?.previous || []), ...(sum.drives?.current ? [sum.drives.current] : [])].flatMap(d => d.plays || []);
  plays.forEach((p, i) => {
    const pid = String(p.id ?? ''); if (pid && seen.has(pid)) return; seen.add(pid);
    const ty = String(p.type?.text ?? ''), tid = String(p.start?.team?.id ?? ''), r = roster[tid] || {}, rx = res[tid], txt = String(p.text ?? '').replace(/\S+ reported in as eligible\.\s*/gi, '');
    const yds = n(p.statYardage), noPlay = /no play/i.test(txt) || /two-point|conversion attempt/i.test(txt), ids = [];
    if (rx) {
      const hits = [...txt.matchAll(rx)].map(x => ({ name: x[1], at: (x.index ?? 0) + x[0].indexOf(x[1]) })); for (const h of hits) ids.push(r[h.name]);
      const passAt = txt.search(/ pass /), qb = passAt >= 0 ? hits.filter(h => h.at < passAt).pop() : null, tgt = passAt >= 0 ? hits.find(h => h.at > passAt && /\bto\s+$/.test(txt.slice(Math.max(0, h.at - 4), h.at))) : null;
      if (noPlay) { /* nothing counts */ }
      else if (/pass/i.test(ty) || /interception/i.test(ty)) {
        const q = qb && r[qb.name], w = tgt && r[tgt.name];
        if (q && !/sack/i.test(ty)) { add(q, 'patt'); if (w) add(w, 'tgt');
          if (/intercept/i.test(ty) || /INTERCEPTED/.test(txt)) add(q, 'pint');
          else if (!/incomplet/i.test(ty) && w) { add(q, 'pcmp'); add(q, 'pyd', yds); add(w, 'rec'); add(w, 'reyd', yds); if (/touchdown/i.test(ty)) { add(q, 'ptd'); add(w, 'retd'); add(w, 'td'); } } }
      } else if (/^rush/i.test(ty) || /rushing touchdown/i.test(ty)) { const who = hits[0] && r[hits[0].name]; if (who) { add(who, 'ratt'); add(who, 'ryd', yds); if (/touchdown/i.test(ty)) { add(who, 'rtd'); add(who, 'td'); } } }
    }
    if (!txt.trim() || (!p.scoringPlay && (SKIP.test(ty) || SKIP.test(txt)))) return;
    const e = p.end || {}, poss = e.team?.id ? (String(e.team.id) === homeId ? 'home' : 'away') : null, hs = n(p.homeScore), as = n(p.awayScore);
    out.push(row(p, i, { t: txt.trim(), hs, as, ids: [...new Set(ids)], big: !noPlay && (/intercept|fumble recovery \(opp|fumble return|blocked|missed|turnover on downs/i.test(ty) || /INTERCEPTED|turnover on downs/i.test(txt)),
      state: { sec: A.secs(p.period?.number ?? 1, p.clock?.displayValue, playoff), hs, as, box: copy(box), ...(poss && e.yardsToEndzone > 0 && e.down > 0 ? { poss, ytg: n(e.yardsToEndzone), down: n(e.down), dist: Math.max(1, n(e.distance)) } : {}) } }));
  });
  if (out.length) out.at(-1).state.box = realBox(A, sum, true);
  return out;
}

// soccer: goals, cards, penalties and half-time from ESPN's key events, each matched to the model's state at that minute
function pitch(sum, A) {
  const st = A.states(sum), out = [], cs = sum.header?.competitions?.[0]?.competitors || [], ids = ['home', 'away'].map(w => String(cs.find(c => c.homeAway === w)?.team?.id ?? '')); let hs = 0, as = 0;
  (sum.keyEvents || []).forEach((k, i) => {
    const ty = String(k.type?.text ?? ''); if (!k.text || k.shootout || /delay|kickoff|start 2nd|end regular/i.test(ty)) return;
    if (k.scoringPlay) { if (String(k.team?.id) === ids[1]) as++; else hs++; }
    const sec = A.secs(k.period?.number ?? 1, k.clock?.displayValue), s = st.filter(x => x.hs + x.as === hs + as && (k.scoringPlay || x.sec <= sec))[k.scoringPlay ? 'at' : 'findLast'](k.scoringPlay ? 0 : () => true);
    out.push(row(k, i, { hs, as, big: /card|penalty|halftime/i.test(ty), state: s || { sec, hs, as, box: {} } }));
  });
  if (out.length && st.length) out.now = st.at(-1);
  return out;
}
// baseball: every play that scored, matched to the model's state with the same score in the same half-inning
function diamond(sum, A) {
  const st = A.states(sum), out = [];
  (sum.plays || []).forEach((p, i) => { if (!p.scoringPlay || !p.text || /^pitch \d/i.test(p.text)) return; const hs = n(p.homeScore), as = n(p.awayScore), inn = n(p.period?.number);
    if (out.at(-1)?.hs === hs && out.at(-1)?.as === as) return;
    const s = st.find(x => x.hs === hs && x.as === as && x.inn === inn) || st.find(x => x.hs === hs && x.as === as); if (s) out.push(row(p, i, { hs, as, clk: null, state: s })); });
  if (out.length && st.length) out.now = st.at(-1);
  return out;
}
export function timeline(sport, sum) {
  const A = BY_ID[sport]; if (!A) return [];
  return sport === 'soccer' ? pitch(sum, A) : sport === 'mlb' ? diamond(sum, A) : sport === 'nfl' || sport === 'ncaaf' ? field(sum, A) : court(sport, sum, A);
}
// the state of the game right now (soccer and baseball move between plays: the clock, the count), or null before anything happened
export const nowState = tl => tl.now || tl.at(-1)?.state || null;
