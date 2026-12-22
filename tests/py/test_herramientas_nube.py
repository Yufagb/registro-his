# Pruebas de tools/codigo_nube.py y tools/descifrar_nube.py. Sin portapapeles ni red reales.
# La llave con forma válida se arma en la prueba para que este archivo no contenga el patrón.
import base64
import hashlib
import json
import os
import subprocess
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..'))
import pytest

from tools import codigo_nube, descifrar_nube, nube

LLAVE = 'github_' + 'pat_' + 'A' * 40
LLAVE2 = 'github_' + 'pat_' + 'B' * 40
REPO = 'dueno/datos'
RAIZ = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))


class Portapapeles:
    def __init__(self, texto):
        self.texto = texto

    def leer(self):
        return self.texto

    def escribir(self, t):
        self.texto = t


def _correr_codigo(argv, texto, capsys, pedir=None):
    pp = Portapapeles(texto)
    kw = {'pedir': pedir} if pedir else {}
    codigo = codigo_nube.main(argv, leer_portapapeles=pp.leer, escribir_portapapeles=pp.escribir, **kw)
    return codigo, pp, capsys.readouterr().out


def test_codigo_con_llave_valida(capsys):
    codigo, pp, salida = _correr_codigo([REPO], LLAVE, capsys)
    assert codigo == 0
    d = nube.leer_codigo(pp.texto)
    assert d['repo'] == REPO and d['token'] == LLAVE and len(d['k']) == 32
    assert pp.texto.strip() in salida
    assert LLAVE not in salida.replace(pp.texto, '')
    assert 'gestor de contraseñas' in salida


def test_dos_ejecuciones_dan_k_distintas(capsys):
    _, a, _ = _correr_codigo([REPO], LLAVE, capsys)
    _, b, _ = _correr_codigo([REPO], LLAVE, capsys)
    assert nube.leer_codigo(a.texto)['k'] != nube.leer_codigo(b.texto)['k']


def test_portapapeles_sin_llave(capsys):
    codigo, pp, salida = _correr_codigo([REPO], 'hola', capsys)
    assert codigo == 1
    assert 'El portapapeles no tiene una llave de GitHub (debe empezar con github_pat_)' in salida
    assert 'hola' not in salida
    assert pp.texto == 'hola'


def test_renovar_conserva_repo_y_k(capsys):
    _, pp, _ = _correr_codigo([REPO], LLAVE, capsys)
    viejo = nube.leer_codigo(pp.texto)
    anterior = pp.texto
    codigo, pp2, salida = _correr_codigo(['--renovar'], LLAVE2, capsys, pedir=lambda m: anterior)
    assert codigo == 0
    nuevo = nube.leer_codigo(pp2.texto)
    assert nuevo['repo'] == viejo['repo'] and nuevo['k'] == viejo['k']
    assert nuevo['token'] == LLAVE2 != viejo['token']
    assert LLAVE2 not in salida.replace(pp2.texto, '')


def test_renovar_con_codigo_anterior_malo(capsys):
    codigo, pp, salida = _correr_codigo(['--renovar'], LLAVE2, capsys, pedir=lambda m: 'HISN1.mal.00000000')
    assert codigo == 1
    assert pp.texto == LLAVE2
    assert LLAVE2 not in salida and 'HISN1.mal' not in salida


# ------------------------------------------------------------------ descifrar_nube

K = bytes(range(32))
CODIGO = nube.armar_codigo(REPO, LLAVE, K)


def _archivos(sin=None):
    p = {'pacientes': [{'id': 'p1', 'nombre': 'Prueba Uno, Ana'}, {'id': 'p2', 'nombre': 'Prueba Dos, Luis'}]}
    g = {'config': {'establecimiento': 'Prueba'}, 'kv': {'a': 1}}
    a = {'atenciones': [{'id': 'a1', 'anio': 2026, 'mes': 12}]}
    partes = {'p.bin': p, 'g.bin': g, 'a-2026-12.bin': a}
    indice = {'v': 1, 'generado': '2026-12-21T10:00:00.000Z',
              'cuenta': {'pacientes': 2, 'atenciones': 1},
              'partes': {n: {'huella': '0' * 64, 'n': {'p.bin': 2, 'g.bin': 1}.get(n, 1)} for n in partes}}
    cifrados = {n: nube.cifrar(K, o) for n, o in partes.items()}
    cifrados['indice.bin'] = nube.cifrar(K, indice)
    if sin:
        del cifrados[sin]
    return cifrados


