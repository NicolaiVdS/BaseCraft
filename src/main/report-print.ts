// Export PDF et impression d'un état : une fenêtre de travail cachée par tâche, sur la partition bc-print, qui ne charge que
// le document (en mémoire) et les polices embarquées (liste blanche). Jamais montrée ni focalisée ; aucun script de page ;
// aucune requête hors bc-print. Une police embarquée qui ne se charge pas arrête tout (bc:fontMissing) : jamais de repli.
import { app, BrowserWindow, session, shell, type WebContents } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { renameOver } from './exchange/atomic-file';
import { join } from 'node:path';
import type { PrintRequest } from '../shared/api';
import { mailtoUrl, type MailDraft } from './mailto';

import { PREFIX, PRINT_SCHEME, pdfFileName, resolvePrintRequest } from './print-doc';
export { PRINT_SCHEME, pdfFileName, resolvePrintRequest };
const CSP = `default-src 'none'; style-src 'unsafe-inline'; font-src ${PRINT_SCHEME}:; img-src data:`;
/** Documents of the jobs under way, by id (bc-print://doc/<id>). */
const docs = new Map<string, string>();

const e2e = () => process.env.BASECRAFT_E2E === '1' && !app.isPackaged;

/** The embedded fonts: the build's (out/renderer/fonts, inside the package once packaged), the sources' in dev; e2e may
 *  point elsewhere (BASECRAFT_E2E_FONTS_DIR) to test a missing face. */
export function fontsDir(): string {
  if (e2e() && process.env.BASECRAFT_E2E_FONTS_DIR) return process.env.BASECRAFT_E2E_FONTS_DIR;
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) return join(__dirname, '../../src/renderer/public/fonts');
  return join(__dirname, '../renderer/fonts');
}

/** Writes `data` to `path` through a sibling temp file renamed over it: a failure (read-only file, full disk) removes only
 *  the temp file, never the file already there, and never leaves it truncated. `write`: tests force a failure. */
