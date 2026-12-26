// Servidor estático mínimo para web/ (pruebas e2e y `npm run serve`).
// setBuild(n) sella sw.js con la publicación "e2e-n" igual que la publicación real
// (tools/sellar_build.mjs): cambia BUILD, la caché y los bytes, y el navegador detecta un worker nuevo.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, normalize, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sellar } from '../../tools/sellar_build.mjs';

const RAIZ = fileURLToPath(new URL('../../web/', import.meta.url));

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

// base: prefijo opcional ('/registro-his/') como en GitHub Pages; fuera de él responde 404.
// reemplazos: { '/ruta': 'contenido' } para servir otra versión de un archivo (p. ej. la configuración).
export function iniciarServidor({ puerto = 8790, base = '/', reemplazos = {} } = {}) {
  let build = 0;
  const srv = createServer(async (req, res) => {
    try {
      let ruta = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (!ruta.startsWith(base)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('no encontrado');
        return;
      }
      ruta = '/' + ruta.slice(base.length);
      if (ruta.endsWith('/')) ruta += 'index.html';
      const archivo = normalize(join(RAIZ, ruta));
      if (!archivo.startsWith(normalize(RAIZ)) || archivo.split(sep).includes('..')) {
        res.writeHead(403).end();
        return;
      }
      let cuerpo = ruta in reemplazos ? Buffer.from(reemplazos[ruta]) : await readFile(archivo);
      if (ruta === '/sw.js' && build) cuerpo = Buffer.from(sellar(cuerpo.toString('utf8'), `e2e-${build}`));
      res.writeHead(200, {
        'Content-Type': TIPOS[extname(archivo)] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
      });
      res.end(cuerpo);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('no encontrado');
    }
  });
  return new Promise((ok, mal) => {
    srv.once('error', mal);
    srv.listen(puerto, '127.0.0.1', () => {
      const p = srv.address().port;
      ok({
        url: `http://localhost:${p}${base}`,
        setBuild: (n) => { build = n; },
        cerrar: () => new Promise((fin) => { srv.closeAllConnections?.(); srv.close(() => fin()); }),
      });
    });
  });
}

// `node tests/e2e/servidor.mjs [puerto]`
if (process.argv[1] && fileURLToPath(import.meta.url) === normalize(process.argv[1])) {
  const s = await iniciarServidor({ puerto: Number(process.argv[2]) || 8790 });
  console.log(`Sirviendo web/ en ${s.url}`);
}
