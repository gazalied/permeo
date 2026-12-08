import { at, compileRegion } from './study-region.mjs';
import { buildGraph, degree, dependency, streetSections, topology } from './atlas-graph.mjs';
import { compareAxes, compareRoutes, directional, representativeJourney, routeAnalysis, routingGraph, sampleFeatures, sampleGrid } from './atlas-routing.mjs';

export const collection = (features = []) => ({ type: 'FeatureCollection', features });

export function tileFeature(id, coordinates, properties = {}, type = 'LineString') {
  return { type: 'Feature', id, geometry: { type, coordinates }, properties: { id, ...properties } };
}

function classification(analysis, id) {
  if (analysis.bridges[id] === 2) return 'conditional';
  if (analysis.terminal[id]) return 'terminal';
  if (analysis.bridges[id]) return 'bridge';
  return 'cycle';
}

export function createStudy(tiles, manifest, plan, options) {
  const graph = buildGraph(tiles, manifest, plan, options);
  const region = compileRegion(plan.report);
  if (!graph.edges.some(edge => edge.reportLength > 0)) throw new Error('No eligible streets inside this study boundary.');
  const analysis = topology(graph);
  const { sections } = streetSections(graph);
  const visible = [];
  const junctions = [];
  const reportedComponents = new Set();
  const summary = { sections: 0, kilometers: 0, terminal: 0, bridge: 0, cycle: 0, conditional: 0,
    junctions: 0, articulation: 0, components: 0, frontierComponents: 0, unknown: 0, largestComponentShare: null };
  for (const section of sections) {
    const ids = section.segments;
    const length = ids.reduce((sum, id) => sum + graph.edges[id].reportLength, 0);
    if (!length) continue;
    const first = graph.edges[ids[0]];
    const category = classification(analysis, ids[0]);
    const component = analysis.component[first.a];
    const uncertain = Boolean(first.flags & 32) || section.path.some(id => graph.nodes[id].uncertain);
    const properties = { category, component, kind: first.kind, uncertain, reportLength: length };
    section.visible = properties;
    visible.push(section);
    summary.sections++;
    summary.kilometers += length / 1000;
    summary[category]++;
    if (uncertain) summary.unknown++;
    reportedComponents.add(component);
  }
  for (const [id, node] of graph.nodes.entries()) {
    const ways = degree(graph, id);
    if (ways < 3 || !region.contains(node.point)) continue;
    const cut = Boolean(analysis.articulation[id]);
    junctions.push(tileFeature(id, node.point, { degree: ways, cut }, 'Point'));
    summary.junctions++;
    if (cut) summary.articulation++;
  }
  summary.components = reportedComponents.size;
  summary.frontierComponents = [...reportedComponents].filter(id => analysis.groups[id].frontier).length;
  let largest = 0;
  for (const id of reportedComponents) largest = Math.max(largest, analysis.groups[id].meters);
  summary.largestComponentShare = largest / (summary.kilometers * 1000);
  return { graph, analysis, sections, visible, junctions, summary, plan, options, routing: null, baseline: null };
}

export function roadFeatures(study, simulation, comparison) {
  const { visible, graph } = study;
  return collection(visible.map(section => {
    let load = 0;
    let after = 0;
    if (simulation) {
      for (const id of section.segments) {
        if (!graph.edges[id].reportLength) continue;
        load = Math.max(load, simulation.loads[id]);
        if (comparison) after = Math.max(after, comparison.loads[id]);
      }
    }
    const measured = section.segments.find(id => graph.edges[id].reportLength > 0);
    const edge = graph.edges[measured];
    const lines = [];
    let current = [];
    for (const [i, id] of section.segments.entries()) {
      const a = graph.nodes[section.path[i]].point;
      const b = graph.nodes[section.path[i + 1]].point;
      const segment = graph.edges[id];
      const reversed = segment.a !== section.path[i];
      const parts = reversed ? segment.reportParts.map(([x, y]) => [1 - y, 1 - x]).reverse() : segment.reportParts;
      if (!parts.length) current = [];
      for (const [from, to] of parts) {
        if (!current.length || from > 0) {
          current = [at(a, b, from)];
          lines.push(current);
        }
        current.push(at(a, b, to));
        if (to < 1) current = [];
      }
    }
    return tileFeature(section.id, lines, {
      ...section.visible, name: edge.name, way: edge.way, first: Math.min(...section.segments.map(id => graph.edges[id].offset)),
      last: Math.max(...section.segments.map(id => graph.edges[id].offset)), load, after, change: after - load,
    }, 'MultiLineString');
  }));
}

