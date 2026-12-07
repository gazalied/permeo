import * as ml from './vendor/maplibre-gl.mjs';
import { collection, coverageOutline } from './atlas-model.mjs';

export const COLORS = {
  cycle: '#327b71', terminal: '#85739a', bridge: '#b45c24', conditional: '#69757e',
  dependency: '#b45c24', affected: '#bc3e68', minor: '#8a9a83', major: '#315e99',
  lost: '#b54931', gain: '#257983', sample: '#235f79', highlight: '#162c38',
};

const contextTiles = new Map();
const asBounds = ([w, s, e, n]) => [[w, s], [e, n]];
const geo = data => ({ type: 'geojson', data: data || collection() });
const layer = (id, source, type, paint, filter) => ({ id, source, type, paint, ...(filter ? { filter } : {}) });
const equal = (name, value) => ['==', ['get', name], value];

async function getContext(key) {
  if (!contextTiles.has(key)) {
    const task = (async () => {
      const file = await fetch('./streets/' + key + '.json.gz');
      if (!file.ok) throw Error('Map context tile unavailable');
      const bytes = new Uint8Array(await file.arrayBuffer());
      const stream = bytes[0] === 31 && bytes[1] === 139
        ? new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')) : new Blob([bytes]).stream();
      return new Response(stream).json();
    })();
    if (contextTiles.size >= 18) contextTiles.delete(contextTiles.keys().next().value);
    contextTiles.set(key, task);
    task.catch(() => contextTiles.delete(key));
  }
  return contextTiles.get(key);
}

function contextGeometry(rows) {
  return collection([2, 1, 0].map(band => {
    const coordinates = [];
    for (const row of rows) {
      const ints = row[band];
      for (let i = 0; i < ints.length; i += 4) {
        coordinates.push([[ints[i] / 1e6, ints[i + 1] / 1e6], [ints[i + 2] / 1e6, ints[i + 3] / 1e6]]);
      }
    }
    return { type: 'Feature', properties: { band }, geometry: { type: 'MultiLineString', coordinates } };
  }));
}

export function mapStyle(region, idx) {
  const [w, s, e, n] = idx.bounds;
  return {
    version: 8,
    sources: {
      region: geo(region), context: geo(), report: geo(), buffer: geo(), roads: geo(),
      deps: geo(), selection: geo(), nodes: geo(), od: geo(), samples: geo(), closed: geo(),
      overview: { type: 'image', coordinates: [[w, n], [e, n], [e, s], [w, s]],
        url: new URL('./streets/overview.png', import.meta.url).href },
    },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': '#e0e9e5' } },
      layer('land', 'region', 'fill', { 'fill-color': '#eef0e4', 'fill-opacity': .86 }),
      layer('districts', 'region', 'line', { 'line-color': '#b0c2b5', 'line-width': 1 }),
      layer('overview', 'overview', 'raster', { 'raster-opacity': .48, 'raster-fade-duration': 0, 'raster-saturation': -1 }),
      layer('context', 'context', 'line', {
        'line-color': ['match', ['get', 'band'], 0, '#a7b39e', 1, '#bdc6b4', '#cdd3c5'],
        'line-width': ['match', ['get', 'band'], 0, 1.25, 1, .8, .55], 'line-opacity': .75,
      }),
      layer('buffer', 'buffer', 'line', { 'line-color': '#708c7f', 'line-width': 1.5, 'line-dasharray': [3, 3] }),
      { ...layer('roads', 'roads', 'line', {
        'line-color': COLORS.cycle, 'line-width': 2.1, 'line-opacity': .92,
      }), layout: { 'line-join': 'round', 'line-cap': 'round' } },
      layer('deps', 'deps', 'line', { 'line-width': 4, 'line-color': COLORS.affected, 'line-opacity': .9 }),
      layer('report', 'report', 'line', { 'line-color': '#376c62', 'line-width': 1.7 }),
      layer('od', 'od', 'line', { 'line-color': ['case', ['get', 'connected'], '#326483', '#b54d37'],
        'line-width': 1.15, 'line-opacity': .43, 'line-dasharray': [4, 3] }),
      layer('junctions', 'nodes', 'circle', {
        'circle-color': ['case', ['get', 'cut'], '#ca7537', '#e9f1e8'], 'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 1.5, 15, 2.4],
        'circle-stroke-color': '#405950', 'circle-stroke-width': .8,
      }),
      layer('samples', 'samples', 'circle', {
        'circle-radius': ['match', ['get', 'status'], 'lost', 5, 3.2],
        'circle-color': ['match', ['get', 'status'], 'lost', COLORS.lost, COLORS.sample],
        'circle-stroke-color': '#fbf7e9', 'circle-stroke-width': 1.15,
      }),
      layer('selection', 'selection', 'line', { 'line-color': COLORS.highlight, 'line-width': 4.5 }),
      layer('closed', 'closed', 'line', { 'line-color': '#fff5de', 'line-width': 3.4, 'line-dasharray': [1, 1.4] }),
    ],
  };
}

