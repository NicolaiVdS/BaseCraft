// The long operations that run, in the status bar (exports, copies, compact, queries…): what runs and on what, a bar, the numbers done
// (of the total once it is known: a moving bar with the number done until then), and Cancel where the operation can be undone.
// A job shows after SHOW_AFTER_MS, so that a short one does not flash; one with its own dialog (blocking) shows there, with the same bar and numbers.
// Esc held (key repeat) outside an editor cancels what can be cancelled, as in Access. Screen readers hear the start, 25, 50, 75 % and the end.
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isBoxed, type ExportJob, type JobKind } from '../../shared/exchange';
import { localeInfo } from '../../shared/locale-format';
import { api } from '../bridge';
import { fileName } from '../import-text/wizard-model';
import { onBoxEscape } from './job-gate';
import { canCancel, line, useJobs } from './jobs-store';
export { exportBlocking } from './job-gate';
export { canCancel, useJobs };

export const SHOW_AFTER_MS = 500;
/** The text of each kind (written out, so that the catalogue's unused-key check sees them). */
const KIND_TEXT: Record<Exclude<JobKind, 'export'>, string> = {
  accdb: 'exchange.jobs.accdb', import: 'exchange.jobs.import', migrate: 'exchange.jobs.migrate', split: 'exchange.jobs.split', compact: 'exchange.jobs.compact', repair: 'exchange.jobs.repair',
  backup: 'exchange.jobs.backup', saveAs: 'exchange.jobs.saveAs', copyObjects: 'exchange.jobs.copyObjects', actionQuery: 'exchange.jobs.actionQuery',
  structure: 'exchange.jobs.structure', open: 'exchange.jobs.open', refreshLinks: 'exchange.jobs.refreshLinks', serve: 'exchange.jobs.serve', print: 'exchange.jobs.print', query: 'exchange.jobs.query', read: 'exchange.jobs.read', write: 'exchange.jobs.write',
};
/** A dialog on screen (the modal layer of the shell, or a native dialog element). */
export const DIALOG_OPEN = '[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open]';

export const useExportBlocking = (): boolean => useJobs().some(isBoxed);
/** The number format of the region (the same separators as the datasheet). */
export function useNumberFormat(): Intl.NumberFormat {
  const [locale, setLocale] = useState<string | undefined>();
  useEffect(() => { void api.app.getSettings().then((s) => setLocale(localeInfo(s.region).locale)).catch(() => {}); }, []);
  return new Intl.NumberFormat(locale);
}
/** What runs and on what: « Exportation de « Commandes » vers commandes.csv » for an export, the kind's text and the object for the others. */
const jobLabel = (j: ExportJob, t: (k: string, o?: Record<string, string>) => string): string =>
  (j.kind === undefined || j.kind === 'export' ? t('exchange.running', { object: j.object, file: fileName(j.file) }) : tidy(t(KIND_TEXT[j.kind], { object: j.object })));
/** A text with no object left (an unnamed SQL query): the doubled spaces and a colon at the end go. */
const tidy = (s: string): string => s.replace(/\s+/g, ' ').replace(/\s*[:：]\s*$/, '').trim();
/** The label in pieces, each language's sentence kept as it is: the verb, the object and the file name. When the line is too short the file name gives way first, then the verb,
 *  and the object last (it is what tells the work: `ellipsis` on each, with the shrink weights of the CSS). */
const MARK_OBJECT = '', MARK_FILE = '';
type Piece = { cls: 'lead' | 'obj' | 'file'; text: string };
function labelParts(j: ExportJob, t: (k: string, o?: Record<string, string>) => string): Piece[] {
  const exporting = j.kind === undefined || j.kind === 'export';
  if (!exporting && j.object === '') return [{ cls: 'lead', text: jobLabel(j, t) }];   // no object: the text alone (tidy)
  const s = exporting ? t('exchange.running', { object: MARK_OBJECT, file: MARK_FILE }) : t(KIND_TEXT[j.kind as Exclude<JobKind, 'export'>], { object: MARK_OBJECT });
  const out: Piece[] = [];
  for (const part of s.split(/([])/)) {
    if (part === MARK_OBJECT) out.push({ cls: 'obj', text: j.object });
    else if (part === MARK_FILE) out.push({ cls: 'file', text: fileName(j.file) });
    else if (part !== '') out.push({ cls: 'lead', text: part });
  }
  return out;
}
const percentOf = (j: ExportJob): number | null => (j.total ? Math.min(100, Math.floor((100 * j.done) / j.total)) : null);

