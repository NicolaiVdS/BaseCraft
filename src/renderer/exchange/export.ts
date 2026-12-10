// Exporter une table, une requête ou les données d'un état (A6) : paramètres, options, écriture, message de fin.
// Les écrans ne gèrent que ceci ; le fichier est écrit par le processus de données, au chemin choisi dans la boîte Enregistrer.
import { createElement } from 'react';
import type { ExportFormat, ExportSource, ExportTextSpec, LostExportResult, LostJobEnd, ServerExportRequest } from '../../shared/exchange';
import { defaultExportSpec } from '../../shared/exchange';
import { localeInfo, type LocaleInfo } from '../../shared/locale-format';
import type { RecordSourceRef } from '../../shared/record-source';
import { api } from '../bridge';
import { i18n } from '../i18n';
import { promptParameters } from '../query/prompt-parameters';
import { bcErrorCode, errorMessage, type ModalApi } from '../shell/Modal';
import { compactMessage } from '../shell/compact-message';
import { ExportReportDialog } from '../shell/ExportReportDialog';
import { ExportDoneDialog } from './ExportDoneDialog';
import { ExportServerDialog } from './ExportServerDialog';
import { ExportTextDialog } from './ExportTextDialog';
import { SavedExportsDialog } from './SavedExportsDialog';

/** The ribbon command an export format belongs to (the title of its messages). */
export const exportTitleKey = (format: ExportFormat): string => ({ text: 'ribbon.cmd.exportText', excel: 'ribbon.cmd.exportExcel', xml: 'ribbon.cmd.exportXml', html: 'ribbon.cmd.exportMore', rtf: 'ribbon.cmd.exportMore', pdf: 'ribbon.cmd.exportPdf', dbf: 'ribbon.cmd.exportMore', merge: 'ribbon.cmd.exportMore' })[format];

const fail = (modal: ModalApi, messageKey: string, params?: object) =>
  modal.confirm({ titleKey: 'dialog.errorTitle', messageKey, params, buttons: ['ok'] }).then(() => {});

/** `src.params` absent: a parameter query asks for its values first (Cancel ends the export). An action query is refused before
 *  any dialog. A failure (bc:writeFailed, a query error…) is explained in the dialog; Cancel anywhere writes nothing.
 *  `saved` (F4, a Saved Export run): its text options, none asked; a whole table or query exported otherwise can be saved at the end. */
