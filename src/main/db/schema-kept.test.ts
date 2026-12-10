import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from './file-format';
import { clients } from '../../shared/test-fixtures';
import { createTable, dropTable, hasRealRowid, readTableDesign, tableDesign, tableNames, writeTableMetadata } from './schema';
import { inTransaction, notifyRollback } from './tx';
import type { TableDesign } from '../../shared/field-types';

// The designs and names a connection keeps (schema.ts: the kept designs) never differ from what a fresh read gives, whoever changed the base and however.
let dir: string;
let p: string;
let db: DatabaseSync;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bckept-'));
  p = path.join(dir, 'test.basecraft');
  createBaseFile(p, '0.0.0');
  db = openBaseFile(p, 'write', '0.0.0').db;
  createTable(db, clients);
  writeTableMetadata(db, withMax(clients, 50));
});
afterEach(() => {
  try { db.close(); } catch { /* already closed */ }
  fs.rmSync(dir, { recursive: true, force: true });
});
const withMax = (d: TableDesign, n: number): TableDesign => ({ ...d, fields: d.fields.map((x) => (x.name === 'Nom' ? { ...x, props: { ...x.props, caption: `c${n}` } } : x)) });
const maxOf = (c: DatabaseSync): unknown => tableDesign(c, 'Clients').fields.find((x) => x.name === 'Nom')?.props.caption;
/** A design read by a connection that kept nothing. */
const fresh = (): unknown => { const c = openBaseFile(p, 'readOnly', '0.0.0').db; try { return maxOf(c); } finally { c.close(); } };

describe('kept designs', () => {
  it('a design written by this connection is read back at once, in a transaction or not', () => {
    const d = tableDesign(db, 'Clients');
    expect(maxOf(db)).toBe('c50');
    writeTableMetadata(db, withMax(d, 40));
    expect(maxOf(db)).toBe('c40');
    inTransaction(db, () => { writeTableMetadata(db, withMax(d, 30)); expect(maxOf(db)).toBe('c30'); });
    expect(maxOf(db)).toBe('c30');
    expect(fresh()).toBe('c30');
  });
  it('a design written by another connection is read back', () => {
    const d = tableDesign(db, 'Clients');
    expect(maxOf(db)).toBe('c50');
    const other = new DatabaseSync(p);
    try { writeTableMetadata(other, withMax(d, 20)); } finally { other.close(); }
    expect(maxOf(db)).toBe('c20');
  });
  it('a rolled back write leaves the old design, and a later write of the same count is not mistaken for it', () => {
    const d = tableDesign(db, 'Clients');
    db.exec('BEGIN');
    writeTableMetadata(db, withMax(d, 11));
    expect(maxOf(db)).toBe('c11');
    notifyRollback(db); db.exec('ROLLBACK');
    expect(maxOf(db)).toBe('c50');
    db.exec('BEGIN');
    writeTableMetadata(db, withMax(d, 12));
    expect(maxOf(db)).toBe('c12');
    db.exec('COMMIT');
    expect(maxOf(db)).toBe('c12');
    expect(fresh()).toBe('c12');
  });
  it('a failed transaction forgets what it wrote (inTransaction)', () => {
    const d = tableDesign(db, 'Clients');
    expect(() => inTransaction(db, () => { writeTableMetadata(db, withMax(d, 13)); expect(maxOf(db)).toBe('c13'); throw new Error('no'); })).toThrow('no');
    expect(maxOf(db)).toBe('c50');
  });
  it('the table names and the rowid follow a table dropped and made again, a rolled back drop included', () => {
    expect(tableNames(db)).toEqual(['Clients']);
    expect(hasRealRowid(db, tableDesign(db, 'Clients'))).toBe(true);
    db.exec('BEGIN');
    expect(dropTable(db, 'Clients').ok).toBe(true);
    expect(tableNames(db)).toEqual([]);
    notifyRollback(db); db.exec('ROLLBACK');
    expect(tableNames(db)).toEqual(['Clients']);
    expect(maxOf(db)).toBe('c50');
    db.exec('BEGIN');
    expect(dropTable(db, 'Clients').ok).toBe(true);
    createTable(db, { ...clients, name: 'Autre' });
    db.exec('COMMIT');
    expect(tableNames(db)).toEqual(['Autre']);
    expect(() => tableDesign(db, 'Clients')).toThrow();
  });
  it('what a caller changes in a design it was given does not reach the next read', () => {
    const d = tableDesign(db, 'Clients');
    d.fields[0]!.name = 'Zut';
    expect(tableDesign(db, 'Clients').fields[0]!.name).not.toBe('Zut');
  });
});

describe('kept designs against a fresh read, at random', () => {
  // 600 random moves by this connection and by another one (a second process): every read of the kept design is compared with what a connection that kept nothing reads
  it.each([1, 2, 3])('seed %i: the kept design is always the one a fresh read gives', (seed) => {
    let x = seed * 2654435761 % 4294967296;
    const rnd = (n: number): number => { x = (x * 1664525 + 1013904223) % 4294967296; return Math.floor((x / 4294967296) * n); };
    const truth = (): string => JSON.stringify(readTableDesign(db, 'Clients'));   // the read itself, nothing kept
    const other = new DatabaseSync(p);
    let n = 100;
    let open = false;
    try {
      for (let step = 0; step < 600; step++) {
        const d = tableDesign(db, 'Clients');
        const move = rnd(8);
        if (move === 0 && !open) writeTableMetadata(db, withMax(d, ++n));
        else if (move === 1 && !open) writeTableMetadata(other, withMax(d, ++n));
        else if (move === 2 && !open) { db.exec('BEGIN'); open = true; writeTableMetadata(db, withMax(d, ++n)); }
        else if (move === 3 && open) { notifyRollback(db); db.exec('ROLLBACK'); open = false; }
        else if (move === 4 && open) { db.exec('COMMIT'); open = false; }
        else if (move === 5 && !open) { try { inTransaction(db, () => { writeTableMetadata(db, withMax(d, ++n)); throw new Error('no'); }); } catch { /* the script failed */ } }
        else if (move === 6 && !open) other.exec(`UPDATE bc_fields SET props = replace(props, '"caption":"c', '"caption":"c9') WHERE field_name = 'Nom' AND table_name = 'Clients'`);
        const kept = JSON.stringify(tableDesign(db, 'Clients'));
        if (move === 2) expect(maxOf(db), `step ${step} own write in a transaction`).toBe(`c${n}`);
        expect(kept, `step ${step} move ${move}`).toBe(truth());
      }
    } finally { if (open) { notifyRollback(db); db.exec('ROLLBACK'); } other.close(); }
  }, 120000);
});
