import assert from 'node:assert/strict';
import { chromium, devices } from '@playwright/test';
import { preview } from 'vite';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const server = await preview({ root, base: '/arithmetic-weave/', preview: { host: '127.0.0.1', port: 5190, strictPort: true } });
let browser;
try {
  browser = await chromium.launch();
  const { defaultBrowserType: _browserType, ...phone } = devices['iPhone 13'];
  for (const mobile of [false, true]) {
    const context = await browser.newContext(mobile ? phone : { viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage(), errors = [], requests = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('requestfailed', r => errors.push(`${r.url()}: ${r.failure()?.errorText}`));
    page.on('response', r => { requests.push(r.url()); if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
    await page.goto('http://127.0.0.1:5190/arithmetic-weave/');
    await page.locator('.artwork path').first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    assert.match(await page.title(), /Arithmetic Weave/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const paths = await page.locator('.artwork path').count();
    assert.ok(paths > 5, 'Production artwork should contain real SVG paths.');
    assert.equal(await page.locator('canvas:not([hidden])').count(), 0);
    assert.ok(requests.some(url => /render\.worker-.*\.js/.test(url)), 'The built worker must load from the repository subdirectory.');
    assert.ok(requests.some(url => /\.woff2/.test(url)), 'Bundled fonts must load from the repository subdirectory.');
    assert.deepEqual(errors, []);
    await page.screenshot({ path: join(tmpdir(), `arithmetic-weave-${mobile ? 'mobile' : 'desktop'}-production.png`), fullPage: true });
    console.log(`Production subdirectory verified: ${mobile ? 'mobile' : 'desktop'}, ${paths} SVG paths, no failed assets.`);
    await context.close();
  }
  const gpuPage = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const gpuErrors = [];
  gpuPage.on('pageerror', error => gpuErrors.push(error.message));
  await gpuPage.addInitScript(() => {
    const getExtension = WebGL2RenderingContext.prototype.getExtension;
    WebGL2RenderingContext.prototype.getExtension = function (name) {
      return name === 'WEBGL_debug_renderer_info' ? null : getExtension.call(this, name);
    };
  });
  await gpuPage.goto('http://127.0.0.1:5190/arithmetic-weave/');
  await gpuPage.locator('.artwork-gpu').waitFor({ state: 'attached' });
  const openControls = gpuPage.getByRole('button', { name: 'Open controls', exact: true });
  if (await openControls.isVisible()) await openControls.click();
  await gpuPage.getByRole('button', { name: 'Interaction', exact: true }).click();
  await gpuPage.getByLabel('Mesh network').check();
  assert.equal(await gpuPage.getByRole('button', { name: /Play animation|Pause|Restart animation/ }).count(), 0);
  await gpuPage.locator('.artwork-gpu').waitFor({ state: 'visible' });
  assert.deepEqual(gpuErrors, []);
  console.log('Production PixiJS worker verified under the GitHub Pages subdirectory.');
} finally { await browser?.close(); await new Promise(resolve => server.httpServer.close(resolve)); }
