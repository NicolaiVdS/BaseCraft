// Import / export brought to Access (batch 5): a form exports from the ribbon, saved tasks are renamed and described, a CSV protects
// the text a spreadsheet would run, a UTF-16 big-endian file is read, an empty table goes through XML and back.
import { test, expect, type Page } from '@playwright/test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createTable } from '../../src/main/db/schema';
import { insertRow } from '../../src/main/db/write-layer';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { localeInfo } from '../../src/shared/locale-format';
import { f, t } from '../../src/shared/test-fixtures';
import { launchApp, seedBase, seedForm } from './helpers';

const fr = JSON.parse(readFileSync(join(__dirname, '../../src/shared/i18n/fr.json'), 'utf8'));
const FR = { BASECRAFT_REGION: 'fr-FR' };
const region = localeInfo('fr-FR');
const people = t('Gens', [f('Nom', 'shortText'), f('Tel', 'shortText')]);
const box = (name: string, top: number, source: string): ControlDef => ({ kind: 'textBox', name, left: 1701, top, width: 2268, height: 340, props: { ControlSource: source } });
const formDoc = (props: Record<string, unknown>): DesignDoc => ({
  formatVersion: '1.0', recordSource: { kind: 'table', name: 'Gens' }, props: { Width: 5000, ...props },
  sections: [{ kind: 'detail', height: 1200, props: {}, controls: [box('Nom', 100, 'Nom'), box('Tel', 600, 'Tel')] }],
});
const seedPeople = (name: string, props: Record<string, unknown> = {}) => seedBase(name, async (db: DatabaseSync) => {
  createTable(db, people);
  for (const [Nom, Tel] of [['Dupont', '=1+1'], ['Durand', '+33 6 12 34 56'], ['Martin', '@SUM(A1)']] as const) await insertRow(db, people, { Nom, Tel }, region);
  seedForm(db, 'Fiche', formDoc(props));
});
const csv = (path: string) => readFileSync(path, 'utf8').replace(/^﻿/, '').split('\r\n').filter((l) => l !== '');

async function exportText(page: Page, ribbon = true) {
  if (ribbon) await page.getByTestId('ribbon-tab-externalData').click();
  await page.getByTestId('cmd-exportText').click();
  await page.getByTestId('export-text-ok').click();
  await expect(page.getByTestId('modal')).toContainText(fr.exchange.done_other.replace('{{formatted}}', '3'));
  await page.getByTestId('modal-btn-ok').click();
}

