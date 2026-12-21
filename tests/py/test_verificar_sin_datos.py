# Pruebas de tools/verificar_sin_datos.py con un Excel inventado en una carpeta temporal.
# Todos los nombres y DNI de este archivo son inventados.
import os
import subprocess
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..'))
import openpyxl
import pytest

from tools import verificar_sin_datos as v

HERRAMIENTA = os.path.join(os.path.dirname(__file__), '..', '..', 'tools', 'verificar_sin_datos.py')
DNI = '70123456'
NOMBRE = 'Quispe Mamani Rosalinda'
SECRETOS = (DNI, '70999888', '01234567', '1234567', 'quispe', 'mamani', 'rosalinda', 'florentina',
            'huaman', 'zenobia', 'tarqui', 'ccollque')
GIT_ID = ['-c', 'user.name=prueba', '-c', 'user.email=prueba@ejemplo.invalid']


def _excel(tmp_path, hojas, nombre='inventado.xlsx'):
    ruta = tmp_path / nombre
    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    for titulo, filas in hojas.items():
        h = wb.create_sheet(titulo)
        for f in filas:
            h.append(f)
    wb.save(ruta)
    return str(ruta)


@pytest.fixture
def excel(tmp_path):
    return _excel(tmp_path, {
        'Uno': [['HC', 'Paciente', 'DNI'], [1, NOMBRE.upper(), int(DNI)]],
        'Dos': [['Otro', 'DNI'], ['x', '70999888']],
    })


def _repo(tmp_path, archivos, nombre='repo', commit=False):
    repo = tmp_path / nombre
    repo.mkdir()
    subprocess.run(['git', 'init', '-q'], cwd=repo, check=True)
    for ruta, contenido in archivos.items():
        (repo / ruta).parent.mkdir(parents=True, exist_ok=True)
        if isinstance(contenido, bytes):
            (repo / ruta).write_bytes(contenido)
        else:
            (repo / ruta).write_text(contenido, encoding='utf-8')
    subprocess.run(['git', 'add', '-A'], cwd=repo, check=True)
    if commit:
        subprocess.run(['git', *GIT_ID, 'commit', '-q', '-m', 'inicial'], cwd=repo, check=True)
    return str(repo)


def _correr(excel, repo, capsys, *extra):
    codigo = v.main([excel, '--raiz', repo, *extra])
    salida = capsys.readouterr().out
    for secreto in SECRETOS:
        assert secreto not in salida.lower(), 'la salida nunca debe traer el dato buscado'
    return codigo, salida


def test_arbol_limpio_da_cero(tmp_path, excel, capsys):
    repo = _repo(tmp_path, {'a.js': 'const x = 11111111; // Prueba Uno, Ana\n', 'b.txt': 'Quispe nada más\n'})
    codigo, salida = _correr(excel, repo, capsys)
    assert codigo == 0
    assert '0 coincidencias' in salida


def test_encuentra_dni_plantado_en_cualquier_hoja(tmp_path, excel, capsys):
    repo = _repo(tmp_path, {'a.js': 'x\nconst d = "70999888";\n', 'b.js': 'sin nada\n'})
    codigo, salida = _correr(excel, repo, capsys)
    assert codigo == 1
    assert '1 coincidencias' in salida
    assert 'a.js:2' in salida


def test_dni_dentro_de_un_numero_mas_largo_no_cuenta(tmp_path, excel, capsys):
    repo = _repo(tmp_path, {'a.js': 'const n = 9701234569;\n'})
    codigo, _ = _correr(excel, repo, capsys)
    assert codigo == 0


def test_encuentra_nombre_plantado_sin_importar_tildes_ni_orden_de_comas(tmp_path, excel, capsys):
    repo = _repo(tmp_path, {'a.md': 'l1\nl2\nPaciente: quispe, MAMANI Rosalínda\n'})
    codigo, salida = _correr(excel, repo, capsys)
    assert codigo == 1
    assert 'a.md:3' in salida


def test_un_apellido_suelto_no_cuenta(tmp_path, excel, capsys):
    # Antes estas líneas iban seguidas; ahora el buscador tolera saltos de línea y las tres
    # palabras juntas sí serían el nombre, así que se separan con más de 6 palabras.
    repo = _repo(tmp_path, {'a.md': 'Quispe Mamani\nuna dos tres cuatro cinco seis siete\nMamani Rosalinda\n'})
    codigo, _ = _correr(excel, repo, capsys)
    assert codigo == 0


def test_nombre_en_otro_orden(tmp_path, excel, capsys):
    repo = _repo(tmp_path, {'a.md': 'Atendida: Rosalinda Quispe Mamani hoy\n'})
    codigo, salida = _correr(excel, repo, capsys)
    assert codigo == 1 and 'a.md:1 (nombre)' in salida


