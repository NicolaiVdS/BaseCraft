import { test, expect, type Page } from '@playwright/test';
import { DatabaseSync } from 'node:sqlite';
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { saveObject } from '../../src/main/db/objects';
import { seedSales } from '../../src/main/query/test-db';
import type { BasecraftApi } from '../../src/shared/api';
import { openBaseFile } from '../../src/main/db/file-format';
import { splitDatabase } from '../../src/main/db/split';
import { launchApp, seedBase, seedSalesE2E } from './helpers';

// A `.basecraftr` base opens in runtime mode in the full application (like Access's .accdr): per base, not per product.
type Win = { basecraft: BasecraftApi };
const ribbonTabs = (page: Page) => page.locator('[data-testid^="ribbon-tab-"]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.testid));
const design = (page: Page) => page.evaluate(() => (window as unknown as Win).basecraft.objects.save('form', 'X', {}, null));

test('a .basecraftr base opens in runtime mode in the full application; a .basecraft base does not', async () => {
  const base = seedBase('ventes', (db) => { seedSales(db); saveObject(db, 'query', 'QMaj', { formatVersion: '1.0', sql: 'SELECT 1' }, null); });
  const rbase = join(dirname(base), 'ventes.basecraftr');
  copyFileSync(base, rbase);
  const rt = await launchApp({ args: [rbase] });
  try {
    await expect.poll(() => ribbonTabs(rt.page)).toEqual(['ribbon-tab-file', 'ribbon-tab-home']);   // the startup sequence sets run mode just after the opening
    await expect(design(rt.page)).rejects.toThrow(/bc:runtimeBase/);
    await expect(rt.page.getByTestId('nav-item-Clients')).toBeVisible();
    await rt.page.getByTestId('ribbon-tab-file').click();
    for (const id of ['bs-new', 'bs-save-as', 'bs-compact']) await expect(rt.page.getByTestId(id)).toHaveCount(0);
    await expect(rt.page.getByTestId('bs-brand')).toHaveText('BaseCraft');
  } finally {
    await rt.app.close();
  }
  const full = await launchApp({ args: [base] });
  try {
    expect(await ribbonTabs(full.page)).toContain('ribbon-tab-create');
    await expect(design(full.page)).resolves.toBeDefined();
  } finally {
    await full.app.close();
  }
});

test('Save for runtime writes a .basecraftr copy and keeps the base open', async () => {
  const base = seedBase('ventes', (db) => { seedSales(db); });
  const out = join(dirname(base), 'ventes-rt.basecraftr');
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_E2E_SAVE_PATH: out } });
  try {
    await expect(page.getByTestId('nav-item-Clients')).toBeVisible();   // opened: the File tab clicked earlier would be closed by the opening
    await page.getByTestId('ribbon-tab-file').click();
    await page.getByTestId('bs-save-as').click();
    await page.getByTestId('saveas-runtime').click();
    await page.getByTestId('saveas-run').click();
    await expect(page.getByTestId('modal')).toContainText('ventes-rt.basecraftr');
    await page.getByTestId('modal-btn-ok').click();
    expect(existsSync(out)).toBe(true);
    expect(readFileSync(out).subarray(0, 15).toString()).toBe('SQLite format 3');
    expect(await page.evaluate(() => (window as unknown as Win).basecraft.base.state().then((s) => s?.path))).toBe(base);
  } finally {
    await app.close();
  }
  const rt = await launchApp({ args: [out] });
  try {
    await expect(design(rt.page)).rejects.toThrow(/bc:runtimeBase/);
  } finally {
    await rt.app.close();
  }
});

test('runtime mode is per base: Ctrl+G opens no Immediate window, Save for runtime is refused, and opening a .basecraft in the same window gives design back', async () => {
  const base = seedBase('ventes', (db) => { seedSales(db); });
  const rbase = join(dirname(base), 'ventes.basecraftr');
  copyFileSync(base, rbase);
  const { app, page } = await launchApp({ args: [rbase] });
  try {
    await expect(page.getByTestId('nav-item-Clients')).toBeVisible();
    await page.keyboard.press('Control+g');
    await expect(page.getByTestId('immediate-window')).toHaveCount(0);
    await expect(page.evaluate(() => (window as unknown as Win).basecraft.base.saveRuntime())).rejects.toThrow(/bc:runtimeBase/);
    await expect(design(page)).rejects.toThrow(/bc:runtimeBase/);
    await page.evaluate((p) => (window as unknown as Win).basecraft.base.open(p), base);   // gate reset: the next base decides
    await expect(page.getByTestId('nav-item-Clients')).toBeVisible();
    await expect.poll(() => ribbonTabs(page)).toContain('ribbon-tab-create');
    await expect(design(page)).resolves.toBeDefined();
    await page.keyboard.press('Control+g');
    await expect(page.getByTestId('immediate-window')).toBeVisible();
  } finally {
    await app.close();
  }
});

