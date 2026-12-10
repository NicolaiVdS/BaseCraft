import { expect, test, type Page } from '@playwright/test';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import pg from 'pg';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from '../../src/main/db/file-format';
import { saveObject } from '../../src/main/db/objects';
import { createTable } from '../../src/main/db/schema';
import { saveRelation } from '../../src/main/db/relations';
import { localeInfo } from '../../src/shared/locale-format';
import { saveWebApp } from '../../src/main/db/web-app';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { f, t } from '../../src/shared/test-fixtures';
import { emptyWebApp, type WebApp } from '../../src/shared/web-app';

// Multivalued controls in a browser (0.9.1): the values live in a table of their own, read and written by the same served calls as any table, under the form's rights.
// Local tables only: no PostgreSQL. The server runs with the shared development token.
const TOKEN = 'multi-values-token-0123456789';
const MV = { table: 'Clients_Couleurs', keys: [{ parent: 'N°', child: 'N°' }], value: 'Couleurs' };
const box = (kind: ControlDef['kind'], name: string, top: number, props: Record<string, unknown>): ControlDef => ({ kind, name, left: 1701, top, width: 2268, height: 340, props });
const doc: DesignDoc = { formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: { Width: 9072 },
  sections: [{ kind: 'detail', height: 1600, props: {}, controls: [box('textBox', 'Nom', 100, { ControlSource: 'Nom', TabIndex: 0 }),
    box('comboBox', 'Couleurs', 600, { MultiValues: MV, RowSourceType: 'valueList', RowSource: 'a;b;c;d;e', TabIndex: 1 })] }] };

let dir: string;
let proc: ChildProcess | undefined;
const stop = async () => { if (proc && proc.exitCode === null) { proc.kill(); await new Promise((r) => proc!.once('exit', r)); } proc = undefined; };
test.afterEach(async () => { await stop(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

/** A published base (the form's rights and the tables' roles as given) served on a free port; returns its address. */
async function serve(app: (w: WebApp) => WebApp, marked = false, queries: Record<string, string> = {}): Promise<{ url: string; log: string[]; exit: Promise<number | null> }> {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'bcweb-mv-')));
  const base = join(dir, 'mv.basecraftr');
  createBaseFile(base, '0.0.0');
  const db = openBaseFile(base, 'write', '0.0.0').db;
  createTable(db, t('Clients', [f('N°', 'autoNumber', { primaryKey: true }), f('Nom', 'shortText', { size: 50 })]));
  createTable(db, { ...t('Clients_Couleurs', [f('N°', 'number', { numberSize: 'longInteger', primaryKey: true }), f('Couleurs', 'shortText', { size: 50, primaryKey: true })]),
    ...(marked ? { extra: { accessMultivalue: { table: 'Clients', field: 'Couleurs', after: 'Nom' } } } : {}) });
  if (marked) saveRelation(db, { name: 'R', parentTable: 'Clients', parentFields: ['N°'], childTable: 'Clients_Couleurs', childFields: ['N°'], enforce: true, cascadeUpdate: true, cascadeDelete: true, joinType: 1 } as never, null, localeInfo('en-US'));
  db.exec("INSERT INTO Clients (Nom) VALUES ('Client 1'), ('Client 2'); INSERT INTO Clients_Couleurs VALUES (1, 'b'), (1, 'd'), (2, 'a')");
  saveObject(db, 'form', 'Clients', doc, null);
  for (const [name, sql] of Object.entries(queries)) saveObject(db, 'query', name, { formatVersion: '1.0', sql }, null);
  saveWebApp(db, app({ ...emptyWebApp(), title: 'MV', startForm: 'Clients' }));
  db.close();
  const log: string[] = [];
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  proc = spawn(process.execPath, ['out-web/server/main.mjs', '--base', base, '--port', '0', '--dev', 'true', '--token', TOKEN, '--audit', join(dir, 'audit.log')], { env });
  const exit = new Promise<number | null>((r) => proc!.once('exit', r));
  const url = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`the server did not start: ${log.join('')}`)), 30000);
    proc!.stdout!.on('data', (d: Buffer) => { log.push(String(d)); const m = /http:\/\/[^\s/]+:\d+\//.exec(String(d)); if (m) { clearTimeout(timer); resolve(m[0]); } });
    proc!.stderr!.on('data', (d: Buffer) => log.push(String(d)));
    proc!.once('exit', () => { clearTimeout(timer); resolve(''); });
  });
  return { url, log, exit };
}
const values = (k: number) => {
  const db = new DatabaseSync(join(dir, 'mv.basecraftr'), { readOnly: true, timeout: 5000 });
  try { return (db.prepare('SELECT Couleurs FROM Clients_Couleurs WHERE "N°" = ? ORDER BY Couleurs').all(k) as { Couleurs: string }[]).map((r) => r.Couleurs); } finally { db.close(); }
};
const rights = (add: boolean, del: boolean) => (w: WebApp): WebApp => ({ ...w, forms: [{ name: 'Clients', roles: ['*'], rights: { edit: true, add, delete: del } }],
  tables: [{ name: 'Clients', read: ['*'], insert: ['*'], update: ['*'], delete: ['*'] }, { name: 'Clients_Couleurs', read: ['*'], insert: ['*'], update: ['*'], delete: ['*'] }] });