def test_nombre_partido_en_dos_lineas(tmp_path, excel, capsys):
    repo = _repo(tmp_path, {'a.js': "const p = 'QUISPE MAMANI' +\n  ' ROSALINDA';\n"})
    codigo, salida = _correr(excel, repo, capsys)
    assert codigo == 1 and 'a.js:1 (nombre)' in salida


def test_nombre_repetido_muchas_veces_en_el_excel_se_busca_igual(tmp_path, capsys):
    filas = [['HC', 'Paciente', 'DNI']] + [[i, 'HUAMAN TARQUI ZENOBIA', None] for i in range(5)]
    excel = _excel(tmp_path, {'Sector': filas})
    repo = _repo(tmp_path, {'a.md': 'Zenobia Huaman Tarqui\n'})
    codigo, _ = _correr(excel, repo, capsys)
    assert codigo == 1


def test_primera_fila_sin_encabezado_tambien_se_lee(tmp_path, capsys):
    excel = _excel(tmp_path, {'Hoja': [[1, 'HUAMAN TARQUI ZENOBIA', 70999888]]})
    repo = _repo(tmp_path, {'a.md': 'zenobia huaman tarqui\n', 'b.md': '70999888\n'})
    codigo, salida = _correr(excel, repo, capsys)
    assert codigo == 1 and 'a.md:1 (nombre)' in salida and 'b.md:1 (dni)' in salida


def test_segundo_nombre_omitido(tmp_path, capsys):
    excel = _excel(tmp_path, {'S': [['Paciente'], ['CCOLLQUE HUAMAN ZENOBIA FLORENTINA']]})
    repo = _repo(tmp_path, {'a.md': 'Ccollque Huaman Zenobia\n'})
    codigo, _ = _correr(excel, repo, capsys)
    assert codigo == 1


def test_apellidos_y_nombres_en_columnas_separadas(tmp_path, capsys):
    excel = _excel(tmp_path, {'S': [['HC', 'Apellidos', 'Nombres'], [7, 'HUAMAN TARQUI', 'ZENOBIA']]})
    repo = _repo(tmp_path, {'a.md': 'zenobia huaman tarqui\n'})
    codigo, _ = _correr(excel, repo, capsys)
    assert codigo == 1


def test_nombre_de_dos_palabras(tmp_path, capsys):
    excel = _excel(tmp_path, {'S': [['Paciente'], ['TARQUI ZENOBIA']]})
    repo = _repo(tmp_path, {'a.md': 'Zenobia Tarqui\n', 'b.md': 'Tarqui solo\n'})
    codigo, salida = _correr(excel, repo, capsys)
    assert codigo == 1 and 'a.md:1' in salida and 'b.md' not in salida


def test_dni_dentro_de_un_texto_con_espacios_o_guiones(tmp_path, capsys):
    excel = _excel(tmp_path, {'S': [['Paciente', 'Notas'], ['TARQUI ZENOBIA', 'DNI: 70 123-456 (ver)']]})
    repo = _repo(tmp_path, {'a.md': 'dni 70123456\n'})
    codigo, salida = _correr(excel, repo, capsys)
    assert codigo == 1 and 'a.md:1 (dni)' in salida


def test_dni_que_perdio_el_cero_inicial(tmp_path, capsys):
    excel = _excel(tmp_path, {'S': [['Paciente', 'DNI'], ['TARQUI ZENOBIA', 1234567]]})
    repo = _repo(tmp_path, {'a.md': 'dni 01234567\n', 'b.json': '{"dni": 1234567}\n', 'c.md': '81234567\n'})
    codigo, salida = _correr(excel, repo, capsys)
    assert codigo == 1
    assert 'a.md:1 (dni)' in salida and 'b.json:1 (dni)' in salida and 'c.md' not in salida


def test_historial_encuentra_lo_que_solo_esta_en_un_commit_viejo(tmp_path, excel, capsys):
    repo = _repo(tmp_path, {'viejo.md': f'dni {DNI}\n', 'ok.md': 'nada\n'}, commit=True)
    subprocess.run(['git', 'rm', '-q', 'viejo.md'], cwd=repo, check=True)
    subprocess.run(['git', *GIT_ID, 'commit', '-q', '-m', 'quitar'], cwd=repo, check=True)
    codigo, salida = _correr(excel, repo, capsys)
    assert codigo == 1
    assert 'historial viejo.md (blob' in salida
    assert '0 en el árbol actual, 1 solo en el historial' in salida
    codigo, salida = _correr(excel, repo, capsys, '--no-historial')
    assert codigo == 0


