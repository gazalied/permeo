import { Heap, meters } from './engine.mjs';
import { clippedReportParts, degreesAt } from './atlas-graph.mjs';
import { compileRegion, at } from './study-region.mjs';

export const DIRECTIONS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const BANDS = [[250, 750], [750, 1500], [1500, 3500], [3500, 6500], [6500, 11000], [11000, Infinity]];

export function sampleGrid(graph, report, size = 7) {
  if (![5, 7, 9].includes(size)) throw new Error('Choose a 5 × 5, 7 × 7, or 9 × 9 grid.');
  const region = compileRegion(report);
  const [w, s, e, n] = region.bounds;
  const [dx, dy] = degreesAt((s + n) / 2);
  const radius = Math.min(350, Math.min((e - w) * dx, (n - s) * dy) / size * 0.65);
  const candidates = [];
  for (const [id, edge] of graph.edges.entries()) {
    if (!edge.reportLength) continue;
    const a = graph.nodes[edge.a].point;
    const b = graph.nodes[edge.b].point;
    for (const [low, high] of edge.reportParts || clippedReportParts(a, b, region)) {
      if (high > low) candidates.push({ id, a, b, low, high });
    }
  }
  const samples = [];
  const taken = new Set();
  let missed = 0;
  let outside = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const target = [w + (e - w) * (x + 0.5) / size, s + (n - s) * (y + 0.5) / size];
      if (!region.contains(target)) {
        outside++;
        continue;
      }
      let best = null;
      let bestSquared = radius * radius + 1e-9;
      for (const { id, a, b, low, high } of candidates) {
        const ox = (a[0] - target[0]) * dx;
        const oy = (a[1] - target[1]) * dy;
        const vx = (b[0] - a[0]) * dx;
        const vy = (b[1] - a[1]) * dy;
        const t = Math.max(low, Math.min(high, -(ox * vx + oy * vy) / (vx * vx + vy * vy || 1)));
        const squared = (ox + t * vx) ** 2 + (oy + t * vy) ** 2;
        if (squared < bestSquared) {
          bestSquared = squared;
          best = { edge: id, t, target, point: at(a, b, t), snapMeters: Math.sqrt(squared) };
        }
      }
      if (!best) {
        missed++;
        continue;
      }
      const edge = graph.edges[best.edge];
      const key = best.t <= 1e-10 ? 'n' + edge.a : best.t >= 1 - 1e-10 ? 'n' + edge.b
        : best.edge + ':' + best.t.toFixed(10);
      if (taken.has(key)) {
        missed++;
        continue;
      }
      taken.add(key);
      samples.push(best);
    }
  }
  return { samples, missed, outside, radius, size };
}

// Add sample points as virtual routing nodes on the original graph edges.
// A closure blocks every virtual arc of the selected street section.
export function routingGraph(graph, samples) {
  const locations = graph.nodes.map(item => item.point);
  const byEdge = new Map();
  const stops = samples.map((sample, i) => {
    if (sample.edge === undefined) return { ...sample, point: locations[sample.node] };
    const edge = graph.edges[sample.edge];
    if (sample.t <= 1e-10) return { ...sample, node: edge.a, point: locations[edge.a] };
    if (sample.t >= 1 - 1e-10) return { ...sample, node: edge.b, point: locations[edge.b] };
    const node = locations.push(sample.point) - 1;
    if (!byEdge.has(sample.edge)) byEdge.set(sample.edge, []);
    byEdge.get(sample.edge).push([sample.t, node, i]);
    return { ...sample, node };
  });
  const offsets = new Int32Array(locations.length + 1);
  function segments(visit) {
    for (const [id, edge] of graph.edges.entries()) {
      let last = edge.a;
      let at = 0;
      const points = byEdge.get(id) || [];
      if (points.length) points.sort((a, b) => a[0] - b[0] || a[2] - b[2]);
      for (const [t, node] of points) {
        visit(last, node, (t - at) * edge.length, id, edge.direction);
        last = node;
        at = t;
      }
      visit(last, edge.b, (1 - at) * edge.length, id, edge.direction);
    }
  }
  segments((a, b, _length, _id, direction) => {
    if (direction & 1) offsets[a + 1]++;
    if (direction & 2) offsets[b + 1]++;
  });
  for (let i = 1; i < offsets.length; i++) offsets[i] += offsets[i - 1];
  const count = offsets.at(-1);
  const to = new Int32Array(count);
  const edgeId = new Int32Array(count);
  const cost = new Float64Array(count);
  const cursor = offsets.slice();
  function add(a, b, length, id) {
    const idx = cursor[a]++;
    to[idx] = b;
    edgeId[idx] = id;
    cost[idx] = length;
  }
  segments((a, b, length, id, direction) => {
    if (direction & 1) add(a, b, length, id);
    if (direction & 2) add(b, a, length, id);
  });
  return { offsets, to, edgeId, cost, stops, locations, edgeCount: graph.edges.length };
}

