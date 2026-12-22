"""AeroView — administração para produção (apenas biblioteca padrão).

 • Login de administrador (senha em AEROVIEW_ADMIN_PASSWORD; cookie assinado). Sem a variável, o servidor roda
   "aberto" (modo local, como antes).
 • Catálogo de camadas raster (ortomosaico / DEM) com HISTÓRICO COMPLETO de versões: dados/catalogo.json
 • Envio em partes (retomável) e registro de arquivos colocados por SFTP em dados/entrada/
 • Conversão para COG em segundo plano (uma por vez), registro da nova versão e restauração de versões antigas
 • Histórico dos vetores (zoneamento.json): cópias com data e restauração
"""
import os, re, json, time, hmac, hashlib, base64, secrets, threading, shutil, collections
from pathlib import Path

TIPOS = {'ortomosaico': 'Ortomosaico / imagem', 'dem': 'DEM / modelo de elevação'}
EXT_RASTER = ('.tif', '.tiff')
CHUNK_MAX = 32 * 1024 * 1024
SESSAO_S = 12 * 3600


def agora_id():  return time.strftime('%Y%m%d-%H%M%S')
def agora_iso(): return time.strftime('%Y-%m-%dT%H:%M:%S%z')
def slug(s):
    import unicodedata
    s = unicodedata.normalize('NFKD', str(s)).encode('ascii', 'ignore').decode().lower()
    return re.sub(r'[^a-z0-9]+', '-', s).strip('-')[:40] or 'camada'


class Limite:
    """Limitador simples por chave (IP): no máximo `n` eventos em `janela` segundos."""
    def __init__(self, n, janela): self.n, self.j, self.ev, self.l = n, janela, collections.defaultdict(list), threading.Lock()
    def permitir(self, chave, registrar=True):
        t = time.time()
        with self.l:
            L = [x for x in self.ev[chave] if t - x < self.j]; self.ev[chave] = L
            if len(L) >= self.n: return False
            if registrar: L.append(t)
            return True


