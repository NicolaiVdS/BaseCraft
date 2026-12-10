// Batch 28 part B: the Navigation Pane's Export submenu for a table, a query, a form and a report (greyed entries and their tooltips), and one
// export of each format read back from the file written. The closing question and the status bar of long exports are export-progress.spec.ts.
import { test, expect, type Page } from '@playwright/test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveObject } from '../../src/main/db/objects';
import type { DesignDoc } from '../../src/shared/design/model';
import { seedSales, seedSalesRelation } from '../../src/main/query/test-db';
import { launchApp, SALES_QUERIES, seedBase } from './helpers';

const fr = JSON.parse(readFileSync(join(__dirname, '../../src/shared/i18n/fr.json'), 'utf8'));
const FR = { BASECRAFT_REGION: 'fr-FR' };
const FORM: DesignDoc = { formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: {}, sections: [
  { kind: 'detail', height: 567, props: {}, controls: [{ kind: 'textBox', name: 'Nom', left: 0, top: 0, width: 2268, height: 340, props: { ControlSource: 'Nom' } }] }] };
const REPORT: DesignDoc = { formatVersion: '1.0', recordSource: { kind: 'query', name: 'QClientsLyon' }, props: {}, sections: [
  { kind: 'detail', height: 567, props: {}, controls: [{ kind: 'textBox', name: 'Nom', left: 0, top: 0, width: 2268, height: 340, props: { ControlSource: 'Nom' } }] }] };
const seed = () => seedBase('export-formats', (db) => {
  seedSales(db); seedSalesRelation(db);
  for (const [q, sql] of SALES_QUERIES) saveObject(db, 'query', q, { formatVersion: '1.0', sql }, null);
  saveObject(db, 'form', 'FClients', FORM, null);
  saveObject(db, 'report', 'RVentes', REPORT, null);
});
const plain = (s: string) => s.replace(/\(&.\)/g, '').replace(/&/g, '');

async function openExport(page: Page, item: string) {
  await page.getByTestId(item).click({ button: 'right' });
  await page.getByTestId('nav-menu-export').click();
}

test('the Export submenu of a table, a query, a form and a report: what is greyed, and why', async () => {
  const { app, page } = await launchApp({ args: [seed()], env: FR });
  try {
    for (const [item, dataOnly] of [['nav-item-Clients', true], ['nav-item-query-QClientsLyon', true], ['nav-item-form-FClients', false], ['nav-item-report-RVentes', false]] as const) {
      await openExport(page, item);
      for (const id of ['dataverse', 'sharepoint']) {
        const e = page.getByTestId(`nav-menu-export-${id}`);
        await expect(e).toBeDisabled();
        await expect(e).toHaveAttribute('title', fr.nav.menu.exportOnline);
      }
      for (const id of ['odbc', 'dbf', 'merge']) {
        const e = page.getByTestId(`nav-menu-export-${id}`);
        if (dataOnly) await expect(e).toBeEnabled();
        else { await expect(e).toBeDisabled(); await expect(e).toHaveAttribute('title', fr.nav.menu.exportTableOnly); }
      }
      for (const id of ['excel', 'rtf', 'access', 'text', 'xml', 'html', 'baseCraft']) await expect(page.getByTestId(`nav-menu-export-${id}`)).toBeEnabled();
      await expect(page.getByTestId('nav-menu-export-excel')).toContainText(plain(fr.nav.menu.exportExcel));
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
    }
  } finally { await app.close(); }
});

test('one export of each format, read back', async () => {
  test.setTimeout(180_000);
  const d = mkdtempSync(join(tmpdir(), 'basecraft-fmts-'));
  const out = join(d, 'sortie.bin');
  const { app, page } = await launchApp({ args: [seed()], env: { ...FR, BASECRAFT_E2E_EXPORT_PATH: out } });
  const run = async (id: string, item = 'nav-item-Clients', dialog?: string) => {
    rmSync(out, { force: true });
    await openExport(page, item);
    await page.getByTestId(`nav-menu-export-${id}`).click();
    if (dialog) await page.getByTestId(dialog).click();
    await expect(page.getByTestId('modal')).toContainText(/export|enregistrement/i, { timeout: 60_000 });
    const text = await page.getByTestId('modal').innerText();
    await page.getByTestId('modal-btn-ok').click();
    await expect(page.getByTestId('modal')).toHaveCount(0);
    return { raw: readFileSync(out), text };
  };
  try {
    const t = await run('text', undefined, 'export-text-ok');
    expect(t.raw.toString('utf8')).toContain('Dupont');
    const x = await run('excel');
    expect(x.raw.subarray(0, 2).toString('latin1')).toBe('PK');
    const xml = await run('xml');
    expect(xml.raw.toString('utf8')).toContain('<dataroot');
    const html = await run('html');
    expect(html.raw.toString('utf8')).toContain('<table');
    const rtf = await run('rtf');
    expect(rtf.raw.subarray(0, 6).toString('latin1')).toBe('{\\rtf1');
    const pdf = await run('pdf');
    expect(pdf.raw.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    const dbf = await run('dbf');
    expect(dbf.raw.length).toBeGreaterThan(64);
    expect(dbf.raw.toString('latin1')).toContain('Dupont');
    expect(dbf.text).toContain(fr.exchange.dbfNote.slice(0, 20));
    const merge = await run('merge');
    expect(merge.raw.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
    expect(merge.raw.toString('utf8')).toContain('"Nom"');
    expect(merge.text).toContain(fr.exchange.mergeHowTo.slice(0, 20));
    // a query, a form (through its record source) and a report: the records, said so for the report
    expect((await run('text', 'nav-item-query-QClientsLyon', 'export-text-ok')).raw.toString('utf8')).toContain('Lyon');
    expect((await run('excel', 'nav-item-form-FClients')).raw.subarray(0, 2).toString('latin1')).toBe('PK');
    const r = await run('rtf', 'nav-item-report-RVentes');
    expect(r.text).toContain(fr.exchange.reportRecordsOnly);
    expect(r.raw.toString('latin1')).toContain('{\\rtf1');
  } finally { await app.close(); writeFileSync(out, ''); }
});
