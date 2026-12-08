import { meters } from './engine.mjs';
import { compileRegion, geometryBounds, insideBox } from './study-region.mjs';

const M_PER_DEGREE = 111195.08;
export const MAX_STUDY_METERS = 16000;
export const MAX_SEGMENTS = 220000;
export const MAX_TILE_BYTES = 22000000;

export const inside = insideBox;
export const majorRoad = kind => /^(motorway|trunk|primary|secondary|tertiary)(_link)?$/.test(kind);
export const degreesAt = latitude => [M_PER_DEGREE * Math.cos(latitude * Math.PI / 180), M_PER_DEGREE];

export function studyBox([x, y], kilometers) {
  const [dx, dy] = degreesAt(y).map(value => kilometers * 500 / value);
  return [x - dx, y - dy, x + dx, y + dy];
}

export function planStudy(report, manifest) {
  const bounds = geometryBounds(report);
  if (bounds.length !== 4 || !bounds.every(Number.isFinite)) throw new Error('Invalid study boundary.');
  const [w, s, e, n] = bounds;
  const width = meters([w, (s + n) / 2], [e, (s + n) / 2]);
  const height = meters([w, s], [w, n]);
  if (w >= e || s >= n || Math.max(width, height) > MAX_STUDY_METERS) {
    throw new Error('Interactive analysis supports areas up to 16 km across. The selected boundary is still available to explore.');
  }
  if (!inside([w, s], manifest.bounds) || !inside([e, n], manifest.bounds)) {
    throw new Error('Part of this area lies beyond the OSM extract. Interactive results require full coverage; the entire boundary remains visible.');
  }
  const buffer = Math.round(Math.max(900, Math.min(2600, Math.max(width, height) * 0.25)));
  const [dx, dy] = degreesAt((s + n) / 2).map(value => buffer / value);
  const requested = [w - dx, s - dy, e + dx, n + dy];
  const context = requested.map((value, index) =>
    index < 2 ? Math.max(value, manifest.bounds[index]) : Math.min(value, manifest.bounds[index]));
  const keys = [];
  let bytes = 0;
  for (let x = Math.floor(context[0] / manifest.step); x <= Math.floor(context[2] / manifest.step); x++) {
    for (let y = Math.floor(context[1] / manifest.step); y <= Math.floor(context[3] / manifest.step); y++) {
      const key = x + '_' + y;
      const tile = manifest.tiles[key];
      if (tile) {
        keys.push(key);
        bytes += tile[1];
      }
    }
  }
  if (bytes > MAX_TILE_BYTES) throw new Error('This window exceeds the download budget. Choose a smaller area.');
  return { report, bounds, context, requested, buffer, keys, bytes, limited: requested.some((value, i) => value !== context[i]) };
}

// Liang–Barsky clipping. Keeping original node IDs prevents a clipped road from
// meeting unrelated roads with coincident coordinates.
export function clipSegment(a, b, box) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const [w, s, e, n] = box;
  let start = 0;
  let end = 1;
  for (const [p, q] of [[-dx, a[0] - w], [dx, e - a[0]], [-dy, a[1] - s], [dy, n - a[1]]]) {
    if (p === 0) {
      if (q < 0) return null;
    } else if (p < 0) start = Math.max(start, q / p);
    else end = Math.min(end, q / p);
    if (start > end) return null;
  }
  return [start, end];
}

export function clippedReportParts(a, b, region) {
  const clip = clipSegment(a, b, region.bounds);
  return region.intervals ? region.intervals(a, b, clip) : clip ? [clip] : [];
}

