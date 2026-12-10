// Windows reads a path of 259 characters at most: a base whose path (with the -wal and -journal files SQLite makes beside it) is longer than that
// said only « Impossible d’ouvrir ce fichier. ». The box now gives the cause.
import { test, expect } from '@playwright/test';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchApp, seedSalesE2E } from './helpers';

const fr = JSON.parse(readFileSync(join(__dirname, '../../src/shared/i18n/fr.json'), 'utf8'));
const win = process.platform === 'win32';
const EXTENDED = '\\\\?\\';   // the prefix that lifts the limit, for the test's own file operations

for (const length of [257, 275]) {
  test(`File > Open on a base whose path has ${length} characters tells that the path is too long`, async () => {
    test.skip(!win, 'the 260-character limit is Windows');
    const root = mkdtempSync(join(tmpdir(), 'bc-lp-'));
    let dir = root;
    while (dir.length < 190) dir = join(dir, 'd'.repeat(40));
    const name = 'Base.basecraft';
    const file = join(dir, 'x'.repeat(length - dir.length - 1 - name.length) + name);
    expect(file.length).toBe(length);
    mkdirSync(EXTENDED + dir, { recursive: true });
    copyFileSync(seedSalesE2E('long-path'), EXTENDED + file);
    const { app, page } = await launchApp({ waitOpen: false, env: { BASECRAFT_E2E_OPEN_PATH: file, BASECRAFT_REGION: 'fr-FR' } });
    try {
      await page.getByTestId('bs-open').click();
      await expect(page.getByTestId('modal')).toContainText(fr.dialog.error.pathTooLong);
    } finally { await app.close(); rmSync(EXTENDED + root, { recursive: true, force: true }); }
  });
}
