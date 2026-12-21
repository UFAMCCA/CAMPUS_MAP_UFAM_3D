/* PedCore — regras de pedidos de poda/corte (critérios, risco, decisão, parecer, OS e despacho).
 * Sem DOM: funciona no navegador e no Node (testes). Adaptado do sistema "Arborização do Campus — Poda e Corte (PCU/UFAM)". */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(); else root.PedCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const K = {
    UNIDADES: ['ICB – Instituto de Ciências Biológicas', 'ICE – Instituto de Ciências Exatas', 'ICHL – Instituto de Ciências Humanas e Letras', 'IComp – Instituto de Computação', 'FT – Faculdade de Tecnologia', 'FCA – Faculdade de Ciências Agrárias', 'FACED – Faculdade de Educação', 'FD – Faculdade de Direito', 'FES – Faculdade de Estudos Sociais', 'FEFF – Faculdade de Educação Física e Fisioterapia', 'FAPSI – Faculdade de Psicologia', 'FIC – Faculdade de Informação e Comunicação', 'FAARTES – Faculdade de Artes', 'FCF – Faculdade de Ciências Farmacêuticas', 'Biblioteca Central', 'Reitoria', 'PCU – Prefeitura do Campus', 'Restaurante Universitário', 'Centro de Convivência'],
    MOTIVOS: ['Galhos secos ou quebrados', 'Queda recente de galhos', 'Árvore inclinada', 'Tronco oco, rachado ou com cupim', 'Árvore aparentemente morta', 'Raízes danificando calçada ou estrutura', 'Galhos sobre edificação ou telhado', 'Interferência com rede elétrica', 'Obstrução de passagem, iluminação ou visibilidade', 'Outro'],
    DEF_CRIT: ['Podridão ou oco no tronco/colo', 'Rachadura ou fissura no tronco', 'Raízes comprometidas ou cortadas', 'Inclinação recente com levantamento do solo', 'Fungos (corpos de frutificação) na base', 'Ataque intenso de cupins/brocas no lenho'],
    DEF_COPA: ['Galhos secos ou quebrados pendentes', 'Bifurcação com casca inclusa', 'Copa desequilibrada', 'Galhos longos ou com excesso de peso', 'Ramos com rachaduras'],
    CONFL: ['Via, estacionamento ou passeio', 'Iluminação ou sinalização', 'Calçada ou pavimento danificado por raízes'],
    CALC: ['Calçada ou pavimento danificado por raízes', 'Calçada ou estrutura danificada por raízes'],
    ED_COPA: ['Não', 'Próxima (menos de 1 m)', 'Parcialmente sobre a edificação', 'Sobre o telhado / encostando'],
    ED_RAIZ: ['Não', 'Indícios (fissuras próximas)', 'Dano comprovado em fundação, parede ou muro'],
    REDE_T: ['Não há', 'Baixa tensão', 'Média tensão', 'Alta tensão', 'Telecomunicações / iluminação'],
    REDE_D: ['Mais de 2 m', 'Entre 1 e 2 m', 'Menos de 1 m', 'Galhos tocando os fios'],
    R_ED: ['Não há edificação próxima', 'A mais de 10 m', 'Entre 5 e 10 m', 'A menos de 5 m'],
    R_GALHOS: ['Não', 'Próximos do telhado', 'Sim, sobre o telhado', 'Encostando na estrutura'],
    R_RAIZ: ['Não', 'Rachaduras no piso ou calçada', 'Rachaduras em parede, muro ou fundação'],
    R_REDE: ['Não há fios', 'Fios de poste comum (baixa tensão)', 'Rede de média/alta tensão (cruzetas e isoladores grandes)', 'Há fios, não sei o tipo'],
    R_FIOS: ['Distantes (mais de 2 m)', 'Próximos (1 a 2 m)', 'Muito próximos (menos de 1 m)', 'Tocando os fios', 'Já houve faíscas, queda de energia ou fio rompido'],
    FITO: ['Boa', 'Regular', 'Ruim', 'Morta'],
    PF: ['Improvável', 'Possível', 'Provável', 'Iminente'],
    ALVO: ['Raro', 'Ocasional', 'Frequente', 'Constante'],
    ALVO_D: ['área quase sem circulação', 'circulação eventual', 'circulação diária / estacionamento', 'ocupação permanente (prédio, ponto de ônibus, via principal)'],
    CONS: ['Desprezível', 'Menor', 'Significativa', 'Severa'],
    FI: ['Improvável', 'Pouco provável', 'Provável', 'Muito provável'],
    RISK: ['Baixo', 'Moderado', 'Alto', 'Extremo'],
    RCOL: ['#2f7a4d', '#b7791f', '#c2410c', '#b42318'],
    M1: [[0, 0, 0, 0], [0, 0, 0, 1], [0, 0, 1, 2], [0, 1, 2, 3]],
    M2: [[0, 0, 0, 0], [0, 0, 1, 1], [0, 1, 2, 2], [0, 1, 2, 3]],
    DECS: ['Poda', 'Corte (supressão)', 'Sem intervenção'],
    PODAS: ['Limpeza (remoção de galhos secos)', 'Levantamento de copa', 'Redução de copa', 'Adequação à rede elétrica', 'Afastamento de edificação', 'Correção/equilíbrio da copa', 'Emergência'],
    PRI: [{ n: 'Programada', d: 90 }, { n: 'Média', d: 30 }, { n: 'Alta', d: 7 }, { n: 'Imediata', d: 2 }],
    EQUIP: ['Motosserra', 'Motopoda / podão', 'Serrote de poda e tesourão', 'Escada ou andaime', 'Caminhão com cesto aéreo', 'Caminhão munck / guindauto', 'Cordas e equipamentos de ancoragem', 'Triturador de galhos', 'Cones, fita zebrada e placas'],
    SEG: ['Isolamento e sinalização da área de queda', 'EPIs completos (capacete com viseira e protetor auricular, luvas, calça anticorte ou perneira, botina)', 'Trabalho em altura conforme NR-35', 'Operação de motosserra por profissional capacitado (NR-12)', 'Serviço próximo à rede elétrica somente com rede desligada ou acompanhamento da concessionária, por profissional habilitado (NR-10)', 'Proteção de telhado, calhas e fachada e descida controlada dos galhos com cordas', 'Remoção de veículos e pessoas sob a copa', 'Equipe mínima de 3 pessoas (operador, auxiliar e sinaleiro)'],
    RES: ['Trituração no local e uso como cobertura morta nos canteiros do campus', 'Encaminhamento ao pátio de compostagem do campus', 'Aproveitamento da madeira conforme orientação da PCU', 'Destinação a local licenciado'],
    ST: { 'Recebido': '#2563eb', 'Analisado': '#b7791f', 'Sem intervenção': '#64748b', 'OS emitida': '#7c3aed', 'Executado': '#2f7a4d' },
    REGRAS: [
      ['C1', 'Árvore morta', 'Corte (supressão)'],
      ['C2', 'Risco Alto ou Extremo + defeito estrutural em tronco ou raízes (não corrigível por poda)', 'Corte (supressão)'],
      ['C3', 'Fitossanidade ruim + defeito em tronco/raízes + risco Moderado ou maior', 'Corte (supressão)'],
      ['R1', 'Galhos tocando ou a menos de 1 m da rede elétrica', 'Poda de adequação à rede, com rede desligada ou acompanhamento da concessionária; prioridade Imediata (média/alta tensão) ou Alta (baixa tensão/telecom)'],
      ['E1', 'Dano comprovado das raízes em fundação, parede ou muro', 'Corte (supressão), condicionado a laudo da engenharia civil que descarte alternativas (barreira de raízes, reforço)'],
      ['C4', 'Risco Alto ou Extremo com defeitos apenas na copa', 'Poda (correção, redução ou afastamento de edificação)'],
      ['C5', 'Risco Moderado com defeito em tronco/raízes', 'Poda de redução + reavaliação em até 6 meses'],
      ['E2', 'Copa sobre o telhado, encostando, parcialmente sobre a edificação ou a menos de 1 m dela', 'Poda de afastamento de edificação'],
      ['R2', 'Galhos entre 1 e 2 m da rede elétrica', 'Poda preventiva de adequação à rede'],
      ['C6', 'Outros defeitos de copa ou conflito com via, passeio, iluminação ou sinalização', 'Poda (limpeza ou levantamento de copa)'],
      ['C7', 'Raízes danificando apenas piso ou calçada', 'Sem intervenção na árvore; adequar passeio/canteiro'],
      ['E3', 'Indícios de raízes afetando edificação, sem dano comprovado', 'Sem intervenção na árvore; vistoria da engenharia civil e monitoramento'],
      ['C8', 'Risco Baixo, sem defeitos significativos nem conflitos', 'Sem intervenção; monitorar']
    ],
    REGRAS_CONS: [
      ['E0', 'Edificação a uma distância do tronco menor que a altura da árvore (dentro do raio de queda)', 'Consequência mínima: Significativa'],
      ['R0', 'Rede elétrica dentro do raio de queda (distância horizontal do tronco à rede menor que a altura da árvore)', 'Consequência mínima: Significativa (baixa tensão/telecom) ou Severa (média/alta tensão)']
    ]
  };
  const { CONS, RISK, FI, PF, ALVO, M1, M2, ED_COPA, ED_RAIZ, REDE_D, R_RAIZ, R_REDE, R_FIOS, CALC, DEF_CRIT, DEF_COPA, CONFL, PRI } = K;

  /* ───── utilidades ───── */
  const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const hoje = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
  const addDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
  const toDate = (d) => new Date(d.length === 10 ? d + 'T12:00:00' : d);
  const fmt = (d) => (d ? toDate(d).toLocaleDateString('pt-BR') : '—');
  const extenso = (d) => { const x = d ? toDate(d) : new Date(); return x.getDate() + ' de ' + MESES[x.getMonth()] + ' de ' + x.getFullYear(); };
  const num = (v) => { const x = parseFloat(String(v == null ? '' : v).replace(',', '.')); return isNaN(x) ? null : x; };
  const nextNum = (db, p) => { const y = new Date().getFullYear(), k = p + y; db.seq = db.seq || {}; db.seq[k] = (db.seq[k] || 0) + 1; return String(db.seq[k]).padStart(4, '0') + '/' + y; };

  /* ───── árvore em análise ───── */
  const TREE_DEF = { especie: '', popular: '', dap: '', altura: '', fito: 'Boa', defeitos: [], pf: 'Improvável', alvo: 'Ocasional', cons: 'Menor', conflitos: [], protegida: false, ed_dist: '', ed_copa: 'Não', ed_raiz: 'Não', rede_tipo: 'Não há', rede_dist: 'Mais de 2 m', rede_hdist: '', consManual: false, decisao: '', tipoPoda: '', manual: false, just: '' };
  function normTree(t) { for (const k in TREE_DEF) if (t[k] === undefined) t[k] = JSON.parse(JSON.stringify(TREE_DEF[k])); return t; }
  /* t = árvore do pedido ({n,...}), p = pedido, med = medições do mapa/cadastro (opcional, vindo de ZonUI.measure) */
  function newTreeAn(t, p, med) {
    const a = normTree({ n: t.n }), r = p && p.relacao;
    if (r) {
      a.ed_copa = { 'Próximos do telhado': ED_COPA[1], 'Sim, sobre o telhado': ED_COPA[3], 'Encostando na estrutura': ED_COPA[3] }[r.galhos] || 'Não';
      if (r.raiz === R_RAIZ[2]) a.ed_raiz = ED_RAIZ[1];
      if (r.raiz === R_RAIZ[1]) a.conflitos.push(CONFL[2]);
      a.rede_tipo = { [R_REDE[1]]: 'Baixa tensão', [R_REDE[2]]: 'Média tensão', [R_REDE[3]]: 'Baixa tensão' }[r.rede] || 'Não há';
      a.rede_dist = { [R_FIOS[1]]: REDE_D[1], [R_FIOS[2]]: REDE_D[2], [R_FIOS[3]]: REDE_D[3], [R_FIOS[4]]: REDE_D[3] }[r.fios] || REDE_D[0];
    }
    const m = med || t.med;
    if (m) {
      const c = m.cadastro || {};
      if (c.popular) a.popular = c.popular; if (c.especie) a.especie = c.especie;
      if (c.dap_cm) a.dap = String(c.dap_cm); if (c.altura_m) a.altura = String(c.altura_m);
      if (c.saude) a.fito = { boa: 'Boa', regular: 'Regular', ruim: 'Ruim', morta: 'Morta' }[c.saude] || a.fito;
      if (m.edDist != null && isFinite(m.edDist) && m.edDist <= 40) a.ed_dist = String(Math.round(m.edDist * 10) / 10);
      if (m.redeDist != null && isFinite(m.redeDist) && m.redeDist <= 40) {
        a.rede_hdist = String(Math.round(m.redeDist * 10) / 10);
        if (a.rede_tipo === 'Não há') a.rede_tipo = m.redeTipo || 'Baixa tensão';
      }
    }
    return a;
  }

  /* interferências com edificação e rede elétrica (raio de queda = altura) */
  function interf(t) {
    const h = num(t.altura), de = num(t.ed_dist), dr = num(t.rede_hdist), cf = t.conflitos || [];
    let rede = !!t.rede_tipo && t.rede_tipo !== 'Não há', redePerto = rede && t.rede_dist === 'Entre 1 e 2 m';
    if (!rede && cf.includes('Rede elétrica')) { rede = true; redePerto = true; }
    const redeMT = ['Média tensão', 'Alta tensão'].includes(t.rede_tipo), redeCont = rede && ['Menos de 1 m', 'Galhos tocando os fios'].includes(t.rede_dist);
    const edRaio = h != null && de != null && de < h, redeRaio = rede && h != null && dr != null && dr < h;
    let cmin = 0; const cmot = [];
    if (edRaio) { cmin = 2; cmot.push('E0'); }
    if (redeRaio) { cmin = Math.max(cmin, redeMT ? 3 : 2); cmot.push('R0'); }
    return { h, de, dr, rede, redeMT, redeCont, redePerto, edRaio, redeRaio, cmin, cmot,
      edCopa: (t.ed_copa && t.ed_copa !== 'Não') || cf.includes('Edificação ou telhado'),
      edDano: t.ed_raiz === ED_RAIZ[2], edInd: t.ed_raiz === ED_RAIZ[1] };
  }
  const galhosRede = (t) => ({ 'Mais de 2 m': 'galhos a mais de 2 m dos fios', 'Entre 1 e 2 m': 'galhos entre 1 e 2 m dos fios', 'Menos de 1 m': 'galhos a menos de 1 m dos fios', 'Galhos tocando os fios': 'galhos tocando os fios' })[t.rede_dist] || 'galhos próximos aos fios';
  function edTxt(t) { const I = interf(t); if (I.de == null && !I.edCopa && t.ed_raiz === 'Não') return 'Sem edificação próxima informada'; return `${I.de != null ? `a ${I.de} m do tronco (${I.edRaio ? 'DENTRO' : 'fora'} do raio de queda${I.h != null ? ' de ' + I.h + ' m' : ''})` : 'distância não medida'}; copa: ${(t.ed_copa || 'não').toLowerCase()}; raízes: ${(t.ed_raiz || 'não').toLowerCase()}`; }
  function redeTxt(t) { const I = interf(t); if (!I.rede) return 'Sem rede próxima'; return `${t.rede_tipo && t.rede_tipo !== 'Não há' ? t.rede_tipo.toLowerCase() : 'rede elétrica'}; ${galhosRede(t)}; ${I.dr != null ? `tronco a ${I.dr} m da rede (${I.redeRaio ? 'DENTRO' : 'fora'} do raio de queda)` : 'distância do tronco não medida'}`; }
  function interfShort(t) { const I = interf(t), x = []; if (I.edRaio) x.push('edificação no raio de queda'); if (I.edCopa) x.push('copa ' + (t.ed_copa || 'sobre edificação').toLowerCase() + (t.ed_copa && t.ed_copa.startsWith('Próxima') ? ' da edificação' : '')); if (I.edDano || I.edInd) x.push('raízes: ' + t.ed_raiz.toLowerCase()); if (I.rede) x.push(`${t.rede_tipo && t.rede_tipo !== 'Não há' ? t.rede_tipo.toLowerCase() : 'rede elétrica'}: ${galhosRede(t)}${I.redeRaio ? ', rede no raio de queda' : ''}`); return x.join('; '); }
  const riskIdx = (t) => M2[M1[PF.indexOf(t.pf)][ALVO.indexOf(t.alvo)]][CONS.indexOf(t.cons)];
  function suggest(t, r) {
    const crit = t.defeitos.filter((d) => DEF_CRIT.includes(d)), copa = t.defeitos.filter((d) => DEF_COPA.includes(d)), I = interf(t);
    const aereo = t.conflitos.filter((c) => !CALC.includes(c) && c !== 'Rede elétrica' && c !== 'Edificação ou telhado');
    const C = 'Corte (supressão)', redeN = t.rede_tipo && t.rede_tipo !== 'Não há' ? t.rede_tipo.toLowerCase() : 'rede elétrica';
    if (t.fito === 'Morta') return { dec: C, tipo: '', c: 'C1', m: 'Indivíduo morto, sem possibilidade de recuperação.' };
    if (r >= 2 && crit.length) return { dec: C, tipo: '', c: 'C2', m: `Risco ${RISK[r]} associado a defeito estrutural em tronco/raízes (${crit.join(', ').toLowerCase()}), não corrigível por poda.` };
    if (t.fito === 'Ruim' && crit.length && r >= 1) return { dec: C, tipo: '', c: 'C3', m: `Fitossanidade ruim, defeito em tronco/raízes (${crit.join(', ').toLowerCase()}) e risco ${RISK[r]}.` };
    if (I.redeCont) return { dec: 'Poda', tipo: 'Adequação à rede elétrica', c: 'R1', m: `Galhos ${t.rede_dist === 'Galhos tocando os fios' ? 'tocando os fios' : 'a menos de 1 m'} da ${redeN}: risco de descarga elétrica, curto-circuito e interrupção de energia. Poda com rede desligada ou acompanhamento da concessionária.` };
    if (I.edDano) return { dec: C, tipo: '', c: 'E1', m: 'Dano comprovado das raízes em fundação, parede ou muro. Supressão condicionada a laudo da engenharia civil que descarte alternativas (barreira de raízes, reforço estrutural).' };
    if (r >= 2) return { dec: 'Poda', tipo: I.edCopa ? 'Afastamento de edificação' : copa.length ? 'Correção/equilíbrio da copa' : 'Redução de copa', c: 'C4', m: `Risco ${RISK[r]} com defeitos localizados na copa, corrigíveis por poda.` };
    if (r === 1 && crit.length) return { dec: 'Poda', tipo: 'Redução de copa', c: 'C5', m: 'Risco Moderado com defeito em tronco/raízes: reduzir a carga da copa e reavaliar em até 6 meses.' };
    if (I.edCopa) return { dec: 'Poda', tipo: 'Afastamento de edificação', c: 'E2', m: `Copa ${(t.ed_copa || 'sobre a edificação').toLowerCase()}${t.ed_copa && t.ed_copa.startsWith('Próxima') ? ' da edificação' : ''}: risco de dano a telhado e calhas e de queda de galhos sobre a estrutura.` };
    if (I.redePerto) return { dec: 'Poda', tipo: 'Adequação à rede elétrica', c: 'R2', m: `Galhos entre 1 e 2 m da ${redeN}: poda preventiva antes que alcancem os fios.` };
    if (copa.length || aereo.length) return { dec: 'Poda', tipo: copa.includes('Galhos secos ou quebrados pendentes') ? 'Limpeza (remoção de galhos secos)' : 'Levantamento de copa', c: 'C6', m: `Defeitos de copa ou conflito com ${(aereo.join(', ') || 'estruturas').toLowerCase()}, corrigíveis por poda.` };
    if (t.conflitos.some((c) => CALC.includes(c))) return { dec: 'Sem intervenção', tipo: '', c: 'C7', m: 'Conflito apenas entre raízes e pavimento: indicar adequação do passeio/canteiro pela manutenção civil, sem corte de raízes estruturais.' };
    if (I.edInd) return { dec: 'Sem intervenção', tipo: '', c: 'E3', m: 'Indícios de raízes afetando a edificação, sem dano comprovado: solicitar vistoria da engenharia civil e monitorar.' };
    return { dec: 'Sem intervenção', tipo: '', c: 'C8', m: `Risco ${RISK[r]}, sem defeitos significativos ou conflitos: manter a árvore e monitorar.` };
  }
  /* recalcula consequência mínima, risco e sugestão; aplica a sugestão enquanto a decisão não for manual */
  function evalTree(t) {
    const I = interf(t);
    if (!t.consManual && CONS.indexOf(t.cons) < I.cmin) t.cons = CONS[I.cmin];
    const fi = M1[PF.indexOf(t.pf)][ALVO.indexOf(t.alvo)], r = riskIdx(t), s = suggest(t, r);
    t.risco = RISK[r]; t.fi = FI[fi]; t.sug = s;
    if (!t.manual) { t.decisao = s.dec; t.tipoPoda = s.tipo; }
    return { I, s, diverge: t.decisao !== s.dec, consAbaixo: CONS.indexOf(t.cons) < I.cmin };
  }

  /* ───── textos ───── */
  const spName = (t) => [t.popular, t.especie ? `(${t.especie})` : ''].filter(Boolean).join(' ') || 'espécie não identificada';
  const decTxt = (t) => (!t ? '' : t.decisao === 'Poda' && t.tipoPoda ? `Poda – ${t.tipoPoda}` : t.decisao);
  const relTxt = (p) => { const r = p.relacao; if (!r) return ''; return `edificação mais próxima: ${r.ed.toLowerCase()}; galhos sobre/encostando na edificação: ${r.galhos.toLowerCase()}; raízes afetando a edificação: ${r.raiz.toLowerCase()}; fios elétricos: ${r.rede.toLowerCase()}${r.fios ? '; galhos em relação aos fios: ' + r.fios.toLowerCase() : ''}`; };
  function genConclusao(p, an) {
    const A = an.arvores;
    const linhas = A.map((t) => { const x = interfShort(t); return `Árvore ${t.n} – ${spName(t)}: risco ${t.risco}${x ? '; ' + x : ''}; decisão: ${decTxt(t)}. Fundamento: ${t.just || (t.sug && t.sug.m) || ''}`; });
    return `Com base na vistoria realizada em ${fmt(an.data)} e na aplicação dos critérios publicados (matriz de probabilidade de falha × ocupação do alvo × consequência, critérios de relação com edificações e rede elétrica E0–E3 e R0–R2, e regras de decisão), conclui-se, para o(s) ${A.length} indivíduo(s) arbóreo(s) do pedido ${p.num}:\n\n${linhas.join('\n')}`;
  }
  function genRecomendacoes(p, an) {
    const A = an.arvores, r = [], cortes = A.filter((t) => t.decisao.startsWith('Corte')), acao = A.filter((t) => t.decisao !== 'Sem intervenção');
    if (acao.length) r.push('Executar os serviços por equipe capacitada, com isolamento da área de queda, sinalização e uso de EPI, conforme ordem de serviço a ser emitida.');
    const aRede = acao.filter((t) => interf(t).rede), aEd = acao.filter((t) => { const I = interf(t); return I.edRaio || I.edCopa; });
    if (aRede.length) r.push(`Árvore(s) nº ${aRede.map((t) => t.n).join(', ')} com interferência na rede elétrica: solicitar à concessionária o desligamento ou o acompanhamento do serviço; execução somente por profissional habilitado (NR-10)${aRede.some((t) => interf(t).redeCont) ? ', com prioridade ' + (aRede.some((t) => interf(t).redeCont && interf(t).redeMT) ? 'imediata' : 'alta') : ''}.`);
    if (aEd.length) r.push(`Árvore(s) nº ${aEd.map((t) => t.n).join(', ')} próxima(s) a edificação: proteger telhado, calhas e fachada e fazer a descida controlada dos galhos com cordas, sem lançá-los sobre a estrutura.`);
    if (A.some((t) => t.sug && t.sug.c === 'E1')) r.push('Antes da supressão por dano a fundação, parede ou muro, obter laudo da engenharia civil que descarte alternativas (barreira de raízes, reforço estrutural).');
    if (A.some((t) => t.sug && t.sug.c === 'E3')) r.push('Solicitar vistoria da engenharia civil quanto aos indícios de raízes afetando a edificação.');
    if (cortes.some((t) => t.protegida)) r.push('Antes da supressão, verificar a necessidade de autorização do órgão ambiental competente, por se tratar de espécie protegida ou imune de corte.');
    if (cortes.length) r.push(`Realizar plantio compensatório de mudas de espécies nativas regionais no campus, preferencialmente nas proximidades do(s) indivíduo(s) suprimido(s) (sugestão: ${cortes.length * 2} mudas).`);
    if (A.some((t) => t.sug && t.sug.c === 'C5')) r.push('Reavaliar o(s) indivíduo(s) com defeito em tronco/raízes em até 6 meses após a poda.');
    if (A.some((t) => t.conflitos.some((c) => CALC.includes(c)))) r.push('Encaminhar à manutenção civil a adequação do passeio/canteiro, evitando o corte de raízes estruturais.');
    if (A.some((t) => t.decisao === 'Sem intervenção')) r.push('Manter monitoramento periódico do(s) indivíduo(s) sem intervenção, com reavaliação em 12 meses ou após eventos de vento forte.');
    return r.map((x, i) => `${i + 1}. ${x}`).join('\n');
  }
  const maxRisk = (p) => (p.analise ? RISK[Math.max(...p.analise.arvores.map((t) => RISK.indexOf(t.risco)))] : '');
  function parecerTxt(p) {
    const a = p.analise, s = p.solicitante, av = a.avaliador || {};
    return `PARECER TÉCNICO Nº ${a.num} – PCU/UFAM

Assunto: Avaliação de risco e manifestação sobre pedido de ${p.tipo.toLowerCase()} de indivíduo(s) arbóreo(s).
Pedido: ${p.num}, de ${fmt(p.criado)}.
Interessado: ${s.nome} (${s.vinculo}, SIAPE ${s.siape}) – ${s.unidade}.

1. HISTÓRICO
Trata-se de solicitação de ${p.tipo.toLowerCase()} de ${p.arvores.length} indivíduo(s) arbóreo(s) localizado(s) em ${p.local || 'área do campus'}. Motivos indicados: ${p.motivos.join('; ').toLowerCase() || 'não assinalados'}. Relato do solicitante: "${p.descricao}".${p.relacao ? ` Quanto a edificações e rede elétrica, o solicitante informou: ${relTxt(p)}.` : ''}

2. METODOLOGIA
Vistoria visual em nível do solo realizada em ${fmt(a.data)}, com avaliação simplificada de risco inspirada na metodologia TRAQ (ISA): probabilidade de falha × ocupação do alvo × consequência; verificação da relação com edificações e rede elétrica (raio de queda igual à altura; critérios E0 e R0); decisão segundo as regras C1–C8, E1–E3 e R1–R2 publicadas no painel de pedidos da arborização do campus.

3. AVALIAÇÃO DOS INDIVÍDUOS
${a.arvores.map((t) => `Árvore ${t.n} – ${spName(t)}; DAP ${t.dap || '—'} cm; altura ${t.altura || '—'} m; fitossanidade ${t.fito.toLowerCase()}; defeitos/conflitos: ${[...t.defeitos, ...t.conflitos].join(', ').toLowerCase() || 'nenhum aparente'}; falha ${t.pf.toLowerCase()}, alvo ${t.alvo.toLowerCase()}, consequência ${t.cons.toLowerCase()}; RISCO ${t.risco.toUpperCase()}; DECISÃO: ${decTxt(t)}. Edificação: ${edTxt(t)}. Rede elétrica: ${redeTxt(t)}. Coordenadas: ${p.arvores[t.n - 1] && p.arvores[t.n - 1].lat}, ${p.arvores[t.n - 1] && p.arvores[t.n - 1].lng}.`).join('\n')}

4. CONCLUSÃO
${a.conc}

5. RECOMENDAÇÕES
${a.rec}

Manaus, ${extenso(a.data)}.

${av.nome || ''}
${av.cargo || ''}${av.siape ? '\nSIAPE ' + av.siape : ''}${av.reg ? '\n' + av.reg : ''}`;
  }

  /* ───── ordem de serviço ───── */
  const acts = (p) => p.analise.arvores.filter((t) => t.decisao !== 'Sem intervenção');
  const riskMaxActs = (p) => Math.max(0, ...acts(p).map((t) => RISK.indexOf(t.risco)));
  function priIdx(p) { const A = acts(p); return Math.max(riskMaxActs(p), A.some((t) => { const I = interf(t); return I.redeCont && I.redeMT; }) ? 3 : A.some((t) => interf(t).redeCont) ? 2 : 0); }
  function servResumo(p) {
    const g = {}; acts(p).forEach((t) => { const k = t.decisao === 'Poda' ? `poda – ${(t.tipoPoda || '').toLowerCase()} –` : 'corte (supressão)'; (g[k] = g[k] || []).push(t.n); });
    return Object.entries(g).map(([k, v]) => `${k} da(s) árvore(s) nº ${v.join(', ')}`).join('; ');
  }
  function defaultsOS(p) {
    const A = acts(p), r = priIdx(p);
    const corte = A.some((t) => t.decisao.startsWith('Corte')), alto = A.some((t) => (num(t.altura) || 0) > 8), rede = A.some((t) => interf(t).rede), ed = A.some((t) => { const I = interf(t); return I.edRaio || I.edCopa; });
    const equip = K.EQUIP.filter((e) => (e === 'Motosserra' && corte) || e === 'Motopoda / podão' || e === 'Serrote de poda e tesourão' || (e === 'Escada ou andaime' && !alto) || (e === 'Caminhão com cesto aéreo' && (alto || rede)) || (e === 'Caminhão munck / guindauto' && corte) || (e === 'Cordas e equipamentos de ancoragem' && (corte || alto)) || e === 'Triturador de galhos' || e.startsWith('Cones'));
    const seg = K.SEG.filter((s) => (s.includes('NR-10') ? rede : s.includes('telhado') ? ed : s.includes('NR-12') ? corte || A.length > 0 : s.includes('NR-35') ? alto || corte : true));
    return { prioridade: PRI[r].n, prazo: addDays(PRI[r].d), equip, seg, res: K.RES[0], setor: 'Divisão de Manutenção – PCU' };
  }
  function despacho(p, o) {
    const a = p.analise, s = p.solicitante, A = acts(p), sem = a.arvores.filter((t) => t.decisao === 'Sem intervenção');
    let n = 0; const P = (t) => `${++n}. ${t}`;
    const par = [
      P(`Em atenção à solicitação registrada em ${fmt(p.criado)} por ${s.nome} (${s.vinculo}, ${s.unidade}), pedido ${p.num}, e com fundamento no Parecer Técnico nº ${a.num} – PCU/UFAM, que classificou o(s) indivíduo(s) a serem atendidos com risco máximo ${RISK[riskMaxActs(p)].toUpperCase()} e concluiu pela necessidade de ${servResumo(p)}, encaminho a Ordem de Serviço nº ${o.num || '[nº a ser gerado]'} para execução.`),
      P(`Local: ${p.local || 'campus universitário'}. Coordenadas: ${A.map((t) => { const g = p.arvores[t.n - 1]; return `árvore nº ${t.n} (${g.lat}, ${g.lng})`; }).join('; ')}.`),
      P(`Prioridade ${o.prioridade.toUpperCase()}, com prazo de execução até ${fmt(o.prazo)}.`)
    ];
    const dR = A.filter((t) => interf(t).rede), dE = A.filter((t) => { const I = interf(t); return I.edRaio || I.edCopa; });
    if (dR.length) par.push(P(`INTERFERÊNCIA COM A REDE ELÉTRICA – ${dR.map((t) => `árvore nº ${t.n}: ${redeTxt(t)}`).join('; ')}. O serviço somente poderá ser executado com a rede desligada ou com acompanhamento da concessionária de energia elétrica, a ser solicitado previamente por esta Prefeitura, e por profissional habilitado conforme a NR-10. É vedado o contato de pessoas, ferramentas ou galhos com os condutores energizados.`));
    if (dE.length) par.push(P(`PROXIMIDADE DE EDIFICAÇÃO – ${dE.map((t) => `árvore nº ${t.n}: ${edTxt(t)}`).join('; ')}. Proteger telhado, calhas e fachada e realizar a descida controlada dos galhos com cordas, sem lançá-los sobre a estrutura; comunicar previamente a unidade ocupante para desocupar o entorno durante o serviço.`));
    if (o.seg.length) par.push(P(`Deverão ser observadas as seguintes medidas de segurança: ${o.seg.map((x) => x.charAt(0).toLowerCase() + x.slice(1)).join('; ')}.`));
    par.push(P(`Destinação dos resíduos vegetais: ${o.res.charAt(0).toLowerCase() + o.res.slice(1)}.`));
    if (sem.length) par.push(P(`O(s) indivíduo(s) nº ${sem.map((t) => t.n).join(', ')} não deverá(ão) sofrer intervenção, conforme o parecer técnico.`));
    if (A.some((t) => t.decisao.startsWith('Corte'))) par.push(P('Conforme recomendação do parecer, a supressão deverá ser acompanhada de plantio compensatório de mudas de espécies nativas, a ser programado pela PCU.'));
    if (o.obs) par.push(P(`Observações: ${o.obs}`));
    par.push(P('Após a execução, solicita-se a devolução deste processo com registro fotográfico (antes e depois) e a data de conclusão, para atualização do painel público de pedidos.'));
    return `${o.processo ? `Processo nº ${o.processo}\n` : ''}Interessado: ${s.nome} – ${s.unidade}
Assunto: Execução de serviço de arborização – ${p.num}

À ${o.setor || '[setor executante]'}${o.contrato ? ` (Contrato nº ${o.contrato})` : ''},

${par.join('\n\n')}

Atenciosamente,

${o.emissor || '[nome]'}
${o.cargo || '[cargo]'}
Prefeitura do Campus Universitário – PCU/UFAM`;
  }

  return Object.assign({ K, hoje, addDays, fmt, extenso, num, nextNum, TREE_DEF, normTree, newTreeAn, interf, edTxt, redeTxt, interfShort, riskIdx, suggest, evalTree, spName, decTxt, relTxt, genConclusao, genRecomendacoes, maxRisk, parecerTxt, acts, riskMaxActs, priIdx, servResumo, defaultsOS, despacho });
});
