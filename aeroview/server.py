#!/usr/bin/env python3
"""
AeroView — server.py  (Windows + Linux, sem Docker)
Uso:  python server.py
URL:  http://localhost:8079
"""
import http.server, urllib.request, urllib.parse, urllib.error
import subprocess, threading, time, sys, os, re, webbrowser, socketserver, json
from pathlib import Path
from admin import Admin, agora_id

PORT     = 8079
HOST     = os.environ.get('AEROVIEW_HOST', '127.0.0.1')  # use 0.0.0.0 para abrir na rede (sem autenticação!)
TPORT    = 8010
ROOT     = Path(__file__).parent.resolve()
DATA_DIR = ROOT / 'dados'
VET_EXT = ('.gpkg', '.dxf', '.shp', '.dbf', '.shx', '.prj', '.cpg')   # arquivos aceitos em dados/vetores/
VENV_DIR = ROOT / '.venv'
TBASE    = f'http://localhost:{TPORT}'

# ── VENV ─────────────────────────────────────────────────
def venv_python():
    p = VENV_DIR / ('Scripts/python.exe' if sys.platform == 'win32' else 'bin/python')
    if not p.exists():
        print('  Criando ambiente virtual .venv ...')
        subprocess.check_call([sys.executable, '-m', 'venv', str(VENV_DIR)])
    return str(p)

# ── SCRIPTS DO VENV ───────────────────────────────────────
def write_venv_scripts():
    (VENV_DIR / 'aeroview_app.py').write_text("""\
from titiler.core.factory import TilerFactory
from titiler.core.errors import DEFAULT_STATUS_CODES, add_exception_handlers
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
app = FastAPI(title="AeroView TiTiler")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
cog = TilerFactory()
app.include_router(cog.router, tags=["COG"])
add_exception_handlers(app, DEFAULT_STATUS_CODES)
@app.get("/healthz")
def health(): return {"ping": "pong"}
""", encoding='utf-8')

    (VENV_DIR / 'run_titiler.py').write_text("""\
import os, sys, sqlite3

def fix_proj():
    venv = os.path.dirname(os.path.abspath(__file__))
    best = None; best_ver = -1
    for base in ['Lib', 'lib']:
        site = os.path.join(venv, base, 'site-packages')
        if not os.path.isdir(site): continue
        for root, dirs, files in os.walk(site):
            if 'proj.db' in files:
                try:
                    con = sqlite3.connect(os.path.join(root,'proj.db'))
                    ver = con.execute("SELECT minor FROM database_layout_version").fetchone()
                    con.close()
                    minor = ver[0] if ver else 0
                    if minor > best_ver: best_ver = minor; best = root
                except Exception:
                    if best is None: best = root
    if best:
        os.environ.update({'PROJ_DATA': best, 'PROJ_LIB': best,
                           'PROJ_NETWORK': 'OFF', 'GDAL_DATA': best})
        if sys.platform == 'win32':
            bad = ('PostgreSQL', 'PostGIS', 'postgis')
            os.environ['PATH'] = os.pathsep.join(
                p for p in os.environ.get('PATH','').split(os.pathsep)
                if not any(b.lower() in p.lower() for b in bad))
        print(f'PROJ: {best} (minor={best_ver})', flush=True)

if sys.platform == 'win32':
    fix_proj()

import uvicorn
uvicorn.run('aeroview_app:app', host='127.0.0.1',
            port=int(os.environ.get('AEROVIEW_TPORT','8010')),
            log_level='warning')
""", encoding='utf-8')

    (VENV_DIR / 'make_cog.py').write_text("""\
import os, sys, sqlite3

if sys.platform == 'win32':
    venv = os.path.dirname(os.path.abspath(__file__))
    best = None; best_ver = -1
    for base in ['Lib','lib']:
        site = os.path.join(venv, base, 'site-packages')
        if not os.path.isdir(site): continue
        for root, dirs, files in os.walk(site):
            if 'proj.db' in files:
                try:
                    con = sqlite3.connect(os.path.join(root,'proj.db'))
                    ver = con.execute("SELECT minor FROM database_layout_version").fetchone()
                    con.close()
                    minor = ver[0] if ver else 0
                    if minor > best_ver: best_ver = minor; best = root
                except Exception:
                    if best is None: best = root
    if best:
        os.environ.update({'PROJ_DATA':best,'PROJ_LIB':best,'PROJ_NETWORK':'OFF'})
        bad=('PostgreSQL','PostGIS','postgis')
        os.environ['PATH']=os.pathsep.join(p for p in os.environ.get('PATH','').split(os.pathsep) if not any(b.lower() in p.lower() for b in bad))

import json
import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.shutil import copy as rio_copy
from rasterio.warp import transform_bounds

src_path, dst_path = sys.argv[1], sys.argv[2]
tmp_path = dst_path + '.tmp.tif'
print('  Lendo ' + os.path.basename(src_path) + '...')
meta = {}
with rasterio.open(src_path) as src:
    print('    %dx%dpx | %d bandas | %s' % (src.width, src.height, src.count, src.crs))
    try: meta['bounds'] = [round(v, 7) for v in transform_bounds(src.crs, 'EPSG:4326', *src.bounds)] if src.crs else None
    except Exception: meta['bounds'] = None
    meta.update(bandas=src.count, largura=src.width, altura=src.height, dtype=src.dtypes[0], nodata=src.nodata, crs=str(src.crs) if src.crs else None)
    profile = src.profile.copy()
    profile.update(driver='GTiff', tiled=True, blockxsize=512, blockysize=512,
                   compress='lzw', predictor=2 if np.dtype(src.dtypes[0]).kind != 'f' else 3, interleave='pixel', BIGTIFF='IF_SAFER')
    with rasterio.open(tmp_path, 'w', **profile) as tmp:
        # copia por blocos: nao carrega a imagem inteira na memoria (arquivos de varios GB)
        for i in range(1, src.count + 1):
            for _, win in tmp.block_windows(i):
                tmp.write(src.read(i, window=win), i, window=win)
print('  Gerando overviews...')
with rasterio.open(tmp_path, 'r+') as tmp:
    tmp.build_overviews([2, 4, 8, 16, 32, 64], Resampling.average)
    tmp.update_tags(ns='rio_overview', resampling='average')
print('  Finalizando COG...')
with rasterio.open(tmp_path) as tmp:
    rio_copy(tmp, dst_path, driver='GTiff', copy_src_overviews=True,
             tiled=True, blockxsize=512, blockysize=512,
             compress='lzw', predictor=2 if np.dtype(tmp.dtypes[0]).kind != 'f' else 3, interleave='pixel', BIGTIFF='IF_SAFER')
os.remove(tmp_path)
try:
    with rasterio.open(dst_path) as d:
        ov = d.overviews(1); f = ov[-1] if ov else 1
        a = d.read(1, out_shape=(max(1, d.height // f), max(1, d.width // f)), masked=True)
        if a.count():
            v = a.compressed().astype('float64')
            meta['stats'] = {'min': float(v.min()), 'max': float(v.max()), 'p2': float(np.percentile(v, 2)), 'p98': float(np.percentile(v, 98))}
except Exception as e:
    print('  (sem estatisticas: %s)' % e)
print('  COG: %s (%.1f MB)' % (os.path.basename(dst_path), os.path.getsize(dst_path) / 1024 / 1024))
print('META:' + json.dumps(meta))
""", encoding='utf-8')

