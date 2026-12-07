import { test, expect } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BasecraftApi } from '../../src/shared/api';
import { launchApp } from './helpers';

test('language and theme apply live and persist', async () => {
  const { app, page, userDataDir } = await launchApp({ env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await expect(page.getByTestId('ribbon-tab-create')).toHaveText('Créer');
    await page.getByTestId('bs-options').click(); // no base open: the backstage is shown at start
    await expect(page.getByTestId('opt-lang').locator('option[value="en"]')).toHaveText('English');
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('fr');
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBeUndefined();
    await page.getByTestId('opt-theme').selectOption('dark');
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
    // the native popups (<select> lists, scroll bars) follow the app's theme, not the system's
    await expect.poll(() => app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe('dark');
    await page.getByTestId('opt-lang').selectOption('en');
    await expect(page.getByTestId('opt-theme').locator('option[value="dark"]')).toHaveText('Dark');
    await page.getByTestId('opt-theme').selectOption('system');
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBeUndefined();
    await expect.poll(() => app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe('system');
    await page.getByTestId('opt-theme').selectOption('light');
    const f = join(userDataDir, 'settings.json');
    expect(existsSync(f)).toBe(true);
    expect(JSON.parse(readFileSync(f, 'utf8'))).toMatchObject({ locale: 'en', theme: 'light' });
  } finally {
    await app.close();
  }
});

type W = { basecraft: BasecraftApi; seen: unknown[] }; // the page's window, seen from page.evaluate
test('setSetting validates, persists and reaches the window; pickFolder', async () => {
  const folder = tmpdir();
  const { app, page, userDataDir } = await launchApp({ env: { BASECRAFT_E2E_FOLDER_PATH: folder } });
  try {
    await page.evaluate(() => { const w = window as unknown as W; w.seen = []; w.basecraft.app.onSettingsChanged((s) => w.seen.push(s)); });
    await page.evaluate(() => (window as unknown as W).basecraft.app.setSetting('confirmActionQueries', false));
    await page.evaluate(() => (window as unknown as W).basecraft.app.setSetting('defaultFolder', ''));
    await expect.poll(() => page.evaluate(() => (window as unknown as W).seen.length)).toBe(2);
    expect(await page.evaluate(() => (window as unknown as W).seen[0])).toMatchObject({ confirmActionQueries: false, recentCount: 10, uiLanguage: expect.any(String) });
    for (const [k, v] of [['recentCount', 51], ['openLast', 1], ['locale', 'fr'], ['__proto__', true]])
      await expect(page.evaluate(([key, val]) => (window as unknown as W).basecraft.app.setSetting(key as 'openLast', val as boolean), [k, v])).rejects.toThrow('bc:invalidArgument');
    expect(await page.evaluate(() => (window as unknown as W).seen.length)).toBe(2); // a refused value writes and broadcasts nothing
    expect(JSON.parse(readFileSync(join(userDataDir, 'settings.json'), 'utf8'))).toMatchObject({ confirmActionQueries: false, recentCount: 10, openLast: false });
    expect(await page.evaluate(() => (window as unknown as W).basecraft.app.pickFolder())).toBe(folder);
  } finally {
    await app.close();
  }
});

test('a language file: added from Options, shown with its rate, kept at the next start, English when it is damaged', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'basecraft-lang-'));
  const file = join(dir, 'uz.json');
  const put = (create: string) => writeFileSync(file, JSON.stringify({ ribbon: { tab: { create } }, app: { theme: { dark: 'Qorongʻi' } } }));
  put('Yaratish');
  const env = { BASECRAFT_REGION: 'fr-FR', BASECRAFT_E2E_LANGUAGE_PATH: file };
  const first = await launchApp({ env });
  const own = join(first.userDataDir, 'languages', 'uz.json');
  try {
    const { page } = first;
    await page.getByTestId('bs-options').click();
    await page.getByTestId('opt-lang-add').click();
    await expect(page.getByTestId('ribbon-tab-create')).toHaveText('Yaratish');
    await expect(page.getByTestId('opt-lang')).toHaveValue('uz');
    await expect(page.getByTestId('opt-lang').locator('option[value="uz"]')).toHaveText(/^O‘zbek \(0\s?%\)$/);
    await expect(page.getByTestId('opt-theme').locator('option[value="dark"]')).toHaveText('Qorongʻi');
    await expect(page.getByTestId('opt-theme').locator('option[value="light"]')).toHaveText('Light'); // not in the file: English, not the French of the system
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('uz');
    // a newer file of the same language replaces it at once
    put('Yangi');
    await page.getByTestId('opt-lang-add').click();
    await expect(page.getByTestId('ribbon-tab-create')).toHaveText('Yangi');
    // a damaged one is refused and leaves the good one
    writeFileSync(file, '{"ribbon":');
    await page.getByTestId('opt-lang-add').click();
    await expect(page.getByTestId('modal')).toContainText('This file is damaged');
    expect(readFileSync(own, 'utf8')).toContain('Yangi');
  } finally { await first.app.close(); }

  const again = await launchApp({ env, userDataDir: first.userDataDir });
  try { await expect(again.page.getByTestId('ribbon-tab-create')).toHaveText('Yangi'); } finally { await again.app.close(); }

  writeFileSync(own, '{"ribbon":');
  const damaged = await launchApp({ env, userDataDir: first.userDataDir });
  try {
    const { page } = damaged;
    await expect(page.getByTestId('ribbon-tab-create')).toHaveText('Create');
    await page.getByTestId('bs-options').click();
    await expect(page.getByTestId('opt-lang')).toHaveValue('uz'); // the choice is kept: the language is back with its file
    await expect(page.getByTestId('opt-lang').locator('option[value="uz"]')).toHaveText('O‘zbek (damaged file)');
    await expect(page.getByTestId('opt-lang-away')).toBeVisible();
    await page.getByTestId('opt-lang').selectOption('fr');
    await expect(page.getByTestId('ribbon-tab-create')).toHaveText('Créer');
    await expect(page.getByTestId('opt-lang-away')).toHaveCount(0);
  } finally { await damaged.app.close(); }
});
