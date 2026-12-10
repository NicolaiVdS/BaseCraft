// The values of a page of records, read by the parent's key: exact, through the index of the values table's primary key (a table of multivalued values).
import { beforeEach, describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { localeInfo } from '../../shared/locale-format';
import { f, t } from '../../shared/test-fixtures';
import type { FieldDef } from '../../shared/field-types';
import { registerFunctions, SYSTEM_DDL } from './file-format';
import { keyedSql, readRowsByKey } from './rows';
import { saveRelation } from './relations';
import { createTable, tableDesign } from './schema';

let db: DatabaseSync;
const fresh = () => { db = new DatabaseSync(':memory:'); registerFunctions(db); for (const ddl of SYSTEM_DDL) db.exec(ddl); };
beforeEach(fresh);

/** A parent with `keys` as its primary key and a values table `P_V` whose key is the parent's key and a value. */
function make(keys: FieldDef[], enforce = true) {
  createTable(db, t('P', [...keys, f('Nom', 'shortText')]));
  const copies = keys.map((k) => ({ ...k, props: { ...k.props, type: k.props.type === 'autoNumber' ? ('number' as const) : k.props.type, ...(k.props.type === 'autoNumber' ? { numberSize: 'longInteger' as const } : {}) } }));
  createTable(db, t('P_V', [...copies, f('V', 'shortText', { primaryKey: true })]));
  const r = saveRelation(db, { name: '', parentTable: 'P', parentFields: keys.map((k) => k.name), childTable: 'P_V', childFields: keys.map((k) => k.name), enforce, cascadeUpdate: true, cascadeDelete: true, joinType: 1 }, null, localeInfo('en-US'));
  expect(r.ok).toBe(true);
  return { values: tableDesign(db, 'P_V'), names: keys.map((k) => k.name) };
}
const read = (m: ReturnType<typeof make>, keys: unknown[][], limit = 100, offset = 0) =>
  readRowsByKey(db, m.values, { fields: m.names, keys: keys as never }, offset, limit);
const pk = (name: string, type: 'number' | 'shortText' | 'dateTime' = 'number', extra = {}) => f(name, type, { primaryKey: true, ...extra });

describe('readRowsByKey', () => {
  it('reads the values of a number key, by the primary key index, in the order of the table', () => {
    const m = make([pk('N', 'number', { numberSize: 'longInteger' })]);
    db.exec("INSERT INTO P VALUES (1,'a'),(2,'b'),(3,'c'); INSERT INTO P_V VALUES (1,'x'),(2,'y'),(1,'z'),(3,'w')");
    const p = read(m, [[1], [3]])!;
    expect(p.rows.map((r) => r.values)).toEqual([[1, 'x'], [1, 'z'], [3, 'w']]);
    expect(p.rows.map((r) => r.rowid)).toEqual([1, 3, 4]);
    expect(read(m, [[9]])!.rows).toEqual([]);
    expect(read(m, [])!.rows).toEqual([]);
    expect(read(m, [[1], [2], [3]], 2, 1)!.rows.map((r) => r.values)).toEqual([[2, 'y'], [1, 'z']]);   // offset and limit follow the rowid order
  });
  it('searches the index and scans nothing', () => {
    const m = make([pk('N', 'number', { numberSize: 'longInteger' }), pk('K2', 'shortText')]);
    for (const names of [['N'], ['N', 'K2']]) {
      const sql = keyedSql(db, m.values, names);
      const plan = (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...(names.length === 1 ? [1] : [1, 'a'])) as { detail: string }[]).map((x) => x.detail).join(' | ');
      expect(plan, sql).toMatch(/SEARCH P_V USING (COVERING )?INDEX sqlite_autoindex_P_V_1/);
      expect(plan, sql).not.toMatch(/SCAN P_V/);
    }
  });
  it('a key of several fields: the pairs only, not their cross product', () => {
    const m = make([pk('N', 'number', { numberSize: 'longInteger' }), pk('K2', 'shortText')]);
    db.exec("INSERT INTO P VALUES (1,'A','a'),(1,'B','b'),(2,'A','c'),(2,'B','d'); INSERT INTO P_V VALUES (1,'A','p'),(1,'B','q'),(2,'A','r'),(2,'B','s')");
    expect(read(m, [[1, 'A'], [2, 'B']])!.rows.map((r) => r.values)).toEqual([[1, 'A', 'p'], [2, 'B', 's']]);
    expect(read(m, [[1, 'B']])!.rows.map((r) => r.values)).toEqual([[1, 'B', 'q']]);
  });
  it('a text key with accents and capitals: the bytes the foreign key holds (an enforced relationship), found as stored, never a near spelling', () => {
    const m = make([pk('Code', 'shortText')]);
    db.exec("INSERT INTO P VALUES ('Été','a'),('ete','b'),('ÉTÉ','c'); INSERT INTO P_V VALUES ('Été','x'),('ete','y'),('ÉTÉ','z')");
    expect(read(m, [['Été']])!.rows.map((r) => r.values)).toEqual([['Été', 'x']]);
    expect(read(m, [['ÉTÉ'], ['ete']])!.rows.map((r) => r.values)).toEqual([['ete', 'y'], ['ÉTÉ', 'z']]);
  });
  it('a decimal key, a date key and a GUID key are compared as stored', () => {
    const dec = make([pk('N', 'number', { numberSize: 'decimal' })]);
    db.exec("INSERT INTO P VALUES ('1.50','a'),('1.5','b'); INSERT INTO P_V VALUES ('1.50','x'),('1.5','y')");
    expect(read(dec, [['1.50']])!.rows.map((r) => r.values)).toEqual([['1.50', 'x']]);
    fresh();
    const date = make([pk('D', 'dateTime')]);
    db.exec("INSERT INTO P VALUES ('2026-12-07T10:30:00','a'); INSERT INTO P_V VALUES ('2026-12-07T10:30:00','x')");
    expect(read(date, [['2026-12-07T10:30:00']])!.rows.map((r) => r.values)).toEqual([['2026-12-07T10:30:00', 'x']]);
    fresh();
    const guid = make([pk('G', 'shortText', { size: 38 })]);
    db.exec("INSERT INTO P VALUES ('{0A1B2C3D-0000-4000-8000-000000000001}','a'); INSERT INTO P_V VALUES ('{0A1B2C3D-0000-4000-8000-000000000001}','x')");
    expect(read(guid, [['{0A1B2C3D-0000-4000-8000-000000000001}']])!.rows).toHaveLength(1);
  });
  it('says nothing (the caller reads by criteria) for a relationship that is not enforced, an unknown field, or fields no foreign key joins', () => {
    const m = make([pk('N', 'number', { numberSize: 'longInteger' })], false);
    db.exec("INSERT INTO P VALUES (1,'a'); INSERT INTO P_V VALUES (1,'x')");
    expect(read(m, [[1]])).toBeUndefined();
    fresh();
    const e = make([pk('N', 'number', { numberSize: 'longInteger' })]);
    expect(() => readRowsByKey(db, e.values, { fields: ['Nope'], keys: [[1]] }, 0, 5)).toThrow('bc:notFound');
    expect(readRowsByKey(db, e.values, { fields: ['V'], keys: [['x']] }, 0, 5)).toBeUndefined();
  });
});
