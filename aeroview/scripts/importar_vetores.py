#!/usr/bin/env python3
"""Converte/atualiza a base do campus (GPKG de árvores + DXF de redes e edificações) em dados/zoneamento.json.

Uso:   python scripts/importar_vetores.py PASTA [--saida dados/zoneamento.json]
                                                [--preferir interface|arquivo] [--do-zero] [--json]
Requer: pip install ezdxf pyproj      (GPKG é lido com sqlite3, da biblioteca padrão)

MESCLAGEM (padrão, quando a saída já existe)
- Itens vindos de arquivo (têm a propriedade "fonte") são reconciliados: árvore por código de origem ou por
  posição (<= 1 m); edificação por centroide (<= 3 m) e área parecida. Itens que sumiram do arquivo são removidos.
- Itens cadastrados na interface (sem "fonte"), obras, zonas e parâmetros nunca são tocados.
- Atributos: "--preferir interface" (padrão) preenche só os campos vazios; "--preferir arquivo" sobrescreve.
- Edificações: só geometria/área são atualizadas; nome, pavimentos, uso etc. editados na interface são preservados.
- Infraestrutura vinda de DXF é substituída pela versão dos arquivos.
"""
import sys, json, math, sqlite3, struct, datetime, collections, argparse, re, unicodedata
from pathlib import Path
import ezdxf
from pyproj import Transformer

CRS_DXF = 31980                      # SIRGAS 2000 / UTM 20S (Manaus)
CENTRO = (836481.0, 9657220.0)       # UFAM em UTM 20S
RAIO = 6000.0                        # janela do campus (m): descarta entidades perdidas / em coordenada local de projeto
LINHAO_MIN = 300.0                   # m — traço longo da camada LINHA1 = linhão de transmissão (não é estrutura)
SEGMENTO_MAX = 1000.0                # m — descarta traços isolados longos demais (lixo de CAD)
AREA_EDIF = (15.0, 20000.0)          # m² plausíveis para contorno de edificação
# Edificações = polilinhas FECHADAS da camada LINHA3 dos arquivos 'Estrutura_completa_*' (versão revisada).
# A camada Linha2 do Rede_Eletrica só é usada onde nenhum arquivo revisado cobre a área (hoje: campus Norte).
LAYERS_EDIF_PRIMARIA = {'linha3'}
LAYERS_EDIF_RESERVA = {'linha2'}
MARGEM_COBERTURA = 40.0              # m ao redor das edificações revisadas, onde a camada reserva é descartada

# Interpretação validada visualmente sobre o mapa. Camada DXF -> (tipo, subtipo, nome)
REDE_ELETRICA = {
    'ALTA': ('rede_eletrica', 'aerea', 'Rede de alta tensão (camada ALTA)'),
}
# Linha1 desenha estruturas (campos/quadras esportivas etc.), não rede elétrica
ESTRUTURAS = {
    'LINHA1': ('estrutura', 'estrutura', 'Estruturas (campos, quadras e similares)'),
}
SANITARIA = {
    '7 Instalação Sanitária': ('tubulacao', 'esgoto', 'Instalação sanitária (esgoto)'),
    '7 Instalação Pluviais': ('tubulacao', 'drenagem', 'Instalação pluvial (drenagem)'),
    '7 Instalação Hidráulica': ('tubulacao', 'agua', 'Instalação hidráulica (água)'),
    '7 Instalação Incêndio': ('tubulacao', 'agua', 'Instalação de incêndio (água)'),
}

# ───────────── atributos das árvores ─────────────
def norm(s):
    s = unicodedata.normalize('NFKD', str(s)).encode('ascii', 'ignore').decode().lower()
    return re.sub(r'[^a-z0-9]+', '_', s).strip('_')

