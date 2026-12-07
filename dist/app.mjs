import { COLORS, openAtlas } from './atlas-map.mjs';
import { planStudy, studyBox } from './atlas-graph.mjs';
import { meters } from './engine.mjs';
import { collection } from './atlas-model.mjs';
import { PLACES } from './atlas-places.mjs';

const $ = id => document.getElementById(id);
const mobile = matchMedia('(max-width: 700px)').matches;
const number = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
const fmt = value => value === null || value === undefined ? '—' : number.format(value);
const pct = value => value === null || value === undefined ? '—' : fmt(100 * value) + '%';
const km = value => fmt(value / 1000) + ' km';
const coordinates = ([x, y]) => Math.abs(y).toFixed(4) + '° ' + (y < 0 ? 'S' : 'N') + '  ·  ' + x.toFixed(4) + '° E';

const CATEGORIES = {
  cycle: ['Cycle / connected through', 'An alternate path exists around this street section in the undirected, mode-filtered graph.'],
  terminal: ['Terminal branch', 'This section is on a leaf branch in the mapped network. Degree-one endpoints clipped by the context are excluded from leaf pruning.'],
  bridge: ['Cut connection', 'This section joins two otherwise separate parts of the mapped graph. Use Dependency to see what it serves.'],
  conditional: ['Context-sensitive cut', 'Both sides touch the analysis boundary. An alternative may pass outside the working graph.'],
};

const state = {
  manifest: null, atlas: null, worker: null, request: 0, active: null, inspectionRequest: null,
  mode: 'walk', layer: 'topology', band: 2, bearing: null, open: !mobile,
  place: PLACES[0], report: studyBox(PLACES[0].point, 2.5), study: null, selected: null, routes: null,
  scenario: null, roads: collection(), maxLoad: 0, maxChange: 0, showComponent: false,
};

function paragraph(message, className) {
  const p = document.createElement('p');
  p.textContent = message;
  if (className) p.className = className;
  return p;
}

function metrics(rows) {
  const dl = document.createElement('dl');
  dl.className = 'metrics';
  for (const [label, value] of rows) {
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    dd.textContent = value;
    dl.append(dt, dd);
  }
  return dl;
}

function setStatus(message, error = false, fraction = null) {
  $('status').textContent = message;
  if (error && mobile) setOpen(true);
  $('status').classList.toggle('error', error);
  $('progress').hidden = fraction === null;
  if (fraction !== null) $('progress').value = fraction;
}

function updateBusy() {
  $('cancel').hidden = state.active === null;
  $('startClosure').disabled = state.active !== null;
  $('resetScenario').disabled = state.active !== null;
}

function setOpen(value) {
  state.open = value;
  $('atlas').classList.toggle('panel-open', value);
  $('panelBody').hidden = !value;
  $('panelToggle').setAttribute('aria-expanded', value);
  $('panelArrow').textContent = value ? '⌃' : '⌄';
  $('panelTitle').textContent = value ? 'Study area' : state.place.name + ' · ' + (state.mode === 'car' ? 'Car' : 'Walk') + ' · ' + $('layer').selectedOptions[0].text;
}

function updateRoads(data) {
  state.roads = data;
  state.maxLoad = 0;
  state.maxChange = 0;
  for (const { properties: road } of data.features) {
    state.maxLoad = Math.max(state.maxLoad, road.load);
    state.maxChange = Math.max(state.maxChange, Math.abs(road.change));
  }
  state.atlas.set('roads', data);
}

function legend(entries) {
  $('legend').replaceChildren(...entries.map(([title, color]) => {
    const label = document.createElement('span');
    const swatch = document.createElement('i');
    swatch.className = 'swatch';
    swatch.style.setProperty('--swatch', color);
    label.append(swatch, document.createTextNode(title));
    return label;
  }));
}

