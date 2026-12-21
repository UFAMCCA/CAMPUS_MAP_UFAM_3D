/* ZonCore — núcleo de análise espacial do ZONEAMENTO_UFAM.
 * Funções puras (sem DOM/mapa). Entrada: GeoJSON em lon/lat (WGS84).
 * Internamente tudo é projetado para metros locais (equirretangular) — adequado para escala de campus.
 * Funciona no navegador (window.ZonCore) e em Node (module.exports) para testes. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ZonCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const R = 6371008.8, D2R = Math.PI / 180;

  /* ───────── Parâmetros (todos editáveis na interface) ───────── */
  const DEFAULTS = {
    clearanceBase: 3,        // m  afastamento mínimo fuste–edificação (piso)
    copaMargem: 1,           // m  folga somada ao raio da copa p/ afastamento de edificação
    redeAereaMargem: 1.5,    // m  folga entre copa e fio
    redeAlturaMin: 6,        // m  árvores abaixo disso não alcançam rede aérea
    obraBufferRede: 3,       // m  faixa de segurança da obra até rede aérea
    obraBufferTubo: 1,       // m  faixa de segurança da obra até tubulação/rede subterrânea
    obraBufferEdif: 2,       // m  faixa da obra até edificação
    rootZoneFactor: 0.12,    // m de raio de raízes por cm de DAP (zona crítica de raízes)
    compensacao: 2,          // mudas plantadas por árvore suprimida
    intervaloPodaConflito: 12, // meses
    intervaloPodaPadrao: 36,   // meses
    janelaPodaIni: 7, janelaPodaFim: 10, // meses (jul–out: período menos chuvoso em Manaus)
    riscoRemocao: 70,
    buscaMax: 60             // m  raio máximo de busca (otimização)
  };
  const ROOT_MULT = { pivotante: 0.8, fasciculada: 1.0, tabular: 1.3, superficial: 1.4, agressiva: 1.5, desconhecida: 1.0 };
  const ROOT_SENSITIVE_PAVING = ['superficial', 'tabular', 'agressiva'];

  /* ───────── Projeção local ───────── */
  function mkProj(lat0, lon0) {
    const k = Math.cos(lat0 * D2R);
    return {
      lat0, lon0,
      fwd: (c) => [(c[0] - lon0) * D2R * R * k, (c[1] - lat0) * D2R * R],
      inv: (p) => [lon0 + p[0] / (D2R * R * k), lat0 + p[1] / (D2R * R)]
    };
  }

  /* ───────── Geometria básica (metros) ───────── */
  const dist2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  function distPtSeg(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
    if (L2 === 0) return dist2(p, a);
    let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
  }
  function ccw(a, b, c) { return (c[1] - a[1]) * (b[0] - a[0]) - (b[1] - a[1]) * (c[0] - a[0]); }
  function segInter(a, b, c, d) {
    const d1 = ccw(a, b, c), d2 = ccw(a, b, d), d3 = ccw(c, d, a), d4 = ccw(c, d, b);
    if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
    const on = (p, q, r) => Math.min(p[0], q[0]) <= r[0] && r[0] <= Math.max(p[0], q[0]) && Math.min(p[1], q[1]) <= r[1] && r[1] <= Math.max(p[1], q[1]);
    if (d1 === 0 && on(a, b, c)) return true; if (d2 === 0 && on(a, b, d)) return true;
    if (d3 === 0 && on(c, d, a)) return true; if (d4 === 0 && on(c, d, b)) return true;
    return false;
  }
  function segSegDist(a, b, c, d) {
    if (segInter(a, b, c, d)) return 0;
    return Math.min(distPtSeg(a, c, d), distPtSeg(b, c, d), distPtSeg(c, a, b), distPtSeg(d, a, b));
  }
  function inRing(p, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
      if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  const inPoly = (p, poly) => inRing(p, poly[0]) && !poly.slice(1).some((h) => inRing(p, h));
  const inPolys = (p, polys) => polys.some((pl) => inPoly(p, pl));
  function ringArea(r) { let s = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] * r[i][1] - r[i][0] * r[j][1]); return Math.abs(s) / 2; }
  const polyArea = (poly) => ringArea(poly[0]) - poly.slice(1).reduce((s, h) => s + ringArea(h), 0);
  function ringLen(r) { let s = 0; for (let i = 1; i < r.length; i++) s += dist2(r[i - 1], r[i]); return s; }
  const lineLen = (l) => ringLen(l);
  function ringCentroid(r) {
    let a = 0, cx = 0, cy = 0;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const f = r[j][0] * r[i][1] - r[i][0] * r[j][1]; a += f; cx += (r[j][0] + r[i][0]) * f; cy += (r[j][1] + r[i][1]) * f;
    }
    if (Math.abs(a) < 1e-9) return r[0];
    return [cx / (3 * a), cy / (3 * a)];
  }

  /* ───────── Partes de geometria ───────── */
  const closeRing = (r) => { const a = r[0], b = r[r.length - 1]; return (a[0] === b[0] && a[1] === b[1]) ? r : r.concat([a]); };
  function parts(geom, proj) {
    const P = { pts: [], lines: [], polys: [] };
    if (!geom) return P;
    const f = (c) => proj.fwd(c);
    const add = (g) => {
      switch (g.type) {
        case 'Point': P.pts.push(f(g.coordinates)); break;
        case 'MultiPoint': g.coordinates.forEach((c) => P.pts.push(f(c))); break;
        case 'LineString': P.lines.push(g.coordinates.map(f)); break;
        case 'MultiLineString': g.coordinates.forEach((l) => P.lines.push(l.map(f))); break;
        case 'Polygon': P.polys.push(g.coordinates.map((r) => closeRing(r.map(f)))); break;
        case 'MultiPolygon': g.coordinates.forEach((pl) => P.polys.push(pl.map((r) => closeRing(r.map(f))))); break;
        case 'GeometryCollection': (g.geometries || []).forEach(add); break;
      }
    };
    add(geom);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const grow = (p) => { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; };
    P.pts.forEach(grow); P.lines.forEach((l) => l.forEach(grow)); P.polys.forEach((pl) => pl[0].forEach(grow));
    P.bbox = [x0, y0, x1, y1];
    return P;
  }
  function bboxGap(a, b) {
    const dx = Math.max(a[0] - b[2], b[0] - a[2], 0), dy = Math.max(a[1] - b[3], b[1] - a[3], 0);
    return Math.hypot(dx, dy);
  }
  function segsOf(P) {
    const s = [];
    P.lines.forEach((l) => { for (let i = 1; i < l.length; i++) s.push([l[i - 1], l[i]]); });
    P.polys.forEach((pl) => pl.forEach((r) => { for (let i = 1; i < r.length; i++) s.push([r[i - 1], r[i]]); }));
    return s;
  }
  function verts(P) {
    const v = P.pts.slice();
    P.lines.forEach((l) => v.push(l[0]));
    P.polys.forEach((pl) => v.push(pl[0][0]));
    return v;
  }
  /** menor distância (m) entre duas geometrias projetadas; 0 se tocam/contêm; Infinity se bbox além de cutoff */
  function distGeom(A, B, cutoff) {
    if (!A.bbox || !B.bbox || !isFinite(A.bbox[0]) || !isFinite(B.bbox[0])) return Infinity;
    if (cutoff != null && bboxGap(A.bbox, B.bbox) > cutoff) return Infinity;
    let m = Infinity;
    const SA = segsOf(A), SB = segsOf(B);
    // contenção
    if (B.polys.length && verts(A).some((p) => inPolys(p, B.polys))) return 0;
    if (A.polys.length && verts(B).some((p) => inPolys(p, A.polys))) return 0;
    // pontos vs segmentos/pontos
    for (const p of A.pts) {
      for (const q of B.pts) m = Math.min(m, dist2(p, q));
      for (const s of SB) m = Math.min(m, distPtSeg(p, s[0], s[1]));
    }
    for (const p of B.pts) for (const s of SA) m = Math.min(m, distPtSeg(p, s[0], s[1]));
    // segmentos vs segmentos
    if (m > 0) for (const a of SA) for (const b of SB) { const d = segSegDist(a[0], a[1], b[0], b[1]); if (d < m) { m = d; if (m === 0) return 0; } }
    return m;
  }
  /** comprimento (m) de linhas dentro de polígonos */
  function lineLenInPolys(lines, polys) {
    let tot = 0;
    for (const l of lines) for (let i = 1; i < l.length; i++) {
      const a = l[i - 1], b = l[i], L = dist2(a, b); if (L === 0) continue;
      const ts = [0, 1];
      for (const pl of polys) for (const r of pl) for (let k = 1; k < r.length; k++) {
        const c = r[k - 1], d = r[k];
        const den = (b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0]);
        if (den === 0) continue;
        const t = ((c[0] - a[0]) * (d[1] - c[1]) - (c[1] - a[1]) * (d[0] - c[0])) / den;
        const u = ((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / den;
        if (t > 0 && t < 1 && u >= 0 && u <= 1) ts.push(t);
      }
      ts.sort((x, y) => x - y);
      for (let k = 1; k < ts.length; k++) {
        const t = (ts[k - 1] + ts[k]) / 2, mid = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
        if (inPolys(mid, polys)) tot += (ts[k] - ts[k - 1]) * L;
      }
    }
    return tot;
  }
  function circlePoly(lon, lat, r, n) {
    n = n || 48; const pr = mkProj(lat, lon), ring = [];
    for (let i = 0; i <= n; i++) { const a = (i / n) * 2 * Math.PI; ring.push(pr.inv([r * Math.cos(a), r * Math.sin(a)])); }
    return ring;
  }

  /* ───────── Datas ───────── */
  const iso = (d) => d.toISOString().slice(0, 10);
  const parseD = (s) => { const d = new Date((s || '') + 'T00:00:00Z'); return isNaN(d) ? null : d; };
  const addDays = (d, n) => { const x = new Date(d.getTime()); x.setUTCDate(x.getUTCDate() + n); return x; };
  const addMonths = (d, n) => { const x = new Date(d.getTime()); x.setUTCMonth(x.getUTCMonth() + n); return x; };
  function snapToWindow(d, P) {
    const m = d.getUTCMonth() + 1;
    if (m >= P.janelaPodaIni && m <= P.janelaPodaFim) return d;
    const y = m < P.janelaPodaIni ? d.getUTCFullYear() : d.getUTCFullYear() + 1;
    return new Date(Date.UTC(y, P.janelaPodaIni - 1, 1));
  }

  /* ───────── Preparação do contexto ───────── */
  const feats = (fc) => (fc && fc.features) || [];
  function prepare(data, params) {
    const P = Object.assign({}, DEFAULTS, params || {});
    // referência: média de todas as coordenadas encontradas (ou centro UFAM)
    let sx = 0, sy = 0, n = 0;
    const scan = (c) => { if (typeof c[0] === 'number') { sx += c[0]; sy += c[1]; n++; } else c.forEach(scan); };
    ['arvores', 'infra', 'edificacoes', 'obras', 'zonas'].forEach((k) => feats(data[k]).forEach((f) => f.geometry && scan(f.geometry.coordinates || [])));
    const proj = n ? mkProj(sy / n, sx / n) : mkProj(-3.0969, -59.9731);
    const wrap = (f) => ({ f, id: f.properties.id, p: f.properties, g: parts(f.geometry, proj) });
    const ctx = {
      P, proj,
      arv: feats(data.arvores).map(wrap), infra: feats(data.infra).map(wrap),
      edif: feats(data.edificacoes).map(wrap), obras: feats(data.obras).map(wrap), zonas: feats(data.zonas).map(wrap)
    };
    ctx.arv.forEach((t) => { t.xy = t.g.pts[0]; });
    return ctx;
  }

  /* ───────── Árvores ───────── */
  const num = (v, d) => { const x = parseFloat(v); return isFinite(x) && x > 0 ? x : d; };
  function copaRaio(p) { const c = num(p.copa_diam_m, 0); if (c) return c / 2; const h = num(p.altura_m, 0); return h ? Math.max(1, h * 0.15) : 1.5; }
  function estimateRootRadius(p, P) {
    P = P || DEFAULTS;
    const dap = num(p.dap_cm, 0), mult = ROOT_MULT[p.raiz_tipo] || 1;
    if (!dap) return Math.max(1, copaRaio(p) * 0.8 * mult);
    return Math.max(1, dap * P.rootZoneFactor * mult);
  }
  function raizRaio(p, P) { const r = num(p.raiz_raio_m, 0); return r || estimateRootRadius(p, P); }
  function requiredClearance(p, P) { return Math.max(P.clearanceBase, copaRaio(p) + P.copaMargem); }
  const riskClass = (s) => (s >= 70 ? 'critico' : s >= 45 ? 'alto' : s >= 25 ? 'medio' : 'baixo');

  function analyzeTree(ctx, t) {
    const P = ctx.P, p = t.p, copaR = copaRaio(p), raizR = raizRaio(p, P), alt = num(p.altura_m, 0);
    const conf = [];
    const near = {};
    for (const it of ctx.infra) {
      const d = distGeom(t.g, it.g, P.buscaMax); if (!isFinite(d)) continue;
      const tipo = it.p.tipo, sub = it.p.subtipo;
      const nome = it.p.nome || it.id;
      if (!near[tipo] || d < near[tipo].dist) near[tipo] = { id: it.id, nome, dist: d };
      if (tipo === 'rede_eletrica' && sub !== 'subterranea') {
        if (alt >= P.redeAlturaMin || !alt) { const lim = copaR + P.redeAereaMargem; if (d < lim) conf.push({ tipo: 'rede_aerea', alvo: it.id, nome, dist: d, limite: lim, sev: d <= copaR ? 'alta' : 'media' }); }
      } else if (tipo === 'rede_eletrica' || tipo === 'tubulacao') {
        if (d < raizR) conf.push({ tipo: tipo === 'tubulacao' ? 'tubulacao' : 'rede_subterranea', alvo: it.id, nome: nome + (sub ? ' (' + sub + ')' : ''), dist: d, limite: raizR, sev: d < raizR * 0.5 ? 'alta' : 'media' });
      } else if (tipo === 'calcada') {
        const lim = raizR * (ROOT_SENSITIVE_PAVING.includes(p.raiz_tipo) ? 1 : 0.5);
        if (d < lim) conf.push({ tipo: 'calcada', alvo: it.id, nome, dist: d, limite: lim, sev: (p.raiz_aflorada || d === 0) ? 'alta' : d < lim * 0.5 ? 'media' : 'baixa' });
      }
    }
    let minEdif = null;
    for (const b of ctx.edif) {
      const d = distGeom(t.g, b.g, P.buscaMax); if (!isFinite(d)) continue;
      if (!minEdif || d < minEdif.dist) minEdif = { id: b.id, nome: b.p.nome || b.id, dist: d };
      const lim = requiredClearance(p, P);
      if (d < lim) conf.push({ tipo: 'edificacao', alvo: b.id, nome: b.p.nome || b.id, dist: d, limite: lim, sev: d < lim * 0.5 ? 'alta' : 'media' });
    }
    // risco
    const comp = {};
    comp.saude = { morta: 45, ruim: 28, regular: 10 }[p.saude] || 0;
    comp.defeitos = (p.inclinacao ? 10 : 0) + (p.oco_cupim ? 15 : 0) + (p.raiz_aflorada ? 4 : 0);
    const dap = num(p.dap_cm, 0);
    if (alt && dap) { const esb = (alt * 100) / dap; comp.esbeltez = esb > 100 ? 10 : esb > 80 ? 5 : 0; } else comp.esbeltez = 0;
    comp.conflitos = Math.min(40, conf.reduce((s, c) => s + ({ alta: 14, media: 8, baixa: 3 }[c.sev]), 0));
    comp.alvo = 0;
    if (alt >= 8 && minEdif && minEdif.dist < alt) comp.alvo += 8;
    if (alt >= 8 && near.calcada && near.calcada.dist < alt) comp.alvo += 4;
    const risco = Math.min(100, Object.values(comp).reduce((a, b) => a + b, 0));
    const res = { id: t.id, copaR, raizR, raizEstimada: !num(p.raiz_raio_m, 0), conflitos: conf, proxima: near, edifMaisProxima: minEdif, componentes: comp, risco, classe: riskClass(risco), exigido: requiredClearance(p, P) };
    res.recomendacao = recommend(res, p, P);
    return res;
  }
  function recommend(a, p, P) {
    const has = (tp, sev) => a.conflitos.some((c) => c.tipo === tp && (!sev || c.sev === sev));
    if (p.saude === 'morta') return { acao: 'remocao', prioridade: 'urgente', prazoDias: 30, motivo: 'Indivíduo morto — risco de queda de galhos/tronco.' };
    if (a.risco >= P.riscoRemocao) return { acao: 'remocao', prioridade: 'urgente', prazoDias: 60, motivo: 'Risco calculado ' + a.risco + '/100 — confirmar em laudo técnico e avaliar remoção.' };
    if (has('rede_aerea', 'alta')) return { acao: 'poda_seguranca', prioridade: 'alta', prazoDias: 45, motivo: 'Copa em contato/sobre a rede elétrica aérea.', intervaloMeses: P.intervaloPodaConflito };
    if (p.saude === 'ruim') return { acao: 'poda_sanitaria', prioridade: 'alta', prazoDias: 60, motivo: 'Condição fitossanitária ruim — poda sanitária e avaliação.', intervaloMeses: P.intervaloPodaConflito };
    if (has('rede_aerea')) return { acao: 'poda_seguranca', prioridade: 'media', prazoDias: 120, motivo: 'Copa próxima à rede aérea (folga < ' + P.redeAereaMargem + ' m).', intervaloMeses: P.intervaloPodaConflito, sazonal: true };
    if (a.conflitos.some((c) => c.sev === 'alta')) return { acao: 'manejo_raizes', prioridade: 'alta', prazoDias: 90, motivo: 'Conflito severo (' + a.conflitos.filter((c) => c.sev === 'alta').map((c) => c.tipo.replace('_', ' ')).join(', ') + ') — avaliar barreira/poda de raízes ou realocação.' };
    if (a.conflitos.length) return { acao: 'poda_manutencao', prioridade: 'media', prazoDias: 180, motivo: 'Conflitos moderados — poda de condução/manutenção.', intervaloMeses: P.intervaloPodaConflito, sazonal: true };
    return { acao: 'poda_manutencao', prioridade: 'baixa', prazoDias: 270, motivo: 'Manutenção preventiva de rotina.', intervaloMeses: P.intervaloPodaPadrao, sazonal: true };
  }
  function analyzeAllTrees(ctx) { const o = {}; ctx.arv.forEach((t) => { o[t.id] = analyzeTree(ctx, t); }); return o; }

  /* ───────── Calendário preventivo ───────── */
  const ACAO_LABEL = { remocao: 'Remoção', poda_seguranca: 'Poda de segurança (rede elétrica)', poda_sanitaria: 'Poda sanitária', manejo_raizes: 'Manejo de raízes / realocação', poda_manutencao: 'Poda de manutenção', inspecao: 'Inspeção técnica' };
  function buildCalendar(ctx, an, refDate, horizonMonths) {
    const ref = typeof refDate === 'string' ? parseD(refDate) : (refDate || new Date());
    const R0 = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), ref.getUTCDate()));
    const items = [];
    ctx.arv.forEach((t) => {
      const a = an[t.id]; if (!a) return; const r = a.recomendacao, p = t.p;
      let due, atrasada = false;
      const last = parseD(p.ultima_poda);
      if (r.acao === 'poda_manutencao' || r.acao === 'poda_seguranca' || r.acao === 'poda_sanitaria') {
        const byInterval = last ? addMonths(last, r.intervaloMeses) : null;
        const byPrazo = addDays(R0, r.prazoDias);
        if (byInterval && byInterval > R0) due = (r.prioridade === 'alta' && byInterval > byPrazo) ? byPrazo : byInterval; else { due = byPrazo; if (byInterval && byInterval <= R0) atrasada = true; }
      } else due = addDays(R0, r.prazoDias);
      if (r.sazonal) due = snapToWindow(due, ctx.P);
      items.push({ arvore: t.id, especie: p.especie || p.nome_popular || 'não identificada', acao: r.acao, acaoLabel: ACAO_LABEL[r.acao], prioridade: r.prioridade, data: iso(due), motivo: r.motivo + (atrasada ? ' (poda vencida)' : ''), risco: a.risco, classe: a.classe, lonlat: t.f.geometry.coordinates });
      // inspeção anual para árvores de risco alto/crítico que não estão em remoção
      if (r.acao !== 'remocao' && (a.classe === 'alto' || a.classe === 'critico')) items.push({ arvore: t.id, especie: p.especie || p.nome_popular || 'não identificada', acao: 'inspecao', acaoLabel: ACAO_LABEL.inspecao, prioridade: 'alta', data: iso(addDays(R0, 90)), motivo: 'Inspeção de risco (classe ' + a.classe + ').', risco: a.risco, classe: a.classe, lonlat: t.f.geometry.coordinates });
    });
    const lim = horizonMonths ? iso(addMonths(R0, horizonMonths)) : null;
    return items.filter((i) => !lim || i.data <= lim).sort((x, y) => x.data.localeCompare(y.data) || x.arvore.localeCompare(y.arvore));
  }
  const csvq = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  function calendarCSV(items) {
    const h = ['data', 'arvore', 'especie', 'acao', 'prioridade', 'risco', 'classe', 'motivo'];
    return '﻿' + [h.join(';')].concat(items.map((i) => h.map((k) => csvq(i[k === 'acao' ? 'acaoLabel' : k])).join(';'))).join('\r\n');
  }
  function calendarICS(items) {
    const esc = (s) => String(s).replace(/([,;\\])/g, '\\$1').replace(/\n/g, '\\n');
    const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//AeroView//ZONEAMENTO_UFAM//PT', 'CALSCALE:GREGORIAN'];
    items.forEach((i, k) => {
      const d = i.data.replace(/-/g, ''), d2 = iso(addDays(parseD(i.data), 1)).replace(/-/g, '');
      L.push('BEGIN:VEVENT', 'UID:zon-' + i.arvore + '-' + i.acao + '-' + k + '@aeroview', 'DTSTAMP:' + d + 'T000000Z', 'DTSTART;VALUE=DATE:' + d, 'DTEND;VALUE=DATE:' + d2,
        'SUMMARY:' + esc(i.acaoLabel + ' — ' + i.arvore + ' (' + i.especie + ')'), 'DESCRIPTION:' + esc(i.motivo + ' Prioridade: ' + i.prioridade), 'END:VEVENT');
    });
    L.push('END:VCALENDAR'); return L.join('\r\n');
  }

  /* ───────── Edificações ───────── */
  function analyzeBuilding(ctx, b) {
    const P = ctx.P, area = b.g.polys.reduce((s, pl) => s + polyArea(pl), 0), per = b.g.polys.reduce((s, pl) => s + ringLen(pl[0]), 0);
    const list = []; let min = null;
    for (const t of ctx.arv) {
      const d = distGeom(t.g, b.g, P.buscaMax); if (!isFinite(d)) continue;
      const need = requiredClearance(t.p, P), cr = copaRaio(t.p);
      const e = { arvore: t.id, especie: t.p.especie || t.p.nome_popular || '—', dist: d, distCopa: Math.max(0, d - cr), exigido: need, ok: d >= need };
      list.push(e); if (!min || d < min.dist) min = e;
    }
    list.sort((x, y) => x.dist - y.dist);
    const viol = list.filter((e) => !e.ok);
    const pav = num(b.p.pavimentos, 1);
    return { id: b.id, area, perimetro: per, pavimentos: pav, pavInformado: !!num(b.p.pavimentos, 0), areaPiso: area * pav, altura: num(b.p.altura_m, 0), minima: min, violacoes: viol, proximas: list.slice(0, 5), status: !min ? 'sem_arvores' : viol.length ? 'violacao' : 'ok' };
  }

  /* ───────── Obras (polígono de intervenção) ───────── */
  const PRIOR_LABEL = { critica: 'Crítica', alta: 'Alta', media: 'Média', baixa: 'Baixa' };
  const prioClass = (s) => (s >= 70 ? 'critica' : s >= 45 ? 'alta' : s >= 20 ? 'media' : 'baixa');
  function analyzeObra(ctx, o) {
    const P = ctx.P, area = o.g.polys.reduce((s, pl) => s + polyArea(pl), 0), per = o.g.polys.reduce((s, pl) => s + ringLen(pl[0]), 0);
    const conf = [], cat = { rede: 0, tubo: 0, calcada: 0, arv_dentro: 0, arv_raiz: 0, arv_copa: 0, edif: 0 };
    const cap = { rede: 50, tubo: 40, calcada: 15, arv_dentro: 36, arv_raiz: 18, arv_copa: 9, edif: 10 };
    const add = (c, k, w) => { conf.push(c); cat[k] = Math.min(cap[k], cat[k] + w); };
    for (const it of ctx.infra) {
      const d = distGeom(o.g, it.g, P.buscaMax); if (!isFinite(d)) continue;
      const nome = it.p.nome || it.id, tp = it.p.tipo, sub = it.p.subtipo;
      if (tp === 'rede_eletrica' && sub !== 'subterranea') { if (d <= P.obraBufferRede) add({ tipo: 'rede_aerea', alvo: it.id, nome, dist: d, sev: d === 0 ? 'alta' : 'media', texto: d === 0 ? 'Rede aérea sobre a área da obra' : 'Rede aérea a ' + d.toFixed(1) + ' m (faixa de segurança ' + P.obraBufferRede + ' m)' }, 'rede', d === 0 ? 30 : 18); }
      else if (tp === 'rede_eletrica') { if (d <= P.obraBufferTubo) add({ tipo: 'rede_subterranea', alvo: it.id, nome, dist: d, sev: d === 0 ? 'alta' : 'media', texto: d === 0 ? 'Rede elétrica subterrânea cruza a obra' : 'Rede subterrânea a ' + d.toFixed(1) + ' m' }, 'rede', d === 0 ? 40 : 20); }
      else if (tp === 'tubulacao') { if (d <= P.obraBufferTubo) add({ tipo: 'tubulacao', alvo: it.id, nome, dist: d, sev: d === 0 ? 'alta' : 'media', texto: (d === 0 ? 'Tubulação de ' : 'Tubulação a ' + d.toFixed(1) + ' m — ') + (sub || 'rede') }, 'tubo', d === 0 ? 30 : 15); }
      else if (tp === 'calcada') { if (d === 0) add({ tipo: 'calcada', alvo: it.id, nome, dist: 0, sev: 'media', texto: 'Intervém em calçada/passeio' }, 'calcada', 15); }
    }
    const arv = { dentro: [], raiz: [], copa: [] };
    for (const t of ctx.arv) {
      const d = distGeom(t.g, o.g, P.buscaMax); if (!isFinite(d)) continue;
      const cr = copaRaio(t.p), rr = raizRaio(t.p, P), nm = (t.p.especie || t.p.nome_popular || 'árvore') + ' ' + t.id;
      if (d === 0) { arv.dentro.push(t.id); add({ tipo: 'arvore_dentro', alvo: t.id, nome: nm, dist: 0, sev: 'alta', texto: 'Árvore dentro da obra — supressão provável' }, 'arv_dentro', 12); }
      else if (d < rr) { arv.raiz.push(t.id); add({ tipo: 'arvore_raiz', alvo: t.id, nome: nm, dist: d, sev: 'media', texto: 'Zona de raízes (' + rr.toFixed(1) + ' m) atingida a ' + d.toFixed(1) + ' m' }, 'arv_raiz', 6); }
      else if (d < cr) { arv.copa.push(t.id); add({ tipo: 'arvore_copa', alvo: t.id, nome: nm, dist: d, sev: 'baixa', texto: 'Copa invade a obra (poda de acomodação)' }, 'arv_copa', 3); }
    }
    for (const b of ctx.edif) {
      const d = distGeom(o.g, b.g, P.buscaMax); if (!isFinite(d)) continue;
      if (d === 0) add({ tipo: 'edificacao', alvo: b.id, nome: b.p.nome || b.id, dist: 0, sev: 'alta', texto: 'Sobrepõe edificação existente' }, 'edif', 10);
      else if (d <= P.obraBufferEdif) add({ tipo: 'edificacao', alvo: b.id, nome: b.p.nome || b.id, dist: d, sev: 'media', texto: 'Edificação a ' + d.toFixed(1) + ' m' }, 'edif', 5);
    }
    const score = Math.min(100, Object.values(cat).reduce((a, b) => a + b, 0));
    const rec = [], has = (t) => conf.some((c) => c.tipo === t);
    if (has('rede_aerea') || has('rede_subterranea')) rec.push('Solicitar parecer/desligamento à concessionária e prever isolamento e sinalização (NR-10) antes da mobilização.');
    if (has('tubulacao') || has('rede_subterranea')) rec.push('Georreferenciar a rede e executar sondagem/vala de prospecção antes de escavar; consultar o projeto de drenagem.');
    if (has('calcada')) rec.push('Prever recomposição de calçada acessível (NBR 9050) e rota alternativa de pedestres durante a obra.');
    if (arv.dentro.length) rec.push('Solicitar autorização de supressão de ' + arv.dentro.length + ' árvore(s) e compensação de ' + arv.dentro.length * P.compensacao + ' muda(s) (' + P.compensacao + ':1).');
    else if (!has('arvore_dentro') && (arv.raiz.length || arv.copa.length)) { /* sem supressão */ }
    if (arv.raiz.length) rec.push('Instalar zona de proteção de raízes (cercamento) para ' + arv.raiz.length + ' árvore(s); evitar corte de raízes > 5 cm.');
    if (arv.copa.length) rec.push('Programar poda de acomodação de copa para ' + arv.copa.length + ' árvore(s) antes da obra.');
    if (has('edificacao')) rec.push('Verificar escoramento/afastamento em relação à edificação vizinha.');
    if (!conf.length) rec.push('Nenhum conflito detectado com os dados cadastrados — confirmar com levantamento de campo.');
    return { id: o.id, area, perimetro: per, conflitos: conf, score, prioridade: prioClass(score), prioridadeLabel: PRIOR_LABEL[prioClass(score)], arvores: arv, supressao: arv.dentro.length, mudas: arv.dentro.length * P.compensacao, recomendacoes: rec };
  }

  /* ───────── Zonas ───────── */
  function analyzeZona(ctx, z, an) {
    const P = ctx.P, polys = z.g.polys, area = polys.reduce((s, pl) => s + polyArea(pl), 0);
    const trees = ctx.arv.filter((t) => t.xy && inPolys(t.xy, polys));
    const tAn = trees.map((t) => an[t.id]).filter(Boolean);
    const withC = (fn) => tAn.filter((a) => a.conflitos.some(fn)).length;
    const inc = {
      arb_infra: withC((c) => ['rede_aerea', 'rede_subterranea', 'tubulacao'].includes(c.tipo)),
      arb_mobilidade: withC((c) => c.tipo === 'calcada'),
      arb_edificacao: withC((c) => c.tipo === 'edificacao')
    };
    const confTrees = tAn.filter((a) => a.conflitos.some((c) => c.sev !== 'baixa')).length;
    const cls = { critico: 0, alto: 0, medio: 0, baixo: 0 }; tAn.forEach((a) => cls[a.classe]++);
    const len = { rede_aerea: 0, rede_subterranea: 0, drenagem: 0, agua: 0, esgoto: 0, outro: 0, calcada: 0 };
    let calcArea = 0;
    ctx.infra.forEach((it) => {
      if (!it.g.bbox || bboxGap(z.g.bbox, it.g.bbox) > 0) return;
      const L = lineLenInPolys(it.g.lines, polys);
      const tp = it.p.tipo, sub = it.p.subtipo;
      if (tp === 'rede_eletrica') len[sub === 'subterranea' ? 'rede_subterranea' : 'rede_aerea'] += L;
      else if (tp === 'tubulacao') len[['drenagem', 'agua', 'esgoto'].includes(sub) ? sub : 'outro'] += L;
      else if (tp === 'calcada') { len.calcada += L; it.g.polys.forEach((pl) => { const c = ringCentroid(pl[0]); if (inPolys(c, polys)) calcArea += polyArea(pl); }); }
    });
    const edifs = ctx.edif.filter((b) => b.g.polys.length && inPolys(ringCentroid(b.g.polys[0][0]), polys));
    const built = edifs.reduce((s, b) => s + b.g.polys.reduce((q, pl) => q + polyArea(pl), 0), 0);
    const piso = edifs.reduce((s, b) => s + num(b.p.pavimentos, 1) * b.g.polys.reduce((q, pl) => q + polyArea(pl), 0), 0);
    const edifViol = edifs.filter((b) => analyzeBuilding(ctx, b).status === 'violacao').length;
    const ocup = area ? built / area : 0, dens = area ? tAn.length / (area / 10000) : 0;
    const obrasIn = ctx.obras.filter((o) => distGeom(o.g, z.g, 0) === 0).length;
    const share = tAn.length ? confTrees / tAn.length : 0;
    const score = Math.min(100, Math.round(50 * share + 10 * cls.critico + 4 * cls.alto + (ocup > 0.35 ? 10 : 0) + Math.min(16, 8 * obrasIn) + Math.min(10, 3 * edifViol)));
    const classe = score >= 65 ? 'critica' : score >= 40 ? 'alta' : score >= 20 ? 'media' : 'baixa';
    const dir = [];
    if (withC((c) => c.tipo === 'rede_aerea')) dir.push('Arborização × rede aérea: priorizar espécies de porte ≤ 6 m sob fiação; poda de condução programada (jul–out); avaliar rede compacta/isolada nos trechos críticos.');
    if (withC((c) => c.tipo === 'tubulacao' || c.tipo === 'rede_subterranea')) dir.push('Arborização × redes enterradas: evitar espécies de raiz agressiva/superficial a menos de ' + (3).toFixed(0) + ' m de tubulações; instalar barreira de raízes; manter cadastro georreferenciado das redes.');
    if (inc.arb_mobilidade) dir.push('Arborização × mobilidade: adotar canteiros/faixa de serviço com área permeável; espécies de raiz pivotante junto a calçadas; recompor passeios afetados com acessibilidade (NBR 9050).');
    if (inc.arb_edificacao || edifViol) dir.push('Arborização × edificações: respeitar afastamento mínimo fuste–edificação (' + P.clearanceBase + ' m ou raio da copa + ' + P.copaMargem + ' m); reavaliar espécies/porte junto às fachadas.');
    if (ocup > 0.35) dir.push('Taxa de ocupação ' + (ocup * 100).toFixed(0) + '%: restringir novas edificações; priorizar adensamento de áreas já construídas e proteção arbórea.');
    if (tAn.length && dens < 30) dir.push('Baixa densidade arbórea (' + dens.toFixed(0) + ' árv/ha): ampliar arborização com espécies nativas adequadas ao espaço disponível (sombreamento e conforto térmico).');
    if (cls.critico + cls.alto) dir.push('Executar inspeção de risco nas ' + (cls.critico + cls.alto) + ' árvore(s) de risco alto/crítico e programar remoção/poda conforme calendário.');
    if (obrasIn) dir.push(obrasIn + ' obra(s) prevista(s) na zona: licenciar integradas (rede, calçada, árvores) para evitar intervenções repetidas.');
    if (!dir.length) dir.push('Sem conflitos relevantes detectados: manter manejo preventivo e inspeção anual.');
    return { id: z.id, area, nArvores: tAn.length, arvoresEmConflito: confTrees, classesRisco: cls, densidade: dens, comprimentos: len, areaCalcada: calcArea, nEdificacoes: edifs.length, areaConstruida: built, areaPiso: piso, ocupacao: ocup, edifViolacoes: edifViol, obras: obrasIn, incompatibilidades: inc, score, classe: classe, classeLabel: PRIOR_LABEL[classe], diretrizes: dir };
  }


  /* ───────── Sugestão automática de áreas suscetíveis a conflito ───────── */
  function hull(pts) {
    const P = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]); if (P.length < 3) return P;
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = []; for (const p of P) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
    const up = []; for (let i = P.length - 1; i >= 0; i--) { const p = P[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
    lo.pop(); up.pop(); return lo.concat(up);
  }
  /** agrupa árvores em conflito (sev. média/alta) ou de risco alto/crítico que estejam a <= link m umas das outras
   *  e devolve polígonos (lon/lat) envolventes, com folga `pad` m. */
  function suggestZones(ctx, an, opts) {
    const o = Object.assign({ link: 20, min: 3, pad: 6 }, opts || {});
    const sel = ctx.arv.filter((t) => t.xy && an[t.id] && (an[t.id].conflitos.some((c) => c.sev !== 'baixa') || an[t.id].classe === 'alto' || an[t.id].classe === 'critico'));
    const par = sel.map((_, i) => i), find = (i) => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
    for (let i = 0; i < sel.length; i++) for (let j = i + 1; j < sel.length; j++) if (dist2(sel[i].xy, sel[j].xy) <= o.link) par[find(i)] = find(j);
    const groups = {}; sel.forEach((t, i) => { (groups[find(i)] = groups[find(i)] || []).push(t); });
    const out = [];
    Object.values(groups).filter((g) => g.length >= o.min).forEach((g) => {
      const cloud = []; g.forEach((t) => { for (let k = 0; k < 12; k++) { const a = (k / 12) * 2 * Math.PI; cloud.push([t.xy[0] + o.pad * Math.cos(a), t.xy[1] + o.pad * Math.sin(a)]); } });
      const h = hull(cloud), ring = h.map((p) => ctx.proj.inv(p)); ring.push(ring[0]);
      const cnt = {}; g.forEach((t) => an[t.id].conflitos.forEach((c) => { if (c.sev !== 'baixa') cnt[c.tipo] = (cnt[c.tipo] || 0) + 1; }));
      const top = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a]);
      const LBL = { rede_aerea: 'rede aérea', rede_subterranea: 'rede subterrânea', tubulacao: 'tubulação', calcada: 'calçada/mobilidade', edificacao: 'edificação' };
      out.push({ ids: g.map((t) => t.id), principal: top[0] || 'risco', resumo: top.map((k) => (LBL[k] || k) + ' ' + cnt[k]).join(', '), geometry: { type: 'Polygon', coordinates: [ring] } });
    });
    return out.sort((a, b) => b.ids.length - a.ids.length);
  }

  /* ───────── Indicadores gerais ───────── */
  function summary(ctx, an) {
    const len = { rede_aerea: 0, rede_subterranea: 0, drenagem: 0, agua: 0, esgoto: 0, outro: 0, calcada: 0 };
    let calcArea = 0;
    ctx.infra.forEach((it) => {
      const L = it.g.lines.reduce((s, l) => s + lineLen(l), 0), tp = it.p.tipo, sub = it.p.subtipo;
      if (tp === 'rede_eletrica') len[sub === 'subterranea' ? 'rede_subterranea' : 'rede_aerea'] += L;
      else if (tp === 'tubulacao') len[['drenagem', 'agua', 'esgoto'].includes(sub) ? sub : 'outro'] += L;
      else if (tp === 'calcada') { len.calcada += L; calcArea += it.g.polys.reduce((s, pl) => s + polyArea(pl), 0); }
    });
    const cls = { critico: 0, alto: 0, medio: 0, baixo: 0 }; let conf = 0;
    Object.values(an).forEach((a) => { cls[a.classe]++; if (a.conflitos.length) conf++; });
    const eA = ctx.edif.map((b) => analyzeBuilding(ctx, b));
    const built = eA.reduce((s, a) => s + a.area, 0), piso = eA.reduce((s, a) => s + a.areaPiso, 0);
    const edifViol = eA.filter((a) => a.status === 'violacao').length, edifSemPav = eA.filter((a) => !a.pavInformado).length;
    const comp = { especie: 0, altura_m: 0, dap_cm: 0, copa_diam_m: 0, raiz_tipo: 0, saude: 0 };
    ctx.arv.forEach((t) => { const p = t.p; if (!p.especie) comp.especie++; if (!num(p.altura_m, 0)) comp.altura_m++; if (!num(p.dap_cm, 0)) comp.dap_cm++; if (!num(p.copa_diam_m, 0)) comp.copa_diam_m++; if (!p.raiz_tipo || p.raiz_tipo === 'desconhecida') comp.raiz_tipo++; if (!p.saude) comp.saude++; });
    return { nArvores: ctx.arv.length, classesRisco: cls, arvoresComConflito: conf, nEdificacoes: ctx.edif.length, areaConstruida: built, areaPiso: piso, edifSemPav, semAtributo: comp, edifViolacoes: edifViol, comprimentos: len, areaCalcada: calcArea, nObras: ctx.obras.length, nZonas: ctx.zonas.length };
  }

  return { DEFAULTS, ROOT_MULT, ACAO_LABEL, PRIOR_LABEL, mkProj, parts, distGeom, lineLenInPolys, polyArea, ringLen, ringCentroid, inPolys, circlePoly, copaRaio, estimateRootRadius, raizRaio, requiredClearance, riskClass, prepare, analyzeTree, analyzeAllTrees, analyzeBuilding, analyzeObra, analyzeZona, buildCalendar, calendarCSV, calendarICS, suggestZones, summary, snapToWindow, prioClass };
});
