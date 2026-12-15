import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { CircleHelp, SkipForward } from 'lucide-react';

export type GuidedTutorialStep = {
  target?: string;
  title: string;
  body: string;
  action?: string;
  mobileOnly?: boolean;
  desktopOnly?: boolean;
  prepareOnSkip?: boolean;
};

type Rect = { top: number; left: number; width: number; height: number };

const cardWidth = 360;
const cardHeight = 280;
const viewportMargin = 18;
const spotlightPadding = 10;

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

export default function GuidedTutorial({ steps, onFinish }: {
  steps: GuidedTutorialStep[];
  onFinish: () => void;
}) {
  const [stepIndex, setStepIndex] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [isMobile, setIsMobile] = useState(() => window.matchMedia('(max-width:700px)').matches);
  const headingId = useId();
  const card = useRef<HTMLElement | null>(null);
  const preparingSkip = useRef(false);
  const visibleSteps = useMemo(() => steps.filter(step =>
    isMobile ? !step.desktopOnly : !step.mobileOnly), [isMobile, steps]);
  const step = visibleSteps[stepIndex];

  const advance = useCallback(() => {
    setStepIndex(index => index + 1 >= visibleSteps.length ? -1 : index + 1);
  }, [visibleSteps.length]);

  useEffect(() => {
    if (stepIndex < 0) onFinish();
  }, [stepIndex, onFinish]);

  useEffect(() => {
    const query = window.matchMedia('(max-width:700px)');
    const update = () => setIsMobile(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    if (stepIndex < 0 || !step) return;
    setRect(null);
    if (!step.target) {
      const frame = requestAnimationFrame(() => setRect(null));
      return () => cancelAnimationFrame(frame);
    }
    let stopped = false;
    const measure = () => {
      if (stopped) return;
      const element = document.querySelector<HTMLElement>(`[data-tutorial-target="${step.target}"]`);
      if (!element) return;
      const bounds = element.getBoundingClientRect();
      if (!bounds.width && !bounds.height) return;
      setRect({
        top: bounds.top,
        left: bounds.left,
        width: bounds.width,
        height: bounds.height,
      });
    };
    const element = document.querySelector<HTMLElement>(`[data-tutorial-target="${step.target}"]`);
    // Jump rather than smooth-scroll: the card must never appear before its
    // spotlight, including when the target starts below the viewport.
    element?.scrollIntoView({ block: 'center', behavior: 'auto' });
    measure();
    const frames = [50, 150, 300, 550, 850].map(delay => window.setTimeout(measure, delay));
    const frame = requestAnimationFrame(measure);
    window.addEventListener('resize', measure);
    document.addEventListener('scroll', measure, true);
    const observer = new ResizeObserver(measure);
    if (element) observer.observe(element);
    observer.observe(document.documentElement);
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      frames.forEach(clearTimeout);
      window.removeEventListener('resize', measure);
      document.removeEventListener('scroll', measure, true);
      observer.disconnect();
    };
  }, [step, stepIndex]);

  useEffect(() => {
    if (stepIndex < 0) return;
    card.current?.focus();
  }, [stepIndex]);

  useEffect(() => {
    if (stepIndex < 0 || !step?.target) return;
    const onClick = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      const element = target?.closest<HTMLElement>('[data-tutorial-target]');
      if (element?.dataset.tutorialTarget === step.target) {
        if (preparingSkip.current) return;
        // Export would enter the browser top layer and make the final tutorial
        // card unreachable. Introduce the control here; the user opens it after
        // the walkthrough without the overlay competing with the modal.
        if (step.target === 'export') event.stopPropagation();
        advance();
      }
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [advance, step, stepIndex]);

  useEffect(() => {
    if (stepIndex < 0) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setStepIndex(-1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [stepIndex]);

  const skipStep = () => {
    if (step.prepareOnSkip && step.target) {
      const element = document.querySelector<HTMLElement>(`[data-tutorial-target="${step.target}"]`);
      if (element) {
        // Skipping a visibility-gating step must not strand later steps on a
        // hidden panel. Perform only the UI preparation, then continue.
        preparingSkip.current = true;
        element.click();
        preparingSkip.current = false;
      }
    }
    advance();
  };

  if (stepIndex < 0 || !step) return null;

  const cut: { top: number; left: number; right: number; bottom: number; width: number } | null = rect && {
    top: clamp(rect.top - spotlightPadding, 0, window.innerHeight),
    left: clamp(rect.left - spotlightPadding, 0, window.innerWidth),
    width: rect.width,
    right: clamp(rect.left + rect.width + spotlightPadding, 0, window.innerWidth),
    bottom: clamp(rect.top + rect.height + spotlightPadding, 0, window.innerHeight),
  };
  const blocks = cut ? [
    { top: 0, left: 0, width: '100vw', height: `${Math.max(0, cut.top)}px` },
    { top: cut.top, left: 0, width: `${Math.max(0, cut.left)}px`, height: `${cut.bottom - cut.top}px` },
    { top: cut.top, left: cut.right, width: `${Math.max(0, window.innerWidth - cut.right)}px`, height: `${cut.bottom - cut.top}px` },
    { top: cut.bottom, left: 0, width: '100vw', height: `${Math.max(0, window.innerHeight - cut.bottom)}px` },
  ] : [{ top: 0, left: 0, width: '100vw', height: '100vh' }];

  let cardLeft: number, cardTop: number;
  if (!cut) {
    cardLeft = (window.innerWidth - Math.min(cardWidth, window.innerWidth - 32)) / 2;
    cardTop = (window.innerHeight - cardHeight) / 2;
  } else if (cut.width > window.innerWidth * 0.65) {
    cardLeft = (window.innerWidth - Math.min(cardWidth, window.innerWidth - 32)) / 2;
    cardTop = cut.bottom + 18 + cardHeight > window.innerHeight
      ? Math.max(viewportMargin, cut.top - cardHeight - 18)
      : cut.bottom + 18;
  } else {
    if (cut.right + cardWidth + 18 <= window.innerWidth) cardLeft = cut.right + 18;
    else cardLeft = Math.max(viewportMargin, cut.left - cardWidth - 18);
    const overlapsHorizontally = cardLeft < cut.right && cardLeft + cardWidth > cut.left;
    if (overlapsHorizontally) {
      // On a narrow viewport the card may need to sit above or below the
      // spotlight. Choose the side that does not cover the highlighted control.
      if (cut.bottom + 18 + cardHeight <= window.innerHeight) cardTop = cut.bottom + 18;
      else cardTop = Math.max(viewportMargin, cut.top - cardHeight - 18);
    } else {
      cardTop = clamp(cut.top, viewportMargin, window.innerHeight - cardHeight - viewportMargin);
    }
  }
  cardLeft = clamp(cardLeft, viewportMargin, Math.max(viewportMargin, window.innerWidth - cardWidth - viewportMargin));
  cardTop = clamp(cardTop, viewportMargin, Math.max(viewportMargin, window.innerHeight - cardHeight - viewportMargin));

  return <div className="guided-tutorial" role="dialog" aria-modal="true" aria-labelledby={headingId}>
    {blocks.map((block, index) => <div key={index} className="guided-tutorial-backdrop" style={block as React.CSSProperties} />)}
    {cut && <div className="guided-tutorial-spotlight" style={{
      top: cut.top, left: cut.left, width: cut.right - cut.left, height: cut.bottom - cut.top,
    }} />}
    <section className="guided-tutorial-card" ref={card} tabIndex={-1} aria-labelledby={headingId} style={{ left: cardLeft, top: cardTop }}>
      <div className="guided-tutorial-heading">
        <CircleHelp size={17} aria-hidden="true" />
        <span>Step {stepIndex + 1} of {visibleSteps.length}</span>
      </div>
      <h3 id={headingId}>{step.title}</h3>
      <p>{step.body}</p>
      {step.action && <p className="guided-tutorial-action"><SkipForward size={14} aria-hidden="true" /> {step.action}</p>}
      <div className="guided-tutorial-actions">
        <button type="button" className="button subtle" onClick={() => setStepIndex(-1)}>Skip tutorial</button>
        <button type="button" className="button secondary" onClick={skipStep}>Skip step</button>
        {step.target
          ? <span className="guided-tutorial-wait" aria-live="polite">Click the highlighted control</span>
          : <button type="button" className="button primary" onClick={() => setStepIndex(-1)}>Finish</button>}
      </div>
    </section>
  </div>;
}
