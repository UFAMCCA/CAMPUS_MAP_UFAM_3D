import sys, threading, json, tempfile, urllib.request, urllib.error, urllib.parse, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
import server
root = pathlib.Path(tempfile.mkdtemp()).resolve(); tmp = root / 'dados'; tmp.mkdir(); server.ROOT = root; server.DATA_DIR = tmp
srv = server.ThreadedHTTPServer(('127.0.0.1', 8097), server.Handler)
threading.Thread(target=srv.serve_forever, daemon=True).start()
B = 'http://127.0.0.1:8097'
def req(method, path, data=None, ctype=None):
    r = urllib.request.Request(B + path, data=data, method=method)
    if ctype: r.add_header('Content-Type', ctype)
    try:
        with urllib.request.urlopen(r) as x: return x.status, x.read(), x.headers
    except urllib.error.HTTPError as e: return e.code, e.read(), e.headers
ok = lambda n: print('ok', n)
c, b, _ = req('GET', '/api/zon'); assert c == 404; ok('GET sem dados → 404')
doc = {'arvores': {'type': 'FeatureCollection', 'features': [{'type': 'Feature', 'properties': {'id': 'A1', 'especie': 'Mangífera ção'}, 'geometry': {'type': 'Point', 'coordinates': [-59.97, -3.09]}}]}}
c, b, _ = req('PUT', '/api/zon', json.dumps(doc).encode(), 'application/json'); assert c == 200, (c, b); ok('PUT grava')
c, b, _ = req('GET', '/api/zon'); assert c == 200 and json.loads(b) == doc; ok('GET devolve igual (acentos)')
c, b, _ = req('PUT', '/api/zon', b'{nao json', 'application/json'); assert c == 400; ok('PUT JSON inválido → 400')
c, b, _ = req('PUT', '/api/zon', b'[1,2]', 'application/json'); assert c == 400; ok('PUT não-objeto → 400')
c, b, _ = req('PUT', '/api/zon', json.dumps({**doc, 'v': 2}).encode(), 'application/json'); assert c == 200
assert (tmp / 'zoneamento.bak.json').exists() and json.loads((tmp / 'zoneamento.bak.json').read_text(encoding='utf-8')) == doc; ok('backup da versão anterior')
png = bytes.fromhex('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000001e221bc330000000049454e44ae426082')
c, b, _ = req('POST', '/api/foto?id=A1', png, 'image/png'); assert c == 200, b; url = json.loads(b)['url']; assert url.startswith('/dados/fotos/A1_') and url.endswith('.png'); ok('POST foto → ' + url)
c, b, h = req('GET', url); assert c == 200 and b == png and h['Content-Type'] == 'image/png'; ok('foto servida por /dados/fotos')
c, b, _ = req('POST', '/api/foto?id=../../etc/passwd', png, 'image/png'); assert c == 200; u = json.loads(b)['url']; assert '..' not in u and u.startswith('/dados/fotos/etcpasswd_'); ok('id sanitizado (sem path traversal)')
c, b, _ = req('POST', '/api/foto?id=x', b'MZ....', 'application/x-msdownload'); assert c == 415; ok('tipo inválido → 415')
c, b, _ = req('POST', '/api/foto?id=x', b'', 'image/jpeg'); assert c in (400, 411, 413); ok('corpo vazio rejeitado')
c, b, _ = req('GET', '/dados/../server.py'); assert c in (403, 404, 400); ok('traversal em /dados bloqueado (%d)' % c)
c, b, _ = req('PUT', '/api/outro', b'{}', 'application/json'); assert c == 404; ok('rota inexistente → 404')
print('\nAPI ok')

