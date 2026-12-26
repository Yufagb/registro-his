# Registro HIS

Aplicación web instalable (PWA) para registrar las atenciones diarias y generar la hoja del formato HIS en PDF o en Excel. Funciona sin internet una vez instalada.

## Qué contiene este repositorio

Solo el código de la aplicación (carpeta `web/`), sus pruebas y las herramientas para construir el instalador. **No contiene datos de pacientes**: ni padrón, ni historias clínicas, ni manuales con derechos de autor. Esos contenidos se entregan aparte en un archivo cifrado (`.hisp`) que se carga en cada computadora, y las atenciones se guardan en el navegador de quien las registra; si se conecta la copia en la nube, se suben además cifradas a un repositorio privado aparte (nunca a este).

La carpeta `web/` es lo que se publica en GitHub Pages (`.github/workflows/pages.yml`). La guía de uso para quien la usa está en `web/LEEME.html`.

Antes de publicar, el flujo corre las pruebas unitarias y de Python, y sella `web/sw.js` con el commit (`node tools/sellar_build.mjs web/sw.js <commit>`): cada publicación es un service worker nuevo con su propia caché, aunque no se cambie `VERSION`. La app muestra `VERSION (publicación)` en ⚙ Datos generales.

## Herramientas de la copia en la nube

- `tools/codigo_nube.py` genera el código de conexión a partir de una llave de GitHub que está en el portapapeles; con `--renovar` cambia solo la llave y conserva la clave de cifrado.
- `tools/descifrar_nube.py` convierte la copia cifrada de la nube en un respaldo normal (`.json`) que se puede cargar con «Cargar respaldo».

## Equipo (Firebase)

Opcional. Varias personas comparten pacientes y atenciones con usuarios propios, sobre Firebase Authentication y Firestore (plan gratuito, sin funciones de servidor). Los registros se cifran en el navegador; los permisos los imponen las reglas de `firebase/firestore.rules`.

1. En la consola de Firebase: crear el proyecto, activar **Authentication** con **Correo electrónico/contraseña**, crear la base **Firestore** en modo producción y registrar una **app web**.
2. `python -I tools/preparar_equipo.py` copia las reglas para pegarlas en Firestore y después muestra el código de preparación, que sirve una sola vez para crear el equipo.
3. Escribir `{ proyecto, apiKey }` de la app web en `web/js/equipo-config.js`. No son secretos. Con `null` la aplicación funciona sin equipo.

Si la única administradora pierde su contraseña y ya no tiene ninguna sesión abierta, el dueño del proyecto puede rescatarla desde la consola: en Firestore, colección `personas`, poner `admin` en `true` a otra persona activa. Esa persona le crea una invitación nueva con **Cambiar clave**.

## Pruebas

Requisitos: Node 20 o superior, Python 3.11 y Google Chrome instalado.

```
npm install
npm test                      # pruebas unitarias
npm run test:e2e              # pruebas en el navegador (en serie)
python -m pytest tests/py -q  # pruebas de las herramientas
```

Las reglas y las pantallas del equipo se prueban con el emulador de Firebase (requiere Java y `firebase-tools`), desde la carpeta `firebase/`:

```
firebase emulators:exec --only auth,firestore --project demo-his "node --test --test-concurrency=1 ../tests/reglas/*.test.mjs"
```

`npm run serve` sirve `web/` en `http://localhost:8790/` para probarla a mano.

## Verificación de privacidad

`python -I tools/verificar_sin_datos.py RUTA_AL_EXCEL` busca los DNI y nombres de un Excel real en los archivos versionados (también dentro de `.xlsx`/`.zip`), en sus rutas y, por defecto, en todo el historial de git y los mensajes de commit (`--no-historial` para omitirlo). Muestra solo cantidades y ubicaciones (debe ser 0 en el árbol actual), nunca los datos. Los `.hisp` están cifrados y no se pueden revisar: se regeneran con `tests/py/crear_fixtures.py`.
