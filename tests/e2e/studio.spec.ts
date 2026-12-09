import { expect, test, type Page } from '@playwright/test';
import { freshPreset } from '../../src/lib/presets';

async function openControls(page: Page) {
  const button = page.getByRole('button', { name: 'Open controls', exact: true });
  if (await button.isVisible()) await button.click();
}
async function closeControls(page: Page) {
  const button = page.locator('.close-controls');
  if (await button.isVisible()) await button.click();
}
test.beforeEach(async ({ page }) => { await page.goto('/'); await expect(page.locator('.restore-indicator')).toBeHidden(); await expect(page.locator('.artwork path').first()).toBeAttached(); });

test('renders artwork and supports editing, undo, redo, and local recovery', async ({ page }) => {
  await expect(page).toHaveTitle(/Arithmetic Weave/);
  await expect(page.getByRole('img', { name: /Verdant resonance/ })).toBeVisible();
  await openControls(page);
  await page.getByRole('button', { name: '7', exact: true }).click();
  await closeControls(page);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await openControls(page); await expect(page.getByRole('button', { name: '3', exact: true })).toHaveAttribute('aria-pressed', 'true'); await closeControls(page);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(page.getByText('Saved on this device')).toBeVisible();
  await page.reload(); await openControls(page);
  await expect(page.getByRole('button', { name: '7', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('adds more than three layers, reorders, duplicates and removes them', async ({ page }) => {
  await openControls(page);
  await page.getByRole('button', { name: 'Duplicate layer', exact: true }).click();
  await page.getByRole('button', { name: 'Duplicate layer', exact: true }).click();
  await page.getByRole('button', { name: 'Add layer', exact: true }).click();
  await expect(page.locator('.layer-row')).toHaveCount(5);
  await expect(page.getByRole('button', { name: 'Add layer', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Move layer up', exact: true }).click();
  await page.getByRole('button', { name: 'Delete layer', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Add layer', exact: true })).toBeEnabled();
});

test('saves and imports projects, and rejects invalid files without replacing the artwork', async ({ page }) => {
  const file = freshPreset(2);
  await page.getByLabel('Open project file').setInputFiles({ name: 'sample.weave.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  await expect(page.getByLabel('Project name')).toHaveValue('Copper jacquard');
  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  expect((await downloadEvent).suggestedFilename()).toBe('copper-jacquard.weave.json');
  await page.getByLabel('Open project file').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"version":99}') });
  await expect(page.locator('.toast')).toContainText('Unsupported project version');
  await expect(page.getByLabel('Project name')).toHaveValue('Copper jacquard');
});

test('plays, pauses, restarts, and exports a transparent PNG at the requested size', async ({ page }) => {
  await openControls(page); await page.getByRole('button', { name: 'Motion', exact: true }).click();
  await page.locator('.motion-buttons').getByRole('button', { name: 'Play animation', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await expect(page.locator('.motion-time output')).not.toHaveText('00:00.0');
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('button', { name: 'Restart animation', exact: true }).click();
  await expect(page.locator('.motion-time output')).toHaveText('00:00.0');
  await closeControls(page);
  await page.getByRole('button', { name: /Export/ }).click();
  await page.getByLabel('Export format').selectOption('export');
  await page.getByLabel('Resolution · longest side').selectOption('1024');
  await page.getByLabel('Transparent background').check();
  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PNG', exact: true }).click();
  const result = await downloadEvent;
  const stream = await result.createReadStream(); const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
  const bytes = Buffer.concat(chunks);
  expect(bytes.subarray(1, 4).toString()).toBe('PNG');
  expect(bytes.readUInt32BE(16)).toBe(1024); expect(bytes.readUInt32BE(20)).toBe(1024);
  const alpha = await page.evaluate(async base64 => {
    const data = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([data], { type: 'image/png' }));
    const canvas = document.createElement('canvas'); canvas.width = bitmap.width; canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d')!; ctx.drawImage(bitmap, 0, 0); bitmap.close();
    return ctx.getImageData(0, 0, 1, 1).data[3];
  }, bytes.toString('base64'));
  expect(alpha).toBe(0);
});

test('provides a preset gallery and a chapter-based tutorial without horizontal overflow', async ({ page }) => {
  await page.getByRole('button', { name: /Explore presets/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: /Tidal memory/ }).click();
  await expect(page.getByLabel('Project name')).toHaveValue('Tidal memory');
  await page.getByRole('button', { name: 'Tutorial', exact: true }).click();
  const tutorial = page.getByRole('dialog', { name: 'Studio tutorial' });
  const chapters = tutorial.getByRole('navigation', { name: 'Tutorial chapters' });
  await expect(tutorial.getByRole('heading', { name: 'Quick start', exact: true })).toBeVisible();
  await tutorial.getByRole('button', { name: /Next up.*Compose/ }).click();
  await expect(tutorial.getByRole('heading', { name: 'Compose', exact: true })).toBeFocused();
  await expect(chapters.getByRole('button', { name: 'Compose', exact: true })).toHaveAttribute('aria-current', 'step');
  await chapters.getByRole('button', { name: 'Prime lattices', exact: true }).click();
  await expect(tutorial).toContainText('Pascal Mosaic');
  await expect(tutorial).toContainText('generation 63');
  await chapters.getByRole('button', { name: 'Save and export', exact: true }).click();
  await expect(tutorial).toContainText('.weave.json');
  await chapters.getByRole('button', { name: 'Techniques', exact: true }).click();
  await expect(tutorial).toContainText('Factorials meet prime numbers.');
  await expect(tutorial).toContainText('marching squares');
  await expect(tutorial.getByRole('link', { name: 'Read the mathematical and rendering details' })).toHaveAttribute('href', /docs\/MATHEMATICS\.md$/);
  expect(await tutorial.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth)).toBe(true);
  await tutorial.getByRole('button', { name: 'Close dialog', exact: true }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('saves a focused rename as one undoable edit', async ({ page }) => {
  const name = page.getByLabel('Project name');
  await name.fill('');
  await expect(name).toHaveValue('');
  await name.pressSequentially('Woven study');
  const downloading = page.waitForEvent('download');
  await name.press('Control+s');
  const file = await downloading;
  expect(file.suggestedFilename()).toBe('woven-study.weave.json');
  const stream = await file.createReadStream();
  const chunks = [];
  for await (const chunk of stream!) chunks.push(chunk);
  expect(JSON.parse(Buffer.concat(chunks).toString()).name).toBe('Woven study');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(name).toHaveValue('Verdant resonance');
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
});

test('corrects an invalid prime and edits exact values in displayed units', async ({ page }) => {
  await openControls(page);
  const prime = page.getByLabel('Prime value', { exact: true });
  await prime.fill('9');
  await prime.press('Control+s');
  await expect(prime).toBeFocused();
  await expect(prime).toHaveAccessibleDescription(/not prime/);
  await page.getByRole('button', { name: '3', exact: true }).click();
  await expect(prime).toHaveValue('3');
  await expect(prime).toHaveAttribute('aria-invalid', 'false');
  const offset = page.getByLabel('Offset', { exact: true });
  await offset.fill('18446744073709551615');
  await offset.press('Enter');
  const opacity = page.getByLabel('Opacity value (%)', { exact: true });
  await opacity.fill('75');
  await opacity.press('Enter');
  await expect(page.getByRole('slider', { name: 'Opacity', exact: true })).toHaveValue('0.75');
  await opacity.fill('999');
  await opacity.press('Escape');
  await expect(opacity).toHaveValue('75');
  await expect(offset).toHaveValue('18446744073709551615');
});

test('opens and dismisses mobile controls with the keyboard', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'The sheet is specific to the mobile layout.');
  const open = page.getByRole('button', { name: 'Open controls' });
  await open.focus();
  await open.press('Enter');
  await expect(page.locator('.close-controls')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(open).toBeFocused();
});
