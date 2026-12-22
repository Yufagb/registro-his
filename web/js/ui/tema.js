// Botón de la cabecera que cambia entre tema claro y oscuro. El tema inicial lo pone js/tema-inicio.js.
const CLAVE = 'his.tema';

export function iniciarTema() {
  const b = document.getElementById('btnTema');
  const raiz = document.documentElement;
  const pintar = () => {
    const oscuro = raiz.dataset.tema === 'oscuro';
    b.textContent = oscuro ? '☀ Claro' : '🌙 Oscuro';
    b.title = oscuro ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro';
    b.setAttribute('aria-pressed', String(oscuro));
  };
  b.onclick = () => {
    raiz.dataset.tema = raiz.dataset.tema === 'oscuro' ? 'claro' : 'oscuro';
    try { localStorage.setItem(CLAVE, raiz.dataset.tema); } catch { /* sin almacenamiento: dura hasta cerrar */ }
    pintar();
  };
  pintar();
}
