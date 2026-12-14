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
  backgroundMode: 'opaque-clear' | 'transparent-clear';
  backgroundPose: { rotation: number; twist: number };
  backgroundVertexCount: number;
  backgroundIndexCount: number;
  meshCount: number;
  layerIds: string[];
  meshes: Array<{
    id: string;
    attached: boolean;
    visible: boolean;
    alpha: number;
    vertexCount: number;
    indexCount: number;
  }>;
}>>(() => (window as any).__pixiSceneEvents ?? []);

function expectCompleteMeshes(event: Awaited<ReturnType<typeof sceneEvents>>[number], expectedIds: string[]) {
  expect(event.backgroundAttached).toBe(true);
  expect(event.backgroundPose).toEqual({ rotation: 0, twist: 0 });
  expect(event.backgroundVertexCount).toBe(0);
  expect(event.backgroundIndexCount).toBe(0);
  expect(event.meshCount).toBe(expectedIds.length);
  expect(event.layerIds).toEqual(expectedIds);
  expect(event.meshes.map(mesh => mesh.id)).toEqual(expectedIds);
  for (const mesh of event.meshes) {
    expect(mesh.attached).toBe(true);
    expect(mesh.visible).toBe(true);
    expect(mesh.alpha).toBeGreaterThan(0);
    expect(mesh.vertexCount).toBeGreaterThan(0);
    expect(mesh.indexCount).toBeGreaterThanOrEqual(3);
    expect(mesh.indexCount % 3).toBe(0);
  }
}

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
    event.command === 'draw' && event.layerIds.join(',') === 'verdant-a,verdant-b').length).toBeGreaterThan(0);
  expectCompleteMeshes((await sceneEvents(page)).find(event =>
    event.command === 'draw' && event.layerIds.join(',') === 'verdant-a,verdant-b')!, ['verdant-a', 'verdant-b']);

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
    event.command === 'draw' && event.layerIds.join(',') === 'solar-a,solar-b').length).toBeGreaterThan(0);
  expectCompleteMeshes((await sceneEvents(page)).find(event =>
    event.command === 'draw' && event.layerIds.join(',') === 'solar-a,solar-b')!, ['solar-a', 'solar-b']);
  const switched = await canvas.screenshot();
  expect(switched.equals(breathingEnd)).toBe(false);

  // Firefox wheel/button zoom must not leave a compositor transform on top of
  // the live worker render. That stale transform was able to blank the artwork.
  for (let index = 0; index < 8; index++) await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveCSS('transform', 'none');
  const zoomedIn = await canvas.screenshot();
  for (let index = 0; index < 8; index++) await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveCSS('transform', 'none');
  const zoomedOut = await canvas.screenshot();
  expect(zoomedOut.equals(zoomedIn)).toBe(false);

  await page.getByRole('button', { name: 'Restart animation', exact: true }).click();
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveCSS('transform', 'none');
  await expect.poll(() => page.locator('.artwork-gpu').count()).toBe(1);
  const restarted = await canvas.screenshot();
  expect(restarted.equals(zoomedOut)).toBe(false);

  const shaderFailures = consoleMessages.filter(message =>
    /Could not initialize shader|is not linkable|current program is not linked/i.test(message));
  expect(shaderFailures).toEqual([]);
});

test('Firefox GPU motion regression mesh network stays draggable', async ({ page, browserName }) => {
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
      return Reflect.apply(post, this, [message, ...args]);
    };
  });

  await page.goto('/');
  await page.locator('.artwork path').first().waitFor();
  await page.getByRole('button', { name: 'Motion', exact: true }).click();
  await page.getByLabel('Mesh network').check();
  const canvas = page.locator('.artwork-gpu');
  await canvas.waitFor({ state: 'visible', timeout: 15000 });
  const nodes = page.locator('.mesh-node');
  await expect(nodes).toHaveCount(25);
  await expect(page.locator('.mesh-network-edges line')).toHaveCount(40);
  await expect(page.locator('.artwork')).toBeHidden();

  const before = await canvas.screenshot();
  const box = (await nodes.nth(12).boundingBox())!;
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
  await expect(nodes).toHaveCount(25);
  await expect(page.locator('.artwork-gpu')).toHaveCount(1);
  await expect.poll(async () => Number(await page.locator('html').getAttribute('data-mesh-offset'))).toBeGreaterThan(20);

  const shaderFailures = consoleMessages.filter(message =>
    /Could not initialize shader|is not linkable|current program is not linked/i.test(message));
  expect(shaderFailures).toEqual([]);
});
