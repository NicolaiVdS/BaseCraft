// What a browser can no longer do through the served texts and writes (second security audit of 0.9.3): real HTTPS / WebSocket calls to a server over an open base.
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { SessionState } from '../shared/api';
import { createBaseFile, openBaseFile } from '../main/db/file-format';
import { createTable } from '../main/db/schema';
import { saveRelation } from '../main/db/relations';
import { localeInfo } from '../shared/locale-format';
import { saveObject } from '../main/db/objects';
import { makeCertificate } from '../main/serve/cert';
import { f, t } from '../shared/test-fixtures';
import { emptyWebApp, type WebApp } from '../shared/web-app';
import { Accounts } from './accounts';
import { memoryAudit } from './audit';
import { createWebServer, type WebServer } from './http';
import { inProcess, sharedHost, hostOver, type HostFactory } from './session-link';
import { publishedBase } from './fixture';
import { createDispatcher } from '../main/db-host/host';
import { Session } from '../main/session';
import { systemProbe } from '../main/db/location-risk';
import { testConnector } from '../main/connectors/test-connector';
import type { RemoteTable } from '../main/connectors/connector';

const dirs: string[] = [];
const closers: (() => Promise<void>)[] = [];
afterEach(async () => { for (const c of closers.splice(0).reverse()) await c(); for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const int = { numberSize: 'longInteger' as const };

async function bootG8(app: WebApp, prepare: (db: ReturnType<typeof openBaseFile>['db']) => void) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bcaudit-')));
  dirs.push(dir);
  const base = join(dir, 'desk.basecraft');
  createBaseFile(base, '0.0.0');
  const db = openBaseFile(base, 'write', '0.0.0').db;
  prepare(db);
  db.close();
  const desk = inProcess()(() => undefined, () => undefined);
  const state = (await desk.call('open', [{ path: base, create: false, appVersion: '0.0.0', region: 'en-US', sessionId: 'desk', shared: { openMode: 'shared', updateRetries: 2, updateRetryMs: 250 } }])) as SessionState;
  closers.push(() => desk.close());
  fs.mkdirSync(join(dir, 'client')); fs.mkdirSync(join(dir, 'python')); fs.writeFileSync(join(dir, 'client/index.html'), '<html>app</html>');
  const accounts = new Accounts(join(dir, 'users.json'));
  await accounts.add('ana', 'ana long password', ['staff']);
  await accounts.add('viewer', 'viewer long password', ['reader']);
  const cert = makeCertificate(['localhost', '127.0.0.1']);
  const audit = memoryAudit();
  const s: WebServer = createWebServer({ mode: 'app', app, accounts, audit, tls: { key: cert.key, cert: cert.cert }, shared: { state: () => state }, factory: sharedHost((m, a) => desk.call(m, a)),
    clientDir: join(dir, 'client'), pythonDir: join(dir, 'python'), host: '127.0.0.1', port: 0, base, appVersion: '0.0.0', region: 'en-US', refreshSeconds: 60, idleSeconds: 60 });
  closers.push(() => s.close());
  const port = await s.listen();
  const origin = `https://127.0.0.1:${port}`;
  const req = (path: string, body?: unknown, headers: Record<string, string> = {}) => new Promise<{ status: number; headers: import('node:http').IncomingHttpHeaders; text: string }>((resolve, reject) => {
    const r = https.request({ host: '127.0.0.1', port, path, method: body === undefined ? 'GET' : 'POST', ca: cert.cert, servername: 'localhost', headers: { ...(body === undefined ? {} : { 'content-type': 'application/json', origin }), ...headers } }, (res) => {
      let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, text: d }));
    });
    r.on('error', reject); r.end(body === undefined ? undefined : JSON.stringify(body));
  });
  const signIn = async (user: string, password: string) => { const r = await req('/api/login', { user, password }); return String(r.headers['set-cookie']?.[0] ?? '').split(';')[0]!; };
  const socket = (cookie: string) => new Promise<WebSocket>((resolve, reject) => {
    const ws = new WebSocket(`wss://127.0.0.1:${port}/ws`, { ca: cert.cert, servername: 'localhost', headers: { cookie, origin } } as WebSocket.ClientOptions);
    ws.on('open', () => { closers.push(async () => ws.close()); resolve(ws); }); ws.on('error', reject);
  });
  return { s, req, signIn, socket, audit, desk, dir, base };
}
const ask = (ws: WebSocket, ch: string, args: unknown[] = []) => new Promise<{ ok: boolean; value?: unknown; message?: string }>((resolve) => {
  const id = Math.floor(Math.random() * 1e9);
  const on = (d: WebSocket.RawData) => { const m = JSON.parse(String(d)); if (m.id === id) { ws.off('message', on); resolve(m); } };
  ws.on('message', on); ws.send(JSON.stringify({ id, ch, args }));
});

