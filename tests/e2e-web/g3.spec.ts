import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';

// G3: data entry end to end in a real Chromium, on a live PostgreSQL 16: forms, datasheets, subforms, combos, Python event code, action queries, write conflicts between two
// browsers, push refresh, row-level security on writes (two database logins), the whitelist's rights, uploads and downloads. Database accounts: the database decides the rows.
const PG_URL = process.env.BASECRAFT_WEB_PG_URL_G3 ?? 'postgres://postgres:g3admin@127.0.0.1:15443/postgres';
const pgConfig = () => { const u = new URL(PG_URL); return { host: u.hostname, port: Number(u.port), database: u.pathname.slice(1), user: decodeURIComponent(u.username), password: decodeURIComponent(u.password), ssl: false }; };
type Win = { basecraft: Record<string, Record<string, (...a: unknown[]) => Promise<unknown>>> };
type Started = { proc: ChildProcess; url: string; log: string[] };

let dir: string;
const started: Started[] = [];

async function startServer(args: string[], env: NodeJS.ProcessEnv): Promise<Started> {
  const log: string[] = [];
  const proc = spawn(process.execPath, ['out-web/server/main.mjs', '--base', join(dir, 'g3.basecraftr'), '--port', '0', '--python', 'build/python', '--audit', join(dir, `audit-${started.length}.log`), '--refresh', '300', ...args], { env: { ...process.env, ...env } });
  const url = await new Promise<string>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`the server did not start: ${log.join('')}`)), 30000);
    proc.stdout!.on('data', (d: Buffer) => { log.push(String(d)); const m = /http:\/\/[^\s/]+:\d+\//.exec(String(d)); if (m) { clearTimeout(t); resolve(m[0]); } });
    proc.stderr!.on('data', (d: Buffer) => log.push(String(d)));
    proc.on('exit', (code) => reject(new Error(`the server ended (${code}): ${log.join('')}`)));
  });
  const s = { proc, url, log };
  started.push(s);
  return s;
}

test.beforeAll(async () => {
  test.setTimeout(300_000);
  const c = new pg.Client(pgConfig());
  await c.connect().catch((e) => { throw new Error(`no PostgreSQL at ${PG_URL} (BASECRAFT_WEB_PG_URL_G3): ${e.message}`); });
  await c.end();
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'bcweb-g3-')));
  const env: NodeJS.ProcessEnv = { ...process.env, BASECRAFT_WEB_PG_URL: PG_URL };
  delete env.ELECTRON_RUN_AS_NODE;
  execFileSync(process.execPath, ['scripts/run-ts.mjs', 'tests/e2e-web/make-g3-base.ts', dir], { env, stdio: 'inherit' });
  const users = join(dir, 'users.json');
  execFileSync(process.execPath, ['out-web/server/main.mjs', 'user', 'add', '--name', 'clerk', '--roles', 'staff', '--users', users], { env: { ...env, BASECRAFT_WEB_AUDIT: join(dir, 'admin-audit.log'), BASECRAFT_WEB_NEW_PASSWORD: 'clerk long password' } });
  await startServer(['--auth', 'database', '--users', users], {});
  await startServer(['--auth', 'app', '--users', users], { BASECRAFT_WEB_DB_USER: 'g3_svc', BASECRAFT_WEB_DB_PASSWORD: 'g3_svc-pw' });
});
test.afterAll(async () => {
  for (const s of started) if (s.proc.exitCode === null) { s.proc.kill(); await new Promise((r) => s.proc.once('exit', r)); }
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  const c = new pg.Client(pgConfig());
  await c.connect(); await c.query('DROP TABLE IF EXISTS g3_orders, g3_clients, g3_cities, g3_log'); await c.end();
});

const dbUrl = () => started[0]!.url, appUrl = () => started[1]!.url;
const sql = async <T = Record<string, unknown>>(q: string, args: unknown[] = []): Promise<T[]> => {
  const c = new pg.Client(pgConfig());
  await c.connect();
  try { return (await c.query(q, args)).rows as T[]; } finally { await c.end(); }
};
const signIn = async (page: Page, url: string, user: string, password: string) => {
  await page.goto(url);
  await expect(page).toHaveURL(/\/login$/);
  await page.fill('#u', user); await page.fill('#p', password);
  await page.click('#b');
};
const val = (page: Page, group: string, method: string, ...args: unknown[]) =>
  page.evaluate(([g, m, a]) => (window as unknown as Win).basecraft[g as string]![m as string]!(...(a as unknown[])).then((v) => ({ ok: v }), (e: Error) => ({ err: e.message })), [group, method, args] as const);
