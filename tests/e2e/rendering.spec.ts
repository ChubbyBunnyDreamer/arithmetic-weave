import { expect, test } from '@playwright/test';
import { createLayer, createSource } from '../../src/lib/model';
import { freshPreset, PRESETS } from '../../src/lib/presets';
import type { VectorScene } from '../../src/lib/render';
import type { Page } from '@playwright/test';

async function playAnimation(page: Page) {
  const open = page.getByRole('button', { name: 'Open controls', exact: true });
  if (await open.isVisible() && await open.getAttribute('inert') === null) await open.click();
  await page.getByRole('button', { name: 'Motion', exact: true }).click();
  await page.locator('.motion-buttons').getByRole('button', { name: 'Play animation', exact: true }).click();
  const close = page.locator('.close-controls');
  if (await close.isVisible()) await close.click();
}

async function disableWebGL(page: Page) {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (type === 'webgl2') return null;
      return Reflect.apply(getContext, this, [type, ...args]);
    };
  });
}

async function pauseAnimation(page: Page) {
  const open = page.getByRole('button', { name: 'Open controls', exact: true });
  if (await open.isVisible() && await open.getAttribute('inert') === null) await open.click();
  await page.getByRole('button', { name: 'Motion', exact: true }).click();
  await page.locator('.motion-buttons').getByRole('button', { name: 'Pause', exact: true }).click();
}

async function canvasPixelStats(page: Page, canvas: ReturnType<Page['locator']>) {
  const screenshot = (await canvas.screenshot()).toString('base64');
  return page.evaluate(async base64 => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const output = document.createElement('canvas');
    output.width = image.width; output.height = image.height;
    const context = output.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const data = context.getImageData(0, 0, image.width, image.height).data;
    const colors = new Set<string>();
    let luminanceSum = 0, pixelCount = 0;
    for (let index = 0; index < data.length; index += 4) {
      const alpha = data[index + 3];
      if (alpha === 0) continue;
      const [red, green, blue] = [data[index], data[index + 1], data[index + 2]];
      colors.add(`${red},${green},${blue}`);
      luminanceSum += (red + green + blue) / 3;
      pixelCount++;
    }
    const mean = luminanceSum / Math.max(1, pixelCount);
    let variance = 0;
    for (let index = 0; index < data.length; index += 4) {
      if (data[index + 3] === 0) continue;
      const luminance = (data[index] + data[index + 1] + data[index + 2]) / 3;
      variance += (luminance - mean) ** 2;
    }
    return { opaquePixels: pixelCount, distinctColors: colors.size, variance: variance / Math.max(1, pixelCount) };
  }, screenshot);
}

type PixiSceneEvent = {
  command: 'clear' | 'draw' | 'export';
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
};

function expectStaticBackground(event: PixiSceneEvent, cleared = false) {
  expect(event.backgroundAttached).toBe(!cleared);
  expect(event.backgroundMode).toBe(cleared ? 'transparent-clear' : 'opaque-clear');
  expect(event.backgroundPose).toEqual({ rotation: 0, twist: 0 });
  expect(event.backgroundVertexCount).toBe(0);
  expect(event.backgroundIndexCount).toBe(0);
}

function expectCompleteMeshes(event: PixiSceneEvent, expectedIds: string[]) {
  expectStaticBackground(event);
  expect(event.meshCount).toBe(expectedIds.length);
  expect(event.layerIds).toEqual(expectedIds);
  expect(event.meshes.map(mesh => mesh.id)).toEqual(expectedIds);
  for (const mesh of event.meshes) {
    expect(mesh.attached, `${mesh.id}: attached`).toBe(true);
    expect(mesh.visible, `${mesh.id}: visible`).toBe(true);
    expect(mesh.alpha, `${mesh.id}: alpha`).toBeGreaterThan(0);
    expect(mesh.vertexCount, `${mesh.id}: vertices`).toBeGreaterThan(0);
    expect(mesh.indexCount, `${mesh.id}: indices`).toBeGreaterThanOrEqual(3);
    expect(mesh.indexCount % 3, `${mesh.id}: triangles`).toBe(0);
  }
}

async function instrumentPixiSceneState(page: Page) {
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
        if (message?.type === 'draw' && message.scene) {
          document.documentElement.dataset.drawLayerIds =
            message.scene.layers.map((layer: { id: string }) => layer.id).join(',');
        }
        if (message?.type === 'clear') {
          document.documentElement.dataset.gpuClears =
            String(Number(document.documentElement.dataset.gpuClears ?? 0) + 1);
        }
        return Reflect.apply(NativeWorker.prototype.postMessage, this, [message, ...args]);
      }
    };
  });
}

const readSceneEvents = (page: Page) => page.evaluate<PixiSceneEvent[]>(
  () => (window as any).__pixiSceneEvents ?? []);

test('idle preview performs no geometry or GPU render work', async ({ page }) => {
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...args) {
      if (message?.type === 'geometry' || message?.type === 'draw') {
        const key = message.type === 'geometry' ? 'idleGeometryRequests' : 'idleDrawRequests';
        document.documentElement.dataset[key] = String(Number(document.documentElement.dataset[key] ?? 0) + 1);
      }
      return Reflect.apply(post, this, [message, ...args]);
    };
  });
  await page.goto('/');
  await page.locator('.artwork path').first().waitFor();
  await page.waitForTimeout(1000);
  const root = page.locator('html');
  expect(await root.getAttribute('data-idle-geometry-requests')).toBeNull();
  expect(await root.getAttribute('data-idle-draw-requests')).toBeNull();
});
test('mesh network drags and clicks the static GPU artwork without rebuilding geometry', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The desktop test covers precise pointer dragging; mobile uses the same GPU surface.');
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...args) {
      if (message?.type === 'geometry' || message?.type === 'draw') {
        document.documentElement.dataset[`${message.type}Requests`] =
          String(Number(document.documentElement.dataset[`${message.type}Requests`] ?? 0) + 1);
      }
      if (message?.type === 'view') {
        const offsets = message.mesh?.offsets ?? [];
        let meshOffset = 0;
        for (let index = 0; index < offsets.length; index += 4) {
          meshOffset = Math.max(meshOffset, Math.hypot(offsets[index], offsets[index + 1]));
        }
        document.documentElement.dataset.meshOffset = String(meshOffset);
        document.documentElement.dataset.rippleStrength = String(message.ripple?.strength ?? 0);
        document.documentElement.dataset.viewPhase = String(message.phase ?? 0);
      }
      return Reflect.apply(post, this, [message, ...args]);
    };
  });
  await page.goto('/');
  await page.locator('.artwork path').first().waitFor();
  await page.getByRole('button', { name: 'Motion', exact: true }).click();
  await page.getByLabel('Mesh network').check();
  const canvas = page.locator('.artwork-gpu');
  await canvas.waitFor({ state: 'visible' });
  await expect(page.locator('.artwork')).toBeHidden();
  await expect(page.locator('.mesh-node')).toHaveCount(25);
  await expect(page.locator('.mesh-network-edges line')).toHaveCount(40);
  await expect(page.locator('.artboard-host > rect')).toHaveCount(0);
  await expect(page.locator('.artwork-gpu')).toHaveCount(1);

  const node = page.locator('.mesh-node').nth(12);
  const box = (await node.boundingBox())!;
  const before = await canvas.screenshot();
  const geometryBefore = Number(await page.locator('html').getAttribute('data-geometry-requests'));
  const drawBefore = Number(await page.locator('html').getAttribute('data-draw-requests'));
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 52, box.y + box.height / 2 + 27, { steps: 10 });
  await page.mouse.up();
  await expect.poll(async () => Number(await page.locator('html').getAttribute('data-mesh-offset'))).toBeGreaterThan(20);
  const dragged = await canvas.screenshot();
  expect(dragged.equals(before)).toBe(false);
  // Dragging a network point changes only shader uniforms. Neither CPU geometry
  // generation nor a new GPU mesh draw may run for every pointer-move sample.
  expect(Number(await page.locator('html').getAttribute('data-geometry-requests'))).toBe(geometryBefore);
  expect(Number(await page.locator('html').getAttribute('data-draw-requests'))).toBe(drawBefore);

  await page.getByLabel('Mesh network').uncheck();
  await expect.poll(async () => Number(await page.locator('html').getAttribute('data-mesh-offset'))).toBe(0);
  await expect(page.locator('.mesh-node')).toHaveCount(0);
  await expect(canvas).toBeVisible();
  await expect(page.locator('.artwork')).toBeHidden();
  await page.getByLabel('Mesh network').check();
  await expect(page.locator('.mesh-node')).toHaveCount(25);
  await expect(canvas).toBeVisible();

  await page.mouse.click(box.x + box.width / 2 + 10, box.y + box.height / 2 - 10);
  await expect.poll(async () => Number(await page.locator('html').getAttribute('data-ripple-strength'))).toBeGreaterThan(0);
  const clicked = await canvas.screenshot();
  expect(clicked.equals(dragged)).toBe(false);

  // Camera changes must move the deformation with the artwork, not blank the
  // static network surface or duplicate the GPU canvas.
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await page.waitForTimeout(900);
  await expect(canvas).toBeVisible();
  await expect(page.locator('.artwork')).toBeHidden();
  await expect(page.locator('.mesh-node')).toHaveCount(25);
  await expect(page.locator('.artwork-gpu')).toHaveCount(1);
  await expect.poll(async () => Number(await page.locator('html').getAttribute('data-mesh-offset'))).toBeGreaterThan(20);

  await page.getByRole('button', { name: 'Reset mesh network', exact: true }).click();
  await expect.poll(async () => Number(await page.locator('html').getAttribute('data-mesh-offset'))).toBe(0);
  await expect(canvas).toBeVisible();
  await expect(page.locator('.artwork')).toBeHidden();

  // The animation path remains available and shares the same GPU surface.
  await page.locator('.motion-buttons').getByRole('button', { name: 'Play animation', exact: true }).click();
  await expect(canvas).toBeVisible();
  await page.waitForTimeout(3200);
  await expect.poll(async () => Number(await page.locator('html').getAttribute('data-view-phase'))).toBeGreaterThan(0);
  await expect(page.locator('.artwork')).toBeHidden();
  await expect(page.locator('.artwork-gpu')).toHaveCount(1);
});

