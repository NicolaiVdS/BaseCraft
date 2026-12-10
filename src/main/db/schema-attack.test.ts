import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from './file-format';
import { alterTable } from './alter';
import { createTable, dropTable, hasRealRowid, keptSizes, readTableDesign, renameTable, rowidAlias, setFieldLookup, setTableDescription, tableDesign, tableNames, writeTableMetadata } from './schema';
import { inTransaction, notifyRollback } from './tx';
import { f, t } from '../../shared/test-fixtures';
import { isReservedName, type FieldDef, type TableDesign } from '../../shared/field-types';
import { localeInfo } from '../../shared/locale-format';

// What a connection keeps of the structure (schema.ts) is attacked: structure changed by this connection, in a transaction, a savepoint, by another connection, VACUUM, ATTACH,
// and after each move everything the connection answers is compared with an answer that kept nothing.
let dir: string;
let p: string;
const info = localeInfo('en-US');
const open = (mode: 'write' | 'readOnly'): DatabaseSync => { const d = openBaseFile(p, mode, '0.0.0').db; if (mode === 'write') d.exec('PRAGMA synchronous = OFF'); return d; };
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcatk-')); p = path.join(dir, 'a.basecraft'); createBaseFile(p, '0.0.0'); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const J = (v: unknown): string => JSON.stringify(v);
const attempt = <T,>(fn: () => T): { ok: true; v: T } | { ok: false } => { try { return { ok: true, v: fn() }; } catch { return { ok: false }; } };
const rawNames = (d: DatabaseSync): string[] => (d.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as { name: string }[]).map((r) => r.name).filter((n) => !isReservedName(n)).sort();
const rawNoRowid = (d: DatabaseSync, n: string): boolean => !!d.prepare(`SELECT 1 FROM pragma_table_list WHERE schema = 'main' AND name = ? AND wr = 1`).get(n);

/** Everything the connection answers about structure, against what a read that kept nothing gives. */
function check(d: DatabaseSync, where: string): void {
  expect([...tableNames(d)].sort(), `names ${where}`).toEqual(rawNames(d));
  for (const n of [...rawNames(d), 'Nope']) {
    const kept = attempt(() => tableDesign(d, n));
    const raw = attempt(() => readTableDesign(d, n));
    expect(kept.ok, `design of ${n} ${where}`).toBe(raw.ok);
    if (kept.ok && raw.ok) {
      expect(J(kept.v), `design of ${n} ${where}`).toBe(J(raw.v));
      expect(hasRealRowid(d, kept.v), `rowid of ${n} ${where}`).toBe(!rawNoRowid(d, n) && hasRealRowid(d, raw.v));
    }
  }
  if (!d.isTransaction) {   // a connection that kept nothing sees all of it
    const fresh = open('readOnly');
    try {
      expect([...tableNames(d)].sort(), `names (fresh) ${where}`).toEqual([...tableNames(fresh)].sort());
      for (const n of rawNames(d)) {
        const a = tableDesign(d, n), b = tableDesign(fresh, n);
        expect(J(a), `design of ${n} (fresh) ${where}`).toBe(J(b));
        expect(rowidAlias(d, a), `alias of ${n} ${where}`).toBe(rowidAlias(fresh, b));
      }
    } finally { fresh.close(); }
  }
}

const POOL = ['A', 'B', 'C', 'D'];
const base = (name: string, extra: FieldDef[] = []): TableDesign => t(name, [f('Id', 'autoNumber', { primaryKey: true }), f('F1', 'shortText'), f('F2', 'number'), ...extra]);
const mapOf = (d: TableDesign, from: TableDesign): { name: string; sourceName: string | null }[] => d.fields.map((x) => ({ name: x.name, sourceName: from.fields.some((y) => y.name === x.name) ? x.name : null }));

