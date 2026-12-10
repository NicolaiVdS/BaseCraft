import { test, expect, type Page } from '@playwright/test';
import { launchApp, seedSalesE2E } from './helpers';

const doc = (page: Page) => page.locator('section[role=tabpanel]:not([hidden])');

test('SQL view: Tab after FROM completes the table, not the field of the same beginning (Commandes.Client before Clients)', async () => {
  const { app, page } = await launchApp({ args: [seedSalesE2E('sql-completion')], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await page.getByTestId('ribbon-tab-create').click();
    await page.getByTestId('cmd-createSqlQuery').click();
    const sql = doc(page).getByTestId('query-sql');
    await sql.fill('');
    await sql.pressSequentially('SELECT * FROM Commandes WHERE Montant > 1 AND Cli');
    await expect(page.locator('.cm-tooltip-autocomplete li').first()).toHaveText('Client');   // fields of Commandes are known: out of a FROM they come first
    await page.keyboard.press('Escape');
    await sql.fill('');
    await sql.pressSequentially('SELECT * FROM Commandes, Cli');
    await expect(page.locator('.cm-tooltip-autocomplete')).toBeVisible();
    await expect(page.locator('.cm-tooltip-autocomplete li').first()).toHaveText('Clients');
    await page.keyboard.press('Tab');
    await expect(sql).toContainText('SELECT * FROM Commandes, Clients');
  } finally { await app.close(); }
});
