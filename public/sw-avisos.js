// O service worker dos alertas da app Google Ads (página Definições): mostra as notificações push que o worker manda
// (lib/avisos/avisar.ts) e, ao carregar numa, abre a página do alerta. Só trata de push: não guarda nada em cache.
// Igual ao da yourbox-next (public/sw-avisos.js), com os caminhos desta app.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d = {};
  try {
    d = e.data ? e.data.json() : {};
  } catch {
    d = { titulo: 'Google Ads', corpo: e.data ? e.data.text() : '' };
  }
  e.waitUntil(
    self.registration.showNotification(d.titulo || 'Google Ads', {
      body: d.corpo || '',
      tag: d.tag || undefined,
      renotify: !!d.tag,
      requireInteraction: true,
      icon: '/favicon.png',
      badge: '/favicon.png',
      data: { url: d.url || '/conversoes' },
    }),
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/conversoes';
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((janelas) => {
      for (const j of janelas) if (new URL(j.url).pathname === url && 'focus' in j) return j.focus();
      return self.clients.openWindow(url);
    }),
  );
});
