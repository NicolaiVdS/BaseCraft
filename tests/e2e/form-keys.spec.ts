// The keys of a form's buttons and pages: Enter clicks the Default button, Esc undoes the entry and clicks the Cancel button, Enter makes a
// new line in a text box whose Enter Key Behavior says so, Alt + a tab page's shortcut key shows that page.
import { test, expect, type Page } from '@playwright/test';
import { createTable } from '../../src/main/db/schema';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import type { MacroItem } from '../../src/shared/macro/model';
import { f, t } from '../../src/shared/test-fixtures';
import { launchApp, seedBase, seedForm } from './helpers';

const FR = { BASECRAFT_REGION: 'fr-FR' };
const msg = (title: string): { embedded: { formatVersion: '1.0'; items: MacroItem[] } } =>
  ({ embedded: { formatVersion: '1.0', items: [{ k: 'action', action: 'MessageBox', args: { Message: title, Title: title, Beep: 'no', Type: 'none' } }] } });
const box = (kind: ControlDef['kind'], name: string, top: number, props: Record<string, unknown>, more: Partial<ControlDef> = {}): ControlDef =>
  ({ kind, name, left: 1701, top, width: 2268, height: 340, props, ...more });
const form: DesignDoc = {
  formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: { Width: 9072 },
  sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
    { kind: 'detail', height: 4000, props: {}, controls: [
      box('textBox', 'Nom', 100, { ControlSource: 'Nom', TabIndex: 0 }),
      box('textBox', 'Ville', 600, { ControlSource: 'Ville', TabIndex: 1, EnterKeyBehavior: 'newLine' }),
      box('commandButton', 'cmdOk', 1100, { Caption: 'OK', TabIndex: 2, Default: true, OnClick: msg('Par défaut') }),
      box('commandButton', 'cmdAnnuler', 1600, { Caption: 'Annuler', TabIndex: 3, Cancel: true, OnClick: msg('Annulé') }),
      box('tabControl', 'Pages', 2200, { Pages: ['&Un', '&Deux'], TabIndex: 4 }, { height: 1500, width: 6000, children: [] }),
    ] },
    { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }],
};
async function msgbox(page: Page, title: string) {
  await expect(page.getByTestId('macro-msgbox')).toBeVisible();
  await expect(page.getByTestId('modal')).toContainText(title);
  await page.getByTestId('macro-msgbox-ok').click();
  await expect(page.getByTestId('macro-msgbox')).toHaveCount(0);
}

test('Enter clicks the Default button, Esc the Cancel button after undoing the entry; Enter Key Behavior; a tab page\'s shortcut key', async () => {
  const base = seedBase('form-keys', (db) => {
    createTable(db, t('Clients', [f('Nom', 'shortText'), f('Ville', 'shortText')]));
    db.exec(`INSERT INTO "Clients"("Nom", "Ville") VALUES ('Dupont', 'Lyon')`);
    seedForm(db, 'FTouches', form);
  });
  const { app, page } = await launchApp({ args: [base], env: FR });
  try {
    await page.getByTestId('nav-item-form-FTouches').dblclick();
    const nom = page.getByTestId('form-ctl-Nom'), ville = page.getByTestId('form-ctl-Ville');
    await expect(nom).toHaveValue('Dupont');

    // Enter in a text box: the Default button, the focus staying in the text box
    await nom.click();
    await page.keyboard.press('Enter');
    await msgbox(page, 'Par défaut');

    // Enter Key Behavior, New Line In Field: a new line, not the Default button
    await ville.click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Rhône');
    await expect(ville).toHaveValue('Lyon\nRhône');
    await expect(page.getByTestId('macro-msgbox')).toHaveCount(0);

    // Esc: the entry in progress is undone, then the Cancel button is clicked
    await page.keyboard.press('Escape');
    await msgbox(page, 'Annulé');
    await expect(ville).toHaveValue('Lyon');

    // a page's caption shows its key underlined; Alt + the key shows the page
    const second = page.getByTestId('form-tab-Pages-1');
    await expect(second).toHaveText('Deux');
    await expect(second.locator('u')).toHaveText('D');
    await nom.click();
    await page.keyboard.press('Alt+d');
    await expect(second).toHaveAttribute('aria-selected', 'true');
    await expect(second).toBeFocused();
  } finally {
    await app.close();
  }
});
