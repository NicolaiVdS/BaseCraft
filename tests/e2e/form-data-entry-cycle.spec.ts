// Form properties Data Entry and Cycle: a Data Entry form opens on a new record with none of the existing ones (the records saved
// since stay reachable, Remove Sort shows them all); Cycle = Current Record sends Tab past the last control back to the first.
import { test, expect } from '@playwright/test';
import { createTable } from '../../src/main/db/schema';
import { insertRow } from '../../src/main/db/write-layer';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { localeInfo } from '../../src/shared/locale-format';
import { clients, f, t } from '../../src/shared/test-fixtures';
import { launchApp, seedBase, seedForm } from './helpers';

const table = t('Clients', [...clients.fields, f('Ville', 'shortText')]);
const box = (name: string, top: number, props: Record<string, unknown>): ControlDef => ({ kind: 'textBox', name, left: 1701, top, width: 2268, height: 340, props });
const formWith = (props: Record<string, unknown>, more: ControlDef[] = []): DesignDoc => ({
  formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: { Width: 9072, ...props },
  sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
    { kind: 'detail', height: 1500, props: {}, controls: [box('Nom', 100, { ControlSource: 'Nom', TabIndex: 0 }), box('Ville', 600, { ControlSource: 'Ville', TabIndex: 1 }), ...more] },
    { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }],
});
const seed = () => seedBase('fx-entry-cycle', async (db) => {
  createTable(db, table);
  for (const [Nom, Ville] of [['Dupont', 'Lyon'], ['Durand', 'Paris'], ['Martin', 'Nice']] as const) await insertRow(db, table, { Nom, Ville }, localeInfo('en-US'));
  seedForm(db, 'FEntry', formWith({ DataEntry: true }));
  seedForm(db, 'FCycle', formWith({ Cycle: 'currentRecord' }, [box('Zz', 1100, { Enabled: false, TabIndex: 2 })]));
  seedForm(db, 'FPage', { ...formWith({ Cycle: 'currentPage' }, [{ kind: 'tabControl', name: 'Pages', left: 1701, top: 1100, width: 4000, height: 1500, props: { Pages: ['Un', 'Deux'], TabIndex: 2 },
    children: [box('Note', 300, { PageIndex: 0, TabIndex: 0 }), box('Autre', 300, { PageIndex: 1 })] }]) });
  seedForm(db, 'FAll', formWith({}));
});

test('Data Entry opens on a new record with no existing one; a saved record stays reachable; Remove Sort shows them all', async () => {
  const { app, page } = await launchApp({ args: [await seed()] });
  try {
    await page.getByTestId('nav-item-form-FEntry').dblclick();
    const shown = (id: string) => page.getByTestId(id).filter({ visible: true });
    await expect(shown('form-run')).toBeVisible();
    await expect(shown('nav-record-count')).toHaveText('0');
    await expect(shown('form-ctl-Nom')).toHaveValue('');
    await shown('form-ctl-Nom').fill('Neuf');
    await page.getByTestId('ribbon-tab-home').click();
    await page.getByTestId('cmd-save').click();
    await expect(shown('nav-record-count')).toHaveText('1');
    await page.getByTestId('cmd-sortClear').click();   // Remove Sort: every record
    await expect(shown('nav-record-count')).toHaveText('4');
  } finally { await app.close(); }
});

test('Cycle: Current Record sends Tab past the last control back to the first, All Records goes to the next record', async () => {
  const { app, page } = await launchApp({ args: [await seed()] });
  try {
    const shown = (id: string) => page.getByTestId(id).filter({ visible: true });
    await page.getByTestId('nav-item-form-FCycle').dblclick();
    await expect(shown('nav-record-input')).toHaveValue('1');
    await shown('form-ctl-Ville').click();
    await page.keyboard.press('Tab');
    await expect(shown('form-ctl-Nom')).toBeFocused();
    await expect(shown('nav-record-input')).toHaveValue('1');
    await shown('form-ctl-Nom').click();
    await page.keyboard.press('Shift+Tab');   // back over the first control: the last enabled one (Zz is disabled)
    await expect(shown('form-ctl-Ville')).toBeFocused();
    await expect(shown('nav-record-input')).toHaveValue('1');
    await page.getByTestId('nav-item-form-FPage').dblclick();
    await shown('form-ctl-Note').click();
    await page.keyboard.press('Tab');   // Current Page: the controls of the tab page only, so the focus stays and the record does not change
    await expect(shown('form-ctl-Note')).toBeFocused();
    await expect(shown('nav-record-input')).toHaveValue('1');
    await page.getByTestId('nav-item-form-FAll').dblclick();
    await expect(shown('form-ctl-Nom')).toHaveValue('Dupont');
    await shown('form-ctl-Ville').click();
    await page.keyboard.press('Tab');
    await expect(shown('nav-record-input')).toHaveValue('2');
  } finally { await app.close(); }
});
