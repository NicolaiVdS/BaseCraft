// Allow Form View / Allow Datasheet View: a view the form does not allow has its status bar button off and no entry in its tab menu (Access hides it);
// the form opens in the view it allows; Design view still reaches both.
import { test, expect, type Page } from '@playwright/test';
import { seedSales } from '../../src/main/query/test-db';
import type { DesignDoc } from '../../src/shared/design/model';
import { launchApp, seedBase, seedForm } from './helpers';

const form = (props: Record<string, unknown>): DesignDoc => ({
  formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: { Width: 9072, ...props },
  sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
    { kind: 'detail', height: 1200, props: {}, controls: [{ kind: 'textBox', name: 'Nom', left: 1701, top: 100, width: 2268, height: 340, props: { ControlSource: 'Nom', TabIndex: 0 } }] },
    { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }],
});
const seed = () => seedBase('form-allowed-views', (db) => {
  seedSales(db);
  seedForm(db, 'SansFormulaire', form({ AllowFormView: false }));
  seedForm(db, 'SansFeuille', form({ AllowDatasheetView: false, DefaultView: 'datasheet' }));
  seedForm(db, 'Libre', form({}));
});
const menu = async (page: Page, tab: string) => {
  await page.getByTestId(tab).click({ button: 'right' });
  await expect(page.getByTestId('tab-menu')).toBeVisible();
  const ids = await page.locator('[data-testid^="tab-menu-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!.slice('tab-menu-'.length)));
  await page.keyboard.press('Escape');
  return ids;
};

test('Allow Form View off: opens as a datasheet, the Form view button is off and absent from the tab menu; Allow Datasheet View off: the other way round', async () => {
  test.setTimeout(90_000);
  const { app, page } = await launchApp({ args: [seed()], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await page.getByTestId('nav-item-form-SansFormulaire').dblclick();
    await expect(page.getByTestId('status-view-datasheet')).toHaveClass(/is-on/);   // its Default View (Single Form) is not allowed: the datasheet
    await expect(page.getByTestId('status-view-form')).toBeDisabled();
    await expect(page.getByTestId('status-view-datasheet')).toBeEnabled();
    expect(await menu(page, 'doc-tab-form-SansFormulaire')).toEqual(['save', 'close', 'closeAll', 'viewDatasheet', 'viewLayout', 'viewDesign']);
    await page.getByTestId('status-view-design').click();
    await expect(page.getByTestId('status-view-design')).toHaveClass(/is-on/);
    await expect(page.getByTestId('status-view-form')).toBeDisabled();
    await expect(page.getByTestId('status-view-datasheet')).toBeEnabled();
    await page.getByTestId('doc-tab-form-SansFormulaire').click();
    await page.keyboard.press('F5');   // F5 follows the ribbon state: no Form view for this form
    await expect(page.getByTestId('status-view-design')).toHaveClass(/is-on/);

    await page.getByTestId('nav-item-form-SansFeuille').dblclick();
    await expect(page.getByTestId('status-view-form')).toHaveClass(/is-on/);   // Datasheet is its Default View and not allowed: the form
    await expect(page.getByTestId('status-view-datasheet')).toBeDisabled();
    await expect(page.getByTestId('status-view-form')).toBeEnabled();
    expect(await menu(page, 'doc-tab-form-SansFeuille')).toEqual(['save', 'close', 'closeAll', 'viewForm', 'viewLayout', 'viewDesign']);

    await page.getByTestId('nav-item-form-Libre').dblclick();
    await expect(page.getByTestId('status-view-form')).toBeEnabled();
    await expect(page.getByTestId('status-view-datasheet')).toBeEnabled();
    expect(await menu(page, 'doc-tab-form-Libre')).toEqual(['save', 'close', 'closeAll', 'viewForm', 'viewDatasheet', 'viewLayout', 'viewDesign']);
  } finally {
    await app.close();
  }
});
