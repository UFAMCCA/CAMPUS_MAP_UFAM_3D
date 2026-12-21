const assert=require('assert');const C=require('../js/zoneamento-core.js');
// origem local; helper: metros → lon/lat
const lat0=-3.0969,lon0=-59.9731,pr=C.mkProj(lat0,lon0);const ll=(x,y)=>pr.inv([x,y]);
const pt=(x,y,props)=>({type:'Feature',properties:props,geometry:{type:'Point',coordinates:ll(x,y)}});
const ln=(a,props)=>({type:'Feature',properties:props,geometry:{type:'LineString',coordinates:a.map(p=>ll(...p))}});
const pg=(a,props)=>({type:'Feature',properties:props,geometry:{type:'Polygon',coordinates:[a.concat([a[0]]).map(p=>ll(...p))]}});
const FC=f=>({type:'FeatureCollection',features:f});
let n=0;const t=(name,fn)=>{fn();n++;console.log('ok',name)};
const near=(a,b,e,m)=>assert.ok(Math.abs(a-b)<=e,(m||'')+' esperado '+b+' obtido '+a);

const data={
 arvores:FC([
  pt(0,0,{id:'A1',especie:'Mangifera indica',altura_m:15,dap_cm:60,copa_diam_m:10,raiz_tipo:'pivotante',saude:'boa'}),     // sob rede aérea a 2m
  pt(30,0,{id:'A2',especie:'Ficus benjamina',altura_m:12,dap_cm:50,copa_diam_m:8,raiz_tipo:'agressiva',saude:'regular',raiz_aflorada:true}), // perto tubo e calçada
  pt(100,100,{id:'A3',altura_m:5,dap_cm:10,copa_diam_m:3,saude:'morta'}),
  pt(200,0,{id:'A4',especie:'Handroanthus',altura_m:6,dap_cm:12,copa_diam_m:3,raiz_tipo:'pivotante',saude:'boa',ultima_poda:'2026-01-10'}),
  pt(52,3,{id:'A5',altura_m:8,dap_cm:20,copa_diam_m:4,saude:'boa'}) // 2m da edificação (x 54..)
 ]),
 infra:FC([
  ln([[-50,2],[50,2]],{id:'R1',tipo:'rede_eletrica',subtipo:'aerea',nome:'Rede BT'}),
  ln([[30,5],[30,50]],{id:'T1',tipo:'tubulacao',subtipo:'drenagem',nome:'Galeria'}),
  ln([[20,-3],[40,-3]],{id:'C1',tipo:'calcada'})
 ]),
 edificacoes:FC([pg([[54,0],[64,0],[64,10],[54,10]],{id:'E1',nome:'Bloco X',altura_m:9})]),
 obras:FC([pg([[25,-10],[35,-10],[35,10],[25,10]],{id:'O1',nome:'Obra teste'}),pg([[150,150],[160,150],[160,160],[150,160]],{id:'O2'})]),
 zonas:FC([pg([[-60,-20],[70,-20],[70,60],[-60,60]],{id:'Z1',nome:'Zona A'})])
};
const ctx=C.prepare(data);const an=C.analyzeAllTrees(ctx);

