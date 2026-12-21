const UI = (() => {
  let _tt=null;
  function toast(msg,type=''){const el=document.getElementById('toast');el.textContent=msg;el.className=`toast show ${type}`;clearTimeout(_tt);_tt=setTimeout(()=>el.classList.remove('show'),2800);}
  function initTabs(){document.querySelectorAll('.tab').forEach(btn=>btn.addEventListener('click',()=>{document.querySelectorAll('.tab').forEach(b=>b.classList.remove('active'));document.querySelectorAll('.tab-panel').forEach(p=>p.classList.remove('active'));btn.classList.add('active');document.getElementById('panel-'+btn.dataset.tab)?.classList.add('active');}));}
  function initSidebar(){const s=document.getElementById('sidebar'),t=document.getElementById('sidebarToggle'),r=document.getElementById('sidebarReopen');t?.addEventListener('click',()=>{s.classList.add('collapsed');if(r)r.style.display='flex';});r?.addEventListener('click',()=>{s.classList.remove('collapsed');if(r)r.style.display='none';});}
  function initViewSwitcher(cb){document.querySelectorAll('.view-btn').forEach(btn=>btn.addEventListener('click',()=>{document.querySelectorAll('.view-btn').forEach(b=>b.classList.remove('active'));btn.classList.add('active');cb(btn.dataset.view);}));}

  let _localFileData=null;
  function initAddLayerModal(onAdd){
    const modal=document.getElementById('addLayerModal'),openBtn=document.getElementById('addLayerBtn');if(!modal)return;
    [document.getElementById('modalClose'),document.getElementById('modalCancel')].forEach(el=>el?.addEventListener('click',()=>{modal.style.display='none';_localFileData=null;}));
    modal.addEventListener('click',e=>{if(e.target===modal){modal.style.display='none';_localFileData=null;}});

    // Terrain exag slider
    const exSlider=document.getElementById('terrainExaggeration'),exVal=document.getElementById('terrainExaggerationVal');
    exSlider?.addEventListener('input',()=>{if(exVal)exVal.textContent=parseFloat(exSlider.value).toFixed(1)+'×';});

    // Tabs
    const SECS={cog:['cogHelperSection'],terrain:['terrainHelperSection'],xyz:[],wfs:['fileUploadField','crsField'],mapillary:['mapillaryHelperSection']};
    function updateSecs(mtype){
      ['cogHelperSection','terrainHelperSection','mapillaryHelperSection','fileUploadField','crsField'].forEach(id=>{const el=document.getElementById(id);if(el)el.style.display='none';});
      (SECS[mtype]||[]).forEach(id=>{const el=document.getElementById(id);if(el)el.style.display='';});
      const ts=document.getElementById('newLayerType');if(ts){const at={cog:'ortho',terrain:'terrain',xyz:'ortho',wfs:'vector',mapillary:'mapillary'};if(at[mtype])ts.value=at[mtype];}
      const cw=document.getElementById('corsWarning');if(cw)cw.style.display=(mtype==='cog'&&window.location.protocol==='file:')?'':'none';
    }
    document.querySelectorAll('.modal-tab').forEach(t=>t.addEventListener('click',()=>{document.querySelectorAll('.modal-tab').forEach(x=>x.classList.remove('active'));t.classList.add('active');updateSecs(t.dataset.mtype);}));

    // COG url builder
    function buildCogUrl(){
      const srv=document.getElementById('titilerServerSelect')?.value;
      const fileUrl=document.getElementById('cogFileUrl')?.value.trim();
      const bands=document.getElementById('cogBandsPreset')?.value==='custom'?document.getElementById('cogBandsCustom')?.value.trim():document.getElementById('cogBandsPreset')?.value;
      const rescale=document.getElementById('cogRescalePreset')?.value==='custom'?document.getElementById('cogRescaleCustom')?.value.trim():document.getElementById('cogRescalePreset')?.value;
      const out=document.getElementById('generatedTileUrl'),urlF=document.getElementById('newLayerUrl');
      const isHttp=window.location.protocol==='http:'||window.location.protocol==='https:';
      if(!fileUrl){if(out)out.textContent='— configure acima —';return;}
      let url;
      if(isHttp&&srv==='local'){
        const p=new URLSearchParams({url:fileUrl});if(bands)bands.split(',').forEach(b=>p.append('bidx',b.trim()));if(rescale)p.set('rescale',rescale);
        url=`/cog/tiles/WebMercatorQuad/{z}/{x}/{y}.png?${p}`;
      } else {
        const server=srv==='custom'?document.getElementById('titilerServerCustom')?.value.trim():(srv==='local'?'http://localhost:8010':srv);
        const p=new URLSearchParams({url:fileUrl});if(bands)bands.split(',').forEach(b=>p.append('bidx',b.trim()));if(rescale)p.set('rescale',rescale);
        url=`${server}/cog/tiles/WebMercatorQuad/{z}/{x}/{y}.png?${p}`;
      }
      if(out)out.textContent=url;if(urlF)urlF.value=url;
    }
    ['titilerServerSelect','cogFileUrl','cogBandsPreset','cogBandsCustom','cogRescalePreset','cogRescaleCustom'].forEach(id=>{document.getElementById(id)?.addEventListener('input',buildCogUrl);document.getElementById(id)?.addEventListener('change',buildCogUrl);});
    document.getElementById('titilerServerSelect')?.addEventListener('change',e=>{const c=document.getElementById('titilerServerCustom');if(c)c.style.display=e.target.value==='custom'?'':'none';});
    document.getElementById('cogBandsPreset')?.addEventListener('change',e=>{const c=document.getElementById('cogBandsCustom');if(c)c.style.display=e.target.value==='custom'?'':'none';});
    document.getElementById('cogRescalePreset')?.addEventListener('change',e=>{const c=document.getElementById('cogRescaleCustom');if(c)c.style.display=e.target.value==='custom'?'':'none';});
    [document.getElementById('btnCopyTileUrl'),document.getElementById('generatedTileUrl')].forEach(el=>el?.addEventListener('click',()=>{const u=document.getElementById('generatedTileUrl')?.textContent;if(u&&!u.startsWith('—')){navigator.clipboard.writeText(u);toast('URL copiada!','success');}}));

    // File upload
    const dz=document.getElementById('fileDropZone'),fi=document.getElementById('newLayerFile'),dl=document.getElementById('fileDropLabel'),ts=document.getElementById('newLayerType');
    dz?.addEventListener('click',()=>fi?.click());
    dz?.addEventListener('dragover',e=>{e.preventDefault();dz.classList.add('drag-over');});
    dz?.addEventListener('dragleave',()=>dz.classList.remove('drag-over'));
    dz?.addEventListener('drop',e=>{e.preventDefault();dz.classList.remove('drag-over');const f=e.dataTransfer?.files?.[0];if(f)readFile(f);});
    fi?.addEventListener('change',()=>{const f=fi.files?.[0];if(f)readFile(f);});
    function readFile(file){
      const r=new FileReader();
      r.onload=e=>{try{
        let data;
        if(file.name.endsWith('.kml')){const xml=new DOMParser().parseFromString(e.target.result,'text/xml');data=kml2gj(xml);}
        else data=JSON.parse(e.target.result);
        _localFileData=data;if(dz)dz.classList.add('has-file');if(dl)dl.textContent=`✓ ${file.name}`;
        const ni=document.getElementById('newLayerName');if(ni&&!ni.value)ni.value=file.name.replace(/\.(geojson|json|kml)$/i,'');
        if(ts){ts.value='vector';ts.dispatchEvent(new Event('change'));}
      }catch(err){toast('Erro ao ler arquivo: '+err.message,'error');}};
      r.readAsText(file);
    }
    function kml2gj(xml){
      const features=[];
      xml.querySelectorAll('Placemark').forEach(pm=>{
        const name=pm.querySelector('name')?.textContent||'';
        const tc=str=>str.trim().split(/\s+/).map(c=>{const[lon,lat]=c.split(',').map(Number);return[lon,lat];});
        let geometry=null;
        const pt=pm.querySelector('Point coordinates'),ls=pm.querySelector('LineString coordinates'),pol=pm.querySelector('Polygon outerBoundaryIs LinearRing coordinates');
        if(pt)geometry={type:'Point',coordinates:tc(pt.textContent)[0]};
        if(ls)geometry={type:'LineString',coordinates:tc(ls.textContent)};
        if(pol)geometry={type:'Polygon',coordinates:[tc(pol.textContent)]};
        if(geometry)features.push({type:'Feature',geometry,properties:{name}});
      });
      return{type:'FeatureCollection',features};
    }
    ts?.addEventListener('change',()=>{const isV=ts.value==='vector';const ff=document.getElementById('fileUploadField');const cf=document.getElementById('crsField');if(ff)ff.style.display=isV?'':'none';if(cf)cf.style.display=isV?'':'none';});
    document.getElementById('newLayerCrs')?.addEventListener('change',e=>{const c=document.getElementById('newLayerCrsCustom');if(c)c.style.display=e.target.value==='custom'?'':'none';});

    // Open modal
    openBtn?.addEventListener('click',()=>{
      _localFileData=null;modal.style.display='flex';
      document.querySelectorAll('.modal-tab').forEach(x=>x.classList.remove('active'));
      document.querySelector('.modal-tab[data-mtype="cog"]')?.classList.add('active');
      updateSecs('cog');if(ts)ts.value='ortho';
      const dz2=document.getElementById('fileDropZone');if(dz2)dz2.classList.remove('has-file');
      const dl2=document.getElementById('fileDropLabel');if(dl2)dl2.textContent='Clique ou arraste um .geojson / .kml aqui';
    });

    // Confirm
    document.getElementById('modalConfirm')?.addEventListener('click',async()=>{
      const name=document.getElementById('newLayerName')?.value.trim();
      const url=document.getElementById('newLayerUrl')?.value.trim();
      const type=document.getElementById('newLayerType')?.value||'ortho';
      const color=document.getElementById('newLayerColor')?.value||'#1a7f5a';
      const date=document.getElementById('newLayerDate')?.value;
      const gsd=parseFloat(document.getElementById('newLayerGsd')?.value)||null;
      const crsEl=document.getElementById('newLayerCrs');
      let srcCrs=crsEl?.value||'auto';if(srcCrs==='custom')srcCrs=document.getElementById('newLayerCrsCustom')?.value.trim()||'auto';
      if(!name){toast('Informe um nome','error');return;}

      if(type==='mapillary'){
        await onAdd({id:'mly-'+Date.now(),name,type:'mapillary',enabled:true,opacity:1.0,accessToken:document.getElementById('mapillaryToken')?.value.trim()||'',swatch:'#1AA260',badge:'API'});
        modal.style.display='none';toast('Mapillary adicionado','success');return;
      }
      if(type==='terrain'){
        const tu=document.getElementById('terrainFileUrl')?.value.trim();const exag=parseFloat(document.getElementById('terrainExaggeration')?.value)||1.5;const nodata=document.getElementById('terrainNodata')?.value.trim()||'-32767';
        if(!tu){toast('Informe a URL do DEM','error');return;}
        await onAdd({id:'terrain-'+Date.now(),name,type:'terrain',enabled:true,opacity:1.0,cogUrl:tu,exaggeration:exag,nodata,swatch:'linear-gradient(135deg,#84a,#5af)',badge:'DEM3D'});
        modal.style.display='none';toast('DEM 3D adicionado — ative o modo 3D','success');return;
      }

      const isVec=(type==='vector');
      if(!url&&!_localFileData&&!isVec&&type!=='mapillary'){toast('Informe a URL','error');return;}
      const isXYZ=!isVec&&(url?.includes('{z}')||url?.includes('{x}'));
      await onAdd({
        id:'layer-'+Date.now(),name,type,enabled:true,opacity:1.0,
        cogUrl:!isVec&&!isXYZ?url:null,xyzUrl:isXYZ?url:null,
        geojsonUrl:isVec&&!_localFileData?url:null,geojsonData:_localFileData||null,
        bands:'1,2,3',rescale:'0,255',date,gsd,color,sourceCrs:srcCrs,
        swatch:_sw(type),badge:_localFileData?'LOCAL':_bg(type),
      });
      modal.style.display='none';_localFileData=null;toast('Camada adicionada: '+name,'success');
    });
  }
  function _sw(t){return{ortho:'linear-gradient(135deg,#3a6,#4a8)',dem:'linear-gradient(135deg,#b63,#fa4)',dsm:'linear-gradient(135deg,#25a,#5af)',vector:'#4B8EF7'}[t]||'#888';}
  function _bg(t){return{ortho:'COG',dem:'DEM',dsm:'DSM',vector:'GeoJSON',terrain:'DEM3D',mapillary:'API'}[t]||'XYZ';}

  function initEmbedModal(getLayers){
    const modal=document.getElementById('embedModal'),code=document.getElementById('embedCode');if(!modal)return;
    function refresh(){if(code)code.textContent=`<iframe\n  src="${window.location.origin+window.location.pathname}"\n  width="${document.getElementById('embedW')?.value||'100%'}"\n  height="${document.getElementById('embedH')?.value||'600px'}"\n  frameborder="0"\n  allowfullscreen\n></iframe>`;}
    document.getElementById('btnEmbed')?.addEventListener('click',()=>{refresh();modal.style.display='flex';});
    document.getElementById('embedModalClose')?.addEventListener('click',()=>modal.style.display='none');
    modal.addEventListener('click',e=>{if(e.target===modal)modal.style.display='none';});
    document.getElementById('embedW')?.addEventListener('input',refresh);document.getElementById('embedH')?.addEventListener('input',refresh);
    document.getElementById('copyEmbedBtn')?.addEventListener('click',()=>navigator.clipboard.writeText(code?.textContent||'').then(()=>toast('Copiado!','success')));
  }

  function initFilters(onApply){
    const slider=document.getElementById('gsdSlider'),val=document.getElementById('gsdValue');
    slider?.addEventListener('input',()=>{if(val)val.textContent=slider.value+' cm';});
    document.getElementById('applyFilter')?.addEventListener('click',()=>{onApply({dateFrom:document.getElementById('dateFrom')?.value||null,dateTo:document.getElementById('dateTo')?.value||null,gsdMax:parseFloat(slider?.value)||null});toast('Filtro aplicado');});
    document.getElementById('clearFilter')?.addEventListener('click',()=>{if(slider){slider.value=30;if(val)val.textContent='30 cm';}onApply({});toast('Filtros removidos');});
  }

  function updateInfoPanel(lon,lat,pixelData){
    document.getElementById('infoEmpty').style.display='none';document.getElementById('infoRows').style.display='';
    document.getElementById('iLat').textContent=lat.toFixed(6)+'°';document.getElementById('iLon').textContent=lon.toFixed(6)+'°';
    let alt='—',rgb='—',gsd='—',date='—';
    for(const{layer,values}of Object.values(pixelData)){
      if(['dem','dsm','terrain'].includes(layer.type)&&values?.length)alt=values[0].toFixed(1)+' m';
      if(layer.type==='ortho'&&values?.length>=3)rgb=values.slice(0,3).map(Math.round).join(' / ');
      if(layer.gsd)gsd=layer.gsd+' cm/px';if(layer.date)date=layer.date;
    }
    document.getElementById('iAlt').textContent=alt;document.getElementById('iRgb').textContent=rgb;
    document.getElementById('iGsd').textContent=gsd;document.getElementById('iDate').textContent=date;
  }

  async function checkStatus(){
    const dot=document.querySelector('.status-dot'),text=document.getElementById('statusText');
    try{const r=await fetch('/healthz',{signal:AbortSignal.timeout(3000)});const d=await r.json();if(dot)dot.className=d.ping==='pong'?'status-dot active':'status-dot error';if(text)text.textContent=d.ping==='pong'?'TiTiler online':'TiTiler erro';}
    catch{if(dot)dot.className='status-dot warn';if(text)text.textContent='Modo demo';}
  }

  function init(opts){
    initTabs();initSidebar();initViewSwitcher(opts.onViewSwitch);
    initAddLayerModal(opts.onAddLayer);initEmbedModal(opts.getActiveLayers);
    initFilters(opts.onFilter);
    document.getElementById('toolMeasure')?.addEventListener('click',()=>{
      document.getElementById('btnMeasure')?.click();
    });
    document.getElementById('toolArea')?.addEventListener('click',()=>{
      window._aeroviewStartArea?.();
    });
    document.getElementById('toolProfile')?.addEventListener('click',()=>{
      window._aeroviewStartProfile?.();
    });
    document.getElementById('toolExport')?.addEventListener('click',()=>toast('Defina uma seleção e exporte'));
    checkStatus();
  }
  return {init,toast,updateInfoPanel};
})();