function shortest(routing, origin, targets, closed) {
  const n = routing.offsets.length - 1;
  const d = new Float64Array(n).fill(Infinity);
  const parent = new Int32Array(n).fill(-1);
  const via = new Int32Array(n).fill(-1);
  const h = new Heap();
  let left = targets.size;
  h.put(origin, 0);
  d[origin] = 0;
  while (h.size) {
    h.pop();
    const { node: u, cost } = h;
    if (cost !== d[u]) continue;
    if (targets.has(u) && --left === 0) break;
    for (let j = routing.offsets[u]; j < routing.offsets[u + 1]; j++) {
      const edge = routing.edgeId[j];
      const v = routing.to[j];
      const length = cost + routing.cost[j];
      if (closed.has(edge) || length >= d[v]) continue;
      d[v] = length;
      parent[v] = u;
      via[v] = edge;
      h.put(v, length);
    }
  }
  return { d, parent, via };
}

function direction([x, y], [u, v]) {
  const east = (u - x) * Math.cos((v + y) * Math.PI / 360);
  const angle = (Math.atan2(east, v - y) * 180 / Math.PI + 360) % 360;
  return Math.round(angle / 45) % 8;
}

export function routeAnalysis(routing, closed = new Set(), progress = () => {}) {
  const { stops } = routing;
  const loads = new Uint32Array(routing.edgeCount);
  const reached = stops.map(() => ({ to: 0, from: 0 }));
  const rows = [];
  const targets = new Set(stops.map(stop => stop.node));
  for (const [i, origin] of stops.entries()) {
    const { d, parent, via } = shortest(routing, origin.node, targets, closed);
    for (const [j, dest] of stops.entries()) {
      const straight = meters(origin.point, dest.point);
      if (straight < 250) continue;
      const distance = d[dest.node];
      const band = BANDS.findIndex(([min, max]) => straight >= min && straight < max);
      rows.push({ i, j, straight, distance, band, bearing: direction(origin.point, dest.point) });
      if (!Number.isFinite(distance)) continue;
      reached[i].from++;
      reached[j].to++;
      let previous = -1;
      for (let u = dest.node; u !== origin.node && via[u] >= 0; u = parent[u]) {
        if (via[u] !== previous) loads[via[u]]++;
        previous = via[u];
      }
    }
    progress((i + 1) / stops.length);
  }
  return { rows, loads, reached, summary: summarize(rows) };
}

function mean(values) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function percentile(sorted, p) {
  if (!sorted.length) return null;
  const index = (sorted.length - 1) * p;
  const lo = Math.floor(index);
  return sorted[lo] + (sorted[Math.ceil(index)] - sorted[lo]) * (index - lo);
}

export function summarize(rows) {
  const connected = rows.filter(row => Number.isFinite(row.distance));
  const ratios = connected.map(row => row.distance / row.straight).sort((a, b) => a - b);
  return {
    pairs: rows.length, connected: connected.length,
    share: rows.length ? connected.length / rows.length : null,
    directness: mean(connected.map(row => row.straight / row.distance)),
    meanStraight: mean(connected.map(row => row.straight)),
    meanDistance: mean(connected.map(row => row.distance)),
    medianCircuity: percentile(ratios, 0.5),
    p90Circuity: percentile(ratios, 0.9),
  };
}

