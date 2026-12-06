import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import type { ExportDesign } from '../../shared/access-export';
import type { DesignDoc } from '../../shared/design/model';
import { defaultProps, type FieldDef } from '../../shared/field-types';
import { registerFunctions, SYSTEM_DDL } from '../db/file-format';
import { deleteObject, getObject, saveObject } from '../db/objects';
import * as objects from '../db/objects';
import { createTable } from '../db/schema';
import { readAccessExport, readExportDesigns } from './access-export';
import { importDesigns } from './access-designs';
import { brokenEnv } from './access-modules';
import * as converter from '../../shared/access-design';

vi.mock('../../shared/access-design', async (orig) => {
  const real = await orig<typeof import('../../shared/access-design')>();
  return { ...real, convertAccessDesign: vi.fn(real.convertAccessDesign) };
});

vi.mock('../db/objects', async (orig) => {
  const real = await orig<typeof import('../db/objects')>();
  // a holder named Boom fails on its second save (the one after the sources are resolved)
  return { ...real, saveObject: vi.fn((...a: Parameters<typeof real.saveObject>) => (a[1] === 'form' && a[2] === 'Boom' && a[4] != null ? { ok: false } as ReturnType<typeof real.saveObject> : real.saveObject(...a))) };
});

const memoryBase = () => { const db = new DatabaseSync(':memory:'); registerFunctions(db); for (const ddl of SYSTEM_DDL) db.exec(ddl); return db; };
const text = (name: string): FieldDef => ({ name, props: { ...defaultProps('shortText'), size: 50 } });
const FIXTURE = join(__dirname, '../../../tests/fixtures/access/Ventes-complet.export');
const design = (kind: 'form' | 'report', name: string, body: string): ExportDesign => ({ kind, name, text: kind === 'form'
  ? `Begin Form\n${body}\n Begin\n  Begin Section\n   Begin\n   End\n  End\n End\nEnd\n` : `Begin Report\n${body}\n Begin\n  Begin Section\n  End\n End\nEnd\n` });
const withControls = (name: string, record: string, controls: string): ExportDesign => ({ kind: 'form', name, text: `Begin Form\n RecordSource ="${record}"\n Begin\n  Begin Section\n   Begin\n${controls}\n   End\n  End\n End\nEnd\n` });
const def = (db: DatabaseSync, kind: 'form' | 'report', name: string) => getObject(db, kind, name)!.definition as DesignDoc;
const none = { tables: [], queries: [] };
let db: DatabaseSync;

beforeEach(() => {
  db = memoryBase();
  createTable(db, { name: 'Clients', fields: [text('Nom'), text('Ville')] });
  createTable(db, { name: 'Commandes', fields: [text('Client'), text('Produit')] });
});

