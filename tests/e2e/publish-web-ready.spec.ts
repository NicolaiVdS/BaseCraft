import { test, expect } from '@playwright/test';
import { dirname, join } from 'node:path';
import { getObject, saveObject } from '../../src/main/db/objects';
import { openBaseFile } from '../../src/main/db/file-format';
import { seedSales } from '../../src/main/query/test-db';
import { launchApp, seedBase } from './helpers';

// G6: Publish for web lists what the web refuses (Python and macro SQL text, files, mail), converts the SQL text with a preview, publishes the new saved queries, and says when there is
// no server table for the constraints script.
test('Publish for web: the readiness report, a one-click conversion with preview, the saved query published, the code rewritten', async () => {
  const source = 'import os\n\ndef purge():\n    return db.execute("DELETE FROM Commandes WHERE Montant < 1")\n';
  const base = seedBase('ventes', (db) => {
    seedSales(db);
    saveObject(db, 'module', 'Util', { formatVersion: '1.0', source, exports: [{ name: 'purge', params: [] }] } as never, null);
    saveObject(db, 'macro', 'MClose', { formatVersion: '1.0', items: [{ k: 'action', action: 'EMailDatabaseObject', args: {} }] } as never, null);
  });
  const out = join(dirname(base), 'ventes-web.basecraftr');
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_E2E_SAVE_PATH: out } });
  try {
    await expect(page.getByTestId('nav-item-Clients')).toBeVisible();
    await page.getByTestId('ribbon-tab-file').click();
    await page.getByTestId('bs-save-as').click();
    await page.getByTestId('saveas-web').click();
    await page.getByTestId('saveas-run').click();
    await expect(page.getByTestId('publish-web-dialog')).toBeVisible();
    // the report: files and SQL text in the module, mail in the macro
    await expect(page.getByTestId('pw-report-files-Util')).toBeVisible();
    await expect(page.getByTestId('pw-report-sqlText-Util')).toContainText(/4/);
    await expect(page.getByTestId('pw-report-mail-MClose')).toBeVisible();
    // the summary, then the findings by object: a group folds and unfolds (button with aria-expanded)
    await expect(page.getByTestId('pw-report-summary')).toHaveText(/ 3 .* 2 .* 1$/);
    const toggle = page.getByTestId('pw-group-toggle-Util');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('pw-report-files-Util')).toHaveCount(0);
    await toggle.click();
    await expect(page.getByTestId('pw-report-files-Util')).toBeVisible();
    // preview, then apply: the original stays as a comment, the query exists and is published
    // the preview is a dialog over this one, in sight wherever the list is: Escape closes it alone, and the focus goes back to the button
    const convert = page.getByTestId('pw-convert-sqlText-Util');
    await convert.click();
    const preview = page.getByRole('dialog', { name: /Preview of the conversion|Aperçu de la conversion/ });
    await expect(preview).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId('pw-convert-cancel')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(preview).toHaveCount(0);
    await expect(page.getByTestId('publish-web-dialog')).toBeVisible();
    await expect(convert).toBeFocused();
    await expect(page.getByTestId('pw-convert-all')).toHaveCount(0); // one finding to convert: its own button is enough
    await convert.click();
    await expect(page.getByTestId('pw-convert-sql')).toHaveText('DELETE FROM Commandes WHERE Montant < 1');
    await expect(page.getByTestId('pw-convert-after')).toContainText('db.execute("qryDeleteCommandes")');
    await expect(page.getByTestId('pw-convert-after')).toContainText('# web: was');
    // the module is published to `*`, as proposed: its query deletes data, so every account gets it only when the box is ticked
    await expect(page.getByTestId('pw-convert-open-all')).not.toBeChecked();
    await expect(page.getByTestId('pw-convert-who')).toHaveText(/^(Not published|Non publiée)/);
    await page.getByTestId('pw-convert-open-all').check();
    await expect(page.getByTestId('pw-convert-who')).toHaveText(/(every account|tous les comptes)$/);
    await page.getByTestId('pw-convert-apply').click();
    await expect(page.getByTestId('pw-report-sqlText-Util')).toHaveCount(0);
    await expect(page.getByTestId('pw-on-query-qryDeleteCommandes')).toBeChecked();
    await expect(page.getByTestId('pw-roles-query-qryDeleteCommandes')).toHaveValue('*');
    // no table is linked to a server: the constraints script says so
    await page.getByTestId('pw-constraints-open').click();
    await expect(page.getByTestId('pw-constraints-none')).toBeVisible();
    await page.getByTestId('pw-publish').click();
    await expect(page.getByTestId('modal')).toContainText('ventes-web.basecraftr');
    await page.getByTestId('modal-btn-ok').click();
  } finally {
    await app.close();
  }
  const { db } = openBaseFile(base, 'readOnly', '0.0.0');
  try {
    const mod = getObject(db, 'module', 'Util')!.definition as { source: string; exports: unknown[] };
    expect(mod.source).toContain('# web: was return db.execute("DELETE FROM Commandes WHERE Montant < 1")');
    expect(mod.source).toContain('return db.execute("qryDeleteCommandes")');
    expect(mod.exports).toEqual([{ name: 'purge', params: [] }]);
    expect(getObject(db, 'query', 'qryDeleteCommandes')!.definition).toMatchObject({ sql: 'DELETE FROM Commandes WHERE Montant < 1' });
  } finally { db.close(); }
});

