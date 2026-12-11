import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync as Db } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import en from '../../shared/i18n/en.json';
import { localeInfo } from '../../shared/locale-format';
import { createBaseFile, openBaseFile } from '../db/file-format';
import { tableDesign } from '../db/schema';
import { liveDriver, makeLiveSource } from './odbc.live';
import {
  connectionString, failureText, importOdbcTable, plainNumber, zoned, isqlFailed, isqlRunner, isqlTable, kindOfSqlType, odbcFields, odbcLabel, powershellRunner, type OdbcRunner,
} from './odbc';
import type { ImportTexts } from './text-import';

const info = localeInfo('fr-FR');
const texts: ImportTexts = {
  fieldPrefix: 'Champ', idName: 'N°', errorSuffix: '_ErreursImportation',
  errorFields: { error: 'Erreur', field: 'Champ', line: 'Ligne' }, messages: en.fieldError, log: en.importText.log,
};
const req = (o: Partial<Parameters<typeof connectionString>[0]> = {}) => ({ dsn: '', connection: '', user: '', password: '', ...o });

describe('connection string', () => {
  it('a DSN or a string, then the login; braces for what would end a value', () => {
    expect(connectionString(req({ dsn: 'Sales' }))).toBe('DSN=Sales');
    expect(connectionString(req({ dsn: 'Sales', user: 'bob', password: 'p' }))).toBe('DSN=Sales;UID=bob;PWD=p');
    expect(connectionString(req({ connection: 'Driver={SQLite3 ODBC Driver};Database=C:\\x.db;;', password: 'a;b}c' }))).toBe('Driver={SQLite3 ODBC Driver};Database=C:\\x.db;PWD={a;b}}c}');
    expect(connectionString(req({ dsn: 'My DSN', user: ' u' }))).toBe('DSN=My DSN;UID={ u}');
  });
  it('the label never carries a login', () => {
    expect(odbcLabel(req({ dsn: 'Sales', password: 'secret' }))).toBe('Sales');
    expect(odbcLabel(req({ connection: 'Driver={X};Server=s;UID=bob;PWD={a;b};Database=d' }))).toBe('Driver={X};Server=s;UID=***;PWD=***;Database=d');
  });
});

describe('isql output', () => {
  it('SQL types as kinds', () => {
    expect([[4, 10], [-7, 1], [93, 19], [12, 50], [12, 5000], [-1, 0], [-2, 4], [8, 53], [3, 10]].map(([t, s]) => kindOfSqlType(t!, s!)))
      .toEqual(['int', 'bool', 'date', 'text', 'longText', 'longText', 'other', 'float', 'decimal']);
  });
  it('a table or schema name with a line break or another control character is refused before isql is started', async () => {
    for (const t of [{ name: 'Pays\nDROP TABLE Clients', schema: '' }, { name: 'Pays', schema: 'dbo\r' }, { name: 'a\u0000b', schema: '' }, { name: 'a"b', schema: '' }])
      await expect(isqlRunner().read('Driver=x', t)).rejects.toThrow('bc:odbc|failed|');   // an absent isql would say unavailable
  });
  it('a missing program is bc:odbc|unavailable', async () => {
    // isql is absent on a Windows runner, and may be absent elsewhere: either way the error is a bc: one, never a crash
    await expect(isqlRunner().dsns().then(() => 'ok', (e: Error) => e.message)).resolves.toMatch(/^(ok|bc:odbc\|)/);
  });
});

