# How the math works

## Numbers on a grid

At grid position $(i,j)$, the default binomial source uses $\binom{i+j}{i}=(i+j)!/(i!\,j!)$. Pick a prime $p$ and choose **Prime multiplicity** to count how many times $p$ divides each coefficient, or **Modular residues** to use the remainder after division by $p$.

For example, $\binom{5}{2}=10$. With $p=2$, the multiplicity is 1 and the remainder is 0. Changing the prime changes the pattern across the grid.

## Calculating the values

Legendre's formula counts the factors of $p$ in $n!$ by adding $\lfloor n/p\rfloor+\lfloor n/p^2\rfloor+\cdots$. For a binomial coefficient, subtract the counts for $i!$ and $j!$ from the count for $(i+j)!$. By Kummer's theorem, that difference also equals the number of carries when adding $i$ and $j$ in base $p$.

Lucas's theorem lets the app find a binomial remainder from the base-$p$ digits of the two arguments. For the default vertical sampling direction, the app uses a row recurrence that tracks the prime factors and the remaining product separately.

The factorial source applies the same factor count to $n!$. Integer sources use factor counts or remainders, and the digit-sum source adds the digits of a number in base $p$.

Prime values are stored as decimal strings and parsed as exact integers. The picker uses small-prime divisibility checks and a deterministic set of Miller–Rabin witnesses for the unsigned 64-bit range. It searches for primes in cancellable batches so the controls can stay responsive.

## Evolving a prime lattice

A cellular automaton starts with a square grid of zeros and ones. The project seed and starting density determine which cells begin at one. Every generation updates the entire grid simultaneously, with each edge connected to the opposite edge.

**Neighbor sum** adds the center cell and its four side neighbors. **Pascal weights** uses this stencil.

$$
\begin{pmatrix}
1 & 2 & 1 \\
2 & 4 & 2 \\
1 & 2 & 1
\end{pmatrix}
$$

Each entry is the product of its row and column weights from the Pascal row $(1,2,1)$. Applying either stencil repeatedly adds contributions along paths from the starting cells. The automaton takes the sum modulo the chosen prime after each step, so different primes keep different remainders from the same weighted paths. The arithmetic uses exact integers, and the drawing scales the residues by the largest residue in that generation.

Try **Pascal Mosaic** or **Crosswind Contours**. Change the prime or rule in Relations and keep the seed to compare the same starting grid. In Motion, play or choose a generation from 0 to 63. The SVG export keeps the recipe and generation, and PNG gives you a still image.

### Seeking a generation

Let $T$ be one stencil update. A stencil is a weighted sum of grid shifts that commute with each other. Modulo a prime $p$, the mixed terms in the expansion of $T^p$ vanish, so applying $T$ a total of $p$ times is equivalent to one update whose offsets are multiplied by $p$. Expressing a generation gap in base $p$ lets the studio combine these wider updates for larger jumps.

The renderer keeps a bounded cache of intermediate grids for nearby seeks. When the full weighted sum fits in a safe JavaScript integer, Pascal weights split into a horizontal pass and a vertical pass. For large primes, each residue uses two 32-bit words. Their weighted sums fit exactly in JavaScript numbers, and word-level corrections turn an estimated quotient into the exact remainder. Drawing converts those residues to floating-point color and displacement values.

## Drawing the pattern

The app scales the grid values to drive color and displacement. Relations combine fields in order or resample the result to repeat, twist, or shift it. A plane, rosette, or spiral projects that result into the composition.

- **Threads** join samples with interpolating cubic curves. The curve handles follow adjacent samples and are limited to keep short spans from looping.
- **Mosaic** samples each tile and uses its value to choose a color. A cutout threshold can hide tiles below a chosen value.
- **Contours** use marching squares. At each level, the renderer finds edge crossings by interpolation, resolves ambiguous saddles using the cell’s average, joins adjacent segments into chains, and smooths each chain into a vector path.

The app computes preview geometry in a web worker and reuses cached fields when possible. The renderer prefers WebGPU and falls back to WebGL 2. The render worker builds transferable, indexed meshes directly and PixiJS draws them to a native-resolution canvas. Each visible layer is one GPU mesh. The mesh worker updates persistent GPU buffers in place and requests the high-performance GPU adapter instead of baking render textures. Rotation, pan, zoom, and procedural breathing reuse the existing GPU geometry through transform uniforms. Wheel and pinch gestures move the existing GPU raster on the browser compositor and render the settled camera once. Relation animation and automata still compute new geometry when their fields change, but requests are latest-wins, capped at display rate, and adapt field and mesh detail to hold smooth playback. Dense twist-only motion incrementally reveals a lower-detail mesh through the GPU creation shader, then continues as shader-driven breathing; pausing restores the full-detail composition. Browsers without WebGL 2 use the vector and Canvas 2D preview at a lower fallback frame rate. A software WebGL 2 rasterizer is accepted when present because the indexed mesh path is substantially faster than Canvas 2D. Lattice-only playback requests work at generation boundaries. SVG exports keep the vectors and recipe together; PNG exports render the same full-quality GPU meshes and fall back to SVG rasterization if WebGL is unavailable.

[Return to the studio tutorial](MANUAL.md)
