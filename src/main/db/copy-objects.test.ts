import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CANON } from '../../shared/coerce';
import { DEFAULT_COPY_OPTIONS, emptySelection, type CopySelection } from '../../shared/copy-objects';
import { defaultProps, type FieldDef, type FieldProps, type FieldType } from '../../shared/field-types';
import { activeContent } from './active-content';
import { putAttachmentSet } from './attachments';
import { copyObjects, listingOf, needsOf } from './copy-objects';
import { withSource, withTarget } from './copy-source';
import { createBaseFile, openBaseFile } from './file-format';
import { saveObject } from './objects';
import { saveRelation } from './relations';
import { createTable, setDataMacros } from './schema';

const f = (name: string, type: FieldType, o: Partial<FieldProps> = {}): FieldDef => ({ name, props: { ...defaultProps(type), ...o } });
let dir: string;
const open: DatabaseSync[] = [];
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bccopyobj-')); });
afterEach(() => { for (const d of open.splice(0)) { try { d.close(); } catch { /* closed */ } } fs.rmSync(dir, { recursive: true, force: true }); });
const sha = (p: string) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const mk = (name: string): { file: string; db: DatabaseSync } => {
  const file = path.join(dir, name);
  createBaseFile(file, '0.0.0');
  const db = openBaseFile(file, 'write', '0.0.0').db;
  open.push(db);
  return { file, db };
};
const sel = (o: Partial<CopySelection>): CopySelection => ({ ...emptySelection(), ...o });
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6, 7, 8]);

/** A source with two related tables (an attachment, a lookup, a data macro), a query over them, a form with a gallery picture, a report, a macro, a module. */
function source() {
  const s = mk('source.basecraft');
  createTable(s.db, { name: 'Customers', fields: [f('Id', 'autoNumber'), f('Name', 'shortText', { size: 40, required: true, indexed: 'yesNoDuplicates' }), f('Files', 'attachment')], description: 'The people we sell to', indexes: [{ name: 'ByName', unique: false, fields: [{ name: 'Name', desc: false }] }] });
  createTable(s.db, { name: 'Orders', fields: [f('Id', 'autoNumber'), f('CustomerId', 'number', { numberSize: 'longInteger', lookup: { kind: 'table', table: 'Customers', boundField: 'Id', displayFields: ['Name'], limitToList: true, boundColumn: 1, columnCount: 2, listRows: 8, listWidth: 0 } as FieldProps['lookup'] }), f('Total', 'currency')] });
  expect(saveRelation(s.db, { name: 'CustomersOrders', parentTable: 'Customers', parentFields: ['Id'], childTable: 'Orders', childFields: ['CustomerId'], enforce: true, cascadeUpdate: false, cascadeDelete: true, joinType: 1 }, null, CANON).ok).toBe(true);
  const set = putAttachmentSet(s.db, [{ name: 'a.txt', data: new Uint8Array([97, 98]) }]);
  s.db.prepare('INSERT INTO Customers (Name, Files) VALUES (?, ?)').run('Ada', set);
  s.db.prepare('INSERT INTO Customers (Name) VALUES (?)').run('Bruno');
  s.db.prepare('INSERT INTO Orders (CustomerId, Total) VALUES (?, ?)').run(1, 12.5);
  s.db.prepare('INSERT INTO Orders (CustomerId, Total) VALUES (?, ?)').run(2, 7);
  setDataMacros(s.db, 'Orders', { events: { afterInsert: [{ k: 'action', action: 'SetField', args: { Name: 'Total', Value: '0' } }] } } as never);
  s.db.prepare("INSERT INTO bc_resources (name, type, data, created, modified) VALUES ('logo', 'png', ?, 'c', 'm')").run(png);
  saveObject(s.db, 'query', 'BigOrders', { formatVersion: '1.0', sql: 'SELECT * FROM Orders WHERE Total > 10' }, null);
  saveObject(s.db, 'form', 'CustomerForm', { formatVersion: '1.0', recordSource: { kind: 'table', name: 'Customers' }, props: {}, sections: [{ kind: 'detail', height: 100, props: {}, controls: [{ kind: 'image', name: 'Pic', left: 0, top: 0, width: 10, height: 10, props: { PictureType: 'shared', Picture: 'logo' } }, { kind: 'subform', name: 'Sub', left: 0, top: 0, width: 10, height: 10, props: { SourceObject: 'OrdersForm' } }] }] }, null);
  saveObject(s.db, 'form', 'OrdersForm', { formatVersion: '1.0', recordSource: { kind: 'table', name: 'Orders' }, props: {}, sections: [{ kind: 'detail', height: 10, props: {}, controls: [] }] }, null);
  saveObject(s.db, 'report', 'OrdersReport', { formatVersion: '1.0', recordSource: { kind: 'query', name: 'BigOrders' }, props: {}, sections: [{ kind: 'detail', height: 10, props: {}, controls: [] }] }, null);
  saveObject(s.db, 'macro', 'Hello', { formatVersion: '1.0', items: [{ k: 'action', action: 'OpenForm', args: { FormName: 'CustomerForm' } }] }, null);
  saveObject(s.db, 'module', 'Helpers', { formatVersion: '1.0', code: 'def f():\n    return 1\n' }, null);
  return s;
}
const rows = (db: DatabaseSync, sql: string) => db.prepare(sql).all() as Record<string, unknown>[];