const openForm = async (page: Page, url: string) => {
  await page.goto(`${url}?token=${TOKEN}`);
  await page.getByTestId('nav-item-form-Clients').dblclick();
  await expect(page.getByTestId('form-run').first()).toBeVisible();
};

test('a local table is readable on the web, never writable: the combo box shows its values, its list opens with the boxes disabled, nothing is written', async ({ page }) => {
  const { url } = await serve(rights(true, true));
  await openForm(page, url);
  await expect(page.getByTestId('form-ctl-Couleurs')).toHaveValue('b; d');
  await page.getByTestId('form-ctl-Couleurs-toggle').click();
  await expect(page.getByTestId('form-multi-option-Couleurs-1')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('form-multi-list-Couleurs')).toHaveAttribute('aria-readonly', 'true');
  await expect(page.getByTestId('form-multi-ok-Couleurs')).toBeDisabled();
  await page.getByTestId('form-multi-option-Couleurs-4').click();   // a click ticks nothing
  await expect(page.getByTestId('form-multi-option-Couleurs-4')).toHaveAttribute('aria-selected', 'false');
  await page.screenshot({ path: process.env.MV_SHOTS ? (mkdirSync(process.env.MV_SHOTS, { recursive: true }), join(process.env.MV_SHOTS, 'web.png')) : join(dir, 'web.png') });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('form-multi-list-Couleurs')).toHaveCount(0);
  await expect(page.getByTestId('form-ctl-Couleurs')).toHaveValue('b; d');
  expect(values(1)).toEqual(['b', 'd']);
});

test('the datasheet of the parent table draws the column in a browser, read-only, and not for an account that may not read the values', async ({ page }) => {
  const open = (w: WebApp): WebApp => ({ ...w, tables: [{ name: 'Clients', read: ['*'], insert: [], update: [], delete: [] }, { name: 'Clients_Couleurs', read: ['*'], insert: [], update: [], delete: [] }] });
  const { url } = await serve((w) => open(rights(true, true)(w)), true);
  await page.goto(`${url}?token=${TOKEN}`);
  await page.getByTestId('nav-item-Clients').dblclick();
  await expect(page.getByTestId('glide-cell-3-0')).toHaveText('b; d');   // N°, Nom, Couleurs
  await expect(page.getByTestId('glide-cell-3-0')).toHaveAttribute('aria-readonly', 'true');
  await expect(page.getByTestId('glide-cell-3-1')).toHaveText('a');
  await stop();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  // the values table is not readable by this account (not published for it): the column is not drawn, the name of that table not given away
  const second = await serve((w) => ({ ...open(rights(true, true)(w)), tables: [{ name: 'Clients', read: ['*'], insert: [], update: [], delete: [] }, { name: 'Clients_Couleurs', read: ['nobody'], insert: [], update: [], delete: [] }] }), true);
  await page.goto(`${second.url}?token=${TOKEN}`);
  await page.getByTestId('nav-item-Clients').dblclick();
  await expect(page.getByTestId('glide-cell-2-0')).toHaveText('Client 1');
  await expect(page.getByTestId('glide-cell-3-0')).toHaveCount(0);
});