ALIASES = {
    'especie': ['especie', 'species', 'nome_cientifico', 'cientifico', 'sp', 'especie_cientifica', 'nome_cient'],
    'nome_popular': ['nome_popular', 'popular', 'nome_comum', 'comum', 'nome', 'vulgar', 'nome_vulgar'],
    'altura_m': ['altura', 'altura_m', 'alt', 'alt_m', 'h', 'ht', 'height', 'altura_total', 'altura_total_m'],
    'dap_cm': ['dap', 'dap_cm', 'diametro', 'diametro_tronco', 'diametro_cm', 'dap1'],
    'cap_cm': ['cap', 'cap_cm', 'circunferencia', 'circunferencia_cm'],
    'copa_diam_m': ['copa', 'copa_m', 'copa_diam_m', 'diametro_copa', 'diam_copa', 'dcopa', 'd_copa', 'diametro_da_copa', 'largura_copa'],
    'raiz_tipo': ['raiz', 'tipo_raiz', 'raiz_tipo', 'sistema_radicular', 'arquitetura_raiz', 'arquitetura_das_raizes', 'raizes'],
    'raiz_raio_m': ['raiz_raio_m', 'raio_raiz', 'raio_raizes', 'raio_radicular'],
    'raiz_area_m2': ['area_de_projecao_radicular', 'area_projecao_radicular', 'area_radicular', 'area_raiz', 'area_projecao_raiz'],
    'data_medicao': ['data_de_medicao', 'data_medicao', 'dt_medicao', 'medicao'],
    'saude': ['saude', 'condicao', 'condicao_geral', 'estado', 'fitossanidade', 'estado_fitossanitario', 'vitalidade'],
    'inclinacao': ['inclinacao', 'inclinada', 'inclinado'],
    'oco_cupim': ['oco_cupim', 'oco', 'cupim', 'podridao', 'oco_ou_cupim'],
    'raiz_aflorada': ['raiz_aflorada', 'raizes_afloradas', 'aflorada', 'afloramento', 'dano_calcada'],
    'ultima_poda': ['ultima_poda', 'data_poda', 'poda', 'dt_poda'],
    'data_plantio': ['data_plantio', 'plantio', 'dt_plantio', 'ano_plantio'],
    'obs': ['obs', 'observacao', 'observacoes', 'comentario', 'notas'],
    'codigo_orig': ['codigo', 'cod', 'id', 'id_arvore', 'num', 'numero', 'tombo', 'etiqueta', 'cod_arvore'],   # 'fid' NÃO entra: muda a cada exportação do GPKG
}
REV = {norm(a): k for k, v in ALIASES.items() for a in v}
LIMITES = {'raiz_area_m2': (0.1, 5000), 'altura_m': (0.1, 80), 'dap_cm': (0.5, 500), 'copa_diam_m': (0.1, 60), 'raiz_raio_m': (0.1, 40)}


def to_num(v):
    if v is None or isinstance(v, bool): return None
    if isinstance(v, (int, float)): return float(v) if math.isfinite(v) else None
    m = re.search(r'-?\d+(?:[.,]\d+)?', str(v))
    return float(m.group(0).replace(',', '.')) if m else None


def to_bool(v):
    if v is None: return None
    if isinstance(v, (int, float)): return bool(v)
    s = norm(v)
    if s in ('sim', 's', 'true', 'yes', 'y', 'x', '1', 'presente', 'possui', 'tem'): return True
    if s in ('nao', 'n', 'false', 'no', '0', 'ausente', ''): return False
    return None


def to_date(v):
    if v is None or v == '': return None
    s = str(v).strip()
    for pat in (r'^(\d{4})-(\d{2})-(\d{2})', r'^(\d{2})/(\d{2})/(\d{4})'):
        m = re.match(pat, s)
        if m:
            g = m.groups(); y, mo, d = (g if len(g[0]) == 4 else (g[2], g[1], g[0]))
            try: datetime.date(int(y), int(mo), int(d)); return f'{y}-{mo}-{d}'
            except ValueError: return None
    return None


def to_saude(v):
    s = norm(v)
    for pre, out in (('bo', 'boa'), ('otim', 'boa'), ('reg', 'regular'), ('med', 'regular'), ('ru', 'ruim'), ('mau', 'ruim'), ('pes', 'ruim'), ('mor', 'morta'), ('sec', 'morta')):
        if s.startswith(pre): return out
    return None


def to_raiz(v):
    s = norm(v)
    for pre, out in (('pivot', 'pivotante'), ('fasc', 'fasciculada'), ('tabul', 'tabular'), ('sapo', 'tabular'), ('superf', 'superficial'), ('agress', 'agressiva'), ('invas', 'agressiva')):
        if s.startswith(pre): return out
    return None


def converter_atributos(row, cols, rel):
    """row: dict coluna->valor bruto. Devolve (props, mapeadas)."""
    props = {}
    for c, raw in row.items():
        k = REV.get(norm(c))
        if not k:
            continue
        rel['mapeadas'][c] = k
        if raw is None or (isinstance(raw, str) and not raw.strip()): continue
        if k in LIMITES or k == 'cap_cm':
            n = to_num(raw)
            if n is None: rel['invalidos'][k] += 1; continue
            if k == 'cap_cm': k, n = 'dap_cm', n / math.pi
            if k == 'raiz_area_m2':
                lo, hi = LIMITES[k]
                if not lo <= n <= hi: rel['invalidos'][k] += 1; continue
                k, n = 'raiz_raio_m', math.sqrt(n / math.pi)
            lo, hi = LIMITES[k]
            if not lo <= n <= hi: rel['invalidos'][k] += 1; continue
            v = round(n, 2)
        elif k in ('inclinacao', 'oco_cupim', 'raiz_aflorada'):
            v = to_bool(raw)
        elif k in ('ultima_poda', 'data_plantio', 'data_medicao'):
            v = to_date(raw)
        elif k == 'saude': v = to_saude(raw)
        elif k == 'raiz_tipo': v = to_raiz(raw)
        elif k == 'codigo_orig': v = str(raw).strip()
        else: v = str(raw).strip()
        if v is None: rel['invalidos'][k] += 1; continue
        props[k] = v; rel['preenchidos'][k] += 1
    return props