const items = (app: Partial<WebApp> = {}): WebApp => ({ ...emptyWebApp(), tables: [
  { name: 'Items', read: ['*'], insert: ['staff'], update: ['staff'], delete: ['staff'] },
  { name: 'Personnes', read: ['*'], insert: [], update: [], delete: [] },
  { name: 'Personnes_Couleurs', read: ['hr'], insert: [], update: [], delete: [] },
], queries: [{ name: 'QItems', roles: ['*'], kind: 'select' }], ...app });   // Secret is not published
const prepareItems = (db: ReturnType<typeof openBaseFile>['db']): void => {
  createTable(db, t('Items', [f('Name', 'shortText'), f('Qty', 'number')]));
  createTable(db, t('Secret', [f('Code', 'shortText')]));
  createTable(db, t('Personnes', [f('N', 'number', { ...int, primaryKey: true }), f('Nom', 'shortText')]));
  createTable(db, { ...t('Personnes_Couleurs', [f('N', 'number', { ...int, primaryKey: true }), f('Couleurs', 'shortText', { primaryKey: true })]), extra: { accessMultivalue: { table: 'Personnes', field: 'Couleurs', after: 'Nom' } } });
  saveRelation(db, { name: '', parentTable: 'Personnes', parentFields: ['N'], childTable: 'Personnes_Couleurs', childFields: ['N'], enforce: true, cascadeUpdate: true, cascadeDelete: true, joinType: 1 }, null, localeInfo('en-US'));
  db.exec("INSERT INTO Items (Name, Qty) VALUES ('first', 1), ('second', 2); INSERT INTO Secret (Code) VALUES ('TOP-SECRET-42'); INSERT INTO Personnes VALUES (1, 'A'), (2, 'B'); INSERT INTO Personnes_Couleurs VALUES (1, 'b'), (1, 'd'), (2, 'a')");
  saveObject(db, 'query', 'QItems', { formatVersion: '1.0', sql: 'SELECT Name, Qty FROM Items' }, null);
};
const K = 'K';   // the Kelvin sign: lower-cases to k
const refused = (r: { ok: boolean; message?: string }): boolean => !r.ok && /^bc:(invalidArgument|notFound)/.test(r.message ?? '');