function applyLayer() {
  const name = state.layer;
  const legends = {
    topology: Object.entries(CATEGORIES).map(([key, [label]]) => [label, COLORS[key]]),
    dependency: [['Cut connection', COLORS.dependency], ['Short terminal branch', '#9b7a86'],
      ['Context-sensitive cut', COLORS.conditional], ['Highlighted network', COLORS.affected]],
    hierarchy: [['Major · motorway to tertiary', COLORS.major], ['Local streets', COLORS.minor]],
    direction: [['Sample location', COLORS.sample], ['Reachable OD line', '#326483'], ['Unreachable OD line', '#b54d37']],
    movement: state.scenario === null ? [['No chosen routes', '#a6b4a4'], ['More chosen routes', '#192c64']]
      : [['Load fell', COLORS.lost], ['Unchanged', '#a6b4a4'], ['Load rose', COLORS.gain], ['Sample with a lost OD', COLORS.lost]],
  };
  legend(legends[name]);
  $('directions').hidden = name !== 'direction';
  $('movement').hidden = name !== 'movement';
  if (state.atlas) state.atlas.layer(name, state.scenario !== null, state.maxLoad, state.maxChange);
  setOpen(state.open);
  renderOverview();
}

function renderOverview() {
  const target = $('overview');
  const data = state.study?.summary;
  target.replaceChildren();
  if (!data) return;
  const subset = $('subset').selectedOptions[0].text.toLowerCase();
  const scope = state.study.plan.limited ? 'The context reaches the edge of the available OSM extract.' : '';
  switch (state.layer) {
    case 'topology':
      target.append(metrics([
        ['Mapped street length', fmt(data.kilometers) + ' km'],
        ['Sections on cycles', fmt(data.cycle)],
        ['Terminal branches¹', fmt(data.terminal)],
        ['Other cut connections', fmt(data.bridge)],
        ['Context-sensitive cuts', fmt(data.conditional)],
        ['Junctions · degree 3+', fmt(data.junctions)],
        ['Articulation junctions', fmt(data.articulation)],
        ['Components intersecting study', fmt(data.components)],
      ]), paragraph('¹ Number of street sections on terminal branches. ' + data.frontierComponents
        + ' mapped components reach the context edge. ' + scope, 'subtle'));
      break;
    case 'dependency':
      target.append(paragraph('Select a cut connection to see the roads it serves and compare both sides. The working graph extends '
        + fmt(state.study.plan.buffer) + ' m beyond the reporting area where coverage permits. ' + scope, 'subtle'));
      break;
    case 'hierarchy':
      target.append(paragraph('Showing ' + subset + '. Choose Major roads to measure continuity without local street links.', 'subtle'),
        metrics([['Mapped street length', fmt(data.kilometers) + ' km'],
          ['Connected components', fmt(data.components)],
          ['Largest component share of length', pct(data.largestComponentShare)],
          ['Sections on cycles', fmt(data.cycle)],
          ['Other cut connections', fmt(data.bridge)]]),
        paragraph('Components use the dashed context. Major-road fragments can be connected through streets outside the selected hierarchy.', 'subtle'));
      break;
    case 'direction':
      target.append(paragraph('Pick a distance band and a bearing to see sampled OD lines. Side-by-side axes use shared 250 m distance ranges.', 'subtle'));
      break;
    case 'movement':
      target.append(paragraph('Line strength shows distance-based shortest-path load across sampled journeys. A section shows its busiest mapped segment.', 'subtle'));
      break;
  }
}

