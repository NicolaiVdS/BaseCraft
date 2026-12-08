import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { join } from 'node:path';
import { EXPORT_LEVEL, exportReportText } from '../../shared/access-write/model';
import { buildExportPlan } from './access-plan';
import { exportFolderFor, exportToAccdb, mergeReports } from './access-build';
import { addDocuments, makeFixture, type Fixture } from './fixture';

let fx: Fixture;
beforeAll(() => { fx = makeFixture(); });
afterAll(() => fx.close());
const out = (): string => { const d = fs.mkdtempSync(join(fx.dir, 'out-')); return d; };

describe('export plan', () => {
  it('maps tables, fields and properties', () => {
    const { plan } = buildExportPlan(fx.db, out(), 'x.basecraft');
    expect(plan.tables.map((t) => t.name)).toEqual(['Customers', 'Orders']);
    const c = plan.tables[0]!;
    const by = Object.fromEntries(c.fields.map((x) => [x.name, x]));
    expect(c.fields.map((x) => x.type)).toEqual(['counter', 'text', 'memo', 'memo', 'byte', 'integer', 'long', 'single', 'double', 'decimal', 'currency', 'date', 'yesNo', 'memo', 'attachment', 'long', 'text', 'text']);
    expect(by.Name).toMatchObject({ size: 30, required: true, caption: 'Customer name', description: 'The name' });
    expect(by.Story).toMatchObject({ richText: true });
    expect(by.Site).toMatchObject({ hyperlink: true });
    expect(by.Price).toMatchObject({ precision: 10, scale: 2 });
    expect(by.Weight).toMatchObject({ decimalPlaces: 2, format: 'Fixed' });
    expect(by.Double!.calculated).toBe('[Qty]*2');
    expect(by.Photo!.csv).toBeUndefined();
    expect(by.Status!.lookup).toMatchObject({ sourceType: 'Value List', source: '"new";"old";"vip"', limitToList: true });
    expect(by.Code).toMatchObject({ validationRule: 'Len([Code])>2', validationText: 'Too short' });
    expect(c.primaryKey).toEqual(['Id']);
    expect(c.indexes.map((i) => [i.name, i.unique])).toEqual([['Name', false], ['Code', true]]);
    expect(c.keyField).toBe('Id');
  });

  it('writes the rows as typed CSV, empty strings as the sentinel, and the attachment files', () => {
    const dir = out();
    const { plan } = buildExportPlan(fx.db, dir, 'x.basecraft');
    const csv = fs.readFileSync(join(dir, 'data', plan.tables[0]!.dataFile!), 'utf8').split('\r\n');
    expect(csv[0]!.startsWith('1;"Ann";"line one\r\nline ""two""; with ; separators"')).toBe(false); // the memo holds a CRLF: the row spans lines
    const text = fs.readFileSync(join(dir, 'data', plan.tables[0]!.dataFile!), 'utf8');
    expect(text).toContain('"line one\r\nline ""two""; with ; separators"');
    expect(text).toContain('"Zoé ""Z""";"§"');
    expect(text).toContain('2001-02-03 04:05:06');
    expect(text).toContain('1999-12-31 00:00:00');
    expect(text).toContain('"https://example.com/a#https://example.com/a#"');
    expect(text).toContain(';12.3456;');
    expect(plan.tables[0]!.emptyMarks).toEqual([{ field: 'Notes', mark: '§' }, { field: 'Site', mark: '§' }]);
    expect(plan.tables[0]!.attachments).toHaveLength(1);
    const a = plan.tables[0]!.attachments[0]!;
    expect(a).toMatchObject({ field: 'Photo', key: 1 });
    expect(fs.readFileSync(join(dir, a.files[0]!.file), 'utf8')).toBe('hello attachment');
  });

  it('writes the attachment files under plain names, whatever the base holds', () => {
    const dir = out();
    fx.db.prepare('UPDATE bc_attachments SET name = ?').run('..');
    const f = buildExportPlan(fx.db, dir, 'x.basecraft').plan.tables[0]!.attachments[0]!.files[0]!;
    expect(f.name).toBe('attachment');
    expect(fs.readFileSync(join(dir, f.file), 'utf8')).toBe('hello attachment');
  });

  it('carries the relation, orders queries by dependency and keeps pass-through apart', () => {
    const { plan, report } = buildExportPlan(fx.db, out(), 'x.basecraft');
    expect(plan.relations).toEqual([{ name: 'CustomersOrders', parent: 'Customers', child: 'Orders', parentFields: ['Id'], childFields: ['Customer'], enforce: true, cascadeUpdate: true, cascadeDelete: true, joinType: 1 }]);
    const names = plan.queries.map((q) => q.name);
    expect(names.indexOf('ActiveCustomers')).toBeLessThan(names.indexOf('TopOrders'));
    expect(plan.queries.find((q) => q.name === 'ById')!.sql).toMatch(/^PARAMETERS \[P\] Long;/);
    expect(plan.queries.find((q) => q.name === 'Remote')!.passThrough).toMatchObject({ returnsRecords: true, link: { kind: 'postgresql', server: 'localhost' } });
    expect(report.filter((l) => l.code === 'queryExported')).toHaveLength(6);
    expect(report).toContainEqual({ code: 'queryPassThrough', object: 'Remote' });
    expect(report).toContainEqual({ code: 'tableExported', object: 'Customers', n: 3 });
    expect(report.map((l) => l.code)).not.toContain('formExported');
  });

  it('writes the folder without Access and merges what the build refused', async () => {
    const target = join(fx.dir, 'result.accdb');
    const r = await exportToAccdb({ db: fx.db, source: 'fixture.basecraft', target, script: join(__dirname, '../../../resources/access-build.ps1'), folderOnly: true });
    expect(r).toMatchObject({ ok: true, kind: 'folder', path: exportFolderFor(target) });
    for (const f of ['plan.json', 'Build-Accdb.ps1', 'README.txt', 'data/t1.csv']) expect(fs.existsSync(join(exportFolderFor(target), f))).toBe(true);
    expect(JSON.parse(fs.readFileSync(join(exportFolderFor(target), 'plan.json'), 'utf8')).tables).toHaveLength(2);
    const merged = mergeReports([{ code: 'tableExported', object: 'A', n: 1 }, { code: 'queryExported', object: 'Q' }], [{ code: 'tableNotExported', object: 'A', reason: 'refused' }]);
    expect(merged).toEqual([{ code: 'queryExported', object: 'Q' }, { code: 'tableNotExported', object: 'A', reason: 'refused' }]);
  });

  it('prints the report as text, worst first, and every code has a level', () => {
    const t = (k: string, p?: Record<string, unknown>) => `${k}${p ? JSON.stringify(p) : ''}`;
    const txt = exportReportText({ source: 's', target: 't', lines: [{ code: 'tableExported', object: 'A', n: 2 }, { code: 'queryNotExported', object: 'Q', reason: 'refused' }] }, t);
    expect(txt.split('\n').filter(Boolean)).toEqual([
      'export.report.title{"source":"s","target":"t"}', 'export.report.level.ignored', 'export.report.line.queryNotExported{"object":"Q","reason":"export.report.reason.refused"}',
      'export.report.level.carried', 'export.report.line.tableExported{"object":"A","n":2}']);
    expect(Object.keys(EXPORT_LEVEL).length).toBeGreaterThan(15);
  });

  it('leaves an existing target untouched when the build fails', async () => {
    const target = join(fx.dir, 'keep.accdb');
    fs.writeFileSync(target, 'KEEP');
    const r = await exportToAccdb({ db: fx.db, source: 'f', target, script: join(__dirname, '../../../resources/access-build.ps1'), command: { file: process.execPath, args: ['-e', 'process.exit(1)'] } });
    expect(r).toEqual({ ok: false, reason: 'failed' });
    expect(fs.readFileSync(target, 'utf8')).toBe('KEEP');
    expect(fs.readdirSync(fx.dir).filter((n) => /keep|laccdb|\.tmp/i.test(n) && n !== 'keep.accdb')).toEqual([]);
  });

  it('carries an empty string with a mark no value uses', () => {
    fx.db.exec(`CREATE TABLE "Marks" ("S" TEXT)`);
    fx.db.exec(`INSERT INTO "Marks" VALUES (''), ('§'), ('ab'), (NULL)`);
    const dir = out();
    const { plan } = buildExportPlan(fx.db, dir, 'x');
    const t = plan.tables.find((x) => x.name === 'Marks')!;
    expect(t.emptyMarks).toEqual([{ field: 'S', mark: '¶' }]);
    expect(fs.readFileSync(join(dir, 'data', t.dataFile!), 'utf8')).toBe(['"¶"', '"§"', '"ab"', '', ''].join('\r\n'));
    fx.db.exec('DROP TABLE "Marks"');
  });
});