/** isql -w's bytes for `header` and `rows` (null: NULL), as unixODBC 2.3.14 writes them. */
const isqlHtml = (header: string[], rows: (Buffer | string | null)[][]): Buffer => Buffer.concat([
  Buffer.from(`<table BORDER>\n<tr BGCOLOR=#000099>\n${header.map((h) => `<td>\n<font face=Arial,Helvetica><font color=#FFFFFF>\n${h}\n</font></font>\n</td>\n`).join('')}</tr>\n`),
  ...rows.flatMap((r) => [Buffer.from('<tr>\n'), ...r.flatMap((v) => [Buffer.from('<td>\n<font face=Arial,Helvetica>\n'), Buffer.from(v ?? '\n'), Buffer.from('</font>\n</td>\n')]), Buffer.from('</tr>\n')]),
  Buffer.from('</table>\n'),
]);
const parseHtml = (b: Buffer, chunk = b.length || 1, max?: number) => {
  const t = isqlTable(max);
  for (let i = 0; i < b.length; i += chunk) t.push(b.subarray(i, i + chunk));
  return t.end();
};

describe('isql -w output', () => {
  const out = isqlHtml(['Nr', 'Naam', 'OrderDatum', 'Memo'], [
    ['1', 'Zoé', Buffer.from([0x0f, 0x0a, 0xe5, 0x07]), null], // a Btrieve date 15/10/2021: a line feed, a byte that is not UTF-8
    ['2', Buffer.from([0x42, 0x75, 0x6c, 0x74, 0xe9]), Buffer.from([0x1f, 0x0c, 0xe2, 0x07]), ''], // `Bulté` in Windows-1252; 0x1F, the old separator
  ]);
  const want = { header: ['Nr', 'Naam', 'OrderDatum', 'Memo'], rows: [['1', 'Zoé', '\x0f\nå\x07', null], ['2', 'Bulté', '\x1f\x0câ\x07', '']] };
  it('keeps every byte of a value, tells NULL from an empty text, reads a value that is not UTF-8 as Windows-1252', () => {
    expect(parseHtml(out)).toEqual(want);
  });
  it('gives the same table wherever the output is cut', () => {
    for (let k = 1; k < out.length; k++) {
      const t = isqlTable();
      t.push(out.subarray(0, k)); t.push(out.subarray(k));
      expect(t.end()).toEqual(want);
    }
    expect(parseHtml(out, 1)).toEqual(want);
  });
  it('refuses a row short of a value, a table cut short, and values past the limit', () => {
    const short = Buffer.from(out.toString('latin1').replace('<td>\n<font face=Arial,Helvetica>\n1</font>\n</td>\n', ''), 'latin1');
    expect(() => parseHtml(short)).toThrow('bc:odbc|failed|malformed isql output');
    expect(() => parseHtml(out.subarray(0, out.length - 30))).toThrow('bc:odbc|failed|malformed isql output');
    expect(() => parseHtml(out, out.length, 10)).toThrow('bc:odbc|failed|result too large'); // 20 bytes of values
    expect(parseHtml(out, out.length, 20)).toEqual(want);
  });
  it('no output is no table', () => {
    expect(parseHtml(Buffer.alloc(0))).toEqual({ header: [], rows: [] });
  });
});

describe.skipIf(process.platform === 'win32')('isql runner (a stand-in isql on PATH)', () => {
  let dir: string;
  const path0 = process.env.PATH;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcisql-'));
    fs.writeFileSync(path.join(dir, 'help.html'), isqlHtml(['TABLE_NAME', 'COLUMN_NAME', 'DATA_TYPE', 'COLUMN_SIZE'], [['Ord', 'Nr', '4', '10'], ['Ord', 'OrderDatum', '1', '4']]));
    fs.writeFileSync(path.join(dir, 'data.html'), isqlHtml(['Nr', 'OrderDatum'], [['1', Buffer.from([0x0f, 0x0a, 0xe5, 0x07])], ['2', null]]));
    fs.writeFileSync(path.join(dir, 'bad.html'), Buffer.from(isqlHtml(['Nr', 'OrderDatum'], [['1', 'x']]).toString('latin1').replace('<td>\n<font face=Arial,Helvetica>\n1</font>\n</td>\n', ''), 'latin1'));
    // answers `isql -b -v -c -w -k <conn>` only: the statement on stdin picks the output
    fs.writeFileSync(path.join(dir, 'isql'), `#!/bin/sh\n[ "$4" = "-w" ] || exit 9\nread line\ncase "$line" in\n  help*) cat '${dir}/help.html' ;;\n  *Bad*) cat '${dir}/bad.html' ;;\n  *) cat '${dir}/data.html' ;;\nesac\n`, { mode: 0o755 });
    process.env.PATH = `${dir}${path.delimiter}${path0}`;
  });
  afterAll(() => { process.env.PATH = path0; fs.rmSync(dir, { recursive: true, force: true }); });
  it('reads values holding a line feed or a byte that is not UTF-8, and NULL', async () => {
    const r = await isqlRunner().read('DSN=x', { name: 'Ord', schema: '' });
    expect(r.columns).toEqual([{ name: 'Nr', kind: 'int', size: 10 }, { name: 'OrderDatum', kind: 'text', size: 4 }]);
    expect(r.rows).toEqual([['1', '\x0f\nå\x07'], ['2', null]]);
  });
  it('a malformed table refuses the read', async () => {
    await expect(isqlRunner().read('DSN=x', { name: 'Bad', schema: '' })).rejects.toThrow('bc:odbc|failed|malformed isql output');
  });
});

