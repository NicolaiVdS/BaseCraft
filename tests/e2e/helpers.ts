import { _electron, expect, test, type ElectronApplication, type Locator, type Page, type TestInfo } from '@playwright/test';
import { copyFileSync, linkSync, mkdtempSync, readFileSync, realpathSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { installDialogCheck } from './dialog-check';
import { createBaseFile, FILE_EXTENSION, openBaseFile } from '../../src/main/db/file-format';
import { saveObject } from '../../src/main/db/objects';
import type { BasecraftApi } from '../../src/shared/api';
import type { DesignDoc } from '../../src/shared/design/model';
import { seedSales, seedSalesRelation } from '../../src/main/query/test-db';
import { createTable } from '../../src/main/db/schema';
import { FACTURES_FIELDS, FACTURES_REPORT, FACTURES_ROWS } from '../../src/shared/report/fixtures/factures';

/** What a failed test's windows showed (the CI keeps test-results/ of a failed run): a failure seen only there is otherwise
 *  without a trace of the screen. Each window is captured when the test closes its app, and shortly before the test's time
 *  runs out (a test that times out never reaches its close). Written before the outcome is known, since a failed test stops
 *  its worker at once; a test that passed has its captures removed at the next launch, or when the worker ends. */
const captures = new Map<TestInfo, { from: number; files: string[] }>();
function dropPassed(running?: TestInfo): void {
  for (const [info, c] of captures) {
    if (info === running) continue;
    captures.delete(info);
    if (info.status !== info.expectedStatus) continue;
    try {
      for (const f of c.files) rmSync(f, { force: true });
      rmdirSync(info.outputDir); // refused while the test's own files are there
    } catch { /* left: a stray capture of a test that passed */ }
  }
}
process.on('exit', () => dropPassed());
function captureOnFailure(app: ElectronApplication, from: number): void {
  let info: TestInfo;
  try { info = test.info(); } catch { return; } // not in a test
  dropPassed(info);
  const c = captures.get(info) ?? { from, files: [] };
  captures.set(info, c);
  const shoot = async (label: string) => {
    for (const w of app.windows()) {
      const file = info.outputPath(`${label}-${c.files.length + 1}.png`);
      c.files.push(file);
      await w.screenshot({ path: file, timeout: 3000 }).catch(() => { /* closed already, or not answering */ });
    }
  };
  // ponytail: the test's start is taken as its first launch; a setup of more than 3 s before it and the capture comes too late
  const timer = setInterval(() => {
    if (captures.get(info) !== c) return clearInterval(timer); // the test is over, its app was never closed
    if (info.timeout <= 0 || Date.now() < c.from + info.timeout - 3000) return;
    clearInterval(timer);
    void shoot('at-timeout');
  }, 500);
  timer.unref();
  const close = app.close.bind(app);
  app.close = async () => { clearInterval(timer); await shoot('at-close'); await close(); };
}

export async function launchApp(
  opts: { args?: string[]; env?: Record<string, string>; userDataDir?: string; untrusted?: boolean; waitOpen?: boolean; runtime?: boolean; enterMovesDown?: boolean } = {},
): Promise<{ app: ElectronApplication; page: Page; userDataDir: string }> {
  const from = Date.now();
  const userDataDir = opts.userDataDir ?? mkdtempSync(join(tmpdir(), 'basecraft-'));
  // Bases seeded in the temporary folder are trusted (their active content is enabled), unless `untrusted`: nothing is then.
  const trust: Record<string, string> = {};
  if (!opts.untrusted) {
    trust.BASECRAFT_E2E_TRUST_CONFIG = join(userDataDir, 'e2e-trusted-folders.json');
    writeFileSync(trust.BASECRAFT_E2E_TRUST_CONFIG, JSON.stringify({ trustedFolders: [{ path: realpathSync.native(tmpdir()), subfolders: true }] }));
  }
  // O2 R16: specs written when a grid's Enter saved the cell and went down (Glide's) keep that move through Access's own
  // « Déplacement après saisie : Enregistrement suivant », in settings.json before the start (the other settings kept); the
  // default (« Champ suivant ») is tested in edit-keys-*.spec.ts.
  if (opts.enterMovesDown) {
    const file = join(userDataDir, 'settings.json');
    let kept: Record<string, unknown> = {};
    try { kept = JSON.parse(readFileSync(file, 'utf8')); } catch { /* none yet */ }
    writeFileSync(file, JSON.stringify({ ...kept, moveAfterEnter: 'nextRecord' }));
  }
  const env = { ...process.env, BASECRAFT_E2E: '1', BASECRAFT_USER_DATA: userDataDir, ...trust, ...opts.env } as Record<string, string>;
  if (opts.untrusted) delete env.BASECRAFT_E2E_TRUST_CONFIG;
  delete env.ELECTRON_RUN_AS_NODE; // sinon Electron démarre comme Node simple
  // runtime: the base is opened as a .basecraftr (runtime mode of the full application). The .basecraftr is a hard link of the
  // .basecraft (same data, so a spec still reads what the session wrote; a copy where the volume cannot link).
  const args = (opts.args ?? []).map((a) => {
    if (!opts.runtime || !a.toLowerCase().endsWith(FILE_EXTENSION)) return a;
    const r = a + 'r';
    try { rmSync(r, { force: true }); } catch { return r; } // still open by a first window: reuse it
    try { linkSync(a, r); } catch { copyFileSync(a, r); }
    return r;
  });
  const app = await _electron.launch({ args: ['.', ...args], env });
  captureOnFailure(app, from);
  // waitOpen false: a startup that quits at once (AutoExec = Quit) can close the window under these steps; that is not a failure.
  let page = undefined as unknown as Page;
  try {
    page = await app.firstWindow();
    // The window stays hidden (main/index.ts): the page must still behave as focused for the grid's editors.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await page.waitForSelector('[data-testid="app-root"]', { state: 'attached' });
  } catch (e) {
    if (opts.waitOpen !== false) throw e;
  }
  // A base named on the command line opens in the main process after the window loads (main/index.ts): wait until it is open
  // (its lock taken, or found held by another instance). A second instance launched next then always finds the first one's
  // lock and opens read-only, however slow the machine; a fixed wait for the banner raced both the open and the lock.
  // waitOpen false: a base whose startup closes it or quits at once (its open state may never be seen).
  if (opts.waitOpen !== false && args.some((a) => /\.basecraftr?$/i.test(a))) {
    await expect.poll(() => page.evaluate(() => (window as unknown as { basecraft: BasecraftApi }).basecraft.base.state()),
      { timeout: 20_000, message: 'the base given on the command line opens' }).not.toBeNull();
  }
  // Batch 27: BASECRAFT_DIALOG_CHECK = a file, every dialog the specs open is checked (dialog-check.ts); BASECRAFT_DIALOG_SIZE = 1000x620 resizes the window.
  if (process.env.BASECRAFT_DIALOG_CHECK && page) {
    const size = /^(\d+)x(\d+)$/.exec(process.env.BASECRAFT_DIALOG_SIZE ?? '');
    if (size) await app.evaluate(({ BrowserWindow }, [w, h]) => { const b = BrowserWindow.getAllWindows()[0]; b.setMinimumSize(300, 300); b.setSize(w, h); }, [Number(size[1]), Number(size[2])]);
    const flush = await installDialogCheck(page, process.env.BASECRAFT_DIALOG_CHECK);
    const close = app.close.bind(app);
    app.close = async () => { await flush(); await close(); };
  }
  // The end of every spec: the typing gate's 2 s bound (typing-gate.ts) must never have expired. Each expiry is a gesture held for nothing; the spec fails on it.
  const close = app.close.bind(app);
  app.close = async () => {
    const expired = page && !page.isClosed() ? await page.evaluate(() => (window as unknown as { __bcValve?: () => string[] }).__bcValve?.() ?? []).catch(() => [] as string[]) : [];
    await close();
    if (expired.length && !process.env.BC_VALVE_OK) throw new Error(`the typing gate's 2 s bound expired ${expired.length} time(s) (last reason: ${expired.at(-1)}; all: ${expired.map((x) => (process.env.BC_VALVE_FULL ? x : x.split(" | ")[0])).join(" ;; ")})`);
  };
  return { app, page, userDataDir };
}

/** File › Options › « Base de données active » (O1): the Backstage must be open; « Générales » is the category shown on entry. */
export async function openDbOptions(page: Page): Promise<void> {
  await page.getByTestId('bs-options').click();
  await page.getByTestId('opt-cat-currentDb').click();
  await expect(page.getByTestId('opt-db')).toBeVisible();
}

/** Default column width of a table or query datasheet (O2 R12, G2): 1 417 twips, every type. */
export const DEFAULT_COL_PX = 1417 / 15;
/** x, from the canvas' left edge, of a table or query datasheet's column (after the 44 px row selector): every column
 *  DEFAULT_COL_PX wide unless `widths` (px, from column 0) says otherwise. The one place the geometry lives (R16). */
export function colLeft(col: number, widths: number[] = []): number {
  let x = 44;
  for (let c = 0; c < col; c++) x += widths[c] ?? DEFAULT_COL_PX;
  return x;
}

/** Creates a base in a fresh temporary folder, lets `setup` fill it (createTable, insertRow…), closes it, returns its path.
 *  An asynchronous setup (insertRow is async) gives a promise of the path. */
export function seedBase(name: string, setup?: (db: DatabaseSync) => void): string;
export function seedBase(name: string, setup: (db: DatabaseSync) => Promise<void>): Promise<string>;
export function seedBase(name: string, setup?: (db: DatabaseSync) => void | Promise<void>): string | Promise<string> {
  const p = join(mkdtempSync(join(tmpdir(), 'basecraft-seed-')), name.endsWith(FILE_EXTENSION) ? name : name + FILE_EXTENSION);
  createBaseFile(p, '0.0.0');
  const { db } = openBaseFile(p, 'write', '0.0.0');
  let pending: void | Promise<void>;
  try {
    pending = setup?.(db);
  } catch (e) {
    db.close();
    throw e;
  }
  if (pending instanceof Promise) return pending.then(() => p).finally(() => db.close());
  db.close();
  return p;
}

/** A base left by a crash: a hot journal (uncommitted rows already spilled to the file) and a lock whose holder is long gone. It opens
 *  read-only and `needsRecovery` (session.test.ts has the same recipe); the banner's take-over recovers it. Returns its path.
 *  `setup` fills it first, committed (as seedBase). */
export function seedCrashed(name: string, setup?: (db: DatabaseSync) => void): string {
  const src = seedBase(`${name}-src`, setup);
  const p = join(mkdtempSync(join(tmpdir(), 'basecraft-seed-')), name + FILE_EXTENSION);
  const w = new DatabaseSync(src);
  try {
    w.exec('PRAGMA cache_size=5; CREATE TABLE big(x)');
    w.exec('BEGIN');
    for (let i = 0; i < 300; i++) w.prepare('INSERT INTO big VALUES (?)').run('y'.repeat(2000) + i);
    copyFileSync(src, p);
    copyFileSync(`${src}-journal`, `${p}-journal`);
    w.exec('ROLLBACK');
  } finally {
    w.close();
  }
  writeFileSync(`${p}.lock`, JSON.stringify({ user: 'u', host: hostname(), pid: process.pid, sessionId: 'dead', heartbeatAt: new Date(0).toISOString() }), 'utf8');
  return p;
}

/** A base file read raw, read-only (the app may hold its lock), waiting out a write in progress (5 s busy timeout). */
export function inFile<T>(path: string, sql: string): T[] {
  const db = new DatabaseSync(path, { readOnly: true, timeout: 5000 });
  try { return db.prepare(sql).all() as T[]; } finally { db.close(); }
}

/** A form saved in a seeded base (inside `seedBase`'s setup), as the foundation stores it. */
export function seedForm(db: DatabaseSync, name: string, doc: DesignDoc): void {
  const r = saveObject(db, 'form', name, doc, null);
  if (!r.ok) throw new Error(`seedForm ${name}: ${r.reason}`);
}

/**
 * A form's datasheet (a subform's, FormDatasheet) inside `frame`: Glide's accessible cells, clicked where its columns are — row
 * selector 44 px, header 34, rows 30, then `widths` (px: each column as wide as its control, twips / 15).
 */
export function formGrid(page: Page, frame: Locator, widths: number[]) {
  const MARKER = 44, HEADER = 34, ROW = 30;
  const editor = page.locator('#portal textarea, #portal input');
  return {
    frame,
    count: frame.getByTestId('nav-record-count'),
    add: frame.getByTestId('nav-new'),
    error: frame.getByTestId('form-datasheet-error'),
    cell: (col: number, row: number) => frame.getByTestId(`glide-cell-${col + 1}-${row}`),
    /** A click on the cell, nothing awaited (a row not there yet). */
    async at(col: number, row: number) {
      const b = (await frame.getByTestId('data-grid-canvas').boundingBox())!;
      const left = widths.slice(0, col).reduce((a, w) => a + w, 0);
      await page.mouse.click(b.x + MARKER + left + 20, b.y + HEADER + row * ROW + ROW / 2);
    },
    /** A click on the cell: then selected, the focus in the grid (Glide may keep it on its scroller until the row is drawn; typing
     *  goes to the cell) or in its editor (a click on the cell already selected opens it, as Glide does). */
    async click(col: number, row: number) {
      await this.at(col, row);
      await expect(this.cell(col, row)).toHaveAttribute('aria-selected', 'true');
      await expect.poll(() => frame.evaluate((el) => el.contains(document.activeElement) || !!document.activeElement?.closest('#portal'))).toBe(true);
    },
    /** Types in the selected cell (the first key opens Glide's editor) or in its open editor (its text replaced); Enter commits it. */
    async type(text: string) {
      if (await editor.count()) {
        await page.keyboard.press('ControlOrMeta+A');
        await page.keyboard.type(text);
      } else {
        await page.keyboard.press(text[0]!);
        await expect(editor.first()).toBeFocused();
        await page.keyboard.type(text.slice(1));
      }
      await page.keyboard.press('Enter');
      await expect(editor).toHaveCount(0);
    },
  };
}

/** A3's saved queries of the test base: a parameter query, a one-table query (updatable) and a join (read-only). */
export const SALES_QUERIES: [string, string][] = [
  ['QDepuis', 'SELECT [N°], Montant, Le FROM Commandes WHERE Le >= [Date début :];'],
  ['QClientsLyon', 'SELECT * FROM [Clients] WHERE [Ville] = "Lyon";'],
  ['QVentes', 'SELECT Clients.Nom, Commandes.Montant, Commandes.Le FROM Clients INNER JOIN Commandes ON Clients.[N°] = Commandes.Client;'],
];
/** A3's test base (Clients / Commandes, relation ClientsCommandes, src/main/query/test-db.ts) with SALES_QUERIES saved. */
export function seedSalesE2E(name: string): string {
  return seedBase(name, (db) => {
    seedSales(db);
    seedSalesRelation(db);
    for (const [q, sql] of SALES_QUERIES) saveObject(db, 'query', q, { formatVersion: '1.0', sql }, null);
  });
}

/** Commandes with 2000 rows, and queries over three copies of it whose Like criterion is false: their count never ends
 *  (QLente: a select query; QLenteAction: a Make-Table query). */
export function seedSlow(name: string): string {
  return seedBase(name, (db) => {
    seedSales(db);
    const o = db.prepare('INSERT INTO "Commandes" ("Client", "Montant", "Le") VALUES (1, 1, \'2026-10-01 00:00:00\')');
    db.exec('BEGIN');
    for (let i = 0; i < 1995; i++) o.run();
    db.exec('COMMIT'); // one write to disk, not 1995
    saveObject(db, 'query', 'QLente', { formatVersion: '1.0', sql: 'SELECT a.[N°] FROM Commandes AS a, Commandes AS b, Commandes AS c WHERE a.Le & b.Le & c.Le Like "*zz*";' }, null);
    saveObject(db, 'query', 'QLenteAction', { formatVersion: '1.0', sql: 'SELECT a.[N°] INTO Lente FROM Commandes AS a, Commandes AS b, Commandes AS c WHERE a.Le & b.Le & c.Le Like "*zz*";' }, null);
  });
}

/** Table Factures (FACTURES_FIELDS, FACTURES_ROWS) and the report « Factures par client » (FACTURES_REPORT). */
export function seedReportsE2E(db: DatabaseSync): void {
  createTable(db, { name: 'Factures', fields: FACTURES_FIELDS.map((f) => ({ name: f.name, props: f.props })) });
  const insert = db.prepare('INSERT INTO "Factures" VALUES (?, ?, ?, ?, ?)');
  for (const r of FACTURES_ROWS) insert.run(...(r as (string | number | null)[]));
  const ok = saveObject(db, 'report', 'Factures par client', FACTURES_REPORT, null);
  if (!ok.ok) throw new Error(ok.reason);
}

export type DomLayout = { pages: { bands: { section: string; top: number; height: number; lines: [string, number, number, number][] }[] }[] };

/** The layout model as the active Print Preview draws it, read from the data-* attributes of every page (stepping with
 *  « suivant »). Twips; a line is [text, x, y, width] with x and y in its band (the text box's left/top + the line's). */
export async function layoutFromDom(page: Page): Promise<DomLayout> {
  const doc = page.locator('.doc:not([hidden])');
  const nav = (k: string) => doc.getByTestId(`preview-nav-${k}`);
  await doc.getByTestId('report-pages').waitFor({ state: 'visible' }); // the fonts are loaded
  if (await nav('first').isEnabled()) await nav('first').click();
  await doc.locator('.bc-page[data-page="1"]').waitFor();
  const pages = new Map<number, DomLayout['pages'][number]>();
  for (;;) {
    const shown = await doc.locator('.bc-page').evaluateAll((els) => els.map((p) => {
      const tw = (pt: string) => Math.round(parseFloat(pt) * 20); // inline lengths are twips / 20, in pt
      return [Number((p as HTMLElement).dataset.page), { bands: [...p.querySelectorAll<HTMLElement>(':scope > .bc-band')].map((b) => ({
        section: b.dataset.section!, top: Number(b.dataset.top), height: Number(b.dataset.height),
        lines: [...b.querySelectorAll<HTMLElement>('.bc-line')].map((l): [string, number, number, number] => {
          const box = l.parentElement!.style;
          return [l.textContent ?? '', tw(box.left) + Number(l.dataset.x), tw(box.top) + Number(l.dataset.y), Number(l.dataset.w)];
        }),
      })) }] as const;
    }));
    for (const [n, p] of shown) pages.set(n, p);
    if (!(await nav('next').isEnabled())) break;
    const next = Math.max(...pages.keys()) + 1;
    await nav('next').click();
    await doc.locator(`.bc-page[data-page="${next}"]`).waitFor();
  }
  return { pages: [...pages].sort((a, b) => a[0] - b[0]).map(([, p]) => p) };
}

/** Affichage (the ribbon's split button) lists the views it shows: a view alone in its group keeps its own button. */
export async function pickView(page: Page, id: string): Promise<void> {
  if (!(await page.getByTestId('cmd-viewMenu').count())) return page.getByTestId(`cmd-${id}`).click();
  await page.getByTestId('cmd-viewMenu').click();
  await page.getByTestId(`view-item-${id}`).click();
}

/** Checks one view: its item in Affichage's list (opened, then closed with Escape), or its own button. */
export async function checkView(page: Page, id: string, check: (view: Locator) => Promise<void>): Promise<void> {
  if (!(await page.getByTestId('cmd-viewMenu').count())) return check(page.getByTestId(`cmd-${id}`));
  await page.getByTestId('cmd-viewMenu').click();
  await check(page.getByTestId(`view-item-${id}`));
  await page.keyboard.press('Escape');
}

/** The text of a SQL view or module editor (CodeMirror): its document. */
export const editorText = (box: Locator): Promise<string> => box.evaluate((el) => [...el.querySelectorAll('.cm-line')].map((l) => l.textContent).join(String.fromCharCode(10)));
/** `expect(box).toHaveValue(want)` for a CodeMirror editor. */
export const expectSql = (box: Locator, want: string | RegExp) =>
  want instanceof RegExp ? expect.poll(() => editorText(box)).toMatch(want) : expect.poll(() => editorText(box)).toBe(want);

/** External Data > New Data Source: opens the menu and its side list, then clicks the entry (`cmd-importExcel`, `cmd-linkAccess`...). */
export async function clickDataSource(page: Page, testId: string): Promise<void> {
  const group = /^cmd-import(Excel|Xml|Text)$/.test(testId) ? 'file' : testId === 'cmd-importOdbc' ? 'other' : 'database';
  await page.getByTestId('cmd-newDataSource').click();
  await page.getByTestId(`nds-${group}`).click();
  await page.getByTestId(testId).click();
}

/** The text of a job of the status bar (exchange.jobs.<kind>) with its object put in, as the line shows it. */
export const jobText = (text: string, object = ''): string => text.replace('{{object}}', object).replace(/\s+/g, ' ').replace(/\s*[:：]\s*$/, '').trim();
