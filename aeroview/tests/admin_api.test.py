"""Produção: login de administrador, permissões, catálogo de camadas com versões, envio em partes, SFTP, histórico de vetores."""
import sys, threading, json, tempfile, time, shutil, urllib.request, urllib.error, urllib.parse, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
import server
root = pathlib.Path(tempfile.mkdtemp()).resolve(); tmp = root / 'dados'; tmp.mkdir(); server.ROOT = root; server.DATA_DIR = tmp
srv = server.ThreadedHTTPServer(('127.0.0.1', 8096), server.Handler); threading.Thread(target=srv.serve_forever, daemon=True).start()
B = 'http://127.0.0.1:8096'; ok = lambda n: print('  ok ', n)
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k): return None
cookie = {'v': ''}
def req(method, path, data=None, ctype='application/json', admin=False, hdr=None):
    r = urllib.request.Request(B + path, data=data, method=method)
    if data is not None and ctype: r.add_header('Content-Type', ctype)
    if admin and cookie['v']: r.add_header('Cookie', cookie['v'])
    for k, v in (hdr or {}).items(): r.add_header(k, v)
    try:
        with urllib.request.urlopen(r) as x: return x.status, x.read(), x.headers
    except urllib.error.HTTPError as e: return e.code, e.read(), e.headers
J = lambda o: json.dumps(o).encode()
adm = server.get_adm()
# conversor falso (o real exige rasterio/venv): copia o arquivo e devolve metadados
adm.cog_runner = lambda src, dst: (shutil.copy(src, dst) and False) or (True, 'fake', {'bounds': [-60.0, -3.1, -59.9, -3.0], 'bandas': 3, 'stats': {'min': 1, 'max': 9, 'p2': 2, 'p98': 8}})

# 1) modo local (sem senha): tudo aberto, como antes
c, b, _ = req('GET', '/api/me'); assert json.loads(b) == {'admin': True, 'protegido': False}; ok('sem senha: modo local aberto')
c, b, _ = req('PUT', '/api/zon', J({'arvores': {'features': []}, 'infra': {'features': []}, 'edificacoes': {'features': []}})); assert c == 200; ok('sem senha: PUT /api/zon funciona')

# 2) com senha
adm.senha = 'segredo-de-teste'
c, b, _ = req('GET', '/api/me'); assert json.loads(b) == {'admin': False, 'protegido': True}; ok('visitante: admin=false')
for m, p in [('PUT', '/api/zon'), ('PUT', '/api/pedidos'), ('POST', '/api/vetor?nome=a.shp'), ('POST', '/api/atualizar-base'), ('GET', '/api/vetores'), ('GET', '/api/admin/catalogo'), ('POST', '/api/admin/upload/init'), ('GET', '/debug'), ('POST', '/api/admin/camadas/excluir')]:
    c, b, _ = req(m, p, b'{}' if m != 'GET' else None); assert c == 401, (m, p, c); 
ok('visitante recebe 401 em todas as rotas de escrita/administração')
c, b, h = req('POST', '/api/login', J({'senha': 'errada'})); assert c == 401; ok('senha errada → 401')
c, b, h = req('POST', '/api/login', J({'senha': 'segredo-de-teste'})); assert c == 200; ck = h['Set-Cookie']; assert 'HttpOnly' in ck and 'SameSite=Lax' in ck; cookie['v'] = ck.split(';')[0]; ok('login correto define cookie HttpOnly + SameSite')
c, b, _ = req('GET', '/api/me', admin=True); assert json.loads(b)['admin'] is True; ok('cookie reconhecido')
c, b, _ = req('GET', '/api/me', hdr={'Cookie': 'av_adm=' + cookie['v'].split('=')[1][:-3] + 'abc'}); assert json.loads(b)['admin'] is False; ok('cookie adulterado rejeitado')
c, b, _ = req('PUT', '/api/zon', J({'arvores': {'features': []}, 'v': 2}), admin=True); assert c == 200; ok('admin grava /api/zon')
for i in range(6): req('POST', '/api/login', J({'senha': 'x%d' % i}))
c, b, _ = req('POST', '/api/login', J({'senha': 'segredo-de-teste'})); assert c == 429; ok('bloqueio após várias tentativas erradas (429)')
adm.lim_login.ev.clear()