function renderDirections(routes) {
  const axes = $('axisComparison');
  axes.replaceChildren();
  for (const [names, values] of [[['N–S', 'E–W'], routes.cardinal], [['NE–SW', 'NW–SE'], routes.diagonal]]) {
    const { counts, results, strata } = values;
    const output = results
      ? names.map((name, i) => name + ' ' + pct(results[i].directness) + ' direct · ' + pct(results[i].share) + ' reachable').join(' / ')
      : names.join(' / ') + ' · too few pairs at shared distances';
    axes.append(paragraph(output + ' (' + counts.join(' / ') + ' pairs' + (strata ? ', ' + strata + ' shared ranges' : '') + ')'));
  }
  const tbody = $('directionTable').tBodies[0];
  tbody.replaceChildren();
  const chosen = routes.bins[state.bearing];
  $('bearingDetail').textContent = !chosen ? '' : chosen.connected
    ? chosen.name + ' · mean route ' + km(chosen.meanDistance) + ' · mean straight line ' + km(chosen.meanStraight) +
      ' across ' + chosen.connected + ' reachable pairs.'
    : chosen.name + ' · no reachable sample pairs in this band.';
  routes.bins.forEach((bin, i) => {
    const row = tbody.insertRow();
    if (bin.pairs < 5) row.className = 'sparse';
    const button = document.createElement('button');
    button.textContent = bin.name;
    button.setAttribute('aria-pressed', state.bearing === i);
    button.setAttribute('aria-label', bin.name + ' · ' + bin.pairs + ' ordered pairs');
    button.onclick = () => {
      state.bearing = state.bearing === i ? null : i;
      askRoutes();
    };
    row.insertCell().append(button);
    for (const value of [bin.connected + '/' + bin.pairs, pct(bin.directness), fmt(bin.medianCircuity), fmt(bin.p90Circuity)]) {
      row.insertCell().textContent = value;
    }
    if (bin.pairs < 5) row.title = 'Fewer than five OD pairs. Interpret descriptively.';
    else row.title = 'Mean linked straight line ' + km(bin.meanStraight || 0) + ', mean route ' + km(bin.meanDistance || 0);
  });
}

function renderRoutes(routes) {
  state.routes = routes;
  state.atlas.set('samples', routes.samples);
  state.atlas.set('od', routes.bearings);
  if (routes.roads) updateRoads(routes.roads);
  const { baseline, grid } = routes;
  const coverage = grid.used + ' / ' + grid.size ** 2 + ' grid points reached eligible streets within ' + Math.round(grid.radius) + ' m.';
  const movement = $('movement');
  movement.replaceChildren(metrics([
    ['Reachable ordered pairs', baseline.connected + ' / ' + baseline.pairs],
    ['Mean directness · reachable pairs', pct(baseline.directness)],
    ['Peak baseline segment load', fmt(state.maxLoad) + ' trips'],
  ]), paragraph(coverage, 'subtle'));
  renderDirections(routes);
  if (state.layer === 'direction') $('status').textContent = coverage + ' ' + baseline.pairs + ' eligible OD pairs.';
  if (routes.comparison) {
    const { after, comparison } = routes;
    $('closedRoad').textContent = state.roads.features.find(road => road.id === state.scenario)?.properties.name
      || 'Selected street section';
    $('closureResults').replaceChildren(metrics([
      ['Reachable · before → after', baseline.connected + ' → ' + after.connected + ' / ' + baseline.pairs],
      ['Directness · still-reachable pairs', comparison.matchedDirectness.map(pct).join(' → ')],
      ['Pairs losing a route', fmt(comparison.lost)],
      ['Pairs taking a longer route', fmt(comparison.detoured)],
      ['Mean additional distance · detoured pairs', comparison.meanDetour === null ? '—' : km(comparison.meanDetour)],
    ]), paragraph(coverage + ' Select Structural movement for load changes across the same journeys.', 'subtle'));
    $('scenario').hidden = false;
  } else {
    $('scenario').hidden = true;
  }
  applyLayer();
}

function clearSelection() {
  state.selected = null;
  state.inspectionRequest = null;
  state.showComponent = false;
  $('selectionTitle').textContent = 'Inspect a street';
  $('selectionText').textContent = 'Select a road or junction on the map.';
  $('clearSelection').hidden = true;
  $('dependencyTools').hidden = true;
  $('component').hidden = true;
  $('startClosure').hidden = true;
  $('component').textContent = 'Show component';
  state.atlas?.set('selection');
  state.atlas?.set('deps');
}

