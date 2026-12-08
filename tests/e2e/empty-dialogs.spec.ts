// A dialog whose list is empty is not a thin strip: its « nothing yet » area keeps about 180 px (shared .dialog-empty class).
import { test, expect, type Locator } from '@playwright/test';
import { createTable } from '../../src/main/db/schema';
import { clients } from '../../src/shared/test-fixtures';
import { launchApp, seedBase } from './helpers';

const tall = async (box: Locator) => expect((await box.boundingBox())!.height).toBeGreaterThanOrEqual(170);

test('empty dialogs keep a body of about 180 px', async () => {
  const base = seedBase('dialogues-vides', (db) => { createTable(db, clients); });
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await page.getByTestId('ribbon-tab-databaseTools').click();
    await page.getByTestId('cmd-analyzePerformance').click();
    await tall(page.getByTestId('performance-list'));
    await page.getByTestId('perf-close').click();
    await page.getByTestId('ribbon-tab-externalData').click();
    await page.getByTestId('cmd-savedExports').click();
    await tall(page.getByTestId('saved-empty'));
    await page.getByTestId('saved-close').click();
    await page.getByTestId('ribbon-tab-databaseTools').click();
    await page.getByTestId('nav-item-Clients').click();
    await page.getByTestId('cmd-objectDependencies').click();
    await tall(page.getByTestId('deps-on-me'));
    await page.getByTestId('modal').getByRole('button').last().click();
  } finally { await app.close(); }
});
