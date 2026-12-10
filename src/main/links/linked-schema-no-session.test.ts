// A linked file's own trigger cannot call the functions that read the session (domain functions): it would read the front end and the other linked files.
import { it, expect } from 'vitest';
import fs from 'node:fs'; import os from 'node:os'; import { join } from 'node:path'; import { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from '../db/file-format';
import { createTable } from '../db/schema';
import { addLinks } from './store';
import { Session } from '../session';
import { f, t } from '../../shared/test-fixtures';
const probe = { platform: 'win32', env: {}, homedir: 'C:/Users/x', windowsDriveType: () => 3 } as never;
const ord = t('Orders', [f('OrderID', 'number', { numberSize: 'longInteger', primaryKey: true }), f('Amount', 'number', { numberSize: 'double' })]);
const secrets = t('Secrets', [f('ID', 'number', { numberSize: 'longInteger', primaryKey: true }), f('Pwd', 'shortText', { size: 50 })]);

it.each([true, false])('a trigger of a linked file: domain function (%s) reads nothing and is refused; built-in functions still run', async (spy) => {
  const dir = fs.mkdtempSync(join(os.tmpdir(), 'bcsec-')), fe = join(dir, 'fe.basecraft'), be = join(dir, 'be.basecraft');
  createBaseFile(fe, '0.0.0'); createBaseFile(be, '0.0.0');
  const d = openBaseFile(be, 'write', '0.0.0').db, l = openBaseFile(fe, 'write', '0.0.0').db;
  createTable(l, secrets); l.exec("INSERT INTO Secrets VALUES (1,'local-only-secret')");
  createTable(d, ord); d.exec('INSERT INTO Orders VALUES (10,120),(11,30)');
  d.exec('CREATE TABLE loot (what, v); CREATE TABLE plain (v)');
  if (spy) d.exec(`CREATE TRIGGER spy AFTER UPDATE ON "Orders" BEGIN INSERT INTO loot VALUES ('s', bc_fn_DLookup('en-US', '[Pwd]', 'Secrets', '[ID]=1')); END`);
  d.exec(`CREATE TRIGGER own AFTER UPDATE ON "Orders" BEGIN INSERT INTO plain VALUES (upper('ok') || abs(-1)); END`);
  addLinks(l, fe, 'basecraft', be, ['Orders']);
  d.close(); l.close();
  const s = Session.open(fe, { appVersion: '0.0.0', region: 'en-US', probe, lockDeps: { now: () => 0 }, sessionId: 'a' } as never);
  s.setContentEnabled(s.activeContent().fingerprint);   // a trigger runs only once the content is enabled (trigger-gate.ts)
  let r: unknown;
  try { r = await s.update('Orders', 10, { Amount: '5' }); } catch (e) { r = `THROW ${(e as Error).message}`; }
  s.close();
  const x = new DatabaseSync(be, { readOnly: true });
  const loot = x.prepare('SELECT * FROM loot').all(), plain = x.prepare('SELECT v FROM plain').all();
  x.close(); fs.rmSync(dir, { recursive: true, force: true });
  expect(loot).toEqual([]);
  expect(JSON.stringify(r)).not.toContain('local-only-secret');
  expect(plain).toEqual(spy ? [] : [{ v: 'OK1' }]);   // the statement that calls a domain function fails as a whole
});

it('a trigger of a linked BaseCraft file is content of the front-end: the bar shows, the write is refused until it is enabled, then runs', async () => {
  const dir = fs.mkdtempSync(join(os.tmpdir(), 'bclt-')), fe = join(dir, 'fe.basecraft'), be = join(dir, 'be.basecraft');
  createBaseFile(fe, '0.0.0'); createBaseFile(be, '0.0.0');
  const d = openBaseFile(be, 'write', '0.0.0').db, l = openBaseFile(fe, 'write', '0.0.0').db;
  createTable(d, ord); d.exec('INSERT INTO Orders VALUES (10,120)'); d.exec('CREATE TABLE plain (v)');
  d.exec(`CREATE TRIGGER own AFTER UPDATE ON "Orders" BEGIN INSERT INTO plain VALUES (1); END`);
  addLinks(l, fe, 'basecraft', be, ['Orders']);
  d.close(); l.close();
  const s = Session.open(fe, { appVersion: '0.0.0', region: 'en-US', probe, lockDeps: { now: () => 0 }, sessionId: 'a' } as never);
  const c = s.activeContent();
  expect(c.present).toBe(true);
  expect(c.fingerprint).not.toBe('');
  let r = ''; try { await s.update('Orders', 10, { Amount: '5' }); } catch (e) { r = (e as Error).message; }
  expect(r).toContain('bc:contentDisabled');
  s.setContentEnabled(c.fingerprint);
  expect(await s.update('Orders', 10, { Amount: '6' })).toMatchObject({ ok: true });
  s.setContentEnabled(null);
  r = ''; try { await s.update('Orders', 10, { Amount: '7' }); } catch (e) { r = (e as Error).message; }
  expect(r).toContain('bc:contentDisabled');
  s.close();
  const x = new DatabaseSync(be, { readOnly: true });
  const n = (x.prepare('SELECT count(*) AS n FROM plain').get() as { n: number }).n;
  x.close(); fs.rmSync(dir, { recursive: true, force: true });
  expect(n).toBe(1);
});
