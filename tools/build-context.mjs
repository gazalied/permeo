import fs from 'node:fs';
import {gunzipSync,gzipSync} from 'node:zlib';
const root=new URL('../',import.meta.url);
const g=JSON.parse(gunzipSync(fs.readFileSync(new URL('.cache/graph.json.gz',root))));
const folder=new URL('dist/streets/',root);fs.mkdirSync(folder,{recursive:true});
const step=.08,cells=new Map();let count=0;
function group(k){return /^(motorway|trunk|primary|secondary)/.test(k)?0:/^tertiary/.test(k)?1:2;}
for(const [i,j,,,,kind] of g.edges){
 const a=g.nodes[i],b=g.nodes[j],band=group(kind);
 const x0=Math.floor(Math.min(a[0],b[0])/step),x1=Math.floor(Math.max(a[0],b[0])/step);
 const y0=Math.floor(Math.min(a[1],b[1])/step),y1=Math.floor(Math.max(a[1],b[1])/step);
 for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++){
  const key=x+'_'+y;if(!cells.has(key))cells.set(key,[[],[],[]]);
  cells.get(key)[band].push(i,j);
 }
 count++;
}
for(const [key,bands] of cells){
 const packed=[[],[],[]];
 // Store pairs as [lonA,latA,lonB,latB], without dropping dense local roads.
 for(let k=0;k<3;k++){packed[k]=[];for(const id of bands[k]){const [x,y]=g.nodes[id];packed[k].push(Math.round(x*1e6),Math.round(y*1e6));}}
 fs.writeFileSync(new URL(key+'.json.gz',folder),gzipSync(JSON.stringify(packed),{level:4}));
}
fs.writeFileSync(new URL('index.json',folder),JSON.stringify({step,keys:[...cells.keys()],bounds:g.bounds,count}));
console.log(count,'road segments;',cells.size,'regional tiles');