function renderInspection(road) {
  const target = $('selectionText');
  const [label, description] = CATEGORIES[road.category];
  $('selectionTitle').textContent = road.name || road.kind.replaceAll('_', ' ') + ' · unnamed';
  const link = document.createElement('a');
  link.href = 'https://www.openstreetmap.org/way/' + road.osm;
  link.textContent = 'OpenStreetMap way ' + road.osm;
  link.target = '_blank';
  link.rel = 'noopener';
  const surface = [
    road.kind.replaceAll('_', ' '), fmt(road.reportLength) + ' m inside study',
    road.direction === 3 ? 'two-way' : 'one-way',
    road.toll && state.mode === 'car' ? 'tagged toll' : '', road.bridge ? 'mapped bridge structure' : '',
    road.tunnel ? 'mapped tunnel' : '', road.level ? 'OSM layer ' + road.level : '',
  ].filter(Boolean).join(' · ');
  target.replaceChildren(paragraph(label + '. ' + description), paragraph(surface), link);
  if (road.uncertain) target.append(paragraph('This section or its access points have conditional or uncertain mapped access.'));
  if (road.clippedComponent) target.append(paragraph('Its component extends to the context boundary.'));
  $('clearSelection').hidden = false;
  $('component').hidden = false;
  $('component').dataset.id = road.component;
  $('startClosure').hidden = false;
  $('dependencyTools').hidden = !road.dependencies;
  if (road.dependencies) {
    $('side').value = String(road.chosenSide);
    const sides = road.dependencies.flatMap((item, i) => [
      ['Side ' + 'AB'[i] + ' · road length in study', km(item.reportMeters)],
      ['Junctions in study / in context', item.reportJunctions + ' / ' + item.junctions],
      ['Road length in working graph', km(item.totalMeters)],
    ]);
    const warning = road.dependencies.every(item => item.frontier > 0)
      ? 'Both sides reach the context edge. This dependency may change with a wider graph.'
      : 'The highlighted area shows the mapped streets on the selected side.';
    $('sideValues').replaceChildren(metrics(sides), paragraph(warning, 'subtle'));
  }
  if (!state.showComponent) state.atlas.set('deps', road.depends);
}

function send(action, payload, primary = true) {
  if (!state.worker) makeWorker();
  const id = ++state.request;
  if (primary) state.active = { id, action, payload };
  else state.inspectionRequest = id;
  state.worker.postMessage({ id, action, payload });
  updateBusy();
}

function makeWorker() {
  state.worker = new Worker(new URL('./atlas-worker.mjs', import.meta.url), { type: 'module' });
  state.worker.onmessage = ({ data }) => {
    const { id, type, value } = data;
    const active = state.active?.id === id ? state.active : null;
    if (id !== state.inspectionRequest && !active) return;
    if (type === 'progress') {
      setStatus(value.label + '…', false, value.fraction);
      return;
    }
    if (active) {
      state.active = null;
      updateBusy();
    }
    if (type === 'error') {
      setStatus(value, true);
      return;
    }
    if (type === 'inspect') {
      renderInspection(value);
      return;
    }
    if (type === 'component') {
      if (state.showComponent) state.atlas.set('deps', value);
      return;
    }
    if (type === 'study') {
      state.study = value;
      updateRoads(value.roads);
      state.atlas.set('nodes', value.junctions);
      state.atlas.locate(value.plan.report, value.plan.context);
      const { plan, summary } = value;
      setStatus(fmt(summary.sections) + ' street sections · ' + fmt(plan.buffer) + ' m context buffer');
      if (['direction', 'movement'].includes(state.layer)) askRoutes();
      applyLayer();
      return;
    }
    if (type === 'routes') {
      if (active.action === 'closure') {
        state.scenario = value.comparison ? active.payload.section : null;
        const road = state.roads.features.find(item => item.id === state.scenario);
        state.atlas.set('closed', road ? collection([road]) : undefined);
      }
      setStatus(value.grid.used + ' sample locations · ' + value.baseline.pairs + ' eligible ordered pairs');
      renderRoutes(value);
      if (state.layer === 'direction' && (active.payload.band !== state.band || active.payload.bearing !== state.bearing)) askRoutes();
    }
  };
  state.worker.onerror = event => {
    state.active = null;
    updateBusy();
    setStatus(event.message || 'The analysis worker stopped. Try reselecting the area.', true);
  };
}

