import assert from 'node:assert/strict';
import { buildGraph, dependency, indexGraph, planStudy, streetSections, topology } from '../dist/atlas-graph.mjs';
import { compareAxes, compareRoutes, routeAnalysis, routingGraph, sampleGrid } from '../dist/atlas-routing.mjs';
import { meters } from '../dist/engine.mjs';

const AREA = [-.05, -.05, .05, .05];
function fixture(points, links) {
  const nodes = points.map(([x, y, frontier]) => ({ point: [x * .001, y * .001], frontier }));
  return indexGraph(nodes, links.map(([a, b, direction = 3, way], i) => {
    const length = meters(nodes[a].point, nodes[b].point) || 1;
    return { a, b, direction, length, reportLength: length, way: way ?? i, offset: i };
  }));
}
const mask = array => [...array];
const sectionAt = (graph, edge) => {
  const { sections, assigned } = streetSections(graph);
  return sections[assigned[edge]];
};
const routes = (graph, points, closed) => routeAnalysis(
  routingGraph(graph, points.map(node => ({ node }))), new Set(closed));

function grid(xs, ys, horizontal = () => true) {
  const points = [];
  const links = [];
  for (let y = 0; y < ys; y++) {
    for (let x = 0; x < xs; x++) {
      const i = points.push([x * 5, y * 5]) - 1;
      if (x && horizontal(y)) links.push([i - 1, i]);
      if (y) links.push([i - xs, i]);
    }
  }
  return fixture(points, links);
}

const connected = grid(4, 4);
assert.ok(mask(topology(connected).bridges).every(value => value === 0));
assert.ok(mask(topology(connected).articulation).every(value => value === 0));
assert.equal(routes(connected, [0, 3, 12, 15]).summary.connected, 12);

const tree = fixture([[0, 0], [4, 0], [8, 0], [4, 4]], [[0, 1], [1, 2], [1, 3]]);
assert.deepEqual(mask(topology(tree).terminal), [1, 1, 1]);
assert.deepEqual(mask(topology(tree).bridges), [1, 1, 1]);
assert.deepEqual(mask(topology(tree).articulation), [0, 1, 0, 0]);

const points = [[0, 0, true], [4, 0], [2, 4], [7, 0], [10, 0], [8, 4], [13, 0, true]];
const loops = [[0, 1], [1, 2], [2, 0], [3, 4], [4, 5], [5, 3]];
const neighborhood = fixture(points, [...loops, [1, 3]]);
const entrance = sectionAt(neighborhood, 6);
const cutoff = dependency(neighborhood, entrance, AREA);
assert.equal(topology(neighborhood).bridges[6], 1);
assert.equal(topology(neighborhood).bridges[3], 0);
assert.equal(cutoff.affected, 1);
assert.deepEqual(cutoff.sides[1].segments.sort(), [3, 4, 5]);
assert.ok(cutoff.sides[1].reportMeters > 0);

const alternatives = fixture(points, [...loops, [1, 3], [2, 5]]);
assert.equal(topology(alternatives).bridges[6], 0);
assert.equal(dependency(alternatives, sectionAt(alternatives, 6), AREA), null);
const common = fixture(points, [...loops, [1, 6], [6, 3], [6, 5]]);
assert.equal(topology(common).bridges[7], 0);
assert.equal(topology(common).bridges[6], 2);
assert.ok(dependency(common, sectionAt(common, 6), AREA).sides.every(side => side.frontier > 0));

const directional = grid(6, 6, y => y === 0);
const bias = routes(directional, directional.nodes.map((_, i) => i));
const compared = compareAxes(bias.rows, 2);
assert.ok(compared.results[0].directness > compared.results[1].directness + .2);

const manifest = { bounds: [-1, -1, 1, 1], step: .01, coordinateScale: 10000, tiles: {} };
const window = { report: [-.01, -.01, .01, .01], context: [-.02, -.02, .02, .02], limited: false };
const tile = [
  [[101, -100, 0, 0], [102, 100, 0, 0], [103, 0, -100, 0], [104, 0, 100, 0]],
  [[201, 'Overpass', 'primary', 79, '1'], [202, 'Below', 'residential', 15, '0'],
   [203, 'Footpath', 'footway', 12, ''], [204, 'Toll', 'motorway', 17, '']],
  [0, 1, 0, 0, 2, 3, 1, 0, 1, 3, 2, 0, 0, 2, 3, 0],
];
const car = buildGraph([tile, tile], manifest, window, { mode: 'car', subset: 'all', tolls: false });
const walk = buildGraph([tile], manifest, window, { mode: 'walk', subset: 'all', tolls: false });
assert.equal(car.edges.length, 2, 'duplicated tile edges and toll policy');
assert.equal(topology(car).groups.length, 2, 'grade-separated crossing stays apart');
assert.equal(topology(walk).groups.length, 1, 'walk-only link joins the groups');
assert.equal(buildGraph([tile], manifest, window, { mode: 'car', subset: 'major', tolls: true }).edges.length, 2);
const gateTile = [[[10, -50, 0, 0], [11, 0, 0, 5], [12, 50, 0, 0]],
  [[20, 'Gate', 'residential', 15, '']], [0, 1, 0, 0, 1, 2, 0, 1]];
