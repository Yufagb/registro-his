# Genera tests/fixtures/hc_falso.xlsx con datos INVENTADOS (nunca datos reales).
# Tambien genera tests/fixtures/instalador_*.hisp (contraseña prueba123).
# Uso: python -I tests/py/crear_fixtures.py
import datetime, os
import openpyxl

ENC = ['HC', 'PACIENTE', 'DNI', 'FECHA DE NACIMIENTO', 'EDAD ACTUAL', 'UBICACIÓN']
D = datetime.datetime

wb = openpyxl.Workbook()
a = wb.active
a.title = 'ALFA'
a.append(ENC)
a.append([])
a.append(['A-1'])                                              # ficha familiar simple
a.append([1001, 'ZULEMA INVENTADA PEREZ', 90000001, D(1990, 3, 15), 36, 'Barrio Alto'])
a.append([1002, 'JUAN TORRES (papa)', 90000002, D(2015, 7, 2), 11, None])   # nota entre paréntesis
a.append([1003, 'Rosa Mamani Cruz', 'Sin dato', D(2020, 1, 20), 6, None])   # Sin dato
a.append([1004, 'LUIS CONDORI RAMOS', 'Sin Dato ', None, None, None])       # Sin Dato con espacio
a.append(['A-7 PEREZ PEREZ'])                                  # ficha con texto extra
a.append([1005, 'ANA SOTO VEGA', 1234567, D(1985, 11, 5), 41, None])         # DNI de 7 dígitos
a.append([1006, 'PEDRO LUNA DIAZ', 90000006, 45000, 0, None])                # fecha como serie Excel
a.append([None, 'SIN HC GOMEZ RIOS', 90000007, D(2001, 5, 5), 25, None])     # sin HC

b = wb.create_sheet('BETA')
b.append(ENC)
b.append([])
b.append(['B-2'])
b.append([2001, 'CARLA RIOS PAZ', 90000001, D(1992, 8, 8), 34, None])        # mismo DNI que ALFA, otra persona
b.append([2002, 'ZULEMA INVENTADA PEREZ', None, D(1990, 3, 15), 36, None])       # mismo nombre y fnac, sin DNI
b.append([1001, 'ZULEMA INVENTADA', None, None, None, None])                     # misma HC que ALFA, nombre compatible

os.makedirs('tests/fixtures', exist_ok=True)
wb.save('tests/fixtures/hc_falso.xlsx')

# ---- instalador_falso.hisp ----
import io, json, sys, zipfile
sys.path.insert(0, os.getcwd())
import pymupdf
from tools.instalador import cifrar

PASS = 'prueba123'
version = {"version": "2026-12-09-prueba", "config": {"estab": "PS Prueba", "nombreResp": "Medica, Prueba", "dniResp": "00000000", "defDist": "DISTRITO", "defCP": "Alfa"}}
textos = ['Manual de prueba. Pagina uno: resfrio comun.', 'Pagina dos: faringitis, J00X. Dosis de prueba.', 'Pagina tres: vacunacion contra el sarampion.']
doc = pymupdf.open()
for t in textos:
    doc.new_page().insert_text((72, 72), t)
pdf = doc.tobytes()
indice = {"paginas": [
    {"pagina": 1, "tema": "Resfrio comun", "cie": [], "texto": textos[0], "erratas": []},
    {"pagina": 2, "tema": "Faringitis", "cie": ["J00X"], "texto": textos[1], "erratas": [
        {"gravedad": "ALTA", "estado": "CORREGIR", "dice": "dosis de prueba", "correccion": "corrección de prueba", "fuente": "https://ejemplo.org"}]},
    {"pagina": 3, "tema": "Vacunacion", "cie": [], "texto": textos[2], "erratas": []},
]}
version["contenido"] = {"paginas": 3, "medicamentos": 2, "modelos": 1, "dosis": len(json.load(open('tests/fixtures/dosis_v2.json', encoding='utf-8')))}
meds = [
    {"n": 1, "nombre": "Paracetamol", "forma": "Tableta", "concentracion": "500 mg", "posologia": "1 tableta cada 8 horas",
     "enfermedades": "Resfrio comun, fiebre", "estado": "OK", "correccion": "", "gravedad": "", "fuente": "", "suspendido": False},
    {"n": 2, "nombre": "Ranitidina", "forma": "Tableta", "concentracion": "150 mg", "posologia": "1 tableta cada 12 horas",
     "enfermedades": "Resfrio", "estado": "CORREGIR", "correccion": "Suspendida por DIGEMID", "gravedad": "ALTA", "fuente": "https://ejemplo.org", "suspendido": True},
]
modelos = [{"modelo": "PRUEBA - Anemia", "cuando": "control", "filas": [
    {"desc": "Dosaje de Hb", "cod": "85018", "tipo": "D", "lab": ["", "", ""]},
    {"desc": "Anemia", "cod": "D509", "tipo": "R", "lab": ["", "", ""]},
    {"desc": "Dosaje de hemoglobina (hemoglobinometro)", "cod": "85018.01", "alt": ["85018"], "tipo": "D", "lab": ["1", "", ""]},
    {"desc": "Toma de prueba opcional", "cod": "88141", "tipo": "D", "lab": ["", "", ""], "opcional": True}]}]
