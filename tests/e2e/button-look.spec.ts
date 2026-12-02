// A command button's look in Form view: its border (colour, width), its corners (Shape), and its colours under the pointer
// (Hover Color, Hover Fore Color) and held down (Pressed Color); a button that sets none of them stays as it is.
import { test, expect, type Locator, type Page } from '@playwright/test';
import type { DesignDoc } from '../../src/shared/design/model';
import { launchApp, seedBase, seedForm } from './helpers';

const FR = { BASECRAFT_REGION: 'fr-FR' };
const form: DesignDoc = {
  formatVersion: '1.0', recordSource: null, props: { Width: 9000 },
  sections: [
    { kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
    { kind: 'detail', height: 2400, props: {}, controls: [
      { kind: 'commandButton', name: 'Riche', left: 200, top: 200, width: 2400, height: 500, props: { Caption: 'Riche', TabIndex: 0, BackColor: '#112233', ForeColor: '#ffffff',
        BorderColor: '#00ff00', BorderWidth: 2, Shape: 'rectangle', HoverColor: '#445566', HoverForeColor: '#000000', PressedColor: '#778899' } },
      { kind: 'commandButton', name: 'Simple', left: 200, top: 1200, width: 2400, height: 500, props: { Caption: 'Simple', TabIndex: 1, BackColor: '#112233', ForeColor: '#ffffff' } },
    ] },
    { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] },
  ],
};
const vis = (page: Page, id: string) => page.locator(`[data-testid="${id}"]:visible`);
const css = (l: Locator, ...names: string[]) => l.evaluate((e, n) => { const s = getComputedStyle(e); return n.map((x) => s.getPropertyValue(x)); }, names);

test('a command button: border, square corners, colours under the pointer and held down; a plain button does not change', async () => {
  const base = seedBase('aspect-bouton', (db) => seedForm(db, 'FBoutons', form));
  const { app, page } = await launchApp({ args: [base], env: FR });
  try {
    await page.getByTestId('nav-item-form-FBoutons').dblclick();
    const riche = vis(page, 'form-ctl-Riche'), simple = vis(page, 'form-ctl-Simple');
    await expect(riche).toBeVisible();
    await page.mouse.move(5, 5);
    // widths are compared loosely: the browser snaps a border to whole device pixels, so its size in CSS pixels follows the screen's scale
    const [back, fore, border, wide, corner] = await css(riche, 'background-color', 'color', 'border-top-color', 'border-top-width', 'border-top-left-radius');
    expect([back, fore, border, corner]).toEqual(['rgb(17, 34, 51)', 'rgb(255, 255, 255)', 'rgb(0, 255, 0)', '0px']);
    const [thin, round] = await css(simple, 'border-top-width', 'border-top-left-radius');
    expect(parseFloat(thin)).toBeGreaterThan(0);
    expect(parseFloat(wide)).toBeGreaterThan(parseFloat(thin) * 1.4);   // Border Width 2 against the hairline every button had
    expect(round).not.toBe('0px');                                       // and its rounded corners

    await riche.hover();
    await expect.poll(() => css(riche, 'background-color', 'color')).toEqual(['rgb(68, 85, 102)', 'rgb(0, 0, 0)']);
    await page.mouse.down();
    await expect.poll(() => css(riche, 'background-color', 'color')).toEqual(['rgb(119, 136, 153)', 'rgb(0, 0, 0)']);   // Pressed Fore Color unset: as under the pointer
    await page.mouse.up();
    await simple.hover();
    await expect.poll(() => css(riche, 'background-color', 'color')).toEqual(['rgb(17, 34, 51)', 'rgb(255, 255, 255)']);
    expect(await css(simple, 'background-color', 'color')).toEqual(['rgb(17, 34, 51)', 'rgb(255, 255, 255)']);
    await page.mouse.down();
    expect(await css(simple, 'background-color', 'color')).toEqual(['rgb(17, 34, 51)', 'rgb(255, 255, 255)']);
    await page.mouse.up();
  } finally {
    await app.close();
  }
});