# ───────────── leitura ─────────────
def ler_arvores(gpkg, tr, rel):
    c = sqlite3.connect(gpkg); c.row_factory = sqlite3.Row
    tabs = c.execute("select table_name from gpkg_contents where data_type='features'").fetchall()
    out = []
    for (tab,) in [tuple(t) for t in tabs]:
        col, gtype, srs = tuple(c.execute("select column_name, geometry_type_name, srs_id from gpkg_geometry_columns where table_name=?", (tab,)).fetchone())
        if gtype.upper() not in ('POINT', 'MULTIPOINT', 'GEOMETRY'):
            rel['avisos'].append(f'{Path(gpkg).name}/{tab}: geometria {gtype} ignorada (esperado POINT)'); continue
        trf = Transformer.from_crs(srs, 4326, always_xy=True) if srs not in (4326, 0, -1) else None
        for r in c.execute(f'select * from "{tab}"'):
            d = dict(r); g = d.pop(col, None)
            if not g or g[:2] != b'GP': continue
            fl = g[3]
            if fl & 0x10: continue                       # geometria vazia
            env = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}[(fl >> 1) & 7]; o = 8 + env
            e = '<' if g[o] == 1 else '>'
            wt = struct.unpack(e + 'I', g[o + 1:o + 5])[0]
            if ((wt & 0x0FFFFFFF) % 1000) != 1: rel['avisos'].append('geometria não-ponto ignorada'); continue
            x, y = struct.unpack(e + 'dd', g[o + 5:o + 21])
            lon, lat = trf.transform(x, y) if trf else (x, y)
            props = converter_atributos(d, list(d), rel)
            props['fonte'] = Path(gpkg).name; props.setdefault('origem', 'existente')
            out.append({'type': 'Feature', 'geometry': {'type': 'Point', 'coordinates': [round(lon, 8), round(lat, 8)]}, 'properties': props})
        amostra = c.execute(f'select * from "{tab}" limit 1').fetchone()
        extra = [k for k in (amostra.keys() if amostra else []) if k != col and norm(k) not in REV and norm(k) not in ('fid', 'ogc_fid')]
        rel['ignoradas'] = sorted(set(rel['ignoradas']) | set(extra))
    return out


def vertices(e):
    t = e.dxftype()
    if t == 'LINE': return [[(e.dxf.start.x, e.dxf.start.y), (e.dxf.end.x, e.dxf.end.y)]]
    if t == 'LWPOLYLINE':
        p = [(x, y) for x, y, *_ in e.get_points()]
        if e.closed and p: p.append(p[0])
        return [p] if len(p) >= 2 else []
    if t == 'POLYLINE':
        p = [(v.dxf.location.x, v.dxf.location.y) for v in e.vertices]
        return [p] if len(p) >= 2 else []
    if t in ('ARC', 'CIRCLE'):
        try: p = [(v.x, v.y) for v in e.flattening(0.3)]
        except Exception: return []
        return [p] if len(p) >= 2 else []
    return []


dentro = lambda p: abs(p[0] - CENTRO[0]) < RAIO and abs(p[1] - CENTRO[1]) < RAIO


