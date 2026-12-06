# Arithmetic Weave 2 — User Manual

Arithmetic Weave is a vector art studio built from mathematical rules. Its live artboard, preset thumbnails, and SVG downloads contain actual paths. PNG is an additional image export.

## Try a complete edit

1. Choose **Tidal memory** below the canvas. On a phone, tap **Open controls**.
2. In **Layers**, type **75** in the **Opacity** percentage box and press Enter. Dragging the slider previews the same setting.
3. Close the controls on mobile. Click **Undo** to compare the original, then **Redo** to restore your edit.
4. Choose **Save project**. Use **Open** to reopen the downloaded `.weave.json` file.
5. Choose **Export**, pick PNG or editable SVG, and download the artwork.

Names and exact values accept Enter or a click away to finish. Escape restores the previous value while editing. If a number is invalid, the artwork keeps its last valid setting and the field explains how to correct it. On a phone, Escape also closes the controls after the edit is resolved.

## Make your first recipe

1. Load a study from the preset strip or **Explore presets**. **Living interference** and **Digital current** demonstrate multi-step recipes.
2. Open **Design → Relations**. Select a rule card to reveal its controls.
3. Choose **Add relation** and select a source or transformation. Repeat as often as needed.
4. Change how a new source combines with the result above it. Try Multiply with a Wave, then add Twist.
5. Use **Save preset** in the top toolbar to keep your complete editable recipe.
6. Export SVG for vector artwork and a portable recipe, or choose PNG for a raster image.

On a phone, **Open controls** opens the bottom sheet. Close it to return to the artboard. Controls scroll independently. The user manual is available through **About the process** at the bottom of the studio.

## Layers and rules have different jobs

A **layer** controls how one recipe is drawn: Threads, Mosaic, or Contours; Plane, Rosette, or Spiral; palette, opacity, blend mode, and geometry.

A **relation** is a step inside that layer's recipe. Sources create number fields, and transformations modify the accumulated field. Add layer and Add relation have no fixed count limit. Long lists use pages to keep the controls responsive. Pages do not limit what is saved or exported.

Select a layer to edit it. The eye toggles visibility; toolbar buttons move, duplicate, and remove it. The list's first layer is drawn first, with later layers on top. The last layer cannot be removed, but its recipe can be empty.

Each rule card supports renaming, enable/disable, duplication, ordering, and deletion. The padlock protects that rule from New composition and Mutate. Manual editing is still possible while locked. A disabled rule is bypassed.

## Mathematical sources

| Source | Meaning |
| --- | --- |
| Binomial field | Prime multiplicity or modular residues of C(i + D, i). At default settings this is the original C(i + j, i) lattice. |
| Factorial field | The exponent of the selected prime in D factorial. |
| Integer field | Prime multiplicity or modular residue of D + 1. The +1 keeps zero out of prime-factor counting. |
| Digit sum | Sum of the digits of D in the selected prime base. |
| Wave | A sine or cosine field with frequency, phase, and input-axis controls. |
| Seeded noise | A smooth, reproducible noise field; frequency controls its spatial scale and phase shifts it. |

For arithmetic sources, **D = Offset + Step × axis index**. The axis may be horizontal, vertical, or diagonal. Binomial fields retain `i` as a small lattice index while D can be very large, keeping exact calculation practical. Factorial fields use prime multiplicity; they do not calculate enormous factorials directly.

## Open prime selection

Select a suggestion, choose **More primes** to continue the sequence, press **Previous / Next prime**, or enter a decimal integer under **Prime value**. Inputs are checked exactly in the unsigned 64-bit range, from 2 through 18,446,744,073,709,551,615. Composite values are rejected while the current valid recipe stays intact.

There is no finite prime whitelist. Very large values are entered and stored as decimal strings, so they do not lose precision through JavaScript floating-point conversion.

A large prime may not divide any numbers in a small domain. When a source is constant, its card explains this. **Use prime-sized domain** moves the offset near the selected prime; Offset, Step, and Input axis also allow direct exploration. A constant field is a valid mathematical result, not an error.

## Combining fields

The first enabled source establishes the base field. Later sources combine with the result above them:

| Combination | Effect |
| --- | --- |
| Add | Adds the new field, clipping at 1. |
| Multiply | Multiplies the two fields. |
| Mix | Interpolates toward the new field. |
| Difference | Uses the absolute difference. |
| Minimum / Maximum | Selects the lower / higher value at each point. |
| Mask | Keeps the previous field where the new field is at least 0.5. |

**Strength** controls the contribution. Zero leaves the previous field unchanged. Source values are normalized to 0–1 before combining. Prime multiplicity uses the sampled maximum; residues use prime minus one.

## Transforming the accumulated result

Order matters. A transform applies to everything accumulated above it; a later source combines with that transformed result.

- **Invert** reverses dark and light values, with adjustable strength.
- **Contrast** remaps the field's tonal response.
- **Quantize** reduces it to discrete levels.
- **Threshold** turns it into a binary mask.
- **Translate** shifts the field with wrapping.
- **Rotate** rotates its sampling coordinates.
- **Scale** enlarges or shrinks its sampled structure.
- **Mirror** folds the coordinates horizontally and vertically.
- **Repeat** tiles the field with wrapping.
- **Twist** rotates coordinates more strongly farther from the center.

A transform above all enabled sources is skipped and receives an explanatory notice. An empty recipe displays an invitation to add a source.

