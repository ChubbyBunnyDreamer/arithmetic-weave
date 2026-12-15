import { useEffect, useId, useRef, useState, type Ref, type ReactNode } from 'react';
import { ChevronDown, X } from 'lucide-react';

export function IconButton({ label, children, onClick, disabled, active, className = '', dataTutorialTarget }: { label: string; children: ReactNode; onClick?: () => void; disabled?: boolean; active?: boolean; className?: string; dataTutorialTarget?: string }) {
  return <button type="button" data-tutorial-target={dataTutorialTarget} className={`icon-button ${active ? 'active' : ''} ${className}`} aria-label={label} aria-pressed={active === undefined ? undefined : active} title={label} onClick={onClick} disabled={disabled}>{children}</button>;
}

type DraftProps = {
  label: string; value: string; onCommit: (value: string) => void;
  validate?: (value: string) => string; validateOnChange?: boolean; maxLength?: number; className?: string;
  inputMode?: 'numeric' | 'decimal'; inputRef?: Ref<HTMLInputElement>;
};

export function DraftInput({ label, value, onCommit, validate, validateOnChange, maxLength, className, inputMode, inputRef }: DraftProps) {
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState('');
  const errorId = useId();
  useEffect(() => { setDraft(value); setError(''); }, [value]);

  function parse(raw: string) {
    const text = raw.trim();
    const next = validate ? validate(text) : text;
    if (!next) throw new Error(`Enter a ${label.toLowerCase()}.`);
    return next;
  }

  function apply() {
    try {
      const next = parse(draft);
      if (next !== value) onCommit(next);
      setDraft(next);
      setError('');
    } catch (reason) { setError((reason as Error).message); }
  }

  return <><input ref={inputRef} data-draft="" aria-label={label} className={className} value={draft}
    inputMode={inputMode} maxLength={maxLength} aria-invalid={!!error} aria-describedby={error ? errorId : undefined}
    onChange={event => {
      const next = event.target.value;
      setDraft(next);
      setError('');
      if (validateOnChange && next.trim()) {
        try { parse(next); } catch (reason) { setError((reason as Error).message); }
      }
    }} onBlur={apply}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === 'Enter') { event.preventDefault(); apply(); }
      if (event.key === 'Escape' && (draft !== value || error)) {
        event.preventDefault(); event.stopPropagation(); setDraft(value); setError('');
      }
    }} />{error && <small id={errorId} role="alert" className="draft-error">{error}</small>}</>;
}

export function Range({ label, value, min, max, step = 0.01, suffix = '', onChange, begin, end }: { label: string; value: number; min: number; max: number; step?: number; suffix?: string; onChange: (n: number) => void; begin: () => void; end: () => void }) {
  const id = useId();
  const factor = suffix === '%' ? 100 : 1;
  const display = (n: number) => String(Number((n * factor).toFixed(6)));
  function validate(raw: string) {
    const n = Number(raw), ticks = (n / factor - min) / step;
    if (!raw || !Number.isFinite(n) || n < Number(display(min)) || n > Number(display(max)))
      throw new Error(`Enter ${display(min)}–${display(max)}${suffix}.`);
    if (Math.abs(ticks - Math.round(ticks)) > 1e-6)
      throw new Error(`Use steps of ${display(step)}${suffix} starting at ${display(min)}.`);
    return String(n);
  }
  return <div className="range-field">
    <div className="field-label"><label htmlFor={id}>{label}</label><span className="range-entry"><DraftInput label={`${label} value${suffix ? ' (' + suffix.trim() + ')' : ''}`} value={display(value)} inputMode="decimal" validate={raw => raw === display(value) ? raw : validate(raw)} onCommit={raw => onChange(Number(raw) / factor)} /><span aria-hidden="true">{suffix}</span></span></div>
    <input id={id} type="range" min={min} max={max} step={step} value={value} style={{ '--range-progress': `${(value - min) / (max - min) * 100}%` } as React.CSSProperties}
      onPointerDown={begin} onPointerUp={end} onPointerCancel={end} onBlur={end}
      onKeyDown={e => { if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) begin(); }} onKeyUp={end}
      onChange={e => onChange(Number(e.target.value))} />
  </div>;
}

export function Select<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void }) {
  const id = useId();
  return <div className="select-field"><label htmlFor={id}>{label}</label><div className="select-wrap"><select id={id} value={value} onChange={e => onChange(e.target.value as T)}>{options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select><ChevronDown size={14} aria-hidden="true" /></div></div>;
}

export function Toggle({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return <label className="toggle-field"><span>{label}{hint && <small>{hint}</small>}</span><input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} /><span className="switch" aria-hidden="true" /></label>;
}

export function Section({ title, icon, children, open = true, badge, dataTutorialTarget }: { title: string; icon: ReactNode; children: ReactNode; open?: boolean; badge?: ReactNode; dataTutorialTarget?: string }) {
  return <details className="control-section" open={open} data-tutorial-target={dataTutorialTarget}><summary><span>{icon}{title}</span><span className="section-end">{badge}<ChevronDown size={14} /></span></summary><div className="section-body">{children}</div></details>;
}

export function Modal({ title, subtitle, children, onClose, wide = false }: { title: string; subtitle?: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId();
  useEffect(() => { const el = ref.current!; el.showModal(); return () => { el.close(); }; }, []);
  return <dialog ref={ref} className={`modal ${wide ? 'wide' : ''}`} aria-labelledby={id} onCancel={e => { e.preventDefault(); onClose(); }} onClick={e => { if (e.target === e.currentTarget) { const r = e.currentTarget.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) onClose(); } }}>
    <div className="modal-heading"><div><p className="eyebrow">ARITHMETIC WEAVE</p><h2 id={id}>{title}</h2>{subtitle && <p>{subtitle}</p>}</div><IconButton label="Close dialog" onClick={onClose}><X size={20} /></IconButton></div>{children}
  </dialog>;
}