/** A job that takes the window shows its line after this long (the window takes nothing from the start); the others after SHOW_AFTER_MS. */
export const BOX_AFTER_MS = 300;
const delayOf = (j: ExportJob): number => (isBoxed(j) ? BOX_AFTER_MS : SHOW_AFTER_MS);
const clock = (ms: number): string => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 3600) ? `${Math.floor(s / 3600)}:` : ''}${String(Math.floor(s / 60) % 60).padStart(Math.floor(s / 3600) ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`; };
export const JOB_BLINK = 'bc-job-blink';
/** The clock of the line and of the veil: it ticks every `every` ms, and at the moment a job reaches its delay (the line and the veil come at it, not at the next tick). */
function useNow(jobs: ExportJob[], every: number): number {
  const [now, setNow] = useState(Date.now());
  const ids = jobs.map((j) => j.id).join();
  useEffect(() => {
    if (!jobs.length) return;
    const tick = () => setNow(Date.now());
    tick();
    const due = jobs.map((j) => j.started + delayOf(j) - Date.now()).filter((d) => d > 0);
    const wake = due.length ? setTimeout(tick, Math.min(...due) + 1) : undefined;
    const id = setInterval(tick, every);
    return () => { clearInterval(id); clearTimeout(wake); };
  }, [ids]);
  return now;
}
/** Cancel stops the job the line names, and only that one (the data process's own stop is for one call; the reads of others it cut are sent again by the main process). */
export const cancelJob = (j: ExportJob): void => { if (canCancel(j) && !j.cancelling) void api.exchange.cancelExport(j.id); };

/** ONE line at most, whatever runs: the oldest job still running (it does not jump when another ends), its bar and numbers, and Cancel; with several, their number
 *  between brackets after the name, and the others by name in the tooltip. A job that takes the window (export, Compact…) also shows the time elapsed, takes the focus
 *  to Cancel, and Esc once is that Cancel; a click on the veil makes the line blink once.
 *  A job is declared in the main process: ExportJobs.begin(object, file, { kind, cancellable, cancel }); `kind` names its text (exchange.jobs.*), `object` what it runs on,
 *  `done`/`total` (progress) its numbers, `cancellable` shows the button. This component draws whatever the list holds. */
export function ExportStatus() {
  const { t } = useTranslation();
  const jobs = useJobs();
  const now = useNow(jobs, 250);
  const nf = useNumberFormat();
  const [heard, setHeard] = useState('');
  const [blink, setBlink] = useState(0);
  const seen = useRef(new Map<string, { label: string; step: number }>());
  const lead = useRef<string | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => { const on = () => setBlink((n) => n + 1); window.addEventListener(JOB_BLINK, on); return () => window.removeEventListener(JOB_BLINK, on); }, []);
  const works = jobs.filter((j) => j.blocking !== true).length; // every work, those still waiting too
  const late = jobs.filter((j) => j.blocking !== true && now - j.started >= delayOf(j)).sort((x, y) => x.started - y.started);
  // the line stands for the same job until it ends, then for the oldest left
  const head = late.find(isBoxed) ?? late.find((j) => j.id === lead.current) ?? late[0]; // what takes the window first
  lead.current = head?.id ?? null;
  line.head = head?.id ?? null;
  const label = (j: ExportJob): string => jobLabel(j, t);
  const takes = head !== undefined && isBoxed(head);
  // announcements: the start (once the line shows), then 25, 50 and 75 % of the one shown, then the end
  useEffect(() => {
    const known = new Map(seen.current);
    let said = '';
    if (head) {
      const k = known.get(head.id);
      if (!k) { known.set(head.id, { label: label(head), step: 0 }); said = t('exchange.jobs.started', { label: label(head) }); }
      else {
        const p = percentOf(head);
        const step = p === null ? 0 : p >= 75 ? 3 : p >= 50 ? 2 : p >= 25 ? 1 : 0;
        if (step > k.step) { k.step = step; said = t('exchange.jobs.percent', { label: k.label, percent: nf.format(step * 25) }); }
      }
    }
    for (const [id, k] of known) if (!jobs.some((j) => j.id === id)) { known.delete(id); if (!jobs.length || !said) said = t('exchange.jobs.ended', { label: k.label }); }
    seen.current = known;
    if (said) setHeard(said);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobs, head?.id, head?.done]);
  // a job that takes the window: the focus goes to Cancel, and comes back to where it was at the end; Esc, once, is Cancel
    useEffect(() => {
    if (!takes) return;
    const was = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    cancel.current?.focus();
    return () => { if (was?.isConnected && (!document.activeElement || document.activeElement === document.body || document.activeElement.closest('.export-jobs'))) was.focus(); };
  }, [takes]);
  // Esc held: Cancel for the jobs that can be undone, unless the focus is in an editor (there Esc undoes the edit)
  const spent = useRef(false); // survives the updates of the jobs, which re-register the listener
  const cancellable = !takes && late.some((j) => canCancel(j) && !j.cancelling);
  useEffect(() => {
    if (!cancellable) return;
    // The first press of a hold decides for the whole hold: begun in an editor or under a dialog (which closes on it), its repeats are not for the jobs.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const el = e.target instanceof HTMLElement ? e.target : null;
      if (!e.repeat) spent.current = document.querySelector(DIALOG_OPEN) !== null || (el !== null && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)));
      if (!e.repeat || spent.current || e.defaultPrevented || !head) return;
      cancelJob(head);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [cancellable, head?.id]);
  // the others, each distinct name once with its number
  const others = new Map<string, number>();
  for (const j of jobs) if (j !== head && j.blocking !== true) others.set(label(j), (others.get(label(j)) ?? 0) + 1);
  const same = head ? jobs.filter((j) => j.blocking !== true && label(j) === label(head)).length : 0;
  const tip = head ? [`${label(head)}${same > 1 ? ` (${same})` : ''}`, ...[...others].filter(([n]) => n !== label(head)).map(([n, c]) => (c > 1 ? `${n} (${c})` : n))].join('\n') : '';
  return (
    <>
      <span className="sr-only" role="status" data-testid="export-jobs-live">{heard}</span>
      {head && (
        <div className={`export-jobs${blink ? ' is-blink' : ''}`} data-testid="export-jobs" key={`b${blink}`} aria-busy={takes} title={tip}>
          <span className="export-job" data-testid="export-job">
            <span className="export-job-name" data-testid="export-job-name">{labelParts(head, t).map((p, n) => <span key={n} className={`export-job-${p.cls}`}>{p.text}</span>)}{works > 1 && <span className="export-job-more">{` (${nf.format(works)})`}</span>}</span>
            <progress data-testid="export-job-bar" max={head.total ?? undefined} value={head.total === null ? undefined : head.done} />
            <span data-testid="export-job-count">{counts(head, nf, t)}</span>
            {takes && <span data-testid="export-job-elapsed">{t('exchange.jobs.elapsed', { time: clock(now - head.started) })}</span>}
            {canCancel(head) && <button type="button" className="btn" ref={cancel} data-testid="export-job-cancel" disabled={head.cancelling} onClick={() => cancelJob(head)}>{head.cancelling ? t('exchange.cancelling') : t('exchange.cancel')}</button>}
          </span>
        </div>
      )}
    </>
  );
}

/** The numbers beside a bar: records for an export, plain counts for the rest; nothing before the first count. */
function counts(j: ExportJob, nf: Intl.NumberFormat, t: (k: string, o?: Record<string, string>) => string): string {
  const records = j.kind === undefined || j.kind === 'export';
  if (j.total === null) return records ? t('exchange.progressDone', { done: nf.format(j.done) }) : j.done > 0 ? nf.format(j.done) : '';
  return records ? t('exchange.progressOf', { done: nf.format(j.done), total: nf.format(j.total) }) : t('exchange.jobs.of', { done: nf.format(j.done), total: nf.format(j.total) });
}

/** While a job takes the window (an export, a copy of the base, Compact, Split), a veil over the window but its status bar: transparent at first (the window takes nothing from
 *  the start: mouse and keys are stopped, job-gate), lightly shaded with the wait cursor after BOX_AFTER_MS. A click on it makes the status bar's line blink once. */
export function JobVeil() {
  const all = useJobs();
  const jobs = all.filter(isBoxed);
  const now = useNow(jobs, 100);
  // Esc, once, is Cancel from the first moment the window is taken (the line comes with the veil, a little after): the oldest job's kind
  const first = [...jobs].sort((a, b) => a.started - b.started)[0];
  useEffect(() => {
    if (!first) return;
    onBoxEscape(() => cancelJob(first));
    return () => onBoxEscape(null);
  }, [first?.id, first?.cancelling]);
  if (!jobs.length) return null;
  const shaded = jobs.some((j) => now - j.started >= BOX_AFTER_MS);
  return <div className={`job-veil${shaded ? ' is-shaded' : ''}`} data-testid="job-veil" aria-hidden="true" onPointerDown={(e) => { e.preventDefault(); window.dispatchEvent(new Event(JOB_BLINK)); }} />;
}
