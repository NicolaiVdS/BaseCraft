import { test, expect } from '@playwright/test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { seedSales } from '../../src/main/query/test-db';
import { saveStartupOptions } from '../../src/main/db/startup';
import { DEFAULT_STARTUP } from '../../src/shared/startup';
import { launchApp, seedBase } from './helpers';

const fr = JSON.parse(readFileSync(join(__dirname, '../../src/shared/i18n/fr.json'), 'utf8'));
const startExport = async (page: import('@playwright/test').Page) => {
  await page.getByTestId('nav-item-Commandes').click({ button: 'right' });
  await page.getByTestId('nav-menu-export').click();
  await page.getByTestId('nav-menu-export-text').click();
  await page.getByTestId('export-text-ok').click();
};

// Batch 33: an export blocks ITS window (veil, status bar alive), nothing behind answers, then Cancel and everything works again.
// The export waits while a hold file exists (BASECRAFT_E2E_EXPORT_HOLD_FILE), so that the gestures have all the time they need.
test('ten gestures during an export change nothing; Cancel; the window works again', async () => {
  test.setTimeout(240_000);
  const dir = mkdtempSync(join(tmpdir(), 'basecraft-expblock-'));
  const hold = join(dir, 'hold');
  const out = join(dir, 'sortie.csv');
  writeFileSync(hold, '1');
  writeFileSync(out, 'ancien');
  const base = seedBase('export-blocking', (db) => seedSales(db));
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'fr-FR', BASECRAFT_E2E_EXPORT_PATH: out, BASECRAFT_E2E_EXPORT_HOLD_FILE: hold, BASECRAFT_E2E_EXPORT_STOP: 'keep' } });
  try {
    await page.getByTestId('nav-item-Clients').dblclick();
    await expect(page.getByTestId('doc-tab-Clients')).toBeVisible();
    await expect(page.getByTestId('datasheet').getByTestId('data-grid-canvas')).toBeVisible();
    const tabs = () => page.locator('[data-testid^="doc-tab-"]').count();
    const was = { tabs: await tabs(), noms: names(base), full: await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isFullScreen()) };

    await page.getByTestId('nav-item-Commandes').click({ button: 'right' });
    await page.getByTestId('nav-menu-export').click();
    await page.getByTestId('nav-menu-export-text').click();
    await page.getByTestId('export-text-ok').click();
    await expect(page.getByTestId('job-veil')).toBeVisible();
    await expect(page.getByTestId('export-job-cancel')).toBeFocused();
    await expect(page.getByTestId('export-job')).toHaveCount(1);

    const box = await page.getByTestId('datasheet').getByTestId('data-grid-canvas').boundingBox();
    // 1 typing in the datasheet, 2 Ctrl+S, 3 Delete in the pane, 4 closing the tab, 5 Alt (KeyTips), 6 a click on the ribbon,
    // 7 F11, 8 Ctrl+F4, 9 the window's cross, 10 dropping a file
    await page.mouse.click(box!.x + 120, box!.y + 40);
    await page.keyboard.type('zzz');
    await page.keyboard.press('Control+s');
    await page.getByTestId('nav-item-Clients').click({ force: true });
    await page.keyboard.press('Delete');
    await page.locator('[data-testid="doc-tab-Clients"]').click({ force: true, button: 'middle' });
    await page.keyboard.press('Alt');
    await page.getByTestId('ribbon-tab-externalData').click({ force: true });
    await page.keyboard.press('F11');
    await page.keyboard.press('Control+F4');
    await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.close(); });
    await page.evaluate(() => {
      const dt = new DataTransfer();
      dt.items.add(new File(['a;b\n1;2\n'], 'depose.csv', { type: 'text/csv' }));
      for (const type of ['dragenter', 'dragover', 'drop']) document.body.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
    });
    await page.waitForTimeout(600);

    // nothing changed: same tabs, no editor, no KeyTips, no dialog, the ribbon tab and the screen mode as before, the data as before, the window still there, the job still running
    expect(await tabs()).toBe(was.tabs);
    await expect(page.getByTestId('grid-editor-portal').locator('textarea, input:not([data-ds-hidden])')).toHaveCount(0);
    await expect(page.locator('[data-testid^="keytip-"]')).toHaveCount(0);
    await expect(page.getByTestId('modal')).toHaveCount(0);
    await expect(page.getByTestId('ribbon-tab-home')).toHaveAttribute('aria-selected', 'true');
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isFullScreen())).toBe(was.full);
    expect(names(base)).toEqual(was.noms);
    await expect(page.getByTestId('export-job')).toHaveCount(1);

    // Cancel: the old file stays, the window answers again
    await page.getByTestId('export-job-cancel').click();
    await expect(page.getByTestId('modal')).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('modal-btn-ok').click();
    await expect(page.getByTestId('job-veil')).toHaveCount(0);
    // what was typed during the export (job-gate comes before the typing gate of the forms) is dropped, never played into the window afterwards
    await page.waitForTimeout(600);
    await expect(page.getByTestId('grid-editor-portal').locator('textarea, input:not([data-ds-hidden])')).toHaveCount(0);
    expect(names(base)).toEqual(was.noms);
    await page.getByTestId('ribbon-tab-externalData').click();
    await expect(page.getByTestId('ribbon-tab-externalData')).toHaveAttribute('aria-selected', 'true');
    await page.getByTestId('nav-item-Commandes').dblclick();
    await expect(page.getByTestId('doc-tab-Commandes')).toBeVisible();
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