// The report of many findings: grouped by object, the first groups open, the advice of a group whose findings all share it said once, long code kept to the dialog's width.
const NL = String.fromCharCode(10);

test('Publish for web: many findings, the first groups open, the shared advice said once, nothing wider than the dialog', async () => {
  const many = ['import os', 'import shutil', 'import glob', 'import tempfile', 'import zipfile', 'import pathlib'].join(NL) + NL;
  const mixed = ['import smtplib', 'import socket', 'import subprocess', 'def f():', '    return open("' + 'x'.repeat(400) + '.txt")'].join(NL) + NL;
  const base = seedBase('ventes', (db) => {
    seedSales(db);
    saveObject(db, 'module', 'AFiles', { formatVersion: '1.0', source: many, exports: [] } as never, null);
    saveObject(db, 'module', 'BMixed', { formatVersion: '1.0', source: mixed, exports: [] } as never, null);
  });
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_E2E_SAVE_PATH: join(dirname(base), 'ventes-web2.basecraftr') } });
  try {
    await expect(page.getByTestId('nav-item-Clients')).toBeVisible();
    await page.getByTestId('ribbon-tab-file').click();
    await page.getByTestId('bs-save-as').click();
    await page.getByTestId('saveas-web').click();
    await page.getByTestId('saveas-run').click();
    await expect(page.getByTestId('publish-web-dialog')).toBeVisible();
    await expect(page.getByTestId('pw-report-summary')).toHaveText(/ 10 .* 2 .* 0$/);
    // 10 findings in all: the first group (6) is open, the second (4) is folded, in the order of the Navigation Pane (by name)
    await expect(page.getByTestId('pw-group-toggle-AFiles')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('pw-group-toggle-BMixed')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('[data-testid^="pw-report-files-"]')).toHaveCount(6);
    await expect(page.getByTestId('pw-group-hint-AFiles')).toBeVisible();
    await page.getByTestId('pw-group-toggle-BMixed').click();
    await expect(page.getByTestId('pw-group-hint-BMixed')).toHaveCount(0);
    await expect(page.getByTestId('pw-report-network-BMixed')).toBeVisible();
    // the long excerpt is kept to the dialog: no horizontal overflow of the dialog
    const wide = await page.getByTestId('publish-web-dialog').evaluate((el) => { const m = el.closest('.modal') ?? el; return m.scrollWidth > m.clientWidth + 1 || el.scrollWidth > el.clientWidth + 21; });   // the sticky button row bleeds 20px past the inner block, up to the frame of the dialog
    expect(wide).toBe(false);
  } finally {
    await app.close();
  }
});

