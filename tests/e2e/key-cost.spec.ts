// Cost per key of a form without code: 500 keys typed at once (no pause) into a 60-control form. Run with BC_COST=1; BC_COST_APP=<folder of
// an application build> measures another version (the same base, the same keys): the time per key is printed, and the values are checked.
import { test, expect, _electron } from '@playwright/test';
import { mkdtempSync, writeFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createTable } from '../../src/main/db/schema';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { f, t } from '../../src/shared/test-fixtures';
import { inFile, seedBase, seedForm } from './helpers';

const N = 60;
const names = Array.from({ length: N }, (_, i) => 'F' + i);
const ctl = (n: string, i: number): ControlDef => ({ kind: 'textBox', name: n, left: 1701 + (i % 2) * 3000, top: 100 + Math.floor(i / 2) * 400, width: 2268, height: 340, props: { ControlSource: n, TabIndex: i } });
const doc: DesignDoc = {
  formatVersion: '1.0', recordSource: { kind: 'table', name: 'T' }, props: { Width: 8000 },
  sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
    { kind: 'detail', height: 13000, props: {}, controls: names.map(ctl) },
    { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }],
};

test('cost per key: 500 keys typed at once into a 60-control form without code', async () => {
  test.skip(!process.env.BC_COST, 'BC_COST=1');
  test.setTimeout(600_000);
  const p = seedBase('key-cost', (db: DatabaseSync) => { createTable(db, t('T', [f('ID', 'autoNumber'), ...names.map((n) => f(n, 'shortText'))])); seedForm(db, 'Big', doc); });
  const userDataDir = mkdtempSync(join(tmpdir(), 'basecraft-'));
  const trust = join(userDataDir, 'e2e-trusted-folders.json');
  writeFileSync(trust, JSON.stringify({ trustedFolders: [{ path: realpathSync.native(tmpdir()), subfolders: true }] }));
  const env = { ...process.env, BASECRAFT_E2E: '1', BASECRAFT_USER_DATA: userDataDir, BASECRAFT_E2E_TRUST_CONFIG: trust } as Record<string, string>;
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await _electron.launch({ args: [process.env.BC_COST_APP ?? '.', p], env });
  try {
    const page = await app.firstWindow();
    await page.waitForSelector('[data-testid="app-root"]', { state: 'attached' });
    await expect.poll(() => page.evaluate(() => (window as unknown as { basecraft: { base: { state(): Promise<unknown> } } }).basecraft.base.state()), { timeout: 30_000 }).not.toBeNull();
    await page.getByTestId('nav-item-form-Big').dblclick();
    const first = page.getByTestId('form-ctl-F0').filter({ visible: true }).first();
    await expect(first).toBeVisible({ timeout: 60_000 });
    await first.click();
    const words = Array.from({ length: 56 }, (_, i) => 'w' + String(i).padStart(2, '0') + 'abcde');   // 8 keys + Tab = 9 keys a field: 504 keys
    const start = Date.now();
    for (const w of words) { await page.keyboard.type(w, { delay: 0 }); await page.keyboard.press('Tab'); }
    const last = page.getByTestId('form-ctl-F56').filter({ visible: true }).first();
    await expect(last).toBeFocused({ timeout: 120_000 });
    const ms = Date.now() - start;
    await page.keyboard.press('Shift+Enter');
    await expect.poll(() => inFile<Record<string, string | null>>(p, 'SELECT * FROM T').length, { timeout: 60_000 }).toBe(1);
    const row = inFile<Record<string, string | null>>(p, 'SELECT * FROM T')[0]!;
    const wrong = words.filter((w, i) => row['F' + i] !== w).length;
    console.log(`COST ${process.env.BC_COST_APP ?? 'this build'}: ${ms} ms for 504 keys = ${(ms / 504).toFixed(2)} ms per key; fields wrong: ${wrong}`);
  } finally { await app.close(); }
});
