window.AEROVIEW_CONFIG = {
  titilerUrl: null, catalogUrl: null,
  mapStyle: {
    version: 8,
    glyphs: 'https://fonts.openmaptiles.org/{fontstack}/{range}.pbf',
    sources: { carto: { type:'raster', tiles:[
      'https://a.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png',
      'https://b.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png',
      'https://c.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png',
      'https://d.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png',
    ], tileSize:256, attribution:'© CARTO © OpenStreetMap', maxzoom:19 }},
    layers: [{ id:'carto-base', type:'raster', source:'carto' }]
  },
  initialCenter: [-59.973148, -3.096862],
  initialZoom: 14, initialPitch: 0, initialBearing: 0,
  terrainExaggeration: 1.5,
  defaultLayers: [
    { id:'esri-world-imagery', name:'Imagem de satélite (ESRI)', type:'ortho', enabled:true, opacity:1.0,
      xyzUrl:'/proxy/esri-imagery/{z}/{x}/{y}.png',
      attribution:'© Esri', cogUrl:null, bands:'1,2,3', rescale:'0,255', date:null, gsd:null,
      swatch:'linear-gradient(135deg,#3a6,#4a8)', badge:'XYZ' },
    // OpenTopoMap — tiles HTTP (evita problema de SSL expirado)
    {
      id: 'opentopomap',
      name: 'OpenTopoMap (relevo + contornos)',
      type: 'dem',
      enabled: false,
      opacity: 0.8,
      xyzUrl: '/proxy/opentopomap/{z}/{x}/{y}.png',
      attribution: '© <a href="https://opentopomap.org">OpenTopoMap</a> © OpenStreetMap',
      cogUrl: null, date: null, gsd: null, colormap: 'terrain',
      swatch: 'linear-gradient(135deg,#6a4,#ac7)',
      badge: 'TOPO',
    },
  ],
  colormaps: [
    {value:'terrain',label:'Terrain'},{value:'viridis',label:'Viridis'},
    {value:'plasma',label:'Plasma'},{value:'inferno',label:'Inferno'},
    {value:'rdylgn',label:'RdYlGn'},{value:'greys_r',label:'Cinza inv.'},
  ],
};