def test_historial_revisa_los_mensajes_de_commit(tmp_path, excel, capsys):
    repo = _repo(tmp_path, {'ok.md': 'nada\n'})
    subprocess.run(['git', *GIT_ID, 'commit', '-q', '-m', 'atención de Rosalinda Quispe Mamani'],
                   cwd=repo, check=True)
    codigo, salida = _correr(excel, repo, capsys)
    assert codigo == 1 and 'mensaje del commit' in salida


def test_dentro_de_un_xlsx_versionado(tmp_path, excel, capsys):
    fixture = _excel(tmp_path, {'F': [['x'], ['Rosalinda Quispe Mamani']]}, nombre='fixture.xlsx')
    with open(fixture, 'rb') as f:
        datos = f.read()
    repo = _repo(tmp_path, {'tests/fixtures/f.xlsx': datos})
    codigo, salida = _correr(excel, repo, capsys)
    assert codigo == 1
    assert 'tests/fixtures/f.xlsx!xl/' in salida   # el miembro XML del libro que trae el texto


def test_texto_utf16_y_escapes_unicode(tmp_path, excel, capsys):
    repo = _repo(tmp_path, {
        'u16.txt': 'Paciente Quispe Mamani Rosalinda\n'.encode('utf-16'),
        'e.js': 'const n = "Quisp\\u0065 Mamani Rosalind\\u0061";\n',
    })
    codigo, salida = _correr(excel, repo, capsys)
    assert codigo == 1 and 'u16.txt:1' in salida and 'e.js:1' in salida


def test_el_dato_en_la_ruta_del_archivo(tmp_path, excel, capsys):
    repo = _repo(tmp_path, {'docs/quispe-mamani-rosalinda.md': 'nada\n'})
    codigo, salida = _correr(excel, repo, capsys)
    assert codigo == 1 and 'ruta con el dato' in salida


def test_avisa_de_cada_archivo_que_no_puede_buscar(tmp_path, excel, capsys):
    repo = _repo(tmp_path, {
        'x.hisp': b'HISP1\x00\x01',
        'y.xlsx': b'PK\x03\x04',
        'z.png': b'\x89PNG\x00\x00\x01\x02\x03',
        'ok.txt': 'nada\n',
    })
    codigo, salida = _correr(excel, repo, capsys)
    assert codigo == 0
    assert 'x.hisp (cifrado' in salida and 'tests/py/crear_fixtures.py' in salida
    assert 'y.xlsx' in salida and 'z.png (binario' in salida
    assert 'no se pudieron buscar' in salida


def test_excel_vacio_sale_con_codigo_2(tmp_path, capsys):
    excel = _excel(tmp_path, {'S': [['HC', 'Paciente', 'DNI']]})
    repo = _repo(tmp_path, {'a.md': 'nada\n'})
    codigo, salida = _correr(excel, repo, capsys)
    assert codigo == 2 and 'nada que buscar' in salida


def test_la_salida_nunca_trae_el_dni_ni_el_nombre(tmp_path, excel, capsys):
    repo = _repo(tmp_path, {'a.js': f'dni {DNI}\n{NOMBRE}\n70999888\n'})
    codigo, salida = _correr(excel, repo, capsys)
    assert codigo == 1
    assert '3 coincidencias' in salida


def test_cli_con_python_aislado(tmp_path, excel):
    repo = _repo(tmp_path, {'a.md': f'{NOMBRE}\n', 'b.md': 'nada\n'})
    r = subprocess.run([sys.executable, '-I', HERRAMIENTA, excel, '--raiz', repo],
                       capture_output=True, text=True, encoding='utf-8')
    assert r.returncode == 1, r.stderr
    assert 'a.md:1 (nombre)' in r.stdout
    for secreto in SECRETOS:
        assert secreto not in r.stdout.lower()


def test_ruta_con_el_dato_y_contenido_con_el_dato_nunca_imprime_la_ruta(tmp_path, excel, capsys):
    repo = _repo(tmp_path, {'docs/quispe-mamani-rosalinda.md': f'nota: {NOMBRE}\n'}, commit=True)
    subprocess.run(['git', 'rm', '-q', 'docs/quispe-mamani-rosalinda.md'], cwd=repo, check=True)
    (tmp_path / 'repo' / 'docs').mkdir(exist_ok=True)
    (tmp_path / 'repo' / 'docs' / 'quispe-mamani-rosalinda.md').write_text(f'nota: {NOMBRE}\n', encoding='utf-8')
    subprocess.run(['git', 'add', '-A'], cwd=repo, check=True)
    codigo, salida = _correr(excel, repo, capsys)   # _correr verifica que no salga el dato
    assert codigo == 1
    assert 'ruta con el dato' in salida and '(nombre)' in salida