export function directional(rows, band) {
  const relevant = rows.filter(row => row.band === band);
  return DIRECTIONS.map((name, i) => ({ name, ...summarize(relevant.filter(row => row.bearing === i)) }));
}

export function compareAxes(rows, band, axes = [[0, 4], [2, 6]]) {
  const strata = new Map();
  for (const row of rows) {
    if (row.band !== band) continue;
    const i = axes.findIndex(axis => axis.includes(row.bearing));
    if (i < 0) continue;
    const bin = Math.floor(row.straight / 250);
    if (!strata.has(bin)) strata.set(bin, axes.map(() => []));
    strata.get(bin)[i].push(row);
  }
  const groups = [...strata.values()].filter(group => group.every(items => items.length));
  const counts = axes.map((_, i) => groups.reduce((sum, group) => sum + group[i].length, 0));
  if (!groups.length || counts.some(n => n < 5)) return { counts, results: null };
  const weights = groups.map(group => Math.min(...group.map(items => items.length)));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const results = axes.map((_, i) => {
    let reach = 0;
    let direct = 0;
    let pairedDirectWeight = 0;
    groups.forEach((group, j) => {
      const stats = group.map(summarize);
      reach += weights[j] * stats[i].share;
      if (stats.every(value => value.directness !== null)) {
        direct += weights[j] * stats[i].directness;
        pairedDirectWeight += weights[j];
      }
    });
    return { share: reach / total, directness: pairedDirectWeight ? direct / pairedDirectWeight : null };
  });
  return { counts, strata: groups.length, results };
}

export function compareRoutes(baseline, after) {
  let lost = 0;
  let gained = 0;
  let detoured = 0;
  let shortened = 0;
  const detours = [];
  const paired = [[], []];
  const lostSamples = new Set();
  const gainedSamples = new Set();
  for (const [i, before] of baseline.rows.entries()) {
    const now = after.rows[i];
    if (before.i !== now?.i || before.j !== now?.j || before.straight !== now?.straight) {
      throw new Error('Scenarios must use identical origin and destination locations.');
    }
    const a = Number.isFinite(before.distance);
    const b = Number.isFinite(now.distance);
    if (a && !b) {
      lost++;
      lostSamples.add(before.i);
      lostSamples.add(before.j);
    } else if (!a && b) {
      gained++;
      gainedSamples.add(before.i);
      gainedSamples.add(before.j);
    } else if (a && b) {
      paired[0].push(before);
      paired[1].push(now);
      const delta = now.distance - before.distance;
      if (delta > 0.01) {
        detoured++;
        detours.push(delta);
      }
      if (delta < -0.01) shortened++;
    }
  }
  if (baseline.rows.length !== after.rows.length) throw new Error('Different OD sample set.');
  return {
    lost, gained, detoured, shortened, meanDetour: mean(detours),
    matchedDirectness: paired.map(rows => summarize(rows).directness),
    lostSamples: [...lostSamples], gainedSamples: [...gainedSamples],
  };
}

export function sampleFeatures(samples, report, statuses = []) {
  const region = compileRegion(report);
  return samples.flatMap((sample, id) => region.contains(sample.point) ? [{
    type: 'Feature', id, geometry: { type: 'Point', coordinates: sample.point },
    properties: { id, status: statuses[id] || 'sample', snap: Math.round(sample.snapMeters) },
  }] : []);
}

export function representativeJourney(routing, rows, bearing, closed = new Set()) {
  const candidates = rows.filter(row => (bearing === null || row.bearing === bearing) && Number.isFinite(row.distance));
  if (!candidates.length) return null;
  candidates.sort((a, b) => a.distance / a.straight - b.distance / b.straight || a.i - b.i || a.j - b.j);
  const row = candidates[Math.floor((candidates.length - 1) / 2)];
  const origin = routing.stops[row.i];
  const dest = routing.stops[row.j];
  const { parent } = shortest(routing, origin.node, new Set([dest.node]), closed);
  const path = [];
  for (let u = dest.node; u !== -1; u = parent[u]) {
    path.push(routing.locations[u]);
    if (u === origin.node) break;
  }
  return { ...row, name: DIRECTIONS[row.bearing], path: path.reverse(), chord: [origin.point, dest.point] };
}
