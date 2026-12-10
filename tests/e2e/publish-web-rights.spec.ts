import { test, expect } from '@playwright/test';
import { dirname, join } from 'node:path';
import { saveObject } from '../../src/main/db/objects';
import { peekWebApp } from '../../src/main/db/web-app';
import { seedSales } from '../../src/main/query/test-db';
import { launchApp, seedBase } from './helpers';

// M25 and web-V01: the rights by table and form in Publish for web, what "As the forms allow" proposes (shown before it is accepted), the roles Add what is required gives,
// the tables wider than needed and their narrowing. Pictures when BASECRAFT_SHOTS names a folder.
const ctl = (name: string, props: Record<string, unknown> = {}) => ({ kind: 'textBox', name, left: 1701, top: 100, width: 2268, height: 340, props: { ControlSource: name, ...props } });
const form = (table: string, controls: object[], props: Record<string, unknown> = {}) => ({ formatVersion: '1.0', recordSource: { kind: 'table', name: table }, props, sections: [{ kind: 'detail', height: 800, props: {}, controls }] });

test('Publish for web: read only by default, the rights proposed from the forms, the roles of what is required, what is wider is narrowed', async () => {
  const base = seedBase('rights', (db) => {
    seedSales(db);
    saveObject(db, 'form', 'FClients', form('Clients', [ctl('Nom'), ctl('Ville', { Locked: true })], { AllowDeletions: false }) as never, null);
    saveObject(db, 'form', 'FCommandes', form('Commandes', [ctl('Client')]) as never, null);
  });
  const out = join(dirname(base), 'rights-web.basecraftr');
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_E2E_SAVE_PATH: out, BASECRAFT_REGION: process.env.BASECRAFT_SHOTS ? (process.env.BASECRAFT_SHOTS_REGION ?? 'fr-FR') : 'en-US' } });
  const shot = async (n: string) => { if (process.env.BASECRAFT_SHOTS) await page.screenshot({ path: join(process.env.BASECRAFT_SHOTS, `${n}.png`) }); };
  try {
    if (process.env.BASECRAFT_SHOTS) await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]!; w.setContentSize(1366, 768); });
    await page.getByTestId('ribbon-tab-file').click();
    await page.getByTestId('bs-save-as').click();
    await page.getByTestId('saveas-web').click();
    await page.getByTestId('saveas-run').click();
    await expect(page.getByTestId('publish-web-dialog')).toBeVisible();
    // read only until more is ticked
    for (const r of ['add', 'change', 'delete']) await expect(page.getByTestId(`pw-${r}-Clients`)).not.toBeChecked();
    await expect(page.getByTestId('pw-right-FClients-add')).not.toBeChecked();
    await expect(page.getByTestId('pw-where')).toBeVisible();
    await page.getByTestId('pw-asforms').click();
    await expect(page.getByTestId('pw-proposal')).toBeVisible();
    await expect(page.getByTestId('pw-add-Clients')).not.toBeChecked();   // nothing changed before it is accepted
    await shot('1-proposal');
    await page.getByTestId('pw-proposal-accept').click();
    // FClients: Allow Additions, Allow Edits (Nom is not locked), no deletions; its table follows, with the column its unlocked control writes
    await expect(page.getByTestId('pw-right-FClients-add')).toBeChecked();
    await expect(page.getByTestId('pw-right-FClients-edit')).toBeChecked();
    await expect(page.getByTestId('pw-right-FClients-delete')).not.toBeChecked();
    await expect(page.getByTestId('pw-add-Clients')).toBeChecked();
    await expect(page.getByTestId('pw-delete-Clients')).not.toBeChecked();
    await page.getByTestId('pw-cols-Clients').click();
    await expect(page.getByTestId('pw-col-Clients-Nom')).toBeChecked();
    await expect(page.getByTestId('pw-col-Clients-Ville')).not.toBeChecked();
    await shot('2-rights');
    // Add what is required: the roles of the objects that need the table, not those of everything
    await page.getByTestId('pw-roles-form-FCommandes').fill('managers');
    await page.getByTestId('pw-on-table-Commandes').uncheck();
    await page.getByTestId('pw-closure').click();
    await expect(page.getByTestId('pw-roles-table-Commandes')).toHaveValue('managers');
    await expect(page.getByTestId('pw-roles-table-Clients')).toHaveValue('*');
    // wider than needed: shown, and narrowed on request
    await page.getByTestId('pw-roles-table-Commandes').fill('*');
    await expect(page.getByTestId('pw-wider')).toContainText('Commandes');
    await shot('3-wider');
    await page.getByTestId('pw-narrow').click();
    await expect(page.getByTestId('pw-roles-table-Commandes')).toHaveValue('managers');
    await expect(page.getByTestId('pw-wider')).toHaveCount(0);
    await expect(page.getByTestId('pw-issue-warning-writeBeyondRead-Commandes')).toBeVisible();
    if (process.env.BASECRAFT_SHOTS) {   // a right ticked while nobody may read: no right, and why (picture only)
      await page.getByTestId('pw-roles-table-Clients').fill('');
      await page.getByTestId('pw-add-Clients').uncheck();
      await page.getByTestId('pw-add-Clients').click();
      await expect(page.getByTestId('pw-noreader')).toBeVisible();
      await shot('4-noreader');
      await page.getByTestId('pw-roles-table-Clients').fill('*');
      await page.getByTestId('pw-add-Clients').check();
    }
    await page.getByTestId('pw-publish').click();
    await page.getByTestId('modal-btn-ok').click();
  } finally { await app.close(); }
  const w = peekWebApp(out)!;
  expect(w.version).toBe(2);
  expect(w.tables.find((t) => t.name === 'Clients')).toMatchObject({ read: ['*'], insert: ['*'], update: ['*'], delete: [], writeColumns: ['Nom'] });
  expect(w.tables.find((t) => t.name === 'Commandes')).toMatchObject({ read: ['managers'], insert: ['*'], update: ['*'], delete: ['*'] });   // the proposal gave the write roles of the form before its roles were narrowed: the dialog warned (writeBeyondRead)
  expect(w.forms.find((f) => f.name === 'FClients')!.rights).toEqual({ edit: true, add: true, delete: false });
});