# ── atualização da base (usa o importador real) ──
import shutil, subprocess as sp, sqlite3, struct
(root / 'scripts').mkdir(); shutil.copy(pathlib.Path(server.__file__).parent / 'scripts' / 'importar_vetores.py', root / 'scripts')
c, b, _ = req('POST', '/api/atualizar-base', b'', 'application/json'); assert c == 400; ok('atualizar sem arquivos → 400')
c, b, _ = req('POST', '/api/vetor?nome=virus.exe', b'x' * 10, 'application/octet-stream'); assert c == 415; ok('upload de tipo não permitido → 415')
c, b, _ = req('POST', '/api/vetor?nome=../../fora.gpkg', b'', 'application/octet-stream'); assert c == 413; ok('upload vazio → 413')
con = sqlite3.connect(':memory:')
import tempfile as tf
gp = pathlib.Path(tf.mkdtemp()) / 'Arv.gpkg'; db = sqlite3.connect(gp)
db.executescript("create table gpkg_contents(table_name,data_type);create table gpkg_geometry_columns(table_name,column_name,geometry_type_name,srs_id,z,m);create table gpkg_spatial_ref_sys(srs_id);create table a(fid integer primary key,geom blob,especie text,dap real);insert into gpkg_contents values('a','features');insert into gpkg_geometry_columns values('a','geom','POINT',31980,0,0);")
for i in range(3): db.execute('insert into a values(?,?,?,?)', (i + 1, b'GP' + bytes([0, 1]) + struct.pack('<i', 31980) + b'\x01' + struct.pack('<I', 1) + struct.pack('<dd', 836481 + 10 * i, 9657220), 'Mangifera indica', 30 + i)); 
db.commit(); db.close()
c, b, _ = req('POST', '/api/vetor?nome=' + urllib.parse.quote('../../Arvores nova.gpkg'), gp.read_bytes(), 'application/octet-stream'); assert c == 200, b; nm = json.loads(b)['arquivo']; assert '/' not in nm and (tmp / 'vetores' / nm).exists(); ok('upload gravado só dentro de dados/vetores/: ' + nm)
c, b, _ = req('GET', '/api/vetores'); assert json.loads(b)['arquivos'][0]['nome'] == nm; ok('listagem de arquivos enviados')
c, b, _ = req('POST', '/api/atualizar-base?preferir=interface', b'', 'application/json'); assert c == 200, b; r = json.loads(b); assert r['relatorio']['arvores']['novas'] == 3, r; ok('atualizar-base converte e devolve relatório: ' + json.dumps(r['relatorio']['arvores']))
c, b, _ = req('GET', '/api/zon'); d = json.loads(b); F = d['arvores']['features']; imp = [f for f in F if f['properties'].get('fonte')]; assert len(imp) == 3 and len(F) == 4 and any(f['properties']['id'] == 'A1' for f in F) and imp[2]['properties']['dap_cm'] == 32 and imp[0]['properties']['especie'] == 'Mangifera indica'; ok('zoneamento.json atualizado com atributos do GPKG e árvore cadastrada na interface preservada')
c, b, _ = req('POST', '/api/atualizar-base?preferir=xxx', b'', 'application/json'); assert c == 400; ok('parâmetro inválido → 400')
c, b, _ = req('GET', '/api/pedidos'); assert c in (200, 404), c; ok('GET /api/pedidos responde sem arquivo (' + str(c) + ')')
pj = json.dumps({'pedidos': [{'id': 'x', 'num': 'PCU-ARB 0001/2026'}], 'seq': {'P': 1}, 'config': {}, 'atualizado': '2026-12-21T00:00:00Z'}).encode()
c, b, _ = req('PUT', '/api/pedidos', pj, 'application/json'); assert c == 200, b; ok('PUT /api/pedidos grava')
c, b, _ = req('GET', '/api/pedidos'); assert c == 200 and json.loads(b)['pedidos'][0]['id'] == 'x'; ok('GET /api/pedidos devolve o que foi gravado')
c, b, _ = req('PUT', '/api/pedidos', pj, 'application/json'); assert c == 200; ok('segundo PUT regrava (backup interno)')
c, b, _ = req('PUT', '/api/pedidos', b'{nao json', 'application/json'); assert c == 400, c; ok('JSON inválido → 400')
print('\natualização de base ok')
