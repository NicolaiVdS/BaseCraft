// A form text box's Input Mask: the stored text shown with its literals, typing slot by slot, the text kept as the mask stores
// it, an entry that does not fill the mask refused.
import { test, expect, type Page } from '@playwright/test';
import { createTable } from '../../src/main/db/schema';
import type { BasecraftApi } from '../../src/shared/api';
import type { DesignDoc } from '../../src/shared/design/model';
import { f, t } from '../../src/shared/test-fixtures';
import { launchApp, seedBase, seedForm } from './helpers';

const FR = { BASECRAFT_REGION: 'fr-FR' };
const contacts = t('Contacts', [f('N°', 'autoNumber'), f('Tel', 'shortText'), f('Nom', 'shortText'), f('Jour', 'dateTime')]);
const form: DesignDoc = {
  formatVersion: '1.0', recordSource: { kind: 'table', name: 'Contacts' }, props: { Width: 9000 },
  sections: [
    { kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
    { kind: 'detail', height: 2000, props: {}, controls: [
      { kind: 'textBox', name: 'Tel', left: 100, top: 100, width: 2000, height: 340, props: { ControlSource: 'Tel', TabIndex: 0, InputMask: '00\\ 00\\ 00;;_' } },
      { kind: 'textBox', name: 'Nom', left: 100, top: 600, width: 2000, height: 340, props: { ControlSource: 'Nom', TabIndex: 1 } },
      { kind: 'textBox', name: 'Jour', left: 3000, top: 100, width: 2000, height: 340, props: { ControlSource: 'Jour', TabIndex: 2, InputMask: '00/00/00;0;_' } },
    ] },
    { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] },
  ],
};
const vis = (page: Page, id: string) => page.locator(`[data-testid="${id}"]:visible`);
const tel = (page: Page) => vis(page, 'form-ctl-Tel');
const stored = (page: Page) => page.evaluate(() => (window as unknown as { basecraft: BasecraftApi }).basecraft.rows.page('Contacts', { offset: 0, limit: 5 }).then((p) => p.rows.map((r) => r.values[1])));
const days = (page: Page) => page.evaluate(() => (window as unknown as { basecraft: BasecraftApi }).basecraft.rows.page('Contacts', { offset: 0, limit: 5 }).then((p) => p.rows.map((r) => r.values[3])));

test('a form text box with an Input Mask: shown with its literals, typed slot by slot, stored as the mask says, refused when not filled', async () => {
  const base = seedBase('masque-formulaire', (db) => {
    createTable(db, contacts);
    const add = db.prepare('INSERT INTO "Contacts" ("Tel", "Nom", "Jour") VALUES (?, ?, ?)');
    add.run('123456', 'Dupont', '2024-03-12 00:00:00');
    add.run('+33612345678', 'Martin', '1924-03-12 00:00:00');
    seedForm(db, 'FContact', form);
  });
  const { app, page } = await launchApp({ args: [base], env: FR });
  try {
    await page.getByTestId('nav-item-form-FContact').dblclick();
    await expect(vis(page, 'nav-record-input').first()).toHaveValue('1');
    // the box that has the focus shows the mask; the other one the stored text with its literals
    await vis(page, 'form-ctl-Nom').click();
    await expect(tel(page)).toHaveValue('12 34 56');

    // typing over the whole text: digits only, the literals are passed over
    await tel(page).click();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('98x7');
    await expect(tel(page)).toHaveValue('98 7_ __');
    // not filled: leaving the box is refused, nothing is saved
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('form-error-Tel')).toBeVisible();
    await page.getByRole('button', { name: 'OK' }).click();
    await expect(tel(page)).toBeFocused();
    expect(await stored(page)).toEqual(['123456', '+33612345678']);

    // filled: Backspace clears the slot before the caret, then the rest is typed
    await tel(page).click();
    await page.keyboard.press('End');
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('987');
    await page.keyboard.press('Backspace');
    await expect(tel(page)).toHaveValue('98 __ __');
    await page.keyboard.type('7654');
    await expect(tel(page)).toHaveValue('98 76 54');
    await page.keyboard.press('Shift+Enter');
    await expect.poll(() => stored(page)).toEqual(['987654', '+33612345678']);   // the literals are not stored (the mask's second section is empty)
    await vis(page, 'form-ctl-Nom').click();
    await expect(tel(page)).toHaveValue('98 76 54');

    // a date under a two-digit-year mask: the year the mask has room for, the same date saved back
    const jour = vis(page, 'form-ctl-Jour');
    await jour.click();
    await expect(jour).toHaveValue('12/03/24');
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('150324');
    await expect(jour).toHaveValue('15/03/24');
    await page.keyboard.press('Shift+Enter');
    await expect.poll(() => days(page)).toEqual(['2024-03-15 00:00:00', '1924-03-12 00:00:00']);
    // the calendar gives a whole date: the box shows it through the mask, the same day is saved
    await jour.click();
    await vis(page, 'form-ctl-Jour-date').evaluate((el, v) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
    }, '2024-06-20');
    await expect(jour).toHaveValue('20/06/24');
    await page.keyboard.press('Shift+Enter');
    await expect.poll(() => days(page)).toEqual(['2024-06-20 00:00:00', '1924-03-12 00:00:00']);
    // a year the two digits would read as another century: the box is edited without its mask, the year whole
    await page.keyboard.press('PageDown');
    await expect(vis(page, 'nav-record-input').first()).toHaveValue('2');
    await jour.click();
    await expect(jour).toHaveValue('12/03/1924');
    // a text longer than the mask: edited without it, saved as typed
    await tel(page).click();
    await expect(tel(page)).toHaveValue('+33612345678');
    await page.keyboard.press('End');
    await page.keyboard.type('9');
    await page.keyboard.press('Shift+Enter');
    await expect.poll(() => stored(page)).toEqual(['987654', '+336123456789']);
  } finally {
    await app.close();
  }
});
