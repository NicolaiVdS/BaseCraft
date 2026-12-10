// External Data › Import › Access (E1): the tables and data of an Access file copied into local tables. The file is picked and read
// as the link dialog does (a protected file asks its password inside `inspect`, bridge.ts); the password never reaches this dialog
// nor the report. Step 1 lists the tables (LinkForm), step 2 is the import report: what was carried, approximated or ignored.
import '../import-text/import-text.css';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { lineKey, lineParams, reasonKey, REPORT_LEVEL, reportText, type AccessImportInfo, type AccessStructureSource, type BackEndPlan, type ImportReport, type ReportLevel } from '../../shared/access-import';
import type { ImportProgress } from '../../shared/import-text';
import { api } from '../bridge';
import { errorMessage, type ModalApi } from '../shell/Modal';
import { LinkForm, SourceHeader } from './LinkDialog';
import { ImportBusy } from './ServerLinkDialog';

type Done = { tables: { name: string }[]; report: ImportReport };
const LEVELS: ReportLevel[] = ['ignored', 'approximated', 'carried'];

/** External Data › Import › Access: picks the file, reads its tables, asks which to import, then shows the report. True when
 *  tables were imported. */
export async function importAccessTables(modal: ModalApi, opened?: string, closeDocuments?: () => Promise<boolean>): Promise<boolean> {
  // `opened`: the Access file File › Open made a base from (main side: already allowed). Every table starts picked.
  const path = opened ?? await api.links.pick('access');
  if (path === null) return false;
  const info = await api.accessImport.inspect(path);
  // Escape or the modal's close button resolve null once the report is shown, but the tables are imported: the list refreshes anyway.
  let imported = false;
  const closed = await modal.custom<true>((close) => <AccessImportDialog path={path} info={info} allPicked={opened !== undefined} closeDocuments={closeDocuments} onClose={close} onImported={() => { imported = true; }} />, { titleKey: 'import.access.title' });
  return imported || closed === true;
}

// The reason of these lines is shown as it is: a control's Access type, a control's new name (the event kind only picks the sentence)
const RAW_REASONS = ['fieldToTable', 'queryUsesMulti', 'designControlReplaced', 'designMultiValues', 'designControlRenamed', 'designEventDropped', 'designSubformMade', 'designPivotChart', 'designModernChart'];

