import { clickDataSource } from './helpers';
import { test, expect, type Page } from '@playwright/test';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTable } from '../../src/main/db/schema';
import { f, t } from '../../src/shared/test-fixtures';
import { ACCESS_EXPECTED, ACCESS_PASSWORD } from '../fixtures/access/expected';
import { launchApp, seedBase } from './helpers';

const fr = JSON.parse(readFileSync(join(__dirname, '../../src/shared/i18n/fr.json'), 'utf8'));
const FIXTURES = join(__dirname, '../fixtures/access');
const title = (page: Page) => page.getByTestId('modal').locator('.modal-title');
const cell = (page: Page, col: number, row: number) => page.getByTestId(`glide-cell-${col + 1}-${row}`);

/** The fixtures copied to a temp folder (the import reads the copy, never the committed file); `report`: where the report is saved. */
function copies() {
  const dir = mkdtempSync(join(tmpdir(), 'basecraft-import-access-'));
  for (const n of ['Ventes.accdb', 'Ventes-mdp.accdb']) copyFileSync(join(FIXTURES, n), join(dir, n));
  return { plain: join(dir, 'Ventes.accdb'), locked: join(dir, 'Ventes-mdp.accdb'), report: join(dir, 'rapport.txt') };
}
const seeded = () => seedBase('Front', (db) => createTable(db, t('Clients', [f('N°', 'autoNumber')]))); // the name Clients is in use

test('External Data › Access imports tables with their rows and ends on the report', async () => {
  test.setTimeout(120_000);
  const { plain, report: savedPath } = copies();
  const { app, page } = await launchApp({ args: [seeded()], env: { BASECRAFT_REGION: 'fr-FR', BASECRAFT_E2E_LINK_PATH: plain, BASECRAFT_E2E_REPORT_PATH: savedPath } });
  try {
    await page.getByTestId('ribbon-tab-externalData').click();
    await clickDataSource(page, 'cmd-importAccess');
    await expect(title(page)).toHaveText(fr.import.access.title);
    await page.getByTestId('import-structure-file').check(); // this PC may have Access, which would be the default: the file alone is tested here
    await expect(page.getByTestId('import-file-only')).toHaveText(fr.import.access.fileOnly);
    await expect(page.getByTestId('link-table-Clients1')).toBeVisible(); // the name in use is numbered
    await expect(page.getByTestId('link-skipped-Clients1')).toHaveCount(0); // the Attachment field is imported, no longer listed as not read
    await page.getByTestId('link-table-Clients1').check();
    await page.getByTestId('link-table-Commandes').check();
    await page.getByTestId('link-ok').click();
    await expect(page.getByTestId('import-report')).toContainText(fr.import.server.done.replace('{{names}}', 'Clients1, Commandes'));
    await expect(page.getByTestId('report-carried').getByTestId('report-line-filesImported')).toContainText('Photo'); // the photo attached to Dupont comes with its file
    await expect(page.getByTestId('report-line-fieldSkipped')).toHaveCount(0);
    await expect(page.getByTestId('report-carried').getByTestId('report-line-structureExact')).toHaveCount(2); // the keys, indexes and rules read from the file itself
    await expect(page.getByTestId('report-line-structureNotRead')).toHaveCount(0);
    await page.getByTestId('report-save').click();
    await expect.poll(() => { try { return readFileSync(savedPath, 'utf8'); } catch { return ''; } }).toContain('Photo');
    await page.getByTestId('import-close').click();
    // the Navigation Pane lists the two tables; Clients1 shows the file's rows (Nom, Ville)
    await expect(page.getByTestId('nav-item-Clients1')).toBeVisible();
    await expect(page.getByTestId('nav-item-Commandes')).toBeVisible();
    await page.getByTestId('nav-item-Clients1').dblclick();
    await expect(page.getByTestId('datasheet').getByTestId('data-grid-canvas')).toBeVisible();
    await expect(page.getByTestId('nav-record-count')).toHaveText(String(ACCESS_EXPECTED.clients.length));
    for (const [r, row] of ACCESS_EXPECTED.clients.entries()) for (const c of [1, 2]) await expect(cell(page, c, r)).toHaveText(String(row[c]));
  } finally {
    await app.close();
  }
});

