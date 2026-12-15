import { expect, test, type Page } from '@playwright/test';

async function enableMeshNetwork(page: Page) {
  await page.getByRole('button', { name: 'Interaction', exact: true }).click();
  await page.getByLabel('Mesh network').check();
}

test('Firefox GPU mesh interaction stays invisible and shader-linked', async ({ page, browserName }) => {
  test.skip(browserName !== 'firefox', 'This regression is Firefox-specific.');
  const consoleMessages: string[] = [];
  page.on('console', message => consoleMessages.push(message.text()));
  page.on('pageerror', error => consoleMessages.push(error.message));
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...args) {
      if (message?.type === 'view') {
        const offsets = message.mesh?.offsets ?? [];
        let meshOffset = 0;
        for (let index = 0; index < offsets.length; index += 4) {
          meshOffset = Math.max(meshOffset, Math.hypot(offsets[index], offsets[index + 1]));
        }
        document.documentElement.dataset.meshOffset = String(meshOffset);
        document.documentElement.dataset.rippleStrength = String(message.ripple?.strength ?? 0);
      }
      if (message?.type === 'geometry' || message?.type === 'draw') {
        document.documentElement.dataset[`${message.type}Requests`] =
          String(Number(document.documentElement.dataset[`${message.type}Requests`] ?? 0) + 1);
      }
      return Reflect.apply(post, this, [message, ...args]);
    };
  });

  await page.goto('/');
  await page.locator('.artwork path').first().waitFor();
  await enableMeshNetwork(page);
  const canvas = page.locator('.artwork-gpu');
  await canvas.waitFor({ state: 'visible', timeout: 15000 });
  await expect(canvas).toHaveAttribute('data-render-mode', 'worker');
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
  await expect.poll(async () => Number(await page.locator('html').getAttribute('data-mesh-offset'))).toBeGreaterThan(20);
  const dragged = await canvas.screenshot();
  expect(dragged.equals(before)).toBe(false);

  await page.mouse.click(box.x + box.width / 2 + 10, box.y + box.height / 2 - 10);
  await expect.poll(async () => Number(await page.locator('html').getAttribute('data-ripple-strength'))).toBeGreaterThan(0);
  const clicked = await canvas.screenshot();
  expect(clicked.equals(dragged)).toBe(false);

  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await page.waitForTimeout(900);
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveCSS('transform', 'none');
  await expect(page.locator('.mesh-node')).toHaveCount(0);
  await expect(page.locator('.artwork-gpu')).toHaveCount(1);
  await expect.poll(async () => Number(await page.locator('html').getAttribute('data-mesh-offset'))).toBeGreaterThan(20);
  expect(Number(await page.locator('html').getAttribute('data-geometry-requests'))).toBe(1);
  expect(Number(await page.locator('html').getAttribute('data-draw-requests'))).toBe(1);

  const shaderFailures = consoleMessages.filter(message =>
    /Could not initialize shader|is not linkable|current program is not linked/i.test(message));
  expect(shaderFailures).toEqual([]);
});

test('Firefox guided tutorial overlays and skips each highlighted step', async ({ page, browserName }) => {
  test.skip(browserName !== 'firefox', 'This regression is Firefox-specific.');
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
    localStorage.removeItem('arithmetic-weave:guided-tutorial:v1');
  });
  await page.goto('/');
  await page.locator('.artwork path').first().waitFor();
  const tutorial = page.locator('.guided-tutorial');
  await expect(tutorial.getByText('Step 1 of 13')).toBeVisible();
  await expect(tutorial.locator('.guided-tutorial-spotlight')).toHaveCount(1);
  await tutorial.getByRole('button', { name: 'Skip step', exact: true }).click();
  await expect(tutorial.getByText('Step 2 of 13')).toBeVisible();
  await page.locator('[data-tutorial-target="preset"]').click();
  await expect(tutorial.getByText('Step 3 of 13')).toBeVisible();
  await tutorial.getByRole('button', { name: 'Skip tutorial', exact: true }).click();
  await expect(tutorial).toHaveCount(0);
});
