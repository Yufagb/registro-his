// Comprobaciones compartidas de los PDF generados (pruebas de unidad y de navegador).
import assert from 'node:assert/strict';

// La tabla xref debe apuntar al inicio real de cada objeto: si no, el visor da el archivo por dañado.
export function xrefCorrecta(t) {
  const xref = +t.match(/startxref\s+(\d+)/)[1];
  assert.equal(t.slice(xref, xref + 4), 'xref');
  const entradas = [...t.slice(xref).matchAll(/^(\d{10}) 00000 n/gm)];
  assert.ok(entradas.length >= 6);
  entradas.forEach((m, i) => assert.ok(t.slice(+m[1]).startsWith(`${i + 1} 0 obj`), `objeto ${i + 1}`));
}