/** Damaged copies of Ventes.accdb made from its bytes (nothing damaged is stored): a data page lost, a table definition chain that loops, the catalog lost. */
function damaged() {
  const dir = mkdtempSync(join(tmpdir(), 'basecraft-import-damaged-'));
  const good = readFileSync(join(FIXTURES, 'Ventes.accdb')), PAGE = 4096;
  const pages = (type: number) => { const out: number[] = []; for (let p = 1; p < good.length / PAGE; p++) if (good[p * PAGE] === type) out.push(p); return out; };
  const holding = (type: number, text: string) => pages(type).find((p) => { const b = good.subarray(p * PAGE, (p + 1) * PAGE); return b.includes(Buffer.from(text, 'utf16le')) || b.includes(Buffer.from(text, 'latin1')); })!;
  const write = (name: string, edit: (b: Buffer) => void) => { const b = Buffer.from(good); edit(b); const f = join(dir, name); writeFileSync(f, b); return f; };
  return {
    rows: write('rows.accdb', (b) => b.fill(0, holding(1, 'Dupont') * PAGE, (holding(1, 'Dupont') + 1) * PAGE)),
    loop: write('loop.accdb', (b) => { for (const p of pages(2)) b.writeUInt32LE(p, p * PAGE + 4); }),
    catalog: write('catalog.accdb', (b) => b.fill(0, holding(1, 'MSysObjects') * PAGE, (holding(1, 'MSysObjects') + 1) * PAGE)),
  };
}

test('a file with a lost page says how many records were read, a file whose pointers loop ends, a lost catalog is damaged, not empty', async () => {
  test.setTimeout(150_000);
  const d = damaged();
  const { app, page } = await launchApp({ args: [seeded()], env: { BASECRAFT_REGION: 'fr-FR', BASECRAFT_E2E_LINK_PATH: `${d.rows}|${d.loop}|${d.catalog}` } });
  try {
    await page.getByTestId('ribbon-tab-externalData').click();
    await clickDataSource(page, 'cmd-importAccess');
    await expect(page.getByTestId('link-dialog')).toBeVisible();
    await page.getByTestId('import-structure-file').check();
    await page.getByTestId('link-table-Clients1').check();
    await page.getByTestId('link-table-Commandes').check();
    await page.getByTestId('link-ok').click();
    await expect(page.getByTestId('import-report')).toContainText(fr.import.server.done.replace('{{names}}', 'Clients1, Commandes'));
    const sentence = fr.import.report.line.rowsUnread.replace('{{n}}', '0');
    await expect(page.getByTestId('report-line-rowsUnread')).toContainText(sentence.slice(sentence.indexOf('{{object}}') + '{{object}}'.length)); // the sentence after the table name, with n = 0
    await expect(page.getByTestId('report-line-rowsUnread')).not.toContainText('Cannot read'); // never the library's words
    await page.getByTestId('import-close').click();
    // the file whose definition pages point to themselves, then the file whose catalog is lost: both are said as damaged (the loop ends, the lost catalog is not an empty file)
    const damagedSentence = fr.dialog.error.linkUnavailable_fileDamaged.slice(fr.dialog.error.linkUnavailable_fileDamaged.indexOf('}}') + 2);
    for (const file of [d.loop, d.catalog]) {
      await clickDataSource(page, 'cmd-importAccess');
      await expect(page.getByTestId('modal')).toContainText(damagedSentence, { timeout: 60_000 });
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('modal')).toHaveCount(0);
    }
  } finally {
    await app.close();
  }
});

test('a protected file asks its password: wrong, then right', async () => {
  test.setTimeout(120_000);
  const { locked, report: savedPath } = copies();
  const { app, page } = await launchApp({ args: [seeded()], env: { BASECRAFT_REGION: 'fr-FR', BASECRAFT_E2E_LINK_PATH: locked, BASECRAFT_E2E_REPORT_PATH: savedPath } });
  try {
    await page.getByTestId('ribbon-tab-externalData').click();
    await clickDataSource(page, 'cmd-importAccess');
    await expect(page.getByTestId('modal')).toContainText(fr.link.password.label.replace('{{path}}', locked));
    const input = page.getByTestId('modal-input');
    await expect(input).toHaveAttribute('type', 'password');
    await input.fill('faux');
    await page.getByTestId('modal-btn-ok').click();
    await expect(page.getByTestId('modal-error')).toHaveText(fr.link.password.wrong);
    await input.fill(ACCESS_PASSWORD);
    await page.getByTestId('modal-btn-ok').click();
    await expect(page.getByTestId('link-dialog')).toBeVisible();
    await page.getByTestId('import-structure-file').check();
    await page.getByTestId('link-table-Divers').check();
    await page.getByTestId('link-ok').click();
    await expect(page.getByTestId('import-report')).toContainText(fr.import.server.done.replace('{{names}}', 'Divers'));
    await page.getByTestId('report-save').click();
    await expect.poll(() => { try { return readFileSync(savedPath, 'utf8'); } catch { return ''; } }).toContain('Divers');
    expect(readFileSync(savedPath, 'utf8')).not.toContain(ACCESS_PASSWORD); // a password is never in the report
    await page.getByTestId('import-close').click();
    await expect(page.getByTestId('nav-item-Divers')).toBeVisible();
  } finally {
    await app.close();
  }
});