export async function openAtlas(container, region, idx, onPick) {
  ml.setWorkerUrl(new URL('./vendor/maplibre-gl-worker.mjs', import.meta.url).href);
  const map = new ml.Map({
    container, style: mapStyle(region, idx), center: [106.6991754, -6.2901821], zoom: 13,
    maxZoom: 19, minZoom: 7, dragRotate: false, touchPitch: false, attributionControl: false,
    maxBounds: [[105.95, -7.19], [107.69, -4.93]],
  });
  map.touchZoomRotate.disableRotation();
  map.addControl(new ml.NavigationControl({ showCompass: false }), 'top-right');
  map.addControl(new ml.ScaleControl({ maxWidth: 110, unit: 'metric' }), 'bottom-left');
  map.addControl(new ml.AttributionControl({
    compact: true, customAttribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · <a href="https://www.geoboundaries.org/">geoBoundaries</a>',
  }), 'bottom-right');

  await new Promise((resolve, reject) => {
    map.once('load', resolve);
    map.once('error', event => { if (!map.isStyleLoaded()) reject(event.error); });
  });
  const set = (id, data = collection()) => map.getSource(id).setData(data);
  let request = 0;
  let lastKeys = null;
  async function showContext() {
    const id = ++request;
    const view = map.getBounds();
    const keys = map.getZoom() >= 10.8 ? idx.keys.filter(key => {
      const [x, y] = key.split('_').map(Number);
      return x >= Math.floor(view.getWest() / idx.step) && x <= Math.floor(view.getEast() / idx.step)
        && y >= Math.floor(view.getSouth() / idx.step) && y <= Math.floor(view.getNorth() / idx.step);
    }) : [];
    if (keys.join() === lastKeys && keys.length <= 9) return;
    if (!keys.length || keys.length > 9) {
      lastKeys = null;
      set('context');
      map.setPaintProperty('overview', 'raster-opacity', .48);
      return;
    }
    try {
      const rows = await Promise.all(keys.map(getContext));
      if (id !== request) return;
      lastKeys = keys.join();
      set('context', contextGeometry(rows));
      map.setPaintProperty('overview', 'raster-opacity', 0);
    } catch {
      if (id !== request) return;
      lastKeys = null;
      set('context');
      map.setPaintProperty('overview', 'raster-opacity', .48);
    }
  }
  map.on('moveend', showContext);
  void showContext();
  map.on('click', event => {
    const { x, y } = event.point;
    const hits = map.queryRenderedFeatures([[x - 6, y - 6], [x + 6, y + 6]], { layers: ['junctions', 'roads'] });
    let nearest;
    let best = 36;
    const consider = (feature, distance) => {
      if (distance < best) {
        best = distance;
        nearest = feature;
      }
    };
    for (const feature of hits) {
      const { coordinates, type } = feature.geometry;
      if (type === 'Point') {
        const point = map.project(coordinates);
        const distance = (x - point.x) ** 2 + (y - point.y) ** 2;
        if (distance <= 9) consider(feature, distance * .5);
        continue;
      }
      for (const line of type === 'LineString' ? [coordinates] : coordinates) {
        for (let i = 1; i < line.length; i++) {
          const first = map.project(line[i - 1]);
          const last = map.project(line[i]);
          const dx = last.x - first.x;
          const dy = last.y - first.y;
          const t = Math.max(0, Math.min(1, ((x - first.x) * dx + (y - first.y) * dy) / (dx * dx + dy * dy || 1)));
          consider(feature, (x - first.x - t * dx) ** 2 + (y - first.y - t * dy) ** 2);
        }
      }
    }
    if (nearest) onPick(nearest.layer.id, nearest.properties.id);
  });
  map.on('mouseenter', 'roads', () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'roads', () => { map.getCanvas().style.cursor = ''; });

  return {
    map, set,
    locate(report, context) {
      for (const [key, box] of [['report', report], ['buffer', context]]) {
        set(key, box ? collection([coverageOutline(box)]) : collection());
      }
    },
    fit(report, open) {
      const mobile = matchMedia('(max-width: 700px)').matches;
      const pad = mobile ? { top: 82, bottom: open ? 285 : 76, left: 24, right: 24 }
        : { top: 56, bottom: 54, left: open ? 396 : 45, right: 88 };
      map.fitBounds(asBounds(report), { padding: pad, duration: 0, maxZoom: 16.7 });
    },
    layer(name, comparing, maxLoad, maxChange) {
      const topologyColor = ['match', ['get', 'category'], 'cycle', COLORS.cycle, 'terminal', COLORS.terminal,
        'bridge', COLORS.bridge, COLORS.conditional];
      let color = topologyColor;
      let width = ['interpolate', ['linear'], ['zoom'], 10, 1.15, 14, 2.25, 18, 4];
      if (name === 'dependency') {
        color = ['match', ['get', 'category'], 'bridge', COLORS.dependency, 'conditional', COLORS.conditional,
          'terminal', '#9b7a86', '#93a494'];
      }
      if (name === 'hierarchy') {
        const majors = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'];
        color = ['match', ['get', 'kind'], majors.concat(majors.map(value => value + '_link')), COLORS.major, COLORS.minor];
      }
      if (name === 'direction') color = '#829f96';
      if (name === 'movement') {
        const max = Math.max(2, comparing ? maxChange : maxLoad);
        const value = ['get', comparing ? 'change' : 'load'];
        color = comparing ? ['interpolate', ['linear'], value, -max, COLORS.lost, 0, '#a6b4a4', max, COLORS.gain]
          : ['interpolate', ['linear'], value, 0, '#a6b4a4', Math.max(1, max * .28), '#487889', max, '#192c64'];
        width = ['interpolate', ['linear'], ['abs', value], 0, .9, max, 6.4];
      }
      map.setPaintProperty('roads', 'line-color', color);
      map.setPaintProperty('roads', 'line-width', width);
      map.setLayoutProperty('junctions', 'visibility', name === 'topology' && map.getZoom() > 12 ? 'visible' : 'none');
      map.setLayoutProperty('samples', 'visibility', comparing || name === 'direction' || name === 'movement' ? 'visible' : 'none');
      map.setLayoutProperty('od', 'visibility', name === 'direction' ? 'visible' : 'none');
    },
  };
}
