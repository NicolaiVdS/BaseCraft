import { test, expect } from '@playwright/test';
import type { DesignDoc } from '../../src/shared/design/model';
import { launchApp, seedBase, seedForm } from './helpers';
// An attached label: its small move handle moves it alone, the Label Name property renames it.
const DOC: DesignDoc = { formatVersion: '1.0', recordSource: null, props: { Width: 9072 }, sections: [{ kind: 'detail', height: 2268, props: {}, controls: [
  { kind: 'textBox', name: 'Nom', left: 2000, top: 400, width: 2268, height: 340, props: {}, children: [{ kind: 'label', name: 'Étiquette_Nom', left: 600, top: 400, width: 1300, height: 340, props: { Caption: 'Nom :' } }] }] }] };
test('attached label: move handle and Label Name', async () => {
  const base = seedBase('label-handle', (db) => seedForm(db, 'Fiche', DOC));
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await page.getByTestId('nav-item-form-Fiche').click({ button: 'right' });
    await page.getByTestId('nav-menu-design').click();
    await page.getByTestId('ctl-Nom').click();
    await expect(page.getByTestId('label-handle-Nom')).toBeVisible();
    // the small handle moves the label alone
    const h = (await page.getByTestId('label-handle-Nom').boundingBox())!, l0 = (await page.getByTestId('ctl-Étiquette_Nom').boundingBox())!, c0 = (await page.getByTestId('ctl-Nom').boundingBox())!;
    await page.mouse.move(h.x + 3, h.y + 3); await page.mouse.down(); await page.mouse.move(h.x + 3, h.y + 43, { steps: 5 }); await page.mouse.up();
    const l1 = (await page.getByTestId('ctl-Étiquette_Nom').boundingBox())!, c1 = (await page.getByTestId('ctl-Nom').boundingBox())!;
    expect(l1.y).toBeGreaterThan(l0.y + 20); expect(c1.y).toBe(c0.y);
    await page.getByTestId('ctl-Nom').click();
    await page.getByTestId('sheet-tab-other').click();
    await page.getByTestId('prop-LabelName').fill('Titre'); await page.getByTestId('prop-LabelName').press('Enter');
    await expect(page.getByTestId('ctl-Titre')).toBeVisible();
  } finally { await app.close(); }
});
