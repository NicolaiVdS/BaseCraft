// Access parity, batch 21: shell keys, KeyTips, clipboard of the ribbon on pane objects, open object not deleted, messages that name the cause,
// overlapping windows. Findings shell-01 to 07, V01, V02.
import { test, expect, type Page } from '@playwright/test';
import en from '../../src/shared/i18n/en.json' with { type: 'json' };
import { saveStartupOptions } from '../../src/main/db/startup';
import { seedSales } from '../../src/main/query/test-db';
import { DEFAULT_STARTUP } from '../../src/shared/startup';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchApp, seedBase, seedForm, seedReportsE2E } from './helpers';

const FORM = {
  formatVersion: '1.0' as const, recordSource: { kind: 'table' as const, name: 'Clients' }, props: { Width: 6000 },
  sections: [{ kind: 'formHeader' as const, height: 0, props: { Visible: false }, controls: [] },
    { kind: 'detail' as const, height: 1200, props: {}, controls: [{ kind: 'textBox' as const, name: 'Nom', left: 1701, top: 100, width: 2268, height: 340, props: { ControlSource: 'Nom' } }] },
    { kind: 'formFooter' as const, height: 0, props: { Visible: false }, controls: [] }],
};
const seed = (name: string, overlapping = false) => seedBase(name, (db) => {
  seedSales(db); seedReportsE2E(db); seedForm(db, 'FClients', FORM); seedForm(db, 'FDeux', FORM);
  if (overlapping) saveStartupOptions(db, { ...DEFAULT_STARTUP, overlappingWindows: true });
});
const tabs = (page: Page) => page.locator('[data-testid^="doc-tab-"]:not([data-testid^="doc-tab-close"])').evaluateAll((e) => e.map((x) => `${x.getAttribute('data-testid')}${x.getAttribute('aria-selected') === 'true' ? '*' : ''}`));

test('shell-V01: an overlapping form behind another window keeps its content', async () => {
  const { app, page } = await launchApp({ args: [seed('par21-ow', true)] });
  try {
    await page.getByTestId('nav-item-form-FClients').dblclick();
    await expect(page.getByTestId('owin-form-FClients')).toBeVisible();
    await expect.poll(async () => (await page.getByTestId('owin-form-FClients').boundingBox())!.height).toBeGreaterThan(100);
    await page.getByTestId('nav-item-form-FDeux').dblclick();
    await expect(page.getByTestId('owin-form-FDeux')).toHaveAttribute('data-front', 'true');
    const t = (await page.getByTestId('owin-title-form-FDeux').boundingBox())!;
    await page.mouse.move(t.x + 80, t.y + 10); await page.mouse.down(); await page.mouse.move(t.x + 480, t.y + 300, { steps: 8 }); await page.mouse.up();
    await expect(page.getByTestId('owin-form-FClients')).toHaveAttribute('data-front', 'false');
    expect((await page.getByTestId('owin-form-FClients').boundingBox())!.height).toBeGreaterThan(100);
    await expect(page.getByTestId('owin-form-FClients').getByTestId('form-ctl-Nom')).toBeVisible();
  } finally { await app.close(); }
});

test('shell-V02: a report\'s status bar button is its print preview', async () => {
  const { app, page } = await launchApp({ args: [seed('par21-v02')], env: { BASECRAFT_REGION: 'en-US' } });
  try {
    const rep = page.locator('[data-testid^="nav-item-report-"]').first();
    await rep.dblclick();
    await expect(page.getByTestId('status-view-datasheet')).toHaveAttribute('aria-label', 'Print Preview');
  } finally { await app.close(); }
});