describe('copying objects between databases', () => {
  it('tables with their data, attachments, lookups, indexes, relation, description; a name taken is numbered; the target is only added to', () => {
    const s = source(), t = mk('target.basecraft');
    createTable(t.db, { name: 'Customers', fields: [f('Id', 'autoNumber'), f('Mine', 'shortText')] });
    t.db.prepare('INSERT INTO Customers (Mine) VALUES (?)').run('keep me');
    const before = rows(t.db, 'SELECT * FROM Customers');
    const r = copyObjects(s.db, t.db, sel({ tables: ['Customers', 'Orders'] }), DEFAULT_COPY_OPTIONS);
    expect(r.copied.map((c) => [c.name, c.as])).toEqual([['Customers', 'Customers1'], ['Orders', 'Orders']]);
    expect(r.lines.some((l) => l.code === 'renamed' && l.as === 'Customers1')).toBe(true);
    expect(rows(t.db, 'SELECT * FROM Customers')).toEqual(before); // the target's own table is as it was
    expect(rows(t.db, 'SELECT Id, Name FROM Customers1 ORDER BY Id')).toEqual([{ Id: 1, Name: 'Ada' }, { Id: 2, Name: 'Bruno' }]);
    expect(rows(t.db, 'SELECT Total FROM Orders ORDER BY Id')).toEqual([{ Total: 12.5 }, { Total: 7 }]);
    // the attachment is a set of its own in the target
    const set = (rows(t.db, 'SELECT Files FROM Customers1 WHERE Id = 1')[0]!.Files) as number;
    expect(rows(t.db, `SELECT name FROM bc_attachments WHERE set_id = ${set}`)).toEqual([{ name: 'a.txt' }]);
    // design, description, indexes, lookup
    const meta = rows(t.db, "SELECT props FROM bc_tables WHERE name = 'Customers1'")[0]!.props as string;
    expect(meta).toContain('The people we sell to');
    expect(meta).toContain('ByName');
    expect(rows(t.db, "SELECT props FROM bc_fields WHERE table_name = 'Orders' AND field_name = 'CustomerId'")[0]!.props).toContain('"Customers"');
    // the relation joins the copies; the data macros came along (stored, not run: the totals are untouched)
    expect(r.lines.some((l) => l.code === 'relationCopied')).toBe(true);
    expect(rows(t.db, "SELECT props FROM bc_relations")[0]!.props).toContain('Customers1');
    expect(rows(t.db, "SELECT props FROM bc_tables WHERE name = 'Orders'")[0]!.props).toContain('dataMacros');
    expect(rows(t.db, 'PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }]);
  });

  it('structure only, and the source is never changed', () => {
    const s = source(), t = mk('target.basecraft');
    s.db.close();
    const hash = sha(s.file);
    const r = withSource(s.file, '0.0.0', (src) => copyObjects(src, t.db, sel({ tables: ['Customers'] }), { ...DEFAULT_COPY_OPTIONS, data: false }));
    expect(r.copied[0]!.rows).toBe(0);
    expect(rows(t.db, 'SELECT count(*) AS n FROM Customers')).toEqual([{ n: 0 }]);
    expect(sha(s.file)).toBe(hash);
    expect(fs.readdirSync(dir).filter((x) => x.endsWith('-journal') || x.endsWith('.lock'))).toEqual([]);
  });

  it('objects: query, forms (the picture of the gallery, the subform), report, macro, module; trust is for the caller to decide again', () => {
    const s = source(), t = mk('target.basecraft');
    saveObject(t.db, 'form', 'CustomerForm', { formatVersion: '1.0', props: {}, sections: [] }, null);
    t.db.prepare("INSERT INTO bc_resources (name, type, data, created, modified) VALUES ('logo', 'png', ?, 'c', 'm')").run(new Uint8Array([9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9]));
    const trustedBefore = activeContent(t.db).fingerprint;
    const r = copyObjects(s.db, t.db, sel({ queries: ['BigOrders'], forms: ['CustomerForm', 'OrdersForm'], reports: ['OrdersReport'], macros: ['Hello'], modules: ['Helpers'] }), DEFAULT_COPY_OPTIONS);
    expect(r.copied.map((c) => c.as)).toEqual(['BigOrders', 'CustomerForm1', 'OrdersForm', 'OrdersReport', 'Hello', 'Helpers']);
    expect(r.activeContent).toBe(true); // a macro and a module arrived
    expect(activeContent(t.db).fingerprint).not.toBe(trustedBefore); // an approval of the old content does not cover them
    // the target had another picture called logo: the new one is renamed, and the copied form follows it
    expect(rows(t.db, 'SELECT name FROM bc_resources ORDER BY name')).toEqual([{ name: 'logo' }, { name: 'logo (2)' }]);
    expect(rows(t.db, "SELECT definition FROM bc_objects WHERE name = 'CustomerForm1'")[0]!.definition).toContain('"logo (2)"');
    expect(r.lines.some((l) => l.code === 'pictureRenamed')).toBe(true);
    // what the copied objects name that the target lacks is told: the tables
    expect(r.lines.filter((l) => l.code === 'needsMissing').map((l) => l.detail)).toEqual(expect.arrayContaining(['table:Customers', 'table:Orders']));
  });

  it('what an object needs and the target lacks is listed, with whether the source has it', () => {
    const s = source(), t = mk('target.basecraft');
    const n = needsOf(s.db, t.db, sel({ forms: ['CustomerForm'], reports: ['OrdersReport'] }));
    const has = (obj: string, kind: string, name: string) => n.find((x) => x.object.name === obj && x.needs.kind === kind && x.needs.name === name);
    expect(has('CustomerForm', 'table', 'Customers')?.inSource).toBe(true);
    expect(has('CustomerForm', 'form', 'OrdersForm')?.inSource).toBe(true);
    expect(has('CustomerForm', 'picture', 'logo')?.inSource).toBe(true);
    expect(has('OrdersReport', 'query', 'BigOrders')?.inSource).toBe(true);
    // selected together, nothing is missing any more
    expect(needsOf(s.db, t.db, sel({ forms: ['CustomerForm', 'OrdersForm'], tables: ['Customers', 'Orders'] })).filter((x) => x.needs.kind !== 'picture')).toEqual([]);
  });

  it('a query kept as a table: run in the source, its rows stored; a query with a parameter is not', () => {
    const s = source(), t = mk('target.basecraft');
    saveObject(s.db, 'query', 'Asks', { formatVersion: '1.0', sql: 'SELECT * FROM Orders WHERE Total > [Min]' }, null);
    const r = copyObjects(s.db, t.db, sel({ queries: ['BigOrders', 'Asks'] }), { ...DEFAULT_COPY_OPTIONS, queriesAs: 'tables' });
    expect(r.copied.map((c) => c.as)).toEqual(['BigOrders']);
    expect(rows(t.db, 'SELECT Total FROM BigOrders')).toEqual([{ Total: 12.5 }]);
    expect(r.lines.some((l) => l.code === 'queryNotRun' && l.name === 'Asks' && l.detail === 'parameters')).toBe(true);
  });

  it('the listing offers local tables and objects, says what it cannot', () => {
    const s = source();
    const l = listingOf(s.db, 'source.basecraft');
    expect(l.tables.map((x) => x.name)).toEqual(['Customers', 'Orders']);
    expect([l.queries, l.forms, l.reports, l.macros, l.modules]).toEqual([['BigOrders'], ['CustomerForm', 'OrdersForm'], ['OrdersReport'], ['Hello'], ['Helpers']]);
    expect(l.relations).toBe(1);
    expect(l.pictures).toBe(1);
  });

  it('the other direction: written into another file under its lock; refused while a window holds it; a runtime base is neither source nor target', () => {
    const s = source(), t = mk('target.basecraft');
    t.db.close();
    const r = withTarget(t.file, '0.0.0', (dst) => copyObjects(s.db, dst, sel({ tables: ['Customers'] }), DEFAULT_COPY_OPTIONS));
    expect(r.copied).toHaveLength(1);
    expect(fs.existsSync(`${t.file}.lock`)).toBe(false);
    fs.writeFileSync(`${t.file}.lock`, JSON.stringify({ sessionId: 'someone', user: 'u', host: 'h', pid: process.pid, at: Date.now(), beat: Date.now() }));
    expect(() => withTarget(t.file, '0.0.0', () => 1)).toThrow(/targetInUse|copyFailed/);
    fs.rmSync(`${t.file}.lock`);
    const runtime = path.join(dir, 'closed.basecraftr');
    fs.copyFileSync(t.file, runtime);
    expect(() => withSource(runtime, '0.0.0', () => 1)).toThrow(/runtimeSource/);
    expect(() => withTarget(runtime, '0.0.0', () => 1)).toThrow(/runtimeSource/);
  });

  it('a newer format is refused, an older one is read through an upgraded copy and the file is not touched', () => {
    const s = source();
    s.db.close();
    const newer = path.join(dir, 'newer.basecraft');
    fs.copyFileSync(s.file, newer);
    const d = new DatabaseSync(newer);
    d.prepare("UPDATE bc_meta SET value = '9' WHERE key = 'format_major'").run();
    d.close();
    expect(() => withSource(newer, '0.0.0', () => 1)).toThrow(/newerMajor/);
    const older = path.join(dir, 'older.basecraft');
    fs.copyFileSync(s.file, older);
    const o = new DatabaseSync(older);
    o.exec("UPDATE bc_meta SET value = '3' WHERE key = 'format_minor'; DROP TABLE bc_resources; DROP TABLE bc_attachments");
    o.close();
    const hash = sha(older);
    const out = withSource(older, '0.0.0', (db, upgraded) => ({ upgraded, tables: listingOf(db, 'older', upgraded).tables.length }));
    expect(out).toEqual({ upgraded: true, tables: 2 });
    expect(sha(older)).toBe(hash);
  });

  it('a multivalued field: its values table comes with the table and follows its new name; conditional formats and hidden settings of a form are carried as written', () => {
    const s = source(), t = mk('target.basecraft');
    createTable(s.db, { name: 'Tags', fields: [f('Id', 'autoNumber'), f('CustomerId', 'number', { numberSize: 'longInteger' }), f('Value', 'shortText', { size: 20 })] });
    s.db.prepare("UPDATE bc_tables SET props = json_set(props, '$.accessMultivalue', json('{\"table\":\"Customers\",\"field\":\"Labels\",\"after\":null}')) WHERE name = 'Tags'").run();
    s.db.prepare("INSERT INTO Tags (CustomerId, Value) VALUES (1, 'vip')").run();
    saveObject(s.db, 'form', 'Formatted', { formatVersion: '1.0', props: { Hidden: true }, conditional: [{ expr: '[Total] > 10', back: '#ff0000' }], sections: [{ kind: 'detail', height: 10, props: {}, controls: [] }] }, null);
    createTable(t.db, { name: 'Customers', fields: [f('Id', 'autoNumber'), f('Mine', 'shortText')] });
    const r = copyObjects(s.db, t.db, sel({ tables: ['Customers'], forms: ['Formatted'] }), DEFAULT_COPY_OPTIONS);
    expect(r.copied.map((c) => c.as).sort()).toEqual(['Customers1', 'Formatted', 'Tags']);
    expect(r.lines.some((l) => l.code === 'companion' && l.name === 'Tags')).toBe(true);
    expect(rows(t.db, "SELECT props FROM bc_tables WHERE name = 'Tags'")[0]!.props).toContain('"Customers1"');
    expect(rows(t.db, 'SELECT Value FROM Tags')).toEqual([{ Value: 'vip' }]);
    expect(rows(t.db, "SELECT definition FROM bc_objects WHERE name = 'Formatted'")[0]!.definition).toContain('[Total] > 10');
    expect(rows(t.db, "SELECT definition FROM bc_objects WHERE name = 'Formatted'")[0]!.definition).toContain('"Hidden":true');
  });

  it('a failure after the tables and objects went in takes them away again: all or nothing', () => {
    const s = source(), t = mk('target.basecraft');
    const real = t.db.prepare.bind(t.db);
    (t.db as unknown as { prepare: unknown }).prepare = (sql: string) => { if (/bc_meta/.test(sql) && /SELECT/.test(sql)) throw new Error('boom'); return real(sql); }; // the groups step reads the options
    s.db.prepare("UPDATE bc_meta SET value = json_set(value, '$.categories', json('[{\"id\":\"c1\",\"name\":\"G\",\"groups\":[{\"id\":\"g1\",\"name\":\"One\",\"items\":[\"table:Orders\"]}]}]')) WHERE key = 'options'").run();
    expect(() => copyObjects(s.db, t.db, sel({ tables: ['Customers', 'Orders'], forms: ['OrdersForm'] }), DEFAULT_COPY_OPTIONS)).toThrow();
    (t.db as unknown as { prepare: unknown }).prepare = real;
    expect(rows(t.db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('Customers', 'Orders')")).toEqual([]);
    expect(rows(t.db, 'SELECT count(*) AS n FROM bc_objects')).toEqual([{ n: 0 }]);
  });
});
