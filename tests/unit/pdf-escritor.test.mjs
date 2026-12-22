import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anchoTexto, aWinAnsi, crearPdf } from '../../web/js/pdf-escritor.js';
import { xrefCorrecta } from '../ayuda/pdf.mjs';

const latin1 = (b) => new TextDecoder('latin1').decode(b);

test('anchoTexto usa las medidas de Helvetica', () => {
  assert.equal(anchoTexto('A', 10, false), 6.67);
  assert.equal(anchoTexto('A', 10, true), 7.22);
  assert.equal(anchoTexto('Ññ', 10, false), anchoTexto('Nn', 10, false));
  assert.equal(anchoTexto('', 10, false), 0);
});

test('aWinAnsi conserva tildes y cambia lo desconocido por ?', () => {
  assert.equal(aWinAnsi('Ñandú – “a”'), 'Ñandú \x96 \x93a\x94');
  assert.equal(aWinAnsi('a😀b'), 'a?b');
  assert.equal(aWinAnsi('a\tb'), 'a b');
});

test('un PDF de dos páginas es válido y trae el texto', async () => {
  const pdf = crearPdf();
  pdf.pagina(595.28, 841.89).texto('Hola (mundo) \\ ñ', 50, 50, { tam: 10 });
  pdf.pagina(595.28, 841.89).rect(10, 10, 20, 20, 0.85);
  const t = latin1(await pdf.bytes({ comprimir: false }));
  assert.ok(t.startsWith('%PDF-1.4'));
  assert.match(t, /\/Count 2/);
  assert.match(t, /\/MediaBox \[0 0 595\.28 841\.89\]/);
  assert.ok(t.includes('(Hola \\(mundo\\) \\\\ \xF1) Tj'));
  assert.match(t, /%%EOF\s*$/);
  xrefCorrecta(t);
});

test('el origen está arriba a la izquierda', async () => {
  const pdf = crearPdf();
  const pg = pdf.pagina(600, 800);
  pg.rect(10, 20, 30, 40, 0.5);
  pg.texto('x', 10, 100, { tam: 8, negrita: true });
  const t = latin1(await pdf.bytes({ comprimir: false }));
  assert.ok(t.includes('10 740 30 40 re'), 'el rectángulo baja desde y=20');
  assert.ok(t.includes('/F2 8 Tf'));
  assert.ok(t.includes('1 0 0 1 10 700 Tm'));
});

test('texto girado 90 grados y recorte', async () => {
  const pdf = crearPdf();
  const pg = pdf.pagina(600, 800);
  pg.recortar(0, 0, 100, 100, () => pg.texto('x', 50, 50, { tam: 8, rot: 90 }));
  const t = latin1(await pdf.bytes({ comprimir: false }));
  assert.ok(t.includes('0 1 -1 0 50 750 Tm'));
  assert.match(t, /q\n0 700 100 100 re W n\n[\s\S]*Q\n/);
});

test('comprimido pesa menos y sigue siendo PDF', async () => {
  const pdf = crearPdf();
  const pg = pdf.pagina(595.28, 841.89);
  for (let i = 0; i < 200; i++) pg.linea(0, i, 500, i, 0.5);
  const a = await pdf.bytes({ comprimir: false });
  const b = await pdf.bytes();
  assert.ok(b.length < a.length / 2);
  const t = latin1(b);
  assert.ok(t.includes('/FlateDecode'));
  xrefCorrecta(t);
});

test('las tildes escritas en dos piezas (letra + acento) salen como la letra con tilde', () => {
  assert.equal(aWinAnsi('Jose\u0301 Nun\u0303ez'), 'José Nuñez');
  assert.equal(anchoTexto('e\u0301', 10, false), anchoTexto('é', 10, false));
});
