// The bytes are those the Access database engine wrote (study 1.3 and 1.4, 2026-12-07); the whole path on a real file: access-columns.access.test.ts.
import { describe, expect, it } from 'vitest';
import type { Column, Table } from 'mdb-reader';
import type { Database } from 'mdb-reader-database';
import { calculatedTable, safeTable } from './access-columns';
import { accessDesign, stored } from './access';

const col = (name: string, type: Column['type'], size = 4) => ({ name, type, size, fixedLength: true, nullable: true, autoLong: false, autoUUID: false }) as Column;
const slot = (text: string) => Buffer.concat([Buffer.from(text, 'latin1'), Buffer.from('000000000a00', 'hex'), Buffer.alloc(42)]).subarray(0, 42);
const GUID = '09d7a6f2-1e4c-496e-9732-d88ca6a72a45'; // as mdb-reader gives it; Access shows {09D7A6F2-1E4C-496E-9732-D88CA6A72A45}
const plain = (cols: Column[]) => ({ name: 'T', rowCount: 1, columnCount: cols.length, getColumns: () => cols, getData: () => [] }) as unknown as Table;

describe('Date/Time Extended and Replication ID read through bytes', () => {
  const t = plain([col('E', 'datetimextended', 42), col('G', 'repid', 16)]);
  const bytes = { getData: () => [{ E: slot('000000000739966:0000000495301234567:7'), G: GUID }, { E: null, G: null }, { E: Buffer.from('not a date'.padEnd(42)), G: null }] };
  const table = calculatedTable(t, bytes, new Map(), { format: undefined });

  it('gives the text of the date and the GUID as Access shows it, and the same again on a second read', () => {
    for (let i = 0; i < 2; i++) expect(table.getData().slice(0, 2).map((r) => [r.E, r.G])).toEqual([['2026-12-17 13:45:30.1234567', '{09D7A6F2-1E4C-496E-9732-D88CA6A72A45}'], [null, null]]);
  });
  it('is a Date/Time field and a Short Text 38, whole seconds, years from 100', () => {
    const { design, skipped } = accessDesign(table);
    expect(skipped).toEqual([]);
    expect(design.fields.map((f) => [f.props.type, f.props.size])).toEqual([['dateTime', undefined], ['shortText', 38]]);
    const [e, g] = design.fields as [typeof design.fields[0], typeof design.fields[0]];
    expect([stored(e, '2026-12-17 13:45:30.1234567'), stored(e, '0001-01-01 00:00:00.0000000'), stored(e, '0099-12-31 00:00:00.0000000'), stored(e, '0100-01-01 00:00:00.0000000')]).toEqual(['2026-12-17 13:45:30', null, null, '0100-01-01 00:00:00']);
    expect(stored(g, table.getData()[0]!.G)).toBe('{09D7A6F2-1E4C-496E-9732-D88CA6A72A45}');
  });
  it('keeps what is not a value for the report to count, never a guess', () => {
    const bad = table.getData()[2]!;
    expect(typeof bad.E).toBe('string'); // stored() cannot take it: the import counts it as lost
    expect(accessDesign(table).design.fields.map((f) => stored(f, bad[f.name]))).toEqual([null, null]);
  });
  it('leaves an extended date out, named, when its bytes are out of reach (never misread)', () => {
    expect(accessDesign(calculatedTable(t, undefined, new Map(), { format: undefined })).skipped).toEqual(['E']);
  });
});

describe('an Attachment or multivalued column', () => {
  const t = plain([col('A', 'complex'), col('M', 'complex'), col('N', 'long')]);
  const bytes = { getData: () => [{ A: 1, M: 7, N: 3 }] };
  const special = { calculated: new Map(), extended: new Set<string>(), hyperlink: new Set<string>(), ole: new Set<string>(), complex: new Map([['a', { flatPage: 9, kind: 'attachment' as const }]]) };
  it('gives its number when its hidden table was found, and is left out and named when not', () => {
    const table = calculatedTable(t, bytes, new Map(), { format: undefined }, special);
    expect(table.getData()).toEqual([{ A: 1, M: 7, N: 3 }]);
    expect(table.getColumns().map((c) => c.type)).toEqual(['complex', 'binary', 'long']);
    expect(accessDesign(table).skipped).toEqual(['A', 'M']); // BaseCraft has no field of these kinds yet (the next batches)
  });
});

describe('a table definition from a page number read from the file', () => {
  const page = (next: number) => { const b = Buffer.alloc(4096); b[0] = 2; b[1] = 1; b.writeUInt32LE(next, 4); return b; };
  const db = (pages: Record<number, Buffer>) => ({ format: { tableDefinitionPage: {} }, getPage: (n: number) => { const p = pages[n]; if (!p) throw new Error('no page'); return p; }, findPageRow: () => Buffer.alloc(0) }) as unknown as Database;
  it('is refused, fast, when its next page is itself, two pages loop, the page is missing or is not a definition', () => {
    const t0 = Date.now();
    expect(safeTable(db({ 7: page(7) }), 'f', 7)).toBeUndefined();
    expect(safeTable(db({ 7: page(8), 8: page(7) }), 'f', 7)).toBeUndefined();
    expect(safeTable(db({}), 'f', 7)).toBeUndefined();
    expect(safeTable(db({ 7: Buffer.alloc(4096) }), 'f', 7)).toBeUndefined();
    expect(Date.now() - t0).toBeLessThan(1000);
  });
});
