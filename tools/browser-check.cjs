const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright');

const target = process.argv[2] || 'http://127.0.0.1:8133/';
const captures = process.argv[3];
const previous = process.env.PERMEO_PREVIOUS;
const proxy = target.startsWith('https') && process.env.HTTPS_PROXY
  ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined;

async function shot(page, name) {
  if (!captures) return;
  await page.waitForTimeout(450);
  fs.mkdirSync(captures, { recursive: true });
  await page.screenshot({ path: path.join(captures, name) });
}

async function begin(browser, mobile) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1420, height: 875 },
    deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile, ignoreHTTPSErrors: true,
    extraHTTPHeaders: { 'Cache-Control': 'no-cache' },
  });
  const page = await context.newPage();
  const failures = [];
  page.on('pageerror', error => failures.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') failures.push(message.text());
  });
  page.on('response', response => {
    if (response.status() >= 400) failures.push(response.status() + ' ' + response.url());
  });
  const initialTile = page.waitForResponse(r => r.url().includes('/explore/tiles/13/') && r.ok(), { timeout: 45000 });
  await page.goto(target);
  await initialTile;
  await page.evaluate(async () => {
    const { Map } = await import(new URL('./vendor/maplibre-gl.mjs', location.href).href);
    for (const method of ['fitBounds', 'queryRenderedFeatures']) {
      const base = Map.prototype[method];
      Map.prototype[method] = function (...args) {
        window.permeoMapFixture = this;
        return base.apply(this, args);
      };
    }
  });
  assert.equal(await page.locator('#panelToggle').getAttribute('aria-expanded'), 'false');
  assert.equal(await page.locator('main #map').count(), 1);
  assert.equal(await page.locator('#panelTitle').textContent(), 'Dependency · Walk');
  assert.equal(await page.locator('#mapCenter,#applyArea,#useExtent,.maplibregl-ctrl-zoom-in,#search button').count(), 0);
  assert.equal(await page.locator('meta[name=application-name]').getAttribute('content'), 'PERMEO 0.3.0');
  return { context, page, failures };
}

async function idle(page) {
  await page.waitForFunction(() => window.permeoMapFixture?.areTilesLoaded(), undefined, { timeout: 35000 });
  await page.waitForTimeout(260);
}