def _clon(tmp_path, cifrados):
    c = tmp_path / 'clon'
    c.mkdir()
    for n, b in cifrados.items():
        (c / n).write_bytes(b)
    return str(c)


def test_descifrar_con_clon(tmp_path, capsys):
    clon = _clon(tmp_path, _archivos())
    sal = tmp_path / 'salida' / 'r.json'
    sal.parent.mkdir()
    codigo = descifrar_nube.main(['--salida', str(sal), '--clon', clon], pedir=lambda m: CODIGO)
    out = capsys.readouterr().out
    assert codigo == 0
    r = json.loads(sal.read_text(encoding='utf-8'))
    assert r['formato'] == 'registroHIS' and r['version'] == 2
    assert len(r['pacientes']) == 2 and len(r['atenciones']) == 1
    assert r['config'] == {'establecimiento': 'Prueba'} and r['kv'] == {'a': 1}
    assert '2026-12-21T10:00:00.000Z' in out
    assert 'Prueba Uno' not in out and LLAVE not in out


def test_falta_una_parte(tmp_path, capsys):
    clon = _clon(tmp_path, _archivos(sin='a-2026-12.bin'))
    sal = tmp_path / 'r.json'
    codigo = descifrar_nube.main(['--salida', str(sal), '--clon', clon], pedir=lambda m: CODIGO)
    capsys.readouterr()
    assert codigo == 1 and not sal.exists()


def test_salida_dentro_del_repositorio_o_existente(tmp_path, capsys):
    clon = _clon(tmp_path, _archivos())
    dentro = os.path.join(RAIZ, 'r_prueba_nube.json')
    assert descifrar_nube.main(['--salida', dentro, '--clon', clon], pedir=lambda m: CODIGO) == 1
    assert not os.path.exists(dentro)
    existe = tmp_path / 'ya.json'
    existe.write_text('x')
    assert descifrar_nube.main(['--salida', str(existe), '--clon', clon], pedir=lambda m: CODIGO) == 1
    assert existe.read_text() == 'x'
    capsys.readouterr()


class _Resp:
    def __init__(self, b):
        self.b = b

    def read(self):
        return self.b

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def _github_falso(cifrados, pedidas=None, falta=None):
    """Como el GitHub real: /contents da el sha y un contenido ALTERADO (binario "convertido" a
    texto); los bytes exactos solo salen de /git/blobs/<sha>."""
    shas = {hashlib.sha1(b'blob %d\0' % len(b) + b).hexdigest(): b for b in cifrados.values()}
    base = f'https://api.github.com/repos/{REPO}/'

    def abrir(req, *a, **kw):
        assert kw.get('timeout') == 30
        if pedidas is not None:
            pedidas.append(req)
        url = req.full_url
        assert url.startswith(base)
        camino = url[len(base):]
        if camino.startswith('contents/'):
            nombre = camino[len('contents/'):]
            if nombre == falta or nombre not in cifrados:
                raise urllib.error.HTTPError(url, 404, 'Not Found', {}, io.BytesIO())
            b = cifrados[nombre]
            alterado = b.decode('latin-1').encode('utf-8')
            return _Resp(json.dumps({'sha': hashlib.sha1(b'blob %d\0' % len(b) + b).hexdigest(), 'size': len(b),
                                     'encoding': 'base64', 'content': base64.b64encode(alterado).decode()}).encode())
        assert camino.startswith('git/blobs/')
        b = shas[camino[len('git/blobs/'):]]
        return _Resp(json.dumps({'encoding': 'base64', 'size': len(b),
                                 'content': base64.encodebytes(b).decode()}).encode())
    return abrir


def test_descarga_sin_clon(tmp_path, capsys):
    pedidas = []
    abrir = _github_falso(_archivos(), pedidas)

    sal = tmp_path / 'r.json'
    codigo = descifrar_nube.main(['--salida', str(sal)], pedir=lambda m: CODIGO, abrir_url=abrir)
    capsys.readouterr()
    assert codigo == 0
    r = json.loads(sal.read_text(encoding='utf-8'))
    assert r['version'] == 2 and len(r['pacientes']) == 2
    assert pedidas
    for req in pedidas:
        h = {k.lower(): v for k, v in req.header_items()}
        assert h['authorization'] == f'Bearer {LLAVE}'
        assert h['x-github-api-version'] == '2022-11-28'
    assert any('/git/blobs/' in r2.full_url for r2 in pedidas)
    assert not any('raw' in {k.lower(): v for k, v in r2.header_items()}.get('accept', '') for r2 in pedidas)


