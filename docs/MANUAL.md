# Studio tutorial

Open [Arithmetic Weave](https://chubbybunnydreamer.github.io/arithmetic-weave/) and choose **Tutorial** to start the guided spotlight walkthrough. Every step has **Skip step**, **Skip tutorial**, and **Next**.

## Quick start

1. Choose **Tidal memory** in the preset strip. Tap **Open controls** on a phone.
2. In **Layers**, enter `75` in **Opacity (%)** and press Enter. Close the controls on a phone, then try **Undo** and **Redo**.
3. Use **Save project** to download your recipe, **Open** to reopen it, and **Export** to make an image.

Scroll over the artwork to zoom, drag to pan, and double-click to fit the artwork. On a phone, a one-finger swipe scrolls the studio. Use two fingers to pan or pinch the artwork. The canvas toolbar provides zoom, fit, and fullscreen controls. In **Interaction**, enable **Mesh network** to drag the still image directly; the mesh itself stays invisible, and clicking sends a localized wave.

## Compose with relations

A **source** fills a grid with values. A **transform** changes the running result above it. For example, start with a binomial source, add a wave with **Multiply**, then add a **Repeat** transform. Reorder the relations to see how the same operations produce different results.

In a prime-based source, choose a prime from the grid or type it in **Prime value**. **Start at** filters the list by a minimum. The page field jumps directly to a numbered page, and the pagination arrows move to the first, previous, or next page. The arrows beside **Prime value** step between individual primes. Invalid entries show an inline error and leave the last valid prime applied.

Under **Form & structure**, choose **Threads**, **Mosaic**, or **Contours**, then set the projection to plane, rosette, or spiral. Use layer palettes, opacity, blend modes, and cutout thresholds to control how the marks overlap. The **Random seed** in **Composition** makes seeded recipes repeatable. **New composition** and **Mutate** vary the project, and the variation locks retain structure, geometry, or color.

## Explore a prime lattice

1. Open **Pascal Mosaic** or **Crosswind Contours**. To add a lattice to another project, choose **Add relation** and select **Cellular automaton**.
2. In Pascal Mosaic, change the prime from `3` to `7` in **Relations**. Compare the two still images with the same seed, lattice size, and starting density.
3. Compare **Pascal weights** with **Neighbor sum**. Change **Starting density** to vary the share of cells initially set to one. Change **Random seed** to create a new starting grid.

The two rules add weighted neighbors and take the remainder modulo the chosen prime. A starting grid can become uniform. Change the prime, seed, or starting density to explore a different outcome. [How the lattice and its shortcuts work](MATHEMATICS.md#evolving-a-prime-lattice)

## Shape, save, and export

The **Interaction** panel controls the invisible mesh. Dragging the artwork bends the nearest hidden control point; clicking creates a localized wave. **Mesh influence** sets the radius and **Reset mesh network** restores the original still image. Zoom and pan affect the canvas view only.

| Action | Result |
| --- | --- |
| **Save project** | Downloads a `.weave.json` recipe with the layers, seed, and settings. |
| **Save preset** | Saves a named recipe to this device’s preset library, with options to update, rename, and duplicate it. |
| **Export SVG** | Downloads vector paths and embeds the editable studio recipe. |
| **Export PNG** | Downloads a still image at up to 4096 pixels on the longest side. |

Use **Open** for project JSON or an SVG exported from Arithmetic Weave. The studio also saves the current project on this device. On a keyboard, use `Ctrl/⌘+S` to save, `Ctrl/⌘+Z` to undo, and `Ctrl/⌘+Shift+Z` to redo.

[Read about the number theory, drawing, and performance techniques](MATHEMATICS.md)