function names(base: string): string[] {
  const db = new DatabaseSync(base, { readOnly: true });
  try { return (db.prepare('SELECT * FROM "Clients" ORDER BY 1').all() as Record<string, unknown>[]).map((r) => JSON.stringify(r)); } finally { db.close(); }
}


test('Esc at once cancels (from the first moment), and the error box closes with Esc as the success box does', async () => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), 'basecraft-expesc-'));
  const hold = join(dir, 'hold');
  writeFileSync(hold, '1');
  const base = seedBase('export-esc', (db) => seedSales(db));
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'fr-FR', BASECRAFT_E2E_EXPORT_PATH: join(dir, 'o.csv'), BASECRAFT_E2E_EXPORT_HOLD_FILE: hold, BASECRAFT_E2E_EXPORT_STOP: 'keep' } });
  try {
    await startExport(page);
    await expect(page.getByTestId('job-veil')).toBeAttached(); // the window is taken from the start (the veil is still clear, the line not there yet): Esc cancels already
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('modal')).toContainText(fr.exchange.stopped, { timeout: 20_000 });
    await page.waitForTimeout(700);
    await page.keyboard.press('Escape'); // the box of a stopped export closes with Esc
    await expect(page.getByTestId('modal')).toHaveCount(0);
    await expect(page.getByTestId('job-veil')).toHaveCount(0);
    // an error: the same
    await app.evaluate(() => { process.env.BASECRAFT_E2E_EXPORT_PATH = '/nonexistent-folder/x/sortie.csv'; });
    rmSync(hold);
    await startExport(page);
    await expect(page.getByTestId('modal')).toContainText(fr.dialog.error.writeFailed, { timeout: 20_000 });
    await page.waitForTimeout(700);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('modal')).toHaveCount(0);
    await page.getByTestId('nav-item-Clients').dblclick();
    await expect(page.getByTestId('doc-tab-Clients')).toBeVisible();
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('status bar hidden by the base: the line and Cancel are there at once; a page reloaded during the export gets them back, and the result at the end', async () => {
  test.setTimeout(180_000);
  const dir = mkdtempSync(join(tmpdir(), 'basecraft-expreload-'));
  const hold = join(dir, 'hold');
  const out = join(dir, 'o.csv');
  writeFileSync(hold, '1');
  const base = seedBase('export-reload', (db) => { seedSales(db); saveStartupOptions(db, { ...DEFAULT_STARTUP, statusBar: false }); });
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'fr-FR', BASECRAFT_E2E_EXPORT_PATH: out, BASECRAFT_E2E_EXPORT_HOLD_FILE: hold, BASECRAFT_E2E_EXPORT_STOP: 'keep' } });
  try {
    await expect(page.locator('footer.status')).toHaveCount(0);
    await startExport(page);
    await expect(page.getByTestId('job-veil')).toBeVisible();
    await expect(page.getByTestId('export-job-cancel')).toBeVisible({ timeout: 3000 });
    await page.reload();
    await expect(page.getByTestId('job-veil')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('export-job-cancel')).toBeVisible({ timeout: 3000 });
    rmSync(hold);
    await expect(page.getByTestId('modal')).toContainText(fr.exchange.doneFile.replace('{{file}}', out), { timeout: 30_000 });
    await page.getByTestId('modal-btn-ok').click();
    await expect(page.getByTestId('job-veil')).toHaveCount(0);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// A Compact whose page was reloaded while it ran: the new page has the veil and the line, and the end box of the page that started it.
test('Compact: a page reloaded during it gets the veil, the line, and the end message', async () => {
  test.setTimeout(180_000);
  const dir = mkdtempSync(join(tmpdir(), 'basecraft-cmpreload-'));
  const hold = join(dir, 'hold');
  writeFileSync(hold, '1');
  const base = seedBase('compact-reload', (db) => seedSales(db));
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'fr-FR', BASECRAFT_E2E_EXPORT_HOLD_FILE: hold } });
  try {
    await page.getByTestId('ribbon-tab-databaseTools').click();
    await page.getByTestId('cmd-compactRepair').click();
    await expect(page.getByTestId('job-veil')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('job-veil')).toBeVisible({ timeout: 20_000 });
    rmSync(hold);
    await expect(page.getByTestId('modal')).toContainText(fr.compact.title, { timeout: 30_000 });
    await expect(page.getByTestId('modal')).toContainText('Sauvegarde');
    await page.getByTestId('modal-btn-ok').click();
    await expect(page.getByTestId('job-veil')).toHaveCount(0);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// The status bar is one line at every width, language and zoom: the file name gives way first, then the verb, the object last, never Cancel, which stays in its line and in sight.
for (const [lang, region] of [['en', 'en-US'], ['fr', 'fr-FR'], ['de', 'de-DE'], ['es', 'es-ES'], ['it', 'it-IT'], ['ja', 'ja-JP'], ['ko', 'ko-KR'], ['nl', 'nl-NL'], ['pl', 'pl-PL'], ['pt', 'pt-PT'], ['zh', 'zh-CN']] as const) {
  test(`status bar, one line, Cancel in sight: ${lang}, 900 to 1600 px, zoom 100 to 200 %`, async () => {
    test.setTimeout(240_000);
    const { app, page } = await launchApp({ args: [seedBase('status-width', (db) => seedSales(db))], env: { BASECRAFT_REGION: region } });
    try {
      const jobs = [
        { id: 'a', object: 'Commandes', file: 'C:\\Users\\quelqu-un\\Documents\\Un dossier au nom très long\\ventes-annuelles.xlsx', done: 1200, total: 4500000, cancelling: false, started: Date.now() - 2000 },
        ...Array.from({ length: 49 }, (_, i) => ({ id: `q${i}`, object: `Une table qui porte un très long nom numéro ${i}`, file: '', done: i, total: 100, cancelling: false, kind: 'saveAs', cancellable: true, started: Date.now() - 1000 })),
      ];
      for (const zoom of [1, 1.5, 2]) {
        for (const width of [900, 1000, 1150, 1300, 1600]) {
          await app.evaluate(({ BrowserWindow }, [w, z]) => { const win = BrowserWindow.getAllWindows()[0]!; win.setSize(w!, 700); win.webContents.setZoomFactor(z!); }, [width, zoom]);
          await page.waitForTimeout(250);
          await app.evaluate(({ BrowserWindow }, js) => { BrowserWindow.getAllWindows()[0]!.webContents.send('bc:exchange:jobs', js); }, jobs);
          await expect(page.getByTestId('export-job')).toHaveCount(1);
          const where = `${lang} ${width}px zoom ${zoom}`;
          const m = await page.evaluate(() => {
            const r = (q: string) => document.querySelector(q)?.getBoundingClientRect();
            const bar = r('footer.status')!, line = r('[data-testid="export-jobs"]')!, btn = r('[data-testid="export-job-cancel"]')!, views = r('footer.status .views')!;
            const c = document.elementFromPoint(btn.x + btn.width / 2, btn.y + btn.height / 2);
            const file = document.querySelector('.export-job-file') as HTMLElement | null;
            const obj = document.querySelector('.export-job-obj') as HTMLElement | null, lead = document.querySelector('.export-job-lead') as HTMLElement | null;
            return { bar: [bar.x, bar.width, bar.height], line: [line.x, line.width], btn: [btn.x, btn.width], viewsRight: views.x + views.width, onTop: !!c && !!c.closest('[data-testid="export-job-cancel"]'),
              objCut: obj ? obj.scrollWidth > obj.clientWidth + 1 : false, leadCut: lead ? lead.scrollWidth > lead.clientWidth + 1 : false, fileWidth: file ? file.clientWidth : 0,
              fileShown: file ? file.scrollWidth <= file.clientWidth + 1 || file.clientWidth >= 40 : null, wrapped: (document.querySelector('.export-job') as HTMLElement).getBoundingClientRect().height > 28 };
          });
          expect(m.bar[2]!, where).toBeLessThanOrEqual(31 * zoom + 1);
          expect(m.line[1]!, where).toBeLessThanOrEqual(m.bar[1]! / 2 + 2);
          expect(m.btn[0]! + m.btn[1]!, `Cancel inside its line, ${where}`).toBeLessThanOrEqual(m.line[0]! + m.line[1]! + 1);
          expect(m.onTop, `Cancel clickable, ${where}`).toBe(true);
          expect(m.viewsRight, where).toBeLessThanOrEqual(m.bar[0]! + m.bar[1]! + 1);
          expect(m.wrapped, where).toBe(false);
          if (m.leadCut) expect(m.fileWidth, `the file name gave way before the verb, ${where}`).toBeLessThanOrEqual(1);
          if (m.objCut) expect(m.fileWidth, `the file name gave way before the object, ${where}`).toBeLessThanOrEqual(1);
        }
      }
    } finally { await app.close(); }
  });
}