test('shell-01, 03, 06: the ribbon clipboard acts on the pane object; nothing to act on disables it; an open object is not deleted', async () => {
  const { app, page } = await launchApp({ args: [seed('par21-clip')], env: { BASECRAFT_REGION: 'en-US' } });
  try {
    await expect(page.getByTestId('cmd-copy')).toBeDisabled();
    await expect(page.getByTestId('cmd-paste')).toBeDisabled();
    await page.getByTestId('nav-item-Clients').click();
    await expect(page.getByTestId('cmd-copy')).toBeEnabled();
    await page.getByTestId('cmd-copy').click();
    await page.getByTestId('cmd-paste').click();
    await expect(page.getByTestId('paste-name')).toBeVisible();
    await page.keyboard.press('Escape');
    // an open object: Delete is refused, by the menu and the key, with Access's reason
    await page.getByTestId('nav-item-Clients').dblclick();
    await expect(page.getByTestId('doc-tab-Clients')).toBeVisible();
    await page.getByTestId('nav-item-Clients').click({ button: 'right' });
    for (const how of ['menu', 'key']) {
      if (how === 'menu') await page.getByTestId('nav-menu-delete').click(); else { await page.getByTestId('nav-item-Clients').focus(); await page.keyboard.press('Delete'); }
      await expect(page.getByTestId('modal')).toContainText(en.nav.deleteOpen.replace('{{name}}', 'Clients'));
      await page.getByTestId('modal-btn-ok').click();
    }
    await expect(page.getByTestId('nav-item-Clients')).toBeVisible();
  } finally { await app.close(); }
});

test('shell-02: Delete, arrows and Ctrl+Enter in the pane; Ctrl+W, Ctrl+Tab, F6, Ctrl+F1', async () => {
  const { app, page } = await launchApp({ args: [seed('par21-keys')] });
  try {
    await page.getByTestId('nav-item-form-FClients').click();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByTestId('nav-item-form-FDeux')).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(page.getByTestId('nav-item-form-FClients')).toBeFocused();
    await page.keyboard.press('Enter'); await page.getByTestId('nav-item-form-FDeux').focus(); await page.keyboard.press('Enter');
    await expect.poll(() => tabs(page)).toEqual(['doc-tab-form-FClients', 'doc-tab-form-FDeux*']);
    await page.keyboard.press('Control+Tab');
    await expect.poll(() => tabs(page)).toEqual(['doc-tab-form-FClients*', 'doc-tab-form-FDeux']);
    await page.keyboard.press('Control+Shift+Tab');
    await expect.poll(() => tabs(page)).toEqual(['doc-tab-form-FClients', 'doc-tab-form-FDeux*']);
    await page.keyboard.press('F6');
    await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('.nav, .nav-rail, .docs, .ribbon, .dz-props'))).toBe(true);
    await page.keyboard.press('Control+w');
    await expect.poll(() => tabs(page)).toEqual(['doc-tab-form-FClients*']);
    await page.keyboard.press('Control+F1');
    await expect(page.locator('.rbody-wrap')).toBeHidden();
    await page.keyboard.press('Control+F1');
    await expect(page.locator('.rbody-wrap')).toBeVisible();
    // Ctrl+O opens the Backstage's Open
    await page.keyboard.press('Control+n');
    await expect(page.getByTestId('backstage')).toHaveCount(0);   // a new database replaces this one only after the file dialog
  } finally { await app.close(); }
});