dj = lambda o: json.dumps(o, ensure_ascii=False).encode('utf-8')
buf = io.BytesIO()
with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('version.json', dj(version))
    z.write('tests/fixtures/hc_falso.xlsx', 'hc.xlsx')
    z.writestr('manual.pdf', pdf)
    z.writestr('manual-indice.json', dj(indice))
    z.write('tests/fixtures/dosis_v2.json', 'dosis.json')
    z.writestr('medicamentos.json', dj(meds))
    z.writestr('modelos.json', dj(modelos))
with open('tests/fixtures/instalador_falso.hisp', 'wb') as f:
    f.write(cifrar(buf.getvalue(), PASS))

# ---- instalador_incompleto.hisp: contraseña correcta, pero sin dosis.json ----
buf = io.BytesIO()
with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('version.json', dj(version))
    z.write('tests/fixtures/hc_falso.xlsx', 'hc.xlsx')
    z.writestr('manual.pdf', pdf)
    z.writestr('manual-indice.json', dj(indice))
    z.writestr('medicamentos.json', dj(meds))
    z.writestr('modelos.json', dj(modelos))
with open('tests/fixtures/instalador_incompleto.hisp', 'wb') as f:
    f.write(cifrar(buf.getvalue(), PASS))

# ---- instalador_forma_vieja.hisp: completo, pero con el índice del manual como lista suelta (forma incorrecta) ----
buf = io.BytesIO()
with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('version.json', dj(version))
    z.write('tests/fixtures/hc_falso.xlsx', 'hc.xlsx')
    z.writestr('manual.pdf', pdf)
    z.writestr('manual-indice.json', dj(indice['paginas']))
    z.write('tests/fixtures/dosis_v2.json', 'dosis.json')
    z.writestr('medicamentos.json', dj(meds))
    z.writestr('modelos.json', dj(modelos))
with open('tests/fixtures/instalador_forma_vieja.hisp', 'wb') as f:
    f.write(cifrar(buf.getvalue(), PASS))
# ---- instalador_viejo.hisp: completo y válido, pero con una fecha anterior (para la confirmación de bajar de versión) ----
viejo = dict(version, version='2026-01-15-prueba')
buf = io.BytesIO()
with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('version.json', dj(viejo))
    z.write('tests/fixtures/hc_falso.xlsx', 'hc.xlsx')
    z.writestr('manual.pdf', pdf)
    z.writestr('manual-indice.json', dj(indice))
    z.write('tests/fixtures/dosis_v2.json', 'dosis.json')
    z.writestr('medicamentos.json', dj(meds))
    z.writestr('modelos.json', dj(modelos))
with open('tests/fixtures/instalador_viejo.hisp', 'wb') as f:
    f.write(cifrar(buf.getvalue(), PASS))

# ---- instalador_basico.hisp: sin manual, medicamentos ni dosis (--basico) ----
basico = dict(version, contenido={"paginas": 0, "medicamentos": 0, "modelos": 1, "dosis": 0},
              config={"estab": "PS Prueba", "ups": "Otra UPS"})
buf = io.BytesIO()
with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('version.json', dj(basico))
    z.write('tests/fixtures/hc_falso.xlsx', 'hc.xlsx')
    z.writestr('manual.pdf', b'')
    z.writestr('manual-indice.json', dj({"paginas": []}))
    z.writestr('dosis.json', dj([]))
    z.writestr('medicamentos.json', dj([]))
    z.writestr('modelos.json', dj(modelos))
with open('tests/fixtures/instalador_basico.hisp', 'wb') as f:
    f.write(cifrar(buf.getvalue(), PASS))

# ---- nube_codigo.txt y nube_parte.bin: compatibilidad cruzada JS/Python del respaldo en la nube ----
from tools import nube
K_NUBE = bytes(range(32))
with open('tests/fixtures/nube_codigo.txt', 'w', encoding='utf-8', newline='') as f:
    f.write(nube.armar_codigo('dueno/datos', 'llave-de-prueba-0123456789', K_NUBE))
with open('tests/fixtures/nube_parte.bin', 'wb') as f:
    f.write(nube.cifrar(K_NUBE, {'pacientes': [{'id': 'p1', 'nombre': 'Prueba Uno, Ana'}], 'ñ': 'año'}))
print('ok')