export async function exportObject(env: { modal: ModalApi; region: LocaleInfo }, format: ExportFormat, src: ExportSource, defaultName: string, saved?: { spec?: ExportTextSpec }, note?: string): Promise<void> {
  const { modal, region } = env;
  try {
    const info = await api.sources.describe(src.ref).catch((e: unknown) => {
      if (bcErrorCode(e) === 'notSelectQuery') return null;
      throw e;
    });
    if (info === null) return fail(modal, 'exchange.actionQuery', { name: src.ref.kind === 'sql' ? defaultName : src.ref.name });
    let params = src.params;
    if (!params && info.parameters.length) {
      const values = await promptParameters(modal, info.parameters, region);
      if (values === null) return;
      params = values;
    }
    const full = { ...src, ...(params ? { params } : {}) };
    let r;
    let textSpec: ExportTextSpec | undefined;
    if (format === 'excel') r = await api.exchange.exportExcel(full, defaultName);
    else if (format !== 'text') r = await api.exchange.exportMarkup(full, format, defaultName);
    else {
      textSpec = saved?.spec ?? await modal.custom<ExportTextSpec>((close) => createElement(ExportTextDialog, { initial: defaultExportSpec(region), onClose: close }), { titleKey: 'exchange.text.title' }) ?? undefined;
      if (!textSpec) return;
      r = await api.exchange.exportText(full, textSpec, defaultName);
    }
    if (!r.ok && r.reason === 'stopped') return fail(modal, 'exchange.stopped');
    if (!r.ok) return r.reason === 'tooManyRows' ? fail(modal, format === 'pdf' ? 'exchange.pdfTooManyRows' : 'exchange.tooManyRows', { limit: r.limit.toLocaleString(region.locale) }) : undefined;
    const t = i18n.t.bind(i18n);
    const lines = [t('exchange.done', { count: r.rows, formatted: r.rows.toLocaleString(region.locale) })];
    if (r.file) lines.push(t('exchange.doneFile', { file: r.file }));
    if (note) lines.push(note);
    if (format === 'merge') lines.push(t('exchange.mergeHowTo'));
    if (format === 'dbf') lines.push(t('exchange.dbfNote'));
    if (r.warnings.unmappable) lines.push(t('exchange.warnUnmappable', { count: r.warnings.unmappable }));
    if (r.warnings.ambiguous) lines.push(t('exchange.warnAmbiguous', { count: r.warnings.ambiguous }));
    if (r.warnings.truncated) lines.push(t('exchange.truncated', { count: r.warnings.truncated }));
    if (r.warnings.removed) lines.push(t('exchange.warnRemoved', { count: r.warnings.removed }));
    if (r.warnings.renamed) lines.push(t('exchange.warnRenamed', { count: r.warnings.renamed }));
    if (r.warnings.timesDropped) lines.push(t('exchange.warnTimes', { count: r.warnings.timesDropped }));
    if (r.warnings.rounded) lines.push(t('exchange.warnRounded', { count: r.warnings.rounded }));
    if (r.warnings.changed) lines.push(t('exchange.changedByOthers'));
    // F4: a whole table or query (no parameters, sort or filter: they are not kept) can have its steps saved
    const ref = src.ref;
    const whole = !saved && (ref.kind === 'table' || ref.kind === 'query') && !src.params && !src.sort && !src.filter && src.where === undefined;
    const end = await modal.custom<{ name: string | null; again?: true }>((close) => createElement(ExportDoneDialog, { lines, canSave: whole, again: r.warnings.changed === true, ...(r.file ? { file: r.file } : {}), defaultName: t('exchange.savedDefault', { name: defaultName }), onClose: close }), { titleKey: exportTitleKey(format) });
    if (end?.again) return exportObject(env, format, src, defaultName, saved ?? (textSpec ? { spec: textSpec } : undefined), note); // somebody wrote meanwhile: once more, from the start
    if (whole && end?.name && (ref.kind === 'table' || ref.kind === 'query')) {
      await api.exchange.saveSaved(end.name, { format, kind: ref.kind, name: ref.name, ...(textSpec ? { spec: textSpec } : {}) });
    }
  } catch (e) {
    if (bcErrorCode(e) === 'hostCrashed') return; // the shell's single notice says it
    if (e instanceof Error && /bc:exportRunning/.test(e.message)) return fail(modal, 'exchange.alreadyRunning');
    const m = errorMessage(e);
    // ONE box (Esc closes it): the message, and for a failed write what was kept
    if (bcErrorCode(e) === 'writeFailed') await fail(modal, 'exchange.failedAndKept', { message: i18n.t(m.key, m.params), note: i18n.t('exchange.keptNote') });
    else await fail(modal, m.key, m.params);
  }
}

/** The end of an export whose page was reloaded while it ran (a crash of the page): the result as it would have been told, from what the main process kept (nothing to
 *  save, no « export again »: the page that knew what was exported is gone). */