def test_unir_tolera_partes_ausentes():
    r = nube.unir({})
    assert r['formato'] == 'registroHIS' and r['version'] == 2
    assert r['pacientes'] == [] and r['atenciones'] == [] and r['config'] == {} and r['kv'] == {}
    r = nube.unir({'a-2026-12.bin': {'atenciones': [1]}, 'a-2026-01.bin': {'atenciones': [2]}, 'x.bin': {}})
    assert r['atenciones'] == [2, 1]


@pytest.mark.parametrize('herr', ['codigo_nube.py', 'descifrar_nube.py'])
def test_ayuda_con_python_aislado(herr):
    r = subprocess.run([sys.executable, '-I', os.path.join(RAIZ, 'tools', herr), '--help'],
                       capture_output=True, text=True, encoding='utf-8')
    assert r.returncode == 0, r.stderr


# ------------------------------------------------------------------ rondas de arreglos
import io
import urllib.error


def _con_indice(tmp_path, mutar):
    c = _archivos()
    indice = nube.descifrar(K, c['indice.bin'])
    mutar(indice)
    c['indice.bin'] = nube.cifrar(K, indice)
    return _clon(tmp_path, c)


@pytest.mark.parametrize('mutar', [
    lambda i: i['partes']['p.bin'].update(n=5),
    lambda i: i['cuenta'].update(atenciones=9),
    lambda i: i['partes'].pop('g.bin'),
    lambda i: i.update(partes=[]),
])
def test_indice_incoherente(tmp_path, capsys, mutar):
    clon = _con_indice(tmp_path, mutar)
    sal = tmp_path / 'r.json'
    assert descifrar_nube.main(['--salida', str(sal), '--clon', clon], pedir=lambda m: CODIGO) == 1
    assert 'a medias' in capsys.readouterr().out and not sal.exists()


def test_carpeta_de_salida_inexistente(tmp_path, capsys):
    clon = _clon(tmp_path, _archivos())
    sal = tmp_path / 'no' / 'r.json'
    assert descifrar_nube.main(['--salida', str(sal), '--clon', clon], pedir=lambda m: CODIGO) == 1
    assert 'No pude escribir' in capsys.readouterr().out


def test_fallo_al_escribir_no_deja_temporales(tmp_path, capsys, monkeypatch):
    clon = _clon(tmp_path, _archivos())
    sal = tmp_path / 'r.json'

    def falla(*a, **k):
        raise OSError('disco lleno')
    monkeypatch.setattr(descifrar_nube.json, 'dump', falla)
    assert descifrar_nube.main(['--salida', str(sal), '--clon', clon], pedir=lambda m: CODIGO) == 1
    capsys.readouterr()
    assert not sal.exists() and [f.name for f in tmp_path.iterdir()] == ['clon']


@pytest.mark.parametrize('error,texto', [
    (urllib.error.HTTPError('u', 401, 'x', {}, io.BytesIO()), 'GitHub rechazó la llave o el repositorio'),
    (urllib.error.HTTPError('u', 404, 'x', {}, io.BytesIO()), 'GitHub rechazó la llave o el repositorio'),
    (urllib.error.URLError('x'), 'Sin conexión con GitHub.'),
    (TimeoutError(), 'Sin conexión con GitHub.'),
])
def test_errores_de_red(tmp_path, capsys, error, texto):
    def abrir(req, *a, **kw):
        raise error
    sal = tmp_path / 'r.json'
    assert descifrar_nube.main(['--salida', str(sal)], pedir=lambda m: CODIGO, abrir_url=abrir) == 1
    salida = capsys.readouterr().out
    assert texto in salida and 'api.github.com' not in salida and not sal.exists()


