// Copying objects from one BaseCraft database to another, with Access's window (Get External Data › Import Objects): a tab per kind, Select All,
// the options (relationships, definition and data or definition only, queries as queries or tables, Navigation Pane groups), then what was done.
// Import: from a file chosen in the picker; export: of this base into a file chosen in the picker (a right click on an object › Export › BaseCraft Database);
// paste between two windows opens the same window on the other window's base with its object ticked. Nothing of the other file runs.
import '../import-text/import-text.css';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { COPY_KINDS, DEFAULT_COPY_OPTIONS, emptySelection, selectionCount, selectionKey, type CopyKind, type CopyLine, type CopyListing, type CopyNeed, type CopyOptions, type CopyResult, type CopySelection } from '../../shared/copy-objects';
import { sameName } from '../../shared/field-types';
import { api } from '../bridge';
import { errorMessage, type ModalApi } from '../shell/Modal';
import type { AppDispatch } from '../shell/nav-menu';

type Env = { modal: ModalApi; dispatch: AppDispatch };
type Mode = 'import' | 'export';

/** External Data › Import › BaseCraft Database (and Paste from another window: `source` is its base and object). True when something was copied. */
export async function importObjects(env: Env, source?: { path: string; pick?: { kind: CopyKind; name: string } }): Promise<boolean> {
  const path = source?.path ?? await api.links.pick('basecraft');
  if (path === null) return false;
  return open(env, 'import', path, source?.pick);
}

/** Right click on an object › Export › BaseCraft Database: the file to export to is asked, then the window lists this base with the object ticked. */
export async function exportObjects(env: Env, kind: CopyKind, name: string): Promise<boolean>;
/** Several objects of the pane's selection: the window lists this base with all of them ticked. */
export async function exportObjects(env: Env, picks: Pick[]): Promise<boolean>;
export async function exportObjects(env: Env, kind: CopyKind | Pick[], name?: string): Promise<boolean> {
  const path = await api.links.pick('basecraft');
  if (path === null) return false;
  return open(env, 'export', path, typeof kind === 'string' ? [{ kind, name: name! }] : kind);
}

type Pick = { kind: CopyKind; name: string };
async function open(env: Env, mode: Mode, path: string, pick?: Pick | Pick[]): Promise<boolean> {
  let listing: CopyListing;
  try { listing = await api.objectsCopy.listing(mode === 'import' ? path : undefined); } catch (e) {
    const m = errorMessage(e);
    await env.modal.confirm({ titleKey: 'dialog.errorTitle', messageKey: m.key, params: m.params, buttons: ['ok'] });
    return false;
  }
  let copied = false;
  await env.modal.custom<true>((close) => <CopyObjectsDialog mode={mode} path={path} listing={listing} pick={pick === undefined ? [] : Array.isArray(pick) ? pick : [pick]} onCopied={() => { copied = true; env.dispatch({ type: 'listsChanged' }); }} onClose={() => close(true)} env={env} />,
    { titleKey: mode === 'import' ? 'copyObjects.importTitle' : 'copyObjects.exportTitle' });
  return copied;
}

const namesOf = (l: CopyListing, kind: CopyKind): string[] => (kind === 'table' ? l.tables.map((x) => x.name) : (l[selectionKey[kind]] as string[]));
const TAB_KEY: Record<CopyKind, string> = { table: 'tables', query: 'queries', form: 'forms', report: 'reports', macro: 'macros', module: 'modules' };

