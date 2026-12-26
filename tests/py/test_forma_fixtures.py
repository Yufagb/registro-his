# Los fixtures del instalador deben tener la misma forma que escribe el generador real.
# Se construyen insumos inventados mínimos y se pasan por tools.construir_instalador.construir_zip.
import io
import json
import os
import shutil
import sys
import zipfile

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..'))
import openpyxl
import pymupdf
import pytest

from tools import construir_instalador, contenidos
from tools.instalador import descifrar

RAIZ = os.path.join(os.path.dirname(__file__), '..', '..')
FIXTURES = os.path.join(RAIZ, 'tests', 'fixtures')

TABLA = ('| Pág | Estado | Qué dice | Corrección | Gravedad | Fuente |\n|---|---|---|---|---|---|\n'
         '| 2 | CORREGIR | dice algo | corrige algo | ALTA | https://ejemplo.org |\n')


@pytest.fixture()
def insumos(tmp_path, monkeypatch):
    monkeypatch.setattr(contenidos, 'PAGINAS', 2)
    priv, rev = tmp_path / 'privado', tmp_path / 'revision'
    priv.mkdir(); rev.mkdir()
    doc = pymupdf.open()
    for t in ('uno', 'dos'):
        doc.new_page().insert_text((72, 72), t)
    doc.save(str(priv / 'manual.pdf'))
    (priv / 'config.json').write_text(json.dumps({'estab': 'X'}), encoding='utf-8')
    shutil.copy(os.path.join(FIXTURES, 'hc_falso.xlsx'), priv / 'hc.xlsx')
    for m in contenidos.MANUALES:
        (rev / f'out_manual_{m}.json').write_text(json.dumps([{'pagina': 2, 'tema': 'T', 'cie': ['J00X']}]), encoding='utf-8')
        (rev / f'out_manual_{m}.md').write_text(TABLA, encoding='utf-8')
    (rev / 'out_medicamentos.md').write_text(
        '| N | Estado | Corrección | Gravedad | Fuente |\n|---|---|---|---|---|\n| 1 | OK | | | |\n', encoding='utf-8')
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = 'MEDICAMENTOS BÁSICOS'
    ws.append(['N', 'Nombre', 'Forma', 'Conc', 'Posología', 'Enfermedades'])
    ws.append([1, 'Paracetamol', 'Tableta', '500 mg', '1 c/8h', 'Fiebre'])
    wb.save(str(priv / 'serums.xlsx'))
    shutil.copy(os.path.join(FIXTURES, 'dosis_v2.json'), rev / 'dosis_v2.json')
    (rev / 'out_modelos_his.json').write_text(json.dumps([{'modelo': 'M', 'cuando': 'c', 'filas': [
        {'desc': 'd', 'cod': 'D 509', 'tipo': 'R', 'lab': ['', '', '']},
        {'desc': 'd', 'cod': '85018.01', 'alt': ['85018'], 'tipo': 'D', 'lab': ['1', '', '']},
        {'desc': 'd', 'cod': '88141', 'tipo': 'D', 'lab': ['', '', ''], 'opcional': True}]}]), encoding='utf-8')
    return priv, rev


@pytest.fixture()
def real(insumos):
    z = zipfile.ZipFile(io.BytesIO(construir_instalador.construir_zip(*map(str, insumos))))
    return {n: z.read(n) for n in z.namelist()}


def _zip_fixture(nombre):
    with open(os.path.join(FIXTURES, nombre), 'rb') as f:
        z = zipfile.ZipFile(io.BytesIO(descifrar(f.read(), 'prueba123')))
    return {n: z.read(n) for n in z.namelist()}


def _unir(a, b):
    """Une dos formas: claves de objetos y tipos de valores, en todos los niveles."""
    if isinstance(a, dict) and isinstance(b, dict):
        return {k: _unir(a[k], b[k]) if k in a and k in b else (a.get(k, b.get(k))) for k in sorted(set(a) | set(b))}
    if isinstance(a, list) and isinstance(b, list):
        return [_unir(a[0], b[0])] if a and b else (a or b)
    if isinstance(a, frozenset) and isinstance(b, frozenset):
        return a | b
    return frozenset({'mezcla'})


def _forma(x):
    """Estructura sin valores. Las listas mezclan la forma de TODOS sus elementos, para que
    un campo que solo existe en algunos (p. ej. las erratas de una página) también se compare."""
    if isinstance(x, dict):
        return {k: _forma(v) for k, v in sorted(x.items())}
    if isinstance(x, list):
        out = []
        for e in x:
            f = _forma(e)
            out = [f] if not out else [_unir(out[0], f)]
        return out
    return frozenset({type(x).__name__})


@pytest.mark.parametrize('nombre', ['instalador_falso.hisp', 'instalador_incompleto.hisp', 'instalador_forma_vieja.hisp', 'instalador_viejo.hisp'])
@pytest.mark.parametrize('archivo', ['version.json', 'manual-indice.json', 'medicamentos.json', 'modelos.json'])
def test_fixture_tiene_la_forma_del_generador(real, nombre, archivo):
    fx = _zip_fixture(nombre)
    if archivo not in fx:
        pytest.skip('el fixture no incluye este archivo a propósito')
    if nombre == 'instalador_forma_vieja.hisp' and archivo == 'manual-indice.json':
        pytest.skip('forma incorrecta a propósito')
    real_json = json.loads(real[archivo])
    fx_json = json.loads(fx[archivo])
    if archivo == 'version.json':  # config.* es libre; el resto debe coincidir
        real_json['config'] = fx_json['config'] = {}
        assert set(json.loads(real[archivo])['contenido']) == set(fx_json['contenido'])
    assert _forma(fx_json) == _forma(real_json)


