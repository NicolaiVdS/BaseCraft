// importAccess with multivalued fields, over reader doubles: the values come from `valuesOf`, which the tests answer.
import { describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import type MDBReader from 'mdb-reader';
import type { AccessExport, ExportField, ExportTable } from '../../shared/access-export';
import { localeInfo } from '../../shared/locale-format';
import { registerFunctions, SYSTEM_DDL } from '../db/file-format';
import { listRelations } from '../db/relations';
import { listObjects } from '../db/objects';
import { createTable, tableDesign } from '../db/schema';
import { calculatedTable, type ComplexColumn, type SpecialColumns } from '../links/access-columns';
import * as columns from '../links/access-columns';
import { importAccess, type MSysRelRow } from './access-import';
import { describeQuerySource, pageQuerySource } from '../query/source';

vi.mock('../links/access-columns', async (orig) => { const m = await orig<typeof import('../links/access-columns')>(); return { ...m, valuesOf: vi.fn(m.valuesOf) }; });

const memoryBase = () => { const db = new DatabaseSync(':memory:'); registerFunctions(db); for (const ddl of SYSTEM_DDL) db.exec(ddl); return db; };
const all = (db: DatabaseSync, t: string) => db.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).all().map(Object.values);
const userTables = (db: DatabaseSync) => (db.prepare(`SELECT name FROM pragma_table_list WHERE schema = 'main' AND name NOT LIKE 'bc\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'`).all() as { name: string }[]).map((r) => r.name).sort();

const text = (name: string) => ({ name, type: 'text', size: 100, autoLong: false });
const long = (name: string, autoLong = false) => ({ name, type: 'long', size: 4, autoLong });
const complex = (name: string) => ({ name, type: 'complex', size: 4, autoLong: false });
type Values = Record<string, (string | number)[]>;   // by complex id, per field
interface Tbl { columns: object[]; rows: Record<string, unknown>[]; multi?: Record<string, { type?: string; values: Values }> }
/** A reader of doubles: every table is registered as having the multivalued columns it names, and `valuesOf` answers from them. */
function double(tables: Record<string, Tbl>, rel: MSysRelRow[] = []) {
  const made = new Map<string, ReturnType<typeof calculatedTable>>();
  const vals = new Map<ReturnType<typeof calculatedTable>, Tbl['multi']>();
  vi.mocked(columns.valuesOf).mockImplementation(async (t, column) => {
    const m = vals.get(t)?.[column];
    if (!m) throw new Error('damaged hidden table');
    return new Map(Object.entries(m.values).map(([k, v]) => [Number(k), v]));
  });
  return { getTable: (n: string) => {
    if (n === 'MSysRelationships') return { name: n, rowCount: rel.length, getColumns: () => [], getData: () => rel };
    const t = tables[n]!;
    if (!made.has(n)) {
      const raw = { name: n, rowCount: t.rows.length, getColumns: () => t.columns, getData: (o: { rowOffset?: number; rowLimit?: number } = {}) => t.rows.slice(o.rowOffset ?? 0, (o.rowOffset ?? 0) + (o.rowLimit ?? 1e9)).map((r) => ({ ...r })) };
      const complexMap = new Map<string, ComplexColumn>(Object.entries(t.multi ?? {}).map(([f, m]) => [f.toLowerCase(), { flatPage: 0, kind: 'value', valueType: (m.type ?? 'text') as ComplexColumn['valueType'], valueSize: 100 }]));
      const special: SpecialColumns = { calculated: new Map(), extended: new Set(), hyperlink: new Set(), complex: complexMap, ole: new Set() };
      const out = calculatedTable(raw as never, raw as never, new Map(), { format: undefined }, special);
      made.set(n, out); vals.set(out, t.multi);
    }
    return made.get(n)!;
  } } as unknown as MDBReader;
}

type Tables = { remote: string; name: string }[];
const run = (front: DatabaseSync, r: MDBReader, tables: Tables, o: { stopped?: () => boolean; structure?: AccessExport; queries?: { name: string; sql: string | null; queryType: number; connect: string }[] } = {}) =>
  importAccess({ front, r, jet3: false, source: 'Ventes.accdb', tables, linked: [], info: localeInfo('fr-FR'), tick: async () => {}, stopped: o.stopped ?? (() => false), structure: o.structure, queries: o.queries });
