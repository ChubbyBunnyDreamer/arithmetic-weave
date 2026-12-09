import { useEffect, useId, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { Modal } from './Controls';

const chapters = [
  {
    title: 'Quick start',
    content: <>
      <ol>
        <li>Load <strong>Tidal memory</strong> from the preset strip. On a phone, tap <strong>Open controls</strong>.</li>
        <li>In <strong>Layers</strong>, enter <strong>75</strong> in <strong>Opacity (%)</strong> and press Enter. Close the controls on a phone, then use <strong>Undo</strong> and <strong>Redo</strong> to compare the two versions.</li>
        <li>Choose <strong>Save project</strong> to download the recipe. Use <strong>Open</strong> to load it again, or choose <strong>Export</strong> to make an image.</li>
      </ol>
      <h4>Move around the canvas</h4>
      <p>Scroll over the artwork to zoom, drag to pan, and double-click to fit the artwork. On a phone, swipe with one finger to scroll the studio. Use two fingers to pan or pinch the artwork. The canvas toolbar also has zoom and fit controls.</p>
    </>,
  },
  {
    title: 'Compose',
    content: <>
      <h4>Build a field</h4>
      <p>Select a layer and expand <strong>Relations</strong>. A source creates a grid of values. Extra sources can mix, multiply, or mask the result above them. A transform such as <strong>Repeat</strong> or <strong>Twist</strong> reshapes that running result. Move a relation up or down to change when it acts.</p>
      <h4>Find a prime</h4>
      <p>Choose a prime from the grid or enter one in <strong>Prime value</strong>. Use <strong>Start at</strong> to browse from a minimum, then jump to a page or use the page arrows. The field displays an error if your entry is composite or outside the unsigned 64-bit range.</p>
      <h4>Give it form</h4>
      <p>Try <strong>Threads</strong>, <strong>Mosaic</strong>, or <strong>Contours</strong>. A plane keeps the square layout, while rosette and spiral projections bend it. Layer palettes, opacity, blend modes, and cutout thresholds change how the marks overlap. <strong>New composition</strong> makes a broad variation and <strong>Mutate</strong> makes a smaller one. Lock structure, geometry, or color to keep those settings where you want them.</p>
    </>,
  },
  {
    title: 'Prime lattices',
    content: <>
      <ol>
        <li>Load <strong>Pascal Mosaic</strong> or <strong>Crosswind Contours</strong>. To build one from scratch, choose <strong>Add relation</strong> and select <strong>Cellular automaton</strong>.</li>
        <li>In <strong>Motion</strong>, enter <strong>12</strong> in <strong>Generation</strong>. Play advances at four generations per second and the lattice holds at generation 63. Restart returns to generation 0.</li>
        <li>In <strong>Relations</strong>, change the prime from <strong>3</strong> to <strong>7</strong> in Pascal Mosaic and revisit generation 12. Keep the seed, size, and density fixed to compare both outcomes from the same starting grid.</li>
        <li>Try <strong>Neighbor sum</strong> in place of <strong>Pascal weights</strong>. Change <strong>Starting density</strong> to vary how many cells begin at one, or change <strong>Random seed</strong> in <strong>Composition</strong> to start with a different grid.</li>
      </ol>
      <p>A uniform result is possible. Try another generation or prime to see where the structure reappears.</p>
    </>,
  },
  {
    title: 'Save and export',
    content: <>
      <h4>Keep a recipe</h4>
      <p>The last project is saved on this device. <strong>Save project</strong> downloads a portable <code>.weave.json</code> with the layers, seed, settings, and playhead. <strong>Save preset</strong> keeps a named local copy that you can rename, update, or duplicate in the preset library.</p>
      <h4>Capture a frame</h4>
      <p>In <strong>Motion</strong>, use rotation, breathing twist, or the wave controls beside relation parameters to animate a composition. Pause when you find a frame you like. Export <strong>SVG</strong> for vector paths and an editable studio recipe, or <strong>PNG</strong> for a still image up to 4096 pixels on its longest side. Use <strong>Open</strong> to restore a project file or a studio SVG. Canvas zoom and pan affect your view only.</p>
      <div className="keyboard-shortcuts">
        <span><kbd>Ctrl / ⌘</kbd> + <kbd>S</kbd> Save project</span>
        <span><kbd>Ctrl / ⌘</kbd> + <kbd>Z</kbd> Undo</span>
        <span><kbd>Ctrl / ⌘</kbd> + <kbd>Shift</kbd> + <kbd>Z</kbd> Redo</span>
      </div>
    </>,
  },
  {
    title: 'Techniques',
    content: <>
      <h4>Factorials meet prime numbers.</h4>
      <p>The binomial field places C(i + j, i) at grid cell (i, j). <strong>Prime multiplicity</strong> counts how often a prime divides the coefficient. <strong>Modular residues</strong> use the remainder. For C(5, 2) = 10 and prime 2, the multiplicity is 1 and the remainder is 0.</p>
      <p>Legendre’s formula counts factors of a prime in a factorial. Kummer’s theorem connects the binomial count to carries in base p. Lucas’s theorem finds binomial remainders from the base-p digits. Factorials, integers, digit sums, waves, and seeded noise give you other ways to fill the grid.</p>
      <h4>Local rules, repeated patterns</h4>
      <p>A seeded random generator fills the starting lattice with zeros and ones. Every cell updates from the previous generation, and opposite edges meet. <strong>Neighbor sum</strong> adds the center cell and four side neighbors. <strong>Pascal weights</strong> gives weight 4 to the center, 2 to its side neighbors, and 1 to its corners. Each sum is reduced modulo the chosen prime. After several rounds, those local sums count weighted paths from the starting cells.</p>
      <h4>Drawing and playback</h4>
      <p>Threads connect samples with smooth curves, mosaic tiles show their colors, and marching squares finds lines of equal value for contours. Playback draws in a background worker. When you seek a lattice generation, prime arithmetic can replace several updates with one wider update. Saved intermediate grids help with nearby seeks, and two 32-bit words keep large-prime residues exact.</p>
      <a href="https://github.com/ChubbyBunnyDreamer/arithmetic-weave/blob/master/docs/MATHEMATICS.md" target="_blank" rel="noreferrer">Read the mathematical and rendering details</a>
    </>,
  },
];

export default function StudioTutorial({ onClose }: { onClose: () => void }) {
  const [chapter, setChapter] = useState(0);
  const changedChapter = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  const active = chapters[chapter];
  const next = chapters[chapter + 1];

  useEffect(() => {
    if (changedChapter.current) heading.current?.focus();
  }, [chapter]);

  function showChapter(index: number) {
    changedChapter.current = true;
    setChapter(index);
  }

  return <Modal title="Studio tutorial" onClose={onClose} wide>
    <div className="studio-tutorial">
      <nav className="tutorial-chapters" aria-label="Tutorial chapters">
        {chapters.map(({ title }, index) => <button key={title} type="button" className="button secondary"
          aria-current={index === chapter ? 'step' : undefined} onClick={() => showChapter(index)}>{title}</button>)}
      </nav>
      <section className="tutorial-chapter" aria-labelledby={headingId}>
        <h3 id={headingId} ref={heading} tabIndex={-1}>{active.title}</h3>
        {active.content}
        {next && <button className="button secondary tutorial-next" onClick={() => showChapter(chapter + 1)}>
          Next up · {next.title}<ChevronRight size={16} aria-hidden="true" />
        </button>}
      </section>
    </div>
  </Modal>;
}
