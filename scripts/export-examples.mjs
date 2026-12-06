import { chromium } from '@playwright/test';
import { createServer } from 'vite';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// Use the actual browser renderer, not a second approximation of the artwork.
const root = fileURLToPath(new URL('..', import.meta.url));
const server = await createServer({ root, server: { host: '127.0.0.1', port: 5189, strictPort: true } });
let browser;
try {
  await server.listen();
  browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:5189');
  await mkdir(new URL('../examples/', import.meta.url), { recursive: true });
  const count = await page.evaluate(async () => (await import('/src/lib/presets.ts')).PRESETS.length);
  for (let index = 0; index < count; index++) {
    const output = await page.evaluate(async index => {
      const { PRESETS } = await import('/src/lib/presets.ts');
      const { buildScene } = await import('/src/lib/render.ts');
      const preset = PRESETS[index];
      const { svgDocument, rasterizeSVG } = await import('/src/lib/svg.ts');
      const svg = svgDocument(await buildScene(preset.project), preset.project, 2048, 2048);
      const pngBlob = await rasterizeSVG(new Blob([svg], { type: 'image/svg+xml' }), 2048, 2048);
      const png = await new Promise(resolve => { const reader = new FileReader(); reader.onload = () => resolve(reader.result.split(',')[1]); reader.readAsDataURL(pngBlob); });
      return { svg, id: preset.id, name: preset.project.name, project: preset.project, png };
    }, index);
    await writeFile(new URL(`../examples/${output.id}.svg`, import.meta.url), output.svg);
    await writeFile(new URL(`../examples/${output.id}.png`, import.meta.url), Buffer.from(output.png, 'base64'));
    await writeFile(new URL(`../examples/${output.id}.weave.json`, import.meta.url), JSON.stringify(output.project, null, 2) + '\n');
    console.log(`Exported ${output.name}: 2048 × 2048 PNG + SVG + project`);
  }
} finally { await browser?.close(); await server.close(); }
