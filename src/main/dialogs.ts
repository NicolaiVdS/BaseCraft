// Boîtes Ouvrir/Enregistrer. Crochet de test : avec BASECRAFT_E2E=1 (application non empaquetée seulement), aucune boîte
// ne s'ouvre et le chemin vient de l'environnement.
import { app, BrowserWindow, dialog } from 'electron';
import { join } from 'node:path';
import { FILE_EXTENSION } from './db/file-format';
import { OPEN_EXTENSIONS } from './open-formats';
import { attachmentName } from '../shared/attachments';
import { RUNTIME_EXTENSION } from '../shared/product';
import type { ExportFormat } from '../shared/exchange';

const filters = [{ name: 'BaseCraft', extensions: [FILE_EXTENSION.slice(1), RUNTIME_EXTENSION.slice(1)] }];   // Open: both; Save: pickSavePath's `ext`
export const e2e = () => process.env.BASECRAFT_E2E === '1' && !app.isPackaged;

/** `dir`: the folder the dialog starts in (the default folder or Documents: settings.ts dialogDir). `defaultName` only proposes a file name: an object's
 *  or a language file's name that holds folders is cut to its last part (as an attachment's name is), so it never moves the dialog to another folder. */
export async function pickSavePath(defaultName: string, dir: string, ext = FILE_EXTENSION): Promise<string | null> {
  if (e2e()) return process.env.BASECRAFT_E2E_SAVE_PATH ?? null;
  const opts = { defaultPath: join(dir, attachmentName(defaultName) ?? 'Untitled'), filters: [{ name: 'BaseCraft', extensions: [ext.slice(1)] }] };
  const win = BrowserWindow.getFocusedWindow();
  const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
  if (r.canceled || !r.filePath) return null;
  return r.filePath.toLowerCase().endsWith(ext) ? r.filePath : r.filePath + ext;
}

/** `names`: the labels of the foreign-format filters, null in a runtime base (File › Open also takes those: ipc.ts openSourceAsBase). */
export async function pickOpenPath(dir: string, names: { access: string; excel: string; text: string; sqlite: string; all: string } | null): Promise<string | null> {
  if (e2e()) return process.env.BASECRAFT_E2E_OPEN_PATH ?? null;
  const foreign = names === null ? [] : [
    { name: names.access, extensions: OPEN_EXTENSIONS.access }, { name: names.excel, extensions: OPEN_EXTENSIONS.excel },
    { name: names.text, extensions: OPEN_EXTENSIONS.text }, { name: names.sqlite, extensions: OPEN_EXTENSIONS.sqlite }, { name: names.all, extensions: ['*'] },
  ];
  const opts = { defaultPath: dir, filters: [...filters, ...foreign], properties: ['openFile' as const] };
  const win = BrowserWindow.getFocusedWindow();
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  return r.canceled ? null : (r.filePaths[0] ?? null);
}

/** A folder (Options: the default folder), starting in `dir`; e2e: BASECRAFT_E2E_FOLDER_PATH (or `seam`, another variable's name). */
export async function pickFolder(dir: string, seam = 'BASECRAFT_E2E_FOLDER_PATH'): Promise<string | null> {
  if (e2e()) return process.env[seam] ?? null;
  const opts = { defaultPath: dir, properties: ['openDirectory' as const] };
  const win = BrowserWindow.getFocusedWindow();
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  return r.canceled ? null : (r.filePaths[0] ?? null);
}

/** A language file (Options); `name`: the filter's label. */
export async function pickLanguagePath(dir: string, name: string): Promise<string | null> {
  if (e2e()) return process.env.BASECRAFT_E2E_LANGUAGE_PATH ?? null;
  const opts = { defaultPath: dir, filters: [{ name, extensions: ['json'] }], properties: ['openFile' as const] };
  const win = BrowserWindow.getFocusedWindow();
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  return r.canceled ? null : (r.filePaths[0] ?? null);
}

/** Fichier texte à importer ; `names` : libellés des filtres (langue de l'interface). */
export async function pickImportPath(names: { text: string; all: string }): Promise<string | null> {
  if (e2e()) return process.env.BASECRAFT_E2E_IMPORT_PATH ?? null;
  const opts = {
    filters: [{ name: names.text, extensions: ['txt', 'csv', 'tab', 'asc'] }, { name: names.all, extensions: ['*'] }],
    properties: ['openFile' as const],
  };
  const win = BrowserWindow.getFocusedWindow();
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  return r.canceled ? null : (r.filePaths[0] ?? null);
}