describe('isql failure', () => {
  it('a SQL error is exit 0 with [ISQL]ERROR on stderr: the diagnostic on stdout is the message', () => {
    expect(isqlFailed('[ISQL]ERROR: Could not SQLPrepare\n')).toBe(true);
    expect(isqlFailed('')).toBe(false);
    const out = '[37000]ODBC_DuckDB->duckyotties->PrepareStmt\nCatalog Error: Table with name nope does not exist!\n';
    expect(failureText(0, out, '[ISQL]ERROR: Could not SQLPrepare\n')).toBe('[37000]ODBC_DuckDB->duckyotties->PrepareStmt Catalog Error: Table with name nope does not exist!');
    expect(failureText(1, '', 'boom\nmore')).toBe('boom');
    expect(failureText(3, '', '')).toBe('exit 3');
  });
});

describe('fields', () => {
  it('names made valid and unique, a binary column skipped and named', () => {
    const r = odbcFields([{ name: 'id', kind: 'int', size: 10 }, { name: 'ID', kind: 'text', size: 600 }, { name: 'photo', kind: 'other', size: 0 }, { name: 'a.b', kind: 'text', size: 20 }]);
    expect(r.fields.map((f) => [f.name, f.type, f.skip, f.size])).toEqual([
      ['id', 'longInteger', false, undefined], ['ID_2', 'shortText', false, 255], ['photo', 'shortText', true, undefined], ['a_b', 'shortText', false, 20]]);
    expect(r.skipped).toEqual(['photo']);
  });
  it('a DECIMAL of more than 15 significant digits is kept whole as text, never a Double', () => {
    const r = odbcFields([{ name: 'm', kind: 'decimal', size: 30 }, { name: 'n', kind: 'decimal', size: 12 }], [['12345678901234567890.1234567890', '12.50'], ['-0.0000000001', null]]);
    expect(r.fields.map((f) => [f.type, f.size])).toEqual([['shortText', 31], ['double', undefined]]);
  });
  it('the type keeps every value: beyond 32 bits a Double, beyond 15 digits whole as text, a text longer than declared widened', () => {
    const cols = [{ name: 'a', kind: 'int' as const, size: 10 }, { name: 'b', kind: 'float' as const, size: 19 }, { name: 'c', kind: 'text' as const, size: 4 }, { name: 'd', kind: 'text' as const, size: 4 },
      { name: 'e', kind: 'int' as const, size: 10 }];
    const long = 'x'.repeat(300);
    const r = odbcFields(cols, [['3000000000', '9007199254740993', 'abcdefgh', long, '5'], [null, '1.5', null, null, null]]);
    expect(r.fields.map((f) => [f.type, f.size])).toEqual([['double', undefined], ['shortText', 16], ['shortText', 8], ['longText', undefined], ['longInteger', undefined]]);
  });
});

describe('import with a fake runner', () => {
  let dir: string; let db: Db;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcodbc-'));
    createBaseFile(path.join(dir, 't.basecraft'), '0.0.0');
    db = openBaseFile(path.join(dir, 't.basecraft'), 'write', '0.0.0').db;
  });
  afterAll(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const runner: OdbcRunner = {
    dsns: async () => [], tables: async () => [{ name: 'Clients', schema: '' }], exec: async () => ({ columns: [], rows: [], affected: 0 }),
    read: async () => ({
      columns: [{ name: 'id', kind: 'int', size: 10 }, { name: 'nom', kind: 'text', size: 50 }, { name: 'solde', kind: 'float', size: 15 }, { name: 'actif', kind: 'bool', size: 1 },
        { name: 'ne', kind: 'date', size: 19 }, { name: 'photo', kind: 'other', size: 0 }],
      rows: [['1', 'Zoé; "x"', '12.5', '1', '2024-05-17 13:01:02', null], ['2', null, null, '0', null, null]],
    }),
  };
  it('creates the table with typed fields and converted values; the skipped column is reported', async () => {
    const ticks: number[] = [];
    const r = await importOdbcTable(db, runner, 'DSN=x', { name: 'Clients', schema: '' }, 'Clients', info, texts, async (d) => { ticks.push(d); });
    expect(r.result).toMatchObject({ ok: true, table: 'Clients', imported: 2, errors: 0 });
    expect(r.skipped).toEqual(['photo']);
    expect(ticks.at(-1)).toBe(2);
    expect(tableDesign(db, 'Clients').fields.map((f) => [f.name, f.props.type])).toEqual([['id', 'number'], ['nom', 'shortText'], ['solde', 'number'], ['actif', 'yesNo'], ['ne', 'dateTime']]);
    const rows = db.prepare('SELECT * FROM "Clients" ORDER BY rowid').all() as Record<string, unknown>[];
    expect(rows.map((x) => [x.id, x.nom, x.solde, x.actif])).toEqual([[1, 'Zoé; "x"', 12.5, 1], [2, null, null, 0]]);
    expect(String(rows[0]!.ne)).toContain('2024-05-17');
    expect(rows[1]!.ne).toBeNull();
  });
  it('ticks 0 of 0 before the read; a failed read names its table, another error is left as it was', async () => {
    const ticks: [number, number][] = [];
    await importOdbcTable(db, runner, 'DSN=x', { name: 'Clients', schema: '' }, 'Clients2', info, texts, async (d, t) => { ticks.push([d, t]); });
    expect(ticks[0]).toEqual([0, 0]);
    const big: OdbcRunner = { ...runner, read: async () => { throw new Error('bc:odbc|failed|result too large'); } };
    await expect(importOdbcTable(db, big, 'DSN=x', { name: 'Verka', schema: '' }, 'Verka', info, texts, async () => {})).rejects.toThrow(/^bc:odbc\|failed\|result too large \(table Verka\)$/);
    const gone: OdbcRunner = { ...runner, read: async () => { throw new Error('bc:odbc|unavailable|isql'); } };
    await expect(importOdbcTable(db, gone, 'DSN=x', { name: 'Verka', schema: '' }, 'Verka', info, texts, async () => {})).rejects.toThrow(/^bc:odbc\|unavailable\|isql$/);
  });
});

