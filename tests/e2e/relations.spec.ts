import { expect, test, type Page, type Download } from '@playwright/test';
import { freshPreset } from '../../src/lib/presets';
import { createSource, createTransform } from '../../src/lib/model';
import { readFileSync } from 'node:fs';
const legacy = JSON.parse(readFileSync(new URL('../fixtures/legacy-project.json', import.meta.url), 'utf8'));

async function disableWebGL(page: Page) {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (type === 'webgl2') return null;
      return Reflect.apply(getContext, this, [type, ...args]);
    };
  });
}

async function start(page: Page) { await page.goto('/'); await expect(page.locator('.artwork path').first()).toBeAttached(); }
async function controls(page: Page, open = true) {
  const button = open ? page.getByRole('button', { name: 'Open controls', exact: true }) : page.locator('.close-controls');
  if (await button.isVisible()) await button.click();
}
async function bytes(download: Download) { const stream = await download.createReadStream(), chunks: Buffer[] = []; for await (const c of stream!) chunks.push(Buffer.from(c)); return Buffer.concat(chunks); }
async function playAnimation(page: Page) {
  await controls(page);
  await page.getByRole('button', { name: 'Motion', exact: true }).click();
  await page.locator('.motion-buttons').getByRole('button', { name: 'Play animation', exact: true }).click();
}

test('jumps between prime pages, browses from a minimum, and handles the end of the range', async ({ page }) => {
  await start(page); await controls(page);
  const grid = page.getByRole('group', { name: 'Prime number', exact: true });
  const pageNumber = page.getByLabel('Page', { exact: true });
  const first = page.getByRole('button', { name: 'First page', exact: true });
  const previous = page.getByRole('button', { name: 'Previous page', exact: true });
  const next = page.getByRole('button', { name: 'Next page', exact: true });
  const minimum = page.getByLabel('Start at', { exact: true });
  const filter = page.getByRole('button', { name: 'Filter', exact: true });
  const prime = page.getByLabel('Prime value', { exact: true });
  const original = await prime.inputValue();

  await expect(grid.getByRole('button')).toHaveCount(12);
  await next.click();
  await expect(grid.getByRole('button').first()).toHaveText('41');
  await pageNumber.fill('4');
  await page.getByRole('button', { name: 'Go', exact: true }).click();
  await expect(grid.getByRole('button').first()).toHaveText('157');
  await previous.click();
  await expect(pageNumber).toHaveValue('3');
  await first.click();
  await expect(grid.getByRole('button').first()).toHaveText('2');
  await expect(previous).toBeDisabled();
  await expect(first).toBeDisabled();

  await minimum.fill('1000');
  await filter.click();
  await expect(grid.getByRole('button').first()).toHaveText('1009');
  await next.click();
  await first.click();
  await expect(grid.getByRole('button').first()).toHaveText('1009');
  await expect(prime).toHaveValue(original);

  const largest = '18446744073709551557';
  await minimum.fill(largest);
  await minimum.press('Enter');
  await expect(grid.getByRole('button')).toHaveCount(1);
  await expect(next).toBeDisabled();
  await pageNumber.fill('2');
  await pageNumber.press('Enter');
  await expect(pageNumber).toHaveAccessibleDescription(/beyond the available primes/);
  const largestChoice = grid.getByRole('button', { name: largest, exact: true });
  expect(await largestChoice.evaluate(button => button.scrollWidth <= button.clientWidth)).toBe(true);
  await largestChoice.click();
  await expect(prime).toHaveValue(largest);
  await page.getByRole('button', { name: 'Next prime', exact: true }).click();
  await expect(page.getByText('No further prime in the supported 64-bit range.')).toBeVisible();
  await prime.fill('9');
  await expect(page.getByText('No further prime in the supported 64-bit range.')).toHaveCount(0);
  await prime.press('Escape');

  await minimum.fill('18446744073709551615');
  await filter.click();
  await expect(page.getByText('No primes at or above this value.')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filter', exact: true }).click();
  await expect(grid.getByRole('button').first()).toHaveText('2');
  await expect(prime).toHaveValue(largest);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => innerWidth));
});

