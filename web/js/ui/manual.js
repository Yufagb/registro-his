// Manual clínico enlazado por CIE-10, con la fe de erratas por delante, y buscador en la pestaña "Manual".
// El PDF se abre desde un blob: creado una vez por sesión con el ArrayBuffer guardado (nada de red).
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const plano = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const codigo = (s) => String(s ?? '').replace(/\s+/g, '').toUpperCase();
const esUrl = (s) => /^https?:\/\//i.test(s);
const MAX_RESULTADOS = 50;

export async function iniciarManual({ store }) {
  let paginas = [];   // índice en caché: [{pagina, tema, cie, texto, erratas}]
  let porCodigo = new Map();
  let pdfUrl = null;  // blob: del manual, creado una sola vez por sesión (y al cambiar el instalador)

  const altas = (p) => (p.erratas || []).filter((e) => String(e.gravedad).toUpperCase() === 'ALTA');
  const pagina = (n) => paginas.find((p) => p.pagina === n);

  async function cargar() {
    const idx = await store.archivos.get('manual-indice');
    paginas = idx && Array.isArray(idx.paginas)
      ? idx.paginas.filter((p) => p && Number.isInteger(p.pagina)) : [];
    porCodigo = new Map();
    for (const p of paginas) for (const c of p.cie || []) {
      const k = codigo(c);
      if (!porCodigo.has(k)) porCodigo.set(k, []);
      porCodigo.get(k).push(p.pagina);
    }
    if (pdfUrl) { URL.revokeObjectURL(pdfUrl); pdfUrl = null; }
    pintarBuscador();
    document.dispatchEvent(new CustomEvent('his:manual-cambio'));
  }

  const paginasPara = (cod) => [...(porCodigo.get(codigo(cod)) || [])];

  async function urlPdf() {
    if (!pdfUrl) {
      const buf = await store.archivos.get('manual.pdf');
      if (!buf) return null;
      pdfUrl = URL.createObjectURL(new Blob([buf], { type: 'application/pdf' }));
    }
    return pdfUrl;
  }
  async function abrirPdf(n) {
    const url = await urlPdf();
    if (url) window.open(`${url}#page=${n}`, '_blank');
  }

  // ---------- panel de fe de erratas ----------
  const dlg = document.createElement('dialog');
  dlg.id = 'manDlg';
  document.body.appendChild(dlg);

  function erratasHtml(p) {
    if (!(p.erratas || []).length) return '';
    const orden = { ALTA: 0, MEDIA: 1, BAJA: 2 };
    const lista = [...p.erratas].sort((a, b) => (orden[String(a.gravedad).toUpperCase()] ?? 3) - (orden[String(b.gravedad).toUpperCase()] ?? 3));
    return `<h3>Fe de erratas de esta página</h3>` + lista.map((e) => {
      const g = String(e.gravedad || '').toUpperCase();
      const f = e.fuente ? (esUrl(e.fuente) ? `<a href="${esc(e.fuente)}" target="_blank" rel="noopener noreferrer">${esc(e.fuente)}</a>` : esc(e.fuente)) : '—';
      return `<div class="errata ${g === 'ALTA' ? 'alta' : ''}"><b>${esc(g || 'SIN GRAVEDAD')}</b>${e.estado ? ` · ${esc(e.estado)}` : ''}
        <div>El manual dice: ${esc(e.dice)}</div>
        <div><b>Corrección:</b> ${esc(e.correccion) || '—'}</div>
        <div class="hint">Fuente: ${f}</div></div>`;
    }).join('');
  }

  // conjunto: todas las páginas del código (la abierta incluida); se conserva al navegar entre ellas.
  function panel(n, conjunto = [n]) {
    const otras = conjunto.filter((o) => o !== n);
    const p = pagina(n);
    if (!p) return;
    dlg.innerHTML = `<div class="dh"><b>Manual · página ${n}${p.tema ? ' · ' + esc(p.tema) : ''}</b></div>
      <div class="db">${erratasHtml(p)}
        ${otras.length ? `<p class="hint">Otras páginas con este código: ${otras.map((o) => `<button class="btn sm" data-pag="${o}" type="button">p. ${o}</button>`).join(' ')}</p>` : ''}</div>
      <div class="df"><button class="btn" data-cerrar type="button">Cerrar</button><button class="btn pri" data-abrir type="button">Abrir página</button></div>`;
    dlg.querySelector('[data-cerrar]').onclick = () => dlg.close();
    dlg.querySelector('[data-abrir]').onclick = () => { abrirPdf(n); };
    dlg.querySelectorAll('[data-pag]').forEach((b) => { b.onclick = () => abrirPagina(+b.dataset.pag, conjunto); });
    if (!dlg.open) dlg.showModal();
  }

  // Con errata: primero el panel. Sin errata: abre directo.
  function abrirPagina(n, conjunto = [n]) {
    const p = pagina(n);
    if (!p) return;
    if ((p.erratas || []).length || conjunto.length > 1) panel(n, conjunto);
    else abrirPdf(n);
  }

  // Botón "📖 Manual p. N" para un código de diagnóstico (o null si el manual no lo trae).
  function botonPara(cod) {
    const ps = paginasPara(cod);
    if (!ps.length) return null;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn sm man-btn';
    b.textContent = `📖 Manual p. ${ps[0]}`;
    b.onmousedown = (e) => e.preventDefault();
    b.onclick = () => {
      abrirPagina(ps[0], ps);
    };
    return b;
  }

  // ---------- buscador ----------
  function pintarBuscador() {
    const raiz = $('panel-manual');
    if (!raiz) return;
    if (!paginas.length) {
      raiz.innerHTML = '<section class="card"><h2>Manual</h2><p class="hint">Carga el instalador para tener el manual en esta computadora.</p></section>';
      return;
    }
    const previo = $('manBuscar') ? $('manBuscar').value : '';
    raiz.innerHTML = `<section class="card"><h2>Manual</h2>
      <input id="manBuscar" type="search" placeholder="Buscar una palabra en el manual" autocomplete="off" style="width:100%;max-width:420px">
      <p class="hint">Las páginas con “⚠ Revisar” tienen una fe de erratas de gravedad ALTA: se muestra antes de abrir la página.</p>
      <div id="manResultados"></div></section>`;
    $('manBuscar').value = previo;
    $('manBuscar').oninput = buscar;
    $('manResultados').onclick = (e) => {
      const r = e.target.closest('.res'); if (r) abrirPagina(+r.dataset.pag);
    };
    $('manResultados').onkeydown = (e) => {
      const r = e.target.closest && e.target.closest('.res');
      if (r && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); abrirPagina(+r.dataset.pag); }
    };
    buscar();
  }

  function buscar() {
    const q = plano($('manBuscar').value).split(/\s+/).filter(Boolean);
    const cont = $('manResultados');
    if (!q.length) { cont.innerHTML = ''; return; }
    const hallados = [];
    for (const p of paginas) {
      const t = plano(`${p.tema} ${(p.cie || []).join(' ')} ${p.texto}`);
      if (q.every((w) => t.includes(w))) hallados.push(p);
    }
    if (!hallados.length) { cont.innerHTML = '<p class="hint">Sin resultados.</p>'; return; }
    cont.innerHTML = hallados.slice(0, MAX_RESULTADOS).map((p) => {
      const t = String(p.texto || ''), tp = plano(t);
      const i = Math.max(0, tp.indexOf(q[0]));
      const frag = (i > 40 ? '…' : '') + t.slice(Math.max(0, i - 40), i + 100) + '…';
      return `<div class="res" data-pag="${p.pagina}" tabindex="0" role="button"><b>p. ${p.pagina}</b>${p.tema ? ' · ' + esc(p.tema) : ''}
        ${altas(p).length ? '<span class="tag bad">⚠ Revisar</span>' : ''}<div class="hint">${esc(frag)}</div></div>`;
    }).join('') + (hallados.length > MAX_RESULTADOS ? `<p class="hint">Hay ${hallados.length} páginas; afina la búsqueda.</p>` : '');
  }

  // Un instalador nuevo cambia el manual: se recarga el índice y se suelta el blob viejo.
  store.onCambio((almacen, clave) => {
    if (almacen === 'archivos' && (clave === 'manual-indice' || clave === 'manual.pdf')) cargar().catch(console.error);
  });
  await cargar();
  return { paginasPara, abrirPagina, botonPara };
}