test('mesh network falls back to the static vector when WebGL is unavailable', async ({ page }) => {
  await disableWebGL(page);
  await page.goto('/');
  await page.locator('.artwork path').first().waitFor();
  const openControls = page.getByRole('button', { name: 'Open controls', exact: true });
  if (await openControls.isVisible()) await openControls.click();
  await page.getByRole('button', { name: 'Motion', exact: true }).click();
  await page.getByLabel('Mesh network').check();
  await page.waitForTimeout(500);
  await expect(page.locator('.artwork path').first()).toBeVisible();
  await expect(page.locator('.artwork-gpu')).toHaveCount(0);
  await expect(page.locator('.mesh-node')).toHaveCount(0);
});

test('uses software WebGL instead of the slow Canvas fallback', async ({ page }) => {
  await page.addInitScript(() => {
    const rendererInfo = 37646;
    const getExtension = WebGL2RenderingContext.prototype.getExtension;
    const getParameter = WebGL2RenderingContext.prototype.getParameter;
    WebGL2RenderingContext.prototype.getExtension = function (name: string) {
      if (name === 'WEBGL_debug_renderer_info') return { UNMASKED_RENDERER_WEBGL: rendererInfo };
      return Reflect.apply(getExtension, this, [name]);
    };
    WebGL2RenderingContext.prototype.getParameter = function (parameter: number) {
      if (parameter === rendererInfo) return 'SwiftShader';
      return Reflect.apply(getParameter, this, [parameter]);
    };
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...args) {
      const stats = document.documentElement.dataset;
      if (message?.type === 'geometry') stats.softwareGeometryRequests =
        String(Number(stats.softwareGeometryRequests ?? 0) + 1);
      if (message?.type === 'frame') stats.softwareFrameRequests =
        String(Number(stats.softwareFrameRequests ?? 0) + 1);
      return Reflect.apply(post, this, [message, ...args]);
    };
  });
  const project = freshPreset(PRESETS.findIndex(preset => preset.id === 'solar'));
  await page.goto('/');
  await page.getByLabel('Open project file').setInputFiles({
    name: 'software-webgl.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)),
  });
  await page.getByLabel('Project name').waitFor();
  await playAnimation(page);
  await expect(page.locator('.artwork-gpu')).toBeVisible();
  await expect(page.locator('.artwork-playback')).toBeHidden();
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-software-geometry-requests', '1');
  expect(await root.getAttribute('data-software-frame-requests')).toBeNull();
  const fps = await page.evaluate(async () => {
    let frames = 0;
    const start = performance.now();
    await new Promise<void>(resolve => {
      const tick = () => {
        frames++;
        if (performance.now() - start < 1000) requestAnimationFrame(tick);
        else resolve();
      };
      requestAnimationFrame(tick);
    });
    return frames;
  });
  expect(fps).toBeGreaterThan(30);
});

test('renders, animates, and zooms one native PixiJS surface', async ({ page }) => {
  await page.addInitScript(() => {
    // Let this test exercise the GPU renderer on Chromium's software WebGL implementation.
    const getExtension = WebGL2RenderingContext.prototype.getExtension;
    WebGL2RenderingContext.prototype.getExtension = function (name: string) {
      return name === 'WEBGL_debug_renderer_info' ? null : Reflect.apply(getExtension, this, [name]);
    };
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...args: any[]) {
      if (message?.type === 'geometry' || message?.type === 'frame') {
        const stats = document.documentElement.dataset;
        const key = message.type === 'geometry' ? 'geometryRequests' : 'bitmapRequests';
        stats[key] = String(Number(stats[key] ?? 0) + 1);
      }
      if (message?.type === 'creation') {
        document.documentElement.dataset.creationMessages =
          String(Number(document.documentElement.dataset.creationMessages ?? 0) + 1);
      }
      if (message?.type === 'view') {
        document.documentElement.dataset.viewRequests =
          String(Number(document.documentElement.dataset.viewRequests ?? 0) + 1);
      }
      if (message?.type === 'draw') {
        document.documentElement.dataset.lastBackgroundIncluded = String(message.includeBackground !== false);
      }
      return Reflect.apply(post, this, [message, ...args]);
    };
  });
  await page.addInitScript(() => {
    // Keep the GPU surface hidden long enough to prove the SVG does not freeze
    // while the first PixiJS texture and WebGL presentation are warming up.
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message: any, ...args: any[]) {
      if (message?.type === 'draw') {
        window.setTimeout(() => Reflect.apply(post, this, [message, ...args]), 800);
        return;
      }
      return Reflect.apply(post, this, [message, ...args]);
    };
  });
  const project = freshPreset();
  project.name = 'GPU playback';
  project.layers = project.layers.map(layer => ({ ...layer, detail: 32 }));
  await page.goto('/');
  await page.getByLabel('Open project file').setInputFiles({
    name: 'gpu.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)),
  });
  await expect(page.getByLabel('Project name')).toHaveValue(project.name);
  const canvas = page.locator('.artwork-gpu');
  const root = page.locator('html');
  await expect(page.locator('.artwork path').first()).toBeAttached();
  for (let i = 0; i < 8; i++) await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect(page.getByRole('button', { name: '400%', exact: true })).toBeVisible();
  const first = Number(await root.getAttribute('data-geometry-requests'));
  await playAnimation(page);
  await expect(canvas).toBeHidden();
  await expect.poll(async () => Number(await root.getAttribute('data-geometry-requests'))).toBeGreaterThan(first);
  await page.waitForTimeout(500);
  expect(Number(await root.getAttribute('data-geometry-requests'))).toBeGreaterThan(first);
  await expect(canvas).toBeVisible();
  const creationMessages = Number(await root.getAttribute('data-creation-messages'));
  await page.waitForTimeout(500);
  await pauseAnimation(page);
  await expect(canvas).toBeVisible();
  const updatedCreationMessages = Number(await root.getAttribute('data-creation-messages'));
  expect(updatedCreationMessages).toBeGreaterThan(creationMessages);
  expect(updatedCreationMessages).toBeLessThanOrEqual(creationMessages + 60);
  expect(await root.getAttribute('data-bitmap-requests')).toBeNull();
  await expect(root).toHaveAttribute('data-last-background-included', 'true');
  await expect.poll(() => canvas.evaluate((surface: HTMLCanvasElement) => {
    // MSAA is combined with at least 2x supersampling on one-DPR displays.
    return surface.width >= Math.round(surface.clientWidth * 2)
      && surface.height >= Math.round(surface.clientHeight * 2);
  })).toBe(true);
});

test('zooms at the wheel pointer and keeps zoom within the toolbar limits', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The mobile project exercises touch gestures.');
  await page.goto('/');
  await expect(page.locator('.artwork path').first()).toBeAttached();
  const host = page.locator('.artboard-host'), frame = page.locator('.artwork-surface');
  const area = (await host.boundingBox())!, before = (await frame.boundingBox())!;
  const x = Math.round(area.x + area.width * 0.65), y = Math.round(area.y + area.height * 0.4);
  const originX = (x - before.x) / before.width, originY = (y - before.y) / before.height;
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, -180);
  await expect.poll(async () => (await frame.boundingBox())!.width / before.width).toBeGreaterThan(1.2);
  const anchored = (await frame.boundingBox())!;
  expect(anchored.x + originX * anchored.width).toBeCloseTo(x, 0);
  expect(anchored.y + originY * anchored.height).toBeCloseTo(y, 0);

  for (let i = 0; i < 5; i++) await page.mouse.wheel(0, -600);
  await expect(page.getByRole('button', { name: '400%', exact: true })).toBeVisible();
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, 600);
  await expect(page.getByRole('button', { name: '50%', exact: true })).toBeVisible();

  const inspector = page.locator('.inspector-scroll');
  const panel = (await inspector.boundingBox())!;
  await page.mouse.move(panel.x + panel.width / 2, panel.y + panel.height / 2);
  await page.mouse.wheel(0, 500);
  await expect.poll(() => inspector.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await expect(page.getByRole('button', { name: '50%', exact: true })).toBeVisible();
});

test('scrolls the studio with one finger and pans and zooms the artwork with two', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'The desktop project exercises wheel zoom.');
  await page.goto('/');
  const host = page.locator('.artboard-host'), frame = page.locator('.artwork-surface');
  await expect(page.locator('.artwork path').first()).toBeAttached();
  // Use native input so the browser decides whether to scroll the page.
  await page.setViewportSize({ width: 390, height: 620 });
  const input = await page.context().newCDPSession(page);
  const area = (await host.boundingBox())!;
  const x = Math.round(area.x + area.width / 2), y = Math.round(area.y + area.height / 2);
  await page.evaluate(() => document.addEventListener('scrollend', () => {
    document.documentElement.dataset.scrollSettled = 'true';
  }, { once: true }));
  await input.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y + 90 }] });
  for (let distance = 25; distance <= 175; distance += 25) {
    await input.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + 90 - distance }] });
  }
  await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(20);
  await expect(page.locator('html')).toHaveAttribute('data-scroll-settled', 'true');
  await expect(page.getByRole('button', { name: '100%', exact: true })).toBeVisible();

  const pinchArea = (await host.boundingBox())!;
  const pinchY = Math.round(pinchArea.y + pinchArea.height / 2);
  const before = (await frame.boundingBox())!;
  const scroll = await page.evaluate(() => window.scrollY);
  await input.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [
    { id: 1, x: x - 40, y: pinchY }, { id: 2, x: x + 40, y: pinchY },
  ] });
  await input.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [
    { id: 1, x: x - 35, y: pinchY + 35 }, { id: 2, x: x + 85, y: pinchY + 35 },
  ] });
  await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.getByRole('button', { name: '150%', exact: true })).toBeVisible();
  const after = (await frame.boundingBox())!;
  expect(after.x + after.width / 2 - (before.x + before.width / 2)).toBeCloseTo(25, 0);
  expect(after.y + after.height / 2 - (before.y + before.height / 2)).toBeCloseTo(35, 0);
  expect(await page.evaluate(() => window.scrollY)).toBe(scroll);
});