describe('importDesigns', () => {
  it('a PivotChart whose source cannot feed it says so: a field the source lacks, a parameter query; a field is matched as the source spells it', () => {
    const q = (x: string) => x.replaceAll('"', '\\"');
    const chart = '<xml><x:ChartSpace><x:Graph><x:SubType>Clustered</x:SubType><x:Type>Column</x:Type></x:Graph></x:ChartSpace></xml>';
    const pivot = (f: string) => `<xml><x:PivotTable><x:PivotField><x:Name>${f}</x:Name><x:Orientation>Row</x:Orientation></x:PivotField><x:PivotField><x:Name>Sum of Nom</x:Name><x:PLName>Total1</x:PLName><x:Orientation>Data</x:Orientation><x:ParentField>Nom</x:ParentField></x:PivotField></x:PivotTable></xml>`;
    const run = (source: string, f: string) => importDesigns(db, [design('form', 'G', ` RecordSource ="${source}"
 Tag ="PivotChart"
 PivotChartXML ="${q(chart)}"
 PivotTableXML ="${q(pivot(f))}"`)],
      { tables: [{ remote: 'Clients', name: 'Clients' }], queries: [] });
    const ok = run('Clients', 'ville');   // spelled as the table spells it
    expect(def(db, 'form', 'G').sections.flatMap((x) => x.controls).find((k) => k.kind === 'chart')!.props.ChartAxis).toEqual(['Ville']);
    expect(ok.lines.some((l) => l.code === 'designSourceMissing')).toBe(false);
    deleteObject(db, 'form', 'G');
    const lacking = run('Clients', 'Pays');
    expect(lacking.lines.find((l) => l.code === 'designSourceMissing')).toMatchObject({ object: 'G', part: 'Pays' });
    deleteObject(db, 'form', 'G');
    const noSource = run('', 'Ville');
    expect(noSource.lines.some((l) => l.code === 'designPivotChart')).toBe(true);
  });
  it('a PivotChart form: the chart control plots the form source, the report says what was carried and what was not', () => {
    const q = (x: string) => x.replaceAll('"', '\\"');
    const chart = '<xml><x:ChartSpace><x:Graph><x:SubType>Clustered</x:SubType><x:Type>Column</x:Type></x:Graph></x:ChartSpace></xml>';
    const pivot = '<xml><x:PivotTable><x:PivotField><x:Name>Ville</x:Name><x:Orientation>Row</x:Orientation></x:PivotField><x:PivotField><x:Name>Sum of Nom</x:Name><x:Orientation>Data</x:Orientation><x:ParentField>Nom</x:ParentField></x:PivotField></x:PivotTable></xml>';
    const r = importDesigns(db, [design('form', 'Graph', ` RecordSource ="Clients"
 Tag ="PivotChart"
 PivotChartXML ="${q(chart)}"
 PivotTableXML ="${q(pivot)}"`)],
      { tables: [{ remote: 'Clients', name: 'Clients' }], queries: [] });
    const c = def(db, 'form', 'Graph').sections.flatMap((x) => x.controls).find((k) => k.kind === 'chart')!;
    expect(c.props).toMatchObject({ ChartType: 'columnClustered', ChartAxis: ['Ville'], ChartSource: { kind: 'table', name: 'Clients' } });
    expect(r.lines.find((l) => l.code === 'designPivotChart')).toMatchObject({ object: 'Graph', part: expect.stringContaining('Ville') });
  });
  it('the fixture: both objects saved, record sources bound, lines', () => {
    const read = readAccessExport(FIXTURE, 'Ventes-complet.accdb');
    if (!read.ok) throw new Error('fixture');
    const designs = readExportDesigns(FIXTURE, read.export);
    const r = importDesigns(db, designs, { tables: [{ remote: 'Clients', name: 'Clients' }, { remote: 'Commandes', name: 'Commandes' }], queries: [] });
    expect(r.forms).toEqual([{ name: 'FClients', remote: 'FClients' }]);
    expect(r.reports).toEqual([{ name: 'ECommandes', remote: 'ECommandes' }]);
    expect(def(db, 'form', 'FClients').recordSource).toEqual({ kind: 'table', name: 'Clients' });
    expect(def(db, 'report', 'ECommandes').recordSource).toEqual({ kind: 'table', name: 'Commandes' });
    const codes = r.lines.map((l) => l.code);
    expect(codes).toEqual(expect.arrayContaining(['formImported', 'reportImported', 'designEventDropped', 'designControlReplaced', 'designSubformMade', 'designPropertiesIgnored', 'designPageDefault']));
    expect(r.lines.find((l) => l.code === 'designSubformMade')).toEqual({ code: 'designSubformMade', object: 'FClients', part: 'Table.Commandes', reason: 'Commandes subform' });
    expect(r.lines.find((l) => l.code === 'designPropertiesIgnored' && l.object === 'FClients')!.part).toMatch(/^\w+ \(\d+\)(, \w+ \(\d+\))*$/);
  });
  it('renamed tables, queries and forms are followed', () => {
    createTable(db, { name: 'Clients1', fields: [text('Nom')] });
    saveObject(db, 'query', 'Q', { formatVersion: '1.0', sql: 'SELECT Nom FROM Clients' }, null);
    saveObject(db, 'query', 'Q1', { formatVersion: '1.0', sql: 'SELECT Nom FROM Clients1' }, null);
    saveObject(db, 'form', 'Sub', { formatVersion: '1.0', recordSource: null, props: {}, sections: [] }, null);
    const r = importDesigns(db, [withControls('F', 'Clients', 'Begin ComboBox\n Name ="C"\n RowSourceType ="Table/Query"\n RowSource ="SELECT Nom FROM Clients"\nEnd\nBegin ListBox\n Name ="L"\n RowSourceType ="Table/Query"\n RowSource ="Q"\nEnd\nBegin Subform\n Name ="S"\n SourceObject ="Form.Sub"\nEnd'),
      design('form', 'Sub', '')], { tables: [{ remote: 'Clients', name: 'Clients1' }], queries: [{ remote: 'Q', name: 'Q1' }] });
    const d = def(db, 'form', 'F');
    expect(d.recordSource).toEqual({ kind: 'table', name: 'Clients1' });
    const p = (n: string) => d.sections[0]!.controls.find((c) => c.name === n)!.props;
    expect(String(p('C').RowSource)).toContain('Clients1');
    expect(p('L').RowSource).toBe('Q1');
    expect(p('S').SourceObject).toBe('Sub1');
    expect(r.forms).toEqual([{ name: 'F', remote: 'F' }, { name: 'Sub1', remote: 'Sub' }]);
    expect(r.lines).toContainEqual({ code: 'formImported', object: 'Sub1', part: 'Sub' });
    expect(r.lines.some((l) => l.code === 'designSourceMissing')).toBe(false);
  });
  it('a subform showing a table or query directly gets a datasheet form, shared by the subforms of the same source', () => {
    saveObject(db, 'query', 'Q1', { formatVersion: '1.0', sql: 'SELECT Client FROM Commandes' }, null);
    const sub = (n: string, src: string) => ['Begin Subform', ` Name ="${n}"`, ` SourceObject ="${src}"`, ' LinkChildFields ="Client"', ' LinkMasterFields ="Nom"', 'End'].join('\n');
    const r = importDesigns(db, [withControls('F', 'Clients', [sub('S1', 'Table.Commandes'), sub('S2', 'Table.Commandes'), sub('S3', 'Query.Q'), sub('S4', 'Table.Gone')].join('\n'))],
      { tables: [{ remote: 'Clients', name: 'Clients' }, { remote: 'Commandes', name: 'Commandes' }], queries: [{ remote: 'Q', name: 'Q1' }] });
    const p = (n: string) => def(db, 'form', 'F').sections[0]!.controls.find((c) => c.name === n)!.props;
    expect(p('S1').SourceObject).toBe('Commandes subform');
    expect(p('S2').SourceObject).toBe('Commandes subform');
    expect(p('S3').SourceObject).toBe('Q1 subform');
    expect(p('S1').LinkChildFields).toBe('Client');
    expect(p('S4').SourceObject).toBe('');
    const made = def(db, 'form', 'Commandes subform');
    expect(made.recordSource).toEqual({ kind: 'table', name: 'Commandes' });
    expect(made.props.DefaultView).toBe('datasheet');
    expect(made.sections.flatMap((s) => s.controls).filter((c) => c.props.ControlSource).map((c) => c.props.ControlSource)).toEqual(expect.arrayContaining(['Client', 'Produit']));
    expect(def(db, 'form', 'Q1 subform').recordSource).toEqual({ kind: 'query', name: 'Q1' });
    expect(r.forms.map((x) => x.name)).toEqual(['F']);
    expect(r.lines.filter((l) => l.code === 'designSubformMade').map((l) => [l.object, l.part, l.reason])).toEqual([['F', 'Table.Commandes', 'Commandes subform'], ['F', 'Table.Commandes', 'Commandes subform'], ['F', 'Query.Q', 'Q1 subform']]);
    expect(r.lines.filter((l) => l.code === 'designSubformTable').map((l) => l.part)).toEqual(['Table.Gone']);
  });
  it('no datasheet form for a subreport, nor for a parameter query', () => {
    saveObject(db, 'query', 'P', { formatVersion: '1.0', sql: 'PARAMETERS p Text; SELECT Client FROM Commandes WHERE Client = [p]' }, null);
    const sub = (src: string) => ['Begin Subform', ' Name ="S"', ` SourceObject ="${src}"`, 'End'].join('\n');
    const known = { tables: [{ remote: 'Clients', name: 'Clients' }, { remote: 'Commandes', name: 'Commandes' }], queries: [{ remote: 'P', name: 'P' }] };
    const rep: ExportDesign = { kind: 'report', name: 'R', text: ['Begin Report', ' RecordSource ="Clients"', ' Begin', '  Begin Section', '   Begin', sub('Table.Commandes'), '   End', '  End', ' End', 'End'].join('\n') };
    const r = importDesigns(db, [rep, withControls('F', 'Clients', sub('Query.P'))], known);
    expect(r.lines.filter((l) => l.code === 'designSubformTable').map((l) => [l.object, l.part])).toEqual([['R', 'Table.Commandes'], ['F', 'Query.P']]);
    expect(r.lines.some((l) => l.code === 'designSubformMade')).toBe(false);
    expect(objects.listObjects(db, 'form').map((o) => o.name)).toEqual(['F']);
  });
  it('a datasheet form made for a holder that then fails is deleted, one a surviving holder uses is kept', () => {
    const sub = ['Begin Subform', ' Name ="S"', ' SourceObject ="Table.Commandes"', 'End'].join('\n');
    const known = { tables: [{ remote: 'Clients', name: 'Clients' }, { remote: 'Commandes', name: 'Commandes' }], queries: [] };
    const r = importDesigns(db, [withControls('Boom', 'Clients', sub)], known);
    expect(r.forms).toEqual([]);
    expect(objects.listObjects(db, 'form')).toEqual([]);
    const r2 = importDesigns(db, [withControls('Boom', 'Clients', sub), withControls('Ok', 'Clients', sub)], known);
    expect(r2.forms.map((x) => x.name)).toEqual(['Ok']);
    expect(objects.listObjects(db, 'form').map((o) => o.name).sort()).toEqual(['Commandes subform', 'Ok']);
    expect(def(db, 'form', 'Ok').sections[0]!.controls[0]!.props.SourceObject).toBe('Commandes subform');
  });
  it('a source this import did not bring is flagged, present in the target or not', () => {
    createTable(db, { name: 'Stock', fields: [text('X')] });
    const r = importDesigns(db, [withControls('A', 'Stock', ''), withControls('B', 'Nowhere', 'Begin Subform\n Name ="S"\n SourceObject ="Form.Gone"\nEnd'), withControls('C', 'SELECT * FROM Stock', ''), withControls('D', 'SELECT FROM WHERE', '')], none);
    expect(def(db, 'form', 'A').recordSource).toEqual({ kind: 'table', name: 'Stock' });
    expect(def(db, 'form', 'B').recordSource).toEqual({ kind: 'table', name: 'Nowhere' });
    expect(def(db, 'form', 'C').recordSource).toMatchObject({ kind: 'sql' });
    expect(def(db, 'form', 'D').recordSource).toBeNull();
    expect(r.lines.filter((l) => l.code === 'designSourceMissing').map((l) => [l.object, l.part])).toEqual([['A', 'Stock'], ['B', 'Nowhere'], ['B', 'Form.Gone'], ['C', 'Stock'], ['D', undefined]]);
  });
  it('skipped: no text, not SaveAsText, truncated, a refused name, a duplicate — the others import', () => {
    const r = importDesigns(db, [{ kind: 'form', name: 'A', text: null }, { kind: 'form', name: 'B', text: 'hello' }, { kind: 'report', name: 'C', text: 'Begin Report\n Begin\n' },
      design('form', 'bad[name]', ''), design('form', 'Ok', ''), design('form', 'ok', ''), design('report', 'Ok', '')], none);
    expect(r.lines.filter((l) => l.code === 'designSkipped').map((l) => [l.object, l.reason])).toEqual([['A', 'unreadable'], ['B', 'notRead'], ['C', 'notRead'], ['bad[name]', 'nameInvalid'], ['ok', 'duplicate']]);
    expect(r.forms).toEqual([{ name: 'Ok', remote: 'Ok' }]);
    expect(r.reports).toEqual([{ name: 'Ok', remote: 'Ok' }]); // a form and a report may share a name
  });
  it('read from the file itself: an object not read says so, and a form whose code was not read says it once its code is wanted', () => {
    const designs: ExportDesign[] = [{ kind: 'form', name: 'A', text: null, reason: 'fileNotRead' }, { ...design('form', 'F', ''), codeNotRead: true }, design('form', 'G', '')];
    const r = importDesigns(db, designs, none, undefined, { vba: brokenEnv() });
    expect(r.lines).toEqual([{ code: 'designSkipped', object: 'A', reason: 'fileNotRead' }, { code: 'formImported', object: 'F' }, { code: 'codeBehindSkipped', object: 'F', reason: 'fileNotRead' }, { code: 'formImported', object: 'G' }]);
    // without the modules (the macros box unticked) no code is imported at all: the closing line of the report says it
    expect(importDesigns(memoryBase(), designs, none).lines.some((l) => l.code === 'codeBehindSkipped')).toBe(false);
  });
  it('the lines of one object are in order, properties ignored last', () => {
    const r = importDesigns(db, [withControls('F', '', 'Begin WebBrowser\n Name ="W"\nEnd\nBegin TextBox\n Name ="T"\n ZzUnknownProperty =3\n OnClick ="[Event Procedure]"\nEnd')], none);
    expect(r.lines.map((l) => l.code)).toEqual(['formImported', 'designControlReplaced', 'designEventDropped', 'designPropertiesIgnored']);
    expect(r.lines[3]).toEqual({ code: 'designPropertiesIgnored', object: 'F', n: 1, part: 'ZzUnknownProperty (1)' });
  });
  it('one bad object never undoes the others: an over-limit definition (saved, then unreadable)', () => {
    const big = design('form', 'Big', ` Caption ="${'x'.repeat(9 * 1024 * 1024)}"`);
    const r = importDesigns(db, [design('form', 'A', ''), big, design('form', 'C', '')], none);
    expect(r.forms.map((f) => f.name)).toEqual(['A', 'C']);
    expect(r.lines.filter((l) => l.code === 'designSkipped')).toEqual([{ code: 'designSkipped', object: 'Big', reason: 'notRead' }]);
    expect(r.lines.some((l) => l.code === 'formImported' && l.object === 'Big')).toBe(false);
    expect(db.prepare("SELECT COUNT(*) AS n FROM bc_objects WHERE name = 'Big'").get()).toEqual({ n: 0 });
  });
  it('one bad object never undoes the others: a converter that throws something else', () => {
    const real = vi.mocked(converter.convertAccessDesign).getMockImplementation()!;
    vi.mocked(converter.convertAccessDesign).mockImplementation((t, k) => { if (t.includes('Boom')) throw new TypeError('x'); return real(t, k); });
    try {
      const r = importDesigns(db, [design('form', 'A', ''), design('form', 'B', ' Caption ="Boom"'), design('form', 'C', '')], none);
      expect(r.forms.map((f) => f.name)).toEqual(['A', 'C']);
      expect(r.lines.filter((l) => l.code === 'designSkipped')).toEqual([{ code: 'designSkipped', object: 'B', reason: 'notRead' }]);
    } finally { vi.mocked(converter.convertAccessDesign).mockImplementation(real); }
  });
  it('a subform pointing at a skipped object is "not in this import"', () => {
    const r = importDesigns(db, [{ kind: 'form', name: 'Sub', text: null }, withControls('F', '', 'Begin Subform\n Name ="S"\n SourceObject ="Form.Sub"\nEnd')], none);
    expect(def(db, 'form', 'F').sections[0]!.controls[0]!.props.SourceObject).toBe('');
    expect(r.lines).toContainEqual({ code: 'designSourceMissing', object: 'F', part: 'Form.Sub' });
  });
  it('a Value List row source is left alone and gives no line', () => {
    createTable(db, { name: 'Clients1', fields: [text('Nom')] });
    const r = importDesigns(db, [withControls('F', '', 'Begin ComboBox\n Name ="C"\n RowSourceType ="Value List"\n RowSource ="\\"Clients\\";\\"Autres\\""\nEnd')], { tables: [{ remote: 'Clients', name: 'Clients1' }], queries: [] });
    expect(def(db, 'form', 'F').sections[0]!.controls[0]!.props.RowSource).toBe('"Clients";"Autres"');
    expect(r.lines.map((l) => l.code)).toEqual(['formImported']);
  });
  it('a name that differs only by Unicode normalisation is not "imported as"; a numbered one is', () => {
    const nfd = 'Élève';
    const r = importDesigns(db, [withControls(nfd, '', ''), withControls('G', '', '')], none);
    expect(r.lines).toContainEqual({ code: 'formImported', object: nfd.normalize('NFC') });
    const again = importDesigns(db, [withControls('G', '', '')], none);
    expect(again.lines).toContainEqual({ code: 'formImported', object: 'G1', part: 'G' });
  });
  it('a record source that is not a name nor readable SQL is left empty with one line; a bracketed name is a name', () => {
    createTable(db, { name: 'Mes clients', fields: [text('Nom')] });
    const r = importDesigns(db, [withControls('A', 'DELETE FROM x', ''), withControls('B', 'a b WHERE c', ''), withControls('C', '[Mes clients]', '')], none);
    expect(def(db, 'form', 'A').recordSource).toBeNull();
    expect(def(db, 'form', 'B').recordSource).toBeNull();
    expect(def(db, 'form', 'C').recordSource).toEqual({ kind: 'table', name: 'Mes clients' });
    expect(r.lines.filter((l) => l.code === 'designSourceMissing').map((l) => [l.object, l.part])).toEqual([['A', undefined], ['B', undefined], ['C', 'Mes clients']]);
  });
  it('a table of the target named like SQL is a name, not text', () => {
    createTable(db, { name: 'Select list', fields: [text('X')] });
    const r = importDesigns(db, [withControls('F', 'Select list', 'Begin ComboBox\n Name ="C"\n RowSourceType ="Table/Query"\n RowSource ="[Select list]"\nEnd')], none);
    expect(def(db, 'form', 'F').recordSource).toEqual({ kind: 'table', name: 'Select list' });
    expect(def(db, 'form', 'F').sections[0]!.controls[0]!.props.RowSource).toBe('[Select list]');
    expect(r.lines.filter((l) => l.code === 'designSourceMissing')).toEqual([{ code: 'designSourceMissing', object: 'F', part: 'Select list' }]);
  });
  it('a row source that is neither a name nor readable SQL stays as written, without a line', () => {
    const r = importDesigns(db, [withControls('F', '', 'Begin ComboBox\n Name ="C"\n RowSourceType ="Table/Query"\n RowSource ="a b WHERE c"\nEnd')], none);
    expect(def(db, 'form', 'F').sections[0]!.controls[0]!.props.RowSource).toBe('a b WHERE c');
    expect(r.lines.map((l) => l.code)).toEqual(['formImported']);
  });
  it('a missing source is reported once per object whatever its case', () => {
    createTable(db, { name: 'Stock', fields: [text('X')] });
    const r = importDesigns(db, [withControls('F', 'Stock', 'Begin ComboBox\n Name ="C"\n RowSourceType ="Table/Query"\n RowSource ="stock"\nEnd')], none);
    expect(r.lines.filter((l) => l.code === 'designSourceMissing')).toEqual([{ code: 'designSourceMissing', object: 'F', part: 'Stock' }]);
  });
  const sub = (n: string, src: string) => `Begin Subform\n Name ="${n}"\n SourceObject ="${src}"\nEnd`;
  const srcs = (kind: 'form' | 'report', n: string) => def(db, kind, n).sections.flatMap((s) => s.controls).map((c) => c.props.SourceObject);
  it('subforms and subreports resolve within their own kind', () => {
    const r = importDesigns(db, [withControls('Self', '', sub('S', 'Form.Self') + '\n' + sub('L', 'Form.Later')), design('form', 'Later', ''), design('form', 'X', ''), design('report', 'X', ''),
      withControls('FX', '', sub('S', 'Form.X') + '\n' + sub('R', 'Report.X')),
      { kind: 'report', name: 'RX', text: `Begin Report\n Begin\n  Begin Section\n   Begin\n${sub('S', 'Report.X')}\n   End\n  End\n End\nEnd\n` }], none);
    expect(srcs('form', 'Self')).toEqual(['Self', 'Later']);
    expect(srcs('form', 'FX')).toEqual(['X', '']);
    expect(srcs('report', 'RX')).toEqual(['X']);
    expect(r.lines.filter((l) => l.code === 'designSourceMissing').map((l) => [l.object, l.part])).toEqual([['FX', 'Report.X']]);
  });
  it('the lines of one object: imported, notes, sources, then properties ignored', () => {
    const r = importDesigns(db, [withControls('F', 'Nowhere', 'Begin WebBrowser\n Name ="W"\nEnd\nBegin TextBox\n Name ="T"\n ZzUnknownProperty =3\nEnd')], none);
    expect(r.lines.map((l) => l.code)).toEqual(['formImported', 'designControlReplaced', 'designSourceMissing', 'designPropertiesIgnored']);
  });
});