test('Publish for web: Convert all, every change shown first, what cannot be converted named, nothing published for an object that is not', async () => {
  const del = 'db.execute("DELETE FROM Commandes WHERE Montant < 1")';
  const base = seedBase('ventes', (db) => {
    seedSales(db);
    const module = (name: string, lines: string[]) => saveObject(db, 'module', name, { formatVersion: '1.0', source: lines.join(NL) + NL, exports: [] } as never, null);
    module('Purge', ['def a():', `    ${del}`, '', 'def b():', `    ${del}`, '    db.execute("DELETE FROM")']);
    module('Secret', ['def c():', '    db.execute("DELETE FROM Clients")']);
    saveObject(db, 'macro', 'MPurge', { formatVersion: '1.0', items: [{ k: 'action', action: 'RunSQL', args: { SQLStatement: 'DELETE FROM Commandes WHERE Montant < 1' } }] } as never, null);
  });
  const { app, page } = await launchApp({ args: [base] });
  try {
    await page.getByTestId('ribbon-tab-file').click();
    await page.getByTestId('bs-save-as').click();
    await page.getByTestId('saveas-web').click();
    await page.getByTestId('saveas-run').click();
    await page.getByTestId('pw-on-module-Secret').uncheck();
    await page.getByTestId('pw-roles-module-Purge').fill('stock');
    await page.getByTestId('pw-roles-macro-MPurge').fill('boss');
    await page.getByTestId('pw-convert-all').click();
    const preview = page.getByTestId('pw-convert-preview');
    await expect(preview).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId('pw-convert-apply')).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId('pw-convert-count')).toHaveText(/ 4 .* 2$/); // four places, two queries
    await expect(preview.locator('details')).toHaveCount(4);
    await expect(page.getByTestId('pw-convert-skipped')).toContainText('DELETE FROM');
    const who = (text: string) => preview.locator('details').filter({ hasText: text }).first().getByTestId('pw-convert-who');
    await expect(who('Purge')).toContainText('stock, boss');
    await expect(page.getByTestId('pw-convert-open')).toHaveCount(0);
    await expect(who('Secret')).toHaveText(/^(Not published|Non publiée)/);
    // a query that changes data, open to every account: named above the list, whatever is folded
    await page.getByTestId('pw-convert-cancel').click();
    await page.getByTestId('pw-roles-macro-MPurge').fill('*');
    await page.getByTestId('pw-convert-all').click();
    await expect(page.getByTestId('pw-convert-open')).toHaveText(/qryDeleteCommandes$/);
    await expect(who('Purge')).toHaveText(/: stock$/); // unticked: the role that is named, not every account
    await page.getByTestId('pw-convert-open-all').check();
    await expect(who('Purge')).toHaveText(/(every account|tous les comptes)$/);
    await page.getByTestId('pw-convert-cancel').click();
    await page.getByTestId('pw-roles-macro-MPurge').fill('boss');
    await page.getByTestId('pw-convert-all').click();
    await page.getByTestId('pw-convert-apply').click();
    await expect(preview).toHaveCount(0);
    await expect(page.getByTestId('pw-convert-all')).toHaveCount(0);
    await expect(page.getByTestId('pw-report').locator(':focus')).toHaveCount(1); // the button that had the focus is gone: the keyboard stays in the report
    await expect(page.getByTestId('pw-on-query-qryDeleteCommandes')).toBeChecked();
    await expect(page.getByTestId('pw-roles-query-qryDeleteCommandes')).toHaveValue('stock, boss');
    await expect(page.getByTestId('pw-on-query-qryDeleteClients')).not.toBeChecked();
    // published after all, the module runs a query that nobody may run: the report says it
    await page.getByTestId('pw-on-module-Secret').check();
    await expect(page.getByTestId('pw-report-notPublished-Secret')).toBeVisible();
    // Add what is required does not open it to every account either: it goes to a role, or stays named
    await page.getByTestId('pw-on-query-qryDeleteCommandes').uncheck();
    await page.getByTestId('pw-roles-macro-MPurge').fill('*');
    await page.getByTestId('pw-closure').click();
    await expect(page.getByTestId('pw-on-query-qryDeleteCommandes')).not.toBeChecked();
    await expect(page.getByTestId('pw-issue-error-needsAction-MPurge')).toContainText('qryDeleteCommandes');
    await page.getByTestId('pw-roles-macro-MPurge').fill('boss');
    await page.getByTestId('pw-closure').click();
    await expect(page.getByTestId('pw-roles-query-qryDeleteCommandes')).toHaveValue('boss');
    await expect(page.getByTestId('pw-issue-error-needsAction-MPurge')).toHaveCount(0);
    await page.getByTestId('pw-cancel').click();
  } finally {
    await app.close();
  }
  const { db } = openBaseFile(base, 'readOnly', '0.0.0');
  try {
    const source = (name: string) => (getObject(db, 'module', name)!.definition as { source: string }).source.split(NL).filter((l) => !l.includes('# web: was'));
    expect(source('Purge')).toEqual(['def a():', '    db.execute("qryDeleteCommandes")', '', 'def b():', '    db.execute("qryDeleteCommandes")', '    db.execute("DELETE FROM")', '']);
    expect(source('Secret')).toEqual(['def c():', '    db.execute("qryDeleteClients")', '']);
    expect((getObject(db, 'macro', 'MPurge')!.definition as { items: { action?: string }[] }).items.map((i) => i.action)).toEqual([undefined, 'OpenQuery']);
  } finally { db.close(); }
});

