import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { defaultProps } from '../../shared/field-types';
import { createTable } from './schema';
import { inTransaction } from './tx';
import {
  APPLICATION_ID,
  BaseFileError,
  createBaseFile,
  openBaseFile,
  setTestSynchronous,
  type Migration,
} from './file-format';

let dir: string;
let p: string;
beforeEach(() => {
  setTestSynchronous('FULL'); // this file is about what the application does: the vitest setup file's OFF is for the others
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcff-'));
  p = path.join(dir, 'test.basecraft');
});
afterEach(() => { setTestSynchronous('OFF'); fs.rmSync(dir, { recursive: true, force: true }); });

function expectCode(fn: () => unknown, code: string): void {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(BaseFileError);
    expect((e as BaseFileError).code).toBe(code);
    return;
  }
  throw new Error('expected BaseFileError ' + code);
}
function makeFile(kind: string): Buffer {
  if (kind === 'empty') fs.writeFileSync(p, '');
  else if (kind === 'text') fs.writeFileSync(p, 'hello');
  else {
    const db = new DatabaseSync(p);
    if (kind === 'wal') db.exec('PRAGMA journal_mode=WAL');
    db.exec('CREATE TABLE t(x)');
    db.close();
  }
  return fs.readFileSync(p);
}
function editMeta(sql: string): Buffer {
  createBaseFile(p, '0.1.0');
  const db = new DatabaseSync(p);
  db.exec(sql);
  db.close();
  return fs.readFileSync(p);
}
function metaValue(file: string, key: string): string | undefined {
  const db = new DatabaseSync(file, { readOnly: true });
  const r = db.prepare('SELECT value FROM bc_meta WHERE key = ?').get(key) as { value: string } | undefined;
  db.close();
  return r?.value;
}
function tableExists(db: DatabaseSync, name: string): boolean {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?").get(name);
}

