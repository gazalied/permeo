const $=id=>document.getElementById(id);
const formatter=new Intl.NumberFormat('id-ID',{maximumFractionDigits:1}),fmt=n=>formatter.format(n),pct=n=>fmt(n*100)+'%';
async function json(path){
 const r=await fetch(path);if(!r.ok)throw Error('Data tidak tersedia');
 if(!path.endsWith('.gz'))return r.json();
 const bytes=new Uint8Array(await r.arrayBuffer());
 if(bytes[0]!==31||bytes[1]!==139)return JSON.parse(new TextDecoder().decode(bytes));
 return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
}
$('methodOpen').onclick=()=>$('method').showModal();
$('method').onclick=e=>{if(e.target===$('method'))$('method').close();};
function selection(p,total){
 $('roadTitle').textContent=p.name;
 $('roadDetail').textContent=fmt(p.count)+' dari '+fmt(total)+' perjalanan simulasi terhubung ('+pct(p.count/total)+'). Segmen '+fmt(p.d)+' m · '+p.kind.replaceAll('_',' ')+'.';
}
const places=[['Jakarta',[106.83,-6.19]],['Tangerang',[106.63,-6.18]],['Bekasi',[107.01,-6.24]],['Depok',[106.82,-6.395]],['Bogor',[106.80,-6.59]]];
const mainland=r=>[r.bounds[0],r.bounds[1],r.bounds[2],-5.90];
function fitBounds(bounds){return [[bounds[0],bounds[1]],[bounds[2],bounds[3]]];}
const streetsMode=$('viewStreets'),analysisMode=$('viewAnalysis');
let showAnalysis=true;
function modeControls(redraw){
 for(const [button,on] of [[streetsMode,false],[analysisMode,true]])button.onclick=()=>{
  showAnalysis=on;analysisMode.setAttribute('aria-pressed',String(on));streetsMode.setAttribute('aria-pressed',String(!on));
  $('routeLegend').hidden=!on;$('mapMode').textContent=on?'KONSENTRASI RUTE':'SEMUA JALAN MOBIL';redraw();
 };
}
const colors=['#9cb39d','#718b75','#4c6453'];
const coordsOf=b=>[[b[0],b[3]],[b[2],b[3]],[b[2],b[1]],[b[0],b[1]]];
const tileCache=new Map();
function tile(key){
 if(!tileCache.has(key)){
  if(tileCache.size>=40)tileCache.delete(tileCache.keys().next().value);
  tileCache.set(key,json('./streets/'+key+'.json.gz').catch(e=>{tileCache.delete(key);throw e;}));
 }
 return tileCache.get(key);
}
function visibleTiles(idx,box){
 const [w,s,e,n]=box,step=idx.step;
 return idx.keys.filter(key=>{const [x,y]=key.split('_').map(Number);return x>=Math.floor(w/step)&&x<=Math.floor(e/step)&&y>=Math.floor(s/step)&&y<=Math.floor(n/step);});
}
const fc=features=>({type:'FeatureCollection',features});
function detailData(tiles){
 const features=[];
 for(const bands of tiles)bands.forEach((a,band)=>{
  const coordinates=[];
  for(let i=0;i<a.length;i+=4)coordinates.push([[a[i]/1e6,a[i+1]/1e6],[a[i+2]/1e6,a[i+3]/1e6]]);
  if(coordinates.length)features.push({type:'Feature',properties:{band},geometry:{type:'MultiLineString',coordinates}});
 });
 return fc(features);
}
const layer=(id,source,type,paint)=>({id,source,type,paint});
function mapStyle(data,region,top,idx){
 const hit=['interpolate',['linear'],['get','count'],1,0.55,Math.max(2,top),4.3];
 return {version:8,sources:{area:{type:'geojson',data:region},network:{type:'geojson',data},streetOverview:{type:'image',url:new URL('./streets/overview.png',location.href).href,coordinates:coordsOf(idx.bounds)},streetDetail:{type:'geojson',data:fc([])}},layers:[
 {id:'back',type:'background',paint:{'background-color':'#101914'}},
 layer('area','area','fill',{'fill-color':'#223126','fill-opacity':.58}),
 layer('bound','area','line',{'line-color':'#536354','line-width':1,'line-opacity':.8}),
 layer('streetOverview','streetOverview','raster',{'raster-opacity':.7,'raster-fade-duration':0}),
 layer('streetDetail','streetDetail','line',{'line-color':['match',['get','band'],0,colors[0],1,colors[1],colors[2]],'line-width':['interpolate',['linear'],['zoom'],11,.75,15,1.65,18,2.4],'line-opacity':.85}),
 { ...layer('roads','network','line',{'line-width':hit,'line-color':['interpolate',['linear'],['get','count'],1,'#506252',Math.max(2,top*.45),'#8fb764',Math.max(3,top),'#dbff83'],'line-opacity':.83}),layout:{'line-cap':'round'}},
 {...layer('selected','network','line',{'line-width':5,'line-color':'#ffffff'}),filter:['==',['get','id'],-1]}]};
}
async function drawMap(data,region,r,idx){
 const ml=await import('./vendor/maplibre-gl.mjs');
 ml.setWorkerUrl(new URL('./vendor/maplibre-gl-worker.mjs',import.meta.url).href);
 const style=mapStyle(data,region,r.top,idx),container=$('map');
 const m=new ml.Map({container,style,bounds:fitBounds(mainland(r)),fitBoundsOptions:{padding:22},maxZoom:18,attributionControl:false,dragRotate:false,touchPitch:false});
 m.touchZoomRotate.disableRotation();
 m.addControl(new ml.AttributionControl({compact:true,customAttribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'}),'bottom-right');
 for(const [name,xy] of places){const el=document.createElement('span');el.className='place';el.textContent=name;new ml.Marker({element:el,anchor:'bottom'}).setLngLat(xy).addTo(m);}
 m.on('load',()=>{
  let epoch=0;
  async function refresh(){
   const id=++epoch, b=m.getBounds(),detail=m.getZoom()>=11;
   const keys=detail?visibleTiles(idx,[b.getWest(),b.getSouth(),b.getEast(),b.getNorth()]):[];
   if(!keys.length||keys.length>24){m.getSource('streetDetail').setData(fc([]));m.setPaintProperty('streetOverview','raster-opacity',.7);return;}
   try{
    const tiles=await Promise.all(keys.map(tile));if(id!==epoch)return;
    m.getSource('streetDetail').setData(detailData(tiles));m.setPaintProperty('streetOverview','raster-opacity',0);
   }catch{if(id===epoch)m.setPaintProperty('streetOverview','raster-opacity',.7);}
  }
  m.on('moveend',refresh);void refresh();
  modeControls(()=>{for(const id of ['roads','selected'])m.setLayoutProperty(id,'visibility',showAnalysis?'visible':'none');});

  m.on('click',e=>{
   if(!showAnalysis)return;const p=e.point,lines=m.queryRenderedFeatures([[p.x-7,p.y-7],[p.x+7,p.y+7]],{layers:['roads']});
   if(!lines.length)return;
   const f=lines[0];selection(f.properties,r.connected);m.setFilter('selected',['==',['get','id'],f.properties.id]);
  });
  m.on('mousemove','roads',()=>m.getCanvas().style.cursor='pointer');
  m.on('mouseleave','roads',()=>m.getCanvas().style.cursor='');
 });
 let full=false;$('resetMap').onclick=()=>{full=!full;m.fitBounds(fitBounds(full?r.bounds:mainland(r)),{padding:22,duration:350});};
}
function drawFallback(data,region,r,idx){
 const container=$('map');container.replaceChildren();
 const pane=document.createElement('canvas');pane.setAttribute('aria-label','Peta konsentrasi rute · ketuk ruas untuk melihat detail');
 pane.style.cssText='width:100%;height:100%;display:block;cursor:crosshair;touch-action:pan-y';container.append(pane);
 const rings=region.features.flatMap(f=>f.geometry.type==='Polygon'?[f.geometry.coordinates]:f.geometry.coordinates);
 let proj,z=1,x0=0,y0=0,selected=null;
 let area=mainland(r),full=false,detail=[],detailKey='',detailAsked='',epoch=0;
 const overview=new Image();overview.onload=()=>paint();overview.src='./streets/overview.png';
 const ctx=pane.getContext('2d');
 function paint(){
  const [minX,minY,maxX,maxY]=area;
  const w=pane.clientWidth,h=pane.clientHeight,k=Math.min(devicePixelRatio||1,2);
  pane.width=Math.round(w*k);pane.height=Math.round(h*k);ctx.setTransform(k,0,0,k,0,0);ctx.fillStyle='#101914';ctx.fillRect(0,0,w,h);
  const scale=Math.min((w-40)/(maxX-minX),(h-40)/(maxY-minY))*z;
  proj=p=>[w/2+x0+(p[0]-(maxX+minX)/2)*scale,h/2+y0- (p[1]-(maxY+minY)/2)*scale];
  for(const poly of rings){ctx.beginPath();for(const ring of poly){ring.forEach((p,i)=>{const [x,y]=proj(p);if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y);});ctx.closePath();}ctx.fillStyle='#243429';ctx.strokeStyle='#526656';ctx.lineWidth=.7;ctx.fill('evenodd');ctx.stroke();}
  const view=[minX+(0-((w-(maxX-minX)*scale)/2+x0))/scale,
   maxY-(h-((h-(maxY-minY)*scale)/2+y0))/scale,
   minX+(w-((w-(maxX-minX)*scale)/2+x0))/scale,
   maxY-(0-((h-(maxY-minY)*scale)/2+y0))/scale];
  const keys=z>=2?visibleTiles(idx,view):[],key=keys.length<=18?keys.join('|'):'';
  if(key!==detailAsked){
   detailAsked=key;const generation=++epoch;
   if(!key){detail=[];detailKey='';}
   else Promise.all(keys.map(tile)).then(rows=>{if(generation!==epoch)return;detail=rows;detailKey=key;paint();}).catch(()=>{if(generation===epoch){detail=[];detailKey='';paint();}});
  }
  if(!detailKey||detailKey!==key){
   if(overview.complete&&overview.naturalWidth){
    const [a,b,c,d]=idx.bounds,top=proj([a,d]),bottom=proj([c,b]);ctx.globalAlpha=.7;
    ctx.drawImage(overview,...top,bottom[0]-top[0],bottom[1]-top[1]);ctx.globalAlpha=1;
   }
  }else{
   for(let band=2;band>=0;band--){
    ctx.lineWidth=band===0?1.2:.82;ctx.strokeStyle=colors[band];ctx.beginPath();
    for(const bands of detail){const a=bands[band];
     for(let j=0;j<a.length;j+=4){ctx.moveTo(...proj([a[j]/1e6,a[j+1]/1e6]));ctx.lineTo(...proj([a[j+2]/1e6,a[j+3]/1e6]));}
    }
    ctx.stroke();
   }
  }
  function line(f,color,width){ctx.strokeStyle=color;ctx.lineWidth=width;ctx.beginPath();f.geometry.coordinates.forEach((p,i)=>{if(i)ctx.lineTo(...proj(p));else ctx.moveTo(...proj(p));});ctx.stroke();}
  if(showAnalysis)for(const f of data.features){const v=Math.sqrt(f.properties.count/r.top);line(f,v>.72?'#dbff83':v>.42?'#8fb764':'#4e6752',.6+3*v);}
  if(showAnalysis&&selected)line(selected,'#fff',3);
  ctx.font='600 11px system-ui';ctx.lineWidth=3;ctx.strokeStyle='#101914';ctx.fillStyle='#e0e9db';
  for(const [name,p] of places){const [x,y]=proj(p);ctx.strokeText(name,x+3,y-5);ctx.fillText(name,x+3,y-5);}
 }
 modeControls(paint);
 pane.onclick=e=>{
  if(!showAnalysis)return;
  const b=pane.getBoundingClientRect(),x=e.clientX-b.left,y=e.clientY-b.top;
  let best=64,winner=null;
  for(let i=data.features.length-1;i>=0;i--){const f=data.features[i],p=f.geometry.coordinates;
   for(let j=1;j<p.length;j++){const a=proj(p[j-1]),b=proj(p[j]),dx=b[0]-a[0],dy=b[1]-a[1];const t=Math.max(0,Math.min(1,((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy||1))),d=(x-a[0]-t*dx)**2+(y-a[1]-t*dy)**2;if(d<best){best=d;winner=f;}}
  }
  if(winner){selected=winner;selection(winner.properties,r.connected);paint();}
 };
 pane.onwheel=e=>{if(!e.ctrlKey)return;e.preventDefault();z=Math.max(1,Math.min(12,z*Math.exp(-e.deltaY*.009)));paint();};
 pane.ondblclick=e=>{const b=pane.getBoundingClientRect();x0+=(b.width/2-(e.clientX-b.left))*.75;y0+=(b.height/2-(e.clientY-b.top))*.75;z=Math.min(12,z*1.65);paint();};
 $('resetMap').onclick=()=>{full=!full;area=full?r.bounds:mainland(r);z=1;x0=y0=0;paint();};new ResizeObserver(paint).observe(pane);paint();
}
async function start(){
 const r=await json('./score.json');
 $('score').textContent=fmt(r.score);
 for(const [key,val] of [['Access','access'],['Efficiency','efficiency'],['Resilience','resilience']]){
  $('val'+key).textContent=pct(r[val]);$(val).value=r[val]*100;
 }
 $('status').textContent=fmt(r.connected)+' / '+fmt(r.pairs)+' perjalanan simulasi terhubung';
 $('counts').textContent=fmt(r.sampleCount)+' titik sampel · '+fmt(r.segmentCount)+' potongan jaringan mobil. Rata-rata rute '+fmt(r.km)+' km; garis lurus '+fmt(r.beeline)+' km.';
 for(const [name,n] of r.coverage){const a=document.createElement('span'),b=document.createElement('b');a.textContent=name;b.textContent=fmt(n);$('coverage').append(a,b);}
 $('date').textContent=r.stamp?'Snapshot jaringan OSM: '+r.stamp.slice(0,10)+'.':'Sumber jaringan: ekstrak OpenStreetMap untuk Permeo Alpha 0.1.';
 const dd=document.createElement('div');dd.className='disruptions';
 for(const c of r.chosen){const p=document.createElement('p');p.textContent=c.name+': '+pct(c.stable)+' masih dalam ambang 20% · '+fmt(c.lost)+' perjalanan kehilangan rute.';dd.append(p);}
 $('method').append(dd);
 try{const [data,region,idx]=await Promise.all([json('./map.json.gz'),json('./region.json'),json('./streets/index.json')]);
  try{await drawMap(data,region,r,idx);}catch{drawFallback(data,region,r,idx);}
 }catch{$('mapNote').textContent='Peta tidak berhasil dimuat. Ringkasan skor tetap tersedia.';$('mapNote').hidden=false;}
}
start().catch(()=>{$('status').textContent='Hasil belum tersedia. Coba muat ulang halaman.';});
