import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronLeft, ChevronRight, Copy, Eye, EyeOff, LockKeyhole, Plus, Sparkles, Trash2, UnlockKeyhole, Waves } from 'lucide-react';
import { DraftInput, IconButton, Modal, Range, Select, Toggle } from './Controls';
import { AUTOMATON_RULES, COMBINATIONS, createSource, createTransform, LATTICE_SIZES, parameterRange, SOURCES, title, TRANSFORMS, type Animation, type Relation, type SourceRelation } from '../lib/relations';
import { uint64 } from '../lib/primes';
import PrimePicker from './PrimePicker';

function DecimalField({ label, value, onChange, positive = false }: { label: string; value: string; onChange: (v: string) => void; positive?: boolean }) {
  return <label className="decimal-field"><span>{label}</span><DraftInput label={label} inputMode="numeric" value={value}
    validate={raw => {
      const n = uint64(raw, label);
      if (positive && !n) throw new Error('Step must be positive.');
      return n.toString();
    }} onCommit={onChange} /></label>;
}

export default function RelationEditor({ relations, onChange, notices, begin, end, detail }: { relations: Relation[]; onChange: (r: Relation[]) => void; notices: Record<string, string>; begin: () => void; end: () => void; detail: number }) {
  const [selected, setSelected] = useState(relations[0]?.id || ''), [picker, setPicker] = useState(false), [page, setPage] = useState(0);
  const patch = (id: string, changes: Partial<Relation>) => onChange(relations.map(r => r.id === id ? { ...r, ...changes } as Relation : r));
  const switchSource = (relation: SourceRelation, source: SourceRelation['source']) => {
    const fresh = createSource(source, relation.id);
    onChange(relations.map(r => r.id !== relation.id ? r : fresh.source === 'automaton'
      ? { ...relation, name: fresh.name, source: fresh.source, mode: fresh.mode, automaton: fresh.automaton }
      : { ...relation, name: fresh.name, source: fresh.source, automaton: undefined }));
  };
  const add = (relation: Relation) => { onChange([...relations, relation]); setSelected(relation.id); setPage(Math.floor(relations.length / 12)); setPicker(false); };
  const move = (index: number, direction: number) => { const list = [...relations], next = index + direction; if (next < 0 || next >= list.length) return; [list[index], list[next]] = [list[next], list[index]]; onChange(list); setPage(Math.floor(next / 12)); };
  useEffect(() => { if (page * 12 >= relations.length && page > 0) setPage(Math.max(0, Math.ceil(relations.length / 12) - 1)); }, [page, relations.length]);
  const param = (r: Relation, key: string, label: string, animate = true) => {
    const [min, max, step] = parameterRange(r, key), animation = r.animations[key];
    const updateAnimation = (changes: Partial<Animation>) => patch(r.id, { animations: { ...r.animations, [key]: { ...(animation ?? { enabled: true, amplitude: (max - min) * 0.15, period: 12, phase: 0 }), ...changes } } });
    return <div className="relation-param" key={key}><div className="animated-slider"><Range label={label} value={(r as unknown as Record<string, number>)[key]} min={min} max={max} step={step} onChange={v => patch(r.id, { [key]: v })} begin={begin} end={end} />{animate && <IconButton label={`Animate ${label}`} active={!!animation?.enabled} onClick={() => updateAnimation({ enabled: !animation?.enabled })}><Waves size={15} /></IconButton>}</div>
      {animation?.enabled && <details className="animation-settings"><summary>Motion settings <ChevronDown size={12} /></summary><Range label={`${label} amplitude`} value={animation.amplitude} min={0} max={Math.min(360, max - min)} step={step} begin={begin} end={end} onChange={amplitude => updateAnimation({ amplitude })} /><Range label={`${label} period`} value={animation.period} min={0.5} max={120} step={0.5} suffix=" s" begin={begin} end={end} onChange={period => updateAnimation({ period })} /><Range label={`${label} animation phase`} value={animation.phase} min={0} max={1} step={0.01} begin={begin} end={end} onChange={phase => updateAnimation({ phase })} /></details>}
    </div>;
  };
  const firstSource = relations.find(r => r.enabled && r.kind === 'source')?.id;
  return <div className="relation-editor"><p className="relation-intro">Build a recipe, one relation at a time. Each step works on the result above it.</p>
    {relations.length > 12 && <div className="list-pagination"><IconButton label="Previous relations" disabled={!page} onClick={() => setPage(page - 1)}><ChevronLeft size={14} /></IconButton><span>{page * 12 + 1}–{Math.min(relations.length, (page + 1) * 12)} of {relations.length}</span><IconButton label="Next relations" disabled={(page + 1) * 12 >= relations.length} onClick={() => setPage(page + 1)}><ChevronRight size={14} /></IconButton></div>}
    <div className="relation-list">{relations.slice(page * 12, (page + 1) * 12).map((r, localIndex) => {
      const index = page * 12 + localIndex, expanded = selected === r.id;
      return <div key={r.id} className={`relation-card ${expanded ? 'expanded' : ''} ${r.enabled ? '' : 'disabled-relation'}`} data-relation-id={r.id}>
        <div className="relation-card-heading"><button className="relation-heading-button" aria-expanded={expanded} onClick={() => setSelected(expanded ? '' : r.id)}><span className="relation-kind">{r.kind === 'source' ? 'FIELD' : 'MODIFY'}</span><strong>{r.name}</strong><small>{r.kind === 'source' ? `${r.id === firstSource ? 'Base' : title(r.combine)}${['wave', 'noise'].includes(r.source) ? '' : ` · p ${r.prime}`}` : title(r.transform)}</small></button><div><IconButton label={`${r.enabled ? 'Disable' : 'Enable'} relation ${index + 1}`} onClick={() => patch(r.id, { enabled: !r.enabled })}>{r.enabled ? <Eye size={13} /> : <EyeOff size={13} />}</IconButton><IconButton label={`${r.locked ? 'Unlock' : 'Lock'} relation ${index + 1}`} active={r.locked} onClick={() => patch(r.id, { locked: !r.locked })}>{r.locked ? <LockKeyhole size={12} /> : <UnlockKeyhole size={12} />}</IconButton></div></div>
        {expanded && <div className="relation-card-body"><label className="decimal-field"><span>Relation name</span><DraftInput label="Relation name" value={r.name} maxLength={80} onCommit={name => patch(r.id, { name })} /></label>
          {r.kind === 'source' ? <>
            <Select label="Source type" value={r.source} options={SOURCES.map(s => ({ value: s.value, label: s.label }))} onChange={source => switchSource(r, source)} />
            {r.id !== firstSource && <><Select label="Combine with previous" value={r.combine} options={COMBINATIONS.map(value => ({ value, label: title(value) }))} onChange={combine => patch(r.id, { combine })} />{param(r, 'amount', 'Strength')}</>}
            {!['wave', 'noise'].includes(r.source) && <PrimePicker value={r.prime} onChange={prime => patch(r.id, { prime })} />}
            {['binomial', 'integer'].includes(r.source) && <Select label="Pattern source" value={r.mode} onChange={mode => patch(r.id, { mode })} options={[{ value: 'valuation', label: 'Prime multiplicity' }, { value: 'residue', label: 'Modular residues' }]} />}
            {r.source === 'automaton' ? <>
              <Select label="Rule" value={r.automaton.rule} options={[...AUTOMATON_RULES]} onChange={rule => patch(r.id, { automaton: { ...r.automaton, rule } })} />
              <Select label="Lattice size" value={String(r.automaton.size)} options={LATTICE_SIZES.map(size => ({ value: String(size), label: `${size} × ${size}` }))}
                onChange={value => {
                  const size = LATTICE_SIZES.find(option => String(option) === value);
                  if (size) patch(r.id, { automaton: { ...r.automaton, size } });
                }} />
              <Range label="Starting density" value={r.automaton.density / 100} min={0.01} max={0.5} step={0.01} suffix="%" begin={begin} end={end}
                onChange={density => patch(r.id, { automaton: { ...r.automaton, density: Math.round(density * 100) } })} />
            </> : <>
              <Select label="Input axis" value={r.axis} options={[{ value: 'x', label: 'Horizontal · x' }, { value: 'y', label: 'Vertical · y' }, { value: 'sum', label: 'Diagonal · x + y' }]} onChange={axis => patch(r.id, { axis })} />
              {!['wave', 'noise'].includes(r.source) && <div className="domain-fields"><DecimalField label="Offset" value={r.offset} onChange={offset => patch(r.id, { offset })} /><DecimalField label="Step" value={r.step} positive onChange={step => patch(r.id, { step })} /></div>}
            </>}
            {r.source === 'wave' && <Select label="Wave shape" value={r.wave} options={[{ value: 'sine', label: 'Sine' }, { value: 'cosine', label: 'Cosine' }]} onChange={wave => patch(r.id, { wave })} />}
            {['wave', 'noise'].includes(r.source) && <>{param(r, 'frequency', 'Frequency')}{param(r, 'phase', 'Phase')}</>}
            {notices[r.id] && <div className="relation-notice"><p>{notices[r.id]}</p>{r.source !== 'automaton' &&
              <button onClick={() => patch(r.id, { offset: (BigInt(r.prime) > BigInt(detail) ? BigInt(r.prime) - BigInt(detail) : 0n).toString(), step: '1' })}>Use prime-sized domain</button>}</div>}
          </> : <>
            <Select label="Transform type" value={r.transform} options={TRANSFORMS.map(value => ({ value, label: title(value) }))} onChange={transform => { const fresh = createTransform(transform, r.id); patch(r.id, { ...fresh, enabled: r.enabled, locked: r.locked }); }} />
            {param(r, 'value', ({ invert: 'Inversion', contrast: 'Field contrast', quantize: 'Levels', threshold: 'Threshold', translate: 'Horizontal shift', rotate: 'Field rotation', scale: 'Field scale', mirror: 'Reflection', repeat: 'Repeats', twist: 'Field twist' })[r.transform], !['quantize', 'repeat', 'mirror'].includes(r.transform))}
            {r.transform === 'translate' && param(r, 'secondary', 'Vertical shift')}
            {notices[r.id] && <p className="relation-notice">{notices[r.id]}</p>}
          </>}
          <div className="relation-actions"><IconButton label={`Move relation ${index + 1} up`} disabled={!index} onClick={() => move(index, -1)}><ArrowUp size={14} /></IconButton><IconButton label={`Move relation ${index + 1} down`} disabled={index === relations.length - 1} onClick={() => move(index, 1)}><ArrowDown size={14} /></IconButton><IconButton label={`Duplicate relation ${index + 1}`} onClick={() => { const copy = { ...structuredClone(r), id: crypto.randomUUID(), name: `${r.name.slice(0, 74)} copy` }; onChange([...relations.slice(0, index + 1), copy, ...relations.slice(index + 1)]); setSelected(copy.id); setPage(Math.floor((index + 1) / 12)); }}><Copy size={14} /></IconButton><IconButton label={`Delete relation ${index + 1}`} onClick={() => onChange(relations.filter(item => item.id !== r.id))}><Trash2 size={14} /></IconButton></div>
        </div>}
      </div>;
    })}</div>
    {!relations.length && <p className="panel-hint">Your recipe is empty. Add a source to begin.</p>}
    <button className="button primary full add-relation" onClick={() => setPicker(true)}><Plus size={16} /> Add relation</button>
    {picker && <Modal title="What comes next?" subtitle="Add a new field or reshape everything before this step." onClose={() => setPicker(false)} wide><h3 className="picker-subtitle">Mathematical sources</h3><div className="relation-picker-grid">{SOURCES.map(s => <button key={s.value} onClick={() => add(createSource(s.value))}><span><Plus size={17} /><strong>{s.label}</strong></span><p>{s.description}</p></button>)}</div><h3 className="picker-subtitle">Transform the result</h3><div className="transform-picker">{TRANSFORMS.map(t => <button className="button secondary" key={t} onClick={() => add(createTransform(t))}><Sparkles size={13} />{title(t)}</button>)}</div></Modal>}
  </div>;
}
