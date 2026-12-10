// Format › Outline: Transparent, Line Thickness and Line Type (sub-lists), one undo step per choice, on several controls, in forms and reports.
import { test, expect, type Page } from '@playwright/test';
import { createTable } from '../../src/main/db/schema';
import type { BasecraftApi } from '../../src/shared/api';
import type { DesignDoc } from '../../src/shared/design/model';
import { clients } from '../../src/shared/test-fixtures';
import { launchApp, seedBase, seedForm } from './helpers';

const fiche: DesignDoc = { formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: { Width: 9072 }, sections: [
  { kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
  { kind: 'detail', height: 4536, props: {}, controls: [
    { kind: 'textBox', name: 'Nom', left: 1701, top: 0, width: 2268, height: 340, props: { ControlSource: 'Nom', BorderStyle: 'transparent' } },
    { kind: 'label', name: 'Titre', left: 5103, top: 0, width: 1418, height: 340, props: { Caption: 'Titre' } },
    { kind: 'tabControl', name: 'Onglets', left: 1701, top: 800, width: 3000, height: 1500, props: {} }] },
  { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }] };
const props = (page: Page, name: string) => page.evaluate(() => (window as unknown as { basecraft: BasecraftApi }).basecraft.objects.get('form', 'Fiche'))
  .then((r) => (r.definition as DesignDoc).sections[1].controls.find((c) => c.name === name)!.props);

test('Outline: Transparent, Line Thickness, Line Type', async () => {
  test.setTimeout(120000);
  const base = seedBase('contour', (db) => { createTable(db, clients); seedForm(db, 'Fiche', fiche); });
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await page.getByTestId('nav-item-form-Fiche').click({ button: 'right' });
    await page.getByTestId('nav-menu-design').click();
    await page.getByTestId('ctl-Nom').click();
    await page.getByTestId('ctl-Titre').click({ modifiers: ['Shift'] });
    await page.getByTestId('ribbon-tab-format').click();
    const popup = page.getByTestId('format-popup-shapeOutline');
    const save = async () => { await page.keyboard.press('Control+s'); await expect(page.getByTestId('doc-tab-form-Fiche')).not.toContainText('•'); };
    await page.getByTestId('cmd-shapeOutline').click();
    await expect(popup).toHaveAttribute('role', 'dialog');
    await expect(page.getByTestId('colorpicker-transparent')).toBeVisible();
    await expect(page.getByTestId('format-popup-shapeOutline-width')).toHaveAccessibleName('Épaisseur de ligne');
    await expect(page.getByTestId('format-popup-shapeOutline-type')).toHaveAccessibleName('Type de ligne');
    // thickness: the sub-list; a transparent border becomes visible; one undo step
    await page.getByTestId('format-popup-shapeOutline-width').click();
    await expect(popup).toHaveAttribute('role', 'dialog');   // one role; the list is a menu inside it
    const list = page.getByRole('menu', { name: 'Épaisseur de ligne' });
    await expect(list).toBeVisible();
    // beside its entry, the colours still in view, inside the window
    await expect(page.getByTestId('colorpicker-transparent')).toBeVisible();
    const [a, b] = [(await page.getByTestId('format-popup-shapeOutline-width').boundingBox())!, (await list.boundingBox())!];
    expect(b.x >= a.x + a.width - 1 || b.x + b.width <= a.x + 1).toBe(true);
    expect(b.y + b.height).toBeLessThanOrEqual(await page.evaluate(() => innerHeight));
    // the pointer opens the other list after a moment; the colours close it; crossing an entry quickly changes nothing
    await page.getByTestId('format-popup-shapeOutline-type').hover();
    await expect(page.getByRole('menu', { name: 'Type de ligne' })).toBeVisible();
    await expect(list).toHaveCount(0);
    await page.getByTestId('colorpicker-transparent').hover();
    await expect(page.getByRole('menu')).toHaveCount(0);
    await page.getByTestId('format-popup-shapeOutline-width').hover();
    await expect(list).toBeVisible();
    await page.getByTestId('format-popup-shapeOutline-type').hover();
    await page.getByTestId('format-popup-shapeOutline-6').hover();
    await page.waitForTimeout(400);
    await expect(list).toBeVisible();
    await expect(page.getByTestId('format-popup-shapeOutline-0')).toHaveText('Filet');
    await expect(page.getByTestId('format-popup-shapeOutline-3')).toHaveText('3 px');
    await page.getByTestId('format-popup-shapeOutline-3').click();
    await expect(popup).toHaveCount(0);
    await expect(page.getByTestId('prop-BorderWidth')).toHaveValue('3');
    await page.keyboard.press('Control+z');   // one undo step for both controls and both properties
    await expect(page.getByTestId('prop-BorderWidth')).not.toHaveValue('3');
    await expect(page.getByTestId('prop-BorderStyle')).not.toHaveValue('solid');
    await page.keyboard.press('Control+y');
    await expect(page.getByTestId('prop-BorderWidth')).toHaveValue('3');
    await save();
    expect(await props(page, 'Nom')).toMatchObject({ BorderWidth: 3, BorderStyle: 'solid' });
    expect(await props(page, 'Titre')).toMatchObject({ BorderWidth: 3, BorderStyle: 'solid' });   // a label is transparent by default too
    // the current value is checked; keyboard: arrows, Enter, Escape, Left goes back
    await page.getByTestId('cmd-shapeOutline').click();
    await page.getByTestId('format-popup-shapeOutline-width').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('format-popup-shapeOutline-3')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('format-popup-shapeOutline-3')).toBeFocused();
    await page.keyboard.press('ArrowDown'); await expect(page.getByTestId('format-popup-shapeOutline-4')).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(page.getByTestId('format-popup-shapeOutline-width')).toBeFocused();
    await page.keyboard.press('ArrowRight');   // opens it again; Escape closes the list alone
    await expect(page.getByTestId('format-popup-shapeOutline-3')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(popup).toBeVisible();
    await page.getByTestId('format-popup-shapeOutline-type').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('format-popup-shapeOutline-solid')).toBeFocused();   // the current type
    await page.keyboard.press('ArrowDown');
    await expect(page.getByTestId('format-popup-shapeOutline-dashed')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(popup).toHaveCount(0);
    await save();
    expect(await props(page, 'Nom')).toMatchObject({ BorderStyle: 'dashed' });
    expect(await props(page, 'Titre')).toMatchObject({ BorderStyle: 'dashed' });
    // Transparent
    await page.getByTestId('cmd-shapeOutline').click();
    await page.getByTestId('colorpicker-transparent').click();
    await save();
    expect(await props(page, 'Nom')).toMatchObject({ BorderStyle: 'transparent' });
    await page.getByTestId('cmd-shapeOutline').click();
    await expect(page.getByTestId('colorpicker-transparent')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    // only the controls that have the property: a tab control has no border
    await page.getByTestId('ctl-Onglets').click();
    await page.getByTestId('ctl-Titre').click({ modifiers: ['Shift'] });
    await page.getByTestId('cmd-shapeOutline').click();
    await page.getByTestId('format-popup-shapeOutline-type').click();
    await page.getByTestId('format-popup-shapeOutline-dotted').click();
    await save();
    expect(await props(page, 'Titre')).toMatchObject({ BorderStyle: 'dotted' });
    expect(await props(page, 'Onglets')).not.toHaveProperty('BorderStyle');
    // a small window: the menu and its list stay inside it
    await app.evaluate(({ BrowserWindow }) => { const b = BrowserWindow.getAllWindows()[0]; b.setMinimumSize(300, 300); b.setSize(1000, 620); });
    await expect.poll(() => page.evaluate(() => innerWidth)).toBeLessThan(1010);
    await page.getByTestId('cmd-shapeOutline').click();
    await page.getByTestId('format-popup-shapeOutline-width').click();
    for (const box of [popup, page.getByTestId('format-popup-shapeOutline-width-list')]) {
      const r = (await box.boundingBox())!, view = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
      expect(r.x).toBeGreaterThanOrEqual(0); expect(r.x + r.width).toBeLessThanOrEqual(view.w); expect(r.y + r.height).toBeLessThanOrEqual(view.h);
    }
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    await expect(popup).toHaveCount(0);
    // Escape closes, focus back on the button
    await page.getByTestId('cmd-shapeOutline').click();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('cmd-shapeOutline')).toBeFocused();
  } finally { await app.close(); }
});
