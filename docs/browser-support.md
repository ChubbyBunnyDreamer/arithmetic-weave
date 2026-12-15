# Browser support

Arithmetic Weave is built as a standard static web application. It does not
require a browser extension, a native runtime, or a particular operating system.

## Supported engines

| Engine | Supported versions | GPU path | Fallback |
| --- | --- | --- | --- |
| Chromium | Current and two preceding major versions | WebGPU when available, otherwise WebGL 2 | Vector SVG |
| Firefox | Current and ESR versions | WebGPU when available, otherwise WebGL 2 | Vector SVG |
| Safari | Desktop and iOS Safari 16.4 or newer | WebGPU when available, otherwise WebGL 2 | Vector SVG |

Safari is feature-probed rather than excluded. Current Safari exposes WebGL on a
normal canvas but not inside an `OffscreenCanvas` Worker, so Arithmetic Weave
uses the same PixiJS scene graph on Safari’s main thread. Chromium and Firefox
use the dedicated Worker path.

## How degradation works

1. The vector preview is always generated from the same recipe.
2. If the browser supports module workers, rendering moves off the main thread.
3. If a Worker can create WebGL 2 or WebGPU on an `OffscreenCanvas`, the
   invisible mesh interaction uses the PixiJS GPU worker.
4. If Worker GPU contexts are unavailable (the current Safari path), the same
   PixiJS scene graph runs on a normal main-thread canvas.
5. PixiJS asks for WebGPU first and falls back to WebGL automatically.
6. If neither GPU path is available, the application keeps the SVG preview and
   disables only the GPU mesh deformation.
7. Optional local storage has its own in-memory fallback, so IndexedDB problems
   do not prevent rendering.

## Safari notes

- Safari 16.4 or newer is the recommended baseline for the full application.
- Safari uses the main-thread Pixi renderer after a Worker GPU capability probe.
- Safari's WebGL implementation is used when WebGPU is unavailable or disabled.
- Hardware acceleration should be enabled in macOS System Settings for the
  fastest WebGL/WebGPU path.
- The Docker container serves standard HTTP assets; it does not alter or limit
  browser support.
