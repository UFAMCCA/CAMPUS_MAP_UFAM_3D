const PointManager = (() => {
  let map=null,points=[],active=false,editingId=null,counter=0;
  function init(m){
    map=m;
    document.getElementById('toolAddPoint')?.addEventListener('click',toggleMode);
    document.getElementById('btnExportKml')?.addEventListener('click',exportKml);
    document.getElementById('btnExportGeoJSON')?.addEventListener('click',exportGJSON);
    document.getElementById('btnClearPoints')?.addEventListener('click',()=>{if(!points.length)return;if(confirm(`Remover todos os ${points.length} ponto(s)?`))clearAll();});
    document.getElementById('pointEditSave')?.addEventListener('click',saveEdit);
    document.getElementById('pointEditDelete')?.addEventListener('click',delEdit);
    ['pointEditCancel','pointEditClose'].forEach(id=>document.getElementById(id)?.addEventListener('click',closeModal));
    document.getElementById('pointEditModal')?.addEventListener('click',e=>{if(e.target===document.getElementById('pointEditModal'))closeModal();});
    map.on('click',e=>{
      if(!active)return;if(window._aeroviewIsDefaultMode&&!window._aeroviewIsDefaultMode())return;
      e.originalEvent?.stopPropagation();addPoint(e.lngLat.lng,e.lngLat.lat);
    });
  }
  function toggleMode(){
    active=!active;
    const btn=document.getElementById('toolAddPoint'),icon=document.getElementById('toolAddPointIcon'),label=document.getElementById('toolAddPointLabel');
    if(active){if(window._aeroviewSetMode)window._aeroviewSetMode('default');btn?.classList.add('active-tool');if(icon)icon.textContent='🔴';if(label)label.textContent='Marcação ativa — clique para parar';map.getCanvas().style.cursor='crosshair';UI.toast('Clique no mapa para adicionar pontos');}
    else{btn?.classList.remove('active-tool');if(icon)icon.textContent='📍';if(label)label.textContent='Ativar marcação';map.getCanvas().style.cursor='';UI.toast('Marcação desativada');}
  }
  function addPoint(lon,lat,name,desc){
    counter++;const id='pt-'+Date.now();
    const el=document.createElement('div');
    el.style.cssText='width:28px;height:34px;cursor:pointer;display:flex;flex-direction:column;align-items:center;filter:drop-shadow(0 2px 4px rgba(0,0,0,0.3));transition:transform 0.15s ease;';
    el.innerHTML=`<div style="width:28px;height:28px;background:var(--accent,#1a7f5a);border-radius:50% 50% 50% 0;transform:rotate(-45deg);border:2px solid #fff;display:flex;align-items:center;justify-content:center;"><span style="transform:rotate(45deg);color:#fff;font-size:10px;font-weight:700;font-family:monospace">${counter}</span></div>`;
    el.addEventListener('mouseenter',()=>{el.style.transform='scale(1.15)';});el.addEventListener('mouseleave',()=>{el.style.transform='scale(1)';});
    const marker=new maplibregl.Marker({element:el,anchor:'bottom'}).setLngLat([lon,lat]).addTo(map);
    el.addEventListener('click',e=>{e.stopPropagation();openModal(id);});
    const pt={id,name:name||`Ponto ${counter}`,desc:desc||'',lon,lat,marker,number:counter};
    points.push(pt);updateList();updateBadge();return pt;
  }
  function updateList(){
    const c=document.getElementById('pointListItems'),w=document.getElementById('pointList');if(!c)return;
    if(!points.length){if(w)w.style.display='none';return;}if(w)w.style.display='';
    c.innerHTML=points.map(pt=>`<div class="point-list-item" data-id="${pt.id}"><div class="point-list-dot"></div><div style="flex:1;min-width:0"><div class="point-list-name">${esc(pt.name)}</div><div class="point-list-coords">${pt.lat.toFixed(5)}, ${pt.lon.toFixed(5)}</div></div><button class="point-list-edit" data-id="${pt.id}">✏️</button></div>`).join('');
    c.querySelectorAll('.point-list-item').forEach(row=>row.addEventListener('click',e=>{if(e.target.closest('.point-list-edit'))return;const pt=points.find(p=>p.id===row.dataset.id);if(pt)map.flyTo({center:[pt.lon,pt.lat],zoom:Math.max(map.getZoom(),17),duration:600});}));
    c.querySelectorAll('.point-list-edit').forEach(btn=>btn.addEventListener('click',e=>{e.stopPropagation();openModal(btn.dataset.id);}));
  }
  function updateBadge(){const b=document.getElementById('pointCountBadge');if(!b)return;b.textContent=points.length;b.style.display=points.length?'':'none';}
  function openModal(id){const pt=points.find(p=>p.id===id);if(!pt)return;editingId=id;document.getElementById('pointEditName').value=pt.name;document.getElementById('pointEditDesc').value=pt.desc;document.getElementById('pointEditLat').value=pt.lat.toFixed(7);document.getElementById('pointEditLon').value=pt.lon.toFixed(7);document.getElementById('pointEditModal').style.display='flex';document.getElementById('pointEditName').focus();}
  function closeModal(){document.getElementById('pointEditModal').style.display='none';editingId=null;}
  function saveEdit(){const pt=points.find(p=>p.id===editingId);if(!pt)return;pt.name=document.getElementById('pointEditName').value.trim()||pt.name;pt.desc=document.getElementById('pointEditDesc').value.trim();const la=parseFloat(document.getElementById('pointEditLat').value),lo=parseFloat(document.getElementById('pointEditLon').value);if(!isNaN(la)&&!isNaN(lo)&&la>=-90&&la<=90&&lo>=-180&&lo<=180){pt.lat=la;pt.lon=lo;pt.marker.setLngLat([lo,la]);}updateList();closeModal();UI.toast('Ponto atualizado','success');}
  function delEdit(){const i=points.findIndex(p=>p.id===editingId);if(i<0)return;points[i].marker.remove();points.splice(i,1);updateList();updateBadge();closeModal();UI.toast('Ponto removido');}
  function clearAll(){points.forEach(pt=>pt.marker.remove());points=[];counter=0;updateList();updateBadge();UI.toast('Pontos removidos');}
  function exportKml(){
    if(!points.length){UI.toast('Nenhum ponto','error');return;}
    const kml=`<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>AeroView Pontos</name>\n${points.map(pt=>`<Placemark><name>${escXml(pt.name)}</name><description>${escXml(pt.desc)}</description><Point><coordinates>${pt.lon.toFixed(8)},${pt.lat.toFixed(8)},0</coordinates></Point></Placemark>`).join('\n')}\n</Document></kml>`;
    dl(kml,'aeroview-pontos.kml','application/vnd.google-earth.kml+xml');UI.toast(`${points.length} ponto(s) → KML`,'success');
  }
  function exportGJSON(){
    if(!points.length){UI.toast('Nenhum ponto','error');return;}
    dl(JSON.stringify({type:'FeatureCollection',features:points.map((pt,i)=>({type:'Feature',geometry:{type:'Point',coordinates:[pt.lon,pt.lat]},properties:{id:i+1,nome:pt.name,descricao:pt.desc,latitude:pt.lat,longitude:pt.lon}}))},null,2),'aeroview-pontos.geojson','application/geo+json');
    UI.toast(`${points.length} ponto(s) → GeoJSON`,'success');
  }
  function dl(content,name,mime){const b=new Blob([content],{type:mime}),u=URL.createObjectURL(b),a=document.createElement('a');a.href=u;a.download=name;document.body.appendChild(a);a.click();document.body.removeChild(a);URL.revokeObjectURL(u);}
  function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');}
  function escXml(s){return esc(s).replace(/"/g,'&quot;').replace(/'/g,'&apos;');}
  return {init,addPoint,toggleMode};
})();
