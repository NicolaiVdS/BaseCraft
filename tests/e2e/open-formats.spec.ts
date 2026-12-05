// File > Open on an Excel or a text file (as on an Access file): a new base is made beside it, opened, and the import wizard shows on the file.
import { test, expect, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { launchApp } from './helpers';
import { makeA6Xlsx } from './fixtures/make-a6-xlsx';

const state = (page: Page) => page.evaluate(() => (window as unknown as { basecraft: { base: { state(): Promise<{ path: string } | null> } } }).basecraft.base.state());

for (const kind of ['xlsx', 'csv'] as const) {
  test(`File > Open on a ${kind} file makes a base beside it and shows the import wizard on it`, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'basecraft-open-'));
    const src = join(dir, `Clients.${kind}`);
    if (kind === 'xlsx') await makeA6Xlsx(src); else writeFileSync(src, 'Nom;Ville\nDupont;Lyon\nMartin;Nice\n');
    const { app, page } = await launchApp({ waitOpen: false, env: { BASECRAFT_E2E_OPEN_PATH: src } });
    try {
      await page.getByTestId('bs-open').click();
      await expect(page.getByTestId('import-wizard')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('import-path')).toHaveValue(src);
      const made = join(dir, 'Clients.basecraft');
      expect(existsSync(made)).toBe(true);
      expect((await state(page))!.path).toBe(made);
      await page.getByTestId('import-btn-next').click();
      await expect(page.getByTestId('import-step')).not.toHaveAttribute('data-step', 'source'); // the file was read
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('import-wizard')).toBeHidden(); // cancelled: the empty base stays open
      expect((await state(page))!.path).toBe(made);
    } finally { await app.close(); }
  });
}

test('File > Open on a SQLite file makes a base beside it and copies the ticked tables into local tables', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'basecraft-open-'));
  const src = join(dir, 'Legacy.sqlite');
  const db = new DatabaseSync(src);
  db.exec("CREATE TABLE Clients (Id INTEGER PRIMARY KEY, Nom TEXT); INSERT INTO Clients VALUES (1, 'Dupont'), (2, 'Martin');");
  db.close();
  const { app, page } = await launchApp({ waitOpen: false, env: { BASECRAFT_E2E_OPEN_PATH: src } });
  try {
    await page.getByTestId('bs-open').click();
    await expect(page.getByTestId('link-dialog')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('link-table-Clients')).toBeChecked();
    await page.getByTestId('link-ok').click();
    await expect(page.getByTestId('link-dialog')).toBeHidden();
    expect((await state(page))!.path).toBe(join(dir, 'Legacy.basecraft'));
    const rows = await page.evaluate(() => (window as any).basecraft.rows.count('Clients'));
    expect(rows).toBe(2);
    const links = await page.evaluate(() => (window as any).basecraft.links.list());
    expect(links).toEqual([]); // copied, not linked
  } finally { await app.close(); }
});

test('File > Open on a table that cannot be copied imports the others and says which was not imported, leaving no link', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'basecraft-open-'));
  const src = join(dir, 'Mixed.sqlite');
  const db = new DatabaseSync(src);
  db.exec("CREATE TABLE Good (Id INTEGER PRIMARY KEY, Nom TEXT); INSERT INTO Good VALUES (1, 'a'); CREATE TABLE Bad (k TEXT PRIMARY KEY, v TEXT) WITHOUT ROWID; INSERT INTO Bad VALUES ('x', 'y');");
  db.close();
  const { app, page } = await launchApp({ waitOpen: false, env: { BASECRAFT_E2E_OPEN_PATH: src } });
  try {
    await page.getByTestId('bs-open').click();
    await expect(page.getByTestId('link-dialog')).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('link-ok').click();
    await expect(page.getByTestId('link-dialog')).toBeHidden();
    await expect(page.getByTestId('modal')).toContainText('Bad'); // the message names the table not imported
    expect(await page.evaluate(() => (window as any).basecraft.rows.count('Good'))).toBe(1);
    expect(await page.evaluate(() => (window as any).basecraft.links.list())).toEqual([]);
    const tables = await page.evaluate(() => (window as any).basecraft.tables.list());
    expect(tables.map((t: { name: string }) => t.name)).toEqual(['Good']);
  } finally { await app.close(); }
});

for (const bad of ['Fake.db', 'Fake.accdb', 'Fake.xlsx']) {
  test(`File > Open on ${bad} that is not that format creates no base`, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'basecraft-open-'));
    const src = join(dir, bad);
    writeFileSync(src, 'this is not a database nor a workbook');
    const { app, page } = await launchApp({ waitOpen: false, env: { BASECRAFT_E2E_OPEN_PATH: src } });
    try {
      await page.getByTestId('bs-open').click();
      await expect(page.getByTestId('modal')).toBeVisible({ timeout: 30_000 }); // the error
      expect(readdirSync(dir)).toEqual([bad]);
      expect(await state(page)).toBeNull();
    } finally { await app.close(); }
  });
}
