// Service worker del Registro HIS: precache de toda la app, caché primero.
// VERSION y CAMBIOS deben ser iguales a js/version.js (lo verifica tests/unit/sw.test.mjs).
const VERSION = '2026.12.11';
const CAMBIOS = 'Trabajo en equipo: cada persona entra con su usuario, y los pacientes y las HIS se comparten cifrados, con el nombre de quien registró cada una.';
// BUILD: la publicación (GitHub Pages) reemplaza 'dev' por el commit con tools/sellar_build.mjs.
// Así cada publicación es un worker nuevo con su propia caché, aunque se olvide subir VERSION.
const BUILD = 'dev';
const CACHE = `his-${VERSION}-${BUILD}`;

// Todos los archivos de web/ (salvo este). La prueba unitaria compara con el disco.
const PRECACHE = [
  './',
  './index.html',
  './LEEME.html',
  './manifest.webmanifest',
  './css/app.css',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './js/codigos.js',
  './js/db.js',
  './js/dosis.js',
  './js/edad.js',
  './js/equipo-clave.js',
  './js/equipo-config.js',
  './js/equipo-cuentas.js',
  './js/equipo-firebase.js',
  './js/equipo-recursos.js',
  './js/equipo-union.js',
  './js/equipo.js',
  './js/excel-his.js',
  './js/exportar.js',
  './js/fecha.js',
  './js/gestacion.js',
  './js/historial.js',
  './js/instalador.js',
  './js/nube-cifrado.js',
  './js/nube-github.js',
  './js/nube-partes.js',
  './js/nube.js',
  './js/padron.js',
  './js/pdf-escritor.js',
  './js/pdf-his.js',
  './js/store.js',
  './js/tema-inicio.js',
  './js/version.js',
  './js/ui/app.js',
  './js/ui/atenciones.js',
  './js/ui/clinica.js',
  './js/ui/equipo.js',
  './js/ui/exportar.js',
  './js/ui/historial.js',
  './js/ui/instalar.js',
  './js/ui/manual.js',
  './js/ui/nube.js',
  './js/ui/pacientes.js',
  './js/ui/respaldo.js',
  './js/ui/tema.js',
  './lib/cie10.js',
  './lib/cpms.js',
  './lib/jszip.min.js',
  './lib/plantilla.js',
  './lib/xlsx.mini.min.js',
];

self.addEventListener('install', (e) => {
  // Sin skipWaiting: la versión nueva espera hasta que se pulse "Actualizar".
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE.map((u) => new Request(u, { cache: 'reload' })))));
});

self.addEventListener('activate', (e) => {
  // Borra solo cachés propias (his-*) de otras versiones o publicaciones. Nunca toca IndexedDB.
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k.startsWith('his-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (e) => {
  if (e.data === 'activar') self.skipWaiting();
  else if (e.data === 'version' && e.ports && e.ports[0]) e.ports[0].postMessage({ VERSION, CAMBIOS, BUILD });
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== new URL(self.location.href).origin) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const enCache = await c.match(req, { ignoreSearch: true });
    if (enCache) return enCache;
    try {
      return await fetch(req);
    } catch (err) {
      if (req.mode === 'navigate') {
        const inicio = await c.match('./index.html');
        if (inicio) return inicio;
      }
      throw err;
    }
  })());
});
