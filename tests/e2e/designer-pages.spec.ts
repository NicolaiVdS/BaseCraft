// Form designer: a control dropped below the Detail stays in the Detail (a hidden footer is never a target), and the pages of a tab
// control in Design view (a click on a tab shows its page; what is drawn goes onto it and follows the tab control; page edits).
import { test, expect, type Page } from '@playwright/test';
import type { BasecraftApi } from '../../src/shared/api';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { launchApp, seedBase, seedForm } from './helpers';

const getForm = (page: Page, name: string) => page.evaluate((n) => (window as unknown as { basecraft: BasecraftApi }).basecraft.objects.get('form', n), name)
  .then((r) => r.definition as DesignDoc);
const tb = (name: string, left: number, top: number, props: Record<string, unknown> = {}): ControlDef => ({ kind: 'textBox', name, left, top, width: 1700, height: 340, props });

const DOC: DesignDoc = { formatVersion: '1.0', recordSource: null, props: { Width: 9072 }, sections: [
  { kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
  { kind: 'detail', height: 2268, props: {}, controls: [tb('Nom', 300, 300)] },
  { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }] };

test('a control dragged under the Detail stays in the Detail, which grows; the hidden footer takes nothing', async () => {
  const base = seedBase('design-drop-below', (db) => seedForm(db, 'Fiche', DOC));
  const { app, page } = await launchApp({ args: [base] });
  try {
    await page.getByTestId('nav-item-form-Fiche').click({ button: 'right' });
    await page.getByTestId('nav-menu-design').click();
    const detail = page.locator('[data-section-body="1"]');
    const before = (await detail.boundingBox())!.height;
    const c = (await page.getByTestId('ctl-Nom').boundingBox())!;
    const d = (await detail.boundingBox())!;
    await page.mouse.move(c.x + 4, c.y + 4);
    await page.mouse.down();
    await page.mouse.move(c.x + 4, d.y + d.height + 30, { steps: 8 });
    await page.mouse.up();
    await expect.poll(async () => (await detail.boundingBox())!.height).toBeGreaterThan(before);
    await page.keyboard.press('Control+s');
    await expect.poll(async () => { const f = await getForm(page, 'Fiche'); return [f.sections[1]!.controls.map((x) => x.name), f.sections[2]!.height, f.sections[2]!.controls.length]; })
      .toEqual([['Nom'], 0, 0]);
  } finally { await app.close(); }
});

const PAGED: DesignDoc = { formatVersion: '1.0', recordSource: null, props: { Width: 9072 }, sections: [
  { kind: 'detail', height: 4536, props: {}, controls: [
    { kind: 'tabControl', name: 'Onglets', left: 600, top: 300, width: 5000, height: 3200, props: { Pages: ['Un', 'Deux'] }, children: [tb('P0', 900, 1000), tb('P1', 900, 1000, { PageIndex: 1 })] }] }] };

test('tab control pages in Design view: shown page, drawing onto it, moving with the tab control, page edits', async () => {
  const base = seedBase('design-tab-pages', (db) => seedForm(db, 'Fiche', PAGED));
  const { app, page } = await launchApp({ args: [base] });
  try {
    await page.getByTestId('nav-item-form-Fiche').click({ button: 'right' });
    await page.getByTestId('nav-menu-design').click();
    // only the first page is drawn
    await expect(page.getByTestId('ctl-P0')).toBeVisible();
    await expect(page.getByTestId('ctl-P1')).toHaveCount(0);
    // a click on the second tab shows it (and only it)
    await page.getByTestId('tabpage-Onglets-1').click();
    await expect(page.getByTestId('ctl-P1')).toBeVisible();
    await expect(page.getByTestId('ctl-P0')).toHaveCount(0);
    await expect(page.getByTestId('tabpage-Onglets-1')).toHaveClass(/is-on/);
    // the page itself is selected, with a property sheet of its own: Name, Caption, Visible, Page Index
    await expect(page.getByTestId('sheet-type')).toContainText('Page');
    await expect(page.getByTestId('prop-Name')).toHaveValue('Page2');
    await page.getByTestId('prop-Name').fill('Ventes');
    await page.getByTestId('prop-Name').press('Enter');
    await expect(page.getByTestId('sheet-object')).toHaveValue('p:Onglets:1');
    // the tab control selected, a control of its page still takes the mouse
    await page.getByTestId('ctl-Onglets').click({ position: { x: 20, y: 200 } });
    await page.getByTestId('ctl-P1').click();
    await expect(page.getByTestId('sheet-object')).toHaveValue('c:P1');
    // a text box drawn inside the tab control goes onto the page shown
    await page.getByTestId('tool-textBox').click();
    const tab = (await page.getByTestId('ctl-Onglets').boundingBox())!;
    await page.mouse.move(tab.x + 20, tab.y + 90);
    await page.mouse.down();
    await page.mouse.move(tab.x + 90, tab.y + 110, { steps: 4 });
    await page.mouse.up();
    // the tab control moves: its pages' controls follow
    await page.getByTestId('ctl-Onglets').click({ position: { x: 20, y: 200 } });
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Control+s');
    const stored = async () => (await getForm(page, 'Fiche')).sections.find((x) => x.kind === 'detail')!.controls[0]!;
    await expect.poll(async () => (await stored()).left).toBeGreaterThan(600);
    const t = await stored();
    expect(t.props.PageProps).toEqual([{}, { Name: 'Ventes' }]);
    const added = t.children!.find((c) => !['P0', 'P1'].includes(c.name))!;
    expect(added.props.PageIndex).toBe(1);
    expect(t.children!.find((c) => c.name === 'P1')!.left).toBeGreaterThan(900);
    // Insert Page from the tab's menu, then Delete Page (its controls go with it, after a question)
    await page.getByTestId('tabpage-Onglets-0').click({ button: 'right' });
    await page.getByTestId('page-menu-insert').click();
    await page.keyboard.press('Control+s');
    await expect.poll(async () => (await stored()).props.Pages).toHaveLength(3);
    expect((await stored()).children!.find((c) => c.name === 'P1')!.props.PageIndex).toBe(2);   // the pages after the new one moved on
    await page.getByTestId('tabpage-Onglets-2').click({ button: 'right' });
    await page.getByTestId('page-menu-delete').click();
    await page.getByTestId('modal-btn-yes').click();
    await page.keyboard.press('Control+s');
    await expect.poll(async () => (await stored()).props.Pages).toHaveLength(2);
    expect((await stored()).children!.map((c) => c.name)).toEqual(['P0']);
  } finally { await app.close(); }
});
