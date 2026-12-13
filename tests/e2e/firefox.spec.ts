import { expect, test, type Page } from '@playwright/test';

async function playAnimation(page: Page) {
  await page.getByRole('button', { name: 'Motion', exact: true }).click();
  await page.locator('.motion-buttons').getByRole('button', { name: 'Play animation', exact: true }).click();
}

test('Firefox GPU motion regression keeps shader-linked artwork visible', async ({ page, browserName }) => {
  test.skip(browserName !== 'firefox', 'This regression is Firefox-specific.');

  const consoleMessages: string[] = [];
  page.on('console', message => consoleMessages.push(message.text()));
  page.on('pageerror', error => consoleMessages.push(error.message));
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function(message, ...args) {
      if (message?.type === 'geometry' && message.project) {
        document.documentElement.dataset.lastGeometrySeed = String(message.project.seed);
      }
      return Reflect.apply(post, this, [message, ...args]);
    };
  });

  await page.goto('/');
  await page.locator('.artwork path').first().waitFor();
  await playAnimation(page);

  const canvas = page.locator('.artwork-gpu');
  await canvas.waitFor({ state: 'visible', timeout: 15000 });
  await page.waitForTimeout(3000);

  const breathingStart = await canvas.screenshot();
  await page.waitForTimeout(600);
  const breathingEnd = await canvas.screenshot();
  expect(breathingEnd.equals(breathingStart)).toBe(false);

  await page.getByRole('button', { name: 'Load Solar bloom preset', exact: true }).click();
  await expect(page.getByLabel('Project name')).toHaveValue('Solar bloom');
  await expect(canvas).toBeVisible();
  await expect.poll(() => page.locator('html').getAttribute('data-last-geometry-seed')).toBe('141421');
  const switched = await canvas.screenshot();
  expect(switched.equals(breathingEnd)).toBe(false);

  const shaderFailures = consoleMessages.filter(message =>
    /Could not initialize shader|is not linkable|current program is not linked/i.test(message));
  expect(shaderFailures).toEqual([]);
});