test('an upper-case .BASECRAFTR extension is a runtime base, end to end', async () => {
  const base = seedBase('ventes', (db) => { seedSales(db); });
  const rbase = join(dirname(base), 'VENTES.BASECRAFTR');
  copyFileSync(base, rbase);
  const { app, page } = await launchApp({ args: [rbase] });
  try {
    await expect(page.getByTestId('nav-item-Clients')).toBeVisible();
    await expect(design(page)).rejects.toThrow(/bc:runtimeBase/);
    await expect.poll(() => ribbonTabs(page)).toEqual(['ribbon-tab-file', 'ribbon-tab-home']);
  } finally {
    await app.close();
  }
});

test('an older .basecraftr is refused with its own message: reopen the original .basecraft, then Save for runtime again', async () => {
  const en = JSON.parse(readFileSync(join(__dirname, '../../src/shared/i18n/en.json'), 'utf8'));
  const base = seedBase('ancienne');
  const rbase = join(dirname(base), 'ancienne.basecraftr');
  copyFileSync(base, rbase);
  const db = new DatabaseSync(rbase);
  db.exec("DROP TABLE bc_attachments; DROP TABLE bc_resources; DROP TABLE bc_links; DROP TABLE bc_sources; DROP TABLE bc_objects; UPDATE bc_meta SET value='1' WHERE key='format_minor'");
  db.close();
  const { app, page } = await launchApp({ args: [rbase], waitOpen: false, env: { BASECRAFT_REGION: 'en-US' } });
  try {
    await expect(page.getByTestId('modal')).toContainText(en.dialog.error.needsDesignerRuntime);
  } finally {
    await app.close();
  }
});

test('the Save As page: file types, the database choices, Back Up Database writes a copy and keeps the base open, Save Object As copies an object', async () => {
  const base = seedBase('ventes', (db) => { seedSales(db); });
  const out = join(dirname(base), 'ventes_2026-12-05.basecraft');
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_E2E_SAVE_PATH: out } });
  try {
    await expect(page.getByTestId('nav-item-Clients')).toBeVisible();
    await page.getByTestId('ribbon-tab-file').click();
    await page.getByTestId('bs-save-as').click();
    await expect(page.getByTestId('saveas-page')).toBeVisible();
    await expect(page.getByTestId('saveas-type-database')).toHaveAttribute('aria-current', 'true');
    await expect(page.getByTestId('saveas-basecraft')).toHaveAttribute('aria-checked', 'true');
    for (const id of ['saveas-runtime', 'saveas-backup', 'saveas-type-object']) await expect(page.getByTestId(id)).toBeVisible();
    await page.getByTestId('saveas-backup').click();
    await page.keyboard.press('Enter');   // Enter on the focused choice runs it, as a double-click
    await expect(page.getByTestId('modal')).toContainText('ventes_2026-12-05.basecraft');
    await page.getByTestId('modal-btn-ok').click();
    expect(existsSync(out)).toBe(true);
    expect(readFileSync(out).subarray(0, 15).toString()).toBe('SQLite format 3');
    expect(await page.evaluate(() => (window as unknown as Win).basecraft.base.state().then((s) => s?.path))).toBe(base);
    // Save Object As: the object selected in the Navigation Pane, a copy under a new name
    await page.getByTestId('bs-back').click();
    await page.getByTestId('nav-item-Clients').click();
    await page.getByTestId('ribbon-tab-file').click();
    await page.getByTestId('bs-save-as').click();
    await page.getByTestId('saveas-type-object').click();
    await expect(page.getByTestId('saveas-object-name')).toContainText('Clients');
    await page.getByTestId('saveas-run').click();
    await page.getByTestId('modal-input').fill('ClientsCopie');
    await page.getByTestId('modal-btn-ok').click();
    await expect(page.getByTestId('nav-item-ClientsCopie')).toBeVisible();
  } finally {
    await app.close();
  }
});

test('a .basecraftr front-end on a share runs from its local copy, which keeps the extension: runtime mode stays on', async () => {
  const front = seedSalesE2E('Ventes');
  const share = dirname(front);
  const w = openBaseFile(front, 'write', '0.0.0').db;
  try { splitDatabase(w, front, join(share, 'Ventes_donnees.basecraft'), '0.0.0'); } finally { w.close(); }
  const rfront = join(share, 'Ventes.basecraftr');
  copyFileSync(front, rfront);
  const { app, page } = await launchApp({ args: [rfront], env: { BASECRAFT_E2E_NETWORK_DIR: share } });
  try {
    await expect(page.getByTestId('nav-item-Clients')).toBeVisible();
    const s = await page.evaluate(() => (window as unknown as Win).basecraft.base.state());
    expect(s?.origin).toBe(rfront);
    expect(s?.path).not.toBe(rfront);
    expect(s?.path.toLowerCase().endsWith('.basecraftr')).toBe(true);
    await expect(design(page)).rejects.toThrow(/bc:runtimeBase/);
  } finally {
    await app.close();
  }
});

