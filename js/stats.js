'use strict';
// My Bets: the Graphs, Insights and Cash outs screens. Loaded the first time My Bets is opened (see load.js).
function graphData(){
  const t = x => new Date(x.settled_at || x.commence_time || x.created_at).getTime();
  const settled = S.bets.filter(x=>['won','lost','void'].includes(x.status)).sort((a,b)=>t(a)-t(b)||a.id-b.id);
  let v = Number(S.player?.starting_balance ?? 100);
  const all = [{ v, bet:null, t:null }];
  for (const b of settled){ v += Number(b.payout) - Number(b.stake); all.push({ v, bet:b, t:t(b) }); }
  const cut = S.range==='week' ? Date.now()-7*864e5 : S.range==='month' ? Date.now()-30*864e5 : -Infinity;
  const k = all.findIndex(p=>p.t!=null && p.t>=cut);
  const pts = k<0 ? [] : all.slice(k-1);
  const start = Number(S.player?.starting_balance ?? 100) || 100, base = pts.length && pts[0].v > 0 ? pts[0].v : start;
  return { pts, start, base, pc: v => (v/base-1)*100 };
}
function heroText(i){
  const { pts } = S.G, p = pts[i], d = p.v - pts[0].v;
  const when = p.bet ? `${new Date(p.t).toLocaleDateString(undefined,{month:'short',day:'numeric'})} · bet ${i}` : 'start';
  const span = S.range==='week'?'this week':S.range==='month'?'this month':'since start';
  const g = S.G.pc(p.v);
  return { v: pct1(g), d: `${d>=0?'▲':'▼'} ${money(p.v).replace('.00','')} · ${signedMoney(d)} ${i===pts.length-1 && S.scrub==null ? span : 'at '+when}`, neg: d<0, c: g>0.05?'pos':g<-0.05?'neg':'' };
}
function renderGraphs(){
  const G = S.G = graphData();
  const pend = S.bets.filter(x=>x.status==='pending').reduce((a,x)=>a+Number(x.stake),0);
  const ranges = `<div class="ranges">${[['week','Week'],['month','Month'],['all','All time']].map(([k,n])=>`<button data-range="${k}" class="${S.range===k?'on':''}">${n}</button>`).join('')}</div>`;
  if (G.pts.length < 2) return `<div class="empty">${S.bets.some(x=>x.status!=='pending') ? 'No bets settled in this period.' : 'Your graph appears once your first bet settles.'}</div>${ranges}${pend?`<p class="startedw">Open bets (${money(pend)}) count once they settle.</p>`:''}${gRoster()}${gBotCard()}${gCrowd()}`;
  const n = G.pts.length, i = S.scrub!=null && S.scrub<n ? S.scrub : n-1;
  const h = heroText(i);
  const W = Math.max(280, Math.min(720, $('#view').clientWidth || 390)), H = 260, T = 30, B = 240;
  const P = gProj(G.pts[n-1].v), PW = P ? Math.round(W*0.62) : W, BT = G.bot = gBot(G);
  const vals = G.pts.map(p=>p.v).concat(P ? [P.lo[P.M], P.hi[P.M]] : [], BT ? BT.v.filter(v=>v!=null) : []), lo = Math.min(...vals, G.pts[0].v), hi = Math.max(...vals, G.pts[0].v), pad = Math.max((hi-lo)*0.08, 5);
  G.x = j => 14 + j*(PW-28)/(n-1); G.y = v => T + (hi+pad-v)/((hi+pad)-(lo-pad))*(B-T); G.W = W; G.PW = PW;
  const line = G.pts.map((p,j)=>`${G.x(j).toFixed(1)},${G.y(p.v).toFixed(1)}`).join(' ');
  const y0 = G.y(G.pts[0].v), area0 = `M${G.x(0)},${y0.toFixed(1)} L${line.replaceAll(' ',' L')} L${G.x(n-1)},${y0.toFixed(1)} Z`;
  G.dotCol = j => G.pts[j].v < G.pts[0].v ? 'var(--danger)' : 'var(--accent-ink)';
  const dots = n <= 41 ? G.pts.slice(1).map((p,j)=>{ const c=p.bet.cashed?'var(--muted)':p.bet.status==='won'?'var(--accent-ink)':p.bet.status==='lost'?'var(--danger)':'var(--muted)';
    return isW(p.bet) ? `<circle cx="${G.x(j+1)}" cy="${G.y(p.v)}" r="4.5" fill="${c}" stroke="var(--bg)" stroke-width="2"/>` : `<circle cx="${G.x(j+1)}" cy="${G.y(p.v)}" r="3.5" fill="var(--bg)" stroke="${c}" stroke-width="2"/>`; }).join('') : '';
  const chart = `<div class="chart" id="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Percent growth of your bankroll after each settled bet. Drag to explore.">
    <line x1="0" x2="${W}" y1="${G.y(G.pts[0].v)}" y2="${G.y(G.pts[0].v)}" stroke="var(--muted)" stroke-width="1" stroke-dasharray="3 5" vector-effect="non-scaling-stroke"/>
    <defs><clipPath id="gUp"><rect x="0" y="0" width="${W}" height="${y0.toFixed(1)}"/></clipPath><clipPath id="gDn"><rect x="0" y="${y0.toFixed(1)}" width="${W}" height="${(H-y0).toFixed(1)}"/></clipPath></defs>
    <path d="${area0}" fill="var(--accent-ink)" fill-opacity=".10" clip-path="url(#gUp)"/><path d="${area0}" fill="var(--danger)" fill-opacity=".10" clip-path="url(#gDn)"/>
    ${gBotLine(G)}<polyline points="${line}" fill="none" stroke="var(--accent-ink)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke" clip-path="url(#gUp)"/><polyline points="${line}" fill="none" stroke="var(--danger)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke" clip-path="url(#gDn)"/>
    ${dots}${gFan(G, P, W, T, B)}${gMarks(G, PW, B)}
    <line id="scrubLine" x1="${G.x(i)}" x2="${G.x(i)}" y1="${T-12}" y2="${B+6}" stroke="var(--text)" stroke-width="1" vector-effect="non-scaling-stroke" opacity="${S.scrub!=null?1:0}"/>
    ${BT ? `<circle id="scrubDotB" cx="${G.x(i)}" cy="${G.y(BT.v[i] ?? G.pts[i].v)}" r="5" fill="var(--up)" stroke="var(--bg)" stroke-width="3" opacity="${BT.v[i]==null?0:1}"/>` : ''}
    <circle id="scrubDot" cx="${G.x(i)}" cy="${G.y(G.pts[i].v)}" r="6" fill="${G.dotCol(i)}" stroke="var(--bg)" stroke-width="3"/>
  </svg></div>`;
  const inRange = G.pts.slice(1).map(p=>p.bet);
  const RT = wlt(inRange);
  const best = Math.max(0, ...inRange.map(b=>Number(b.payout)-Number(b.stake)));
  const tiles = `<div class="tiles"><div class="tile"><b>${recT(RT)}</b><small>Record</small></div>
    <div class="tile"><b>${winPct(RT)}%</b><small>Win rate</small></div>
    <div class="tile"><b style="color:var(--accent-ink)">${best?sp(best):'—'}</b><small>Biggest win</small></div></div>`;
  const rows = G.pts.map((p,j)=>j).slice(1).reverse().map(j=>{
    const b = G.pts[j].bet, pl = Number(b.payout)-Number(b.stake);
    const t = b.legs ? { sel: `${b.legs.length}-pick parlay`, market: b.legs.map(l=>l.sel_player||l.sel_label).map(nick).join(', ') } : betTitle(b);
    return `<button class="rrow ${j===S.scrub?'on':''}" data-pt="${j}"><span class="mk ${b.cashed ? 'void' : esc(b.status)}"></span>
      <span class="t"><div>${esc(t.sel)} <span class="muted">${fmtOdds(b.odds)}</span></div><small>${esc(t.market)}${b.legs?'':' · '+esc(vs(b))} · ${new Date(G.pts[j].t).toLocaleDateString(undefined,{month:'short',day:'numeric'})}</small></span>
      <span class="a ${esc(b.status)}">${b.status==='void'?'Refunded':signedMoney(pl)}</span></button>`; });
  const shown = S.expanded.has('report') ? rows : rows.slice(0, 25);
  return `<div class="ghero"><div class="v cond ${h.c}" id="gv">${h.v}</div><div class="d ${h.neg?'neg':''}" id="gd">${h.d} · <span>drag to explore</span></div>${BT ? `<div class="gbot" id="gb">${gBotHero(i)}</div>` : ''}</div>
    ${chart}${P || BT ? `<div class="gleg">${BT ? `<span><i class="ln"></i>You</span><span><i class="ln bot"></i>${esc(BT.name)}</span>` : ''}${P ? '<span><i style="background:var(--muted)"></i>Likely range after your next 20 bets</span>' : ''}</div>` : ''}${ranges}${gRoster()}${gBotCard()}${tiles}
    ${gStreaks(G)}${gProjCard(P, G.pts[n-1].v)}${gLuck()}${gCloseTrend()}${gTypes(G)}${gCrowd()}
    <div class="report"><h3 class="cond">SETTLED BETS</h3>${shown.join('')}
    ${rows.length>shown.length?`<button class="showall" style="padding:8px 10px" data-expand="report">Show all ${rows.length} ›</button>`:''}</div>
    ${pend?`<p class="startedw" style="margin-top:12px">Open bets (${money(pend)}) count once they settle.</p>`:''}`;
}
const gm0 = n => money(Math.round(n)).replace('.00','');
function gRuns(G){ // peak, low, best win and winning / losing runs inside the range on screen
  const pts = G.pts, n = pts.length, vs = pts.map(p=>p.v), peak = Math.max(...vs), low = Math.min(...vs), run = { w:{n:0,p:0,a:0,b:0}, l:{n:0,p:0,a:0,b:0} };
  let best = 0, cur = null;
  for (let j=1;j<n;j++){
    const b = pts[j].bet, pl = Number(b.payout)-Number(b.stake), k = b.status==='won' ? 'w' : b.status==='lost' ? 'l' : null;
    if (pl > 0 && (!best || pl > Number(pts[best].bet.payout)-Number(pts[best].bet.stake))) best = j;
    if (b.cashed) continue; // a tie neither adds to a run nor ends it
    if (!k){ cur = null; continue; }
    cur = cur && cur.k===k ? { ...cur, n:cur.n+1, p:cur.p+pl, b:j } : { k, n:1, p:pl, a:j-1, b:j };
    if (cur.n > run[k].n) run[k] = cur;
  }
  return { peak, ipk: vs.indexOf(peak), low, ilo: vs.indexOf(low), best, run, cur, end: vs[n-1] };
}
function gMarks(G, PW, B){ // 1A: markers on the line
  const n = G.pts.length; if (n < 7) return '';
  const R = gRuns(G), boxes = [], out = [];
  const tag = (j, text, col, anchor) => {
    const x = G.x(j), y = G.y(G.pts[j].v), w = 6.6*text.length + 14;
    for (const above of [true, false]){
      const ty = above ? y-16 : y+28, x0 = Math.max(2, Math.min(PW-w-2, anchor==='end' ? x-w+10 : anchor==='start' ? x-10 : x-w/2)), bx = { x0, x1:x0+w, y0:ty-13, y1:ty+5 };
      if (bx.y0 < 2 || bx.y1 > B+18 || boxes.some(o=>bx.x0 < o.x1+4 && o.x0 < bx.x1+4 && bx.y0 < o.y1+2 && o.y0 < bx.y1+2)) continue;
      boxes.push(bx);
      return out.push(`<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${above ? y-6 : y+6}" y2="${above ? ty+5 : ty-13}" stroke="${col}" stroke-width="1"/><rect x="${x0.toFixed(1)}" y="${ty-13}" width="${w.toFixed(1)}" height="18" rx="9" fill="var(--card2)"/>
        <text x="${(x0+w/2).toFixed(1)}" y="${ty}" text-anchor="middle" font-size="11" font-weight="700" fill="var(--text)">${esc(text)}</text><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5" fill="${col}" stroke="var(--bg)" stroke-width="2"/>`);
    }
  };
  if (R.ipk > 0) tag(R.ipk, `Peak ${pct1(G.pc(R.peak))}`, 'var(--accent-ink)', 'middle');
  if (R.ilo > 0 && R.ilo !== R.ipk) tag(R.ilo, `Low ${pct1(G.pc(R.low))}`, 'var(--danger)', 'start');
  if (R.best && R.best !== R.ipk){ const b = G.pts[R.best].bet; tag(R.best, `Best win ${sp(Number(b.payout)-Number(b.stake))}`, 'var(--accent-ink)', 'end'); }
  const L = R.run.l; let streak = '';
  if (L.n >= 3){ const xa = G.x(L.a), xb = G.x(L.b), w = 6.2*`${L.n} losses in a row`.length, cx = Math.max(w/2+2, Math.min(PW-w/2-2, (xa+xb)/2));
    streak = `<rect x="${xa.toFixed(1)}" y="${B+3}" width="${Math.max(6, xb-xa).toFixed(1)}" height="5" rx="2.5" fill="var(--danger)"/><text x="${cx.toFixed(1)}" y="${B+19}" text-anchor="middle" font-size="11" font-weight="700" fill="var(--danger)">${L.n} losses in a row</text>`; }
  return `<g aria-hidden="true">${streak}${out.join('')}</g>`;
}
function gStreaks(G){
  if (G.pts.length < 7) return '';
  const R = gRuns(G), row = (k, v, c) => `<div class="pjr"><span>${k}</span><b class="${c ? 'sw-'+c : ''}">${v}</b></div>`, runTxt = r => r.n ? `${r.n} bet${r.n===1?'':'s'} · ${sp(r.p)}` : '—';
  const cur = R.cur ? `${R.cur.n} ${R.cur.k==='w' ? (R.cur.n===1?'win':'wins') : (R.cur.n===1?'loss':'losses')}` : '—';
  return `<div class="card gcard"><div class="gcap">HIGHS, LOWS AND RUNS</div><div style="margin-top:4px">${row('Peak bankroll', gm0(R.peak), 'ok')}${row('Low point', gm0(R.low), R.low < G.pts[0].v ? 'no' : '')}
    ${row('From peak now', R.end >= R.peak ? 'At your peak' : sp(R.end-R.peak), R.end >= R.peak ? 'ok' : 'no')}${row('Longest winning run', runTxt(R.run.w), R.run.w.n ? 'ok' : '')}${row('Longest losing run', runTxt(R.run.l), R.run.l.n ? 'no' : '')}${row('Current run', cur)}</div></div>`;
}
function gProj(now){ // 9: where the next 20 bets could land, from the player's own last 30 results. An estimate, never a prediction.
  const done = S.bets.filter(x=>x.status==='won' || x.status==='lost').sort((a,b)=>gTime(a)-gTime(b) || a.id-b.id).slice(-30);
  if (done.length < 10) return null;
  const pl = done.map(x=>Number(x.payout)-Number(x.stake)), mean = pl.reduce((a,b)=>a+b,0)/pl.length, sd = Math.sqrt(pl.reduce((a,b)=>a+(b-mean)**2,0)/pl.length), M = 20, t = [...Array(M+1).keys()];
  return { M, n: done.length, mean, sd, mid: t.map(k=>now+mean*k), lo: t.map(k=>Math.max(0, now+mean*k-1.28*sd*Math.sqrt(k))), hi: t.map(k=>now+mean*k+1.28*sd*Math.sqrt(k)) };
}
function gFan(G, P, W, T, B){ // 9A: the range drawn as a widening band after the line
  if (!P) return '';
  const n = G.pts.length, x0 = G.x(n-1), x1 = W-50, X = k => x0 + k*(x1-x0)/P.M, pt = (k, v) => `${X(k).toFixed(1)},${G.y(v).toFixed(1)}`, ks = [...Array(P.M+1).keys()];
  const lab = (v, bold) => `<text x="${x1+5}" y="${(G.y(v)+4).toFixed(1)}" font-size="11" font-weight="${bold?700:500}" fill="var(--${bold?'text':'muted'})">${pct1(G.pc(v))}</text>`;
  const sep = G.y(P.hi[P.M]) < G.y(P.mid[P.M])-13 && G.y(P.lo[P.M]) > G.y(P.mid[P.M])+13;
  return `<g aria-label="Likely range after your next 20 bets: ${pct1(G.pc(P.lo[P.M]))} to ${pct1(G.pc(P.hi[P.M]))}"><path d="M${ks.map(k=>pt(k, P.hi[k])).join(' L')} L${ks.slice().reverse().map(k=>pt(k, P.lo[k])).join(' L')} Z" fill="var(--muted)" fill-opacity=".2"/>
    <polyline points="${ks.map(k=>pt(k, P.mid[k])).join(' ')}" fill="none" stroke="var(--accent-ink)" stroke-width="2" stroke-dasharray="5 5" clip-path="url(#gUp)"/><polyline points="${ks.map(k=>pt(k, P.mid[k])).join(' ')}" fill="none" stroke="var(--danger)" stroke-width="2" stroke-dasharray="5 5" clip-path="url(#gDn)"/>
    <line x1="${x0.toFixed(1)}" x2="${x0.toFixed(1)}" y1="${T-12}" y2="${B+6}" stroke="var(--muted)" stroke-width="1" stroke-dasharray="2 4"/>
    <text x="${(x0+6).toFixed(1)}" y="${T-4}" font-size="11" fill="var(--muted)">Next 20 bets</text>${sep ? lab(P.hi[P.M]) + lab(P.lo[P.M]) : ''}${lab(P.mid[P.M], true)}</g>`;
}
function gProjCard(P, now){ // 9B
  if (!P) return '';
  const lo = P.lo[P.M], mid = P.mid[P.M], hi = P.hi[P.M], at = hi > lo ? Math.max(0, Math.min(100, (now-lo)/(hi-lo)*100)) : 50, s0 = S.G?.pts?.[0]?.v ?? now, tl = (k, v) => `<div><b class="cond ${v > s0 ? 'sw-ok' : v < s0 ? 'sw-no' : ''}">${gm0(v)}</b><small>${k}</small></div>`;
  return `<div class="card gcard"><div class="lmh" style="margin:0"><span class="gcap">AFTER YOUR NEXT 20 BETS</span><span class="xpill" style="color:var(--accent-ink)">Estimate</span></div>
    <div class="ptiles">${tl('Cold run', lo)}${tl('Typical', mid)}${tl('Hot run', hi)}</div>
    <div class="lmeter" style="height:42px"><div class="trk"></div><div class="fill" style="left:0;right:0;background:var(--muted);opacity:.5"></div><div class="pin" style="left:${at.toFixed(0)}%"></div>
      <small style="left:${Math.max(12, Math.min(88, at)).toFixed(0)}%;transform:translateX(-50%);white-space:nowrap">now ${gm0(now)}</small></div>
    <div><div class="pjr"><span>Your average per bet</span><b class="${P.mean > 0 ? 'sw-ok' : P.mean < 0 ? 'sw-no' : ''}">${sp(P.mean)}</b></div><div class="pjr"><span>Typical swing per bet</span><b>±${gm0(P.sd)}</b></div></div>
    <p class="muted small" style="margin:8px 0 0">Built from your last ${P.n} settled bets. You would land inside this range about 8 times in 10 if your results stay the same. A short hot or cold streak skews it. Not a prediction.</p></div>`;
}
function gLuck(){ // 2B: wins compared with what the prices you took implied
  const done = S.bets.filter(x=>(x.status==='won' || x.status==='lost') && !x.cashed && Number(x.odds) > 1); if (done.length < 10) return '';
  const ps = done.map(x=>1/Number(x.odds)), exp = ps.reduce((a,b)=>a+b,0), sd = Math.sqrt(ps.reduce((a,p)=>a+p*(1-p),0)), wins = done.filter(x=>x.status==='won').length, d = wins-exp, z = sd ? d/sd : 0;
  const hot = z >= .5, cold = z <= -.5, pos = 50 + Math.max(-1, Math.min(1, z/3))*50, c = hot ? 'ok' : cold ? 'no' : '';
  const say = Math.abs(z) < 1 ? 'That is well within normal luck.' : Math.abs(z) < 2 ? `A gap like this is common from luck alone over ${done.length} bets.` : z > 0 ? 'A gap this big is unusual. It could be skill or a rare lucky run; more bets will tell.' : 'A gap this big is unusual. It could be a rare unlucky run, or the picks are worse than their prices.';
  return `<div class="card gcard"><div class="gcap">LUCK OR SKILL?</div><div class="clvbig"><b class="cond ${c ? 'sw-'+c : ''}" style="font-size:30px">${hot ? 'Running hot' : cold ? 'Running cold' : 'About as expected'}</b></div>
    <div class="lmeter"><div class="trk"></div><div class="fill" style="${pos>=50 ? `left:50%;width:${(pos-50).toFixed(1)}%` : `left:${pos.toFixed(1)}%;width:${(50-pos).toFixed(1)}%`};background:var(--${hot?'accent-ink':cold?'danger':'muted'})"></div><div class="mid"></div><div class="pin" style="left:${pos.toFixed(1)}%"></div>
      <small style="left:0">Cold</small><small style="left:50%;transform:translateX(-50%)">As expected</small><small style="right:0">Hot</small></div>
    <div><div class="pjr"><span>Wins the odds implied</span><b>${exp.toFixed(1)} of ${done.length}</b></div><div class="pjr"><span>Wins you got</span><b>${wins}</b></div><div class="pjr"><span>Difference</span><b class="${c ? 'sw-'+c : ''}">${d>=0?'+':'−'}${Math.abs(d).toFixed(1)} wins</b></div></div>
    <p class="muted small" style="margin:8px 0 0">${say} Implied wins come from the real prices you took, which include the sportsbook’s margin, so they run slightly high. It takes a few hundred bets before this says much about skill.</p></div>`;
}
function gCloseTrend(){ // 3A: share of the last 10 tracked bets that beat the closing line; green above half, red below
  const rows = S.bets.map(x=>({ x, c: clv(x) })).filter(q=>q.c).sort((a,b)=>gTime(a.x)-gTime(b.x) || a.x.id-b.x.id); if (rows.length < 6) return '';
  const roll = []; for (let j=4;j<rows.length;j++){ const w = rows.slice(Math.max(0, j-9), j+1); roll.push(w.filter(q=>q.c.r>0).length/w.length*100); }
  const beat = rows.filter(q=>q.c.r>0).length, share = Math.round(beat/rows.length*100), W = 340, H = 150, X = j => 8 + j*(W-52)/(roll.length-1), Y = v => 14 + (100-v)/100*(H-28), last = roll[roll.length-1];
  const pts = roll.map((v,j)=>`${X(j).toFixed(1)},${Y(v).toFixed(1)}`).join(' '), ln = (clip, col) => `<polyline clip-path="url(#${clip})" points="${pts}" fill="none" stroke="var(--${col})" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`;
  return `<div class="card gcard"><div class="gcap">BEAT THE CLOSE</div><div class="clvbig"><b class="xnum ${share >= 50 ? 'pos' : 'neg'}">${share}%</b><small>${beat} of ${rows.length} tracked bets got a better price than the final line</small></div>
    <div class="lmh" style="margin:10px 0 0"><span style="font-size:13px">Last 10 bets, rolling</span><span class="muted small">higher is better</span></div>
    <svg viewBox="0 0 ${W} ${H}" style="display:block;width:100%" role="img" aria-label="Share of your last 10 tracked bets that beat the closing line, over time. Now ${Math.round(last)} percent.">
      <defs><clipPath id="cvUp"><rect x="0" y="0" width="${W}" height="${Y(50)}"/></clipPath><clipPath id="cvDn"><rect x="0" y="${Y(50)}" width="${W}" height="${H}"/></clipPath></defs>
      <rect x="0" y="${Y(100)}" width="${W-40}" height="${Y(50)-Y(100)}" fill="var(--accent-ink)" fill-opacity=".06"/><rect x="0" y="${Y(50)}" width="${W-40}" height="${Y(0)-Y(50)}" fill="var(--danger)" fill-opacity=".06"/>
      <line x1="0" x2="${W-40}" y1="${Y(50)}" y2="${Y(50)}" stroke="var(--muted)" stroke-width="1" stroke-dasharray="3 5"/>${Math.abs(last-50) < 9 ? '' : `<text x="${W-36}" y="${Y(50)+4}" font-size="11" fill="var(--muted)">50%</text>`}
      ${ln('cvUp','accent-ink')}${ln('cvDn','danger')}<circle cx="${X(roll.length-1).toFixed(1)}" cy="${Y(last).toFixed(1)}" r="5" fill="var(--${last >= 50 ? 'accent-ink' : 'danger'})" stroke="var(--card)" stroke-width="2"/>
      <text x="${(X(roll.length-1)+9).toFixed(1)}" y="${(Y(last)+4).toFixed(1)}" font-size="12" font-weight="700" fill="var(--text)">${Math.round(last)}%</text></svg>
    <div class="lmh" style="margin:2px 0 0"><span class="muted small" style="font-weight:500">Tracked bet 5</span><span class="muted small" style="font-weight:500;margin-right:40px">Bet ${rows.length}</span></div>
    <p class="muted small" style="margin:8px 0 0">Above the dashed 50% line, more than half of your recent bets beat the closing line; below it, fewer. Counts single bets on the winner, spread or total that have a recorded closing line.</p></div>`;
}
function gTypes(G){ // 4B: one small graph per bet type, all on the same scale
  const bets = G.pts.slice(1).map(p=>p.bet), M = new Map();
  bets.forEach((b, j)=>{ if (b.status==='void') return; const k = betType(b); if (!k) return; const a = M.get(k) ?? M.set(k, { k, w:0, l:0, t:0, pl:Array(bets.length).fill(0) }).get(k); tally(a, b); a.pl[j] = Number(b.payout)-Number(b.stake); });
  let ts = [...M.values()].sort((a,b)=>(b.w+b.l+b.t)-(a.w+a.l+a.t)); if (ts.length < 2 || bets.length < 6) return '';
  if (ts.length > 5){ const rest = ts.slice(4); ts = [...ts.slice(0,4), { k:'Other', w:rest.reduce((a,t)=>a+t.w,0), l:rest.reduce((a,t)=>a+t.l,0), t:rest.reduce((a,t)=>a+t.t,0), pl:bets.map((_,j)=>rest.reduce((a,t)=>a+t.pl[j],0)) }]; }
  const cum = pl => { let v = 0; return [0, ...pl.map(p=>v+=p)]; }, all = { k:'All bets', w:ts.reduce((a,t)=>a+t.w,0), l:ts.reduce((a,t)=>a+t.l,0), t:ts.reduce((a,t)=>a+t.t,0), c:cum(bets.map((_,j)=>ts.reduce((a,t)=>a+t.pl[j],0))) };
  const S_ = [all, ...ts.map(t=>({ ...t, c:cum(t.pl) }))], lo = Math.min(0, ...S_.flatMap(t=>t.c)), hi = Math.max(0, ...S_.flatMap(t=>t.c)), span = (hi-lo) || 1, W = 150, H = 60;
  const X = j => 2 + j*(W-4)/bets.length, Y = v => 5 + (hi-v)/span*(H-10);
  const mini = t => { const end = t.c[t.c.length-1], pts = t.c.map((v,j)=>`${X(j).toFixed(1)},${Y(v).toFixed(1)}`).join(' '), id = 'yc' + (++yClipN), y0 = Y(0).toFixed(1), area = `M${X(0)},${y0} L${pts.replaceAll(' ',' L')} L${X(bets.length).toFixed(1)},${y0} Z`;
    return `<div class="gmini"><div><span>${esc(t.k)}</span><b class="cond sw-${end>=0?'ok':'no'}">${pct1(end/G.base*100)}</b></div><small>${recT(t)} record</small>
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t.k)}: running return, now ${pct1(end/G.base*100)}"><line x1="0" x2="${W}" y1="${Y(0).toFixed(1)}" y2="${Y(0).toFixed(1)}" stroke="var(--muted)" stroke-width="1" stroke-dasharray="3 5"/>
      <clipPath id="${id}a"><rect x="0" y="0" width="${W}" height="${y0}"/></clipPath><clipPath id="${id}b"><rect x="0" y="${y0}" width="${W}" height="${H}"/></clipPath>
      ${['a','b'].map(k=>`<path d="${area}" fill="var(--${k==='a'?'accent-ink':'danger'})" fill-opacity=".12" clip-path="url(#${id}${k})"/><polyline points="${pts}" fill="none" stroke="var(--${k==='a'?'accent-ink':'danger'})" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" clip-path="url(#${id}${k})"/>`).join('')}</svg></div>`; };
  return `<div class="swhead" style="padding-bottom:6px"><b>Return by bet type</b><small>% of bankroll · same scale · ${S.range==='week'?'this week':S.range==='month'?'this month':'all time'}</small></div><div class="gminis">${S_.map(mini).join('')}</div>`;
}
function gBot(G){ // the bot's settled bankroll at the moment of each point on the graph (null before it started); the last point is now for both
  const B = S.bot; if (!B) return null;
  const st = (B.bets || []).filter(b=>['won','lost','void'].includes(b.status) && b.settled_at).map(b=>({ t:new Date(b.settled_at).getTime(), d:Number(b.payout)-Number(b.stake) }));
  const t0 = new Date(B.since).getTime(), s0 = Number(B.start ?? 100), at = t => t < t0 ? null : st.reduce((v,x)=>x.t<=t ? v+x.d : v, s0);
  const n = G.pts.length, v = G.pts.map((p,j)=> j===n-1 ? at(Date.now()) : at(p.t ?? G.pts[1].t - 1));
  const b0 = v[0] ?? s0; // the bot's own base: its bankroll at the start of the range, or its starting money
  return { name: B.name || 'Coin-Flip Bot', v: v.map(x=>x==null ? null : G.base*x/b0) };
}
function gBotLine(G){
  const pts = (G.bot?.v || []).map((v,j)=>v==null ? null : `${G.x(j).toFixed(1)},${G.y(v).toFixed(1)}`).filter(Boolean);
  return pts.length > 1 ? `<polyline points="${pts.join(' ')}" fill="none" stroke="var(--up)" stroke-width="2.5" stroke-dasharray="5 5" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>` : '';
}
function gBotHero(i){
  const G = S.G, BT = G.bot, b = BT.v[i]; if (b == null) return `<i></i>${esc(BT.name)} had not started yet`;
  const d = Math.round((G.pc(G.pts[i].v) - G.pc(b))*10)/10;
  return `<i></i>${esc(BT.name)} ${pct1(G.pc(b))} · <b class="${d>=0?'sw-ok':'sw-no'}">${d ? `you are ${ptsGap(d)} ${d>0?'ahead':'behind'}` : 'level'}</b>`;
}
function gBotCard(){ // same games, different picks: your biggest single on a game next to the bot's pick
  const B = S.bot; if (!B) return '';
  const bets = B.bets || [], w = bets.filter(b=>b.status==='won').length, l = bets.filter(b=>b.status==='lost').length, open = bets.filter(b=>b.status==='pending').length;
  const bank = Number(B.start ?? 100) + bets.filter(b=>b.status!=='pending').reduce((a,b)=>a+Number(b.payout)-Number(b.stake), 0);
  const res = b => b.status==='pending' ? ['Open',''] : b.status==='void' ? ['Refunded',''] : [signedMoney(Number(b.payout)-Number(b.stake)), b.status==='won'?'sw-ok':'sw-no'];
  const mine = new Map(); for (const x of S.bets) if (!x.legs && x.match_id != null && (!mine.has(x.match_id) || Number(x.stake) > Number(mine.get(x.match_id).stake))) mine.set(x.match_id, x);
  const both = bets.filter(b=>mine.has(b.match_id)).sort((a,b)=>new Date(b.commence_time)-new Date(a.commence_time)).slice(0, 5);
  const day = b => new Date(b.commence_time).toLocaleDateString(undefined,{month:'short',day:'numeric'});
  const row = b => { const m = mine.get(b.match_id), a = res(m), c = res(b);
    return `<div class="bvr"><small>${esc(vs(b))} · ${day(b)}</small><div><span><b>${esc(betTitle(m).sel)}</b> <b class="${a[1]}">${a[0]}</b></span><span class="bb">Bot: ${esc(betTitle({ ...b, outcome_id: 0 }).sel)} <b class="${c[1]}">${c[0]}</b></span></div></div>`; };
  const none = `<div class="bvr"><small>No games in common yet.${open ? ` The bot has ${open} open bet${open===1?'':'s'}; bet on the same games to compare picks.` : ''}</small></div>`;
  return `<div class="card gcard"><div class="pjr" style="padding:0;border:0;align-items:baseline"><span class="gcap">SAME GAMES, DIFFERENT PICKS</span><b style="font-size:12px">Bot ${w}–${l} · ${gm0(bank)}</b></div>
    <div>${both.length ? both.map(row).join('') : none}<p class="bn">${esc(B.name || 'Coin-Flip Bot')} is a real account that started with ${gm0(Number(B.start ?? 100))} on ${new Date(B.since).toLocaleDateString(undefined,{month:'short',day:'numeric'})}. Its rule: ${esc(String(B.rule || 'a random side of every spread').toLowerCase())}, $2 a game at the same odds you see.</p></div></div>`;
}
function setScrub(i, scroll){
  const G = S.G; if (!G || !G.pts.length) return;
  i = Math.max(0, Math.min(G.pts.length-1, i)); if (i!==S.scrub) buzz('tick'); S.scrub = i;
  const h = heroText(i);
  $('#gv').textContent = h.v; $('#gv').className = 'v cond '+h.c; $('#gd').innerHTML = `${esc(h.d)} · <span>drag to explore</span>`; $('#gd').classList.toggle('neg', h.neg);
  const l = $('#scrubLine'), d = $('#scrubDot');
  l.setAttribute('x1', G.x(i)); l.setAttribute('x2', G.x(i)); l.setAttribute('opacity', 1);
  d.setAttribute('cx', G.x(i)); d.setAttribute('cy', G.y(G.pts[i].v)); d.setAttribute('fill', G.dotCol(i));
  const gb = $('#gb'), db = $('#scrubDotB'), bv = G.bot?.v[i]; if (gb) gb.innerHTML = gBotHero(i);
  if (db){ db.setAttribute('cx', G.x(i)); db.setAttribute('cy', G.y(bv ?? G.pts[i].v)); db.setAttribute('opacity', bv==null ? 0 : 1); }
  document.querySelectorAll('.rrow').forEach(r=>r.classList.toggle('on', Number(r.dataset.pt)===i));
  if (scroll) document.querySelector(`.rrow[data-pt="${i}"]`)?.scrollIntoView({block:'nearest'});
}
async function ccLoad(){
  if (!pid || (X.ccAt && Date.now() - X.ccAt < 300e3)) return; X.ccAt = Date.now();
  try { const { data, error } = await sb.rpc('cash_compare', { p_player: pid }); if (!error) X.cc = data || null; } catch {}
  if (S.tab==='bets' && S.bview==='cash') softRender();
}
const ciTitle = r => r.legs ? `${r.legs.length}-pick parlay` : fullSel({ market_key:r.i.market_key, label:r.i.sel_label, player:r.i.sel_player, point:r.i.sel_point });
const ciSub = r => r.legs ? r.legs.map(l=>nick(l.sel_player || l.sel_label)).join(' · ') : r.fut ? (r.i.home || 'Futures') : gfField(r.i) ? r.i.home : `${r.i.away} @ ${r.i.home}`;
const CI_WHEN = ['Before the game', 'Early in the game', 'Midway through', 'Late in the game', 'During the game', 'Futures'];
function ciWhen(r){
  if (r.fut) return 'Futures';
  const f = r.ctx.frac; if (f != null) return f < .34 ? 'Early in the game' : f < .75 ? 'Midway through' : 'Late in the game';
  return r.at < r.start ? 'Before the game' : 'During the game';
}
function ciType(r){
  if (r.legs) return r.ctx.left===1 ? 'Parlays with one pick left' : 'Parlays';
  if (r.fut) return 'Futures';
  const k = r.i.market_key || '';
  return k==='live' ? 'Live bets' : r.i.sel_player ? 'Player props' : /spread/.test(k) ? 'Spreads' : /total/.test(k) ? 'Totals' : /h2h/.test(k) ? 'Moneylines' : 'Other bets';
}
function ciSport(r){
  const s = String(r.sport || ''); if (s==='mixed') return 'Mixed sports';
  const id = Object.keys(SPORTS).find(k=>s===SPORTS[k].key || s.startsWith(SPORTS[k].key) || s.startsWith(k + 'x:'));
  return id ? SPORTS[id].label : 'Other';
}
function ciSeg(rows, f, order){
  const m = new Map();
  for (const r of rows){ if (r.d == null) continue; const k = f(r), v = m.get(k) || { k, n:0, good:0, net:0 }; v.n++; if (r.d >= 0) v.good++; v.net += r.d; m.set(k, v); }
  const out = [...m.values()]; return order ? out.sort((a, b)=>order.indexOf(a.k) - order.indexOf(b.k)) : out.sort((a, b)=>b.n - a.n);
}
const ciNet = n => signedMoney(Math.round(n*100)/100);
function ciTable(title, sub, segs){
  if (!segs.length) return '';
  return `<div class="card ci"><div class="gcap">${title}</div>${sub ? `<p class="cis">${sub}</p>` : ''}${segs.map(s=>`<div class="cirow"><span class="t"><b>${esc(s.k)}</b><small>${s.good} of ${s.n} good call${s.n===1?'':'s'}</small></span><span class="cibar" aria-hidden="true"><i style="width:${Math.round(s.good/s.n*100)}%"></i></span><b class="${s.net >= 0 ? 'sw-ok' : 'sw-no'}">${ciNet(s.net)}</b></div>`).join('')}</div>`;
}
const ciW = () => Math.max(260, Math.min(640, ($('#view')?.clientWidth || 390) - 58));
// 1B: your bankroll as it is, and as it would be had you held every cashed bet
function ciLines(){
  const t = x => new Date(x.settled_at || x.commence_time || x.created_at).getTime(), by = new Map((X.ci || []).map(r=>[r.key, r]));
  const settled = S.bets.filter(x=>['won','lost','void'].includes(x.status)).sort((a, b)=>t(a) - t(b));
  let a = sb0(), h = a; const A = [a], H = [h];
  for (const b of settled){ const pl = Number(b.payout) - Number(b.stake), r = b.cashed ? by.get(String(b.id)) : null;
    a += pl; h += r && r.heldPay != null ? r.heldPay - r.stake : pl; A.push(a); H.push(h); }
  return { A, H, first: settled.length ? t(settled[0]) : null };
}
function ciLineChart(A, H, W){
  const n = A.length, Hh = 170, all = A.concat(H), lo = Math.min(...all), hi = Math.max(...all), pad = Math.max((hi - lo)*.08, 4);
  const x = j => 4 + j*(W - 8)/(n - 1), y = v => 10 + (hi + pad - v)/((hi + pad) - (lo - pad))*(Hh - 20);
  const pts = s => s.map((v, j)=>`${x(j).toFixed(1)},${y(v).toFixed(1)}`);
  const area = `M${pts(A).join(' L')} L${pts(H).reverse().join(' L')} Z`, up = A[n-1] >= H[n-1];
  const grid = [...new Set([lo, (lo + hi)/2, hi].map(v=>Math.round(v)))].map(v=>`<line x1="0" x2="${W}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="var(--line)"/><text x="2" y="${(y(v) - 4).toFixed(1)}" class="cil">$${v}</text>`).join('');
  return `<svg class="cich" width="${W}" height="${Hh}" viewBox="0 0 ${W} ${Hh}" role="img" aria-label="Your bankroll after each settled bet, and what it would be had you held every bet you cashed out">${grid}
    <path d="${area}" fill="${up ? 'var(--good)' : 'var(--danger)'}" fill-opacity=".15"/><polyline points="${pts(H).join(' ')}" fill="none" stroke="var(--muted)" stroke-width="2" stroke-dasharray="5 4" stroke-linejoin="round"/>
    <polyline points="${pts(A).join(' ')}" fill="none" stroke="var(--good)" stroke-width="2.5" stroke-linejoin="round"/><circle cx="${x(n-1)}" cy="${y(A[n-1])}" r="4" fill="var(--good)"/><circle cx="${x(n-1)}" cy="${y(H[n-1])}" r="4" fill="var(--muted)"/></svg>`;
}
function ciHero(rows){
  const g = rows.filter(r=>r.d != null), good = g.filter(r=>r.d >= 0).length, net = g.reduce((a, r)=>a + r.d, 0), wait = rows.length - g.length;
  const { A, H } = ciLines(), W = ciW(), act = A.at(-1), hold = H.at(-1);
  const tile = (v, k) => `<div class="tile"><b>${v}</b><small>${k}</small></div>`;
  return `<div class="card ci"><div class="gcap">YOUR BANKROLL, TWO WAYS</div>
    <div class="ci2"><span><b class="cond sw-ok">${money(act)}</b><small>with your cash outs</small></span><span><b class="cond ciheld">${money(hold)}</b><small>if you had held them all</small></span></div>
    ${A.length > 2 ? ciLineChart(A, H, W) + `<div class="gleg"><span><i class="ln"></i>Actual</span><span><i class="ln dash"></i>Held everything</span></div>` : ''}</div>
    <div class="card ci"><div class="gcap">THE GAP</div><b class="cond cigap ${net >= 0 ? 'sw-ok' : 'sw-no'}">${g.length ? `${ciNet(net)} ${net >= 0 ? 'FROM CASHING OUT' : 'LEFT BY CASHING OUT'}` : 'WAITING ON RESULTS'}</b>
      <div class="tiles three">${tile(rows.length, rows.length===1 ? 'cash out' : 'cash outs')}${tile(good, 'good calls')}${tile(g.length - good, 'should have held')}</div>
      ${wait ? `<p class="cis">${wait} still waiting on the result${wait===1?'':'s'} of ${wait===1?'its':'their'} picks.</p>` : ''}</div>`;
}
// 2C / 8: a cashed bet on its chart, with the moment you cashed
function ciChart(r){
  const sw = X.sw?.[r.key];
  if (sw?.series?.length > 2) return { pts: sw.series.map(([m, c])=>[m, c*100]), mark: r.ctx.min ?? null, xs:['Start', r.ctx.clk || '', 'Final'], lab:'Chance to win through the game · BetSim model' };
  if (r.fut && r.i.ext){ const s = futSeries({ ext:r.i.ext, label:r.i.sel_label }); if (s.length > 2) return { pts:s, mark: Math.floor(r.at/864e5), xs:[fhDay(s[0][0]), fhDay(Math.floor(r.at/864e5)), fhDay(s.at(-1)[0])], lab:'Chance each day · Kalshi price' }; }
  return null;
}
function ciDraw(c, W, H, fin){
  const xs = c.pts.map(p=>p[0]), x0 = Math.min(...xs), x1 = Math.max(...xs, c.mark ?? -Infinity), sx = v => 4 + (v - x0)/((x1 - x0) || 1)*(W - 8), sy = v => 16 + (100 - v)/100*(H - 22);
  const line = c.pts.map(([a, b])=>`${sx(a).toFixed(1)},${sy(b).toFixed(1)}`).join(' '), last = c.pts.at(-1);
  let mk = '';
  if (c.mark != null && c.mark >= x0){ const at = c.pts.reduce((p, q)=>Math.abs(q[0] - c.mark) < Math.abs(p[0] - c.mark) ? q : p), mx = sx(c.mark), right = mx > W*.55;
    mk = `<line x1="${mx.toFixed(1)}" x2="${mx.toFixed(1)}" y1="14" y2="${H}" stroke="var(--accent-ink)" stroke-width="1.5"/><circle cx="${mx.toFixed(1)}" cy="${sy(at[1]).toFixed(1)}" r="5" fill="var(--accent-ink)" stroke="var(--card)" stroke-width="2"/><text x="${(right ? mx - 6 : mx + 6).toFixed(1)}" y="10" text-anchor="${right ? 'end' : 'start'}" class="cil cik">YOU CASHED</text>`; }
  return `<svg class="cich" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(c.lab)}, with the moment you cashed out"><line x1="0" x2="${W}" y1="${sy(50).toFixed(1)}" y2="${sy(50).toFixed(1)}" stroke="var(--line)" stroke-dasharray="3 4"/>
    <polyline points="${line}" fill="none" stroke="var(--text)" stroke-width="2" stroke-linejoin="round"/>${mk}<circle cx="${sx(last[0]).toFixed(1)}" cy="${sy(last[1]).toFixed(1)}" r="4" fill="${fin}"/></svg>`;
}
function ciCalls(rows){ const g = rows.filter(r=>r.d != null), best = g.filter(r=>r.d >= 0).sort((a, b)=>b.d - a.d), worst = g.filter(r=>r.d < 0).sort((a, b)=>a.d - b.d); return { best, worst, all:[...best, ...worst] }; }
function ciThen(r){
  if (r.legs){ const hit = r.legs.filter(l=>l.result==='won').length; return r.held==='won' ? `All ${r.legs.length} hit` : r.held==='void' ? 'Refunded' : `${hit} of ${r.legs.length} hit`; }
  if (r.fut) return r.held==='won' ? 'It won' : r.held==='void' ? 'Refunded' : 'It lost';
  return r.i.home_score != null ? `${nick(r.i.away)} ${r.i.away_score}–${nick(r.i.home)} ${r.i.home_score}` : '';
}
function ciWhenText(r){ return r.ctx.clk ? r.ctx.clk : r.fut ? new Date(r.at).toLocaleDateString(undefined, { month:'short', day:'numeric' }) : r.at < r.start ? 'Before the game' : 'During the game'; }
function ciReplay(rows){
  const { best, worst, all } = ciCalls(rows); if (!all.length) return '';
  const i = Math.min(X.ciI || 0, all.length - 1), r = all[i], good = r.d >= 0, W = ciW(), c = ciChart(r);
  const pill = (k, t, on) => `<button class="chip ${on ? 'on' : ''}" data-cigo="${k}">${t}</button>`;
  const dots = all.length > 1 ? `<div class="cidots" aria-hidden="true">${all.slice(0, 9).map((_, j)=>`<i class="${j===i ? 'on' : ''}"></i>`).join('')}</div>` : '';
  return `<div class="cipills">${best.length ? pill('best', 'Best save', i < best.length) : ''}${worst.length ? pill('worst', 'Most left behind', i >= best.length) : ''}</div>
    <div class="card ci cirp"><div class="cirph"><b class="cond">${esc(ciTitle(r))}</b><small>${esc(ciSub(r))} · ${money(r.stake).replace('.00','')} at ${fmtOdds(r.odds)}</small></div>
      ${c ? `${ciDraw(c, W, 130, r.held==='won' ? 'var(--good)' : 'var(--danger)')}<div class="cixs"><span>${esc(c.xs[0])}</span><span>${esc(c.xs[1])}</span><span>${esc(c.xs[2])}</span></div><p class="cis">${esc(c.lab)}</p>` : ''}
      <div class="ci2b"><div><small>YOU CASHED</small><b class="cond">${money(r.paid)}</b><small>${esc(ciWhenText(r))}</small></div>
        <div><small>THEN</small><b class="cond ${r.held==='won' ? 'sw-ok' : r.held==='lost' ? 'sw-no' : ''}">${r.held==='won' ? 'WON' : r.held==='lost' ? 'LOST' : 'REFUNDED'}</b><small>${esc(ciThen(r))}${r.held==='won' ? ` · paid ${money(r.heldPay)}` : ''}</small></div></div>
      <div class="civ"><b class="cond ${good ? 'sw-ok' : 'sw-no'}">${good ? 'GOOD CALL' : 'SHOULD HAVE HELD'} · ${ciNet(r.d)}</b><i class="cistamp ${good ? 'up' : 'dn'}" aria-hidden="true">${good ? 'SAVED' : 'LEFT'}</i></div></div>
    ${dots}<div class="momr"><button class="btn ghost" data-cigo="share" data-ciid="${esc(r.key)}">Share this call</button>${all.length > 1 ? `<button class="btn" data-cigo="next">Next · ${i + 1} of ${all.length}</button>` : ''}</div>`;
}
function ciGo(k, id){
  const { best, all } = ciCalls(X.ci || []);
  if (k==='share'){ if (id) openShare(id); return; }
  X.ciI = k==='best' ? 0 : k==='worst' ? best.length : k==='next' ? ((X.ciI || 0) + 1) % Math.max(1, all.length) : X.ciI;
  if (k.startsWith('pick:')){ const j = all.findIndex(r=>r.key===k.slice(5)); if (j >= 0) X.ciI = j; window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' }); }
  render();
}
// 7: what cashing out cost against the fair price at that moment (the fee, and for live picks the exchange's buy/sell gap)
function ciCost(rows){
  const f = rows.filter(r=>r.fair != null && r.fair >= r.paid);
  if (!f.length) return rows.length ? `<div class="card ci"><div class="gcap">THE PRICE OF CERTAINTY</div><p class="cis">Starts with your next cash out: BetSim now records the fair price at the moment you cash out, so you can see what certainty costs you.</p></div>` : '';
  const tot = f.reduce((a, r)=>a + r.fair - r.paid, 0), fee = f.reduce((a, r)=>a + (r.fee ? r.paid/(1 - r.fee/100) - r.paid : 0), 0), gap = Math.max(0, tot - fee), paid = f.reduce((a, r)=>a + r.paid, 0);
  const since = new Date(Math.min(...f.map(r=>r.at))).toLocaleDateString(undefined, { month:'short', day:'numeric' });
  const kv = (k, v) => `<div class="kv"><span>${k}</span><b>${v}</b></div>`;
  return `<div class="card ci"><div class="gcap">THE PRICE OF CERTAINTY</div><b class="cond cigap">${money(tot)}</b>
    <p class="cis">What you gave up on ${f.length} cash out${f.length===1?'':'s'} since ${since}, compared with the fair price at that moment: about ${Math.round(tot/(paid + tot)*1000)/10}% of each.</p>
    ${kv('Cash-out fee', money(fee))}${gap >= .01 ? kv('Exchange buy/sell gap (live bets)', money(gap)) : ''}</div>`;
}
// 8: recent cash outs on their charts
function ciCharts(rows){
  const list = rows.filter(r=>r.d != null).map(r=>({ r, c: ciChart(r) })).filter(x=>x.c).slice(0, 6); if (!list.length) return '';
  const W = Math.floor((ciW() - 10)/2);
  return `<div class="gcap cicap">YOUR CASH OUTS ON THE CHART</div><div class="cigrid">${list.map(({ r, c })=>`<button class="cimini" data-cigo="pick:${esc(r.key)}"><b>${esc(ciTitle(r))}</b>${ciDraw(c, W - 20, 64, r.held==='won' ? 'var(--good)' : 'var(--danger)')}<small class="${r.d >= 0 ? 'sw-ok' : 'sw-no'}">${r.d >= 0 ? 'Saved' : 'Left'} ${money(Math.abs(r.d))}</small></button>`).join('')}</div>`;
}
// 9: rules from your own record, only where at least 5 similar cash outs lean clearly one way
function ciRules(rows){
  const out = [], add = (segs, phr) => { for (const s of segs){ if (s.n < 5) continue; const p = s.good/s.n;
    if (p >= .7) out.push({ n:s.n, good:true, t:`${phr(s.k)}, cashing out was the right call ${s.good} of ${s.n} times (${ciNet(s.net)} against holding).` });
    else if (p <= .3) out.push({ n:s.n, good:false, t:`${phr(s.k)}, holding would have paid more ${s.n - s.good} of ${s.n} times (${money(Math.abs(s.net))} left).` }); } };
  add(ciSeg(rows, ciWhen), k => k==='Futures' ? 'When you cash out futures' : `When you cash out ${k.toLowerCase()}`);
  add(ciSeg(rows, r=>ciAhead(r) ? 'win' : 'loss'), k => k==='win' ? 'When you cash out to lock in a win' : 'When you cash out to cut a loss');
  add(ciSeg(rows, ciType), k => `On ${k.toLowerCase()}`);
  add(ciSeg(rows, ciSport), k => `On ${k} bets`);
  const top = out.sort((a, b)=>b.n - a.n).slice(0, 3);
  return `<div class="card ci"><div class="gcap">YOUR RULES</div>${top.length ? top.map(x=>`<div class="cirule">${x.good ? MICON.won : MICON.lost}<span>${esc(x.t)}</span></div>`).join('') + '<p class="cis">From your own cash outs only. A rule shows once 5 or more similar cash outs lean clearly one way.</p>'
    : '<p class="cis">Rules show here once 5 or more similar cash outs lean clearly one way, such as parlays with one pick left or bets cashed late in the game.</p>'}</div>`;
}
// 11: you, your friends and everyone
function ciFriends(){
  const c = X.cc; if (!c) return '';
  const ppl = (c.people || []).filter(p=>p.n > 0), all = c.all_n >= 20 ? Math.round(c.all_good/c.all_n*100) : null; // everyone's rate once there's enough to mean something
  if (!ppl.length && all == null) return '';
  const row = (name, pc, sub, me) => `<div class="cirow ${me ? 'me' : ''}"><span class="t"><b>${esc(name)}</b><small>${sub}</small></span><span class="cibar" aria-hidden="true"><i style="width:${pc}%"></i></span><b>${pc}%</b></div>`;
  return `<div class="card ci"><div class="gcap">GOOD CALLS · YOU AND YOUR FRIENDS</div>${ppl.map(p=>row(p.me ? 'You' : p.name || 'Friend', Math.round(p.good/p.n*100), `${p.good} of ${p.n} · ${ciNet(Number(p.net))}`, p.me)).join('')}
    ${all != null ? row('Everyone on BetSim', all, `${c.all_n} cash outs`) : ''}${ppl.length < 2 ? '<p class="cis">Add friends from the Friends tab to compare.</p>' : ''}</div>`;
}
function renderCashTab(){
  if (!X.ci){ ciLoad(); return bones('chart'); }
  const rows = X.ci; ccLoad();
  if (!rows.length) return `<div class="empty"><b>No cash outs yet</b><p>Cash out a bet and this tab shows whether it was the right call: what you took against what holding would have paid.</p></div>${ciFriends()}`;
  wantFutHist(rows.filter(r=>r.fut && r.i.ext).map(r=>r.i.ext));
  return ciHero(rows) + ciReplay(rows)
    + ciTable('WHEN YOU CASH OUT', 'Good call = you took at least what holding paid. Amounts are what cashing out saved (+) or left behind (−).', ciSeg(rows, ciWhen, CI_WHEN))
    + ciTable('LOCKING IN A WIN OR CUTTING A LOSS', 'Locking in = cashed for more than your stake. Cutting = cashed for less.', ciSeg(rows, r=>ciAhead(r) ? 'Locking in a win' : 'Cutting a loss'))
    + ciTable('BY BET TYPE', '', ciSeg(rows, ciType)) + ciTable('BY SPORT', '', ciSeg(rows, ciSport))
    + ciCost(rows) + ciCharts(rows) + ciRules(rows) + ciFriends()
    + '<p class="startedw">Results use each pick’s official grade. Charts: the BetSim model’s chance (estimates) for games, Kalshi’s daily price for futures.</p>';
}
function insightData(){
  const done = S.bets.filter(x=>x.status==='won'||x.status==='lost');
  const agg = (list, keyFn) => { const m = new Map();
    for (const x of list){ const k = keyFn(x); if (!k) continue; const a = m.get(k) ?? m.set(k,{k,w:0,l:0,p:0,n:0}).get(k);
      a.n++; tally(a, x); a.p += Number(x.payout)-Number(x.stake); }
    return [...m.values()]; };
  const types = agg(done, betType).sort((a,b)=>b.p-a.p);
  const teamOf = x => x.legs ? null : isFut(x) ? (futPerson(futOf(x.match_id)?.m) ? null : x.sel_player || x.sel_label) : [x.home, x.away].includes(x.sel_label) ? x.sel_label : [x.home, x.away].includes(x.sel_player) ? x.sel_player : null;
  const teams = agg(done, teamOf).sort((a,b)=>b.p-a.p);
  const sides = agg(done.filter(x=>!x.legs), x=>Number(x.odds)<2 ? 'fav' : 'dog');
  const singles = agg(done.filter(x=>!x.legs), ()=>'s')[0], parlays = agg(done.filter(x=>x.legs), ()=>'p')[0];
  const avg = done.length ? done.reduce((a,x)=>a+Number(x.stake),0)/done.length : 0;
  const big = agg(done.filter(x=>Number(x.stake) >= avg*1.5 && avg>0), ()=>'b')[0];
  const bestOdds = Math.max(0, ...done.filter(isW).map(x=>Number(x.odds)));
  return { done, types, teams, fav: sides.find(s=>s.k==='fav'), dog: sides.find(s=>s.k==='dog'), singles, parlays, avg, big, bestOdds };
}
function renderInsights(){
  const D = insightData();
  if (!D.done.length) return '<div class="empty"><b>Nothing to analyze yet</b>Insights appear once your first bets are graded.<br><button class="btn ghost" data-tab="games">Today’s games ›</button></div>';
  const tile = (v, l) => `<div class="tile"><b>${v}</b><small>${l}</small></div>`;
  const bt = D.types[0], wt = D.types.at(-1), bteam = D.teams[0], wteam = D.teams.at(-1);
  const tiles = [D.fav && tile(pct(D.fav), `Favorites · ${rec(D.fav)}`), D.dog && tile(pct(D.dog), `Underdogs · ${rec(D.dog)}`),
    bt && bt.p>0 && tile(`<span class="sw-ok">${sp(bt.p)}</span>`, `Best: ${esc(bt.k.toLowerCase())}`), wt && wt.p<0 && wt!==bt && tile(`<span class="sw-no">${sp(wt.p)}</span>`, `Worst: ${esc(wt.k.toLowerCase())}`),
    bteam && bteam.p>0 && tile(esc(nick(bteam.k)), `Best team · ${rec(bteam)}`), wteam && wteam.p<0 && wteam!==bteam && tile(esc(nick(wteam.k)), `Worst team · ${rec(wteam)}`),
    tile(money(D.avg).replace('.00',''), 'Average stake'), D.bestOdds && tile(fmtOdds(D.bestOdds), 'Longest odds you won at')].filter(Boolean).join('');
  const teams = D.teams.length ? `<div class="card ins"><div class="lmh"><span>By team you bet on</span><span class="muted small">record · profit</span></div>${D.teams.map(t=>
    `<div class="trow">${badge(t.k)}<span class="cond">${esc(nick(t.k))}</span><small>${rec(t)}</small><b class="${t.p>0?'sw-ok':t.p<0?'sw-no':''}">${sp(t.p)}</b></div>`).join('')}</div>` : '';
  return insTable(D.done) + `<div class="tiles two">${tiles}</div>${teams}
    <p class="disclaimer">Built from your settled bets. A cash out is a tie. Refunded bets aren’t counted.</p>`;
}
function xTagInsights(){
  const done = S.bets.filter(x=>(x.status==='won'||x.status==='lost')), m = new Map();
  for (const x of done) for (const t of x.tags || []){ const a = m.get(t) ?? m.set(t,{k:t,w:0,l:0,n:0,p:0}).get(t); a.n++; tally(a, x); a.p += Number(x.payout)-Number(x.stake); }
  const notes = done.filter(x=>x.note).slice(0,3);
  if (!m.size && !notes.length) return '';
  const tags = [...m.values()].sort((a,b)=>b.p-a.p), mx = Math.max(1, ...tags.map(t=>Math.abs(t.p))), best = tags[0], worst = tags.at(-1);
  const say = best && best.p>0 && best.n>=3 ? `<div class="say"><b>Your “${esc(best.k)}” bets are carrying you</b><small>${best.w} wins from ${best.n}, up ${spa(best.p)}.${worst!==best && worst.p<0 ? ` “${esc(worst.k)}” bets are ${worst.w} from ${worst.n}, down ${spa(worst.p)}.` : ''}</small></div>` : '';
  return insTags(done)
    + (notes.length ? `<div class="card ins"><div class="lmh"><span>Recent notes</span></div>${notes.map(x=>`<div class="lrow"><span class="t"><b>“${esc(x.note)}”</b><small>${esc(x.legs ? x.legs.length+'-pick parlay' : betTitle(x).sel)} · ${x.cashed ? 'Cashed out' : x.status==='won'?'Won':'Lost'}</small></span>${pm(Number(x.payout)-Number(x.stake))}</div>`).join('')}</div>` : '');
}
const botInit = k => ({ coin:'CF', fav:'FV', dog:'UD', over:'OV', home:'HM', fade:'FP' })[k] || 'BT';
const bav = (k, s=32) => `<span class="bav" style="width:${s}px;height:${s}px;font-size:${Math.round(s*.4)}px" aria-hidden="true">${botInit(k)}</span>`;
function ySpark(vals, col, base, w=64, h=26){
  if (vals.length < 2) vals = [vals[0], vals[0]];
  const lo = Math.min(...vals, base), hi = Math.max(...vals, base), X = j => 2+j*(w-4)/(vals.length-1), Yy = v => hi===lo ? h/2 : 3+(hi-v)/(hi-lo)*(h-6), yb = Yy(base);
  const pl = (c, clip) => `<polyline points="${vals.map((v,j)=>`${X(j).toFixed(1)},${Yy(v).toFixed(1)}`).join(' ')}" fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round"${clip ? ` clip-path="url(#${clip})"` : ''}/>`;
  const id = col==='sign' ? 'yc' + (++yClipN) : '';
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true" style="flex:none"><line x1="0" x2="${w}" y1="${yb.toFixed(1)}" y2="${yb.toFixed(1)}" stroke="var(--line)" stroke-width="1"/>${id ? `<clipPath id="${id}a"><rect x="0" y="0" width="${w}" height="${yb.toFixed(1)}"/></clipPath><clipPath id="${id}b"><rect x="0" y="${yb.toFixed(1)}" width="${w}" height="${(h-yb).toFixed(1)}"/></clipPath>${pl('var(--accent-ink)', id+'a')}${pl('var(--danger)', id+'b')}` : pl(col)}</svg>`;
}
function gRoster(){
  const L = S.bots; if (!L?.length) return '';
  const rows = L.map(b=>{ let v = Number(b.start); const vals = [v, ...b.pts.map(p=>v += Number(p[1]))], pr = v - Number(b.start), on = b.key===S.botKey;
    return `<button class="brow ${on?'on':''}" data-bot="${esc(b.key)}" role="radio" aria-checked="${on}">${bav(b.key)}<span class="t"><b>${esc(botShort(b.name))}</b><small>${esc(b.rule)}</small></span>${ySpark(vals, 'sign', Number(b.start))}<span class="p ${pr>0?'sw-ok':pr<0?'sw-no':''}">${pct1(pr/(Number(b.start)||100)*100)}</span><i class="rad" aria-hidden="true"></i></button>`; }).join('');
  const off = `<button class="brow ${S.botKey==='off'?'on':''}" data-bot="off" role="radio" aria-checked="${S.botKey==='off'}"><span class="t"><b>No bot</b><small>Hide the bot line</small></span><i class="rad" aria-hidden="true"></i></button>`;
  const since = new Date(Math.min(...L.map(b=>new Date(b.since)))).toLocaleDateString(undefined,{month:'short',day:'numeric'});
  return `<div class="card gcard"><div class="pjr" style="padding:0;border:0;align-items:baseline"><span class="gcap">COMPARE WITH</span><small class="muted">return since ${since}</small></div>
    <div role="radiogroup" aria-label="Bot to compare with">${rows}${off}<p class="bn">Each bot is a real account that started with ${f$(Number(L[0].start))} and follows one fixed rule at $2 a game. Pick one to draw on your graph.</p></div></div>`;
}
function gCrowd(){
  const C = S.crowd; if (!C) return '';
  const g = (C.games || []).filter(x=>x.status==='won'||x.status==='lost'), open = (C.games || []).length - g.length;
  const cap = '<div class="gcap">IS THE CROWD RIGHT?</div>';
  if (!g.length) return `<div class="card gcard" style="padding-bottom:10px">${cap}<small class="muted">The Fade the Public Bot bets against the side most players took, once at least 5 players have bet a game’s spread and 60% agree. ${open ? `It has ${open} open bet${open===1?'':'s'}.` : 'No game has reached that yet.'}${C.skipped ? ` Games skipped so far: ${C.skipped}.` : ''}</small></div>`;
  let f = 100, c = 100, cw = 0; const F = [100], Cv = [100];
  for (const x of g){ const fw = x.status==='won'; f += fw ? 2*(Number(x.fade_odds)-1) : -2; c += fw ? -2 : 2*(Number(x.crowd_odds)-1); if (!fw) cw++; F.push(f); Cv.push(c); }
  const d = f - c, miss = g.filter(x=>x.status==='won').sort((a,b)=>Number(b.pct)-Number(a.pct)).slice(0, 3);
  const day = x => new Date(x.commence_time).toLocaleDateString(undefined,{month:'short',day:'numeric'});
  return `<div class="card gcard" style="padding-bottom:10px">${cap}
    <div class="ybig"><b class="cond ${d>=0?'sw-ok':'sw-no'}">${signedMoney(Math.abs(d)).replace('+','')}</b><span>${Math.abs(d) < 0.005 ? 'level so far' : d>0 ? 'fading beats following so far' : 'following beats fading so far'}</span></div>
    ${yLines([{ v:Cv, col:'var(--muted)' }, { v:F, col:'var(--up)', dash:true }], 100, 'Bankroll from following the crowd and from fading it, $2 a game')}
    <div class="gleg"><span><i class="ln" style="border-top-color:var(--muted)"></i>Following the crowd ${f$(c)}</span><span><i class="ln bot"></i>Fade the Public Bot ${f$(f)}</span></div>
    <div class="tiles"><div class="tile"><b>${cw} of ${g.length}</b><small>Crowd right</small></div><div class="tile"><b>${g.length-cw} of ${g.length}</b><small>Fade right</small></div><div class="tile"><b>${C.skipped || 0}</b><small>Games skipped</small></div></div>
    ${miss.length ? `<div><div class="gcap" style="margin-top:6px">BIGGEST CROWD MISSES</div>${miss.map(x=>`<div class="bvr"><div><span><b>${esc(fullSel({ market_key:'spreads', label:x.crowd_label, point:x.crowd_point }))}</b></span><span class="bb">${Math.round(Number(x.pct))}% of players</span></div><small>${esc(vs(x))} · ${day(x)}</small></div>`).join('')}</div>` : ''}
    <p class="bn" style="padding-bottom:0">Both lines replay $2 on every game where at least 5 players bet the spread and 60% took one side, at the real prices on the board an hour before kickoff. Percentages count BetSim players, not dollars.</p></div>`;
}
function xSizing(){
  const done = S.bets.filter(x=>x.status==='won'||x.status==='lost').sort((a,b)=>gTime(a)-gTime(b)); if (done.length < 10) return '';
  const avg = done.reduce((a,x)=>a+Number(x.stake),0)/done.length, F = Math.round(avg*100)/100, pl = x => Number(x.payout)-Number(x.stake);
  let y = 0, fl = 0; const Yv = [0], Fv = [0];
  for (const x of done){ y += pl(x); fl += x.cashed ? F*pl(x)/Number(x.stake) : x.status==='won' ? F*(Number(x.odds)-1) : -F; Yv.push(y); Fv.push(fl); }
  const d = y - fl, lo = avg*0.75, hi = avg*1.5;
  const B = [['Under '+f$(lo), x=>Number(x.stake) < lo], [`${f$(lo)} to ${f$(hi)}`, x=>Number(x.stake) >= lo && Number(x.stake) <= hi], ['Over '+f$(hi), x=>Number(x.stake) > hi]]
    .map(([k, fn])=>{ const b = done.filter(fn), q = wlt(b); return { k, n:b.length, w:q.w, wr: winPct(q), p: b.reduce((a,x)=>a+pl(x),0) }; });
  const rows = B.filter(b=>b.n).map(b=>`<div class="szr"><span><b>${b.k}</b><small>${b.n} bet${b.n===1?'':'s'}</small></span><span><span class="popbar"><i style="width:${b.wr}%;background:var(--up)"></i></span><small>${b.wr}% won</small></span><b class="${b.p>=0?'sw-ok':'sw-no'}">${sp(b.p)}</b></div>`).join('');
  const sm_ = B[0], bg = B[2];
  const say = sm_.n>=3 && bg.n>=3 ? (bg.wr > sm_.wr ? ['Your big bets are your best bets', `You won ${bg.wr}% of bets over ${f$(hi)} and ${sm_.wr}% of bets under ${f$(lo)}. Sizing up when you are confident has paid off so far, but ${bg.n} bets is a small sample.`]
      : bg.wr < sm_.wr ? ['Your big bets lose more often', `You won ${bg.wr}% of bets over ${f$(hi)} and ${sm_.wr}% of bets under ${f$(lo)}. Your confidence is not matching your results yet; a flatter stake would cost you less.`]
      : ['Stake size makes no difference yet', `You win about ${bg.wr}% whether you bet big or small.`]) : null;
  return `<div class="card ins"><div class="lmh"><span>Bet sizing</span><span class="muted small">last ${done.length} bets</span></div>
    <div class="ybig"><b class="cond ${d>=0?'sw-ok':'sw-no'}">${sp(d)}</b><span>from how you sized your bets</span></div>
    ${yLines([{ v:Fv, col:'var(--up)', dash:true }, { v:Yv, col:'sign', w:3 }], 0, 'Your profit compared with the same picks at a flat stake')}
    <div class="gleg"><span><i class="ln"></i>Your stakes ${sp(y)}</span><span><i class="ln bot"></i>Same picks, ${f$(F)} every time ${sp(fl)}</span></div>
    <div class="lmh" style="margin-top:8px"><span>Win rate by stake size</span></div>${rows}
    ${say ? `<div class="say"><b>${esc(say[0])}</b><small>${esc(say[1])}</small></div>` : ''}
    <p class="muted small" style="margin:8px 0 0">Flat staking replays your real picks and real odds with your average stake every time. Nothing is simulated.</p></div>`;
}
const yRecapLink = () => recapData() ? '<button class="showall" data-recap="open" style="padding:0 2px 10px">Last week’s recap ›</button>' : '';
const IMIN = 8; // groups with fewer settled bets are faded and never used in a headline
const plOf = x => Number(x.payout) - Number(x.stake);
const few = n => n < IMIN;
const r2 = v => Math.round(v*100)/100;
const cls = v => v > 0.004 ? 'sw-ok' : v < -0.004 ? 'sw-no' : '';
const wrOf = g => { const n = g.n - (g.t || 0); return n ? Math.round(g.w/n*100) : 0; }; // g.t: cash outs
const nb = n => `${n} bet${n===1?'':'s'}`;
const halfPts = a => { const w = Math.floor(a + 1e-9), h = a - w >= 0.25; return (w || !h ? String(w) : '') + (h ? '½' : '') + (a <= 1 ? ' point' : ' points'); };
const selOf = x => fullSel({ market_key:x.market_key, label:x.sel_label, point:x.sel_point, player:x.sel_player });
const insCap = (cap, big, small, c='') => `<div class="gcap">${cap}</div><div class="ybig"><b class="cond ${c}">${big}</b><span>${small}</span></div>`;
function insGroup(done, fn){
  const m = new Map();
  for (const x of done){ const ks = [].concat(fn(x) ?? []); for (const k of ks){ const a = m.get(k) ?? m.set(k,{k,n:0,w:0,l:0,p:0}).get(k); a.n++; tally(a, x); a.p += plOf(x); } }
  return [...m.values()];
}
const ODDSL = () => S.fmt==='american' ? ['Under −200','−200 to +100','Over +100'] : ['Under 1.50','1.50 to 2.00','Over 2.00'];
const DIMS = {
  market:['Market','Market', x=>betType(x)],
  side:['Fav / dog','Side', x=>x.legs || isFut(x) ? null : Number(x.odds) < 2 ? 'Favourites' : 'Underdogs'],
  home:['Home / away','Team', x=>x.legs || isFut(x) ? null : x.sel_label===x.home ? 'Home team' : x.sel_label===x.away ? 'Away team' : null],
  odds:['Odds range','Price', x=>{ const o = Number(x.odds), L = ODDSL(); return o < 1.5 ? L[0] : o <= 2 ? L[1] : L[2]; }] };
function insFiltered(all){
  const F = Y.insF, days = Number(F.range) || 0, from = Date.now() - days*864e5;
  return all.filter(x=>(!days || gTime(x) >= from) && (F.mkt==='all' || betType(x)===F.mkt) && (F.kind==='all' || (F.kind==='parlays') === !!x.legs) && (F.tag==='any' || (x.tags || []).includes(F.tag)));
}
function insChips(all, list){
  const F = Y.insF, types = [...new Set(all.filter(isDone).map(betType))].sort(), tags = [...new Set(all.flatMap(x=>x.tags || []))].sort();
  const sel = (k, opts, label) => `<label class="ichip ${F[k]!==INSF0[k]?'on':''}"><select data-if="${k}" aria-label="${label}">${opts.map(([v,t])=>`<option value="${esc(v)}"${F[k]===v?' selected':''}>${esc(t)}</option>`).join('')}</select></label>`;
  const on = Object.keys(INSF0).some(k=>F[k]!==INSF0[k]);
  return `<div class="ichips">${sel('range',[['all','All time'],['7','Last 7 days'],['30','Last 30 days'],['90','Last 90 days']],'Dates')}${sel('mkt',[['all','All markets'],...types.map(t=>[t,t])],'Market')}${sel('kind',[['all','Singles and parlays'],['singles','Singles'],['parlays','Parlays']],'Bet type')}${tags.length ? sel('tag',[['any','Any tag'],...tags.map(t=>[t,t])],'Tag') : ''}</div>`
    + (on ? `<div class="ifnote">${list.filter(isDone).length} of ${all.filter(isDone).length} settled bets · <button class="linkb" data-ifclear="1">Clear</button></div>` : '');
}
function renderInsightsTab(){
  const all = S.bets, link = yRecapLink();
  if (!all.some(isDone)) return link + renderInsights();
  const list = insFiltered(all), chips = insChips(all, list);
  if (!list.some(isDone)) return chips + '<div class="empty"><b>No settled bets match</b>Try a wider date range or clear the filters.<br><button class="btn ghost" data-ifclear="1">Clear filters</button></div>';
  S.bets = list;
  const unit = `<p class="muted small" style="margin:4px 2px 8px">Profit and loss are shown as a percent of your starting bankroll (${money(sb0()).replace('.00','')}).</p>`;
  try { return chips + unit + link + insHeadline() + renderInsights() + insLuck() + insExpected() + xCloseInsights() + insCloseStrip() + insCloseCalls() + insTiming() + xSizing() + insStakes() + insParlayReplay() + insCashOut() + insDrawdown() + xTagInsights(); }
  finally { S.bets = all; }
}
function insTable(done){
  const [, head, fn] = DIMS[Y.insDim], rows = insGroup(done, fn), s = Y.insSort, dir = Y.insDir;
  const val = { k:r=>r.k, n:r=>r.n, wr:wrOf, p:r=>r.p };
  rows.sort((a,b)=>{ const A = val[s](a), B = val[s](b); return (A<B ? -1 : A>B ? 1 : 0)*dir || b.n-a.n; });
  const ok = rows.filter(r=>!few(r.n)), best = ok.length ? ok.reduce((a,r)=>r.p>a.p?r:a) : null, worst = ok.length ? ok.reduce((a,r)=>r.p<a.p?r:a) : null;
  const th = (k, t) => `<button class="ith ${s===k?'on':''}" data-isort="${k}" aria-label="Sort by ${t.toLowerCase()}">${t}${s===k ? (dir<0 ? ' ▾' : ' ▴') : ''}</button>`;
  const total = done.reduce((a,x)=>a+plOf(x),0);
  const bw = (t, r) => `<div><div class="gcap">${t}</div><b>${esc(r.k)}</b><small>${pm2(r.p)} from ${nb(r.n)} · ${wrOf(r)}% won</small></div>`;
  return `<div class="card ins">${insCap('WHERE YOUR PROFIT COMES FROM', pm2(total), `across ${done.length} settled bet${done.length===1?"":"s"}`, cls(total))}
    <div class="idims">${Object.entries(DIMS).map(([k,[t]])=>`<button class="ichip2 ${Y.insDim===k?'on':''}" data-idim="${k}" aria-pressed="${Y.insDim===k}">${t}</button>`).join('')}</div>
    <div class="itr ith-row">${th('k', head)}${th('n','Bets')}${th('wr','Win %')}${th('p','Profit')}</div>
    ${rows.map(r=>`<div class="itr ${few(r.n)?'few':''}"><span>${esc(r.k)}${few(r.n) ? `<small>Only ${nb(r.n)}</small>` : ''}</span><span>${r.n}</span><span>${wrOf(r)}%</span><b class="${cls(r.p)}">${pm2(r.p)}</b></div>`).join('') || '<p class="ifoot">None of these bets fit this split.</p>'}
    ${best && worst && best!==worst && best.p>0 && worst.p<0 ? `<div class="ibw">${bw('BEST', best)}${bw('WORST', worst)}</div>` : ''}
    <p class="ifoot">Tap a column to sort. Rows with fewer than ${IMIN} settled bets are faded: one result can flip them, so they are never used in a headline.</p></div>`;
}
function insFair(done){
  return done.filter(x=>!x.legs && !x.cashed && X.fair?.[x.id] > 1 && Number(x.odds) > 1).map(x=>{ const a = 1/Number(x.odds), b = 1/Number(X.fair[x.id]); return { x, p: a/(a+b) }; }).sort((a,b)=>gTime(a.x)-gTime(b.x));
}
function insLuck(){
  const done = S.bets.filter(isDone), F = insFair(done); if (F.length < 5) return '';
  const E = F.reduce((a,q)=>a+q.p,0), W = F.filter(q=>q.x.status==='won').length, sd = Math.sqrt(F.reduce((a,q)=>a+q.p*(1-q.p),0)) || 1, d = W - E;
  const lo = Math.max(0, Math.round(E-2*sd)), hi = Math.min(F.length, Math.round(E+2*sd)), pos = v => Math.max(2, Math.min(98, 50 + (v-E)/(3*sd)*50)), r1 = v => (Math.round(v*10)/10).toFixed(1);
  const [big, small] = d >= 0.05 ? [`+${r1(d)} wins`, 'ahead of what the prices implied'] : d <= -0.05 ? [`−${r1(-d)} wins`, 'behind what the prices implied'] : ['Even', 'with what the prices implied'];
  const [t, s] = W > hi ? ['More wins than luck usually gives', `With ${F.length} bets, ordinary luck lands between ${lo} and ${hi} wins. ${W} is above that, a sign your picks may be beating the prices. Keep watching as more bets settle.`]
    : W < lo ? ['Fewer wins than luck usually gives', `With ${F.length} bets, ordinary luck lands between ${lo} and ${hi} wins. ${W} is below that: the prices you take may be the problem, or it is a cold run.`]
    : ['Inside the normal range', `With ${F.length} bets, anything from ${lo} to ${hi} wins is ordinary luck. Your record does not yet show skill or the lack of it.`];
  return `<div class="card ins">${insCap('LUCK CHECK', big, small, cls(d))}
    <div class="l3"><div><b class="muted">${r1(E)}</b><small>wins expected</small></div><div><b>${W}</b><small>wins you got</small></div><div><b class="muted">${F.length}</b><small>bets counted</small></div></div>
    <div class="lkm" role="img" aria-label="${W} wins against ${r1(E)} expected; ordinary luck is ${lo} to ${hi}"><i class="band" style="left:${pos(E-2*sd).toFixed(1)}%;width:${(pos(E+2*sd)-pos(E-2*sd)).toFixed(1)}%"></i><i class="mid"></i><i class="dot" style="left:${pos(W).toFixed(1)}%;background:${d < -0.05 ? 'var(--danger)' : 'var(--accent-ink)'}"></i></div>
    <div class="lscale"><span>Running cold</span><span>As expected</span><span>Running hot</span></div>
    <div class="say"><b>${t}</b><small>${s}</small></div>
    <p class="ifoot">Each price implies a chance of winning. The book’s margin is removed using the other side’s real price at the moment you bet. Counts ${F.length} of ${done.length} settled bets: single winner, spread and total bets with both sides recorded.</p></div>`;
}
function insExpected(){
  const F = insFair(S.bets.filter(isDone)); if (F.length < 5) return '';
  let a = 0, e = 0; const A = [0], E = [0];
  for (const q of F){ a += plOf(q.x); e += Number(q.x.stake)*(q.p*Number(q.x.odds)-1); A.push(a); E.push(e); }
  const gap = a - e;
  return `<div class="card ins">${insCap('ACTUAL AGAINST EXPECTED', pm2(gap), gap >= 0 ? 'above what these prices return on average' : 'below what these prices return on average', cls(gap))}
    ${yLines([{ v:E, col:'var(--muted)', dash:true }, { v:A, col:'sign', w:3 }], 0, 'Your profit and the expected profit at the prices you took, after each bet')}
    <div class="gleg"><span><i class="ln"></i>Your profit</span><span><i class="ln" style="border-top:3px dashed var(--muted)"></i>Expected at these prices</span></div>
    <div class="tiles"><div class="tile"><b class="${cls(e)}">${pm2(e)}</b><small>Expected</small></div><div class="tile"><b class="${cls(a)}">${pm2(a)}</b><small>Actual</small></div><div class="tile"><b class="${cls(gap)}">${pm2(gap)}</b><small>Gap</small></div></div>
    <p class="ifoot">Expected is what the same stakes return on average at the prices you took. It drifts down because of the book’s margin. Same ${F.length} bets as the luck check.</p></div>`;
}
function cdPts(x){
  const c = X.close?.[x.id]; if (!c || x.legs || !['spreads','totals'].includes(x.market_key)) return null;
  const sp = Number(x.sel_point), cp = Number(c.point); if (c.point==null || !Number.isFinite(cp) || !Number.isFinite(sp)) return null;
  return x.market_key==='spreads' ? sp - cp : x.sel_label==='Over' ? cp - sp : sp - cp;
}
function insCloseStrip(){
  const L = S.bets.filter(x=>!x.legs).map(x=>({ x, d:cdPts(x) })).filter(q=>q.d!=null).sort((a,b)=>new Date(a.x.created_at)-new Date(b.x.created_at)).slice(-30);
  if (L.length < 3) return '';
  const avg = L.reduce((a,q)=>a+q.d,0)/L.length, mx = Math.max(1, ...L.map(q=>Math.abs(q.d))), step = mx <= 3 ? 1 : mx <= 6 ? 2 : 5;
  const W = 340, H = 150, Yy = v => 14+(mx-v)/(2*mx)*(H-28), Xx = j => 34 + j*(W-44)/Math.max(1, L.length-1), col = d => d>0 ? 'var(--accent-ink)' : d<0 ? 'var(--danger)' : 'var(--muted)';
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Points gained or lost against the closing line for each of your last ${L.length} spread and total bets" style="display:block;width:100%;height:auto">`;
  for (let v = -Math.floor(mx/step)*step; v <= mx + 1e-9; v += step) svg += `<line x1="26" x2="${W}" y1="${Yy(v).toFixed(1)}" y2="${Yy(v).toFixed(1)}" stroke="${v===0 ? 'var(--muted)' : 'var(--line)'}" stroke-width="1"/><text x="20" y="${(Yy(v)+4).toFixed(1)}" text-anchor="end" font-size="11" fill="var(--muted)">${v>0 ? '+'+v : v<0 ? '−'+(-v) : 0}</text>`;
  L.forEach((q,j)=>{ svg += `<line x1="${Xx(j).toFixed(1)}" x2="${Xx(j).toFixed(1)}" y1="${Yy(0).toFixed(1)}" y2="${Yy(q.d).toFixed(1)}" stroke="${col(q.d)}" stroke-width="2"/><circle cx="${Xx(j).toFixed(1)}" cy="${Yy(q.d).toFixed(1)}" r="4.5" fill="${col(q.d)}" stroke="var(--card)" stroke-width="2"><title>${esc(selOf(q.x))}: ${q.d>0?'+':q.d<0?'−':''}${Math.abs(q.d)}</title></circle>`; });
  svg += '</svg>';
  const best = L.reduce((a,q)=>q.d>a.d?q:a), worst = L.reduce((a,q)=>q.d<a.d?q:a), row = (t, q) => `<div class="crow"><span class="t"><b>${t}: ${esc(selOf(q.x))}</b></span><small>closed ${esc(clv(q.x)?.close ?? '')}</small></div>`;
  return `<div class="card ins">${insCap('POINTS AGAINST THE CLOSE', `${avg>=0?'+':'−'}${Math.abs(avg).toFixed(1)} pts`, 'average per spread or total bet', cls(avg))}
    <div class="gcap" style="margin:4px 0 6px">EACH BET, OLDEST TO NEWEST</div>${svg}
    <div class="ileg"><span><i class="pos"></i>Better number</span><span><i class="neg"></i>Worse number</span><span><i style="background:var(--muted)"></i>Same</span></div>
    ${best.d > 0 ? row('Best', best) : ''}${worst.d < 0 ? row('Worst', worst) : ''}
    <p class="ifoot">Points between your line and the last line before kickoff. Moneyline bets are compared by price in the card above.</p></div>`;
}
function marginOf(x){
  if (x.legs || x.sel_player || x.home_score==null || x.away_score==null || !['spreads','totals'].includes(x.market_key)) return null;
  const hs = Number(x.home_score), as = Number(x.away_score), pt = Number(x.sel_point);
  if (x.market_key==='spreads') return x.sel_label===x.home ? hs-as+pt : x.sel_label===x.away ? as-hs+pt : null;
  return x.sel_label==='Over' ? hs+as-pt : x.sel_label==='Under' ? pt-(hs+as) : null;
}
function insCloseCalls(){
  const L = S.bets.filter(x=>isDone(x) && !x.cashed).map(x=>({ x, m:marginOf(x) })).filter(q=>q.m!=null); if (L.length < 5) return '';
  const C = L.filter(q=>Math.abs(q.m) <= 3), w = C.filter(q=>q.x.status==='won').length, net = C.reduce((a,q)=>a+plOf(q.x),0);
  const top = [...C].sort((a,b)=>Math.abs(a.m)-Math.abs(b.m) || gTime(b.x)-gTime(a.x)).slice(0,4);
  const score = x => `${esc(nick(x.away))} ${x.away_score}, ${esc(nick(x.home))} ${x.home_score}`;
  return `<div class="card ins">${insCap('DECIDED BY A SCORE OR LESS', `${C.length} of ${L.length}`, 'bets came down to 3 points or fewer')}
    <div class="tiles"><div class="tile"><b class="sw-ok">${w}</b><small>Close wins</small></div><div class="tile"><b class="sw-no">${C.length-w}</b><small>Close losses</small></div><div class="tile"><b class="${cls(net)}">${pm2(net)}</b><small>Net</small></div></div>
    ${top.length ? `<div class="gcap">CLOSEST</div>${top.map(q=>`<div class="crow"><span class="t"><b>${esc(selOf(q.x))}</b><small>${score(q.x)}</small></span><span class="r"><b class="${q.x.status==='won'?'sw-ok':'sw-no'}">${q.x.status==='won'?'Won':'Lost'}</b><small>by ${halfPts(Math.abs(q.m))}</small></span></div>`).join('')}` : ''}
    <p class="ifoot">Spread and total bets only. Margin is how far the final score landed from your line.</p></div>`;
}
const LEADS = [['3+ days', h=>h>=72, 'Betting 3+ days early'], ['1 to 3 days', h=>h>=24 && h<72, 'Betting 1 to 3 days early'], ['Within a day', h=>h>=1 && h<24, 'Betting on the day'], ['Last hour', h=>h>=0 && h<1, 'Betting in the last hour'], ['After kickoff', h=>h<0, 'Betting live']];
const leadHrs = x => (new Date(x.commence_time) - new Date(x.created_at))/36e5;
const leadOf = x => x.legs || isFut(x) || !x.created_at || !x.commence_time ? null : LEADS.find(l=>l[1](leadHrs(x)));
function insTiming(){
  const done = S.bets.filter(x=>isDone(x) && leadOf(x)); if (done.length < 5) return '';
  const G = LEADS.map(([k,, ph])=>{ const g = insGroup(done.filter(x=>leadOf(x)[0]===k), ()=>k)[0]; return g && { ...g, ph }; }).filter(Boolean);
  const mx = Math.max(0.01, ...G.map(g=>Math.abs(g.p))), ok = G.filter(g=>!few(g.n)), best = ok.length ? ok.reduce((a,g)=>g.p>a.p?g:a) : null;
  const tr = S.bets.filter(x=>leadOf(x)).map(x=>({ h:leadHrs(x), c:clv(x) })).filter(q=>q.c), early = tr.filter(q=>q.h>=24), late = tr.filter(q=>q.h<24), rate = a => Math.round(a.filter(q=>q.c.r>0).length/a.length*100);
  return `<div class="card ins">${best && best.p>0 ? insCap('WHEN YOU PLACE BETS', esc(best.ph), 'is where your profit comes from') : insCap('WHEN YOU PLACE BETS', nb(done.length), 'by time before kickoff')}
    ${G.map(g=>`<div class="ibar ${few(g.n)?'few':''}"><span class="l">${g.k}<small>${nb(g.n)} · ${wrOf(g)}%</small></span><span class="trk"><i class="${g.p>=0?'pos':'neg'}" style="width:${(Math.abs(g.p)/mx*48).toFixed(1)}%"></i></span><b class="${cls(g.p)}">${pm2(g.p)}</b></div>`).join('')}
    ${early.length >= 5 && late.length >= 5 ? `<div class="say"><b>Bets placed a day or more early beat the close ${rate(early)}% of the time</b><small>Bets placed later beat it ${rate(late)}%.</small></div>` : ''}
    <p class="ifoot">Time from when you placed each bet to kickoff. Parlays and futures are left out; faded rows have fewer than ${IMIN} bets.</p></div>`;
}
function insStakes(){
  const placed = S.bets.filter(x=>x.created_at).sort((a,b)=>new Date(a.created_at)-new Date(b.created_at)); if (placed.length < 10) return '';
  const settled = S.bets.filter(x=>isDone(x) && x.settled_at).sort((a,b)=>new Date(a.settled_at)-new Date(b.settled_at));
  const runBefore = t => { let k = 0; for (let i = settled.length-1; i >= 0; i--){ if (new Date(settled[i].settled_at) >= t) continue; if (settled[i].cashed) continue; if (settled[i].status==='lost') k++; else break; } return k; };
  const L = placed.slice(-40).map(x=>({ x, s:Number(x.stake), run:runBefore(new Date(x.created_at)) }));
  const ss = L.map(q=>q.s).sort((a,b)=>a-b), usual = ss[Math.floor(ss.length/2)], after = L.filter(q=>q.run>0), avgAfter = after.length ? after.reduce((a,q)=>a+q.s,0)/after.length : null, peak = L.reduce((a,q)=>q.s>a.s?q:a);
  let bi = -1, bj = -1, bmax = 0;
  for (let i = 0; i < L.length;){ if (!L[i].run){ i++; continue; } let j = i, m = 0; while (j < L.length && L[j].run){ m = Math.max(m, L[j].run); j++; } if (m > bmax){ bmax = m; bi = i; bj = j-1; } i = j; }
  const W = 340, H = 150, n = L.length, gap = n > 30 ? 2 : 3, bw = (W-(n-1)*gap)/n, base = H-18, top = 22;
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Stake of each of your last ${n} bets in the order placed; ${after.length} placed right after a loss" style="display:block;width:100%;height:auto">`;
  if (bmax >= 3){ const x0 = bi*(bw+gap)-2, x1 = bj*(bw+gap)+bw+2, cx = Math.min(W-50, Math.max(50, (x0+x1)/2)); svg += `<rect x="${x0.toFixed(1)}" y="${top-4}" width="${(x1-x0).toFixed(1)}" height="${base-top+4}" rx="6" fill="none" stroke="var(--warn)" stroke-dasharray="4 4"/><text x="${cx.toFixed(1)}" y="12" text-anchor="middle" font-size="11" font-weight="700" fill="var(--warn)">${bmax} losses in a row</text>`; }
  L.forEach((q,j)=>{ const h = Math.max(2, q.s/peak.s*(base-top-4)); svg += `<rect x="${(j*(bw+gap)).toFixed(1)}" y="${(base-h).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="${Math.min(3, bw/2).toFixed(1)}" fill="${q.run ? 'var(--danger)' : 'var(--muted)'}"${q.run ? '' : ' opacity=".55"'}><title>${f$(q.s)} · ${esc(q.x.legs ? q.x.legs.length+'-pick parlay' : selOf(q.x))}${q.run ? ` · after ${q.run} loss${q.run>1?'es':''}` : ''}</title></rect>`; });
  svg += `<line x1="0" x2="${W}" y1="${base}" y2="${base}" stroke="var(--muted)"/><text x="0" y="${H-4}" font-size="11" fill="var(--muted)">Oldest</text><text x="${W}" y="${H-4}" text-anchor="end" font-size="11" fill="var(--muted)">Latest</text></svg>`;
  const hd = peak.run >= 2 ? [f$(peak.s), `your biggest stake came after ${peak.run} straight losses`, 'sw-warn']
    : avgAfter && avgAfter > usual*1.25 ? [`+${Math.round((avgAfter/usual-1)*100)}%`, 'bigger stakes after a loss', 'sw-warn'] : [f$(usual), 'your usual stake, and it holds after losses', ''];
  const inBox = bmax >= 3 ? L.slice(bi, bj+1).map(q=>q.s) : [];
  return `<div class="card ins">${insCap('YOUR STAKES, BET BY BET', hd[0], hd[1], hd[2])}${svg}
    <div class="ileg"><span><i class="neg"></i>Placed right after a loss</span><span><i style="background:var(--muted);opacity:.55"></i>Other bets</span></div>
    <div class="tiles" style="margin-top:10px"><div class="tile"><b>${f$(usual)}</b><small>Usual stake</small></div><div class="tile"><b>${avgAfter ? f$(r2(avgAfter)) : '—'}</b><small>After a loss</small></div><div class="tile"><b>${f$(peak.s)}</b><small>Peak</small></div></div>
    <p class="ifoot">${bmax >= 3 ? `The dashed box is your longest losing run. Stakes inside it went from ${f$(inBox[0])} to as much as ${f$(Math.max(...inBox))}. ` : ''}Your last ${n} bets in the order you placed them. A loss counts once it has settled.</p></div>`;
}
function insParlayReplay(){
  const P = S.bets.filter(x=>x.legs?.length && isDone(x) && !x.cashed && x.legs.every(l=>['won','lost','void'].includes(l.status))); if (!P.length) return '';
  const R = P.map(x=>{ const n = x.legs.length, each = Number(x.stake)/n, ret = x.legs.reduce((a,l)=>a + (l.status==='won' ? each*Number(l.odds) : l.status==='void' ? each : 0), 0);
    return { x, n, each, single: ret - Number(x.stake), par: plOf(x), won: x.legs.filter(l=>l.status==='won').length }; }).sort((a,b)=>gTime(b.x)-gTime(a.x));
  const S1 = R.reduce((a,r)=>a+r.single,0), P1 = R.reduce((a,r)=>a+r.par,0);
  const res = s => s==='won' ? '<b class="sw-ok">Won</b>' : s==='lost' ? '<b class="sw-no">Lost</b>' : '<b>Push</b>';
  const card = r => `<div class="prep"><div class="hd"><span>${r.n}-leg parlay · ${f$(r.x.stake)}</span><span class="${r.x.status==='won'?'sw-ok':'sw-no'}">${r.x.status==='won' ? 'Won '+sp(r.par) : 'Lost '+sp(-Number(r.x.stake))}</span></div>
    ${r.n <= 4 ? r.x.legs.map(l=>`<div class="pl"><span>${esc(fullSel({ market_key:l.market_key, label:l.sel_label, point:l.sel_point, player:l.sel_player }))} <small class="muted">${fmtOdds(l.odds)}</small></span>${res(l.status)}</div>`).join('') : ''}
    <div class="ft"><span>As ${r.n} ${f$(r2(r.each))} singles${r.n > 4 ? ` · ${r.won} of ${r.n} won` : ''}</span><b class="${cls(r.single)}">${pm2(r.single)}</b></div></div>`;
  return `<div class="card ins">${insCap('IF EVERY LEG HAD BEEN A SINGLE', pm2(S1), `instead of ${pm2(P1)} from ${R.length} parlay${R.length===1?'':'s'}`, cls(S1))}
    ${R.slice(0,4).map(card).join('')}
    <p class="ifoot">Singles use each leg’s real price at the time you built the parlay, with the stake split evenly across the legs.${R.length > 4 ? ` Showing the latest 4 of ${R.length}; the total counts all of them.` : ''}</p></div>`;
}
function insDrawdown(){
  const L = S.bets.filter(x=>['won','lost','void'].includes(x.status)).sort((a,b)=>gTime(a)-gTime(b)); if (L.length < 10) return '';
  let c = 0, pk = 0; const V = [0], D = [0];
  for (const x of L){ c += plOf(x); pk = Math.max(pk, c); V.push(c); D.push(r2(c - pk)); }
  let tr = 0; D.forEach((d,i)=>{ if (d < D[tr]) tr = i; });
  let pi = tr; while (pi > 0 && D[pi] < 0) pi--;
  let ri = tr; while (ri < D.length && D[ri] < 0) ri++;
  const spans = []; for (let i = 1, s = null; i < D.length; i++){ if (D[i] < 0 && s==null) s = i; else if (D[i] >= 0 && s!=null){ spans.push(i - s + 1); s = null; } }
  const atHigh = Math.round(D.slice(1).filter(d=>d >= 0).length/(D.length-1)*100), now = D.at(-1);
  const hd = D[tr] < 0 ? [pm2(D[tr]), `over ${nb(tr-pi)}, ${ri < D.length ? `recovered in ${ri-tr}` : 'not yet recovered'}`] : ['None', 'you have never been below your best'];
  const W = 340, H = 90, lo = Math.min(-0.01, ...D), Xx = j => 6+j*(W-12)/(D.length-1), Yy = v => 8+(0-v)/(-lo)*(H-16);
  const pts = D.map((v,j)=>`${Xx(j).toFixed(1)},${Yy(v).toFixed(1)}`).join(' ');
  const area = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="How far below your previous high you were after each bet; deepest ${pm2(D[tr])}" style="display:block;width:100%;height:auto"><path d="M${Xx(0).toFixed(1)},${Yy(0).toFixed(1)} L${pts.replace(/ /g,' L')} L${Xx(D.length-1).toFixed(1)},${Yy(0).toFixed(1)} Z" fill="var(--danger)" fill-opacity=".16"/><line x1="0" x2="${W}" y1="${Yy(0).toFixed(1)}" y2="${Yy(0).toFixed(1)}" stroke="var(--muted)" stroke-dasharray="3 5"/><polyline points="${pts}" fill="none" stroke="var(--danger)" stroke-width="2" stroke-linejoin="round"/></svg>`;
  return `<div class="card ins">${insCap('BIGGEST DROP FROM A HIGH', hd[0], hd[1], D[tr] < 0 ? 'sw-no' : '')}
    <div class="gcap" style="margin:4px 0">RUNNING PROFIT</div>${yLines([{ v:V, col:'sign', w:2.5 }], 0, 'Running profit after each settled bet', 110)}
    <div class="gcap" style="margin:8px 0 4px">DISTANCE BELOW YOUR HIGH</div>${area}
    <div class="tiles" style="margin-top:10px"><div class="tile"><b>${atHigh}%</b><small>Time at a high</small></div><div class="tile"><b>${spans.length ? nb(Math.round(spans.reduce((a,s)=>a+s,0)/spans.length)) : '—'}</b><small>Avg recovery</small></div><div class="tile"><b class="${now < 0 ? 'sw-no' : 'sw-ok'}">${now < 0 ? pm2(now) : 'At a high'}</b><small>Now</small></div></div>
    <p class="ifoot">The red chart sits at zero whenever your profit is at a new high, and dips by how far below your best you were after each bet.</p></div>`;
}
function insTags(done){
  const T = new Map();
  for (const x of [...done].sort((a,b)=>gTime(a)-gTime(b))) for (const t of x.tags || []){ const a = T.get(t) ?? T.set(t,{k:t,n:0,w:0,p:0,v:[0]}).get(t); a.n++; if (x.cashed) a.t = (a.t || 0) + 1; else if (x.status==='won') a.w++; a.p += plOf(x); a.v.push(a.p); }
  const L = [...T.values()].sort((a,b)=>b.n-a.n); if (!L.length) return '';
  if (!Y.insTags || !Y.insTags.every(k=>T.has(k))) Y.insTags = L.slice(0,2).map(t=>t.k);
  const ok = L.filter(t=>!few(t.n)), lead = ok.length ? ok.reduce((a,t)=>Math.abs(t.p)>Math.abs(a.p)?t:a) : null;
  const recent = t => { const v = t.v, k = Math.max(0, v.length-6); return v.at(-1) - v[k]; };
  const sub = lead ? `${pm2(lead.p)} from ${nb(lead.n)}` + (Math.sign(recent(lead)) && Math.sign(recent(lead)) !== Math.sign(lead.p) ? `, ${recent(lead) > 0 ? 'rising' : 'sliding'} over its last 5` : '') : '';
  const pick = Y.insTags.map(k=>T.get(k)), cols = ['var(--accent-ink)', 'var(--up)'];
  return `<div class="card ins">${lead ? insCap('TAGS OVER TIME', esc(lead.k), sub, cls(lead.p)) : `<div class="gcap">TAGS OVER TIME</div>`}
    ${L.map(t=>`<div class="tspk ${few(t.n)?'few':''}"><span class="t"><b>${esc(t.k)}</b><small>${nb(t.n)} · ${wrOf(t)}% won${few(t.n) ? ' · few bets' : ''}</small></span>${ySpark(t.v, 'sign', 0, 110, 30)}<b class="${cls(t.p)}">${pm2(t.p)}</b></div>`).join('')}
    ${L.length > 1 ? `<div class="lmh" style="margin-top:10px"><span>Compare two tags</span></div><div class="idims">${L.map(t=>`<button class="ichip2 ${Y.insTags.includes(t.k)?'on':''}" data-itag="${esc(t.k)}" aria-pressed="${Y.insTags.includes(t.k)}">${esc(t.k)}</button>`).join('')}</div>
      ${pick.length === 2 ? yLines(pick.map((t,i)=>({ v:t.v, col:cols[i], dash:i===1 })), 0, `Running profit of ${pick[0].k} and ${pick[1].k} bets`) + `<div class="gleg">${pick.map((t,i)=>`<span><i class="ln${i ? ' bot' : ''}"></i>${esc(t.k)} ${pm2(t.p)}</span>`).join('')}</div>` : ''}` : ''}
    <p class="ifoot">Each line is running profit for bets with that tag, in the order they settled.</p></div>`;
}
function insHeadline(){
  const done = S.bets.filter(isDone); if (done.length < IMIN) return '';
  const total = done.reduce((a,x)=>a+plOf(x),0), C = [];
  const add = (rows, ph) => rows.forEach(r=>{ if (!few(r.n) && Math.abs(r.p) >= 0.005) C.push({ ...r, t:ph(r.k) }); });
  const MK = { Spread:'Spread bets', Total:'Total bets', Moneyline:'Moneyline bets', Parlays:'Parlays', Futures:'Futures', 'Player props':'Player props', 'TD scorers':'Touchdown scorer bets', Other:'Other bets' }, OL = ODDSL();
  add(insGroup(done, DIMS.market[2]), k=>MK[k] || k+' bets');
  add(insGroup(done, DIMS.side[2]), k=>k);
  add(insGroup(done, DIMS.home[2]), k=>k==='Home team' ? 'Bets on home teams' : 'Bets on away teams');
  add(insGroup(done, DIMS.odds[2]), k=>k===OL[0] ? 'Heavy favourites' : k===OL[1] ? `Bets between ${OL[1].replace(' to ',' and ')}` : 'Plus-money bets');
  add(insGroup(done, x=>x.tags || []), k=>`“${k}” bets`);
  add(insGroup(done, x=>leadOf(x)?.[2]), k=>k.replace('Betting','Bets placed').replace('placed on the day','placed on game day').replace('placed live','placed after kickoff'));
  if (!C.length) return '';
  C.sort((a,b)=>Math.abs(b.p)-Math.abs(a.p));
  const h = C[0], o = C.find(c=>Math.sign(c.p) !== Math.sign(h.p));
  const title = h.p > 0 ? `${h.t} are carrying your profit` : `${h.t} are costing you`;
  const sub = (h.p > 0 ? (total > 0 ? `<b>${pm2(h.p)}</b> of your ${pm2(total)} came from ${nb(h.n)}, ${wrOf(h)}% won.` : `<b>${pm2(h.p)}</b> from ${nb(h.n)}, while you are ${pm2(total)} overall.`) : `${nb(h.n)}, ${wrOf(h)}% won, down <b>${sp(h.p)}</b>.`)
    + (o ? ` ${esc(o.t)} ${o.p < 0 ? 'gave back' : 'made'} ${spa(o.p)} of your bankroll.` : '');
  const more = C.slice(1).filter(c=>c!==o && c.t!==h.t).slice(0,3), H = wlt(done);
  const cl = done.map(clv).filter(Boolean);
  return `<div class="hlbox"><div class="gcap">THE SHORT VERSION</div><div class="hlt">${esc(title)}</div><p>${sub}</p></div>
    <div class="tiles"><div class="tile"><b>${recT(H)}</b><small>Record</small></div><div class="tile"><b class="${cls(total)}">${pm2(total)}</b><small>Profit</small></div><div class="tile"><b>${cl.length ? Math.round(cl.filter(c=>c.r>0).length/cl.length*100)+'%' : winPct(H)+'%'}</b><small>${cl.length ? 'Beat the close' : 'Win rate'}</small></div></div>
    ${more.length ? `<div class="card ins"><div class="gcap">MORE FINDINGS</div>${more.map(c=>`<div class="crow"><span class="t"><b>${esc(c.t)}</b><small>${nb(c.n)} · ${wrOf(c)}% won</small></span><b class="${cls(c.p)}">${pm2(c.p)}</b></div>`).join('')}
      <p class="ifoot">The headline is the finding with the largest dollar effect among groups with at least ${IMIN} settled bets.</p></div>` : ''}`;
}
// What a cashed-out bet would have paid if left alone (null until every pick is decided)
function rideOf(x){
  const st = Number(x.stake);
  if (x.legs){ if (x.legs.some(l=>l.status==='lost')) return 0; if (!x.legs.every(l=>l.status==='won' || l.status==='void')) return null;
    // the same sum as priv.parlay_pays() in the database: a same-game parlay (quoted below its picks multiplied) pays its quoted
    // price scaled to the picks not refunded, and after a refund never less than the best of those would have alone
    const won = x.legs.filter(l=>l.status==='won').map(l=>Number(l.odds)), q = Number(x.odds), all = x.legs.reduce((a,l)=>a * Number(l.odds), 1), left = won.reduce((a,o)=>a * o, 1);
    return r2(st * (q < all * 0.9999 ? (won.length < x.legs.length ? Math.max(q * left / all, ...won, 1) : q * left / all) : left)); }
  const r = x.final_result; return r==='won' ? r2(st*Number(x.odds)) : r==='lost' ? 0 : r==='void' ? st : null;
}
function insCashOut(){
  const C = S.bets.filter(x=>x.cashed); if (!C.length) return '';
  const K = C.map(x=>({ x, got:Number(x.payout), ride:rideOf(x) })), D = K.filter(k=>k.ride != null), open = K.length - D.length;
  const lost = D.filter(k=>k.ride < k.got), won = D.filter(k=>k.ride > k.got), sum = (a, f) => a.reduce((t,k)=>t+f(k), 0);
  const saved = sum(lost, k=>k.got-k.ride), gave = sum(won, k=>k.ride-k.got), net = saved - gave, mx = Math.max(saved, gave, 0.01);
  const taken = Math.round(sum(K, k=>k.got/(Number(k.x.stake)*Number(k.x.odds)))/K.length*100), n = (a, w) => `${a} ${w}${a===1?'':'s'}`;
  const row = (l, s, v) => `<div class="codv"><span class="t"><b>${l}</b><small>${s}</small></span><span class="bar"><i class="${v>=0?'pos':'neg'}" style="width:${Math.max(2, Math.abs(v)/mx*50)}%"></i></span><b class="${cls(v)}">${pm2(v)}</b></div>`;
  const head = D.length ? `<b class="big ${cls(net)}">${pm2(net)}</b><small>${net >= 0 ? 'better off' : 'worse off'} than letting ${D.length===1 ? 'it' : 'all '+D.length} ride</small>`
    : `<b class="big">${C.length}</b><small>${n(C.length, 'cash out').replace(/^\d+ /, '')} so far · results still to come</small>`;
  return `<div class="card ins"><div class="lmh"><span>Cash out record</span><span class="muted small">${n(C.length, 'cash out')}</span></div>
    <div class="cohead">${head}</div>
    ${D.length ? `<div class="gcap">AGAINST LETTING IT RIDE</div>${row('Bet then lost', n(lost.length, 'cash out'), saved)}${row('Bet then won', n(won.length, 'cash out'), -gave)}` : ''}
    <div class="tiles three" style="margin-top:10px"><div class="tile"><b>${C.length}</b><small>Cash outs</small></div><div class="tile"><b>${taken}%</b><small>Avg taken</small></div><div class="tile"><b class="${D.length && lost.length*2 >= D.length ? 'sw-ok' : ''}">${D.length ? `${lost.length} of ${D.length}` : '—'}</b><small>In front</small></div></div>
    <p class="ifoot">Compares what you took with what the bet would have paid at the final whistle.${open ? ` ${n(open, 'bet')} still to finish.` : ''} “Avg taken” is the cash out as a share of the full payout.</p></div>`;
}
function xCloseInsights(){
  const rows = S.bets.map(x=>({ x, c: clv(x) })).filter(q=>q.c); if (!rows.length) return '';
  const beat = rows.filter(q=>q.c.r>0).length, by = [['spreads','Spreads'],['totals','Totals'],['h2h','Moneyline']].map(([k,n])=>{ const a = rows.filter(q=>q.x.market_key===k); return { n, t:a.length, b:a.filter(q=>q.c.r>0).length }; }).filter(a=>a.t);
  return `<div class="card ins"><div class="muted small" style="font-weight:700;letter-spacing:.5px">BEAT THE CLOSING LINE</div>
    <div class="clvbig"><b class="xnum ${beat*2>=rows.length?'pos':''}">${Math.round(beat/rows.length*100)}%</b><small>${beat} of ${rows.length} bet${rows.length===1?'':'s'}</small></div>
    <p class="muted small" style="margin:6px 0 4px">The closing line is the last price before kickoff. Getting a better price than that, bet after bet, is a better sign of skill than wins and losses.</p>
    ${by.map(a=>`<div class="clvrow"><div><b>${a.n}</b><small>${a.b} of ${a.t}</small></div><span class="popbar"><i style="width:${Math.round(a.b/a.t*100)}%"></i></span></div>`).join('')}
    ${rows.length<10 ? '<p class="muted small" style="margin:8px 0 0">Based on few bets so far. Covers single bets on the winner, spread or total placed since line tracking began.</p>' : ''}</div>`;
}