// Live: the real reader against a SQLite file through the SQLite ODBC driver (see odbc.live.ts).
const driver = liveDriver();
describe.skipIf(!driver)('live ODBC source', () => {
  let dir: string; let conn: string;
  const runner = process.platform === 'win32' ? powershellRunner(path.resolve(__dirname, '../../../resources/odbc.ps1')) : isqlRunner();
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcodbc-live-'));
    const file = path.join(dir, 'src.db');
    makeLiveSource(file);
    conn = `Driver={${driver}};Database=${file}`;
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
  it('lists the tables and reads one with its column kinds', async () => {
    expect((await runner.tables(conn)).map((t) => t.name).sort()).toEqual(['Clients', 'Pays']);
    const r = await runner.read(conn, { name: 'Clients', schema: '' });
    expect(r.columns.map((c) => c.name)).toEqual(['id', 'nom', 'solde', 'actif', 'ne', 'note']);
    expect(r.columns.find((c) => c.name === 'nom')!.kind).toBe('text');
    expect(r.rows[0]![1]).toBe('Zoé "x"; é');
    expect(r.rows[1]![1]).toBeNull();
  });
  it('a wrong source is bc:odbc|failed|…, the password masked', async () => {
    const bad = `Driver={${driver}};Database=${path.join(dir, 'no', 'such.db')};PWD=hunter2`;
    const e = await runner.tables(bad).then(() => '', (x: Error) => x.message);
    expect(e).toMatch(/^bc:odbc\|failed\|/);
    expect(e).not.toContain('hunter2');
  });
  it('refuses a table the source did not list', async () => {
    await expect(runner.read(conn, { name: 'Clients; DROP TABLE Pays', schema: '' })).rejects.toThrow('bc:odbc|failed|');
  });
});

describe('plainNumber', () => {
  it('writes an exponent as digits, leaves anything else', () => {
    expect(plainNumber('1E+20')).toBe('100000000000000000000');
    expect(plainNumber('-2.5E-07')).toBe('-0.00000025');
    expect(plainNumber('1.2345E3')).toBe('1234.5');
    expect(plainNumber('12.5')).toBe('12.5');
    expect(plainNumber('1E+999')).toBe('1E+999');
    expect(plainNumber('1E300')).toHaveLength(301);
  });
});

describe('zoned', () => {
  it('sets a PostgreSQL session to the workstation zone, never another driver, never twice', () => {
    expect(zoned('Driver={PostgreSQL Unicode(x64)};Server=h;')).toMatch(/^Driver=\{PostgreSQL Unicode\(x64\)\};Server=h;ConnSettings=\{SET TIME ZONE '[A-Za-z_+\-/0-9]+'\}$/);
    expect(zoned('Driver={SQLite3 ODBC Driver};Database=x')).toBe('Driver={SQLite3 ODBC Driver};Database=x');
    expect(zoned('Driver={PostgreSQL};ConnSettings={SET x}')).toBe('Driver={PostgreSQL};ConnSettings={SET x}');
  });
});
