// Sella web/sw.js con la publicación (el commit corto): reemplaza el marcador
//   const BUILD = 'dev';
// por const BUILD = '<publicación>';. Así cada publicación tiene un worker y una caché nuevos.
// Uso: node tools/sellar_build.mjs web/sw.js <publicación>
// Falla (código 1) si el marcador no aparece exactamente una vez o la publicación no es válida.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { normalize } from 'node:path';

const MARCADOR = "const BUILD = 'dev';";

export function sellar(fuente, build) {
  if (typeof build !== 'string' || build === 'dev' || !/^[0-9A-Za-z._-]{1,40}$/.test(build)) {
    throw new Error(`publicación no válida: ${JSON.stringify(build)}`);
  }
  const veces = fuente.split(MARCADOR).length - 1;
  if (veces !== 1) throw new Error(`el marcador ${MARCADOR} aparece ${veces} veces (debe ser 1)`);
  return fuente.replace(MARCADOR, `const BUILD = '${build}';`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === normalize(process.argv[1])) {
  const [archivo, build] = process.argv.slice(2);
  try {
    if (!archivo) throw new Error('uso: node tools/sellar_build.mjs web/sw.js <publicación>');
    writeFileSync(archivo, sellar(readFileSync(archivo, 'utf8'), build));
    console.log(`${archivo} sellado con ${build}`);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
