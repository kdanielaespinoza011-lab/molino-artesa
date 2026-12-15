/* ==================================================================
   CONTROL DE MOLINO · ARTESA — service worker de la app instalada
   · Guarda la app en el celular para que abra sin internet.
   · Cuando vuelve la conexión, envía a la hoja los registros que
     quedaron en el celular, aunque la app esté cerrada (Android).
   Si cambia index.html, suba también este archivo con otra VERSION.
   ================================================================== */
// Nombre distinto al del programa anterior, para que el celular no use su copia vieja.
const VERSION = 'molino-app-2026-12-15';
const FUENTES = 'molino-fuentes';
const BASICOS = ['./', './index.html', './config.js', './manifest.webmanifest', './icono-192.png', './icono-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(BASICOS.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith('molino-') && k !== VERSION && k !== FUENTES).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// La app abre al instante con lo guardado y se actualiza por detrás.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    const nav = req.mode === 'navigate';
    const clave = nav ? './index.html' : req;
    const red = caches.open(VERSION)
      .then(c => fetch(req, nav ? { cache: 'no-store' } : undefined).then(r => (r && r.ok ? c.put(clave, r.clone()).then(() => r) : r)))
      .catch(() => null);
    e.waitUntil(red.then(() => undefined));
    e.respondWith(caches.match(clave, { ignoreSearch: nav })
      .then(g => g || red.then(r => r || caches.match('./')))
      .then(r => r || new Response('Sin conexión', { status: 503 })));
    return;
  }
  if (url.host === 'fonts.googleapis.com' || url.host === 'fonts.gstatic.com') {
    e.respondWith(caches.open(FUENTES).then(async c => {
      const guardado = await c.match(req);
      if (guardado) return guardado;
      try { const r = await fetch(req); c.put(req, r.clone()); return r; }
      catch (err) { return new Response('', { status: 200, headers: { 'Content-Type': url.host === 'fonts.googleapis.com' ? 'text/css' : 'font/woff2' } }); }
    }));
  }
});

/* ---------------- Envío en segundo plano ---------------- */
self.addEventListener('sync', e => {
  if (e.tag === 'molino-enviar') e.waitUntil(enviarCola());
});
// Al tocar el aviso de la alarma se abre (o se trae al frente) la app.
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    const c = cs.find(x => 'focus' in x);
    return c ? c.focus() : self.clients.openWindow('./');
  }));
});
self.addEventListener('message', e => {
  if (e.data && e.data.tipo === 'enviar') e.waitUntil(enviarCola().catch(() => {}));
});

function abrirBase() {
  return new Promise((res, rej) => {
    const rq = indexedDB.open('artesa-molino', 1);
    rq.onupgradeneeded = () => {
      const db = rq.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      if (!db.objectStoreNames.contains('cola')) db.createObjectStore('cola', { keyPath: 'cola_id' });
      if (!db.objectStoreNames.contains('enviados')) db.createObjectStore('enviados', { keyPath: 'cola_id' });
    };
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
}
function hacer(db, store, modo, fn) {
  return new Promise((res, rej) => {
    let salida;
    const t = db.transaction(store, modo);
    const r = fn(t.objectStore(store));
    if (r) r.onsuccess = () => { salida = r.result; };
    t.oncomplete = () => res(salida);
    t.onerror = () => rej(t.error);
  });
}
const igual = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
function datos(it) {
  const x = { cola_id: it.cola_id, accion: it.accion, hecho_en: it.hecho_en, usuario: it.usuario };
  ['hoja', 'fila', 'id', 'cambios', 'motivo', 'nueva', 'pasta', 'carga'].forEach(k => { if (it[k] !== undefined) x[k] = it[k]; });
  return x;
}
let enviando = null;
function enviarCola() {
  if (!enviando) enviando = enviarCola_().finally(() => { enviando = null; });
  return enviando;
}
async function enviarCola_() {
  const db = await abrirBase();
  const servicio = await hacer(db, 'kv', 'readonly', st => st.get('servicio'));
  const eq = await hacer(db, 'kv', 'readonly', st => st.get('equipo'));
  const u = await hacer(db, 'kv', 'readonly', st => st.get('usuario'));
  if (!servicio || !eq || !eq.llave || !u) return;
  let cola = ((await hacer(db, 'cola', 'readonly', st => st.getAll())) || [])
    .filter(x => x.estado !== 'error' && igual(x.usuario, u.usuario))
    .sort((a, b) => (a.orden || 0) - (b.orden || 0));
  let n = 0;
  while (cola.length) {
    const lote = cola.slice(0, 20); cola = cola.slice(20);
    const r = await fetch(servicio, {
      method: 'POST', redirect: 'follow', cache: 'no-store', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ accion: 'sincronizar', dispositivo: eq.id, llave: eq.llave, agente: 'segundo plano', lote: lote.map(datos) })
    });
    const j = await r.json();
    if (!j.ok) { if (j.codigo === 'EQUIPO') return; throw new Error(j.error || 'Error del servidor'); }
    for (const res of (j.resultados || [])) {
      const it = lote.find(x => x.cola_id === res.cola_id);
      if (!it) continue;
      if (res.ok) {
        it.estado = 'enviado'; it.enviado_en = new Date().toISOString();
        await hacer(db, 'enviados', 'readwrite', st => st.put(it));
        await hacer(db, 'cola', 'readwrite', st => st.delete(it.cola_id));
        n++;
      } else {
        it.estado = 'error'; it.error = res.error || 'No se pudo guardar.'; it.intentos = (it.intentos || 0) + 1;
        await hacer(db, 'cola', 'readwrite', st => st.put(it));
      }
    }
  }
  if (n) await hacer(db, 'kv', 'readwrite', st => st.put(new Date().toISOString(), 'ultimoEnvio'));
  const clientes = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  clientes.forEach(c => c.postMessage({ tipo: 'enviados', n: n }));
}
