import { test, expect, type Page } from '@playwright/test';
import { saveObject } from '../../src/main/db/objects';
import { saveStartupOptions } from '../../src/main/db/startup';
import { seedSales } from '../../src/main/query/test-db';
import { SHIFT_GRACE_MS } from '../../src/renderer/shell/shift-key';
import { DEFAULT_STARTUP } from '../../src/shared/startup';
import type { DesignDoc } from '../../src/shared/design/model';
import { launchApp, seedBase, seedForm, seedReportsE2E } from './helpers';

// A document tab has its own menu (right-click, Shift+F10): Access's items for the object type, run on that tab.
const FORM: DesignDoc = {
  formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: { Width: 9072 },
  sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
    { kind: 'detail', height: 1200, props: {}, controls: [{ kind: 'textBox', name: 'Nom', left: 1701, top: 100, width: 2268, height: 340, props: { ControlSource: 'Nom' } }] },
    { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }],
};
const seed = () => seedBase('doc-tab-menu', (db) => {
  seedSales(db);
  seedReportsE2E(db);
  seedForm(db, 'FClients', FORM);
  saveObject(db, 'query', 'QVilles', { formatVersion: '1.0', sql: 'SELECT * FROM Clients;' }, null);
  const r = saveObject(db, 'macro', 'MBip', { formatVersion: '1.0', items: [{ k: 'action', action: 'Beep', args: {} }] }, null);
  if (!r.ok) throw new Error(r.reason);
});
const ids = (page: Page) => page.locator('[data-testid^="tab-menu-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!.slice('tab-menu-'.length)));

test('a document tab\'s menu: items per object type, a view switch, Save state, Close All, Shift+F10', async () => {
  test.setTimeout(90_000);
  const { app, page } = await launchApp({ args: [seed()], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    const open = async (nav: string, tab: string) => { await page.getByTestId(nav).dblclick(); await expect(page.getByTestId(tab)).toHaveAttribute('aria-selected', 'true'); };
    await open('nav-item-Clients', 'doc-tab-Clients');
    await open('nav-item-query-QVilles', 'doc-tab-query-QVilles');
    await open('nav-item-form-FClients', 'doc-tab-form-FClients');
    await open('nav-item-report-Factures par client', 'doc-tab-report-Factures par client');
    await page.getByTestId('nav-item-macro-MBip').click({ button: 'right' });
    await page.getByTestId('nav-menu-design').click();
    await expect(page.getByTestId('doc-tab-macro-MBip')).toHaveAttribute('aria-selected', 'true');

    // the right-click on another tab activates it and opens its menu
    const menuOf = async (tab: string) => { await page.getByTestId(tab).click({ button: 'right' }); await expect(page.getByTestId('tab-menu')).toBeVisible(); await expect(page.getByTestId(tab)).toHaveAttribute('aria-selected', 'true'); return ids(page); };
    expect(await menuOf('doc-tab-Clients')).toEqual(['save', 'close', 'closeAll', 'viewDesign', 'viewDatasheet']);
    await expect(page.getByTestId('tab-menu-save')).toBeDisabled();   // nothing to save
    await page.keyboard.press('Escape');
    expect(await menuOf('doc-tab-query-QVilles')).toEqual(['save', 'close', 'closeAll', 'viewDesign', 'viewSql', 'viewDatasheet']);
    await expect(page.getByTestId('tab-menu-save')).toBeDisabled();
    await expect(page.getByTestId('tab-menu-viewSql')).toContainText('Mode SQL');
    await expect(page.getByTestId('tab-menu-close').locator('u')).toHaveText('F');
    await page.keyboard.press('Escape');
    expect(await menuOf('doc-tab-form-FClients')).toEqual(['save', 'close', 'closeAll', 'viewForm', 'viewDatasheet', 'viewLayout', 'viewDesign']);
    await page.keyboard.press('Escape');
    expect(await menuOf('doc-tab-report-Factures par client')).toEqual(['save', 'close', 'closeAll', 'viewState', 'viewPrintPreview', 'viewLayout', 'viewDesign']);
    await page.keyboard.press('Escape');
    expect(await menuOf('doc-tab-macro-MBip')).toEqual(['save', 'close', 'closeAll']);
    await page.keyboard.press('Escape');

    // a view switch: the query goes to its Design view
    await menuOf('doc-tab-query-QVilles');
    await page.getByTestId('tab-menu-viewDesign').click();
    await expect(page.getByTestId('status-view-design')).toHaveClass(/is-on/);
    // Shift+F10 on the focused tab opens the menu too (the access key of Close All closes everything)
    await page.getByTestId('doc-tab-form-FClients').focus();
    await page.keyboard.press('Shift+F10');
    await expect(page.getByTestId('tab-menu')).toBeVisible();
    await page.keyboard.press('r');   // Fe&rmer tout
    for (const t of ['Clients', 'query-QVilles', 'form-FClients', 'report-Factures par client', 'macro-MBip']) await expect(page.getByTestId(`doc-tab-${t}`)).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test('a dirty tab: Save is enabled; Close All asks for it, Cancel keeps it and stops; Esc gives the focus back to the tab', async () => {
  test.setTimeout(90_000);
  const { app, page } = await launchApp({ args: [seed()], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    await page.getByTestId('nav-item-Clients').dblclick();
    await page.getByTestId('ribbon-tab-create').click();
    await page.getByTestId('cmd-createForm').click();   // a new form: unsaved
    const form = page.getByTestId('doc-tab-form-Clients');
    await expect(form).toHaveAttribute('aria-selected', 'true');
    // right-click on the other tab: its own menu at once, the first enabled item focused
    await page.getByTestId('doc-tab-Clients').click({ button: 'right' });
    await expect(page.getByTestId('tab-menu-viewSql')).toHaveCount(0);
    await expect(page.getByTestId('tab-menu-save')).toBeDisabled();
    await expect(page.getByTestId('tab-menu-close')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('tab-menu')).toHaveCount(0);
    await expect(page.getByTestId('doc-tab-Clients')).toBeFocused();   // Esc gives the focus back to the tab
    // the dirty form: Save is enabled and asks for a name
    await form.click({ button: 'right' });
    await expect(page.getByTestId('tab-menu-save')).toBeEnabled();
    await page.getByTestId('tab-menu-save').click();
    await expect(page.getByTestId('modal')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('modal')).toHaveCount(0);
    // Close All: the datasheet closes, the dirty form asks; Cancel keeps it
    await form.click({ button: 'right' });
    await page.getByTestId('tab-menu-closeAll').click();
    await expect(page.getByTestId('modal')).toBeVisible();
    await page.getByTestId('modal-btn-cancel').click();
    await expect(form).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('doc-tab-Clients')).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test('Use Shortcut Menus off: a right-click on a tab opens no menu', async () => {
  const path = seedBase('doc-tab-menu-off', (db) => { seedSales(db); saveStartupOptions(db, { ...DEFAULT_STARTUP, shortcutMenus: false }); });
  const { app, page } = await launchApp({ args: [path] });
  try {
    await page.waitForTimeout(SHIFT_GRACE_MS * 2);   // the startup options apply once the Shift grace has passed
    await page.getByTestId('nav-item-Clients').dblclick();
    await page.getByTestId('doc-tab-Clients').click({ button: 'right' });
    await page.waitForTimeout(500);
    await expect(page.getByTestId('tab-menu')).toHaveCount(0);
  } finally {
    await app.close();
  }
});
