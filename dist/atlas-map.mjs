import * as ml from './vendor/maplibre-gl.mjs';
import { collection, tileFeature } from './atlas-model.mjs';
import { bytes } from './tile-data.mjs';
import { geometryBounds } from './study-region.mjs';

export const COLORS = {
  cycle: '#41897d', terminal: '#9ca4a6', cut: '#a34629', dependent: '#a164a8',
  uncertain: '#8184a5', excluded: '#aaa197', walkOnly: '#297785',
  toll: '#5d5d9a', arterial: '#3e5264', collector: '#80939c', local: '#9caaa4', paths: '#a89279',
  known: '#237f71', estimated: '#ae7827', widthUnknown: '#c3c2b6',
  link: '#ca6841', route: '#265c93', movement: '#172857', quiet: '#a4b0a8',
};

const empty = collection();
const roadSource = { source: 'streets', 'source-layer': 'roads' };
const geo = data => ({ type: 'geojson', data: data || empty });
const mk = (id, type, source, paint, layout = {}, filter) => ({
  id, type, ...source, paint, layout, ...(filter ? { filter } : {}),
});
const value = property => ['coalesce', ['get', property], 0];
const theme = ['get', 'h'];
const range = (property, min, max) => ['all', ['>=', value(property), min], ['<=', value(property), max]];
const exact = (property, id) => ['==', ['get', property], id];
const falseFilter = ['==', ['get', 'h'], -1];
const groupLayers = ['network', 'excluded'];
const roadWidth = ['interpolate', ['linear'], ['zoom'], 8, .6, 10, .95, 12, 1.4, 14, 1.9, 17, 3.1];
const labelFont = ['Noto Sans Regular'];
const bit = (field, divisor) => ['==', ['%', ['floor', ['/', value(field), divisor]], 2], 1];
const hierarchy = ['case', ['==', ['%', ['floor', ['/', value('f'), 16]], 2], 1], COLORS.toll,
  ['match', theme, [0, 1, 2], COLORS.arterial, [3, 4], COLORS.collector, 7, COLORS.paths, COLORS.local]];

function labels(id, source, minzoom, filter, placement, size, color, halo) {
  return {
    ...mk(id, 'symbol', source, { 'text-color': color, 'text-halo-color': halo, 'text-halo-width': 1.15 },
      { 'text-field': ['get', 'name'], 'text-font': labelFont, 'text-size': size,
        'symbol-placement': placement, 'symbol-spacing': 250, 'text-max-width': 15 }, filter),
    minzoom,
  };
}

