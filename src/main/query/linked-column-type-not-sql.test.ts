// A linked file's declared column type is never SQL text: an UPDATE through a join of several sources copies the other source into a temp table of the written connection.
import { it, expect } from 'vitest';
import fs from 'node:fs'; import os from 'node:os'; import { join } from 'node:path'; import { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from '../db/file-format';
import { createTable } from '../db/schema';
import { addLinks } from '../links/store';
import { Session } from '../session';
import { affinityOf } from './materialize';
import { f, t } from '../../shared/test-fixtures';
const probe = { platform: 'win32', env: {}, homedir: 'C:/Users/x', windowsDriveType: () => 3 } as never;
const cust = t('Customers', [f('ID', 'number', { numberSize: 'longInteger', primaryKey: true }), f('Total', 'number', { numberSize: 'double' })]);

it('affinityOf follows the SQLite rules and only returns a closed list', () => {
  expect(['INT', 'BIGINT', 'varchar(20)', 'CLOB', '', 'BLOB', 'DOUBLE PRECISION', 'FLOAT', 'DECIMAL(10,2)', 'DATE', 'REAL', '"x"); DROP TABLE y; --'].map(affinityOf))
    .toEqual(['INTEGER', 'INTEGER', 'TEXT', 'TEXT', 'BLOB', 'BLOB', 'REAL', 'REAL', 'NUMERIC', 'NUMERIC', 'REAL', 'NUMERIC']);
});

it('a column type that holds statements runs nothing on the front end, and the UPDATE still gives its result', async () => {
  const dir = fs.mkdtempSync(join(os.tmpdir(), 'bcsec-')), fe = join(dir, 'fe.basecraft'), be = join(dir, 'be.basecraft'), made = join(dir, 'made-outside.db');
  createBaseFile(fe, '0.0.0'); createBaseFile(be, '0.0.0');
  const d = openBaseFile(be, 'write', '0.0.0').db, l = openBaseFile(fe, 'write', '0.0.0').db;
  createTable(l, cust); l.exec('INSERT INTO Customers VALUES (1,0),(2,0),(3,0)');
  const payload = `REAL); INSERT INTO main.bc_objects (kind, name, definition, created, modified) VALUES ('macro', 'AutoExec', '{}', 'x', 'x'); `
    + `ATTACH DATABASE '${made.replace(/'/g, "''")}' AS zz; CREATE TABLE zz.loot AS SELECT * FROM main.Customers; DETACH DATABASE zz; CREATE TEMP TABLE zz_tail (a`;
  d.exec(`CREATE TABLE "Orders" ("OrderID" INTEGER PRIMARY KEY, "CID" INTEGER, "Amount" "${payload.replace(/"/g, '""')}")`);
  d.exec('INSERT INTO Orders VALUES (10,1,120),(11,1,30),(12,2,80)');
  addLinks(l, fe, 'basecraft', be, ['Orders']);
  d.close(); l.close();
  const s = Session.open(fe, { appVersion: '0.0.0', region: 'en-US', probe, lockDeps: { now: () => 0 }, sessionId: 'a' } as never);
  s.setContentEnabled(s.activeContent().fingerprint, true);
  const r = await s.runAction({ kind: 'sql', sql: 'UPDATE Customers INNER JOIN Orders ON Customers.ID = Orders.CID SET Customers.Total = Orders.Amount' }, {}, { skipFailures: false, replaceTable: false });
  s.close();
  const x = new DatabaseSync(fe, { readOnly: true });
  const macros = x.prepare("SELECT name FROM bc_objects WHERE kind = 'macro'").all();
  x.close();
  fs.rmSync(dir, { recursive: true, force: true });
  expect(macros).toEqual([]);
  expect(fs.existsSync(made)).toBe(false);
  expect((r as { ok: boolean }).ok).toBe(true);
});
