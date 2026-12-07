import assert from 'node:assert/strict';
import fs from 'node:fs';
import {gunzipSync} from 'node:zlib';
const read=name=>fs.readFileSync(new URL('../dist/'+name,import.meta.url));
const s=JSON.parse(read('score.json')),m=JSON.parse(gunzipSync(read('map.json.gz'))),a=JSON.parse(read('region.json'));
assert.equal(a.features.length,14);
assert.equal(s.coverage.reduce((sum,[,n])=>sum+n,0),s.sampleCount);
assert.ok(s.segmentCount>1e6 && s.sampleCount>=50);
assert.ok(s.pairs>s.sampleCount && s.connected<=s.pairs);
for(const k of ['access','efficiency','resilience'])assert.ok(s[k]>=0&&s[k]<=1,k);
assert.equal(s.access,s.connected/s.pairs);
assert.ok(Math.abs(s.score-100*(.35*s.access+.4*s.efficiency+.25*s.resilience))<1e-8);
assert.equal(s.chosen.length,3);
assert.ok(m.features.length>=1000 && m.features.length<=16000);
for(const f of m.features){
 assert.ok(f.geometry.coordinates.length>=2);
 assert.ok(f.properties.count>0&&f.properties.count<=s.connected);
 for(const [x,y] of f.geometry.coordinates){assert.ok(x>=106.32&&x<=107.32&&y>=-6.81&&y<=-5.19);}
}
console.log('Verified: metropolitan coverage, aggregate score, three closure probes and geographic features.');