// The two files have their own lock (x.basecraft.lock, x.basecraftr.lock): a .basecraft window and a .basecraftr window of copies of
// one base both open and write. A single-file .basecraftr (what Save for runtime writes) is an independent copy: no data is shared.
test('a .basecraft window and a .basecraftr copy of it both open for writing, and share no data', async () => {
  const base = seedSalesE2E('Mixte');
  const rbase = join(dirname(base), 'Mixte.basecraftr');
  copyFileSync(base, rbase);
  const count = (page: Page) => page.evaluate(() => (window as unknown as Win).basecraft.rows.count('Clients'));
  const a = await launchApp({ args: [base] });
  const b = await launchApp({ args: [rbase] });
  try {
    for (const w of [a, b]) expect(await w.page.evaluate(() => (window as unknown as Win).basecraft.base.state())).toMatchObject({ readOnly: false });
    expect(existsSync(`${base}.lock`) && existsSync(`${rbase}.lock`)).toBe(true);
    expect(await a.page.evaluate(() => (window as unknown as Win).basecraft.rows.insert('Clients', { Nom: 'Seul', Ville: 'Nice' }))).toMatchObject({ ok: true });
    expect(await count(a.page)).toBe(5);
    expect(await count(b.page)).toBe(4);
  } finally {
    await b.app.close();
    await a.app.close();
  }
  expect(existsSync(`${base}.lock`) || existsSync(`${rbase}.lock`)).toBe(false);
});

// A split front-end shares its data file: its .basecraft and .basecraftr copies both open; the data file stays one SQLite file, one
// writer at a time (its own lock), and both see what is written.
test('a .basecraft and a .basecraftr front-end on the same data file: both open, one data file, no corruption', async () => {
  const front = seedSalesE2E('MixteSplit');
  const data = join(dirname(front), 'MixteSplit_donnees.basecraft');
  const w = openBaseFile(front, 'write', '0.0.0').db;
  try { splitDatabase(w, front, data, '0.0.0'); } finally { w.close(); }
  const rfront = join(dirname(front), 'MixteSplit.basecraftr');
  copyFileSync(front, rfront);
  const count = (page: Page) => page.evaluate(() => (window as unknown as Win).basecraft.rows.count('Clients'));
  const a = await launchApp({ args: [front] });
  const b = await launchApp({ args: [rfront] });
  try {
    expect(await a.page.evaluate(() => (window as unknown as Win).basecraft.base.state())).toMatchObject({ readOnly: false });
    expect(await b.page.evaluate(() => (window as unknown as Win).basecraft.base.state())).toMatchObject({ readOnly: false });
    expect(await a.page.evaluate(() => (window as unknown as Win).basecraft.rows.insert('Clients', { Nom: 'Commun', Ville: 'Nice' }))).toMatchObject({ ok: true });
    await expect.poll(() => count(b.page)).toBe(5);
    expect(await b.page.evaluate(() => (window as unknown as Win).basecraft.rows.insert('Clients', { Nom: 'Autre', Ville: 'Lyon' }))).toMatchObject({ ok: true });
    await expect.poll(() => count(a.page)).toBe(6);
  } finally {
    await b.app.close();
    await a.app.close();
  }
  const d = new DatabaseSync(data, { readOnly: true });
  try {
    expect(d.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
    expect(d.prepare('SELECT COUNT(*) AS n FROM "Clients"').get()).toEqual({ n: 6 });
  } finally { d.close(); }
});

test('runtime: Copy is disabled for an object of the navigation pane, and still copies text in a datasheet', async () => {
  const base = seedBase('ventes-copie', (db) => { seedSales(db); });
  const rbase = join(dirname(base), 'ventes-copie.basecraftr');
  copyFileSync(base, rbase);
  const { app, page } = await launchApp({ args: [rbase] });
  try {
    await expect.poll(() => ribbonTabs(page)).toEqual(['ribbon-tab-file', 'ribbon-tab-home']);
    await page.getByTestId('nav-item-Clients').click();
    for (const id of ['cmd-copy', 'cmd-cut', 'cmd-paste']) await expect(page.getByTestId(id)).toBeDisabled();
    await page.getByTestId('nav-item-Clients').dblclick();
    await expect(page.getByTestId('cmd-copy')).toBeEnabled();   // a datasheet's text: Access Runtime allows copying data
  } finally {
    await app.close();
  }
});