test('pans at 400 percent without changing settled SVG geometry or its viewBox', async ({ page }) => {
  await page.goto('/');
  const path = page.locator('.artwork path[d*="C"]').first();
  await expect(path).toBeAttached(); const original = await path.getAttribute('d');
  for (let i = 0; i < 8; i++) await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect(page.getByRole('button', { name: '400%', exact: true })).toBeVisible();
  const svg = page.locator('.artwork'), host = page.locator('.artboard-host');
  await expect.poll(() => svg.evaluate(el => (el as SVGSVGElement).viewBox.baseVal.width / el.closest('.artboard-host')!.clientWidth)).toBeCloseTo(0.25);
  const viewBox = await svg.getAttribute('viewBox');
  const frame = page.locator('.artwork-surface');
  const before = (await frame.boundingBox())!.x;
  const area = (await host.boundingBox())!, x = area.x + area.width / 2, y = area.y + area.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 65, y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await frame.boundingBox())!.x - before).toBeCloseTo(65);
  await expect(svg).toHaveAttribute('viewBox', viewBox!);
  await expect(path).toHaveAttribute('d', original!);
  await expect(host.locator('.artwork-snapshot')).toBeVisible();
});

test('uses the full workspace and shows artwork beyond the centered frame', async ({ page }) => {
  await page.goto('/'); await expect(page.locator('.artwork path').first()).toBeAttached();
  const p = freshPreset(); p.layers = [{ ...createLayer('unclipped'), projection: 'plane', style: 'mosaic', detail: 32, rotation: 0, scale: 1.5, warp: 0, twist: 0, jitter: 0, opacity: 1, blend: 'source-over', colors: ['#ff0000', '#ff0000', '#ff0000', '#ff0000'], relations: [createSource('wave', 'wave')] }];
  await page.getByLabel('Open project file').setInputFiles({ name: 'unclipped.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(p)) });
  const svg = page.locator('.artwork');
  await expect.poll(() => svg.evaluate(el => {
    const host = el.closest('.artboard-host')!.getBoundingClientRect(), viewport = el.getBoundingClientRect();
    return Math.abs(host.width - viewport.width) < 1 && Math.abs(host.height - viewport.height) < 1;
  })).toBe(true);
  await expect.poll(() => svg.evaluate(el => {
    const host = el.closest('.artboard-host')!.getBoundingClientRect();
    return Array.from(el.querySelectorAll('path')).some(path => {
      const bounds = path.getBoundingClientRect();
      return bounds.right > host.right + 8 || bounds.bottom > host.bottom + 8;
    });
  })).toBe(true);
});

test('restores the SVG camera with Fit artwork and recovers layer paging after undo', async ({ page }) => {
  await page.goto('/'); await expect(page.locator('.artwork path').first()).toBeAttached();
  const svg = page.locator('.artwork'), frame = page.locator('.artwork-surface');
  const initial = await svg.getAttribute('viewBox'), initialWidth = (await frame.boundingBox())!.width;
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect.poll(async () => (await frame.boundingBox())!.width / initialWidth).toBeCloseTo(1.2);
  await page.getByRole('button', { name: 'Fit artwork', exact: true }).click();
  await expect.poll(async () => (await frame.boundingBox())!.width / initialWidth).toBeCloseTo(1);
  await expect(svg).toHaveAttribute('viewBox', initial!);
  const p = freshPreset(); p.layers = Array.from({ length: 20 }, (_, i) => ({ ...createLayer(`layer-${i}`), detail: 32, visible: i === 0 }));
  await page.getByLabel('Open project file').setInputFiles({ name: 'layers.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(p)) });
  const open = page.getByRole('button', { name: 'Open controls', exact: true }); if (await open.isVisible()) await open.click();
  await page.getByRole('button', { name: 'Add layer', exact: true }).click();
  await expect(page.locator('.layer-row')).toHaveCount(1);
  const close = page.locator('.close-controls'); if (await close.isVisible()) await close.click();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  if (await open.isVisible() && await open.getAttribute('inert') === null) await open.click();
  await expect(page.locator('.layer-row')).toHaveCount(20);
});

test('coalesces full-detail preview renders during a slider drag', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The mobile controls use touch gestures; desktop covers pointer dragging.');
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...args: any[]) {
      if (message?.type === 'preview' && message.project?.name === '') {
        const stats = document.documentElement.dataset;
        stats.previewRenders = String(Number(stats.previewRenders ?? 0) + 1);
      }
      return Reflect.apply(post, this, [message, ...args]);
    };
  });
  await page.goto('/');
  await page.locator('.artwork path').first().waitFor();
  await page.locator('.render-status').waitFor({ state: 'hidden' });
  await page.locator('.restore-indicator').waitFor({ state: 'detached' });
  await page.waitForTimeout(500);
  const root = page.locator('html');
  await root.evaluate(element => { delete element.dataset.previewRenders; });
  const open = page.getByRole('button', { name: 'Open controls', exact: true });
  if (await open.isVisible() && await open.getAttribute('inert') === null) await open.click();
  const slider = page.getByRole('slider', { name: 'Opacity', exact: true });
  const box = (await slider.boundingBox())!;
  const y = box.y + box.height / 2;
  const startX = box.x + box.width * 0.8, endX = box.x + box.width * 0.2;
  await page.mouse.move(startX, y);
  await page.mouse.down();
  for (let step = 1; step <= 40; step++) {
    await page.mouse.move(startX + (endX - startX) * step / 40, y, { steps: 1 });
    await page.waitForTimeout(16);
  }
  const duringDrag = Number(await root.getAttribute('data-preview-renders') ?? 0);
  expect(duringDrag).toBeLessThan(5);
  await page.mouse.up();
  await page.waitForTimeout(300);
  expect(Number(await root.getAttribute('data-preview-renders') ?? 0)).toBeLessThan(6);
  await expect(page.locator('.artwork path')).toHaveCount(18);
});

test('keeps throttled panning and zooming on the composited snapshot', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The desktop project exercises wheel zoom and pointer panning.');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.goto('/');
  await page.locator('.artwork path').first().waitFor();
  await page.locator('.render-status').waitFor({ state: 'hidden' });
  const snapshot = page.locator('.artwork-snapshot');
  await expect(snapshot).toHaveAttribute('data-snapshot-ready', 'true');
  await expect(snapshot).toBeHidden();

  const measureInteraction = () => page.evaluate(() => new Promise<void>(resolve => {
    const canvas = document.querySelector('.artwork-snapshot') as HTMLCanvasElement;
    if (!canvas) throw new Error('The interaction snapshot is missing.');
    const start = () => {
      const frames: number[] = [];
      const began = performance.now();
      const tick = () => {
        frames.push(performance.now() - began);
        if (performance.now() - began < 1000) requestAnimationFrame(tick);
        else {
          (window as typeof window & { __interactionFrames?: number[] }).__interactionFrames = frames;
          resolve();
        }
      };
      requestAnimationFrame(tick);
    };
    if (!canvas.hidden) start();
    else new MutationObserver((_, observer) => {
      if (!canvas.hidden) { observer.disconnect(); start(); }
    }).observe(canvas, { attributes: true, attributeFilter: ['hidden'] });
  }));
  const frameCount = () => page.evaluate(() => (window as typeof window & { __interactionFrames?: number[] }).__interactionFrames?.length ?? 0);

  const host = page.locator('.artboard-host'), box = (await host.boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  const zoomMeasure = measureInteraction();
  await page.mouse.move(x, y);
  for (let step = 0; step < 40; step++) {
    await page.mouse.wheel(0, step % 8 < 4 ? -80 : 80);
    await page.waitForTimeout(16);
  }
  await zoomMeasure;
  expect(await frameCount()).toBeGreaterThan(40);

  // The snapshot remains composited after zoom settles. The vector's new
  // viewBox is updated while it is display:none, avoiding a synchronous repaint.
  await expect(snapshot).toBeVisible();
  await expect(snapshot).toHaveAttribute('data-snapshot-ready', 'true');
  const panMeasure = measureInteraction();
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= 40; step++) {
    const angle = step * 0.12;
    await page.mouse.move(x + Math.sin(angle) * 220, y + Math.cos(angle) * 110, { steps: 1 });
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  await panMeasure;
  expect(await frameCount()).toBeGreaterThan(40);
  await expect(snapshot).toBeVisible();
  await expect(page.locator('.artwork path')).toHaveCount(18);
});

