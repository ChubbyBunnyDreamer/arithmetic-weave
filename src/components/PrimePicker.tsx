import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ChevronsLeft, ChevronLeft, ChevronRight } from 'lucide-react';
import { DraftInput, IconButton } from './Controls';
import { nextPrime, primePage, primeValue, uint64 } from '../lib/primes';

const pageSize = 12;
const pageLimit = 100;
const smallPrimes = ['2', '3', '5', '7', '11', '13', '17', '19', '23', '29', '31', '37', '41'];

type PrimeResults = { minimum: bigint; page: number; primes: string[]; hasNext: boolean };
type PrimeCache = { minimum: bigint; primes: string[]; complete: boolean };

export default function PrimePicker({ value, onChange }: { value: string; onChange: (prime: string) => void }) {
  const primeInput = useRef<HTMLInputElement>(null);
  const [choice, setChoice] = useState(0);
  const [stepError, setStepError] = useState('');
  const [minimumDraft, setMinimumDraft] = useState('');
  const [minimumError, setMinimumError] = useState('');
  const [pageDraft, setPageDraft] = useState('1');
  const [pageError, setPageError] = useState('');
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<PrimeResults>({
    minimum: 2n, page: 1, primes: smallPrimes.slice(0, pageSize), hasNext: true,
  });
  const cache = useRef<PrimeCache>({ minimum: 2n, primes: smallPrimes, complete: false });
  const request = useRef<AbortController | null>(null);
  const minimumErrorId = useId(), pageErrorId = useId();
  useEffect(() => () => request.current?.abort(), []);

  function choose(prime: string) {
    setChoice(n => n + 1);
    setStepError('');
    if (prime !== value) onChange(prime);
  }

  function advance(direction: number) {
    let start: bigint;
    try { start = uint64(primeInput.current?.value.trim(), 'Prime'); }
    catch { return; } // The draft input displays the validation error on blur.
    const prime = nextPrime(start, direction);
    if (prime === null) setStepError('No further prime in the supported 64-bit range.');
    else choose(prime.toString());
  }

  async function loadPage(minimum: bigint, page: number) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setPageError('');

    try {
      const current = cache.current.minimum === minimum ? cache.current : {
        minimum, primes: minimum === 2n ? smallPrimes : [], complete: false,
      };
      const end = page * pageSize;
      const needed = end + Number(page < pageLimit) - current.primes.length;
      if (needed > 0 && !current.complete) {
        const after = current.primes.length ? BigInt(current.primes.at(-1)!) : minimum - 1n;
        const found = await primePage(after, needed, controller.signal);
        if (controller.signal.aborted) return;
        current.primes = [...current.primes, ...found];
        current.complete = found.length < needed;
      }

      cache.current = current;
      const primes = current.primes.slice(end - pageSize, end);
      if (page > 1 && !primes.length) {
        setPageError('This page is beyond the available primes.');
        return;
      }
      setResults({ minimum, page, primes, hasNext: page < pageLimit && current.primes.length > end });
      setPageDraft(String(page));
    } catch (reason) {
      if (!controller.signal.aborted) setPageError((reason as Error).message);
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  function applyMinimum(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const minimum = uint64(minimumDraft.trim() || '2', 'Start at');
      setMinimumError('');
      void loadPage(minimum < 2n ? 2n : minimum, 1);
    } catch (reason) { setMinimumError((reason as Error).message); }
  }

  function jumpToPage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const raw = pageDraft.trim();
    const page = Number(raw);
    if (!/^\d+$/.test(raw) || page < 1 || page > pageLimit) {
      setPageError(`Enter a page from 1 to ${pageLimit}.`);
      return;
    }
    void loadPage(results.minimum, page);
  }

  return <div className="prime-control">
    <div className="field-label"><span>Prime number</span><span className="tiny-note">Exact · unsigned 64-bit</span></div>
    <div className={`prime-entry${value.length > 14 ? ' long-prime-entry' : ''}`} onInput={() => setStepError('')}>
      <IconButton label="Previous prime" onClick={() => advance(-1)}><ChevronLeft size={16} /></IconButton>
      <label><span className="visually-hidden">Prime value</span><DraftInput key={choice} inputRef={primeInput} inputMode="numeric"
        label="Prime value" value={value} validate={raw => primeValue(raw).toString()} validateOnChange
        onCommit={prime => { setStepError(''); onChange(prime); }} /></label>
      <IconButton label="Next prime" onClick={() => advance(1)}><ChevronRight size={16} /></IconButton>
    </div>
    {stepError && <p className="draft-error" role="alert">{stepError}</p>}

    <form className="prime-filter" onSubmit={applyMinimum}>
      <label><span>Start at</span><input value={minimumDraft} inputMode="numeric" placeholder="2"
        aria-invalid={!!minimumError} aria-describedby={minimumError ? minimumErrorId : undefined}
        onChange={event => { setMinimumDraft(event.target.value); setMinimumError(''); }} /></label>
      <button className="button secondary" type="submit">Filter</button>
      <button className="button secondary" type="button" disabled={!minimumDraft && results.minimum === 2n && !busy}
        onClick={() => { setMinimumDraft(''); setMinimumError(''); void loadPage(2n, 1); }}>Clear filter</button>
      {minimumError && <p id={minimumErrorId} className="draft-error" role="alert">{minimumError}</p>}
    </form>

    <div role="status" className="prime-page-status">
      {busy ? 'Finding primes…' : results.primes.length ? `Page ${results.page}` : 'No primes at or above this value.'}
    </div>
    {results.primes.length > 0 && <div className="prime-picker"
      style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, max(3rem, ${results.primes.at(-1)!.length + 2}ch)), 1fr))` }}
      role="group" aria-label="Prime number" aria-busy={busy}>
      {results.primes.map(prime => <button key={prime} type="button" className={value === prime ? 'selected' : ''}
        aria-pressed={value === prime} disabled={busy} onClick={() => choose(prime)}>{prime}</button>)}
    </div>}
    <form className="prime-pagination" aria-label="Prime pages" onSubmit={jumpToPage}>
      <div className="prime-page-actions">
        <IconButton label="First page" disabled={busy || results.page === 1} onClick={() => void loadPage(results.minimum, 1)}><ChevronsLeft size={16} /></IconButton>
        <IconButton label="Previous page" disabled={busy || results.page === 1} onClick={() => void loadPage(results.minimum, results.page - 1)}><ChevronLeft size={16} /></IconButton>
        <IconButton label="Next page" disabled={busy || !results.hasNext} onClick={() => void loadPage(results.minimum, results.page + 1)}><ChevronRight size={16} /></IconButton>
      </div>
      <div className="prime-page-jump">
        <label><span>Page</span><input value={pageDraft} inputMode="numeric" disabled={busy} aria-invalid={!!pageError}
          aria-describedby={pageError ? pageErrorId : undefined}
          onChange={event => { setPageDraft(event.target.value); setPageError(''); }} /></label>
        <button className="button secondary" type="submit" disabled={busy}>Go</button>
      </div>
      {pageError && <p id={pageErrorId} className="draft-error" role="alert">{pageError}</p>}
    </form>
  </div>;
}
