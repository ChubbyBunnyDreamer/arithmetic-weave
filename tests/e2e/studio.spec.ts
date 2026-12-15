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

test('creates a blank recipe and recovers by adding a source', async ({ page }) => {
  await page.getByRole('button', { name: /Explore presets/ }).click();
  await page.getByRole('button', { name: 'Blank recipe', exact: true }).click();
  await expect(page.getByLabel('Project name')).toHaveValue('Untitled recipe');
  await expect(page.locator('.render-status')).toBeHidden();
  await expect(page.getByText('Add an enabled source to start weaving.')).toBeVisible();
  await expect(page.locator('.artwork path')).toHaveCount(0);
  await expect(page.locator('.artwork-gpu')).toBeHidden();

  await openControls(page);
  await page.getByRole('button', { name: 'Add relation', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Wave / }).click();
  await expect(page.locator('.artwork path').first()).toBeVisible();
  await expect(page.locator('.render-status')).toBeHidden();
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

test('uses the invisible mesh and exports a transparent PNG at the requested size', async ({ page }) => {
  await openControls(page);
  await page.getByRole('button', { name: 'Interaction', exact: true }).click();
  await page.getByLabel('Mesh network').check();
  await expect(page.locator('.artwork-gpu')).toBeVisible();
  await expect(page.locator('.mesh-node')).toHaveCount(0);
  await expect(page.locator('.mesh-network')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Play animation|Pause|Restart animation/ })).toHaveCount(0);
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

test('provides a preset gallery and restarts the guided spotlight tutorial', async ({ page, isMobile }) => {
  await page.getByRole('button', { name: /Explore presets/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: /Tidal memory/ }).click();
  await expect(page.getByLabel('Project name')).toHaveValue('Tidal memory');
  await page.getByRole('button', { name: 'Tutorial', exact: true }).click();
  const tutorial = page.locator('.guided-tutorial');
  await expect(tutorial.getByText(`Step 1 of ${isMobile ? 15 : 13}`)).toBeVisible();
  await expect(tutorial.locator('.guided-tutorial-spotlight')).toHaveCount(1);
  await expect(page.getByRole('dialog', { name: 'Studio tutorial' })).toHaveCount(0);
  await tutorial.getByRole('button', { name: 'Skip step', exact: true }).click();
  await expect(tutorial.getByText(`Step 2 of ${isMobile ? 15 : 13}`)).toBeVisible();
  await tutorial.getByRole('button', { name: 'Skip tutorial', exact: true }).click();
  await expect(tutorial).toHaveCount(0);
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