test('closing the report with Escape still refreshes the Navigation Pane', async () => {
  test.setTimeout(120_000);
  const { plain } = copies();
  const { app, page } = await launchApp({ args: [seeded()], env: { BASECRAFT_REGION: 'fr-FR', BASECRAFT_E2E_LINK_PATH: plain } });
  try {
    await page.getByTestId('ribbon-tab-externalData').click();
    await clickDataSource(page, 'cmd-importAccess');
    await page.getByTestId('import-structure-file').check();
    await page.getByTestId('link-table-Commandes').check();
    await page.getByTestId('link-ok').click();
    await expect(page.getByTestId('import-report')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('modal')).toHaveCount(0);
    await expect(page.getByTestId('nav-item-Commandes')).toBeVisible();
  } finally {
    await app.close();
  }
});

const COMPLET = join(FIXTURES, 'Ventes-complet.accdb');
const EXPORT_DIR = join(FIXTURES, 'Ventes-complet.export');

test('an export folder gives the keys and rules in Table Design', async () => {
  test.skip(!existsSync(COMPLET), "Ventes-complet.accdb is not committed: copy it from the owner's originals");
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), 'basecraft-import-access-'));
  const copy = join(dir, 'Ventes-complet.accdb');
  copyFileSync(COMPLET, copy);
  const { app, page } = await launchApp({ args: [seedBase('Front', (db) => createTable(db, t('Notes', [f('N°', 'autoNumber')])))], env: { BASECRAFT_REGION: 'fr-FR', BASECRAFT_E2E_LINK_PATH: copy, BASECRAFT_E2E_EXPORT_DIR: EXPORT_DIR } });
  try {
    await page.getByTestId('ribbon-tab-externalData').click();
    await clickDataSource(page, 'cmd-importAccess');
    await page.getByTestId('import-structure-folder').check();
    await expect(page.getByTestId('import-export-dir')).toHaveText(EXPORT_DIR);
    await expect(page.getByTestId('import-queries')).toBeChecked();
    await page.getByTestId('import-structure-file').check();
    await expect(page.getByTestId('import-queries')).toBeChecked(); // the file alone gives its queries too
    for (const id of ['import-designs', 'import-macros']) await expect(page.getByTestId(id), id).toBeChecked(); // and its forms, reports, macros and modules, read from the file itself
    await page.getByTestId('import-structure-folder').check();
    await expect(page.getByTestId('import-queries')).toBeChecked();
    await expect(page.getByTestId('import-designs')).toBeChecked();
    await page.getByTestId('link-table-Commandes').check(); await page.getByTestId('link-table-Clients').check();
    await page.getByTestId('link-ok').click();
    await expect(page.getByTestId('report-carried').getByTestId('report-line-structureExact')).toHaveCount(2);
    await expect(page.getByTestId('report-line-keyAssumed')).toHaveCount(0);
    await expect(page.getByTestId('report-line-queryImported')).toHaveCount(2);
    await page.getByTestId('import-close').click();
    await expect(page.getByTestId('nav-item-query-QTotaux')).toBeVisible();
    // Commandes opened in Table Design: Quantité's Validation Rule and Default Value show the values of structure.json
    await page.getByTestId('nav-item-Commandes').click({ button: 'right' });
    await page.getByTestId('nav-menu-design').click();
    await page.getByTestId('design-row-4-name').click();
    await expect(page.getByTestId('design-row-4-name')).toHaveValue('Quantité');
    await expect(page.getByTestId('prop-validationRule')).toHaveValue('> 0'); // structure.json's >0, as the designer writes it
    await expect(page.getByTestId('prop-defaultValue')).toHaveValue('1');
  } finally {
    await app.close();
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { console.warn(`could not remove the temp folder ${dir}`); }
  }
});

test('the file alone brings its forms and reports, read from the file itself', async () => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), 'basecraft-import-access-'));
  const copy = join(dir, 'Ventes.mdb');
  copyFileSync(join(FIXTURES, 'Ventes.mdb'), copy);
  const { app, page } = await launchApp({ args: [seedBase('Front', () => {})], env: { BASECRAFT_REGION: 'fr-FR', BASECRAFT_E2E_LINK_PATH: copy } });
  try {
    await page.getByTestId('ribbon-tab-externalData').click();
    await clickDataSource(page, 'cmd-importAccess');
    await page.getByTestId('import-structure-file').check();
    await expect(page.getByTestId('import-file-only')).toHaveText(fr.import.access.fileOnly);
    await expect(page.getByTestId('import-designs-note')).toBeVisible();
    await page.getByTestId('link-table-Clients').check();
    await page.getByTestId('link-ok').click();
    await expect(page.getByTestId('report-carried').getByTestId('report-line-formImported')).toHaveCount(2);
    await expect(page.getByTestId('report-carried').getByTestId('report-line-reportImported')).toHaveCount(1);
    // no kind of object is left out, and nothing speaks of an export folder
    for (const id of ['tablesOnly', 'formsOnly', 'designsOnly', 'macrosOnly', 'designSkipped']) await expect(page.getByTestId(`report-line-${id}`), id).toHaveCount(0);
    await expect(page.getByTestId('import-report')).not.toContainText(fr.import.report.reason.unreadable);
    await page.getByTestId('import-close').click();
    await expect(page.locator('[data-testid^="nav-item-form-"]')).toHaveCount(2);
    await expect(page.locator('[data-testid^="nav-item-report-"]')).toHaveCount(1);
  } finally {
    await app.close();
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { console.warn(`could not remove the temp folder ${dir}`); }
  }
});

