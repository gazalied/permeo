"""Build the car graph from an OSM PBF and geoBoundaries IDN ADM2."""
import json,math,sys,gzip
from pathlib import Path
import osmium
from shapely.geometry import shape,mapping
from shapely.ops import unary_union
from shapely import contains_xy
import numpy as np
base=Path(__file__).resolve().parent.parent/'dist'
regions={'Bekasi','Bogor','Kepulauan Seribu','Kota Bekasi','Kota Bogor','Kota Depok','Kota Jakarta Barat','Kota Jakarta Pusat','Kota Jakarta Selatan','Kota Jakarta Timur','Kota Jakarta Utara','Kota Tangerang','Kota Tangerang Selatan','Tangerang'}
source=json.load(open(sys.argv[2]))
features=[f for f in source['features'] if f['properties']['shapeName'] in regions]
assert len(features)==14
polys=[shape(f['geometry']).buffer(0) for f in features]
zone=unary_union(polys)
west,south,east,north=zone.bounds
(base/'region.json').write_text(json.dumps(dict(type='FeatureCollection',features=[dict(type='Feature',properties=dict(name=f['properties']['shapeName']),geometry=mapping(g.simplify(.00018,preserve_topology=True))) for f,g in zip(features,polys)]),separators=(',',':')))
roads=set('motorway trunk primary secondary tertiary residential unclassified living_street service motorway_link trunk_link primary_link secondary_link tertiary_link'.split())
restricted={'no','private','customers','delivery','agricultural','forestry','permit','destination'}
nodes={};barriers=set();segs=[]
class Read(osmium.SimpleHandler):
 def node(self,n):
  if n.location.valid() and west-.005<=n.lon<=east+.005 and south-.005<=n.lat<=north+.005:
   nodes[n.id]=(round(n.lon,6),round(n.lat,6))
   t=n.tags
   if t.get('barrier') in ('bollard','block','cycle_barrier','jersey_barrier','gate','lift_gate','swing_gate','chain','bus_trap') and t.get('motorcar',t.get('motor_vehicle',t.get('access',''))) in ('','no','private'):
    barriers.add(n.id)
 def way(self,w):
  t=w.tags;kind=t.get('highway')
  if kind not in roads or t.get('area')=='yes' or t.get('service') in ('parking_aisle','driveway','emergency_access','drive-through') or t.get('motorcar',t.get('motor_vehicle',t.get('vehicle',t.get('access','')))) in restricted:return
  ids=[n.ref for n in w.nodes]
  direction=t.get('oneway:motorcar',t.get('oneway',''))
  direction=1 if direction in ('yes','true','1') or not direction and (kind=='motorway' or t.get('junction') in ('roundabout','circular')) else -1 if direction=='-1' else 0
  nm=t.get('name') or t.get('ref') or ''
  for i,(a,b) in enumerate(zip(ids,ids[1:])):
   if a in nodes and b in nodes and a!=b:
    if a in barriers:a2=(w.id,i,0)
    else:a2=a
    if b in barriers:b2=(w.id,i,1)
    else:b2=b
    segs.append((a2,b2,*nodes[a],*nodes[b],nm,kind,direction))
r=Read()
stamp=None
from types import SimpleNamespace
class Item:
 def __init__(self,x):
  self.id=x['id'];self.lat=x.get('lat');self.lon=x.get('lon');self.tags=x.get('tags',{});self.nodes=[SimpleNamespace(ref=n) for n in x.get('nodes',[])];self.location=self
 def valid(self):return self.lon is not None and self.lat is not None
for f in sys.argv[1].split(','):
 if f.endswith('.json'):
  import ijson
  with open(f,'rb') as stream:
   stamp=next(ijson.items(stream,'osm3s.timestamp_osm_base'),None)
  for kind,fn in (('node',r.node),('way',r.way)):
   with open(f,'rb') as stream:
    for x in ijson.items(stream,'elements.item',use_float=True):
     if x['type']==kind:fn(Item(x))
   print(kind,len(nodes),len(segs),flush=True)
 else:
  with osmium.io.Reader(f) as reader:stamp=reader.header().get('osmosis_replication_timestamp') or stamp
  r.apply_file(f)

assert segs,'No roads found in target boundary'
print('Candidate segments:',len(segs),flush=True)
coords=np.array([s[2:6] for s in segs]); mid=(coords[:,:2]+coords[:,2:])/2
keep=contains_xy(zone,mid[:,0],mid[:,1])
ix={};out=[];edges=[];names={};seen=set()
def idx(id,xy):
 if id not in ix:ix[id]=len(out);out.append(xy)
 return ix[id]
for good,(a,b,x,y,u,v,name,kind,d) in zip(keep,segs):
 if not good:continue
 key=(a,b,name,kind,d)
 if key in seen:continue
 seen.add(key)
 i,j=idx(a,[x,y]),idx(b,[u,v])
 dist=max(.1,round(111195*math.hypot((x-u)*math.cos(math.radians((y+v)/2)),y-v),1))
 edges.append([i,j,dist,d,names.setdefault(name,len(names)),kind])
pts=np.array(out)
samples=[]; chosen=set()
def add(x,y,g):
 dx=(pts[:,0]-x)*.994;dy=pts[:,1]-y
 candidates=np.argsort(dx*dx+dy*dy)[:40]
 for i in candidates:
  if i not in chosen and dx[i]**2+dy[i]**2<=.027**2 and contains_xy(g,*pts[i]) and all(np.linalg.norm(pts[i]-pts[j])>.016 for j in chosen):
   chosen.add(int(i));samples.append(int(i));return
for y in np.arange(math.floor(south/.071)*.071+.0355,north,.071):
 for x in np.arange(math.floor(west/.071)*.071+.0355,east,.071):
  if contains_xy(zone,x,y):add(x,y,zone)
stats=[]
for f,g in zip(features,polys):
 count=sum(bool(contains_xy(g,*pts[i])) for i in samples)
 if not count:
  p=g.representative_point();add(p.x,p.y,g);count=sum(bool(contains_xy(g,*pts[i])) for i in samples)
 stats.append([f['properties']['shapeName'],count])
assert len(samples)>=50,(len(samples),stats)
cache=base.parent/'.cache';cache.mkdir(exist_ok=True)
with gzip.open(cache/'graph.json.gz','wt',compresslevel=6) as g:
 json.dump(dict(nodes=out,edges=edges,names=list(names),samples=samples,coverage=stats,bounds=zone.bounds,stamp=stamp),g,separators=(',',':'))
print(len(out),len(edges),len(samples),stats,flush=True)
