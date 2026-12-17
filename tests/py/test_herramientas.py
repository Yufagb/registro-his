# Pruebas de las herramientas que no necesitan los insumos privados.
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..'))
import pytest

from tools import contenidos, construir_instalador


@pytest.mark.parametrize('celda, esperado', [
    ('OK', 'OK'), ('✅ ok', 'OK'), ('Corregir (dosis)', 'CORREGIR'), ('**REVISAR**', 'REVISAR'),
])
def test_estado_reconocido(celda, esperado, capsys):
    assert contenidos._estado(celda, 7) == esperado
    assert capsys.readouterr().err == ''


@pytest.mark.parametrize('celda', ['LOOKUP', 'BOOK', 'CORREGIRSE', 'sin estado', ''])
def test_estado_no_reconocido_avisa_y_queda_revisar(celda, capsys):
    assert contenidos._estado(celda, 42) == 'REVISAR'
    err = capsys.readouterr().err
    assert '42' in err and 'REVISAR' in err


def _preparar(monkeypatch):
    monkeypatch.setattr(construir_instalador.getpass, 'getpass', lambda *_a, **_k: 'clave-de-prueba')
    monkeypatch.setattr(construir_instalador, 'construir_zip', lambda: b'zip falso')
    monkeypatch.setattr(construir_instalador, 'cifrar', lambda datos, clave: b'HISP1' + datos)


def test_salida_se_reemplaza_sin_dejar_temporales(tmp_path, monkeypatch):
    _preparar(monkeypatch)
    destino = tmp_path / 'x.hisp'
    destino.write_bytes(b'version vieja')
    construir_instalador.main(['--salida', str(destino)])
    assert destino.read_bytes() == b'HISP1zip falso'
    assert sorted(p.name for p in tmp_path.iterdir()) == ['x.hisp']


def test_si_falla_la_escritura_el_archivo_anterior_queda_intacto(tmp_path, monkeypatch):
    _preparar(monkeypatch)
    destino = tmp_path / 'x.hisp'
    destino.write_bytes(b'version vieja')

    def falla(*_a, **_k):
        raise OSError('disco lleno')
    monkeypatch.setattr(construir_instalador.os, 'replace', falla)
    with pytest.raises(OSError):
        construir_instalador.main(['--salida', str(destino)])
    assert destino.read_bytes() == b'version vieja'
    assert sorted(p.name for p in tmp_path.iterdir()) == ['x.hisp']
