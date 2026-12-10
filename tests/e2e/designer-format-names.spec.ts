// Property sheet, in French: the Format property shows (and takes) the translated name of a named format, with an example of each in its
// list, a custom format stays as typed; Alternate Row Color of the Format tab writes AlternateBackColor on the Detail.
import { test, expect, type Page } from '@playwright/test';
import type { BasecraftApi } from '../../src/shared/api';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { launchApp, seedBase, seedForm } from './helpers';

const getForm = (page: Page, name: string) => page.evaluate((n) => (window as unknown as { basecraft: BasecraftApi }).basecraft.objects.get('form', n), name)
  .then((r) => r.definition as DesignDoc);
const tb = (name: string, props: Record<string, unknown>): ControlDef => ({ kind: 'textBox', name, left: 300, top: 300, width: 1700, height: 340, props });
const DOC: DesignDoc = { formatVersion: '1.0', recordSource: null, props: { Width: 9072 }, sections: [
  { kind: 'detail', height: 2268, props: {}, controls: [tb('Prix', { Format: 'currency' })] }] };

test('Format in the property sheet: translated name, typed name, list with examples, custom format as typed', async () => {
  const base = seedBase('design-format-names', (db) => seedForm(db, 'Fiche', DOC));
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await page.getByTestId('nav-item-form-Fiche').click({ button: 'right' });
    await page.getByTestId('nav-menu-design').click();
    await page.getByTestId('ctl-Prix').click();
    const format = page.getByTestId('prop-Format');
    await expect(format).toHaveValue('Monétaire');
    // the list: each name with its example
    await page.getByTestId('prop-Format-toggle').click();
    const list = page.getByTestId('prop-Format-list');
    await expect(list).toContainText('Pourcentage');
    await expect(list).toContainText('123,45');   // Pourcentage: 123,45 %
    // typed in French: stored by its id
    await format.fill('Pourcentage');
    await format.press('Enter');
    await expect.poll(async () => { await page.keyboard.press('Control+s'); return (await getForm(page, 'Fiche')).sections.find((x) => x.kind === 'detail')!.controls[0]!.props.Format; }).toBe('percent');
    await expect(format).toHaveValue('Pourcentage');
    // a custom format stays as typed
    await format.fill('0.00 "kg"');
    await format.press('Enter');
    await expect.poll(async () => { await page.keyboard.press('Control+s'); return (await getForm(page, 'Fiche')).sections.find((x) => x.kind === 'detail')!.controls[0]!.props.Format; }).toBe('0.00 "kg"');
    await expect(format).toHaveValue('0.00 "kg"');
  } finally { await app.close(); }
});

test('Alternate Row Color (Format tab): enabled with a Detail, writes AlternateBackColor on it', async () => {
  const base = seedBase('design-alt-row', (db) => seedForm(db, 'Fiche', DOC));
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await page.getByTestId('nav-item-form-Fiche').click({ button: 'right' });
    await page.getByTestId('nav-menu-design').click();
    await page.getByTestId('ribbon-tab-format').click();
    await page.getByTestId('ctl-Prix').click();
    const button = page.getByTestId('cmd-alternateRowColor');
    await expect(button).toBeEnabled();
    await button.click();
    await expect(page.getByTestId('format-popup-alternateRowColor')).toBeVisible();
    await page.getByTestId('format-popup-alternateRowColor-colors').getByTestId('colorpicker-more').locator('input').fill('#ffee99');
    await expect.poll(async () => { await page.keyboard.press('Control+s'); return (await getForm(page, 'Fiche')).sections.find((x) => x.kind === 'detail')!.props.AlternateBackColor; }).toBe('#ffee99');
  } finally { await app.close(); }
});

test('Conditional Formatting: an empty rule keeps the dialog open and says what is missing', async () => {
  const base = seedBase('design-cond-empty', (db) => seedForm(db, 'Fiche', DOC));
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await page.getByTestId('nav-item-form-Fiche').click({ button: 'right' });
    await page.getByTestId('nav-menu-design').click();
    await page.getByTestId('ctl-Prix').click();
    await page.getByTestId('ribbon-tab-format').click();
    await page.getByTestId('cmd-conditionalFormatting').click();
    await page.getByTestId('cond-add').click();
    await page.getByTestId('cond-ok').click();
    await expect(page.getByTestId('cond-dialog')).toBeVisible();
    await expect(page.getByTestId('cond-error')).toContainText('1');
  } finally { await app.close(); }
});