t('geometria: área/perímetro/dist',()=>{
  const P=C.parts({type:'Polygon',coordinates:[[ll(0,0),ll(10,0),ll(10,20),ll(0,20),ll(0,0)]]},pr);
  near(C.polyArea(P.polys[0]),200,0.5);near(C.ringLen(P.polys[0][0]),60,0.5);
  const Q=C.parts({type:'Point',coordinates:ll(15,5)},pr);near(C.distGeom(Q,P),5,0.05);
  const I=C.parts({type:'Point',coordinates:ll(5,5)},pr);assert.strictEqual(C.distGeom(I,P),0);
  const L=C.parts({type:'LineString',coordinates:[ll(-5,10),ll(15,10)]},pr);assert.strictEqual(C.distGeom(L,P),0);
  near(C.lineLenInPolys(L.lines,P.polys),10,0.05);
});
t('raiz estimada = DAP×0.12×mult',()=>{near(C.estimateRootRadius({dap_cm:60,raiz_tipo:'pivotante'},C.DEFAULTS),60*0.12*0.8,1e-6);near(C.estimateRootRadius({dap_cm:50,raiz_tipo:'agressiva'},C.DEFAULTS),9,1e-6);});
t('A1: conflito alta com rede aérea (copa 5m, rede a 2m)',()=>{const a=an.A1;const c=a.conflitos.find(x=>x.tipo==='rede_aerea');assert.ok(c);assert.strictEqual(c.sev,'alta');near(c.dist,2,0.05);assert.strictEqual(a.recomendacao.acao,'poda_seguranca')});
t('A2: tubulação, calçada (aflorada) e rede aérea',()=>{const a=an.A2;const tp=a.conflitos.map(c=>c.tipo);assert.ok(tp.includes('tubulacao'));assert.ok(tp.includes('calcada'));assert.strictEqual(a.conflitos.find(c=>c.tipo==='calcada').sev,'alta');near(a.proxima.tubulacao.dist,5,0.05);});
t('A3 morta → remoção urgente 30d',()=>{const r=an.A3.recomendacao;assert.strictEqual(r.acao,'remocao');assert.strictEqual(r.prazoDias,30);assert.ok(an.A3.risco>=45)});
t('A5: violação de afastamento com edificação',()=>{const c=an.A5.conflitos.find(x=>x.tipo==='edificacao');assert.ok(c);near(c.dist,2,0.1);near(c.limite,3,1e-9)});
t('A4 sem conflitos, risco baixo',()=>{assert.strictEqual(an.A4.conflitos.length,0);assert.strictEqual(an.A4.classe,'baixo')});
t('edificação: área, distância mínima e violações',()=>{const b=C.analyzeBuilding(ctx,ctx.edif[0]);near(b.area,100,0.5);near(b.perimetro,40,0.5);assert.strictEqual(b.minima.arvore,'A5');near(b.minima.dist,2,0.1);assert.strictEqual(b.status,'violacao');assert.ok(b.violacoes.some(v=>v.arvore==='A5'))});
t('obra O1: rede, tubulação, calçada, árvore dentro (A2) e prioridade',()=>{const o=C.analyzeObra(ctx,ctx.obras[0]);const tp=o.conflitos.map(c=>c.tipo);['rede_aerea','tubulacao','calcada','arvore_dentro'].forEach(k=>assert.ok(tp.includes(k),k));near(o.area,200,0.5);assert.strictEqual(o.supressao,1);assert.strictEqual(o.mudas,2);assert.ok(['critica','alta'].includes(o.prioridade),o.prioridade+' '+o.score);assert.ok(o.recomendacoes.length>=3)});
t('obra O2 isolada → baixa',()=>{const o=C.analyzeObra(ctx,ctx.obras[1]);assert.strictEqual(o.conflitos.length,0);assert.strictEqual(o.prioridade,'baixa')});
t('zona: métricas, comprimentos, ocupação, diretrizes',()=>{const z=C.analyzeZona(ctx,ctx.zonas[0],an);assert.strictEqual(z.nArvores,3);near(z.area,130*80,5);near(z.comprimentos.rede_aerea,100,0.5);near(z.comprimentos.drenagem,45,0.5);near(z.areaConstruida,100,0.5);assert.strictEqual(z.nEdificacoes,1);assert.ok(z.incompatibilidades.arb_infra>=2);assert.ok(z.diretrizes.length>=3);assert.ok(['critica','alta','media','baixa'].includes(z.classe));assert.strictEqual(z.obras,1)});
t('calendário: ordenação, remoção urgente, janela de poda jul–out',()=>{
  const cal=C.buildCalendar(ctx,an,'2026-12-14',60);assert.ok(cal.length>=5);
  for(let i=1;i<cal.length;i++)assert.ok(cal[i-1].data<=cal[i].data);
  const a3=cal.find(i=>i.arvore==='A3');assert.strictEqual(a3.data,'2027-01-13');
  const a4=cal.find(i=>i.arvore==='A4');const m=+a4.data.slice(5,7);assert.ok(m>=7&&m<=10,a4.data);
  assert.strictEqual(C.snapToWindow(new Date('2026-12-20T00:00:00Z'),C.DEFAULTS).toISOString().slice(0,10),'2027-07-01');
  assert.strictEqual(C.snapToWindow(new Date('2027-03-02T00:00:00Z'),C.DEFAULTS).toISOString().slice(0,10),'2027-07-01');
  assert.ok(C.calendarCSV(cal).split('\r\n').length===cal.length+1);
  const ics=C.calendarICS(cal);assert.ok(ics.startsWith('BEGIN:VCALENDAR')&&ics.includes('END:VCALENDAR'));assert.strictEqual((ics.match(/BEGIN:VEVENT/g)||[]).length,cal.length);
});
t('resumo global',()=>{const s=C.summary(ctx,an);assert.strictEqual(s.nArvores,5);near(s.areaConstruida,100,0.5);near(s.comprimentos.rede_aerea,100,0.5);near(s.comprimentos.drenagem,45,0.5);assert.strictEqual(s.nObras,2)});
t('círculo de copa tem raio correto',()=>{const r=C.circlePoly(lon0,lat0,5,64);const P=C.parts({type:'Polygon',coordinates:[r]},pr);near(C.polyArea(P.polys[0]),Math.PI*25,1)});
t('sugestão de áreas: agrupa árvores em conflito e gera polígono que as contém',()=>{
  const d2={arvores:FC([0,8,16,24].map((x,i)=>pt(x,0,{id:'S'+i,altura_m:15,dap_cm:50,copa_diam_m:10,saude:'boa'})).concat([pt(300,300,{id:'FAR',altura_m:3,dap_cm:5,copa_diam_m:2,saude:'boa'}),pt(120,0,{id:'X1',altura_m:15,dap_cm:50,copa_diam_m:10,saude:'boa'})])),
    infra:FC([ln([[-50,2],[200,2]],{id:'R',tipo:'rede_eletrica',subtipo:'aerea'})])};
  const c=C.prepare(d2),a=C.analyzeAllTrees(c),z=C.suggestZones(c,a);
  assert.strictEqual(z.length,1,'um agrupamento (X1 está a 96 m, FAR sem conflito)');assert.deepStrictEqual(z[0].ids.sort(),['S0','S1','S2','S3']);assert.strictEqual(z[0].principal,'rede_aerea');
  const P=C.parts(z[0].geometry,c.proj);c.arv.filter(t=>z[0].ids.includes(t.id)).forEach(t=>assert.ok(C.inPolys(t.xy,P.polys),t.id+' dentro'));
  assert.deepStrictEqual(C.suggestZones(C.prepare({}),{}),[]);
});
t('pavimentos: área de piso e pendências de preenchimento',()=>{
  const d3=JSON.parse(JSON.stringify(data));d3.edificacoes.features[0].properties.pavimentos=3;
  const c3=C.prepare(d3),a3=C.analyzeAllTrees(c3),b=C.analyzeBuilding(c3,c3.edif[0]);
  near(b.areaPiso,300,1);assert.strictEqual(b.pavimentos,3);assert.ok(b.pavInformado);
  const s3=C.summary(c3,a3);near(s3.areaPiso,300,1);near(s3.areaConstruida,100,0.5);assert.strictEqual(s3.edifSemPav,0);
  const s0=C.summary(ctx,an);assert.strictEqual(s0.edifSemPav,1);near(s0.areaPiso,100,0.5);
  assert.strictEqual(s0.semAtributo.especie,2);assert.strictEqual(s0.semAtributo.saude,0);assert.strictEqual(s0.semAtributo.raiz_tipo,2);
  near(C.analyzeZona(c3,c3.zonas[0],a3).areaPiso,300,1);
});
t('dados vazios não quebram',()=>{const c=C.prepare({});const a=C.analyzeAllTrees(c);assert.deepStrictEqual(a,{});assert.strictEqual(C.summary(c,a).nArvores,0);assert.deepStrictEqual(C.buildCalendar(c,a,'2026-12-14'),[])});
console.log('\n'+n+' testes passaram');