test('a published query shows the multivalued column and its Value in a browser, the values of a table that account may not read too (the query keeps its designer power); the table itself stays unknown', async ({ page }) => {
  const queries = { QClients: 'SELECT Nom, Couleurs FROM Clients ORDER BY Nom', QValue: "SELECT Nom FROM Clients WHERE Couleurs.Value = 'a'" };
  const app = (w: WebApp): WebApp => ({ ...rights(true, true)(w), tables: [{ name: 'Clients', read: ['*'], insert: [], update: [], delete: [] }, { name: 'Clients_Couleurs', read: ['nobody'], insert: [], update: [], delete: [] }],
    queries: Object.keys(queries).map((name) => ({ name, roles: ['*'], kind: 'select' as const })) });
  const { url } = await serve(app, true, queries);
  await page.goto(`${url}?token=${TOKEN}`);
  await page.getByTestId('nav-item-query-QClients').dblclick();
  await expect(page.getByTestId('glide-cell-1-0')).toHaveText('Client 1');
  await expect(page.getByTestId('glide-cell-2-0')).toHaveText('b; d');
  await expect(page.getByTestId('glide-cell-2-1')).toHaveText('a');
  await expect(page.getByTestId('glide-cell-2-0')).toHaveAttribute('aria-readonly', 'true');   // a local table is never written from a browser
  await page.getByTestId('nav-item-query-QValue').dblclick();
  await expect(page.getByTestId('glide-cell-1-0').filter({ hasText: 'Client 2' })).toHaveCount(1);
  // the table of values is not one this account may name
  const answer = await page.evaluate(async () => { try { await (window as unknown as { basecraft: { rows: { page(t: string, r: unknown): Promise<unknown> } } }).basecraft.rows.page('Clients_Couleurs', { offset: 0, limit: 5 }); return 'read'; } catch (e) { return String((e as Error).message); } });
  expect(answer).toMatch(/notFound/);
});

test('the server does not start when the table of the values is not published', async () => {
  const { log, exit } = await serve((w) => ({ ...rights(true, true)(w), tables: [{ name: 'Clients', read: ['*'], insert: ['*'], update: ['*'], delete: ['*'] }] }));
  expect(await exit).toBe(2);
  expect(log.join('')).toMatch(/Clients_Couleurs/);
});

// ---- a form with the Edit right only, on tables of a server (the only tables a browser writes): the values are inserted and deleted with the record ----
const PG_URL = process.env.BASECRAFT_WEB_PG_URL ?? 'postgres://postgres:g1web@127.0.0.1:15441/postgres';
const pgClient = () => { const u = new URL(PG_URL); return new pg.Client({ host: u.hostname, port: Number(u.port), database: u.pathname.slice(1), user: decodeURIComponent(u.username), password: decodeURIComponent(u.password), ssl: false }); };
const pgValues = async (k: number) => { const c = pgClient(); await c.connect(); try { return (await c.query('SELECT couleur FROM mv_couleurs WHERE id = $1 ORDER BY couleur', [k])).rows.map((r) => r.couleur as string); } finally { await c.end(); } };

