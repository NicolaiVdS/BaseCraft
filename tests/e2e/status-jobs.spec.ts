import { test, expect, type ElectronApplication, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { seedSales } from '../../src/main/query/test-db';
import { jobText, launchApp, seedBase } from './helpers';

// The jobs of the status bar (batch 33): the main process tells the running jobs; here it is told by hand, so that every case is exact.
const fr = JSON.parse(readFileSync(join(__dirname, '../../src/shared/i18n/fr.json'), 'utf8'));
const seed = () => seedBase('status-jobs', (db) => seedSales(db));

type Job = { id: string; object: string; file: string; done: number; total: number | null; cancelling: boolean; kind?: string; cancellable?: boolean; blocking?: boolean };
const job = (id: string, o: Partial<Job> = {}): Job => ({ id, object: '', file: '', done: 0, total: null, cancelling: false, ...o });

/** Tells the renderer these jobs (started a second ago, so that they show at once). */
const tell = (app: ElectronApplication, jobs: Job[]) => app.evaluate(({ BrowserWindow }, js) => {
  const w = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed())!;
  w.webContents.send('bc:exchange:jobs', js.map((j) => ({ ...j, started: Date.now() - 1000 })));
}, jobs);
/** Replaces Cancel in the main process by a recorder: the ids the renderer asked to cancel. */
const spyCancel = (app: ElectronApplication) => app.evaluate(({ ipcMain }) => {
  const g = globalThis as unknown as { __cancelled: string[] };
  g.__cancelled = [];
  ipcMain.removeHandler('bc:exchange:exportCancel');
  ipcMain.handle('bc:exchange:exportCancel', (_e, id: string) => { g.__cancelled.push(id); });
});
const cancelled = (app: ElectronApplication) => app.evaluate(() => [...new Set((globalThis as unknown as { __cancelled: string[] }).__cancelled)]);
/** Esc held: a first press, then the key repeat. */
async function holdEsc(page: Page) {
  await page.keyboard.down('Escape');
  for (let i = 0; i < 4; i++) { await page.waitForTimeout(60); await page.keyboard.down('Escape'); }
  await page.keyboard.up('Escape');
}