async function find(page, name, answer) {
  await page.locator('#place').fill(name);
  await page.getByRole('option').filter({ hasText: answer }).first().click();
}
async function openPanel(page) {
  if (await page.locator('#panelBody').isHidden()) await page.locator('#panelToggle').click();
}
async function readyStudy(page) {
  await page.waitForFunction(() => /Study ready|Sampled journeys calculated/.test(document.querySelector('#status').textContent),
    undefined, { timeout: 55000 });
}
async function readyRoutes(page) {
  await page.waitForFunction(() => /Sampled journeys calculated/.test(document.querySelector('#status').textContent) &&
    document.querySelector('#cancel').hidden, undefined, { timeout: 65000 });
}
async function clearArea(page) {
  await openPanel(page);
  await page.locator('#clearArea').click();
  assert.equal(await page.evaluate(() => window.permeoMapFixture.getSource('area').serialize().data.features.length), 0);
}
async function rendered(page, match, zoom) {
  return page.evaluate(({ match, zoom }) => {
    const map = window.permeoMapFixture;
    if (zoom) map.jumpTo({ zoom });
    return map.queryRenderedFeatures({ layers: ['network', 'excluded'] })
      .filter(row => Object.entries(match).every(([key, value]) => (row.properties[key] || 0) === value))
      .map(row => row.properties);
  }, { match, zoom });
}
async function hitRoad(page, match, around = null) {
  const available = await page.evaluate(({ match, around }) => {
    const map = window.permeoMapFixture;
    const bounds = document.querySelector('#map').getBoundingClientRect();
    const result = [];
    const features = map.queryRenderedFeatures({ layers: ['network', 'excluded'] });
    for (const row of features.filter(x => Object.entries(match).every(([k, v]) => (x.properties[k] || 0) === v)).slice(0, 140)) {
      const lines = row.geometry.type === 'LineString' ? [row.geometry.coordinates] : row.geometry.coordinates;
      for (const line of lines) {
        for (let j = 1; j < line.length; j++) {
          const a = map.project(line[j - 1]), b = map.project(line[j]);
          const x = (a.x + b.x) * .5, y = (a.y + b.y) * .5;
          if (x > 15 && x < bounds.width - 15 && y > 15 && y < bounds.height - 30 &&
            (!around || Math.hypot(x - around[0], y - around[1]) < around[2]) &&
            !document.querySelector('#panel').contains(document.elementFromPoint(x + bounds.left, y + bounds.top))) {
            result.push([x + bounds.left, y + bounds.top]);
          }
        }
      }
    }
    return result.slice(0, 18);
  }, { match, around });
  assert.ok(available.length, 'expected visible road in vector atlas');
  for (const [x, y] of available) {
    await page.mouse.click(x, y);
    try {
      await page.locator('#roadDetail a').waitFor({ timeout: 1500 });
      if (match.way && !(await page.locator('#roadDetail a').innerText()).endsWith(String(match.way))) continue;
      return;
    } catch (error) { if (error.name !== 'TimeoutError') throw error; }
  }
  throw new Error('Expected vector road could not be selected (' + JSON.stringify(match) + ')');
}
async function desktop(browser) {
  const { context, page, failures } = await begin(browser, false);
  await shot(page, 'PERMEO-03-Ciputat.png');
  const options = page.getByRole('option').filter({ hasText: 'Kecamatan Jagakarsa' });
  await page.locator('#place').fill('Jagakarsa');
  assert.equal(await options.count(), 1);
  assert.equal(await page.getByRole('option').filter({ hasText: 'Kelurahan Jagakarsa' }).count(), 1);
  await options.click();
  await page.locator('#areaTitle').getByText('Kecamatan Jagakarsa').waitFor();
  await idle(page);
  const jagakarsa = await page.evaluate(async () => {
    const map = window.permeoMapFixture;
    const active = map.getSource('area').serialize().data.features[0].geometry;
    const reply = await fetch('./geography/areas/7415048.json.gz');
    const raw = new Uint8Array(await reply.arrayBuffer());
    const json = raw[0] === 31 ? await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).json()
      : JSON.parse(new TextDecoder().decode(raw));
    return [(active.type === 'MultiPolygon' ? active.coordinates[0][0] : active.coordinates[0]).length, JSON.stringify(active) === JSON.stringify(json.geometry)];
  });
  assert.ok(jagakarsa[0] > 5 && jagakarsa[1], 'the full OSM polygon is used without replacing it with a square');
  await page.locator('#advanced > summary').click();
  await readyStudy(page);
  assert.match(await page.locator('#analysisResults').innerText(), /within the outline/);
  await shot(page, 'PERMEO-03-Jagakarsa.png');
  await clearArea(page);
  await find(page, 'Provinsi Banten', 'Provinsi Banten');
  // Searching the province by its name also works when the level is included in the label.
  await page.locator('#areaTitle').getByText(/Banten/).waitFor();
  assert.match(await page.locator('#areaValidity').textContent(), /boundary|coverage/i);
  assert.equal(await page.evaluate(() => window.permeoMapFixture.getSource('area').serialize().data.features.length), 1);
  await clearArea(page);

  await find(page, 'Permata Bintaro', 'Permata Bintaro');
  await page.evaluate(() => window.permeoMapFixture.jumpTo({ center: [106.6991754, -6.2901821], zoom: 15.1 }));
  await idle(page);
  const clusters = await rendered(page, {});
  assert.ok(clusters.some(row => row.wg), 'precomputed purple network exists without a report polygon');
  const candidate = clusters.find(row => row.w === 3 && row.name === 'Jalan Titihan') ||
    clusters.find(row => row.w === 3 && row.name);
  assert.ok(candidate);
  await hitRoad(page, { way: candidate.way, w: 3 });
  await page.locator('#swapSide').waitFor();
  assert.match(await page.locator('#dependencyDetail').innerText(), /relies on one connection/);
  await shot(page, 'PERMEO-03-Bintaro-Dependency.png');
  await page.locator('#swapSide').click();
  assert.match(await page.locator('#dependencyDetail').innerText(), /other connected side/);
  await page.locator('#clearRoad').click();

  await find(page, 'Kemanggisan Ilir IX', 'Kemanggisan Ilir IX');
  await page.evaluate(() => window.permeoMapFixture.jumpTo({ center: [106.7879, -6.18745], zoom: 16.1 }));
  await idle(page);
  const restricted = (await rendered(page, { way: 30176849 }))[0];
  assert.ok(restricted.p && !restricted.w && !restricted.c);
  await hitRoad(page, { way: 30176849 });
  assert.match(await page.locator('#roadDetail').innerText(), /destination access/);
  await shot(page, 'PERMEO-03-Kemanggisan-After.png');
  await page.locator('[data-mode=physical]').click();
  assert.ok(await rendered(page, { way: 30176849 }).then(rows => rows.length));
  await page.locator('[data-mode=car]').click();
  assert.ok(await rendered(page, { way: 30176849 }).then(rows => rows.length));
  await page.locator('#layer').selectOption('width');
  await page.locator('#clearRoad').click();

  await find(page, 'Cipete Raya', 'Cipete Raya');
  if (await page.locator('#advanced').getAttribute('open') !== null) await page.locator('#advanced > summary').click();
  await page.locator('#lasso').click();
  for (const [x, y] of [[520, 160], [1120, 175], [1110, 590], [920, 530], [536, 662]]) await page.mouse.click(x, y);
  assert.equal(await page.locator('.lasso-corner').count(), 5);
  const corner = await page.locator('.lasso-corner').nth(3).boundingBox();
  await page.mouse.move(corner.x + 8, corner.y + 8);
  await page.mouse.down();
  await page.mouse.move(corner.x - 19, corner.y - 23, { steps: 7 });
  await page.mouse.up();
  await page.locator('#drawConfirm').click();
  await page.locator('#areaTitle').getByText('Custom area').waitFor();
  assert.equal(await page.locator('#roadTitle').textContent(), 'Explore the streets');
  assert.equal(await page.evaluate(() => window.permeoMapFixture.getSource('area').serialize().data.features[0].geometry.coordinates[0].length), 6);
  await page.locator('#layer').selectOption('movement');
  await readyRoutes(page);
  assert.equal(await page.evaluate(() => window.permeoMapFixture.getSource('samples').serialize().data.features.length), 0);
  assert.ok(await page.evaluate(() => window.permeoMapFixture.getSource('routeRoads').serialize().data.features.length > 20));
  await page.locator('#advanced > summary').click();
  await page.locator('#sampleToggle').check();
  assert.ok(await page.evaluate(() => window.permeoMapFixture.getSource('samples').serialize().data.features.length > 5));
  await page.locator('#sampleToggle').uncheck();
  await shot(page, 'PERMEO-03-South-Jakarta-Movement.png');
  const candidateWays = await page.evaluate(() => {
    const map = window.permeoMapFixture;
    const rows = map.getSource('routeRoads').serialize().data.features.filter(row => row.properties.name);
    rows.sort((a, b) => b.properties.load - a.properties.load);
    return [...new Set(rows.map(row => row.properties.way))].slice(0, 15);
  });
  for (const way of candidateWays) {
    if (!(await rendered(page, { way })).length) continue;
    try {
      await hitRoad(page, { way });
      if (await page.locator('#closure').isVisible()) break;
    } catch { continue; }
  }
  await page.locator('#closure').click();
  await page.locator('#scenario').waitFor({ timeout: 55000 });
  assert.match(await page.locator('#loss').textContent(), /journeys lost a route.*longer route/);
  await page.locator('#resetScenario').click();
  await page.locator('#scenario').waitFor({ state: 'hidden', timeout: 45000 });
  await page.locator('#clearRoad').click();
  await page.locator('#layer').selectOption('directions');
  await readyRoutes(page);
  await page.locator('#compass button:not([disabled])').first().click();
  await readyRoutes(page);
  assert.ok(await page.evaluate(() => window.permeoMapFixture.getSource('example').serialize().data.features[0].geometry.coordinates.length > 2));
  assert.match(await page.locator('#journey').textContent(), /by street/);
  await shot(page, 'PERMEO-03-South-Jakarta-Detour.png');

  // Return to free exploration and check vector generalization at the metropolitan zoom.
  await clearArea(page);
  await page.locator('#layer').selectOption('hierarchy');
  await page.evaluate(() => window.permeoMapFixture.jumpTo({ center: [106.827, -6.31], zoom: 10.2 }));
  await idle(page);
  const metro = await rendered(page, {});
  assert.ok(metro.length > 80);
  assert.ok(metro.every(road => road.h <= 2) && metro.some(road => road.f & 16));
  await shot(page, 'PERMEO-03-Metropolitan.png');
  assert.deepEqual(failures, []);
  console.log('Desktop passed Jagakarsa polygon, large boundary, Bintaro cuts, Kemanggisan physical roads, lasso adjustment, actual routes and metropolitan LOD.');
  await context.close();
}
async function phone(browser) {
  const { context, page, failures } = await begin(browser, true);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth));
  await shot(page, 'PERMEO-03-Android.png');
  await page.locator('#place').fill('Jagakarsa');
  await page.getByRole('option').filter({ hasText: 'Kecamatan Jagakarsa' }).tap();
  await page.locator('#areaTitle').getByText('Kecamatan Jagakarsa').waitFor();
  assert.equal(await page.locator('#panelToggle').getAttribute('aria-expanded'), 'true');
  await shot(page, 'PERMEO-03-Android-Jagakarsa.png');
  await page.locator('#lasso').tap();
  for (const [x, y] of [[68, 178], [304, 188], [198, 384]]) await page.touchscreen.tap(x, y);
  assert.equal(await page.locator('.lasso-corner').count(), 3);
  await page.locator('#drawConfirm').tap();
  await page.locator('#areaTitle').getByText('Custom area').waitFor();
  await page.locator('#clearArea').tap();
  await page.locator('#panelToggle').tap();
  assert.equal(await page.locator('#panelToggle').getAttribute('aria-expanded'), 'false');
  assert.deepEqual(failures, []);
  console.log('390 × 844 touch viewport passed Explore, administrative search, lasso and clearing.');
  await context.close();
}
async function before(browser) {
  if (!previous) return;
  const context = await browser.newContext({ viewport: { width: 1420, height: 875 } });
  const page = await context.newPage();
  await page.goto(previous);
  await page.waitForFunction(() => /street sections/.test(document.querySelector('#status').textContent));
  await page.locator('#place').fill('-6.18745,106.7879');
  await page.locator('#search button').click();
  await page.locator('#size').selectOption('1');
  await page.waitForFunction(() => /street sections/.test(document.querySelector('#status').textContent), undefined, {timeout: 45000});
  await shot(page, 'PERMEO-02-Kemanggisan-Before.png');
  await context.close();
}
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.PERMEO_CHROMIUM, proxy,
    args: ['--no-sandbox', '--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    await desktop(browser);
    await phone(browser);
    await before(browser);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