const lines = (res: Awaited<ReturnType<typeof run>>) => (res.ok ? res.report.lines : []);

const clients: Tbl = {
  columns: [long('N°', true), text('Nom'), complex('Couleurs')],
  rows: [{ 'N°': 1, Nom: 'one', Couleurs: 1 }, { 'N°': 2, Nom: 'two', Couleurs: 2 }, { 'N°': 3, Nom: 'three', Couleurs: 3 }],
  multi: { Couleurs: { values: { 1: ['b', 'd'], 3: ['a'] } } },
};
const one: Tables = [{ remote: 'Clients', name: 'Clients' }];

describe('a multivalued field is imported as a table', () => {
  it('Clients_Couleurs holds a row per value, the parent no longer has the field, the relationship cascades', async () => {
    const front = memoryBase();
    const res = await run(front, double({ Clients: clients }), one);
    expect(res.ok).toBe(true);
    expect(userTables(front)).toEqual(['Clients', 'Clients_Couleurs']);
    expect(all(front, 'Clients')).toEqual([[1, 'one'], [2, 'two'], [3, 'three']]);
    expect(all(front, 'Clients_Couleurs')).toEqual([[1, 'b'], [1, 'd'], [3, 'a']]);
    expect(lines(res)).toContainEqual({ code: 'fieldToTable', object: 'Clients', part: 'Couleurs', reason: 'Clients_Couleurs' });
    expect(lines(res).some((l) => l.code === 'fieldSkipped')).toBe(false);
    expect(listRelations(front)).toMatchObject([{ parentTable: 'Clients', parentFields: ['N°'], childTable: 'Clients_Couleurs', childFields: ['N°'], enforce: true, cascadeUpdate: true, cascadeDelete: true }]);
    expect(lines(res)).toContainEqual({ code: 'relationCreated', object: expect.any(String) });
    front.exec('DELETE FROM "Clients" WHERE "N°" = 1');
    expect(all(front, 'Clients_Couleurs')).toEqual([[3, 'a']]);   // deleting a record deletes its values
    expect(tableDesign(front, 'Clients_Couleurs').extra).toEqual({ accessMultivalue: { table: 'Clients', field: 'Couleurs', after: 'Nom' } });
  });

  it('the design read back keeps where it comes from after a save of the table and a Compact', async () => {
    const front = memoryBase();
    await run(front, double({ Clients: clients }), one);
    const { alterTable } = await import('../db/alter');
    const d = tableDesign(front, 'Clients_Couleurs');
    expect(await alterTable(front, 'Clients_Couleurs', d, d.fields.map((f) => ({ name: f.name, sourceName: f.name })), { allowDataLoss: false, info: localeInfo('fr-FR') })).toEqual({ ok: true });
    expect(tableDesign(front, 'Clients_Couleurs').extra).toEqual({ accessMultivalue: { table: 'Clients', field: 'Couleurs', after: 'Nom' } });
    const { vacuumInto } = await import('../db/copy-file');
    const os = await import('node:os'), fs = await import('node:fs'), path = await import('node:path');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcmv-'));
    try {
      const file = path.join(dir, 'c.basecraft');
      vacuumInto(front, file);
      const back = new DatabaseSync(file); registerFunctions(back);
      expect(tableDesign(back, 'Clients_Couleurs').extra).toEqual({ accessMultivalue: { table: 'Clients', field: 'Couleurs', after: 'Nom' } });
      back.close();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it('a name taken by the base, by another table of the import, or by the first multivalued field is numbered and the report says which', async () => {
    const front = memoryBase();
    createTable(front, { name: 'Clients_Couleurs', fields: [{ name: 'A', props: { type: 'shortText', size: 5, required: false, indexed: 'no', primaryKey: false } }] });
    const t: Tbl = { columns: [long('N°', true), complex('Couleurs'), complex('Couleurs2')], rows: [{ 'N°': 1, Couleurs: 1, Couleurs2: 1 }, { 'N°': 3, Couleurs: 3, Couleurs2: 3 }],
      multi: { Couleurs: { values: { 1: ['b', 'd'], 3: ['a'] } }, Couleurs2: { values: { 1: ['x'] } } } };
    const res = await run(front, double({ Clients: t, Z: { columns: [text('A')], rows: [] } }), [...one, { remote: 'Z', name: 'Clients_Couleurs1' }]);
    expect(res.ok).toBe(true);
    expect(lines(res).filter((l) => l.code === 'fieldToTable')).toEqual([{ code: 'fieldToTable', object: 'Clients', part: 'Couleurs', reason: 'Clients_Couleurs2' }, { code: 'fieldToTable', object: 'Clients', part: 'Couleurs2', reason: 'Clients_Couleurs21' }]);
    expect(all(front, 'Clients_Couleurs')).toEqual([]);   // the table of the base is untouched
    expect(all(front, 'Clients_Couleurs2')).toEqual([[1, 'b'], [1, 'd'], [3, 'a']]);
    expect(all(front, 'Clients_Couleurs21')).toEqual([[1, 'x']]);
  });

  it('two multivalued fields of one table, each with its own values', async () => {
    const front = memoryBase();
    const t: Tbl = { columns: [long('Id', true), complex('A'), complex('B')], rows: [{ Id: 7, A: 1, B: 1 }, { Id: 8, A: 2, B: 2 }],
      multi: { A: { values: { 1: ['a1', 'a2'] } }, B: { values: { 2: ['b1'] } } } };
    const res = await run(front, double({ T: t }), [{ remote: 'T', name: 'T' }]);
    expect(all(front, 'T_A')).toEqual([[7, 'a1'], [7, 'a2']]);
    expect(all(front, 'T_B')).toEqual([[8, 'b1']]);
    expect(listRelations(front).map((r) => r.childTable).sort()).toEqual(['T_A', 'T_B']);
    expect(tableDesign(front, 'T_B').extra).toEqual({ accessMultivalue: { table: 'T', field: 'B', after: 'Id' } });
    expect(lines(res).filter((l) => l.code === 'fieldToTable')).toHaveLength(2);
  });

  it('a parent without a key or an AutoNumber gets an ID, its rows numbered, and the report says so', async () => {
    const front = memoryBase();
    const t: Tbl = { columns: [text('Label'), complex('Tags')], rows: [{ Label: 'x', Tags: 1 }, { Label: 'x', Tags: 2 }, { Label: 'y', Tags: 3 }], multi: { Tags: { values: { 1: ['p'], 2: ['q', 'r'] } } } };
    const res = await run(front, double({ T: t }), [{ remote: 'T', name: 'T' }]);
    expect(all(front, 'T')).toEqual([[1, 'x'], [2, 'x'], [3, 'y']]);
    expect(all(front, 'T_Tags')).toEqual([[1, 'p'], [2, 'q'], [2, 'r']]);   // two parents of the same label are not mixed up
    expect(lines(res)).toContainEqual({ code: 'keyAdded', object: 'T', part: 'ID' });
    expect(tableDesign(front, 'T').fields[0]).toMatchObject({ name: 'ID', props: { type: 'autoNumber', primaryKey: true } });
  });

  it('a text key stays text, found as it is stored; a parent row with an empty key imports without its values, counted', async () => {
    const front = memoryBase();
    const t: Tbl = { columns: [text('Ref'), complex('Tags')], rows: [{ Ref: 'Ab', Tags: 1 }, { Ref: '', Tags: 2 }, { Ref: 'cd', Tags: 3 }],
      multi: { Tags: { values: { 1: ['p'], 2: ['q', 'r'], 3: ['t'] } } } };
    const ex: AccessExport = { tables: [{ name: 'T', fields: [{ name: 'Ref', required: false, allowZeroLength: true, defaultValue: '', validationRule: '', validationText: '', props: {} } as ExportField], indexes: [{ name: 'PrimaryKey', primary: true, unique: true, foreign: false, fields: [{ name: 'Ref', desc: false }] }], description: '', validationRule: '', validationText: '' } as unknown as ExportTable] } as AccessExport;
    const res = await run(front, double({ T: t }), [{ remote: 'T', name: 'T' }], { structure: ex });
    expect(all(front, 'T').length).toBe(3);
    expect(all(front, 'T_Tags')).toEqual([['Ab', 'p'], ['cd', 't']]);
    expect(lines(res)).toContainEqual({ code: 'valuesWithoutKey', object: 'T', part: 'Tags', n: 2 });
    expect(tableDesign(front, 'T_Tags').fields[0]!.props).toMatchObject({ type: 'shortText', primaryKey: true });
    expect(lines(res)).toContainEqual({ code: 'relationCreated', object: expect.any(String) });
  });

  it('the list of choices of the export stays on the value field, and the own properties of the file stand in when the export has none', async () => {
    const front = memoryBase();
    const field = (name: string, props: object) => ({ name, required: false, allowZeroLength: false, defaultValue: '', validationRule: '', validationText: '', props });
    const ex = { tables: [{ name: 'Clients', description: '', validationRule: '', validationText: '', indexes: [{ name: 'PrimaryKey', primary: true, unique: true, foreign: false, fields: [{ name: 'N°', desc: false }] }],
      fields: [field('Couleurs', { DisplayControl: 111, RowSourceType: 'Value List', RowSource: '"a";"b"', LimitToList: true })] }] } as unknown as AccessExport;
    await run(front, double({ Clients: clients }), one, { structure: ex });
    expect(tableDesign(front, 'Clients_Couleurs').fields[1]!.props.lookup).toMatchObject({ kind: 'values', values: ['a', 'b'], limitToList: true, displayControl: 'comboBox' });
    const front2 = memoryBase();
    const res = await run(front2, double({ Clients: clients }), one, { structure: { tables: [{ ...ex.tables[0]!, fields: [field('Couleurs', { DisplayControl: 126 })] }] } as unknown as AccessExport });
    expect(tableDesign(front2, 'Clients_Couleurs').fields[1]!.props.lookup).toBeUndefined();
    expect(lines(res).some((l) => l.code === 'propertyDropped')).toBe(false);
  });

  it('a value that does not fit, and the same value twice in a cell, are counted and the rest is imported', async () => {
    const front = memoryBase();
    const t: Tbl = { columns: [long('Id', true), complex('V')], rows: [{ Id: 1, V: 1 }, { Id: 2, V: 2 }], multi: { V: { type: 'byte', values: { 1: [5, 300, 5, 7], 2: [9] } } } };
    const res = await run(front, double({ T: t }), [{ remote: 'T', name: 'T' }]);
    expect(all(front, 'T_V')).toEqual([[1, 5], [1, 7], [2, 9]]);
    expect(lines(res)).toContainEqual({ code: 'valuesLeftOut', object: 'T', part: 'V', n: 2 });
    expect(lines(res).some((l) => l.code === 'valuesLost')).toBe(false);
  });

  it('a hidden table that cannot be read leaves that field out and names it; the other fields and rows are imported', async () => {
    const front = memoryBase();
    const t: Tbl = { columns: [long('Id', true), text('Nom'), complex('Bad'), complex('Good')], rows: [{ Id: 1, Nom: 'a', Bad: 1, Good: 1 }],
      multi: { Good: { values: { 1: ['g'] } }, Bad: { values: {} } } };
    const r = double({ T: t });
    vi.mocked(columns.valuesOf).mockImplementation(async (tab, c) => { if (c === 'Bad') throw new Error('damaged hidden table'); return new Map([[1, ['g']]]); });
    const res = await run(front, r, [{ remote: 'T', name: 'T' }]);
    expect(res.ok).toBe(true);
    expect(lines(res)).toContainEqual({ code: 'fieldSkipped', object: 'T', part: 'Bad' });
    expect(userTables(front)).toEqual(['T', 'T_Good']);
    expect(all(front, 'T')).toEqual([[1, 'a']]);
  });

  it('a table with no value at all is still made, empty', async () => {
    const front = memoryBase();
    const t: Tbl = { columns: [long('Id', true), complex('V')], rows: [{ Id: 1, V: 1 }, { Id: 2, V: null }], multi: { V: { values: {} } } };
    const res = await run(front, double({ T: t }), [{ remote: 'T', name: 'T' }]);
    expect(userTables(front)).toEqual(['T', 'T_V']);
    expect(all(front, 'T_V')).toEqual([]);
    expect(lines(res)).toContainEqual({ code: 'fieldToTable', object: 'T', part: 'V', reason: 'T_V' });
  });

  it('a row the carried structure refuses lets that property go and redoes the table: one new table, no name taken by the first attempt', async () => {
    const front = memoryBase();
    const t: Tbl = { columns: [long('Id', true), text('Lot'), complex('V')], rows: [{ Id: 1, Lot: 'x', V: 1 }, { Id: 2, Lot: 'x', V: 2 }], multi: { V: { values: { 1: ['a'], 2: ['b'] } } } };
    const prop = {} as Record<string, string>;
    const ex = { tables: [{ name: 'T', description: '', validationRule: '', validationText: '', fields: [{ name: 'Lot', required: false, allowZeroLength: true, defaultValue: '', validationRule: '', validationText: '', props: prop }],
      indexes: [{ name: 'U', primary: false, unique: true, foreign: false, fields: [{ name: 'Lot', desc: false }] }] }] } as unknown as AccessExport; // Lot holds x twice
    const res = await run(front, double({ T: t }), [{ remote: 'T', name: 'T' }], { structure: ex });
    expect(lines(res)).toContainEqual({ code: 'propertyRelaxed', object: 'T', part: 'Lot', reason: 'unique', n: 2 });
    expect(userTables(front)).toEqual(['T', 'T_V']);
    expect(all(front, 'T_V')).toEqual([[1, 'a'], [2, 'b']]);
    expect(lines(res).filter((l) => l.code === 'fieldToTable')).toEqual([{ code: 'fieldToTable', object: 'T', part: 'V', reason: 'T_V' }]);
    expect(listRelations(front)).toHaveLength(1);
  });

  it('Stop leaves nothing: neither the parent nor the new table', async () => {
    const front = memoryBase();
    let n = 0;
    const res = await run(front, double({ Clients: clients }), one, { stopped: () => ++n > 0 });
    expect(res).toEqual({ ok: false, reason: 'cancelled' });
    expect(userTables(front)).toEqual([]);
  });

  it('a relationship of the file that names the field is ignored, the import goes on', async () => {
    const front = memoryBase();
    const rel: MSysRelRow[] = [{ szRelationship: 'X', grbit: 0, ccolumn: 1, icolumn: 0, szObject: 'Other', szColumn: 'K', szReferencedObject: 'Clients', szReferencedColumn: 'Couleurs' }];
    const res = await run(front, double({ Clients: clients, Other: { columns: [long('K')], rows: [] } }, rel), [...one, { remote: 'Other', name: 'Other' }]);
    expect(res.ok).toBe(true);
    expect(lines(res)).toContainEqual({ code: 'relationIgnored', object: 'X', reason: 'fieldsMismatch' });
  });

  it('a query that names the field, or its Value, is imported as any other and runs, with no line; an action query on .Value is kept, and says which table to change instead', async () => {
    const front = memoryBase();
    const q = (name: string, sql: string, queryType = 0) => ({ name, sql, queryType, connect: '' });
    const res = await run(front, double({ Clients: clients }), one, { queries: [q('QMulti', 'SELECT Clients.Nom, Clients.Couleurs FROM Clients'), q('QValue', 'SELECT Clients.Nom, [Clients].[Couleurs].Value FROM Clients'),
      q('QBare', 'SELECT Couleurs FROM Clients'), q('QPlain', 'SELECT Clients.Nom FROM Clients'), q('QStar', 'SELECT * FROM Clients WHERE Clients.Couleurs.Value = "b"'),
      q('QUpd', "UPDATE Clients SET Couleurs.Value = 'z' WHERE Nom = 'x'", 48)] });
    expect(lines(res).filter((l) => /^Q(Multi|Value|Bare|Plain|Star)$/.test(l.object ?? ''))).toEqual(['QMulti', 'QValue', 'QBare', 'QPlain', 'QStar'].map((object) => ({ code: 'queryImported', object })));
    expect(lines(res).filter((l) => l.object === 'QUpd')).toEqual([{ code: 'queryUsesMulti', object: 'QUpd', part: 'Clients.Couleurs', reason: 'Clients_Couleurs' }]);
    expect(listObjects(front, 'query').map((o) => o.name).sort()).toEqual(['QBare', 'QMulti', 'QPlain', 'QStar', 'QUpd', 'QValue']);
    const info = localeInfo('en-US');
    const rows = (name: string) => pageQuerySource(front, { kind: 'query', name }, { offset: 0, limit: 10 }, { info, writeSeq: () => 0 }).rows;
    expect(rows('QMulti')).toEqual([['one', 'b; d'], ['two', ''], ['three', 'a']]);
    expect(rows('QBare')).toEqual([['b; d'], [''], ['a']]);
    expect(rows('QValue').map((r) => r.join('|')).sort()).toEqual(['one|b', 'one|d', 'three|a', 'two|']);
    expect(rows('QStar').map((r) => r[1])).toEqual(['one']);
    expect(describeQuerySource(front, { kind: 'query', name: 'QMulti' }, info).fields[1]).toMatchObject({ name: 'Couleurs', multi: { values: { table: 'Clients_Couleurs' } } });
  });

  it('The hidden companion Access keeps of a query that uses .Value is not imported, and the query has its one line', async () => {
    const front = memoryBase();
    const p = (n: string): Tbl => ({ columns: [long('Id', true), complex('Tags')], rows: [{ Id: 1, Tags: 1 }], multi: { Tags: { values: { 1: ['x'] } } } });
    const q = (name: string, sql: string) => ({ name, sql, queryType: 0, connect: '' });
    const res = await run(front, double({ P1: p('P1'), P2: p('P2') }), [{ remote: 'P1', name: 'P1' }, { remote: 'P2', name: 'P2' }], { queries: [
      q('QP1', "SELECT P1.Id\r\nFROM [P1] INNER JOIN [P2] ON P1.Id = P2.Id\r\nWHERE P2.Tags.Value = 'x';\r\n"),
      q('QP1_E42883927FFD4C17860157153F1C83DA', "SELECT DISTINCTROW [P1].[Id] FROM [P1] INNER JOIN ([P2] LEFT JOIN [f_3D6B84698A254889810A5CB199F98473_Tags] AS [Tags_38AE] ON [P2].[Tags]=[Tags_38AE].[_Tags]) ON [P1].[Id]=[P2].[Id] WHERE [Tags_38AE].[Value]='x';"),
      q('QAlias', 'SELECT a.Tags FROM P1 AS a')] });
    expect(listObjects(front, 'query').map((o) => o.name).sort()).toEqual(['QAlias', 'QP1']);
    const ofQuery = (n: string) => lines(res).filter((l) => l.object === n);
    expect(ofQuery('QP1')).toEqual([{ code: 'queryImported', object: 'QP1' }]);   // it runs: no line about the field
    expect(ofQuery('QAlias')).toEqual([{ code: 'queryImported', object: 'QAlias' }]);
    expect(JSON.stringify(lines(res))).not.toMatch(/f_[0-9A-F]{32}|QP1_/);
  });

  it('the companion of a query over another query, and of a DELETE that cannot be read, are not imported; a user query that ends with a GUID is kept', async () => {
    const front = memoryBase();
    const p = (): Tbl => ({ columns: [long('Id', true), complex('Tags')], rows: [{ Id: 1, Tags: 1 }], multi: { Tags: { values: { 1: ['x'] } } } });
    const q = (name: string, sql: string | null, queryType = 0) => ({ name, sql, queryType, connect: '' });
    const G1 = 'E42883927FFD4C17860157153F1C83DA', G2 = '0123456789ABCDEF0123456789ABCDEF', G3 = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
    const res = await run(front, double({ P1: p() }), [{ remote: 'P1', name: 'P1' }], { queries: [
      q('QP1', "SELECT P1.Id FROM [P1] WHERE P1.Tags.Value = 'x';"),
      q(`QP1_${G1}`, "SELECT DISTINCTROW [P1].[Id] FROM [P1] LEFT JOIN [f_3D6B84698A254889810A5CB199F98473_Tags] AS [Tags_38AE] ON [P1].[Tags]=[Tags_38AE].[_Tags] WHERE [Tags_38AE].[Value]='x';"),
      q('QOnSaved', 'SELECT * FROM QP1'),
      q(`QOnSaved_${G2}`, `SELECT [QP1].[Id] FROM [QP1_${G1}] AS [QP1]`),
      q('QDel', null, 32),
      q(`QDel_${G3}`, null, 32),
      q('QMine_0123456789abcdef0123456789abcdef', 'SELECT Id FROM P1')] });
    expect(listObjects(front, 'query').map((o) => o.name).sort()).toEqual(['QMine_0123456789abcdef0123456789abcdef', 'QOnSaved', 'QP1']);
    expect(lines(res).filter((l) => /^QDel/.test(l.object ?? ''))).toEqual([{ code: 'querySkipped', object: 'QDel', reason: 'unreadable' }]);
    expect(lines(res).filter((l) => /^QOnSaved/.test(l.object ?? ''))).toHaveLength(1);
    expect(JSON.stringify(lines(res))).not.toMatch(/QOnSaved_|QP1_|QDel_/);
  });

  it('values no record uses, and values two records claim, are counted; the first record keeps them', async () => {
    const front = memoryBase();
    const t: Tbl = { columns: [long('Id', true), complex('V')], rows: [{ Id: 1, V: 1 }, { Id: 2, V: 1 }, { Id: 3, V: 2 }],
      multi: { V: { values: { 1: ['a', 'b'], 2: ['c'], 9: ['x', 'y', 'z'] } } } };
    const res = await run(front, double({ T: t }), [{ remote: 'T', name: 'T' }]);
    expect(all(front, 'T_V')).toEqual([[1, 'a'], [1, 'b'], [3, 'c']]);
    expect(lines(res)).toContainEqual({ code: 'valuesUnattached', object: 'T', part: 'V', n: 5 });   // 3 of the id nobody has, the 2 the second record would show
  });

  it('the result names the tables made of multivalued fields', async () => {
    const res = await run(memoryBase(), double({ Clients: clients }), one);
    expect(res.ok && res.multi).toEqual([{ parent: 'Clients', field: 'Couleurs', table: 'Clients_Couleurs', keys: [{ parent: 'N°', child: 'N°' }], value: 'Couleurs' }]);
  });

  it('Stop is looked at while the hidden table is read (with a progress tick) and while its values are written, every 1000', async () => {
    const reading = memoryBase();
    const t: Tbl = { columns: [long('Id', true), complex('V')], rows: [{ Id: 1, V: 1 }], multi: { V: { values: { 1: Array.from({ length: 2500 }, (_, i) => `v${i}`) } } } };
    const ticks: unknown[] = [];
    let stop = false;
    const r = double({ T: t });
    vi.mocked(columns.valuesOf).mockImplementation(async (_t, _c, between) => { await between?.(10); return new Map([[1, Array.from({ length: 2500 }, (_, i) => `v${i}`)]]); });
    const first = await importAccess({ front: reading, r, jet3: false, source: 'x', tables: [{ remote: 'T', name: 'T' }], linked: [], info: localeInfo('fr-FR'), tick: async (p) => { ticks.push(p); }, stopped: () => stop });
    expect(first.ok).toBe(true);
    expect(ticks.length).toBeGreaterThanOrEqual(4);   // one while reading, two in the 2500 values, one at the page's end (and the finishing one)
    // Stop pressed in the middle of the values: nothing is left
    const writing = memoryBase(); let n = 0;
    const res = await importAccess({ front: writing, r, jet3: false, source: 'x', tables: [{ remote: 'T', name: 'T' }], linked: [], info: localeInfo('fr-FR'), tick: async () => { n++; if (n === 2) stop = true; }, stopped: () => stop });
    expect(res).toEqual({ ok: false, reason: 'cancelled' });
    expect(userTables(writing)).toEqual([]);
    // Stop pressed while the hidden table is read
    stop = true; const reading2 = memoryBase();
    expect(await importAccess({ front: reading2, r, jet3: false, source: 'x', tables: [{ remote: 'T', name: 'T' }], linked: [], info: localeInfo('fr-FR'), tick: async () => {}, stopped: () => stop })).toEqual({ ok: false, reason: 'cancelled' });
    expect(userTables(reading2)).toEqual([]);
  });
});