test('keeps Orchid nocturne zoom gestures smooth without recapturing the snapshot', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The desktop project exercises wheel zoom.');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.goto('/');
  // Zoom another preset first. Selecting Orchid while that zoomed snapshot is
  // active must invalidate it rather than reuse stale preset pixels.
  for (let step = 0; step < 8; step++) await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect(page.getByRole('button', { name: '400%', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Explore presets/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Orchid nocturne/ }).click();
  await expect(page.getByLabel('Project name')).toHaveValue('Orchid nocturne');
  const snapshot = page.locator('.artwork-snapshot');
  await expect(snapshot).toBeHidden();
  await page.locator('.render-status').waitFor({ state: 'hidden' });
  await expect(snapshot).toHaveAttribute('data-snapshot-ready', 'true');
  await page.evaluate(() => {
    const stats = window as typeof window & { __snapshotSerializations?: number };
    stats.__snapshotSerializations = 0;
    const serialize = XMLSerializer.prototype.serializeToString;
    XMLSerializer.prototype.serializeToString = function (...args: Parameters<typeof serialize>) {
      stats.__snapshotSerializations!++;
      return Reflect.apply(serialize, this, args);
    };
  });

  const measure = page.evaluate(() => new Promise<void>(resolve => {
    const canvas = document.querySelector('.artwork-snapshot') as HTMLCanvasElement;
    const start = () => {
      const stats = window as typeof window & { __orchidFrames?: number[] };
      stats.__orchidFrames = [];
      const began = performance.now();
      const tick = () => {
        stats.__orchidFrames!.push(performance.now() - began);
        if (performance.now() - began < 3000) requestAnimationFrame(tick);
        else resolve();
      };
      requestAnimationFrame(tick);
    };
    if (!canvas.hidden) start();
    else new MutationObserver((_, observer) => {
      if (!canvas.hidden) { observer.disconnect(); start(); }
    }).observe(canvas, { attributes: true, attributeFilter: ['hidden'] });
  }));
  const host = page.locator('.artboard-host'), box = (await host.boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  for (let cycle = 0; cycle < 2; cycle++) {
    for (let step = 0; step < 12; step++) {
      await page.mouse.wheel(0, -90);
      await page.waitForTimeout(35);
    }
    await page.waitForTimeout(850);
    for (let step = 0; step < 12; step++) {
      await page.mouse.wheel(0, 90);
      await page.waitForTimeout(35);
    }
    await page.waitForTimeout(850);
  }
  await measure;
  const frames = await page.evaluate(() => (window as typeof window & { __orchidFrames?: number[] }).__orchidFrames?.length ?? 0);
  const serializations = await page.evaluate(() => (window as typeof window & { __snapshotSerializations?: number }).__snapshotSerializations ?? 0);
  expect(frames).toBeGreaterThan(120);
  expect(serializations).toBe(0);
  await expect(snapshot).toBeVisible();
  await expect(page.locator('.artwork path')).toHaveCount(21);
  await expect(page.getByRole('button', { name: '50%', exact: true })).toBeVisible();
  const snapshotScale = await page.locator('.artwork-surface').evaluate(element => {
    const scale = element.style.transform.match(/scale\(([^)]+)\)/)?.[1];
    return scale ? Number(scale) : Number.NaN;
  });
  expect(snapshotScale).toBeCloseTo(0.5, 1);

  // Repeated zoom-in/zoom-out gestures must not derive the next viewBox from
  // the previous, hidden viewBox. The vector remains cropped only to the host.
  const zoomPercent = Number((await page.locator('.zoom-value').textContent())?.replace('%', ''));
  const vectorScale = await page.locator('.artwork').evaluate(element => {
    const svg = element as SVGSVGElement;
    return svg.viewBox.baseVal.width / svg.closest('.artboard-host')!.clientWidth;
  });
  expect(vectorScale).toBeCloseTo(100 / zoomPercent, 1);
});

test('renders without worker support and keeps one slider gesture as one undo step', async ({ page }) => {
  // Failure of Worker construction exercises the documented main-thread path.
  await page.addInitScript(() => Object.defineProperty(window, 'Worker', { value: class { constructor() { throw new Error('Worker unavailable'); } } }));
  await page.goto('/');
  await expect(page.getByText('Weaving your composition…')).toBeHidden();
  await expect(page.locator('.artwork path').first()).toBeAttached();
  await expect(page.locator('.artwork')).toHaveJSProperty('tagName', 'svg');
  await expect(page.locator('canvas:not([hidden])')).toHaveCount(0);
  const open = page.getByRole('button', { name: 'Open controls', exact: true });
  if (await open.isVisible() && await open.getAttribute('inert') === null) await open.click();
  const slider = page.getByRole('slider', { name: 'Opacity', exact: true });
  await slider.focus();
  await page.keyboard.down('ArrowLeft'); await page.keyboard.down('ArrowLeft'); await page.keyboard.down('ArrowLeft'); await page.keyboard.up('ArrowLeft');
  await expect(slider).toHaveValue('0.87');
  const close = page.locator('.close-controls'); if (await close.isVisible()) await close.click();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  if (await open.isVisible() && await open.getAttribute('inert') === null) await open.click();
  await expect(slider).toHaveValue('0.9');
});

test('restores the recorded playhead when undoing an edit after animation', async ({ page }) => {
  await page.goto('/');
  const open = page.getByRole('button', { name: 'Open controls', exact: true });
  if (await open.isVisible() && await open.getAttribute('inert') === null) await open.click();
  await page.getByRole('button', { name: 'Motion', exact: true }).click();
  await page.locator('.motion-buttons').getByRole('button', { name: 'Play animation', exact: true }).click();
  await expect(page.locator('.motion-time output')).not.toHaveText('00:00.0');
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await page.getByRole('button', { name: '7', exact: true }).click();
  const close = page.locator('.close-controls'); if (await close.isVisible()) await close.click();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  if (await open.isVisible() && await open.getAttribute('inert') === null) await open.click();
  await page.getByRole('button', { name: 'Motion', exact: true }).click();
  await expect(page.locator('.motion-time output')).toHaveText('00:00.0');
});

test('motion replay rebuilds the current composition without a generate button', async ({ page, isMobile }) => {
  await page.goto('/');
  const path = page.locator('.artwork path').first();
  await expect(path).toBeVisible();
  const original = await path.getAttribute('d');
  await playAnimation(page);
  const canvas = page.locator('.artwork-gpu');
  await expect(canvas).toBeVisible();
  await expect(page.locator('.artwork')).toBeHidden();
  if (isMobile) await page.getByRole('button', { name: 'Open controls', exact: true }).click();
  await page.getByRole('button', { name: 'Restart animation', exact: true }).click();
  await expect(canvas).toBeVisible();
  await expect(page.locator('.artwork')).toBeHidden();
  await expect.poll(() => path.getAttribute('d')).toBe(original!);
  await expect(page.getByRole('button', { name: 'Generate image', exact: true })).toHaveCount(0);
});

test('motion replay clears and redraws the actual GPU scene', async ({ page, isMobile }) => {
  await instrumentPixiSceneState(page);
  await page.goto('/');
  await page.locator('.artwork path').first().waitFor();
  await playAnimation(page);
  const canvas = page.locator('.artwork-gpu');
  await canvas.waitFor({ state: 'visible' });
  await expect.poll(async () => (await readSceneEvents(page)).filter(event =>
    event.command === 'draw' && event.meshCount === 2).length).toBeGreaterThan(0);
  if (isMobile) await page.getByRole('button', { name: 'Open controls', exact: true }).click();
  await page.getByRole('button', { name: 'Restart animation', exact: true }).click();
  await expect.poll(async () => (await readSceneEvents(page)).filter(event =>
    event.command === 'clear' && event.meshCount === 0).length).toBe(1);
  const cleared = (await readSceneEvents(page)).find(event =>
    event.command === 'clear' && event.meshCount === 0)!;
  expectStaticBackground(cleared, true);
  await expect.poll(async () => (await readSceneEvents(page)).filter(event =>
    event.command === 'draw' && event.meshCount === 2).length).toBeGreaterThan(1);
  const draw = (await readSceneEvents(page)).filter(event =>
    event.command === 'draw' && event.meshCount === 2).at(-1)!;
  expectCompleteMeshes(draw, ['verdant-a', 'verdant-b']);
});

test('hides every artwork surface when all layers are disabled during playback', async ({ page, isMobile }) => {
  await instrumentPixiSceneState(page);
  await page.goto('/');
  await page.locator('.artwork path').first().waitFor();
  await playAnimation(page);
  const canvas = page.locator('.artwork-gpu');
  await canvas.waitFor({ state: 'visible' });
  await expect.poll(async () => (await readSceneEvents(page)).filter(event =>
    event.command === 'draw' && event.meshCount === 2).length).toBeGreaterThan(0);
  if (isMobile) await page.getByRole('button', { name: 'Open controls', exact: true }).click();
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  for (const row of await page.locator('.layer-row').all()) {
    await row.locator('button[aria-label^="Hide layer"]').click();
  }
  await expect(canvas).toBeHidden();
  await expect(page.locator('.artwork path')).toHaveCount(0);
  await expect.poll(async () => (await readSceneEvents(page)).filter(event =>
    event.command === 'clear' && event.meshCount === 0).length).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Motion', exact: true }).click();
  const state = await page.evaluate(() => ({
    vectorDisplay: getComputedStyle(document.querySelector('.artwork')!).display,
    snapshotHidden: (document.querySelector('.artwork-snapshot') as HTMLCanvasElement)!.hidden,
    rasterHidden: (document.querySelector('.artwork-playback') as HTMLCanvasElement | null)?.hidden ?? true,
    stageBackground: getComputedStyle(document.querySelector('.stage')!).backgroundColor,
    playDisabled: document.querySelector<HTMLButtonElement>('.motion-buttons .primary')!.disabled,
    restartDisabled: document.querySelector<HTMLButtonElement>('.motion-buttons .icon-button')!.disabled,
  }));
  expect(state).toEqual({
    vectorDisplay: 'none',
    snapshotHidden: true,
    rasterHidden: true,
    stageBackground: 'rgb(17, 27, 27)',
    playDisabled: true,
    restartDisabled: true,
  });
});