# 3) arquivos de dados/ só para o administrador
(tmp / 'pedidos.json').write_text(json.dumps({'pedidos': [], 'seq': {}, 'config': {}}), encoding='utf-8')
for f in ('pedidos.json', 'zoneamento.json', '.segredo', 'catalogo.json', 'historico/jobs.json'):
    c, _, _ = req('GET', '/dados/' + f); assert c in (403, 404), (f, c)
c, _, _ = req('GET', '/dados/pedidos.json', admin=True); assert c == 200; ok('/dados/*.json, .segredo etc.: 403 para visitante, 200 para admin')
png = bytes.fromhex('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000001e221bc330000000049454e44ae426082')
c, b, _ = req('POST', '/api/foto?id=P', b'<html>nao e imagem</html>', 'image/png'); assert c == 415; ok('foto: conteúdo falso com Content-Type de imagem → 415')
c, b, _ = req('POST', '/api/foto?id=P', png, 'image/png'); assert c == 200; foto = json.loads(b)['url']; c, b2, _ = req('GET', foto); assert c == 200 and b2 == png; ok('visitante envia foto e ela é pública')

# 4) pedido por visitante
ped = {'solicitante': {'nome': 'Maria', 'siape': '123', 'unidade': 'FT', 'email': 'm@ufam.edu.br', 'fone': '9999'}, 'tipo': 'Poda', 'urgencia': 'Normal', 'descricao': 'galhos secos', 'motivos': ['x'], 'arvores': [{'lat': -3.09, 'lng': -59.97, 'ref': 'perto do bloco'}], 'fotos': [foto], 'relacao': {}}
c, b, _ = req('POST', '/api/pedidos/novo', J(ped)); assert c == 200, b; r = json.loads(b)['pedido']; assert r['num'].startswith('PCU-ARB 0001/') and r['status'] == 'Recebido' and 'email' not in r['solicitante']; ok('visitante cria pedido (numeração no servidor, sem e-mail na resposta): ' + r['num'])
c, b, _ = req('POST', '/api/pedidos/novo', J(dict(ped, fotos=[]))); assert c == 400; ok('pedido sem foto → 400')
c, b, _ = req('POST', '/api/pedidos/novo', J(dict(ped, fotos=['/etc/passwd']))); assert c == 400; ok('foto fora de /dados/fotos rejeitada')
c, b, _ = req('POST', '/api/pedidos/novo', J(dict(ped, arvores=[{'lat': 999, 'lng': 1}]))); assert c == 400; ok('coordenadas inválidas → 400')
c, b, _ = req('GET', '/api/pedidos'); pub = json.loads(b); s = pub['pedidos'][0]['solicitante']; assert pub['pedidos'][0]['num'] == r['num'] and not ({'email', 'fone', 'siape'} & set(s)); ok('GET /api/pedidos público não traz SIAPE/e-mail/telefone')
c, b, _ = req('GET', '/api/pedidos', admin=True); assert json.loads(b)['pedidos'][0]['solicitante']['email'] == 'm@ufam.edu.br'; ok('administrador vê os dados completos')
c, b, _ = req('POST', '/api/pedidos/novo', J(ped)); assert json.loads(b)['pedido']['num'].startswith('PCU-ARB 0002/'); ok('numeração sequencial')

# 5) envio em partes + catálogo + versões
tif = b'II*\x00\x08\x00\x00\x00' + bytes(range(256)) * 40
c, b, _ = req('POST', '/api/admin/upload/init', J({'nome': 'ortho.png', 'tamanho': 10, 'tipo': 'ortomosaico'}), admin=True); assert c == 400; ok('extensão inválida recusada')
c, b, _ = req('POST', '/api/admin/upload/init', J({'nome': 'Orto UFAM 2026.tif', 'tamanho': len(tif), 'tipo': 'ortomosaico', 'nome_camada': 'Ortomosaico UFAM', 'nota': 'voo de dezembro'}), admin=True); assert c == 200; uid = json.loads(b)['id']
h = len(tif) // 2
c, b, _ = req('PUT', f'/api/admin/upload/chunk?id={uid}&offset=0', tif[:h], 'application/octet-stream', admin=True); assert c == 200 and json.loads(b)['recebido'] == h
c, b, _ = req('GET', f'/api/admin/upload/status?id={uid}', admin=True); assert json.loads(b)['recebido'] == h; ok('retomada: servidor informa quantos bytes já recebeu')
c, b, _ = req('PUT', f'/api/admin/upload/chunk?id={uid}&offset=5', tif[h:], 'application/octet-stream', admin=True); assert c == 409; ok('parte com deslocamento errado → 409')
c, b, _ = req('POST', f'/api/admin/upload/finish?id={uid}', b'{}', admin=True); assert c == 400; ok('finalizar incompleto → 400')
c, b, _ = req('PUT', f'/api/admin/upload/chunk?id={uid}&offset={h}', tif[h:], 'application/octet-stream', admin=True); assert c == 200
c, b, _ = req('POST', f'/api/admin/upload/finish?id={uid}', b'{}', admin=True); assert c == 200, b; jid = json.loads(b)['job']['id']
def espera(jid):
    for _ in range(100):
        c, b, _ = req('GET', '/api/admin/jobs', admin=True); j = [x for x in json.loads(b)['jobs'] if x['id'] == jid][0]
        if j['estado'] in ('pronto', 'erro'): return j
        time.sleep(0.1)
    raise AssertionError('job não terminou')