function CopyObjectsDialog({ mode, path, listing, pick, env, onCopied, onClose }: { mode: Mode; path: string; listing: CopyListing; pick: Pick[]; env: Env; onCopied(): void; onClose(): void }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<CopyKind>(pick[0]?.kind ?? 'table');
  const [sel, setSel] = useState<CopySelection>(() => {
    const s = emptySelection();
    for (const p of pick) {
      const hit = namesOf(listing, p.kind).find((n) => sameName(n, p.name));
      if (hit !== undefined) s[selectionKey[p.kind]].push(hit);
    }
    return s;
  });
  const [opts, setOpts] = useState<CopyOptions>(DEFAULT_COPY_OPTIONS);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<CopyResult | null>(null);
  const [step, setStep] = useState<{ done: number; total: number; label?: string } | null>(null);
  useEffect(() => api.base.onRepairProgress(setStep), []); // the copy reports where it is on the same event
  useEffect(() => { if (done) onCopied(); }, [done]); // eslint-disable-line react-hooks/exhaustive-deps

  const kindWord = (k: string) => t(`copyObjects.kind.${k}`, { defaultValue: k });
  const toggle = (kind: CopyKind, name: string) => setSel((s) => {
    const key = selectionKey[kind], has = s[key].includes(name);
    return { ...s, [key]: has ? s[key].filter((x) => x !== name) : [...s[key], name] };
  });
  const all = (kind: CopyKind, on: boolean) => setSel((s) => ({ ...s, [selectionKey[kind]]: on ? namesOf(listing, kind) : [] }));

  /** What the selection needs and the target lacks (and the source has) is offered for copy in the same go: asked here, in the window (a modal opened from a modal would wait behind it). */
  const [ask, setAsk] = useState<{ list: string; offered: CopyNeed[] } | null>(null);
  const execute = async (selection: CopySelection) => {
    setError(null); setAsk(null); setBusy(true);
    try {
      setDone(await (mode === 'import' ? api.objectsCopy.from(path, selection, opts) : api.objectsCopy.to(path, selection, opts)));
    } catch (e) {
      if (/bc:cancelled/.test(e instanceof Error ? e.message : String(e))) onClose(); // Stop ended the copy: the transaction was rolled back, nothing is left of it
      else { const m = errorMessage(e); setError(t(m.key, m.params)); }
    } finally { setBusy(false); }
  };
  const run = async () => {
    setError(null);
    try {
      const needs = await api.objectsCopy.needs(path, sel, mode === 'import' ? 'from' : 'to');
      const offered = needs.filter((n) => n.inSource && n.needs.kind !== 'picture');
      if (offered.length === 0) return await execute(sel);
      setAsk({ offered, list: [...new Set(offered.map((n) => t('copyObjects.named', { kind: kindWord(n.needs.kind), name: n.needs.name })))].join(', ') });
    } catch (e) {
      const m = errorMessage(e);
      setError(t(m.key, m.params));
    }
  };

  if (done) return <CopyReport result={done} kindWord={kindWord} onClose={onClose} />;
  const list = namesOf(listing, tab);
  const picked = sel[selectionKey[tab]];
  return (
    <div data-testid="copy-objects" className="link-dialog copy-dialog">
      <p className="muted path-text" data-testid="copy-objects-file">{t(mode === 'import' ? 'copyObjects.source' : 'copyObjects.target', { file: path.split(/[\\/]/).pop() })}</p>
      {listing.upgraded && <p className="iw-hint" role="note">{t('copyObjects.upgraded')}</p>}
      <div role="tablist" className="modal-tabs" style={{ display: 'flex', gap: 4, marginBottom: 6 }}>
        {COPY_KINDS.map((k) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} data-testid={`copy-tab-${k}`} className={tab === k ? 'btn btn-primary' : 'btn'} onClick={() => setTab(k)}>
            {t(`copyObjects.tab.${TAB_KEY[k]}`)}{sel[selectionKey[k]].length ? ` (${sel[selectionKey[k]].length})` : ''}
          </button>
        ))}
      </div>
      <div className="link-list" role="tabpanel" data-testid="copy-list" style={{ minHeight: 140 }}>
        {list.length === 0 ? <p className="muted">{t('copyObjects.empty')}</p> : list.map((n) => (
          <label key={n} style={{ display: 'block' }}>
            <input type="checkbox" data-testid={`copy-item-${tab}-${n}`} checked={picked.includes(n)} onChange={() => toggle(tab, n)} /> {n}
          </label>
        ))}
        {tab === 'table' && listing.notOffered.map((x) => <p key={x.name} className="muted" data-testid={`copy-not-offered-${x.name}`}>{t(x.why === 'linked' ? 'copyObjects.linked' : 'copyObjects.unsupported', { name: x.name })}</p>)}
      </div>
      <div className="modal-buttons" style={{ justifyContent: 'flex-start' }}>
        <button type="button" className="btn" data-testid="copy-select-all" disabled={list.length === 0} onClick={() => all(tab, true)}>{t('copyObjects.selectAll')}</button>
        <button type="button" className="btn" data-testid="copy-deselect-all" disabled={picked.length === 0} onClick={() => all(tab, false)}>{t('copyObjects.deselectAll')}</button>
        <button type="button" className="btn" data-testid="copy-options" aria-expanded={more} onClick={() => setMore(!more)}>{t('copyObjects.options')} {more ? '<<' : '>>'}</button>
      </div>
      {more && (
        <fieldset className="modal-field" data-testid="copy-options-panel">
          <label><input type="checkbox" data-testid="copy-opt-relations" checked={opts.relations} onChange={(e) => setOpts({ ...opts, relations: e.target.checked })} /> {t('copyObjects.optRelations')}</label>
          <label><input type="checkbox" data-testid="copy-opt-groups" checked={opts.groups} onChange={(e) => setOpts({ ...opts, groups: e.target.checked })} /> {t('copyObjects.optGroups')}</label>
          <div><b>{t('copyObjects.optTables')}</b>
            <label style={{ display: 'block' }}><input type="radio" name="copy-data" data-testid="copy-opt-data" checked={opts.data} onChange={() => setOpts({ ...opts, data: true })} /> {t('copyObjects.optDefData')}</label>
            <label style={{ display: 'block' }}><input type="radio" name="copy-data" data-testid="copy-opt-structure" checked={!opts.data} onChange={() => setOpts({ ...opts, data: false })} /> {t('copyObjects.optDefOnly')}</label>
          </div>
          <div><b>{t('copyObjects.optQueries')}</b>
            <label style={{ display: 'block' }}><input type="radio" name="copy-queries" data-testid="copy-opt-as-queries" checked={opts.queriesAs === 'queries'} onChange={() => setOpts({ ...opts, queriesAs: 'queries' })} /> {t('copyObjects.optAsQueries')}</label>
            <label style={{ display: 'block' }}><input type="radio" name="copy-queries" data-testid="copy-opt-as-tables" checked={opts.queriesAs === 'tables'} onChange={() => setOpts({ ...opts, queriesAs: 'tables' })} /> {t('copyObjects.optAsTables')}</label>
          </div>
        </fieldset>
      )}
      {error && <p className="modal-error" role="alert" data-testid="copy-error">{error}</p>}
      {busy && <p role="status">{t('copyObjects.busy')}{step?.label ? ` ${step.label}` : ''}{step && step.total > 0 ? ` (${step.done}/${step.total})` : ''}</p>}
      {ask && (
        <div role="group" aria-label={t('copyObjects.needsTitle')} data-testid="copy-needs">
          <p className="modal-message" data-testid="copy-needs-text"><b>{t('copyObjects.needsTitle')}</b>{' '}{t('copyObjects.needsQuestion', { list: ask.list })}</p>
          <div className="modal-buttons">
            <button type="button" className="btn btn-primary" data-testid="copy-needs-yes" autoFocus onClick={() => void execute(addNeeds(sel, ask.offered))}>{t('dialog.button.yes')}</button>
            <button type="button" className="btn" data-testid="copy-needs-no" onClick={() => void execute(sel)}>{t('dialog.button.no')}</button>
            <button type="button" className="btn" data-testid="copy-needs-cancel" onClick={() => setAsk(null)}>{t('dialog.button.cancel')}</button>
          </div>
        </div>
      )}
 {!ask && <div className="modal-buttons">
        <button type="button" className="btn btn-primary" data-testid="copy-ok" disabled={busy || ask !== null || selectionCount(sel) === 0} onClick={() => void run()}>{t('dialog.button.ok')}</button>
        <button type="button" className="btn" data-testid="copy-cancel" disabled={busy} onClick={onClose}>{t('dialog.button.cancel')}</button>
      </div>}
    </div>
  );
}