test('shows prime draft errors beside the field and retains the applied prime until a valid edit', async ({ page }) => {
  await start(page); await controls(page);
  const prime = page.getByLabel('Prime value', { exact: true });
  const relation = page.locator('.relation-heading-button').first();
  await page.getByRole('group', { name: 'Prime number', exact: true }).getByRole('button', { name: '3', exact: true }).click();
  await prime.fill('9');
  await expect(prime).toHaveAccessibleDescription(/not prime/);
  await prime.press('Enter');
  await expect(relation).toContainText('p 3');
  await prime.fill('1e9');
  await expect(prime).toHaveAccessibleDescription(/decimal integer/);
  await prime.fill('18446744073709551616');
  await prime.press('Tab');
  await expect(prime).toHaveAccessibleDescription(/must not exceed/);
  await expect(relation).toContainText('p 3');
  await prime.fill('9');
  await page.getByRole('button', { name: 'Next prime', exact: true }).click();
  await expect(prime).toHaveValue('11');
  await expect(prime).toHaveAttribute('aria-invalid', 'false');
  await prime.fill('17');
  await prime.press('Tab');
  await expect(relation).toContainText('p 17');
});

test('builds a source/transform chain with per-rule animation and large exact primes', async ({ page }) => {
  await start(page); await controls(page);
  const prime = page.getByLabel('Prime value', { exact: true });
  await prime.fill('9'); await prime.press('Enter'); await expect(page.getByRole('alert')).toContainText('not prime');
  await prime.fill('18446744073709551557'); await prime.press('Enter');
  await expect(prime).toHaveValue('18446744073709551557');
  await expect(page.getByText('Constant in this domain.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Use prime-sized domain', exact: true }).click();
  await expect(page.getByLabel('Offset', { exact: true })).toHaveValue((18446744073709551557n - BigInt(freshPreset().layers[0].detail)).toString());
  await page.getByRole('button', { name: 'Add relation', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Wave / }).click();
  await page.getByLabel('Combine with previous').selectOption('multiply');
  await page.getByRole('button', { name: 'Animate Phase', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Animate Phase', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Add relation', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Twist', exact: true }).click();
  await expect(page.locator('.relation-card')).toHaveCount(3);
  await page.getByRole('button', { name: 'Move relation 3 up', exact: true }).click();
  await expect(page.locator('.relation-card').nth(1).locator('strong')).toHaveText('Twist');
  await controls(page, false);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await controls(page);
  await expect(page.locator('.relation-card').nth(2).locator('strong')).toHaveText('Twist');
});

test('round-trips an actual vector SVG and renders it consistently with PNG', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: /Export/ }).click();
  await page.getByLabel('Resolution · longest side').selectOption('1024');
  await page.getByLabel('Transparent background').check();
  const svgEvent = page.waitForEvent('download'); await page.getByRole('button', { name: 'Download SVG', exact: true }).click();
  const svgBytes = await bytes(await svgEvent), text = svgBytes.toString();
  expect(text).toContain('<path d="M'); expect(text).not.toMatch(/<image|data:image|foreignObject|<canvas/);
  await page.getByLabel('Open project file').setInputFiles({ name: 'recipe.svg', mimeType: 'image/svg+xml', buffer: svgBytes });
  await expect(page.getByLabel('Project name')).toHaveValue('Verdant resonance');
  await expect(page.locator('.toast')).toContainText('Opened');
  await page.getByRole('button', { name: /Export/ }).click(); await page.getByLabel('Export format').selectOption('export');
  const pngEvent = page.waitForEvent('download'); await page.getByRole('button', { name: 'Download PNG', exact: true }).click();
  const pngBytes = await bytes(await pngEvent);
  const difference = await page.evaluate(async ({ svg, png }) => {
    const decode = async (data: string, type: string) => { const image = new Image(), url = URL.createObjectURL(new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))], { type })); image.src = url; await image.decode(); const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1024; const ctx = canvas.getContext('2d')!; ctx.drawImage(image, 0, 0); URL.revokeObjectURL(url); return ctx.getImageData(0, 0, 1024, 1024).data; };
    const a = await decode(svg, 'image/svg+xml'), b = await decode(png, 'image/png'); let delta = 0;
    for (let i = 0; i < a.length; i++) delta += Math.abs(a[i] - b[i]);
    return delta / a.length;
  }, { svg: svgBytes.toString('base64'), png: pngBytes.toString('base64') });
  // GPU mesh strokes use conservative tessellation; small anti-aliasing and alpha
  // differences are accepted in exchange for direct GPU rendering.
  expect(difference).toBeLessThan(20);
});