def ler_dxf(path, mapa, tr, rel):
    mapa = {k.upper(): v for k, v in mapa.items()}
    m = ezdxf.readfile(path).modelspace(); linhas = collections.defaultdict(list); st = rel['dxf'].setdefault(Path(path).name, {})
    def expandir(ents, prof=0):
        # blocos (INSERT) são abertos: a rede sanitária/pluvial costuma vir dentro de blocos já posicionados
        for e in ents:
            if e.dxftype() == 'INSERT':
                if prof < 4:
                    try: yield from expandir(list(e.virtual_entities()), prof + 1)
                    except Exception: pass
            else: yield e
    for e in expandir(m):
        ly = e.dxf.layer.upper()
        if ly not in mapa: continue
        s = st.setdefault(ly, {'aceitas': 0, 'descartadas': 0})
        if e.dxftype() == 'CIRCLE' and mapa[ly][0] != 'estrutura': continue   # círculos em redes = caixas/poços, não trechos
        for pl in vertices(e):
            comp = sum(math.dist(a, b) for a, b in zip(pl, pl[1:]))
            if all(dentro(p) for p in pl) and comp <= SEGMENTO_MAX:
                linhas[ly + ('#LINHAO' if mapa[ly][0] == 'estrutura' and comp >= LINHAO_MIN else '')].append(pl); s['aceitas'] += 1
            else: s['descartadas'] += 1
    out = []
    for ly, pls in linhas.items():
        if ly.endswith('#LINHAO'): tipo, sub, nome = 'rede_eletrica', 'aerea', 'Linhão de transmissão (traço longo da camada LINHA1)'; ly = ly[:-7]
        else: tipo, sub, nome = mapa[ly]
        coords = [[[round(v, 8) for v in tr.transform(x, y)] for x, y in pl] for pl in pls]
        comp = sum(math.dist(a, b) for pl in pls for a, b in zip(pl, pl[1:]))
        out.append({'type': 'Feature', 'geometry': {'type': 'MultiLineString', 'coordinates': coords},
                    'properties': {'tipo': tipo, 'subtipo': sub, 'nome': nome, 'camada_dxf': ly, 'fonte': Path(path).name, 'comprimento_m': round(comp, 1)}})
    for ly, s in st.items():
        if s['aceitas'] == 0 and s['descartadas'] > 0:
            rel['avisos'].append(f'{Path(path).name} / {ly}: {s["descartadas"]} entidade(s), NENHUMA dentro da janela do campus — provavelmente em coordenadas locais de projeto (não georreferenciado)')
    return out


# ───────────── shapefiles (.shp) — leitor próprio, só biblioteca padrão ─────────────
# Nomes de camada do CAD "REDE_ELETRICA_IMPLANTACAO" que representam rede (o restante — topografia, edificações,
# canteiros, grade… — é desenho de projeto e é ignorado). Prefixo normalizado -> (tipo, subtipo, nome, tensão)
SHP_REDE = [
    ('5-ALIMENTADOR_PRIM', ('rede_eletrica', 'aerea', 'Alimentador primário (projeto de implantação)', 'media')),
    ('7-ALIMENTADOR_SECUND', ('rede_eletrica', 'aerea', 'Alimentador secundário (projeto de implantação)', 'baixa')),
    ('RAMAL', ('rede_eletrica', 'aerea', 'Ramal de ligação (projeto de implantação)', 'baixa')),
]


def _dbf(path):
    raw = path.read_bytes(); n, hl, rl = struct.unpack('<IHH', raw[4:12]); campos = []; o = 32
    while o < hl - 1 and raw[o] != 0x0D:
        campos.append((raw[o:o + 11].split(b'\0')[0].decode('ascii', 'replace'), chr(raw[o + 11]), raw[o + 16])); o += 32
    cpg = path.with_suffix('.cpg'); enc = cpg.read_text(errors='replace').strip() if cpg.exists() else ''
    recs = []
    for i in range(n):
        b = raw[hl + i * rl: hl + (i + 1) * rl]
        if not b: break
        pos = 1; r = {}
        for nome, tp, ln in campos:
            v = b[pos:pos + ln]; pos += ln
            for e in (enc or 'utf-8', 'cp1252'):
                try: t = v.decode(e).strip(); break
                except Exception: t = v.decode('latin-1').strip()
            r[nome] = (None if t == '' else (float(t) if tp in 'NF' and re.fullmatch(r'-?\d+(\.\d+)?', t) and ('.' in t) else int(float(t)) if tp in 'NF' and re.fullmatch(r'-?\d+(\.\d+)?', t) else t))
        recs.append(r)
    return recs


def ler_shp(path):
    """Devolve (lista de (partes, atributos), geograficas). partes = [[(x, y), ...], ...] (pontos = 1 parte de 1 vértice)."""
    path = Path(path); raw = path.read_bytes(); atr = _dbf(path.with_suffix('.dbf')) if path.with_suffix('.dbf').exists() else []
    prj = path.with_suffix('.prj').read_text(errors='replace') if path.with_suffix('.prj').exists() else ''
    geografico = 'PROJCS' not in prj.upper() and 'GEOGCS' in prj.upper(); out = []; o = 100; i = 0
    while o + 8 <= len(raw):
        ln = struct.unpack('>i', raw[o + 4:o + 8])[0] * 2; b = raw[o + 8:o + 8 + ln]; o += 8 + ln
        tp = struct.unpack('<i', b[:4])[0]; partes = []
        if tp in (1, 11, 21): partes = [[struct.unpack('<2d', b[4:20])]]
        elif tp in (8, 18, 28):
            n = struct.unpack('<i', b[36:40])[0]; partes = [[struct.unpack('<2d', b[40 + 16 * k:56 + 16 * k])] for k in range(n)]
        elif tp in (3, 13, 23, 5, 15, 25):
            nparts, npts = struct.unpack('<2i', b[36:44]); idx = list(struct.unpack('<%di' % nparts, b[44:44 + 4 * nparts])) + [npts]; base = 44 + 4 * nparts
            pts = [struct.unpack('<2d', b[base + 16 * k:base + 16 * k + 16]) for k in range(npts)]
            partes = [pts[idx[k]:idx[k + 1]] for k in range(nparts)]
        out.append((partes, atr[i] if i < len(atr) else {}, tp)); i += 1
    return out, geografico