def run_cog(src, dst):
    """Converte um GeoTIFF em COG com o python do .venv. Devolve (ok, log, metadados)."""
    vp = VENV_DIR / ('Scripts/python.exe' if sys.platform == 'win32' else 'bin/python')
    py = str(vp) if vp.exists() else sys.executable
    r = subprocess.run([py, str(VENV_DIR / 'make_cog.py'), src, dst], capture_output=True, text=True, encoding='utf-8', errors='replace', env=proj_env())
    meta = None
    for ln in r.stdout.splitlines():
        if ln.startswith('META:'):
            try: meta = json.loads(ln[5:])
            except Exception: pass
    return r.returncode == 0, (r.stdout + r.stderr), meta

_ADM = None
def get_adm():
    """Instância única do módulo de administração (recriada se DATA_DIR mudar — usado nos testes)."""
    global _ADM
    if _ADM is None or _ADM.D != DATA_DIR: _ADM = Admin(DATA_DIR, run_cog)
    return _ADM

# ── INSTALL ───────────────────────────────────────────────
def check_proj_version(py):
    r = subprocess.run([py, '-c', '''
import os, sqlite3, site
for d in site.getsitepackages():
    for root, dirs, files in os.walk(d):
        if "proj.db" in files:
            try:
                con = sqlite3.connect(os.path.join(root,"proj.db"))
                ver = con.execute("SELECT minor FROM database_layout_version").fetchone()
                con.close()
                print(ver[0] if ver else -1); raise SystemExit
            except SystemExit: raise
            except: pass
print(-1)
'''], capture_output=True, text=True, cwd=str(VENV_DIR))
    try: return int(r.stdout.strip())
    except: return -1

def install_titiler(py):
    has_titiler = subprocess.run([py, '-c', 'import titiler.core, uvicorn'], capture_output=True).returncode == 0
    need_reinstall = sys.platform == 'win32' and check_proj_version(py) < 6
    if has_titiler and not need_reinstall:
        print('  TiTiler já instalado e PROJ ok.'); return True
    if need_reinstall and has_titiler:
        print('  PROJ desatualizado — reinstalando rasterio/pyproj...')
    else:
        print('  Instalando TiTiler (~2-3 min)...')
    try:
        if sys.platform == 'win32':
            subprocess.check_call([py, '-m', 'pip', 'install',
                'rasterio==1.4.3', 'pyproj==3.7.1',
                '--only-binary', ':all:', '--force-reinstall',
                '-q', '--no-warn-script-location'])
        else:
            subprocess.check_call([py, '-m', 'pip', 'install',
                'rasterio', 'pyproj', '-q', '--no-warn-script-location'])
        if not has_titiler:
            subprocess.check_call([py, '-m', 'pip', 'install',
                'titiler.core', 'uvicorn[standard]', 'fastapi',
                '-q', '--no-warn-script-location'])
        print('  TiTiler instalado.'); return True
    except subprocess.CalledProcessError as e:
        print(f'  ERRO: {e}'); return False

