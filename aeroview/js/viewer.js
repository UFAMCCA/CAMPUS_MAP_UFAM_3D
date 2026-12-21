(async () => {
  const cfg = window.AEROVIEW_CONFIG;
  const map = new maplibregl.Map({
    container:'map', style:cfg.mapStyle,
    center:cfg.initialCenter, zoom:cfg.initialZoom,
    pitch:cfg.initialPitch||0, bearing:cfg.initialBearing||0,
    attributionControl:false,
  });
  map.addControl(new maplibregl.AttributionControl({compact:true}),'bottom-right');
  LayerManager.init(map);
  LayerManager.fetchCatalog();
  UI.init({ onViewSwitch:switchView, onAddLayer:LayerManager.addLayer,
             getActiveLayers:LayerManager.getActiveLayers, onFilter:LayerManager.applyFilter });
  PointManager.init(map);
  window.AeroMap=map;
  if(window.ZonUI) ZonUI.init(map); if(window.PedUI) PedUI.init(map);

  map.on('mousemove',e=>{ const {lng,lat}=e.lngLat; document.getElementById('coordsDisplay').textContent=`${lat.toFixed(6)}°  /  ${lng.toFixed(6)}°`; });
  map.on('zoom',()=>{ document.getElementById('scaleInfo').textContent=`Zoom ${map.getZoom().toFixed(1)}`; });

  // Status
  (async()=>{ const dot=document.querySelector('.status-dot'),text=document.getElementById('statusText');
    try{const r=await fetch('/healthz',{signal:AbortSignal.timeout(3000)});const d=await r.json();
      if(dot)dot.className=d.ping==='pong'?'status-dot active':'status-dot error';
      if(text)text.textContent=d.ping==='pong'?'TiTiler online':'TiTiler offline';
    }catch{if(dot)dot.className='status-dot warn';if(text)text.textContent='Modo demo';}
  })();

  let activeMode='default';
  window._aeroviewIsDefaultMode=()=>activeMode==='default';
  window._aeroviewSetMode=m=>{activeMode=m;};
  window._aeroviewGetMode=()=>activeMode;

  // Click
  map.on('click',async e=>{
    if(activeMode!=='default') return;
    const{lng,lat}=e.lngLat;
    document.getElementById('popupBody').innerHTML=
      `<div class="popup-row"><span class="popup-key">Latitude</span><span class="popup-val">${lat.toFixed(6)}°</span></div>
       <div class="popup-row"><span class="popup-key">Longitude</span><span class="popup-val">${lng.toFixed(6)}°</span></div>
       <div class="popup-row"><span class="popup-key">Zoom</span><span class="popup-val">${map.getZoom().toFixed(2)}</span></div>`;
    const popup=document.getElementById('mapPopup'),el=document.getElementById('map');
    let px=e.point.x+14,py=e.point.y-14;
    if(px+210>el.offsetWidth)px=e.point.x-224;if(py+130>el.offsetHeight)py=e.point.y-144;
    popup.style.left=px+'px';popup.style.top=py+'px';popup.style.display='block';
    document.getElementById('popupCopyCoords').onclick=()=>{navigator.clipboard.writeText(`${lat.toFixed(6)}, ${lng.toFixed(6)}`);UI.toast('Coordenadas copiadas','success');};
    UI.updateInfoPanel(lng,lat,await LayerManager.queryPoint(lng,lat));
  });
  document.getElementById('popupClose')?.addEventListener('click',()=>document.getElementById('mapPopup').style.display='none');

  // Seleção
  let selStart=null;
  const selRect=document.getElementById('selectRect'),selBtn=document.getElementById('btnSelect');
  selBtn?.addEventListener('click',()=>{
    activeMode=activeMode==='select'?'default':'select';
    selBtn.classList.toggle('active',activeMode==='select');
    map.getCanvas().style.cursor=activeMode==='select'?'crosshair':'';
    if(activeMode!=='select')selRect.style.display='none';
  });
  map.on('mousedown',e=>{if(activeMode!=='select')return;e.preventDefault();selStart=e.point;Object.assign(selRect.style,{display:'block',left:e.point.x+'px',top:e.point.y+'px',width:'0',height:'0'});});
  map.on('mousemove',e=>{if(activeMode!=='select'||!selStart)return;const c=e.point;Object.assign(selRect.style,{left:Math.min(selStart.x,c.x)+'px',top:Math.min(selStart.y,c.y)+'px',width:Math.abs(c.x-selStart.x)+'px',height:Math.abs(c.y-selStart.y)+'px'});});
  map.on('mouseup',e=>{if(activeMode!=='select'||!selStart)return;selStart=null;setTimeout(()=>selRect.style.display='none',500);activeMode='default';selBtn.classList.remove('active');map.getCanvas().style.cursor='';});

  // ── MEDIÇÃO DE DISTÂNCIA ─────────────────────────────
  let measPts=[],measMarkers=[];
  const measBtn=document.getElementById('btnMeasure');
  measBtn?.addEventListener('click',()=>{
    activeMode=activeMode==='measure'?'default':'measure';
    measBtn.classList.toggle('active',activeMode==='measure');
    map.getCanvas().style.cursor=activeMode==='measure'?'crosshair':'';
    if(activeMode!=='measure'){measMarkers.forEach(m=>m.remove());measMarkers=[];measPts=[];}
    else UI.toast('Clique em dois pontos para medir distância');
  });
  map.on('click',e=>{
    if(activeMode!=='measure')return;
    measPts.push(e.lngLat);
    const dot=document.createElement('div');dot.style.cssText='width:10px;height:10px;border-radius:50%;background:var(--accent,#1a7f5a);border:2px solid #fff;';
    measMarkers.push(new maplibregl.Marker({element:dot}).setLngLat(e.lngLat).addTo(map));
    if(measPts.length===2){
      const R=6371000,a=measPts[0],b=measPts[1];
      const dLat=(b.lat-a.lat)*Math.PI/180,dLon=(b.lng-a.lng)*Math.PI/180;
      const s=Math.sin(dLat/2)**2+Math.cos(a.lat*Math.PI/180)*Math.cos(b.lat*Math.PI/180)*Math.sin(dLon/2)**2;
      const d=R*2*Math.asin(Math.sqrt(s));
      UI.toast(`Distância: ${d<1000?d.toFixed(1)+' m':(d/1000).toFixed(3)+' km'}`,'success');
      measMarkers.forEach(m=>m.remove());measMarkers=[];measPts=[];
      activeMode='default';measBtn.classList.remove('active');map.getCanvas().style.cursor='';
    }
  });

  // ── MEDIÇÃO DE ÁREA ──────────────────────────────────
  let areaPts=[], areaMarkers=[], areaLineId=null, areaFillId=null;

  function haversineM(a, b) {
    const R=6371000, dLat=(b.lat-a.lat)*Math.PI/180, dLon=(b.lng-a.lng)*Math.PI/180;
    const s=Math.sin(dLat/2)**2+Math.cos(a.lat*Math.PI/180)*Math.cos(b.lat*Math.PI/180)*Math.sin(dLon/2)**2;
    return R*2*Math.asin(Math.sqrt(s));
  }

  function polygonAreaM2(pts) {
    // Shoelace formula em coordenadas métricas aproximadas
    const lat0=pts[0].lat*Math.PI/180;
    const mPerDegLat=111320;
    const mPerDegLon=111320*Math.cos(lat0);
    const coords=pts.map(p=>[(p.lng-pts[0].lng)*mPerDegLon,(p.lat-pts[0].lat)*mPerDegLat]);
    let area=0;
    for(let i=0,j=coords.length-1;i<coords.length;j=i++){
      area+=(coords[j][0]+coords[i][0])*(coords[j][1]-coords[i][1]);
    }
    return Math.abs(area/2);
  }

  function updateAreaOnMap() {
    if(areaPts.length<2) return;
    const coords=areaPts.map(p=>[p.lng,p.lat]);
    const closed=[...coords,coords[0]];
    // Linha
    if(map.getSource('area-line-src')) {
      map.getSource('area-line-src').setData({type:'Feature',geometry:{type:'LineString',coordinates:closed}});
    } else {
      map.addSource('area-line-src',{type:'geojson',data:{type:'Feature',geometry:{type:'LineString',coordinates:closed}}});
      map.addLayer({id:'area-line',type:'line',source:'area-line-src',paint:{'line-color':'#ff6600','line-width':2,'line-dasharray':[2,1]}});
    }
    // Fill
    if(areaPts.length>=3) {
      const poly={type:'Feature',geometry:{type:'Polygon',coordinates:[[...coords,coords[0]]]}};
      if(map.getSource('area-fill-src')) {
        map.getSource('area-fill-src').setData(poly);
      } else {
        map.addSource('area-fill-src',{type:'geojson',data:poly});
        map.addLayer({id:'area-fill',type:'fill',source:'area-fill-src',paint:{'fill-color':'#ff6600','fill-opacity':0.15}});
      }
    }
  }

  function clearArea() {
    areaPts=[]; areaMarkers.forEach(m=>m.remove()); areaMarkers=[];
    ['area-line','area-fill'].forEach(id=>{ try{map.removeLayer(id);}catch(e){} });
    ['area-line-src','area-fill-src'].forEach(id=>{ try{map.removeSource(id);}catch(e){} });
  }

  window._aeroviewStartArea = () => {
    clearArea();
    activeMode='area';
    map.getCanvas().style.cursor='crosshair';
    document.getElementById('toolArea')?.classList.add('active-tool');
    UI.toast('Clique para marcar vértices. Duplo clique para fechar e calcular.');
  };

  map.on('click',e=>{
    if(activeMode!=='area') return;
    areaPts.push(e.lngLat);
    const dot=document.createElement('div');
    dot.style.cssText='width:9px;height:9px;border-radius:50%;background:#ff6600;border:2px solid #fff;cursor:pointer;';
    areaMarkers.push(new maplibregl.Marker({element:dot}).setLngLat(e.lngLat).addTo(map));
    updateAreaOnMap();
  });

  map.on('dblclick',e=>{
    if(activeMode!=='area') return;
    e.preventDefault();
    if(areaPts.length<3){UI.toast('Adicione pelo menos 3 pontos','error');return;}
    const area=polygonAreaM2(areaPts);
    const txt=area>10000?`${(area/10000).toFixed(4)} ha  (${(area/1000000).toFixed(6)} km²)`:`${area.toFixed(2)} m²`;
    document.getElementById('areaResult').textContent=txt;
    document.getElementById('areaResultBox').style.display='';
    UI.toast(`Área: ${txt}`,'success');
    activeMode='default';
    map.getCanvas().style.cursor='';
    document.getElementById('toolArea')?.classList.remove('active-tool');
  });

  // ── PERFIL DE ELEVAÇÃO ───────────────────────────────
  let profilePts=[], profileMarkers=[];

  window._aeroviewStartProfile = () => {
    profilePts=[]; profileMarkers.forEach(m=>m.remove()); profileMarkers=[];
    ['profile-line'].forEach(id=>{ try{map.removeLayer(id);}catch(e){} });
    ['profile-line-src'].forEach(id=>{ try{map.removeSource(id);}catch(e){} });
    activeMode='profile';
    map.getCanvas().style.cursor='crosshair';
    document.getElementById('toolProfile')?.classList.add('active-tool');
    document.getElementById('profileSection').style.display='';
    document.getElementById('profileCanvas').getContext('2d').clearRect(0,0,9999,9999);
    document.getElementById('profileStatus').textContent='Clique para definir o início e o fim do perfil (2 pontos).';
  };

  map.on('click',async e=>{
    if(activeMode!=='profile') return;
    profilePts.push(e.lngLat);
    const dot=document.createElement('div');
    dot.style.cssText='width:10px;height:10px;border-radius:50%;background:#3b9ddd;border:2px solid #fff;';
    profileMarkers.push(new maplibregl.Marker({element:dot}).setLngLat(e.lngLat).addTo(map));

    if(profilePts.length===2){
      // Desenha linha no mapa
      const coords=profilePts.map(p=>[p.lng,p.lat]);
      map.addSource('profile-line-src',{type:'geojson',data:{type:'Feature',geometry:{type:'LineString',coordinates:coords}}});
      map.addLayer({id:'profile-line',type:'line',source:'profile-line-src',paint:{'line-color':'#3b9ddd','line-width':2}});

      // Coleta pontos ao longo da linha via TiTiler /point
      activeMode='default';
      map.getCanvas().style.cursor='';
      document.getElementById('toolProfile')?.classList.remove('active-tool');
      document.getElementById('profileStatus').textContent='Carregando perfil...';

      const [a,b]=profilePts;
      const N=20;
      const elevs=[], dists=[];

      // Busca elevações em paralelo (muito mais rápido que sequencial)
      const promises = Array.from({length:N+1},(_,i)=>{
        const t=i/N;
        const lng=a.lng+(b.lng-a.lng)*t;
        const lat=a.lat+(b.lat-a.lat)*t;
        const d=haversineM(a,{lat,lng});
        dists.push(d);
        return LayerManager.queryPoint(lng,lat).then(res=>{
          let elev=null;
          for(const {layer,values} of Object.values(res)){
            if(['dem','dsm','terrain'].includes(layer.type)&&values?.length){elev=values[0];break;}
          }
          return elev;
        }).catch(()=>null);
      });

      const results = await Promise.all(promises);
      results.forEach(e=>elevs.push(e));

      drawProfileChart(dists,elevs);
      document.getElementById('profileStatus').textContent=`Perfil: ${(haversineM(a,b)/1000).toFixed(3)} km`;
    }
  });

  function drawProfileChart(dists, elevs) {
    const canvas=document.getElementById('profileCanvas');
    if(!canvas) return;
    const w=canvas.width=canvas.offsetWidth||280;
    const h=canvas.height=130;
    const ctx=canvas.getContext('2d');
    ctx.clearRect(0,0,w,h);

    const valid=elevs.filter(e=>e!=null);
    if(!valid.length){
      ctx.fillStyle='#999';ctx.font='12px sans-serif';
      ctx.fillText('Sem dados de elevação — adicione um DEM',10,60);return;
    }
    const mn=Math.min(...valid)-2, mx=Math.max(...valid)+2;
    const maxD=dists[dists.length-1];
    const pad={l:38,r:10,t:10,b:22};
    const cw=w-pad.l-pad.r, ch=h-pad.t-pad.b;
    const px=d=>(pad.l+d/maxD*cw);
    const py=v=>(pad.t+ch-(v-mn)/(mx-mn)*ch);

    // Grid
    ctx.strokeStyle='#e0e0e0';ctx.lineWidth=1;
    const steps=4;
    for(let i=0;i<=steps;i++){
      const v=mn+(mx-mn)*i/steps;
      const y=py(v);
      ctx.beginPath();ctx.moveTo(pad.l,y);ctx.lineTo(w-pad.r,y);ctx.stroke();
      ctx.fillStyle='#888';ctx.font='10px monospace';ctx.textAlign='right';
      ctx.fillText(v.toFixed(1)+'m',pad.l-3,y+3);
    }

    // Fill
    ctx.beginPath();
    let started=false;
    dists.forEach((d,i)=>{
      if(elevs[i]==null) return;
      if(!started){ctx.moveTo(px(d),py(elevs[i]));started=true;}
      else ctx.lineTo(px(d),py(elevs[i]));
    });
    ctx.lineTo(px(maxD),py(mn));ctx.lineTo(px(0),py(mn));ctx.closePath();
    ctx.fillStyle='rgba(26,127,90,0.15)';ctx.fill();

    // Line
    ctx.beginPath();started=false;
    ctx.strokeStyle='#1a7f5a';ctx.lineWidth=2;
    dists.forEach((d,i)=>{
      if(elevs[i]==null) return;
      if(!started){ctx.moveTo(px(d),py(elevs[i]));started=true;}
      else ctx.lineTo(px(d),py(elevs[i]));
    });
    ctx.stroke();

    // X axis
    ctx.fillStyle='#888';ctx.font='10px monospace';ctx.textAlign='center';
    [0,0.25,0.5,0.75,1].forEach(t=>{
      const d=maxD*t;
      ctx.fillText(d<1000?d.toFixed(0)+'m':(d/1000).toFixed(2)+'km',px(d),h-4);
    });
  }

  function goTo2D(){map.easeTo({pitch:0,bearing:0,duration:700});document.getElementById('viewOverlay').style.display='none';document.querySelectorAll('.view-btn').forEach(b=>b.classList.toggle('active',b.dataset.view==='2d'));}
  function switchView(v){
    const overlay=document.getElementById('viewOverlay'),msg=document.getElementById('overlayMsg'),code=document.getElementById('overlayCode');
    if(v==='2d'){goTo2D();return;}
    if(v==='3d'){map.easeTo({pitch:55,bearing:-20,duration:700});msg.textContent='Modo 3D — adicione um DEM via "+ Adicionar → DEM Terreno 3D" para relevo real.';code.textContent='Formato: GeoTIFF COG, 1 banda, Float32, EPSG:4326\nO server.py converte automaticamente.';}
    if(v==='pc'){map.easeTo({pitch:45,duration:700});msg.textContent='Nuvem de pontos via COPC.';code.textContent='';}
    overlay.style.display='flex';
    ['overlayBack','overlayDocs'].forEach(id=>{const el=document.getElementById(id);if(!el)return;const clone=el.cloneNode(true);el.parentNode.replaceChild(clone,el);clone.addEventListener('click',id==='overlayBack'?goTo2D:()=>overlay.style.display='none');});
  }

  document.getElementById('btnZoomIn')?.addEventListener('click',()=>map.zoomIn());
  document.getElementById('btnZoomOut')?.addEventListener('click',()=>map.zoomOut());
  document.getElementById('btnFullscreen')?.addEventListener('click',()=>{document.fullscreenElement?document.exitFullscreen():document.getElementById('app').requestFullscreen?.();});
  document.getElementById('btnResetView')?.addEventListener('click',()=>{
    map.easeTo({center:cfg.initialCenter,zoom:cfg.initialZoom,pitch:0,bearing:0,duration:800});
    map.setTerrain(null);
    document.querySelectorAll('.view-btn').forEach(b=>b.classList.toggle('active',b.dataset.view==='2d'));
    document.getElementById('viewOverlay').style.display='none';
    UI.toast('Vista inicial restaurada');
  });

  document.getElementById('searchInput')?.addEventListener('keydown',async e=>{
    if(e.key!=='Enter')return;const q=e.target.value.trim();if(!q)return;
    const m=q.match(/^(-?\d+\.?\d*)\s*[,;]\s*(-?\d+\.?\d*)$/);
    if(m){map.flyTo({center:[+m[2],+m[1]],zoom:17,duration:1000});e.target.value='';return;}
    try{const r=await fetch(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&limit=1`);const d=await r.json();
      if(d.length){map.flyTo({center:[+d[0].lon,+d[0].lat],zoom:16,duration:1000});e.target.value='';}else UI.toast('Local não encontrado','error');
    }catch{UI.toast('Erro na busca','error');}
  });

  document.getElementById('btnEmbed')?.addEventListener('click',()=>{document.getElementById('embedModal').style.display='flex';});
  console.log('%cAeroView ✓','color:#1a7f5a;font-weight:bold;font-size:14px');
})();
