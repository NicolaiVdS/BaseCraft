// Conditional formatting « field has focus » (forms): the control takes the rule's look while it has the focus, and gives it back.
import { test, expect } from '@playwright/test';
import { createTable } from '../../src/main/db/schema';
import { insertRow } from '../../src/main/db/write-layer';
import type { DesignDoc } from '../../src/shared/design/model';
import { clients, t, f } from '../../src/shared/test-fixtures';
import { localeInfo } from '../../src/shared/locale-format';
import { launchApp, seedBase, seedForm } from './helpers';

const table = t('Clients', [...clients.fields, f('Ville', 'shortText')]);
const tb = (name: string, top: number, rules?: unknown[]) => ({ kind: 'textBox' as const, name, left: 300, top, width: 2268, height: 340, props: { ControlSource: name, ...(rules ? { FormatConditions: JSON.stringify(rules) } : {}) } });
const DOC: DesignDoc = { formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: { Width: 5000, DefaultView: 'single' }, sections: [
  { kind: 'detail', height: 1500, props: {}, controls: [tb('Nom', 100, [{ op: 'hasFocus', a: '', back: '#ccffcc', bold: true }]), tb('Ville', 700)] }] };

test('field has focus: the look is on while the control has the focus, off when it leaves', async () => {
  const base = await seedBase('focus-look', async (db) => { createTable(db, table); await insertRow(db, table, { Nom: 'Dupont', Ville: 'Lyon' }, localeInfo('fr-FR')); seedForm(db, 'Fiche', DOC); });
  const { app, page } = await launchApp({ args: [base] });
  try {
    await page.getByTestId('nav-item-form-Fiche').dblclick();
    const nom = page.getByTestId('form-ctl-Nom'), look = () => nom.evaluate((e) => [getComputedStyle(e).backgroundColor, getComputedStyle(e).fontWeight]);
    await expect(nom).toBeVisible();
    await page.getByTestId('form-ctl-Ville').click();
    const off = await look();
    await nom.click();
    await expect.poll(look).toEqual(['rgb(204, 255, 204)', '700']);
    await page.getByTestId('form-ctl-Ville').click();
    await expect.poll(look).toEqual(off);
  } finally { await app.close(); }
});