export function buildGraph(tiles, manifest, plan, options) {
  if (!['car', 'walk', 'physical'].includes(options.mode) || !['all', 'local', 'major'].includes(options.subset)) {
    throw new Error('Invalid network settings.');
  }
  const shift = options.mode === 'car' ? 0 : 2;
  const block = options.mode === 'physical' ? 0 : options.mode === 'car' ? 1 : 2;
  const region = compileRegion(plan.report);
  const segments = new Map();
  const scale = manifest.coordinateScale;
  for (const [nodes, ways, segmentsInTile] of tiles) {
    for (let i = 0; i < segmentsInTile.length; i += 4) {
      const way = ways[segmentsInTile[i + 2]];
      const [id, , kind, flags] = way;
      const direction = options.mode === 'physical' ? 3 : (flags >> shift) & 3;
      if (!direction || options.mode === 'car' && !options.tolls && (flags & 16)) continue;
      if (options.subset !== 'all' && majorRoad(kind) !== (options.subset === 'major')) continue;
      const offset = segmentsInTile[i + 3];
      const key = id + ':' + offset;
      if (segments.has(key)) continue;
      const first = nodes[segmentsInTile[i]];
      const last = nodes[segmentsInTile[i + 1]];
      const a = [first[1] / scale, first[2] / scale];
      const b = [last[1] / scale, last[2] / scale];
      const clipped = clipSegment(a, b, plan.context);
      if (!clipped || clipped[0] === clipped[1]) continue;
      segments.set(key, { first, last, way, offset, a, b, direction, clipped });
    }
  }
  if (segments.size > MAX_SEGMENTS) throw new Error('This network exceeds 220,000 eligible segments. Choose a smaller area.');
  const nodes = [];
  const index = new Map();
  const edges = [];
  function intern(osmNode, point, segment, end, clipped) {
    const blocked = Boolean(osmNode[3] & block) && !clipped;
    const key = blocked || clipped ? osmNode[0] + '/' + segment + '/' + end : osmNode[0];
    if (!index.has(key)) {
      const truncation = plan.limited && plan.context.some((value, i) =>
        value !== plan.requested[i] && Math.abs(point[i % 2] - value) < 0.00015);
      index.set(key, nodes.length);
      nodes.push({ point, osm: clipped ? null : osmNode[0], blocked,
        uncertain: Boolean(osmNode[3] & 4) && !clipped, frontier: clipped || truncation });
    }
    return index.get(key);
  }
  const at = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const ordered = [...segments.entries()].sort(([, a], [, b]) => a.way[0] - b.way[0] || a.offset - b.offset);
  for (const [key, { first, last, way, offset, a, b, direction, clipped }] of ordered) {
    const [from, to] = clipped;
    const start = from > 0 ? at(a, b, from) : a;
    const end = to < 1 ? at(a, b, to) : b;
    const reportParts = clippedReportParts(start, end, region);
    const length = Math.max(0.001, meters(start, end));
    edges.push({
      a: intern(first, start, key, 0, from > 0), b: intern(last, end, key, 1, to < 1),
      length, direction, way: way[0], offset, name: way[1], kind: way[2], flags: way[3], level: way[4],
      reportParts, reportLength: length * reportParts.reduce((sum, [from, to]) => sum + to - from, 0),
    });
  }
  return indexGraph(nodes, edges);
}

export function indexGraph(nodes, edges) {
  const offsets = new Int32Array(nodes.length + 1);
  for (const { a, b } of edges) {
    offsets[a + 1]++;
    offsets[b + 1]++;
  }
  for (let j = 1; j < offsets.length; j++) offsets[j] += offsets[j - 1];
  const cursor = offsets.slice();
  const incident = new Int32Array(offsets[nodes.length]);
  for (const [id, { a, b }] of edges.entries()) {
    incident[cursor[a]++] = id;
    incident[cursor[b]++] = id;
  }
  return { nodes, edges, offsets, incident };
}

export const opposite = (edge, from) => edge.a === from ? edge.b : edge.a;
export const degree = (graph, node) => graph.offsets[node + 1] - graph.offsets[node];

export function topology(graph) {
  const { nodes, edges, offsets, incident } = graph;
  const order = new Int32Array(nodes.length).fill(-1);
  const low = new Int32Array(nodes.length);
  const parent = new Int32Array(nodes.length).fill(-1);
  const parentEdge = new Int32Array(nodes.length).fill(-1);
  const cursor = offsets.slice();
  const children = new Int32Array(nodes.length);
  const articulation = new Uint8Array(nodes.length);
  const component = new Int32Array(nodes.length);
  const bridges = new Uint8Array(edges.length);
  const frontierCount = new Int32Array(nodes.length);
  const bridgeFrontier = new Int32Array(edges.length);
  const groups = [];
  let clock = 0;

  for (let root = 0; root < nodes.length; root++) {
    if (order[root] >= 0) continue;
    const group = { nodes: 0, frontier: 0, meters: 0 };
    const componentId = groups.push(group) - 1;
    let u = root;
    order[u] = low[u] = clock++;
    while (u >= 0) {
      if (cursor[u] < offsets[u + 1]) {
        const edge = incident[cursor[u]++];
        if (edge === parentEdge[u]) continue;
        const v = opposite(edges[edge], u);
        if (order[v] >= 0) {
          low[u] = Math.min(low[u], order[v]);
          continue;
        }
        parent[v] = u;
        parentEdge[v] = edge;
        children[u]++;
        order[v] = low[v] = clock++;
        u = v;
        continue;
      }
      group.nodes++;
      component[u] = componentId;
      frontierCount[u] += Number(Boolean(nodes[u].frontier));
      const p = parent[u];
      if (p >= 0) {
        low[p] = Math.min(low[p], low[u]);
        frontierCount[p] += frontierCount[u];
        if (low[u] > order[p]) {
          bridges[parentEdge[u]] = 1;
          bridgeFrontier[parentEdge[u]] = frontierCount[u];
        }
        if (parent[p] >= 0 && low[u] >= order[p]) articulation[p] = 1;
      } else {
        articulation[u] = Number(children[u] > 1);
        group.frontier = frontierCount[u];
      }
      u = p;
    }
  }

  const leafDegree = Int32Array.from(nodes, (_, i) => degree(graph, i));
  const terminal = new Uint8Array(edges.length);
  const queue = [];
  for (let i = 0; i < nodes.length; i++) if (leafDegree[i] === 1 && !nodes[i].frontier) queue.push(i);
  for (let i = 0; i < queue.length; i++) {
    const u = queue[i];
    if (leafDegree[u] !== 1) continue;
    for (let j = offsets[u]; j < offsets[u + 1]; j++) {
      const id = incident[j];
      if (terminal[id]) continue;
      terminal[id] = 1;
      leafDegree[u]--;
      const v = opposite(edges[id], u);
      if (--leafDegree[v] === 1 && !nodes[v].frontier) queue.push(v);
      break;
    }
  }
  edges.forEach((edge, id) => {
    const group = groups[component[edge.a]];
    group.meters += edge.reportLength || 0;
    if (bridges[id] && bridgeFrontier[id] && bridgeFrontier[id] < group.frontier) bridges[id] = 2;
  });
  return { bridges, articulation, terminal, component, groups };
}

