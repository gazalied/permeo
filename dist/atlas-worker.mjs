import { planStudy } from './atlas-graph.mjs';
import { closure, collection, componentFeatures, createStudy, inspectSection, makeRoutes, roadFeatures, routeDisplay } from './atlas-model.mjs';

let study;
let scenario;
const tiles = new Map();

async function loadTile(key) {
  if (tiles.has(key)) {
    const data = tiles.get(key);
    tiles.delete(key);
    tiles.set(key, data);
    return data;
  }
  const file = await fetch('./atlas-data/' + key + '.json.gz');
  if (!file.ok) throw new Error('A graph tile is unavailable (' + key + '). Try the area again.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const stream = bytes[0] === 31 && bytes[1] === 139
    ? new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
    : new Blob([bytes]).stream();
  const data = await new Response(stream).json();
  if (tiles.size >= 25) tiles.delete(tiles.keys().next().value);
  tiles.set(key, data);
  return data;
}

self.addEventListener('message', async ({ data }) => {
  const { id, action, payload } = data;
  const respond = (type, value) => self.postMessage({ id, type, value });
  const progress = (label, fraction) => respond('progress', { label, fraction });
  try {
    switch (action) {
      case 'study': {
        const plan = planStudy(payload.report, payload.manifest);
        const result = [];
        for (let i = 0; i < plan.keys.length; i += 6) {
          result.push(...await Promise.all(plan.keys.slice(i, i + 6).map(loadTile)));
          progress('Loading OSM graph', result.length / plan.keys.length);
        }
        progress('Calculating street topology', null);
        const next = createStudy(result, payload.manifest, plan, payload.options);
        study = next;
        scenario = null;
        respond('study', { plan, summary: next.summary, roads: roadFeatures(next),
          junctions: collection(next.junctions) });
        break;
      }
      case 'inspect':
        respond('inspect', inspectSection(study, payload.section, payload.side));
        break;
      case 'component':
        respond('component', componentFeatures(study, payload.component));
        break;
      case 'routes':
        makeRoutes(study, fraction => progress('Routing sampled journeys', fraction));
        respond('routes', routeDisplay(study, payload.band, payload.bearing, scenario, payload.withRoads));
        break;
      case 'closure':
        scenario = payload.section === null ? null
          : closure(study, payload.section, fraction => progress('Re-routing with the road closed', fraction));
        respond('routes', routeDisplay(study, payload.band, null, scenario, true));
        break;
      default:
        throw new Error('Unknown analysis operation.');
    }
  } catch (error) {
    respond('error', error.message);
  }
});