export async function replaceFile(path: string, data: Uint8Array, write: typeof writeFile = writeFile): Promise<void> {
  const tmp = `${path}.${randomUUID()}.tmp`;
  try {
    await write(tmp, data);
    await renameOver(tmp, path);
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
}

/** E2E only: the URLs the print partition refused, and the print jobs answered without the system dialog. */
const e2eLog = { blocked: [] as string[], printed: 0, formsPrinted: 0, hold: undefined as Promise<void> | undefined /* a test's pause inside a form print */, html: '' /* the last document printed or exported */, mail: undefined as { url: string; pdf: string } | undefined /* the last mail draft */ };

/** Serves bc-print on its own partition (never the main window's), refuses every permission and every other URL. After ready. */
export function registerPrintProtocol(): void {
  const ses = session.fromPartition(PRINT_SCHEME);
  ses.protocol.handle(PRINT_SCHEME, async (req) => {
    const r = resolvePrintRequest(req.url, docs);
    if (r?.kind === 'doc') return new Response(r.html, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': CSP } });
    if (r?.kind === 'font') {
      try {
        // allowlisted name, but readFile follows links: fontsDir() must stay a folder the app owns, never a user-writable one
        return new Response(await readFile(join(fontsDir(), r.file)), { headers: { 'content-type': 'font/ttf' } });
      } catch { /* missing file: 404, the font check reports it */ }
    }
    return new Response(null, { status: 404 });
  });
  ses.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  ses.webRequest.onBeforeRequest((d, cb) => {
    // data: never reaches the network (images of the report); everything else but bc-print is cancelled
    const ok = d.url.startsWith(`${PRINT_SCHEME}:`) || d.url.startsWith('data:');
    if (!ok && e2e() && e2eLog.blocked.length < 100) e2eLog.blocked.push(d.url);
    cb({ cancel: !ok });
  });
  if (e2e()) (globalThis as { __bcPrintE2E?: typeof e2eLog }).__bcPrintE2E = e2eLog;
}

// Loads every face the document declares, then waits for document.fonts.ready: the families that did not load.
const FONT_CHECK = 'Promise.all([...document.fonts].map(f => f.load().catch(() => null))).then(() => document.fonts.ready)'
  + '.then(() => [...document.fonts].filter(f => f.status !== "loaded").map(f => f.family))';

/** Loading the document and checking its fonts: past this, the work window is taken as hung. Not applied to the job itself
 *  (the system print dialog stays open as long as the user wants). */
const LOAD_TIMEOUT_MS = 30_000;
/** Work windows alive: destroyed with the main window, so a hung job never keeps the app running. */
const printWindows = new Set<BrowserWindow>();

export function closePrintWindows(): void {
  for (const w of printWindows) if (!w.isDestroyed()) w.destroy();
}

/** Runs `job` on the document loaded in a hidden work window, once every embedded face is loaded; destroys the window.
 *  A renderer that dies, hangs, fails to load or is destroyed rejects bc:printFailed. */
async function withPrintWindow<T>(req: PrintRequest, job: (wc: WebContents) => Promise<T>, ready?: () => void, signal?: AbortSignal): Promise<T> {
  const id = randomUUID();
  docs.set(id, req.html);
  if (e2e()) e2eLog.html = req.html;
  const win = new BrowserWindow({
    show: false, skipTaskbar: true, focusable: false,
    webPreferences: { partition: PRINT_SCHEME, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
  });
  printWindows.add(win);
  let timer: NodeJS.Timeout | undefined;
  let over = false; // the window is destroyed on purpose at the end
  try {
    const wc = win.webContents;
    wc.on('will-navigate', (e) => e.preventDefault());
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    const dead = new Promise<never>((_, reject) => {
      const fail = (why: string) => () => { if (over) return; console.error(`print window: ${why}`); reject(new Error('bc:printFailed')); };
      wc.once('render-process-gone', fail('renderer gone'));
      wc.once('unresponsive', fail('unresponsive'));
      wc.once('did-fail-load', fail('load failed'));
      win.once('closed', fail('destroyed'));
      // Cancel of an export: the work window goes at once (loading, fonts or the PDF in the making), whatever it was doing
      if (signal?.aborted) reject(new Error('bc:exportCancelled')); else signal?.addEventListener('abort', () => reject(new Error('bc:exportCancelled')), { once: true });
    });
    const hung = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('bc:printFailed')), LOAD_TIMEOUT_MS); });
    const missing: unknown = await Promise.race([dead, hung, win.loadURL(PREFIX + id).catch(() => { throw new Error('bc:printFailed'); })
      .then(() => wc.executeJavaScript(FONT_CHECK))]);
    clearTimeout(timer);
    if (!Array.isArray(missing) || missing.length) throw new Error('bc:fontMissing');
    ready?.();
    return await Promise.race([dead, job(wc)]);
  } finally {
    over = true;
    clearTimeout(timer);
    docs.delete(id);
    printWindows.delete(win);
    if (!win.isDestroyed()) win.destroy();
  }
}

/** A4 pages, sized by the document's @page, no margin (the report's margins are in the pages). Rejects bc:fontMissing. */
export function renderToPdf(req: PrintRequest, signal?: AbortSignal): Promise<Buffer> {
  return withPrintWindow(req, (wc) => wc.printToPDF({
    pageSize: 'A4', landscape: req.landscape, printBackground: true, preferCSSPageSize: true, margins: { top: 0, bottom: 0, left: 0, right: 0 },
  }), undefined, signal);
}

/** A table's PDF: A4, the margins and the "page / pages" footer of the print job (the style carries no @page). */
export function renderTablePdf(req: PrintRequest, margins: { top: number; bottom: number; left: number; right: number }, footer: string, signal?: AbortSignal): Promise<Buffer> {
  return withPrintWindow(req, (wc) => wc.printToPDF({
    pageSize: 'A4', landscape: req.landscape, printBackground: true, margins, displayHeaderFooter: true, headerTemplate: '<span></span>', footerTemplate: footer,
  }), undefined, signal);
}