def test_clave_equivocada(tmp_path, capsys):
    clon = _clon(tmp_path, _archivos())
    otro = nube.armar_codigo(REPO, LLAVE, bytes(32))
    assert descifrar_nube.main(['--salida', str(tmp_path / 'r.json'), '--clon', clon], pedir=lambda m: otro) == 1
    assert 'no corresponde a esta copia' in capsys.readouterr().out


def test_codigo_mal_pegado(tmp_path, capsys):
    assert descifrar_nube.main(['--salida', str(tmp_path / 'r.json')], pedir=lambda m: 'HISN1.x') == 1
    assert 'El código no es válido o está incompleto.' in capsys.readouterr().out


def test_portapapeles_ilegible_o_roto(capsys):
    def roto():
        raise FileNotFoundError('powershell')
    codigo = codigo_nube.main([REPO], leer_portapapeles=roto, escribir_portapapeles=lambda t: None)
    assert codigo == 1 and 'No pude usar el portapapeles.' in capsys.readouterr().out


def test_falla_al_copiar_imprime_el_codigo_y_sale_0(capsys):
    def roto(t):
        raise OSError('clip')
    codigo = codigo_nube.main([REPO], leer_portapapeles=lambda: LLAVE, escribir_portapapeles=roto)
    salida = capsys.readouterr().out
    assert codigo == 0 and 'HISN1.' in salida and 'No pude usar el portapapeles.' in salida


def test_renovar_con_portapapeles_invalido(capsys):
    _, pp, _ = _correr_codigo([REPO], LLAVE, capsys)
    anterior = pp.texto
    codigo, _, salida = _correr_codigo(['--renovar'], 'hola', capsys, pedir=lambda m: anterior)
    assert codigo == 1 and 'El portapapeles no tiene una llave' in salida and 'hola' not in salida


def test_portapapeles_con_tildes(capsys):
    codigo, _, salida = _correr_codigo([REPO], 'contraseña ñandú áéí', capsys)
    assert codigo == 1 and 'El portapapeles no tiene una llave' in salida


def test_parte_anunciada_que_da_404_es_copia_a_medias(tmp_path, capsys):
    abrir = _github_falso(_archivos(), falta='p.bin')

    sal = tmp_path / 'r.json'
    assert descifrar_nube.main(['--salida', str(sal)], pedir=lambda m: CODIGO, abrir_url=abrir) == 1
    salida = capsys.readouterr().out
    assert 'a medias' in salida and 'rechazó la llave' not in salida and not sal.exists()


def test_descifrar_con_historial(tmp_path):
    """Las partes h-AAAA-MM.bin se aceptan, no cuentan como atenciones y salen en el respaldo."""
    p = {'pacientes': [{'id': 'p1', 'nombre': 'Prueba Uno, Ana'}]}
    g = {'config': {}, 'kv': {}}
    a = {'atenciones': [{'id': 'a1', 'anio': 2026, 'mes': 12}]}
    h1 = {'historial': [{'id': 'h1', 'ts': '2026-12-22T02:49:41.000Z'}, {'id': 'h2', 'ts': '2026-12-22T02:51:19.000Z'}]}
    h2 = {'historial': [{'id': 'h3', 'ts': '2027-01-02T10:00:00.000Z'}]}
    partes = {'p.bin': p, 'g.bin': g, 'a-2026-12.bin': a, 'h-2027-01.bin': h2, 'h-2026-12.bin': h1}
    n = {'p.bin': 1, 'g.bin': 1, 'a-2026-12.bin': 1, 'h-2026-12.bin': 2, 'h-2027-01.bin': 1}
    indice = {'v': 1, 'generado': '2026-12-21T10:00:00.000Z', 'cuenta': {'pacientes': 1, 'atenciones': 1},
              'partes': {k: {'huella': '0' * 64, 'n': n[k]} for k in partes}}
    cifrados = {k: nube.cifrar(K, o) for k, o in partes.items()}
    cifrados['indice.bin'] = nube.cifrar(K, indice)
    sal = tmp_path / 'r.json'
    assert descifrar_nube.main(['--salida', str(sal), '--clon', _clon(tmp_path, cifrados)], pedir=lambda m: CODIGO) == 0
    r = json.loads(sal.read_text(encoding='utf-8'))
    assert [e['id'] for e in r['historial']] == ['h1', 'h2', 'h3']
    assert len(r['atenciones']) == 1


def test_unir_sin_historial_da_lista_vacia():
    assert nube.unir({})['historial'] == []
