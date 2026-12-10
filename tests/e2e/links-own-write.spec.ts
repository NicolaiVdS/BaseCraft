import { clickDataSource } from './helpers';
// A link the user makes THEMSELVES to a file on another computer is their own write: the content they had enabled stays enabled (this session and the
// next opening), and a base with no content before is not asked either. Needs a shared folder of this PC that the test may write in: BASECRAFT_TEST_SHARE=\\localhost\<share> (Windows).
import { test, expect, type Page } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BasecraftApi } from '../../src/shared/api';
import { saveObject } from '../../src/main/db/objects';
import { emptyFormDoc } from '../../src/renderer/form/form-def';
import { FACTURES_REPORT } from '../../src/shared/report/fixtures/factures';
import { seedSales, seedSalesRelation } from '../../src/main/query/test-db';
import { launchApp, seedBase } from './helpers';

const ROOT = process.env.BASECRAFT_TEST_SHARE ?? '';
const SHARE = join(ROOT, 'bc-own-link-tmp');
test.skip(process.platform !== 'win32' || !ROOT.startsWith('\\\\') || !existsSync(ROOT), 'needs BASECRAFT_TEST_SHARE: a shared folder of this PC');
type Win = { basecraft: BasecraftApi };
const content = (page: Page) => page.evaluate(() => (window as unknown as Win).basecraft.base.state().then((s) => s?.content));

test.beforeAll(() => { mkdirSync(SHARE); writeFileSync(join(SHARE, 'prix.csv'), 'Produit,Prix\nStylo,2\nCahier,5\n', 'utf8'); });
test.afterAll(() => { rmSync(SHARE, { recursive: true, force: true }); });

async function linkCsv(page: Page) {
  await page.getByTestId('ribbon-tab-externalData').click();
  await clickDataSource(page, 'cmd-importText');
  await expect(page.getByTestId('import-wizard')).toBeVisible();
  await page.getByTestId('import-dest-link').check();
  await page.getByTestId('import-browse').click();
  await page.getByTestId('import-btn-next').click();
  const step = page.getByTestId('import-step');
  for (let i = 0; i < 6 && (await step.getAttribute('data-step')) !== 'finish'; i++) {
    const from = await step.getAttribute('data-step');
    await page.getByTestId('import-btn-next').click();
    await expect(step).not.toHaveAttribute('data-step', from ?? '');
  }
  await page.getByTestId('import-btn-finish').click();
  await expect(page.getByTestId('import-summary-linked')).toBeVisible();
  await page.getByTestId('import-btn-close').click();
}

for (const [name, seed] of [
  ['content enabled (an action query and a macro)', (db: Parameters<Parameters<typeof seedBase>[1]>[0]) => {
    seedSales(db); seedSalesRelation(db);
    saveObject(db, 'macro', 'MAuto', { formatVersion: '1.0', items: [{ k: 'action', action: 'Beep', args: {} }] }, null);
    saveObject(db, 'query', 'QMaj', { formatVersion: '1.0', sql: 'UPDATE Commandes SET Montant = Montant * 2;' }, null);
  }],
  ['no content before the link', () => {}],
] as const) {
  test(`own link to a share: ${name} stays enabled, now and at the next opening`, async () => {
    const base = seedBase(`own-link-${name.length}`, seed);
    const userDataDir = mkdtempSync(join(tmpdir(), 'basecraft-own-'));
    const env = { BASECRAFT_REGION: 'fr-FR', BASECRAFT_E2E_IMPORT_PATH: join(SHARE, 'prix.csv') };
    const a = await launchApp({ args: [base], userDataDir, untrusted: true, env });
    try {
      if (await a.page.getByTestId('banner-enable-content').count()) await a.page.getByTestId('banner-enable-content').click();
      await linkCsv(a.page);
      await expect.poll(() => content(a.page)).toBe('enabled');
      await expect(a.page.getByTestId('banner-content')).toHaveCount(0);
    } finally { await a.app.close(); }
    const b = await launchApp({ args: [base], userDataDir, untrusted: true, env: { BASECRAFT_REGION: 'fr-FR' } });
    try {
      await expect.poll(() => content(b.page)).toBe('enabled');
      await expect(b.page.getByTestId('banner-content')).toHaveCount(0);
    } finally { await b.app.close(); }
  });
}

test('a link to a share, the content not enabled here and the bar dismissed: opening it says why and brings the bar back, never an empty view', async () => {
  const base = seedBase('own-link-refused', () => {});
  const owner = await launchApp({ args: [base], userDataDir: mkdtempSync(join(tmpdir(), 'basecraft-own-')), untrusted: true, env: { BASECRAFT_REGION: 'fr-FR', BASECRAFT_E2E_IMPORT_PATH: join(SHARE, 'prix.csv') } });
  try { await linkCsv(owner.page); await expect.poll(() => content(owner.page)).toBe('enabled'); } finally { await owner.app.close(); }
  // another user (no approval of this database)
  const other = await launchApp({ args: [base], userDataDir: mkdtempSync(join(tmpdir(), 'basecraft-own2-')), untrusted: true, env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    const { page } = other;
    await expect(page.getByTestId('banner-content')).toBeVisible();
    await page.getByTestId('banner-dismiss-content').click();
    await expect(page.getByTestId('banner-content')).toHaveCount(0);
    await page.getByTestId('nav-item-link-prix').dblclick();
    await expect(page.getByTestId('modal')).toBeVisible();
    await page.getByTestId('modal').getByRole('button').first().click();
    await expect(page.getByTestId('banner-content')).toBeVisible();
    // the Linked Table Manager says it too
    await page.getByTestId('ribbon-tab-externalData').click();
    await page.getByTestId('cmd-linkedTableManager').click();
    await expect(page.getByTestId('ltm-state-prix')).toContainText(/contenu/i);
  } finally { await other.app.close(); }
});

test('a form and a report on a linked file of another computer say why they are empty, and the bar comes back', async () => {
  const base = seedBase('own-link-views', () => {});
  const owner = await launchApp({ args: [base], userDataDir: mkdtempSync(join(tmpdir(), 'basecraft-own-')), untrusted: true, env: { BASECRAFT_REGION: 'fr-FR', BASECRAFT_E2E_IMPORT_PATH: join(SHARE, 'prix.csv') } });
  try {
    await linkCsv(owner.page);
    await owner.page.evaluate(async ([form, report]) => {
      const b = (window as unknown as Win).basecraft;
      await b.objects.save('form', 'FPrix', { ...(form as object), recordSource: { kind: 'table', name: 'prix' } } as never, null);
      await b.objects.save('report', 'RPrix', { ...(report as object), recordSource: { kind: 'table', name: 'prix' } } as never, null);
    }, [emptyFormDoc({ kind: 'table', name: 'prix' }), FACTURES_REPORT]);
  } finally { await owner.app.close(); }
  const other = await launchApp({ args: [base], userDataDir: mkdtempSync(join(tmpdir(), 'basecraft-own2-')), untrusted: true, env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    const { page } = other;
    for (const id of ['nav-item-form-FPrix', 'nav-item-report-RPrix']) {
      await page.getByTestId('banner-dismiss-content').click().catch(() => {});
      await page.getByTestId(id).dblclick();
      await expect(page.getByText(/autre ordinateur/).last()).toBeVisible();
      await expect(page.getByTestId('banner-content')).toBeVisible();
    }
  } finally { await other.app.close(); }
});
