import json,gzip,math
from pathlib import Path
from PIL import Image,ImageDraw
folder=Path(__file__).resolve().parents[1]/'dist'/'streets'
idx=json.loads((folder/'index.json').read_text())
west,south,east,north=idx['bounds']
merc=lambda p:math.asinh(math.tan(math.radians(p)))
bot,top=merc(south),merc(north)
w,h=2048,round(2048*(top-bot)/math.radians(east-west))
k=(w-1)/(east-west); l=(h-1)/(top-bot)
im=Image.new('RGBA',(w,h)); d=ImageDraw.Draw(im)
colors=('#889d88','#627861','#465b49')
for band in (2,1,0):
 for key in idx['keys']:
  with gzip.open(folder/(key+'.json.gz'),'rt') as f: coords=json.load(f)[band]
  for i in range(0,len(coords),4):
   a,b,c,e=coords[i:i+4]
   d.line(((int((a/1e6-west)*k),int((top-merc(b/1e6))*l)),(int((c/1e6-west)*k),int((top-merc(e/1e6))*l))),fill=colors[band],width=1)
im.save(folder/'overview.png',optimize=True)
print('Regional overview:',im.size)
