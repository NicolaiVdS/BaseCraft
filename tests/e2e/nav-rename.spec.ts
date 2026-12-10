// Rename in the Navigation Pane: the name is edited in its place (the menu's Rename, F2), as in Access.
import { test, expect } from '@playwright/test';
import fr from '../../src/shared/i18n/fr.json' with { type: 'json' };
import { launchApp, seedSalesE2E } from './helpers';

test('F2 and Rename edit the name in place: Enter or leaving renames, Escape gives up, a name taken or an open object is explained', async () => {
  test.setTimeout(120000);
  const { app, page } = await launchApp({ args: [seedSalesE2E('renommer')], env: { BASECRAFT_REGION: 'fr-FR' } });
  const box = page.getByTestId('nav-rename'), item = (n: string) => page.getByTestId(`nav-item-query-${n}`);
  try {
    await item('QDepuis').click();
    await page.keyboard.press('F2');
    await expect(box).toBeFocused();
    await expect(box).toHaveValue('QDepuis');
    expect(await box.evaluate((e: HTMLInputElement) => [e.selectionStart, e.selectionEnd])).toEqual([0, 7]);   // all selected: typing replaces it
    await page.keyboard.type('Ventes depuis');
    await page.keyboard.press('Enter');
    await expect(item('Ventes depuis')).toBeFocused();   // the keyboard goes on from the renamed object
    await expect(item('QDepuis')).toHaveCount(0);
    // Escape gives up; Delete and the arrows are the box's while it is open
    await page.keyboard.press('F2');
    await page.keyboard.press('Delete');
    await expect(box).toHaveValue('');
    await page.keyboard.press('Escape');
    await expect(item('Ventes depuis')).toBeFocused();
    await expect(page.getByTestId('modal')).toHaveCount(0);
    // the menu, then a click elsewhere: renamed
    await item('QVentes').click({ button: 'right' });
    await page.getByTestId('nav-menu-rename').click();
    await expect(box).toBeFocused();
    await box.fill('QVentes2');
    await page.getByTestId('nav-item-Clients').click();
    await expect(item('QVentes2')).toBeVisible();
    // an empty name: explained, the box stays; a name taken: explained, the old one stays
    await item('QVentes2').click();
    await page.keyboard.press('F2');
    await box.fill('  ');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('modal')).toContainText(fr.designError.nameEmpty);
    await page.getByTestId('modal-btn-ok').click();
    await expect(box).toBeFocused();
    await box.fill('QClientsLyon');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('modal')).toBeVisible();
    await page.getByTestId('modal-btn-ok').click();
    await expect(item('QVentes2')).toBeVisible();
    // open: Access's message, nothing to edit
    await item('QVentes2').dblclick();
    await expect(page.getByTestId('doc-tab-query-QVentes2')).toBeVisible();
    await item('QVentes2').focus();
    await page.keyboard.press('F2');
    await expect(page.getByTestId('modal')).toContainText(fr.nav.renameOpen.replace('{{name}}', 'QVentes2'));
    await page.getByTestId('modal-btn-ok').click();
    await expect(box).toHaveCount(0);
    // Delete on an open query: refused too; closed: asked, then gone
    await item('QVentes2').focus();
    await page.keyboard.press('Delete');
    await expect(page.getByTestId('modal')).toContainText(fr.nav.deleteOpen.replace('{{name}}', 'QVentes2'));
    await page.getByTestId('modal-btn-ok').click();
    await page.getByTestId('doc-tab-close-query-QVentes2').click();
    await item('QVentes2').focus();
    await page.keyboard.press('Delete');
    await page.getByTestId('modal-btn-yes').click();
    await expect(item('QVentes2')).toHaveCount(0);
    if (process.env.SHOTS) { await page.getByTestId('nav-item-Clients').click(); await page.keyboard.press('F2'); await page.screenshot({ path: `${process.env.SHOTS}/rename.png` }); await page.keyboard.press('Escape'); }
  } finally { await app.close(); }
});