SALTO_POSTE_MAX = 400.0              # m — vão maior que isso entre postes consecutivos indica ordem de id fora da sequência do terreno


def encadear(pts, utm):
    """Ordena pontos em uma cadeia: vizinho mais próximo a partir de cada ponto; fica a de menor comprimento total."""
    xy = [utm(*p[0]) for p in pts]; melhor = None
    for i0 in range(len(pts)):
        rest = set(range(len(pts))) - {i0}; cad = [i0]; tot = 0.0
        while rest:
            j = min(rest, key=lambda k: math.dist(xy[cad[-1]], xy[k])); tot += math.dist(xy[cad[-1]], xy[j]); cad.append(j); rest.discard(j)
        if melhor is None or tot < melhor[0]: melhor = (tot, cad)
    return [pts[i] for i in melhor[1]]


def rotulo_trecho(t):
    return 'atrás da Xiloteca' if re.search(r'ATRAS_?XILOTECA', t, re.I) else re.sub(r'^\d+$', lambda m: m.group(0), t.replace('_', ' ').title())


def ler_shapes(pasta, tr, rel):
    """Postes, faixas de segurança (buffers) e rede do projeto de implantação. Devolve features em lon/lat."""
    arqs = {f.stem.upper(): f for f in sorted(Path(pasta).rglob('*.shp'))}
    para_utm = Transformer.from_crs(4326, CRS_DXF, always_xy=True)
    feats = []
    for nome, f in arqs.items():
        # POSTES_1 / POSTES_2 são fatias de POSTES (os mesmos postes): usa só o arquivo completo
        m = re.fullmatch(r'(.+)_\d+', nome)
        if m and nome.startswith('POSTES') and m.group(1) in arqs:
            rel['avisos'].append(f'{f.name}: ignorado (já contido em {arqs[m.group(1)].name})'); continue
        try: regs, geo = ler_shp(f)
        except Exception as e: rel['avisos'].append(f'{f.name}: não foi possível ler ({e})'); continue
        st = rel['shp'].setdefault(f.name, {'lidas': len(regs), 'aceitas': 0, 'descartadas': 0})
        utm = (lambda x, y: para_utm.transform(x, y)) if geo else (lambda x, y: (x, y))     # -> UTM 20S (metros)
        ll = (lambda x, y: [round(x, 8), round(y, 8)]) if geo else (lambda x, y: [round(v, 8) for v in tr.transform(x, y)])
        comp_m = lambda pl: sum(math.dist(utm(*p), utm(*q)) for p, q in zip(pl, pl[1:]))
        if nome.startswith('POSTES'):
            pts = [(r[0][0][0], r[1]) for r in regs if r[0] and r[0][0] and dentro(utm(*r[0][0][0]))]
            st['aceitas'] = len(pts); st['descartadas'] = len(regs) - len(pts)
            principal = nome == 'POSTES'; trecho = '' if principal else ' – ' + rotulo_trecho(nome.split('_', 2)[-1] if '_' in nome else nome)
            idnum = lambda a: a['id'] if isinstance(a.get('id'), int) else None     # ids corrompidos (ex.: '****') viram None
            numerar = principal and all(idnum(a) is not None for _, a in pts) and len({idnum(a) for _, a in pts}) == len(pts)
            ordem = sorted(pts, key=lambda t: idnum(t[1])) if numerar else pts       # ordem da linha: pelo id; senão, ordem do arquivo
            if len(ordem) > 2:
                comp_ord = lambda o: sum(math.dist(utm(*p[0]), utm(*q[0])) for p, q in zip(o, o[1:]))
                salto = max(math.dist(utm(*p[0]), utm(*q[0])) for p, q in zip(ordem, ordem[1:])) > SALTO_POSTE_MAX
                enc = encadear(ordem, utm)
                # ids ausentes/corrompidos: se a ordem do arquivo for claramente mais longa que a cadeia por proximidade, usa a cadeia
                if salto or (not numerar and comp_ord(enc) < 0.85 * comp_ord(ordem)):
                    ordem = enc; rel['avisos'].append(f'{f.name}: sequência dos postes inferida por proximidade (a numeração do arquivo não segue o terreno) — confira o traçado da linha')
            for k, ((x, y), a) in enumerate(ordem):
                num = idnum(a) if numerar else k + 1
                feats.append({'type': 'Feature', 'geometry': {'type': 'Point', 'coordinates': ll(x, y)},
                              'properties': {'tipo': 'poste', 'subtipo': 'poste', 'nome': f'Poste {num}{trecho}', 'numero': num, 'camada_shp': f.stem, 'fonte': f.name}})
            if len(ordem) >= 2:
                lin = [p for p, _ in ordem]
                rotulo = 'Linhão de energia (poste a poste)' if principal else 'Ramal ' + rotulo_trecho(nome.split('_', 2)[-1]) + ' (poste a poste)'
                feats.append({'type': 'Feature', 'geometry': {'type': 'LineString', 'coordinates': [ll(x, y) for x, y in lin]},
                              'properties': {'tipo': 'rede_eletrica', 'subtipo': 'aerea', 'tensao': 'alta', 'nome': rotulo, 'camada_shp': f.stem, 'fonte': f.name, 'comprimento_m': round(comp_m(lin), 1)}})
        elif nome.startswith('BUFFER'):
            for partes, a, tp in regs:
                if tp not in (5, 15, 25): continue
                aneis = [[ll(x, y) for x, y in r] for r in partes if len(r) >= 4]
                if not aneis: continue
                d = a.get('BUFF_DIST'); trecho = rotulo_trecho(nome.split('_', 1)[1])
                feats.append({'type': 'Feature', 'geometry': {'type': 'Polygon', 'coordinates': aneis},
                              'properties': {'tipo': 'faixa_rede', 'subtipo': 'faixa', 'nome': 'Faixa de segurança da rede' + (f' ({d:g} m de cada lado)' if isinstance(d, (int, float)) else '') + f' – trecho {trecho}', 'camada_shp': f.stem, 'fonte': f.name}})
                st['aceitas'] += 1
        elif nome.startswith('REDE_ELETRICA'):
            grupos = collections.defaultdict(list)
            for partes, a, tp in regs:
                ly = (a.get('Layer') or '').upper(); alvo = next((v for k, v in SHP_REDE if ly.startswith(k)), None)
                if tp not in (3, 13, 23) or alvo is None or (a.get('Entity') or '').lower() == 'insert': st['descartadas'] += 1; continue
                for pl in partes:
                    if len(pl) >= 2 and all(dentro(utm(*p)) for p in pl) and comp_m(pl) <= SEGMENTO_MAX: grupos[ly].append((pl, alvo)); st['aceitas'] += 1
                    else: st['descartadas'] += 1
            for ly, itens in grupos.items():
                tipo, sub, nm, tensao = itens[0][1]; pls = [pl for pl, _ in itens]
                feats.append({'type': 'Feature', 'geometry': {'type': 'MultiLineString', 'coordinates': [[ll(x, y) for x, y in pl] for pl in pls]},
                              'properties': {'tipo': tipo, 'subtipo': sub, 'tensao': tensao, 'nome': nm, 'camada_shp': ly, 'fonte': f.name, 'comprimento_m': round(sum(comp_m(pl) for pl in pls), 1)}})
        else: rel['avisos'].append(f'{f.name}: camada não reconhecida (ignorada)')
    return feats


