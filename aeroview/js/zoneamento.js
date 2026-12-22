/* ZonUI — aba ZONEAMENTO_UFAM: cadastro de árvores, edificações, obras, infraestrutura e zonas.
 * Depende de: maplibregl, ZonCore (zoneamento-core.js). Persistência: /api/zon e /api/foto (server.py), com fallback em localStorage. */
const ZonUI = (() => {
  'use strict';
  const C = window.ZonCore;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const todayISO = () => { const d = new Date(); return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())).toISOString().slice(0, 10); };
  const fmtDate = (s) => (s ? s.split('-').reverse().join('/') : '—');
  const fmtM = (m) => (m >= 1000 ? (m / 1000).toFixed(2) + ' km' : m.toFixed(1) + ' m');
  const fmtA = (m2) => (m2 >= 10000 ? (m2 / 10000).toFixed(2) + ' ha' : m2.toFixed(1) + ' m²');
  const fmtN = (x, d) => (x == null || !isFinite(x) ? '—' : Number(x).toFixed(d == null ? 1 : d));

  const COR = { baixo: '#1a7f5a', medio: '#d4a017', alto: '#e67e22', critico: '#c0392b', baixa: '#1a7f5a', media: '#d4a017', alta: '#e67e22', critica: '#c0392b' };
  const CLS_LABEL = { baixo: 'Baixo', medio: 'Médio', alto: 'Alto', critico: 'Crítico', baixa: 'Baixa', media: 'Média', alta: 'Alta', critica: 'Crítica' };
  const INFRA_COR = { aerea: '#e0b000', subterranea: '#e67e22', drenagem: '#1a6fa8', agua: '#17a2b8', esgoto: '#8b5a2b', outro: '#7f8c8d', calcada: '#95a5a6', estrutura: '#8e44ad', poste: '#c0392b', faixa: '#f1c40f', mt: '#d35400', bt: '#2980b9' };
  const CONF_LABEL = { rede_aerea: 'Rede elétrica aérea', rede_subterranea: 'Rede elétrica subterrânea', tubulacao: 'Tubulação', calcada: 'Calçada', edificacao: 'Edificação', arvore_dentro: 'Árvore na obra', arvore_raiz: 'Raízes atingidas', arvore_copa: 'Copa invade a obra' };
  const SEV_LABEL = { alta: 'ALTA', media: 'MÉDIA', baixa: 'BAIXA' };

  /* espécies sugeridas: [científico, popular, raiz, forma da copa] — sugestão inicial, a validar com o responsável técnico */
  const SPECIES = [
    ['Mangifera indica', 'Mangueira', 'pivotante', 'globosa'], ['Licania tomentosa', 'Oiti', 'pivotante', 'densa/globosa'],
    ['Handroanthus serratifolius', 'Ipê-amarelo', 'pivotante', 'ovalada'], ['Samanea saman', 'Samaúma-da-várzea / Chuva-de-ouro', 'superficial', 'umbeliforme'],
    ['Terminalia catappa', 'Castanhola / Amendoeira', 'tabular', 'umbeliforme'], ['Roystonea oleracea', 'Palmeira-imperial', 'fasciculada', 'palmeira'],
    ['Swietenia macrophylla', 'Mogno', 'pivotante', 'ovalada'], ['Delonix regia', 'Flamboyant', 'agressiva', 'umbeliforme'],
    ['Ficus benjamina', 'Ficus', 'agressiva', 'globosa'], ['Clitoria fairchildiana', 'Sombreiro', 'superficial', 'umbeliforme'],
    ['Bertholletia excelsa', 'Castanheira-do-brasil', 'pivotante', 'ovalada'], ['Ceiba pentandra', 'Sumaúma', 'tabular', 'umbeliforme'],
    ['Syzygium malaccense', 'Jambeiro', 'superficial', 'ovalada'], ['Inga edulis', 'Ingá-cipó', 'superficial', 'globosa'],
    ['Euterpe oleracea', 'Açaizeiro', 'fasciculada', 'palmeira'], ['Anacardium occidentale', 'Cajueiro', 'superficial', 'globosa'],
    ['Artocarpus heterophyllus', 'Jaqueira', 'pivotante', 'ovalada'], ['Azadirachta indica', 'Nim', 'pivotante', 'globosa'],
    ['Cassia fistula', 'Chuva-de-ouro', 'superficial', 'globosa'], ['Spondias mombin', 'Cajazeira / Taperebá', 'pivotante', 'ovalada']
  ];

  /* ───── estado ───── */
  let map = null, active = false, drawing = null, selected = null, popup = null, formCtx = null;
  const EMPTY = () => ({ type: 'FeatureCollection', features: [] });
  let data = { arvores: EMPTY(), infra: EMPTY(), edificacoes: EMPTY(), obras: EMPTY(), zonas: EMPTY() };
  let params = Object.assign({}, C.DEFAULTS);
  let S = { ctx: null, an: {}, edifAn: {}, obraAn: {}, zonaAn: {}, sum: null, cal: [] };
  const LAYER_IDS = ['zon-zonas-fill', 'zon-zonas-line', 'zon-infra-calc', 'zon-infra-line', 'zon-infra-pt', 'zon-infra-sub', 'zon-obras-fill', 'zon-obras-line', 'zon-edif-ext', 'zon-edif-line', 'zon-copas', 'zon-copas-line', 'zon-raizes', 'zon-arv', 'zon-sel-fl', 'zon-sel-ln', 'zon-sel-pt', 'zon-draw-fl', 'zon-draw-ln', 'zon-draw-pt'];
  const KINDS = {
    arvore: { key: 'arvores', prefix: 'ARV', label: 'Árvore', icon: '🌳' },
    edificacao: { key: 'edificacoes', prefix: 'EDF', label: 'Edificação', icon: '🏢' },
    obra: { key: 'obras', prefix: 'OBR', label: 'Obra / intervenção', icon: '🚧' },
    zona: { key: 'zonas', prefix: 'ZON', label: 'Zona', icon: '🗺' },
    infra: { key: 'infra', prefix: 'INF', label: 'Infraestrutura', icon: '⚡' }
  };
  const kindOfLayer = (l) => (l === 'zon-arv' ? 'arvore' : /^zon-infra/.test(l) ? 'infra' : /^zon-edif/.test(l) ? 'edificacao' : /^zon-obras/.test(l) ? 'obra' : /^zon-zonas/.test(l) ? 'zona' : null);

  function toast(msg, type) { const el = $('toast'); if (!el) return; el.style.top = formCtx ? '18px' : ''; el.style.bottom = formCtx ? 'auto' : ''; el.textContent = msg; el.className = 'toast show ' + (type || ''); clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.remove('show'), 3000); }
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const getF = (kind, id) => data[KINDS[kind].key].features.find((f) => f.properties.id === id);
  function nextId(kind) {
    const k = KINDS[kind], re = new RegExp('^' + k.prefix + '-(\\d+)$'); let m = 0;
    data[k.key].features.forEach((f) => { const r = re.exec(f.properties.id || ''); if (r) m = Math.max(m, +r[1]); });
    return k.prefix + '-' + String(m + 1).padStart(3, '0');
  }
  function centerOf(f) {
    const g = f.geometry; if (!g) return null; if (g.type === 'Point') return g.coordinates;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; const sc = (c) => { if (typeof c[0] === 'number') { x0 = Math.min(x0, c[0]); x1 = Math.max(x1, c[0]); y0 = Math.min(y0, c[1]); y1 = Math.max(y1, c[1]); } else c.forEach(sc); };
    sc(g.coordinates); return [(x0 + x1) / 2, (y0 + y1) / 2];
  }

  /* ───── persistência ───── */
  let saveState = 'idle';
  function setSaveBadge(s, txt) { saveState = s; const el = $('zonSaveBadge'); if (!el) return; el.textContent = txt; el.className = 'zon-badge ' + (s === 'ok' ? 'ok' : s === 'err' ? 'err' : ''); }
  function payload() { return { versao: 1, atualizado: new Date().toISOString(), params, arvores: data.arvores, infra: data.infra, edificacoes: data.edificacoes, obras: data.obras, zonas: data.zonas }; }
  let lastStamp = '', dirty = false;
  const isAdm = () => !window.AVAuth || window.AVAuth.admin;
  const saveNow = async () => {
    if (!isAdm()) return;   // visitante: somente leitura
    setSaveBadge('', 'salvando…');
    try {
      const pl = payload(); lastStamp = pl.atualizado;
      const r = await fetch('/api/zon', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pl) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      dirty = false; setSaveBadge('ok', 'salvo em dados/zoneamento.json');
    } catch (e) { setSaveBadge('err', 'só neste navegador (servidor indisponível)'); }
  };
  const saveRemote = debounce(saveNow, 500);
  /* grava já no navegador (síncrono, sobrevive a recarregar a página) e no servidor com pequeno atraso */
  function save() { if (!isAdm()) return; dirty = true; try { localStorage.setItem('aeroview.zon', JSON.stringify(payload())); } catch (e) { /* storage indisponível/cheio */ } saveRemote(); }
  let needSync = false;
  async function load() {
    let srv = null, loc = null;
    if (window.AVAuth) await window.AVAuth.ready;
    try { const r = await fetch('/api/zon', { cache: 'no-store' }); if (r.ok) srv = await r.json(); } catch (e) { /* sem servidor */ }
    if (isAdm()) { try { const t = localStorage.getItem('aeroview.zon'); if (t) loc = JSON.parse(t); } catch (e) { /* ignorar */ } }
    // usa a versão mais recente; se o arquivo do servidor não tem data (ex.: gerado por script), ele prevalece
    let obj = srv;
    if (loc && (!srv || (srv.atualizado && loc.atualizado && loc.atualizado > srv.atualizado))) { obj = loc; needSync = true; }
    if (obj) applyDoc(obj);
  }
  function applyDoc(obj) {
    ['arvores', 'infra', 'edificacoes', 'obras', 'zonas'].forEach((k) => { data[k] = obj[k] && Array.isArray(obj[k].features) ? obj[k] : EMPTY(); });
    params = Object.assign({}, C.DEFAULTS, obj.params || {}); lastStamp = obj.atualizado || lastStamp;
  }
  /* relê dados/zoneamento.json do disco (ex.: após atualização da base) e recalcula todos os conflitos */
  async function reloadFromServer(silent) {
    const r = await fetch('/api/zon', { cache: 'no-store' }); if (!r.ok) throw new Error('sem dados no servidor (HTTP ' + r.status + ')');
    applyDoc(await r.json()); selected = null; try { localStorage.setItem('aeroview.zon', JSON.stringify(payload())); } catch (e) { /* ignorar */ }
    buildParams(); recompute(); if (!silent) toast('Base recarregada e conflitos recalculados', 'success');
  }
  async function checkDisk() {
    if (!active || dirty || drawing || formCtx) return;
    try { const r = await fetch('/api/zon', { cache: 'no-store' }); if (!r.ok) return; const o = await r.json(); if (o.atualizado && o.atualizado > lastStamp) { applyDoc(o); selected = null; buildParams(); recompute(); toast('Base atualizada no disco — conflitos recalculados', 'success'); } } catch (e) { /* ignorar */ }
  }

  /* ───── recálculo e renderização ───── */
  function recompute() {
    S.ctx = C.prepare(data, params);
    S.an = C.analyzeAllTrees(S.ctx);
    S.edifAn = {}; S.ctx.edif.forEach((b) => { S.edifAn[b.id] = C.analyzeBuilding(S.ctx, b); });
    S.obraAn = {}; S.ctx.obras.forEach((o) => { S.obraAn[o.id] = C.analyzeObra(S.ctx, o); });
    S.zonaAn = {}; S.ctx.zonas.forEach((z) => { S.zonaAn[z.id] = C.analyzeZona(S.ctx, z, S.an); });
    S.sum = C.summary(S.ctx, S.an);
    S.cal = C.buildCalendar(S.ctx, S.an, todayISO(), 0);
    paintMap(); renderLists(); renderCalendar(); renderIndicators();
  }
  const recomputeSoon = debounce(recompute, 120);
  const FC = (features) => ({ type: 'FeatureCollection', features });
  function paintMap() {
    if (!map || !map.getSource('zon-arv')) return;
    const trees = [], copas = [], raizes = [];
    data.arvores.features.forEach((f) => {
      if (!f.geometry || f.geometry.type !== 'Point') return;
      const a = S.an[f.properties.id]; const cls = a ? a.classe : 'baixo', [lon, lat] = f.geometry.coordinates;
      trees.push({ type: 'Feature', properties: { id: f.properties.id, _cls: cls }, geometry: f.geometry });
      const cr = a ? a.copaR : C.copaRaio(f.properties), rr = a ? a.raizR : C.raizRaio(f.properties, params);
      copas.push({ type: 'Feature', properties: { id: f.properties.id, _cls: cls }, geometry: { type: 'Polygon', coordinates: [C.circlePoly(lon, lat, cr, 40)] } });
      raizes.push({ type: 'Feature', properties: { id: f.properties.id }, geometry: { type: 'Polygon', coordinates: [C.circlePoly(lon, lat, rr, 40)] } });
    });
    map.getSource('zon-arv').setData(FC(trees)); map.getSource('zon-copas').setData(FC(copas)); map.getSource('zon-raizes').setData(FC(raizes));
    map.getSource('zon-infra').setData(FC(data.infra.features.map((f) => {
      let p = f.properties, k = p.tipo === 'rede_eletrica' ? (p.subtipo === 'subterranea' ? 'subterranea' : 'aerea') : p.tipo === 'tubulacao' ? (p.subtipo || 'outro') : p.tipo === 'estrutura' ? 'estrutura' : p.tipo === 'poste' ? 'poste' : p.tipo === 'faixa_rede' ? 'faixa' : 'calcada';
      if (k === 'aerea' && p.tensao === 'media') k = 'mt'; else if (k === 'aerea' && p.tensao === 'baixa') k = 'bt';
      return { type: 'Feature', properties: { id: p.id, tipo: p.tipo, subtipo: p.subtipo || '', _cor: INFRA_COR[k] || INFRA_COR.outro }, geometry: f.geometry };
    })));
    map.getSource('zon-edif').setData(FC(data.edificacoes.features.map((f) => ({ type: 'Feature', properties: { id: f.properties.id, _h: (parseFloat(f.properties.altura_m) || (parseFloat(f.properties.pavimentos) || 1) * 3.2) }, geometry: f.geometry }))));
    map.getSource('zon-obras').setData(FC(data.obras.features.map((f) => ({ type: 'Feature', properties: { id: f.properties.id, _cls: (S.obraAn[f.properties.id] || {}).prioridade || 'baixa' }, geometry: f.geometry }))));
    map.getSource('zon-zonas').setData(FC(data.zonas.features.map((f) => ({ type: 'Feature', properties: { id: f.properties.id, _cls: (S.zonaAn[f.properties.id] || {}).classe || 'baixa' }, geometry: f.geometry }))));
    paintSelected();
  }
  function paintSelected() {
    const src = map && map.getSource('zon-sel'); if (!src) return;
    const f = selected && getF(selected.kind, selected.id);
    src.setData(FC(f ? [{ type: 'Feature', properties: {}, geometry: f.geometry }] : []));
  }

  const colorMatch = (prop) => ['match', ['get', prop], 'critico', COR.critico, 'critica', COR.critica, 'alto', COR.alto, 'alta', COR.alta, 'medio', COR.medio, 'media', COR.media, COR.baixo];
  function addMapLayers() {
    const gj = (id) => map.addSource(id, { type: 'geojson', data: EMPTY() });
    ['zon-zonas', 'zon-infra', 'zon-obras', 'zon-edif', 'zon-copas', 'zon-raizes', 'zon-arv', 'zon-sel', 'zon-draw'].forEach(gj);
    const L = (l) => map.addLayer(l);
    L({ id: 'zon-zonas-fill', type: 'fill', source: 'zon-zonas', paint: { 'fill-color': colorMatch('_cls'), 'fill-opacity': 0.16 } });
    L({ id: 'zon-zonas-line', type: 'line', source: 'zon-zonas', paint: { 'line-color': colorMatch('_cls'), 'line-width': 2, 'line-dasharray': [4, 2] } });
    L({ id: 'zon-infra-calc', type: 'fill', source: 'zon-infra', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': ['get', '_cor'], 'fill-opacity': ['case', ['==', ['get', 'tipo'], 'faixa_rede'], 0.28, 0.55], 'fill-outline-color': '#6b7280' } });
    L({ id: 'zon-infra-line', type: 'line', source: 'zon-infra', filter: ['all', ['!=', ['geometry-type'], 'Polygon'], ['!=', ['get', 'subtipo'], 'subterranea']], layout: { 'line-cap': 'round' }, paint: { 'line-color': ['get', '_cor'], 'line-width': ['interpolate', ['linear'], ['zoom'], 14, 1.5, 20, 4] } });
    L({ id: 'zon-infra-pt', type: 'circle', source: 'zon-infra', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-color': ['get', '_cor'], 'circle-radius': ['interpolate', ['linear'], ['zoom'], 14, 2.5, 20, 6], 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.2 } });
    L({ id: 'zon-infra-sub', type: 'line', source: 'zon-infra', filter: ['all', ['!=', ['geometry-type'], 'Polygon'], ['==', ['get', 'subtipo'], 'subterranea']], paint: { 'line-color': ['get', '_cor'], 'line-width': ['interpolate', ['linear'], ['zoom'], 14, 1.5, 20, 4], 'line-dasharray': [2, 2] } });
    L({ id: 'zon-obras-fill', type: 'fill', source: 'zon-obras', paint: { 'fill-color': colorMatch('_cls'), 'fill-opacity': 0.32 } });
    L({ id: 'zon-obras-line', type: 'line', source: 'zon-obras', paint: { 'line-color': colorMatch('_cls'), 'line-width': 2.5 } });
    L({ id: 'zon-edif-ext', type: 'fill-extrusion', source: 'zon-edif', paint: { 'fill-extrusion-color': '#8e9aaf', 'fill-extrusion-height': ['get', '_h'], 'fill-extrusion-base': 0, 'fill-extrusion-opacity': 0.7 } });
    L({ id: 'zon-edif-line', type: 'line', source: 'zon-edif', paint: { 'line-color': '#4a5568', 'line-width': 1.6 } });
    L({ id: 'zon-copas', type: 'fill', source: 'zon-copas', paint: { 'fill-color': '#2e9d5a', 'fill-opacity': 0.2 } });
    L({ id: 'zon-copas-line', type: 'line', source: 'zon-copas', paint: { 'line-color': '#1f7a43', 'line-width': 0.8, 'line-opacity': 0.7 } });
    L({ id: 'zon-raizes', type: 'line', source: 'zon-raizes', paint: { 'line-color': '#8b5a2b', 'line-width': 1.2, 'line-dasharray': [2, 2] }, layout: { visibility: 'none' } });
    L({ id: 'zon-arv', type: 'circle', source: 'zon-arv', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 14, 2.5, 18, 6, 21, 10], 'circle-color': colorMatch('_cls'), 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5 } });
    L({ id: 'zon-sel-fl', type: 'fill', source: 'zon-sel', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#2b6cb0', 'fill-opacity': 0.18 } });
    L({ id: 'zon-sel-ln', type: 'line', source: 'zon-sel', filter: ['!=', ['geometry-type'], 'Point'], paint: { 'line-color': '#2b6cb0', 'line-width': 4, 'line-opacity': 0.7 } });
    L({ id: 'zon-sel-pt', type: 'circle', source: 'zon-sel', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 13, 'circle-color': 'rgba(43,108,176,.12)', 'circle-stroke-color': '#2b6cb0', 'circle-stroke-width': 3 } });
    L({ id: 'zon-draw-fl', type: 'fill', source: 'zon-draw', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#2b6cb0', 'fill-opacity': 0.15 } });
    L({ id: 'zon-draw-ln', type: 'line', source: 'zon-draw', filter: ['!=', ['geometry-type'], 'Point'], paint: { 'line-color': '#2b6cb0', 'line-width': 2.5, 'line-dasharray': [2, 1] } });
    L({ id: 'zon-draw-pt', type: 'circle', source: 'zon-draw', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 5, 'circle-color': '#fff', 'circle-stroke-color': '#2b6cb0', 'circle-stroke-width': 2.5 } });
  }
  /* mantém as camadas do zoneamento por cima de rasters adicionados depois */
  let reordering = false;
  function keepOnTop() {
    if (reordering || !map.getStyle()) return;
    const ids = map.getStyle().layers.map((l) => l.id);
    const lastOther = Math.max(...ids.map((id, i) => (id.startsWith('zon-') ? -1 : i)));
    const firstZon = ids.findIndex((id) => id.startsWith('zon-'));
    if (firstZon === -1 || firstZon > lastOther) return;
    reordering = true;
    try { LAYER_IDS.forEach((id) => { if (map.getLayer(id)) map.moveLayer(id); }); } finally { reordering = false; }
  }

  /* ───── desenho ───── */
  function startDraw(kind, geomType, onDone, label) {
    cancelDraw(true);
    const pts = []; let cursor = null;
    drawing = { kind, geomType, pts, onDone };
    map.doubleClickZoom.disable(); map.getCanvas().style.cursor = 'crosshair';
    const bar = $('zonDrawBar'); bar.style.display = 'flex'; $('zonDrawCancel').onclick = () => cancelDraw();
    $('zonDrawText').textContent = label + (geomType === 'point' ? ' — clique na posição.' : geomType === 'line' ? ' — clique nos vértices; duplo clique para concluir.' : ' — clique nos vértices; duplo clique para fechar o polígono.');
    $('zonDrawFinish').style.display = geomType === 'point' ? 'none' : ''; $('zonDrawUndo').style.display = geomType === 'point' ? 'none' : '';
    const render = () => {
      const feats = pts.map((p) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: p } }));
      const all = cursor ? pts.concat([cursor]) : pts;
      if (geomType === 'line' && all.length >= 2) feats.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: all } });
      if (geomType === 'polygon') { if (all.length >= 3) feats.push({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [all.concat([all[0]])] } }); else if (all.length === 2) feats.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: all } }); }
      map.getSource('zon-draw').setData(FC(feats));
    };
    const finish = () => {
      const need = geomType === 'polygon' ? 3 : 2;
      if (pts.length < need) { toast('Adicione ao menos ' + need + ' vértices.', 'error'); return; }
      // remove vértices consecutivos idênticos (ex.: clique + duplo clique no mesmo ponto)
      const coords = pts.filter((q, i) => !i || Math.abs(q[0] - pts[i - 1][0]) > 1e-10 || Math.abs(q[1] - pts[i - 1][1]) > 1e-10);
      if (coords.length < need) { toast('Adicione ao menos ' + need + ' vértices distintos.', 'error'); return; }
      cancelDraw(true);
      onDone(geomType === 'line' ? { type: 'LineString', coordinates: coords } : { type: 'Polygon', coordinates: [coords.concat([coords[0]])] });
    };
    drawing.h = {
      click: (e) => {
        const p = [e.lngLat.lng, e.lngLat.lat];
        if (geomType === 'point') { cancelDraw(true); onDone({ type: 'Point', coordinates: p }); return; }
        pts.push(p); render();
      },
      dbl: (e) => { e.preventDefault(); pts.pop(); finish(); },
      move: (e) => { cursor = [e.lngLat.lng, e.lngLat.lat]; if (pts.length) render(); },
      key: (e) => {
        if (e.key === 'Escape') { cancelDraw(); }
        else if (e.key === 'Enter' && geomType !== 'point') { finish(); }
        else if (e.key === 'Backspace' && pts.length && !/input|textarea|select/i.test((e.target.tagName || ''))) { pts.pop(); render(); e.preventDefault(); }
      },
      finish, undo: () => { pts.pop(); render(); }
    };
    map.on('click', drawing.h.click); map.on('dblclick', drawing.h.dbl); map.on('mousemove', drawing.h.move);
    document.addEventListener('keydown', drawing.h.key);
  }
  function cancelDraw(silent) {
    if (!drawing) return;
    const h = drawing.h; map.off('click', h.click); map.off('dblclick', h.dbl); map.off('mousemove', h.move); document.removeEventListener('keydown', h.key);
    drawing = null; map.doubleClickZoom.enable(); map.getCanvas().style.cursor = '';
    $('zonDrawBar').style.display = 'none'; map.getSource('zon-draw').setData(EMPTY());
    document.querySelectorAll('#panel-zon .tool-card.active-tool').forEach((b) => b.classList.remove('active-tool'));
    if (!silent) toast('Desenho cancelado');
  }

  /* ───── esquemas de formulário ───── */
  const OPT = (arr) => arr.map((a) => (Array.isArray(a) ? a : [a, a]));
  const SCHEMAS = {
    arvore: [
      { h: 'Identificação' },
      { k: 'id', label: 'Código', ro: true }, { k: 'origem', label: 'Origem', type: 'select', opts: OPT([['existente', 'Árvore existente'], ['novo_plantio', 'Novo plantio']]) },
      { k: 'especie', label: 'Espécie (científico)', list: 'zonSpecies', full: true }, { k: 'nome_popular', label: 'Nome popular', full: true },
      { k: 'data_plantio', label: 'Data de plantio', type: 'date' }, { k: 'ultima_poda', label: 'Última poda', type: 'date' },
      { h: 'Dimensões físicas' },
      { k: 'altura_m', label: 'Altura (m)', type: 'number', step: '0.1', min: 0, max: 80 }, { k: 'dap_cm', label: 'DAP (cm)', type: 'number', step: '0.5', min: 0, max: 500, tip: 'Diâmetro à altura do peito (1,30 m)' },
      { h: 'Copa' },
      { k: 'copa_diam_m', label: 'Diâmetro da copa (m)', type: 'number', step: '0.1', min: 0, max: 60 }, { k: 'copa_forma', label: 'Forma da copa', type: 'select', opts: OPT([['', '—'], 'globosa', 'ovalada', 'umbeliforme', 'colunar', 'densa/globosa', 'palmeira', 'irregular']) },
      { k: 'copa_densidade', label: 'Densidade da copa', type: 'select', opts: OPT([['', '—'], 'rala', 'média', 'densa']) },
      { h: 'Arquitetura das raízes' },
      { k: 'raiz_tipo', label: 'Tipo de sistema radicular', type: 'select', opts: OPT([['desconhecida', 'Desconhecido'], ['pivotante', 'Pivotante'], ['fasciculada', 'Fasciculado'], ['tabular', 'Tabular (sapopemas)'], ['superficial', 'Superficial'], ['agressiva', 'Agressivo / invasivo']]) },
      { k: 'raiz_raio_m', label: 'Raio da zona de raízes (m)', type: 'number', step: '0.1', min: 0, max: 40, tip: 'Vazio = estimar por DAP × 0,12 m/cm × fator do tipo', ph: 'auto' },
      { k: 'raiz_aflorada', label: 'Raízes afloradas / danos em calçada', type: 'bool', full: true },
      { h: 'Condição' },
      { k: 'saude', label: 'Condição geral', type: 'select', opts: OPT([['boa', 'Boa'], ['regular', 'Regular'], ['ruim', 'Ruim'], ['morta', 'Morta']]) },
      { k: 'inclinacao', label: 'Inclinação acentuada', type: 'bool' }, { k: 'oco_cupim', label: 'Oco / cupim / podridão', type: 'bool' },
      { k: 'obs', label: 'Observações', type: 'textarea', full: true }
    ],
    edificacao: [
      { h: 'Identificação' }, { k: 'id', label: 'Código', ro: true }, { k: 'nome', label: 'Nome', full: true },
      { k: 'tipo', label: 'Uso', type: 'select', opts: OPT(['Ensino / sala de aula', 'Administrativo', 'Biblioteca', 'Laboratório', 'Esportivo', 'Residencial / moradia', 'Serviço / infraestrutura', 'Outro']) },
      { k: 'ano_construcao', label: 'Ano de construção', type: 'number', step: '1', min: 1800, max: 2100 },
      { h: 'Dimensões' }, { k: 'pavimentos', label: 'Pavimentos', type: 'number', step: '1', min: 1, max: 60 }, { k: 'altura_m', label: 'Altura (m)', type: 'number', step: '0.1', min: 0, max: 300 },
      { k: 'obs', label: 'Observações', type: 'textarea', full: true }
    ],
    obra: [
      { h: 'Identificação' }, { k: 'id', label: 'Código', ro: true }, { k: 'nome', label: 'Nome da obra', full: true },
      { k: 'tipo', label: 'Tipo de intervenção', type: 'select', opts: OPT(['Edificação nova', 'Ampliação / reforma', 'Pavimentação / calçada', 'Rede de drenagem', 'Rede elétrica', 'Paisagismo / plantio', 'Outro']) },
      { k: 'data_prevista', label: 'Início previsto', type: 'date' }, { k: 'responsavel', label: 'Responsável / setor', full: true },
      { k: 'descricao', label: 'Descrição', type: 'textarea', full: true }
    ],
    zona: [
      { h: 'Identificação' }, { k: 'id', label: 'Código', ro: true }, { k: 'nome', label: 'Nome da zona', full: true },
      { k: 'uso', label: 'Uso predominante', type: 'select', opts: OPT(['Acadêmico', 'Administrativo', 'Vivência / lazer', 'Esportivo', 'Preservação / bosque', 'Viário / mobilidade', 'Serviços / infraestrutura', 'Outro']) },
      { k: 'obs', label: 'Observações', type: 'textarea', full: true }
    ],
    infra: [
      { h: 'Identificação' }, { k: 'id', label: 'Código', ro: true }, { k: 'nome', label: 'Nome / trecho', full: true },
      { k: 'tipo', label: 'Tipo', type: 'select', opts: OPT([['rede_eletrica', 'Rede elétrica'], ['tubulacao', 'Tubulação'], ['calcada', 'Calçada / passeio'], ['estrutura', 'Estrutura (campo, quadra…)'], ['poste', 'Poste'], ['faixa_rede', 'Faixa de segurança da rede']]) },
      { k: 'subtipo', label: 'Subtipo', type: 'select', opts: [] },
      { k: 'diametro_mm', label: 'Diâmetro (mm) — tubulação', type: 'number', step: '10', min: 0, max: 5000 },
      { k: 'obs', label: 'Observações', type: 'textarea', full: true }
    ]
  };
  const SUBTIPOS = { rede_eletrica: [['aerea', 'Aérea'], ['subterranea', 'Subterrânea']], tubulacao: [['drenagem', 'Drenagem pluvial'], ['agua', 'Água'], ['esgoto', 'Esgoto'], ['outro', 'Outra']], calcada: [['', '—']], estrutura: [['estrutura', 'Estrutura']], poste: [['poste', 'Poste']], faixa_rede: [['faixa', 'Faixa']] };

  function fieldHTML(f, v) {
    if (f.h) return '<div class="zf-h">' + esc(f.h) + '</div>';
    const id = 'zf_' + f.k, cls = 'form-field' + (f.full ? ' full' : ''), tip = f.tip ? ' title="' + esc(f.tip) + '"' : '';
    if (f.type === 'bool') return '<label class="' + cls + ' zf-bool"><input type="checkbox" id="' + id + '"' + (v ? ' checked' : '') + '> <span>' + esc(f.label) + '</span></label>';
    let ctl;
    if (f.type === 'select') ctl = '<select id="' + id + '" class="styled-select">' + (f.opts || []).map((o) => '<option value="' + esc(o[0]) + '"' + (String(v == null ? '' : v) === String(o[0]) ? ' selected' : '') + '>' + esc(o[1]) + '</option>').join('') + '</select>';
    else if (f.type === 'textarea') ctl = '<textarea id="' + id + '" class="styled-input" rows="2" style="resize:vertical;font-family:var(--font)">' + esc(v) + '</textarea>';
    else ctl = '<input id="' + id + '" class="styled-input" type="' + (f.type || 'text') + '"' + (f.step ? ' step="' + f.step + '"' : '') + (f.min != null ? ' min="' + f.min + '"' : '') + (f.max != null ? ' max="' + f.max + '"' : '') + (f.ph ? ' placeholder="' + esc(f.ph) + '"' : '') + (f.list ? ' list="' + f.list + '"' : '') + (f.ro ? ' readonly' : '') + ' value="' + esc(v) + '">';
    return '<div class="' + cls + '"' + tip + '><label for="' + id + '">' + esc(f.label) + '</label>' + ctl + '</div>';
  }
  function readForm(kind, base) {
    const out = {}; let bad = null;
    SCHEMAS[kind].forEach((f) => {
      if (f.h) return; const el = $('zf_' + f.k); if (!el) return;
      if (f.type === 'bool') { out[f.k] = el.checked; return; }
      let v = el.value.trim();
      if (f.type === 'number') {
        if (v === '') { out[f.k] = null; return; }
        const n = parseFloat(v);
        if (!isFinite(n) || (f.min != null && n < f.min) || (f.max != null && n > f.max)) { bad = bad || f; el.classList.add('invalid'); return; }
        el.classList.remove('invalid'); out[f.k] = n; return;
      }
      out[f.k] = v;
    });
    return { props: out, bad };
  }

  /* ───── formulário modal ───── */
  function analysisHTML(kind, f) {
    const d = Object.assign({}, data), key = KINDS[kind].key;
    d[key] = FC(data[key].features.filter((x) => x.properties.id !== f.properties.id).concat([f]));
    const ctx = C.prepare(d, params), id = f.properties.id;
    const conf = (list) => list.length ? '<ul class="zan-list">' + list.map((c) => '<li><span class="sev ' + c.sev + '">' + SEV_LABEL[c.sev] + '</span> <b>' + esc(CONF_LABEL[c.tipo] || c.tipo) + '</b> ' + esc(c.texto || (c.nome + ' — ' + c.dist.toFixed(1) + ' m' + (c.limite ? ' (limite ' + c.limite.toFixed(1) + ' m)' : ''))) + '</li>').join('') + '</ul>' : '<div class="zan-ok">Nenhum conflito detectado.</div>';
    if (kind === 'arvore') {
      const t = ctx.arv.find((x) => x.id === id); if (!t || !t.xy) return '';
      const a = C.analyzeTree(ctx, t), cal = C.buildCalendar(ctx, { [id]: a }, todayISO(), 0);
      return '<div class="zan"><div class="zan-title">Análise automática</div>' +
        '<div class="risk-bar"><i style="width:' + a.risco + '%;background:' + COR[a.classe] + '"></i></div><div class="zan-row"><b>Risco ' + a.risco + '/100</b><span class="chip" style="background:' + COR[a.classe] + '">' + CLS_LABEL[a.classe] + '</span></div>' +
        '<div class="zan-small">Copa: raio ' + a.copaR.toFixed(1) + ' m · Raízes: raio ' + a.raizR.toFixed(1) + ' m' + (a.raizEstimada ? ' (estimado)' : '') + ' · Afastamento exigido de edificação: ' + a.exigido.toFixed(1) + ' m' + (a.edifMaisProxima ? ' · Edificação mais próxima: ' + a.edifMaisProxima.dist.toFixed(1) + ' m' : '') + '</div>' +
        conf(a.conflitos) + '<div class="zan-title" style="margin-top:8px">Manejo recomendado</div>' +
        cal.map((c) => '<div class="zan-row"><span class="chip pr-' + c.prioridade + '">' + esc(c.acaoLabel) + '</span><b>' + fmtDate(c.data) + '</b></div><div class="zan-small">' + esc(c.motivo) + '</div>').join('') + '</div>';
    }
    if (kind === 'edificacao') {
      const b = ctx.edif.find((x) => x.id === id); if (!b || !b.g.polys.length) return '';
      const a = C.analyzeBuilding(ctx, b), pav = parseFloat(f.properties.pavimentos) || 1;
      return '<div class="zan"><div class="zan-title">Análise automática</div><div class="zan-grid"><div><small>Área de projeção</small><b>' + fmtA(a.area) + '</b></div><div><small>Área de piso estimada</small><b>' + fmtA(a.area * pav) + '</b></div><div><small>Perímetro</small><b>' + fmtM(a.perimetro) + '</b></div><div><small>Árvore mais próxima</small><b>' + (a.minima ? a.minima.dist.toFixed(1) + ' m' : '—') + '</b></div></div>' +
        (a.minima ? '<div class="zan-small">Mais próxima: ' + esc(a.minima.arvore) + ' (' + esc(a.minima.especie) + ') — do fuste: ' + a.minima.dist.toFixed(1) + ' m · da borda da copa: ' + a.minima.distCopa.toFixed(1) + ' m</div>' : '<div class="zan-small">Sem árvores cadastradas por perto.</div>') +
        (a.violacoes.length ? '<div class="zan-title" style="margin-top:8px">Afastamentos insuficientes (' + a.violacoes.length + ')</div><ul class="zan-list">' + a.violacoes.map((v) => '<li><span class="sev alta">VIOLA</span> ' + esc(v.arvore) + ' (' + esc(v.especie) + ') a ' + v.dist.toFixed(1) + ' m — exigido ' + v.exigido.toFixed(1) + ' m</li>').join('') + '</ul>' : (a.minima ? '<div class="zan-ok">Afastamentos atendidos.</div>' : '')) + '</div>';
    }
    if (kind === 'obra') {
      const o = ctx.obras.find((x) => x.id === id); if (!o || !o.g.polys.length) return '';
      const a = C.analyzeObra(ctx, o);
      return '<div class="zan"><div class="zan-title">Análise de conflitos e prioridade</div><div class="risk-bar"><i style="width:' + a.score + '%;background:' + COR[a.prioridade] + '"></i></div><div class="zan-row"><b>Prioridade de intervenção: ' + a.prioridadeLabel + ' (' + a.score + '/100)</b><span class="chip" style="background:' + COR[a.prioridade] + '">' + a.prioridadeLabel + '</span></div>' +
        '<div class="zan-small">Área da obra ' + fmtA(a.area) + ' · perímetro ' + fmtM(a.perimetro) + ' · supressão provável: ' + a.supressao + ' árvore(s) · compensação: ' + a.mudas + ' muda(s)</div>' + conf(a.conflitos) +
        '<div class="zan-title" style="margin-top:8px">Providências sugeridas</div><ul class="zan-list">' + a.recomendacoes.map((r) => '<li>' + esc(r) + '</li>').join('') + '</ul></div>';
    }
    if (kind === 'zona') {
      const z = ctx.zonas.find((x) => x.id === id); if (!z || !z.g.polys.length) return '';
      const a = C.analyzeZona(ctx, z, C.analyzeAllTrees(ctx)), L = a.comprimentos;
      return '<div class="zan"><div class="zan-title">Classificação da zona</div><div class="risk-bar"><i style="width:' + a.score + '%;background:' + COR[a.classe] + '"></i></div><div class="zan-row"><b>Necessidade de intervenção: ' + a.classeLabel + ' (' + a.score + '/100)</b><span class="chip" style="background:' + COR[a.classe] + '">' + a.classeLabel + '</span></div>' +
        '<div class="zan-grid"><div><small>Área</small><b>' + fmtA(a.area) + '</b></div><div><small>Árvores (em conflito)</small><b>' + a.nArvores + ' (' + a.arvoresEmConflito + ')</b></div><div><small>Área construída</small><b>' + fmtA(a.areaConstruida) + '</b></div><div><small>Taxa de ocupação</small><b>' + (a.ocupacao * 100).toFixed(1) + '%</b></div><div><small>Rede aérea</small><b>' + fmtM(L.rede_aerea) + '</b></div><div><small>Rede subterrânea</small><b>' + fmtM(L.rede_subterranea) + '</b></div><div><small>Drenagem</small><b>' + fmtM(L.drenagem) + '</b></div><div><small>Água / esgoto</small><b>' + fmtM(L.agua) + ' / ' + fmtM(L.esgoto) + '</b></div></div>' +
        '<div class="zan-title" style="margin-top:8px">Incompatibilidades</div><div class="zan-small">Arborização × infraestrutura: <b>' + a.incompatibilidades.arb_infra + '</b> · × mobilidade (calçadas): <b>' + a.incompatibilidades.arb_mobilidade + '</b> · × edificações: <b>' + a.incompatibilidades.arb_edificacao + '</b></div>' +
        '<div class="zan-title" style="margin-top:8px">Diretrizes de ordenamento</div><ul class="zan-list">' + a.diretrizes.map((r) => '<li>' + esc(r) + '</li>').join('') + '</ul></div>';
    }
    if (kind === 'infra') {
      const it = ctx.infra.find((x) => x.id === id); if (!it) return '';
      const L = it.g.lines.reduce((s, l) => s + C.ringLen(l), 0), A = it.g.polys.reduce((s, p) => s + C.polyArea(p), 0), an = C.analyzeAllTrees(ctx);
      const hits = Object.values(an).filter((a) => a.conflitos.some((c) => c.alvo === id));
      return '<div class="zan"><div class="zan-title">Análise automática</div><div class="zan-grid"><div><small>' + (A ? 'Área' : 'Comprimento') + '</small><b>' + (A ? fmtA(A) : fmtM(L)) + '</b></div><div><small>Árvores em conflito</small><b>' + hits.length + '</b></div></div>' +
        (hits.length ? '<ul class="zan-list">' + hits.slice(0, 12).map((a) => { const c = a.conflitos.find((x) => x.alvo === id); return '<li><span class="sev ' + c.sev + '">' + SEV_LABEL[c.sev] + '</span> ' + esc(a.id) + ' a ' + c.dist.toFixed(1) + ' m (limite ' + c.limite.toFixed(1) + ' m)</li>'; }).join('') + (hits.length > 12 ? '<li>… +' + (hits.length - 12) + '</li>' : '') + '</ul>' : '<div class="zan-ok">Nenhuma árvore em conflito com este elemento.</div>') + '</div>';
    }
    return '';
  }

  const photoSrc = (u) => u;
  function renderPhotos() {
    const box = $('zonPhotoList'); if (!box || !formCtx) return;
    box.innerHTML = formCtx.photos.map((u, i) => '<div class="zon-photo"><a href="' + esc(u) + '" target="_blank" rel="noopener"><img src="' + esc(photoSrc(u)) + '" alt="foto ' + (i + 1) + '"></a><button type="button" data-rm="' + i + '" title="Remover">×</button></div>').join('') || '<div class="zan-small">Nenhuma foto anexada.</div>';
    box.querySelectorAll('button[data-rm]').forEach((b) => b.addEventListener('click', () => { formCtx.photos.splice(+b.dataset.rm, 1); renderPhotos(); }));
  }
  function resizeToBlob(file, maxPx, q, wantData) {
    return new Promise((res, rej) => {
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => {
        const k = Math.min(1, maxPx / Math.max(img.width, img.height)), c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        if (wantData) res(c.toDataURL('image/jpeg', q)); else c.toBlob((b) => (b ? res(b) : rej(new Error('falha ao codificar'))), 'image/jpeg', q);
      };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('imagem inválida')); };
      img.src = url;
    });
  }
  async function addPhotos(files) {
    for (const file of files) {
      if (!/^image\//.test(file.type)) { toast('Arquivo ignorado (não é imagem): ' + file.name, 'error'); continue; }
      try {
        const blob = await resizeToBlob(file, 1600, 0.82, false);
        try {
          const r = await fetch('/api/foto?id=' + encodeURIComponent(formCtx.props.id || 'foto'), { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
          if (!r.ok) throw new Error('HTTP ' + r.status);
          formCtx.photos.push((await r.json()).url);
        } catch (e) { formCtx.photos.push(await resizeToBlob(file, 640, 0.7, true)); toast('Servidor indisponível — foto guardada apenas neste navegador', 'error'); }
      } catch (e) { toast('Não foi possível ler ' + file.name + ': ' + e.message, 'error'); }
    }
    renderPhotos();
  }

  function openForm(kind, feature, isNew) {
    const props = feature.properties; const schema = SCHEMAS[kind];
    formCtx = { kind, feature, isNew, props, photos: (props.fotos || []).slice(), confirmDel: false };
    $('zonModalTitle').textContent = (isNew ? 'Novo cadastro — ' : 'Editar — ') + KINDS[kind].label + ' ' + props.id;
    let html = '<datalist id="zonSpecies">' + SPECIES.map((s) => '<option value="' + esc(s[0]) + '">' + esc(s[1]) + '</option>').join('') + '</datalist><div class="zon-form">' + schema.map((f) => fieldHTML(f, f.k ? props[f.k] : null)).join('') + '</div>';
    html += '<div class="zf-h">Fotos</div><div class="zon-photos"><div id="zonPhotoList"></div><label class="btn-ghost zon-addphoto">📷 Adicionar foto<input type="file" id="zonPhotoInput" accept="image/*" multiple style="display:none"></label></div>';
    html += '<div id="zonAnalysis"></div>';
    $('zonModalBody').innerHTML = html;
    if (kind === 'infra') { syncSubtipo(); $('zf_tipo').addEventListener('change', () => { syncSubtipo(); refreshAnalysis(); }); }
    if (kind === 'arvore') $('zf_especie').addEventListener('change', () => { const s = SPECIES.find((x) => x[0].toLowerCase() === $('zf_especie').value.trim().toLowerCase()); if (!s) return; if (!$('zf_nome_popular').value) $('zf_nome_popular').value = s[1]; if (!$('zf_raiz_tipo').value || $('zf_raiz_tipo').value === 'desconhecida') $('zf_raiz_tipo').value = s[2]; if (!$('zf_copa_forma').value) $('zf_copa_forma').value = s[3] === 'densa/globosa' || ['globosa', 'ovalada', 'umbeliforme', 'colunar', 'palmeira', 'irregular'].includes(s[3]) ? s[3] : ''; refreshAnalysis(); });
    $('zonPhotoInput').addEventListener('change', (e) => { addPhotos(Array.from(e.target.files)); e.target.value = ''; });
    $('zonModalBody').addEventListener('input', refreshSoon); $('zonModalBody').addEventListener('change', refreshSoon);
    $('zonDelete').style.display = isNew ? 'none' : ''; $('zonDelete').textContent = '🗑 Excluir'; $('zonRedraw').textContent = kind === 'arvore' ? '📍 Reposicionar' : '✏️ Redesenhar';
    renderPhotos(); refreshAnalysis();
    $('zonModal').style.display = 'flex';
  }
  function syncSubtipo() {
    const tipo = $('zf_tipo').value, sel = $('zf_subtipo'), cur = formCtx.props.subtipo, opts = SUBTIPOS[tipo] || [['', '—']];
    sel.innerHTML = opts.map((o) => '<option value="' + o[0] + '"' + (o[0] === cur ? ' selected' : '') + '>' + o[1] + '</option>').join('');
    sel.disabled = tipo === 'calcada'; $('zf_diametro_mm').closest('.form-field').style.display = tipo === 'tubulacao' ? '' : 'none';
  }
  function draftFeature() {
    const { kind, feature, props } = formCtx, r = readForm(kind), p = Object.assign({}, props, r.props);
    Object.keys(p).forEach((k) => { if (p[k] === null) delete p[k]; });
    p.fotos = formCtx.photos.slice(); p.id = props.id;
    return { f: { type: 'Feature', properties: p, geometry: feature.geometry }, bad: r.bad };
  }
  function refreshAnalysis() { if (!formCtx) return; const d = draftFeature(); $('zonAnalysis').innerHTML = analysisHTML(formCtx.kind, d.f); }
  const refreshSoon = debounce(refreshAnalysis, 250);
  function closeForm() { $('zonModal').style.display = 'none'; $('zonModalBody').innerHTML = ''; formCtx = null; }
  function saveForm() {
    if (!formCtx) return; const d = draftFeature();
    if (d.bad) { toast('Valor inválido em "' + d.bad.label + '" (intervalo permitido: ' + (d.bad.min != null ? d.bad.min : '') + ' a ' + (d.bad.max != null ? d.bad.max : '') + ')', 'error'); return; }
    const { kind, feature, isNew } = formCtx;
    if (kind === 'arvore' && d.f.properties.saude === 'morta' && !d.f.properties.especie) d.f.properties.especie = 'não identificada';
    if (kind === 'infra' && !d.f.properties.subtipo && d.f.properties.tipo !== 'calcada') d.f.properties.subtipo = SUBTIPOS[d.f.properties.tipo][0][0];
    feature.properties = d.f.properties;
    if (isNew) data[KINDS[kind].key].features.push(feature);
    selected = { kind, id: feature.properties.id }; closeForm(); recompute(); save(); toast(KINDS[kind].label + ' ' + feature.properties.id + ' salva', 'success');
  }
  function deleteForm() {
    if (!formCtx || formCtx.isNew) return; const b = $('zonDelete');
    if (!formCtx.confirmDel) { formCtx.confirmDel = true; b.textContent = 'Confirmar exclusão?'; setTimeout(() => { if (formCtx) { formCtx.confirmDel = false; b.textContent = '🗑 Excluir'; } }, 3500); return; }
    const { kind, props } = formCtx, k = KINDS[kind].key;
    data[k].features = data[k].features.filter((f) => f.properties.id !== props.id);
    if (selected && selected.id === props.id) selected = null; closeForm(); recompute(); save(); toast('Excluído: ' + props.id);
  }
  function redrawForm() {
    if (!formCtx) return; const { kind, feature, isNew } = formCtx, draft = draftFeature().f, gt = kind === 'arvore' ? 'point' : (feature.geometry.type === 'LineString' ? 'line' : 'polygon');
    $('zonModal').style.display = 'none';
    startDraw(kind, gt, (geom) => { feature.geometry = geom; feature.properties = draft.properties; const f = formCtx; formCtx = null; openForm(f.kind, feature, isNew); formCtx.photos = f.photos; renderPhotos(); }, 'Redesenhar ' + KINDS[kind].label.toLowerCase());
    // se cancelar, reabre o formulário original
    const orig = drawing.h.key; document.removeEventListener('keydown', orig);
    drawing.h.key = (e) => { if (e.key === 'Escape') { cancelDraw(true); $('zonModal').style.display = 'flex'; } else orig(e); };
    document.addEventListener('keydown', drawing.h.key);
    $('zonDrawCancel').onclick = () => { cancelDraw(true); $('zonModal').style.display = 'flex'; };
  }

  /* ───── seleção no mapa ───── */
  function onMapClick(e) {
    if (!active || drawing || (window._aeroviewGetMode && window._aeroviewGetMode() !== 'zon')) return;
    const r = 6, bb = [[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]];
    const layers = ['zon-arv', 'zon-infra-pt', 'zon-infra-line', 'zon-infra-sub', 'zon-infra-calc', 'zon-edif-ext', 'zon-edif-line', 'zon-obras-fill', 'zon-zonas-line'].filter((l) => map.getLayer(l));
    const hits = map.queryRenderedFeatures(bb, { layers });
    if (!hits.length) { selected = null; paintSelected(); return; }
    const h = hits[0], kind = kindOfLayer(h.layer.id), f = getF(kind, h.properties.id); if (!f) return;
    selected = { kind, id: f.properties.id }; paintSelected(); openForm(kind, f, false);
  }
  function onHover(e) {
    if (!active || drawing) return;
    const f = e.features && e.features[0]; if (!f) return; const id = f.properties.id, a = S.an[id], t = getF('arvore', id); if (!t) return;
    map.getCanvas().style.cursor = 'pointer';
    if (!popup) popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 10, className: 'zon-popup' });
    popup.setLngLat(f.geometry.coordinates).setHTML('<b>' + esc(id) + '</b> ' + esc(t.properties.especie || t.properties.nome_popular || 'espécie não identificada') + (a ? '<br>Risco ' + a.risco + ' · ' + CLS_LABEL[a.classe] : '')).addTo(map);
  }
  function onLeave() { if (popup) popup.remove(); if (!drawing) map.getCanvas().style.cursor = active ? '' : ''; }

  function flyTo(kind, id, openIt) {
    const f = getF(kind, id); if (!f) return; const c = centerOf(f); if (!c) return;
    map.easeTo({ center: c, zoom: Math.max(map.getZoom(), kind === 'arvore' ? 19 : 18), duration: 600 });
    selected = { kind, id }; paintSelected(); if (openIt) openForm(kind, f, false);
  }

  /* ───── listas / calendário / indicadores ───── */
  function renderLists() {
    const box = $('zonList'); if (!box) return;
    if (document.activeElement && document.activeElement.classList && document.activeElement.classList.contains('zon-pav')) return;
    const kind = $('zonListKind').value, q = ($('zonListSearch').value || '').toLowerCase(), k = KINDS[kind];
    let feats = data[k.key].features.filter((f) => !q || JSON.stringify(f.properties).toLowerCase().includes(q));
    $('zonListCount').textContent = feats.length + ' item(ns)';
    const rows = feats.slice(0, 150).map((f) => {
      const p = f.properties; let badge = '', sub = '';
      if (kind === 'arvore') { const a = S.an[p.id]; badge = a ? '<span class="chip" style="background:' + COR[a.classe] + '">' + a.risco + '</span>' : ''; sub = p.nome_popular || ''; }
      else if (kind === 'obra') { const a = S.obraAn[p.id]; badge = a ? '<span class="chip" style="background:' + COR[a.prioridade] + '">' + a.prioridadeLabel + '</span>' : ''; sub = p.tipo || ''; }
      else if (kind === 'zona') { const a = S.zonaAn[p.id]; badge = a ? '<span class="chip" style="background:' + COR[a.classe] + '">' + a.classeLabel + '</span>' : ''; sub = p.uso || ''; }
      else if (kind === 'edificacao') { const a = S.edifAn[p.id]; badge = (a && a.status === 'violacao' ? '<span class="chip" style="background:' + COR.critico + '">afastamento</span> ' : '') + '<label class="zon-pavl" title="Número de pavimentos (preencher pelo técnico)">pav. <input type="number" class="zon-pav" min="1" max="60" step="1" data-id="' + esc(p.id) + '" value="' + esc(p.pavimentos == null ? '' : p.pavimentos) + '" placeholder="?"></label>'; sub = (p.tipo || '') + (a ? ' · ' + fmtA(a.area) + (a.pavInformado ? ' · piso ' + fmtA(a.areaPiso) : ' · <span style="color:var(--warn)">pavimentos não informados</span>') : ''); }
      else { sub = [p.tipo, p.subtipo].filter(Boolean).join(' · '); }
      return '<div class="zon-item" data-kind="' + kind + '" data-id="' + esc(p.id) + '"><div><b>' + esc(p.id) + '</b> ' + esc(p.nome || p.especie || '') + '<small>' + esc(sub) + '</small></div>' + badge + '</div>';
    });
    box.innerHTML = rows.join('') + (feats.length > 150 ? '<div class="zan-small" style="padding:6px">Mostrando 150 de ' + feats.length + ' — use a busca.</div>' : '') || '<div class="empty-group">Nada cadastrado nesta categoria.</div>';
    box.querySelectorAll('.zon-item').forEach((el) => el.addEventListener('click', () => flyTo(el.dataset.kind, el.dataset.id, true)));
    box.querySelectorAll('.zon-pav').forEach((inp) => {
      inp.addEventListener('click', (e) => e.stopPropagation());
      inp.addEventListener('change', () => {
        const f = getF('edificacao', inp.dataset.id); if (!f) return; const n = parseInt(inp.value, 10);
        if (isFinite(n) && n >= 1 && n <= 60) f.properties.pavimentos = n; else { delete f.properties.pavimentos; inp.value = ''; }
        recompute(); save();
      });
    });
  }
  function renderCalendar() {
    const box = $('zonCalList'); if (!box) return;
    const months = parseInt($('zonCalHorizon').value, 10), filt = $('zonCalFilter').value, lim = new Date(); lim.setUTCMonth(lim.getUTCMonth() + months);
    const limISO = lim.toISOString().slice(0, 10), items = S.cal.filter((i) => i.data <= limISO && (!filt || i.acao === filt)), by = {};
    items.forEach((i) => { (by[i.data.slice(0, 7)] = by[i.data.slice(0, 7)] || []).push(i); });
    const mm = Object.keys(by).sort(), MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'], max = Math.max(1, ...mm.map((m) => by[m].length));
    const counts = {}; items.forEach((i) => { counts[i.acao] = (counts[i.acao] || 0) + 1; });
    $('zonCalSummary').innerHTML = Object.keys(counts).map((a) => '<span class="chip pr-media">' + esc(C.ACAO_LABEL[a]) + ': ' + counts[a] + '</span>').join(' ') || '<span class="zan-small">Sem ações no horizonte selecionado.</span>';
    $('zonCalBars').innerHTML = mm.map((m) => '<div class="bar" title="' + by[m].length + ' ação(ões)"><i style="height:' + Math.round((by[m].length / max) * 100) + '%"></i><span>' + MES[+m.slice(5) - 1] + '</span></div>').join('');
    box.innerHTML = mm.map((m) => '<div class="zon-month">' + MES[+m.slice(5) - 1] + '/' + m.slice(0, 4) + ' <small>' + by[m].length + '</small></div>' + by[m].map((i) => '<div class="zon-item" data-kind="arvore" data-id="' + esc(i.arvore) + '"><div><span class="chip pr-' + i.prioridade + '">' + esc(i.acaoLabel) + '</span><b> ' + fmtDate(i.data).slice(0, 5) + '</b> ' + esc(i.arvore) + ' · ' + esc(i.especie) + '<small>' + esc(i.motivo) + '</small></div></div>').join('')).join('');
    box.querySelectorAll('.zon-item').forEach((el) => el.addEventListener('click', () => flyTo('arvore', el.dataset.id, true)));
  }
  function renderIndicators() {
    const box = $('zonStats'); if (!box || !S.sum) return; const s = S.sum, L = s.comprimentos;
    const tile = (l, v, sub) => '<div class="zon-stat"><small>' + l + '</small><b>' + v + '</b>' + (sub ? '<em>' + sub + '</em>' : '') + '</div>';
    const cls = s.classesRisco;
    const obraCls = { critica: 0, alta: 0, media: 0, baixa: 0 }; Object.values(S.obraAn).forEach((o) => obraCls[o.prioridade]++);
    const zCls = { critica: 0, alta: 0, media: 0, baixa: 0 }; Object.values(S.zonaAn).forEach((z) => zCls[z.classe]++);
    const bar = (o, order) => '<div class="stack">' + order.map((k) => (o[k] ? '<i style="flex:' + o[k] + ';background:' + COR[k] + '" title="' + CLS_LABEL[k] + ': ' + o[k] + '"></i>' : '')).join('') + '</div>';
    box.innerHTML =
      '<div class="zon-stats">' + tile('Árvores cadastradas', s.nArvores) + tile('Árvores com conflito', s.arvoresComConflito, s.nArvores ? Math.round((100 * s.arvoresComConflito) / s.nArvores) + '%' : '') +
      tile('Edificações', s.nEdificacoes, s.edifViolacoes + ' c/ afastamento insuficiente') + tile('Área construída (projeção)', fmtA(s.areaConstruida)) + tile('Área de piso (com pavimentos)', fmtA(s.areaPiso), s.edifSemPav ? s.edifSemPav + ' edificação(ões) sem nº de pavimentos (contam como 1)' : 'todos os pavimentos informados') +
      tile('Rede elétrica aérea', fmtM(L.rede_aerea)) + tile('Rede elétrica subterrânea', fmtM(L.rede_subterranea)) +
      tile('Tubulação de drenagem', fmtM(L.drenagem)) + tile('Água / esgoto', fmtM(L.agua) + ' / ' + fmtM(L.esgoto)) + tile('Calçadas', s.areaCalcada ? fmtA(s.areaCalcada) : fmtM(L.calcada)) + tile('Obras / zonas', s.nObras + ' / ' + s.nZonas) + '</div>' +
      (s.nArvores ? '<div class="zan-title" style="margin-top:10px">Preenchimento dos atributos das árvores</div>' + [['especie', 'Espécie'], ['altura_m', 'Altura'], ['dap_cm', 'DAP'], ['copa_diam_m', 'Diâmetro da copa'], ['raiz_tipo', 'Tipo de raiz'], ['saude', 'Condição geral']].map((f) => { const pc = Math.round(100 * (1 - s.semAtributo[f[0]] / s.nArvores)); return '<div class="zon-fill"><span>' + f[1] + '</span><div class="stack"><i style="flex:' + pc + ';background:' + (pc >= 80 ? COR.baixo : pc >= 40 ? COR.medio : COR.critico) + '"></i><i style="flex:' + (100 - pc) + ';background:transparent"></i></div><b>' + pc + '%</b></div>'; }).join('') + (s.semAtributo.dap_cm + s.semAtributo.copa_diam_m > s.nArvores ? '<div class="zan-small">Sem DAP/copa/altura o risco e os conflitos de copa e raiz usam valores padrão: preencha os atributos para análises confiáveis.</div>' : '') : '') +
      '<div class="zan-title" style="margin-top:10px">Árvores por classe de risco</div>' + bar(cls, ['critico', 'alto', 'medio', 'baixo']) + '<div class="zan-small">Crítico ' + cls.critico + ' · Alto ' + cls.alto + ' · Médio ' + cls.medio + ' · Baixo ' + cls.baixo + '</div>' +
      '<div class="zan-title" style="margin-top:10px">Obras por prioridade</div>' + bar(obraCls, ['critica', 'alta', 'media', 'baixa']) + '<div class="zan-small">Crítica ' + obraCls.critica + ' · Alta ' + obraCls.alta + ' · Média ' + obraCls.media + ' · Baixa ' + obraCls.baixa + '</div>' +
      '<div class="zan-title" style="margin-top:10px">Zonas por necessidade de intervenção</div>' + bar(zCls, ['critica', 'alta', 'media', 'baixa']) + '<div class="zan-small">Crítica ' + zCls.critica + ' · Alta ' + zCls.alta + ' · Média ' + zCls.media + ' · Baixa ' + zCls.baixa + '</div>' +
      (data.zonas.features.length ? '<div class="zan-title" style="margin-top:10px">Zonas — diretrizes</div>' + data.zonas.features.map((f) => { const a = S.zonaAn[f.properties.id]; return a ? '<details class="zon-det"><summary><span class="chip" style="background:' + COR[a.classe] + '">' + a.classeLabel + '</span> ' + esc(f.properties.nome || f.properties.id) + '</summary><ul class="zan-list">' + a.diretrizes.map((d) => '<li>' + esc(d) + '</li>').join('') + '</ul></details>' : ''; }).join('') : '');
  }

  /* ───── camadas / parâmetros ───── */
  const TOGGLES = [['zon-arv', 'Árvores', ['zon-arv']], ['zon-copas', 'Copas', ['zon-copas', 'zon-copas-line']], ['zon-raizes', 'Zona de raízes', ['zon-raizes']], ['zon-infra', 'Infraestrutura (redes, tubos, calçadas)', ['zon-infra-calc', 'zon-infra-line', 'zon-infra-pt', 'zon-infra-sub']], ['zon-edif', 'Edificações', ['zon-edif-ext', 'zon-edif-line']], ['zon-obras', 'Obras', ['zon-obras-fill', 'zon-obras-line']], ['zon-zonas', 'Zonas', ['zon-zonas-fill', 'zon-zonas-line']]];
  function buildToggles() {
    $('zonToggles').innerHTML = TOGGLES.map((t) => '<label class="zon-tg"><input type="checkbox" data-t="' + t[0] + '"' + (t[0] === 'zon-raizes' ? '' : ' checked') + '> ' + t[1] + '</label>').join('');
    $('zonToggles').querySelectorAll('input').forEach((cb) => cb.addEventListener('change', () => { const t = TOGGLES.find((x) => x[0] === cb.dataset.t); t[2].forEach((l) => map.getLayer(l) && map.setLayoutProperty(l, 'visibility', cb.checked ? 'visible' : 'none')); }));
  }
  const PARAM_DEF = [['clearanceBase', 'Afastamento mínimo edificação–fuste (m)'], ['copaMargem', 'Folga somada ao raio da copa (m)'], ['redeAereaMargem', 'Folga copa–fio (m)'], ['redeAlturaMin', 'Altura mínima p/ alcançar rede aérea (m)'], ['rootZoneFactor', 'Raio de raízes por cm de DAP (m/cm)'], ['obraBufferRede', 'Faixa de segurança obra–rede aérea (m)'], ['obraBufferTubo', 'Faixa obra–tubulação/rede enterrada (m)'], ['obraBufferEdif', 'Faixa obra–edificação (m)'], ['compensacao', 'Mudas por árvore suprimida'], ['intervaloPodaConflito', 'Intervalo de poda c/ conflito (meses)'], ['intervaloPodaPadrao', 'Intervalo de poda de rotina (meses)']];
  function buildParams() {
    $('zonParams').innerHTML = PARAM_DEF.map((p) => '<div class="form-field"><label>' + esc(p[1]) + '</label><input class="styled-input" type="number" step="any" min="0" data-p="' + p[0] + '" value="' + params[p[0]] + '"></div>').join('') + '<button class="btn-ghost full" id="zonParamsReset" type="button" style="margin-top:6px">Restaurar padrões</button>';
    $('zonParams').querySelectorAll('input').forEach((i) => i.addEventListener('change', () => { const v = parseFloat(i.value); if (isFinite(v) && v >= 0) { params[i.dataset.p] = v; recompute(); save(); } else i.value = params[i.dataset.p]; }));
    $('zonParamsReset').addEventListener('click', () => { params = Object.assign({}, C.DEFAULTS); buildParams(); recompute(); save(); toast('Parâmetros restaurados'); });
  }

  /* ───── importação / exportação ───── */
  function download(name, text, mime) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: mime })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); }
  function exportGeoJSON() {
    const all = []; Object.keys(KINDS).forEach((kind) => data[KINDS[kind].key].features.forEach((f) => all.push({ type: 'Feature', properties: Object.assign({ camada: kind }, f.properties, kind === 'arvore' && S.an[f.properties.id] ? { risco: S.an[f.properties.id].risco, classe_risco: S.an[f.properties.id].classe, n_conflitos: S.an[f.properties.id].conflitos.length } : {}), geometry: f.geometry })));
    download('zoneamento_ufam_' + todayISO() + '.geojson', JSON.stringify(FC(all)), 'application/geo+json'); toast('GeoJSON exportado', 'success');
  }
  function exportTreesCSV() {
    const cols = ['id', 'especie', 'nome_popular', 'origem', 'altura_m', 'dap_cm', 'copa_diam_m', 'raiz_tipo', 'raiz_raio_m', 'saude', 'ultima_poda'];
    const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const rows = data.arvores.features.map((f) => { const a = S.an[f.properties.id] || {}, c = f.geometry.coordinates; return cols.map((k) => q(f.properties[k])).concat([q(c[1].toFixed(7)), q(c[0].toFixed(7)), q(a.risco), q(a.classe), q((a.conflitos || []).map((x) => CONF_LABEL[x.tipo]).join(' | ')), q(a.recomendacao && C.ACAO_LABEL[a.recomendacao.acao])]).join(';'); });
    download('arvores_ufam_' + todayISO() + '.csv', '﻿' + cols.concat(['lat', 'lon', 'risco', 'classe_risco', 'conflitos', 'acao_recomendada']).join(';') + '\r\n' + rows.join('\r\n'), 'text/csv'); toast('CSV exportado', 'success');
  }
  function importGeoJSON(file) {
    const kind = $('zonImportKind').value, k = KINDS[kind];
    const rd = new FileReader();
    rd.onload = () => {
      try {
        const obj = JSON.parse(rd.result), feats = obj.type === 'FeatureCollection' ? obj.features : obj.type === 'Feature' ? [obj] : null;
        if (!feats) throw new Error('não é GeoJSON (FeatureCollection)');
        let n = 0, skip = 0, projected = false; const okG = { arvore: ['Point', 'MultiPoint'], edificacao: ['Polygon', 'MultiPolygon'], obra: ['Polygon', 'MultiPolygon'], zona: ['Polygon', 'MultiPolygon'], infra: ['LineString', 'MultiLineString', 'Polygon', 'MultiPolygon'] }[kind];
        const first = (c) => (typeof c[0] === 'number' ? c : first(c[0]));
        feats.forEach((f) => {
          if (!f.geometry || !okG.includes(f.geometry.type)) { skip++; return; }
          const c = first(f.geometry.coordinates); if (Math.abs(c[0]) > 180 || Math.abs(c[1]) > 90) { projected = true; skip++; return; }
          let g = f.geometry; if (kind === 'arvore' && g.type === 'MultiPoint') g = { type: 'Point', coordinates: g.coordinates[0] };
          const p = Object.assign({}, f.properties || {}); p.id = String(p.id || p.ID || p.fid || '').trim();
          if (!p.id || getF(kind, p.id)) p.id = nextId(kind);
          if (kind === 'infra') { p.tipo = p.tipo || $('zonImportInfraTipo').value; if (!p.subtipo) p.subtipo = $('zonImportInfraSub').value || (p.tipo === 'calcada' ? '' : SUBTIPOS[p.tipo][0][0]); }
          data[k.key].features.push({ type: 'Feature', properties: p, geometry: g }); n++;
        });
        recompute(); save();
        toast(n + ' feição(ões) importada(s) em ' + k.label + (skip ? ' · ' + skip + ' ignorada(s)' + (projected ? ' (coordenadas parecem projetadas — converta para EPSG:4326)' : '') : ''), skip && !n ? 'error' : 'success');
      } catch (e) { toast('Importação falhou: ' + e.message, 'error'); }
    };
    rd.readAsText(file);
  }
  function exportReport() {
    const s = S.sum, L = s.comprimentos, th = (a) => '<tr>' + a.map((x) => '<th>' + esc(x) + '</th>').join('') + '</tr>', td = (a) => '<tr>' + a.map((x) => '<td>' + x + '</td>').join('') + '</tr>';
    const chip = (c, t) => '<span style="background:' + COR[c] + ';color:#fff;padding:1px 7px;border-radius:9px;font-size:11px">' + esc(t) + '</span>';
    const obras = data.obras.features.map((f) => { const a = S.obraAn[f.properties.id]; return a ? td([esc(f.properties.id), esc(f.properties.nome || ''), fmtA(a.area), chip(a.prioridade, a.prioridadeLabel) + ' ' + a.score, a.conflitos.map((c) => esc(CONF_LABEL[c.tipo] + ': ' + (c.texto || ''))).join('<br>') || '—', a.recomendacoes.map(esc).join('<br>')]) : ''; }).join('');
    const zonas = data.zonas.features.map((f) => { const a = S.zonaAn[f.properties.id]; return a ? td([esc(f.properties.id), esc(f.properties.nome || ''), fmtA(a.area), a.nArvores + ' (' + a.arvoresEmConflito + ' em conflito)', fmtA(a.areaConstruida) + ' · ' + (a.ocupacao * 100).toFixed(0) + '%', chip(a.classe, a.classeLabel) + ' ' + a.score, a.diretrizes.map(esc).join('<br>')]) : ''; }).join('');
    const crit = data.arvores.features.filter((f) => S.an[f.properties.id] && ['critico', 'alto'].includes(S.an[f.properties.id].classe)).sort((a, b) => S.an[b.properties.id].risco - S.an[a.properties.id].risco).map((f) => { const a = S.an[f.properties.id]; return td([esc(f.properties.id), esc(f.properties.especie || f.properties.nome_popular || '—'), chip(a.classe, CLS_LABEL[a.classe]) + ' ' + a.risco, a.conflitos.map((c) => esc(CONF_LABEL[c.tipo])).join(', ') || '—', esc(C.ACAO_LABEL[a.recomendacao.acao])]); }).join('');
    const cal = S.cal.slice(0, 300).map((i) => td([fmtDate(i.data), esc(i.arvore), esc(i.especie), esc(i.acaoLabel), esc(i.prioridade), esc(i.motivo)])).join('');
    const edif = data.edificacoes.features.map((f) => { const a = S.edifAn[f.properties.id]; return a ? td([esc(f.properties.id), esc(f.properties.nome || ''), fmtA(a.area), a.minima ? a.minima.dist.toFixed(1) + ' m (' + esc(a.minima.arvore) + ')' : '—', a.violacoes.length]) : ''; }).join('');
    const html = '<!doctype html><meta charset="utf-8"><title>Relatório ZONEAMENTO_UFAM</title><style>body{font:13px/1.5 system-ui,sans-serif;color:#1a2332;max-width:1000px;margin:24px auto;padding:0 16px}h1{font-size:20px}h2{font-size:15px;margin-top:26px;border-bottom:2px solid #1a7f5a;padding-bottom:3px}table{border-collapse:collapse;width:100%;font-size:12px}th,td{border:1px solid #d6dbe3;padding:4px 7px;vertical-align:top;text-align:left}th{background:#edf0f4}.k{display:flex;gap:10px;flex-wrap:wrap}.k div{border:1px solid #d6dbe3;border-radius:6px;padding:6px 12px}.k b{display:block;font-size:17px;color:#1a7f5a}small{color:#5a6880}</style>' +
      '<h1>ZONEAMENTO_UFAM — Relatório de diagnóstico</h1><small>Gerado em ' + fmtDate(todayISO()) + ' · AeroView · dados de teste/demonstração — validar com o responsável técnico antes de uso oficial.</small>' +
      '<h2>Indicadores gerais</h2><div class="k"><div><small>Árvores</small><b>' + s.nArvores + '</b></div><div><small>Com conflito</small><b>' + s.arvoresComConflito + '</b></div><div><small>Edificações</small><b>' + s.nEdificacoes + '</b></div><div><small>Área construída (projeção)</small><b>' + fmtA(s.areaConstruida) + '</b></div><div><small>Área de piso (pavimentos)</small><b>' + fmtA(s.areaPiso) + '</b></div><div><small>Rede aérea</small><b>' + fmtM(L.rede_aerea) + '</b></div><div><small>Rede subterrânea</small><b>' + fmtM(L.rede_subterranea) + '</b></div><div><small>Drenagem</small><b>' + fmtM(L.drenagem) + '</b></div><div><small>Água</small><b>' + fmtM(L.agua) + '</b></div><div><small>Esgoto</small><b>' + fmtM(L.esgoto) + '</b></div></div>' +
      '<h2>Zoneamento</h2><table>' + th(['Cód.', 'Zona', 'Área', 'Árvores', 'Construído', 'Necessidade', 'Diretrizes']) + zonas + '</table>' +
      '<h2>Obras / intervenções</h2><table>' + th(['Cód.', 'Obra', 'Área', 'Prioridade', 'Conflitos', 'Providências']) + obras + '</table>' +
      '<h2>Edificações</h2><table>' + th(['Cód.', 'Nome', 'Área', 'Árvore mais próxima', 'Afastamentos insuficientes']) + edif + '</table>' +
      '<h2>Árvores de risco alto/crítico</h2><table>' + th(['Cód.', 'Espécie', 'Risco', 'Conflitos', 'Ação']) + crit + '</table>' +
      '<h2>Calendário preventivo' + (S.cal.length > 300 ? ' (300 primeiras ações)' : '') + '</h2><table>' + th(['Data', 'Árvore', 'Espécie', 'Ação', 'Prioridade', 'Motivo']) + cal + '</table>';
    download('relatorio_zoneamento_ufam_' + todayISO() + '.html', html, 'text/html'); toast('Relatório gerado', 'success');
  }

  /* ───── dados de demonstração (fictícios) ───── */
  function makeDemo() {
    const c = map.getCenter(), pr = C.mkProj(c.lat, c.lng), ll = (x, y) => pr.inv([x, y]);
    let seed = 20261213; const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const pick = (a) => a[Math.floor(rnd() * a.length)], r1 = (x) => Math.round(x * 10) / 10;
    const mk = (kind, geom, props) => { const p = Object.assign({ id: nextId(kind), demo: true }, props); const f = { type: 'Feature', properties: p, geometry: geom }; data[KINDS[kind].key].features.push(f); return f; };
    const line = (pts) => ({ type: 'LineString', coordinates: pts.map((p) => ll(...p)) });
    const poly = (pts) => ({ type: 'Polygon', coordinates: [pts.concat([pts[0]]).map((p) => ll(...p))] });
    mk('infra', line([[-130, 7], [130, 7]]), { tipo: 'rede_eletrica', subtipo: 'aerea', nome: 'Rede MT eixo principal' });
    mk('infra', line([[40, -12], [110, -12], [110, -45]]), { tipo: 'rede_eletrica', subtipo: 'subterranea', nome: 'Alimentador BT subterrâneo' });
    mk('infra', line([[-130, -4], [130, -4]]), { tipo: 'tubulacao', subtipo: 'drenagem', nome: 'Galeria pluvial D600', diametro_mm: 600 });
    mk('infra', line([[0, -4], [0, -50]]), { tipo: 'tubulacao', subtipo: 'drenagem', nome: 'Ramal pluvial sul', diametro_mm: 400 });
    mk('infra', line([[-110, -7], [70, -7]]), { tipo: 'tubulacao', subtipo: 'esgoto', nome: 'Coletor esgoto', diametro_mm: 200 });
    mk('infra', line([[-130, 9.5], [130, 9.5]]), { tipo: 'tubulacao', subtipo: 'agua', nome: 'Adutora água', diametro_mm: 150 });
    mk('infra', poly([[-130, 2.5], [130, 2.5], [130, 5], [-130, 5]]), { tipo: 'calcada', nome: 'Passeio eixo principal' });
    mk('edificacao', poly([[22, 22], [52, 22], [52, 40], [22, 40]]), { nome: 'Bloco A (demonstração)', tipo: 'Ensino / sala de aula', pavimentos: 2, altura_m: 8 });
    mk('edificacao', poly([[-70, 18], [-45, 18], [-45, 34], [-70, 34]]), { nome: 'Bloco B (demonstração)', tipo: 'Laboratório', pavimentos: 1, altura_m: 4.5 });
    mk('edificacao', poly([[70, -34], [86, -34], [86, -20], [70, -20]]), { nome: 'Almoxarifado (demonstração)', tipo: 'Serviço / infraestrutura', pavimentos: 1, altura_m: 4 });
    const heights = { 'Roystonea oleracea': [12, 20], 'Ceiba pentandra': [20, 35] };
    const treeAt = (x, y, nearBuilding) => {
      const sp = pick(SPECIES), rg = heights[sp[0]] || [5, 18], h = r1(rg[0] + rnd() * (rg[1] - rg[0])), r = rnd();
      const young = rnd() < 0.1, hh = young ? r1(1.5 + rnd() * 2) : h;
      mk('arvore', { type: 'Point', coordinates: ll(x, y) }, { especie: sp[0], nome_popular: sp[1], origem: young ? 'novo_plantio' : 'existente', altura_m: hh, dap_cm: young ? r1(3 + rnd() * 3) : r1(h * (1.6 + rnd() * 1.6)), copa_diam_m: r1(young ? 1 + rnd() : h * (0.4 + rnd() * 0.3)), copa_forma: sp[3] === 'densa/globosa' ? 'globosa' : sp[3], raiz_tipo: sp[2], raiz_aflorada: !young && ['superficial', 'agressiva', 'tabular'].includes(sp[2]) && rnd() < 0.35, saude: r < 0.58 ? 'boa' : r < 0.85 ? 'regular' : r < 0.96 ? 'ruim' : 'morta', inclinacao: rnd() < 0.06, oco_cupim: rnd() < 0.08, ultima_poda: rnd() < 0.6 ? new Date(Date.now() - rnd() * 3 * 365 * 864e5).toISOString().slice(0, 10) : '' });
    };
    for (let x = -108; x <= 108; x += 13) treeAt(x + (rnd() - 0.5) * 3, 12 + rnd() * 2);
    for (let x = -100; x <= 100; x += 15) treeAt(x + (rnd() - 0.5) * 3, -12 - rnd() * 3);
    [[20, 31], [54, 30], [37, 20], [37, 42.5], [-72, 26], [-43, 26], [-58, 36], [68, -27], [88, -27], [78, -36.5], [-58, 16]].forEach(([x, y]) => treeAt(x, y, true));
    for (let i = 0; i < 12; i++) treeAt(-120 + rnd() * 240, -55 + rnd() * 30);
    mk('obra', poly([[55, -16], [95, -16], [95, 12], [55, 12]]), { nome: 'Nova praça de convivência (demonstração)', tipo: 'Paisagismo / plantio', responsavel: 'Prefeitura do Campus', descricao: 'Exemplo de polígono de obra nova.' });
    mk('obra', poly([[-30, 24], [-10, 24], [-10, 38], [-30, 38]]), { nome: 'Anexo laboratório (demonstração)', tipo: 'Edificação nova' });
    mk('zona', poly([[-135, -16], [135, -16], [135, 16], [-135, 16]]), { nome: 'Eixo viário principal', uso: 'Viário / mobilidade' });
    mk('zona', poly([[-135, 17], [135, 17], [135, 60], [-135, 60]]), { nome: 'Setor edificado A', uso: 'Acadêmico' });
    mk('zona', poly([[-135, -70], [135, -70], [135, -17], [-135, -17]]), { nome: 'Bosque sul', uso: 'Preservação / bosque' });
    map.easeTo({ center: [c.lng, c.lat], zoom: 17.6, duration: 800 }); recompute(); save();
    toast('Dados fictícios de demonstração carregados', 'success');
  }
  function clearDemo(all) {
    Object.keys(KINDS).forEach((k) => { const key = KINDS[k].key; data[key].features = all ? [] : data[key].features.filter((f) => !f.properties.demo); });
    selected = null; recompute(); save(); toast(all ? 'Todos os cadastros removidos' : 'Dados de demonstração removidos');
  }

  /* ───── fundo do mapa: na aba ZONEAMENTO só os vetores (imagem de fundo desligada por padrão) ───── */
  let baseOn = false; const baseSaved = {}; let savedTerrain = null;
  function applyBase() {
    if (!map || !map.getStyle()) return;
    const hide = active && !baseOn;
    if (hide && !map.getLayer('aero-bgz')) { const first = map.getStyle().layers[0]; map.addLayer({ id: 'aero-bgz', type: 'background', paint: { 'background-color': '#f6f7f4' } }, first && first.id); }
    if (map.getLayer('aero-bgz')) map.setLayoutProperty('aero-bgz', 'visibility', hide ? 'visible' : 'none');
    map.getStyle().layers.forEach((l) => {
      if (l.id.startsWith('zon-') || l.id === 'aero-bgz') return;
      if (hide) { if (!(l.id in baseSaved)) { baseSaved[l.id] = (l.layout && l.layout.visibility) || 'visible'; } if ((l.layout && l.layout.visibility) !== 'none') map.setLayoutProperty(l.id, 'visibility', 'none'); }
    });
    if (!hide) { Object.keys(baseSaved).forEach((id) => { if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', baseSaved[id]); delete baseSaved[id]; }); }
    try { if (hide && map.getTerrain && map.getTerrain()) { savedTerrain = map.getTerrain(); map.setTerrain(null); } else if (!hide && savedTerrain) { map.setTerrain(savedTerrain); savedTerrain = null; } } catch (e) { /* ignorar */ }
  }
  /* ───── ativação da aba ───── */
  function activate(on) {
    active = on; const sb = $('sidebar'); applyBase();
    sb.classList.toggle('zon-wide', on);
    if (on) { window._aeroviewSetMode && window._aeroviewSetMode('zon'); }
    else { cancelDraw(true); if (formCtx) closeForm(); if (window._aeroviewGetMode && window._aeroviewGetMode() === 'zon') window._aeroviewSetMode('default'); selected = null; paintSelected(); }
    setTimeout(() => map && map.resize(), 260);
  }

  function suggestAreas() {
    if (!S.ctx || !S.ctx.arv.length) { toast('Cadastre árvores e infraestrutura primeiro.', 'error'); return; }
    const sug = C.suggestZones(S.ctx, S.an); const n0 = data.zonas.features.length;
    if (!sug.length) { toast('Nenhum agrupamento de conflitos encontrado (mín. 3 árvores a até 20 m).'); return; }
    // evita duplicar sugestões já aceitas (mesma lista de árvores)
    const have = new Set(data.zonas.features.filter((f) => f.properties.sugerida).map((f) => (f.properties.arvores_ids || []).slice().sort().join('|')));
    let added = 0;
    sug.forEach((z, i) => { const key = z.ids.slice().sort().join('|'); if (have.has(key)) return; added++;
      data.zonas.features.push({ type: 'Feature', geometry: z.geometry, properties: { id: nextId('zona'), nome: 'Área suscetível a conflito #' + (n0 + added) + ' (sugerida)', uso: 'Outro', sugerida: true, arvores_ids: z.ids, obs: 'Sugerida automaticamente: ' + z.ids.length + ' árvores em conflito/risco (' + z.resumo + '). Revisar e ajustar o contorno.' } }); });
    if (!added) { toast('As áreas sugeridas já foram criadas.'); return; }
    recompute(); save(); toast(added + ' área(s) suscetível(is) sugerida(s) — veja em Zonas', 'success');
  }

  /* ───── atualizar base (GPKG/DXF) ───── */
  const snap = (sm) => sm && { arv: sm.nArvores, conf: sm.arvoresComConflito, crit: sm.classesRisco.critico, alto: sm.classesRisco.alto, edif: sm.nEdificacoes, viol: sm.edifViolacoes, piso: sm.areaPiso, rede: sm.comprimentos.rede_aerea + sm.comprimentos.rede_subterranea, tubo: sm.comprimentos.drenagem + sm.comprimentos.agua + sm.comprimentos.esgoto + sm.comprimentos.outro };
  async function refreshUploads() {
    const el = $('zonUpdList'); if (!el) return;
    try { const r = await fetch('/api/vetores'); const j = await r.json(); el.innerHTML = j.arquivos.length ? j.arquivos.map((a) => '<div>' + esc(a.nome) + ' <small>' + (a.bytes / 1048576).toFixed(1) + ' MB · ' + esc(a.modificado) + '</small></div>').join('') : 'Nenhum arquivo enviado ainda.'; }
    catch (e) { el.textContent = 'Servidor indisponível.'; }
  }
  function renderUpdReport(rep, antes, depois) {
    const d = (a, b, f) => { const x = f ? f(a) : a, y = f ? f(b) : b; return x === y ? '<b>' + y + '</b>' : x + ' → <b>' + y + '</b>'; };
    const row = (l, a, b, f) => '<tr><td>' + l + '</td><td>' + d(a, b, f) + '</td></tr>';
    const A = rep.arvores || {}, E = rep.edificacoes || {}, I = rep.infra || {};
    let h = '<div class="zan"><div class="zan-title">Base atualizada — conflitos recalculados</div><table class="zon-tbl">' +
      row('Árvores', antes.arv, depois.arv) + row('Árvores com conflito', antes.conf, depois.conf) + row('Risco crítico + alto', antes.crit + antes.alto, depois.crit + depois.alto) +
      row('Edificações', antes.edif, depois.edif) + row('Edificações c/ afastamento insuficiente', antes.viol, depois.viol) + row('Área de piso', antes.piso, depois.piso, fmtA) +
      row('Rede elétrica', antes.rede, depois.rede, fmtM) + row('Tubulações', antes.tubo, depois.tubo, fmtM) + '</table>' +
      '<div class="zan-small" style="margin-top:6px">Árvores: <b>' + (A.novas || 0) + '</b> novas, <b>' + (A.atualizadas || 0) + '</b> com atributos atualizados, <b>' + (A.removidas || 0) + '</b> removidas (saíram do arquivo), ' + (A.cadastradas_na_interface || 0) + ' cadastradas aqui preservadas.' +
      (E.novas != null ? '<br>Edificações: ' + E.novas + ' novas, ' + E.mantidas + ' mantidas (nome/pavimentos preservados), ' + E.removidas + ' removidas.' : '') + (I.do_arquivo != null ? '<br>Infraestrutura dos arquivos: ' + I.do_arquivo + ' camada(s), ' + fmtM(I.comprimento_m || 0) + '.' : '') + '</div>';
    const pr = rep.preenchidos || {}, ks = Object.keys(pr);
    if (ks.length) h += '<div class="zan-title" style="margin-top:8px">Atributos lidos do GPKG</div><div class="zan-small">' + ks.map((k) => esc(k) + ': ' + pr[k]).join(' · ') + '</div>';
    const mp = rep.mapeadas || {}; if (Object.keys(mp).length) h += '<div class="zan-small" style="margin-top:4px">Colunas reconhecidas: ' + Object.keys(mp).map((c) => esc(c) + '→' + esc(mp[c])).join(', ') + '</div>';
    if ((rep.ignoradas || []).length) h += '<div class="zan-small" style="margin-top:4px;color:var(--warn)">Colunas NÃO reconhecidas (ignoradas): ' + rep.ignoradas.map(esc).join(', ') + '</div>';
    const iv = rep.invalidos || {}; if (Object.keys(iv).length) h += '<div class="zan-small" style="margin-top:4px;color:var(--warn)">Valores inválidos descartados: ' + Object.keys(iv).map((k) => esc(k) + ' ×' + iv[k]).join(', ') + '</div>';
    (rep.avisos || []).forEach((a) => { h += '<div class="zan-small" style="margin-top:4px;color:var(--warn)">⚠ ' + esc(a) + '</div>'; });
    const dx = rep.dxf || {}; const rows = []; Object.keys(dx).forEach((f) => Object.keys(dx[f]).forEach((l) => rows.push('<tr><td>' + esc(f.replace(/\.dxf$/i, '')) + ' / ' + esc(l) + '</td><td>' + dx[f][l].aceitas + ' ok' + (dx[f][l].descartadas ? ' · <span style="color:var(--warn)">' + dx[f][l].descartadas + ' fora</span>' : '') + '</td></tr>')));
    if (rows.length) h += '<div class="zan-title" style="margin-top:8px">DXF por camada</div><table class="zon-tbl">' + rows.join('') + '</table>';
    $('zonUpdReport').innerHTML = h + '</div>';
  }
  async function updateBase(files) {
    const btns = ['zonUpdSend', 'zonUpdLocal', 'zonReload'].map($); btns.forEach((b) => { b.disabled = true; }); const st = $('zonUpdStatus');
    try {
      const antes = snap(S.sum); st.textContent = 'Salvando alterações…'; await saveNow();
      for (let i = 0; i < files.length; i++) {
        st.textContent = 'Enviando ' + (i + 1) + '/' + files.length + ': ' + files[i].name + '…';
        const r = await fetch('/api/vetor?nome=' + encodeURIComponent(files[i].name), { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: files[i] });
        if (!r.ok) throw new Error('envio de ' + files[i].name + ' falhou: ' + ((await r.json().catch(() => ({}))).erro || 'HTTP ' + r.status));
      }
      st.textContent = 'Convertendo e mesclando (DXF grandes podem levar 1–2 min)…';
      const r = await fetch('/api/atualizar-base?preferir=' + $('zonUpdPrefer').value + ($('zonUpdReplace') && $('zonUpdReplace').checked ? '&substituir=1' : ''), { method: 'POST' }); const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.erro || 'HTTP ' + r.status);
      st.textContent = 'Recalculando conflitos…'; await reloadFromServer(true);
      renderUpdReport(j.relatorio || {}, antes, snap(S.sum)); refreshUploads(); st.textContent = ''; toast('Base atualizada e conflitos recalculados', 'success');
    } catch (e) { st.textContent = ''; $('zonUpdReport').innerHTML = '<div class="zan-small" style="color:var(--danger)">Falha: ' + esc(e.message) + '</div>'; toast('Atualização falhou: ' + e.message, 'error'); }
    finally { btns.forEach((b) => { b.disabled = false; }); }
  }
  function startTool(kind, btn) {
    const k = KINDS[kind]; document.querySelectorAll('#panel-zon .tool-card').forEach((b) => b.classList.remove('active-tool')); btn && btn.classList.add('active-tool');
    let gt = kind === 'arvore' ? 'point' : 'polygon';
    if (kind === 'infra') gt = $('zonInfraTipo').value === 'calcada' ? 'polygon' : 'line';
    startDraw(kind, gt, (geom) => {
      const p = { id: nextId(kind) };
      if (kind === 'arvore') Object.assign(p, { origem: 'existente', raiz_tipo: 'desconhecida', saude: 'boa' });
      if (kind === 'infra') Object.assign(p, { tipo: $('zonInfraTipo').value, subtipo: ($('zonInfraTipo').value === 'rede_eletrica' ? 'aerea' : $('zonInfraTipo').value === 'tubulacao' ? 'drenagem' : $('zonInfraTipo').value === 'estrutura' ? 'estrutura' : '') });
      openForm(kind, { type: 'Feature', properties: p, geometry: geom }, true);
    }, 'Cadastrar ' + k.label.toLowerCase());
    $('zonDrawCancel').onclick = () => cancelDraw();
  }

  function bindUI() {
    document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => activate(b.dataset.tab === 'zon')));
    document.querySelectorAll('.zon-sub').forEach((b) => b.addEventListener('click', () => {
      document.querySelectorAll('.zon-sub').forEach((x) => x.classList.toggle('active', x === b));
      document.querySelectorAll('.zon-subpanel').forEach((p) => p.classList.toggle('active', p.id === 'zsub-' + b.dataset.sub));
    }));
    $('zonToolTree').addEventListener('click', (e) => startTool('arvore', e.currentTarget));
    $('zonToolBuilding').addEventListener('click', (e) => startTool('edificacao', e.currentTarget));
    $('zonToolObra').addEventListener('click', (e) => startTool('obra', e.currentTarget));
    $('zonToolZona').addEventListener('click', (e) => startTool('zona', e.currentTarget));
    $('zonToolInfra').addEventListener('click', (e) => startTool('infra', e.currentTarget));
    $('zonSuggest').addEventListener('click', suggestAreas);
    $('zonBaseOn').addEventListener('change', (e) => { baseOn = e.target.checked; applyBase(); });
    $('zonUpdSend').addEventListener('click', () => $('zonUpdFiles').click());
    $('zonUpdFiles').addEventListener('change', (e) => { const f = Array.from(e.target.files); e.target.value = ''; if (f.length) updateBase(f); });
    $('zonUpdLocal').addEventListener('click', () => updateBase([]));
    $('zonReload').addEventListener('click', async () => { try { await saveNow(); await reloadFromServer(); } catch (e) { toast('Não foi possível recarregar: ' + e.message, 'error'); } });
    window.addEventListener('focus', checkDisk);
    $('zonInfraTipo').addEventListener('change', () => { const t = $('zonInfraTipo').value; $('zonToolInfraHint').textContent = t === 'calcada' ? 'Polígono da calçada/passeio' : 'Linha — duplo clique conclui'; });
    $('zonDrawFinish').addEventListener('click', () => drawing && drawing.h.finish()); $('zonDrawUndo').addEventListener('click', () => drawing && drawing.h.undo());
    $('zonModalClose').addEventListener('click', closeForm); $('zonCancel').addEventListener('click', closeForm); $('zonSave').addEventListener('click', saveForm);
    $('zonDelete').addEventListener('click', deleteForm); $('zonRedraw').addEventListener('click', redrawForm);
    $('zonListKind').addEventListener('change', renderLists); $('zonListSearch').addEventListener('input', renderLists);
    $('zonCalHorizon').addEventListener('change', renderCalendar); $('zonCalFilter').addEventListener('change', renderCalendar);
    $('zonCalCSV').addEventListener('click', () => { const lim = new Date(); lim.setUTCMonth(lim.getUTCMonth() + parseInt($('zonCalHorizon').value, 10)); const l = lim.toISOString().slice(0, 10); download('calendario_poda_ufam.csv', C.calendarCSV(S.cal.filter((i) => i.data <= l)), 'text/csv'); });
    $('zonCalICS').addEventListener('click', () => { const lim = new Date(); lim.setUTCMonth(lim.getUTCMonth() + parseInt($('zonCalHorizon').value, 10)); const l = lim.toISOString().slice(0, 10); download('calendario_poda_ufam.ics', C.calendarICS(S.cal.filter((i) => i.data <= l)), 'text/calendar'); });
    $('zonExportGeo').addEventListener('click', exportGeoJSON); $('zonExportCsv').addEventListener('click', exportTreesCSV); $('zonReport').addEventListener('click', exportReport);
    $('zonImportBtn').addEventListener('click', () => $('zonImportFile').click()); $('zonImportFile').addEventListener('change', (e) => { if (e.target.files[0]) importGeoJSON(e.target.files[0]); e.target.value = ''; });
    $('zonImportKind').addEventListener('change', () => { $('zonImportInfraRow').style.display = $('zonImportKind').value === 'infra' ? '' : 'none'; });
    $('zonImportInfraTipo').addEventListener('change', () => { const t = $('zonImportInfraTipo').value; $('zonImportInfraSub').innerHTML = SUBTIPOS[t].map((o) => '<option value="' + o[0] + '">' + o[1] + '</option>').join(''); $('zonImportInfraSub').disabled = t === 'calcada'; });
    $('zonDemo').addEventListener('click', () => { if (data.arvores.features.some((f) => f.properties.demo)) { toast('Dados de demonstração já carregados', 'error'); return; } makeDemo(); });
    $('zonClearDemo').addEventListener('click', () => clearDemo(false));
    let armed = false; $('zonClearAll').addEventListener('click', (e) => { if (!armed) { armed = true; e.target.textContent = 'Clique de novo para apagar TUDO'; setTimeout(() => { armed = false; e.target.textContent = '🗑 Apagar todos os cadastros'; }, 3500); return; } armed = false; e.target.textContent = '🗑 Apagar todos os cadastros'; clearDemo(true); });
    buildToggles(); buildParams(); $('zonImportInfraTipo').dispatchEvent(new Event('change'));
  }

  async function init(m) {
    map = m; bindUI(); await load(); buildParams(); refreshUploads();
    const ready = () => {
      addMapLayers(); recompute(); if (needSync) { needSync = false; save(); }
      map.on('click', onMapClick); map.on('mousemove', 'zon-arv', onHover); map.on('mouseleave', 'zon-arv', onLeave);
      map.on('styledata', debounce(() => { keepOnTop(); if (active && !baseOn) applyBase(); }, 50)); keepOnTop();
      window.ZonUI.map = map;
    };
    // Não usar 'load' nem isStyleLoaded(): ambos dependem de todos os tiles terminarem, o que pode nunca ocorrer com rede instável.
    // getStyle() só devolve algo quando o estilo já foi carregado.
    if (map.getStyle()) ready(); else map.once('style.load', ready);
    setSaveBadge('', 'pronto');
  }
  /* ───── API para outras abas (PEDIDOS_PODA_CORTE): medições e vínculo com o cadastro ───── */
  function measure(lon, lat, snapM) {
    const ctx = S.ctx; if (!ctx) return null;
    const g = C.parts({ type: 'Point', coordinates: [lon, lat] }, ctx.proj), cut = ctx.P.buscaMax;
    const best = (arr, ok) => { let b = null; for (const it of arr) { if (ok && !ok(it)) continue; const d = C.distGeom(g, it.g, cut); if (isFinite(d) && (!b || d < b.dist)) b = { id: it.id, nome: it.p.nome || it.id, dist: d, it }; } return b; };
    const ed = best(ctx.edif), rede = best(ctx.infra, (i) => i.p.tipo === 'rede_eletrica' && i.p.subtipo !== 'subterranea'), tub = best(ctx.infra, (i) => i.p.tipo === 'tubulacao'), tr = best(ctx.arv);
    const out = { edDist: ed ? ed.dist : null, edNome: ed ? ed.nome : '', edId: ed ? ed.id : '', redeDist: rede ? rede.dist : null, redeNome: rede ? rede.nome : '', redeTipo: rede ? (/alta|linh/i.test(rede.nome) ? 'Alta tensão' : 'Média tensão') : '', tubDist: tub ? tub.dist : null, tubNome: tub ? tub.nome : '' };
    if (tr && tr.dist <= (snapM == null ? 6 : snapM)) {
      const p = tr.it.p; out.arvoreId = tr.id; out.arvoreDist = tr.dist;
      out.arvoreCoord = tr.it.f.geometry.coordinates;
      out.cadastro = { popular: p.nome_popular || '', especie: p.especie || '', dap_cm: parseFloat(p.dap_cm) || 0, altura_m: parseFloat(p.altura_m) || 0, saude: p.saude || '', raiz_tipo: p.raiz_tipo || '' };
    }
    return out;
  }
  function updateTree(id, patch) {
    const f = getF('arvore', id); if (!f) return false;
    Object.keys(patch).forEach((k) => { if (patch[k] !== '' && patch[k] != null) f.properties[k] = patch[k]; });
    recompute(); save(); return true;
  }
  return { init, measure, updateTree, _state: () => ({ data, params, S, selected }), _flyTo: flyTo, _recompute: recompute };
})();
window.ZonUI = ZonUI;