def test_ruta_con_el_dato_en_un_binario_no_se_imprime_en_la_lista_sin_buscar(tmp_path, excel, capsys):
    repo = _repo(tmp_path, {'img/quispe-mamani-rosalinda.png': b'\x89PNG\x00\x00\x01'})
    codigo, salida = _correr(excel, repo, capsys)
    assert codigo == 1
    assert 'ruta con el dato' in salida and 'binario' in salida


def test_nombre_de_un_miembro_de_zip_con_el_dato(tmp_path, excel, capsys):
    import io
    import zipfile
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w') as z:
        z.writestr('fotos/rosalinda-quispe-mamani.txt', 'nada\n')
        z.writestr('fotos/rosalinda-quispe-mamani.bin', b'\x00\x01\x02\x03')
    repo = _repo(tmp_path, {'paquete.zip': buf.getvalue()})
    codigo, salida = _correr(excel, repo, capsys)
    assert codigo == 1
    assert 'paquete.zip!' in salida and 'miembro con el dato' in salida


# ---------------------------------------------------------------- llaves de GitHub
# La llave con forma válida se arma en tiempo de ejecución: este archivo no contiene el patrón.
LLAVE_FORMA = 'github_' + 'pat_' + 'A' * 40
LLAVE_CLASICA = 'gh' + 'p_' + 'B' * 36


def _codigo_con(token):
    from tools import nube
    return nube.armar_codigo('dueno/datos', token, bytes(range(32)))


def _correr_llaves(excel, repo, capsys, *extra):
    codigo = v.main([excel, '--raiz', repo, *extra])
    salida = capsys.readouterr().out
    for llave in (LLAVE_FORMA, LLAVE_CLASICA, 'AAAAAAAAAA'):
        assert llave not in salida, 'la salida nunca debe traer la llave'
    return codigo, salida


def test_llave_en_archivo_versionado(tmp_path, excel, capsys):
    repo = _repo(tmp_path, {'a.js': f'x\nconst t = "{LLAVE_FORMA}";\n'})
    codigo, salida = _correr_llaves(excel, repo, capsys)
    assert codigo == 1 and 'a.js:2 (llave)' in salida


def test_llave_clasica_en_archivo_versionado(tmp_path, excel, capsys):
    repo = _repo(tmp_path, {'a.js': f'const t = "{LLAVE_CLASICA}";\n'})
    codigo, salida = _correr_llaves(excel, repo, capsys)
    assert codigo == 1 and 'a.js:1 (llave)' in salida


def test_llave_dentro_de_un_codigo_hisn1(tmp_path, excel, capsys):
    repo = _repo(tmp_path, {'a.txt': 'ver\n' + _codigo_con(LLAVE_FORMA) + '\n'})
    codigo, salida = _correr_llaves(excel, repo, capsys)
    assert codigo == 1 and 'a.txt:2 (llave)' in salida


def test_llave_solo_en_un_commit_viejo(tmp_path, excel, capsys):
    repo = _repo(tmp_path, {'viejo.md': f'{LLAVE_FORMA}\n', 'ok.md': 'nada\n'}, commit=True)
    subprocess.run(['git', 'rm', '-q', 'viejo.md'], cwd=repo, check=True)
    subprocess.run(['git', *GIT_ID, 'commit', '-q', '-m', 'quitar'], cwd=repo, check=True)
    codigo, salida = _correr_llaves(excel, repo, capsys)
    assert codigo == 1 and 'historial viejo.md (blob' in salida and '(llave)' in salida
    codigo, _ = _correr_llaves(excel, repo, capsys, '--no-historial')
    assert codigo == 0


def test_fixture_con_llave_ficticia_no_cuenta(tmp_path, excel, capsys):
    ruta = os.path.join(os.path.dirname(__file__), '..', 'fixtures', 'nube_codigo.txt')
    with open(ruta, 'rb') as f:
        datos = f.read()
    repo = _repo(tmp_path, {'tests/fixtures/nube_codigo.txt': datos})
    codigo, salida = _correr_llaves(excel, repo, capsys)
    assert codigo == 0 and '0 coincidencias' in salida


def test_llave_clasica_en_medio_de_una_palabra_no_cuenta(tmp_path, excel, capsys):
    repo = _repo(tmp_path, {'a.js': 'const t = "high' + 's_' + 'C' * 36 + '";\n'})
    codigo, salida = _correr_llaves(excel, repo, capsys)
    assert codigo == 0 and '0 coincidencias' in salida