def ler_edificacoes(path, tr, rel):
    """Devolve (primarias, reserva): polígonos em lon/lat + centroide UTM."""
    m = ezdxf.readfile(path).modelspace(); prim, res = [], []; rej = 0
    for e in m:
        ly = e.dxf.layer.lower()
        if ly not in LAYERS_EDIF_PRIMARIA | LAYERS_EDIF_RESERVA or e.dxftype() != 'LWPOLYLINE' or not e.closed: continue
        p = [(x, y) for x, y, *_ in e.get_points()]
        if len(p) < 3 or not all(dentro(q) for q in p): rej += 1; continue
        a = abs(sum(p[i][0] * p[(i + 1) % len(p)][1] - p[(i + 1) % len(p)][0] * p[i][1] for i in range(len(p)))) / 2
        if not AREA_EDIF[0] <= a <= AREA_EDIF[1]: continue
        ring = [[round(v, 8) for v in tr.transform(x, y)] for x, y in p]; ring.append(ring[0])
        f = {'type': 'Feature', 'geometry': {'type': 'Polygon', 'coordinates': [ring]}, 'properties': {'area_dxf_m2': round(a, 1), 'fonte': Path(path).name}}
        f['_c'] = (sum(q[0] for q in p) / len(p), sum(q[1] for q in p) / len(p))
        (prim if ly in LAYERS_EDIF_PRIMARIA else res).append(f)
    return prim, res