// Group adjacent geometry segments of one OSM way. Stop at a real junction,
// mode-specific barrier, or the analysis frontier. Rings and parallel edges remain.
export function streetSections(graph) {
  const { nodes, edges, offsets, incident } = graph;
  const assigned = new Int32Array(edges.length).fill(-1);
  const sections = [];
  function continuation(u, id) {
    if (degree(graph, u) !== 2 || nodes[u].frontier || nodes[u].blocked) return -1;
    const other = incident[offsets[u]] === id ? incident[offsets[u] + 1] : incident[offsets[u]];
    return other !== id && edges[id].way === edges[other].way && Math.abs(edges[id].offset - edges[other].offset) === 1
      ? other : -1;
  }
  function traverse(start, first) {
    const id = sections.length;
    const segments = [];
    const path = [start];
    let u = start;
    let e = first;
    while (e >= 0 && assigned[e] < 0) {
      assigned[e] = id;
      segments.push(e);
      u = opposite(edges[e], u);
      path.push(u);
      e = continuation(u, e);
    }
    sections.push({ id, segments, path });
  }
  edges.forEach((edge, i) => {
    if (assigned[i] >= 0) return;
    if (continuation(edge.a, i) < 0) traverse(edge.a, i);
    else if (continuation(edge.b, i) < 0) traverse(edge.b, i);
  });
  edges.forEach((edge, i) => {
    if (assigned[i] < 0) traverse(edge.a, i);
  });
  return { sections, assigned };
}

export function dependency(graph, section, report) {
  const { nodes, edges, offsets, incident } = graph;
  const cut = new Set(section.segments);
  const region = compileRegion(report);
  const ends = [section.path[0], section.path.at(-1)];
  function search(root) {
    const found = new Uint8Array(nodes.length);
    const edgeFound = new Uint8Array(edges.length);
    const queue = [root];
    const segments = [];
    let totalMeters = 0;
    let reportMeters = 0;
    let junctions = 0;
    let reportJunctions = 0;
    let frontier = 0;
    found[root] = 1;
    for (let i = 0; i < queue.length; i++) {
      const u = queue[i];
      frontier += Number(Boolean(nodes[u].frontier));
      if (degree(graph, u) >= 3) {
        junctions++;
        if (region.contains(nodes[u].point)) reportJunctions++;
      }
      for (let j = offsets[u]; j < offsets[u + 1]; j++) {
        const id = incident[j];
        if (cut.has(id)) continue;
        const edge = edges[id];
        if (!edgeFound[id]) {
          edgeFound[id] = 1;
          segments.push(id);
          totalMeters += edge.length;
          reportMeters += edge.reportLength || 0;
        }
        const v = opposite(edge, u);
        if (!found[v]) {
          found[v] = 1;
          queue.push(v);
        }
      }
    }
    return { found, segments, totalMeters, reportMeters, junctions, reportJunctions, frontier };
  }
  const first = search(ends[0]);
  if (first.found[ends[1]]) return null;
  const second = search(ends[1]);
  const affected = Boolean(first.frontier) !== Boolean(second.frontier)
    ? Number(Boolean(first.frontier)) : Number(first.totalMeters > second.totalMeters);
  return { sides: [first, second].map(({ found, ...side }) => side), affected };
}