test('Publish for web: a conversion that stops says why and can be started again; keys pressed while it writes stay in its dialog', async () => {
  const base = seedBase('ventes', (db) => {
    seedSales(db);
    const source = ['def a():', '    db.execute("DELETE FROM Commandes")', '    db.execute("DELETE FROM Clients")'].join(NL) + NL;
    saveObject(db, 'module', 'Two', { formatVersion: '1.0', source, exports: [] } as never, null);
    saveObject(db, 'module', 'Many', { formatVersion: '1.0', source: Array.from({ length: 120 }, (_, i) => `db.execute("DELETE FROM Commandes WHERE Montant < ${i}")`).join(NL) + NL, exports: [] } as never, null);
  });
  const { app, page } = await launchApp({ args: [base] });
  try {
    await page.getByTestId('ribbon-tab-file').click();
    await page.getByTestId('bs-save-as').click();
    await page.getByTestId('saveas-web').click();
    await page.getByTestId('saveas-run').click();
    await page.getByTestId('pw-title').fill('My title');
    await page.getByTestId('pw-convert-all').click();
    await expect(page.getByTestId('pw-convert-open')).toContainText('(+114)'); // 122 queries: the first ones are named
    // another user takes a name the plan chose
    await page.evaluate("window.basecraft.objects.save('query', 'qryDeleteClients', { formatVersion: '1.0', sql: 'SELECT * FROM Commandes' }, null)");
    await page.getByTestId('pw-convert-apply').click();
    await expect(page.getByTestId('pw-convert-error')).toContainText(/qryDeleteClients: .*(already|déjà)/, { timeout: 30_000 }); // 122 saves, about 5 s
    await expect(page.getByTestId('pw-convert-apply')).toHaveCount(0);
    await page.getByTestId('pw-convert-cancel').click();
    // again, from the list as it is now: a double click, then Escape while it writes
    await page.getByTestId('pw-convert-all').click();
    await expect(page.getByTestId('pw-convert-open-all')).not.toBeChecked(); // asked each time
    await page.getByTestId('pw-convert-apply').dblclick();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('publish-web-dialog')).toBeVisible();
    await expect(page.getByTestId('pw-convert-preview')).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByTestId('pw-title')).toHaveValue('My title');
    await expect(page.locator('[data-testid^="pw-convert-"]')).toHaveCount(0); // nothing left to convert
    await expect(page.locator('input[data-testid^="pw-on-query-qryDelete"]:checked')).toHaveCount(0); // and no query that deletes data was opened
    await page.getByTestId('pw-cancel').click();
  } finally {
    await app.close();
  }
  const { db } = openBaseFile(base, 'readOnly', '0.0.0');
  try {
    // each call runs the query that holds the SQL it had, also those made before the conversion stopped
    for (const name of ['Two', 'Many']) {
      const lines = (getObject(db, 'module', name)!.definition as { source: string }).source.split(NL);
      const calls = lines.flatMap((l, n) => (/^\s*db\.execute/.test(l) ? [{ was: /\("(.*)"\)/.exec(lines[n - 1]!)![1], runs: /\("(.*)"\)/.exec(l)![1]! }] : []));
      expect(calls).toHaveLength(name === 'Two' ? 2 : 120);
      for (const c of calls) expect(getObject(db, 'query', c.runs)!.definition).toMatchObject({ sql: c.was });
    }
    expect(getObject(db, 'query', 'qryDeleteClients')!.definition).toMatchObject({ sql: 'SELECT * FROM Commandes' }); // the other user's
  } finally { db.close(); }
});
