# Arithmetic Weave 2

A browser-based generative art studio that turns factorials and prime numbers into woven textures, rosettes, spirals, and contour studies. Designed for desktop and touch screens, with an English interface and no account or backend.

[Open the live studio](https://chubbybunnydreamer.github.io/arithmetic-weave/)

![Verdant resonance](examples/verdant.svg)

## Run the submission ZIP

Extract the entire submission ZIP. In the extracted folder run:

```bash
python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
```

Open **http://127.0.0.1:8000/**. Python 3 serves the bundled app, including its fonts and rendering worker. The manual is in `docs/MANUAL.md` and eight editable examples are in `examples/`.

## Run locally

Use Node.js **22.12 or newer** (Node 22 LTS is recommended) and npm.

```bash
npm ci
npm run dev
```

Open the local URL printed by Vite. For a production build:

```bash
npm run build
npm run preview
```

The deployable website is `dist/`. Serve it over HTTP; opening `index.html` through `file://` does not support the module worker.

## Create a composition

Start from eight built-in studies or a blank recipe. Add sources and transformations with **Add relation**: binomial and factorial fields, integers, digit sums, waves, noise, masks, and coordinate transformations. Layers, relations, and saved presets have no fixed count cap. Choose any verified unsigned 64-bit prime, navigate the prime sequence, and control the sampled number domain.

Use **New composition** for a bold variation or **Mutate** for a smaller variation. Lock structure, geometry, or color to retain that group. Play rotation and breathing twist, pause at a favorite frame, animate individual rule parameters, and export true SVG or PNG. SVG includes the editable recipe and can be reopened in the studio. Save project downloads a portable `.weave.json` file. Last-work recovery and personal presets are stored on the current device.

See the complete [user manual](docs/MANUAL.md), [mathematical and implementation notes](docs/MATHEMATICS.md), and [GitHub Pages publishing guide](docs/DEPLOYMENT.md). Help is also built into the app.

## Example artworks

Each example includes a true vector SVG, a 2048 × 2048 PNG, and an editable project. The SVG itself can also be reopened as a preset. Open its JSON file with the app's **Open** button.

| Artwork | Approach | Vector / image | Project |
| --- | --- | --- | --- |
| Verdant resonance | Layered threads and contours, primes 3 and 2 | [SVG](examples/verdant.svg) · [PNG](examples/verdant.png) | [JSON](examples/verdant.weave.json) |
| Tidal memory | Spiral threads, residues modulo 5 | [SVG](examples/tidal.svg) · [PNG](examples/tidal.png) | [JSON](examples/tidal.weave.json) |
| Copper jacquard | Planar mosaic with a fine thread overlay | [SVG](examples/jacquard.svg) · [PNG](examples/jacquard.png) | [JSON](examples/jacquard.weave.json) |
| Orchid nocturne | Violet contours and inner filaments | [SVG](examples/nocturne.svg) · [PNG](examples/nocturne.png) | [JSON](examples/nocturne.weave.json) |
| Solar bloom | An ember-colored arithmetic rosette | [SVG](examples/solar.svg) · [PNG](examples/solar.png) | [JSON](examples/solar.weave.json) |
| Quiet atlas | Monochrome planar contour study | [SVG](examples/atlas.svg) · [PNG](examples/atlas.png) | [JSON](examples/atlas.weave.json) |
| Living interference | Binomial field × animated wave, then twist | [SVG](examples/interference.svg) · [PNG](examples/interference.png) | [JSON](examples/interference.weave.json) |
| Digital current | Digit sum mixed with smooth noise and repetition | [SVG](examples/digital.svg) · [PNG](examples/digital.png) | [JSON](examples/digital.weave.json) |

## Verification

```bash
npm test
npx playwright install chromium
npm run test:e2e
npm run build
npm run test:production
```

Unit tests cover ordered pipelines, deterministic 64-bit primality, migration, and exact `BigInt` calculations and verify project import, reproducibility, locks, dimensions, and undo history. Browser tests cover desktop and a mobile touch viewport, including rendering fallback. The production check verifies the compiled app, worker, and self-hosted fonts under a repository subdirectory. The GitHub workflow runs checks before deploying.

Regenerate all example artworks with `npm run examples` after installing Playwright Chromium. Run `npm run package` to build both archives in `release/`. The submission ZIP includes the runnable build. The source ZIP is for publishing a standalone repository.

## Hosting for free

Publish this project as a **standalone public GitHub repository**, then choose **Settings → Pages → Source → GitHub Actions**. The included workflow publishes `dist/` after a successful push to `master`. The website works at `https://YOUR-NAME.github.io/YOUR-REPOSITORY/`, with no domain purchase or server required. See [deployment instructions](docs/DEPLOYMENT.md).

## Implementation

React + TypeScript + Vite; cooperative field evaluation and vector geometry in a Web Worker, with a main-thread fallback. Live views and preset thumbnails are SVG. PNG rasterizes that same SVG; local recovery and preset storage use IndexedDB. Artwork is calculated locally. Fonts are bundled locally under their SIL Open Font Licenses; icons are from Lucide (ISC). No AI-generated images or external rendering services are used.

The project connects arithmetic self-similarity with geometric transformations, symmetry, seeded randomness, and generative aesthetics.