export async function showLostResult(modal: ModalApi, r: LostExportResult, listsChanged: () => void = () => {}): Promise<void> {
  const t = i18n.t.bind(i18n);
  if ('ended' in r) return showLostEnd(modal, r.ended, listsChanged);
  if ('error' in r) {
    const m = errorMessage(new Error(r.error));
    return fail(modal, m.key, m.params);
  }
  const x = r.result;
  if (!x.ok) return x.reason === 'stopped' ? fail(modal, 'exchange.stopped') : x.reason === 'tooManyRows' ? fail(modal, 'exchange.tooManyRows', { limit: x.limit.toLocaleString() }) : undefined;
  const lines = [t('exchange.done', { count: x.rows, formatted: x.rows.toLocaleString() })];
  if (x.file) lines.push(t('exchange.doneFile', { file: x.file }));
  if (x.warnings.changed) lines.push(t('exchange.changedByOthers'));
  await modal.custom<{ name: string | null }>((close) => createElement(ExportDoneDialog, { lines, canSave: false, defaultName: '', ...(x.file ? { file: x.file } : {}), onClose: close }), { titleKey: 'ribbon.cmd.exportMore' });
}

/** The same for a backup, Compact, Split or an Access export (a Save As says itself that the base is now the copy): the box the page that started it would have shown. */
async function showLostEnd(modal: ModalApi, e: LostJobEnd, listsChanged: () => void): Promise<void> {
  const t = i18n.t.bind(i18n);
  switch (e.kind) {
    case 'saveAs': return;
    case 'backup': await modal.confirm({ titleKey: 'backstage.saveAs', messageKey: 'backstage.saveAsPage.backupDone', params: { path: e.path }, buttons: ['ok'] }); return;
    case 'compact': {
      const m = compactMessage(e.result, i18n.language, (count) => t('compact.more', { count }));
      listsChanged();
      await modal.confirm({ titleKey: 'compact.title', ...m, buttons: ['ok'] });
      return;
    }
    case 'split': {
      const r = e.result;
      if (r.ok) listsChanged();
      await modal.confirm({ titleKey: 'split.title', messageKey: r.ok ? 'split.done' : r.reason === 'readOnly' ? 'dialog.op.readOnly' : `split.${r.reason}`, params: r.ok ? { path: r.dataFile, backup: r.backupPath } : {}, buttons: ['ok'] });
      return;
    }
    case 'accdb': {
      const r = e.result;
      if (r === null) return;
      if (!r.ok) { const m = errorMessage(new Error(`bc:export${r.reason[0]!.toUpperCase()}${r.reason.slice(1)}`)); return fail(modal, m.key, m.params); }
      await modal.custom<true>((close) => createElement(ExportReportDialog, { result: r, onClose: () => close(true) }), { titleKey: 'export.report.dialogTitle' });
    }
  }
}

/** Export › ODBC Database: a table or query written as a new table on a PostgreSQL or SQL Server server. An existing name is asked about
 *  (never replaced silently); a parameter query asks for its values first. */
export async function exportToServer(modal: ModalApi, kind: 'table' | 'query', name: string): Promise<void> {
  const region = localeInfo((await api.app.getSettings()).region);
  const t = i18n.t.bind(i18n);
  try {
    let src: ExportSource = { ref: { kind, name } };
    const info = await api.sources.describe(src.ref).catch((e: unknown) => { if (bcErrorCode(e) === 'notSelectQuery') return null; throw e; });
    if (info === null) return fail(modal, 'exchange.actionQuery', { name });
    if (info.parameters.length) {
      const values = await promptParameters(modal, info.parameters, region);
      if (values === null) return;
      src = { ...src, params: values };
    }
    let req = await modal.custom<ServerExportRequest>((close) => createElement(ExportServerDialog, { name, onClose: close }), { titleKey: 'nav.menu.exportOdbc' });
    if (!req) return;
    for (;;) {
      const r = await api.exchange.exportServer(src, req, name);
      if (r.ok) {
        const lines = [t('exchange.serverDone', { formatted: r.rows.toLocaleString(region.locale), schema: r.schema, table: r.table, server: r.server })];
        if (r.skipped.length) lines.push(t('exchange.serverSkipped', { names: r.skipped.join(', ') }));
        await modal.custom<{ name: string | null }>((close) => createElement(ExportDoneDialog, { lines, canSave: false, defaultName: '', onClose: close }), { titleKey: 'nav.menu.exportOdbc' });
        return;
      }
      if (r.reason === 'stopped') return fail(modal, 'exchange.stopped');
      if (r.reason === 'nameExists') {
        if ((await modal.confirm({ titleKey: 'nav.menu.exportOdbc', messageKey: 'exchange.serverExists', params: { name: r.name, schema: req.schema }, buttons: ['yes', 'no'], defaultButton: 'no' })) !== 'yes') return;
        req = { ...req, replace: true };
        continue;
      }
      if (r.reason === 'noSchema') return fail(modal, 'exchange.serverNoSchema', { schema: r.schema });
      if (r.reason === 'nameTooLong') return fail(modal, 'exchange.serverNameTooLong', { names: r.names.join(', ') });
      if (r.reason === 'noColumns') return fail(modal, 'exchange.serverNoColumns');
      throw new Error(r.error);
    }
  } catch (e) {
    if (bcErrorCode(e) === 'hostCrashed') return;
    if (e instanceof Error && /bc:exportRunning/.test(e.message)) return fail(modal, 'exchange.alreadyRunning');
    const m = errorMessage(e);
    await fail(modal, m.key, m.params);
  }
}

