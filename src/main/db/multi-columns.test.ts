import { beforeEach, describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { localeInfo } from '../../shared/locale-format';
import { f, t } from '../../shared/test-fixtures';
import { registerFunctions, SYSTEM_DDL } from './file-format';
import { multiColumnsOf } from './multi-columns';
import { countRows, readRows } from './rows';
import { serializeCriteria } from '../../shared/expr/parser';
import { deleteRelation, listRelations, saveRelation } from './relations';
import { createTable, dropTable, renameTable, readTableDesign, tableDesign } from './schema';

let db: DatabaseSync;
beforeEach(() => {
  db = new DatabaseSync(':memory:'); registerFunctions(db); for (const ddl of SYSTEM_DDL) db.exec(ddl);
  createTable(db, t('Clients', [f('N°', 'autoNumber', { primaryKey: true }), f('Nom', 'shortText'), f('Ville', 'shortText')]));
  createTable(db, { ...t('Clients_Couleurs', [f('N°', 'number', { numberSize: 'longInteger', primaryKey: true }), f('Couleurs', 'shortText', { primaryKey: true })]),
    extra: { accessMultivalue: { table: 'Clients', field: 'Couleurs', after: 'Nom' } } });
  const r = saveRelation(db, { name: '', parentTable: 'Clients', parentFields: ['N°'], childTable: 'Clients_Couleurs', childFields: ['N°'], enforce: true, cascadeUpdate: true, cascadeDelete: true, joinType: 1 }, null, localeInfo('en-US'));
  expect(r.ok).toBe(true);
});

describe('multiColumnsOf', () => {
  it('names the column, the field it follows, the table of its values, the keys and the value field', () => {
    expect(multiColumnsOf(db, 'clients')).toEqual([{ field: 'Couleurs', after: 'Nom', values: { table: 'Clients_Couleurs', keys: [{ parent: 'N°', child: 'N°' }], value: 'Couleurs' } }]);
  });
  it('is empty for another table, and for a base without any mark (no table read)', () => {
    expect(multiColumnsOf(db, 'Clients_Couleurs')).toEqual([]);
    const plain = new DatabaseSync(':memory:'); registerFunctions(plain); for (const ddl of SYSTEM_DDL) plain.exec(ddl);
    createTable(plain, t('A', [f('x', 'shortText')]));
    expect(multiColumnsOf(plain, 'A')).toEqual([]);
  });
  it('draws nothing when the relationship was removed, nothing fails', () => {
    deleteRelation(db, listRelations(db)[0]!.name, localeInfo('en-US'));
    expect(multiColumnsOf(db, 'Clients')).toEqual([]);
  });
  it('follows a renamed parent (Name AutoCorrect of the mark) and goes with a dropped table of values', () => {
    renameTable(db, 'Clients', 'Customers');
    expect(multiColumnsOf(db, 'Customers').map((c) => c.values.table)).toEqual(['Clients_Couleurs']);
    expect(tableDesign(db, 'Clients_Couleurs').extra).toMatchObject({ accessMultivalue: { table: 'Customers' } });
    deleteRelation(db, listRelations(db)[0]!.name, localeInfo('en-US'));
    expect(dropTable(db, 'Clients_Couleurs')).toEqual({ ok: true });
    expect(multiColumnsOf(db, 'Customers')).toEqual([]);
  });
});

describe('a filter on a multivalued column', () => {
  const crit = (list: string[]) => serializeCriteria({ k: 'in', e: { k: 'subject' }, list: list.map((v) => ({ k: 'str' as const, v })), not: false });
  beforeEach(() => {
    db.exec("INSERT INTO Clients (Nom) VALUES ('A'), ('B'), ('C'), ('D'); INSERT INTO Clients_Couleurs VALUES (1, 'b'), (1, 'd'), (2, 'a'), (3, 'b')");
  });
  const names = (filter: { field: string; criteria: string }[]) => readRows(db, tableDesign(db, 'Clients'), { offset: 0, limit: 50, filter }, 'en-US').rows.map((r) => r.values[1]);
  it('keeps the rows that hold one of the values, each row once, whatever its other values', () => {
    expect(names([{ field: 'Couleurs', criteria: crit(['b']) }])).toEqual(['A', 'C']);
    expect(names([{ field: 'couleurs', criteria: crit(['b', 'a']) }])).toEqual(['A', 'B', 'C']);   // A holds b and not a, B holds a: each once
    expect(countRows(db, 'Clients', [{ field: 'Couleurs', criteria: crit(['d']) }])).toBe(1);
  });
  it('Is Null keeps the rows that hold none, Is Not Null the others; it combines with a filter on a stored column', () => {
    expect(names([{ field: 'Couleurs', criteria: 'Is Null' }])).toEqual(['D']);
    expect(names([{ field: 'Couleurs', criteria: 'Is Not Null' }])).toEqual(['A', 'B', 'C']);
    expect(names([{ field: 'Couleurs', criteria: crit(['b']) }, { field: 'Nom', criteria: '"C"' }])).toEqual(['C']);
  });
  it('a field the table does not draw is still refused', () => {
    expect(() => names([{ field: 'Nothing', criteria: crit(['b']) }])).toThrow('bc:notFound');
  });
});

describe('a table without any multivalued column pays almost nothing', () => {
  it('multiColumnsOf adds one LIKE over the table properties: a small share of reading the design itself, 200 tables', () => {
    const plain = new DatabaseSync(':memory:'); registerFunctions(plain); for (const ddl of SYSTEM_DDL) plain.exec(ddl);
    for (let i = 0; i < 200; i++) createTable(plain, t(`T${i}`, [f('Id', 'autoNumber', { primaryKey: true }), f('Nom', 'shortText'), f('Note', 'longText')]));
    const time = (fn: () => void) => { fn(); const s = performance.now(); for (let i = 0; i < 200; i++) fn(); return (performance.now() - s) / 200; };
    const design = time(() => readTableDesign(plain, 'T100'));   // the read itself (tableDesign keeps its answer)
    const multi = time(() => multiColumnsOf(plain, 'T100'));
    console.log(`tableDesign ${design.toFixed(3)} ms, multiColumnsOf ${multi.toFixed(3)} ms (200 tables)`);
    expect(multi).toBeLessThan(design);   // never more than the read it rides on
    expect(multiColumnsOf(plain, 'T100')).toEqual([]);
  });
});
