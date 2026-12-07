const rad=Math.PI/180;
export function meters(a,b){
 const p=(b[1]-a[1])*rad,q=(b[0]-a[0])*rad;
 return 6371008.8*Math.hypot(p,q*Math.cos((a[1]+b[1])*rad/2));
}
export class Heap {
 constructor(){this.ids=[];this.keys=[];this.size=0;}
 put(x,c){const a=this.ids,k=this.keys;let i=this.size++;while(i){const p=(i-1)>>1;if(k[p]<=c)break;a[i]=a[p];k[i]=k[p];i=p;}a[i]=x;k[i]=c;}
 pop(){const a=this.ids,k=this.keys;this.node=a[0];this.cost=k[0];const end=--this.size;if(end){let i=0,x=a[end],c=k[end];while(i*2+1<end){let j=i*2+1;if(j+1<end&&k[j+1]<k[j])j++;if(k[j]>=c)break;a[i]=a[j];k[i]=k[j];i=j;}a[i]=x;k[i]=c;}}
}
export function scoreNetwork(data,progress=()=>{}){
 const {nodes,edges,samples,names}=data, n=nodes.length;
 if(n<2||!edges.length||samples.length<2)throw Error('Jaringan atau titik sampel tidak cukup.');
 const offsets=new Int32Array(n+1);
 for(const [a,b,,dir] of edges){if(dir!==-1)offsets[a+1]++;if(dir!==1)offsets[b+1]++;}
 for(let i=1;i<=n;i++)offsets[i]+=offsets[i-1];
 const cur=offsets.slice(),to=new Int32Array(offsets[n]),edgeIds=new Int32Array(offsets[n]),cost=new Float64Array(offsets[n]);
 const add=(a,b,e,d)=>{const j=cur[a]++;to[j]=b;edgeIds[j]=e;cost[j]=d;};
 edges.forEach(([a,b,d,dir],i)=>{if(dir!==-1)add(a,b,i,d);if(dir!==1)add(b,a,i,d);});
 const targets=new Uint8Array(n);for(const i of samples)targets[i]=1;
 const words=Math.ceil(samples.length/32),usage=new Uint32Array(edges.length*words);
 function shortest(origin,off){
  const d=new Float64Array(n).fill(Infinity),next=new Int32Array(n).fill(-1),via=new Int32Array(n).fill(-1);
  const h=new Heap();h.put(origin,0);d[origin]=0;let left=samples.length;
  while(h.size){h.pop();const u=h.node,du=h.cost;if(du!==d[u])continue;if(targets[u]&&!--left)break;
   for(let j=offsets[u];j<offsets[u+1];j++){const e=edgeIds[j],v=to[j],c=du+cost[j];if(e===off||c>=d[v])continue;d[v]=c;next[v]=u;via[v]=e;h.put(v,c);}
  }
  return {d,next,via};
 }
 const loads=new Uint32Array(edges.length),baseline=[], straights=[];
 let connected=0,pairs=0,direct=0,km=0,beeline=0;
 for(const [i,o] of samples.entries()){
  const {d,next,via}=shortest(o,-1);baseline.push(samples.map(t=>d[t]));const srow=[];straights.push(srow);
  for(const t of samples){
   const straight=t===o?0:meters(nodes[o],nodes[t]);srow.push(straight);
   if(straight<1000)continue;pairs++;
   if(!Number.isFinite(d[t]))continue;connected++;direct+=Math.min(1,straight/d[t]);km+=d[t];beeline+=straight;
   for(let u=t;u!==o&&via[u]>=0;u=next[u]){const e=via[u];loads[e]++;usage[e*words+(i>>>5)]|=1<<(i&31);}
  }
  progress((i+1)/samples.length*.7);
 }
 if(!pairs||!connected)throw Error('Tidak ditemukan pasangan perjalanan mobil yang terhubung.');
 const ranked=Array.from(loads.entries()).filter(x=>x[1]>0).sort((a,b)=>b[1]-a[1]||a[0]-b[0]);
 const chosen=[],near=(a,b)=>meters(nodes[edges[a][0]],nodes[edges[b][0]]);
 for(const [i,load] of ranked){if(chosen.every(x=>near(i,x.id)>=1800)){chosen.push({id:i,load});if(chosen.length===3)break;}}
 for(const [j,c] of chosen.entries()){
  let changed=0,lost=0,stable=0,extra=0;
  for(const [i,o] of samples.entries()){
   const affected=usage[c.id*words+(i>>>5)]&(1<<(i&31));
   const d=affected?shortest(o,c.id).d:null;
   for(const [k,t] of samples.entries()){
    const b=baseline[i][k];if(straights[i][k]<1000||!Number.isFinite(b))continue;
    if(!d){stable++;continue;}
    if(!Number.isFinite(d[t])){lost++;continue;}
    const delta=Math.max(0,d[t]-b);if(delta>.01){changed++;extra+=delta;}
    if(delta<=Math.max(1,b*.2))stable++;
   }
   progress(.7+.3*(j+(i+1)/samples.length)/chosen.length);
  }
  c.stable=stable/connected;c.changed=changed;c.lost=lost;c.extra=changed?extra/changed:0;
  c.name=names[edges[c.id][4]]||'Ruas tanpa nama';
 }
 const access=connected/pairs,efficiency=direct/connected,resilience=chosen.reduce((s,c)=>s+c.stable,0)/chosen.length;
 const score=100*(.35*access+.40*efficiency+.25*resilience);
 const features=ranked.slice(0,16000).reverse().map(([i,count])=>{
  const [a,b,d,dir,name,kind]=edges[i];
  return {type:'Feature',geometry:{type:'LineString',coordinates:data.tracks?data.tracks[i].map(j=>data.geometryNodes[j]):[nodes[a],nodes[b]]},properties:{id:i,count,d,kind,name:names[name]||'Ruas tanpa nama'}};
 });
 return {score,access,efficiency,resilience,connected,pairs,km:km/connected/1000,beeline:beeline/connected/1000,chosen,features};
}