class Admin:
    def __init__(self, data_dir, cog_runner=None, senha=None):
        self.D = Path(data_dir); self.D.mkdir(parents=True, exist_ok=True)
        self.senha = os.environ.get('AEROVIEW_ADMIN_PASSWORD', '') if senha is None else senha
        self.cog_runner = cog_runner            # (src, dst) -> (ok, log, meta)
        self.lock = threading.RLock(); self.jobs = {}; self.job_sem = threading.Semaphore(1)
        self.lim_login = Limite(6, 300); self.lim_pedido = Limite(12, 3600); self.lim_foto = Limite(80, 3600)
        for p in ('camadas', 'entrada', '.uploads', 'historico'): (self.D / p).mkdir(exist_ok=True)
        self.segredo = self._segredo()
        self._recuperar_jobs()

    # ───────────── autenticação ─────────────
    @property
    def protegido(self): return bool(self.senha)

    def _segredo(self):
        f = self.D / '.segredo'
        if f.exists(): return f.read_bytes()
        s = secrets.token_bytes(32); f.write_bytes(s)
        try: os.chmod(f, 0o600)
        except OSError: pass
        return s

    def login(self, ip, senha):
        """Devolve (token|None, motivo)."""
        if not self.protegido: return self.token(), 'aberto'
        if not self.lim_login.permitir(ip, registrar=False): return None, 'muitas tentativas; aguarde alguns minutos'
        if hmac.compare_digest(hashlib.sha256((senha or '').encode()).digest(), hashlib.sha256(self.senha.encode()).digest()):
            return self.token(), 'ok'
        self.lim_login.permitir(ip); time.sleep(0.6); return None, 'senha incorreta'

    def token(self):
        corpo = base64.urlsafe_b64encode(json.dumps({'exp': int(time.time()) + SESSAO_S}).encode()).decode()
        return corpo + '.' + hmac.new(self.segredo, corpo.encode(), hashlib.sha256).hexdigest()

    def token_ok(self, tok):
        try:
            corpo, sig = (tok or '').split('.', 1)
            if not hmac.compare_digest(sig, hmac.new(self.segredo, corpo.encode(), hashlib.sha256).hexdigest()): return False
            return json.loads(base64.urlsafe_b64decode(corpo.encode()))['exp'] > time.time()
        except Exception: return False

    def eh_admin(self, cookie_header):
        if not self.protegido: return True
        for par in (cookie_header or '').split(';'):
            k, _, v = par.strip().partition('=')
            if k == 'av_adm' and self.token_ok(v): return True
        return False

    # ───────────── catálogo ─────────────
    def _cat_path(self): return self.D / 'catalogo.json'

    def catalogo(self):
        with self.lock:
            try: return json.loads(self._cat_path().read_text(encoding='utf-8'))
            except Exception: return {'camadas': []}

    def _salvar_cat(self, c):
        with self.lock:
            tmp = self._cat_path().with_suffix('.tmp'); tmp.write_text(json.dumps(c, ensure_ascii=False, indent=1), encoding='utf-8'); os.replace(tmp, self._cat_path())

    def _achar(self, c, cid): return next((x for x in c['camadas'] if x['id'] == cid), None)

    def catalogo_publico(self):
        out = []
        for c in self.catalogo()['camadas']:
            v = next((v for v in c['versoes'] if v['v'] == c.get('atual')), None)
            if not c.get('visivel', True) or not v: continue
            out.append({'id': c['id'], 'nome': c['nome'], 'tipo': c['tipo'], 'opcoes': c.get('opcoes', {}), 'versao': v['v'], 'data': v['data'],
                        'arquivo': '/dados/' + v['arquivo'], 'bounds': v.get('bounds'), 'stats': v.get('stats'), 'bandas': v.get('bandas'), 'dtype': v.get('dtype'), 'nodata': v.get('nodata')})
        return out

    def catalogo_admin(self):
        c = self.catalogo(); return {'camadas': c['camadas'], 'tipos': TIPOS}

    def editar_camada(self, cid, nome=None, visivel=None, opcoes=None):
        with self.lock:
            c = self.catalogo(); x = self._achar(c, cid)
            if not x: raise KeyError('camada inexistente')
            if nome: x['nome'] = str(nome)[:80]
            if visivel is not None: x['visivel'] = bool(visivel)
            if isinstance(opcoes, dict): x['opcoes'] = {k: v for k, v in opcoes.items() if k in ('opacidade', 'colormap', 'exaggeration', 'nodata', 'ordem') and isinstance(v, (int, float, str))}
            self._salvar_cat(c); return x

    def restaurar_versao(self, cid, v):
        with self.lock:
            c = self.catalogo(); x = self._achar(c, cid)
            if not x or not any(i['v'] == v for i in x['versoes']): raise KeyError('versão inexistente')
            x['atual'] = v; self._salvar_cat(c); return x

    def excluir_versao(self, cid, v):
        with self.lock:
            c = self.catalogo(); x = self._achar(c, cid)
            if not x: raise KeyError('camada inexistente')
            if x.get('atual') == v: raise ValueError('não é possível excluir a versão em uso; restaure outra antes')
            x['versoes'] = [i for i in x['versoes'] if i['v'] != v]
            shutil.rmtree(self.D / 'camadas' / cid / v, ignore_errors=True); self._salvar_cat(c); return x

    def excluir_camada(self, cid):
        with self.lock:
            c = self.catalogo(); c['camadas'] = [x for x in c['camadas'] if x['id'] != cid]
            shutil.rmtree(self.D / 'camadas' / cid, ignore_errors=True); self._salvar_cat(c)

    # ───────────── envio em partes ─────────────
    def _meta_up(self, uid): return self.D / '.uploads' / (uid + '.json')
    def _part_up(self, uid): return self.D / '.uploads' / (uid + '.part')

    def upload_init(self, nome, tamanho, tipo, camada_id=None, nome_camada=None, nota=''):
        nome = re.sub(r'[^\w.\- ]', '_', os.path.basename(str(nome)), flags=re.UNICODE).strip('. ')
        if not nome.lower().endswith(EXT_RASTER): raise ValueError('envie um GeoTIFF (.tif ou .tiff)')
        if tipo not in TIPOS: raise ValueError('tipo inválido')
        if not isinstance(tamanho, int) or tamanho <= 0: raise ValueError('tamanho inválido')
        uid = secrets.token_hex(8)
        self._meta_up(uid).write_text(json.dumps({'nome': nome, 'tamanho': tamanho, 'tipo': tipo, 'camada_id': camada_id or None, 'nome_camada': (nome_camada or '').strip()[:80], 'nota': str(nota)[:300]}), encoding='utf-8')
        self._part_up(uid).write_bytes(b'')
        return uid

    def upload_status(self, uid):
        m = self._meta_up(re.sub(r'\W', '', uid))
        if not m.exists(): raise KeyError('envio inexistente')
        return {'recebido': self._part_up(uid).stat().st_size, 'tamanho': json.loads(m.read_text(encoding='utf-8'))['tamanho']}

    def upload_chunk(self, uid, offset, leitor, n):
        uid = re.sub(r'\W', '', uid); st = self.upload_status(uid)
        if n <= 0 or n > CHUNK_MAX: raise ValueError('parte vazia ou maior que 32 MB')
        if offset != st['recebido']: raise ValueError(f'deslocamento inesperado (servidor tem {st["recebido"]} bytes)')
        if offset + n > st['tamanho']: raise ValueError('excede o tamanho declarado')
        with open(self._part_up(uid), 'ab') as f:
            rem = n
            while rem > 0:
                b = leitor(min(1 << 20, rem))
                if not b: break
                f.write(b); rem -= len(b)
        if rem: raise ValueError('parte interrompida')
        return offset + n

    def upload_finish(self, uid):
        uid = re.sub(r'\W', '', uid); st = self.upload_status(uid)
        if st['recebido'] != st['tamanho']: raise ValueError(f'envio incompleto: {st["recebido"]} de {st["tamanho"]} bytes')
        meta = json.loads(self._meta_up(uid).read_text(encoding='utf-8')); src = self._part_up(uid)
        with open(src, 'rb') as f: mg = f.read(4)
        if mg not in (b'II*\x00', b'MM\x00*', b'II+\x00', b'MM\x00+'): src.unlink(missing_ok=True); raise ValueError('o arquivo não é um GeoTIFF válido')
        self._meta_up(uid).unlink(missing_ok=True)
        return self._enfileirar(src, meta, mover=True)

    # ───────────── SFTP: pasta dados/entrada ─────────────
    def listar_entrada(self):
        d = self.D / 'entrada'
        return [{'arquivo': p.name, 'bytes': p.stat().st_size, 'modificado': time.strftime('%d/%m/%Y %H:%M', time.localtime(p.stat().st_mtime))}
                for p in sorted(d.iterdir()) if p.is_file() and p.suffix.lower() in EXT_RASTER]

    def registrar_entrada(self, arquivo, tipo, camada_id=None, nome_camada=None, nota=''):
        nome = os.path.basename(str(arquivo)); src = self.D / 'entrada' / nome
        if not src.is_file() or src.suffix.lower() not in EXT_RASTER: raise KeyError('arquivo não encontrado em dados/entrada/')
        if tipo not in TIPOS: raise ValueError('tipo inválido')
        # espera o arquivo parar de crescer (SFTP ainda enviando)
        t0 = src.stat().st_size; time.sleep(0.4)
        if src.stat().st_size != t0: raise ValueError('o arquivo ainda está sendo enviado; tente de novo em instantes')
        return self._enfileirar(src, {'nome': nome, 'tipo': tipo, 'camada_id': camada_id or None, 'nome_camada': (nome_camada or '').strip()[:80], 'nota': str(nota)[:300]}, mover=True)

    # ───────────── jobs (conversão COG + registro de versão) ─────────────
    def _jobs_path(self): return self.D / 'historico' / 'jobs.json'
    def _salvar_jobs(self):
        try: self._jobs_path().write_text(json.dumps(sorted(self.jobs.values(), key=lambda j: j['criado'])[-60:], ensure_ascii=False), encoding='utf-8')
        except OSError: pass
    def _recuperar_jobs(self):
        try:
            for j in json.loads(self._jobs_path().read_text(encoding='utf-8')):
                if j['estado'] in ('na fila', 'convertendo'): j['estado'] = 'erro'; j['mensagem'] = 'interrompido por reinício do servidor; envie novamente'
                self.jobs[j['id']] = j
        except Exception: pass

    def listar_jobs(self): return sorted(self.jobs.values(), key=lambda j: j['criado'], reverse=True)[:30]

    def _enfileirar(self, src, meta, mover):
        jid = secrets.token_hex(6)
        job = {'id': jid, 'arquivo': meta['nome'], 'tipo': meta['tipo'], 'estado': 'na fila', 'mensagem': '', 'criado': agora_iso(), 'camada_id': None, 'log': ''}
        self.jobs[jid] = job; self._salvar_jobs()
        threading.Thread(target=self._processar, args=(job, Path(src), meta), daemon=True).start()
        return job

    def _processar(self, job, src, meta):
        with self.job_sem:
            try:
                job['estado'] = 'convertendo'; job['mensagem'] = 'convertendo para COG (pode levar vários minutos)'; self._salvar_jobs()
                with self.lock:
                    c = self.catalogo(); cid = meta.get('camada_id')
                    if cid and not self._achar(c, cid): raise KeyError('camada de destino inexistente')
                    if not cid:
                        base = slug(meta.get('nome_camada') or Path(meta['nome']).stem); cid = base; n = 2
                        while self._achar(c, cid): cid = f'{base}-{n}'; n += 1
                v = agora_id(); dst_dir = self.D / 'camadas' / cid / v; dst_dir.mkdir(parents=True, exist_ok=True)
                orig = dst_dir / ('original' + src.suffix.lower()); dst = dst_dir / 'cog.tif'
                shutil.move(str(src), orig)
                if not self.cog_runner: raise RuntimeError('conversor COG indisponível')
                ok, log, info = self.cog_runner(str(orig), str(dst)); job['log'] = (log or '')[-1500:]
                if not ok or not dst.exists(): raise RuntimeError('a conversão para COG falhou')
                info = info or {}
                try: orig.unlink()          # o COG substitui o original (o original continua com o usuário); evita dobrar o disco
                except OSError: pass
                ver = {'v': v, 'data': agora_iso(), 'arquivo': f'camadas/{cid}/{v}/cog.tif', 'tamanho': dst.stat().st_size, 'original': meta['nome'], 'nota': meta.get('nota', ''),
                       'bounds': info.get('bounds'), 'stats': info.get('stats'), 'bandas': info.get('bandas'), 'dtype': info.get('dtype'), 'nodata': info.get('nodata'), 'largura': info.get('largura'), 'altura': info.get('altura'), 'crs': info.get('crs')}
                with self.lock:
                    c = self.catalogo(); x = self._achar(c, cid)
                    if not x:
                        x = {'id': cid, 'nome': meta.get('nome_camada') or Path(meta['nome']).stem, 'tipo': meta['tipo'], 'visivel': True, 'opcoes': {}, 'atual': None, 'versoes': []}; c['camadas'].append(x)
                    x['versoes'].insert(0, ver); x['atual'] = v; self._salvar_cat(c)
                job.update(estado='pronto', mensagem=f'versão {v} publicada', camada_id=cid)
            except Exception as e:
                job.update(estado='erro', mensagem=str(e))
                try: Path(src).unlink(missing_ok=True)
                except OSError: pass
            finally: self._salvar_jobs()

    # ───────────── histórico dos vetores ─────────────
    def _hist_dir(self): d = self.D / 'historico' / 'zoneamento'; d.mkdir(parents=True, exist_ok=True); return d

    def snapshot_vetores(self, motivo, minimo_s=0):
        f = self.D / 'zoneamento.json'
        if not f.exists(): return None
        d = self._hist_dir(); ult = max((p.stat().st_mtime for p in d.glob('*.json')), default=0)
        if minimo_s and time.time() - ult < minimo_s: return None
        sid = agora_id(); dst = d / f'{sid}.json'; n = 2
        while dst.exists(): dst = d / f'{sid}-{n}.json'; n += 1
        shutil.copy2(f, dst); (d / (dst.stem + '.motivo')).write_text(motivo, encoding='utf-8'); return dst.stem

    def historico_vetores(self):
        out = []
        for p in sorted(self._hist_dir().glob('*.json'), reverse=True):
            mf = p.with_suffix('.motivo'); r = {'id': p.stem, 'bytes': p.stat().st_size, 'motivo': mf.read_text(encoding='utf-8') if mf.exists() else ''}
            try:
                d = json.loads(p.read_text(encoding='utf-8')); r.update(arvores=len(d['arvores']['features']), infra=len(d['infra']['features']), edificacoes=len(d['edificacoes']['features']), atualizado=d.get('atualizado'))
            except Exception: pass
            out.append(r)
        return out

    def restaurar_vetores(self, sid):
        p = self._hist_dir() / (re.sub(r'[^\w-]', '', sid) + '.json')
        if not p.exists(): raise KeyError('versão inexistente')
        self.snapshot_vetores('antes de restaurar ' + p.stem)
        shutil.copy2(p, self.D / 'zoneamento.json'); return p.stem

    def arquivar_fontes_vetores(self, sid):
        """Guarda uma cópia dos arquivos-fonte (shp/gpkg/dxf) usados em uma atualização da base."""
        v = self.D / 'vetores'
        if not v.exists() or not any(v.iterdir()): return
        dst = self.D / 'historico' / 'vetores' / sid; dst.mkdir(parents=True, exist_ok=True)
        for p in v.iterdir():
            if p.is_file(): shutil.copy2(p, dst / p.name)

    # ───────────── pedidos públicos ─────────────
    def pedido_publico(self, p):
        """Remove dados pessoais (SIAPE, e-mail, telefone) para quem não é administrador."""
        p = json.loads(json.dumps(p)); s = p.get('solicitante') or {}
        for k in ('email', 'fone', 'siape'): s.pop(k, None)
        return p

    def db_publico(self, db):
        db = json.loads(json.dumps(db)); db['pedidos'] = [self.pedido_publico(p) for p in db.get('pedidos', [])]
        db['config'] = {k: v for k, v in (db.get('config') or {}).items() if k in ('setor', 'logo')}; db['seq'] = db.get('seq', {})
        return db

    def novo_pedido(self, ip, o):
        """Valida e acrescenta um pedido enviado por visitante. Devolve o pedido gravado."""
        if not self.lim_pedido.permitir(ip): raise PermissionError('limite de pedidos por hora atingido; tente mais tarde')
        s = lambda v, n: str(v if v is not None else '').strip()[:n]
        sol = o.get('solicitante') or {}
        ped = {'solicitante': {'nome': s(sol.get('nome'), 120), 'siape': s(sol.get('siape'), 30), 'vinculo': s(sol.get('vinculo'), 60), 'unidade': s(sol.get('unidade'), 120), 'email': s(sol.get('email'), 120), 'fone': s(sol.get('fone'), 40)},
               'tipo': s(o.get('tipo'), 60), 'urgencia': s(o.get('urgencia'), 60), 'motivos': [s(m, 120) for m in (o.get('motivos') or [])[:15]], 'descricao': s(o.get('descricao'), 4000), 'local': s(o.get('local'), 300)}
        rel = o.get('relacao') or {}; ped['relacao'] = {k: s(rel.get(k), 80) for k in ('ed', 'galhos', 'raiz', 'rede', 'fios')}
        for k in ('nome', 'siape', 'unidade', 'email'):
            if not ped['solicitante'][k]: raise ValueError('preencha nome, SIAPE, unidade e e-mail')
        if not ped['descricao']: raise ValueError('explique os motivos')
        arv = []
        for i, t in enumerate((o.get('arvores') or [])[:50]):
            lat, lng = float(t['lat']), float(t['lng'])
            if not (-90 < lat < 90 and -180 < lng < 180): raise ValueError('coordenadas inválidas')
            it = {'n': i + 1, 'lat': round(lat, 6), 'lng': round(lng, 6), 'ref': s(t.get('ref'), 300), 'arvoreId': s(t.get('arvoreId'), 20)}
            if isinstance(t.get('med'), dict) and len(json.dumps(t['med'])) < 3000: it['med'] = t['med']
            arv.append(it)
        if not arv: raise ValueError('marque ao menos uma árvore')
        ped['arvores'] = arv
        fotos = [f for f in (o.get('fotos') or [])[:8] if isinstance(f, str) and re.fullmatch(r'/dados/fotos/[\w.\-]+', f)]
        if not fotos: raise ValueError('envie ao menos uma foto')
        ped['fotos'] = fotos
        with self.lock:
            fp = self.D / 'pedidos.json'
            try: db = json.loads(fp.read_text(encoding='utf-8'))
            except Exception: db = {'pedidos': [], 'seq': {}, 'config': {}}
            y = time.localtime().tm_year; k = f'P{y}'; db.setdefault('seq', {}); db['seq'][k] = db['seq'].get(k, 0) + 1
            now = time.strftime('%Y-%m-%dT%H:%M:%S.000Z', time.gmtime())
            ped.update(id=secrets.token_hex(6), num=f'PCU-ARB {db["seq"][k]:04d}/{y}', criado=now, status='Recebido', historico=[{'d': now, 'e': 'Pedido registrado'}])
            db.setdefault('pedidos', []).insert(0, ped); db['atualizado'] = now
            tmp = fp.with_suffix('.tmp'); tmp.write_text(json.dumps(db, ensure_ascii=False), encoding='utf-8')
            if fp.exists(): shutil.copy2(fp, self.D / 'pedidos.bak.json')
            os.replace(tmp, fp)
        return ped
