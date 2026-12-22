// Pone el tema (claro u oscuro) antes de pintar la página, para que no parpadee en claro.
// Preferencia de este navegador: localStorage 'his.tema' = 'claro' | 'oscuro'; sin preferencia, el del sistema.
(function () {
  var t = null;
  try { t = localStorage.getItem('his.tema'); } catch (e) { /* sin almacenamiento: el del sistema */ }
  if (t !== 'claro' && t !== 'oscuro') {
    t = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'oscuro' : 'claro';
  }
  document.documentElement.dataset.tema = t;
})();