j = espera(jid); assert j['estado'] == 'pronto', j; cid = j['camada_id']; assert cid == 'ortomosaico-ufam'; ok('conversão em segundo plano concluída → camada ' + cid)
c, b, _ = req('GET', '/api/catalogo'); cat = json.loads(b)['camadas']; assert len(cat) == 1 and cat[0]['tipo'] == 'ortomosaico' and cat[0]['bounds'] == [-60.0, -3.1, -59.9, -3.0] and cat[0]['arquivo'].startswith('/dados/camadas/' + cid + '/'); v1 = cat[0]['versao']; ok('catálogo público lista a camada com bounds e URL do COG')
c, b, _ = req('GET', cat[0]['arquivo']); assert c == 200 and b == tif; ok('COG servido publicamente (/dados/camadas/...)')
time.sleep(1.1)
# nova versão da mesma camada
c, b, _ = req('POST', '/api/admin/upload/init', J({'nome': 'v2.tif', 'tamanho': len(tif), 'tipo': 'ortomosaico', 'camada_id': cid, 'nota': 'voo de janeiro'}), admin=True); uid = json.loads(b)['id']
req('PUT', f'/api/admin/upload/chunk?id={uid}&offset=0', tif, 'application/octet-stream', admin=True); c, b, _ = req('POST', f'/api/admin/upload/finish?id={uid}', b'{}', admin=True); j = espera(json.loads(b)['job']['id']); assert j['estado'] == 'pronto'
c, b, _ = req('GET', '/api/admin/catalogo', admin=True); x = json.loads(b)['camadas'][0]; assert len(x['versoes']) == 2 and x['atual'] == x['versoes'][0]['v'] != v1 and x['versoes'][0]['nota'] == 'voo de janeiro'; v2 = x['atual']; ok('histórico: 2 versões, a nova fica ativa')
c, b, _ = req('POST', '/api/admin/camadas/restaurar', J({'id': cid, 'v': v1}), admin=True); assert c == 200; c, b, _ = req('GET', '/api/catalogo'); assert json.loads(b)['camadas'][0]['versao'] == v1; ok('restaurar versão anterior')
c, b, _ = req('POST', '/api/admin/camadas/excluir-versao', J({'id': cid, 'v': v1}), admin=True); assert c == 400; ok('não exclui a versão em uso')
c, b, _ = req('POST', '/api/admin/camadas/excluir-versao', J({'id': cid, 'v': v2}), admin=True); assert c == 200 and not (tmp / 'camadas' / cid / v2).exists(); ok('exclui versão antiga e libera o disco')
c, b, _ = req('POST', '/api/admin/camadas/editar', J({'id': cid, 'visivel': False}), admin=True); c, b, _ = req('GET', '/api/catalogo'); assert json.loads(b)['camadas'] == []; ok('camada oculta some do catálogo público')
req('POST', '/api/admin/camadas/editar', J({'id': cid, 'visivel': True, 'nome': 'Orto 2026', 'opcoes': {'opacidade': 0.8, 'script': 'x'}}), admin=True); c, b, _ = req('GET', '/api/catalogo'); k = json.loads(b)['camadas'][0]; assert k['nome'] == 'Orto 2026' and k['opcoes'] == {'opacidade': 0.8}; ok('renomear / opções (campos não permitidos descartados)')
# arquivo que não é GeoTIFF
c, b, _ = req('POST', '/api/admin/upload/init', J({'nome': 'falso.tif', 'tamanho': 20, 'tipo': 'dem'}), admin=True); uid = json.loads(b)['id']; req('PUT', f'/api/admin/upload/chunk?id={uid}&offset=0', b'MZ' + b'0' * 18, 'application/octet-stream', admin=True)
c, b, _ = req('POST', f'/api/admin/upload/finish?id={uid}', b'{}', admin=True); assert c == 400 and 'GeoTIFF' in json.loads(b)['erro']; ok('arquivo que não é GeoTIFF recusado')
# conversão que falha
adm.cog_runner = lambda s, d: (False, 'boom', None)
c, b, _ = req('POST', '/api/admin/upload/init', J({'nome': 'ruim.tif', 'tamanho': len(tif), 'tipo': 'dem'}), admin=True); uid = json.loads(b)['id']; req('PUT', f'/api/admin/upload/chunk?id={uid}&offset=0', tif, 'application/octet-stream', admin=True)
c, b, _ = req('POST', f'/api/admin/upload/finish?id={uid}', b'{}', admin=True); j = espera(json.loads(b)['job']['id']); assert j['estado'] == 'erro'; ok('falha na conversão fica registrada como erro: ' + j['mensagem'])
adm.cog_runner = lambda src, dst: (shutil.copy(src, dst) and False) or (True, 'fake', {'bounds': None, 'bandas': 1})
# SFTP
(tmp / 'entrada' / 'dem_novo.tif').write_bytes(tif)
c, b, _ = req('GET', '/api/admin/catalogo', admin=True); assert [e['arquivo'] for e in json.loads(b)['entrada']] == ['dem_novo.tif']; ok('arquivo enviado por SFTP aparece em "entrada"')
c, b, _ = req('POST', '/api/admin/registrar', J({'arquivo': '../../etc/passwd', 'tipo': 'dem'}), admin=True); assert c == 404; ok('registrar: caminho fora de entrada/ recusado')
c, b, _ = req('POST', '/api/admin/registrar', J({'arquivo': 'dem_novo.tif', 'tipo': 'dem', 'nome_camada': 'DEM campus', 'nota': 'via SFTP'}), admin=True); assert c == 200, b; j = espera(json.loads(b)['job']['id']); assert j['estado'] == 'pronto' and j['camada_id'] == 'dem-campus' and not (tmp / 'entrada' / 'dem_novo.tif').exists(); ok('registrar arquivo do SFTP → camada dem-campus')
# proxy de COG não aceita caminhos arbitrários de visitante
c, b, _ = req('GET', '/cog/info?url=' + urllib.parse.quote('/etc/passwd')); assert c == 403; c, b, _ = req('GET', '/cog/info?url=' + urllib.parse.quote('http://x/dados/zoneamento.json')); assert c == 403; ok('/cog: visitante não lê arquivos fora de camadas/')