def combinar_edificacoes(prim, res, rel):
    if prim:
        xs = [f['_c'][0] for f in prim]; ys = [f['_c'][1] for f in prim]
        x0, x1, y0, y1 = min(xs) - MARGEM_COBERTURA, max(xs) + MARGEM_COBERTURA, min(ys) - MARGEM_COBERTURA, max(ys) + MARGEM_COBERTURA
        mant = [f for f in res if not (x0 <= f['_c'][0] <= x1 and y0 <= f['_c'][1] <= y1)]
    else: mant = res
    rel['edificacoes_fontes'] = {'revisadas_LINHA3': len(prim), 'reserva_Linha2_mantidas': len(mant), 'reserva_Linha2_substituidas': len(res) - len(mant)}
    out = prim + mant
    for f in out: f.pop('_c', None)
    return out


# ───────────── mesclagem ─────────────
VAZIO = (None, '', 'desconhecida')
XY = lambda c, lat0: (c[0] * 111320.0 * math.cos(math.radians(lat0)), c[1] * 110574.0)


def centroide(f):
    ring = f['geometry']['coordinates'][0]; n = len(ring) - 1 or 1
    return (sum(p[0] for p in ring[:n]) / n, sum(p[1] for p in ring[:n]) / n)


def proximo_id(feats, prefixo, largura):
    mx = 0
    for f in feats:
        m = re.match(rf'^{prefixo}-(\d+)$', f['properties'].get('id', ''))
        if m: mx = max(mx, int(m.group(1)))
    cont = [mx]
    def proximo():
        cont[0] += 1
        return f'{prefixo}-{cont[0]:0{largura}d}'
    return proximo