Example: **Binomial field → Multiply Wave → Twist → Add Factorial field → Mirror**. This is built entirely through buttons, selectors, and sliders.

## Form, color, and texture

**Threads** connects projected lattice samples with smooth cubic filaments. **Mosaic** draws separated geometric cells. **Contours** joins contour segments into continuous chains and draws smooth cubic curves through them. Select Plane, Rosette, or Spiral to change projection.

**Pattern detail** controls the mathematical lattice resolution, from 32 to 256. Zoom enlarges its vector geometry; it does not invent new arithmetic samples. Threads and contours remain continuous curves when enlarged. Mosaic deliberately retains its cell structure. **Field displacement** determines how strongly the final field changes the actual shape, rather than just its color. Scale, symmetry, spiral turns, and Mirror pattern control the overall structure.

Each layer has eight palette suggestions and four editable color stops. Line weight, contrast, cutout threshold, and seeded grain shape its appearance. Deformation contains rotation, twist, and organic warp. These layer controls are separate from the ordered field transformations in Relations.

Normal paints over earlier layers. Screen brightens overlaps, Multiply darkens them, and Difference emphasizes contrasts. Multiply can be subtle on a dark background. Composition controls artboard proportions, background, and random seed. Large scale or deformation may deliberately extend beyond the artboard.

## Animate the rules

Wave buttons beside continuous rule parameters toggle their animation. Open **Motion settings** below that parameter to adjust amplitude, period in seconds, and phase. The oscillator varies around the saved base value and stays within the parameter's range. Discrete primes, repetition counts, quantization levels, and operation types are not animated.

Examples include a drifting Wave phase, a breathing source Strength, or a periodically changing Field twist. All rules share one playhead. Global rotation and breathing twist remain available in the Motion tab, and can be disabled while rule animations continue.

Play starts explicitly; the page never autoplays. Pause freezes the current moment. Restart returns to zero. Animation uses a lighter vector preview, while pausing and exporting restore full detail. Frame updates do not fill undo history. Project and SVG recipes preserve animation settings and the current playhead. Video export is not included.

## Variations

**New composition** makes broader changes to the existing recipe and visual controls; **Mutate** makes smaller changes. Neither changes the number of layers or rules. Lock structure, geometry, or color using the Keep buttons to preserve those groups. Rule padlocks preserve individual rules. The seed makes noise and variations repeatable, but the full recipe is needed to reproduce an artwork.

## Vector navigation and export

The editing viewport fills the available workspace. The dotted rectangle marks the export area; artwork can remain visible beyond that guide while editing. Drag to pan, pinch to zoom, or use the artboard toolbar. Ctrl/Command + wheel also zooms. Fit artwork, the percentage button, and double-click reset the view. Fullscreen is available where supported. Zoom changes the vector view without enlarging a bitmap.

**SVG** is the default export. It contains paths and layer groups, with the full recipe embedded as metadata. Open a studio SVG to continue editing it. Generic SVG files without studio metadata are not imported as recipes. SVG size controls its nominal dimensions, not its ability to scale. Blend-mode appearance in other vector applications depends on their SVG/CSS support.

**PNG** uses the browser's rendering of the same SVG, preserving its compositing. Choose 1024, 2048, or 4096 pixels on the longest side; the default is 2048. Both formats support transparent backgrounds and export the complete artboard at the current time, excluding preview pan and zoom. Export pauses playback. Progress and Cancel export are available during rendering.

## Save and manage personal presets

**Save preset** opens a naming dialog. Choose **Save as new preset**, or **Update loaded preset** when continuing a personal preset. There is no preset-count limit. The library uses IndexedDB and loads personal entries in pages.

Open Explore presets to load, rename, duplicate, delete, or download an SVG version of a personal preset. Update from current replaces that preset's recipe with the current composition while retaining its name. Blank recipe starts a new layer with no rules.

**Save project** downloads JSON. **Open** accepts version 1 JSON, version 2 JSON, and studio SVG. Old projects and old local presets are migrated automatically. Original localStorage backups remain intact after the IndexedDB migration.

Last-work recovery and the library belong to this browser and website origin. Changing device or domain requires a downloaded JSON or SVG file. Private browsing, storage clearing, and storage quotas affect local saves. If storage is unavailable, the studio remains usable and portable downloads remain available.

Undo and redo retain 100 recent edits in the current session. A complete slider gesture counts as one edit. Loading a project or preset can be undone. Preview zoom, library management, and playback-running status are not included in project undo history.

| Shortcut | Action |
| --- | --- |
| Ctrl / Command + S | Download project JSON |
| Ctrl / Command + Z | Undo, outside text controls |
| Ctrl / Command + Shift + Z | Redo, outside text controls |

## Performance and troubleshooting

No fixed count limits are imposed on layers, rules, or saved presets; actual capacity depends on device memory, processing speed, and browser storage. Long computations run cooperatively in a worker and can be cancelled. A browser without workers uses the same engine with scheduled main-thread yields.

If a composition is slow, lower Pattern detail, hide layers, or disable expensive rules. Large compositions and playback use lighter previews without dropping rules from the saved project or full export. Cancel render keeps the last completed image; changing a setting requests a new render.

For sparse output, check source-domain notices, threshold, hidden layers, opacity, blend mode, and whether transforms have an enabled source above them. Load a built-in study to start again; Undo can restore the previous work.