const as = async (browser: Browser, url: string, user: string, password: string, locale = 'en-US') => {
  const page = await (await browser.newContext({ acceptDownloads: true, locale, permissions: ['clipboard-read', 'clipboard-write'] })).newPage();
  await signIn(page, url, user, password);
  await expect(page.getByTestId('nav-item-form-F_Clients')).toBeVisible({ timeout: 30000 });
  return page;
};
/** The main form's own element (a subform inside it repeats the test ids; the outer comes first). */
const main = (page: Page, id: string): Locator => (id === 'nav-record-count' ? page.getByTestId(id).last() : page.getByTestId(id).first());
const openForm = async (page: Page, name = 'F_Clients') => { await page.getByTestId(`nav-item-form-${name}`).dblclick(); await expect(main(page, 'form-run')).toBeVisible(); };

/** The data of every test starts the same (the admin login owns the tables: row-level security does not apply to it). */
test.beforeEach(async () => {
  await sql(`TRUNCATE g3_orders, g3_log RESTART IDENTITY; DELETE FROM g3_clients; ALTER SEQUENCE g3_clients_id_seq RESTART WITH 1;
    INSERT INTO g3_clients (nom, ville, owner) VALUES ('Dupont','Lyon','g3_alice'),('Martin','Brest','g3_alice'),('Durand','Nantes','g3_bob');
    INSERT INTO g3_orders (client_id, produit, qte, prix) VALUES (1,'Pommes',3,1.50),(1,'Poires',5,2.25),(2,'Kiwis',1,0.80);`);
});

test('a form edits, inserts and deletes records of the server table in the browser; the database holds them', async ({ browser }) => {
  const alice = await as(browser, dbUrl(), 'g3_alice', 'g3_alice-pw');
  await openForm(alice);
  await expect(main(alice, 'nav-record-count')).toHaveText('2'); // alice's two rows: the select policy is the database's
  // edit the first record
  await expect(main(alice, 'form-ctl-nom')).toHaveValue('Dupont');
  await main(alice, 'form-ctl-nom').fill('Dupont SA');
  await alice.getByTestId('ribbon-tab-home').click();
  await alice.getByTestId('cmd-save').click();
  await expect.poll(async () => (await sql<{ nom: string }>('SELECT nom FROM g3_clients WHERE id = 1'))[0]?.nom).toBe('Dupont SA');
  // a new record: the database's default owner is the login's (the policy checks it)
  await alice.getByTestId('cmd-newRecord').click();
  await main(alice, 'form-ctl-nom').fill('Nouveau');
  await alice.getByTestId('cmd-save').click();
  await expect.poll(async () => (await sql<{ owner: string }>("SELECT owner FROM g3_clients WHERE nom = 'Nouveau'"))[0]?.owner).toBe('g3_alice');
  await expect(main(alice, 'nav-record-count')).toHaveText('3');
  // delete it
  await alice.getByTestId('cmd-deleteRecord').click();
  await alice.getByTestId('modal-btn-yes').click();
  await expect.poll(async () => (await sql("SELECT 1 FROM g3_clients WHERE nom = 'Nouveau'")).length).toBe(0);
  await expect(main(alice, 'nav-record-count')).toHaveText('2');
  await alice.context().close();
});

test('a subform adds an order under its client (the link fields), a combo lists the cities and sets the field', async ({ browser }) => {
  const alice = await as(browser, dbUrl(), 'g3_alice', 'g3_alice-pw');
  await openForm(alice);
  const sub = alice.getByTestId('form-ctl-Lignes');
  await expect(sub.getByTestId('nav-record-count')).toHaveText('2');
  await alice.getByTestId('form-ctl-ville-toggle').click();
  await expect(alice.getByRole('option')).toHaveText(['Lyon', 'Paris', 'Pau']); // the combo's rows come from the server table g3_cities
  await alice.getByRole('option', { name: 'Paris' }).click();
  await alice.getByTestId('ribbon-tab-home').click();
  await alice.getByTestId('cmd-save').click();
  await expect.poll(async () => (await sql<{ ville: string }>('SELECT ville FROM g3_clients WHERE id = 1'))[0]?.ville).toBe('Paris');
  await sub.getByTestId('nav-new').click();
  await sub.getByTestId('form-ctl-produit').fill('Fraises');
  await sub.getByTestId('form-ctl-qte').fill('7');
  await alice.getByTestId('cmd-save').click();
  await expect.poll(async () => (await sql<{ client_id: number; qte: number }>("SELECT client_id, qte FROM g3_orders WHERE produit = 'Fraises'"))[0]).toEqual({ client_id: 1, qte: 7 });
  await expect(sub.getByTestId('nav-record-count')).toHaveText('3');
  await alice.context().close();
});