def test_fixture_dosis_es_lista_de_objetos_como_el_generador(real):
    fx = json.loads(_zip_fixture('instalador_falso.hisp')['dosis.json'])
    assert isinstance(fx, list) and isinstance(json.loads(real['dosis.json']), list)
    assert _forma(fx) == _forma(json.loads(real['dosis.json']))


def test_mismos_archivos_en_el_zip(real):
    assert sorted(real) == sorted(_zip_fixture('instalador_falso.hisp'))


def test_la_comparacion_detecta_un_campo_renombrado_en_las_erratas(real):
    """Prueba negativa: si el generador renombrara un campo de las erratas (solo presentes
    en una página que no es la primera), la comparación debe fallar."""
    fx = json.loads(_zip_fixture('instalador_falso.hisp')['manual-indice.json'])
    gen = json.loads(real['manual-indice.json'])
    assert _forma(fx) == _forma(gen)
    assert fx['paginas'][0]['erratas'] == [] and gen['paginas'][0]['erratas'] == []  # la 1.ª página no las trae
    for e in gen['paginas'][1]['erratas']:
        e['fuentes'] = e.pop('fuente')
    assert _forma(fx) != _forma(gen)
    gen2 = json.loads(real['manual-indice.json'])
    gen2['paginas'][1]['cie'] = [7]
    assert _forma(fx) != _forma(gen2)


# ---- instalador básico: sin manual, medicamentos ni dosis, y sin los datos del responsable ----
RESPONSABLE = {'dniResp': '12312312', 'nombreResp': 'Persona, Inventada', 'sello1': 'Persona Inventada', 'sello2': 'MEDICO', 'sello3': 'CMP 999'}


def _basico(insumos, ups=None):
    priv, rev = insumos
    (priv / 'config.json').write_text(json.dumps({'estab': 'X', 'ups': 'Medicina', 'turno': 'M', **RESPONSABLE}), encoding='utf-8')
    z = zipfile.ZipFile(io.BytesIO(construir_instalador.construir_zip(str(priv), str(rev), basico=True, ups=ups)))
    return {n: z.read(n) for n in z.namelist()}


def test_basico_no_lleva_manual_medicamentos_ni_dosis(insumos):
    b = _basico(insumos)
    assert sorted(b) == sorted(_zip_fixture('instalador_falso.hisp'))  # el formato no cambia
    assert b['manual.pdf'] == b''
    assert json.loads(b['manual-indice.json']) == {'paginas': []}
    assert json.loads(b['medicamentos.json']) == [] and json.loads(b['dosis.json']) == []
    assert json.loads(b['modelos.json']) and b['hc.xlsx'] == (insumos[0] / 'hc.xlsx').read_bytes()
    assert json.loads(b['version.json'])['contenido'] == {'paginas': 0, 'medicamentos': 0, 'modelos': 1, 'dosis': 0}
    assert 'Paracetamol'.encode() not in b''.join(v for n, v in b.items() if n != 'hc.xlsx')


def test_basico_no_lleva_los_datos_del_responsable(insumos):
    b = _basico(insumos, ups='Otra UPS')
    assert json.loads(b['version.json'])['config'] == {'estab': 'X', 'ups': 'Otra UPS', 'turno': 'M'}
    for v in RESPONSABLE.values():
        assert v.encode() not in b['version.json']


def test_basico_tiene_la_misma_forma_que_su_fixture(insumos):
    b, fx = _basico(insumos, ups='Otra UPS'), _zip_fixture('instalador_basico.hisp')
    for n in ('manual-indice.json', 'medicamentos.json', 'dosis.json', 'modelos.json'):
        assert _forma(json.loads(b[n])) == _forma(json.loads(fx[n]))
    assert b['manual.pdf'] == fx['manual.pdf']


def test_salida_zip_lleva_el_instalador_y_las_instrucciones(insumos, tmp_path, monkeypatch):
    _basico(insumos)
    monkeypatch.setattr(construir_instalador, 'PRIVADO', str(insumos[0]))
    monkeypatch.setattr(construir_instalador, 'REVISION', str(insumos[1]))
    monkeypatch.setattr(construir_instalador.getpass, 'getpass', lambda *_a, **_k: 'clave-de-prueba')
    destino = tmp_path / 'Registro HIS.zip'
    construir_instalador.main(['--basico', '--ups', 'Otra UPS', '--salida', str(destino)])
    z = zipfile.ZipFile(destino)
    assert sorted(z.namelist()) == ['Instalador Registro HIS.hisp', 'LEEME primero.txt']
    dentro = zipfile.ZipFile(io.BytesIO(descifrar(z.read('Instalador Registro HIS.hisp'), 'clave-de-prueba')))
    assert json.loads(dentro.read('version.json'))['config']['ups'] == 'Otra UPS'
    texto = z.read('LEEME primero.txt').decode('utf-8-sig')
    assert 'https://yufagb.github.io/registro-his/' in texto and 'clave-de-prueba' not in texto
    assert not any(p in texto.lower() for p in ('medicament', 'dosis', 'manual'))
