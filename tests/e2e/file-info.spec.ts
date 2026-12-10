import { test, expect, type Page } from '@playwright/test';
import { chmodSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { saveObject } from '../../src/main/db/objects';
import { seedSales } from '../../src/main/query/test-db';
import type { BasecraftApi } from '../../src/shared/api';
import { launchApp, seedBase } from './helpers';

// Batch 29: File › Info (Access's « Informations » page): the paths to copy, the file shown in the file manager, the security
// information, Compact and Repair, the file's facts.
const fr = JSON.parse(readFileSync(join(__dirname, '../../src/shared/i18n/fr.json'), 'utf8'));
const FR = { BASECRAFT_REGION: 'fr-FR' };
type Win = { basecraft: BasecraftApi };
const clip = (page: Page) => page.evaluate(() => (window as unknown as Win).basecraft.app.readClipboard());
const seedActive = (name: string) => seedBase(name, (db) => {
  seedSales(db);
  saveObject(db, 'query', 'QMaj', { formatVersion: '1.0', sql: 'UPDATE Commandes SET Montant = Montant * 2;' }, null);
});
const noHScroll = (page: Page) => page.evaluate(() => { const c = document.querySelector('.bs-content')!; return c.scrollWidth <= c.clientWidth; });

test('File opens Info for an open base: paths copied as plain text, confirmation, file shown, facts', async () => {
  const base = seedActive('info-normal');
  const { app, page } = await launchApp({ args: [base], env: FR });
  const saved = await clip(page);
  try {
    await page.setViewportSize({ width: 1000, height: 620 });
    await page.getByTestId('ribbon-tab-file').click();
    await expect(page.getByTestId('info-page')).toBeVisible();
    await expect(page.getByTestId('bs-info')).toHaveAttribute('aria-current', 'true');
    await expect(page.getByTestId('bs-info')).toHaveText(fr.backstage.info);
    await expect(page.getByTestId('info-name')).toHaveText(basename(base, '.basecraft'));
    await expect(page.getByTestId('info-dir')).toHaveText(dirname(base));
    await expect(page.getByTestId('info-dir')).toHaveAttribute('title', base);
    await expect(page.getByTestId('info-copy-network')).toHaveCount(0);   // a local file
    await expect(page.getByTestId('info-security-text')).toHaveText(fr.backstage.infoPage.secTrusted);   // the temp folder is trusted by the harness
    await expect(page.getByTestId('info-readonly')).toHaveText(fr.backstage.infoPage.no);
    await expect(page.getByTestId('info-size')).not.toHaveText('-');
    expect(await noHScroll(page)).toBe(true);

    await page.getByTestId('info-copy-path').click();
    await expect(page.getByTestId('info-copied')).toHaveText(fr.backstage.infoPage.copied);
    await expect(page.getByTestId('info-copied')).toHaveAttribute('role', 'status');
    expect(await clip(page)).toBe(base);   // plain, no quotes
    await page.getByTestId('info-copy-folder').click();
    expect(await clip(page)).toBe(dirname(base));

    await page.getByTestId('info-show').click();
    await expect.poll(() => app.evaluate(() => (globalThis as { __shownInFolder?: string }).__shownInFolder)).toBe(base);

    // the Recent list is one click away, and the menu keeps its entry for Compact and Repair
    await expect(page.getByTestId('bs-compact')).toBeEnabled();
    await page.getByTestId('bs-recent').click();
    await expect(page.getByTestId('bs-recent-0')).toHaveAttribute('title', base);
    await page.getByTestId('bs-info').click();
    await expect(page.getByTestId('info-page')).toBeVisible();
  } finally {
    await page.evaluate((t) => (window as unknown as Win).basecraft.app.writeClipboard(t), saved).catch(() => undefined);
    await app.close();
  }
});

test('Info: blocked content says why and Enable content works; the Trust Center link opens its options', async () => {
  const base = seedActive('info-blocked');
  const { app, page } = await launchApp({ args: [base], env: FR, untrusted: true });
  try {
    await page.getByTestId('ribbon-tab-file').click();
    await expect(page.getByTestId('info-security')).toHaveAttribute('data-content', 'disabled');
    await expect(page.getByTestId('info-security-text')).toHaveText(fr.backstage.infoPage.secBlocked);
    await page.getByTestId('info-trust').click();
    await expect(page.getByTestId('opt-trust-locations')).toBeVisible();
    await page.getByTestId('bs-info').click();
    await page.getByTestId('info-enable-content').click();
    await expect(page.getByTestId('info-security')).toHaveAttribute('data-content', 'enabled');
    await expect(page.getByTestId('info-security-text')).toHaveText(fr.backstage.infoPage.secApproved);   // outside a trusted folder: approved by the user
    await expect(page.getByTestId('info-enable-content')).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test('Info: a read-only file greys Compact and Repair with its reason; a base with no content says so', async () => {
  const base = seedBase('info-readonly', (db) => seedSales(db));
  chmodSync(base, 0o444);
  try {
    const { app, page } = await launchApp({ args: [base], env: FR });
    try {
      await page.getByTestId('ribbon-tab-file').click();
      await expect(page.getByTestId('info-compact')).toBeDisabled();
      await expect(page.getByTestId('info-compact-why')).toHaveText(fr.backstage.infoPage.compactReadOnly);
      await expect(page.getByTestId('info-readonly')).toHaveText(fr.backstage.infoPage.yes);
      await expect(page.getByTestId('info-security-text')).toHaveText(fr.backstage.infoPage.secNone);
    } finally {
      await app.close();
    }
  } finally {
    chmodSync(base, 0o666);
  }
});

test('Info: the large button compacts as the menu does; Alt then I shows the page', async () => {
  const base = seedBase('info-compact', (db) => seedSales(db));
  const { app, page } = await launchApp({ args: [base], env: FR });
  try {
    await page.getByTestId('ribbon-tab-file').click();
    await page.getByTestId('bs-recent').click();
    await page.keyboard.press('Alt');
    await expect(page.getByTestId('bs-info')).toHaveAttribute('data-tip', /^[A-Z0-9]+$/);
    const tip = (await page.getByTestId('bs-info').getAttribute('data-tip'))!;
    await page.keyboard.press(tip[0]!);
    if (tip.length > 1) await page.keyboard.press(tip[1]!);
    await expect(page.getByTestId('info-page')).toBeVisible();
    await page.getByTestId('info-compact').click();
    await expect(page.getByTestId('modal')).toContainText(fr.compact.title);
  } finally {
    await app.close();
  }
});

test('Info in a runtime base: no Compact and Repair, the paths and the security information stay', async () => {
  const base = seedActive('info-runtime');
  const { app, page } = await launchApp({ args: [base], env: FR, runtime: true });
  try {
    await page.getByTestId('ribbon-tab-file').click();
    await expect(page.getByTestId('info-page')).toBeVisible();
    await expect(page.getByTestId('info-name')).toHaveText(`${basename(base, '.basecraft')}`);
    await expect(page.getByTestId('info-compact')).toHaveCount(0);
    await expect(page.getByTestId('info-copy-path')).toBeVisible();
    await expect(page.getByTestId('info-trust')).toBeVisible();
    await expect(page.getByTestId('bs-compact')).toHaveCount(0);
  } finally {
    await app.close();
  }
});

// Pictures for the owner: BASECRAFT_INFO_SHOTS=<folder> writes the page, light and dark, for a base that runs its content and one that blocks it.
test('Info pictures (only with BASECRAFT_INFO_SHOTS)', async () => {
  const dir = process.env.BASECRAFT_INFO_SHOTS;
  test.skip(!dir, 'pictures are asked for by BASECRAFT_INFO_SHOTS');
  for (const [name, untrusted] of [['normal', false], ['blocked', true]] as const) {
    const { app, page } = await launchApp({ args: [seedActive(`info-shot-${name}`)], env: FR, untrusted });
    try {
      await page.setViewportSize({ width: 1000, height: 620 });
      await page.getByTestId('ribbon-tab-file').click();
      for (const theme of ['light', 'dark'] as const) {
        await page.evaluate((t) => (window as unknown as Win).basecraft.app.setTheme(t), theme);
        await expect(page.getByTestId('info-page')).toBeVisible();
        await page.waitForTimeout(400);
        await page.screenshot({ path: join(dir!, `info-${name}-${theme}.png`) });
      }
    } finally {
      await app.close();
    }
  }
});