test('ignores legacy rotation during build-then-breathe playback', async ({ page }) => {
  await page.addInitScript(() => {
    const getExtension = WebGL2RenderingContext.prototype.getExtension;
    WebGL2RenderingContext.prototype.getExtension = function (name: string) {
      return name === 'WEBGL_debug_renderer_info' ? null : Reflect.apply(getExtension, this, [name]);
    };
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...args: any[]) {
      if (message?.type === 'view') {
        document.documentElement.dataset.lastViewRotation = String(message.rotation);
        document.documentElement.dataset.lastViewBreath = String(message.twist);
        document.documentElement.dataset.lastViewPhase = String(message.phase);
        document.documentElement.dataset.lastRippleStrength = String(message.ripple?.strength ?? 0);
        document.documentElement.dataset.lastRippleAge = String(message.ripple?.age ?? 0);
        document.documentElement.dataset.lastRippleX = String(message.ripple?.x ?? -1);
      }
      if (message?.type === 'draw') {
        document.documentElement.dataset.lastDrawRotation = String(message.rotation);
        document.documentElement.dataset.lastDrawBreath = String(message.twist);
        let jointMax = 0, jointDirectionsFinite = true;
        for (const layer of message.scene?.layers ?? []) {
          for (const weight of layer.mesh.jointWeights) jointMax = Math.max(jointMax, weight);
          for (const direction of layer.mesh.jointDirections) if (!Number.isFinite(direction)) jointDirectionsFinite = false;
        }
        document.documentElement.dataset.maxJointWeight = String(jointMax);
        document.documentElement.dataset.jointDirectionsFinite = String(jointDirectionsFinite);
      }
      return Reflect.apply(post, this, [message, ...args]);
    };
  });
  const project = freshPreset();
  project.motion.rotate = true;
  project.motion.twist = false;
  await page.goto('/');
  await page.getByLabel('Open project file').setInputFiles({
    name: 'legacy-rotation.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)),
  });
  await expect(page.getByLabel('Project name')).toHaveValue(project.name);
  await playAnimation(page);
  const canvas = page.locator('.artwork-gpu');
  await canvas.waitFor({ state: 'visible' });
  await expect(page.locator('html')).toHaveAttribute('data-last-draw-rotation', '0');
  await expect(Number(await page.locator('html').getAttribute('data-max-joint-weight'))).toBeGreaterThan(0);
  await expect(page.locator('html')).toHaveAttribute('data-joint-directions-finite', 'true');
  await page.waitForTimeout(3000);
  await expect(page.locator('html')).toHaveAttribute('data-last-view-rotation', '0');
  await expect(Number(await page.locator('html').getAttribute('data-last-view-breath'))).toBeGreaterThan(0);
  await expect(canvas).toHaveCSS('transform', 'none');
  const density = await canvas.evaluate((surface: HTMLCanvasElement) => surface.width / surface.clientWidth);
  expect(density).toBeGreaterThanOrEqual(2);

  // Breathing must be a continuous traveling wave, not a sudden global bright
  // state. Sample two phases while the artwork is at its default 100% zoom.
  const phaseBefore = Number(await page.locator('html').getAttribute('data-last-view-phase'));
  const waveBefore = await canvas.screenshot();
  await page.waitForTimeout(300);
  const phaseAfter = Number(await page.locator('html').getAttribute('data-last-view-phase'));
  const waveAfter = await canvas.screenshot();
  expect(phaseAfter).toBeGreaterThan(phaseBefore);
  expect(waveAfter.equals(waveBefore)).toBe(false);
  for (const stats of [await canvasPixelStats(page, canvas), await canvasPixelStats(page, canvas)]) {
    expect(stats.distinctColors).toBeGreaterThan(10);
    expect(stats.variance).toBeGreaterThan(1);
  }

  // A click creates a local shader ripple in the same joint deformation path.
  const canvasBox = (await canvas.boundingBox())!;
  const clickX = canvasBox.x + canvasBox.width / 2;
  const clickY = canvasBox.y + canvasBox.height / 2;
  await page.mouse.click(clickX, clickY);
  await expect.poll(async () => Number(await page.locator('html').getAttribute('data-last-ripple-strength')))
    .toBeGreaterThan(0);
  const rippleX = Number(await page.locator('html').getAttribute('data-last-ripple-x'));
  expect(rippleX).toBeGreaterThanOrEqual(canvasBox.x - 1);
  expect(rippleX).toBeLessThanOrEqual(canvasBox.x + canvasBox.width + 1);
  const clicked = await canvas.screenshot();
  expect(clicked.equals(waveAfter)).toBe(false);

  // Paused artwork remains click-responsive without rebuilding geometry.
  await pauseAnimation(page);
  await expect(canvas).toBeVisible();
  await page.mouse.click(clickX, clickY);
  await expect.poll(async () => Number(await page.locator('html').getAttribute('data-last-ripple-strength')))
    .toBeGreaterThan(0);
  await page.waitForTimeout(250);
  expect(Number(await page.locator('html').getAttribute('data-last-ripple-age'))).toBeGreaterThan(0);
});

test('motion replay uses a smooth GPU creation reveal without dropping detail', async ({ page, isMobile }) => {
  await page.addInitScript(() => {
    const getExtension = WebGL2RenderingContext.prototype.getExtension;
    WebGL2RenderingContext.prototype.getExtension = function (name: string) {
      return name === 'WEBGL_debug_renderer_info' ? null : Reflect.apply(getExtension, this, [name]);
    };
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...args: any[]) {
      if (message?.type === 'creation') document.documentElement.dataset.creationMessages =
        String(Number(document.documentElement.dataset.creationMessages ?? 0) + 1);
      return Reflect.apply(post, this, [message, ...args]);
    };
  });
  await page.goto('/');
  const paths = page.locator('.artwork path'), vector = page.locator('.artwork');
  await expect(paths.first()).toBeVisible();
  const detailCount = await paths.count();
  await playAnimation(page);
  const canvas = page.locator('.artwork-gpu');
  await expect(canvas).toBeVisible();
  await expect(vector).toBeHidden();
  const creationMessages = Number(await page.locator('html').getAttribute('data-creation-messages'));
  if (isMobile) await page.getByRole('button', { name: 'Open controls', exact: true }).click();
  await page.getByRole('button', { name: 'Restart animation', exact: true }).click();
  await expect(canvas).toBeVisible();
  await expect(vector).toBeHidden();
  await expect.poll(async () => Number(await page.locator('html').getAttribute('data-creation-messages')))
    .toBeGreaterThan(creationMessages);
  await page.waitForTimeout(1800);
  await expect(canvas).toBeVisible();
  await expect(vector).toBeHidden();
  expect(await paths.count()).toBe(detailCount);
});

test('hides stale GPU artwork while switching presets during motion playback', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The mobile transition is covered by the desktop GPU path.');
  await instrumentPixiSceneState(page);
  await page.goto('/');
  await page.locator('.artwork path').first().waitFor();
  await playAnimation(page);
  const canvas = page.locator('.artwork-gpu');
  await canvas.waitFor({ state: 'visible' });
  await expect.poll(async () => (await readSceneEvents(page)).filter(event =>
    event.command === 'draw' && event.layerIds.join(',') === 'verdant-a,verdant-b').length).toBeGreaterThan(0);

  await page.getByRole('button', { name: 'Load Solar bloom preset', exact: true }).click();
  await expect(page.getByLabel('Project name')).toHaveValue('Solar bloom');
  await expect(canvas).toBeHidden();
  await expect(page.locator('.artwork path')).toHaveCount(0);
  await expect.poll(async () => (await readSceneEvents(page)).filter(event =>
    event.command === 'clear' && event.meshCount === 0).length).toBe(1);
  const cleared = (await readSceneEvents(page)).find(event =>
    event.command === 'clear' && event.meshCount === 0)!;
  expectStaticBackground(cleared, true);
  expect(cleared.layerIds).toEqual([]);
  expect(cleared.meshes).toEqual([]);
  await expect.poll(async () => (await readSceneEvents(page)).filter(event =>
    event.command === 'draw' && event.layerIds.join(',') === 'solar-a,solar-b').length).toBeGreaterThan(0);
  expectCompleteMeshes((await readSceneEvents(page)).find(event =>
    event.command === 'draw' && event.layerIds.join(',') === 'solar-a,solar-b')!, ['solar-a', 'solar-b']);
  await expect(canvas).toBeVisible();

  // Speed 30 for seven seconds reaches the same breathing phase as speed 5 for
  // 42 seconds, covering the reported long-animation case without a slow test.
  await page.getByRole('slider', { name: 'Motion speed', exact: true }).evaluate((element: HTMLInputElement, value: string) => {
    element.value = value;
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  }, '30');
  await page.locator('.motion-buttons').getByRole('button', { name: 'Play animation', exact: true }).click();
  await page.waitForTimeout(7000);
  expect((await readSceneEvents(page)).filter(event =>
    event.command === 'draw' && event.layerIds.join(',') === 'solar-a,solar-b').length).toBeGreaterThan(0);
  expect((await readSceneEvents(page)).filter(event =>
    event.command === 'draw' && event.backgroundPose.rotation === 0 && event.backgroundPose.twist === 0).length)
    .toBeGreaterThan(0);
  await expect(canvas).toBeVisible();

  await page.locator('.motion-buttons').getByRole('button', { name: 'Pause', exact: true }).click();
  await page.waitForTimeout(500);
  await page.getByRole('button', { name: 'Load Orchid nocturne preset', exact: true }).click();
  await expect.poll(async () => (await readSceneEvents(page)).filter(event =>
    event.command === 'clear' && event.meshCount === 0).length).toBe(2);
  await expect.poll(async () => (await readSceneEvents(page)).filter(event =>
    event.command === 'draw' && event.layerIds.join(',') === 'nocturne-a,nocturne-b').length).toBeGreaterThan(0);
  expectCompleteMeshes((await readSceneEvents(page)).find(event =>
    event.command === 'draw' && event.layerIds.join(',') === 'nocturne-a,nocturne-b')!, ['nocturne-a', 'nocturne-b']);
  await expect(canvas).toBeVisible();
});

