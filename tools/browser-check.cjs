const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright');

const url = process.argv[2] || 'http://127.0.0.1:8132/';
const screenshots = process.argv[3];
const executablePath = process.env.PERMEO_CHROMIUM;
const failures = [];

async function observe(page) {
  await page.addInitScript(() => {
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(...args) {
        super(...args);
        if (String(args[0]).endsWith('/atlas-worker.mjs')) {
          this.addEventListener('message', ({ data }) => {
            if (data.type === 'study') window.permeoBrowserFixture = data.value;
            if (data.type === 'routes') window.permeoRouteFixture = data.value;
          });
        }
      }
    };
  });
  page.on('pageerror', error => failures.push(error.message));
  page.on('requestfailed', request => {
    const failure = request.failure().errorText;
    if (failure !== 'net::ERR_ABORTED') failures.push(failure + ' ' + request.url());
  });
  page.on('response', response => {
    if (response.status() >= 400) failures.push(response.status() + ' ' + response.url());
  });
}

async function waitStudy(page) {
  await page.waitForFunction(() => document.querySelector('#cancel').hidden
    && /street sections/.test(document.querySelector('#status').textContent), undefined, { timeout: 45000 });
}

async function waitRoutes(page) {
  await page.waitForFunction(() => window.permeoRouteFixture && document.querySelector('#cancel').hidden
    && /eligible .*pairs/.test(document.querySelector('#status').textContent), undefined, { timeout: 45000 });
}

async function screenshot(page, name) {
  if (!screenshots) return;
  fs.mkdirSync(screenshots, { recursive: true });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(screenshots, name) });
}

async function pickCut(page) {
  await page.evaluate(async () => {
    const { Map } = await import(new URL('./vendor/maplibre-gl.mjs', location.href));
    const fit = Map.prototype.fitBounds;
    Map.prototype.fitBounds = function (...args) {
      window.permeoMapFixture = this;
      return fit.apply(this, args);
    };
  });
  await page.locator('#mapCenter').click();
  const targets = await page.evaluate(() => {
    const map = window.permeoMapFixture;
    const { roads } = window.permeoBrowserFixture;
    const box = document.querySelector('#map').getBoundingClientRect();
    const candidates = [];
    for (const road of roads.features.filter(feat => feat.properties.category === 'bridge'
      && feat.properties.name && feat.properties.reportLength > 60)) {
      for (const line of road.geometry.coordinates) {
        for (let i = 1; i < line.length; i++) {
          const a = map.project(line[i - 1]);
          const b = map.project(line[i]);
          const point = [(a.x + b.x) / 2, (a.y + b.y) / 2];
          if (point[0] <= 390 || point[1] <= 65 || point[0] >= box.width - 75 || point[1] >= box.height - 45) continue;
          const hit = map.queryRenderedFeatures(point, { layers: ['roads'] }).find(item => item.properties.id === road.id);
          if (hit) candidates.push({ x: point[0] + box.left, y: point[1] + box.top });
        }
      }
    }
    return candidates.slice(0, 24);
  });
  for (const target of targets) {
    await page.mouse.click(target.x, target.y);
    try {
      await page.locator('#dependencyTools').waitFor({ timeout: 800 });
      return;
    } catch (error) {
      if (error.name !== 'TimeoutError') throw error;
    }
  }
  throw new Error('No computed cut connection could be selected. Last selection: ' +
    await page.locator('#selectionText').innerText());
}

async function checkDesktop(browser) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  await observe(page);
  await page.goto(url);
  await waitStudy(page);
  assert.equal(await page.locator('#areaTitle').textContent(), 'Permata Bintaro');
  assert.match(await page.locator('#overview').innerText(), /Sections on cycles/);
  await screenshot(page, 'PERMEO-topology.png');

  await page.locator('#layer').selectOption('dependency');
  await pickCut(page);
  const selection = await page.locator('#selectionTitle').innerText();
  assert.match(await page.locator('#selectionText').innerText(), /Cut connection/);
  await page.locator('#side').selectOption('1');
  await page.locator('#side').selectOption('0');
  await screenshot(page, 'PERMEO-dependency.png');
  await page.locator('#startClosure').click();
  await page.locator('#scenario').waitFor({ timeout: 45000 });
  const closure = await page.evaluate(() => window.permeoRouteFixture);
  assert.ok(closure.comparison);
  assert.equal(closure.baseline.pairs, closure.after.pairs);
  assert.ok(closure.after.connected <= closure.baseline.connected);
  await page.locator('#layer').selectOption('movement');
  await screenshot(page, 'PERMEO-closure.png');
  await page.locator('#resetScenario').click();
  await page.locator('#scenario').waitFor({ state: 'hidden' });

  await page.locator('#place').fill('Cipete Raya');
  await page.locator('#search button').click();
  await page.locator('#size').selectOption('5');
  await waitRoutes(page);
  await page.locator('#car').click();
  await waitRoutes(page);
  assert.equal(await page.locator('#areaTitle').textContent(), 'Cipete Raya');
  await page.locator('#layer').selectOption('direction');
  await waitRoutes(page);
  assert.equal(await page.locator('#directionTable tbody tr').count(), 8);
  await page.locator('#directionTable tbody tr').first().locator('button').click();
  await waitRoutes(page);
  assert.ok(await page.evaluate(() => window.permeoRouteFixture.bearings.features.length > 0));
  await screenshot(page, 'PERMEO-directions.png');

  await page.locator('#layer').selectOption('hierarchy');
  await page.locator('#subset').selectOption('major');
  await waitStudy(page);
  assert.match(await page.locator('#overview').innerText(), /Largest component share/);
  const withTolls = await page.evaluate(() => window.permeoBrowserFixture.summary.sections);
  await page.locator('#tolls').uncheck();
  await waitStudy(page);
  assert.ok(await page.evaluate(() => window.permeoBrowserFixture.summary.sections) <= withTolls);
  await page.locator('#methodOpen').click();
  await page.locator('#method[open]').waitFor();
  await page.locator('#methodClose').click();
  console.log('Desktop browser passed for topology, ' + selection + ' dependency, closure, named search, direction, car and toll settings, and hierarchy.');
  await page.close();
}

async function checkPhone(browser) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1,
    isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await observe(page);
  await page.goto(url);
  await waitStudy(page);
  assert.equal(await page.locator('#panelToggle').getAttribute('aria-expanded'), 'false');
  const map = await page.locator('#map').boundingBox();
  assert.ok(map.width === 390 && map.height >= 750);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth));
  await screenshot(page, 'PERMEO-phone-map.png');
  await page.locator('#panelToggle').tap();
  await page.locator('#layer').selectOption('movement');
  await waitRoutes(page);
  await screenshot(page, 'PERMEO-phone-analysis.png');
  console.log('Phone browser passed at 390 × 844 with full-width map, collapsed panel, touch expansion, and computed route load.');
  await context.close();
}

(async () => {
  const browser = await chromium.launch({ executablePath, args: ['--no-sandbox',
    '--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    await checkDesktop(browser);
    await checkPhone(browser);
    assert.deepEqual(failures, [], 'unexpected browser errors');
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