# 6) histórico dos vetores
(tmp / 'zoneamento.json').write_text(json.dumps({'arvores': {'features': [1]}, 'infra': {'features': []}, 'edificacoes': {'features': []}}), encoding='utf-8')
sid = adm.snapshot_vetores('teste'); assert sid
c, b, _ = req('PUT', '/api/zon', J({'arvores': {'features': [1, 2, 3]}, 'infra': {'features': []}, 'edificacoes': {'features': []}}), admin=True); assert c == 200
c, b, _ = req('GET', '/api/admin/historico', admin=True); hs = json.loads(b)['vetores']; t = [h for h in hs if h['motivo'] == 'teste']; assert t and t[0]['arvores'] == 1 and len(hs) >= 2; ok('histórico de vetores lista as cópias com contagens')
c, b, _ = req('POST', '/api/admin/historico/restaurar', J({'id': sid}), admin=True); assert c == 200; assert len(json.loads((tmp / 'zoneamento.json').read_text(encoding='utf-8'))['arvores']['features']) == 1; ok('restaurar versão anterior dos vetores')
c, b, _ = req('GET', '/api/admin/historico', admin=True); assert any('antes de restaurar' in h['motivo'] for h in json.loads(b)['vetores']); ok('a restauração também é guardada (dá para desfazer)')
c, b, _ = req('POST', '/api/logout', b'{}'); assert c == 200 and 'Max-Age=0' in _.get('Set-Cookie', ''); ok('logout limpa o cookie')
print('\nadmin ok')
