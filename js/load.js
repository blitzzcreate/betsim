'use strict';
// Parts of the app that aren't needed at start-up are fetched the first time they are used:
//   stats: My Bets' Graphs, Insights and Cash outs screens    room: the watch room
//   lab, labrule: the Strategy Lab and its plain-words reader
// Their addresses are on the page (index.html, id="parts"), so they carry the same version as everything else.
const PARTS = JSON.parse(document.getElementById('parts').textContent), partP = {}, partDone = new Set(), partWait = new Set();
const partIn = name => partDone.has(name);
const loadPart = name => partP[name] ??= new Promise((ok, no)=>{
  const s = document.createElement('script'); s.src = PARTS[name];
  s.onload = () => { partDone.add(name); ok(); };
  s.onerror = () => { s.remove(); delete partP[name]; no(new Error('Could not load '+PARTS[name])); };   // the next use tries again
  document.head.append(s);
});
// for render(): the screen when its part is here, else a placeholder that is redrawn once the part has arrived
function partOr(name, draw){
  if (partIn(name)) return draw();
  if (!partWait.has(name)){
    partWait.add(name); const shown = () => document.querySelector(`#view [data-part="${name}"]`);
    loadPart(name).then(()=>{ partWait.delete(name); if (shown()) render(); }, ()=>{
      const el = shown()?.querySelector('small'); if (el) el.textContent = 'Couldn’t load this screen. Trying again…';
      setTimeout(()=>{ partWait.delete(name); if (shown()) render(); }, 5000); });
  }
  return `<div data-part="${name}">${bones('cards', 'Loading…')}</div>`;
}
// for route(): the first watch room; skipped if the player has moved on while it loaded
async function roomFirst(id){
  const at = location.hash;
  try { await loadPart('room'); } catch { if (location.hash!==at) return; toast('Couldn’t open the watch room. Check your connection.'); RM.inApp = false; history.replaceState(null, '', location.pathname); return route(); }
  if (location.hash===at) return roomOpen(id);
}
