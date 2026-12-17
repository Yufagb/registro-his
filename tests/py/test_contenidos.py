import io
import json
import os
import sys
import zipfile

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..'))
import pytest

# Insumos fuera del repo: carpetas hermanas de la del repositorio
AFUERA = os.path.join(os.path.dirname(__file__), '..', '..', '..')
PRIVADO = os.path.abspath(os.path.join(AFUERA, 'privado'))
REVISION = os.path.abspath(os.path.join(AFUERA, 'docs', 'revision'))

if not (os.path.isdir(PRIVADO) and os.path.isdir(REVISION)):
    pytest.skip('faltan los insumos privados o de revisión', allow_module_level=True)

from tools import contenidos
from tools.instalador import descifrar


@pytest.fixture(scope='module')
def indice():
    return contenidos.construir_indice(REVISION, os.path.join(PRIVADO, 'manual.pdf'))


@pytest.fixture(scope='module')
def meds():
    return contenidos.construir_medicamentos(
        os.path.join(PRIVADO, 'serums.xlsx'), os.path.join(REVISION, 'out_medicamentos.md'))


def test_indice_108_paginas(indice):
    pags = indice['paginas']
    assert [p['pagina'] for p in pags] == list(range(1, 109))
    assert all(set(p) == {'pagina', 'tema', 'cie', 'texto', 'erratas'} for p in pags)
    assert all(len(p['texto']) <= 4000 for p in pags)


def test_pagina_96_errata_alta(indice):
    p = indice['paginas'][95]
    assert any(e['gravedad'] == 'ALTA' and '100 mg/kg' in e['dice'].lower() for e in p['erratas'])


def test_pagina_14_cie(indice):
    assert 'J189' in indice['paginas'][13]['cie']


def test_rango_expandido(indice):
    for n in (1, 2, 3, 4):
        assert indice['paginas'][n - 1]['erratas']


def test_ranitidina_suspendida(meds):
    r = next(m for m in meds if m['n'] == 94)
    assert r['suspendido'] is True
    assert r['estado'] in ('OK', 'CORREGIR', 'REVISAR')
    assert set(r) == {'n', 'nombre', 'forma', 'concentracion', 'posologia', 'enfermedades',
                      'estado', 'correccion', 'gravedad', 'fuente', 'suspendido'}
    assert len(meds) == 101


def test_modelos_sin_espacios():
    modelos = contenidos.construir_modelos(os.path.join(REVISION, 'out_modelos_his.json'))
    assert modelos
    for m in modelos:
        for f in m['filas']:
            assert isinstance(f['cod'], str) and ' ' not in f['cod']
            assert all(isinstance(a, str) and ' ' not in a for a in f.get('alt', []))


def test_dosis_27():
    assert len(contenidos.construir_dosis(os.path.join(REVISION, 'dosis_v2.json'))) == 27


def test_construir_instalador(tmp_path, monkeypatch):
    from tools import construir_instalador
    monkeypatch.setattr(construir_instalador.getpass, 'getpass', lambda *_a, **_k: 'clave-de-prueba')
    destino = tmp_path / 'x.hisp'
    construir_instalador.main(['--salida', str(destino)])
    z = zipfile.ZipFile(io.BytesIO(descifrar(destino.read_bytes(), 'clave-de-prueba')))
    assert sorted(z.namelist()) == sorted(['version.json', 'hc.xlsx', 'manual.pdf', 'manual-indice.json',
                                           'dosis.json', 'medicamentos.json', 'modelos.json'])
    v = json.loads(z.read('version.json'))
    assert v['contenido']['dosis'] == 27 and v['contenido']['paginas'] == 108
    assert 'config' in v


def test_contrasenas_distintas(tmp_path, monkeypatch):
    from tools import construir_instalador
    claves = iter(['a', 'b'])
    monkeypatch.setattr(construir_instalador.getpass, 'getpass', lambda *_a, **_k: next(claves))
    with pytest.raises(SystemExit):
        construir_instalador.main(['--salida', str(tmp_path / 'y.hisp')])
    assert not (tmp_path / 'y.hisp').exists()