def mesclar_arvores(velhas, novas, preferir, rel):
    base = [f for f in velhas if f['properties'].get('fonte')]; usuario = [f for f in velhas if not f['properties'].get('fonte')]
    lat0 = novas[0]['geometry']['coordinates'][1] if novas else -3.1
    grade = collections.defaultdict(list); por_cod = {}
    for f in base:
        x, y = XY(f['geometry']['coordinates'], lat0); grade[(int(x // 2), int(y // 2))].append((x, y, f))
        if f['properties'].get('codigo_orig'): por_cod.setdefault(str(f['properties']['codigo_orig']), f)
    usados = set(); novo_id = proximo_id(velhas, 'ARV', 4); res = []; nova = atual = 0
    for nf in novas:
        alvo = None; cod = nf['properties'].get('codigo_orig')
        if cod and str(cod) in por_cod and id(por_cod[str(cod)]) not in usados:
            cand = por_cod[str(cod)]; cx, cy = XY(cand['geometry']['coordinates'], lat0); nx, ny = XY(nf['geometry']['coordinates'], lat0)
            if math.hypot(cx - nx, cy - ny) <= 15.0: alvo = cand      # mesmo código, mas só vale se ainda for a mesma árvore (<= 15 m)
        if alvo is None:
            x, y = XY(nf['geometry']['coordinates'], lat0); best = 1.0
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    for (ox, oy, f) in grade.get((int(x // 2) + dx, int(y // 2) + dy), []):
                        d = math.hypot(ox - x, oy - y)
                        if id(f) not in usados and d <= best: best, alvo = d, f
        if alvo is None:
            nf['properties']['id'] = novo_id(); res.append(nf); nova += 1; continue
        usados.add(id(alvo)); p = dict(alvo['properties']); mudou = False
        for k, v in nf['properties'].items():
            if k == 'id': continue
            if p.get(k) in VAZIO or (preferir == 'arquivo' and p.get(k) != v):
                if p.get(k) != v: mudou = True
                p[k] = v
        atual += mudou; res.append({'type': 'Feature', 'geometry': nf['geometry'], 'properties': p})
    removidas = len(base) - len(usados)
    rel['arvores'] = {'novas': nova, 'atualizadas': atual, 'removidas': removidas, 'do_arquivo': len(novas), 'cadastradas_na_interface': len(usuario)}
    return res + usuario


def mesclar_edificacoes(velhas, novas, rel):
    base = [f for f in velhas if f['properties'].get('fonte')]; usuario = [f for f in velhas if not f['properties'].get('fonte')]
    lat0 = novas[0]['geometry']['coordinates'][0][0][1] if novas else -3.1
    cand = [(XY(centroide(f), lat0), f) for f in base]; usados = set(); novo_id = proximo_id(velhas, 'EDF', 3); res = []; nova = 0
    for nf in novas:
        c = XY(centroide(nf), lat0); a = nf['properties']['area_dxf_m2']; alvo = None; best = 3.0
        for (cc, f) in cand:
            if id(f) in usados: continue
            d = math.hypot(cc[0] - c[0], cc[1] - c[1]); fa = f['properties'].get('area_dxf_m2') or a
            if d <= best and 0.8 <= a / fa <= 1.25: best, alvo = d, f
        if alvo is None:
            n = novo_id(); nf['properties'].update({'id': n, 'nome': 'Edificação ' + n.split('-')[1], 'tipo': 'Outro'}); res.append(nf); nova += 1
        else:
            usados.add(id(alvo)); p = dict(alvo['properties']); p['area_dxf_m2'] = a; p['fonte'] = nf['properties']['fonte']
            res.append({'type': 'Feature', 'geometry': nf['geometry'], 'properties': p})
    rel['edificacoes'] = {'novas': nova, 'mantidas': len(usados), 'removidas': len(base) - len(usados), 'cadastradas_na_interface': len(usuario)}
    return res + usuario


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('pasta'); ap.add_argument('--saida', default='dados/zoneamento.json')
    ap.add_argument('--preferir', choices=['interface', 'arquivo'], default='interface'); ap.add_argument('--do-zero', action='store_true'); ap.add_argument('--json', action='store_true')
    ap.add_argument('--substituir', action='store_true', help='descarta edificações e infraestrutura importadas antes (mantém árvores e o que foi cadastrado na interface)')
    a = ap.parse_args(); pasta = Path(a.pasta); saida = Path(a.saida)
    tr = Transformer.from_crs(CRS_DXF, 4326, always_xy=True)
    rel = {'mapeadas': {}, 'ignoradas': [], 'invalidos': collections.Counter(), 'preenchidos': collections.Counter(), 'avisos': [], 'dxf': {}, 'shp': {}}
    arv, infra, prim, res = [], [], [], []; achou = False
    for f in sorted(pasta.rglob('*.gpkg')): achou = True; arv += ler_arvores(f, tr, rel)
    for f in sorted(pasta.rglob('*.dxf')):
        achou = True
        p1, r1 = ler_edificacoes(f, tr, rel); prim += p1; res += r1
        infra += ler_dxf(f, {**REDE_ELETRICA, **SANITARIA, **ESTRUTURAS}, tr, rel)
    shp = ler_shapes(pasta, tr, rel)
    if shp: achou = True; infra += shp
    edif = combinar_edificacoes(prim, res, rel)
    if not achou: print('Nenhum .gpkg/.dxf/.shp encontrado em', pasta, file=sys.stderr); sys.exit(2)
    antigo = {}
    if saida.exists() and not a.do_zero:
        try: antigo = json.loads(saida.read_text(encoding='utf-8'))
        except Exception: antigo = {}
    g = lambda k: (antigo.get(k) or {}).get('features', [])
    arvores = mesclar_arvores(g('arvores'), arv, a.preferir, rel) if arv else g('arvores')
    if not arv: rel['arvores'] = {'novas': 0, 'atualizadas': 0, 'removidas': 0, 'do_arquivo': 0, 'cadastradas_na_interface': len(arvores)}
    if a.substituir:
        rel['substituido'] = {'edificacoes_removidas': sum(1 for f in g('edificacoes') if f['properties'].get('fonte')), 'infra_removida': sum(1 for f in g('infra') if f['properties'].get('fonte'))}
        edificacoes = [f for f in g('edificacoes') if not f['properties'].get('fonte')] if not edif else mesclar_edificacoes([f for f in g('edificacoes') if not f['properties'].get('fonte')], edif, rel)
    else: edificacoes = mesclar_edificacoes(g('edificacoes'), edif, rel) if edif else g('edificacoes')
    mantidas = [f for f in g('infra') if not f['properties'].get('fonte')]
    novo_id = proximo_id(mantidas, 'INF', 3)
    for f in infra: f['properties']['id'] = novo_id()
    rel['infra'] = {'do_arquivo': len(infra), 'comprimento_m': round(sum(f['properties'].get('comprimento_m', 0) for f in infra)), 'cadastradas_na_interface': len(mantidas)}
    fc = lambda l: {'type': 'FeatureCollection', 'features': l}
    doc = {'versao': 1, 'atualizado': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.%f')[:-3] + 'Z', 'params': antigo.get('params') or {},
           'arvores': fc(arvores), 'infra': fc(mantidas + infra), 'edificacoes': fc(edificacoes), 'obras': fc(g('obras')), 'zonas': fc(g('zonas'))}
    saida.parent.mkdir(parents=True, exist_ok=True)
    if saida.exists():
        try: saida.replace(saida.with_name(saida.stem + '.bak.json'))
        except OSError: pass
    tmp = saida.with_name(saida.name + '.tmp'); tmp.write_text(json.dumps(doc, ensure_ascii=False), encoding='utf-8'); tmp.replace(saida)
    rel['invalidos'] = dict(rel['invalidos']); rel['preenchidos'] = dict(rel['preenchidos'])
    print(f'OK: {len(arvores)} árvores, {len(doc["infra"]["features"])} infra, {len(edificacoes)} edificações -> {saida}')
    print('REPORT:' + json.dumps(rel, ensure_ascii=False))


if __name__ == '__main__':
    main()
