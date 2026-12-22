/* PedUI — aba PODA_CORTE: pedidos de poda/corte → análise técnica (parecer) → ordem de serviço.
 * Integra com o mapa do AeroView (MapLibre) e com o cadastro do ZONEAMENTO_UFAM (ZonUI.measure/updateTree).
 * Persistência: /api/pedidos (dados/pedidos.json) e /api/foto, com fallback em localStorage. */
const PedUI = (() => {
  'use strict';
  const P = window.PedCore, K = P.K;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const LS = 'aeroview.ped';
  const LOGO_PH = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="48" fill="#1d5b38"/><path d="M50 14c17 10 23 27 15 41-4 7-9 10-15 12-6-2-11-5-15-12-8-14-2-31 15-41z" fill="#8fd19e"/><rect x="47" y="52" width="6" height="24" fill="#e9f5ec"/><text x="50" y="90" font-family="Arial" font-size="11" font-weight="700" fill="#fff" text-anchor="middle">PCU</text></svg>');

  let map = null, active = false, marking = false, markPopupOff = false;
  let db = { pedidos: [], seq: {}, config: {}, atualizado: '' };
  let drafts = [], fotos = [], curAn = null, curAnId = null, curOsId = null, desEdited = false, lastStamp = '', dirty = false;
  const getP = (id) => db.pedidos.find((p) => p.id === id);
  const logo = () => db.config.logo || LOGO_PH;
  const setor = () => db.config.setor || 'Gestão da Arborização do Campus';

  function toast(msg, type) { const el = $('toast'); if (!el) return; const m = $('pedModal').style.display !== 'none'; el.style.top = m ? '18px' : ''; el.style.bottom = m ? 'auto' : ''; el.textContent = msg; el.className = 'toast show ' + (type || ''); clearTimeout(toast._t); toast._t = setTimeout(() => { el.className = 'toast'; el.style.top = ''; el.style.bottom = ''; }, 3800); }
  function badge(msg, cls) { const b = $('pedSaveBadge'); if (b) { b.textContent = msg; b.className = 'zon-badge ' + (cls || ''); } }
  const stBadge = (st) => `<span class="ped-st" style="background:${K.ST[st] || '#555'}22;color:${K.ST[st] || '#555'}">${esc(st)}</span>`;
  const rBadge = (r) => { const i = K.RISK.indexOf(r); return i < 0 ? '' : `<span class="ped-st" style="background:${K.RCOL[i]}22;color:${K.RCOL[i]}">Risco ${r}</span>`; };
  const ff = (label, inner, full) => `<div class="form-field${full ? ' full' : ''}"><label>${label}</label>${inner}</div>`;
  const opt = (list, val) => list.map((o) => `<option ${o === val ? 'selected' : ''}>${esc(o)}</option>`).join('');

  /* ───── persistência ───── */
  function payload() { return JSON.parse(JSON.stringify(db)); }
  const isAdm = () => !window.AVAuth || window.AVAuth.admin;
  function save() {
    if (!isAdm()) return;   // visitante: nada é gravado; pedidos novos vão por /api/pedidos/novo
    db.atualizado = new Date().toISOString(); dirty = true;
    try { localStorage.setItem(LS, JSON.stringify(db)); } catch (e) { /* cheio/indisponível */ }
    saveRemote();
  }
  let saving = false, again = false;
  const saveRemote = debounce(async function run() {
    if (saving) { again = true; return; } saving = true; badge('salvando…');
    try {
      const pl = payload(); const r = await fetch('/api/pedidos', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pl) });
      if (!r.ok) throw new Error('HTTP ' + r.status); lastStamp = pl.atualizado; dirty = false; badge('salvo no disco ✓', 'ok');
    } catch (e) { badge('só neste navegador (servidor indisponível)', 'err'); }
    finally { saving = false; if (again) { again = false; run(); } }
  }, 600);
  async function saveNow() { if (!isAdm()) return; try { const pl = payload(); const r = await fetch('/api/pedidos', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pl) }); if (r.ok) { lastStamp = pl.atualizado; dirty = false; } } catch (e) { /* ignorar */ } }
  async function load() {
    let srv = null, loc = null;
    if (window.AVAuth) await window.AVAuth.ready;
    try { const r = await fetch('/api/pedidos', { cache: 'no-store' }); if (r.ok) srv = await r.json(); } catch (e) { /* sem servidor */ }
    if (isAdm()) { try { const s = localStorage.getItem(LS); if (s) loc = JSON.parse(s); } catch (e) { /* ignorar */ } }
    let pick = srv; if (loc && (!srv || (loc.atualizado || '') > (srv.atualizado || ''))) pick = loc;
    if (pick && Array.isArray(pick.pedidos)) { db = Object.assign({ pedidos: [], seq: {}, config: {}, atualizado: '' }, pick); db.config = db.config || {}; db.seq = db.seq || {}; }
    lastStamp = srv ? srv.atualizado || '' : ''; if (!isAdm()) { badge('pedidos do servidor ✓', 'ok'); return; }
    if (pick === loc && loc && (!srv || (loc.atualizado || '') > (srv.atualizado || ''))) saveRemote();
    else badge(srv ? 'dados do disco ✓' : 'só neste navegador', srv ? 'ok' : 'err');
  }

  /* ───── fotos ───── */
  function shrink(file) { return new Promise((res, rej) => { const r = new FileReader(); r.onerror = rej; r.onload = () => { const im = new Image(); im.onerror = rej; im.onload = () => { const M = 1280, s = Math.min(1, M / Math.max(im.width, im.height)); const c = document.createElement('canvas'); c.width = Math.round(im.width * s); c.height = Math.round(im.height * s); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); c.toBlob((b) => (b ? res(b) : rej(new Error('blob'))), 'image/jpeg', 0.72); }; im.src = r.result; }; r.readAsDataURL(file); }); }
  const blobToDataURL = (b) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(b); });
  async function storeFoto(blob) {
    try { const r = await fetch('/api/foto?id=PED', { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob }); if (r.ok) { const j = await r.json(); if (j.url) return j.url; } } catch (e) { /* cai para dataURL */ }
    if (!isAdm()) throw new Error('não foi possível enviar a foto ao servidor');
    return blobToDataURL(blob);
  }
  function renderFotos() { $('pedFotoPrev').innerHTML = fotos.map((f, i) => `<div><img src="${f}"><button data-rm="${i}">✕</button></div>`).join(''); $('pedFotoPrev').querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', () => { fotos.splice(+b.dataset.rm, 1); renderFotos(); })); }

  /* ───── mapa: pins dos pedidos ───── */
  const SRC = 'zon-ped-src', LYR = ['zon-ped-halo', 'zon-ped-circle'];
  function pinsFC(list) { return { type: 'FeatureCollection', features: list.flatMap((p) => p.arvores.map((t) => ({ type: 'Feature', properties: { pid: p.id, n: t.n, cor: K.ST[p.status] || '#555' }, geometry: { type: 'Point', coordinates: [t.lng, t.lat] } }))) }; }
  function paintPins() {
    if (!map || !map.getSource(SRC)) return;
    map.getSource(SRC).setData(pinsFC(filtered()));
  }
  function setLayersVisible(v) { LYR.forEach((id) => { if (map && map.getLayer(id)) map.setLayoutProperty(id, 'visibility', v ? 'visible' : 'none'); }); drafts.forEach((d) => { d.marker.getElement().style.display = v ? '' : 'none'; }); }
  let reordering = false;
  function keepOnTop() {
    if (reordering || !map.getStyle()) return; const ids = map.getStyle().layers.map((l) => l.id);
    if (ids.slice(-LYR.length).join() === LYR.join()) return;
    reordering = true; try { LYR.forEach((id) => { if (map.getLayer(id)) map.moveLayer(id); }); } finally { reordering = false; }
  }
  function setupMap() {
    if (map.getSource(SRC)) return;
    map.addSource(SRC, { type: 'geojson', data: pinsFC([]) });
    map.addLayer({ id: LYR[0], type: 'circle', source: SRC, layout: { visibility: 'none' }, paint: { 'circle-radius': 13, 'circle-color': ['get', 'cor'], 'circle-opacity': 0.25 } });
    map.addLayer({ id: LYR[1], type: 'circle', source: SRC, layout: { visibility: 'none' }, paint: { 'circle-radius': 7, 'circle-color': ['get', 'cor'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
    map.on('styledata', debounce(keepOnTop, 60));
    map.on('mouseenter', LYR[1], () => { if (active && !marking) map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', LYR[1], () => { if (!marking) map.getCanvas().style.cursor = ''; });
    map.on('click', onMapClick);
  }
  function onMapClick(e) {
    if (!active) return;
    if (marking) { addDraft(e.lngLat.lng, e.lngLat.lat); return; }
    const hit = map.queryRenderedFeatures([[e.point.x - 7, e.point.y - 7], [e.point.x + 7, e.point.y + 7]], { layers: [LYR[1]] })[0];
    if (hit) openDetail(hit.properties.pid);
  }

  /* ───── 1. solicitar ───── */
  function measureAt(lng, lat) { try { return window.ZonUI && ZonUI.measure ? ZonUI.measure(lng, lat, 6) : null; } catch (e) { return null; } }
  function addDraft(lng, lat) {
    const m = measureAt(lng, lat); if (m && m.arvoreCoord) { lng = m.arvoreCoord[0]; lat = m.arvoreCoord[1]; }
    const el = document.createElement('div'); el.className = 'ped-marker'; el.textContent = drafts.length + 1;
    const d = { lng, lat, ref: '', med: m, arvoreId: m && m.arvoreId || '' };
    d.marker = new maplibregl.Marker({ element: el, draggable: true }).setLngLat([lng, lat]).addTo(map);
    d.marker.on('dragend', () => { const ll = d.marker.getLngLat(); let mm = measureAt(ll.lng, ll.lat); if (mm && mm.arvoreCoord) { d.marker.setLngLat(mm.arvoreCoord); mm = measureAt(mm.arvoreCoord[0], mm.arvoreCoord[1]); } const p = d.marker.getLngLat(); d.lng = p.lng; d.lat = p.lat; d.med = mm; d.arvoreId = mm && mm.arvoreId || ''; renderDrafts(); });
    drafts.push(d); renderDrafts();
  }
  function removeDraft(i) { drafts[i].marker.remove(); drafts.splice(i, 1); drafts.forEach((d, j) => { d.marker.getElement().textContent = j + 1; }); renderDrafts(); }
  function clearDrafts() { drafts.forEach((d) => d.marker.remove()); drafts = []; renderDrafts(); }
  function renderDrafts() {
    const box = $('pedTreeList');
    box.innerHTML = drafts.length ? drafts.map((d, i) => { const m = d.med; const info = m ? `${d.arvoreId ? '🌳 cadastro <b>' + esc(d.arvoreId) + '</b>' + (m.cadastro && (m.cadastro.popular || m.cadastro.especie) ? ' · ' + esc(m.cadastro.popular || m.cadastro.especie) : '') + '<br>' : ''}${m.edDist != null ? 'edificação a ' + m.edDist.toFixed(1) + ' m' : 'sem edificação próxima'} · ${m.redeDist != null ? 'rede a ' + m.redeDist.toFixed(1) + ' m' : 'sem rede próxima'}` : ''; return `<div class="ped-tr"><span class="ped-pin">${i + 1}</span><div style="flex:1;min-width:0"><input class="ped-in" data-ref="${i}" placeholder="Observação (opcional)" value="${esc(d.ref)}"><small>${info}${m ? '<br>' : ''}${d.lat.toFixed(5)}, ${d.lng.toFixed(5)}</small></div><button class="btn-ghost" data-rm="${i}">✕</button></div>`; }).join('') : '<small class="ped-muted">Nenhuma árvore marcada ainda.</small>';
    box.querySelectorAll('[data-ref]').forEach((el) => el.addEventListener('input', () => { drafts[+el.dataset.ref].ref = el.value; }));
    box.querySelectorAll('[data-rm]').forEach((el) => el.addEventListener('click', () => removeDraft(+el.dataset.rm)));
  }
  function setMarking(on) { marking = on; $('pedToolMark').classList.toggle('active-tool', on); if (map) map.getCanvas().style.cursor = on ? 'crosshair' : ''; }
  function relAlert() {
    const semRede = $('pr_rede').value === K.R_REDE[0]; $('pr_fios').disabled = semRede;
    const fios = K.R_FIOS.indexOf($('pr_fios').value), m = [];
    if (!semRede && fios >= 3) m.push('<b>Risco elétrico:</b> não se aproxime nem tente remover galhos. Se houver faíscas ou fio no chão, isole o local e acione a concessionária de energia. O pedido será marcado como urgente.');
    if ($('pr_galhos').value === 'Encostando na estrutura') m.push('Galhos encostando na edificação: evite a circulação sob a copa até a vistoria.');
    $('pr_alert').innerHTML = m.join('<br>'); $('pr_alert').style.display = m.length ? 'block' : 'none';
  }
  const readRel = () => { const semRede = $('pr_rede').value === K.R_REDE[0]; return { ed: $('pr_ed').value, galhos: $('pr_galhos').value, raiz: $('pr_raiz').value, rede: $('pr_rede').value, fios: semRede ? '' : $('pr_fios').value }; };
  async function submitPedido() {
    const v = (id) => $(id).value.trim();
    const falta = [['ps_nome', 'nome'], ['ps_siape', 'SIAPE'], ['ps_unidade', 'unidade'], ['ps_email', 'e-mail'], ['pp_desc', 'explicação dos motivos']].filter(([id]) => !v(id)).map((x) => x[1]);
    if (falta.length) return toast('Preencha: ' + falta.join(', ') + '.', 'error');
    if (!drafts.length) return toast('Marque ao menos uma árvore no mapa.', 'error');
    if (!fotos.length) return toast('Envie ao menos uma foto.', 'error');
    if (!$('pp_decl').checked) return toast('Confirme a declaração para enviar.', 'error');
    const now = new Date().toISOString(), rel = readRel();
    const p = { id: uid(), num: 'PCU-ARB ' + P.nextNum(db, 'P'), criado: now,
      solicitante: { nome: v('ps_nome'), siape: v('ps_siape'), vinculo: v('ps_vinculo'), unidade: v('ps_unidade'), email: v('ps_email'), fone: v('ps_fone') },
      tipo: v('pp_tipo'), urgencia: K.R_FIOS.indexOf(rel.fios) >= 3 ? 'Urgente – risco elétrico' : v('pp_urg'), relacao: rel,
      motivos: [...document.querySelectorAll('#pp_motivos input:checked')].map((i) => i.value), descricao: v('pp_desc'), local: v('pp_local'),
      arvores: drafts.map((d, i) => ({ n: i + 1, lat: +d.lat.toFixed(6), lng: +d.lng.toFixed(6), ref: d.ref.trim(), arvoreId: d.arvoreId || '', med: d.med || null })),
      fotos: fotos.slice(), status: 'Recebido', historico: [{ d: now, e: 'Pedido registrado' }] };
    let pub = p;
    if (!isAdm()) {
      try {
        const r = await fetch('/api/pedidos/novo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(p) }); const j = await r.json().catch(() => ({}));
        if (!r.ok) return toast(j.erro || ('Falha ao enviar (HTTP ' + r.status + ')'), 'error');
        pub = j.pedido;
      } catch (e) { return toast('Sem conexão com o servidor; tente novamente.', 'error'); }
      db.pedidos.unshift(pub);
    } else { db.pedidos.unshift(p); save(); }
    clearDrafts(); fotos = []; renderFotos(); setMarking(false);
    ['pp_desc', 'pp_local'].forEach((id) => { $(id).value = ''; }); document.querySelectorAll('#pp_motivos input').forEach((i) => { i.checked = false; });
    ['pr_ed', 'pr_galhos', 'pr_raiz', 'pr_rede', 'pr_fios'].forEach((id) => { $(id).selectedIndex = 0; }); relAlert(); $('pp_decl').checked = false;
    renderPub(); showSub('pub');
    openModal('Pedido registrado', `<p>Número do pedido: <b>${esc(pub.num)}</b></p><p>Acompanhe a análise, o parecer e a ordem de serviço na lista de pedidos.</p>`);
  }

  /* ───── painel de pedidos ───── */
  const filtered = () => { const q = $('pf_txt').value.toLowerCase().trim(), st = $('pf_st').value; return db.pedidos.filter((p) => (!st || p.status === st) && (!q || [p.num, p.solicitante.nome, p.solicitante.unidade, p.local, p.tipo, p.descricao].join(' ').toLowerCase().includes(q))); };
  function renderPub() {
    const L = filtered();
    $('pedList').innerHTML = L.length ? L.map((p) => `<div class="zon-item" data-id="${p.id}"><div><b>${esc(p.num)}</b> · ${esc(p.tipo)} · ${p.arvores.length} árv.<small>${P.fmt(p.criado)} · ${esc(p.solicitante.unidade)}${p.local ? ' · ' + esc(p.local) : ''}</small></div><div style="text-align:right">${p.urgencia.startsWith('Urgente') ? '<span class="ped-st" style="background:#b4231822;color:#b42318">Urgente</span> ' : ''}${rBadge(P.maxRisk(p))} ${stBadge(p.status)}</div></div>`).join('') : `<div class="empty-group" style="padding:12px">Nenhum pedido encontrado.${db.pedidos.length ? '' : ' Use "Carregar pedido de exemplo" em ⚙ para testar.'}</div>`;
    $('pedList').querySelectorAll('.zon-item').forEach((el) => el.addEventListener('click', () => { const p = getP(el.dataset.id); if (p && p.arvores[0] && map) map.easeTo({ center: [p.arvores[0].lng, p.arvores[0].lat], zoom: Math.max(map.getZoom(), 18), duration: 500 }); openDetail(el.dataset.id); }));
    paintPins();
  }
  function fitPins() { const L = filtered(); if (!L.length || !map) return; const b = new maplibregl.LngLatBounds(); L.forEach((p) => p.arvores.forEach((t) => b.extend([t.lng, t.lat]))); map.fitBounds(b, { padding: 80, maxZoom: 18, duration: 600 }); }
  function openDetail(id) {
    const p = getP(id), s = p.solicitante, a = p.analise;
    const gm = (t) => `<a target="_blank" rel="noopener" href="https://www.google.com/maps?q=${t.lat},${t.lng}">${t.lat}, ${t.lng}</a>`;
    openModal(esc(p.num), `<p>${stBadge(p.status)} ${rBadge(P.maxRisk(p))}</p><table class="ped-t"><tr><th>Data</th><td>${P.fmt(p.criado)}</td></tr><tr><th>Solicitante</th><td>${esc(s.nome)} – ${esc(s.vinculo)}</td></tr><tr><th>Unidade</th><td>${esc(s.unidade)}</td></tr><tr><th>Ação solicitada</th><td>${esc(p.tipo)} · ${esc(p.urgencia)}</td></tr><tr><th>Local</th><td>${esc(p.local || '—')}</td></tr><tr><th>Motivos</th><td>${esc(p.motivos.join('; ') || '—')}</td></tr>${p.relacao ? `<tr><th>Edificações e rede</th><td>${esc(P.relTxt(p))}</td></tr>` : ''}<tr><th>Explicação</th><td>${esc(p.descricao)}</td></tr>
      <tr><th>Árvores</th><td>${p.arvores.map((t) => `${t.n}. ${gm(t)}${t.arvoreId ? ' · cadastro ' + esc(t.arvoreId) : ''}${t.ref ? ' – ' + esc(t.ref) : ''}${a && a.arvores[t.n - 1] ? ` → <b>${esc(P.decTxt(a.arvores[t.n - 1]))}</b>` : ''}`).join('<br>')}</td></tr>
      ${a ? `<tr><th>Parecer</th><td>nº ${esc(a.num)} – ${P.fmt(a.data)} – ${esc(a.avaliador.nome)}</td></tr>` : ''}${p.os ? `<tr><th>Ordem de serviço</th><td>nº ${esc(p.os.num)} – prazo ${P.fmt(p.os.prazo)}${p.os.exec ? ` – executada em ${P.fmt(p.os.exec.data)}` : ''}</td></tr>` : ''}
      <tr><th>Histórico</th><td>${p.historico.map((h) => `${P.fmt(h.d)} – ${esc(h.e)}`).join('<br>')}</td></tr></table>
      <div class="ped-thumbs">${p.fotos.map((f) => `<div><a href="${f}" target="_blank"><img src="${f}"></a></div>`).join('')}</div>
      <div class="ped-row" style="margin-top:12px">${a ? `<button class="btn-primary" id="pdParecer">Ver parecer</button>` : `<button class="btn-primary" id="pdAnalisar">Analisar</button>`}${p.os ? `<button class="btn-ghost" id="pdOS">Ver OS</button>` : ''}<button class="btn-ghost" id="pdDel" style="color:var(--danger);border-color:var(--danger)">Excluir</button></div>`);
    const b = (i, f) => { const el = $(i); if (el) el.addEventListener('click', f); };
    b('pdParecer', () => showParecer(id)); b('pdOS', () => showOS(id)); b('pdAnalisar', () => { closeModal(); showSub('an'); $('paSel').value = id; loadAnalysis(id); });
    b('pdDel', () => { if (!confirm('Excluir este pedido (e seu parecer/OS)?')) return; db.pedidos = db.pedidos.filter((x) => x.id !== id); save(); closeModal(); renderPub(); fillAnSel(); fillOsSel(); toast('Pedido excluído.'); });
  }
  function renderCriterios() {
    const mx = (rows, cols, M, names, rl, cl) => `<table class="ped-t ped-mx"><tr><th>${rl} ↓ / ${cl} →</th>${cols.map((c) => `<th>${c}</th>`).join('')}</tr>${rows.map((r, i) => `<tr><th>${r}</th>${cols.map((c, j) => `<td class="${names === K.RISK ? 'pr' + M[i][j] : ''}">${names[M[i][j]]}</td>`).join('')}</tr>`).join('')}</table>`;
    return `<p><small>Método simplificado de avaliação de risco de árvores, inspirado na metodologia TRAQ (International Society of Arboriculture), aplicado por vistoria visual. Cada árvore do pedido é avaliada individualmente.</small></p>
    <p><b>Passo 1 – Probabilidade de falha e impacto</b> (falha × ocupação do alvo)</p>${mx(K.PF, K.ALVO, K.M1, K.FI, 'Falha', 'Ocupação do alvo')}
    <p><small>Ocupação do alvo: ${K.ALVO.map((a, i) => `<b>${a}</b> = ${K.ALVO_D[i]}`).join('; ')}.</small></p>
    <p><b>Passo 2 – Classificação do risco</b> (passo 1 × consequência)</p>${mx(K.FI, K.CONS, K.M2, K.RISK, 'Falha e impacto', 'Consequência')}
    <p><b>Edificações e rede elétrica</b> – o raio de queda é igual à altura da árvore:</p>
    <table class="ped-t"><tr><th>Critério</th><th>Situação</th><th>Efeito</th></tr>${K.REGRAS_CONS.map((r) => `<tr><td><b>${r[0]}</b></td><td>${r[1]}</td><td>${r[2]}</td></tr>`).join('')}</table>
    <p><b>Passo 3 – Regra de decisão</b> (na ordem; vale a primeira que se encaixa)</p>
    <table class="ped-t"><tr><th>Critério</th><th>Situação</th><th>Decisão sugerida</th></tr>${K.REGRAS.map((r) => `<tr><td><b>${r[0]}</b></td><td>${r[1]}</td><td>${r[2]}</td></tr>`).join('')}</table>
    <p><small>Prioridade da execução conforme o maior risco: Extremo → imediata (até 2 dias); Alto → até 7 dias; Moderado → até 30 dias; Baixo → programada (até 90 dias). Galhos tocando ou a menos de 1 m da rede elevam a prioridade para Imediata (média/alta tensão) ou, no mínimo, Alta (baixa tensão/telecom). Serviços próximos à rede só são executados com rede desligada ou acompanhamento da concessionária, por profissional habilitado (NR-10). O especialista pode divergir da sugestão automática, com justificativa registrada no parecer. Corte de espécie protegida ou imune de corte exige verificação de autorização junto ao órgão ambiental competente, e todo corte gera recomendação de plantio compensatório.</small></p>`;
  }

  /* ───── 2. análise ───── */
  function fillAnSel() {
    const opts = db.pedidos.filter((p) => ['Recebido', 'Analisado', 'Sem intervenção'].includes(p.status));
    $('paSel').innerHTML = '<option value="">— Selecione —</option>' + opts.map((p) => `<option value="${p.id}">${esc(p.num)} · ${esc(p.solicitante.unidade)} · ${esc(p.status)}</option>`).join('');
    if (curAnId && opts.some((p) => p.id === curAnId)) $('paSel').value = curAnId; else { $('paWrap').style.display = 'none'; curAnId = null; }
  }
  function medNow(t) { const m = measureAt(t.lng, t.lat); return m || t.med || null; }
  function loadAnalysis(id) {
    curAnId = id || null; if (!id) { $('paWrap').style.display = 'none'; return; }
    const p = getP(id);
    curAn = p.analise ? JSON.parse(JSON.stringify(p.analise)) : { arvores: p.arvores.map((t) => { const a = P.newTreeAn(t, p, medNow(t)); a.arvoreId = t.arvoreId || ''; a.medTxt = medResumo(medNow(t)); return a; }), avaliador: {}, data: P.hoje(), conc: '', rec: '' };
    curAn.arvores.forEach(P.normTree);
    $('paWrap').style.display = 'block'; const s = p.solicitante;
    $('paResumo').innerHTML = `<p style="font-size:12px;line-height:1.5"><b>${esc(p.num)}</b> · ${P.fmt(p.criado)} · ${stBadge(p.status)}<br><b>Solicitante:</b> ${esc(s.nome)} (${esc(s.vinculo)}, SIAPE ${esc(s.siape)}) – ${esc(s.unidade)} · ${esc(s.email)}${s.fone ? ' · ' + esc(s.fone) : ''}<br><b>Ação solicitada:</b> ${esc(p.tipo)} · ${esc(p.urgencia)}<br><b>Local:</b> ${esc(p.local || '—')}<br><b>Motivos:</b> ${esc(p.motivos.join('; ') || '—')}${p.relacao ? `<br><b>Edificações e rede (informado):</b> ${esc(P.relTxt(p))}` : ''}<br><b>Explicação:</b> ${esc(p.descricao)}</p><div class="ped-thumbs">${p.fotos.map((f) => `<div><a href="${f}" target="_blank"><img src="${f}"></a></div>`).join('')}</div>`;
    const av = curAn.avaliador || {}, la = db.config.lastAval || {};
    $('pa_nome').value = av.nome || la.nome || ''; $('pa_cargo').value = av.cargo || la.cargo || ''; $('pa_siape').value = av.siape || la.siape || ''; $('pa_reg').value = av.reg || la.reg || '';
    $('pa_data').value = curAn.data || P.hoje(); $('pa_conc').value = curAn.conc || ''; $('pa_rec').value = curAn.rec || '';
    renderTrees(); if (!curAn.conc) genTexts(false);
    if (map && p.arvores[0]) map.easeTo({ center: [p.arvores[0].lng, p.arvores[0].lat], zoom: Math.max(map.getZoom(), 19), duration: 500 });
  }
  function medResumo(m) { if (!m) return ''; const x = []; if (m.arvoreId) x.push(`cadastro ${m.arvoreId}`); if (m.edDist != null) x.push(`edificação "${m.edNome}" a ${m.edDist.toFixed(1)} m`); if (m.redeDist != null) x.push(`rede elétrica a ${m.redeDist.toFixed(1)} m`); if (m.tubDist != null && m.tubDist < 10) x.push(`tubulação a ${m.tubDist.toFixed(1)} m`); return x.join(' · '); }
  const sel = (i, f, list, val) => `<select class="styled-select" data-i="${i}" data-f="${f}">${opt(list, val)}</select>`;
  const chk = (i, arr, list, vals) => `<div class="ped-checks">${list.map((o) => `<label><input type="checkbox" data-i="${i}" data-arr="${arr}" value="${esc(o)}" ${vals.includes(o) ? 'checked' : ''}>${esc(o)}</label>`).join('')}</div>`;
  function renderTrees() {
    const p = getP(curAnId);
    $('paTrees').innerHTML = curAn.arvores.map((t, i) => { const ref = p.arvores[i] && p.arvores[i].ref; return `<div class="ped-card" id="tc${i}">
      <h3><span class="ped-pin">${t.n}</span> Árvore ${t.n}${ref ? ` <small class="ped-muted" style="margin:0">– ${esc(ref)}</small>` : ''} <span id="rk${i}"></span></h3>
      ${t.medTxt ? `<small class="ped-muted" style="margin:0 0 6px">📐 Medido no mapa (base vetorial, confirmar na vistoria): ${esc(t.medTxt)}</small>` : ''}
      <h4>Identificação</h4><div class="ped-grid">
        ${ff('Nome popular', `<input class="ped-in" data-i="${i}" data-f="popular" value="${esc(t.popular)}">`)}${ff('Nome científico', `<input class="ped-in" data-i="${i}" data-f="especie" value="${esc(t.especie)}">`)}
        ${ff('DAP (cm)', `<input class="ped-in" data-i="${i}" data-f="dap" inputmode="decimal" value="${esc(t.dap)}">`)}${ff('Altura estimada (m)', `<input class="ped-in" data-i="${i}" data-f="altura" inputmode="decimal" value="${esc(t.altura)}">`)}
        ${ff('Fitossanidade', sel(i, 'fito', K.FITO, t.fito))}<div class="form-field" style="justify-content:flex-end"><label class="ped-inl"><input type="checkbox" data-i="${i}" data-f="protegida" ${t.protegida ? 'checked' : ''}> Espécie protegida ou imune de corte</label></div></div>
      <h4>Defeitos em tronco e raízes</h4>${chk(i, 'defeitos', K.DEF_CRIT, t.defeitos)}
      <h4>Defeitos na copa</h4>${chk(i, 'defeitos', K.DEF_COPA, t.defeitos)}
      <h4>Outros conflitos</h4>${chk(i, 'conflitos', K.CONFL, t.conflitos)}
      <h4>Relação com edificações</h4><div class="ped-grid">
        ${ff('Distância do tronco à edificação (m)', `<input class="ped-in" data-i="${i}" data-f="ed_dist" inputmode="decimal" placeholder="vazio se não houver" value="${esc(t.ed_dist)}">`)}${ff('Copa em relação à edificação', sel(i, 'ed_copa', K.ED_COPA, t.ed_copa))}${ff('Raízes em relação à edificação', sel(i, 'ed_raiz', K.ED_RAIZ, t.ed_raiz), true)}</div>
      <h4>Relação com a rede elétrica</h4><div class="ped-grid">
        ${ff('Rede próxima', sel(i, 'rede_tipo', K.REDE_T, t.rede_tipo))}${ff('Galhos × fios', sel(i, 'rede_dist', K.REDE_D, t.rede_dist))}${ff('Distância horizontal do tronco à rede (m)', `<input class="ped-in" data-i="${i}" data-f="rede_hdist" inputmode="decimal" value="${esc(t.rede_hdist)}">`, true)}</div>
      <div class="ped-sug if" id="if${i}"></div>
      <h4>Avaliação de risco</h4><div class="ped-grid">${ff('Probabilidade de falha', sel(i, 'pf', K.PF, t.pf))}${ff('Ocupação do alvo', sel(i, 'alvo', K.ALVO, t.alvo))}${ff('Consequência da queda', sel(i, 'cons', K.CONS, t.cons), true)}</div>
      <div class="ped-sug" id="sg${i}"></div>
      <h4>Decisão</h4><div class="ped-grid">${ff('Decisão', sel(i, 'decisao', K.DECS, t.decisao))}<div id="tpw${i}" class="form-field"><label>Tipo de poda</label>${sel(i, 'tipoPoda', ['', ...K.PODAS], t.tipoPoda)}</div>
      ${ff(`<span id="jl${i}">Justificativa</span>`, `<textarea class="ped-in" rows="3" data-i="${i}" data-f="just" placeholder="Fundamento técnico da decisão">${esc(t.just)}</textarea>`, true)}</div></div>`; }).join('');
    curAn.arvores.forEach((t, i) => updTree(i));
  }
  function onTreeEv(e) {
    const el = e.target, i = +el.dataset.i; if (isNaN(i) || !curAn) return; const t = curAn.arvores[i];
    if (el.dataset.arr) { const a = t[el.dataset.arr]; if (el.checked) { if (!a.includes(el.value)) a.push(el.value); } else t[el.dataset.arr] = a.filter((x) => x !== el.value); }
    else if (el.type === 'checkbox') t[el.dataset.f] = el.checked;
    else { t[el.dataset.f] = el.value; if (el.dataset.f === 'decisao' || el.dataset.f === 'tipoPoda') t.manual = true; if (el.dataset.f === 'cons') t.consManual = true; }
    if (e.type === 'change' || el.tagName !== 'TEXTAREA') updTree(i);
  }
  function updTree(i) {
    const t = curAn.arvores[i], r = P.evalTree(t), I = r.I, s = r.s, c = $('tc' + i); if (!c) return;
    c.querySelector('[data-f="cons"]').value = t.cons; c.querySelector('[data-f="decisao"]').value = t.decisao; c.querySelector('[data-f="tipoPoda"]').value = t.tipoPoda || '';
    $('rk' + i).innerHTML = rBadge(t.risco);
    c.querySelector('[data-f="rede_dist"]').disabled = c.querySelector('[data-f="rede_hdist"]').disabled = !t.rede_tipo || t.rede_tipo === 'Não há';
    const x = [];
    x.push(I.h == null ? 'Informe a altura para calcular o raio de queda.' : `Raio de queda: <b>${I.h} m</b> (igual à altura).`);
    x.push('<b>Edificação:</b> ' + esc(P.edTxt(t)) + '.'); x.push('<b>Rede elétrica:</b> ' + esc(P.redeTxt(t)) + '.');
    if (I.cmin) x.push(`Pelos critérios ${I.cmot.join(' e ')}, a consequência mínima é <b>${K.CONS[I.cmin]}</b>${r.consAbaixo ? ' – <span style="color:var(--danger)">consequência informada está abaixo do mínimo; justifique.</span>' : ' (aplicada).'}`);
    if (I.redeCont) x.push(`⚡ Prioridade mínima da OS: <b>${I.redeMT ? 'Imediata' : 'Alta'}</b>; exige desligamento ou acompanhamento da concessionária (NR-10).`);
    $('if' + i).innerHTML = x.join('<br>');
    $('tpw' + i).style.display = t.decisao === 'Poda' ? '' : 'none';
    $('sg' + i).innerHTML = `Falha <b>${t.pf}</b> × alvo <b>${t.alvo}</b> → falha e impacto <b>${t.fi}</b>; × consequência <b>${t.cons}</b> → <b>Risco ${t.risco}</b>.<br>Sugestão (${s.c}): <b>${s.dec}${s.tipo ? ' – ' + s.tipo : ''}</b>. ${s.m}${t.protegida && s.dec.startsWith('Corte') ? '<br>⚠ Espécie protegida: verificar autorização do órgão ambiental antes da supressão.' : ''}${r.diverge ? '<br><span style="color:var(--danger)">Decisão diferente da sugestão: justificativa obrigatória.</span>' : ''}${t.manual ? ' <a href="#" data-reset="' + i + '">usar sugestão</a>' : ''}`;
    const a = $('sg' + i).querySelector('[data-reset]'); if (a) a.addEventListener('click', (ev) => { ev.preventDefault(); t.manual = false; updTree(i); });
    $('jl' + i).textContent = r.diverge ? 'Justificativa *' : 'Justificativa (opcional – se vazia, usa o fundamento do critério)';
  }
  function readAval() { curAn.avaliador = { nome: $('pa_nome').value.trim(), cargo: $('pa_cargo').value.trim(), siape: $('pa_siape').value.trim(), reg: $('pa_reg').value.trim() }; curAn.data = $('pa_data').value; curAn.conc = $('pa_conc').value; curAn.rec = $('pa_rec').value; }
  function genTexts(force) {
    if (!curAn) return; readAval(); const p = getP(curAnId);
    if (force || !curAn.conc) $('pa_conc').value = P.genConclusao(p, curAn);
    if (force || !curAn.rec) $('pa_rec').value = P.genRecomendacoes(p, curAn);
  }
  function saveAnalysis() {
    if (!curAn) return; readAval();
    if (!curAn.avaliador.nome || !curAn.avaliador.cargo) return toast('Informe nome e cargo do responsável pela análise.', 'error');
    if (!curAn.data) return toast('Informe a data da vistoria.', 'error');
    for (const t of curAn.arvores) {
      if (K.CONS.indexOf(t.cons) < P.interf(t).cmin && !t.just.trim()) return toast(`Árvore ${t.n}: justifique a consequência abaixo do mínimo (E0/R0).`, 'error');
      if (t.decisao !== t.sug.dec && !t.just.trim()) return toast(`Árvore ${t.n}: justifique a decisão diferente da sugestão.`, 'error');
      if (t.decisao === 'Poda' && !t.tipoPoda) return toast(`Árvore ${t.n}: indique o tipo de poda.`, 'error');
    }
    curAn.arvores.forEach((t) => { if (!t.just.trim()) t.just = `${t.sug.m} (critério ${t.sug.c})`; });
    if (!curAn.conc.trim() || !curAn.rec.trim()) { genTexts(false); readAval(); }
    const p = getP(curAnId), now = new Date().toISOString(), novo = !p.analise;
    if (!curAn.num) curAn.num = P.nextNum(db, 'PT'); curAn.emitido = now;
    p.analise = JSON.parse(JSON.stringify(curAn));
    p.status = p.analise.arvores.every((t) => t.decisao === 'Sem intervenção') ? 'Sem intervenção' : 'Analisado';
    p.historico.push({ d: now, e: `${novo ? 'Parecer técnico emitido' : 'Parecer técnico revisado'} nº ${curAn.num} – ${p.status === 'Sem intervenção' ? 'sem intervenção' : 'intervenção indicada'}` });
    db.config.lastAval = curAn.avaliador; save(); renderTrees(); fillAnSel(); renderPub(); toast('Análise salva. Parecer nº ' + curAn.num, 'success'); showParecer(p.id);
  }
  function applyToRegistry() {
    if (!curAn) return; readAval(); let n = 0;
    curAn.arvores.forEach((t) => {
      if (!t.arvoreId || !window.ZonUI || !ZonUI.updateTree) return;
      const patch = { nome_popular: t.popular, especie: t.especie, dap_cm: P.num(t.dap), altura_m: P.num(t.altura), saude: { Boa: 'boa', Regular: 'regular', Ruim: 'ruim', Morta: 'morta' }[t.fito] };
      if (ZonUI.updateTree(t.arvoreId, patch)) n++;
    });
    toast(n ? `${n} árvore(s) do cadastro atualizada(s); conflitos recalculados.` : 'Nenhuma árvore vinculada ao cadastro neste pedido.', n ? 'success' : '');
  }

  /* ───── documentos ───── */
  const docHead = () => `<div class="hd"><img src="${logo()}"><div><b>UNIVERSIDADE FEDERAL DO AMAZONAS</b><br><b>PREFEITURA DO CAMPUS UNIVERSITÁRIO – PCU</b><br>${esc(setor())}</div></div>`;
  const txtP = (t) => String(t || '').split(/\n+/).filter((x) => x.trim()).map((x) => `<p>${esc(x)}</p>`).join('');
  function parecerHtml(p) {
    const a = p.analise, s = p.solicitante, av = a.avaliador || {};
    return `${docHead()}<h1>PARECER TÉCNICO Nº ${esc(a.num)} – PCU/UFAM</h1>
    <p><b>Assunto:</b> Avaliação de risco e manifestação sobre pedido de ${esc(p.tipo.toLowerCase())} de indivíduo(s) arbóreo(s).<br><b>Pedido:</b> ${esc(p.num)}, de ${P.fmt(p.criado)}.<br><b>Interessado:</b> ${esc(s.nome)} (${esc(s.vinculo)}, SIAPE ${esc(s.siape)}) – ${esc(s.unidade)}.</p>
    <h2>1. Histórico</h2><p>Trata-se de solicitação de ${esc(p.tipo.toLowerCase())} de ${p.arvores.length} indivíduo(s) arbóreo(s) localizado(s) em ${esc(p.local || 'área do campus')}, com urgência declarada “${esc(p.urgencia)}”. Motivos indicados: ${esc(p.motivos.join('; ').toLowerCase() || 'não assinalados')}. Relato do solicitante: “${esc(p.descricao)}”.${p.relacao ? ` Quanto a edificações e rede elétrica, o solicitante informou: ${esc(P.relTxt(p))}.` : ''}</p>
    <h2>2. Metodologia</h2><p>Vistoria visual em nível do solo realizada em ${P.fmt(a.data)}. A avaliação seguiu método simplificado inspirado na metodologia TRAQ (International Society of Arboriculture): (i) a probabilidade de falha foi combinada à ocupação do alvo; (ii) o resultado foi combinado à consequência da queda para classificar o risco em Baixo, Moderado, Alto ou Extremo; (iii) foi verificada a relação de cada árvore com edificações e com a rede elétrica, considerando raio de queda igual à altura da árvore (critérios E0 e R0); (iv) a decisão seguiu as regras C1–C8, E1–E3 e R1–R2 publicadas no painel de pedidos. As distâncias a edificações e à rede elétrica foram obtidas da base vetorial do campus e conferidas na vistoria.</p>
    <h2>3. Avaliação dos indivíduos</h2>
    <table><tr><th>Nº</th><th>Espécie</th><th>DAP / altura</th><th>Fitossanidade</th><th>Defeitos e conflitos</th><th>Falha / alvo / consequência</th><th>Risco</th><th>Decisão</th></tr>
    ${a.arvores.map((t) => `<tr><td>${t.n}</td><td>${esc(P.spName(t))}${t.protegida ? '<br><i>protegida/imune de corte</i>' : ''}</td><td>${esc(t.dap || '—')} cm / ${esc(t.altura || '—')} m</td><td>${esc(t.fito)}</td><td>${esc([...t.defeitos, ...t.conflitos.map((c) => 'conflito: ' + c.toLowerCase())].join('; ') || 'Nenhum aparente')}</td><td>${t.pf} / ${t.alvo} / ${t.cons}</td><td><b>${t.risco}</b></td><td><b>${esc(P.decTxt(t))}</b></td></tr>`).join('')}</table>
    <h2>3.1 Relação com edificações e rede elétrica</h2>
    <table><tr><th>Nº</th><th>Edificação</th><th>Rede elétrica</th><th>Efeito na análise</th></tr>
    ${a.arvores.map((t) => { const I = P.interf(t); return `<tr><td>${t.n}</td><td>${esc(P.edTxt(t))}</td><td>${esc(P.redeTxt(t))}</td><td>${[I.cmin ? `Consequência mínima ${K.CONS[I.cmin]} (${I.cmot.join(', ')})` : '', ['R1', 'R2', 'E1', 'E2', 'E3'].includes(t.sug && t.sug.c) ? `Decisão pelo critério ${t.sug.c}` : '', I.redeCont ? `Prioridade mínima ${I.redeMT ? 'Imediata' : 'Alta'}` : ''].filter(Boolean).join('; ') || 'Sem efeito'}</td></tr>`; }).join('')}</table>
    <p style="font-size:10pt"><b>Localização:</b> ${p.arvores.map((t) => `Árvore ${t.n}: ${t.lat}, ${t.lng}${t.arvoreId ? ' [cadastro ' + esc(t.arvoreId) + ']' : ''}${t.ref ? ' (' + esc(t.ref) + ')' : ''}`).join('; ')}.</p>
    <p style="font-size:10pt"><b>Fundamentação por indivíduo:</b> ${a.arvores.map((t) => `Árvore ${t.n} – ${esc(t.just || (t.sug && t.sug.m) || '')}`).join(' ')}</p>
    <h2>4. Conclusão</h2>${txtP(a.conc)}<h2>5. Recomendações</h2>${txtP(a.rec)}
    ${p.fotos.length ? `<h2>Registro fotográfico (enviado pelo solicitante)</h2><div class="ph">${p.fotos.slice(0, 6).map((f) => `<img src="${f}">`).join('')}</div>` : ''}
    <p style="margin-top:16px">Manaus, ${P.extenso(a.data)}.</p>
    <div class="sig"><div>${esc(av.nome || '')}<br>${esc(av.cargo || '')}${av.siape ? '<br>SIAPE ' + esc(av.siape) : ''}${av.reg ? '<br>' + esc(av.reg) : ''}</div></div>
    <div class="ft">Documento gerado pelo módulo PODA_CORTE do AeroView (PCU/UFAM).</div>`;
  }
  function osHtml(p) {
    const a = p.analise, o = p.os, s = p.solicitante;
    return `${docHead()}<h1>ORDEM DE SERVIÇO Nº ${esc(o.num || '(rascunho)')} – PCU</h1>
    <table><tr><th style="width:30%">Pedido</th><td>${esc(p.num)} – ${P.fmt(p.criado)}</td></tr><tr><th>Parecer técnico</th><td>nº ${esc(a.num)} – ${P.fmt(a.data)} – ${esc((a.avaliador || {}).nome || '')}</td></tr>${o.processo ? `<tr><th>Processo SEI</th><td>${esc(o.processo)}</td></tr>` : ''}
    <tr><th>Solicitante</th><td>${esc(s.nome)} – ${esc(s.unidade)}</td></tr><tr><th>Local</th><td>${esc(p.local || '—')}</td></tr><tr><th>Setor executante</th><td>${esc(o.setor)}${o.contrato ? ' – Contrato nº ' + esc(o.contrato) : ''}</td></tr>
    <tr><th>Prioridade / prazo</th><td><b>${esc(o.prioridade)}</b> – executar até <b>${P.fmt(o.prazo)}</b></td></tr></table>
    <h2>1. Serviços</h2><table><tr><th>Nº</th><th>Espécie</th><th>DAP / altura</th><th>Risco</th><th>Serviço</th><th>Interferências</th><th>Coordenadas / referência</th></tr>
    ${a.arvores.map((t) => { const g = p.arvores[t.n - 1] || {}; return `<tr><td>${t.n}</td><td>${esc(P.spName(t))}</td><td>${esc(t.dap || '—')} cm / ${esc(t.altura || '—')} m</td><td>${t.risco}</td><td><b>${esc(t.decisao === 'Sem intervenção' ? 'NÃO EXECUTAR' : P.decTxt(t).toUpperCase())}</b></td><td>${esc(P.interfShort(t) || '—')}</td><td>${g.lat}, ${g.lng}${g.ref ? '<br>' + esc(g.ref) : ''}</td></tr>`; }).join('')}</table>
    <h2>2. Equipamentos</h2><p>${esc(o.equip.join('; ') || '—')}.</p><h2>3. Segurança</h2><p>${esc(o.seg.join('; ') || '—')}.</p><h2>4. Resíduos</h2><p>${esc(o.res)}.</p>${o.obs ? `<h2>5. Observações</h2>${txtP(o.obs)}` : ''}
    <h2>Registro da execução (preencher pela equipe)</h2>
    <table><tr><th style="width:30%">Data de início</th><td>&nbsp;</td></tr><tr><th>Data de conclusão</th><td>${o.exec ? P.fmt(o.exec.data) : '&nbsp;'}</td></tr><tr><th>Responsável pela execução</th><td>&nbsp;</td></tr><tr><th>Ocorrências</th><td>${o.exec ? esc(o.exec.obs) : '<br><br>'}</td></tr></table>
    <p style="margin-top:16px">Manaus, ${P.extenso(o.emitida || P.hoje())}.</p>
    <div style="display:flex;justify-content:space-around;gap:30px"><div class="sig"><div>${esc(o.emissor)}<br>${esc(o.cargo)}</div></div><div class="sig"><div>Responsável pela execução<br>&nbsp;</div></div></div>
    <div class="ft">Documento gerado pelo módulo PODA_CORTE do AeroView (PCU/UFAM).</div>`;
  }
  function showDoc(html, title, extra) { openModal(title, `<div class="pdoc" id="pedDocView">${html}</div>`, [['🖨 Imprimir / PDF', printDoc]].concat(extra || [])); }
  function printDoc() {
    $('pedPrint').innerHTML = `<div class="pdoc">${$('pedDocView').innerHTML}</div>`; document.body.classList.add('ped-printing');
    const done = () => { document.body.classList.remove('ped-printing'); window.removeEventListener('afterprint', done); }; window.addEventListener('afterprint', done); setTimeout(() => window.print(), 80); setTimeout(done, 60000);
  }
  function copyText(t, msg) { const ok = () => toast(msg || 'Copiado.', 'success'); const fb = () => { const a = document.createElement('textarea'); a.value = t; document.body.appendChild(a); a.select(); try { document.execCommand('copy'); ok(); } catch (e) { toast('Não foi possível copiar; selecione o texto manualmente.', 'error'); } a.remove(); }; if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(ok, fb); else fb(); }
  function showParecer(id) { const p = getP(id); showDoc(parecerHtml(p), 'Parecer técnico nº ' + p.analise.num, [['Copiar texto', () => copyText(P.parecerTxt(getP(id)), 'Texto do parecer copiado.')]]); }
  function showOS(id) { const p = getP(id); showDoc(osHtml(p), 'Ordem de serviço nº ' + (p.os.num || ''), [['Copiar despacho', () => copyText(getP(id).os.despacho, 'Despacho copiado.')]]); }

  /* ───── 3. OS ───── */
  function fillOsSel() {
    const opts = db.pedidos.filter((p) => ['Analisado', 'OS emitida', 'Executado'].includes(p.status));
    $('poSel').innerHTML = '<option value="">— Selecione —</option>' + opts.map((p) => `<option value="${p.id}">${esc(p.num)} · ${esc(p.solicitante.unidade)} · ${esc(p.status)}</option>`).join('');
    if (curOsId && opts.some((p) => p.id === curOsId)) $('poSel').value = curOsId; else { $('poWrap').style.display = 'none'; curOsId = null; }
  }
  function loadOS(id) {
    curOsId = id || null; if (!id) { $('poWrap').style.display = 'none'; return; }
    const p = getP(id), a = p.analise, o = p.os || {}, D = P.defaultsOS(p);
    $('poWrap').style.display = 'block'; desEdited = false;
    $('poResumo').innerHTML = `<p style="font-size:12px"><b>${esc(p.num)}</b> · Parecer nº ${esc(a.num)} (${P.fmt(a.data)}) · ${stBadge(p.status)}</p><table class="ped-t"><tr><th>Nº</th><th>Espécie</th><th>Risco</th><th>Serviço</th><th>Local</th></tr>${a.arvores.map((t) => { const g = p.arvores[t.n - 1] || {}; return `<tr><td>${t.n}</td><td>${esc(P.spName(t))}</td><td>${rBadge(t.risco)}</td><td><b>${esc(t.decisao === 'Sem intervenção' ? 'Não executar' : P.decTxt(t))}</b></td><td><a target="_blank" rel="noopener" href="https://www.google.com/maps?q=${g.lat},${g.lng}">${g.lat}, ${g.lng}</a>${g.ref ? '<br>' + esc(g.ref) : ''}</td></tr>`; }).join('')}</table>`;
    $('po_pri').innerHTML = opt(K.PRI.map((x) => x.n), o.prioridade || D.prioridade);
    $('po_proc').value = o.processo || ''; $('po_setor').value = o.setor || D.setor; $('po_contrato').value = o.contrato || '';
    $('po_prazo').value = o.prazo || D.prazo; const le = db.config.lastEmissor || {}; $('po_emissor').value = o.emissor || le.nome || ''; $('po_cargo').value = o.cargo || le.cargo || '';
    const eq = o.equip || D.equip, sg = o.seg || D.seg;
    $('po_equip').innerHTML = K.EQUIP.map((e) => `<label><input type="checkbox" value="${esc(e)}" ${eq.includes(e) ? 'checked' : ''}>${esc(e)}</label>`).join('');
    $('po_seg').innerHTML = K.SEG.map((e) => `<label><input type="checkbox" value="${esc(e)}" ${sg.includes(e) ? 'checked' : ''}>${esc(e)}</label>`).join('');
    $('po_res').innerHTML = opt(K.RES, o.res || D.res); $('po_obs').value = o.obs || '';
    $('px_data').value = (o.exec && o.exec.data) || P.hoje(); $('px_obs').value = (o.exec && o.exec.obs) || '';
    $('po_desp').value = o.despacho || ''; if (o.despacho) desEdited = true; updDesp();
  }
  function readOS() { const p = getP(curOsId), o = p.os || {}; return Object.assign({}, o, { processo: $('po_proc').value.trim(), setor: $('po_setor').value.trim(), contrato: $('po_contrato').value.trim(), prioridade: $('po_pri').value, prazo: $('po_prazo').value, emissor: $('po_emissor').value.trim(), cargo: $('po_cargo').value.trim(), equip: [...document.querySelectorAll('#po_equip input:checked')].map((i) => i.value), seg: [...document.querySelectorAll('#po_seg input:checked')].map((i) => i.value), res: $('po_res').value, obs: $('po_obs').value.trim() }); }
  function updDesp() { if (!curOsId || desEdited) return; $('po_desp').value = P.despacho(getP(curOsId), readOS()); }
  function emitOS() {
    const p = getP(curOsId), o = readOS();
    if (!o.setor || !o.emissor || !o.cargo) return toast('Preencha setor executante, emissor e cargo.', 'error');
    const novo = !o.num; if (novo) { o.num = P.nextNum(db, 'OS'); o.emitida = new Date().toISOString(); }
    desEdited = false; o.despacho = P.despacho(p, o); p.os = o; if (p.status === 'Analisado') p.status = 'OS emitida';
    p.historico.push({ d: new Date().toISOString(), e: `${novo ? 'Ordem de serviço emitida' : 'Ordem de serviço atualizada'} nº ${o.num} – prazo ${P.fmt(o.prazo)}` });
    db.config.lastEmissor = { nome: o.emissor, cargo: o.cargo }; save(); $('po_desp').value = o.despacho; fillOsSel(); renderPub(); toast('OS nº ' + o.num + ' salva.', 'success'); showOS(p.id);
  }
  function regExec() {
    const p = getP(curOsId); if (!p.os || !p.os.num) return toast('Emita a OS antes de registrar a execução.', 'error');
    const d = $('px_data').value; if (!d) return toast('Informe a data de conclusão.', 'error');
    p.os.exec = { data: d, obs: $('px_obs').value.trim() }; p.status = 'Executado'; p.historico.push({ d: new Date().toISOString(), e: `Serviço executado em ${P.fmt(d)}` });
    save(); fillOsSel(); renderPub(); toast('Execução registrada.', 'success');
  }

  /* ───── configurações e dados ───── */
  function applyLogo() { $('pc_logoPrev').src = logo(); $('pc_setor').value = setor(); }
  function loadExample() {
    const now = new Date().toISOString(); let c = [-59.9731, -3.0969]; try { const st = ZonUI._state(); const f = st.data.arvores.features[0]; if (f) c = f.geometry.coordinates; } catch (e) { /* padrão */ }
    const mk = (i, dx, dy, ref) => { const lng = +(c[0] + dx).toFixed(6), lat = +(c[1] + dy).toFixed(6); const m = measureAt(lng, lat); return { n: i, lat, lng, ref, arvoreId: m && m.arvoreId || '', med: m }; };
    db.pedidos.unshift({ id: uid(), num: 'PCU-ARB ' + P.nextNum(db, 'P'), criado: now, solicitante: { nome: 'Exemplo da Silva', siape: '0000000', vinculo: 'Técnico(a)-administrativo(a)', unidade: 'FT – Faculdade de Tecnologia', email: 'exemplo@ufam.edu.br', fone: '' }, tipo: 'Avaliação (não sei qual ação)', urgencia: 'Normal', relacao: { ed: K.R_ED[2], galhos: K.R_GALHOS[2], raiz: K.R_RAIZ[0], rede: K.R_REDE[0], fios: '' }, motivos: ['Galhos secos ou quebrados', 'Galhos sobre edificação ou telhado', 'Árvore inclinada'], descricao: 'Pedido fictício para teste do sistema. Duas árvores ao lado do estacionamento: uma com galhos secos sobre o telhado e outra inclinada em direção à calçada.', local: 'Exemplo – estacionamento', arvores: [mk(1, 0, 0, 'Árvore junto ao telhado'), mk(2, 0.00018, 0.00012, 'Árvore inclinada perto da calçada')], fotos: [], status: 'Recebido', historico: [{ d: now, e: 'Pedido registrado (exemplo)' }] });
    save(); renderPub(); fillAnSel(); toast('Pedido de exemplo carregado.', 'success');
  }
  function exportJSON() { const b = new Blob([JSON.stringify(db)], { type: 'application/json' }); const u = URL.createObjectURL(b); const a = document.createElement('a'); a.href = u; a.download = 'pedidos-poda-corte-' + P.hoje() + '.json'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 1000); }
  function importJSON(file) {
    const r = new FileReader(); r.onload = () => { try { const d = JSON.parse(r.result); if (!Array.isArray(d.pedidos)) throw new Error('x'); db = Object.assign({ seq: {}, config: {} }, d); save(); applyLogo(); renderPub(); fillAnSel(); fillOsSel(); toast('Backup importado: ' + db.pedidos.length + ' pedido(s).', 'success'); } catch (e) { toast('Arquivo inválido.', 'error'); } }; r.readAsText(file);
  }

  /* ───── modal / navegação ───── */
  function openModal(title, html, acts) {
    $('pedModalTitle').innerHTML = title; $('pedModalBody').innerHTML = html; $('pedModal').style.display = 'flex'; $('pedModalBody').scrollTop = 0;
    const box = $('pedModalActs'); box.innerHTML = ''; (acts || []).forEach(([label, fn]) => { const b = document.createElement('button'); b.className = 'btn-ghost'; b.textContent = label; b.addEventListener('click', fn); box.appendChild(b); });
  }
  const closeModal = () => { $('pedModal').style.display = 'none'; };
  function showSub(name) {
    document.querySelectorAll('.ped-sub').forEach((b) => b.classList.toggle('active', b.dataset.sub === name));
    document.querySelectorAll('.ped-subpanel').forEach((p) => p.classList.toggle('active', p.id === 'psub-' + name));
    if (name !== 'sol') setMarking(false);
    if (name === 'pub') { renderPub(); fitPins(); } if (name === 'an') fillAnSel(); if (name === 'os') fillOsSel();
  }
  function activate(on) {
    active = on;
    if (on) { $('sidebar').classList.add('zon-wide'); window._aeroviewSetMode && window._aeroviewSetMode('zon'); setLayersVisible(true); renderPub(); }
    else { setMarking(false); setLayersVisible(false); }   // a aba que assume cuida da largura e do modo
    setTimeout(() => map && map.resize(), 260);
  }

  function bindUI() {
    $('pedUnidades').innerHTML = K.UNIDADES.map((u) => `<option>${esc(u)}</option>`).join('');
    $('pp_motivos').innerHTML = K.MOTIVOS.map((m) => `<label><input type="checkbox" value="${esc(m)}">${esc(m)}</label>`).join('');
    [['pr_ed', K.R_ED], ['pr_galhos', K.R_GALHOS], ['pr_raiz', K.R_RAIZ], ['pr_rede', K.R_REDE], ['pr_fios', K.R_FIOS]].forEach(([id, l]) => { $(id).innerHTML = opt(l, ''); });
    ['pr_rede', 'pr_fios', 'pr_galhos'].forEach((id) => $(id).addEventListener('change', relAlert)); relAlert();
    $('pf_st').innerHTML = '<option value="">Todas</option>' + Object.keys(K.ST).map((s) => `<option>${s}</option>`).join('');
    $('pedLegend').innerHTML = Object.entries(K.ST).map(([k, c]) => `<span><i style="background:${c}"></i>${k}</span>`).join('');
    $('pf_txt').addEventListener('input', renderPub); $('pf_st').addEventListener('change', renderPub);
    document.querySelectorAll('.ped-sub').forEach((b) => b.addEventListener('click', () => showSub(b.dataset.sub)));
    document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => activate(b.dataset.tab === 'ped')));
    $('pedToolMark').addEventListener('click', () => setMarking(!marking));
    $('pp_fotos').addEventListener('change', async (e) => { for (const f of e.target.files) { if (fotos.length >= 8) { toast('Máximo de 8 fotos.', 'error'); break; } try { fotos.push(await storeFoto(await shrink(f))); } catch (err) { toast('Não foi possível ler uma das imagens.', 'error'); } } e.target.value = ''; renderFotos(); });
    $('pedSubmit').addEventListener('click', submitPedido);
    $('pedCriterios').addEventListener('click', () => openModal('Critérios de análise e decisão', renderCriterios()));
    $('pedModalClose').addEventListener('click', closeModal); $('pedModal').addEventListener('click', (e) => { if (e.target === $('pedModal')) closeModal(); });
    $('paSel').addEventListener('change', () => loadAnalysis($('paSel').value));
    $('paTrees').addEventListener('change', onTreeEv); $('paTrees').addEventListener('input', onTreeEv);
    $('paGen').addEventListener('click', () => genTexts(true)); $('paSave').addEventListener('click', saveAnalysis); $('paApply').addEventListener('click', applyToRegistry);
    $('paView').addEventListener('click', () => { if (!curAn) return; readAval(); const p = getP(curAnId); showDoc(parecerHtml(Object.assign({}, p, { analise: Object.assign({ num: '(rascunho)' }, curAn) })), 'Parecer técnico (pré-visualização)'); });
    $('paCopy').addEventListener('click', () => { if (!curAn) return; readAval(); const p = getP(curAnId); copyText(P.parecerTxt(Object.assign({}, p, { analise: Object.assign({ num: curAn.num || '____/____' }, curAn) })), 'Texto do parecer copiado.'); });
    $('poSel').addEventListener('change', () => loadOS($('poSel').value));
    $('po_pri').addEventListener('change', () => { const x = K.PRI.find((q) => q.n === $('po_pri').value); if (x) $('po_prazo').value = P.addDays(x.d); updDesp(); });
    ['po_proc', 'po_setor', 'po_contrato', 'po_prazo', 'po_emissor', 'po_cargo', 'po_res', 'po_obs'].forEach((id) => { $(id).addEventListener('input', updDesp); $(id).addEventListener('change', updDesp); });
    ['po_equip', 'po_seg'].forEach((id) => $(id).addEventListener('change', updDesp));
    $('po_desp').addEventListener('input', () => { desEdited = true; });
    $('poEmit').addEventListener('click', emitOS); $('poView').addEventListener('click', () => { const p = getP(curOsId); showDoc(osHtml(Object.assign({}, p, { os: readOS() })), 'Ordem de serviço (pré-visualização)'); });
    $('poCopy').addEventListener('click', () => copyText($('po_desp').value, 'Despacho copiado. Cole no editor do SEI.')); $('poRegen').addEventListener('click', () => { desEdited = false; updDesp(); });
    $('pxReg').addEventListener('click', regExec);
    $('pc_setor').addEventListener('change', (e) => { db.config.setor = e.target.value.trim(); save(); });
    $('pc_logo').addEventListener('change', (e) => { const f = e.target.files[0]; if (!f) return; const r = new FileReader(); r.onload = () => { db.config.logo = r.result; save(); applyLogo(); toast('Logo atualizado.', 'success'); }; r.readAsDataURL(f); });
    $('pc_logoRm').addEventListener('click', () => { db.config.logo = null; save(); applyLogo(); });
    $('pc_export').addEventListener('click', exportJSON); $('pc_import').addEventListener('click', () => $('pc_importFile').click());
    $('pc_importFile').addEventListener('change', (e) => { if (e.target.files[0]) importJSON(e.target.files[0]); e.target.value = ''; });
    $('pc_example').addEventListener('click', loadExample);
    $('pc_clear').addEventListener('click', () => { if (!confirm('Apagar todos os pedidos, pareceres e OS? Esta ação não pode ser desfeita.')) return; db.pedidos = []; db.seq = {}; curAnId = curOsId = null; save(); renderPub(); fillAnSel(); fillOsSel(); toast('Pedidos apagados.'); });
  }

  function init(m) {
    map = m;
    const ready = async () => { bindUI(); await load(); applyLogo(); setupMap(); renderPub(); renderDrafts(); window.PedUI.map = map; };
    if (map.getStyle()) ready(); else map.once('style.load', ready);
  }
  return { init, _state: () => ({ db, drafts, curAn }), _addDraft: addDraft };
})();
window.PedUI = PedUI;