const gateCar = buildGraph([gateTile], manifest, window, { mode: 'car', subset: 'all', tolls: false });
const gateWalk = buildGraph([gateTile], manifest, window, { mode: 'walk', subset: 'all', tolls: false });
assert.equal(topology(gateCar).groups.length, 2, 'car barrier breaks even a continuous way');
assert.equal(topology(gateWalk).groups.length, 1, 'foot access survives the car barrier');

const oneWay = fixture([[0, 0], [4, 0], [8, 0]], [[0, 1, 1], [1, 2, 1]]);
const ordered = routes(oneWay, [0, 2]);
assert.equal(ordered.summary.connected, 1);
assert.equal(ordered.rows[0].bearing, 2);
assert.equal(ordered.rows[1].bearing, 6);
const removed = routes(oneWay, [0, 2], [0]);
assert.equal(removed.summary.connected, 0);
assert.equal(removed.summary.directness, null);
assert.equal(compareRoutes(ordered, removed).lost, 1);
assert.equal(compareRoutes(removed, ordered).gained, 1);
assert.throws(() => compareRoutes(ordered, routes(oneWay, [0, 1, 2])), /identical|Different/);

const triangle = fixture([[0, 0], [4, 0], [2, 3]], [[0, 1], [0, 2], [1, 2]]);
const detour = compareRoutes(routes(triangle, [0, 1]), routes(triangle, [0, 1], [0]));
assert.equal(detour.detoured, 2);
assert.equal(detour.lost, 0);
assert.ok(detour.meanDetour > 100);
assert.ok(detour.matchedDirectness[0] > detour.matchedDirectness[1]);

const cutThrough = [[[10, -300, 0, 0], [11, 0, 0, 0], [12, 300, 0, 0]],
  [[20, 'Through road', 'residential', 15, '']], [0, 1, 0, 0, 1, 2, 0, 1]];
const bounded = buildGraph([cutThrough], manifest, window, { mode: 'car', subset: 'all', tolls: false });
assert.deepEqual(mask(topology(bounded).terminal), [0, 0], 'boundary endpoints are not cul-de-sacs');
assert.deepEqual(mask(topology(bounded).bridges), [2, 2], 'both sides reaching boundary are conditional');
assert.ok(bounded.nodes.every(node => Math.abs(node.point[0]) <= .02));
assert.throws(() => planStudy([0, 0, 8, 8], manifest), /0.4–16 km/);
const planned = planStudy([-.005, -.005, .005, .005], manifest);
assert.ok(planned.context[0] < planned.report[0]);
assert.ok(planned.context[2] > planned.report[2]);

const parallel = fixture([[0, 0], [5, 0]], [[0, 1], [0, 1], [0, 0]]);
assert.deepEqual(mask(topology(parallel).bridges), [0, 0, 0]);
const chain = fixture([[0, 0], [1, 0], [4, 0]], [[0, 1, 3, 10], [1, 2, 3, 10]]);
assert.deepEqual(streetSections(chain).sections[0].segments, [0, 1]);
const ring = fixture([[0, 0], [4, 0], [2, 4]], [[0, 1, 3, 10], [1, 2, 3, 10], [2, 0, 3, 10]]);
assert.deepEqual(streetSections(ring).sections[0].path, [0, 1, 2, 0]);
const split = [{ edge: 0, t: .25, point: [.001, 0] }, { edge: 0, t: .875, point: [.0035, 0] }];
const snap = routingGraph(triangle, split);
assert.ok(Math.abs(routeAnalysis(snap).summary.directness - 1) < 1e-8);
assert.equal(routeAnalysis(snap).loads[0], 2);
assert.equal(routeAnalysis(snap, new Set([0])).summary.connected, 0, 'closure removes the virtual sample arcs');
assert.deepEqual(sampleGrid(triangle, [-.005, -.005, .005, .005], 5), sampleGrid(triangle, [-.005, -.005, .005, .005], 5));
const zero = routeAnalysis(routingGraph(fixture([[0, 0], [1, 0]], []), [{ node: 0 }, { node: 1 }]));
assert.equal(zero.summary.pairs, 0);
assert.equal(zero.summary.share, null);
assert.throws(() => sampleGrid(triangle, AREA, 0), /grid/);

console.log('Passed atlas fixtures A–J, including section grouping, frontier cuts, modes, virtual OD nodes, and empty results.');
