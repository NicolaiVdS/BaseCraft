import { test, expect, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { seedSales } from '../../src/main/query/test-db';
import { launchApp, seedBase } from './helpers';

const fr = JSON.parse(readFileSync(join(__dirname, '../../src/shared/i18n/fr.json'), 'utf8'));
const ROWS = 400_000;
const seedBig = () => seedBase('export-progress', (db) => {
  seedSales(db);
  const o = db.prepare('INSERT INTO "Commandes" ("Client", "Montant", "Le") VALUES (1, 1, \'2026-10-01 00:00:00\')');
  db.exec('BEGIN');
  for (let i = 0; i < ROWS; i++) o.run();
  db.exec('COMMIT');
});

async function startTextExport(page: Page, table: string) {
  await page.getByTestId(`nav-item-${table}`).click({ button: 'right' });
  await page.getByTestId('nav-menu-export').click();
  await page.getByTestId('nav-menu-export-text').click();
  await page.getByTestId('export-text-ok').click();
}

test('a long export blocks the window and shows in the status bar, Cancel leaves no partial file and keeps the old one', async () => {
  test.setTimeout(300_000);
  const dir = mkdtempSync(join(tmpdir(), 'basecraft-expprog-'));
  const out = join(dir, 'sortie.csv');
  writeFileSync(out, 'ancien');
  const { app, page } = await launchApp({ args: [seedBig()], env: { BASECRAFT_REGION: 'fr-FR', BASECRAFT_E2E_EXPORT_PATH: out } });
  try {
    await startTextExport(page, 'Commandes');
    const job = page.getByTestId('export-job');
    await expect(job).toBeVisible();
    await expect(page.getByTestId('export-job-name')).toContainText('Commandes');
    await expect(page.getByTestId('export-job-name')).toContainText('sortie.csv');
    await expect(page.getByTestId('export-job-name')).not.toContainText(/[\\/]/); // the name, not the path
    await expect(page.getByTestId('export-job-bar')).toBeVisible();
    await expect(page.getByTestId('export-job-count')).toContainText(/enregistrements sur/);
    // the window waits: a veil over it, the status bar says what and where on ONE line (a bar, the numbers, the time elapsed, Cancel), nothing behind answers
    await expect(page.getByTestId('job-veil')).toBeVisible();
    await expect(page.getByTestId('export-jobs')).toContainText(/Exportation de.*Commandes.*vers.*sortie\.csv/);
    await expect(page.getByTestId('export-job-elapsed')).toBeVisible();
    await expect(page.getByTestId('export-job')).toHaveCount(1);
    await expect(page.getByTestId('export-job-cancel')).toBeFocused();
    await page.getByTestId('nav-item-Clients').dblclick({ force: true });
    await expect(page.getByTestId('doc-tab-Clients')).toHaveCount(0);
    // Cancel: says so, nothing partial, the old file kept
    await page.getByTestId('export-job-cancel').click();
    await expect(page.getByTestId('modal')).toContainText(fr.exchange.stopped, { timeout: 60_000 });
    await page.getByTestId('modal-btn-ok').click();
    await expect(job).toHaveCount(0);
    expect(readFileSync(out, 'utf8')).toBe('ancien');
    expect(readdirSync(dir)).toEqual(['sortie.csv']);
    // run to the end: the number with the region's separators, the file, a way to show it
    await startTextExport(page, 'Commandes');
    await expect(page.getByTestId('modal')).toContainText(/400\s005 enregistrements exportés/, { timeout: 120_000 });
    await expect(page.getByTestId('modal')).toContainText('sortie.csv');
    await expect(page.getByTestId('export-reveal')).toBeVisible();
    await page.getByTestId('modal-btn-ok').click();
    expect(existsSync(out) && readFileSync(out).length > 1_000_000).toBe(true);
  } finally {
    await app.close();
  }
});

test('Excel: Cancel in the status bar of a long export ends it, nothing partial, the old file kept, and a table opens afterwards', async () => {
  test.setTimeout(300_000);
  const dir = mkdtempSync(join(tmpdir(), 'basecraft-expprog-xl-'));
  const out = join(dir, 'sortie.xlsx');
  writeFileSync(out, 'ancien');
  const { app, page } = await launchApp({ args: [seedBig()], env: { BASECRAFT_REGION: 'fr-FR', BASECRAFT_E2E_EXPORT_PATH: out } });
  try {
    await page.getByTestId('nav-item-Commandes').click({ button: 'right' });
    await page.getByTestId('nav-menu-export').click();
    await page.getByTestId('nav-menu-export-excel').click();
    const job = page.getByTestId('export-job');
    await expect(job).toBeVisible();
    await expect(page.getByTestId('export-job-count')).toContainText(/enregistrements sur/);
    await page.getByTestId('export-job-cancel').click();
    await expect(page.getByTestId('modal')).toContainText(fr.exchange.stopped, { timeout: 30_000 }); // within seconds, not never
    await page.getByTestId('modal-btn-ok').click();
    await expect(job).toHaveCount(0);
    expect(readFileSync(out, 'utf8')).toBe('ancien');
    expect(readdirSync(dir)).toEqual(['sortie.xlsx']);
    // the application still answers: a table opens
    await page.getByTestId('nav-item-Clients').dblclick();
    await expect(page.getByTestId('doc-tab-Clients')).toBeVisible();
  } finally {
    await app.close();
  }
});
