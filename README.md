# Arithmetic Weave 2

Arithmetic Weave is a browser studio for building generative art from number patterns. A project is a layered recipe of mathematical sources and transforms; the renderer turns that recipe into vector paths, an indexed GPU mesh, or a high-resolution export.

[Open the live studio](https://chubbybunnydreamer.github.io/arithmetic-weave/)

## Contents

- [Highlights](#highlights)
- [Browser support](#browser-support)
- [Build and run](#build-and-run)
- [Project map](#project-map)
- [Source guide](#source-guide)
- [Rendering pipeline](#rendering-pipeline)
- [Interactive mesh](#interactive-mesh)
- [Guided tutorial](#guided-tutorial)
- [Testing](#testing)
- [Further reading](#further-reading)

## Highlights

- Layered, editable mathematical recipes
- Prime fields, waves, noise, automata, and reusable transforms
- Full-resolution SVG vector rendering
- Indexed WebGL/WebGPU-style mesh rendering through PixiJS
- Invisible, drag-to-shape mesh interaction
- Guided spotlight tutorial
- Static Docker image for local hosting
- SVG and PNG export
- Local project and preset storage
- Unit, integration, browser, production, Firefox, and Safari tests

## Browser support

The studio targets current Chromium, Firefox, and Safari. Chromium and Firefox
use a dedicated GPU Worker with an `OffscreenCanvas`; Safari is feature-probed
and uses the same PixiJS renderer on a normal main-thread canvas when Worker
GPU contexts are unavailable. Every engine uses WebGPU when available, WebGL 2
when it is not, and the full-detail vector SVG renderer as the final fallback.

See [Browser support](docs/browser-support.md) for the complete compatibility
and fallback matrix.

## Build and run

### Run in Docker

The repository includes a self-contained production container. Docker is the
only requirement for this path:

```sh
docker compose up --build
```

Open:

```text
http://localhost:8080/
```

The container builds the site with Node, serves the resulting `dist/` directory
with Nginx, and needs no browser plugins or host-side Node installation. Stop it
with `Ctrl+C` when running in the foreground, or `docker compose down` when
running detached. To run without Compose:

```sh
docker build -t arithmetic-weave .
docker run --rm -p 8080:80 arithmetic-weave
```

### Requirements for local development

- Docker 24 or newer, **or**
- Node.js 22.12 or newer
- npm 10.9 or newer
- Chromium, Firefox, and WebKit for the full browser test suite

### Install dependencies

Run this once from the repository root:

```sh
npm ci
```

`npm ci` installs the exact dependency versions recorded in `package-lock.json`.

### Start development

```sh
npm run dev -- --host 127.0.0.1
```

Open the local URL Vite prints, normally:

```text
http://127.0.0.1:5173/
```

The development server rebuilds automatically while source files change.

### Build for production

```sh
npm run build
```

The build:

1. runs the TypeScript compiler,
2. bundles the application with Vite,
3. writes the deployable site to `dist/`.

### Preview the production build

```sh
npm run preview -- --host 127.0.0.1
```

Open the URL printed by the preview command. This serves `dist/`, so it checks the same files that GitHub Pages deploys.

### Run the test suites

Unit and integration tests:

```sh
npm test
```

Browser end-to-end tests:

```sh
npx playwright install --with-deps chromium firefox webkit
npm run test:e2e
```

Production checks after a build:

```sh
npm run test:production
```

## Project map

```text
arithmetic-weave/
├── index.html                 Vite HTML entry point
├── package.json                npm scripts and dependencies
├── playwright.config.ts        Chromium, Firefox, and Safari browser-test projects
├── vite.config.ts              Build, path aliases, and worker bundling
├── Dockerfile                   Multi-stage Node build and Nginx runtime
├── docker-compose.yml          One-command local production container
├── nginx.conf                  Static-file, cache, and SPA routing policy
├── .dockerignore               Files excluded from the Docker build context
├── src/                        Application source
├── tests/                      Unit, integration, and E2E tests
├── scripts/                    Build, packaging, and production checks
├── docs/                       User and mathematical documentation
├── examples/                   Example SVG, PNG, and recipe files
└── .github/workflows/          CI and GitHub Pages deployment
```

## Source guide

### Application entry and shell

| Path | What it contains |
| --- | --- |
| `src/main.tsx` | React entry point. Mounts `App`, loads fonts, and imports global styles. |
| `src/App.tsx` | Top-level studio shell. Owns the selected layer, tabs, modals, local project actions, guided-tutorial content, mesh-interaction settings, and preset/project workflows. |
| `src/styles.css` | Complete application stylesheet, including layout, controls, dialogs, canvas tools, and guided-tutorial overlay. |

### Main components

| Path | What it contains |
| --- | --- |
| `src/components/Artboard.tsx` | The rendering and interaction surface. Chooses between vector, Canvas 2D, and GPU presentation; manages zoom and pan; converts pointers to artwork coordinates; selects the nearest hidden mesh node; and coordinates the render worker and PixiJS worker. |
| `src/components/GuidedTutorial.tsx` | Spotlight walkthrough. Measures the highlighted control, builds the dark mask, positions the instruction card, handles real clicks, skip behavior, keyboard dismissal, and mobile-specific steps. |
| `src/components/RelationEditor.tsx` | Relation list and relation picker. Edits sources, transforms, parameters, and relation order. |
| `src/components/VectorArtwork.tsx` | Renders a built vector scene as SVG path elements. |
| `src/components/PresetLibrary.tsx` | Preset gallery, local preset storage, blank-recipe creation, renaming, duplication, update, deletion, and download actions. |
| `src/components/PresetThumbnail.tsx` | Small vector previews for preset cards and dialogs. |
| `src/components/PrimePicker.tsx` | Prime selection grid and exact prime input. |
| `src/components/Controls.tsx` | Reusable buttons, sliders, toggles, selects, sections, draft inputs, and modal shell. |

### Data model and project state

| Path | What it contains |
| --- | --- |
| `src/lib/model.ts` | Core `Project`, `Layer`, relation types, default layers, validation, serialization, and supported aspect ratios. |
| `src/lib/presets.ts` | Built-in presets and controlled project variation. |
| `src/hooks/useProject.ts` | React project state, undo/redo, local persistence, save scheduling, and import/load lifecycle. |
| `src/lib/storage.ts` | IndexedDB records for saved local presets. |
| `src/lib/history.ts` | Undo/redo stack implementation. |
| `src/lib/svg.ts` | Project/SVG import and export helpers, including embedded editable recipe data. |

### Mathematical recipe

| Path | What it contains |
| --- | --- |
| `src/lib/relations.ts` | Relation schemas, defaults, parameter ranges, source and transform definitions. |
| `src/lib/pipeline.ts` | Ordered relation evaluation: source fields, combinations, and transforms. |
| `src/lib/math.ts` | General math helpers and scalar-field utilities. |
| `src/lib/primes.ts` | Exact prime checks and unsigned 64-bit helpers. |
| `src/lib/automaton.ts` | Prime-lattice automaton rules and evolution. |
| `src/lib/curves.ts` | Curve smoothing and path-sampling helpers. |
| `src/lib/path-commands.ts` | Packed vector path commands used by workers and renderers. |

### Vector and mesh rendering

| Path | What it contains |
| --- | --- |
| `src/lib/render.ts` | Central scene builder. Produces vector scenes, geometry scenes, indexed mesh scenes, and Canvas 2D frames. |
| `src/lib/mesh-geometry.ts` | Converts path geometry into indexed triangle meshes with color, creation order, joint weights, and joint directions. |
| `src/lib/worker-client.ts` | Main-thread client for the vector/render worker. |
| `src/render.worker.ts` | Background worker for vector scene construction and raster frame rendering. |

### GPU pipeline

| Path | What it contains |
| --- | --- |
| `src/lib/pixi-surface.ts` | PixiJS renderer facade. Chooses a dedicated Worker for Chromium/Firefox or the Safari-compatible main-thread canvas, then sends cameras, scenes, mesh poses, creation progress, and export commands. |
| `src/pixi.worker.ts` | Dedicated GPU rendering worker. Receives scenes and view commands from `pixi-surface.ts`. |
| `src/lib/pixi-artwork.ts` | Shared PixiJS application, scene graph, mesh lifecycle, background policy, rendering, and PNG export for Worker and main-thread modes. |
| `src/lib/pixi-mesh.ts` | WebGL GLSL and WebGPU WGSL shaders, vertex attributes, mesh pose uniforms, and GPU buffers. |
| `src/lib/gpu-export.ts` | Helpers for GPU export paths. |

## Rendering pipeline

A project follows this path from recipe to screen:

```text
Project recipe
    ↓
Relation pipeline
    ↓
Scalar fields
    ↓
Layer drawing
    ↓
Vector paths / mesh geometry
    ↓
Vector SVG, Canvas 2D, or PixiJS GPU surface
```

More specifically:

1. `App.tsx` stores the editable project and passes it to `Artboard.tsx`.
2. `Artboard.tsx` asks `worker-client.ts` to render or build geometry.
3. `render.worker.ts` evaluates the recipe with `pipeline.ts` and relation modules.
4. `render.ts` creates either a vector scene or a mesh scene.
5. For vector output, `VectorArtwork.tsx` draws the scene as SVG.
6. For GPU output, `mesh-geometry.ts` triangulates paths and transfers typed arrays to `pixi.worker.ts`.
7. `pixi-surface.ts` selects the Worker or Safari-compatible main-thread execution mode.
8. `pixi-artwork.ts` uploads the buffers and renders through `pixi-mesh.ts`.
9. Worker mode returns presentation and scene-state messages to `Artboard.tsx`; Safari main-thread mode renders in the same facade.

The GPU mesh remains static during interaction. Camera changes and mesh deformation update uniforms rather than rebuilding geometry.

PixiJS requests WebGPU first and falls back to WebGL. This gives Safari,
Chromium, and Firefox the fastest API their current implementation exposes
without creating three separate renderers.

## Interactive mesh

Mesh interaction is intentionally invisible:

1. The user starts with a still vector or GPU artwork.
2. Enabling **Mesh network** in the **Interaction** tab switches to the GPU surface.
3. Pointer positions are converted from screen space to artwork-local space.
4. Dragging selects the nearest hidden control point.
5. The control point’s offset is stored in artwork-local coordinates.
6. The offset is converted to the current camera space and sent as shader uniforms.
7. The vertex shader bends only vertices inside the influence radius.
8. Clicking sends a localized ripple through the same shader path.
9. **Reset mesh network** clears the offsets without changing the recipe.

No mesh nodes or connecting lines are rendered, and dragging does not rebuild GPU buffers.

## Guided tutorial

`App.tsx` declares the ordered tutorial content and marks real controls with `data-tutorial-target`. `GuidedTutorial.tsx` then:

1. selects the active target,
2. scrolls it into view,
3. measures its viewport rectangle,
4. creates a rectangular hole in the dark overlay,
5. positions the instruction card without covering the action,
6. listens for the user’s real click,
7. advances when that control is clicked,
8. keeps every step skippable,
9. prepares hidden mobile panels when a step is skipped,
10. remembers that the walkthrough was completed.

The walkthrough explicitly explains that a layer needs at least one enabled
source relation before it can draw a shape. It highlights **Add relation** for
creating a new source or transform and **Save preset** for turning the finished
recipe into a reusable local preset. Those two steps introduce their controls
without opening the underlying modal, so the tutorial card remains reachable.

## Testing

| Path | Purpose |
| --- | --- |
| `tests/math.test.ts` | Mathematical field and helper behavior. |
| `tests/pipeline.test.ts` | Relation evaluation and transform ordering. |
| `tests/automaton.test.ts` | Automaton rules and evolution. |
| `tests/curves.test.ts` | Curve and path behavior. |
| `tests/project.test.ts` | Project model, validation, serialization, and migration. |
| `tests/mesh.test.ts` | Mesh validity, holes, indexing, shader structure, and all presets. |
| `tests/e2e/rendering.spec.ts` | Core rendering, zoom, GPU, mesh, import, export, and surface-ownership regressions. |
| `tests/e2e/tutorial.spec.ts` | Desktop and mobile guided-tutorial behavior. |
| `tests/e2e/firefox.spec.ts` | Firefox-specific GPU and tutorial regressions. |
| `tests/e2e/safari.spec.ts` | Safari/WebKit GPU, mesh, and tutorial regressions. |
| `tests/e2e/relations.spec.ts` | Relation editing and project round trips. |
| `tests/e2e/studio.spec.ts` | Studio workflows, local recovery, files, exports, and blank recipes. |

### Utility scripts

| Path | Purpose |
| --- | --- |
| `scripts/test-production.mjs` | Verifies the built site from the production preview server. |
| `scripts/package.py` | Creates the deterministic source-only submission archive. |
| `scripts/export-examples.mjs` | Regenerates example artwork files. |

## Further reading

- [Studio tutorial](docs/MANUAL.md)
- [Browser support](docs/browser-support.md)
- [Mathematical and rendering techniques](docs/MATHEMATICS.md)
- [Example artworks](examples/)
