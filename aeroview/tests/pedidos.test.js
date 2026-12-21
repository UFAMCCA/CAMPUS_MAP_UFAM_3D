const P = require('../js/pedidos-core.js'); const K = P.K; let f = 0;
const ok = (c, m) => { console.log(c ? '  ok  ' : '  FALHA', m); if (!c) f++; };
const t0 = () => { const t = P.TREE_DEF ? JSON.parse(JSON.stringify(P.TREE_DEF)) : {}; return P.normTree(t) || t; };
// matriz de risco: falha iminente + alvo constante + consequência severa => Extremo
let t = t0(); t.pf = K.PF[K.PF.length - 1]; t.alvo = K.ALVO[K.ALVO.length - 1]; t.cons = K.CONS[K.CONS.length - 1]; t.altura = '10'; P.evalTree(t);
ok(t.risco === K.RISK[K.RISK.length - 1], 'falha máx × alvo máx × consequência máx = ' + t.risco);
// baixo
t = t0(); t.pf = K.PF[0]; t.alvo = K.ALVO[0]; t.cons = K.CONS[0]; P.evalTree(t); ok(t.risco === K.RISK[0], 'mínimos = ' + t.risco);
// E0: edificação dentro do raio de queda eleva consequência mínima
t = t0(); t.altura = '12'; t.ed_dist = '5'; const r = P.evalTree(t); ok(K.CONS.indexOf(t.cons) >= 1 && r.I.cmin >= 1, 'E0 eleva consequência mínima (' + t.cons + ')');
// edificação fora do raio: sem efeito
t = t0(); t.altura = '5'; t.ed_dist = '30'; ok(P.evalTree(t).I.cmin === 0, 'edificação fora do raio não altera');
// R0: rede de média tensão dentro do raio => Severa
t = t0(); t.altura = '10'; t.rede_tipo = 'Média tensão'; t.rede_hdist = '4'; P.evalTree(t); ok(t.cons === K.CONS[K.CONS.length - 1], 'R0 média/alta tensão => ' + t.cons);
// prazos e numeração
ok(P.nextNum({ seq: {} }, 'P').startsWith('0001/'), 'numeração sequencial'); const db = { seq: {} }; P.nextNum(db, 'P'); ok(P.nextNum(db, 'P').startsWith('0002/'), 'incrementa');
ok(P.addDays(0) === P.hoje(), 'addDays(0)=hoje'); ok(K.PRI.length === 4, '4 prioridades');
ok(K.REGRAS.length >= 10 && K.REGRAS_CONS.length >= 2, 'regras documentadas');
console.log(f ? 'FALHAS: ' + f : 'tudo certo'); process.exit(f ? 1 : 0);