# ── COG ───────────────────────────────────────────────────
def convert_tifs(py):
    tifs = [f for f in DATA_DIR.glob('*.tif') if not f.name.endswith('_cog.tif')]
    tifs += [f for f in DATA_DIR.glob('*.tiff') if not f.name.endswith('_cog.tiff')]
    if not tifs: return
    make_cog = VENV_DIR / 'make_cog.py'
    for tif in tifs:
        cog = tif.parent / (tif.stem + '_cog' + tif.suffix)
        if cog.exists(): print(f'  {cog.name}: COG já existe ✓'); continue
        r = subprocess.run([py, '-c', f'''
import os,sys,sqlite3
venv=r"{VENV_DIR}"
for base in ["Lib","lib"]:
    site=os.path.join(venv,base,"site-packages")
    if not os.path.isdir(site): continue
    for root,dirs,files in os.walk(site):
        if "proj.db" in files:
            try:
                os.environ["PROJ_DATA"]=root;os.environ["PROJ_LIB"]=root;break
            except: pass
import rasterio
with rasterio.open(r"{tif}") as src:
    print(1 if (src.is_tiled and src.overviews(1)) else 0)
'''], capture_output=True, text=True)
        if r.stdout.strip() == '1': print(f'  {tif.name}: já é COG ✓'); continue
        print(f'  Convertendo {tif.name}...')
        r2 = subprocess.run([py, str(make_cog), str(tif), str(cog)], capture_output=True, text=True)
        if r2.returncode == 0:
            print(r2.stdout.strip())
            print(f'  → Use: http://localhost:{PORT}/dados/{cog.name}')
        else:
            for line in (r2.stderr or r2.stdout or '')[-400:].splitlines():
                print(f'    {line}')

# ── START TITILER ─────────────────────────────────────────
def proj_env():
    """Ambiente com PROJ correto (Windows: evita proj.db do PostgreSQL/PostGIS)."""
    env = os.environ.copy()
    if sys.platform == 'win32':
        import sqlite3 as _sq
        bad = ('PostgreSQL', 'PostGIS', 'postgis')
        env['PATH'] = os.pathsep.join(p for p in env.get('PATH','').split(os.pathsep)
                                       if not any(b.lower() in p.lower() for b in bad))
        best = None; best_ver = -1
        for base in ['Lib']:
            site = VENV_DIR / base / 'site-packages'
            if not site.is_dir(): continue
            for root, dirs, files in os.walk(str(site)):
                if 'proj.db' in files:
                    if any(b.lower() in root.lower() for b in bad): continue
                    try:
                        con = _sq.connect(os.path.join(root,'proj.db'))
                        row = con.execute("SELECT minor FROM database_layout_version").fetchone()
                        con.close(); ver = row[0] if row else 0
                    except: ver = 0
                    if ver > best_ver: best_ver = ver; best = root
        if best:
            print(f'  PROJ: {best} (minor={best_ver})')
            env.update({'PROJ_DATA': best, 'PROJ_LIB': best,
                        'PROJ_NETWORK': 'OFF', 'GDAL_DATA': best})
    return env

def start_titiler(py):
    env = proj_env()
    env.update({'TITILER_API_CORS_ORIGINS': '*',
                'GDAL_DISABLE_READDIR_ON_OPEN': 'EMPTY_DIR',
                'GDAL_HTTP_MERGE_CONSECUTIVE_RANGES': 'YES',
                'VSI_CACHE': 'TRUE', 'AEROVIEW_TPORT': str(TPORT)})
    proc = subprocess.Popen([py, str(VENV_DIR/'run_titiler.py')], env=env,
                             cwd=str(VENV_DIR), stdout=subprocess.PIPE,
                             stderr=subprocess.STDOUT)
    print(f'  Aguardando TiTiler (porta {TPORT})...')
    for _ in range(50):
        time.sleep(0.5)
        try:
            urllib.request.urlopen(f'{TBASE}/healthz', timeout=1)
            print(f'  TiTiler OK → http://localhost:{TPORT}'); return proc
        except: pass
    proc.terminate()
    try:
        out, _ = proc.communicate(timeout=3)
        txt = out.decode(errors='replace').strip()
        if txt:
            print('  TiTiler log:')
            for line in txt.splitlines()[-20:]: print(f'    {line}')
    except: pass
    print('  AVISO: TiTiler não respondeu.'); return None

# ── HTTP SERVER ───────────────────────────────────────────
class ThreadedHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    request_queue_size = 64