describe('the structure a connection keeps, attacked', () => {
  it('2,000 random sequences of structure changes, reads and writes, each step compared with a read that kept nothing', async () => {
    let seed = 20261208;
    const rnd = (n: number): number => { seed = (seed * 1664525 + 1013904223) % 4294967296; return Math.floor((seed / 4294967296) * n); };
    const pick = <T,>(a: readonly T[]): T => a[rnd(a.length)]!;
    let db = open('write');
    let other = open('write');
    other.exec('PRAGMA busy_timeout = 0');
    let counter = 0;
    let inTx = false;
    const live = (): string[] => rawNames(db);
    const ops: Record<string, () => Promise<void> | void> = {
      create: () => { const n = pick(POOL); if (!live().includes(n)) createTable(db, base(n, rnd(2) ? [f('Extra', 'shortText')] : [])); },
      drop: () => { const l = live(); if (l.length) dropTable(db, pick(l)); },
      rename: () => { const l = live(); const n = pick(POOL); if (l.length && !l.includes(n)) renameTable(db, pick(l), n); },
      dropAndRemake: () => { const l = live(); if (!l.length) return; const n = pick(l); inTransaction(db, () => { dropTable(db, n); createTable(db, base(n, [f('Back', 'yesNo')])); }); },
      addField: async () => { const l = live(); if (!l.length || db.isTransaction) return; const n = pick(l); const d = tableDesign(db, n); const nd = { ...d, fields: [...d.fields, f(`X${++counter}`, pick(['shortText', 'number', 'yesNo', 'dateTime'] as const))] }; await alterTable(db, n, nd, mapOf(nd, d), { allowDataLoss: true, info }); },
      renameField: async () => { const l = live(); if (!l.length || db.isTransaction) return; const n = pick(l); const d = tableDesign(db, n); const fd = d.fields[1 + rnd(Math.max(1, d.fields.length - 1))]; if (!fd || d.fields.length < 2) return; const nn = `R${++counter}`; const nd = { ...d, fields: d.fields.map((x) => (x === fd ? { ...x, name: nn } : x)) }; await alterTable(db, n, nd, nd.fields.map((x) => ({ name: x.name, sourceName: x.name === nn ? fd.name : x.name })), { allowDataLoss: true, info }); },
      retype: async () => { const l = live(); if (!l.length || db.isTransaction) return; const n = pick(l); const d = tableDesign(db, n); const fd = d.fields.find((x) => x.name === 'F1' || x.name === 'F2'); if (!fd) return; const to = fd.props.type === 'shortText' ? 'number' : 'shortText'; const nd = { ...d, fields: d.fields.map((x) => (x === fd ? f(fd.name, to) : x)) }; await alterTable(db, n, nd, mapOf(nd, d), { allowDataLoss: true, info }); },
      deleteField: async () => { const l = live(); if (!l.length || db.isTransaction) return; const n = pick(l); const d = tableDesign(db, n); const fd = d.fields.find((x) => !x.props.primaryKey); if (!fd) return; const nd = { ...d, fields: d.fields.filter((x) => x !== fd) }; await alterTable(db, n, nd, mapOf(nd, d), { allowDataLoss: true, info }); },
      indexRuleDefault: async () => { const l = live(); if (!l.length || db.isTransaction) return; const n = pick(l); const d = tableDesign(db, n); const nd = { ...d, validationRule: rnd(2) ? '[Id] > 0' : undefined, fields: d.fields.map((x) => (x.name === 'F1' ? { ...x, props: { ...x.props, indexed: pick(['no', 'yesDuplicates', 'yesNoDuplicates'] as const), defaultValue: rnd(2) ? '"d"' : undefined } } : x)) } as TableDesign; await alterTable(db, n, nd, mapOf(nd, d), { allowDataLoss: true, info }); },
      lookup: () => { const l = live(); if (!l.length) return; const n = pick(l); const d = tableDesign(db, n); const fd = d.fields.find((x) => x.name === 'F1'); if (fd) setFieldLookup(db, n, 'F1', { kind: 'values', values: [`v${++counter}`], limitToList: false } as never); },
      describe: () => { const l = live(); if (l.length) setTableDescription(db, pick(l), `d${++counter}`); },
      metadata: () => { const l = live(); if (!l.length) return; const n = pick(l); const d = tableDesign(db, n); writeTableMetadata(db, { ...d, fields: d.fields.map((x) => (x.name === 'F2' ? { ...x, props: { ...x.props, caption: `c${++counter}` } } : x)) }); },
      begin: () => { if (!db.isTransaction) db.exec('BEGIN IMMEDIATE'); },
      commit: () => { if (db.isTransaction) db.exec('COMMIT'); },
      rollback: () => { if (db.isTransaction) { notifyRollback(db); db.exec('ROLLBACK'); } },
      savepointFail: () => { const n = pick(POOL); try { inTransaction(db, () => { if (!live().includes(n)) createTable(db, base(n)); else dropTable(db, n); const l = live(); if (l.length) tableDesign(db, pick(l)); throw new Error('script failed'); }); } catch { /* undone */ } },
      otherCreate: () => { const n = pick(POOL); if (!rawNames(other).includes(n)) createTable(other, base(n, [f('Other', 'number')])); },
      otherDrop: () => { const l = rawNames(other); if (l.length) dropTable(other, pick(l)); },
      otherRename: () => { const l = rawNames(other); const n = pick(POOL); if (l.length && !l.includes(n)) renameTable(other, pick(l), n); },
      otherMeta: () => { const l = rawNames(other); if (!l.length) return; const n = pick(l); const d = tableDesign(other, n); writeTableMetadata(other, { ...d, fields: d.fields.map((x) => (x.name === 'F2' ? { ...x, props: { ...x.props, caption: `o${++counter}` } } : x)) }); },
      otherRawAlter: () => { const l = rawNames(other); if (l.length) other.exec(`ALTER TABLE "${pick(l)}" ADD COLUMN "Z${++counter}" TEXT`); },
      vacuum: () => { if (!db.isTransaction) db.exec('VACUUM'); },
      attach: () => { if (db.isTransaction) return; db.exec(`ATTACH DATABASE ':memory:' AS aux`); try { db.exec(`CREATE TABLE aux."${pick(POOL)}" (x)`); } finally { db.exec('DETACH DATABASE aux'); } },
      write: () => { const l = live().filter((n) => !rawNoRowid(db, n)); if (!l.length) return; const n = pick(l); const d = tableDesign(db, n); if (d.fields.some((x) => x.name === 'F1')) db.prepare(`INSERT INTO "${n}" ("F1") VALUES (?)`).run('w'); },
    };
    const names = Object.keys(ops);
    const done: Record<string, number> = {};
    for (let s = 0; s < 2000; s++) {
      if (s % 200 === 199) {   // a fresh file now and then: this also reopens the connections
        if (db.isTransaction) { notifyRollback(db); db.exec('ROLLBACK'); }
        db.close(); other.close(); fs.rmSync(p); createBaseFile(p, '0.0.0'); db = open('write'); other = open('write'); other.exec('PRAGMA busy_timeout = 0');
      }
      const steps = 1 + rnd(5);
      for (let i = 0; i < steps; i++) {
        const op = pick(names);
        try { await ops[op]!(); done[op] = (done[op] ?? 0) + 1; } catch { /* a refusal (a name taken, a busy file, a design the rules refuse) leaves the structure as it was */ }
        check(db, `(sequence ${s}, step ${i}, ${op}${db.isTransaction ? ', in a transaction' : ''})`);
        void inTx;
      }
      if (db.isTransaction) { if (rnd(2)) db.exec('COMMIT'); else { notifyRollback(db); db.exec('ROLLBACK'); } check(db, `(sequence ${s}, transaction ended)`); }
    }
    console.log('moves that went through:', J(done));
    for (const op of ['create', 'drop', 'rename', 'dropAndRemake', 'addField', 'renameField', 'retype', 'deleteField', 'indexRuleDefault', 'lookup', 'describe', 'metadata', 'begin', 'commit', 'rollback', 'savepointFail', 'otherCreate', 'otherDrop', 'otherRename', 'otherMeta', 'otherRawAlter', 'vacuum', 'attach', 'write']) expect(done[op] ?? 0, op).toBeGreaterThan(20);
    db.close(); other.close();
  }, 1_700_000);

  it('a read-only base and a base opened by two users follow the structure; a read-only base keeps designs too', () => {
    const w = open('write');
    createTable(w, base('A'));
    const r = open('readOnly');
    const r2 = open('readOnly');
    for (let i = 0; i < 30; i++) {
      expect(J(tableDesign(r, 'A'))).toBe(J(readTableDesign(r, 'A')));
      const d = tableDesign(w, 'A');
      writeTableMetadata(w, { ...d, fields: d.fields.map((x) => (x.name === 'F2' ? { ...x, props: { ...x.props, caption: `c${i}` } } : x)) });
      expect(tableDesign(r, 'A').fields.find((x) => x.name === 'F2')?.props.caption).toBe(`c${i}`);
      expect(tableDesign(r2, 'A').fields.find((x) => x.name === 'F2')?.props.caption).toBe(`c${i}`);
      if (i % 7 === 3) { dropTable(w, 'A'); expect(() => tableDesign(r, 'A')).toThrow(); createTable(w, base('A', [f('N' + i, 'yesNo')])); expect(tableDesign(r2, 'A').fields.some((x) => x.name === 'N' + i)).toBe(true); }
    }
    r.close(); r2.close(); w.close();
  });

  it('a transaction of another connection that changes the structure is seen once it is committed, not before, and not after it is rolled back', () => {
    const a = open('write');
    createTable(a, base('A'));
    const b = open('write');
    expect(tableDesign(a, 'A').fields.length).toBe(3);
    b.exec('BEGIN IMMEDIATE');
    const d = tableDesign(b, 'A');
    writeTableMetadata(b, { ...d, fields: d.fields.map((x) => (x.name === 'F2' ? { ...x, props: { ...x.props, caption: 'inside' } } : x)) });
    expect(tableDesign(a, 'A').fields.find((x) => x.name === 'F2')?.props.caption).not.toBe('inside');
    notifyRollback(b); b.exec('ROLLBACK');
    expect(tableDesign(a, 'A').fields.find((x) => x.name === 'F2')?.props.caption).not.toBe('inside');
    expect(tableDesign(b, 'A').fields.find((x) => x.name === 'F2')?.props.caption).not.toBe('inside');
    b.exec('BEGIN IMMEDIATE');
    writeTableMetadata(b, { ...d, fields: d.fields.map((x) => (x.name === 'F2' ? { ...x, props: { ...x.props, caption: 'inside' } } : x)) });
    b.exec('COMMIT');
    expect(tableDesign(a, 'A').fields.find((x) => x.name === 'F2')?.props.caption).toBe('inside');
    a.close(); b.close();
  });

  it('what is kept stays bounded: a base of 500 tables and 5,000 names that are no table', () => {
    const w = open('write');
    w.exec('BEGIN');
    for (let i = 0; i < 500; i++) createTable(w, t(`T${i}`, [f('Id', 'autoNumber', { primaryKey: true }), f('A', 'shortText'), f('B', 'number')]));
    w.exec('COMMIT');
    const heap = (): number => { global.gc?.(); return process.memoryUsage().heapUsed; };
    const h0 = heap();
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 500; i++) { const d = tableDesign(w, `T${i}`); hasRealRowid(w, d); rowidAlias(w, d); }
      for (let i = 0; i < 5000; i++) { try { tableDesign(w, `Nothing${round}_${i}`); } catch { /* not a table */ } }
    }
    const s = keptSizes(w);
    expect(s.stmts).toBeLessThanOrEqual(500);
    expect(s.designs).toBeLessThanOrEqual(500);
    expect(s.cols).toBeLessThanOrEqual(2000);
    expect(s.noRowid).toBeLessThanOrEqual(2000);
    expect(s.alias).toBeLessThanOrEqual(2000);
    expect((heap() - h0) / 1e6).toBeLessThan(150);   // MB: 500 designs of 3 fields are a few MB
    w.close();
  }, 300000);
});

it('a write undone inside an open transaction is forgotten: its savepoint rolled back, or the whole transaction ended by SQLite itself', () => {
  const d = open('write');
  try {
    createTable(d, t('Clients', [f('id', 'autoNumber'), f('Nom', 'shortText')]));
    tableDesign(d, 'Clients');
    const undone = (fail: () => void) => {
      d.exec('BEGIN IMMEDIATE');
      expect(() => inTransaction(d, () => { setTableDescription(d, 'Clients', 'undone'); expect(J(tableDesign(d, 'Clients'))).toContain('undone'); fail(); })).toThrow();
      expect(J(tableDesign(d, 'Clients'))).toBe(J(readTableDesign(d, 'Clients')));
      expect(J(tableDesign(d, 'Clients'))).not.toContain('undone');
      if (d.isTransaction) d.exec('ROLLBACK');
    };
    undone(() => { throw new Error('x'); });
    d.exec('CREATE TEMP TABLE u (x UNIQUE); INSERT INTO u VALUES (1)');
    undone(() => { d.exec('INSERT OR ROLLBACK INTO u VALUES (1)'); });
  } finally { d.close(); }
});