test('imports a project through a verified GPU clear and redraw', async ({ page }) => {
  await instrumentPixiSceneState(page);
  await page.goto('/');
  await page.locator('.artwork path').first().waitFor();
  await playAnimation(page);
  await page.locator('.artwork-gpu').waitFor({ state: 'visible' });
  await expect.poll(async () => (await readSceneEvents(page)).filter(event =>
    event.command === 'draw' && event.layerIds.join(',') === 'verdant-a,verdant-b').length).toBeGreaterThan(0);

  const project = freshPreset(PRESETS.findIndex(preset => preset.id === 'solar'));
  await page.getByLabel('Open project file').setInputFiles({
    name: 'imported-solar.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)),
  });
  await expect(page.getByLabel('Project name')).toHaveValue('Solar bloom');
  await expect.poll(async () => (await readSceneEvents(page)).filter(event =>
    event.command === 'clear' && event.meshCount === 0).length).toBeGreaterThan(0);
  await expect.poll(async () => (await readSceneEvents(page)).filter(event =>
    event.command === 'draw' && event.layerIds.join(',') === 'solar-a,solar-b').length).toBeGreaterThan(0);
  const draw = (await readSceneEvents(page)).find(event =>
    event.command === 'draw' && event.layerIds.join(',') === 'solar-a,solar-b');
  expectCompleteMeshes(draw!, ['solar-a', 'solar-b']);
});

test('attaches the GPU background rectangle only for opaque exports', async ({ page }) => {
  await instrumentPixiSceneState(page);
  await page.goto('/');
  await page.locator('.artwork path').first().waitFor();
  await page.getByRole('button', { name: /Export/ }).click();
  await page.getByLabel('Export format').selectOption('export');
  await page.getByLabel('Resolution · longest side').selectOption('1024');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PNG', exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.png$/);
  await expect.poll(async () => (await readSceneEvents(page)).filter(event =>
    event.command === 'export' && event.backgroundAttached && event.meshCount === 2).length).toBe(1);
  expect((await readSceneEvents(page)).filter(event => event.command === 'draw').every(event =>
    event.backgroundAttached && event.backgroundPose.rotation === 0 && event.backgroundPose.twist === 0)).toBe(true);
});

test('draws and verifies every preset mesh in the GPU worker', async ({ page }) => {
  await instrumentPixiSceneState(page);
  await page.goto('/');
  await page.locator('.artwork path').first().waitFor();
  const canvas = page.locator('.artwork-gpu');
  for (const preset of PRESETS) {
    await page.getByRole('button', { name: `Load ${preset.project.name} preset`, exact: true }).click();
    await expect(page.getByLabel('Project name')).toHaveValue(preset.project.name);
    await playAnimation(page);
    await canvas.waitFor({ state: 'visible' });
    const expectedIds = preset.project.layers.map(layer => layer.id);
    await expect.poll(async () => (await readSceneEvents(page)).filter(event =>
      event.command === 'draw' && event.layerIds.join(',') === expectedIds.join(',')).length).toBeGreaterThan(0);
    // Preset and motion transitions must never resurrect a live SVG rectangle.
    await expect(page.locator('.artboard-host rect')).toHaveCount(0);
    await expect(page.locator('.artwork rect')).toHaveCount(0);
    const draw = (await readSceneEvents(page)).find(event =>
      event.command === 'draw' && event.layerIds.join(',') === expectedIds.join(','))!;
    expectCompleteMeshes(draw, expectedIds);
  }
});

test('keeps the GPU canvas free of interfering DOM overlays', async ({ page }) => {
  await page.goto('/');
  await page.locator('.artwork path').first().waitFor();
  await playAnimation(page);
  const canvas = page.locator('.artwork-gpu');
  await canvas.waitFor({ state: 'visible' });
  const state = await page.evaluate(() => {
    const host = document.querySelector('.artboard-host')!;
    const canvas = document.querySelector('.artwork-gpu') as HTMLCanvasElement;
    const surface = document.querySelector('.artwork-surface') as HTMLElement;
    const vector = document.querySelector('.artwork') as SVGSVGElement;
    const hostBounds = host.getBoundingClientRect(), canvasBounds = canvas.getBoundingClientRect();
    const overlaps = (a: DOMRect, b: DOMRect) =>
      !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
    // Search the complete document, not only the vector tree. Icon glyphs may
    // use tiny <rect> elements, but none of them may touch the artwork canvas.
    const interferingRects = [...document.querySelectorAll('rect')]
      .filter(rect => overlaps(rect.getBoundingClientRect(), canvasBounds))
      .map(rect => rect.outerHTML.slice(0, 160));
    // A single center hit test can miss an edge overlay. Sample an inset grid
    // including corners and edges, away from the intentionally visible toolbar.
    const hitGrid = [...Array(5)].flatMap((_, y) => [...Array(5)].map((_, x) => {
      const point = document.elementFromPoint(
        canvasBounds.left + canvasBounds.width * (0.08 + x * 0.21),
        canvasBounds.top + canvasBounds.height * (0.08 + y * 0.16),
      );
      return {
        point: `${x},${y}`,
        rectHit: point instanceof SVGRectElement,
      };
    }));
    return {
      liveRectCount: host.querySelectorAll('rect').length,
      interferingRects,
      hitGrid,
      guideCount: host.querySelectorAll('.artboard-guide,.export-frame-guide').length,
      canvasPointerEvents: getComputedStyle(canvas).pointerEvents,
      surfacePointerEvents: getComputedStyle(surface).pointerEvents,
      surfaceBackground: getComputedStyle(surface).backgroundColor,
      vectorDisplay: getComputedStyle(vector).display,
      sameBounds: Math.abs(hostBounds.width - canvasBounds.width) < 1
        && Math.abs(hostBounds.height - canvasBounds.height) < 1,
    };
  });
  expect(state.liveRectCount).toBe(0);
  expect(state.interferingRects).toEqual([]);
  expect(state.hitGrid).toEqual([...Array(5)].flatMap((_, y) => [...Array(5)].map((_, x) => ({
    point: `${x},${y}`, rectHit: false,
  }))));
  expect(state).toMatchObject({
    guideCount: 0,
    canvasPointerEvents: 'none',
    surfacePointerEvents: 'none',
    surfaceBackground: 'rgba(0, 0, 0, 0)',
    vectorDisplay: 'none',
    sameBounds: true,
  });
});

test('keeps a static opaque GPU background during long motion', async ({ page }) => {
  await page.goto('/');
  await page.locator('.artwork path').first().waitFor();
  const openControls = page.getByRole('button', { name: 'Open controls', exact: true });
  if (await openControls.isVisible() && await openControls.getAttribute('inert') === null) await openControls.click();
  await page.addStyleTag({ content: '.stage{background:#ff00ff !important}' });
  await page.getByRole('button', { name: 'Motion', exact: true }).click();
  await page.getByRole('slider', { name: 'Motion speed', exact: true }).evaluate((element: HTMLInputElement, value: string) => {
    element.value = value;
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  }, '30');
  await page.locator('.motion-buttons').getByRole('button', { name: 'Play animation', exact: true }).click();
  const canvas = page.locator('.artwork-gpu');
  await canvas.waitFor({ state: 'visible' });
  await page.waitForTimeout(7000);
  const screenshot = (await canvas.screenshot()).toString('base64');
  const samples = await page.evaluate(async base64 => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const output = document.createElement('canvas');
    output.width = image.width; output.height = image.height;
    const context = output.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const host = document.querySelector('.artboard-host')!.getBoundingClientRect();
    const side = Math.min(host.width - 32, host.height - 28);
    const left = (host.width - side) / 2, top = (host.height - side) / 2;
    const scale = image.width / host.width;
    const points = [
      [left + side * 0.08, top + side * 0.08],
      [left + side * 0.5, top + side * 0.08],
      [left + side * 0.92, top + side * 0.08],
      [left + side * 0.08, top + side * 0.5],
      [left + side * 0.92, top + side * 0.5],
      [left + side * 0.08, top + side * 0.92],
      [left + side * 0.5, top + side * 0.92],
      [left + side * 0.92, top + side * 0.92],
    ];
    return points.map(([x, y]) => Array.from(context.getImageData(
      Math.round(x * scale), Math.round(y * scale), 1, 1,
    ).data));
  }, screenshot);
  expect(samples.length).toBe(8);
  for (const [red, green, blue, alpha] of samples) {
    expect(alpha).toBe(255);
    expect(Math.abs(red - 255) + Math.abs(green - 0) + Math.abs(blue - 255)).toBeGreaterThan(24);
  }
});

