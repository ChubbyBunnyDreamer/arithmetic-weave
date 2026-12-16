import { expect, test, type Page } from '@playwright/test';

async function enableMeshNetwork(page: Page) {
  await page.getByRole('button', { name: 'Interaction', exact: true }).click();
  await page.getByLabel('Mesh network').check();
}

test('Safari GPU mesh interaction stays invisible and shader-linked', async ({ page, browserName }) => {
  test.skip(browserName !== 'webkit', 'This regression uses Playwright WebKit to represent Safari.');
  const consoleMessages: string[] = [];
  page.on('console', message => consoleMessages.push(message.text()));
  page.on('pageerror', error => consoleMessages.push(error.message));

  await page.goto('/');
  await page.locator('.artwork path').first().waitFor();
  await enableMeshNetwork(page);
  const canvas = page.locator('.artwork-gpu');
  await canvas.waitFor({ state: 'visible', timeout: 15000 });
  // Safari cannot create WebGL inside an OffscreenCanvas Worker, so the facade
  // must select its compatible main-thread Pixi renderer.
  await expect(canvas).toHaveAttribute('data-render-mode', 'main');
  await expect(page.locator('.artwork')).toBeHidden();
  await expect(page.locator('.mesh-node')).toHaveCount(0);
  await expect(page.locator('.mesh-network')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Play animation|Pause|Restart animation/ })).toHaveCount(0);

  const host = page.locator('[data-tutorial-target="canvas"]');
  const box = (await host.boundingBox())!;
  const before = await canvas.screenshot();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 52, box.y + box.height / 2 + 27, { steps: 10 });
  await page.mouse.up();
  await expect.poll(async () => {
    const dragged = await canvas.screenshot();
    return dragged.equals(before) ? 0 : 1;
  }).toBe(1);
  const dragged = await canvas.screenshot();

  await page.mouse.click(box.x + box.width / 2 + 10, box.y + box.height / 2 - 10);
  await expect.poll(async () => {
    const clicked = await canvas.screenshot();
    return clicked.equals(dragged) ? 0 : 1;
  }).toBe(1);

  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await page.waitForTimeout(900);
  await expect(canvas).toBeVisible();
  await expect(page.locator('.mesh-node')).toHaveCount(0);
  await expect(page.locator('.artwork-gpu')).toHaveCount(1);

  const shaderFailures = consoleMessages.filter(message =>
    /Could not initialize shader|is not linkable|current program is not linked/i.test(message));
  expect(shaderFailures).toEqual([]);
});

test('Safari pure mouse pan keeps the GPU raster composited', async ({ page, browserName }) => {
  test.skip(browserName !== 'webkit', 'This regression uses Playwright WebKit to represent Safari.');
  await page.goto('/');
  await page.locator('.artwork path').first().waitFor();
  await enableMeshNetwork(page);
  const canvas = page.locator('.artwork-gpu');
  await canvas.waitFor({ state: 'visible', timeout: 15000 });
  await page.getByLabel('Mesh network').uncheck();

  const host = page.locator('[data-tutorial-target="canvas"]');
  const box = (await host.boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 84, y - 42, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(900);
  await expect(canvas).toBeVisible();
  await expect(page.locator('.artwork')).toBeHidden();
  await expect(canvas).toHaveCSS('transform', /matrix/);
  expect(await canvas.evaluate(element => element.style.transform)).toContain('translate3d');

  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await page.waitForTimeout(900);
  await expect(canvas).toBeVisible();
  await expect.poll(() => canvas.evaluate(element => element.style.transform)).toBe('');
});

test('Safari guided tutorial overlays and skips each highlighted step', async ({ page, browserName }) => {
  test.skip(browserName !== 'webkit', 'This regression uses Playwright WebKit to represent Safari.');
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
    localStorage.removeItem('arithmetic-weave:guided-tutorial:v1');
  });
  await page.goto('/');
  await page.locator('.artwork path').first().waitFor();
  const tutorial = page.locator('.guided-tutorial');
  await expect(tutorial.getByText('Step 1 of 15')).toBeVisible();
  await expect(tutorial.locator('.guided-tutorial-spotlight')).toHaveCount(1);
  await tutorial.getByRole('button', { name: 'Skip step', exact: true }).click();
  await expect(tutorial.getByText('Step 2 of 15')).toBeVisible();
  await page.locator('[data-tutorial-target="preset"]').click();
  await expect(tutorial.getByText('Step 3 of 15')).toBeVisible();
  await tutorial.getByRole('button', { name: 'Skip tutorial', exact: true }).click();
  await expect(tutorial).toHaveCount(0);
});