test('imports, edits and saves a chain of more than 100 relations without a count cap', async ({ page }) => {
  const p = freshPreset(); p.layers = p.layers.slice(0, 1); p.layers[0].detail = 32;
  p.layers[0].relations = [createSource('wave', 'base'), ...Array.from({ length: 100 }, (_, i) => createTransform('invert', `r-${i}`))];
  await start(page);
  await page.getByLabel('Open project file').setInputFiles({ name: 'large.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(p)) });
  await controls(page);
  await expect(page.getByText('1–12 of 101')).toBeVisible();
  await page.getByRole('button', { name: 'Add relation', exact: true }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Contrast', exact: true }).click();
  await expect(page.getByText('97–102 of 102')).toBeVisible();
  await controls(page, false);
  const downloaded = page.waitForEvent('download'); await page.getByRole('button', { name: 'Save project', exact: true }).click();
  const saved = JSON.parse((await bytes(await downloaded)).toString()); expect(saved.layers[0].relations).toHaveLength(102); expect(saved.version).toBe(2);
});

test('migrates legacy saves and manages more than 24 personal presets', async ({ page }) => {
  await page.addInitScript(project => {
    if (!localStorage.getItem('test-seeded')) { localStorage.setItem('arithmetic-weave.project.v1', JSON.stringify(project)); localStorage.setItem('arithmetic-weave.presets.v1', JSON.stringify([project])); localStorage.setItem('test-seeded', '1'); }
  }, legacy);
  await start(page);
  await page.getByRole('button', { name: 'Save preset', exact: true }).click();
  await page.getByLabel('Preset name', { exact: true }).fill('My living recipe');
  await page.getByRole('button', { name: 'Save as new preset', exact: true }).click();
  await expect(page.locator('.toast')).toContainText('saved');
  await page.evaluate(async () => {
    // Seed enough real IndexedDB records to exercise the library's second page.
    const storagePath = '/src/lib/storage.ts', presetPath = '/src/lib/presets.ts';
    const { savePresetRecord } = await import(storagePath);
    const { freshPreset } = await import(presetPath);
    for (let i = 0; i < 26; i++) await savePresetRecord({ ...freshPreset(), name: `Library study ${i}` });
  });
  await page.getByRole('button', { name: /Explore presets/ }).click();
  await expect(page.getByRole('dialog').getByText('28', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Load more saved presets', exact: true }).click();
  const recipe = page.getByRole('dialog').getByRole('button', { name: /My living recipe 1 relations|My living recipe 2 relations/ });
  await expect(recipe).toBeVisible();
  await page.getByRole('button', { name: 'Rename My living recipe', exact: true }).click();
  await page.getByLabel('Preset name', { exact: true }).fill('Renamed recipe');
  await page.getByRole('button', { name: 'Save name', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Rename Renamed recipe', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Duplicate preset Renamed recipe', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Rename Renamed recipe copy', exact: true })).toBeVisible();
  await page.reload(); await page.getByRole('button', { name: /Explore presets/ }).click();
  await expect(page.getByRole('button', { name: 'Rename Renamed recipe copy', exact: true })).toBeVisible();
});

test('a rule changes the pattern over time even when global motion is disabled', async ({ page }) => {
  await disableWebGL(page);
  const p = freshPreset(6); p.motion.rotate = false; p.motion.twist = false;
  await start(page); await page.getByLabel('Open project file').setInputFiles({ name: 'animated.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(p)) });
  await expect(page.getByLabel('Project name')).toHaveValue('Living interference');
  const path = page.locator('.artwork [data-layer="interference-a"] path').first();
  await expect(path).toBeAttached(); const before = await path.getAttribute('d');
  await playAnimation(page);
  const canvas = page.locator('.artwork-playback');
  await expect(canvas).toBeVisible();
  const sample = () => canvas.evaluate(frame => {
    const probe = document.createElement('canvas');
    probe.width = probe.height = 32;
    const ctx = probe.getContext('2d')!;
    ctx.drawImage(frame as HTMLCanvasElement, 0, 0, 32, 32);
    return Array.from(ctx.getImageData(0, 0, 32, 32).data).join(',');
  });
  const firstFrame = await sample();
  await expect.poll(sample).not.toBe(firstFrame);
  await page.locator('.motion-buttons').getByRole('button', { name: 'Pause', exact: true }).click();
  await controls(page, false);
  await expect(path).toBeVisible();
  await expect.poll(() => path.getAttribute('d')).not.toBe(before);
  const paused = await path.getAttribute('d');
  await page.getByRole('button', { name: /Export/ }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download SVG', exact: true }).click();
  const exported = (await bytes(await download)).toString().match(/<path d="([^"]+)"/)?.[1];
  expect(exported === paused, 'The paused vector path should match the SVG exported at that playhead').toBe(true);
});

test('edits an automaton, holds the final generation, and restarts or reseeds the grid', async ({ page }) => {
  await disableWebGL(page);
  await start(page);
  await page.getByRole('button', { name: 'Load Pascal Mosaic preset', exact: true }).click();
  const path = page.locator('.artwork [data-layer="pascal-mosaic-a"] path').first();
  await expect(path).toBeAttached();
  const presetPath = await path.getAttribute('d');
  await controls(page);
  await expect(page.getByLabel('Source type')).toHaveValue('automaton');
  await expect(page.getByLabel('Rule', { exact: true })).toHaveValue('pascal');
  const prime = page.getByLabel('Prime value', { exact: true });
  await prime.fill('7');
  await prime.press('Enter');
  await expect.poll(() => path.getAttribute('d')).not.toBe(presetPath);

  await page.getByRole('button', { name: 'Motion', exact: true }).click();
  const generation = page.getByRole('slider', { name: 'Generation', exact: true });
  const generationEntry = page.getByLabel('Generation value', { exact: true });
  await expect(generation).toHaveValue('3');
  await generationEntry.fill('62');
  await generationEntry.press('Enter');
  await expect(generation).toHaveValue('62');
  const motion = page.locator('.motion-buttons');
  await motion.getByRole('button', { name: 'Play animation', exact: true }).click();
  await expect(generation).toHaveValue('63');
  await expect(motion.getByRole('button', { name: 'Play animation', exact: true })).toBeVisible();
  await expect(path).toBeVisible();
  const finalPath = await path.getAttribute('d');

  await motion.getByRole('button', { name: 'Restart animation', exact: true }).click();
  await expect(generation).toHaveValue('0');
  // Restart keeps playback active, so the vector DOM is not the presentation
  // surface until playback is paused.
  await motion.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect.poll(() => path.getAttribute('d')).not.toBe(finalPath);
  await generationEntry.fill('11');
  await generationEntry.press('Enter');
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await page.getByText('Composition', { exact: true }).click();
  const seed = page.getByLabel('Random seed', { exact: true });
  await seed.fill('42');
  await seed.press('Enter');
  await page.getByRole('button', { name: 'Motion', exact: true }).click();
  await expect(generation).toHaveValue('0');

  await expect(page.getByRole('checkbox', { name: /^Rotation/ })).toHaveCount(0);
  await generationEntry.fill('62');
  await generationEntry.press('Enter');
  await motion.getByRole('button', { name: 'Play animation', exact: true }).click();
  await expect(generation).toHaveValue('63');
  await expect(motion.getByRole('button', { name: 'Play animation', exact: true })).toBeVisible();
  await expect(generation).toHaveValue('63');

  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await prime.fill('2');
  await prime.press('Enter');
  await page.getByLabel('Lattice size', { exact: true }).selectOption('32');
  await page.getByRole('button', { name: 'Motion', exact: true }).click();
  await generationEntry.fill('16');
  await generationEntry.press('Enter');
  await expect(page.getByText('No marks at this generation.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await expect(page.getByText('This generation is uniform.', { exact: false })).toBeVisible();
});

test('captures the presented automaton generation in SVG, PNG, and the project file', async ({ page }) => {
  await disableWebGL(page);
  await start(page);
  await page.getByRole('button', { name: 'Load Crosswind Contours preset', exact: true }).click();
  const path = page.locator('.artwork [data-layer="crosswind-a"] path').first();
  await expect(path).toBeAttached();
  const presetPath = await path.getAttribute('d');
  await controls(page);
  await expect(page.getByLabel('Rule', { exact: true })).toHaveValue('neighbor-sum');
  await expect(page.getByLabel('Lattice size', { exact: true })).toHaveValue('96');
  await page.getByRole('button', { name: 'Motion', exact: true }).click();
  const generation = page.getByRole('slider', { name: 'Generation', exact: true });
  await expect(generation).toHaveValue('16');
  const motion = page.locator('.motion-buttons');
  await motion.getByRole('button', { name: 'Play animation', exact: true }).click();
  await expect.poll(async () => Number(await generation.inputValue())).toBeGreaterThan(16);
  await motion.getByRole('button', { name: 'Pause', exact: true }).click();
  const capturedGeneration = Number(await generation.inputValue());
  expect(capturedGeneration).toBeGreaterThan(16);
  await expect(path).toBeVisible();
  await expect.poll(() => path.getAttribute('d')).not.toBe(presetPath);
  const pausedPath = await path.getAttribute('d');
  await controls(page, false);

  await page.getByRole('button', { name: /Export/ }).click();
  const svgDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download SVG', exact: true }).click();
  const svg = await bytes(await svgDownload);
  expect(svg.toString().match(/<path d="([^"]+)"/)?.[1]).toBe(pausedPath);
  const svgRecipe = await page.evaluate(text => new DOMParser().parseFromString(text, 'image/svg+xml')
    .querySelector('#arithmetic-weave-project')!.textContent!, svg.toString());
  expect(Math.floor(JSON.parse(svgRecipe).motion.time * 4)).toBe(capturedGeneration);

  const jsonDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  const json = await bytes(await jsonDownload);
  expect(JSON.parse(json.toString())).toEqual(JSON.parse(svgRecipe));

  await page.getByRole('button', { name: /Export/ }).click();
  await page.getByLabel('Export format').selectOption('export');
  await page.getByLabel('Resolution', { exact: false }).selectOption('1024');
  const pngDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PNG', exact: true }).click();
  const png = await bytes(await pngDownload);
  expect(png.toString('hex', 0, 8)).toBe('89504e470d0a1a0a');
  expect(png.readUInt32BE(16)).toBe(1024);

  for (const [name, buffer] of [['paused.weave.json', json], ['paused.svg', svg]] as const) {
    await page.getByRole('button', { name: 'Load Pascal Mosaic preset', exact: true }).click();
    await expect(page.getByLabel('Project name')).toHaveValue('Pascal Mosaic');
    await page.getByLabel('Open project file').setInputFiles({ name, mimeType: name.endsWith('.svg') ? 'image/svg+xml' : 'application/json', buffer });
    await expect(page.getByLabel('Project name')).toHaveValue('Crosswind Contours');
    await expect(path).toHaveAttribute('d', pausedPath!);
    await controls(page);
    await expect(generation).toHaveValue(String(capturedGeneration));
    await controls(page, false);
  }
});

test('can cancel an expensive render while keeping the last completed SVG', async ({ page }) => {
  await start(page);
  const p = freshPreset(); p.name = 'Heavy recipe'; p.layers = p.layers.slice(0, 1); p.layers[0].detail = 256;
  p.layers[0].relations = Array.from({ length: 100 }, (_, i) => ({ ...createSource('noise', `noise-${i}`), frequency: 0.1 + i * 0.2, phase: i * 0.01 }));
  await page.getByLabel('Open project file').setInputFiles({ name: 'heavy.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(p)) });
  await page.getByRole('button', { name: 'Cancel render', exact: true }).click();
  await expect(page.locator('.render-status')).toBeHidden();
  await expect(page.locator('.artwork path').first()).toBeAttached();
  await expect(page.getByLabel('Project name')).toHaveValue('Heavy recipe');
});

test('keeps downloads usable when IndexedDB is unavailable', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, 'indexedDB', { get() { throw new Error('Storage disabled'); } }));
  await start(page);
  await expect(page.getByText('Local storage unavailable · download to save')).toBeVisible();
  await page.getByRole('button', { name: 'Save preset', exact: true }).click();
  await page.getByRole('button', { name: 'Save as new preset', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Download a project file');
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  const event = page.waitForEvent('download'); await page.getByRole('button', { name: 'Save project', exact: true }).click();
  expect((await event).suggestedFilename()).toContain('.weave.json');
});