function loadStudy() {
  if (!state.atlas || !state.manifest) return;
  if (state.active) {
    state.worker.terminate();
    state.worker = null;
  }
  state.study = null;
  state.routes = null;
  state.scenario = null;
  state.bearing = null;
  $('scenario').hidden = true;
  $('axisComparison').replaceChildren();
  $('directionTable').tBodies[0].replaceChildren();
  $('bearingDetail').textContent = '';
  $('movement').replaceChildren();
  clearSelection();
  updateRoads(collection());
  for (const id of ['nodes', 'samples', 'od', 'closed']) state.atlas.set(id);
  state.atlas.locate(state.report);
  const center = [(state.report[0] + state.report[2]) / 2, (state.report[1] + state.report[3]) / 2];
  $('areaTitle').textContent = state.place.name;
  const width = meters([state.report[0], center[1]], [state.report[2], center[1]]);
  const height = meters([center[0], state.report[1]], [center[0], state.report[3]]);
  $('areaCoordinates').textContent = coordinates(center) + ' · ' + fmt(width / 1000) + ' × ' + fmt(height / 1000) + ' km';
  setStatus('Preparing study…');
  send('study', { report: state.report, manifest: state.manifest, options: {
    mode: state.mode, subset: $('subset').value, tolls: $('tolls').checked, grid: Number($('grid').value),
  } });
  applyLayer();
}

function setArea(place, view = null) {
  if (!state.atlas) return;
  const box = view || studyBox(place.point, Number($('size').value));
  try {
    if (state.manifest) planStudy(box, state.manifest);
  } catch (error) {
    setStatus(error.message, true);
    return;
  }
  state.place = place;
  state.report = box;
  const width = Math.max(meters([box[0], box[1]], [box[2], box[1]]), meters([box[0], box[1]], [box[0], box[3]])) / 1000;
  $('band').value = String(width < 1.1 ? 0 : width < 2.6 ? 1 : width < 5.1 ? 2 : 3);
  state.band = Number($('band').value);
  if (!view) state.atlas.fit(state.report, state.open);
  loadStudy();
}

function askRoutes() {
  if (!state.study || state.active) return;
  send('routes', { band: state.band, bearing: state.bearing, withRoads: !state.routes?.roads });
}

function selectOnMap(type, id) {
  if (!state.study || !state.worker) return;
  clearSelection();
  if (mobile) setOpen(true);
  if (type === 'junctions') {
    const junction = state.study.junctions.features.find(feature => feature.id === id);
    if (!junction) return;
    $('selectionTitle').textContent = 'Street junction';
    $('selectionText').textContent = 'Degree ' + junction.properties.degree + ' · ' +
      (junction.properties.cut ? 'Articulation junction in this working graph.' : 'Removing this junction keeps the other nodes in its component connected.');
    $('clearSelection').hidden = false;
    return;
  }
  state.selected = id;
  const road = state.roads.features.find(feature => feature.id === id);
  if (!road) return;
  $('selectionTitle').textContent = road.properties.name || 'Selected street';
  $('selectionText').textContent = 'Checking this street connection…';
  state.atlas.set('selection', collection([road]));
  send('inspect', { section: id }, false);
}