describe('a browser cannot read another table through the texts it sends', () => {
  it('a domain function spelled with the Kelvin sign, in a domain call, a Where Condition and a filter criterion', async () => {
    const { signIn, socket } = await bootG8(items(), prepareItems);
    const ws = await socket(await signIn('viewer', 'viewer long password'));
    expect(refused(await ask(ws, 'domainRun', [{ fn: 'DLookup', expr: `DLoo${K}up("[Code]","Secret")`, domain: 'Items', criteria: null }]))).toBe(true);
    expect(refused(await ask(ws, 'domainRun', [{ fn: 'DLookup', expr: 'DLookup("[Code]","Secret")', domain: 'Items', criteria: null }]))).toBe(true);
    expect(refused(await ask(ws, 'sourcesPage', [{ kind: 'table', name: 'Items' }, { offset: 0, limit: 5, where: `DLoo${K}up("[Code]","Secret") Like "TOP*"` }]))).toBe(true);
    expect(refused(await ask(ws, 'rowsCount', ['Items', [{ field: 'Name', criteria: `= IIf(DLoo${K}up("[Code]","Secret") Like "TOP*", "first", "zzz")` }]]))).toBe(true);
    expect(refused(await ask(ws, 'rowsPage', ['Items', { offset: 0, limit: 5, filter: [{ field: 'Name', criteria: `= IIf(DCou${K}nt("*","Secret") > 0, "first", "zzz")` }] }]))).toBe(true);
  });
  it('a bracketed name holding ]] hides no subquery nor domain function from the screen', async () => {
    const { signIn, socket } = await bootG8(items(), prepareItems);
    const ws = await socket(await signIn('viewer', 'viewer long password'));
    const params = { 'a]"': '' };
    expect(refused(await ask(ws, 'domainRun', [{ fn: 'DLookup', expr: '[a]]"] & (SELECT First(Code) FROM Secret) & ""', domain: 'Items', criteria: null, params }]))).toBe(true);
    expect(refused(await ask(ws, 'domainRun', [{ fn: 'DLookup', expr: '[a]]"] & DLookup("[Code]","Secret") & ""', domain: 'Items', criteria: null, params }]))).toBe(true);
    expect(refused(await ask(ws, 'domainRun', [{ fn: 'DCount', expr: '*', domain: 'Items', criteria: '[a]]"] = "zz" Or "TOP-SECRET-42" In (SELECT Code FROM Secret) Or "" = "x"', params }]))).toBe(true);
    expect(refused(await ask(ws, 'domainRun', [{ fn: 'DCount', expr: '*', domain: 'Items', criteria: 'Exists (SELECT 1 FROM Secret)' }]))).toBe(true);
  });
  it('the plain use of a domain call still answers: a column, a library function, a criterion; and a name that is not published is not a domain', async () => {
    const { signIn, socket } = await bootG8(items(), prepareItems);
    const ws = await socket(await signIn('viewer', 'viewer long password'));
    expect(await ask(ws, 'domainRun', [{ fn: 'DLookup', expr: 'UCase([Name])', domain: 'Items', criteria: '[Qty]=2' }])).toMatchObject({ ok: true, value: { value: { t: 'str', v: 'SECOND' } } });
    expect(await ask(ws, 'domainRun', [{ fn: 'DCount', expr: '*', domain: 'QItems', criteria: '[Qty] > 0 And Left([Name], 1) = "f"' }])).toMatchObject({ ok: true, value: { value: { t: 'num', v: 1 } } });
    expect(refused(await ask(ws, 'domainRun', [{ fn: 'DLookup', expr: '[Code]', domain: 'Secret', criteria: null }]))).toBe(true);
  });
  it('a call that carries many parameters is refused', async () => {
    const { signIn, socket } = await bootG8(items(), prepareItems);
    const ws = await socket(await signIn('viewer', 'viewer long password'));
    const params = Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`p${i}`, 'x']));
    expect(refused(await ask(ws, 'domainRun', [{ fn: 'DCount', expr: '*', domain: 'Items', criteria: null, params }]))).toBe(true);
    expect((await ask(ws, 'domainRun', [{ fn: 'DCount', expr: '*', domain: 'Items', criteria: null, params: { p0: 'x' } }])).ok).toBe(true);
  });
  it('the process id of the data process is not given to a browser, and the value still moves with a write', async () => {
    const { signIn, socket, desk } = await bootG8(items(), prepareItems);
    const ws = await socket(await signIn('viewer', 'viewer long password'));
    const a = (await ask(ws, 'baseDataSequence', [])).value as string;
    expect(a).not.toContain(String(process.pid));
    expect(((await ask(ws, 'baseDataSequence', [])).value as string)).toBe(a);
    await desk.call('insert', ['Items', { Name: 'third', Qty: 3 }, false]);
    expect(((await ask(ws, 'baseDataSequence', [])).value as string)).not.toBe(a);
  });
});

describe('a multivalued column is read through its values table only by an account that may read it', () => {
  it('domainRun over a table, whatever the way the column is written', async () => {
    const { signIn, socket } = await bootG8(items(), prepareItems);
    const ws = await socket(await signIn('viewer', 'viewer long password'));
    expect(refused(await ask(ws, 'rowsCount', ['Personnes', [{ field: 'Couleurs', criteria: '"d"' }]]))).toBe(true);   // the guard that exists
    for (const expr of ['Couleurs.Value', '[Personnes].[Couleurs].Value', '[Couleurs]'])
      expect(refused(await ask(ws, 'domainRun', [{ fn: 'DLookup', expr, domain: 'Personnes', criteria: '[N]=1' }])), expr).toBe(true);
    expect(refused(await ask(ws, 'domainRun', [{ fn: 'DCount', expr: '*', domain: 'Personnes', criteria: '[Couleurs].Value = "d"' }]))).toBe(true);
    expect(await ask(ws, 'domainRun', [{ fn: 'DLookup', expr: '[Nom]', domain: 'Personnes', criteria: '[N]=1' }])).toMatchObject({ ok: true, value: { value: { t: 'str', v: 'A' } } });
  });
});