async function servePg(rights: 'edit' | 'add' | 'none'): Promise<string> {
  const c = pgClient();
  await c.connect().catch((e) => { throw new Error(`no PostgreSQL at ${PG_URL} (BASECRAFT_WEB_PG_URL): ${e.message}`); });
  await c.end();
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'bcweb-mvpg-')));
  const u = new URL(PG_URL);
  const env: NodeJS.ProcessEnv = { ...process.env, BASECRAFT_WEB_PG_URL: PG_URL, BASECRAFT_WEB_DB_USER: decodeURIComponent(u.username), BASECRAFT_WEB_DB_PASSWORD: decodeURIComponent(u.password) };
  delete env.ELECTRON_RUN_AS_NODE;
  execFileSync(process.execPath, ['scripts/run-ts.mjs', 'tests/e2e-web/make-mv-base.ts', dir, rights], { env, stdio: 'inherit' });
  proc = spawn(process.execPath, ['out-web/server/main.mjs', '--base', join(dir, 'mv.basecraftr'), '--port', '0', '--dev', 'true', '--token', TOKEN], { env });
  const log: string[] = [];
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`the server did not start: ${log.join('')}`)), 30000);
    proc!.stdout!.on('data', (d: Buffer) => { log.push(String(d)); const m = /http:\/\/[^\s/]+:\d+\//.exec(String(d)); if (m) { clearTimeout(timer); resolve(m[0]); } });
    proc!.stderr!.on('data', (d: Buffer) => log.push(String(d)));
    proc!.once('exit', () => { clearTimeout(timer); reject(new Error(`the server ended: ${log.join('')}`)); });
  });
}
const openMv = async (page: Page, url: string) => {
  await page.goto(`${url}?token=${TOKEN}`);
  await page.getByTestId('nav-item-form-F_Mv').dblclick();
  await expect(page.getByTestId('form-run').first()).toBeVisible();
  await expect(page.getByTestId('form-ctl-Couleurs')).toHaveValue('b; d');
};

test('a form with the Edit right only: a browser ticks a value and unticks another, both written with the record (insert and delete follow the form\'s Edit right)', async ({ page }) => {
  test.setTimeout(240_000);
  const url = await servePg('edit');
  await openMv(page, url);
  await page.getByTestId('form-ctl-Couleurs-toggle').click();
  await page.getByTestId('form-multi-option-Couleurs-4').click();   // e
  await page.getByTestId('form-multi-option-Couleurs-1').click();   // not b
  await page.getByTestId('form-multi-ok-Couleurs').click();
  await page.keyboard.press('Control+s');
  await expect.poll(() => pgValues(1), { timeout: 15000 }).toEqual(['d', 'e']);
  await expect(page.getByTestId('form-ctl-Couleurs')).toHaveValue('d; e');
});

test('a form with neither the Edit nor the Add right opens the list read-only, and a direct call to insert a value is refused; nothing is written', async ({ page }) => {
  test.setTimeout(240_000);
  let url = await servePg('none');
  await openMv(page, url);
  await page.getByTestId('form-ctl-Couleurs-toggle').click();
  await expect(page.getByTestId('form-multi-list-Couleurs')).toHaveAttribute('aria-readonly', 'true');
  await expect(page.getByTestId('form-multi-ok-Couleurs')).toBeDisabled();
  expect(await pgValues(1)).toEqual(['b', 'd']);
  await stop();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  // a direct call to insert or delete a value is refused as well
  url = await servePg('none');
  await page.goto(`${url}?token=${TOKEN}`);
  await expect(page.getByTestId('nav-item-form-F_Mv')).toBeVisible({ timeout: 20000 });
  const call = (m: string, ...a: unknown[]) => page.evaluate(([m2, a2]) => (window as any).basecraft.rows[m2 as string](...(a2 as unknown[])).then(() => 'ok', (e: Error) => e.message), [m, a] as const);
  expect(await call('insert', 'mv_couleurs', { id: 2, couleur: 'x' })).toContain('rights');
  expect(await pgValues(2)).toEqual(['a']);
});