test('two browsers on one record: the second save is a Write Conflict (drop keeps the other value, save overwrites); the first one is pushed to the other page', async ({ browser }) => {
  const a = await as(browser, dbUrl(), 'g3_alice', 'g3_alice-pw');
  const b = await as(browser, dbUrl(), 'g3_alice', 'g3_alice-pw');
  for (const p of [a, b]) { await openForm(p); await expect(main(p, 'form-ctl-nom')).toHaveValue('Dupont'); }
  // push refresh: the refresh interval is 300 s, the other page learns of the write at once
  await main(a, 'form-ctl-nom').fill('Dupont A');
  await a.getByTestId('ribbon-tab-home').click();
  await a.getByTestId('cmd-save').click();
  await expect(main(b, 'form-ctl-nom')).toHaveValue('Dupont A', { timeout: 15000 });
  // conflict: B begins an edit, A saves another value, B saves
  await main(b, 'form-ctl-nom').fill('Dupont B');
  await main(a, 'form-ctl-nom').fill('Dupont A2');
  await a.getByTestId('cmd-save').click();
  await expect.poll(async () => (await sql<{ nom: string }>('SELECT nom FROM g3_clients WHERE id = 1'))[0]?.nom).toBe('Dupont A2');
  await b.getByTestId('ribbon-tab-home').click();
  await b.getByTestId('cmd-save').click();
  await expect(b.getByTestId('write-conflict')).toBeVisible();
  await b.getByTestId('wc-drop').click();
  await expect(main(b, 'form-ctl-nom')).toHaveValue('Dupont A2');
  expect((await sql<{ nom: string }>('SELECT nom FROM g3_clients WHERE id = 1'))[0]?.nom).toBe('Dupont A2');
  await main(b, 'form-ctl-nom').fill('Dupont B2');
  await main(a, 'form-ctl-nom').fill('Dupont A3');
  await a.getByTestId('cmd-save').click();
  await expect.poll(async () => (await sql<{ nom: string }>('SELECT nom FROM g3_clients WHERE id = 1'))[0]?.nom).toBe('Dupont A3');
  await b.getByTestId('cmd-save').click();
  await expect(b.getByTestId('write-conflict')).toBeVisible();
  await b.getByTestId('wc-save').click();
  await expect.poll(async () => (await sql<{ nom: string }>('SELECT nom FROM g3_clients WHERE id = 1'))[0]?.nom).toBe('Dupont B2');
  await a.context().close(); await b.context().close();
});

test('row-level security still decides the writes: a login changes and deletes its own rows only, whatever reference it sends', async ({ browser }) => {
  const alice = await as(browser, dbUrl(), 'g3_alice', 'g3_alice-pw');
  const bob = await as(browser, dbUrl(), 'g3_bob', 'g3_bob-pw');
  const aliceRow = ((await val(alice, 'rows', 'page', 'g3_clients', { offset: 0, limit: 5 })) as { ok: { rows: { rowid: unknown; values: unknown[] }[] } }).ok.rows[0]!;
  expect(aliceRow.values[1]).toBe('Dupont');
  expect(await val(alice, 'rows', 'update', 'g3_clients', aliceRow.rowid, { id: 99 })).toEqual({ err: expect.stringContaining('bc:webRefused|rights|g3_clients.id') }); // a key is not changed from the web
  // bob sends alice's own reference: the policy shows him no such row
  expect(await val(bob, 'rows', 'update', 'g3_clients', aliceRow.rowid, { nom: 'Pirate' })).not.toEqual({ ok: expect.objectContaining({ ok: true }) });
  expect(await val(bob, 'rows', 'delete', 'g3_clients', [aliceRow.rowid])).not.toEqual({ ok: expect.objectContaining({ ok: true, count: 1 }) });
  // and a row he inserts for alice breaks the policy's check
  const forged = await val(bob, 'rows', 'insert', 'g3_clients', { nom: 'Faux', ville: 'X', owner: 'g3_alice' });
  expect(forged).not.toEqual({ ok: expect.objectContaining({ ok: true }) });
  expect((await sql('SELECT nom FROM g3_clients ORDER BY id')).map((r) => r.nom)).toEqual(['Dupont', 'Martin', 'Durand']);
  // his own row, through the same code, is written
  const own = ((await val(bob, 'rows', 'page', 'g3_clients', { offset: 0, limit: 5 })) as { ok: { rows: { rowid: unknown }[] } }).ok.rows;
  expect(own.length).toBe(1);
  expect(await val(bob, 'rows', 'update', 'g3_clients', own[0]!.rowid, { ville: 'Nice' })).toEqual({ ok: expect.objectContaining({ ok: true }) });
  expect((await sql<{ ville: string }>("SELECT ville FROM g3_clients WHERE nom = 'Durand'"))[0]?.ville).toBe('Nice');
  await alice.context().close(); await bob.context().close();
});