// Remove intermediate geometry nodes that have no intersections or samples.
// Keep their geometry and exact directed travel cost on the resulting section.
export function contractNetwork(data){
 const {nodes,edges,samples}=data,n=nodes.length;
 const degree=new Uint16Array(n),first=new Int32Array(n).fill(-1),second=new Int32Array(n).fill(-1);
 for(let i=0;i<edges.length;i++){const [a,b]=edges[i];for(const x of [a,b]){if(!degree[x])first[x]=i;else if(degree[x]===1)second[x]=i;degree[x]++;}}
 const marked=new Uint8Array(n),dest=new Int32Array(n).fill(-1),v=[],e=[],tracks=[];
 for(const s of samples)marked[s]=1;
 for(let i=0;i<n;i++)if(degree[i]!==2||marked[i]){dest[i]=v.length;v.push(nodes[i]);}
 const seen=new Uint8Array(edges.length);
 function walk(start,i){
  let u=start,go=true,back=true,length=0,name=0,kind='residential';
  const path=[start];
  do{
   const [a,b,d,dir,nm,k]=edges[i],forward=u===a;
   seen[i]=1;length+=d;go&&=dir!==(forward?-1:1);back&&=dir!==(forward?1:-1);
   if(path.length===1||!data.names[name]&&data.names[nm]){name=nm;kind=k;}
   u=forward?b:a;path.push(u);
   if(dest[u]>=0)break;
   i=first[u]===i?second[u]:first[u];
  }while(!seen[i]);
  if(dest[u]<0||u===start||(!go&&!back))return;
  e.push([dest[start],dest[u],length,go?(back?0:1):-1,name,kind]);tracks.push(path);
 }
 for(let i=0;i<edges.length;i++){
  if(seen[i])continue;const [a,b]=edges[i];
  if(dest[a]>=0)walk(a,i);else if(dest[b]>=0)walk(b,i);
 }
 return {...data,nodes:v,edges:e,samples:samples.map(i=>dest[i]),tracks,geometryNodes:nodes};
}