/** e2e: BASECRAFT_E2E_LINK_PATH may hold several paths separated by '|' (never in a path), answered one per call, the last one again after. */
let linkPicks = 0;
const e2eLinkPath = (): string | null => { const l = process.env.BASECRAFT_E2E_LINK_PATH?.split('|'); return l ? l[Math.min(linkPicks++, l.length - 1)]! : null; };

/** A file to link (C1): a BaseCraft base, a SQLite file, an Access file (C2), or any file (its header decides, R7); `names`: the
 *  filters' labels; `first`: the filter shown first (C2 R10). */
export async function pickLinkPath(names: { basecraft: string; sqlite: string; access: string; text: string; excel: string; all: string }, first?: 'basecraft' | 'sqlite' | 'access' | 'text' | 'excel'): Promise<string | null> {
  if (e2e()) return e2eLinkPath();
  const kinds = [
    { kind: 'basecraft', name: names.basecraft, extensions: [FILE_EXTENSION.slice(1)] }, { kind: 'sqlite', name: names.sqlite, extensions: ['sqlite', 'sqlite3', 'db', 'db3'] },
    { kind: 'access', name: names.access, extensions: ['accdb', 'mdb'] },
    // a text or Excel file is linked from its import wizard: its filter only when relinking one of those (first)
    ...(first === 'text' ? [{ kind: 'text', name: names.text, extensions: ['csv', 'txt', 'tab', 'asc'] }] : []),
    ...(first === 'excel' ? [{ kind: 'excel', name: names.excel, extensions: ['xlsx', 'xlsm'] }] : []),
  ];
  const opts = {
    filters: [...kinds.filter((k) => k.kind === first), ...kinds.filter((k) => k.kind !== first), { name: names.all, extensions: ['*'] }]
      .map(({ name, extensions }) => ({ name, extensions })),
    properties: ['openFile' as const],
  };
  const win = BrowserWindow.getFocusedWindow();
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  return r.canceled ? null : (r.filePaths[0] ?? null);
}

/** Classeur Excel à importer (A6). */
export async function pickExcelPath(filterName: string, kind: 'excel' | 'xml' = 'excel'): Promise<string | null> {
  if (e2e()) return (kind === 'xml' ? process.env.BASECRAFT_E2E_XML_PATH : process.env.BASECRAFT_E2E_EXCEL_PATH) ?? null;
  const opts = { filters: [{ name: filterName, extensions: kind === 'xml' ? ['xml'] : ['xlsx', 'xlsm'] }], properties: ['openFile' as const] };
  const win = BrowserWindow.getFocusedWindow();
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  return r.canceled ? null : (r.filePaths[0] ?? null);
}

/** An image file to link (PictureType linked); the main process alone then reads it. e2e: BASECRAFT_E2E_PICTURE_PATH. */
export async function pickPicturePath(filterName: string): Promise<string | null> {
  if (e2e()) return process.env.BASECRAFT_E2E_PICTURE_PATH ?? null;
  const opts = { filters: [{ name: filterName, extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }], properties: ['openFile' as const] };
  const win = BrowserWindow.getFocusedWindow();
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  return r.canceled ? null : (r.filePaths[0] ?? null);
}

/** An Office theme file (.thmx) to import; e2e: BASECRAFT_E2E_THEME_PATH. */
export async function pickThemePath(filterName: string): Promise<string | null> {
  if (e2e()) return process.env.BASECRAFT_E2E_THEME_PATH ?? null;
  const opts = { filters: [{ name: filterName, extensions: ['thmx'] }], properties: ['openFile' as const] };
  const win = BrowserWindow.getFocusedWindow();
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  return r.canceled ? null : (r.filePaths[0] ?? null);
}

