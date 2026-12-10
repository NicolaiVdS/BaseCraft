import { clickDataSource } from './helpers';
// Recette of the split Access application import, with Microsoft Access (skipped where it is not installed; Access runs hidden):
// a front-end linking Clients and Commandes (as Cdes) of a back-end is imported with "bring the back-end data into this base" (the default):
// the tables come as local, editable tables with their rows and the back-end's relationship; a back-end that moved is located; the data can
// go on to a separate BaseCraft data file. The front-end is made at test time (tests/helpers/make-access-front-end.ps1), never committed.
import { test, expect, type Page } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ACCESS_EXPECTED, ACCESS_PASSWORD } from '../fixtures/access/expected';
import { COMPLET, FIXTURES, hasComplet, removeTemp } from './recette-e2-common';
import { launchApp, seedBase } from './helpers';

const hasAccess = process.platform === 'win32' && spawnSync('reg', ['query', 'HKCR\\Access.Application'], { stdio: 'ignore' }).status === 0;
test.skip(!hasAccess, 'Microsoft Access is not installed');

/** A temp folder with the back-end (Ventes-complet when present: it holds a relationship) and a front-end linking it. */
function makeSplit(protectedBackEnd = false): { dir: string; backEnd: string; front: string } {
  const dir = mkdtempSync(join(tmpdir(), 'basecraft-recette-split-'));
  const backEnd = join(dir, 'Ventes.accdb'), front = join(dir, 'Front.accdb');
  copyFileSync(protectedBackEnd ? join(FIXTURES, 'Ventes-mdp.accdb') : hasComplet ? COMPLET : join(FIXTURES, 'Ventes.accdb'), backEnd);
  // the helper refuses an Access instance another process already runs: tried again while one is, up to about two minutes
  let made = { stdout: '', stderr: '' };
  for (let k = 0; k < 8 && !made.stdout.includes('done'); k++) {
    if (k) spawnSync('powershell', ['-NoProfile', '-Command', 'Start-Sleep 15']);
    made = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(__dirname, '../helpers/make-access-front-end.ps1'), '-BackEnd', backEnd, '-Out', front, '-NoLocal', ...(protectedBackEnd ? ['-Password', ACCESS_PASSWORD] : [])], { encoding: 'utf8', timeout: 300_000 });
  }
  expect(made.stdout, made.stderr).toContain('done');
  return { dir, backEnd, front };
}
const launch = (path: string, env: Record<string, string> = {}) => launchApp({ args: [seedBase('Mine', () => {})], env: { BASECRAFT_REGION: 'fr-FR', BASECRAFT_E2E_LINK_PATH: path, ...env } });
const openWizard = async (page: Page) => {
  await page.getByTestId('ribbon-tab-externalData').click();
  await clickDataSource(page, 'cmd-importAccess');
  await expect(page.getByTestId('import-backend')).toBeVisible({ timeout: 60_000 });
};
const finish = async (page: Page) => {
  await page.getByTestId('link-ok').click();
  await expect(page.getByTestId('import-report')).toBeVisible({ timeout: 300_000 });
};

for (const how of ['file', 'access'] as const) {
  test(`split application (${how}): the back-end's tables, rows and relationship come into the base, editable`, async () => {
    test.setTimeout(480_000);
    const { dir, front } = makeSplit();
    let app: Awaited<ReturnType<typeof launch>>['app'] | undefined;
    try {
      const l = await launch(front);
      app = l.app;
      const page = l.page;
      await openWizard(page);
      await expect(page.getByTestId('import-backend-migrate')).toBeChecked(); // the default: the application keeps working, on editable tables
      await expect(page.getByTestId('import-backend-state-0')).toHaveText(/trouvée|found/i);
      if (how === 'access') await page.getByTestId('import-structure-access').check(); else await page.getByTestId('import-structure-file').check();
      await finish(page);
      await expect(page.getByTestId('report-line-backEndMigrated')).toHaveCount(1);
      await expect(page.getByTestId('report-line-tableRelinked')).toHaveCount(0);
      for (const n of ['Clients', 'Cdes']) await expect(page.getByTestId('report-line-tableImported').filter({ hasText: `« ${n} »` })).toHaveCount(1);
      if (hasComplet) await expect(page.getByTestId('report-line-relationCreated')).toHaveCount(1);
      await page.getByTestId('import-close').click();
      await expect(page.getByTestId('nav-item-Clients')).toBeVisible();
      await expect(page.getByTestId('nav-item-link-Clients')).toHaveCount(0); // a table, not a link
      await page.getByTestId('nav-item-Clients').dblclick();
      await expect(page.getByTestId('nav-record-count')).toHaveText(String(ACCESS_EXPECTED.clients.length));
      await expect(page.getByTestId('nav-readonly')).toHaveCount(0);
    } finally {
      await app?.close();
      removeTemp(dir);
    }
  });
}