export function extentFeatures(graph, segments) {
  const coordinates = segments.map(id => {
    const { a, b } = graph.edges[id];
    return [graph.nodes[a].point, graph.nodes[b].point];
  });
  return coordinates.length ? collection([tileFeature(0, coordinates, {}, 'MultiLineString')]) : collection();
}

export function inspectSection(study, id, side = null) {
  const section = study.sections[id];
  if (!section?.visible) throw new Error('This road is outside the reporting boundary.');
  const { graph, plan } = study;
  const edge = graph.edges[section.segments[0]];
  const closed = section.visible.category === 'cycle' ? null : dependency(graph, section, plan.report);
  const chosenSide = side ?? closed?.affected;
  return {
    name: edge.name, kind: edge.kind, osm: edge.way, level: edge.level, direction: edge.direction,
    bridge: Boolean(edge.flags & 64), tunnel: Boolean(edge.flags & 128), toll: Boolean(edge.flags & 16),
    ...section.visible, clippedComponent: study.analysis.groups[section.visible.component].frontier > 0,
    dependencies: closed?.sides.map(({ segments, ...stats }) => stats), chosenSide,
    depends: closed ? extentFeatures(graph, closed.sides[chosenSide].segments) : collection(),
  };
}

export function componentFeatures(study, component) {
  const { graph, analysis } = study;
  const segments = [];
  graph.edges.forEach((edge, id) => {
    if (analysis.component[edge.a] === component) segments.push(id);
  });
  return extentFeatures(graph, segments);
}

export function makeRoutes(study, progress) {
  if (!study.routing) {
    study.grid = sampleGrid(study.graph, study.plan.report, study.options.grid);
    study.routing = routingGraph(study.graph, study.grid.samples);
  }
  if (!study.baseline) study.baseline = routeAnalysis(study.routing, new Set(), progress);
  return study.baseline;
}

export function closure(study, section, progress) {
  if (!study.sections[section]?.visible) throw new Error('Choose a road section inside the study area.');
  const baseline = makeRoutes(study, progress);
  const found = study.sections[section];
  const after = routeAnalysis(study.routing, new Set(found.segments), progress);
  return { after, comparison: compareRoutes(baseline, after) };
}

function odOverlay(study, rows, bearing) {
  if (bearing === null) return collection();
  return collection(rows.filter(row => row.bearing === bearing)
    .map((row, id) => tileFeature(id, [study.routing.stops[row.i].point, study.routing.stops[row.j].point],
      { connected: Number.isFinite(row.distance) })));
}

export function routeDisplay(study, band, bearing, scenario, withRoads, custom) {
  const { baseline, grid } = study;
  const rows = custom ? baseline.rows.filter(row => row.straight >= custom[0] && row.straight < custom[1]).map(row => ({ ...row, band }))
    : baseline.rows.filter(row => row.band === band);
  const example = bearing === null ? null : representativeJourney(study.routing, rows, bearing);
  const statuses = [];
  for (const id of scenario?.comparison.lostSamples || []) statuses[id] = 'lost';
  return {
    baseline: baseline.summary,
    after: scenario?.after.summary,
    comparison: scenario?.comparison,
    grid: { size: grid.size, missed: grid.missed, outside: grid.outside, radius: grid.radius, used: grid.samples.length },
    bins: directional(rows, band),
    cardinal: compareAxes(rows, band),
    diagonal: compareAxes(rows, band, [[1, 5], [3, 7]]),
    samples: collection(sampleFeatures(grid.samples, study.plan.report, statuses)),
    bearings: odOverlay(study, rows, bearing),
    example,
    roads: withRoads ? roadFeatures(study, baseline, scenario?.after) : undefined,
  };
}

export function coverageOutline(bounds) {
  const [w, s, e, n] = bounds;
  return tileFeature(0, [[w, s], [w, n], [e, n], [e, s], [w, s]]);
}
