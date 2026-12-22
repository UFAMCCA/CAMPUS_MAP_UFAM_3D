"""Importação de shapefiles (postes, faixas, rede de implantação) com os dados reais de dados/vetores/ + --substituir."""
import json, subprocess, sys, tempfile, shutil
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent; ok = lambda m: print('  ok ', m)
tmp = Path(tempfile.mkdtemp()); out = tmp / 'zoneamento.json'
# base antiga: 2 árvores (uma editada na interface), 1 edificação e 1 infra vindas de arquivo antigo, 1 infra desenhada na interface
tre = lambda i, x, y, **k: {'type': 'Feature', 'geometry': {'type': 'Point', 'coordinates': [x, y]}, 'properties': dict({'id': i}, **k)}
velho = {'versao': 1, 'atualizado': '2026-01-01T00:00:00.000Z', 'params': {},
         'arvores': {'type': 'FeatureCollection', 'features': [tre('ARV-0001', -59.97, -3.09, especie='Mangifera indica', dap_cm=30), tre('ARV-0002', -59.971, -3.091)]},
         'infra': {'type': 'FeatureCollection', 'features': [
             {'type': 'Feature', 'geometry': {'type': 'LineString', 'coordinates': [[-59.97, -3.09], [-59.971, -3.09]]}, 'properties': {'id': 'INF-001', 'tipo': 'tubulacao', 'subtipo': 'esgoto', 'fonte': 'antigo.dxf'}},
             {'type': 'Feature', 'geometry': {'type': 'LineString', 'coordinates': [[-59.97, -3.095], [-59.971, -3.095]]}, 'properties': {'id': 'INF-002', 'tipo': 'calcada', 'nome': 'desenhada na interface'}}]},
         'edificacoes': {'type': 'FeatureCollection', 'features': [{'type': 'Feature', 'geometry': {'type': 'Polygon', 'coordinates': [[[-59.97, -3.09], [-59.9699, -3.09], [-59.9699, -3.0899], [-59.97, -3.09]]]}, 'properties': {'id': 'EDF-001', 'fonte': 'antigo.dxf', 'nome': 'Bloco velho'}}]},
         'obras': {'type': 'FeatureCollection', 'features': []}, 'zonas': {'type': 'FeatureCollection', 'features': []}}
out.write_text(json.dumps(velho), encoding='utf-8')
r = subprocess.run([sys.executable, str(ROOT / 'scripts/importar_vetores.py'), str(ROOT / 'dados/vetores'), '--saida', str(out), '--substituir'], capture_output=True, text=True, encoding='utf-8')
assert r.returncode == 0, r.stderr[-800:]
rel = json.loads([l for l in r.stdout.splitlines() if l.startswith('REPORT:')][0][7:]); d = json.loads(out.read_text(encoding='utf-8'))
inf = d['infra']['features']; tp = lambda t: [f for f in inf if f['properties']['tipo'] == t]
assert len(tp('poste')) == 74 and len(tp('faixa_rede')) == 3, (len(tp('poste')), len(tp('faixa_rede'))); ok('74 postes (62 do linhão + 12 do ramal) e 3 faixas de segurança')
nomes = [f['properties']['nome'] for f in tp('rede_eletrica')]
assert 'Linhão de energia (poste a poste)' in nomes and any('Xiloteca' in n for n in nomes) and sum('implantação' in n for n in nomes) == 3, nomes; ok('linhão, ramal da Xiloteca e 3 camadas de rede do projeto de implantação')
lin = [f for f in tp('rede_eletrica') if f['properties']['nome'].startswith('Linhão')][0]; assert len(lin['geometry']['coordinates']) == 62 and 2000 < lin['properties']['comprimento_m'] < 2500; ok('linhão com 62 postes, %.0f m' % lin['properties']['comprimento_m'])
import math
from pyproj import Transformer
_T = Transformer.from_crs(4326, 31980, always_xy=True); _u = [_T.transform(*c) for c in lin['geometry']['coordinates']]
assert max(math.dist(a, b) for a, b in zip(_u, _u[1:])) < 100; ok('nenhum vão entre postes maior que 100 m (ordem dos postes 59-62 corrigida pelo terreno)')
assert [f['properties']['numero'] for f in tp('poste') if f['properties']['camada_shp'] == 'POSTES'].__class__(sorted(f['properties']['numero'] for f in tp('poste') if f['properties']['camada_shp'] == 'POSTES')) == list(range(1, 63)); ok('postes numerados de 1 a 62')
assert all('lon' not in json.dumps(f['geometry']) for f in inf) and all(-60.1 < f['geometry']['coordinates'][0] < -59.9 for f in tp('poste')); ok('coordenadas convertidas para lon/lat (UTM 20S e graus)')
assert not [f for f in inf if f['properties'].get('fonte') == 'antigo.dxf'] and not d['edificacoes']['features']; ok('--substituir removeu a infra e a edificação importadas antes')
assert [f for f in inf if f['properties'].get('nome') == 'desenhada na interface'], 'infra da interface perdida'; ok('infraestrutura desenhada na interface foi preservada')
assert len(d['arvores']['features']) == 2 and d['arvores']['features'][0]['properties']['especie'] == 'Mangifera indica'; ok('árvores intactas')
shutil.rmtree(tmp, ignore_errors=True); print('\nshapefiles ok')
