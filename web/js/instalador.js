// Lee el instalador cifrado HISP1 (lo genera tools/instalador.py). Sin DOM.
const MAGIC = [0x48, 0x49, 0x53, 0x50, 0x31]; // "HISP1"
const SAL = 16, IV = 12, TAG = 16, ITER = 310000;
const ARCHIVOS = ['version.json', 'hc.xlsx', 'manual.pdf', 'manual-indice.json', 'dosis.json', 'medicamentos.json', 'modelos.json'];

export async function descifrarInstalador(buf, password) {
  const b = new Uint8Array(buf);
  if (b.length < 5 + SAL + IV + TAG || MAGIC.some((m, i) => b[i] !== m)) throw new Error('formato');
  const sal = b.slice(5, 5 + SAL);
  const iv = b.slice(5 + SAL, 5 + SAL + IV);
  const datos = b.slice(5 + SAL + IV);
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  const clave = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: sal, iterations: ITER },
    base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  try {
    return await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, clave, datos);
  } catch (e) {
    throw new Error('contraseña');
  }
}

export async function leerInstalador(buf, password, JSZip) {
  const zip = await JSZip.loadAsync(await descifrarInstalador(buf, password));
  for (const n of ARCHIVOS) if (!zip.file(n)) throw new Error('incompleto: ' + n);
  const json = async (n) => JSON.parse(await zip.file(n).async('string'));
  return {
    version: await json('version.json'),
    hcXlsx: await zip.file('hc.xlsx').async('arraybuffer'),
    manualPdf: await zip.file('manual.pdf').async('arraybuffer'),
    manualIndice: await json('manual-indice.json'),
    dosis: await json('dosis.json'),
    medicamentos: await json('medicamentos.json'),
    modelos: await json('modelos.json'),
  };
}