describe('file-format', () => {
  it('creates and opens a BaseCraft file', () => {
    createBaseFile(p, '0.1.0');
    const b = openBaseFile(p, 'write', '0.1.0');
    expect(b.meta).toMatchObject({ formatMajor: 1, formatMinor: 5, appVersion: '0.1.0', options: {} });
    expect(b.meta.dbUuid).toMatch(/^[0-9a-f-]{36}$/);
    expect(b.db.prepare('PRAGMA application_id').get()).toEqual({ application_id: APPLICATION_ID });
    expect(b.db.prepare('PRAGMA journal_mode').get()).toEqual({ journal_mode: 'delete' });
    expect(b.db.prepare("SELECT bc_fold('Éte') AS v").get()).toEqual({ v: 'ete' });
    b.db.close();
  });
  it('a view of the file cannot call an application function that is not safe for the schema (trusted_schema is off)', () => {
    createBaseFile(p, '0.1.0');
    const raw = new DatabaseSync(p);
    raw.exec(`CREATE VIEW V AS SELECT bc_fold('Éte') AS v`);
    raw.close();
    const b = openBaseFile(p, 'write', '0.1.0');
    expect(b.db.prepare('PRAGMA trusted_schema').get()).toEqual({ trusted_schema: 0 });
    expect(() => b.db.prepare('SELECT * FROM V').all()).toThrow(/unsafe use of/);
    expect(b.db.prepare("SELECT bc_fold('Éte') AS v").get()).toEqual({ v: 'ete' });   // the application's own statements still call it
    b.db.close();
  });
  it('refuses to overwrite', () => {
    createBaseFile(p, '0.1.0');
    expectCode(() => createBaseFile(p, '0.1.0'), 'exists');
  });
  it.each(['empty', 'text', 'plainSqlite', 'wal'])('rejects %s file and leaves it untouched', (kind) => {
    const before = makeFile(kind);
    const files = fs.readdirSync(dir);
    expectCode(() => openBaseFile(p, 'write', '0.1.0'), 'notBasecraft');
    expect(fs.readFileSync(p)).toEqual(before);
    expect(fs.readdirSync(dir)).toEqual(files);
  });
  it('a base whose first page is overwritten is told damaged (its other pages are there), a file that is no database is not', () => {
    createBaseFile(p, '0.1.0');
    const d = openBaseFile(p, 'write', '0.1.0').db;
    createTable(d, { name: 'T', fields: [{ name: 'Id', props: defaultProps('autoNumber') }, { name: 'Note', props: defaultProps('longText') }] });
    inTransaction(d, () => { for (let i = 0; i < 600; i++) d.prepare('INSERT INTO T (Note) VALUES (?)').run('x'.repeat(40 + i % 50)); });   // one write to the disk, not 600
    d.close();
    const fd = fs.openSync(p, 'r+');
    fs.writeSync(fd, Buffer.alloc(4096), 0, 4096, 0);
    fs.closeSync(fd);
    expectCode(() => openBaseFile(p, 'write', '0.1.0'), 'damaged');
    fs.writeFileSync(p, Buffer.from('not a database at all\n'.repeat(1000)));
    expectCode(() => openBaseFile(p, 'write', '0.1.0'), 'notBasecraft');
  });
  it('refuses newer major, untouched', () => {
    const before = editMeta("UPDATE bc_meta SET value='2' WHERE key='format_major'");
    expectCode(() => openBaseFile(p, 'write', '0.1.0'), 'newerMajor');
    expect(fs.readFileSync(p)).toEqual(before);
  });
  it('opens newer minor and keeps unknown meta keys', () => {
    editMeta("UPDATE bc_meta SET value='5' WHERE key='format_minor'; INSERT INTO bc_meta VALUES ('futureKey','x')");
    const b = openBaseFile(p, 'write', '0.1.0');
    b.db.close();
    expect(metaValue(p, 'futureKey')).toBe('x');
    expect(b.meta.formatMinor).toBe(5);
  });
  // shell-05, db-tools-04: a missing file and a damaged one are not the same message
  it('a file that is not there is fileMissing, with its path', () => {
    const gone = path.join(dir, 'gone.basecraft');
    expectCode(() => openBaseFile(gone, 'write', '0.1.0'), 'fileMissing');
    try { openBaseFile(gone, 'write', '0.1.0'); } catch (e) { expect((e as { path?: string }).path).toBe(gone); }
  });
  it('a file cut short (its header is intact) is damaged, not cannotOpen', () => {
    const db = new DatabaseSync(p);
    db.exec(`PRAGMA application_id=${APPLICATION_ID}; CREATE TABLE bc_meta(key,value); CREATE TABLE t(x)`);
    inTransaction(db, () => { for (let i = 0; i < 400; i++) db.prepare('INSERT INTO t VALUES (?)').run('x'.repeat(500)); });
    db.close();
    fs.truncateSync(p, Math.floor(fs.statSync(p).size * 0.6));
    expectCode(() => openBaseFile(p, 'readOnly', '0.1.0'), 'damaged');
  });
  it('application_id without bc_meta is cannotOpen', () => {
    const db = new DatabaseSync(p);
    db.exec(`PRAGMA application_id=${APPLICATION_ID}; CREATE TABLE t(x)`);
    db.close();
    const before = fs.readFileSync(p);
    expectCode(() => openBaseFile(p, 'write', '0.1.0'), 'cannotOpen');
    expect(fs.readFileSync(p)).toEqual(before);
  });
  it.each(["''", "'-1'", "'x'", "'1.5'"])('damaged format_major %s is cannotOpen, untouched', (v) => {
    const before = editMeta(`UPDATE bc_meta SET value=${v} WHERE key='format_major'`);
    expectCode(() => openBaseFile(p, 'write', '0.1.0', { current: { major: 2, minor: 0 }, migrations: m }), 'cannotOpen');
    expect(fs.readFileSync(p)).toEqual(before);
    expect(fs.readdirSync(dir)).toEqual(['test.basecraft']);
  });
  it('older major without a migration reaching current is cannotOpen, no backup', () => {
    createBaseFile(p, '0.1.0');
    const before = fs.readFileSync(p);
    expectCode(() => openBaseFile(p, 'write', '0.1.0', { current: { major: 2, minor: 0 }, migrations: [] }), 'cannotOpen');
    expect(fs.readFileSync(p)).toEqual(before);
    expect(fs.readdirSync(dir)).toEqual(['test.basecraft']);
  });
  it('write open updates app_version, readOnly does not', () => {
    createBaseFile(p, '0.1.0');
    openBaseFile(p, 'readOnly', '0.2.0').db.close();
    expect(metaValue(p, 'app_version')).toBe('0.1.0');
    const b = openBaseFile(p, 'write', '0.2.0');
    expect(b.meta.appVersion).toBe('0.2.0');
    b.db.close();
    expect(metaValue(p, 'app_version')).toBe('0.2.0');
  });
  it('a write connection commits with synchronous=FULL; only the test switch lowers it, for the connections opened after', () => {
    createBaseFile(p, '0.1.0');
    const sync = (mode: 'write' | 'readOnly') => { const b = openBaseFile(p, mode, '0.1.0'); const v = (b.db.prepare('PRAGMA synchronous').get() as { synchronous: number }).synchronous; b.db.close(); return v; };
    expect(sync('write')).toBe(2);   // FULL
    setTestSynchronous('OFF');
    expect(sync('write')).toBe(0);
    setTestSynchronous('FULL');
    expect(sync('write')).toBe(2);
  });
  it('recovers a crashed base (hot journal) in write mode; readOnly is cannotOpen', () => {
    createBaseFile(p, '0.1.0');
    const w = new DatabaseSync(p);
    w.exec('PRAGMA cache_size=5; CREATE TABLE big(x)');
    w.exec('BEGIN');
    for (let i = 0; i < 300; i++) w.prepare('INSERT INTO big VALUES (?)').run('y'.repeat(2000) + i);
    w.exec("UPDATE bc_meta SET value='0.9.9' WHERE key='app_version'");
    const c = path.join(dir, 'crashed.basecraft');
    fs.copyFileSync(p, c);
    fs.copyFileSync(p + '-journal', c + '-journal');
    w.exec('ROLLBACK');
    w.close();
    expectCode(() => openBaseFile(c, 'readOnly', '0.1.0'), 'cannotOpen');
    const b = openBaseFile(c, 'write', '0.1.0');
    expect(b.meta.appVersion).toBe('0.1.0');
    expect(b.db.prepare('SELECT count(*) AS n FROM big').get()).toEqual({ n: 0 });
    b.db.close();
  });
  const m: Migration[] = [{ toMajor: 2, toMinor: 0, up: (db) => db.exec('CREATE TABLE bc_marker(x)') }];
  const cur = { major: 2, minor: 0 };
  it('migrates older major with a byte-identical backup', () => {
    createBaseFile(p, '0.1.0');
    const original = fs.readFileSync(p);
    const b = openBaseFile(p, 'write', '0.1.0', { current: cur, migrations: m, now: () => new Date('2026-10-21T10:00:00') });
    expect(b.migrated).toBe(true);
    expect(b.backupPath).toMatch(/test\.backup-20261021-100000\.basecraft$/);
    expect(fs.readFileSync(b.backupPath!)).toEqual(original);
    expect(tableExists(b.db, 'bc_marker')).toBe(true);
    expect(b.meta.formatMajor).toBe(2);
    b.db.close();
    expect(metaValue(p, 'format_major')).toBe('2');
  });
  it('a migration retried within the same second gets its own backup name', () => {
    createBaseFile(p, '0.1.0');
    const now = () => new Date('2026-10-21T10:00:00');
    fs.writeFileSync(path.join(dir, 'test.backup-20261021-100000.basecraft'), 'previous attempt');
    const b = openBaseFile(p, 'write', '0.1.0', { current: cur, migrations: m, now });
    expect(b.backupPath).toMatch(/test\.backup-20261021-100000-1\.basecraft$/);
    expect(fs.readFileSync(path.join(dir, 'test.backup-20261021-100000.basecraft'), 'utf8')).toBe('previous attempt');
    b.db.close();
  });
  it('a file another process migrates while this one waits is not migrated twice, nor stamped back', () => {
    for (const other of [{ major: 2, minor: 0 }, { major: 2, minor: 1 }]) {
      const p = path.join(dir, `race-${other.minor}.basecraft`);
      createBaseFile(p, '0.0.1');
      let runs = 0;
      const m: Migration[] = [{ toMajor: 2, toMinor: 0, up: (d) => { runs++; d.exec('CREATE TABLE once (x)'); } }, { toMajor: 2, toMinor: 1, up: (d) => d.exec('CREATE TABLE later (x)') }];
      // the clock is read for the backup's name, after the list of migrations is made: the other opening comes in there
      let inside = false;
      const now = () => { if (!inside) { inside = true; openBaseFile(p, 'write', '0.2.0', { current: other, migrations: m }).db.close(); } return new Date('2026-10-21T10:00:00'); };
      const b = openBaseFile(p, 'write', '0.1.0', { current: { major: 2, minor: 0 }, migrations: m, now });
      expect([runs, b.meta.formatMajor, b.meta.formatMinor]).toEqual([1, 2, other.minor]);
      b.db.close();
    }
  });
  it('failing migration rolls back and keeps the backup', () => {
    createBaseFile(p, '0.1.0');
    const bad: Migration[] = [{ toMajor: 2, toMinor: 0, up: (db) => { db.exec('CREATE TABLE bc_marker(x)'); throw new Error('boom'); } }];
    expect(() => openBaseFile(p, 'write', '0.1.0', { current: cur, migrations: bad })).toThrow('boom');
    expect(fs.readdirSync(dir).filter((f) => f.includes('.backup-'))).toHaveLength(1);
    const db = new DatabaseSync(p, { readOnly: true });
    expect(tableExists(db, 'bc_marker')).toBe(false);
    db.close();
    expect(metaValue(p, 'format_major')).toBe('1');
  });
  it('migrate: false refuses an older base and leaves it untouched', () => {
    createBaseFile(p, '0.1.0');
    const raw = new DatabaseSync(p);
    raw.exec("DROP TABLE bc_resources; DROP TABLE bc_links; DROP TABLE bc_sources; DROP TABLE bc_objects; UPDATE bc_meta SET value='1' WHERE key='format_minor'"); // a 1.1 base, as A2 wrote it
    raw.close();
    const before = fs.readFileSync(p);
    const files = fs.readdirSync(dir);
    for (const mode of ['write', 'readOnly'] as const) expectCode(() => openBaseFile(p, mode, '9.9.9', { migrate: false }), 'needsDesigner');
    expect(fs.readFileSync(p)).toEqual(before); // no backup, no migration, no app_version stamp
    expect(fs.readdirSync(dir)).toEqual(files);
  });
  it('migrate: false opens a current or newer-minor base', () => {
    createBaseFile(p, '0.1.0');
    openBaseFile(p, 'write', '0.1.0', { migrate: false }).db.close(); // current
    const raw = new DatabaseSync(p);
    raw.exec("UPDATE bc_meta SET value='5' WHERE key='format_minor'; INSERT INTO bc_meta VALUES ('futureKey','x')");
    raw.close();
    const b = openBaseFile(p, 'write', '0.1.0', { migrate: false });
    b.db.close();
    expect(b.meta.formatMinor).toBe(5);
    expect(metaValue(p, 'futureKey')).toBe('x');
  });
  it.each(['write', 'readOnly'] as const)('olderMinorAsIs opens an older minor as it is (%s): no migration, no backup, format kept', (mode) => {
    createBaseFile(p, '0.1.0');
    const raw = new DatabaseSync(p);
    raw.exec("DROP TABLE bc_links; DROP TABLE bc_sources; UPDATE bc_meta SET value='2' WHERE key='format_minor'"); // a 1.2 base, as B5 wrote it
    raw.close();
    const files = fs.readdirSync(dir);
    const b = openBaseFile(p, mode, '0.1.0', { olderMinorAsIs: true });
    expect(b).toMatchObject({ migrated: false, backupPath: undefined, meta: { formatMajor: 1, formatMinor: 2 } });
    expect(tableExists(b.db, 'bc_links')).toBe(false);
    b.db.close();
    expect(metaValue(p, 'format_minor')).toBe('2');
    expect(fs.readdirSync(dir)).toEqual(files);
  });
  it('olderMinorAsIs never stamps app_version, even in write mode (a linked file)', () => {
    createBaseFile(p, '0.0.0');
    openBaseFile(p, 'write', '9.9.9', { olderMinorAsIs: true }).db.close();
    expect(metaValue(p, 'app_version')).toBe('0.0.0');
  });
  it.each(['write', 'readOnly'] as const)('olderMinorAsIs refuses an older major (%s) with needsDesigner: no backup, no migration, bytes untouched', (mode) => {
    createBaseFile(p, '0.1.0');
    const before = fs.readFileSync(p);
    const files = fs.readdirSync(dir);
    expectCode(() => openBaseFile(p, mode, '0.2.0', { current: cur, migrations: m, olderMinorAsIs: true }), 'needsDesigner');
    expect(fs.readFileSync(p)).toEqual(before); // no migration, no app_version stamp
    expect(fs.readdirSync(dir)).toEqual(files); // no backup
  });
  it('olderMinorAsIs still refuses a newer major', () => {
    const before = editMeta("UPDATE bc_meta SET value='2' WHERE key='format_major'");
    expectCode(() => openBaseFile(p, 'write', '0.1.0', { olderMinorAsIs: true }), 'newerMajor');
    expect(fs.readFileSync(p)).toEqual(before);
  });
  it('read-only open never migrates', () => {
    createBaseFile(p, '0.1.0');
    expectCode(() => openBaseFile(p, 'readOnly', '0.1.0', { current: cur, migrations: m }), 'needsMigration');
    expect(fs.readdirSync(dir)).toEqual(['test.basecraft']);
  });
});