/** Export > Access for one table, query, form or report: a new .accdb with the object, what it needs and its rows (never an existing file). */
export async function exportObjectToAccess(modal: ModalApi, kind: 'table' | 'query' | 'form' | 'report', name: string): Promise<void> {
  try {
    const r = await api.base.exportObjectAccdb(kind, name);
    if (r === null) return;
    if (!r.ok) {
      if (r.reason === 'exists') return fail(modal, 'exchange.accessExists');
      throw new Error('bc:export' + r.reason[0]!.toUpperCase() + r.reason.slice(1));
    }
    await modal.custom<true>((close) => createElement(ExportReportDialog, { result: r, onClose: () => close(true) }), { titleKey: 'export.report.dialogTitle' });
  } catch (e) {
    if (bcErrorCode(e) === 'hostCrashed') return;
    const m = errorMessage(e);
    await fail(modal, m.key, m.params);
  }
}

/** `exportObject` with the region read from the settings (the callers are components that do not hold it). */
export async function exportSource(modal: ModalApi, src: ExportSource, defaultName: string, format: ExportFormat = 'text', note?: string): Promise<void> {
  const region = localeInfo((await api.app.getSettings()).region);
  await exportObject({ modal, region }, format, src, defaultName, undefined, note);
}

/** A table or query of the Navigation Pane, whole. */
export const exportNamed = (modal: ModalApi, kind: 'table' | 'query', name: string, format: ExportFormat = 'text'): Promise<void> =>
  exportSource(modal, { ref: { kind, name } }, name, format);

/** A table, query, form or report exported in a format: a table or a query itself, a form or a report through its record source (its Where Condition and
 *  filter are not in the saved definition). A report's records only: its layout is not exported. */
