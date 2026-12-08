import assert from 'node:assert/strict';
import { buildGraph, clippedReportParts, dependency, planStudy, streetSections, topology } from '../dist/atlas-graph.mjs';
import { createStudy, makeRoutes, roadFeatures } from '../dist/atlas-model.mjs';
import { representativeJourney } from '../dist/atlas-routing.mjs';
import { compileRegion, geometryBounds, lassoPolygon } from '../dist/study-region.mjs';

const concave = lassoPolygon([[0, 0], [.02, 0], [.02, .005], [.006, .005], [.006, .02], [0, .02]]);
const region = compileRegion(concave);
assert.deepEqual(geometryBounds(concave), [0, 0, .02, .02]);
assert.ok(region.contains([.003, .016]));
assert.ok(!region.contains([.014, .016]), 'bbox includes land absent from the polygon');
assert.ok(region.contains([.006, .016]), 'boundary is included');
assert.throws(() => lassoPolygon([[0, 0], [0, .002]]), /three/);
assert.throws(() => lassoPolygon([[0, 0], [.02, .02], [.02, 0], [0, .02]]), /crosses/);
assert.throws(() => lassoPolygon([[0, 0], [0, 0], [.02, .01]]), /overlapping/);
assert.throws(() => lassoPolygon([[0, 0], [1, 1], [2, 2]]), /measurable/);
const hole = { type: 'MultiPolygon', coordinates: [
  [[[0, 0], [.03, 0], [.03, .02], [0, .02], [0, 0]], [[.01, .005], [.02, .005], [.02, .015], [.01, .015], [.01, .005]]],
  [[[.04, .005], [.05, .005], [.05, .015], [.04, .015], [.04, .005]]],
] };
const parts = compileRegion(hole);
assert.equal(parts.contains([.016, .01]), false);
assert.equal(parts.contains([.045, .01]), true);
const cuts = clippedReportParts([0, .01], [.06, .01], parts);
assert.equal(cuts.length, 3);
assert.ok(Math.abs(cuts[1][0] - 1 / 3) < 1e-9);
assert.ok(Math.abs(cuts[2][1] - 5 / 6) < 1e-9);

const manifest = { bounds: [-.06, -.06, .06, .06], step: .02, coordinateScale: 1000, tiles: {} };
const plan = planStudy(concave, manifest);
const tiles = [
  [[[1, 2, 2, 0], [2, 16, 2, 0], [3, 16, 15, 0]], [[101, 'Main', 'residential', 15, '']],
    [0, 1, 0, 0, 1, 2, 0, 1]],
  [[[3, 16, 15, 0], [4, 3, 15, 0], [1, 2, 2, 0]], [[102, 'Outside path', 'residential', 15, '']],
    [0, 1, 0, 0, 1, 2, 0, 1]],
];
const graph = buildGraph(tiles, manifest, plan, { mode: 'walk', subset: 'all' });
assert.equal(graph.nodes.length, 4, 'neighbor tiles share original OSM nodes');
assert.equal(graph.edges.length, 4);
assert.ok([...topology(graph).bridges].every(value => !value), 'the polygon must not erase the external alternate path');
assert.ok(graph.edges[2].reportLength < graph.edges[2].length);
const study = createStudy(tiles, manifest, plan, { mode: 'walk', subset: 'all', grid: 5 });
assert.ok(study.summary.kilometers > 0);
const routes = makeRoutes(study);
assert.ok(study.grid.outside > 0);
assert.equal(study.grid.outside + study.grid.missed + study.grid.samples.length, 25);
assert.ok(study.grid.samples.every(sample => region.contains(sample.point)));
assert.ok(roadFeatures(study).features.every(row => row.geometry.coordinates.flat().every(point => region.contains(point))));
const exemplar = representativeJourney(study.routing, routes.rows, null);
assert.ok(exemplar && exemplar.path[0].join() === exemplar.chord[0].join() && exemplar.path.at(-1).join() === exemplar.chord[1].join());
assert.equal(representativeJourney(study.routing, [], 2), null, 'a sparse bin has no fabricated route');

const small = lassoPolygon([[0, 0], [.00015, 0], [0, .00015]]);
assert.ok(planStudy(small, manifest).buffer >= 900);
assert.equal(dependency(graph, streetSections(graph).sections[0], concave), null);
console.log('Passed lasso validity, concave and multipart polygons, holes, cross-tile context, and routed examples.');