describe('a record added through a join needs the rights of an addition, and a key is not changed through it', () => {
  const orders = (): WebApp => ({ ...emptyWebApp(),
    tables: [{ name: 'Customers', read: ['*'], insert: [], update: ['staff'], delete: [] }, { name: 'Orders', read: ['*'], insert: [], update: ['staff'], delete: [] }],
    queries: [{ name: 'QOut', roles: ['*'], kind: 'select' }, { name: 'QJ', roles: ['*'], kind: 'select' }] });
  const prepare = (db: ReturnType<typeof openBaseFile>['db']): void => {
    createTable(db, t('Customers', [f('ID', 'number', { ...int, primaryKey: true }), f('Code', 'shortText', { indexed: 'yesNoDuplicates' }), f('Name', 'shortText')]));
    createTable(db, t('Orders', [f('ID', 'autoNumber'), f('CustId', 'number', int), f('CustCode', 'shortText'), f('Item', 'shortText')]));
    db.exec("INSERT INTO Customers VALUES (1, 'A', 'Acme'), (2, 'B', 'NoOrders'); INSERT INTO Orders (CustId, CustCode, Item) VALUES (1, 'A', 'bolt')");
    saveObject(db, 'query', 'QOut', { formatVersion: '1.0', sql: 'SELECT Customers.Name, Orders.Item, Orders.CustId FROM Customers LEFT JOIN Orders ON Customers.ID = Orders.CustId' }, null);
    saveObject(db, 'query', 'QJ', { formatVersion: '1.0', sql: 'SELECT Orders.Item, Orders.CustCode, Customers.ID AS CID, Customers.Name FROM Customers INNER JOIN Orders ON Customers.Code = Orders.CustCode' }, null);
  };
  it('a row of an outer join without its key record is not made with only the right to change', async () => {
    const { signIn, socket, desk } = await bootG8(orders(), prepare);
    const ws = await socket(await signIn('ana', 'ana long password'));
    const q = { kind: 'query', name: 'QOut' };
    const page = (await ask(ws, 'sourcesPage', [q, { offset: 0, limit: 10 }])).value as { rowids: unknown[] };
    const keyless = page.rowids.find((r) => typeof r === 'string');
    expect(keyless).toBeDefined();
    const before = (await desk.call('count', ['Orders'])) as number;
    const r = await ask(ws, 'sourcesSave', [q, { rowid: keyless, values: { Item: 'INJECTED' } }]);
    expect(r).toMatchObject({ ok: false, message: 'bc:webRefused|rights|Orders' });
    expect((await desk.call('count', ['Orders'])) as number).toBe(before);
    // a field of the other table only changes that table's own row: the right to change is enough
    expect((await ask(ws, 'sourcesSave', [q, { rowid: keyless, values: { Name: 'Renamed' } }])).ok).toBe(true);
  });
  it('a new record through a join does not change the key of the row of the "one" table', async () => {
    const { signIn, socket, desk } = await bootG8({ ...orders(), tables: [{ name: 'Customers', read: ['*'], insert: [], update: ['staff'], delete: [] }, { name: 'Orders', read: ['*'], insert: ['staff'], update: ['staff'], delete: [] }] }, prepare);
    const ws = await socket(await signIn('ana', 'ana long password'));
    const r = await ask(ws, 'sourcesSave', [{ kind: 'query', name: 'QJ' }, { rowid: null, values: { CustCode: 'B', Item: 'nut', CID: 99 } }]);
    expect(r).toMatchObject({ ok: false, message: 'bc:webRefused|rights|Customers.ID' });
    expect(JSON.stringify(await desk.call('page', ['Customers', { offset: 0, limit: 10 }]))).not.toContain('99');
    // the same record without the key column is what an honest page sends
    expect((await ask(ws, 'sourcesSave', [{ kind: 'query', name: 'QJ' }, { rowid: null, values: { CustCode: 'B', Item: 'nut' } }])).ok).toBe(true);
  });
});