test('the queries box unticked imports no query', async () => {
  test.skip(!existsSync(COMPLET), "Ventes-complet.accdb is not committed: copy it from the owner's originals");
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), 'basecraft-import-access-'));
  const copy = join(dir, 'Ventes-complet.accdb');
  copyFileSync(COMPLET, copy);
  const { app, page } = await launchApp({ args: [seedBase('Front', (db) => createTable(db, t('Notes', [f('N°', 'autoNumber')])))], env: { BASECRAFT_REGION: 'fr-FR', BASECRAFT_E2E_LINK_PATH: copy, BASECRAFT_E2E_EXPORT_DIR: EXPORT_DIR } });
  try {
    await page.getByTestId('ribbon-tab-externalData').click();
    await clickDataSource(page, 'cmd-importAccess');
    await page.getByTestId('import-structure-folder').check();
    await expect(page.getByTestId('import-export-dir')).toHaveText(EXPORT_DIR);
    await page.getByTestId('import-queries').uncheck();
    await page.getByTestId('import-designs').uncheck();
    await page.getByTestId('import-macros').uncheck();
    await page.getByTestId('link-table-Clients').check();
    await page.getByTestId('link-ok').click();
    await expect(page.getByTestId('report-line-tablesOnly')).toBeVisible();
    await expect(page.getByTestId('report-line-queryImported')).toHaveCount(0);
  } finally {
    await app.close();
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { console.warn(`could not remove the temp folder ${dir}`); }
  }
});

// The macro and the modules of the committed export folder, imported into an empty base (no table picked, no query, no form).
async function importCode(page: Page) {
  await page.getByTestId('ribbon-tab-externalData').click();
  await clickDataSource(page, 'cmd-importAccess');
  await page.getByTestId('import-structure-folder').check();
  await expect(page.getByTestId('import-export-dir')).toHaveText(EXPORT_DIR);
  await expect(page.getByTestId('import-macros')).toBeChecked();
  await page.getByTestId('import-queries').uncheck();
  await page.getByTestId('import-designs').uncheck();
  await page.getByTestId('link-ok').click();
  await expect(page.getByTestId('report-line-macroImported')).toBeVisible();
  await page.getByTestId('import-close').click();
  await expect(page.getByTestId('nav-item-macro-MOuvrirEtat')).toBeVisible();
}

test('code brought by an import is not this user\'s own: a base nothing trusts shows the security bar at once', async () => {
  test.setTimeout(120_000);
  // The committed Ventes.accdb under the name the export folder was made from: no table is imported, only the folder's code.
  const copy = join(mkdtempSync(join(tmpdir(), 'basecraft-import-access-')), 'Ventes-complet.accdb');
  copyFileSync(join(FIXTURES, 'Ventes.accdb'), copy);
  const env = { BASECRAFT_REGION: 'fr-FR', BASECRAFT_E2E_LINK_PATH: copy, BASECRAFT_E2E_EXPORT_DIR: EXPORT_DIR };
  const u = await launchApp({ args: [seedBase('Front', () => {})], untrusted: true, env });
  try {
    await expect(u.page.getByTestId('banner-content')).toHaveCount(0); // an empty base has no active content
    await importCode(u.page);
    await expect(u.page.getByTestId('banner-content')).toBeVisible(); // the imported code waits for « Activer le contenu »
    await u.page.getByTestId('banner-enable-content').click();
    await expect(u.page.getByTestId('banner-content')).toHaveCount(0);
  } finally {
    await u.app.close();
  }

  const tr = await launchApp({ args: [seedBase('Front', () => {})], env }); // in a trusted folder the imported code is enabled
  try {
    await importCode(tr.page);
    await expect(tr.page.getByTestId('banner-content')).toHaveCount(0);
  } finally {
    await tr.app.close();
  }
});

test('the Runtime has no Access import', async () => {
  test.setTimeout(120_000);
  const { app, page } = await launchApp({ runtime: true, args: [seeded()] });
  try {
    await expect(page.getByTestId('cmd-importAccess')).toHaveCount(0);
    await expect(page.getByTestId('ribbon-tab-externalData')).toHaveCount(0);
  } finally {
    await app.close();
  }
});