function createStyle(region, context, places, tileIndex) {
  const minzoom = 8;
  return {
    version: 8,
    glyphs: new URL('./fonts/{fontstack}/{range}.pbf', import.meta.url).href.replaceAll('%7B', '{').replaceAll('%7D', '}'),
    sources: {
      streets: { type: 'vector', tiles: ['permeo://{z}/{x}/{y}'], minzoom, maxzoom: tileIndex.maxZoom,
        bounds: [106.28, -6.88, 107.38, -5.14] },
      region: geo(region), context: geo(context), labels: geo(places),
      area: geo(), draft: geo(), routeRoads: geo(), samples: geo(), bearings: geo(), chord: geo(), example: geo(), picked: geo(),
    },
    layers: [
      { id: 'paper', type: 'background', paint: { 'background-color': '#eef0e7' } },
      mk('region-fill', 'fill', { source: 'region' }, { 'fill-color': '#f5f3e8', 'fill-opacity': .85 }),
      mk('district-boundaries', 'line', { source: 'region' }, { 'line-color': '#b5bfb4', 'line-width': .9 }),
      mk('water', 'fill', { source: 'context' }, { 'fill-color': '#c1d9dc' }, {}, exact('kind', 'water')),
      mk('river', 'line', { source: 'context' }, { 'line-color': '#8db8c4', 'line-width': 1.35 }, {}, exact('kind', 'waterway')),
      mk('rail', 'line', { source: 'context' }, { 'line-color': '#8b7b70', 'line-width': 1.05,
        'line-dasharray': [3, 2], 'line-opacity': .72 }, {}, exact('kind', 'rail')),
      mk('network', 'line', roadSource, { 'line-color': hierarchy, 'line-width': roadWidth, 'line-opacity': .9 },
        { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ['-', 10, theme] }),
      mk('excluded', 'line', roadSource, { 'line-color': COLORS.excluded, 'line-width': roadWidth, 'line-opacity': .93,
        'line-dasharray': [2, 1.6] }, { 'line-cap': 'round' }, falseFilter),
      mk('dependent-extent', 'line', roadSource, { 'line-color': '#9a3e86', 'line-width': 4, 'line-opacity': .9 },
        { 'line-cap': 'round' }, falseFilter),
      mk('connector', 'line', roadSource, { 'line-color': '#9a392d', 'line-width': 5, 'line-opacity': .98 },
        { 'line-cap': 'round' }, falseFilter),
      mk('routeRoads', 'line', { source: 'routeRoads' }, { 'line-color': COLORS.movement, 'line-width': 2 },
        { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ['abs', value('weight')] }),
      mk('boundary-casing', 'line', { source: 'area' }, { 'line-color': '#fcfaf1', 'line-width': 3.3, 'line-opacity': .8 }),
      mk('boundary', 'line', { source: 'area' }, { 'line-color': '#416c76', 'line-width': 1.75, 'line-opacity': .9, 'line-dasharray': [4, 2] }),
      mk('bearings', 'line', { source: 'bearings' }, {
        'line-color': ['case', ['get', 'connected'], '#567b9e', '#ad6856'],
        'line-opacity': .35, 'line-width': 1.1, 'line-dasharray': [3, 2],
      }),
      mk('chord', 'line', { source: 'chord' }, { 'line-color': COLORS.link, 'line-width': 2.5, 'line-dasharray': [3, 2] }),
      mk('example-outline', 'line', { source: 'example' }, { 'line-color': '#f9f7ee', 'line-width': 6 }),
      mk('example-line', 'line', { source: 'example' }, { 'line-color': COLORS.route, 'line-width': 4 }, { 'line-cap': 'round' }),
      mk('sample-dots', 'circle', { source: 'samples' }, {
        'circle-radius': ['match', ['get', 'status'], 'lost', 5, 3],
        'circle-color': ['match', ['get', 'status'], 'lost', '#9a392d', '#2f627a'],
        'circle-stroke-color': '#fffaf0', 'circle-stroke-width': 1.2,
      }),
      { ...mk('junctions', 'circle', { source: 'streets', 'source-layer': 'junctions' },
        { 'circle-radius': 1.35, 'circle-color': '#59736d', 'circle-opacity': .85 }), minzoom: 16 },
      { ...mk('barriers', 'circle', { source: 'streets', 'source-layer': 'barriers' },
        { 'circle-radius': 3.1, 'circle-color': ['case', bit('f', 4), '#ba8041', '#78573d'], 'circle-stroke-color': '#faf7ec', 'circle-stroke-width': 1.1 }), minzoom: 16 },
      { ...mk('stations', 'circle', { source: 'context' }, { 'circle-radius': 3.2,
        'circle-color': '#706372', 'circle-opacity': .9, 'circle-stroke-width': 1, 'circle-stroke-color': '#fff9ed' },
      {}, ['==', ['get', 'kind'], 'station']), minzoom: 12 },
      labels('city-names', { source: 'labels' }, 8, exact('level', 5), 'point', 13, '#4b5b56', '#f4f3eb'),
      labels('district-names', { source: 'labels' }, 11, exact('level', 6), 'point', 12, '#4d665e', '#f7f5ec'),
      labels('village-names', { source: 'labels' }, 14, exact('level', 7), 'point', 11, '#657167', '#f7f5ec'),
      labels('station-names', { source: 'context' }, 13, ['in', ['get', 'kind'], ['literal', ['station', 'landmark']]],
        'point', 10, '#695c6c', '#f9f6ea'),
      labels('water-names', { source: 'context' }, 12, ['==', ['get', 'kind'], 'waterway'],
        'line', 11, '#4d7b8c', '#edf4ef'),
      labels('main-road-names', roadSource, 11, ['all', ['<=', theme, 4], ['!=', ['get', 'name'], '']],
        'line', 10.5, '#53656c', '#fbf9ef'),
      labels('local-road-names', roadSource, 16, ['all', ['>', theme, 4], ['!=', ['get', 'name'], '']],
        'line', 10, '#637067', '#fbf9ef'),
      mk('picked', 'line', { source: 'picked' }, { 'line-color': '#243b42', 'line-width': 3.4 }, { 'line-cap': 'round' }),
      mk('draft-line', 'line', { source: 'draft' }, { 'line-color': '#bd673e', 'line-width': 2.4, 'line-dasharray': [3, 2] }),
    ],
  };
}