test('a refused write names why: the database grants a read-only login nothing, the whitelist lists nothing for a table, a form that forbids Delete bounds its table', async ({ browser }) => {
  const reader = await as(browser, dbUrl(), 'g3_reader', 'g3_reader-pw');
  expect(((await val(reader, 'rows', 'count', 'g3_clients')) as { ok: number }).ok).toBe(3); // reads all
  const denied = await val(reader, 'rows', 'insert', 'g3_clients', { nom: 'Intrus', ville: 'X' });
  expect(denied).not.toEqual({ ok: expect.objectContaining({ ok: true }) });
  expect((await sql('SELECT 1 FROM g3_clients WHERE nom = $1', ['Intrus'])).length).toBe(0);
  await reader.context().close();
  const alice = await as(browser, dbUrl(), 'g3_alice', 'g3_alice-pw');
  const rights = (t: string) => ({ err: expect.stringContaining(`bc:webRefused|rights|${t}`) });
  expect(await val(alice, 'rows', 'insert', 'g3_cities', { ville: 'Nulle part' })).toEqual(rights('g3_cities'));
  expect(await val(alice, 'rows', 'update', 'g3_log', 1, { texte: 'x' })).toEqual(rights('g3_log')); // whitelist: insert only
  expect(await val(alice, 'rows', 'delete', 'g3_orders', [1])).toEqual(rights('g3_orders')); // F_Orders (Delete off) is bound to the table
  expect(await val(alice, 'rows', 'insert', 'g3_hidden', { a: 1 })).toEqual({ err: expect.stringContaining('bc:notFound') });
  expect((await sql('SELECT 1 FROM g3_orders')).length).toBe(3);
  const log = readFileSync(join(dir, 'audit-0.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { ev: string; ch?: string; what?: string });
  expect(log.some((e) => e.ev === 'refused' && e.ch === 'rowsDelete' && e.what === 'delete g3_orders')).toBe(true);
  await alice.context().close();
});

test('Python event code writes through the same API (and the server\'s rules), SQL text is refused with its own message', async ({ browser }) => {
  test.setTimeout(240_000);
  const alice = await as(browser, dbUrl(), 'g3_alice', 'g3_alice-pw');
  await openForm(alice);
  await alice.getByTestId('form-ctl-cmdLog').click();
  await expect.poll(async () => (await sql<{ texte: string }>('SELECT texte FROM g3_log'))[0]?.texte, { timeout: 120_000 }).toBe('from python');
  await alice.getByTestId('form-ctl-cmdSql').click();
  await expect(alice.getByTestId('modal')).toContainText(/SQL/, { timeout: 60_000 });
  await expect(alice.getByTestId('modal')).toContainText('use a saved query');
  expect((await sql('SELECT 1 FROM g3_clients')).length).toBe(3); // nothing was deleted
  await alice.context().close();
});

test('a published action query runs with typed parameters and the server\'s options; a select query, SQL text and an unknown name do not', async ({ browser }) => {
  const alice = await as(browser, dbUrl(), 'g3_alice', 'g3_alice-pw');
  const q = { kind: 'query', name: 'Q_Move' };
  expect(await val(alice, 'queries', 'actionCount', q, { V: 'Pau', Who: 1 })).toEqual({ ok: expect.objectContaining({ count: 1 }) });
  expect((await sql<{ ville: string }>('SELECT ville FROM g3_clients WHERE id = 1'))[0]?.ville).toBe('Lyon'); // counting changes nothing
  expect(await val(alice, 'queries', 'runAction', q, { V: 'Pau', Who: 1 }, { skipFailures: true, replaceTable: true })).toEqual({ ok: expect.objectContaining({ ok: true, count: 1 }) });
  expect((await sql<{ ville: string }>('SELECT ville FROM g3_clients WHERE id = 1'))[0]?.ville).toBe('Pau');
  expect(await val(alice, 'queries', 'runAction', { kind: 'sql', sql: "DELETE FROM g3_clients" }, {}, { skipFailures: false, replaceTable: false })).toEqual({ err: expect.stringContaining('bc:webRefused|sql') });
  expect(await val(alice, 'queries', 'runAction', { kind: 'query', name: 'Q_Edit' }, {}, { skipFailures: false, replaceTable: false })).toEqual({ err: expect.stringContaining('bc:notFound') });
  expect(await val(alice, 'queries', 'runAction', { kind: 'query', name: 'Q_Nope' }, {}, { skipFailures: false, replaceTable: false })).toEqual({ err: expect.stringContaining('bc:notFound') });
  expect((await sql('SELECT 1 FROM g3_clients')).length).toBe(3);
  // the audit log says who, from where, what and how many rows: never the values
  const text = readFileSync(join(dir, 'audit-0.log'), 'utf8');
  const w = text.trim().split(String.fromCharCode(10)).map((l) => JSON.parse(l) as { ev: string; user?: string; ip?: string; ch?: string; what?: string; n?: number }).find((e) => e.ev === 'write' && e.ch === 'queriesRunAction');
  expect(w).toMatchObject({ user: 'g3_alice', what: 'Q_Move', n: 1 });
  expect(w!.ip).toBeTruthy();
  expect(text).not.toContain('Pau');
  await alice.context().close();
});

test('a record saved through a published query: its form rights bound it (Edit yes, Add no), the table roles and the database still apply', async ({ browser }) => {
  const alice = await as(browser, dbUrl(), 'g3_alice', 'g3_alice-pw');
  const q = { kind: 'query', name: 'Q_Edit' };
  const page = (await val(alice, 'sources', 'page', q, { offset: 0, limit: 5 })) as { ok: { rowids: unknown[] } };
  expect(await val(alice, 'sources', 'save', q, { rowid: page.ok.rowids[0], values: { nom: 'Via requete' } })).toEqual({ ok: expect.objectContaining({ ok: true }) });
  expect((await sql<{ nom: string }>('SELECT nom FROM g3_clients WHERE id = 1'))[0]?.nom).toBe('Via requete');
  expect(await val(alice, 'sources', 'save', q, { rowid: null, values: { nom: 'Neuve' } })).toEqual({ err: expect.stringContaining('bc:webRefused|rights|Q_Edit') });
  expect(await val(alice, 'sources', 'save', { kind: 'sql', sql: 'SELECT nom FROM g3_clients' }, { rowid: 1, values: { nom: 'x' } })).toEqual({ err: expect.stringContaining('bc:webRefused|sql') });
  await alice.context().close();
});

test('each browser types in its own region: a decimal in fr-FR and in en-US lands as the same number', async ({ browser }) => {
  const fr = await as(browser, dbUrl(), 'g3_alice', 'g3_alice-pw', 'fr-FR');
  const en = await as(browser, dbUrl(), 'g3_bob', 'g3_bob-pw', 'en-US');
  for (const [p, price, produit] of [[fr, '12,5', 'Fr'], [en, '7.25', 'En']] as const) {
    await openForm(p);
    const sub = p.getByTestId('form-ctl-Lignes');
    await sub.getByTestId('nav-new').click();
    await sub.getByTestId('form-ctl-produit').fill(produit);
    await sub.getByTestId('form-ctl-prix').fill(price);
    await p.getByTestId('ribbon-tab-home').click();
    await p.getByTestId('cmd-save').click();
  }
  await expect.poll(async () => (await sql<{ produit: string; prix: string }>("SELECT produit, prix FROM g3_orders WHERE produit IN ('Fr','En') ORDER BY produit")).map((r) => `${r.produit}=${r.prix}`)).toEqual(['En=7.25', 'Fr=12.50']);
  await fr.context().close(); await en.context().close();
});

test('a datasheet edits server rows with the keyboard and the clipboard in Chromium', async ({ browser }) => {
  const alice = await as(browser, dbUrl(), 'g3_alice', 'g3_alice-pw');
  await alice.getByTestId('nav-item-g3_orders').dblclick();
  const canvas = async () => (await alice.getByTestId('datasheet').getByTestId('data-grid-canvas').boundingBox())!;
  const cellAt = async (col: number, row: number) => { const b = await canvas(); await alice.mouse.click(b.x + 44 + col * (1417 / 15) + 30, b.y + 34 + row * 30 + 15); };
  const editor = alice.getByTestId('grid-editor-portal').locator('textarea');
  await expect(alice.getByTestId('glide-cell-3-0')).toHaveText('Pommes');
  await cellAt(2, 0); // produit of the first order
  await expect(alice.getByTestId('datasheet').locator('td[role=gridcell]:focus')).toHaveCount(1);
  await alice.keyboard.press('C'); await expect(editor).toBeFocused();
  await alice.keyboard.type('erises');
  await alice.keyboard.press('Tab'); await expect(editor).toHaveCount(0);
  await alice.keyboard.press('9'); await expect(editor).toBeFocused();
  await alice.keyboard.press('Enter'); await expect(editor).toHaveCount(0);
  await cellAt(2, 1); // leaves the edited row: it is saved
  await expect.poll(async () => (await sql<{ produit: string; qte: number }>('SELECT produit, qte FROM g3_orders WHERE id = 1'))[0]).toEqual({ produit: 'Cerises', qte: 9 });
  // copy a cell, paste it two rows down
  await cellAt(2, 0);
  await expect(alice.getByTestId('datasheet').locator('td[role=gridcell]:focus')).toHaveCount(1);
  await alice.keyboard.press('Control+c');
  await expect.poll(() => alice.evaluate(() => navigator.clipboard.readText())).toContain('Cerises'); // the copy reached the browser's clipboard
  await cellAt(2, 2);
  await expect(alice.getByTestId('datasheet').locator('td[role=gridcell]:focus')).toHaveCount(1);
  await alice.keyboard.press('Control+v');
  await expect(alice.getByTestId('glide-cell-3-2')).toHaveText('Cerises');
  await cellAt(2, 1); // leaves the edited row: saved
  await expect.poll(async () => (await sql<{ produit: string }>('SELECT produit FROM g3_orders WHERE id = 3'))[0]?.produit, { timeout: 15000 }).toBe('Cerises');
  await alice.context().close();
});

test('a page with a record being edited asks before it is left (beforeunload); a clean one does not', async ({ browser }) => {
  const alice = await as(browser, dbUrl(), 'g3_alice', 'g3_alice-pw');
  await openForm(alice);
  const leave = async () => { let asked = false; alice.once('dialog', async (d) => { asked = d.type() === 'beforeunload'; await d.dismiss(); }); await alice.evaluate(() => { window.dispatchEvent(new Event('beforeunload', { cancelable: true })); }); return asked; };
  const prevented = () => alice.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
  expect(await prevented()).toBe(false);
  await main(alice, 'form-ctl-nom').fill('Pas enregistre');
  await expect.poll(prevented).toBe(true);
  void leave;
  await alice.getByTestId('ribbon-tab-home').click();
  await alice.getByTestId('cmd-save').click();
  await expect.poll(prevented).toBe(false);
  await alice.context().close();
});

test('application accounts: writes go through the service account, the whitelist\'s rights apply to the account\'s roles; attachments of a server table are refused, not crashed', async ({ browser }) => {
  const clerk = await as(browser, appUrl(), 'clerk', 'clerk long password');
  expect(await val(clerk, 'rows', 'insert', 'g3_clients', { nom: 'Par le service', ville: 'Pau' })).toEqual({ ok: expect.objectContaining({ ok: true }) });
  expect((await sql<{ owner: string }>("SELECT owner FROM g3_clients WHERE nom = 'Par le service'"))[0]?.owner).toBe('g3_svc'); // the service account wrote it
  expect(await val(clerk, 'rows', 'insert', 'g3_cities', { ville: 'X' })).toEqual({ err: expect.stringContaining('bc:webRefused|rights|g3_cities') });
  const ctx = clerk.context();
  const get = await ctx.request.get(`${appUrl()}api/attachment/g3_clients/nom/1/1`);
  expect(get.status()).toBeGreaterThanOrEqual(400);
  expect(get.status()).toBeLessThan(500);
  const post = await ctx.request.post(`${appUrl()}api/attachment/g3_clients/nom/1`, { multipart: { file: { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('x') } }, headers: { origin: new URL(appUrl()).origin } });
  expect(post.status()).toBeGreaterThanOrEqual(400);
  expect(post.status()).toBeLessThan(500);
  expect((await new Request(appUrl()).url).length).toBeGreaterThan(0);
  expect((await ctx.request.get(`${appUrl()}api/attachment/g3_hidden/x/1/1`)).status()).toBe(404);
  await clerk.context().close();
});
