// Format tab boxes: a typed font or size is applied when the box is left (click, Tab, tab change, Ctrl+S, Ctrl+F4) to the selection it was typed
// for, an invalid one says why and is dropped; window shortcuts do not act under the typed text; a control that cannot take a property disables it.
import { test, expect, type Page } from '@playwright/test';
import { createTable } from '../../src/main/db/schema';
import type { BasecraftApi } from '../../src/shared/api';
import type { DesignDoc } from '../../src/shared/design/model';
import { clients } from '../../src/shared/test-fixtures';
import { launchApp, seedBase, seedForm } from './helpers';

const fiche: DesignDoc = { formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: { Width: 9072 }, sections: [
  { kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
  { kind: 'detail', height: 4536, props: {}, controls: [
    { kind: 'textBox', name: 'Nom', left: 1701, top: 0, width: 2268, height: 340, props: { ControlSource: 'Nom', FontSize: 11 } },
    { kind: 'textBox', name: 'Ville', left: 1701, top: 500, width: 2268, height: 340, props: { ControlSource: 'Ville', FontSize: 14 } },
    { kind: 'rectangle', name: 'Cadre', left: 5103, top: 0, width: 1418, height: 340, props: {} },
    { kind: 'tabControl', name: 'Onglets', left: 1701, top: 1000, width: 3000, height: 1500, props: {} }] },
  { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }] };
const saved = (page: Page, name: string) => page.evaluate(() => (window as unknown as { basecraft: BasecraftApi }).basecraft.objects.get('form', 'Fiche'))
  .then((r) => (r.definition as DesignDoc).sections[1].controls.find((c) => c.name === name)!.props);

test('Format boxes: a draft is applied on leaving, shortcuts leave the typed text alone, what cannot change is disabled', async () => {
  test.setTimeout(180000);
  const base = seedBase('boites-brouillon', (db) => { createTable(db, clients); seedForm(db, 'Fiche', fiche); });
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await page.getByTestId('nav-item-form-Fiche').click({ button: 'right' });
    await page.getByTestId('nav-menu-design').click();
    await page.getByTestId('ribbon-tab-format').click();
    const size = page.getByTestId('cmd-fontSize');
    const sheet = page.getByTestId('prop-FontSize');
    // a click on another control applies the size typed for the first one, as one undo step
    await page.getByTestId('ctl-Nom').click();
    await size.fill('20');
    await page.getByTestId('ctl-Ville').click();
    await page.getByTestId('ctl-Nom').click();
    await expect(size).toHaveValue('20');
    await page.keyboard.press('Control+z');
    await expect(size).toHaveValue('11');
    await page.getByTestId('ctl-Ville').click();
    await expect(size).toHaveValue('14');   // the other control kept its own
    // Tab and a change of ribbon tab apply too
    await size.fill('16'); await page.keyboard.press('Tab');
    await expect(size).toHaveValue('16');
    await size.fill('18'); await page.getByTestId('ribbon-tab-formDesign').click(); await page.getByTestId('ribbon-tab-format').click();
    await expect(size).toHaveValue('18');
    // invalid: the note says why, Enter keeps the text, leaving drops it, Escape gives up
    await size.fill('99'); await size.press('Enter');
    await expect(page.getByTestId('cmd-fontSize-note')).toBeVisible();
    await expect(size).toHaveValue('99');
    await size.press('Escape');
    await expect(size).toHaveValue('18');
    await size.fill('abc'); await page.getByTestId('ctl-Nom').click();
    await page.getByTestId('ctl-Ville').click();
    await expect(size).toHaveValue('18');
    // a choice that changes nothing is no undo step
    await size.fill('18'); await size.press('Enter');
    await page.keyboard.press('Control+z');
    await expect(size).toHaveValue('16');   // the undo took back the 18 of the tab change, not a no-op
    // window shortcuts: F4 opens the list (the property sheet stays), Ctrl+S applies the draft and saves
    await size.fill('15');
    await page.keyboard.press('F4');
    await expect(page.getByTestId('cmd-fontSize-list')).toBeVisible();
    await expect(sheet).toBeVisible();
    await page.keyboard.press('Control+s');
    await expect(page.getByTestId('doc-tab-form-Fiche')).not.toContainText('•');
    expect(await saved(page, 'Ville')).toMatchObject({ FontSize: 15 });
    // Ctrl+F4: the draft is applied, then the usual question about the unsaved design
    await size.fill('17');
    await page.keyboard.press('Control+F4');
    await expect(page.getByTestId('modal')).toBeVisible();
    await page.getByTestId('modal-btn-cancel').click();
    await expect(size).toHaveValue('17');
    // nothing to change: a rectangle takes no font, a tab control no outline
    await page.getByTestId('ctl-Cadre').click();
    for (const id of ['font', 'fontSize', 'bold', 'alignLeft', 'format']) await expect(page.getByTestId(`cmd-${id}`), id).toBeDisabled();
    await expect(page.getByTestId('cmd-shapeOutline')).toBeEnabled();
    await page.getByTestId('ctl-Onglets').click();
    await expect(page.getByTestId('cmd-shapeOutline')).toBeDisabled();   // a tab control takes a font since the property sheet of the tab control (integration), no outline
  } finally { await app.close(); }
});