class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw): super().__init__(*a, directory=str(ROOT), **kw)

    def log_message(self, fmt, *args):
        try:
            path = str(args[0]) if args else ''
            code = str(args[1]) if len(args) > 1 else ''
            if '/cog/' in path or '/proxy/' in path:
                print(f'  tile [{code}] {path[:80]}')
            elif code and code not in ('200','206','304'):
                print(f'  [{code}] {path[:80]}')
        except: pass

    def log_error(self, fmt, *args):
        try: print(f'  ERRO: {fmt % args}')
        except: pass

    def do_OPTIONS(self):
        self.send_response(200)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, PUT, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Range, Content-Type')
        self.end_headers()

    def do_GET(self):
        try:
            parsed = urllib.parse.urlparse(self.path)
            p = parsed.path
            if   p == '/debug':
                if self._exige_admin(): self._debug()
            elif p == '/api/me':                         self._json(200, {'admin': self._admin(), 'protegido': get_adm().protegido})
            elif p == '/api/catalogo':                   self._json(200, {'camadas': get_adm().catalogo_publico()})
            elif p.startswith('/api/admin/'):            self._admin_get(p, parsed.query)
            elif p == '/api/zon':                        self._zon_get()
            elif p == '/api/pedidos':                    self._pedidos_get()
            elif p == '/api/vetores':
                if self._exige_admin(): self._vetores_get()
            elif p.startswith('/cog/') or p=='/healthz': self._proxy_cog(p, parsed.query)
            elif p.startswith('/proxy/'):                self._proxy_tile(p)
            elif p.startswith('/dados/'):                self._serve_file(p)
            else:                                        super().do_GET()
        except Exception as e:
            print(f'  ERRO GET {self.path}: {e}')
            try: self.send_error(500, str(e))
            except: pass

    # ── API ZONEAMENTO_UFAM (persistência local em dados/) ──
    def _ip(self):
        ip = self.client_address[0]
        if ip in ('127.0.0.1', '::1'):                       # atrás de proxy reverso local (Caddy/Nginx)
            ip = (self.headers.get('X-Forwarded-For') or ip).split(',')[0].strip()
        return ip

    def _admin(self): return get_adm().eh_admin(self.headers.get('Cookie'))

    def _exige_admin(self):
        if self._admin(): return True
        self._json(401, {'erro': 'acesso restrito ao administrador', 'login': True}); return False

    def _body_json(self, limit=2 * 1024 * 1024):
        raw = self._read_body(limit)
        if raw is None: raise ValueError('corpo vazio ou grande demais')
        o = json.loads(raw.decode('utf-8'))
        if not isinstance(o, dict): raise ValueError('esperado objeto JSON')
        return o

    def _publico_ok(self, rel):
        """Arquivos de dados/ que qualquer visitante pode baixar (o resto é só do administrador)."""
        parts = rel.split('/')
        return parts[0] in ('camadas', 'fotos') or (len(parts) == 1 and Path(rel).suffix.lower() in ('.tif', '.tiff'))

    def _json(self, code, obj, extra=None):
        body = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        for k, v in (extra or {}).items(): self.send_header(k, v)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def _read_body(self, limit):
        n = int(self.headers.get('Content-Length') or 0)
        if n <= 0 or n > limit: return None
        return self.rfile.read(n)

    def _zon_get(self, nome='zoneamento.json'):
        fp = DATA_DIR / nome
        if not fp.exists(): self._json(404, {'erro': 'sem dados salvos'}); return
        body = fp.read_bytes()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def _pedidos_get(self):
        fp = DATA_DIR / 'pedidos.json'
        if not fp.exists(): self._json(404, {'erro': 'sem dados salvos'}); return
        db = json.loads(fp.read_bytes().decode('utf-8'))
        self._json(200, db if self._admin() else get_adm().db_publico(db))

    def _pedido_novo(self):
        try: ped = get_adm().novo_pedido(self._ip(), self._body_json())
        except PermissionError as e: self._json(429, {'erro': str(e)}); return
        except (ValueError, KeyError, TypeError) as e: self._json(400, {'erro': f'pedido inválido: {e}'}); return
        self._json(200, {'ok': True, 'pedido': ped if self._admin() else get_adm().pedido_publico(ped)})

    def _zon_put(self, nome='zoneamento.json'):
        raw = self._read_body(60 * 1024 * 1024)
        if raw is None: self._json(413, {'erro': 'corpo vazio ou grande demais'}); return
        try:
            obj = json.loads(raw.decode('utf-8'))
            if not isinstance(obj, dict): raise ValueError('esperado objeto JSON')
        except Exception as e:
            self._json(400, {'erro': f'JSON inválido: {e}'}); return
        DATA_DIR.mkdir(exist_ok=True)
        if nome == 'zoneamento.json': get_adm().snapshot_vetores('salvamento automático', minimo_s=6 * 3600)
        fp = DATA_DIR / nome
        tmp = DATA_DIR / (nome + '.tmp')
        tmp.write_bytes(raw)
        if fp.exists():
            try: os.replace(fp, DATA_DIR / (nome[:-5] + '.bak.json'))
            except Exception: pass
        os.replace(tmp, fp)
        self._json(200, {'ok': True, 'bytes': len(raw)})

    def _foto_post(self, query):
        ctype = (self.headers.get('Content-Type') or '').split(';')[0].strip().lower()
        ext = {'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp'}.get(ctype)
        if not ext: self._json(415, {'erro': 'use image/jpeg, image/png ou image/webp'}); return
        raw = self._read_body(20 * 1024 * 1024)
        if raw is None: self._json(413, {'erro': 'imagem vazia ou maior que 20 MB'}); return
        if not (raw[:3] == b'\xff\xd8\xff' or raw[:8] == b'\x89PNG\r\n\x1a\n' or (raw[:4] == b'RIFF' and raw[8:12] == b'WEBP')):
            self._json(415, {'erro': 'o conteúdo não é uma imagem válida'}); return
        if not self._admin() and not get_adm().lim_foto.permitir(self._ip()): self._json(429, {'erro': 'limite de envios por hora atingido'}); return
        q = urllib.parse.parse_qs(query)
        ident = re.sub(r'[^A-Za-z0-9_-]', '', (q.get('id') or ['foto'])[0])[:40] or 'foto'
        fdir = DATA_DIR / 'fotos'; fdir.mkdir(parents=True, exist_ok=True)
        name = f'{ident}_{int(time.time()*1000)}{ext}'
        (fdir / name).write_bytes(raw)
        self._json(200, {'ok': True, 'url': f'/dados/fotos/{name}'})

    # ── ATUALIZAÇÃO DA BASE (GPKG/DXF -> zoneamento.json) ──
    def _vetor_post(self, query):
        q = urllib.parse.parse_qs(query)
        nome = os.path.basename((q.get('nome') or [''])[0])
        nome = re.sub(r'[^\w.\- ]', '_', nome, flags=re.UNICODE).strip('. ')
        if not nome.lower().endswith(VET_EXT): self._json(415, {'erro': 'envie arquivos .gpkg, .dxf ou shapefile (.shp com .dbf/.shx/.prj/.cpg)'}); return
        n = int(self.headers.get('Content-Length') or 0)
        if n <= 0 or n > 500 * 1024 * 1024: self._json(413, {'erro': 'arquivo vazio ou maior que 500 MB'}); return
        vdir = DATA_DIR / 'vetores'; vdir.mkdir(parents=True, exist_ok=True)
        tmp = vdir / (nome + '.part'); rem = n
        with open(tmp, 'wb') as f:
            while rem > 0:
                chunk = self.rfile.read(min(1 << 20, rem))
                if not chunk: break
                f.write(chunk); rem -= len(chunk)
        if rem: tmp.unlink(missing_ok=True); self._json(400, {'erro': 'upload interrompido'}); return
        os.replace(tmp, vdir / nome)
        self._json(200, {'ok': True, 'arquivo': nome, 'bytes': n})

    def _vetores_get(self):
        vdir = DATA_DIR / 'vetores'
        arqs = sorted(p for p in vdir.glob('*') if p.suffix.lower() in VET_EXT) if vdir.exists() else []
        self._json(200, {'arquivos': [{'nome': p.name, 'bytes': p.stat().st_size, 'modificado': time.strftime('%d/%m/%Y %H:%M', time.localtime(p.stat().st_mtime))} for p in arqs]})

    _base_lock = threading.Lock()

    def _atualizar_base(self, query):
        prefer = (urllib.parse.parse_qs(query).get('preferir') or ['interface'])[0]
        if prefer not in ('interface', 'arquivo'): self._json(400, {'erro': 'preferir inválido'}); return
        vdir = DATA_DIR / 'vetores'; script = ROOT / 'scripts' / 'importar_vetores.py'
        if not vdir.exists() or not any(p.suffix.lower() in ('.gpkg', '.dxf', '.shp') for p in vdir.glob('*')):
            self._json(400, {'erro': 'Nenhum .gpkg/.dxf/.shp em dados/vetores/. Envie os arquivos primeiro.'}); return
        if not script.exists(): self._json(500, {'erro': 'scripts/importar_vetores.py não encontrado'}); return
        if not self._base_lock.acquire(blocking=False): self._json(409, {'erro': 'já existe uma atualização em andamento'}); return
        try:
            vp = ROOT / '.venv' / ('Scripts/python.exe' if sys.platform == 'win32' else 'bin/python')
            py = str(vp) if vp.exists() else sys.executable
            env = proj_env(); env['PYTHONIOENCODING'] = 'utf-8'
            if subprocess.run([py, '-c', 'import ezdxf, pyproj'], capture_output=True, env=env).returncode != 0:
                print('  Instalando ezdxf/pyproj para a atualização da base...')
                r = subprocess.run([py, '-m', 'pip', 'install', 'ezdxf', 'pyproj', '-q', '--no-warn-script-location'], capture_output=True, text=True, env=env)
                if r.returncode != 0: self._json(500, {'erro': 'falha ao instalar ezdxf/pyproj', 'log': r.stderr[-1500:]}); return
            DATA_DIR.mkdir(exist_ok=True)
            get_adm().snapshot_vetores('antes de atualizar a base')
            r = subprocess.run([py, str(script), str(vdir), '--saida', str(DATA_DIR / 'zoneamento.json'), '--preferir', prefer] + (['--substituir'] if (urllib.parse.parse_qs(query).get('substituir') or ['0'])[0] == '1' else []),
                               capture_output=True, text=True, encoding='utf-8', errors='replace', env=env, timeout=900, cwd=str(ROOT))
            if r.returncode != 0: self._json(500, {'erro': 'a conversão falhou', 'log': (r.stderr or r.stdout)[-2000:]}); return
            rel = None
            for ln in r.stdout.splitlines():
                if ln.startswith('REPORT:'): rel = json.loads(ln[7:])
            get_adm().arquivar_fontes_vetores(agora_id())
            self._json(200, {'ok': True, 'relatorio': rel, 'log': r.stdout[:400]})
        except subprocess.TimeoutExpired: self._json(504, {'erro': 'tempo esgotado (15 min)'})
        finally: self._base_lock.release()

    def do_PUT(self):
        try:
            parsed = urllib.parse.urlparse(self.path)
            if parsed.path == '/api/zon':
                if self._exige_admin(): self._zon_put()
            elif parsed.path == '/api/pedidos':
                if self._exige_admin(): self._zon_put('pedidos.json')
            elif parsed.path == '/api/admin/upload/chunk':
                if self._exige_admin(): self._admin_chunk(parsed.query)
            else: self._json(404, {'erro': 'rota inexistente'})
        except Exception as e:
            print(f'  ERRO PUT {self.path}: {e}')
            try: self._json(500, {'erro': str(e)})
            except Exception: pass

    def do_POST(self):
        try:
            parsed = urllib.parse.urlparse(self.path)
            if parsed.path == '/api/foto': self._foto_post(parsed.query)
            elif parsed.path == '/api/login': self._login()
            elif parsed.path == '/api/logout': self._json(200, {'ok': True}, {'Set-Cookie': 'av_adm=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax'})
            elif parsed.path == '/api/pedidos/novo': self._pedido_novo()
            elif parsed.path == '/api/vetor':
                if self._exige_admin(): self._vetor_post(parsed.query)
            elif parsed.path == '/api/atualizar-base':
                if self._exige_admin(): self._atualizar_base(parsed.query)
            elif parsed.path.startswith('/api/admin/'):
                if self._exige_admin(): self._admin_post(parsed.path, parsed.query)
            else: self._json(404, {'erro': 'rota inexistente'})
        except Exception as e:
            print(f'  ERRO POST {self.path}: {e}')
            try: self._json(500, {'erro': str(e)})
            except Exception: pass

    # ── ADMINISTRAÇÃO ────────────────────────────────────
    def _login(self):
        try: o = self._body_json(4096)
        except Exception: self._json(400, {'erro': 'requisição inválida'}); return
        tok, motivo = get_adm().login(self._ip(), str(o.get('senha', '')))
        if not tok: self._json(429 if 'muitas' in motivo else 401, {'erro': motivo}); return
        sec = '; Secure' if (self.headers.get('X-Forwarded-Proto') or '').lower() == 'https' else ''
        self._json(200, {'ok': True}, {'Set-Cookie': f'av_adm={tok}; Path=/; Max-Age=43200; HttpOnly; SameSite=Lax{sec}'})

    def _admin_get(self, p, query):
        if not self._exige_admin(): return
        q = urllib.parse.parse_qs(query)
        if p == '/api/admin/catalogo':
            self._json(200, dict(get_adm().catalogo_admin(), entrada=get_adm().listar_entrada(), jobs=get_adm().listar_jobs()))
        elif p == '/api/admin/jobs': self._json(200, {'jobs': get_adm().listar_jobs()})
        elif p == '/api/admin/upload/status':
            try: self._json(200, get_adm().upload_status((q.get('id') or [''])[0]))
            except KeyError as e: self._json(404, {'erro': str(e)})
        elif p == '/api/admin/historico': self._json(200, {'vetores': get_adm().historico_vetores()})
        else: self._json(404, {'erro': 'rota inexistente'})

    def _admin_chunk(self, query):
        q = urllib.parse.parse_qs(query); n = int(self.headers.get('Content-Length') or 0)
        try:
            fim = get_adm().upload_chunk((q.get('id') or [''])[0], int((q.get('offset') or ['-1'])[0]), self.rfile.read, n)
            self._json(200, {'ok': True, 'recebido': fim})
        except KeyError as e: self._json(404, {'erro': str(e)})
        except ValueError as e: self._json(409, {'erro': str(e)})

    def _admin_post(self, p, query):
        q = urllib.parse.parse_qs(query)
        try:
            if p == '/api/admin/upload/init':
                o = self._body_json(); uid = get_adm().upload_init(o.get('nome'), o.get('tamanho'), o.get('tipo'), o.get('camada_id'), o.get('nome_camada'), o.get('nota'))
                self._json(200, {'ok': True, 'id': uid})
            elif p == '/api/admin/upload/finish': self._json(200, {'ok': True, 'job': get_adm().upload_finish((q.get('id') or [''])[0])})
            elif p == '/api/admin/registrar':
                o = self._body_json(); self._json(200, {'ok': True, 'job': get_adm().registrar_entrada(o.get('arquivo'), o.get('tipo'), o.get('camada_id'), o.get('nome_camada'), o.get('nota'))})
            elif p == '/api/admin/camadas/restaurar': o = self._body_json(); self._json(200, {'ok': True, 'camada': get_adm().restaurar_versao(o.get('id'), o.get('v'))})
            elif p == '/api/admin/camadas/editar':
                o = self._body_json(); self._json(200, {'ok': True, 'camada': get_adm().editar_camada(o.get('id'), o.get('nome'), o.get('visivel'), o.get('opcoes'))})
            elif p == '/api/admin/camadas/excluir-versao': o = self._body_json(); self._json(200, {'ok': True, 'camada': get_adm().excluir_versao(o.get('id'), o.get('v'))})
            elif p == '/api/admin/camadas/excluir': o = self._body_json(); get_adm().excluir_camada(o.get('id')); self._json(200, {'ok': True})
            elif p == '/api/admin/historico/restaurar': o = self._body_json(); self._json(200, {'ok': True, 'restaurado': get_adm().restaurar_vetores(o.get('id'))})
            else: self._json(404, {'erro': 'rota inexistente'})
        except KeyError as e: self._json(404, {'erro': str(e).strip("'")})
        except (ValueError, TypeError) as e: self._json(400, {'erro': str(e)})

    # ── PROXY COG → TITILER ──────────────────────────────
    def _proxy_cog(self, path, query):
        # Corrige WebMercatorQuad duplicado
        if path.startswith('/cog/tiles/WebMercatorQuad/'):
            path = '/tiles/WebMercatorQuad/' + path[len('/cog/tiles/WebMercatorQuad/'):]
        elif path.startswith('/cog/tiles/'):
            path = '/tiles/WebMercatorQuad/' + path[len('/cog/tiles/'):]
        elif path == '/cog/info':
            path = '/info'
        elif path.startswith('/cog/point/'):
            path = '/point/' + path[len('/cog/point/'):]
        elif path.startswith('/cog/'):
            path = '/' + path[len('/cog/'):]

        if query:
            params = urllib.parse.parse_qs(query, keep_blank_values=True)
            # bidx=1,2,3 → bidx=1&bidx=2&bidx=3
            if 'bidx' in params:
                expanded = []
                for v in params['bidx']:
                    expanded.extend(b.strip() for b in v.split(',') if b.strip())
                params['bidx'] = expanded
            # Reescreve URL http://localhost/dados/X → caminho local no disco
            if 'url' in params:
                file_url = params['url'][0]
                m = re.match(r'https?://[^/]+/dados/(.+)', file_url)
                if get_adm().protegido and not self._admin() and not (m and '..' not in m.group(1) and self._publico_ok(m.group(1))):
                    self._json(403, {'erro': 'camada não permitida'}); return
                if m:
                    if '..' in m.group(1): self._json(400, {'erro': 'caminho inválido'}); return
                    local = str(DATA_DIR / m.group(1))
                    if sys.platform == 'win32':
                        local = local.replace('\\', '/')
                    # Monta query sem double-encoding do caminho
                    other = {k: v for k, v in params.items() if k != 'url'}
                    query = 'url=' + urllib.parse.quote(local, safe='/.:')
                    if other:
                        query += '&' + urllib.parse.urlencode(other, doseq=True)
                    url = TBASE + path + '?' + query
                    return self._fetch_titiler(url)
            query = urllib.parse.urlencode(params, doseq=True)

        url = TBASE + path + ('?' + query if query else '')
        return self._fetch_titiler(url)

    def _fetch_titiler(self, url):
        for attempt in range(2):
            try:
                req = urllib.request.Request(url)
                req.add_header('User-Agent', 'AeroView/1.0')
                req.add_header('Connection', 'keep-alive')
                with urllib.request.urlopen(req, timeout=180) as resp:
                    body = resp.read()
                    self.send_response(200)
                    self.send_header('Content-Type', resp.getheader('Content-Type','application/octet-stream'))
                    self.send_header('Content-Length', str(len(body)))
                    self.send_header('Access-Control-Allow-Origin', '*')
                    self.end_headers()
                    self.wfile.write(body)
                    return
            except urllib.error.HTTPError as e:
                body = e.read()
                print(f'  TiTiler {e.code}: {body[:200]}')
                self.send_response(e.code)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Access-Control-Allow-Origin', '*')
                self.end_headers()
                self.wfile.write(body)
                return
            except Exception as e:
                if attempt == 1:
                    print(f'  proxy erro: {e}')
                    try: self.send_error(502, str(e))
                    except: pass
                else:
                    time.sleep(1)

    # ── PROXY TILES EXTERNOS (ESRI, OpenTopoMap) ─────────
    def _proxy_tile(self, path):
        parts = path.lstrip('/').split('/', 2)  # ['proxy','SOURCE','z/x/y.png']
        if len(parts) < 3: self.send_error(400); return
        source, rest = parts[1], parts[2]

        no_ext = rest.rsplit('.', 1)[0]
        zxy = no_ext.split('/')
        if len(zxy) != 3: self.send_error(400, 'formato z/x/y inválido'); return
        z, x, y = zxy

        SOURCES = {
            'esri-hillshade': f'https://server.arcgisonline.com/ArcGIS/rest/services/Elevation/World_Hillshade/MapServer/tile/{z}/{y}/{x}',
            'esri-imagery':   f'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
            'opentopomap':    f'https://tile.opentopomap.org/{z}/{x}/{y}.png',
        }
        url = SOURCES.get(source)
        if not url: self.send_error(404, f'fonte desconhecida: {source}'); return

        import ssl
        # Tenta até 3 vezes
        for attempt in range(3):
            try:
                req = urllib.request.Request(url)
                req.add_header('User-Agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36')
                req.add_header('Referer', 'https://www.arcgis.com/')
                req.add_header('Accept', 'image/png,image/*,*/*')
                # OpenTopoMap tem certificado expirado — desabilita verificação só para eles
                ctx = ssl.create_default_context() if 'arcgisonline' in url else ssl._create_unverified_context()
                with urllib.request.urlopen(req, timeout=30, context=ctx) as resp:
                    body = resp.read()
                    self.send_response(200)
                    self.send_header('Content-Type', resp.getheader('Content-Type','image/png'))
                    self.send_header('Content-Length', str(len(body)))
                    self.send_header('Access-Control-Allow-Origin', '*')
                    self.send_header('Cache-Control', 'public, max-age=86400')
                    self.end_headers()
                    self.wfile.write(body)
                    return
            except Exception as e:
                if attempt == 2:
                    print(f'  TILE {source}: {e} ← {url}')
                    self.send_error(502, f'{source}: {e}')
                else:
                    time.sleep(0.5 * (attempt + 1))

    # ── SERVE ARQUIVO LOCAL ───────────────────────────────
    def _serve_file(self, path):
        rel = path.lstrip('/')
        try:
            fp = (ROOT / rel).resolve()
            if not str(fp).startswith(str(DATA_DIR) + os.sep): self.send_error(403); return
            if not self._admin() and not self._publico_ok(fp.relative_to(DATA_DIR).as_posix()): self.send_error(403); return
        except Exception: self.send_error(400); return
        if not fp.exists() or not fp.is_file(): self.send_error(404, rel); return
        size = fp.stat().st_size
        mime = {'.tif':'image/tiff','.tiff':'image/tiff','.png':'image/png',
                '.jpg':'image/jpeg','.laz':'application/octet-stream',
                '.webp':'image/webp','.json':'application/json','.geojson':'application/geo+json'
               }.get(fp.suffix.lower(),'application/octet-stream')
        rng = self.headers.get('Range','')
        if rng:
            try:
                s, e = rng.replace('bytes=','').split('-')
                s=int(s) if s else 0; e=int(e) if e else size-1; e=min(e,size-1); n=e-s+1
                self.send_response(206)
                self.send_header('Content-Type', mime)
                self.send_header('Content-Range', f'bytes {s}-{e}/{size}')
                self.send_header('Content-Length', str(n))
                self.send_header('Accept-Ranges', 'bytes')
                self.send_header('Access-Control-Allow-Origin', '*')
                self.send_header('Access-Control-Expose-Headers','Content-Range,Content-Length,Accept-Ranges')
                self.end_headers()
                with open(fp,'rb') as f:
                    f.seek(s); rem=n
                    while rem>0:
                        chunk=f.read(min(65536,rem))
                        if not chunk: break
                        self.wfile.write(chunk); rem-=len(chunk)
            except Exception as ex: self.send_error(500,str(ex))
        else:
            self.send_response(200)
            self.send_header('Content-Type', mime)
            self.send_header('Content-Length', str(size))
            self.send_header('Accept-Ranges', 'bytes')
            self.send_header('Access-Control-Allow-Origin', '*')
            self.end_headers()
            with open(fp,'rb') as f:
                while True:
                    chunk=f.read(65536)
                    if not chunk: break
                    self.wfile.write(chunk)

    # ── DEBUG ─────────────────────────────────────────────
    def _debug(self):
        files = list(DATA_DIR.glob('*.tif')) + list(DATA_DIR.glob('*.tiff'))
        lines = ['AeroView Debug', f'TiTiler: {TBASE}', f'Dados: {DATA_DIR}', '']
        for f in files[:10]:
            local = str(f).replace('\\','/')
            p = urllib.parse.quote(local, safe='/.:')
            try:
                with urllib.request.urlopen(f'{TBASE}/info?url={p}', timeout=15) as r:
                    import json; info = json.loads(r.read())
                    lines.append(f'OK   {f.name}  bounds={info.get("bounds","?")}')
            except urllib.error.HTTPError as e:
                lines.append(f'ERR  {f.name}: HTTP {e.code} {e.read().decode(errors="replace")[:100]}')
            except Exception as e:
                lines.append(f'ERR  {f.name}: {e}')
        if not files: lines.append('Nenhum .tif em dados/')
        body = '\n'.join(lines).encode('utf-8')
        self.send_response(200)
        self.send_header('Content-Type','text/plain; charset=utf-8')
        self.send_header('Content-Length',str(len(body)))
        self.end_headers(); self.wfile.write(body)

