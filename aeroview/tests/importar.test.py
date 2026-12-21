import sys, json, sqlite3, struct, tempfile, subprocess, pathlib, math
import ezdxf
from pyproj import Transformer
ROOT = pathlib.Path(__file__).resolve().parent.parent; SCRIPT = ROOT / 'scripts' / 'importar_vetores.py'
tmp = pathlib.Path(tempfile.mkdtemp()); vet = tmp / 'v'; vet.mkdir(); out = tmp / 'zoneamento.json'
T = Transformer.from_crs(4326, 31980, always_xy=True); cx, cy = 836481.0, 9657220.0
ok = lambda m: print('ok', m)

def gpkg(path, rows, cols):
    pathlib.Path(path).unlink(missing_ok=True); c = sqlite3.connect(path)
    c.executescript("create table gpkg_contents(table_name,data_type);create table gpkg_geometry_columns(table_name,column_name,geometry_type_name,srs_id,z,m);create table gpkg_spatial_ref_sys(srs_id);")
    colsql = ','.join(f'"{k}"' for k in cols)
    c.execute('create table arv(fid integer primary key,geom blob' + (',' + colsql if cols else '') + ')')
    c.execute("insert into gpkg_contents values('arv','features')"); c.execute("insert into gpkg_geometry_columns values('arv','geom','POINT',31980,0,0)")
    for i, (x, y, *vals) in enumerate(rows, 1):
        g = b'GP' + bytes([0, 1]) + struct.pack('<i', 31980) + b'\x01' + struct.pack('<I', 1) + struct.pack('<dd', x, y)
        c.execute('insert into arv(fid,geom' + (',' + colsql if cols else '') + ') values(' + ','.join('?' * (2 + len(cols))) + ')', [i, g] + list(vals))
    c.commit(); c.close()

def dxf(path, bldg, alta):
    d = ezdxf.new('R2018'); m = d.modelspace(); d.layers.add('Linha2'); d.layers.add('ALTA')
    for (x, y, w) in bldg: m.add_lwpolyline([(x, y), (x + w, y), (x + w, y + w), (x, y + w)], close=True, dxfattribs={'layer': 'Linha2'})
    m.add_lwpolyline(alta, dxfattribs={'layer': 'ALTA'}); m.add_line((0, 0), (5000000, 9000000), dxfattribs={'layer': 'ALTA'})   # lixo longe
    d.saveas(path)

def run(*extra):
    r = subprocess.run([sys.executable, str(SCRIPT), str(vet), '--saida', str(out)] + list(extra), capture_output=True, text=True, encoding='utf-8')
    assert r.returncode == 0, r.stderr
    return json.loads([l for l in r.stdout.splitlines() if l.startswith('REPORT:')][0][7:]), json.loads(out.read_text(encoding='utf-8'))

# 1) primeira importação: GPKG sem atributos
P = [(cx + 10 * i, cy + 5) for i in range(5)]
gpkg(vet / 'Arvores.gpkg', [(x, y) for x, y in P], [])
dxf(vet / 'Rede_Eletrica.dxf', [(cx, cy - 40, 10), (cx + 30, cy - 40, 20)], [(cx - 50, cy), (cx + 100, cy)])
rel, d = run()
assert len(d['arvores']['features']) == 5 and len(d['edificacoes']['features']) == 2 and len(d['infra']['features']) == 1, (len(d['arvores']['features']))
assert abs(d['infra']['features'][0]['properties']['comprimento_m'] - 150) < 0.5; ok('importação inicial: 5 árvores, 2 edificações, 1 rede (150 m); linha de 5000 km descartada')
assert all(f['properties']['id'].startswith('ARV-') for f in d['arvores']['features'])

# 2) técnico edita na interface: pavimentos e nome de edificação, espécie de uma árvore, e cadastra uma árvore nova
d['edificacoes']['features'][1]['properties'].update({'pavimentos': 3, 'nome': 'Bloco Central'})
d['arvores']['features'][0]['properties'].update({'especie': 'Ficus benjamina', 'saude': 'regular'})
lon, lat = T.transform(cx + 300, cy + 300, direction='INVERSE')
d['arvores']['features'].append({'type': 'Feature', 'geometry': {'type': 'Point', 'coordinates': [lon, lat]}, 'properties': {'id': 'ARV-9001', 'especie': 'Criada na interface'}})
d['obras']['features'].append({'type': 'Feature', 'geometry': {'type': 'Point', 'coordinates': [lon, lat]}, 'properties': {'id': 'OBR-001'}}); d['params'] = {'clearanceBase': 8}
out.write_text(json.dumps(d), encoding='utf-8')