test('a form exports from the ribbon with its order; text a spreadsheet would run is protected, a phone number is not; the box turns it off', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bcparity-'));
  const out = join(dir, 'fiche.csv');
  const { app, page } = await launchApp({ args: [await seedPeople('par5-form', { OrderBy: 'Nom DESC' })], env: { ...FR, BASECRAFT_E2E_EXPORT_PATH: out } });
  try {
    await page.getByTestId('nav-item-form-Fiche').dblclick();
    await expect(page.getByTestId('form-run')).toBeVisible();
    await exportText(page);
    expect(csv(out)).toEqual(['"Nom";"Tel"', '"Martin";"@SUM(A1)"', '"Durand";"+33 6 12 34 56"', '"Dupont";"=1+1"']); // the form's order, texts as stored (as Access)
    // the box ticked: formulas protected, a phone number not
    await page.getByTestId('cmd-exportText').click();
    await expect(page.getByTestId('export-text-protect')).not.toBeChecked();
    await page.getByTestId('export-text-protect').check();
    await page.getByTestId('export-text-ok').click();
    await page.getByTestId('modal-btn-ok').click();
    expect(csv(out)).toEqual(['"Nom";"Tel"', '"Martin";"\'@SUM(A1)"', '"Durand";"+33 6 12 34 56"', '"Dupont";"\'=1+1"']);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('saved exports: renamed, described, sorted by name; the buttons stay in their columns', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bcparity-'));
  const { app, page } = await launchApp({ args: [await seedPeople('par5-saved')], env: { ...FR, BASECRAFT_E2E_EXPORT_PATH: join(dir, 'a.csv') } });
  try {
    await page.getByTestId('ribbon-tab-externalData').click();
    await page.evaluate(() => (window as unknown as { basecraft: { exchange: { saveSaved(n: string, e: object): Promise<void> } } }).basecraft.exchange.saveSaved('Zeta', { format: 'excel', kind: 'table', name: 'Gens' }));
    await page.evaluate(() => (window as unknown as { basecraft: { exchange: { saveSaved(n: string, e: object): Promise<void> } } }).basecraft.exchange.saveSaved('Alpha', { format: 'xml', kind: 'table', name: 'Gens' }));
    await page.getByTestId('cmd-savedExports').click();
    await expect(page.getByTestId('saved-Alpha')).toBeVisible();
    const names = await page.getByTestId('saved-list').locator('> li').evaluateAll((li) => li.map((x) => x.getAttribute('data-testid')));
    expect(names).toEqual(['saved-Alpha', 'saved-Zeta']);
    // the Run buttons share one column: same x whatever the name
    const xs = await Promise.all(['Alpha', 'Zeta'].map(async (n) => (await page.getByTestId(`saved-run-${n}`).boundingBox())!.x));
    expect(Math.abs(xs[0]! - xs[1]!)).toBeLessThan(1);
    await page.getByTestId('saved-edit-Zeta').click();
    await page.getByTestId('saved-name').fill('Beta');
    await page.getByTestId('saved-description').fill('Monthly people list');
    await page.getByTestId('saved-save').click();
    await expect(page.getByTestId('saved-Beta')).toContainText('Monthly people list');
    await expect(page.getByTestId('saved-Zeta')).toHaveCount(0);
    // a name already used is refused
    await page.getByTestId('saved-edit-Beta').click();
    await page.getByTestId('saved-name').fill('Alpha');
    await page.getByTestId('saved-save').click();
    await expect(page.getByTestId('saved-error')).toHaveText(fr.exchange.savedExists);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a UTF-16 big-endian text file is read by its mark; an empty table goes through XML and back as an empty table', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bcparity-'));
  const file = join(dir, 'be.csv');
  writeFileSync(file, Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from('Nom;Ville\nZoé;Orléans\n', 'utf16le').swap16()]));
  const { app, page } = await launchApp({ args: [await seedBase('par5-enc', (db) => { createTable(db, t('Vide', [f('Nom', 'shortText'), f('Quand', 'dateTime')])); })], env: FR });
  try {
    await app.evaluate((_e, p) => { process.env.BASECRAFT_E2E_IMPORT_PATH = p; }, file);
    const preview = await page.evaluate(async () => {
      const b = (window as unknown as { basecraft: { importText: { pickFile(): Promise<string | null>; preview(p: string, s: null): Promise<{ encoding: string; rows: string[][] }> } } }).basecraft;
      const p = await b.importText.pickFile();
      return b.importText.preview(p!, null);
    });
    expect(preview.encoding).toBe('utf-16be');
    expect(preview.rows).toEqual([['Zoé', 'Orléans']]);
    const xml = join(dir, 'vide.xml');
    await app.evaluate((_e, p) => { process.env.BASECRAFT_E2E_EXPORT_PATH = p; }, xml);
    const r = await page.evaluate(() => (window as unknown as { basecraft: { exchange: { exportMarkup(s: object, f: string, n: string): Promise<{ ok: boolean; rows: number }> } } }).basecraft.exchange.exportMarkup({ ref: { kind: 'table', name: 'Vide' } }, 'xml', 'Vide'));
    expect(r).toMatchObject({ ok: true, rows: 0 });
    await app.evaluate((_e, p) => { process.env.BASECRAFT_E2E_XML_PATH = p; }, xml);
    const back = await page.evaluate(async () => {
      const b = (window as unknown as { basecraft: { importExcel: { pickFile(k?: string): Promise<string | null>; preview(p: string, s: null, h: null): Promise<{ header: string[] | null; rows: string[][]; fields: { name: string }[] }> } } }).basecraft;
      const p = await b.importExcel.pickFile('xml');
      return b.importExcel.preview(p!, null, null);
    });
    expect(back.fields.map((x) => x.name)).toEqual(['Nom', 'Quand']);
    expect(back.rows).toEqual([]);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
