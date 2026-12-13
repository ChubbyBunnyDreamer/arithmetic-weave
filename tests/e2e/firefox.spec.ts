import { expect, test, type Page } from '@playwright/test';

async function playAnimation(page: Page) {
  await page.getByRole('button', { name: 'Motion', exact: true }).click();
  await page.locator('.motion-buttons').getByRole('button', { name: 'Play animation', exact: true }).click();
}

async function instrumentSceneState(page: Page) {
  await page.addInitScript(() => {
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(...args: ConstructorParameters<typeof Worker>) {
        super(...args);
        const commands = new Map<number, string>();
        (this as any).__pixiCommands = commands;
        this.addEventListener('message', event => {
          const reply = event.data, command = commands.get(reply?.id);
          if (!command || !reply?.sceneState) return;
          const events = (window as any).__pixiSceneEvents ??= [];
          events.push({ command, ...reply.sceneState });
        });
      }
      postMessage(message: any, ...args: any[]) {
        if (message?.id) (this as any).__pixiCommands.set(message.id, message.type);
        if (message?.type === 'geometry' && message.project) {
          document.documentElement.dataset.lastGeometrySeed = String(message.project.seed);
        }
        return Reflect.apply(NativeWorker.prototype.postMessage, this, [message, ...args]);
      }
    };
  });
}

const sceneEvents = (page: Page) => page.evaluate<Array<{
  command: string;
  backgroundAttached: boolean;
  meshCount: number;
  layerIds: string[];
}>>(() => (window as any).__pixiSceneEvents ?? []);

test('Firefox GPU motion regression keeps shader-linked artwork visible', async ({ page, browserName }) => {
  test.skip(browserName !== 'firefox', 'This regression is Firefox-specific.');

  const consoleMessages: string[] = [];
  page.on('console', message => consoleMessages.push(message.text()));
  page.on('pageerror', error => consoleMessages.push(error.message));
  await instrumentSceneState(page);

  await page.goto('/');
  await page.locator('.artwork path').first().waitFor();
  await playAnimation(page);

  const canvas = page.locator('.artwork-gpu');
  await canvas.waitFor({ state: 'visible', timeout: 15000 });
  await page.waitForTimeout(3000);
  await expect.poll(async () => (await sceneEvents(page)).filter(event =>
    event.command === 'draw' && event.backgroundAttached === false &&
    event.layerIds.join(',') === 'verdant-a,verdant-b').length).toBeGreaterThan(0);

  const breathingStart = await canvas.screenshot();
  await page.waitForTimeout(600);
  const breathingEnd = await canvas.screenshot();
  expect(breathingEnd.equals(breathingStart)).toBe(false);

  await page.getByRole('button', { name: 'Load Solar bloom preset', exact: true }).click();
  await expect(page.getByLabel('Project name')).toHaveValue('Solar bloom');
  await expect(canvas).toBeVisible();
  await expect.poll(() => page.locator('html').getAttribute('data-last-geometry-seed')).toBe('141421');
  await expect.poll(async () => (await sceneEvents(page)).filter(event =>
    event.command === 'clear' && event.meshCount === 0).length).toBeGreaterThan(0);
  await expect.poll(async () => (await sceneEvents(page)).filter(event =>
    event.command === 'draw' && event.backgroundAttached === false &&
    event.layerIds.join(',') === 'solar-a,solar-b').length).toBeGreaterThan(0);
  const switched = await canvas.screenshot();
  expect(switched.equals(breathingEnd)).toBe(false);

  const shaderFailures = consoleMessages.filter(message =>
    /Could not initialize shader|is not linkable|current program is not linked/i.test(message));
  expect(shaderFailures).toEqual([]);
});
