import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createTable } from '../../src/main/db/schema';
import type { DesignDoc } from '../../src/shared/design/model';
import { clients } from '../../src/shared/test-fixtures';
import { launchApp, seedBase, seedForm } from './helpers';

// The font lists of the Format tab and the Property Sheet: theme fonts, bundled fonts under their heading, then the computer's fonts.
// Pictures go to BASECRAFT_E2E_PICTURES (a folder of the scratchpad), the opening time is printed.
const fiche: DesignDoc = { formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: { Width: 9072 }, sections: [
  { kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
  { kind: 'detail', height: 4536, props: {}, controls: [{ kind: 'textBox', name: 'Nom', left: 1701, top: 0, width: 2268, height: 340, props: { ControlSource: 'Nom' } }] },
  { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }] };

for (const doubled of [false, true]) test(`font lists: order, headings, typing by the beginning, an installed font chosen${doubled ? ' (the computer list doubled: 500 families and more)' : ''}`, async () => {
  test.setTimeout(120000);
  const pics = process.env.BASECRAFT_E2E_PICTURES;
  if (pics) mkdirSync(pics, { recursive: true });
  const base = seedBase('polices-listes', (db) => { createTable(db, clients); seedForm(db, 'Fiche', fiche); });
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    if (doubled) await page.evaluate(() => {   // every family twice under another name: a computer with a very full font folder
      type Face = { family: string; style: string; postscriptName: string; blob(): Promise<Blob> };
      const w = window as unknown as { queryLocalFonts: () => Promise<Face[]> };
      const read = w.queryLocalFonts;
      w.queryLocalFonts = async () => { const l = await read(); return [...l, ...l.map((f) => ({ family: `${f.family} Twin`, style: f.style, postscriptName: `${f.postscriptName}Twin`, blob: () => f.blob() }))]; };
    });
    await page.getByTestId('nav-item-form-Fiche').click({ button: 'right' });
    await page.getByTestId('nav-menu-design').click();
    await page.getByTestId('ctl-Nom').click();
    await page.getByTestId('ribbon-tab-format').click();
    await page.getByTestId('cmd-font-toggle').click();   // first open: the installed fonts are read now
    await expect(page.getByTestId('cmd-font-list')).toBeVisible();
    await expect(page.getByTestId('cmd-font-list').locator('.cbx-head')).toHaveCount(3, { timeout: 30000 });   // the background read has ended
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('cmd-font-list')).toHaveCount(0);
    const inPage = await page.evaluate(() => new Promise<number>((resolve) => {
      const t0 = performance.now();
      const done = () => requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now() - t0)));
      const mo = new MutationObserver(() => { if (document.querySelector('[data-testid="cmd-font-list"]')) { mo.disconnect(); done(); } });
      mo.observe(document.body, { childList: true, subtree: true });
      (document.querySelector('[data-testid="cmd-font-toggle"]') as HTMLElement).click();
    }));
    console.log(`FONT-LIST-OPEN-MS ${doubled ? 'doubled ' : ''}${Math.round(inPage)}`);
    expect(inPage).toBeLessThan(250);
    const list = page.getByTestId('cmd-font-list');
    await list.waitFor();
    const heads = await list.locator('.cbx-head').allTextContents();
    expect(heads).toEqual(['Polices du thème', 'Identiques sur tous les ordinateurs', 'Polices de cet ordinateur']);
    const labels = await list.locator('.cbx-opt').allTextContents();
    console.log(`FONT-LIST-COUNT ${labels.length}`);
    if (doubled) expect(labels.length).toBeGreaterThan(500);
    expect(labels).toContain('Liberation Sans');
    if (pics) await page.screenshot({ path: join(pics, 'format-tab-fonts.png') });
    await page.getByTestId('cmd-font').fill('Segoe');
    await expect(list.locator('.cbx-opt').first()).toHaveText(/^Segoe/);
    await page.getByTestId('cmd-font').fill('Segoe UI');
    await page.getByTestId('cmd-font').press('Enter');
    await expect(page.getByTestId('prop-FontName')).toHaveValue('Segoe UI');
    await page.getByTestId('prop-FontName-toggle').click();
    await expect(page.getByTestId('prop-FontName-list')).toBeVisible();
    if (pics) await page.screenshot({ path: join(pics, 'property-sheet-fonts.png') });
  } finally { await app.close(); }
});