# 3) GPKG regenerado COM atributos (nomes de coluna variados, vírgula decimal, textos), uma árvore a menos e uma nova; fid trocados
gpkg(vet / 'Arvores.gpkg', [(P[0][0] + 0.3, P[0][1], 'Ficus benjamina', '12,5', 'Boa', 'T-1', 'Pivotante', 'sim'), (P[1][0], P[1][1], 'Mangifera indica', '15', 'Ruim', 'T-2', 'Tabular', 'não'),
                            (P[2][0], P[2][1], 'Samanea saman', '999', 'Indefinida', 'T-3', 'Fasciculado', '?'), (P[4][0], P[4][1], 'Licania tomentosa', '8', 'Regular', 'T-5', 'Superficial', ''),
                            (cx + 200, cy + 200, 'Nova do arquivo', '6', 'Boa', 'T-9', 'Pivotante', 'não')],
     ['Espécie', 'DAP (cm)', 'Condição', 'Tombo', 'Raiz', 'Raízes afloradas'])
# colunas: 'Espécie','DAP (cm)',... -> a ordem dos valores acima é especie, dap, condicao, tombo, raiz, afloradas
rel, d = run()
A = {f['properties'].get('codigo_orig'): f['properties'] for f in d['arvores']['features'] if f['properties'].get('codigo_orig')}
assert rel['arvores']['novas'] == 1 and rel['arvores']['removidas'] == 1, rel['arvores']; ok('mesclagem de árvores: 1 nova, 1 removida (sumiu do arquivo): ' + json.dumps(rel['arvores']))
assert A['T-1']['dap_cm'] == 12.5 and A['T-1']['saude'] == 'regular' and A['T-1']['raiz_tipo'] == 'pivotante' and A['T-1']['raiz_aflorada'] is True; ok('conversões: vírgula decimal, Pivotante→pivotante, sim→true')
assert A['T-1']['especie'] == 'Ficus benjamina' and A['T-1']['saude'] == 'regular'; assert [f for f in d['arvores']['features'] if f['properties'].get('codigo_orig') == 'T-1'][0]['properties']['id'] == 'ARV-0001', 'id estável'; ok('árvore deslocada 0,3 m manteve o mesmo ID (ARV-0001)')
assert 'dap_cm' not in A['T-3'] and 'saude' not in A['T-3'] and rel['invalidos'].get('dap_cm') == 1 and rel['invalidos'].get('saude', 0) >= 1; ok('valores inválidos (DAP 999, saúde "Indefinida") descartados e contados: ' + json.dumps(rel['invalidos']))
assert A['T-3']['raiz_tipo'] == 'fasciculada'; assert A['T-2']['raiz_tipo'] == 'tabular'
assert 'Tombo' in rel['mapeadas'] and rel['mapeadas']['Tombo'] == 'codigo_orig'; ok('colunas reconhecidas: ' + json.dumps(rel['mapeadas'], ensure_ascii=False))
ids = [f['properties']['id'] for f in d['arvores']['features']]; assert 'ARV-9001' in ids and len(set(ids)) == len(ids); ok('árvore criada na interface preservada; IDs únicos')
assert [f for f in d['edificacoes']['features'] if f['properties'].get('pavimentos') == 3 and f['properties']['nome'] == 'Bloco Central'], 'edição de edificação perdida'; ok('pavimentos=3 e nome da edificação editados na interface foram PRESERVADOS')
assert len(d['obras']['features']) == 1 and d['params'] == {'clearanceBase': 8}; ok('obras e parâmetros intactos')
# preferir interface: espécie editada vence; preferir arquivo: arquivo vence
gpkg(vet / 'Arvores.gpkg', [(P[0][0], P[0][1], 'Espécie do arquivo', '20')], ['Espécie', 'DAP'])
d0 = json.loads(out.read_text(encoding='utf-8')); t0 = [f for f in d0['arvores']['features'] if f['properties']['id'] == 'ARV-0001'][0]['properties']; t0['especie'] = 'Editada na interface'; out.write_text(json.dumps(d0), encoding='utf-8')
rel, d = run('--preferir', 'interface'); t = [f for f in d['arvores']['features'] if f['properties']['id'] == 'ARV-0001'][0]['properties']
assert t['especie'] == 'Editada na interface' and t['dap_cm'] == 12.5, t; ok('--preferir interface: edição da interface mantida (e DAP já existente não trocado)')
rel, d = run('--preferir', 'arquivo'); t = [f for f in d['arvores']['features'] if f['properties']['id'] == 'ARV-0001'][0]['properties']
assert t['especie'] == 'Espécie do arquivo' and t['dap_cm'] == 20, t; ok('--preferir arquivo: valores do arquivo sobrescrevem')
# relatório de DXF não georreferenciado
d2 = ezdxf.new('R2018'); d2.layers.add('7 Instalação Sanitária'); d2.modelspace().add_line((8800, 100), (8900, 120), dxfattribs={'layer': '7 Instalação Sanitária'}); d2.saveas(vet / 'Instalacao_Sanitaria_Sul.dxf')
rel, d = run(); assert any('coordenadas locais' in a for a in rel['avisos']), rel['avisos']; ok('DXF em coordenadas locais gera aviso claro: ' + [a for a in rel['avisos'] if 'locais' in a][0][:90])
print('\nimportador ok')