describe('the separate server (a server table)', () => {
  const clients: RemoteTable = { name: 'Clients', remote: 'Clients', schema: 'public', key: ['id'], skipped: [],
    design: t('Clients', [f('id', 'number', { numberSize: 'longInteger', primaryKey: true }), f('Nom', 'shortText'), f('Ville', 'shortText')]) };
  async function boot(app: WebApp, prepare?: (db: ReturnType<typeof openBaseFile>['db']) => void) {
    const { dir, base } = publishedBase();
    dirs.push(dir);
    if (prepare) { const db = openBaseFile(base, 'write', '0.0.0').db; prepare(db); db.close(); }
    fs.mkdirSync(join(dir, 'client')); fs.mkdirSync(join(dir, 'python')); fs.writeFileSync(join(dir, 'client/index.html'), '<html>app</html>');
    const accounts = new Accounts(join(dir, 'users.json'));
    await accounts.add('ana', 'ana long password', ['sales']);
    const audit = memoryAudit();
    const fake = testConnector({ rows: { Clients: [[1, 'Dupont', 'Lyon'], [2, 'Martin', 'Brest']] }, tables: [clients] });
    // the data process of production (createDispatcher over a Session opened for the web), its PostgreSQL connector the test double the product's own tests use
    const factory: HostFactory = (onEvent) => {
      let dispatch: (r: Parameters<ReturnType<typeof createDispatcher>>[0]) => Promise<void>;
      const h = hostOver((r) => { void dispatch(r); }, async () => {});
      dispatch = createDispatcher((o) => Session.open(o.path, { appVersion: o.appVersion, region: o.region, probe: systemProbe(), sessionId: o.sessionId, migrate: false, openMode: 'shared', runtime: true, web: true, connectors: { postgresql: fake } } as never), (m) => h.receive(m, onEvent));
      return h.host;
    };
    const s = createWebServer({ mode: 'app', app, accounts, audit, clientDir: join(dir, 'client'), pythonDir: join(dir, 'python'), host: '127.0.0.1', port: 0, base, appVersion: '0.0.0', region: 'en-US',
      factory, login: { user: 'svc', password: 'secret' }, refreshSeconds: 60, idleSeconds: 60 });
    closers.push(() => s.close());
    const url = `http://127.0.0.1:${await s.listen()}`;
    const r = await fetch(`${url}/api/login`, { method: 'POST', redirect: 'manual', body: JSON.stringify({ user: 'ana', password: 'ana long password' }), headers: { 'content-type': 'application/json', origin: url } });
    const cookie = r.headers.get('set-cookie')?.split(';')[0] ?? '';
    const ws = await new Promise<WebSocket>((resolve, reject) => { const w = new WebSocket(`${url.replace('http', 'ws')}/ws`, { headers: { cookie, origin: url } }); w.on('open', () => resolve(w)); w.on('error', reject); });
    closers.push(async () => ws.close());
    return { ws, fake, audit };
  }
  it('rowsUpdateMany hands no driver message to the browser', async () => {
    const app: WebApp = { ...emptyWebApp(), tables: [{ name: 'Clients', read: ['*'], insert: ['sales'], update: ['sales'], delete: [] }] };
    const { ws, fake } = await boot(app);
    const page = (await ask(ws, 'rowsPage', ['Clients', { offset: 0, limit: 5 }])).value as { rows: { rowid: unknown }[] };
    const ref = page.rows[0]!.rowid;
    const boom = () => new Error('bc:serverError|28P01|password authentication failed for user "svc_basecraft" at db-prod-01.internal.example:5432 (pg_hba.conf line 93)');
    fake.failNext = boom();
    const one = await ask(ws, 'rowsUpdate', ['Clients', ref, { Ville: 'Paris' }]);
    fake.failNext = boom();
    const many = await ask(ws, 'rowsUpdateMany', ['Clients', [{ rowid: ref, changes: { Ville: 'Paris' } }]]);
    expect(JSON.stringify(many)).not.toContain('db-prod-01');
    expect((many.value as { error?: string }).error).toBe('bc:serverError|28P01|see the server log');
    expect(one.message).toBe('bc:serverError|28P01|see the server log');
  });
});