/** Where to write an export (A6); `defaultName` is a bare name (no folder), the extension follows `format`. */
export async function pickExportPath(defaultName: string, format: ExportFormat, filterName: string): Promise<string | null> {
  if (e2e()) return process.env.BASECRAFT_E2E_EXPORT_PATH ?? null;
  const extensions = { text: ['csv', 'txt'], excel: ['xlsx'], xml: ['xml'], html: ['html', 'htm'], rtf: ['rtf'], pdf: ['pdf'], dbf: ['dbf'], merge: ['txt'] }[format];
  const base = defaultName.replace(/[\\/:*?"<>|]/g, '_');
  const opts = { defaultPath: join(app.getPath('documents'), `${base}.${extensions[0]}`), filters: [{ name: filterName, extensions }] };
  const win = BrowserWindow.getFocusedWindow();
  const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
  if (r.canceled || !r.filePath) return null;
  return extensions.some((x) => r.filePath.toLowerCase().endsWith(`.${x}`)) ? r.filePath : `${r.filePath}.${extensions[0]}`;
}

/** Where to write a PDF; `filterName` in the interface language. Always ends with .pdf. */
export async function pickPdfPath(defaultName: string, filterName: string): Promise<string | null> {
  if (e2e()) return process.env.BASECRAFT_E2E_PDF_PATH ?? null;
  const opts = { defaultPath: join(app.getPath('documents'), defaultName), filters: [{ name: filterName, extensions: ['pdf'] }] };
  const win = BrowserWindow.getFocusedWindow();
  const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
  if (r.canceled || !r.filePath) return null;
  return r.filePath.toLowerCase().endsWith('.pdf') ? r.filePath : r.filePath + '.pdf';
}

/** Where to write a text file (E1: the import report); `filterName` in the interface language. Always ends with .txt. */
export async function pickTextPath(defaultName: string, filterName: string): Promise<string | null> {
  if (e2e()) return process.env.BASECRAFT_E2E_REPORT_PATH ?? null;
  const opts = { defaultPath: join(app.getPath('documents'), defaultName), filters: [{ name: filterName, extensions: ['txt'] }] };
  const win = BrowserWindow.getFocusedWindow();
  const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
  if (r.canceled || !r.filePath) return null;
  return r.filePath.toLowerCase().endsWith('.txt') ? r.filePath : r.filePath + '.txt';
}

/** Closing while exports run: stop them (true) or keep them running (false). e2e: BASECRAFT_E2E_EXPORT_STOP=keep, else stop. */
export async function askStopExports(count: number, t: { message: string; stop: string; keep: string }): Promise<boolean> {
  if (e2e()) return process.env.BASECRAFT_E2E_EXPORT_STOP !== 'keep';
  const opts = { type: 'warning' as const, message: t.message.replace('{{count}}', String(count)), buttons: [t.stop, t.keep], defaultId: 1, cancelId: 1 };
  const win = BrowserWindow.getFocusedWindow();
  const r = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
  return r.response === 0;
}

/** A program or script of the base is about to be opened: asked here, by main, whatever the page confirmed. Cancel is the default. e2e: BASECRAFT_E2E_RUN_ATTACHMENT=no declines, else accepts. */
export async function askRunAttachment(t: { message: string; open: string; cancel: string }): Promise<boolean> {
  if (e2e()) return process.env.BASECRAFT_E2E_RUN_ATTACHMENT !== 'no';
  const opts = { type: 'warning' as const, message: t.message, buttons: [t.open, t.cancel], defaultId: 1, cancelId: 1 };
  const win = BrowserWindow.getFocusedWindow();
  const r = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
  return r.response === 0;
}

/** A notice with no choice, shown until the function returned is called (« Compacter lors de la fermeture » taking long, the window
 *  possibly gone). Shown by itself, without a parent: it must outlive the window. e2e: no box. */
export function showNotice(message: string, ok: string): () => void {
  if (e2e()) return () => {};
  const done = new AbortController();
  dialog.showMessageBox({ type: 'info', message, buttons: [ok], signal: done.signal }).catch(console.error);
  return () => done.abort();
}

/** Files to attach (C5), several allowed; e2e: BASECRAFT_E2E_ATTACH_PATHS, paths separated by « | ». */
export async function pickAttachmentPaths(): Promise<string[]> {
  if (e2e()) return (process.env.BASECRAFT_E2E_ATTACH_PATHS ?? '').split('|').filter(Boolean);
  const opts = { defaultPath: app.getPath('documents'), properties: ['openFile' as const, 'multiSelections' as const] };
  const win = BrowserWindow.getFocusedWindow();
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  return r.canceled ? [] : r.filePaths;
}

/** Where to save one attachment (Save As); e2e: BASECRAFT_E2E_ATTACH_SAVE_PATH. */
export async function pickAttachmentSavePath(name: string): Promise<string | null> {
  if (e2e()) return process.env.BASECRAFT_E2E_ATTACH_SAVE_PATH ?? null;
  const opts = { defaultPath: join(app.getPath('documents'), name) };
  const win = BrowserWindow.getFocusedWindow();
  const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
  return r.canceled || !r.filePath ? null : r.filePath;
}
