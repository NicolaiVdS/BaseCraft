import { test, expect, type Page } from '@playwright/test';
import { launchApp, seedSalesE2E, pickView } from './helpers';

// Access runs a new query, form or report straight from its designer (Datasheet, Form, Print Preview views) and a new macro on Run,
// without asking to save first. Nothing is saved until the tab is closed: Yes names and saves it, No drops it.
// ('Create' ribbon command, how it is run, the run's marker) per kind.
const KINDS = [
  { kind: 'query', create: 'cmd-createQueryDesign', run: async (p: Page) => {
    await p.getByTestId('show-table-Commandes').check(); await p.getByTestId('show-table-add').click(); await p.getByTestId('show-table-close').click();
    await p.locator('[data-testid="qbe-field-Commandes-Montant"]').last().dblclick();
    await pickView(p, 'viewDatasheet');
    await expect(p.getByTestId('nav-record-count')).toBeVisible();
  } },
  { kind: 'form', create: 'cmd-createFormDesign', run: async (p: Page) => {
    await pickView(p, 'viewForm');
    await expect(p.getByTestId('form-run').filter({ visible: true })).toBeVisible();
  } },
  { kind: 'report', create: 'cmd-createReportDesign', run: async (p: Page) => {
    await pickView(p, 'viewPrintPreview');
    await expect(p.getByTestId('report-preview').filter({ visible: true })).toBeVisible();
  } },
  { kind: 'macro', create: 'cmd-createMacro', run: async (p: Page) => {
    await p.getByTestId('macro-catalog-item-MessageBox').dblclick();
    await p.getByTestId('macro-arg-0-Message-input').fill('Hello');
    await p.getByTestId('cmd-macroRun').click();
    await expect(p.getByTestId('macro-msgbox-text')).toHaveText('Hello');
    await p.getByTestId('macro-msgbox-ok').click();
  } },
] as const;

for (const k of KINDS) for (const answer of ['no', 'yes'] as const) {
  test(`a new ${k.kind} runs before it is saved; closing it asks, ${answer === 'no' ? 'No drops it' : 'Yes saves it'}`, async () => {
    const { app, page } = await launchApp({ args: [seedSalesE2E(`run-unsaved-${k.kind}-${answer}`)], env: { BASECRAFT_REGION: 'fr-FR' } });
    try {
      await page.getByTestId('ribbon-tab-create').click();
      await page.getByTestId(k.create).click();
      const tab = page.locator('[data-testid^="doc-tab-close-"]').last();
      await expect(tab).toBeVisible();
      await k.run(page);
      await expect(page.getByTestId('modal')).toHaveCount(0);   // no "save first"
      const navItems = () => page.locator(`[data-testid^="nav-item-${k.kind}-"]`);
      const before = await navItems().count();
      await tab.click();
      await expect(page.getByTestId('modal')).toBeVisible();
      if (answer === 'no') await page.getByTestId('modal-btn-no').click();
      else { await page.getByTestId('modal-btn-yes').click(); await page.getByTestId('modal-btn-ok').click(); }
      await expect(page.locator('[data-testid^="doc-tab-close-"]')).toHaveCount(0);
      await expect(navItems()).toHaveCount(before + (answer === 'yes' ? 1 : 0));
    } finally {
      await app.close().catch(() => undefined);
    }
  });
}