test('the status bar: a job with numbers, one without, two at once, Cancel, the screen-reader texts', async () => {
  const { app, page } = await launchApp({ args: [seed()], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await spyCancel(app);
    await expect(page.getByTestId('export-jobs')).toHaveCount(0);
    // a job with numbers: the bar is determinate, the count has the region's separators, Cancel is there
    await tell(app, [job('a', { kind: 'compact', object: 'ventes.basecraft', cancellable: true, done: 1234, total: 5000 })]);
    await expect(page.getByTestId('export-job-name')).toHaveText(jobText(fr.exchange.jobs.compact, 'ventes.basecraft'));
    await expect(page.getByTestId('export-job-count')).toHaveText(/^1\s234 sur 5\s000$/);
    await expect(page.getByTestId('export-job-bar')).toHaveAttribute('max', '5000');
    await expect(page.getByTestId('export-job-bar')).toHaveAttribute('value', '1234');
    await expect(page.getByTestId('export-jobs-live')).toHaveText(`${jobText(fr.exchange.jobs.compact, 'ventes.basecraft')} : démarrage`);
    // 50 %: said once; 75 %: said again
    await tell(app, [job('a', { kind: 'compact', object: 'ventes.basecraft', cancellable: true, done: 2600, total: 5000 })]);
    await expect(page.getByTestId('export-jobs-live')).toHaveText(`${jobText(fr.exchange.jobs.compact, 'ventes.basecraft')} : 50 %`);
    await tell(app, [job('a', { kind: 'compact', object: 'ventes.basecraft', cancellable: true, done: 4000, total: 5000 })]);
    await expect(page.getByTestId('export-jobs-live')).toHaveText(`${jobText(fr.exchange.jobs.compact, 'ventes.basecraft')} : 75 %`);
    // Cancel: the id goes to the main process
    await page.getByTestId('export-job-cancel').click();
    await expect.poll(() => cancelled(app)).toEqual(['a']);
    // the end
    await tell(app, []);
    await expect(page.getByTestId('export-jobs')).toHaveCount(0);
    await expect(page.getByTestId('export-jobs-live')).toHaveText(`${jobText(fr.exchange.jobs.compact, 'ventes.basecraft')} : terminé`);
    // a job without numbers: a moving bar (no max, no value), no count; and no Cancel when it cannot be undone
    await tell(app, [job('b', { kind: 'structure', cancellable: false })]);
    await expect(page.getByTestId('export-job-name')).toContainText(jobText(fr.exchange.jobs.structure));
    expect(await page.getByTestId('export-job-bar').getAttribute('max')).toBeNull();
    expect(await page.getByTestId('export-job-bar').getAttribute('value')).toBeNull();
    await expect(page.getByTestId('export-job-count')).toHaveText('');
    await expect(page.getByTestId('export-job-cancel')).toHaveCount(0);
    // two at once: ONE line (the oldest, its number between brackets), the other by name in the tooltip, never a second bar
    await tell(app, [job('b', { kind: 'structure', cancellable: false }), job('c', { kind: 'copyObjects', cancellable: true, done: 3, total: 12 })]);
    await expect(page.getByTestId('export-job')).toHaveCount(1);
    await expect(page.getByTestId('export-job-bar')).toHaveCount(1);
    await expect(page.getByTestId('export-job-name')).toHaveText(`${jobText(fr.exchange.jobs.structure)} (2)`);
    await expect(page.getByTestId('export-jobs')).toHaveAttribute('title', new RegExp(jobText(fr.exchange.jobs.copyObjects)));
    await expect(page.getByTestId('export-job-cancel')).toHaveCount(0);
    // a job with its own dialog (blocking) is not in the bar
    await tell(app, [job('d', { kind: 'import', blocking: true, cancellable: true })]);
    await expect(page.getByTestId('export-job')).toHaveCount(0);
    // an export (no kind): Cancel is there, the numbers are records
    await tell(app, [job('e', { object: 'Clients', file: 'C:\\x\\clients.csv', done: 10, total: 20 })]);
    await expect(page.getByTestId('export-job-count')).toHaveText('10 enregistrements sur 20');
    // the file's NAME only, whatever the separators of the path (a Windows path has backslashes)
    await expect(page.getByTestId('export-job-name')).toHaveText(/clients\.csv$/);
    await expect(page.getByTestId('export-job-name')).not.toContainText('C:');
    await expect(page.getByTestId('export-job-cancel')).toHaveCount(1);
    // already cancelling: the button says so and is off
    await tell(app, [job('e', { object: 'Clients', file: 'C:\\x\\clients.csv', done: 10, total: 20, cancelling: true })]);
    await expect(page.getByTestId('export-job-cancel')).toBeDisabled();
    await expect(page.getByTestId('export-job-cancel')).toHaveText(fr.exchange.cancelling);
  } finally { await app.close(); }
});

test('Esc held cancels the job outside an editor; not in an editor, not under a dialog', async () => {
  const { app, page } = await launchApp({ args: [seed()], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await spyCancel(app);
    await tell(app, [job('a', { kind: 'query', cancellable: true, done: 1, total: 10 }), job('n', { kind: 'structure', cancellable: false })]);
    await expect(page.getByTestId('export-job-name')).toHaveText(`${jobText(fr.exchange.jobs.query)} (2)`);
    // one press (no repeat): nothing
    await page.keyboard.press('Escape');
    // in an editor: Esc is the editor's
    await page.evaluate(() => { const i = document.createElement('input'); i.id = 'e2e-edit'; document.body.appendChild(i); i.focus(); });
    await holdEsc(page);
    // under a dialog: the dialog is not closed under the finger, the job goes on
    await page.evaluate(() => document.getElementById('e2e-edit')?.remove());
    await page.getByTestId('nav-item-Clients').click({ button: 'right' });
    await page.getByTestId('nav-menu-export').click();
    await page.getByTestId('nav-menu-export-text').click();
    await expect(page.getByTestId('export-text-ok')).toBeVisible();
    await holdEsc(page);
    // the dialog closes on its own Esc; the repeats that follow, with the dialog gone, are still not for the job
    await expect(page.getByTestId('export-text-ok')).toHaveCount(0);
    expect(await cancelled(app)).toEqual([]);
    // no dialog, focus out of any editor: Esc held cancels what can be cancelled (and only that)
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await holdEsc(page);
    await expect.poll(() => cancelled(app)).toEqual(['a']);
  } finally { await app.close(); }
});

test('a job that takes the window (Compact): veil, status bar alive, focus on Cancel, Esc once cancels, a click blinks the line, nothing else answers', async () => {
  const { app, page } = await launchApp({ args: [seed()], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await spyCancel(app);
    await tell(app, [job('a', { kind: 'compact', object: 'ventes.basecraft', cancellable: true, done: 1, total: 10 })]);
    await expect(page.getByTestId('job-veil')).toBeVisible();
    await expect(page.getByTestId('export-job-elapsed')).toBeVisible();
    await expect(page.getByTestId('export-job-cancel')).toBeFocused();
    await expect(page.getByTestId('export-jobs')).toHaveAttribute('aria-busy', 'true');
    // a click anywhere else: the line blinks once, nothing more
    await page.mouse.click(300, 300);
    await expect(page.getByTestId('export-jobs')).toHaveClass(/is-blink/);
    await page.getByTestId('nav-item-Clients').dblclick({ force: true });
    await expect(page.getByTestId('doc-tab-Clients')).toHaveCount(0);
    expect(await cancelled(app)).toEqual([]);
    // Esc, once, anywhere: Cancel
    await page.keyboard.press('Escape');
    await expect.poll(() => cancelled(app)).toEqual(['a']);
    // the end: the window answers again
    await tell(app, []);
    await expect(page.getByTestId('job-veil')).toHaveCount(0);
    await page.getByTestId('nav-item-Clients').dblclick();
    await expect(page.getByTestId('doc-tab-Clients')).toBeVisible();
  } finally { await app.close(); }
});

test('50 works at once: one line; works that begin and end every 50 ms: one line, stable, never two', async () => {
  const { app, page } = await launchApp({ args: [seed()], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await spyCancel(app);
    await tell(app, Array.from({ length: 50 }, (_, i) => job(`q${i}`, { kind: 'query', object: `T${i}`, cancellable: true, done: i, total: 100 })));
    await expect(page.getByTestId('export-job')).toHaveCount(1);
    await expect(page.getByTestId('export-job-name')).toContainText('(50)');
    const box = await page.getByTestId('export-jobs').boundingBox();
    const bar = await page.locator('footer.status').boundingBox();
    expect(bar!.height).toBeLessThanOrEqual(31);
    expect(box!.width).toBeLessThanOrEqual((await page.evaluate(() => window.innerWidth)) / 2 + 2);
    await page.getByTestId('export-job-cancel').click();
    await expect.poll(async () => (await cancelled(app)).length).toBe(1); // the work the line names, not the others
    // churn: every 50 ms one work ends and another begins; the line stays on the same oldest work, one line, the status bar keeps its height
    let n = 0;
    const heights = new Set<number>();
    const lines = new Set<number>();
    for (let i = 0; i < 40; i++) {
      const alive = Array.from({ length: 12 }, (_, k) => job(`w${n + k}`, { kind: 'query', object: `T${n + k}`, cancellable: true }));
      await app.evaluate(({ BrowserWindow }, js) => {
        const w = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed())!;
        const t = Date.now();
        w.webContents.send('bc:exchange:jobs', js.map((j, k) => ({ ...j, started: t - 1000 - (js.length - k) * 10 })));
      }, alive);
      n++;
      lines.add(await page.getByTestId('export-job').count());
      heights.add(Math.round((await page.locator('footer.status').boundingBox())!.height));
      await page.waitForTimeout(50);
    }
    expect([...lines]).toEqual([1]);
    expect(heights.size).toBe(1);
    await tell(app, []);
    await expect(page.getByTestId('export-jobs')).toHaveCount(0);
  } finally { await app.close(); }
});