test('split application: a back-end that moved is located, and the data goes on to a separate BaseCraft data file', async () => {
  test.setTimeout(480_000);
  const { dir, backEnd, front } = makeSplit();
  const moved = join(mkdtempSync(join(tmpdir(), 'basecraft-recette-moved-')), 'Elsewhere.accdb');
  const dataFile = join(dir, 'Data.basecraft');
  let app: Awaited<ReturnType<typeof launch>>['app'] | undefined;
  try {
    renameSync(backEnd, moved); // the application was copied without its data: the stored path is gone and nothing sits beside it
    const l = await launch(`${front}|${moved}`, { BASECRAFT_E2E_SAVE_PATH: dataFile });
    app = l.app;
    const page = l.page;
    await openWizard(page);
    await expect(page.getByTestId('import-backend-state-0')).toHaveText(/introuvable|not found/i);
    await page.getByTestId('import-structure-file').check();
    await page.getByTestId('import-backend-locate-0').click();
    await expect(page.getByTestId('import-backend-state-0')).toHaveText(/trouvée|found/i);
    // the box is ticked once the data file is chosen (an async save dialog): click, then wait; check() asserts at once
    await page.getByTestId('import-backend-split').click();
    await expect(page.getByTestId('import-backend-split')).toBeChecked();
    await expect(page.getByTestId('import-backend-split-path')).toHaveText(dataFile);
    await finish(page);
    await expect(page.getByTestId('report-line-backEndMigrated')).toHaveCount(1);
    await expect(page.getByTestId('report-line-dataFileSplit')).toHaveCount(1);
    expect(existsSync(dataFile)).toBe(true);
    await page.getByTestId('import-close').click();
    await expect(page.getByTestId('nav-item-link-Clients')).toBeVisible(); // the base is now the front-end of that data file
    await page.getByTestId('nav-item-Clients').dblclick();
    await expect(page.getByTestId('nav-record-count')).toHaveText(String(ACCESS_EXPECTED.clients.length));
  } finally {
    await app?.close();
    removeTemp(dir, join(moved, '..'));
  }
});

test('split application: a password-protected back-end asks its password in the wizard, then is migrated', async () => {
  test.setTimeout(480_000);
  const { dir, front } = makeSplit(true);
  let app: Awaited<ReturnType<typeof launch>>['app'] | undefined;
  try {
    const l = await launch(front);
    app = l.app;
    const page = l.page;
    await page.getByTestId('ribbon-tab-externalData').click();
    await clickDataSource(page, 'cmd-importAccess');
    const input = page.getByTestId('modal-input'); // the back-end's, asked while the wizard lists it (the front-end itself is not protected)
    await expect(input).toHaveAttribute('type', 'password', { timeout: 60_000 });
    await input.fill(ACCESS_PASSWORD);
    await page.getByTestId('modal-btn-ok').click();
    await expect(page.getByTestId('import-backend')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('import-backend-state-0')).toHaveText(/trouvée|found/i);
    await page.getByTestId('import-structure-file').check();
    await finish(page);
    await expect(page.getByTestId('report-line-backEndMigrated')).toHaveCount(1);
    await page.getByTestId('import-close').click();
    await page.getByTestId('nav-item-Clients').dblclick();
    await expect(page.getByTestId('nav-record-count')).toHaveText(String(ACCESS_EXPECTED.clients.length));
  } finally {
    await app?.close();
    removeTemp(dir);
  }
});

test('split application: leaving the linked tables out imports nothing of the back-end', async () => {
  test.setTimeout(300_000);
  const { dir, front } = makeSplit();
  let app: Awaited<ReturnType<typeof launch>>['app'] | undefined;
  try {
    const l = await launch(front);
    app = l.app;
    const page = l.page;
    await openWizard(page);
    await page.getByTestId('import-structure-file').check();
    await page.getByTestId('import-backend-none').check();
    await page.getByTestId('import-queries').check({ timeout: 2000 }).catch(() => undefined); // an import needs something to bring: the saved queries
    await finish(page);
    await expect(page.getByTestId('report-line-backEndMigrated')).toHaveCount(0);
    await expect(page.getByTestId('report-line-tableRelinked')).toHaveCount(0);
    await expect(page.getByTestId('report-line-tableImported')).toHaveCount(0);
  } finally {
    await app?.close();
    removeTemp(dir);
  }
});