function bind() {
  $('panelToggle').onclick = () => setOpen(!state.open);
  $('methodOpen').onclick = () => $('method').showModal();
  $('methodClose').onclick = () => $('method').close();
  $('method').onclick = event => { if (event.target === $('method')) $('method').close(); };
  $('size').onchange = () => setArea(state.place);
  $('mapCenter').onclick = () => state.atlas?.fit(state.report, state.open);
  $('applyArea').onclick = () => {
    if (state.atlas) setArea({ name: 'Custom study area', point: state.atlas.map.getCenter().toArray() });
  };
  $('useExtent').onclick = () => {
    if (!state.atlas) return;
    const map = state.atlas.map;
    const view = map.getBounds();
    setArea({ name: 'Map view', point: map.getCenter().toArray() }, [view.getWest(), view.getSouth(), view.getEast(), view.getNorth()]);
  };
  for (const place of PLACES) {
    const option = document.createElement('option');
    option.value = place.name;
    option.label = place.detail;
    $('locations').append(option);
  }
  $('search').onsubmit = event => {
    event.preventDefault();
    const query = $('place').value.trim().toLowerCase();
    const pair = query.split(/[\s,]+/).map(Number);
    const place = PLACES.find(item => item.name.toLowerCase() === query)
      || PLACES.find(item => item.name.toLowerCase().includes(query) || item.detail.toLowerCase() === query);
    if (place) setArea(place);
    else if (pair.length === 2 && pair.every(Number.isFinite)) {
      setArea({ name: 'Custom coordinates', point: [pair[1], pair[0]] });
    } else setStatus('Choose a listed place or enter latitude, longitude.', true);
  };
  for (const mode of ['car', 'walk']) {
    $(mode).onclick = () => {
      if (state.mode === mode) return;
      state.mode = mode;
      $('car').setAttribute('aria-pressed', mode === 'car');
      $('walk').setAttribute('aria-pressed', mode === 'walk');
      $('tollSetting').hidden = mode !== 'car';
      loadStudy();
    };
  }
  for (const id of ['tolls', 'subset', 'grid']) $(id).onchange = loadStudy;
  $('layer').onchange = () => {
    state.layer = $('layer').value;
    applyLayer();
    if (['direction', 'movement'].includes(state.layer)) askRoutes();
  };
  $('band').onchange = () => {
    state.band = Number($('band').value);
    state.bearing = null;
    askRoutes();
  };
  $('clearSelection').onclick = clearSelection;
  $('side').onchange = () => {
    if (state.selected === null) return;
    state.showComponent = false;
    $('component').textContent = 'Show component';
    send('inspect', { section: state.selected, side: Number($('side').value) }, false);
  };
  $('component').onclick = () => {
    state.showComponent = !state.showComponent;
    $('component').textContent = state.showComponent ? 'Show dependency only' : 'Show component';
    if (state.showComponent) send('component', { component: Number($('component').dataset.id) }, false);
    else send('inspect', { section: state.selected }, false);
  };
  $('startClosure').onclick = () => {
    if (state.selected === null || state.active) return;
    send('closure', { section: state.selected, band: state.band, bearing: null });
  };
  $('resetScenario').onclick = () => send('closure', { section: null, band: state.band, bearing: null });
  $('cancel').onclick = () => {
    const running = state.active?.action;
    state.worker?.terminate();
    state.worker = null;
    state.active = null;
    state.study = null;
    state.routes = null;
    state.scenario = null;
    clearSelection();
    updateRoads(collection());
    for (const id of ['nodes', 'samples', 'od', 'closed']) state.atlas.set(id);
    $('scenario').hidden = true;
    $('axisComparison').replaceChildren();
    $('directionTable').tBodies[0].replaceChildren();
    $('bearingDetail').textContent = '';
    $('movement').replaceChildren();
    applyLayer();
    setStatus((running === 'study' ? 'Study' : 'Routing') + ' canceled. Use Recenter to rerun this study.');
    updateBusy();
  };
}

async function json(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(url + ' returned HTTP ' + response.status);
  return response.json();
}

async function start() {
  bind();
  setOpen(!mobile);
  try {
    const [region, streetIndex] = await Promise.all([json('./region.json'), json('./streets/index.json')]);
    state.atlas = await openAtlas($('map'), region, streetIndex, selectOnMap);
    state.atlas.fit(state.report, state.open);
    state.atlas.map.on('zoomend', applyLayer);
    state.manifest = await json('./atlas-data/index.json');
    if (state.manifest.schema !== 1) throw new Error('Unsupported OSM tile version.');
    const dates = [...new Set(state.manifest.sources.map(source => source.timestamp?.slice(0, 10)).filter(Boolean))];
    $('source').textContent = 'OpenStreetMap · ODbL 1.0 · ' + (dates.join(' / ') || 'snapshot date unavailable') +
      '. Distance-based routing for public through-travel. See Method for access rules and limitations.';
    $('mapCenter').onclick = () => {
      state.atlas.fit(state.report, state.open);
      if (!state.study && !state.active) loadStudy();
    };
    setArea(PLACES[0]);
  } catch (error) {
    setStatus('Atlas unavailable: ' + error.message, true);
    if (mobile) setOpen(true);
  }
}

void start();
