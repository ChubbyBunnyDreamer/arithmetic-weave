import { expect, test } from '@playwright/test';
import { createLayer, createSource } from '../../src/lib/model';
import { freshPreset } from '../../src/lib/presets';

test('retains continuous cubic vector paths when a preset is enlarged to 400 percent', async ({ page }) => {
  await page.goto('/');
  const path = page.locator('.artwork path[d*="C"]').first();
  await expect(path).toBeAttached(); const original = await path.getAttribute('d');
  for (let i = 0; i < 8; i++) await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect(page.getByRole('button', { name: '400%', exact: true })).toBeVisible();
  await expect(path).toHaveAttribute('d', original!);
  await expect(page.locator('.artwork image, .artwork canvas')).toHaveCount(0);
});

test('uses the full workspace and shows artwork outside the export guide', async ({ page }) => {
  await page.goto('/'); await expect(page.locator('.artwork path').first()).toBeAttached();
  const p = freshPreset(); p.layers = [{ ...createLayer('unclipped'), projection: 'plane', style: 'mosaic', detail: 32, rotation: 0, scale: 1.5, warp: 0, twist: 0, jitter: 0, opacity: 1, blend: 'source-over', colors: ['#ff0000', '#ff0000', '#ff0000', '#ff0000'], relations: [createSource('wave', 'wave')] }];
  await page.getByLabel('Open project file').setInputFiles({ name: 'unclipped.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(p)) });
  const svg = page.locator('.artwork');
  await expect.poll(() => svg.evaluate(el => {
    const host = el.parentElement!.getBoundingClientRect(), viewport = el.getBoundingClientRect();
    return Math.abs(host.width - viewport.width) < 1 && Math.abs(host.height - viewport.height) < 1;
  })).toBe(true);
  await expect.poll(() => svg.evaluate(el => {
    const host = el.getBoundingClientRect(), frame = el.querySelector('.export-frame-guide')!.getBoundingClientRect();
    const center = frame.y + frame.height / 2;
    for (let x = frame.right + 3; x < host.right - 3; x += 4) for (let y = center - 40; y <= center + 40; y += 4) {
      const hit = document.elementFromPoint(x, y);
      if (hit?.tagName === 'path' && el.contains(hit)) return true;
    }
    return false;
  })).toBe(true);
});

test('zooms the SVG viewBox and recovers layer paging after undo', async ({ page }) => {
  await page.goto('/'); await expect(page.locator('.artwork path').first()).toBeAttached();
  const svg = page.locator('.artwork'), initial = await svg.getAttribute('viewBox');
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect(svg).not.toHaveAttribute('viewBox', initial!);
  await page.getByRole('button', { name: 'Fit artwork', exact: true }).click();
  await expect(svg).toHaveAttribute('viewBox', initial!);
  const p = freshPreset(); p.layers = Array.from({ length: 20 }, (_, i) => ({ ...createLayer(`layer-${i}`), detail: 32, visible: i === 0 }));
  await page.getByLabel('Open project file').setInputFiles({ name: 'layers.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(p)) });
  const open = page.getByRole('button', { name: 'Open controls', exact: true }); if (await open.isVisible()) await open.click();
  await page.getByRole('button', { name: 'Add layer', exact: true }).click();
  await expect(page.locator('.layer-row')).toHaveCount(1);
  const close = page.locator('.close-controls'); if (await close.isVisible()) await close.click();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  if (await open.isVisible()) await open.click();
  await expect(page.locator('.layer-row')).toHaveCount(20);
});

test('renders without worker support and keeps one slider gesture as one undo step', async ({ page }) => {
  // Failure of Worker construction exercises the documented main-thread path.
  await page.addInitScript(() => Object.defineProperty(window, 'Worker', { value: class { constructor() { throw new Error('Worker unavailable'); } } }));
  await page.goto('/');
  await expect(page.getByText('Weaving your composition…')).toBeHidden();
  await expect(page.locator('.artwork path').first()).toBeAttached();
  await expect(page.locator('.artwork')).toHaveJSProperty('tagName', 'svg');
  await expect(page.locator('canvas')).toHaveCount(0);
  const open = page.getByRole('button', { name: 'Open controls', exact: true });
  if (await open.isVisible()) await open.click();
  const slider = page.getByRole('slider', { name: 'Opacity', exact: true });
  await slider.focus();
  await page.keyboard.down('ArrowLeft'); await page.keyboard.down('ArrowLeft'); await page.keyboard.down('ArrowLeft'); await page.keyboard.up('ArrowLeft');
  await expect(slider).toHaveValue('0.87');
  const close = page.locator('.close-controls'); if (await close.isVisible()) await close.click();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  if (await open.isVisible()) await open.click();
  await expect(slider).toHaveValue('0.9');
});

test('restores the recorded playhead when undoing an edit after animation', async ({ page }) => {
  await page.goto('/');
  const open = page.getByRole('button', { name: 'Open controls', exact: true });
  if (await open.isVisible()) await open.click();
  await page.getByRole('button', { name: 'Motion', exact: true }).click();
  await page.locator('.motion-buttons').getByRole('button', { name: 'Play animation', exact: true }).click();
  await expect(page.locator('.motion-time output')).not.toHaveText('00:00.0');
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await page.getByRole('button', { name: '7', exact: true }).click();
  const close = page.locator('.close-controls'); if (await close.isVisible()) await close.click();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  if (await open.isVisible()) await open.click();
  await page.getByRole('button', { name: 'Motion', exact: true }).click();
  await expect(page.locator('.motion-time output')).toHaveText('00:00.0');
});

test('rotation-only playback moves the artwork without requesting new geometry each frame', async ({ page }) => {
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...args: any[]) {
      if (message?.type === 'preview') document.documentElement.dataset.previews =
        String(Number(document.documentElement.dataset.previews || 0) + 1);
      return Reflect.apply(post, this, [message, ...args]);
    };
  });
  const p = freshPreset();
  p.motion.twist = false;
  await page.goto('/');
  await page.getByLabel('Open project file').setInputFiles({
    name: 'rotation.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(p))
  });
  await expect(page.locator('.artwork path').first()).toBeAttached();
  await page.getByRole('button', { name: 'Play animation', exact: true }).click();
  const group = page.locator('.artwork g[transform^="rotate("]').first();
  // Wait for the playback geometry and the serial thumbnail queue to settle.
  await expect.poll(async () => {
    const first = await page.locator('html').getAttribute('data-previews');
    const before = await group.getAttribute('transform');
    await page.waitForTimeout(300);
    return first === await page.locator('html').getAttribute('data-previews') && before !== await group.getAttribute('transform');
  }).toBe(true);
  await page.getByRole('button', { name: 'Pause animation', exact: true }).click();
  const paused = await group.getAttribute('transform');
  await page.waitForTimeout(150);
  await expect(group).toHaveAttribute('transform', paused!);
});