function distanceToFeature(map, feature, point) {
  if (feature.geometry.type === 'Point') return map.project(feature.geometry.coordinates).dist(point);
  let best = Infinity;
  const lines = feature.geometry.type === 'LineString' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const a = map.project(line[i - 1]), b = map.project(line[i]);
      const dx = b.x - a.x, dy = b.y - a.y;
      const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
      best = Math.min(best, Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy));
    }
  }
  return best;
}

export function modeKey(mode, tolls) {
  return mode === 'physical' ? 'p' : mode === 'walk' ? 'w' : tolls ? 'c' : 'n';
}

export async function openAtlas(container, region, context, index, tileIndex, hooks) {
  ml.setWorkerUrl(new URL('./vendor/maplibre-gl-worker.mjs', import.meta.url).href);
  const available = new Map(Object.entries(tileIndex.zooms).map(([zoom, keys]) => [zoom, new Set(keys)]));
  ml.addProtocol('permeo', async (request, abort) => {
    const [z, x, y] = request.url.slice('permeo://'.length).split('/');
    if (!available.get(z)?.has(x + '/' + y)) return { data: new ArrayBuffer(0) };
    return { data: await bytes(new URL('./explore/tiles/' + z + '/' + x + '/' + y + '.pbf', import.meta.url), abort.signal) };
  });
  const points = collection(index.areas.map(area => tileFeature(area.id, area.center,
    { name: area.name, level: area.level }, 'Point')));
  const map = new ml.Map({
    container, style: createStyle(region, context, points, tileIndex), center: [106.7116, -6.3106], zoom: 13.1,
    minZoom: 6, maxZoom: 19, maxBounds: [[103.9, -9], [110, -4]],
    pitchWithRotate: false, dragRotate: false, touchPitch: false, attributionControl: false,
  });
  map.touchZoomRotate.disableRotation();
  map.addControl(new ml.AttributionControl({
    compact: true, customAttribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · <a href="https://www.geoboundaries.org/">geoBoundaries</a>',
  }), 'bottom-right');
  map.addControl(new ml.ScaleControl({ maxWidth: 90, unit: 'metric' }), 'bottom-left');
  await new Promise((resolve, reject) => {
    map.once('load', resolve);
    map.once('error', event => { if (!map.isStyleLoaded()) reject(event.error); });
  });

  const set = (id, data = empty) => map.getSource(id).setData(data);
  let draft = false;
  let markers = [];
  let mode = 'w';
  map.on('click', event => {
    if (draft) {
      hooks.draw(event.lngLat.toArray());
      return;
    }
    const { x, y } = event.point;
    const hits = map.queryRenderedFeatures([[x - 7, y - 7], [x + 7, y + 7]],
      { layers: ['junctions', 'barriers', ...groupLayers] });
    let selected;
    let distance = 7;
    for (const hit of hits) {
      const metric = distanceToFeature(map, hit, event.point);
      if (metric < distance) {
        distance = metric;
        selected = hit;
      }
      if (hit.layer.id === 'barriers' && metric < 4.5) {
        selected = hit;
        break;
      }
    }
    hooks.pick(selected || null);
  });
  for (const layer of groupLayers) {
    map.on('mouseenter', layer, () => { if (!draft) map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', layer, () => { if (!draft) map.getCanvas().style.cursor = ''; });
  }

  return {
    map, set,
    showArea(geometry) { set('area', geometry ? collection([{ type: 'Feature', geometry, properties: {} }]) : empty); },
    fit(geometry) {
      const [w, s, e, n] = geometryBounds(geometry);
      const mobile = matchMedia('(max-width: 680px)').matches;
      const padding = mobile ? { top: 22, bottom: container.clientHeight * .38 + 28, left: 16, right: 16 }
        : { top: 22, bottom: 55, left: Math.min(402, container.clientWidth * .46), right: 55 };
      map.fitBounds([[w, s], [e, n]], { padding, duration: 0, maxZoom: 17.5 });
    },
    draftMode(enabled, vertices, onMove) {
      draft = enabled;
      map.getCanvas().style.cursor = enabled ? 'crosshair' : '';
      if (enabled) map.doubleClickZoom.disable();
      else map.doubleClickZoom.enable();
      const outline = vertices.length >= 3 ? [...vertices, vertices[0]] : vertices;
      set('draft', outline.length >= 2 ? collection([tileFeature(0, outline)]) : empty);
      for (const marker of markers) marker.remove();
      markers = [];
      vertices.forEach((coordinate, i) => {
        const item = document.createElement('div');
        item.className = 'lasso-corner';
        item.setAttribute('aria-label', 'Polygon corner ' + (i + 1));
        item.addEventListener('click', event => event.stopPropagation());
        const marker = new ml.Marker({ element: item, draggable: true }).setLngLat(coordinate).addTo(map);
        marker.on('dragend', () => onMove(i, marker.getLngLat().toArray()));
        markers.push(marker);
      });
    },
    layer(layer, network, subset) {
      mode = network;
      const member = ['>', value(mode + 'g'), 0];
      const cls = value(mode);
      const eligible = ['>', cls, 0];
      const ordinary = subset === 'major' ? ['<=', theme, 4] : subset === 'local' ? ['>', theme, 4] : ['>=', theme, 0];
      const width = roadWidth;
      let color = hierarchy;
      if (layer === 'dependency') color = ['case', ['==', cls, 3], COLORS.cut, ['==', cls, 4], COLORS.uncertain,
        member, COLORS.dependent, ['==', cls, 2], COLORS.terminal, ['<=', theme, 3], COLORS.arterial, COLORS.cycle];
      if (layer === 'connections') color = ['match', cls, 1, COLORS.cycle, 2, COLORS.terminal, 3, COLORS.cut, 4, COLORS.uncertain, COLORS.excluded];
      if (layer === 'width') color = ['match', value('size'), 1, COLORS.known, 2, COLORS.estimated, COLORS.widthUnknown];
      if (layer === 'directions' || layer === 'movement') color = ['case', ['<=', theme, 3], '#84988f', '#b0baae'];
      const visible = mode === 'p' && layer !== 'width' ? ['any', ['has', 'w'], ['has', 'c']] : eligible;
      map.setFilter('network', layer === 'width' ? ['has', 'h'] : ['all', visible, ordinary]);
      map.setFilter('excluded', layer === 'width' ? falseFilter : ['!', ['all', visible, ordinary]]);
      map.setPaintProperty('network', 'line-color', color);
      map.setPaintProperty('network', 'line-width', layer === 'dependency'
        ? ['interpolate', ['linear'], ['zoom'], 8, .6, 11, 1.05, 13, ['case', ['==', cls, 3], 2.5, member, 2, 1.5],
          17, ['case', ['==', cls, 3], 4.3, member, 3.2, 2.7]] : width);
      map.setPaintProperty('excluded', 'line-color', ['case', ['all', ['in', mode, ['literal', ['c', 'n']]], ['has', 'w'], ['!', ['has', 'c']]],
        COLORS.walkOnly, COLORS.excluded]);
      map.setFilter('junctions', ['has', mode]);
      map.setLayoutProperty('junctions', 'visibility', layer === 'connections' ? 'visible' : 'none');
    },
    showImpact(cut, side = 0) {
      if (!cut) {
        for (const id of ['dependent-extent', 'connector']) map.setFilter(id, falseFilter);
        return;
      }
      const [edge, lo, hi, from, to] = cut;
      const selected = exact(mode + 'x', edge);
      const ordinal = mode + 'b';
      const dependency = side === 0 ? range(ordinal, lo, hi)
        : ['all', range(ordinal, from, to), ['!', range(ordinal, lo, hi)]];
      map.setFilter('dependent-extent', ['all', dependency, ['!', selected]]);
      map.setFilter('connector', selected);
    },
    routes(data, layer, showSamples) {
      const roads = layer === 'movement' ? data?.roads?.features || [] : [];
      const comparison = Boolean(data?.comparison);
      const weight = comparison ? 'change' : 'load';
      const result = roads.filter(feature => feature.properties[weight])
        .map(feature => ({ ...feature, properties: { ...feature.properties, weight: feature.properties[weight] } }));
      const max = result.reduce((bound, row) => Math.max(bound, Math.abs(row.properties.weight)), 2);
      set('routeRoads', collection(result));
      map.setPaintProperty('routeRoads', 'line-width', ['interpolate', ['linear'], ['abs', value('weight')], 0, .8, max, 7.2]);
      map.setPaintProperty('routeRoads', 'line-color', comparison
        ? ['interpolate', ['linear'], value('weight'), -max, '#b34735', 0, '#d0cbbb', max, '#166f7c']
        : ['interpolate', ['linear'], value('weight'), 0, '#647f9d', max, COLORS.movement]);
      set('samples', showSamples ? data?.samples : undefined);
      set('bearings', layer === 'directions' && showSamples ? data?.bearings : undefined);
      const example = layer === 'directions' ? data?.example : null;
      set('example', example ? collection([tileFeature(1, example.path)]) : empty);
      set('chord', example ? collection([tileFeature(1, example.chord)]) : empty);
    },
  };
}
