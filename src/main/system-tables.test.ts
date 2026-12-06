import { afterEach, beforeEach, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from './db/file-format';
import { createTable } from './db/schema';
import { splitPassword } from './import/odbc';
import { addOdbcLinks, serverSourceFor } from './links/store';
import { bindQuery } from '../shared/query/bind';
import { parseSql } from '../shared/query/sql-parser';
import { queryCatalog } from './query/source';
import { runAction } from './query/action';
import { localeInfo } from '../shared/locale-format';
import { f, t } from '../shared/test-fixtures';

let dir: string; let db: DatabaseSync;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcsys-'));
  const p = path.join(dir, 't.basecraft');
  createBaseFile(p, '0.0.0');
  db = openBaseFile(p, 'write', '0.0.0').db;
  createTable(db, t('Notes', [f('N°', 'autoNumber'), f('Texte', 'shortText')]));
});
afterEach(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

it.each([
  'Driver=x;PWD=s3cret;UID=u', 'Driver=x;Pwd=s3cret', 'Driver=x;password=s3cret;UID=u', 'Driver=x; PWD = s3cret', 'PWD=s3cret;Driver=x',
  'Driver=x;PWD={se;cr}}et};UID=u', 'Driver=x;Password={se;cr}}et}', 'Driver=x;PWD=s3cret;Password=s3cret;UID=u',
])('splitPassword strips every password form: %s', (c) => {
  const { base, password } = splitPassword(c);
  expect(base).not.toMatch(/pwd|password|s3cret|cr\}\}et|se;cr/i);
  expect(base).toMatch(/^Driver=x|UID=u/);
  expect(password).toMatch(/s3cret|se;cr}et/);
});

it('no password lands in bc_sources or bc_links props (server and ODBC links)', () => {
  serverSourceFor(db, 'postgresql', { host: 'h', user: 'u', password: 'topsecret' });
  const { base } = splitPassword('Driver=x;PWD=topsecret;UID=u');
  addOdbcLinks(db, { connection: base, user: 'u', label: 'Driver=x;PWD=***' }, [{ name: 'Pays', table: 'Pays', schema: '' }]);
  const dump = JSON.stringify([db.prepare('SELECT * FROM bc_sources').all(), db.prepare('SELECT * FROM bc_links').all()]);
  expect(dump).not.toContain('topsecret');
});

it('bc_meta holds only known, non-secret keys', () => {
  expect((db.prepare('SELECT key FROM bc_meta ORDER BY key').all() as { key: string }[]).map((r) => r.key))
    .toEqual(['app_version', 'created_at', 'db_uuid', 'format_major', 'format_minor', 'options']);
});

it('the binder itself refuses a system table as the target of an action query', () => {
  const cat = queryCatalog(db);
  for (const sql of ["INSERT INTO bc_meta (key, value) VALUES ('a', 'b')", "UPDATE bc_meta SET value = 'x'", 'DELETE FROM bc_objects']) {
    // the parser refuses first; build the tree through a plain table, then retarget it: the binder must still refuse
    const q = parseSql(sql.replace(/bc_(meta|objects)/, 'Notes').replace('(key, value) VALUES (\'a\', \'b\')', '(Texte) VALUES (\'b\')').replace('SET value', 'SET Texte'));
    const body = q.body as { target?: string; from?: { name: string }; set?: { target: { table?: string } }[] };
    if (body.target) body.target = 'bc_meta'; else if (body.from) body.from.name = 'bc_objects';
    expect(() => bindQuery(q, cat), sql).toThrow();
  }
});

it('an executed Make Table, Append, Update or Delete query that reads a system table is refused', async () => {
  const ctx = { info: localeInfo('fr-FR'), writeSeq: () => 0, now: () => new Date(2026, 9, 23) };
  for (const sql of ['SELECT * INTO Copie FROM bc_objects', 'SELECT (SELECT 1 FROM bc_meta) AS x INTO Copie FROM Notes', 'INSERT INTO Notes (Texte) SELECT name FROM bc_objects',
    'INSERT INTO Notes (Texte) SELECT (SELECT 1 FROM T), name FROM bc_objects', 'DELETE FROM Notes WHERE Texte In (SELECT name FROM bc_objects)', 'UPDATE Notes SET Texte = bc_meta.value'])
    await expect(runAction(db, { kind: 'sql', sql }, {}, { skipFailures: false, replaceTable: false }, ctx), sql).rejects.toThrow(/reservedName/);
  expect(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'Copie'").get()).toBeUndefined();
});
