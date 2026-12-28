'use strict';
// ----- wiring -----
// ===================== explaining the bets: a question after the first sign-in, plain-English sheets on price taps, a guided first bet =====================
// EX.on: tapping a price first shows what the bet means, in plain words worked out from the pick itself (the same rules the bets are
// graded by: a tie against a whole-number line refunds the stake, a player who doesn't play is refunded, and so on). Nothing here changes a price.
const EX = { on: store.get('betsim_explain')==='on', known: new Set((()=>{ try { return JSON.parse(store.get('betsim_explain_known') || '[]'); } catch { return []; } })()), guide: null };
const EXT = { ml:'moneylines', spread:'spreads', total:'totals', team:'team totals', prop:'player props', game:'game props', fut:'futures', live:'live bets' };
const exSave = () => { store.set('betsim_explain', EX.on ? 'on' : 'off'); store.set('betsim_explain_known', JSON.stringify([...EX.known])); };
function exType(o){
  if (isFut(o)) return 'fut'; if (isLive(o)) return 'live';
  const { base } = parseKey(o.market_key);
  return base==='h2h' || base==='h2h_3_way' ? 'ml' : base==='spreads' ? 'spread' : base==='totals' ? 'total' : base==='team_totals' ? 'team' : isPlayerKey(base) ? 'prop' : 'game';
}
// a new pick is explained first when explanations are on and its kind hasn't been ticked off, or while the guide is waiting for a pick
const exWants = o => !S.slip.some(x=>x.id===o.id) && (EX.guide?.step===1 || (EX.on && !EX.known.has(exType(o))));
const exOver = p => Number.isInteger(p) ? p + 1 : Math.ceil(p);     // the lowest whole number that beats the line
const exUnder = p => Number.isInteger(p) ? p - 1 : Math.floor(p);   // the highest whole number under the line
const exTeam = (t, sp) => esc(sp==='soccer' ? nick(t) : 'the ' + (college(sp) ? t : nick(t)));
const exLower = s => String(s).toLowerCase().replace(/\btds\b/g, 'TDs').replace(/\brbis\b/g, 'RBIs');
// what a pick needs to win, as { type, means (html), notes [html] }
function exInfo(o, m){
  const sp = m ? sportId(m) : ctxSport(), type = exType(o), notes = [], p = o.point == null ? null : Number(o.point);
  const unit = sp==='nhl' || sp==='soccer' ? 'goals' : sp==='mlb' ? 'runs' : 'points', isOU = /^(over|under)$/i.test(o.label) && p != null, over = /^over$/i.test(o.label);
  const ou = n => n <= 0 && !over ? null : `${n} or ${over ? 'more' : 'fewer'}`;
  const generic = () => `You need this to happen: <b>${esc(fullSel(o))}</b>${m && !isFut(o) ? ` (${esc(isLive(o) ? liveName(o) : marketTitle(o.market_key, sp))})` : ''}.`;
  const otNote = () => sp==='soccer' ? 'It counts 90 minutes plus stoppage time, not extra time or penalties.' : sp==='nhl' ? 'Overtime and a shootout count.' : sp==='mlb' ? 'Extra innings count.' : 'Overtime counts.';
  const mlText = (t, per) => per ? `You need <b>${exTeam(t, sp)} to outscore ${exTeam(t===m.home ? m.away : m.home, sp)} in the ${per}</b>. Only the ${unit} scored in the ${per} count.`
                                : `You need <b>${exTeam(t, sp)} to win the game</b>. The score doesn’t matter, only who wins.`;
  const spreadText = (t, per) => { const a = Math.abs(p), whole = Number.isInteger(a), where = per ? `the ${per}` : 'the game', T = exTeam(t, sp), canTie = !!per || sp==='nfl' || sp==='soccer';
    const u1 = unit.slice(0, -1);
    if (p < 0){ const need = whole ? a + 1 : Math.ceil(a);
      notes.push(whole ? `If they win ${per ? 'it ' : ''}by exactly ${a}, your stake is refunded.` : need > 2 ? `A win by ${need - 1} or fewer, or a loss, and this bet loses.`
        : need===2 ? `A win by 1 ${u1}, ${sp==='soccer' ? 'a draw ' : ''}or a loss, and this bet loses.` : canTie ? 'A tie or a loss, and this bet loses.' : 'A loss, and this bet loses.');
      return need > 1 ? `You need <b>${T} to win ${where} by ${need} or more ${unit}</b>.` : `You need <b>${T} to win ${where}</b>.`; }
    if (p > 0){ const lim = whole ? a - 1 : Math.floor(a);
      notes.push(`The ${signed(p)} is a head start: it’s added to their score.` + (whole ? ` If they lose ${per ? 'it ' : ''}by exactly ${a}, your stake is refunded.` : ''));
      return lim >= 1 ? `You need <b>${T} to win ${where}${canTie ? ', tie it,' : ','} or lose it by ${lim > 1 ? `${lim} or fewer ${unit}` : `1 ${u1}`}</b>.` : `You need <b>${T} to win ${where}${canTie || !whole ? ' or tie it' : ''}</b>.`; }
    notes.push('If it ends level, your stake is refunded.'); return `You need <b>${T} to win ${where}</b>.`; };
  const totalText = (per, u) => { const n = over ? exOver(p) : exUnder(p);
    if (Number.isInteger(p)) notes.push(`If the total is exactly ${p}, your stake is refunded.`);
    return `You need <b>${ou(n) || 'no'} ${esc(u)}</b> scored in ${per ? `the ${per}` : 'the game'}, both teams added together.`; };
  const refund = who => sp==='soccer' || hoops(sp) || sp==='nhl' || sp==='mlb' ? `If ${esc(who)} doesn’t play, your stake is refunded.` : `If ${esc(who)} doesn’t record a stat in the game, your stake is refunded.`;
  if (sp==='tennis' || (type==='fut' && futSport(m)==='tennis')) return tnExplain(o, m, type);
  let means;
  if (sp==='golf' && m && type!=='fut') return gfExplain(o, m, type);
  if (type==='fut'){
    if (futSport(m)==='ufc'){ const [mean, ...more] = ufFutMeans(o, m); return { type, means:mean, notes:[...more, 'It settles when the result is official, which can be months away. You can cash out before then, at the price at that time.'] }; }
    const title = m?.home || 'this market', [main, season] = title.split(' · '), person = futPerson(m), who = n => /^any other/i.test(n) ? 'a team that isn’t listed here' : esc(person || futType(m)==='qual' || futSport(m)==='soccer' ? n : 'the ' + n);
    if (isOU && o.player){ const n = over ? exOver(p) : exUnder(p); means = `You need <b>${who(o.player)} to finish with ${ou(n) || 'no'} ${esc(exLower(main))}</b>.`;
      if (Number.isInteger(p)) notes.push(`If it lands on exactly ${p}, your stake is refunded.`); }
    else if (/^(yes|no)$/i.test(o.label) && o.player){ const [ctx, act] = main.includes(': ') ? main.split(': ') : ['', main], a = act.replace(/^To /, '');
      means = `You need <b>${who(o.player)} ${/^no$/i.test(o.label) ? 'not ' : ''}to ${esc(a.charAt(0).toLowerCase() + a.slice(1))}</b>${ctx ? ` in ${esc(ctx)}` : ''}.`; }
    else { const low = main.replace(/^(College|Points|Assists|Rebounds|Threes|Goals|Steals|Blocks)\b/, w=>w.toLowerCase());
      const ph = /(Trophy|Award)/.test(main) ? `to win the ${main}` : /(of the Year|^MVP$|Most Improved Player)/.test(main) ? `to win ${main}` : /(champion|winner|leader|seed|goalscorer)$/i.test(main) ? `to be the ${low}` : `to win: ${main}`;
      means = `You need <b>${who(o.label)} ${esc(ph)}</b>.`; }
    if (futType(m)==='qual') notes.push('This is men’s cricket. The country has to receive and accept a place before 2028. Several countries qualify, so other picks can win too.');
    if (season) notes.push(`This market is for the ${esc(season)}.`);
    notes.push('It settles when the result is official, which can be months away. You can cash out before then, at the price at that time.');
    return { type, means, notes };
  }
  if (sp==='ufc' && m) return { type, ...ufExplain(o, m) };
  if (type==='live'){
    const [g1, g2 = ''] = String(o.grp || '').split('|');
    if (sp==='cricket' && m){ const test = m.info?.fmt==='Test', n = isOU ? ou(over ? exOver(p) : exUnder(p)) : '', what = { 'Total runs':'runs in the match', 'Total sixes':'sixes in the match', 'Total fours':'fours in the match' }[g2] || `runs by ${esc(o.player || '')}`;
      means = isOU ? `You need <b>${n} ${what}</b>.` : o.label==='Draw' ? 'You need <b>the match to be drawn</b>: time runs out before either team wins.' : `You need <b>${esc(o.label)} to win the match</b>. The margin doesn’t matter, only who wins.`;
      if (!isOU) notes.push(test ? (o.label==='Draw' ? 'If either team wins, this bet loses.' : 'If the match is drawn, this bet loses.') : 'If scores finish level and a super over decides it, that counts.');
      notes.push('It settles on Kalshi’s official result. A match without one is refunded.'); }
    else     if (sp==='soccer' && m && /(Match|half) result$/.test(g2)){ const h = /^(\S+ half)/.exec(g2)?.[1] || ''; means = o.label==='Draw' ? `You need <b>the ${h || 'match'} to end level</b>.` : mlText(o.label, h); if (o.label!=='Draw') notes.push(`If ${h ? `the ${h}` : 'it'} ends level, this bet loses.`); if (!h) notes.push(otNote()); }
    else if (sp==='soccer' && /^Both teams/.test(g2)){ const h = / (1st|2nd) half$/.exec(g2)?.[1]; means = o.label==='Yes' ? `You need <b>both teams to score${h ? ` in the ${h} half` : ''}</b>.` : `You need <b>at least one team not to score${h ? ` in the ${h} half` : ''}</b>.`; }
    else if (g2==='Winner' && m && [m.home, m.away].includes(o.label)){ means = mlText(o.label, ''); notes.push(otNote()); }
    else if (g2==='Spread' && p != null && m && [m.home, m.away].includes(o.label)) means = spreadText(o.label, '');
    else if (/^Total /.test(g2) && isOU){ means = totalText('', g2.slice(6).toLowerCase()); notes.push(otNote()); }
    else if (g1==='Players' && o.player && isOU){ const n = over ? exOver(p) : exUnder(p); means = `You need <b>${esc(o.player)} to finish the game with ${ou(n) || 'no'} ${esc(g2.toLowerCase())}</b>.`; }
    else means = generic();
    notes.push('This is a live price: it moves as the game goes on. The bet is placed 5 seconds after you tap, at the price then.');
    return { type, means, notes };
  }
  const { base, period } = parseKey(o.market_key), per = period ? PERIODS[period].toLowerCase() : '';
  if (sp==='cricket' && m){
    const T = t => esc(t), n = isOU ? (over ? exOver(p) : exUnder(p)) : null, rain = 'If rain shortens the match, your stake is refunded.', none = 'A tie, a washout or any match without an official result is refunded.';
    if (type==='ml'){ const test = base==='h2h_3_way';
      means = /^draw$/i.test(o.label) ? 'You need <b>the match to be drawn</b>: time runs out before either team wins. That’s common in Tests, which last up to five days.' : `You need <b>${T(o.label)} to win the match</b>. The margin doesn’t matter, only who wins.`;
      notes.push(...(test ? [/^draw$/i.test(o.label) ? 'If either team wins, this bet loses.' : 'If the match is drawn, this bet loses. The Draw price covers that.'] : ['If scores finish level and a super over decides it, that counts.', none])); }
    else if (type==='total'){ means = `You need <b>${ou(n)} runs</b> in the match, both teams’ innings added together.`; notes.push(rain); }
    else if (type==='team'){ means = `You need <b>${T(o.player)} to score ${ou(n)} runs</b> in their innings.`; notes.push('If the match is abandoned before that’s decided, your stake is refunded.'); }
    else if (isOU){ const w = base==='total_sixes' ? ['sixes', 'A six is a hit that clears the boundary without bouncing.'] : ['fours', 'A four is a hit that reaches the boundary after touching the ground.']; means = `You need <b>${ou(n)} ${w[0]}</b> in the match, both teams added together.`; notes.push(w[1]); }
    else means = generic();
    return { type, means, notes };
  }
  if (type==='ml'){
    if (/^draw$/i.test(o.label)) means = per ? `You need <b>the ${per} to end level</b>: both teams score the same number of ${unit} in it.` : 'You need <b>the game to end level</b>, with both teams on the same score.';
    else { means = mlText(o.label, per); if (sp==='soccer' && !per) notes.push(otNote());
      notes.push(base==='h2h_3_way' ? `If ${per ? `the ${per}` : 'it'} ends level, this bet loses. The Draw price covers that.` : per ? 'If it’s level, your stake is refunded.'
        : sp==='nfl' ? 'Overtime counts. If the game ends in a tie, your stake is refunded.' : otNote()); }
  }
  else if (type==='spread') means = p == null ? generic() : spreadText(o.label, per);
  else if (type==='total'){ means = isOU ? totalText(per, unit) : generic(); if (isOU && !per) notes.push(otNote()); }
  else if (type==='team'){ const n = isOU ? (over ? exOver(p) : exUnder(p)) : null;
    means = isOU && o.player ? `You need <b>${exTeam(o.player, sp)} to score ${ou(n) || 'no'} ${unit}</b> in ${per ? `the ${per}` : 'the game'}.` : generic();
    if (isOU && Number.isInteger(p)) notes.push(`If they score exactly ${p}, your stake is refunded.`); }
  else if (type==='prop'){
    const who = o.player || o.label, stat = base.replace(/^(player|batter|pitcher)_/, ''), title = sp==='soccer' && stat==='goals' ? 'Goals' : NAMES_SP[sp]?.[base] || NAMES[base] || stat.replace(/_/g, ' ');
    const yes = !/^no$/i.test(o.label), inPer = per ? ` in the ${per}` : '';
    if (/^no touchdown/i.test(who)) means = 'You need <b>the game to finish with no touchdowns</b>.';
    else if (isOU){ const n = over ? exOver(p) : exUnder(p), combo = / \+ /.test(title) && !/\(/.test(title);
      const name = stat==='tds_over' ? 'touchdowns' : combo ? exLower(title).replace(/\bpass\b/g, 'passing').replace(/\brush\b/g, 'rushing').replace(/\brec\b/g, 'receiving') : exLower(title);
      means = /longest/.test(base) ? `You need <b>${esc(who)}’s ${esc(name.replace(/ \(yds\)/, ''))}${inPer} to be ${n} yards or ${over ? 'longer' : 'shorter'}</b>.`
        : per ? `You need <b>${esc(who)} to have ${ou(n) || 'no'} ${esc(name)}${combo ? ', added together,' : ''} in the ${per}</b>.`
        : `You need <b>${esc(who)} to finish the game with ${ou(n) || 'no'} ${esc(name)}${combo ? ', added together' : ''}</b>.`;
      if (Number.isInteger(p)) notes.push(`If it lands on exactly ${p}, your stake is refunded.`);
      notes.push(refund(who)); }
    else { const act = { anytime_td:'score a touchdown at any point in the game', '1st_td':'score the game’s first touchdown', last_td:'score the game’s last touchdown', first_basket:'score the game’s first basket',
        first_team_basket:'score their team’s first basket', double_double:'finish with a double-double: 10 or more in two stat categories, such as points and rebounds',
        triple_double:'finish with a triple-double: 10 or more in three stat categories', goal_scorer_anytime:'score a goal at any point in the game', record_a_win:'be credited with the win', first_goal_scorer:'score the first goal of the game', to_receive_card:'be shown a yellow or red card' }[stat];
      if (sp==='soccer' && /goal/.test(stat)) notes.push('Own goals don’t count.');
      means = act ? `You need <b>${esc(who)} ${yes ? '' : 'not '}to ${act}</b>.` : generic();
      if (stat==='first_basket') notes.push('If the game’s first points are a free throw, your stake is refunded.');
      notes.push(refund(who)); }
  }
  else {
    const yes = !/^no$/i.test(o.label), where = per ? `the ${per}` : 'the game';
    if (sp==='soccer' && base==='draw_no_bet'){ means = `You need <b>${exTeam(o.label, sp)} to win the game</b>.`; notes.push('If it’s a draw, your stake is refunded. That’s why it pays less than the match result.', otNote()); }
    else if (sp==='soccer' && base==='double_chance'){ const [a, b] = o.label.split(' or '); means = b==='Draw' ? `You need <b>${exTeam(a, sp)} to win or draw</b>.` : `You need <b>either ${exTeam(a, sp)} or ${exTeam(b, sp)} to win</b>.`; notes.push(b==='Draw' ? 'It only loses if they lose the game.' : 'It only loses if the game is a draw.', otNote()); }
    else if (sp==='soccer' && base==='to_advance'){ means = `You need <b>${exTeam(o.label, sp)} to go through to the next round</b>.`; notes.push('Extra time and penalties count.'); }
    else if (sp==='soccer' && base==='team_corners' && isOU) means = `You need <b>${exTeam(o.player, sp)} to take ${ou(over ? exOver(p) : exUnder(p)) || 'no'} corners</b>.`;
    else if (sp==='soccer' && /_team_to_score$/.test(base) && o.label==='No goal') means = 'You need <b>the game to finish 0–0</b>.';
    else if (base==='overtime') means = yes ? 'You need <b>the game to go to overtime</b>.' : 'You need <b>the game to finish without overtime</b>.';
    else if (base==='odd_even') means = `You need <b>the ${unit} scored in ${where}, both teams added together, to be an ${/^odd$/i.test(o.label) ? 'odd' : 'even'} number</b>.`;
    else if (base==='btts') means = yes ? `You need <b>both teams to score${per ? ` in the ${per}` : ''}</b>.` : `You need <b>at least one team not to score${per ? ` in the ${per}` : ''}</b>.`;
    else if (base==='first_team_to_score' || base==='last_team_to_score') means = `You need <b>${exTeam(o.label, sp)} to score ${base[0]==='f' ? 'first' : 'last'} in the game</b>.`;
    else if (base==='total_tds' && isOU){ means = `You need <b>${ou(over ? exOver(p) : exUnder(p)) || 'no'} touchdowns</b> in ${where}, both teams added together.`; if (Number.isInteger(p)) notes.push(`If there are exactly ${p}, your stake is refunded.`); }
    else if (base==='correct_score'){ const [a, b] = String(o.label).split('|').map(x=>x.split(':')); means = a && b && a.length===2 && b.length===2 ? `You need <b>${where} to end exactly ${esc(nick(a[0]))} ${esc(a[1])}, ${esc(nick(b[0]))} ${esc(b[1])}</b>. Any other score loses.` : generic(); }
    else if (base==='halftime_fulltime'){ const [h, f] = String(o.label).split('/');
      const full = t => m && nick(m.home)===t ? m.home : m && nick(m.away)===t ? m.away : t;
      means = !h || !f ? generic() : h===f && h!=='Draw' ? `You need <b>${exTeam(full(h), sp)} to be ahead at half-time and to win the game</b>. Both parts have to happen.`
        : `You need <b>${h==='Draw' ? 'the score to be level' : exTeam(full(h), sp) + ' to be ahead'} at half-time, and ${f==='Draw' ? 'the game to end level' : exTeam(full(f), sp) + ' to win the game'}</b>. Both parts have to happen.`; }
    else if (isOU){ const n = over ? exOver(p) : exUnder(p); means = `You need <b>the ${esc(exLower(marketTitle(o.market_key, sp).replace(/^Alt /, '').replace(/ \(yds\)/, ' in yards')))} to be ${ou(n) || '0'}</b>.`;
      if (Number.isInteger(p)) notes.push(`If it lands on exactly ${p}, your stake is refunded.`); }
    else means = generic();
  }
  return { type, means, notes };
}
// the price in plain words, for the odds format in use
function exPrice(d){
  if (S.fmt!=='american') return [Number(d).toFixed(2), `$10 returns ${money(10*d)}`];
  return d >= 2 ? [fmtOdds(d), `$10 wins ${money(10*(d - 1))}`] : [fmtOdds(d), `${money(10/(d - 1))} wins $10`];
}
function exOpen(o){
  const m = matchOf(o), x = exInfo(o, m), guide = EX.guide?.step===1, d = Number(o.price);
  const v = Number($('#stake')?.value) > 0 ? Number($('#stake').value) : defStake(), [pt, ps] = exPrice(d);
  const team = m && !isFut(o) ? ([m.home, m.away].includes(o.label) ? o.label : [m.home, m.away].includes(o.player) ? o.player : null) : null;
  const sub = isFut(o) ? (m?.home || 'Futures') : [isLive(o) ? liveName(o) : marketTitle(o.market_key, m ? sportId(m) : undefined), m ? (uf(m) || tn(m) || gf(m) ? vs(m) : `${nick(m.away)} @ ${nick(m.home)}`) : '',
    m && !isLive(o) && m.commence_time ? `${dayKey(m.commence_time)} · ${timeStr(m.commence_time)}` : ''].filter(Boolean).join(' · ');
  const tile = (a, b, cls = '') => `<span><b class="cond ${cls}">${a}</b><small>${b}</small></span>`;
  EX.sheet = o.id;
  openDlg(`<div id="exSheet">${guide ? '<div class="exstep">GUIDE · STEP 1 OF 3</div>' : ''}
    <div class="exh">${team ? badge(team) : ''}<div><b class="cond">${esc(fullSel(o).toUpperCase())}</b><small>${esc(sub)}</small></div><b class="cond exp">${fmtOdds(d)}</b></div>
    <div class="gcap exk">WHAT THIS MEANS</div><div class="exm">${x.means}</div>${x.notes.map(n=>`<div class="exn">${n}</div>`).join('')}
    <div class="ext">${tile(money(v), 'if you bet')}${tile(money(v*d - v), 'you’d win', 'eup')}${tile(pt, ps)}</div>
    <div class="exb"><button class="btn ghost" data-exno="1">Not this one</button><button class="btn" data-exadd="${o.id}">Add to slip</button></div>
    ${guide ? '' : EX.known.has(x.type) ? `<p class="exkn">${EXT[x.type][0].toUpperCase() + EXT[x.type].slice(1)} won’t be explained again. <button class="linkb" data-exforget="${x.type}">Undo</button></p>`
      : `<button class="linkbtn" data-exknown="${x.type}">I understand ${EXT[x.type]}. Stop explaining them</button>`}</div>`);
  exPlace();
}
function pickTap(o){ const had = S.slip.some(x=>x.id===o.id); S.pop = o.id; togglePick(o); S.pop = null; if (!S.swap) had ? sfx('remove') : sfx('add', S.slip.length); }
const exBar = () => EX.on && !EX.guide ? `<div class="exbar"><i>EXPLAINING BETS</i><span>Tap any price</span><button class="linkb" data-exoff="1">Turn off</button></div>` : '';

// ---- the question, once, after the first sign-in ----
const EX_IC = { help:'<circle cx="12" cy="12" r="9"/><path d="M9.6 9.4a2.5 2.5 0 1 1 3.6 2.3c-.8.4-1.2.9-1.2 1.8"/><path d="M12 17h.01"/>', skip:'<path d="M5 6l7 6-7 6z"/><path d="M13 6l7 6-7 6z"/>' };
const exIc = (k, n = 22) => `<svg width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${EX_IC[k]}</svg>`;
function exAsk(created, done){
  let el = $('#xIntro'); if (!el){ el = document.createElement('div'); el.id = 'xIntro'; el.className = 'intro'; document.body.appendChild(el); }
  document.documentElement.classList.add('introOpen'); EX.askDone = done; EX.askPick = 'yes';
  const ch = (k, ic, t, s) => `<button class="vis ${k==='yes' ? 'on' : ''}" data-exq="${k}" role="radio" aria-checked="${k==='yes'}">${exIc(ic)}<span><b>${t}</b><small>${s}</small></span><i></i></button>`;
  el.innerHTML = `<div class="mid">${created ? '<div class="exeb"><i aria-hidden="true">✓</i>ACCOUNT CREATED</div>' : ''}<div class="tile">${exIc('help', 52)}</div><h2 class="cond">NEW TO SPORTS<br>BETTING?</h2><p>Pick one. You can change it any time in Profile.</p>
      <div class="visgrp" role="radiogroup" aria-label="New to sports betting">${ch('yes', 'help', 'Yes, explain the bets', 'Tap any price to see what it means in plain words before you bet, and get a guide for your first bet.')}
        ${ch('no', 'skip', 'No, I know how it works', 'Go straight to the games. Explanations stay in Profile if you want them later.')}</div></div>
    <button class="btn" data-exgo="1">Continue</button>`;
}
function exAskMaybe(created, done){
  if (!S.login || store.get('betsim_explain_asked') || S.bets.length || $('#xIntro')) return done();
  exAsk(created, done);
}
function exAnswer(){
  const yes = EX.askPick!=='no'; store.set('betsim_explain_asked', '1'); EX.on = yes; exSave();
  if (yes && !S.bets.length && store.get('betsim_guide')!=='done') store.set('betsim_guide', 'pending');
  $('#xIntro')?.remove(); document.documentElement.classList.remove('introOpen');
  const done = EX.askDone; EX.askDone = null; render(); done?.();
}

// ---- the guided first bet: tap a price, choose a stake, place it ----
const exIdle = () => !!S.login && S.player?.onboarded!==false && !document.querySelector('.dlg.open') && !$('#xIntro') && !$('#slip').classList.contains('open') && !document.querySelector('#moment.open');
function exOffer(){
  const step = (n, t, s) => `<div class="exst"><i>${n}</i><span><b>${t}</b> ${s}</span></div>`;
  store.set('betsim_guide', 'offered');
  openDlg(`<div id="exOffer"><div class="exeb"><i aria-hidden="true">✓</i>YOU’RE IN</div><h2 class="cond">PLACE YOUR FIRST BET WITH A GUIDE?</h2>
    <p>One real game and three steps. It takes about a minute, and it’s play money.</p>
    <div class="exsts">${step(1, 'Tap a price.', 'See what it means before it goes on your slip.')}${step(2, 'Choose a stake.', 'See what you could win or lose.')}${step(3, 'Place it.', 'It settles by itself after the game.')}</div>
    <button class="btn" data-exguide="go">Guide me through a bet</button><button class="btn ghost" data-exguide="no" style="margin-top:8px">No thanks, I’ll look around</button></div>`);
}
// the game the guide points at: the first game on Top games, opened so its teams and prices show; else the Game of the day's bet buttons
function exTarget(){
  const id = EX.guide?.mid, card = id ? document.querySelector(`#view article.gcard[data-gid="${id}"]`) : null;
  if (card && card.querySelector('button[data-o]')) return card;
  const gd = document.querySelector('#view .gotd .gdb'); return gd && gd.querySelector('button[data-o]') ? gd : null;
}
function exGuideStart(){
  if (S.slip.length){ toast('Place or clear the picks on your slip first, then start the guide.'); return; }
  closeDlg(); $('#slip').classList.remove('open');
  S.tab = 'games'; S.game = null; S.top = true; S.gview = 'games'; S.ppage = null; if (location.hash) history.replaceState(null, '', location.pathname);
  const first = topPicks(GD[gdKey()]?.mid).map(x=>x.m).find(m=>!started(m) && (S.lines[m.id] || []).some(o=>['h2h','spreads','totals'].includes(o.market_key)));
  EX.guide = { step: 1, mid: first?.id || null };
  if (first){ X.tgOpen ??= new Set(); X.tgOpen.add(first.id); }
  store.set('betsim_guide', 'started'); store.set('betsim_coach', '1'); X.coach = -1; $('#xCoach')?.remove();
  fadeView(); render(); window.scrollTo(0, 0);
  if (!exTarget()){ EX.guide = null; render(); toast('No games with prices right now. Start the guide later from Profile → Explain the bets.'); return; }
  exPlace(true);
  clearInterval(EX.timer); EX.timer = setInterval(()=>{ if (!EX.guide) return clearInterval(EX.timer); exPlace(); }, 500);
}
function exGuideEnd(how){
  EX.guide = null; store.set('betsim_guide', how); $('#exGuide')?.remove(); $('#placeBtn')?.classList.remove('exglow'); exSlipGuide();
  if (how==='left') toast('Guide closed. Start it again any time in Profile → Explain the bets.');
}
// the spotlight for step 1: four dim panels around the game, so its prices can be tapped and nothing else can
function exPlace(scroll){
  let el = $('#exGuide'); const g = EX.guide;
  if (!g){ el?.remove(); return; }
  const slipOpen = $('#slip').classList.contains('open');
  if (g.step > 1 && !S.slip.length) g.step = 1;                 // the pick came off the slip: back to step 1
  else if (g.step===1 && S.slip.length) g.step = 2;             // a pick is on the slip: the guide carries on there
  const tg = g.step===1 && !slipOpen && !document.querySelector('.dlg.open') && !$('#xIntro') && S.tab==='games' && !S.game && S.top ? exTarget() : null;
  if (!tg){ if (el){ el.style.display = 'none'; el.dataset.k = ''; } return; }
  if (!el){ el = document.createElement('div'); el.id = 'exGuide'; el.className = 'exg'; document.body.appendChild(el);
    el.addEventListener('touchmove', e=>{ if (e.target.classList?.contains('exd')) e.preventDefault(); }, { passive:false }); }
  let r = tg.getBoundingClientRect();
  const top = ($('header')?.getBoundingClientRect().bottom || 0) + 8, bot = ($('nav.tabs')?.getBoundingClientRect().top || innerHeight) - 8;
  if (scroll && (r.top < top + 40 || r.bottom > bot - 150)){ window.scrollBy(0, r.top - top - 60); r = tg.getBoundingClientRect(); }
  const pad = 6, T = Math.max(0, r.top - pad), L = Math.max(4, r.left - pad), W = Math.min(innerWidth - 8, r.width + pad*2), H = r.height + pad*2, below = r.bottom + 170 < innerHeight;
  const k = [T, L, W, H, below].map(Math.round).join(); if (el.dataset.k===k) return;   // nothing moved: leave it, so a tap in progress isn't lost
  el.dataset.k = k; el.style.display = '';
  el.innerHTML = `<i class="exd" style="top:0;left:0;right:0;height:${T}px"></i><i class="exd" style="top:${T + H}px;left:0;right:0;bottom:0"></i>
    <i class="exd" style="top:${T}px;left:0;width:${L}px;height:${H}px"></i><i class="exd" style="top:${T}px;left:${L + W}px;right:0;height:${H}px"></i>
    <i class="exring" style="top:${T}px;left:${L}px;width:${W}px;height:${H}px"></i>
    <div class="extip" role="dialog" aria-label="Guide, step 1 of 3" style="${below ? `top:${T + H + 14}px` : `bottom:${innerHeight - T + 14}px`}"><small>GUIDE · STEP 1 OF 3</small><b>Tap a price</b>
      <p>Tap any price on this game. You’ll see what the bet means before anything goes on your slip.</p><div><button class="linkbtn" data-exguide="leave">Leave the guide</button></div></div>`;
}
addEventListener('scroll', ()=>{ if (EX.guide?.step===1) exPlace(); }, { passive:true });
addEventListener('resize', ()=>{ if (EX.guide) exPlace(); });
// steps 2 and 3 sit inside the slip
function exSlipGuide(){
  const el = $('#slipGuide'), el2 = $('#slipGuide2'); if (!el || !el2) return; const g = EX.guide, pb = $('#placeBtn');
  if (!g || g.step < 2 || !S.slip.length){ el.innerHTML = el2.innerHTML = ''; pb?.classList.remove('exglow'); return; }
  const v = Number($('#stake').value) || 0, ret = $('#ret')?.textContent || '';
  pb?.classList.toggle('exglow', g.step===3);
  el.innerHTML = g.step!==2 ? '' : `<div class="exsg" role="status"><small>GUIDE · STEP 2 OF 3</small><b>Choose a stake</b><p>${money(v)} is filled in. Type another amount or use the buttons below. The most you can lose is your stake.</p>
        <div><button class="linkb" data-exguide="leave">Leave the guide</button><button class="mini on" data-exguide="next">Next</button></div></div>`;
  el2.innerHTML = g.step!==3 ? '' : `<div class="exsg" role="status"><small>GUIDE · STEP 3 OF 3</small><b>Place it</b><p>If it wins you get <b>${esc(ret)}</b> back: your ${money(v)} stake plus your winnings. If it loses, you lose the ${money(v)}. It settles by itself after the game.</p>
        <div><button class="linkb" data-exguide="leave">Leave the guide</button><span>Tap the button below</span></div></div>`;
}
// runs after every redraw: offers the guide once to a new player on Top games, and keeps the spotlight on its game
function exTick(){
  if (store.get('betsim_guide')==='pending' && !EX.guide && S.tab==='games' && !S.game && S.top && !S.bets.length && exIdle()) exOffer();
  exPlace(); exSlipGuide();
}

// ---- Profile → Explain the bets ----
function renderExplain(){
  const known = [...EX.known].filter(k=>EXT[k]);
  return `<button class="back" data-ppage="">‹ Profile</button>
    <div class="card"><div class="swrow" style="border-top:0"><div><b>Explain the bets</b><small>Tapping a price first shows what the bet means in plain words, and what your stake would win. Nothing is placed until you add it to your slip and place it.</small></div>
      <button class="sw ${EX.on ? 'on' : ''}" role="switch" aria-checked="${EX.on}" aria-label="Explain the bets" data-exsw="1"><i></i></button></div>
      ${known.length ? `<p class="muted small" style="margin:12px 0 0">You’ve ticked off ${esc(known.map(k=>EXT[k]).join(', '))}. <button class="linkb" data-exreset="1">Explain everything again</button></p>` : ''}</div>
    <div class="card"><div class="lmh"><span>Guided bet</span></div><p class="muted small" style="margin:0 0 12px">Three steps on a real game: tap a price, choose a stake, place it. It’s a normal play-money bet.</p>
      <button class="btn" data-exguide="go">Guide me through a bet</button></div>
    <button class="linkbtn" data-exagain="1" style="margin-top:14px">Show the first-time question again</button>`;
}

// ---- taps ----
async function exClick(t){
  const d = t.dataset;
  if (d.exq){ EX.askPick = d.exq; document.querySelectorAll('#xIntro [data-exq]').forEach(b=>{ const on = b.dataset.exq===d.exq; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); }); return true; }
  if (d.exgo){ exAnswer(); return true; }
  if (d.exno){ closeDlg(); exPlace(); return true; }
  if (d.exadd){ const o = S.byId.get(Number(d.exadd)); closeDlg(); if (o && !S.slip.some(x=>x.id===o.id)) pickTap(o);
    if (EX.guide && S.slip.length){ EX.guide.step = 2; $('#slip').classList.add('open'); syncSlip(); render(); } return true; }
  if (d.exknown){ EX.known.add(d.exknown); exSave(); const o = S.byId.get(EX.sheet); if (o) exOpen(o); return true; }
  if (d.exforget){ EX.known.delete(d.exforget); exSave(); const o = S.byId.get(EX.sheet); if (o) exOpen(o); return true; }
  if (d.exoff){ EX.on = false; exSave(); render(); toast('Explanations are off. Turn them back on in Profile → Explain the bets.', ()=>{ EX.on = true; exSave(); render(); }); return true; }
  if (d.exsw){ EX.on = !EX.on; exSave(); render(); return true; }
  if (d.exreset){ EX.known.clear(); exSave(); render(); toast('Every kind of bet will be explained again'); return true; }
  if (d.exagain){ exAsk(false, ()=>{}); return true; }
  if (d.exguide==='go'){ exGuideStart(); return true; }
  if (d.exguide==='no'){ closeDlg(); store.set('betsim_guide', 'no'); return true; }
  if (d.exguide==='leave'){ exGuideEnd('left'); render(); return true; }
  if (d.exguide==='next'){ if (EX.guide) EX.guide.step = 3; exSlipGuide(); $('#placeBtn')?.scrollIntoView({ block:'end', behavior: reduced ? 'auto' : 'smooth' }); return true; }
  return false;
}