export async function exportObjectAs(modal: ModalApi, kind: ObjectKind, name: string, format: ExportFormat): Promise<void> {
  if (kind === 'table' || kind === 'query') return exportNamed(modal, kind, name, format);
  const def = (await api.objects.get(kind, name)).definition as { recordSource?: RecordSourceRef | null };
  if (!def.recordSource) { await modal.confirm({ titleKey: exportTitleKey(format), messageKey: 'exchange.noSource', buttons: ['ok'] }); return; }
  return exportSource(modal, { ref: def.recordSource }, name, format, reportNote(kind));
}
/** The line a report's export ends with: the records are exported, not the layout. */
export const reportNote = (kind: ObjectKind): string | undefined => kind === 'report' ? i18n.t('exchange.reportRecordsOnly') : undefined;
export type ObjectKind = 'table' | 'query' | 'form' | 'report';
/** The Navigation Pane's Export submenu and the ribbon's More list offer the same entries; `kind` decides what is greyed and why. */
export interface MoreEntry { id: string; labelKey: string; /** greyed: the tooltip's key */ titleKey?: string; /** what a click does: an export format or one of the targets */ choice?: ExportFormat | 'odbc' | 'access' }
export const moreEntries = (kind: ObjectKind): MoreEntry[] => {
  const dataOnly = kind === 'table' || kind === 'query';
  const tableOnly = (id: string, labelKey: string, choice: MoreEntry['choice']): MoreEntry => dataOnly ? { id, labelKey, choice } : { id, labelKey, titleKey: 'nav.menu.exportTableOnly' };
  return [
    { id: 'rtf', labelKey: 'nav.menu.exportRtf', choice: 'rtf' },
    ...(kind === 'report' ? [] : [{ id: 'pdf', labelKey: 'nav.menu.exportPdf', choice: 'pdf' as const }]),
    { id: 'html', labelKey: 'nav.menu.exportHtml', choice: 'html' },
    { id: 'access', labelKey: 'nav.menu.exportAccess', choice: 'access' },
    tableOnly('odbc', 'nav.menu.exportOdbc', 'odbc'),
    tableOnly('dbf', 'nav.menu.exportDbf', 'dbf'),
    tableOnly('merge', 'nav.menu.exportMerge', 'merge'),
    { id: 'dataverse', labelKey: 'nav.menu.exportDataverse', titleKey: 'nav.menu.exportOnline' },
    { id: 'sharepoint', labelKey: 'nav.menu.exportSharePoint', titleKey: 'nav.menu.exportOnline' },
  ];
};
const plain = (label: string): string => label.replace(/\(&.\)/g, '').replace(/&/g, '');

/** External Data › More: the formats beyond the ribbon's buttons, with the same greyed entries and tooltips as the Navigation Pane's Export submenu. */
export function chooseMoreExport(modal: ModalApi, kind: ObjectKind): Promise<MoreEntry['choice'] | null> {
  const t = i18n.t.bind(i18n);
  return modal.custom<NonNullable<MoreEntry['choice']>>((close) => createElement('div', { className: 'modal-buttons' },
    ...moreEntries(kind).map((e) =>
      createElement('button', { key: e.id, type: 'button', className: e.id === 'rtf' ? 'btn btn-primary' : 'btn', 'data-testid': `export-more-${e.id}`,
        ...(e.titleKey ? { disabled: true, 'aria-disabled': true, title: t(e.titleKey) } : { onClick: () => close(e.choice!) }) }, plain(t(e.labelKey)))),
    createElement('button', { type: 'button', className: 'btn', 'data-testid': 'export-more-cancel', onClick: () => close(null) }, t('dialog.button.cancel'))), { titleKey: 'ribbon.cmd.exportMore' });
}
/** External Data › More, chosen and run: `run` exports the object the ribbon acts on in a format; Access and ODBC take the object by name. */
export async function moreExport(modal: ModalApi, kind: ObjectKind, name: string, run: (format: ExportFormat) => Promise<void>): Promise<void> {
  const c = await chooseMoreExport(modal, kind);
  if (!c) return;
  if (c === 'access') return exportObjectToAccess(modal, kind, name);
  if (c === 'odbc') return exportToServer(modal, kind === 'query' ? 'query' : 'table', name);
  return run(c);
}

/** External Data › Saved Exports (F4): the list, and the one chosen run again (the file is asked where to go, as the first time). */
export async function runSavedExport(modal: ModalApi): Promise<void> {
  const name = await modal.custom<string>((close) => createElement(SavedExportsDialog, { onClose: close }), { titleKey: 'ribbon.cmd.savedExports' });
  if (name === null) return;
  try {
    const e = (await api.exchange.savedList())[name];
    if (!e) return;
    const region = localeInfo((await api.app.getSettings()).region);
    await exportObject({ modal, region }, e.format, { ref: { kind: e.kind, name: e.name } }, e.name, { spec: e.spec });
  } catch (e) {
    const m = errorMessage(e);
    await fail(modal, m.key, m.params);
  }
}
