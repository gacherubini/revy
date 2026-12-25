// Dashboard service worker: receives push (ops/operacao/push.mjs), opens the right page on click and keeps the dashboard to
// open fast from far (sw-cache.js: HTML opens from stored and updates behind, what has `?v=` comes from stored,
// and /entrar and /sair erase all the person's). The server puts the `?v=` of sw-cache.js here: changing it changes
// this file, and the browser installs the new worker.
importScripts('/sw-cache.js');

// /api never goes through here (sw-cache.js lets it pass): goes straight to network, without waking the worker. Going through it, a
// keepalive POST from a leaving page (delete and leave before Undo) sometimes did not even go out: with the machine busy,
// Chrome discarded it with the page. addRoutes is Chrome 123+; on others, the fetch below keeps letting it pass.
self.addEventListener('install', evento => {
  if (evento.addRoutes && typeof URLPattern === 'function') evento.waitUntil(evento.addRoutes({ condition: { urlPattern: new URLPattern({ pathname: '/api/*' }) }, source: 'network' }).catch(() => {}));
  self.skipWaiting();
});
self.addEventListener('activate', evento => evento.waitUntil(self.painelCache.ativar(caches).then(() => self.clients.claim())));
// Who leaves stops getting notices in this browser. On re-entering, the page subscribes again (push.js).
const semAvisos = async () => { try { await (await self.registration.pushManager.getSubscription())?.unsubscribe(); } catch { /* without push here */ } };
self.addEventListener('fetch', evento => {
  if (evento.request.mode === 'navigate' && evento.request.method === 'POST' && new URL(evento.request.url).pathname === '/sair') evento.waitUntil(semAvisos());
  const resposta = self.painelCache.responder(evento.request, { caches, fetch, origem: self.location.origin, depois: p => evento.waitUntil(p) });
  if (resposta) evento.respondWith(resposta);
});

// The page warns the dashboard version the server just said (and the bar screens, to fetch behind).
self.addEventListener('message', evento => evento.waitUntil(self.painelCache.receber(evento.data, { caches, fetch, origem: self.location.origin })));

// Tapping the notice only opens a screen of the dashboard itself: `//other.site` also starts with a slash.
function telaDoPainel(url) {
  try {
    const u = new URL(url, self.location.origin);
    if (typeof url === 'string' && url.startsWith('/') && u.origin === self.location.origin) return u.pathname + u.search + u.hash;
  } catch { /* crooked address */ }
  return '/conversa';
}

self.addEventListener('push', evento => {
  let aviso = {};
  try { aviso = evento.data?.json() ?? {}; } catch { /* push without readable body: generic notice */ }
  const titulo = typeof aviso.titulo === 'string' && aviso.titulo ? aviso.titulo : 'Revy Agents';
  const opcoes = {
    body: typeof aviso.corpo === 'string' ? aviso.corpo : '',
    tag: typeof aviso.tag === 'string' ? aviso.tag : undefined,
    // Agent notice (ops/operacao/aviso-de-agente.mjs): the agent face; the rest, the dashboard icon.
    icon: typeof aviso.icone === 'string' && /^\/personagens\/[a-z]+-rosto\.png$/.test(aviso.icone) ? aviso.icone : '/icone-192.png',
    badge: '/icone-192.png',
    data: { url: telaDoPainel(aviso.url) },
  };
  // The button only appears where the system accepts (Android and desktop); on iPhone tapping the notification does the same.
  if (aviso.verMais === true) opcoes.actions = [{ action: 'ver', title: 'Ver mais' }];
  evento.waitUntil(self.registration.showNotification(titulo, opcoes));
});

self.addEventListener('notificationclick', evento => {
  evento.notification.close();
  const url = telaDoPainel(evento.notification.data?.url);
  evento.waitUntil((async () => {
    const abertas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const mesma = abertas.find(c => new URL(c.url).pathname === new URL(url, self.location.origin).pathname);
    if (mesma) { await mesma.focus(); return mesma.navigate(url); }
    return self.clients.openWindow(url);
  })());
});
