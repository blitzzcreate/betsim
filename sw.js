// BetSim service worker: keeps the app shell and fonts on the phone, and shows reminders sent by the server (kickoff, bet settled, new lines).
// Odds, bets and scores (Supabase, ESPN) are never cached here: they always come from the network.
const CACHE = 'betsim-shell-v2';
// the first visit happens before this worker is running, so the shell is stored as soon as it installs
const SHELL = ['./', 'supabase.js', 'manifest.webmanifest', 'icons/icon-192.png'];
self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(SHELL.map(f => {
    const u = new URL(f, self.registration.scope).href;
    return fetch(u, { cache: 'no-cache' }).then(res => res.ok ? c.put(u, res) : null).catch(() => null);
  }))));
});
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('betsim-shell-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

const keep = res => res && (res.ok || res.type === 'opaque');
// the page: the latest from the site, so a new version shows up straight away (usually a quick "not modified" check).
// If the site is slow (2.5 s) or unreachable, the copy on the phone is shown instead; if a newer page arrives after that,
// it is stored and the open app is told, so it reloads into it the next time it is brought back.
async function shell(e){
  const c = await caches.open(CACHE), key = self.registration.scope, hit = await c.match(key), old = hit?.clone();
  let late = false;
  const net = fetch(key, { cache: 'no-cache' }).then(async res => {
    if (!res.ok) return res;
    if (late && old){
      const [a, b] = await Promise.all([old.text(), res.clone().text()]);
      if (a !== b){
        await c.put(key, res.clone());
        for (const w of await self.clients.matchAll({ type: 'window' })) w.postMessage({ type: 'update' });
      }
    } else await c.put(key, res.clone());
    return res;
  });
  if (!hit) return net.catch(() => fetch(e.request));
  const slow = new Promise(res => setTimeout(() => { late = true; res(null); }, 2500));
  const first = await Promise.race([net.catch(() => null), slow]);
  if (first && first.ok) return first;
  late = true; e.waitUntil(net.catch(() => {}));
  return hit;
}
// scripts, icons and the font stylesheet: the stored copy at once, refreshed in the background
async function swr(e, req){
  const c = await caches.open(CACHE), hit = await c.match(req);
  const net = fetch(req, { cache: 'no-cache' }).then(async res => { if (keep(res)) await c.put(req, res.clone()); return res; });
  if (hit){ e.waitUntil(net.catch(() => {})); return hit; }
  return net;
}
// font files never change at a given address
async function once(req){
  const c = await caches.open(CACHE), hit = await c.match(req);
  if (hit) return hit;
  const res = await fetch(req); if (keep(res)) await c.put(req, res.clone()); return res;
}
self.addEventListener('fetch', e => {
  const r = e.request; if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (u.origin === self.location.origin){
    if (r.mode === 'navigate' && u.href.startsWith(self.registration.scope) && /\/(index\.html)?$/.test(u.pathname)) return e.respondWith(shell(e));
    if (/\.(js|png|svg|ico|webmanifest)$/.test(u.pathname) && !u.pathname.endsWith('/sw.js')) return e.respondWith(swr(e, r));
    return;
  }
  if (u.hostname === 'fonts.gstatic.com') return e.respondWith(once(r));
  if (u.hostname === 'fonts.googleapis.com') return e.respondWith(swr(e, r));
});

self.addEventListener('push', e => {
  let d = {};
  try { d = e.data.json(); } catch { d = { title: 'BetSim', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'BetSim', {
    body: d.body || '', icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', data: { url: d.url || './' }
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = e.notification.data?.url || './';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const open = list.find(c => c.url.startsWith(self.registration.scope));
    return open ? open.focus() : self.clients.openWindow(url);
  }));
});
