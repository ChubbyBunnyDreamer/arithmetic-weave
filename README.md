# Arithmetic Weave 2

Arithmetic Weave is a browser app for making art from number patterns.

[Open the live studio](https://chubbybunnydreamer.github.io/arithmetic-weave/)

## Build and run

### Requirements

- Node.js 22.12 or newer
- npm 10.9 or newer
- For the browser test suite: Chromium and Firefox

### Install dependencies

Run this once from the project root:

```sh
npm ci
```

`npm ci` installs the exact dependency versions recorded in `package-lock.json`.

### Run the development server

```sh
npm run dev -- --host 127.0.0.1
```

Open the local URL Vite prints, normally:

```text
http://127.0.0.1:5173/
```

The development server rebuilds automatically while you edit the source.

### Build for production

```sh
npm run build
```

This:

1. runs the TypeScript compiler,
2. bundles the application with Vite,
3. writes the production site to `dist/`.

### Preview the production build

```sh
npm run preview -- --host 127.0.0.1
```

Open the URL printed by the preview command. This serves the generated `dist/` directory, so it checks the same files that are deployed to GitHub Pages.

### Run tests

Unit and integration tests:

```sh
npm test
```

End-to-end browser tests:

```sh
npx playwright install --with-deps chromium firefox
npm run test:e2e
```

Production checks after a build:

```sh
npm run test:production
```

[Studio tutorial](docs/MANUAL.md) · [Mathematical and rendering techniques](docs/MATHEMATICS.md) · [Example artworks](examples/)
