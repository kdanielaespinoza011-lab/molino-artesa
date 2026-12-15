/* ARTESA · Control de Molino — service worker
   Guarda la página en el celular para que abra sin internet. Lo que se
   registra se guarda y se reenvía solo desde la propia página (ver
   Cola, en index.html): este archivo no toca esos datos, solo sirve la
   app y sus archivos cuando no hay señal. */
const VERSION = 'molino-2026-12-15';
const CACHE = VERSION;
const BASICOS = [
  './', './index.html', './manifest.webmanifest',
  './icono-192.png', './icono-512.png', './icono-maskable-512.png', './icono-180.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(BASICOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(nombres => Promise.all(
      nombres.filter(n => n.indexOf('molino-') === 0 && n !== CACHE).map(n => caches.delete(n))
    )).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;             // los envíos a la hoja van directo a la red
  const url = new URL(req.url);

  if (url.origin !== self.location.origin) {
    // Fuentes de Google: red primero, y si no hay, lo que haya en caché.
    if (/fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) {
      e.respondWith(
        fetch(req).then(resp => {
          const copia = resp.clone();
          caches.open(CACHE).then(c => c.put(req, copia));
          return resp;
        }).catch(() => caches.match(req))
      );
    }
    return;
  }

  const clave = req.mode === 'navigate' ? './index.html' : req.url.replace(self.location.origin + '/', './');
  e.respondWith(
    caches.match(clave).then(cacheado => {
      const red = fetch(req).then(resp => {
        if (resp && resp.ok) caches.open(CACHE).then(c => c.put(clave, resp.clone()));
        return resp;
      }).catch(() => cacheado);
      return cacheado || red;
    })
  );
});
