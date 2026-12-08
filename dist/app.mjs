import { COLORS, modeKey, openAtlas } from './atlas-map.mjs';
import { collection } from './atlas-model.mjs';
import { planStudy } from './atlas-graph.mjs';
import { geometryBounds, lassoPolygon, insideBox } from './study-region.mjs';
import { PLACES } from './atlas-places.mjs';
import { jsonData } from './tile-data.mjs';

const $ = id => document.getElementById(id);
const number = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
const fmt = value => value === null || value === undefined ? '—' : number.format(value);
const pct = value => value === null || value === undefined ? '—' : fmt(value * 100) + '%';
const km = value => fmt(value / 1000) + ' km';
const NETWORKS = { physical: 'Physical', walk: 'Walk', car: 'Car' };
const LAYERS = {
  dependency: ['Dependency', 'Which neighborhoods rely on a single connection?'],
  connections: ['Connections', 'Where can streets connect through, and where do they end?'],
  hierarchy: ['Major roads', 'How do main corridors connect the surrounding local streets?'],
  directions: ['Directions', 'Which directions are harder to travel?'],
  movement: ['Movement', 'Which roads carry the most sampled shortest paths?'],
  width: ['Width data', 'Where does OpenStreetMap record how wide a road is?'],
};
const ARROWS = ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'];
const state = {
  atlas: null, manifest: null, index: [], byId: new Map(), mode: 'walk', layer: 'dependency', area: null,
  picked: null, impact: null, side: 0, drawing: null, study: null, routes: null, worker: null,
  request: 0, busy: null, queryEpoch: 0, inspectEpoch: 0, bearing: null, scenario: null,
  notice: null, open: false, selectedSearch: 0, searchRows: [], pauseAnalysis: false, inspection: new Map(),
};

function el(tag, text, klass) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (klass) element.className = klass;
  return element;
}
function metrics(rows) {
  const list = el('dl', '', 'metrics');
  for (const [label, value] of rows) list.append(el('dt', label), el('dd', String(value)));
  return list;
}
function status(text, fraction = null) {
  $('status').textContent = text;
  $('progress').hidden = fraction === null;
  if (fraction !== null) $('progress').value = fraction;
}
function toast(message) {
  $('notice').hidden = !message;
  $('notice').textContent = message;
  clearTimeout(state.notice);
  if (message) state.notice = setTimeout(() => { $('notice').hidden = true; }, 4800);
}
function opened(open) {
  state.open = open;
  $('panelBody').hidden = !open;
  $('panelToggle').setAttribute('aria-expanded', String(open));
  $('arrow').textContent = open ? '⌄' : '⌃';
}
function setDescription() {
  const label = LAYERS[state.layer][0] + ' · ' + NETWORKS[state.mode];
  $('panelTitle').textContent = state.drawing ? 'Draw a study area' : state.area ? label + ' · ' + state.area.name : label;
  $('question').textContent = LAYERS[state.layer][1];
}
function mode() {
  return modeKey(state.mode, $('tolls').checked);
}
function legend() {
  const items = {
    dependency: [['Dependent streets', COLORS.dependent], ['Key connection', COLORS.cut], ['Other connected streets', COLORS.cycle],
      ['Small branch', COLORS.terminal], ['Uncertain at coverage edge', COLORS.uncertain], ['Limited access', COLORS.excluded, true]],
    connections: [['On a loop', COLORS.cycle], ['Single connection', COLORS.cut], ['Small branch', COLORS.terminal],
      ['Uncertain at coverage edge', COLORS.uncertain], ['Limited access', COLORS.excluded, true]],
    hierarchy: [['Tagged toll', COLORS.toll], ['Arterial', COLORS.arterial], ['Secondary or collector', COLORS.collector],
      ['Local street', COLORS.local], ['Path', COLORS.paths], ['Outside the chosen network', COLORS.excluded, true]],
    width: [['Recorded width tag', COLORS.known], ['Estimated width tag', COLORS.estimated], ['Unknown', COLORS.widthUnknown]],
    directions: [['Routed example', COLORS.route], ['Straight line', COLORS.link, true]],
    movement: state.routes?.comparison ? [['Route load fell', '#b34735'], ['Route load rose', '#166f7c']]
      : [['More sampled journeys', COLORS.movement]],
  };
  $('legend').replaceChildren(...items[state.layer].map(([title, color, dashed]) => {
    const span = el('span');
    const swatch = el('i', '', 'key' + (dashed ? ' dashed' : ''));
    swatch.style.setProperty('--chip', color);
    span.append(swatch, document.createTextNode(title));
    return span;
  }));
}
function refreshLayer() {
  setDescription();
  legend();
  $('tollSetting').hidden = state.mode !== 'car';
  $('hierarchyTools').hidden = state.layer !== 'hierarchy';
  $('directionOverview').hidden = state.layer !== 'directions';
  $('scenario').hidden = !state.routes?.comparison;
  for (const button of document.querySelectorAll('[data-mode]')) button.setAttribute('aria-pressed', String(button.dataset.mode === state.mode));
  state.atlas?.layer(state.layer, mode(), state.layer === 'hierarchy' ? $('hierarchy').value : 'all');
  state.atlas?.routes(state.routes, state.layer, $('sampleToggle').checked);
  state.atlas?.showImpact(state.layer === 'dependency' ? state.impact : null, state.side);
}
function noteArea(message) {
  $('areaValidity').hidden = !message;
  $('areaValidity').textContent = message;
}
function parentLabel(area) {
  const labels = [];
  for (let parent = state.byId.get(area.parent); parent && labels.length < 3; parent = state.byId.get(parent.parent)) {
    labels.push(parent.name);
  }
  return labels.join(' · ');
}
function areaTitle(area) {
  if (area.level === 7 && parentLabel(area).toLowerCase().includes('jakarta')) {
    return 'Kelurahan ' + area.name.replace(/^Kelurahan /i, '');
  }
  return area.title;
}
const normalize = text => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();