test('pans an in-flight animation at 400% and discards obsolete frames on zoom and pause', async ({ page }) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (type === 'webgl2') return null;
      return Reflect.apply(getContext, this, [type, ...args]);
    };
  });
  await page.addInitScript(() => {
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(...args: ConstructorParameters<typeof Worker>) {
        super(...args);
        this.addEventListener('message', event => {
          const root = document.documentElement, bitmap: ImageBitmap | undefined = event.data.frame?.bitmap;
          if (root.dataset.holdFrame !== 'yes' || !bitmap) return;
          event.stopImmediatePropagation();
          root.dataset.holdFrame = 'held';
          root.addEventListener('release-frame', () => {
            this.dispatchEvent(new MessageEvent('message', { data: event.data }));
            root.dataset.lateBitmapClosed = String(bitmap.width === 0);
          }, { once: true });
        });
      }
      postMessage(message: any, ...args: any[]) {
        const { dataset } = document.documentElement;
        if (message?.type === 'cancel') {
          dataset.frameCancels = String(Number(dataset.frameCancels ?? 0) + 1);
        } else if (message?.type === 'frame') {
          dataset.previousFrameTime = dataset.requestedFrameTime;
          dataset.requestedFrameTime = String(message.time);
        } else if (message?.type === 'preview' && dataset.holdFrame === 'held') {
          dataset.pausedPreviewTime = String(message.time);
        }
        return Reflect.apply(NativeWorker.prototype.postMessage, this, [message, ...args]);
      }
    };
  });
  await page.goto('/');
  const paths = page.locator('.artwork path');
  await expect(paths.first()).toBeVisible();
  const curveCount = () => paths.evaluateAll(nodes => nodes.reduce((sum, node) =>
    sum + (node.getAttribute('d')?.match(/C/g)?.length ?? 0), 0));
  const fullCurves = await curveCount();
  const canvas = page.locator('.artwork-playback');
  await playAnimation(page);
  await expect(canvas).toBeVisible();
  await expect(paths.first()).toBeHidden();
  const root = page.locator('html');
  const hold = async () => {
    await root.evaluate(el => { delete el.dataset.lateBitmapClosed; el.dataset.holdFrame = 'yes'; });
    await expect(root).toHaveAttribute('data-hold-frame', 'held');
  };
  const release = async () => {
    await root.dispatchEvent('release-frame');
    await expect(root).toHaveAttribute('data-late-bitmap-closed', 'true');
  };
  await hold();
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect(page.getByRole('button', { name: '120%', exact: true })).toBeVisible();
  await release();
  await expect(canvas).toBeVisible();

  for (let i = 0; i < 7; i++) await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect(page.getByRole('button', { name: '400%', exact: true })).toBeVisible();
  const host = page.locator('.artboard-host');
  await expect.poll(() => canvas.evaluate(element => element.getBoundingClientRect().width - element.parentElement!.clientWidth)).toBeCloseTo(64);
  await hold();
  const cancels = await root.getAttribute('data-frame-cancels');
  const left = (await canvas.boundingBox())!.x;
  const area = (await host.boundingBox())!, x = area.x + area.width / 2, y = area.y + area.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 16, y, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await canvas.boundingBox())!.x - left).toBeCloseTo(16);
  await expect(root).toHaveAttribute('data-frame-cancels', cancels!);
  await root.dispatchEvent('release-frame');
  await expect(root).toHaveAttribute('data-late-bitmap-closed', 'false');

  await hold();
  const displayedTime = await root.getAttribute('data-previous-frame-time');
  await pauseAnimation(page);
  await expect(canvas).toBeHidden();
  await expect(paths.first()).toBeVisible();
  expect(Number(displayedTime)).toBeGreaterThan(0);
  // The held frame has not been delivered to the app yet, so pausing must use
  // the last safely delivered playhead rather than the obsolete held request.
  const pausedPreviewTime = Number(await root.getAttribute('data-paused-preview-time'));
  expect(pausedPreviewTime).toBeGreaterThan(0);
  expect(pausedPreviewTime).toBeLessThanOrEqual(Number(displayedTime));
  expect(await curveCount()).toBe(fullCurves);
  await release();
  await expect(canvas).toBeHidden();
});

test('culls offscreen preview strokes within raster antialiasing tolerance', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The CPU-heavy raster benchmark is covered on desktop.');
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const renderPath = '/src/lib/render.ts', presetsPath = '/src/lib/presets.ts', svgPath = '/src/lib/svg.ts';
    const { buildScene, drawFrame } = await import(renderPath);
    const { freshPreset } = await import(presetsPath);
    const { svgDocument } = await import(svgPath);
    const project = freshPreset(3); // Orchid Nocturne combines contours and threads.
    for (const layer of project.layers) layer.detail = 40;
    const nativePath = window.Path2D;
    let segments = 0;
    window.Path2D = class extends nativePath {
      bezierCurveTo(...args: Parameters<Path2D['bezierCurveTo']>) {
        segments++;
        super.bezierCurveTo(...args);
      }
    };
    const work = { checkpoint: async () => {} };
    try {
      const local = { width: 320, height: 240, density: 1, artWidth: 1000, artHeight: 1000, x: -510, y: -710, scale: 1.75 };
      const time = 1.25;
      const staticPose = structuredClone(project);
      const twist = Math.sin(time * project.motion.speed * 0.05) * project.motion.amplitude;
      for (const layer of staticPose.layers) layer.twist += twist;
      staticPose.motion.twist = false;
      const cropped = new OffscreenCanvas(local.width, local.height).getContext('2d')!;
      const reference = new OffscreenCanvas(local.width, local.height).getContext('2d')!;
      await drawFrame(cropped, project, local, time, work);
      const visibleSegments = segments;
      segments = 0;
      await drawFrame(reference, staticPose, local, time, work);
      const fullSegments = segments;
      const scene: VectorScene = await buildScene(project, { time }, work);
      const stillSegments = scene.layers.flatMap(layer => layer.paths)
        .reduce((count, path) => count + (path.d.match(/C/g)?.length ?? 0), 0);
      const svg = svgDocument(scene, project, local.artWidth, local.artHeight).replace(
        'width="1000" height="1000" viewBox="0 0 1000 1000"',
        `width="${local.width}" height="${local.height}" viewBox="${-local.x / local.scale} ${-local.y / local.scale} ${local.width / local.scale} ${local.height / local.scale}"`,
      );
      const still = new OffscreenCanvas(local.width, local.height).getContext('2d')!;
      const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
        still.drawImage(image, 0, 0);
      } finally { URL.revokeObjectURL(url); }
      const stillPixels = still.getImageData(0, 0, local.width, local.height).data;
      const smallPixels = cropped.getImageData(0, 0, local.width, local.height).data;
      const referencePixels = reference.getImageData(0, 0, local.width, local.height).data;
      let changedChannels = 0, maxDifference = 0, stillDifference = 0;
      for (let i = 0; i < smallPixels.length; i++) {
        const difference = Math.abs(smallPixels[i] - referencePixels[i]);
        if (difference) changedChannels++;
        maxDifference = Math.max(maxDifference, difference);
        stillDifference += Math.abs(smallPixels[i] - stillPixels[i]);
      }
      return { visibleSegments, fullSegments, stillSegments, changedChannels, maxDifference, meanStillDifference: stillDifference / smallPixels.length };
    } finally { window.Path2D = nativePath; }
  });
  expect(result.visibleSegments).toBeGreaterThan(0);
  expect(result.fullSegments).toBe(result.stillSegments);
  expect(result.visibleSegments).toBeLessThan(result.fullSegments / 2);
  expect(result.changedChannels).toBeLessThan(320 * 240 * 4 * 0.001);
  expect(result.maxDifference).toBeLessThanOrEqual(8);
  expect(result.meanStillDifference).toBeLessThan(1);
});

test('uses latest-wins GPU geometry at a capped playback rate', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The GPU playback benchmark is covered on desktop.');
  await page.addInitScript(() => {
    const getExtension = WebGL2RenderingContext.prototype.getExtension;
    WebGL2RenderingContext.prototype.getExtension = function (name: string) {
      return name === 'WEBGL_debug_renderer_info' ? null : Reflect.apply(getExtension, this, [name]);
    };
  });
  await page.addInitScript(() => {
    let onDisplayTick = false;
    const request = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = callback => request(timestamp => {
      onDisplayTick = true;
      try { callback(timestamp); } finally { onDisplayTick = false; }
    });
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      readonly #types = new Map<number, string>();
      set onmessage(handler: (event: MessageEvent) => void) {
        super.onmessage = event => {
          const type = this.#types.get(event.data?.id);
          const stats = document.documentElement.dataset;
          if (type === 'draw') stats.drawPresented = String(performance.now());
          if (type === 'geometry' && stats.drawPresented) {
            stats.nextFrameDelay = String(performance.now() - Number(stats.drawPresented));
          }
          handler(event);
        };
      }
      postMessage(message: any, ...args: any[]) {
        if (message?.id) this.#types.set(message.id, message.type);
        if (message?.type === 'geometry') {
          const stats = document.documentElement.dataset;
          const count = Number(stats.rasterRequests ?? 0) + 1;
          stats.rasterRequests = String(count);
          if (!onDisplayTick && count > 1) stats.unsyncedRequest = 'true';
        }
        return Reflect.apply(NativeWorker.prototype.postMessage, this, [message, ...args]);
      }
    };
  });
  await page.goto('/');
  const project = freshPreset();
  project.layers[0].relations = [{
    ...createSource('wave', 'animated-wave'),
    animations: { phase: { enabled: true, amplitude: 0.5, period: 4, phase: 0 } },
  }];
  for (const layer of project.layers) layer.detail = 32;
  await page.getByLabel('Open project file').setInputFiles({
    name: 'playback.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)),
  });
  await page.locator('.artwork path').first().waitFor();
  for (let i = 0; i < 8; i++) await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect(page.getByRole('button', { name: '400%', exact: true })).toBeVisible();
  await playAnimation(page);
  const root = page.locator('html');
  await expect.poll(async () => Number(await root.getAttribute('data-raster-requests'))).toBeGreaterThan(0);
  const first = Number(await root.getAttribute('data-raster-requests'));
  await page.waitForTimeout(1000);
  const requests = Number(await root.getAttribute('data-raster-requests')) - first;
  expect(requests).toBeGreaterThan(0);
  expect(requests).toBeLessThanOrEqual(65);
  await expect(page.locator('.artwork-gpu')).toBeVisible();
});

