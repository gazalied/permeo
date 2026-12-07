import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { planStudy, studyBox } from '../dist/atlas-graph.mjs';
import { closure, createStudy, inspectSection, makeRoutes, roadFeatures, routeDisplay } from '../dist/atlas-model.mjs';
import { PLACES } from '../dist/atlas-places.mjs';
import { meters } from '../dist/engine.mjs';

const source = new URL('../dist/atlas-data/', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('index.json', source)));
assert.equal(manifest.schema, 1);
assert.ok(manifest.segments > 1_000_000);
assert.ok(manifest.sources.every(item => item.timestamp && /^[a-f0-9]{64}$/.test(item.sha256)));
const readTile = async key => JSON.parse(gunzipSync(await readFile(new URL(key + '.json.gz', source))));
const output = [];

for (const place of PLACES.slice(0, 4)) {
  const plan = planStudy(studyBox(place.point, 5), manifest);
  const tiles = await Promise.all(plan.keys.map(readTile));
  for (const mode of ['walk', 'car']) {
    const options = { mode, subset: 'all', tolls: false, grid: 7 };
    const study = createStudy(tiles, manifest, plan, options);
    const routes = makeRoutes(study);
    assert.ok(study.summary.cycle > 50, place.name + ' has observable cycles');
    assert.ok(study.summary.bridge > 0, place.name + ' has mapped cut connections');
    assert.ok(routes.summary.pairs >= 750 && routes.summary.connected > 500, place.name + ' has enough samples');
    const { cardinal, diagonal, grid } = routeDisplay(study, 2, null, null, false);
    assert.ok(cardinal.results && cardinal.counts.every(count => count >= 5));
    const features = roadFeatures(study, routes);
    const peak = features.features.reduce((a, b) => a.properties.load > b.properties.load ? a : b);
    const scenario = closure(study, peak.id);
    assert.equal(scenario.after.summary.pairs, routes.summary.pairs);
    assert.equal(scenario.comparison.gained, 0, 'closing a road cannot create routes');
    assert.equal(scenario.comparison.shortened, 0, 'closing a road cannot shorten routes');
    const major = createStudy(tiles, manifest, plan, { ...options, subset: 'major' });
    assert.ok(major.summary.kilometers < study.summary.kilometers, 'hierarchy subset removes local streets');
    const nearby = study.visible.filter(section => section.visible.category === 'bridge'
      && section.path.some(id => meters(study.graph.nodes[id].point, place.point) < 700));
    const dependencies = nearby.map(section => inspectSection(study, section.id))
      .filter(item => item.dependencies)
      .map(item => ({ name: item.name, way: item.osm, sides: item.dependencies, chosen: item.chosenSide }))
      .sort((a, b) => b.sides[b.chosen].reportMeters - a.sides[a.chosen].reportMeters);
    output.push({
      place: place.name, center: place.point, mode, summary: study.summary, grid, directions: cardinal, diagonal,
      all: routes.summary, major: { summary: major.summary, routes: makeRoutes(major).summary },
      exampleDependency: dependencies[0] || null,
      closure: { road: peak.properties.name, way: peak.properties.way, load: peak.properties.load,
        ...scenario.comparison, lostSamples: scenario.comparison.lostSamples.length },
    });
  }
}
console.log(JSON.stringify({ sources: manifest.sources, output }, null, 2));
