# Arithmetic Weave 2 — Mathematics and architecture

## Sources and exact integers

The default binomial lattice is B(i,j) = C(i+j,i) = (i+j)! / (i! j!). Source-domain controls generalize this to C(i+D,i), with D = offset + step × the chosen axis index. The first index remains a small grid coordinate; D may be large. Integer fields use D+1, factorial fields use D!, and digit fields sum D's base-p digits.

Prime multiplicity is calculated with Legendre's formula:

\[
v_p(n!)=\sum_{r\ge1}\lfloor n/p^r\rfloor,
\qquad
v_p\binom{n}{k}=v_p(n!)-v_p(k!)-v_p((n-k)!).
\]

Kummer's theorem identifies this binomial exponent with the number of carries when adding k and n-k in base p.

Lucas's theorem computes a binomial residue from the base-p digits:

\[
\binom{n}{k}\equiv\prod_r\binom{n_r}{k_r}\pmod p.
\]

Digit coefficients are computed on demand. For the usual vertical domain, a faster row recurrence computes C(D+i,i) by updating its p-adic exponent and its unit residue separately. Numerator and denominator factors of p are stripped before modular inversion. It remains valid across zero residues, and its work scales with grid size rather than with p. No table of size p² is created.

All large integer arithmetic uses BigInt. Residues and valuations are exact before normalization to floating-point drawing fields. Multiplicity is normalized by the sampled maximum; residues by p−1; digit sums by their sampled maximum. Constant fields have a defined finite result and a visible notice.

## Primality and numeric range

The UI supports unsigned 64-bit primes, with decimal-string persistence and exact conversion through BigInt. Deterministic Miller–Rabin uses witnesses 2, 325, 9375, 28178, 450775, 9780504, and 1795265022. These witnesses cover the whole selected 64-bit range. Previous/next searches and progressively loaded suggestions replace the old finite whitelist.

Domain offsets and steps also use unsigned 64-bit decimal inputs. Calculated domain values may exceed 64 bits after multiplication by grid indices; BigInt keeps those intermediate calculations exact. A large prime outside a small sampled domain can legitimately create a constant valuation field. Domain controls expose this rather than substituting an unrelated visual pattern.

## A recipe is an ordered field pipeline

Every layer owns an ordered list of SourceRelation and TransformRelation records. The first enabled source creates the base field. Later sources combine by clamped addition, multiplication, interpolation, absolute difference, minimum, maximum, or binary masking. Strength interpolates toward the combined result; zero strength is identity.

Point transforms remap scalar values. Coordinate transforms resample the accumulated field with bilinear interpolation. Translate and Repeat wrap; other coordinate transforms clamp at boundaries. Transformations above the first enabled source are bypassed with a notice. Disabled relations are identity steps.

Wave and noise sources add continuous material to the arithmetic. Seeded smooth noise interpolates deterministic integer hashes. Rule animations are bounded sine oscillators around saved base values, sharing one time coordinate. They do not mutate the underlying recipe or create undo entries.

## Vector geometry is the common output

`src/lib/render.ts` builds normalized path data grouped by color and layer. Threads interpolate their projected samples with cubic Bézier segments and aligned join tangents. Control handles are limited near short spans to avoid excessive loops. Mosaic retains geometric cell outlines. Contours uses marching squares with interpolated crossings and center-based saddle resolution, stitches the resulting segments into open or closed chains, and fits continuous cubic curves. Smoothing affects drawing geometry; the exact arithmetic samples and project parameters are preserved. Field displacement feeds the scalar field into geometric relief; projections then arrange the material as a plane, rosette, or spiral.

The live artboard and lazy thumbnails render these paths as SVG. SVG download serializes the same scene, including opacity, CSS blending, layer transforms, background, and escaped recipe metadata. PNG export rasterizes this SVG using the browser's SVG compositor, so transparency and blending match. Canvas is used only as a temporary PNG export surface, not as a live view or embedded bitmap inside SVG.

Imported SVG markup is never mounted. The app reads only the versioned recipe metadata, validates it, and rebuilds its own geometry. Project names and metadata are XML-escaped on export.

## Execution, persistence, and compatibility

- `src/lib/pipeline.ts`: cooperative evaluation, cancellation checkpoints, normalized fields, and a bounded 24 MB cache of sources and pipeline prefixes.
- `src/render.worker.ts`: geometry computation, progress reporting, and cancellation of superseded work. The client falls back to cooperative main-thread evaluation if Worker construction fails.
- `src/lib/storage.ts`: IndexedDB autosave, individually stored presets, cursor pagination, and atomic migration from the original localStorage keys.
- `src/lib/model.ts`: ProjectV2, strict import validation, and migration of version 1 layers to equivalent single-source recipes.

Source and transform counts, layer counts, and preset counts have no hardcoded product cap. Rendering quality adapts for heavy previews while exports retain every enabled rule and layer. Paging limits visible controls and library reads, not stored content. Original localStorage data remains as a migration backup. JSON and SVG provide portable backups when browser storage is unavailable.

The entire app remains static and works under a GitHub Pages repository subdirectory. No backend, account, or external rendering API is required.

## Verification

Tests compare arithmetic against direct BigInt coefficients, check Kummer carries, exercise large 64-bit primes and pseudoprimes, verify row recurrences, pipeline order, masks, disabled rules, constant fields, animation reproducibility, and cancellation. Browser checks cover SVG/PNG compositing parity, SVG recipe round trips, over 100 relations, more than three layers, over 24 presets, version 1 migration, local recovery, desktop/mobile editing, and production subdirectory assets.

## Sources

- Andrew Granville, [Arithmetic Properties of Binomial Coefficients](https://dms.umontreal.ca/~andrew/Binomial/intro.html).
- Romeo Meštrović, [Lucas' theorem: generalizations, extensions and applications](https://arxiv.org/abs/1409.3820).
- [Deterministic Miller–Rabin witness records](https://miller-rabin.appspot.com/).
- MDN: [SVG viewBox](https://developer.mozilla.org/en-US/docs/Web/SVG/Reference/Attribute/viewBox), [mix-blend-mode](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/mix-blend-mode), [IndexedDB](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API).
- The supplied course outline, OBSAH.md: geometric transformations, symmetry, self-similarity, pseudorandom parameters, and exact aesthetics.
