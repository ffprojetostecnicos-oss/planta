// Mude este número a cada nova versão do index.html para forçar a atualização.
const V = 'planta-v10', FONTS = 'planta-fontes';
const SHELL = ['./', 'index.html', 'sync.js', 'exportar.js', 'trena.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(V).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k !== V && k !== FONTS).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);

  // Fontes do Google: usa a cópia guardada e atualiza em segundo plano.
  if (u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com' || (u.hostname === 'www.gstatic.com' && u.pathname.startsWith('/firebasejs/'))) {
    e.respondWith(caches.open(FONTS).then(async c => {
      const hit = await c.match(r);
      const net = fetch(r).then(x => { c.put(r, x.clone()); return x; }).catch(() => hit);
      return hit || net;
    }));
    return;
  }
  if (u.origin !== location.origin) return;

  // Páginas: abre na hora a cópia guardada (funciona sem sinal) e atualiza em segundo plano.
  if (r.mode === 'navigate') {
    e.respondWith(caches.open(V).then(async c => {
      const hit = await c.match('index.html');
      const net = fetch(r.url, { cache: 'no-cache' }).then(x => { if (x.ok) c.put('index.html', x.clone()); return x; }).catch(() => hit);
      return hit || net;
    }));
    return;
  }
  e.respondWith(caches.match(r).then(m => m || fetch(r)));
});