function choices(query) {
  const text = normalize(query);
  const coords = text.match(/^(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)$/);
  if (coords) {
    const point = [Number(coords[2]), Number(coords[1])];
    return insideBox(point, [103.9, -9, 110, -4]) ? [{ title: 'Map coordinates', detail: query, point }] : [];
  }
  if (!text) {
    return [...state.index.filter(area => area.level === 6 && ['jagakarsa', 'ciputat', 'kemanggisan'].includes(normalize(area.name))),
      ...PLACES.slice(0, 4).map(place => ({ ...place, title: place.name }))];
  }
  const words = text.split(/\s+/);
  const ranked = state.index.flatMap(area => {
    const parent = parentLabel(area);
    const title = areaTitle(area);
    const name = normalize(area.name);
    const candidate = normalize(title + ' ' + parent);
    if (!words.every(word => candidate.includes(word))) return [];
    return [{ ...area, title, detail: parent, score: name === text ? 1 : normalize(title) === text ? 0 : name.startsWith(text) ? 2 : 4 }];
  });
  for (const place of PLACES) {
    if (words.every(word => normalize(place.name + ' ' + place.detail).includes(word))) {
      ranked.push({ ...place, title: place.name, detail: 'Map location · ' + place.detail, score: normalize(place.name) === text ? 0 : 3, level: 8 });
    }
  }
  return ranked.sort((a, b) => a.score - b.score || a.level - b.level || a.title.localeCompare(b.title)).slice(0, 9);
}
function searchBox(visible) {
  $('locations').hidden = !visible;
  $('place').setAttribute('aria-expanded', String(visible));
}
function renderSearch() {
  const rows = choices($('place').value);
  state.searchRows = rows;
  state.selectedSearch = 0;
  $('locations').replaceChildren();
  for (const [i, row] of rows.entries()) {
    const li = el('li');
    li.id = 'area-choice-' + i;
    li.setAttribute('role', 'option');
    li.setAttribute('aria-selected', String(i === state.selectedSearch));
    li.append(el('b', row.title), el('small', row.detail || parentLabel(row) || row.name));
    li.addEventListener('pointerdown', event => event.preventDefault());
    li.addEventListener('click', () => pickArea(row));
    $('locations').append(li);
  }
  if (!rows.length) $('locations').append(el('li', 'No supported boundary or place found.', 'subtle'));
  $('place').setAttribute('aria-activedescendant', rows.length ? 'area-choice-0' : '');
  searchBox(true);
}
async function pickArea(area) {
  const epoch = ++state.queryEpoch;
  $('place').value = area.title;
  searchBox(false);
  $('place').blur();
  await state.ready;
  if (!state.atlas || epoch !== state.queryEpoch) return;
  stopDrawing();
  if (area.point) {
    chooseBoundary(null);
    state.atlas.map.easeTo({ center: area.point, zoom: 14.1, duration: 0 });
    return;
  }
  try {
    const feature = await jsonData('./geography/areas/' + area.id + '.json.gz');
    if (epoch !== state.queryEpoch) return;
    chooseBoundary({ ...area, name: area.title, parentLabel: area.detail || parentLabel(area), geometry: feature.geometry }, true);
  } catch {
    if (epoch === state.queryEpoch) toast('The selected boundary could not be loaded.');
  }
}
function ensureAreaAnalysis() {
  if (!state.area) {
    status('Select an administrative area or use the lasso to study a custom area.');
    if (['directions', 'movement'].includes(state.layer)) {
      $('directionNote').textContent = 'Choose an area to compare journeys.';
      $('question').textContent = LAYERS[state.layer][1] + ' Search for an area or draw one to begin.';
    }
    return;
  }
  if (!state.manifest) return;
  const bounds = geometryBounds(state.area.geometry);
  const boundaryFits = insideBox([bounds[0], bounds[1]], state.manifest.bounds) && insideBox([bounds[2], bounds[3]], state.manifest.bounds);
  if (!boundaryFits) {
    noteArea('The full boundary is shown. Street data covers the Jabodetabek portion of this area.');
  } else if (!state.pauseAnalysis) {
    noteArea('');
  }
  if (state.pauseAnalysis || !$('advanced').open && !['directions', 'movement'].includes(state.layer)) return;
  if (state.mode === 'physical' && ['directions', 'movement'].includes(state.layer)) {
    noteArea('Choose Walk or Car to compare public journeys.');
    return;
  }
  if (state.study) {
    if (['directions', 'movement'].includes(state.layer) && !state.routes && !state.busy) askRoutes();
    return;
  }
  if (state.busy) return;
  try {
    planStudy(state.area.geometry, state.manifest);
  } catch (error) {
    noteArea(error.message);
    status(error.message);
    return;
  }
  post('study', {
    report: state.area.geometry, manifest: state.manifest, options: {
      mode: state.mode, tolls: $('tolls').checked, subset: $('subset').value, grid: Number($('grid').value),
    },
  });
}
function chooseBoundary(area, fit = false) {
  state.area = area;
  state.pauseAnalysis = false;
  invalidate();
  state.atlas.showArea(area?.geometry);
  $('selectedArea').hidden = !area;
  $('areaTitle').textContent = area?.name || '';
  $('areaParent').textContent = area?.parentLabel || '';
  noteArea('');
  if (area) {
    opened(true);
    if (fit) state.atlas.fit(area.geometry);
  } else {
    $('place').value = '';
  }
  refreshLayer();
  ensureAreaAnalysis();
}
function updateDrawing() {
  if (!state.drawing) return;
  $('drawUndo').disabled = !state.drawing.length;
  $('drawConfirm').disabled = state.drawing.length < 3;
  $('drawStatus').textContent = state.drawing.length + ' corners';
  state.atlas.draftMode(true, state.drawing, (i, point) => {
    state.drawing[i] = point;
    updateDrawing();
  });
}
function startDrawing() {
  if (!state.atlas) return;
  if (state.drawing) {
    stopDrawing();
    return;
  }
  ++state.queryEpoch;
  searchBox(false);
  state.drawing = [];
  $('lasso').setAttribute('aria-pressed', 'true');
  $('drawing').hidden = false;
  $('panelContents').hidden = true;
  setDescription();
  opened(true);
  updateDrawing();
}
function stopDrawing() {
  if (!state.drawing) return;
  state.drawing = null;
  $('lasso').setAttribute('aria-pressed', 'false');
  $('drawing').hidden = true;
  $('panelContents').hidden = false;
  state.atlas.draftMode(false, [], () => {});
  setDescription();
}
function routeOptions() {
  const selected = $('band').value;
  if (selected !== 'custom') return { band: Number(selected), custom: null };
  const min = Number($('bandMin').value) * 1000;
  const max = Number($('bandMax').value) * 1000;
  if (!(min >= 250 && max > min && max <= 30000)) throw new Error('Enter a range with a minimum of 0.25 km and a maximum greater than the minimum.');
  return { band: 2, custom: [min, max] };
}
function askRoutes(action = 'routes', section = null) {
  if (!state.study || state.busy || state.mode === 'physical') return;
  try {
    post(action, { ...routeOptions(), section, bearing: state.bearing, withRoads: true });
  } catch (error) {
    noteArea(error.message);
  }
}
function invalidate() {
  state.worker?.terminate();
  state.worker = null;
  state.busy = null;
  state.study = null;
  state.routes = null;
  state.scenario = null;
  state.bearing = null;
  state.atlas?.routes(null, state.layer, false);
  $('analysisResults').replaceChildren();
  $('compass').replaceChildren();
  $('directionNote').textContent = '';
  $('journey').textContent = '';
  $('scenario').hidden = true;
  $('closure').hidden = true;
  $('roadDetail').querySelector('#loadDetail')?.remove();
  $('cancel').hidden = true;
  status(state.area ? 'Open Advanced Analysis or choose Directions or Movement.' : 'Choose an area to run detailed analysis.');
}
function post(action, payload) {
  if (!state.worker) {
    state.worker = new Worker(new URL('./atlas-worker.mjs', import.meta.url), { type: 'module' });
    state.worker.onmessage = receive;
    state.worker.onerror = () => {
      invalidate();
      state.pauseAnalysis = true;
      noteArea('The analysis could not finish. Explore is still available.');
    };
  }
  state.busy = { id: ++state.request, action, payload };
  $('cancel').hidden = false;
  status(action === 'study' ? 'Preparing the selected area…' : 'Calculating sampled journeys…');
  state.worker.postMessage(state.busy);
}
function receive({ data }) {
  const active = state.busy;
  if (active?.id !== data.id) return;
  const { type, value } = data;
  if (type === 'progress') {
    status(value.label + '…', value.fraction);
    return;
  }
  state.busy = null;
  $('cancel').hidden = true;
  if (type === 'error') {
    status(value);
    noteArea(value);
    return;
  }
  if (type === 'study') {
    state.study = value;
    status('Study ready.');
    if (['directions', 'movement'].includes(state.layer)) askRoutes();
  } else if (type === 'routes') {
    state.routes = value;
    if (active.action === 'closure') state.scenario = value.comparison
      ? state.study.roads.features.find(road => road.id === active.payload.section)?.properties.name : null;
    status('Sampled journeys calculated.');
    if (active.payload.bearing !== state.bearing && state.layer === 'directions') askRoutes();
  }
  renderAnalysis();
  refreshLayer();
  refreshRoadLoad();
}
function renderAnalysis() {
  const results = $('analysisResults');
  const { study, routes } = state;
  results.replaceChildren();
  if (!study) return;
  const topology = study.summary;
  results.append(metrics([
    ['Road length within the outline', fmt(topology.kilometers) + ' km'],
    ['Mapped junctions', fmt(topology.junctions)],
    ['Connected components in working graph', fmt(topology.components)],
    ['Largest component by length', pct(topology.largestComponentShare)],
    ['Working-graph margin', fmt(study.plan.buffer) + ' m'],
  ]));
  if (topology.frontierComponents) {
    results.append(el('p', topology.frontierComponents + ' component(s) touch the working boundary. Some connections may continue beyond it.', 'subtle'));
  }
  if (!routes) {
    if (state.mode !== 'physical') {
      const button = el('button', 'Calculate sampled journeys');
      button.onclick = () => askRoutes();
      results.append(button);
    }
    return;
  }
  const { baseline, grid, cardinal, diagonal, bins } = routes;
  results.append(metrics([
    ['Sampled locations', grid.used + ' of ' + (grid.size ** 2 - grid.outside)],
    ['Reachable directed journeys', baseline.connected + ' / ' + baseline.pairs],
    ['Mean directness', pct(baseline.directness)],
  ]));
  if (state.layer === 'directions') {
    const compare = (names, row) => row.results
      ? names.map((name, i) => name + ' ' + pct(row.results[i].directness)).join(' · ') + ' across ' + row.strata + ' matched ranges'
      : 'Too few comparable pairs for ' + names.join(' and ');
    results.append(el('p', compare(['N–S', 'E–W'], cardinal), 'subtle'),
      el('p', compare(['NE–SW', 'NW–SE'], diagonal), 'subtle'));
    const table = el('table');
    const headers = table.createTHead().insertRow();
    for (const heading of ['Bearing', 'Reach', 'Directness', 'Median ×', 'P90 ×']) headers.append(el('th', heading));
    const body = table.createTBody();
    for (const row of bins) {
      const output = body.insertRow();
      for (const value of [row.name, row.pairs ? row.connected + '/' + row.pairs : 'No pairs',
        pct(row.directness), fmt(row.medianCircuity), fmt(row.p90Circuity)]) output.insertCell().textContent = value;
    }
    results.append(table);
  }
  if (routes.comparison) {
    const { comparison, after } = routes;
    $('loss').textContent = (state.scenario ? state.scenario + ' · ' : '') +
      comparison.lost + ' journeys lost a route. ' + comparison.detoured + ' now take a longer route.' +
      (comparison.meanDetour !== null ? ' Average extra distance ' + km(comparison.meanDetour) + '.' : '');
    results.append(metrics([['Reachable after closure', after.connected + ' / ' + after.pairs],
      ['Directness among still-reachable pairs', comparison.matchedDirectness.map(pct).join(' → ')]]));
  }
  renderDirections();
}
function renderDirections() {
  const routes = state.routes;
  if (!routes) return;
  const compass = $('compass');
  compass.replaceChildren();
  const enough = routes.bins.filter(row => row.pairs >= 5).sort((a, b) => (b.directness ?? 0) - (a.directness ?? 0));
  $('directionNote').textContent = routes.cardinal.results
    ? 'Distance-matched directness is ' + pct(routes.cardinal.results[0].directness) + ' N–S and ' + pct(routes.cardinal.results[1].directness) + ' E–W.'
    : enough.length ? 'Select a bearing to see an example. This band has limited comparable directions.'
      : 'Too few sampled journeys in this distance range.';
  routes.bins.forEach((row, i) => {
    const button = el('button');
    button.setAttribute('aria-label', row.name + (row.pairs ? ' with ' + row.pairs + ' sampled pairs' : ', no sampled pairs'));
    button.setAttribute('aria-pressed', String(i === state.bearing));
    button.disabled = !row.pairs;
    button.append(el('span', ARROWS[i] + '\uFE0E', 'bearing-arrow'), el('span', row.name), el('small', pct(row.share)));
    button.onclick = () => {
      state.bearing = i === state.bearing ? null : i;
      askRoutes();
    };
    compass.append(button);
  });
  const journey = routes.example;
  $('journey').textContent = journey ? journey.name + ' example · ' + km(journey.distance) + ' by street, ' +
    km(journey.straight) + ' straight line' : state.bearing !== null ? 'No reachable journey in this direction and range.' : '';
}
function matchingSections(feature = state.picked) {
  if (!feature || !state.study) return [];
  const props = feature.properties;
  const offset = props.o;
  const last = props.end;
  return state.study.roads.features.filter(road => road.properties.way === props.way &&
    road.properties.first <= last && road.properties.last >= offset);
}
function refreshRoadLoad() {
  const button = $('closure');
  const sections = matchingSections();
  button.hidden = !sections.length || state.mode === 'physical';
  $('roadDetail').querySelector('#loadDetail')?.remove();
  if (state.layer !== 'movement' || !state.routes?.roads || !sections.length) return;
  const ids = new Set(sections.map(section => section.id));
  const matches = state.routes.roads.features.filter(section => ids.has(section.id));
  if (!matches.length) return;
  const peak = Math.max(...matches.map(section => section.properties.load));
  const change = state.routes.comparison ? Math.max(...matches.map(section => section.properties.after)) : null;
  const detail = el('p', fmt(peak) + ' sampled journeys through the busiest part' +
    (change !== null ? ' · ' + fmt(change) + ' after closure.' : '.'), 'subtle');
  detail.id = 'loadDetail';
  $('roadDetail').append(detail);
}
function clearRoad() {
  ++state.inspectEpoch;
  state.picked = null;
  state.impact = null;
  state.side = 0;
  state.atlas?.showImpact(null);
  state.atlas?.set('picked');
  $('roadTitle').textContent = 'Explore the streets';
  $('roadDetail').replaceChildren(el('p', 'Tap a road to see what it connects and who can use it.', 'subtle'));
  for (const id of ['clearRoad', 'closure', 'swapSide']) $(id).hidden = true;
}
function accessText(record, key, props) {
  const kind = record[2], attr = record[5] || {};
  if (key === 'p') {
    if (props.w && props.c) return 'Mapped for walking and public car travel.';
    if (props.w) return 'Mapped for walking. Public car travel is excluded.';
    if (props.c) return 'Mapped for car travel. Public walking is excluded.';
    return 'Mapped street with limited public access.';
  }
  if (props[key]) return key === 'w' ? 'Included in the modeled walking network.' : 'Included in the modeled car network.';
  const access = key === 'w' ? attr.foot || attr.access : attr.motorcar || attr.motor_vehicle || attr.vehicle || attr.access;
  if (access === 'private') return 'OSM tags this road as private for this mode.';
  if (access === 'destination') return 'OSM tags this as destination access. Public through-travel is excluded.';
  if (access) return 'Excluded by the mapped access rule ' + access + '.';
  if (key === 'n' && props.c) return 'A tagged toll road excluded by your toll setting.';
  if (props.w) return 'A pedestrian connection. The car network excludes it.';
  return (kind === 'service' ? 'Service road' : 'This infrastructure') + ' falls outside the modeled public network for this mode.';
}
function showSide() {
  $('roadDetail').querySelector('#dependencyDetail')?.remove();
  if (!state.impact) return;
  const [,,,,, branch, core, j1, j2, frontier] = state.impact;
  const detail = el('div');
  detail.id = 'dependencyDetail';
  if (state.side === 0) {
    detail.append(el('p', 'This group of streets relies on one connection to the wider mapped network.'));
  } else {
    detail.append(el('p', 'This is the other connected side of the same cut.'));
  }
  const length = (state.side === 0 ? branch : core) / 10;
  detail.append(el('p', km(length) + ' of mapped roads · ' + (state.side === 0 ? j1 : j2) + ' junctions.', 'subtle'));
  if (frontier & (state.side ? 2 : 1)) {
    detail.append(el('p', 'This side reaches the extract boundary. Connections beyond it may affect the result.', 'subtle'));
  }
  $('roadDetail').prepend(detail);
  $('swapSide').hidden = false;
  $('swapSide').textContent = state.side ? 'Show dependent side' : 'Show the other side';
  refreshLayer();
}
function cachedRecord(path) {
  if (!state.inspection.has(path)) {
    if (state.inspection.size >= 24) state.inspection.delete(state.inspection.keys().next().value);
    state.inspection.set(path, jsonData(path).catch(error => {
      state.inspection.delete(path);
      throw error;
    }));
  }
  return state.inspection.get(path);
}
async function inspect(feature) {
  clearRoad();
  if (!feature) return;
  state.picked = feature;
  const epoch = state.inspectEpoch;
  opened(true);
  $('clearRoad').hidden = false;
  const props = feature.properties;
  const key = mode();
  const title = $('roadTitle'), detail = $('roadDetail');
  if (feature.layer.id === 'barriers') {
    title.textContent = props.f & 8 ? 'Mapped gate' : 'Mapped barrier';
    detail.replaceChildren(el('p', 'Walking ' + (props.f & 2 ? 'through-access blocked' : 'through-access modeled') +
      ' · Car ' + (props.f & 1 ? 'through-access blocked' : 'through-access modeled') + '.', 'subtle'));
    if (props.f & 4) detail.append(el('p', 'Access tags are incomplete or conditional.', 'subtle'));
    return;
  }
  if (feature.layer.id === 'junctions') {
    title.textContent = 'Street junction';
    detail.replaceChildren(el('p', props[key] + ' connected street segments in the current mode.', 'subtle'));
    return;
  }
  title.textContent = props.name || 'Mapped street';
  detail.replaceChildren(el('p', 'Reading street information…', 'subtle'));
  const { geometry } = feature;
  state.atlas.set('picked', collection([{ type: 'Feature', geometry, properties: {} }]));
  const cat = props[key] || 0;
  const cut = cat >= 3 ? props[key + 'x'] : props[key + 'g'] || props[key + 'x'];
  try {
    const record = (await cachedRecord('./explore/ways/' + Math.floor(props.r / 4096) + '.json.gz'))[props.r % 4096];
    if (epoch !== state.inspectEpoch) return;
    title.textContent = record[1] || record[2].replaceAll('_', ' ');
    const [width, carriageway, estimated] = record[6];
    const tags = record[5] || {};
    detail.replaceChildren(el('p', accessText(record, key, props), 'subtle'));
    if (cat === 1) detail.append(el('p', 'This street is part of a loop.', 'subtle'));
    if (tags.access === 'private' || tags.access === 'destination') detail.append(el('p', 'OSM access tag · ' + tags.access, 'subtle'));
    if (props.f & 32) detail.append(el('p', 'Mapped access is uncertain or conditional here.', 'subtle'));
    const widths = [width && 'Recorded ' + fmt(width) + ' m', carriageway && 'Carriageway ' + fmt(carriageway) + ' m',
      estimated && 'Estimated ' + fmt(estimated) + ' m'].filter(Boolean);
    detail.append(el('p', widths.length ? widths.join(' · ') : 'Physical width unknown.', 'subtle'));
    if (Object.keys(tags).length) {
      const advanced = el('details');
      advanced.append(el('summary', 'Road tags'), metrics(Object.entries(tags).filter(([k]) => k !== 'width' && k !== 'est_width')
        .map(([k, v]) => [k === 'maxwidth' ? 'Legal width limit' : k.replaceAll(':', ' · '), v])));
      detail.append(advanced);
    }
    const link = el('a', 'OpenStreetMap way ' + record[0]);
    link.href = 'https://www.openstreetmap.org/way/' + record[0];
    link.target = '_blank';
    link.rel = 'noopener';
    detail.append(link);
    refreshRoadLoad();
    if (cut && state.layer === 'dependency') {
      const cuts = await cachedRecord('./explore/cuts/' + key + '/' + Math.floor(cut / 4096) + '.json.gz');
      if (epoch !== state.inspectEpoch) return;
      state.impact = cuts.find(row => row[0] === cut);
      showSide();
    }
  } catch {
    if (epoch === state.inspectEpoch) detail.append(el('p', 'Some street details could not be loaded.', 'subtle'));
  }
}
function bind() {
  $('panelToggle').onclick = () => opened(!state.open);
  $('methodOpen').onclick = () => $('method').showModal();
  $('methodClose').onclick = () => $('method').close();
  $('search').onsubmit = event => {
    event.preventDefault();
    const result = state.searchRows[state.selectedSearch];
    if (result) void pickArea(result);
  };
  $('place').onfocus = renderSearch;
  $('place').oninput = renderSearch;
  $('place').onblur = () => setTimeout(() => searchBox(false), 120);
  $('place').onkeydown = event => {
    if (event.key === 'Escape') {
      searchBox(false);
    } else if (['ArrowDown', 'ArrowUp'].includes(event.key) && state.searchRows.length) {
      event.preventDefault();
      const change = event.key === 'ArrowDown' ? 1 : -1;
      state.selectedSearch = (state.selectedSearch + change + state.searchRows.length) % state.searchRows.length;
      [...$('locations').children].forEach((row, i) => row.setAttribute('aria-selected', String(i === state.selectedSearch)));
      $('place').setAttribute('aria-activedescendant', 'area-choice-' + state.selectedSearch);
    }
  };
  $('lasso').onclick = startDrawing;
  $('drawUndo').onclick = () => { state.drawing.pop(); updateDrawing(); };
  $('drawCancel').onclick = stopDrawing;
  $('drawConfirm').onclick = () => {
    try {
      const geometry = lassoPolygon(state.drawing);
      stopDrawing();
      chooseBoundary({ name: 'Custom area', geometry });
    } catch (error) {
      $('drawStatus').textContent = error.message;
    }
  };
  $('clearArea').onclick = () => {
    ++state.queryEpoch;
    chooseBoundary(null);
  };
  $('clearRoad').onclick = clearRoad;
  $('swapSide').onclick = () => { state.side = 1 - state.side; showSide(); };
  $('layer').onchange = () => {
    state.layer = $('layer').value;
    state.pauseAnalysis = false;
    refreshLayer();
    if (state.picked) void inspect(state.picked);
    ensureAreaAnalysis();
    renderAnalysis();
  };
  $('hierarchy').onchange = refreshLayer;
  $('sampleToggle').onchange = refreshLayer;
  $('advanced').ontoggle = () => {
    if ($('advanced').open) {
      state.pauseAnalysis = false;
      ensureAreaAnalysis();
    }
  };
  const changeOptions = () => {
    invalidate();
    state.pauseAnalysis = false;
    refreshLayer();
    ensureAreaAnalysis();
    if (state.picked) void inspect(state.picked);
  };
  for (const button of document.querySelectorAll('[data-mode]')) button.onclick = () => {
    state.mode = button.dataset.mode;
    changeOptions();
  };
  for (const id of ['tolls', 'subset', 'grid']) $(id).onchange = changeOptions;
  for (const id of ['band', 'bandMin', 'bandMax']) $(id).onchange = () => {
    $('customBand').hidden = $('band').value !== 'custom';
    askRoutes();
  };
  $('closure').onclick = () => {
    const selected = matchingSections()[0];
    if (selected) askRoutes('closure', selected.id);
    else noteArea('Choose a road inside the study area.');
  };
  $('resetScenario').onclick = () => askRoutes('closure', null);
  $('cancel').onclick = () => {
    invalidate();
    state.pauseAnalysis = true;
    noteArea('Analysis canceled. The selected boundary is still visible.');
  };
}
async function start() {
  bind();
  refreshLayer();
  try {
    const [region, context, geographies, tiles, manifest] = await Promise.all([
      jsonData('./region.json'), jsonData('./geography/context.json.gz'), jsonData('./geography/index.json.gz'),
      jsonData('./explore/tiles.json.gz'), jsonData('./atlas-data/index.json'),
    ]);
    state.index = geographies.areas;
    state.byId = new Map(state.index.map(area => [area.id, area]));
    state.manifest = manifest;
    const dates = [...new Set(manifest.sources.map(source => source.timestamp?.slice(0, 10)).filter(Boolean))];
    $('sources').textContent = '© OpenStreetMap contributors · ODbL 1.0 · ' + dates.join(', ') + '. Search uses OSM administrative relations.';
    state.atlas = await openAtlas($('map'), region, context, geographies, tiles, {
      draw(point) {
        if (state.drawing.length >= 100) return;
        state.drawing.push(point);
        updateDrawing();
      },
      pick: inspect,
    });
    refreshLayer();
  } catch (error) {
    toast('The atlas could not open. ' + error.message);
  }
}
state.ready = start();