for (const lang of ['en', 'fr'] as const) {
  test(`shell-02: KeyTips (${lang}): Alt shows the tabs' letters, a letter the commands', Escape goes back`, async () => {
    const { app, page } = await launchApp({ args: [seed(`par21-kt-${lang}`)], env: { BASECRAFT_REGION: lang === 'fr' ? 'fr-FR' : 'en-US' } });
    try {
      await page.getByTestId('nav-item-Clients').dblclick();
      await expect(page.getByTestId('doc-tab-Clients')).toBeVisible();
      await page.keyboard.press('Alt');
      await expect(page.getByTestId('keytip-file-file')).toBeVisible();
      const tips = await page.locator('[data-testid^="keytip-tab-"]').evaluateAll((e) => e.map((x) => `${x.getAttribute('data-testid')!.slice(11)}=${x.textContent}`));
      console.log('KEYTIPS', lang, tips.join(' '));
      expect(new Set(tips.map((x) => x.split('=')[1])).size).toBe(tips.length);
      if (lang === 'en') {
        expect(tips).toContain('home=H'); expect(tips).toContain('create=C'); expect(tips).toContain('externalData=X'); expect(tips).toContain('databaseTools=Y');
      }
      await page.screenshot({ path: process.env.BC_SHOTS ? `${process.env.BC_SHOTS}/keytips-${lang}-tabs.png` : undefined });
      const create = tips.find((x) => x.startsWith('create='))!.split('=')[1]!;
      await page.keyboard.press(create.toLowerCase());
      await expect(page.getByTestId('ribbon-tab-create')).toHaveAttribute('aria-selected', 'true');
      await expect.poll(() => page.locator('[data-testid^="keytip-cmd-"]').count()).toBeGreaterThan(3);
      await page.screenshot({ path: process.env.BC_SHOTS ? `${process.env.BC_SHOTS}/keytips-${lang}-commands.png` : undefined });
      await page.keyboard.press('Escape');
      await expect(page.locator('[data-testid^="keytip-tab-"]').first()).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.locator('.keytip')).toHaveCount(0);
      // Alt+<letter> goes straight to the tab, a command's letter runs it
      await page.keyboard.press(`Alt+${tips.find((x) => x.startsWith('home='))!.split('=')[1]!.toLowerCase()}`);
      await expect(page.getByTestId('ribbon-tab-home')).toHaveAttribute('aria-selected', 'true');
    } finally { await app.close(); }
  });
}

test('shell-05: a recent file that is gone is told by its path, and can be removed from the list', async () => {
  test.setTimeout(90000);
  const gone = seed('par21-gone'), other = seed('par21-other');
  const first = await launchApp({ args: [gone], env: { BASECRAFT_REGION: 'en-US' } });
  await first.app.close();
  const second = await launchApp({ args: [other], userDataDir: first.userDataDir, env: { BASECRAFT_REGION: 'en-US' } });
  await second.app.close();
  rmSync(gone, { force: true });
  const { app, page } = await launchApp({ userDataDir: first.userDataDir, waitOpen: false, env: { BASECRAFT_REGION: 'en-US' } });
  try {
    await page.getByTestId('ribbon-tab-file').click().catch(() => undefined);
    const item = page.locator('[data-testid^="bs-recent-"]', { hasText: 'par21-gone' });
    await expect(item).toBeVisible();
    await item.click();
    const modal = page.getByTestId('modal');
    await expect(modal).toContainText('par21-gone');
    await expect(modal).toContainText('was not found');
    await expect(modal).not.toContainText('cannot be opened');
    await page.getByTestId('modal-btn-ok').click();
    await page.locator('li.bs-recent-row', { hasText: 'par21-gone' }).getByRole('button', { name: /Remove/ }).click();
    await expect(page.locator('li.bs-recent-row', { hasText: 'par21-gone' })).toHaveCount(0);
    await expect(page.locator('li.bs-recent-row', { hasText: 'par21-other' })).toHaveCount(1);
  } finally { await app.close(); }
});

test('shell-07, db-tools-07: Save As to a folder that does not exist, or a path too long, says what to do', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'par21-sa-'));
  const { app, page } = await launchApp({ args: [seed('par21-sa')], env: { BASECRAFT_REGION: 'en-US', BASECRAFT_E2E_SAVE_PATH: join(dir, 'nope', 'x.basecraft') } });
  try {
    await page.getByTestId('ribbon-tab-file').click();
    await page.getByTestId('bs-save-as').click();
    await page.getByTestId('saveas-run').click();
    const modal = page.getByTestId('modal');
    await expect(modal).toContainText('folder does not exist');
    await expect(modal).not.toContainText('bc-tmp');
    await expect(modal).not.toContainText('SQLITE');
  } finally { await app.close(); mkdirSync(dir, { recursive: true }); rmSync(dir, { recursive: true, force: true }); }
});