function AccessImportDialog({ path, info, allPicked, closeDocuments, onClose, onImported }: { path: string; info: AccessImportInfo; allPicked: boolean; closeDocuments?: () => Promise<boolean>; onClose(v: true | null): void; onImported(): void }) {
  const { t } = useTranslation();
  const [saveError, setSaveError] = useState<string | null>(null);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  // E2: where the exact structure comes from. Access when this PC can run it; a folder or the keep-folder is asked of the main process (pickExport).
  const [kind, setKind] = useState<AccessStructureSource['kind']>(info.canExport ? 'access' : 'file');
  const [dir, setDir] = useState<string | null>(null);
  const [keepDir, setKeepDir] = useState<string | null>(null);
  const [keep, setKeep] = useState(false);
  const [queries, setQueries] = useState(true); // E3: the saved queries come with an export, or are rebuilt from the file itself
  const [designs, setDesigns] = useState(true); // E4: so do the forms and reports (from the file itself: read from their blobs)
  const [macros, setMacros] = useState(true); // E5: so do the macros and modules (from the file itself: its macro blobs and VBA project)
  // The front-end's linked tables: their back-ends' data comes into this base (default, when the back-ends are listed), or they become read-only links, or are left out
  const canMigrate = (info.backEnds?.length ?? 0) > 0;
  const [mode, setMode] = useState<BackEndPlan['mode']>(canMigrate ? 'migrate' : 'link');
  const [located, setLocated] = useState<Record<string, string>>({}); // a back-end the user located, by its stored path
  const [locateError, setLocateError] = useState<string | null>(null);
  const [split, setSplit] = useState<string | null>(null); // after a migration, the BaseCraft data file the data moves to
  const [failure, setFailure] = useState<string | null>(null);
  // The line's own sentence is trimmed: a line without a reason ends on a space
  const rt = (key: string, params?: Record<string, unknown>) =>
    t(key, typeof params?.reason === 'string' && !RAW_REASONS.some((c) => key.includes(`.${c}`)) ? { ...params, reason: t(reasonKey(key.slice(key.lastIndexOf('.') + 1), params.reason), { part: params.part }) } : params).trim();

  if (done) {
    const { report } = done;
    return (
      <div data-testid="import-report" className="link-dialog">
        <p className="modal-message">{done.tables.length > 0 ? t('import.server.done', { names: done.tables.map((x) => x.name).join(', ') }) : t('import.access.doneNoTable')}</p>
        <div className="link-list">{/* capped and scrolling: the window opens at its top, the buttons stay in view */}
        {LEVELS.map((level) => {
          const lines = report.lines.filter((l) => REPORT_LEVEL[l.code] === level);
          return lines.length > 0 && (
            <section key={level} data-testid={`report-${level}`}>
              <h3>{t(`import.report.level.${level}`)}</h3>
              <ul>
                {lines.map((l, i) => (
                  <li key={i} data-testid={`report-line-${l.code}`}>
                    {rt(`import.report.line.${lineKey(l)}`, lineParams(l, t))}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
        </div>
        {saveError && <p className="modal-error" role="alert" data-testid="report-save-error">{saveError}</p>}
        <div className="modal-buttons">
          <button type="button" className="btn" data-testid="report-save" onClick={async () => {
            setSaveError(null);
            try { await api.accessImport.saveReport(reportText(report, rt), t('import.report.fileName', { source: report.source })); } // false: cancelled, silent
            catch (e) { const m = errorMessage(e); setSaveError(t(m.key, m.params)); }
          }}>{t('import.report.save')}</button>
          <button type="button" className="btn btn-primary" data-testid="import-close" autoFocus onClick={() => onClose(true)}>{t('dialog.button.ok')}</button>
        </div>
      </div>
    );
  }
  // A radio is selected at once and given back when the folder dialog is cancelled
  const chooseFolder = async () => {
    const before = kind;
    setKind('folder'); setFailure(null);
    const p = await api.accessImport.pickExport();
    if (p === null) setKind(dir === null ? before : 'folder'); else setDir(p);
  };
  // Locate: a file the picker returned; a protected one asks its password here (inspect), before the long import
  const locate = async (stored: string) => {
    setLocateError(null);
    const p = await api.links.pick('access');
    if (p === null) return;
    try { await api.accessImport.inspect(p); } catch (e) { const m = errorMessage(e); setLocateError(t(m.key, m.params)); return; }
    setLocated((l) => ({ ...l, [stored]: p }));
  };
  const chooseSplit = async (on: boolean) => {
    if (!on) return setSplit(null);
    setSplit(await api.base.splitPick());
  };
  const chooseKeep = async (on: boolean) => {
    setKeep(on);
    if (!on) return setKeepDir(null);
    const p = await api.accessImport.pickExport();
    if (p === null) setKeep(false); else setKeepDir(p);
  };
  const create = async (names: string[]) => {
    setProgress(null); setFailure(null);
    const off = api.accessImport.onProgress(setProgress);
    try {
      const structure: AccessStructureSource = kind === 'folder' && dir !== null ? { kind, dir } : { kind: kind === 'access' ? 'access' : 'file' };
      // the split, as the ribbon's Split Database, needs every document closed: not closed (the user keeps one), no split, said in the report
      let splitTo = mode === 'migrate' ? split : null;
      const splitSkipped = splitTo !== null && closeDocuments !== undefined && !(await closeDocuments());
      if (splitSkipped) splitTo = null;
      const plan: BackEndPlan = { mode, ...(Object.keys(located).length ? { located } : {}), ...(splitTo !== null ? { split: splitTo } : {}) };
      const r = await api.accessImport.run(path, names.map((n) => info.tables.find((x) => x.name === n)!.remote), structure, kind === 'access' && keep && keepDir !== null ? keepDir : undefined, queries, designs, info.relinkable > 0 ? plan : undefined, macros);
      if (r.ok) { if (splitSkipped) r.report.lines.push({ code: 'splitSkipped' }); onImported(); setDone(r); }
      if (!r.ok && r.reason === 'export') { setFailure(r.failure); return { ok: false as const, reason: 'cancelled' as const }; } // stays on the list: another choice can be picked
      return r;
    } finally { off(); }
  };
  const header = (
    <>
      <SourceHeader path={path} kind="access" />
      {info.relinkable > 0 && ( // read with mdb-reader: needs no Access export, whatever the structure source
        <fieldset className="modal-field" data-testid="import-backend">
          <legend>{t('import.access.backEnd', { n: info.relinkable })}</legend>
          {canMigrate && (
            <div>
              <label><input type="radio" name="import-backend" data-testid="import-backend-migrate" checked={mode === 'migrate'} onChange={() => setMode('migrate')} /> {t('import.access.backEndMigrate')}</label>
              <p className="iw-hint" role="note" data-testid="import-backend-note">{t('import.access.backEndMigrateNote')}</p>
              <label><input type="checkbox" data-testid="import-backend-split" checked={split !== null} disabled={mode !== 'migrate'} onChange={(e) => { void chooseSplit(e.target.checked); }} /> {t('import.access.backEndSplit')}</label>
              {split !== null && <p className="muted path-text" data-testid="import-backend-split-path">{split}</p>}
            </div>
          )}
          <div>
            <label><input type="radio" name="import-backend" data-testid="import-backend-link" checked={mode === 'link'} onChange={() => setMode('link')} /> {t('import.access.relink', { n: info.relinkable })}</label>
            <p className="muted" data-testid="import-relink-note">{t('import.access.relinkNote')}</p>
          </div>
          <label><input type="radio" name="import-backend" data-testid="import-backend-none" checked={mode === 'none'} onChange={() => setMode('none')} /> {t('import.access.backEndNone')}</label>
          {mode !== 'none' && info.backEnds?.map((b, i) => {
            const where = located[b.stored] ?? b.path;
            return (
              <p key={b.stored} className="muted path-text" data-testid={`import-backend-row-${i}`}>
                {t('import.access.backEndRow', { name: b.name, n: b.tables, count: b.tables })} <span data-testid={`import-backend-state-${i}`}>{where !== undefined ? t('import.access.backEndFound') : b.remote ? t('import.access.backEndRemote') : t('import.access.backEndMissing')}</span>{' '}
                <button type="button" className="btn" data-testid={`import-backend-locate-${i}`} onClick={() => { void locate(b.stored); }}>{t('import.access.backEndLocate')}</button>
              </p>
            );
          })}
          {mode !== 'none' && info.backEnds?.filter((b) => b.large).map((b) => <p key={b.stored} className="muted" data-testid="import-backend-large">{t('import.access.backEndLarge', { name: b.name })}</p>)}
          {locateError && <p className="modal-error" role="alert" data-testid="import-backend-error">{locateError}</p>}
        </fieldset>
      )}
      <fieldset className="modal-field" data-testid="import-structure">
        <legend>{t('import.access.structure')}</legend>
        {info.canExport && (
          <div>
            <label><input type="radio" name="import-structure" data-testid="import-structure-access" checked={kind === 'access'} onChange={() => { setKind('access'); setFailure(null); }} /> {t('import.access.structureAccess')}</label>
            <p className="muted" data-testid="import-access-note">{t('import.access.accessNote')}</p>
            <label><input type="checkbox" data-testid="import-keep-export" checked={keep} disabled={kind !== 'access'} onChange={(e) => { void chooseKeep(e.target.checked); }} /> {t('import.access.keepExport')}</label>
            {keep && <p className="muted" data-testid="import-keep-note">{t('import.access.keepNote')}</p>}
            {keepDir !== null && <p className="muted path-text" data-testid="import-keep-dir">{keepDir}</p>}
          </div>
        )}
        <div>
          <label><input type="radio" name="import-structure" data-testid="import-structure-folder" checked={kind === 'folder'} onChange={() => { void chooseFolder(); }} /> {t('import.access.structureFolder')}</label>
          {kind === 'folder' && dir !== null && (
            <p className="muted path-text"><span data-testid="import-export-dir">{dir}</span> <button type="button" className="btn" data-testid="import-structure-folder-change" onClick={() => { void chooseFolder(); }}>{t('import.access.changeFolder')}</button></p>
          )}
        </div>
        <div>
          <label><input type="checkbox" data-testid="import-queries" checked={queries} onChange={(e) => setQueries(e.target.checked)} /> {t('import.access.queries')}</label>
          <p className="muted" data-testid="import-queries-note">{t('import.access.queriesNote')}</p>
        </div>
        <div>
          <label><input type="checkbox" data-testid="import-designs" checked={designs} onChange={(e) => setDesigns(e.target.checked)} /> {t('import.access.designs')}</label>
          <p className="muted" data-testid="import-designs-note">{t('import.access.designsNote')}</p>
          <label><input type="checkbox" data-testid="import-macros" checked={macros} onChange={(e) => setMacros(e.target.checked)} /> {t('import.access.macros')}</label>
        </div>
        <label><input type="radio" name="import-structure" data-testid="import-structure-file" checked={kind === 'file'} onChange={() => { setKind('file'); setFailure(null); }} /> {t('import.access.structureFile')}</label>
      </fieldset>
      {failure && <p className="modal-error" role="alert" data-testid="import-export-failure">{t(`import.access.exportFailed.${failure}`)}</p>}
      {kind === 'file' && <p className="muted" data-testid="import-file-only">{t('import.access.fileOnly')}</p>}
      {info.linked.length > 0 && <p className="muted" data-testid="import-linked">{t('import.access.linked', { names: info.linked.join(', ') })}</p>}
      {info.warnSize && <p className="muted" data-testid="import-warn-size">{t('import.access.warnSize')}</p>}
    </>
  );
  // Nothing picked is an import when something else comes with it: the front-end's links, or the file's queries, forms, macros
  // (a file with no table of its own and no linked table has no query, form or macro worth importing: nothing to import then; a front-end of linked tables only still has its forms and queries)
  const extras = (info.relinkable > 0 && mode !== 'none') || ((info.tables.length > 0 || info.linked.length > 0) && (queries || designs || macros));
  return <LinkForm server header={header} allPicked={allPicked} canSubmitEmpty={extras} tables={info.tables} create={create} okKey="import.server.ok" skippedKey="import.server.skippedInline" missingKey="import.access.missingTables" noTablesKey="import.access.noTables"
    busyNote={<ImportBusy progress={progress} />} onClose={(v) => { if (v === null) onClose(null); }} />;
}