# ── MAIN ─────────────────────────────────────────────────
def main():
    DATA_DIR.mkdir(exist_ok=True)
    print('\n  ╔══════════════════════════════════════════╗')
    print('  ║       AeroView — iniciando...            ║')
    print('  ╚══════════════════════════════════════════╝\n')
    py = venv_python()
    if not install_titiler(py): sys.exit(1)
    write_venv_scripts()
    tproc = start_titiler(py)
    convert_tifs(py)
    srv = ThreadedHTTPServer((HOST, PORT), Handler)
    if get_adm().protegido: print('  🔒 Login de administrador ATIVO (AEROVIEW_ADMIN_PASSWORD)')
    elif HOST != '127.0.0.1': print('  ⚠  ATENÇÃO: servidor exposto na rede SEM senha de administrador. Defina AEROVIEW_ADMIN_PASSWORD.')
    url = f'http://localhost:{PORT}'
    print(f'\n  ✅ Frontend : {url}')
    print(f'  ✅ TiTiler  : http://localhost:{TPORT}')
    print(f'  🔍 Debug    : {url}/debug')
    print(f'  📁 Dados    : ./dados/')
    print(f'  Ctrl+C para parar\n')
    threading.Timer(1.5, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print('\n  Encerrando...')
        srv.server_close()
        if tproc: tproc.terminate()

if __name__ == '__main__':
    main()
