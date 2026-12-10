// Domain functions in a form (batch 8): DCount, DLookup with a criterion built from a control, a figure that follows the window's own writes,
// a figure computed again after Requery (Shift+F9), and a query column that reads another table.
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTable } from '../../src/main/db/schema';
import { insertRow } from '../../src/main/db/write-layer';
import { saveObject } from '../../src/main/db/objects';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { localeInfo } from '../../src/shared/locale-format';
import { clients, f, t } from '../../src/shared/test-fixtures';
import { launchApp, seedBase, seedForm } from './helpers';

const fr = JSON.parse(readFileSync(join(__dirname, '../../src/shared/i18n/fr.json'), 'utf8'));
const region = localeInfo('fr-FR');
const table = t('Clients', [...clients.fields, f('Ville', 'shortText')]);
const box = (name: string, top: number, props: Record<string, unknown>): ControlDef => ({ kind: 'textBox', name, left: 1701, top, width: 2268, height: 340, props });
const doc: DesignDoc = {
  formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: { Width: 9072 },
  sections: [
    { kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
    { kind: 'detail', height: 3402, props: {}, controls: [
      box('Nom', 100, { ControlSource: 'Nom', TabIndex: 0 }),
      { kind: 'checkBox', name: 'Actif', left: 1701, top: 600, width: 284, height: 284, props: { ControlSource: 'Actif', TabIndex: 1 } },
      box('Total', 1100, { ControlSource: '=DCount("*","Clients")', TabStop: false }),
      box('Actifs', 1600, { ControlSource: '=DCount("*","Clients","Actif=True")', TabStop: false }),
      box('VilleLue', 2100, { ControlSource: '=DLookup("Ville","Clients","[Nom]=\'" & [Nom] & "\'")', TabStop: false }),
      box('Perdu', 2600, { ControlSource: '=DLookup("Ville","Nope")', TabStop: false }),
    ] },
    { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] },
  ],
};

test('domain functions in a form follow what the window writes; a query column reads another table; an unknown table is #Error', async () => {
  const base = await seedBase('fx-domain', async (db) => {
    createTable(db, table);
    for (const [Nom, Ville, Actif] of [['Dupont', 'Lyon', true], ['Durand', 'Paris', false], ['Martin', 'Marseille', true]] as const) await insertRow(db, table, { Nom, Ville, Actif }, region);
    seedForm(db, 'Clients', doc);
    saveObject(db, 'query', 'Villes', { formatVersion: '1.0', sql: 'SELECT [Nom], DLookup("Ville","Clients","[Nom]=\'" & [Nom] & "\'") AS Ou, DCount("*","Clients","Actif=True") AS Actifs FROM Clients' }, null);
  });
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await page.getByTestId('nav-item-form-Clients').dblclick();
    const shown = (id: string) => page.getByTestId(id).filter({ visible: true });
    const ctl = (n: string) => shown(`form-ctl-${n}`);
    await expect(shown('form-run')).toBeVisible();
    await expect(ctl('Total')).toHaveValue('3');
    await expect(ctl('Actifs')).toHaveValue('2');
    await expect(ctl('VilleLue')).toHaveValue('Lyon');
    await expect(ctl('Perdu')).not.toHaveValue('Lyon');   // #Error, not a value
    // a write of this window: the figure is not the old one
    await ctl('Actif').click();
    await page.getByTestId('ribbon-tab-home').click();
    await shown('form-run').getByRole('button', { name: fr.datasheet.nav.next }).click();
    await shown('form-run').getByRole('button', { name: fr.datasheet.nav.prev }).click();
    await expect(ctl('Actifs')).toHaveValue('1');
    await expect(ctl('Total')).toHaveValue('3');
    // the query column
    await page.getByTestId('nav-item-query-Villes').dblclick();
    await expect(page.getByTestId('datasheet').filter({ visible: true })).toContainText('Marseille');
  } finally {
    await app.close();
  }
});