/** E6d (macro EMailDatabaseObject): the report as a PDF in <temp>/BaseCraft-mail/<random folder>/<report name>.pdf, then a new message in the user's
 *  mail program (mailto:, recipient, subject and text filled), then the PDF shown in its folder: the user drags it into the message. Nothing is sent
 *  by BaseCraft. Rejects bc:writeFailed (PDF), bc:fontMissing…; bc:mailUnavailable once the PDF is shown, when no mail program opened. E2E: nothing is
 *  opened, the URL and the PDF path are logged. */
export async function mailPdf(req: PrintRequest, mail: MailDraft): Promise<void> {
  let url: string;
  try { url = mailtoUrl(mail); } catch { throw new Error('bc:invalidArgument'); }   // a lone surrogate in a field
  if (url.length > 2000) throw new Error('bc:invalidArgument');   // recipients and subject alone are too long for a mail link
  const pdf = await renderToPdf(req);
  let file: string;
  try {
    // a folder of its own made by mkdtemp: the user's alone (0700), never one somebody else prepared in a shared temp folder
    file = join(await mkdtemp(join(app.getPath('temp'), MAIL_PREFIX)), pdfFileName(req.name));
    await replaceFile(file, pdf);
  } catch (e) {
    console.error(e);
    throw new Error('bc:writeFailed');
  }
  if (e2e()) { e2eLog.mail = { url, pdf: file }; return; }
  const opened = await shell.openExternal(url).then(() => true, () => false);
  shell.showItemInFolder(file);
  if (!opened) throw new Error('bc:mailUnavailable');
}

const MAIL_PREFIX = 'BaseCraft-mail-';
/** At application start: the draft folders older than an hour go (best effort; a younger one may be another running BaseCraft's, its PDF
 *  not attached yet). Only real folders named by the prefix: a link planted there is left alone.
 *  ponytail: a draft's PDF lives until a start more than an hour later; a mail program may still hold one until then. */
export async function clearMailDrafts(temp = app.getPath('temp'), now = Date.now()): Promise<void> {
  for (const d of await readdir(temp, { withFileTypes: true }).catch(() => [])) {
    if (!d.isDirectory() || !d.name.startsWith(MAIL_PREFIX)) continue;
    const p = join(temp, d.name);
    if (await stat(p).then((s) => now - s.mtimeMs > 3_600_000, () => false)) await rm(p, { recursive: true, force: true }).catch(() => {});
  }
}

/** The system print dialog. E2E: the document is loaded and its fonts checked, then 'printed' without any dialog. */
/** `ready`: the document is laid out and the dialog is about to open (the status bar's job of a long report ends here). */
export function printDocument(req: PrintRequest, ready?: () => void): Promise<'printed' | 'canceled'> {
  return withPrintWindow(req, (wc) => {
    if (e2e()) { e2eLog.printed++; return Promise.resolve('printed'); }
    return new Promise((resolve, reject) => {
      try {
        wc.print({ silent: false, printBackground: true, landscape: req.landscape, pageSize: 'A4', margins: { marginType: 'none' } }, (ok, reason) => {
          if (ok) resolve('printed');
          // Electron reports the Cancel of the dialog as "Print job canceled" (older versions: "cancelled")
          else if (/cancel/i.test(reason)) resolve('canceled');
          else { console.error('print failed:', reason); reject(new Error('bc:printFailed')); }
        });
      } catch (e) {
        console.error(e);
        reject(new Error('bc:printFailed'));
      }
    });
  }, ready);
}

/** A form's current record: the main window itself, which the renderer has marked for print (print CSS shows only the form).
 *  E2E: counted, no dialog. */
export function printMainWindow(win: BrowserWindow): Promise<'printed' | 'canceled'> {
  if (e2e()) { e2eLog.formsPrinted++; return Promise.resolve(e2eLog.hold).then(() => 'printed' as const); }
  return new Promise((resolve, reject) => {
    try {
      win.webContents.print({ silent: false, printBackground: true }, (ok, reason) => {
        if (ok) resolve('printed');
        else if (/cancel/i.test(reason)) resolve('canceled');
        else { console.error('print failed:', reason); reject(new Error('bc:printFailed')); }
      });
    } catch (e) {
      console.error(e);
      reject(new Error('bc:printFailed'));
    }
  });
}