/** The selection with what it needs (that the source has) added. */
function addNeeds(sel: CopySelection, needs: CopyNeed[]): CopySelection {
  const out: CopySelection = { ...sel };
  for (const n of needs) {
    if (n.needs.kind === 'picture') continue;
    const key = selectionKey[n.needs.kind];
    if (!out[key].some((x) => sameName(x, n.needs.name))) out[key] = [...out[key], n.needs.name];
  }
  return out;
}

function CopyReport({ result, kindWord, onClose }: { result: CopyResult; kindWord(k: string): string; onClose(): void }) {
  const { t } = useTranslation();
  const text = (l: CopyLine): string => {
    const [needKind, needName] = (l.detail ?? '').split(/:(.*)/s);
    const what = l.code === 'needsMissing' ? t('copyObjects.named', { kind: kindWord(needKind ?? ''), name: needName ?? '' }) : '';
    if (l.code === 'queryNotRun') return t(`copyObjects.queryNotRun.${l.detail ?? 'invalid'}`, { name: l.name });
    return t(`copyObjects.line.${l.code}`, { kind: kindWord(l.kind ?? ''), name: l.name, as: l.as, detail: l.detail, n: l.n, what });
  };
  return (
    <div data-testid="copy-report" className="link-dialog copy-dialog">
      <p className="modal-message" data-testid="copy-summary">{t('copyObjects.resultSummary', { count: result.copied.length })}</p>
      <div className="link-list" style={{ userSelect: 'text' }}>
        <ul data-testid="copy-copied">
          {result.copied.map((c) => <li key={`${c.kind}:${c.name}`}>{kindWord(c.kind)} {c.name}{c.as !== c.name ? ` → ${c.as}` : ''}</li>)}
        </ul>
        {result.lines.length > 0 && <ul data-testid="copy-lines">{result.lines.map((l, i) => <li key={i} data-testid={`copy-line-${l.code}`}>{text(l)}</li>)}</ul>}
      </div>
      <div className="modal-buttons">
        <button type="button" className="btn btn-primary" data-testid="copy-close" autoFocus onClick={onClose}>{t('dialog.button.ok')}</button>
      </div>
    </div>
  );
}
