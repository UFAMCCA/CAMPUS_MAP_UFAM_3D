const LayerManager = (() => {
  const cfg = window.AEROVIEW_CONFIG;
  let map = null, layers = [];

  function init(m) {
    map = m;
    layers = JSON.parse(JSON.stringify(cfg.defaultLayers));
    renderSidebar();
    const addAll = () => layers.forEach(l => addToMap(l));
    if (map.isStyleLoaded()) addAll(); else map.once('load', addAll);
  }

  function buildUrl(layer) {
    if (layer.xyzUrl) return layer.xyzUrl;
    if (!layer.cogUrl) return null;
    const p = new URLSearchParams({ url: layer.cogUrl });
    if (layer.bands)    layer.bands.split(',').forEach(b => p.append('bidx', b.trim()));
    if (layer.rescale)  p.set('rescale', layer.rescale);
    if (layer.colormap) p.set('colormap_name', layer.colormap);
    return `/cog/tiles/WebMercatorQuad/{z}/{x}/{y}.png?${p}`;
  }

  function addToMap(layer) {
    if (!map || layer.type === 'base') return;
    let pronto = false; try { pronto = !!map.getStyle(); } catch (e) { /* estilo ainda não carregado */ }
    if (!pronto) { map.once('load', () => addToMap(layer)); return; }   // isStyleLoaded() fica falso enquanto tiles carregam; getStyle() basta para adicionar fontes/camadas
    try {
      if (['ortho','dem','dsm','ndvi'].includes(layer.type)) addRasterLayer(layer);
      else if (layer.type === 'vector')    addVectorLayer(layer).catch(e => console.error(e));
      else if (layer.type === 'terrain')   addTerrainLayer(layer);
      else if (layer.type === 'mapillary') addMapillaryLayer(layer);
    } catch(e) { console.error('addToMap', layer.id, e.message); }
  }

  // ── RASTER ──
  function addRasterLayer(layer) {
    const url = buildUrl(layer); if (!url) return;
    console.log('AeroView addRasterLayer:', layer.id, 'enabled='+layer.enabled, url.slice(0,60));
    try {
      if (map.getSource(layer.id)) {
        map.getSource(layer.id).setTiles([url]);
      } else {
        map.addSource(layer.id, { type:'raster', tiles:[url], tileSize:256, attribution:layer.attribution||'' });
      }
      if (!map.getLayer(layer.id)) {
        const before = map.getStyle().layers.find(l=>l.type==='symbol'&&l.layout?.['text-field'])?.id;
        map.addLayer({ id:layer.id, type:'raster', source:layer.id,
          paint:{'raster-opacity': layer.enabled ? layer.opacity : 0} }, before);
      }
    } catch(e) { console.error('addRasterLayer:', layer.id, e.message); }
  }

  // ── TERRAIN 3D ──
  // AWS Open Data Terrarium (global, gratuito) para o relevo 3D
  // DEM local é usado apenas para visualização colorida 2D
  function addTerrainLayer(layer) {
    const exag = layer.exaggeration || cfg.terrainExaggeration || 1.5;
    const srcId = layer.id + '-terrain';
    try {
      // Terreno 3D via AWS (sem erros de encoding de float32 local)
      if (!map.getSource(srcId)) {
        map.addSource(srcId, {
          type: 'raster-dem',
          tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
          tileSize: 256, encoding: 'terrarium',
          attribution: '© AWS Terrain / Mapzen',
        });
      }
      if (layer.enabled) map.setTerrain({ source: srcId, exaggeration: exag });
      else map.setTerrain(null);

      // Visualização colorida do DEM local (opcional)
      if (layer.cogUrl) {
        const fileMatch = layer.cogUrl.match(/\/dados\/(.+)$/);
        const fileRef = fileMatch
          ? `${location.origin}/dados/${fileMatch[1]}`
          : layer.cogUrl;
        const nodata = layer.nodata || '-32767';
        const vizId = srcId + '-viz';
        if (!map.getSource(vizId)) {
          const p = new URLSearchParams({ url: fileRef, colormap_name: 'terrain', nodata });
          p.append('bidx', '1');
          map.addSource(vizId, { type: 'raster', tiles: [`/cog/tiles/WebMercatorQuad/{z}/{x}/{y}.png?${p}`], tileSize: 256 });
          const before = map.getStyle().layers.find(l => l.type === 'symbol')?.id;
          map.addLayer({ id: vizId, type: 'raster', source: vizId, paint: { 'raster-opacity': layer.enabled ? 0.5 : 0 } }, before);
        }
        if (map.getLayer(vizId))
          map.setPaintProperty(vizId, 'raster-opacity', layer.enabled ? 0.5 : 0);
      }
    } catch(e) { console.error('terrain:', e.message); }
  }

  // ── MAPILLARY ──
  let mlyPopup = null, mlyTimer = null;

  function addMapillaryLayer(layer) {
    const token = layer.accessToken || 'MLY|4381947571948295|d0be0f5f5e0b3c8de7b69e9b38e0f8a1';
    const since = new Date('2025-01-01').getTime(); // ms

    // Adiciona diagnóstico no console
    console.log('AeroView Mapillary: iniciando com token', token ? '✓' : '✗ (sem token)');

    const tilesUrl = `https://tiles.mapillary.com/maps/vtp/mly1_public/2/{z}/{x}/{y}?access_token=${token}`;

    if (!map.getSource('mly-src')) {
      map.addSource('mly-src', {
        type: 'vector',
        tiles: [tilesUrl],
        minzoom: 6,
        maxzoom: 14,
        attribution: '© <a href="https://www.mapillary.com">Mapillary</a>'
      });
      console.log('AeroView Mapillary: source adicionada', tilesUrl.slice(0, 80));
    }

    if (!map.getLayer('mly-pts')) {
      map.addLayer({
        id: 'mly-pts',
        type: 'circle',
        source: 'mly-src',
        'source-layer': 'image',
        filter: ['>=', ['get', 'captured_at'], since],
        paint: {
          'circle-color': '#1AA260',
          'circle-radius': ['interpolate',['linear'],['zoom'], 6,2, 14,8],
          'circle-stroke-width': 1.5,
          'circle-stroke-color': '#fff',
          'circle-opacity': layer.opacity || 1,
        },
      });
      console.log('AeroView Mapillary: layer adicionada');
    }

    // Verifica se tiles estão carregando
    map.on('sourcedata', e => {
      if (e.sourceId === 'mly-src' && e.isSourceLoaded) {
        const features = map.querySourceFeatures('mly-src', { sourceLayer: 'image' });
        console.log(`AeroView Mapillary: ${features.length} features visíveis no viewport atual`);
      }
    });

    map.on('mouseenter', 'mly-pts', async e => {
      map.getCanvas().style.cursor = 'pointer';
      if (!e.features?.length) return;
      const id = e.features[0].properties.id; if (!id) return;
      clearTimeout(mlyTimer);
      mlyTimer = setTimeout(async () => {
        try {
          const r = await fetch(`https://graph.mapillary.com/${id}?fields=thumb_256_url,captured_at,creator&access_token=${token}`);
          const d = await r.json();
          const date = d.captured_at ? new Date(d.captured_at).toLocaleDateString('pt-BR') : '';
          const html = `<div style="width:210px">
            <div style="font-size:11px;font-weight:600;margin-bottom:5px">📷 Mapillary ${date?'— '+date:''}</div>
            ${d.thumb_256_url ? `<img src="${d.thumb_256_url}" style="width:100%;border-radius:4px;display:block;margin-bottom:4px">` : ''}
            <div style="font-size:10px;color:#1AA260">Clique para abrir no Mapillary</div>
          </div>`;
          if (mlyPopup) mlyPopup.remove();
          mlyPopup = new maplibregl.Popup({ closeButton:false, maxWidth:'230px', offset:10 })
            .setLngLat(e.lngLat).setHTML(html).addTo(map);
        } catch(err) { console.warn('Mapillary preview:', err.message); }
      }, 300);
    });

    map.on('mouseleave', 'mly-pts', () => {
      map.getCanvas().style.cursor = '';
      clearTimeout(mlyTimer);
      setTimeout(() => { if (mlyPopup) { mlyPopup.remove(); mlyPopup = null; } }, 400);
    });

    map.on('click', 'mly-pts', e => {
      if (!e.features?.length) return;
      const id = e.features[0].properties.id;
      if (id) window.open(`https://www.mapillary.com/app/?pKey=${id}&focus=photo`, '_blank');
    });
  }

  // ── VECTOR ──
  function firstCoord(c) {
    if (!Array.isArray(c)) return null;
    return typeof c[0]==='number' ? c : firstCoord(c[0]);
  }
  function swapCoords(c) {
    if (!Array.isArray(c)) return c;
    if (typeof c[0]==='number'&&typeof c[1]==='number')
      return c.length>2?[c[1],c[0],c[2]]:[c[1],c[0]];
    return c.map(swapCoords);
  }
  function normalizeGeoJSON(raw) {
    let g = JSON.parse(JSON.stringify(raw));
    delete g.crs; delete g.name;
    if (g.type==='Feature') g={type:'FeatureCollection',features:[g]};
    else if (g.type!=='FeatureCollection') g={type:'FeatureCollection',features:[{type:'Feature',geometry:g,properties:{}}]};
    g.features=(g.features||[]).filter(f=>f?.geometry?.type&&f?.geometry?.coordinates).map(f=>{delete f.crs;return f;});
    if (!g.features.length) return g;
    const s=firstCoord(g.features[0].geometry.coordinates);
    if (s && (Math.abs(s[0])>180||(Math.abs(s[0])<=90&&Math.abs(s[1])>90)))
      g.features=g.features.map(f=>({...f,geometry:{...f.geometry,coordinates:swapCoords(f.geometry.coordinates)}}));
    return g;
  }
  async function toWGS84(raw, crs) {
    let g = normalizeGeoJSON(raw);
    if (!g.features.length||!crs||crs==='auto'||crs==='EPSG:4326'||crs==='EPSG:4674') return g;
    if (!window.proj4) return g;
    const DEFS = {
      'EPSG:31974':'+proj=utm +zone=20 +south +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs',
      'EPSG:31975':'+proj=utm +zone=21 +south +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs',
      'EPSG:31976':'+proj=utm +zone=22 +south +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs',
      'EPSG:31977':'+proj=utm +zone=23 +south +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs',
      'EPSG:32720':'+proj=utm +zone=20 +south +datum=WGS84 +units=m +no_defs',
      'EPSG:32721':'+proj=utm +zone=21 +south +datum=WGS84 +units=m +no_defs',
      'EPSG:32722':'+proj=utm +zone=22 +south +datum=WGS84 +units=m +no_defs',
      'EPSG:32723':'+proj=utm +zone=23 +south +datum=WGS84 +units=m +no_defs',
    };
    if (!proj4.defs(crs)) {
      if (DEFS[crs]) proj4.defs(crs, DEFS[crs]);
      else try { const r=await fetch(`https://epsg.io/${crs.replace('EPSG:','')}.proj4`); if(r.ok) proj4.defs(crs,(await r.text()).trim()); } catch{return g;}
    }
    proj4.defs('EPSG:4326','+proj=longlat +datum=WGS84 +no_defs');
    const conv = c => {
      if (!Array.isArray(c)) return c;
      if (typeof c[0]==='number'&&typeof c[1]==='number')
        try { const [lon,lat]=proj4(crs,'EPSG:4326',[c[0],c[1]]); return c.length>2?[lon,lat,c[2]]:[lon,lat]; } catch{return c;}
      return c.map(conv);
    };
    g.features=g.features.map(f=>({...f,geometry:{...f.geometry,coordinates:conv(f.geometry.coordinates)}}));
    return g;
  }

  async function addVectorLayer(layer) {
    let raw = layer.geojsonData;
    if (!raw) {
      const url = layer.geojsonUrl||layer.wfsUrl; if(!url) return;
      try { const r=await fetch(url); if(!r.ok) throw new Error('HTTP '+r.status); raw=await r.json(); }
      catch(e) { try { raw=(await fetch('https://corsproxy.io/?'+encodeURIComponent(url))).then(r=>r.json()); } catch{return;} }
    }
    const geojson = await toWGS84(raw, layer.sourceCrs||'auto');
    if (!geojson.features.length) return;
    const color = layer.color||'#1a7f5a';
    if (map.getSource(layer.id)) map.getSource(layer.id).setData(geojson);
    else map.addSource(layer.id,{type:'geojson',data:geojson,generateId:true});
    [['fill','fill',{'fill-color':color,'fill-opacity':layer.enabled?0.2:0}],
     ['line','line',{'line-color':color,'line-width':2,'line-opacity':layer.enabled?1:0}],
     ['circle','circle',{'circle-color':color,'circle-radius':6,'circle-stroke-width':2,'circle-stroke-color':'#fff','circle-opacity':layer.enabled?1:0}]
    ].forEach(([sfx,type,paint])=>{
      if(!map.getLayer(layer.id+'-'+sfx))
        map.addLayer({id:layer.id+'-'+sfx,type,source:layer.id,paint});
    });
    // fitBounds
    const pts=geojson.features.flatMap(f=>{const c=[];const v=cc=>{if(!Array.isArray(cc))return;typeof cc[0]==='number'?c.push(cc):cc.forEach(v);};v(f.geometry.coordinates);return c;});
    if (pts.length) {
      const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]);
      const [[x0,y0],[x1,y1]]=[[Math.min(...xs),Math.min(...ys)],[Math.max(...xs),Math.max(...ys)]];
      if(y0>=-90&&y1<=90&&x0>=-180&&x1<=180)
        map.fitBounds([[x0,y0],[x1,y1]],{padding:60,duration:900,maxZoom:18});
    }
    [layer.id+'-fill',layer.id+'-circle',layer.id+'-line'].forEach(lid=>{
      map.on('click',lid,e=>{
        if(!e.features?.length) return;
        const props=e.features[0].properties||{};
        const rows=Object.entries(props).filter(([,v])=>v!=null&&v!=='').slice(0,12)
          .map(([k,v])=>`<div class="popup-row"><span class="popup-key">${k}</span><span class="popup-val">${String(v).slice(0,80)}</span></div>`).join('')||'<div style="font-size:11px;color:var(--text-muted)">(sem atributos)</div>';
        document.getElementById('popupBody').innerHTML=rows;
        document.getElementById('mapPopup').style.display='block';
        const el=document.getElementById('map');
        let x=e.point.x+14,y=e.point.y-14;
        if(x+220>el.offsetWidth)x=e.point.x-234;if(y+200>el.offsetHeight)y=e.point.y-214;
        const p=document.getElementById('mapPopup');p.style.left=x+'px';p.style.top=y+'px';
        e.originalEvent?.stopPropagation();
      });
      map.on('mouseenter',lid,()=>{map.getCanvas().style.cursor='pointer';});
      map.on('mouseleave',lid,()=>{map.getCanvas().style.cursor='';});
    });
  }

  // ── SIDEBAR ──
  function renderSidebar() {
    const grp={raster:['ortho','dem','dsm','ndvi'],pointcloud:['pointcloud'],vector:['vector','mapillary','terrain'],base:['base']};
    for(const [g,types] of Object.entries(grp)){
      const el=document.getElementById(g+'-layers'); if(!el) continue;
      el.innerHTML='';
      layers.filter(l=>types.includes(l.type)).forEach(l=>el.appendChild(buildItem(l)));
    }
    const sel=document.getElementById('filterLayerSelect');
    if(sel) sel.innerHTML=layers.map(l=>`<option value="${l.id}">${l.name}</option>`).join('');
  }

  function buildItem(layer) {
    const wrap=document.createElement('div');
    const sw=layer.swatch?.startsWith('linear')?`background:${layer.swatch}`:`background:${layer.swatch||'#888'}`;
    wrap.innerHTML=`
      <div class="layer-item">
        <div class="layer-toggle ${layer.enabled?'on':''}" data-id="${layer.id}"></div>
        <div class="layer-swatch" style="${sw}"></div>
        <span class="layer-name">${layer.name}</span>
        <span class="layer-badge">${layer.badge||''}</span>
      </div>
      <div class="layer-controls">
        <div class="control-row">
          <span class="control-label">Opac.</span>
          <input type="range" min="0" max="100" value="${Math.round(layer.opacity*100)}" data-id="${layer.id}" data-ctrl="opacity">
          <span class="control-val" data-out="${layer.id}-opacity">${Math.round(layer.opacity*100)}%</span>
        </div>
        ${layer.type==='terrain'?`<div class="control-row">
          <span class="control-label">Exag.</span>
          <input type="range" min="1" max="10" step="0.5" value="${layer.exaggeration||1.5}" data-ctrl="exaggeration">
          <span class="control-val" data-out="${layer.id}-exag">${(layer.exaggeration||1.5).toFixed(1)}×</span>
        </div>`:''}
        ${(layer.type==='dem'||layer.type==='dsm')?`<div class="control-row"><span class="control-label">Cores</span>
          <select data-ctrl="colormap" style="flex:1;font-size:11px;padding:3px 6px;background:var(--bg);border:1px solid var(--border2);border-radius:4px;color:var(--text)">
            ${cfg.colormaps.map(c=>`<option value="${c.value}" ${c.value===layer.colormap?'selected':''}>${c.label}</option>`).join('')}
          </select></div>`:''}
      </div>`;
    wrap.querySelector('.layer-toggle').addEventListener('click',()=>toggleLayer(layer.id));
    if(layer.bounds){const nm=wrap.querySelector('.layer-name');nm.style.cursor='pointer';nm.title='Clique para ir até esta camada';nm.addEventListener('click',()=>map.fitBounds([[layer.bounds[0],layer.bounds[1]],[layer.bounds[2],layer.bounds[3]]],{padding:40,duration:600}));}
    wrap.querySelector('input[data-ctrl="opacity"]')?.addEventListener('input',e=>{
      setOpacity(layer.id,parseInt(e.target.value)/100);
      wrap.querySelector(`[data-out="${layer.id}-opacity"]`).textContent=e.target.value+'%';
    });
    wrap.querySelector('input[data-ctrl="exaggeration"]')?.addEventListener('input',e=>{
      const v=parseFloat(e.target.value);
      wrap.querySelector(`[data-out="${layer.id}-exag"]`).textContent=v.toFixed(1)+'×';
      setTerrainExag(layer.id,v);
    });
    wrap.querySelector('select[data-ctrl="colormap"]')?.addEventListener('change',e=>setColormap(layer.id,e.target.value));
    return wrap;
  }

  // ── CONTROLS ──
  function toggleLayer(id) {
    const l=layers.find(x=>x.id===id); if(!l) return;
    l.enabled=!l.enabled;
    document.querySelectorAll(`.layer-toggle[data-id="${id}"]`).forEach(el=>el.classList.toggle('on',l.enabled));
    const op=l.enabled?l.opacity:0;

    // Mapillary: adiciona ao mapa na primeira vez que ligar
    if(l.type==='mapillary') {
      if(l.enabled && !map.getLayer('mly-pts')) { addMapillaryLayer(l); return; }
      if(!l.enabled && mlyPopup) { mlyPopup.remove(); mlyPopup = null; }
      try {
        if(map.getLayer('mly-pts')) {
          map.setLayoutProperty('mly-pts', 'visibility', l.enabled ? 'visible' : 'none');
        } else if(l.enabled) {
          // Layer sumiu — recria
          addMapillaryLayer(l);
        }
      } catch(e){
        console.warn('mly toggle erro:', e.message);
        if(l.enabled) addMapillaryLayer(l);
      }
      return;
    }

    // Terrain: controla terreno 3D + camada viz
    if(l.type==='terrain') {
      try {
        if(l.enabled) map.setTerrain({source:id+'-terrain',exaggeration:l.exaggeration||cfg.terrainExaggeration});
        else map.setTerrain(null);
        const vizId=id+'-terrain-viz';
        if(map.getLayer(vizId)) map.setPaintProperty(vizId,'raster-opacity',l.enabled?0.5:0);
      } catch(e){}
      return;
    }

    // Se a layer raster não existe ainda no mapa, adiciona agora
    if(l.enabled && !map.getLayer(id) && ['ortho','dem','dsm','ndvi'].includes(l.type)) {
      addToMap(l); return;
    }

    try {
      if(map.getLayer(id))          map.setPaintProperty(id,'raster-opacity',op);
      if(map.getLayer(id+'-fill'))  map.setPaintProperty(id+'-fill','fill-opacity',l.enabled?0.2:0);
      if(map.getLayer(id+'-line'))  map.setPaintProperty(id+'-line','line-opacity',op);
      if(map.getLayer(id+'-circle'))map.setPaintProperty(id+'-circle','circle-opacity',op);
    } catch(e) {}
  }
  function setOpacity(id,val) {
    const l=layers.find(x=>x.id===id); if(!l||!l.enabled) return; l.opacity=val;
    try {
      if(l.type==='mapillary') {
        try { map.setPaintProperty('mly-pts','circle-opacity',val); } catch(e){}
        return;
      }
      if(map.getLayer(id))          map.setPaintProperty(id,'raster-opacity',val);
      if(map.getLayer(id+'-line'))  map.setPaintProperty(id+'-line','line-opacity',val);
      if(map.getLayer(id+'-fill'))  map.setPaintProperty(id+'-fill','fill-opacity',val*0.2);
      if(map.getLayer(id+'-circle'))map.setPaintProperty(id+'-circle','circle-opacity',val);
      const vizId=id+'-terrain-viz';
      if(map.getLayer(vizId)) map.setPaintProperty(vizId,'raster-opacity',val*0.5);
    } catch(e){}
  }
  function setTerrainExag(id,val) {
    const l=layers.find(x=>x.id===id); if(!l) return; l.exaggeration=val;
    if(l.enabled&&map.getTerrain()) try{map.setTerrain({source:id+'-terrain',exaggeration:val});}catch(e){}
  }
  function setColormap(id,colormap) {
    const l=layers.find(x=>x.id===id); if(!l) return; l.colormap=colormap;
    const url=buildUrl(l); if(url) try{map.getSource(id)?.setTiles([url]);}catch(e){}
  }
  async function queryPoint(lon,lat) {
    const res={};
    for(const l of layers) {
      if(!l.enabled||!l.cogUrl) continue;
      const p=new URLSearchParams({url:l.cogUrl});
      if(l.bands) l.bands.split(',').forEach(b=>p.append('bidx',b.trim()));
      try{const r=await fetch(`/cog/point/${lon},${lat}?${p}`);if(r.ok)res[l.id]={layer:l,values:(await r.json()).values};}catch(e){}
    }
    return res;
  }
  async function addLayer(def) {
    layers=layers.filter(l=>l.id!==def.id); layers.push(def);
    renderSidebar(); addToMap(def);
  }
  function applyFilter(opts) {
    layers.forEach(l=>{
      let show=true;
      if(opts.dateFrom&&l.date&&l.date<opts.dateFrom)show=false;
      if(opts.dateTo&&l.date&&l.date>opts.dateTo)show=false;
      if(opts.gsdMax&&l.gsd&&l.gsd>opts.gsdMax)show=false;
      if(show!==l.enabled)toggleLayer(l.id);
    });
  }
  /* Camadas publicadas pelo administrador (catálogo do servidor: /api/catalogo). Todos os visitantes veem as mesmas camadas. */
  function defDoCatalogo(c) {
    const st = c.stats, o = c.opcoes || {};
    const base = { id: 'cat-' + c.id, name: c.nome, enabled: false, opacity: o.opacidade != null ? +o.opacidade : (c.tipo === 'dem' ? 0.8 : 1), cogUrl: location.origin + c.arquivo,
                   date: c.data, bounds: c.bounds, badge: 'COG', attribution: '', swatch: c.tipo === 'dem' ? 'linear-gradient(135deg,#6a4,#c96)' : 'linear-gradient(135deg,#3a8,#58c)' };
    if (c.tipo === 'dem') return Object.assign(base, { type: 'dem', colormap: o.colormap || 'terrain', bands: '1', rescale: st ? `${st.p2},${st.p98}` : undefined });
    const n = Math.min(c.bandas || 3, 3);
    return Object.assign(base, { type: 'ortho', bands: n >= 3 ? '1,2,3' : '1', rescale: c.dtype && c.dtype !== 'uint8' && st ? `${st.p2},${st.p98}` : undefined });
  }
  async function fetchCatalog() {
    try {
      const r = await fetch('/api/catalogo', { cache: 'no-store' });
      if (r.ok) ((await r.json()).camadas || []).forEach((c, i) => { const d = defDoCatalogo(c); if (i === 0 && c.tipo !== 'dem') d.enabled = true; addLayer(d); });
    } catch (e) { /* sem catálogo no servidor */ }
    if (cfg.catalogUrl) { try { const r = await fetch(cfg.catalogUrl + '/layers'); if (r.ok) (await r.json()).layers?.forEach(l => addLayer(l)); } catch (e) { /* ignorar */ } }
  }
  function getActiveLayers(){return layers.filter(l=>l.enabled).map(l=>l.id);}
  return {init,toggleLayer,setOpacity,queryPoint,addLayer,applyFilter,fetchCatalog,getActiveLayers};
})();