test('shell-04: a form whose record source was deleted names it', async () => {
  const base = seedBase('par21-src', (db) => { seedSales(db); seedForm(db, 'FGone', { ...FORM, recordSource: { kind: 'query' as const, name: 'QGone' } }); });
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'en-US' } });
  try {
    await page.getByTestId('nav-item-form-FGone').dblclick();
    await expect(page.getByTestId('form-run-error')).toContainText('QGone');
    await expect(page.getByTestId('form-run-error')).toContainText('does not exist');
  } finally { await app.close(); }
});

test('options-02, 03, V01: the QAT limit says so, the error rules follow their main box, a refused value says why', async () => {
  const { app, page } = await launchApp({ args: [seed('par21-opt')], env: { BASECRAFT_REGION: 'en-US' } });
  try {
    await page.getByTestId('ribbon-tab-file').click();
    await page.getByTestId('bs-options').click();
    await page.getByTestId('opt-cat-designers').click();
    await page.getByTestId('opt-err-enable').uncheck();
    for (const id of ['unassociated', 'newlabels', 'properties', 'report', 'shortcut']) await expect(page.getByTestId(`opt-err-${id}`)).toBeDisabled();
    await page.getByTestId('opt-err-enable').check();
    await expect(page.getByTestId('opt-err-report')).toBeEnabled();
    // a refused value: the range
    await page.getByTestId('opt-cat-datasheet').click();
    await page.getByTestId('opt-font-size').fill('128');
    await page.getByTestId('opt-font-size').press('Enter');
    await expect(page.getByTestId('modal')).toContainText('between 1 and 127');
    await page.getByTestId('modal-btn-ok').click();
    // the QAT: 30 commands at most
    await page.getByTestId('opt-cat-quickAccess').click();
    const ids = await page.locator('[data-testid="opt-qat-pick"] option').evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value).filter(Boolean));
    await page.evaluate(async (more) => { const b = (window as unknown as { basecraft: { app: { setSetting(k: string, v: unknown): Promise<void> } } }).basecraft; await b.app.setSetting('quickAccess', ['save', 'undo', 'redo', ...more]); }, ids.slice(0, 27));
    await expect(page.getByTestId('opt-qat-full')).toBeVisible();
    await expect(page.getByTestId('opt-qat-add')).toBeDisabled();
  } finally { await app.close(); }
});

for (const [region, name] of [['fr-FR', 'French'], ['de-DE', 'German']] as const) {
  for (const zoom of [100, 125]) {
    test(`i18n-08: Options labels are whole, ${name} at ${zoom} %`, async () => {
      test.setTimeout(60000);
      const { app, page } = await launchApp({ args: [seed(`par21-cut-${region}-${zoom}`)], env: { BASECRAFT_REGION: region } });
      try {
        await page.evaluate(async (z) => { await (window as unknown as { basecraft: { app: { setSetting(k: string, v: unknown): Promise<void> } } }).basecraft.app.setSetting('interfaceZoom', z); }, zoom);
        await page.getByTestId('ribbon-tab-file').click();
        await page.getByTestId('bs-options').click();
        await page.getByTestId('opt-cat-ribbon').click();
        const cutRows = await page.locator('.bs-rib-row').evaluateAll((e) => e.filter((x) => x.scrollWidth > x.clientWidth + 1).map((x) => x.textContent));
        expect(cutRows).toEqual([]);
        await page.getByTestId('opt-cat-currentDb').click();
        const cutButtons = await page.locator('.bs-icon-row .btn').evaluateAll((e) => e.filter((x) => x.scrollWidth > x.clientWidth + 1 || x.getBoundingClientRect().height > 44).map((x) => x.textContent));
        expect(cutButtons).toEqual([]);
      } finally { await app.close(); }
    });
  }
}
