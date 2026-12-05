import { test, expect } from '@playwright/test';
import { launchApp, seedSalesE2E } from './helpers';

// Ctrl+F4 closes the active object, as Access does, through the same path as its tab's close button: the other tab stays, an
// unsaved form asks first (Cancel keeps it open).
test('Ctrl+F4 closes the active object; an unsaved form asks first', async () => {
  const { app, page } = await launchApp({ args: [seedSalesE2E('ctrl-f4-close')], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await page.getByTestId('nav-item-Clients').dblclick();
    await page.getByTestId('nav-item-Commandes').dblclick();
    await expect(page.getByTestId('doc-tab-Commandes')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Control+F4');
    await expect(page.getByTestId('doc-tab-Commandes')).toHaveCount(0);
    await expect(page.getByTestId('doc-tab-Clients')).toHaveAttribute('aria-selected', 'true');

    await page.getByTestId('nav-item-Clients').click();
    await page.getByTestId('ribbon-tab-create').click();
    await page.getByTestId('cmd-createForm').click();
    await expect(page.getByTestId('form-ctl-Nom')).toBeVisible();
    await page.keyboard.press('Control+F4');
    await expect(page.getByTestId('modal')).toContainText('Clients');
    await page.getByTestId('modal-btn-cancel').click();
    await expect(page.getByTestId('doc-tab-form-Clients')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Control+F4');
    await page.getByTestId('modal-btn-no').click();
    await expect(page.getByTestId('doc-tab-form-Clients')).toHaveCount(0);
    await page.keyboard.press('Control+F4');
    await expect(page.getByTestId('doc-tab-Clients')).toHaveCount(0);
  } finally {
    await app.close();
  }
});