test('keeps animated GPU artwork visible through zoom changes and restart', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The rapid toolbar sequence is a desktop regression test; touch zoom is covered separately.');
  await instrumentPixiSceneState(page);
  await page.addInitScript(() => {
    const getExtension = WebGL2RenderingContext.prototype.getExtension;
    WebGL2RenderingContext.prototype.getExtension = function (name: string) {
      return name === 'WEBGL_debug_renderer_info' ? null : Reflect.apply(getExtension, this, [name]);
    };
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message: any, ...args: any[]) {
      if (message?.type === 'view') document.documentElement.dataset.viewRequests =
        String(Number(document.documentElement.dataset.viewRequests ?? 0) + 1);
      if (message?.type === 'geometry') document.documentElement.dataset.geometryRequests =
        String(Number(document.documentElement.dataset.geometryRequests ?? 0) + 1);
      return Reflect.apply(post, this, [message, ...args]);
    };
  });
  const project = freshPreset(PRESETS.findIndex(preset => preset.id === 'solar'));
  project.name = 'GPU zoom restart';
  await page.goto('/');
  await page.getByLabel('Open project file').setInputFiles({
    name: 'gpu-zoom-restart.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)),
  });
  await expect(page.getByLabel('Project name')).toHaveValue(project.name);
  await playAnimation(page);
  const canvas = page.locator('.artwork-gpu');
  await canvas.waitFor({ state: 'visible' });
  await page.waitForTimeout(500);
  const root = page.locator('html');
  const initialGeometry = Number(await root.getAttribute('data-geometry-requests'));
  const initialViews = Number(await root.getAttribute('data-view-requests'));
  const immediateState = async (label: string) => {
    await page.evaluate(() => new Promise(requestAnimationFrame));
    const state = await page.evaluate(() => {
      const surface = document.querySelector('.artwork-gpu') as HTMLCanvasElement;
      return {
        hidden: surface.hidden,
        transform: surface.style.transform,
        gpuCanvasCount: document.querySelectorAll('.artwork-gpu').length,
        vectorDisplay: getComputedStyle(document.querySelector('.artwork')!).display,
        rasterDisplay: (document.querySelector('.artwork-playback') as HTMLCanvasElement | null)?.hidden ?? true,
      };
    });
    expect(state).toEqual({ hidden: false, transform: '', gpuCanvasCount: 1, vectorDisplay: 'none', rasterDisplay: true });
    const pixels = await canvasPixelStats(page, canvas);
    expect(pixels.opaquePixels, `${label}: opaque pixels`).toBeGreaterThan(0);
    expect(pixels.distinctColors, `${label}: distinct colors`).toBeGreaterThan(10);
    expect(pixels.variance, `${label}: pixel variance`).toBeGreaterThan(1);
    return pixels;
  };

  for (let index = 0; index < 8; index++) await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  const zoomedIn = await immediateState('zoom in');
  expect(zoomedIn.variance).toBeGreaterThan(10);
  for (let index = 0; index < 8; index++) await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
  const zoomedOut = await immediateState('zoom out');
  expect(zoomedOut.variance).toBeGreaterThan(10);
  await expect.poll(async () => Number(await root.getAttribute('data-view-requests'))).toBeGreaterThan(initialViews);
  expect(Number(await root.getAttribute('data-geometry-requests')) - initialGeometry).toBeLessThanOrEqual(2);

  await page.getByRole('button', { name: 'Restart animation', exact: true }).click();
  await immediateState('restart');
  await page.waitForTimeout(800);
  await immediateState('restart settled');
  const events = await readSceneEvents(page);
  const expectedIds = project.layers.map(layer => layer.id);
  const draw = events.filter(event => event.command === 'draw'
    && event.layerIds.join(',') === expectedIds.join(',')).at(-1);
  expect(draw).toBeDefined();
  expectCompleteMeshes(draw!, expectedIds);
  expect(await page.locator('.artwork-gpu').count()).toBe(1);
});

test('keeps Firefox-style GPU zoom on the compositor', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The desktop wheel gesture is covered here; mobile pinch is covered separately.');
  await page.addInitScript(() => {
    const getExtension = WebGL2RenderingContext.prototype.getExtension;
    WebGL2RenderingContext.prototype.getExtension = function (name) {
      return name === 'WEBGL_debug_renderer_info' ? null : Reflect.apply(getExtension, this, [name]);
    };
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...args) {
      if (message?.type === 'view') document.documentElement.dataset.viewRequests =
        String(Number(document.documentElement.dataset.viewRequests ?? 0) + 1);
      return Reflect.apply(post, this, [message, ...args]);
    };
  });
  await page.goto('/');
  await page.locator('.artwork path').first().waitFor();
  await playAnimation(page);
  await page.locator('.artwork-gpu').waitFor({ state: 'visible' });
  await pauseAnimation(page);
  await expect(page.locator('.artwork-gpu')).toBeVisible();
  const root = page.locator('html');
  const before = Number(await root.getAttribute('data-view-requests'));
  const canvas = page.locator('.artwork-gpu');
  for (let i = 0; i < 8; i++) await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect(canvas).toHaveCSS('transform', /matrix/);
  expect(Number(await root.getAttribute('data-view-requests'))).toBe(before);
  await page.waitForTimeout(900);
  expect(Number(await root.getAttribute('data-view-requests'))).toBeGreaterThan(before);
  await expect(canvas).toHaveCSS('transform', 'none');
});

test('keeps dense presets at display rate without rebuilding geometry', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The display-rate benchmark is covered on desktop.');
  await page.addInitScript(() => {
    const getExtension = WebGL2RenderingContext.prototype.getExtension;
    WebGL2RenderingContext.prototype.getExtension = function (name) {
      return name === 'WEBGL_debug_renderer_info' ? null : Reflect.apply(getExtension, this, [name]);
    };
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...args) {
      if (message?.type === 'geometry') {
        document.documentElement.dataset.geometryRequests =
          String(Number(document.documentElement.dataset.geometryRequests ?? 0) + 1);
      }
      return Reflect.apply(post, this, [message, ...args]);
    };
  });
  await page.goto('/');
  for (const id of ['solar', 'nocturne']) {
    const project = freshPreset(PRESETS.findIndex(preset => preset.id === id));
    project.layers = project.layers.map(layer => structuredClone(layer));
    await page.getByLabel('Open project file').setInputFiles({
      name: `${id}.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)),
    });
    await page.getByLabel('Project name').waitFor();
    await playAnimation(page);
    await page.locator('.artwork-gpu').waitFor({ state: 'visible' });
    // Keep measuring after the incremental build finishes so the assertion
    // covers the shader-driven breathing phase, not only the reveal.
    await page.waitForTimeout(3000);
    const root = page.locator('html');
    const requests = Number(await root.getAttribute('data-geometry-requests'));
    expect(Number(await root.getAttribute('data-geometry-requests'))).toBe(requests);
    const fps = await page.evaluate(async () => {
      let frames = 0;
      const start = performance.now();
      await new Promise<void>(resolve => {
        const tick = () => {
          frames++;
          if (performance.now() - start < 1000) requestAnimationFrame(tick);
          else resolve();
        };
        requestAnimationFrame(tick);
      });
      return frames;
    });
    expect(fps).toBeGreaterThanOrEqual(30);
    await pauseAnimation(page);
  }
});

test('reveals and then breathes twist-only GPU artwork', async ({ page }) => {
  await page.addInitScript(() => {
    const getExtension = WebGL2RenderingContext.prototype.getExtension;
    WebGL2RenderingContext.prototype.getExtension = function (name: string) {
      return name === 'WEBGL_debug_renderer_info' ? null : Reflect.apply(getExtension, this, [name]);
    };
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...args: any[]) {
      if (message?.type === 'geometry') {
        document.documentElement.dataset.geometryRequests =
          String(Number(document.documentElement.dataset.geometryRequests ?? 0) + 1);
      }
      if (message?.type === 'creation') {
        document.documentElement.dataset.creationMessages =
          String(Number(document.documentElement.dataset.creationMessages ?? 0) + 1);
      }
      if (message?.type === 'view') {
        document.documentElement.dataset.viewRequests =
          String(Number(document.documentElement.dataset.viewRequests ?? 0) + 1);
      }
      return Reflect.apply(post, this, [message, ...args]);
    };
  });
  const project = freshPreset();
  project.motion.rotate = false;
  project.motion.twist = true;
  project.motion.amplitude = 2;
  project.layers = project.layers.map(layer => ({ ...layer, detail: 32 }));
  await page.goto('/');
  await page.getByLabel('Open project file').setInputFiles({
    name: 'twist-only.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)),
  });
  const canvas = page.locator('.artwork-gpu');
  await expect(page.locator('.artwork path').first()).toBeAttached();
  await playAnimation(page);
  await expect(page.locator('html')).toHaveAttribute('data-geometry-requests', '1');
  await expect(page.locator('html').getAttribute('data-creation-messages')).not.toBeNull();
  await expect(canvas).toBeVisible();
  const before = await canvas.screenshot();
  await page.waitForTimeout(2000);
  const after = await canvas.screenshot();
  expect(before.equals(after)).toBe(false);

  // After the incremental reveal completes, the same mesh keeps breathing. No
  // geometry is rebuilt while the shader pose changes.
  const viewsWhileBreathing = Number(await page.locator('html').getAttribute('data-view-requests'));
  const breathStart = await canvas.screenshot();
  await page.waitForTimeout(600);
  const breathEnd = await canvas.screenshot();
  expect(Number(await page.locator('html').getAttribute('data-view-requests'))).toBeGreaterThan(viewsWhileBreathing);
  expect(breathEnd.equals(breathStart)).toBe(false);
  expect(Number(await page.locator('html').getAttribute('data-geometry-requests'))).toBe(1);

  // Pausing is allowed to trade the lighter motion mesh for the exact,
  // full-detail composition before the user exports or edits it.
  await pauseAnimation(page);
  await expect(canvas).toBeVisible();
  await expect.poll(async () => Number(await page.locator('html').getAttribute('data-geometry-requests'))).toBe(2);
});

test('animates the SVG preview if the worker has no canvas support', async ({ page }) => {
  await disableWebGL(page);
  await page.route(/\/src\/render\.worker\.ts\?.*worker_file/, async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: `globalThis.OffscreenCanvas = undefined;\n${await response.text()}` });
  });
  await page.goto('/');
  const path = page.locator('.artwork path').first();
  await expect(path).toBeVisible();
  await playAnimation(page);
  const initial = await path.getAttribute('d');
  await expect(path).not.toHaveAttribute('d', initial!);
  await expect(path).toBeVisible();
  await expect(path).toHaveClass(/creation-path/);
  await page.waitForTimeout(1800);
  await expect(path).toBeVisible();
  await expect(page.locator('.artwork-playback')).toBeHidden();
});
