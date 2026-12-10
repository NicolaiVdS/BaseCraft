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
import { saveRelation } from '../db/relations';
import { localeInfo } from '../../shared/locale-format';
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

describe('importDesigns, files', () => {
  const frame = (type: string, name: string, src: string) => `    Begin ${type}\n     Left =100\n     Top =200\n     Width =1500\n     Height =1200\n     Name ="${name}"\n${src ? `     ControlSource ="${src}"\n` : ''}    End\n`;
  it('an Attachment control and a bound object frame on a field that is an Attachment field here stay attachment controls, in forms and reports; on another field, or unbound, they are replaced', () => {
    createTable(db, { name: 'Docs', fields: [text('Nom'), { name: 'Photo', props: defaultProps('attachment') }] });
    const controls = frame('Attachment', 'P1', 'Photo') + frame('BoundObjectFrame', 'P2', 'photo') + frame('BoundObjectFrame', 'P3', 'Nom') + frame('Attachment', 'P4', 'Gone') + frame('BoundObjectFrame', 'P5', '');
    const rep: ExportDesign = { kind: 'report', name: 'R', text: `Begin Report\n RecordSource ="Docs"\n Begin\n  Begin Section\n   Begin\n${frame('Attachment', 'P1', 'Photo')}   End\n  End\n End\nEnd\n` };
    const res = importDesigns(db, [withControls('F', 'Docs', controls), rep], { tables: [{ remote: 'Docs', name: 'Docs' }], queries: [] });
    const kinds = (kind: 'form' | 'report', n: string) => Object.fromEntries(def(db, kind, n).sections.flatMap((x) => x.controls).map((k) => [k.name, k.kind]));
    expect(kinds('form', 'F')).toEqual({ P1: 'attachment', P2: 'attachment', P3: 'label', P4: 'label', P5: 'label' });
    expect(kinds('report', 'R')).toEqual({ P1: 'attachment' });
    expect(def(db, 'form', 'F').sections[0]!.controls.find((k) => k.name === 'P2')).toMatchObject({ left: 100, top: 200, width: 1500, height: 1200, props: { ControlSource: 'Photo' } });
    expect(res.lines.filter((l) => l.code === 'designControlReplaced').map((l) => l.part).sort()).toEqual(['P3', 'P4', 'P5']);
  });
});

describe('importDesigns, multiple values', () => {
  const ctl = (type: string, name: string, extra: string) => `    Begin ${type}\n     Name ="${name}"\n     Left =100\n     Top =200\n     Width =1500\n     Height =300\n${extra}    End\n`;
  const multi = [{ parent: 'Clients', field: 'Couleurs', table: 'Clients_Couleurs', keys: [{ parent: 'N°', child: 'N°' }], value: 'Couleurs' }];
  const known = { tables: [{ remote: 'Clients', name: 'Clients' }, { remote: 'Clients_Couleurs', name: 'Clients_Couleurs' }, { remote: 'Other', name: 'Other' }], queries: [] };
  const M = { table: 'Clients_Couleurs', keys: [{ parent: 'N°', child: 'N°' }], value: 'Couleurs' };
  beforeEach(() => {
    db = memoryBase();
    createTable(db, { name: 'Clients', fields: [{ name: 'N°', props: { ...defaultProps('number'), numberSize: 'longInteger', primaryKey: true } }, text('Nom')] });
    createTable(db, { name: 'Clients_Couleurs', fields: [{ name: 'N°', props: { ...defaultProps('number'), numberSize: 'longInteger' } },
      { name: 'Couleurs', props: { ...defaultProps('shortText'), size: 50, lookup: { kind: 'values', values: ['a', 'b', 'c'], limitToList: true } } }] });
    createTable(db, { name: 'Other', fields: [text('Couleurs')] });
  });

  it('a combo box, a list box and a text box on the field become controls of its table of values, without a control source; the list of choices follows the text box', () => {
    const controls = ctl('ComboBox', 'Cb', '     ControlSource ="Couleurs"\n     RowSourceType ="Value List"\n     RowSource ="x;y"\n     LimitToList =0\n') + ctl('ListBox', 'Lb', '     ControlSource ="[Couleurs].[Value]"\n') + ctl('TextBox', 'Tb', '     ControlSource ="Couleurs"\n') + ctl('TextBox', 'Nom', '     ControlSource ="Nom"\n');
    const rep: ExportDesign = { kind: 'report', name: 'R', text: `Begin Report\n RecordSource ="Clients"\n Begin\n  Begin Section\n   Begin\n${ctl('TextBox', 'Tb', '     ControlSource ="Couleurs"\n')}   End\n  End\n End\nEnd\n` };
    const res = importDesigns(db, [withControls('F', 'Clients', controls), rep], known, undefined, { multi });
    const by = (kind: 'form' | 'report', n: string) => Object.fromEntries(def(db, kind, n).sections.flatMap((x) => x.controls).map((k) => [k.name, k]));
    const f = by('form', 'F');
    expect(f.Cb).toMatchObject({ kind: 'comboBox', props: { MultiValues: M, RowSourceType: 'valueList', RowSource: 'x;y' } });
    expect(f.Cb!.props.ControlSource).toBeUndefined();
    expect(f.Lb).toMatchObject({ kind: 'listBox', props: { MultiValues: M } });
    expect(f.Lb!.props.ControlSource).toBeUndefined();
    expect(f.Tb).toMatchObject({ kind: 'comboBox', left: 100, top: 200, width: 1500, height: 300, props: { MultiValues: M, RowSourceType: 'valueList', RowSource: 'a;b;c', LimitToList: true } });
    expect(f.Tb!.props.ControlSource).toBeUndefined();
    expect(f.Nom).toMatchObject({ kind: 'textBox', props: { ControlSource: 'Nom' } });
    expect(by('report', 'R').Tb).toMatchObject({ kind: 'comboBox', props: { MultiValues: M } });
    expect(res.lines.filter((l) => l.code === 'designMultiValues').map((l) => [l.object, l.part, l.reason])).toEqual([['F', 'Cb', 'Clients_Couleurs'], ['F', 'Lb', 'Clients_Couleurs'], ['F', 'Tb', 'Clients_Couleurs'], ['R', 'Tb', 'Clients_Couleurs']]);
  });

  it('a control on a source that has no such field, whose name is a multivalued field, is left as it is and the report says the key is missing', () => {
    createTable(db, { name: 'Sans', fields: [text('Nom')] });
    const res = importDesigns(db, [withControls('G', 'Sans', ctl('ComboBox', 'Cb', '     ControlSource ="Couleurs"\n')), withControls('H', 'Other', ctl('TextBox', 'Tb', '     ControlSource ="Couleurs"\n'))],
      { ...known, tables: [...known.tables, { remote: 'Sans', name: 'Sans' }] }, undefined, { multi });
    expect(def(db, 'form', 'G').sections[0]!.controls[0]).toMatchObject({ kind: 'comboBox', props: { ControlSource: 'Couleurs' } });
    expect(def(db, 'form', 'G').sections[0]!.controls[0]!.props.MultiValues).toBeUndefined();
    expect(res.lines.filter((l) => l.code === 'designMultiNoKey').map((l) => [l.object, l.part])).toEqual([['G', 'Cb']]);   // Other has a field of that name of its own: an ordinary text box
    expect(def(db, 'form', 'H').sections[0]!.controls[0]).toMatchObject({ kind: 'textBox', props: { ControlSource: 'Couleurs' } });
  });

  it('a form whose source is a query: carried when the query gives the key of the parent under its own name, else the report says the key is missing', () => {
    saveObject(db, 'query', 'Q_Keyed', { formatVersion: '1.0', sql: 'SELECT [N°] AS Num, Nom FROM Clients' }, null);
    saveObject(db, 'query', 'Q_NoKey', { formatVersion: '1.0', sql: 'SELECT Nom FROM Clients' }, null);
    saveObject(db, 'query', 'Q_Star', { formatVersion: '1.0', sql: 'SELECT * FROM Clients' }, null);
    saveObject(db, 'query', 'Q_Broken', { formatVersion: '1.0', sql: 'SELECT Clients.Couleurs FROM Clients' }, null);
    const qs = ['Q_Keyed', 'Q_NoKey', 'Q_Star', 'Q_Broken'].map((n) => ({ remote: n, name: n }));
    const cb = ctl('ComboBox', 'Cb', '     ControlSource ="Couleurs"\n');
    const res = importDesigns(db, [...qs.map((q) => withControls(`F_${q.name}`, q.name, cb)), withControls('F_Sql', 'SELECT * FROM Clients', cb)], { ...known, queries: qs }, undefined, { multi });
    const control = (n: string) => def(db, 'form', n).sections[0]!.controls[0]!;
    expect(control('F_Q_Star').props.MultiValues).toEqual(M);
    expect(control('F_Sql').props.MultiValues).toEqual(M);
    expect(control('F_Q_Keyed').props.MultiValues).toBeUndefined();   // the key is there, but not under its name: a guess would read other records
    for (const n of ['F_Q_Keyed', 'F_Q_NoKey', 'F_Q_Broken']) expect(control(n).props.ControlSource, n).toBe('Couleurs');
    expect(res.lines.filter((l) => l.code === 'designMultiNoKey').map((l) => l.object).sort()).toEqual(['F_Q_Broken', 'F_Q_Keyed', 'F_Q_NoKey']);
    expect(res.lines.filter((l) => l.code === 'designMultiValues').map((l) => l.object).sort()).toEqual(['F_Q_Star', 'F_Sql']);
  });

  it('a form whose source is a query that shows the field itself keeps its control when the query gives the key of the parent under its own name', () => {
    // as the import leaves them: the table of values says where it comes from, and is joined to its parent
    db.prepare("UPDATE bc_tables SET props = ? WHERE name = 'Clients_Couleurs'").run(JSON.stringify({ accessMultivalue: { table: 'Clients', field: 'Couleurs', after: 'Nom' } }));
    expect(saveRelation(db, { name: '', parentTable: 'Clients', parentFields: ['N°'], childTable: 'Clients_Couleurs', childFields: ['N°'], enforce: false, cascadeUpdate: false, cascadeDelete: false, joinType: 1 }, null, localeInfo('en-US')).ok).toBe(true);
    saveObject(db, 'query', 'Q_Shows', { formatVersion: '1.0', sql: 'SELECT [N°], Nom, Couleurs FROM Clients' }, null);
    saveObject(db, 'query', 'Q_Hides', { formatVersion: '1.0', sql: 'SELECT Nom, Couleurs FROM Clients' }, null);
    const qs = ['Q_Shows', 'Q_Hides'].map((n) => ({ remote: n, name: n }));
    const cb = ctl('ComboBox', 'Cb', '     ControlSource ="Couleurs\n');
    const res = importDesigns(db, qs.map((q) => withControls(`F_${q.name}`, q.name, cb)), { ...known, queries: qs }, undefined, { multi });
    const control = (n: string) => def(db, 'form', n).sections[0]!.controls[0]!;
    expect(control('F_Q_Shows').props.MultiValues).toEqual(M);
    expect(control('F_Q_Shows').props.ControlSource).toBeUndefined();
    expect(control('F_Q_Hides').props.MultiValues).toBeUndefined();   // the key is not one of its columns: the control reads the query's own text column
    expect(res.lines.filter((l) => l.code === 'designMultiValues').map((l) => l.object)).toEqual(['F_Q_Shows']);
    expect(res.lines.filter((l) => l.code === 'designMultiNoKey').map((l) => l.object)).toEqual(['F_Q_Hides']);
  });

  it('a field left out at import (no table of values was made) is said on the controls that name it', () => {
    createTable(db, { name: 'Sans', fields: [text('Nom')] });
    const res = importDesigns(db, [withControls('G', 'Sans', ctl('TextBox', 'Tb', '     ControlSource ="Couleurs"\n'))],
      { ...known, tables: [...known.tables, { remote: 'Sans', name: 'Sans' }] }, undefined, { multi: [], multiLeft: ['Couleurs'] });
    expect(res.lines.filter((l) => l.code === 'designMultiNoKey').map((l) => [l.object, l.part])).toEqual([['G', 'Tb']]);
    expect(def(db, 'form', 'G').sections[0]!.controls[0]).toMatchObject({ kind: 'textBox', props: { ControlSource: 'Couleurs' } });
  });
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

describe('importDesigns, Inherit Value List', () => {
  const ctl = (type: string, name: string, extra: string) => `    Begin ${type}\n     Name ="${name}"\n     Left =100\n     Top =200\n     Width =1500\n     Height =300\n${extra}    End\n`;
  const list = (src: string, extra = '') => `     ControlSource ="Statut"\n     RowSourceType ="Value List"\n     RowSource ="${src}"\n${extra}`;
  const known = { tables: [{ remote: 'Etats', name: 'Etats' }, { remote: 'Clients_Couleurs', name: 'Clients_Couleurs' }, { remote: 'Clients', name: 'Clients' }], queries: [] };
  const M = { table: 'Clients_Couleurs', keys: [{ parent: 'N°', child: 'N°' }], value: 'Couleurs' };
  beforeEach(() => {
    db = memoryBase();
    createTable(db, { name: 'Etats', fields: [{ name: 'Statut', props: { ...defaultProps('shortText'), size: 20, lookup: { kind: 'values', values: ['new', 'old'], limitToList: true, allowValueListEdits: true } } },
      { name: 'Autre', props: { ...defaultProps('shortText'), size: 20, lookup: { kind: 'table', table: 'Clients', limitToList: true } } }] });
    createTable(db, { name: 'Clients', fields: [{ name: 'N°', props: { ...defaultProps('number'), numberSize: 'longInteger', primaryKey: true } }, text('Nom')] });
    createTable(db, { name: 'Clients_Couleurs', fields: [{ name: 'N°', props: { ...defaultProps('number'), numberSize: 'longInteger' } },
      { name: 'Couleurs', props: { ...defaultProps('shortText'), size: 50, lookup: { kind: 'values', values: ['a', 'b', 'c'], limitToList: true } } }] });
  });
  const props = (n: string) => def(db, 'form', 'F').sections[0]!.controls.find((c) => c.name === n)!.props.InheritValueList;

  it('Yes when the control\'s list is the field\'s (Access says Yes, or says nothing: Yes is its default), No when it differs or Access says No, nothing without a list of values or a field', () => {
    const controls = ctl('ComboBox', 'Same', list('\\"new\\";\\"old\\"', '     InheritValueList =1\n')) + ctl('ComboBox', 'Silent', list('new;old'))
      + ctl('ComboBox', 'Own', list('new;vip', '     InheritValueList =1\n')) + ctl('ComboBox', 'Off', list('new;old', '     InheritValueList =0\n'))
      + ctl('ComboBox', 'Cols', list('new;old', '     ColumnCount =2\n')) + ctl('ListBox', 'Lb', list('new;old'))
      + ctl('ComboBox', 'Unbound', '     RowSourceType ="Value List"\n     RowSource ="new;old"\n')
      + ctl('ComboBox', 'Tbl', '     ControlSource ="Autre"\n     RowSourceType ="Table/Query"\n     RowSource ="Clients"\n')
      + ctl('ComboBox', 'Calc', '     ControlSource ="=1"\n     RowSourceType ="Value List"\n     RowSource ="new;old"\n');
    importDesigns(db, [withControls('F', 'Etats', controls)], known);
    expect(['Same', 'Silent', 'Own', 'Off', 'Cols', 'Lb'].map(props)).toEqual([true, true, false, false, false, true]);
    expect(['Unbound', 'Tbl', 'Calc'].map(props)).toEqual([undefined, undefined, undefined]);
    expect(def(db, 'form', 'F').sections[0]!.controls.find((c) => c.name === 'Own')!.props.RowSource).toBe('new;vip');   // its own list is kept
  });

  it('a multivalued control inherits the list of the field of its table of values when it is the same, the one a text box gets from the field included', () => {
    const controls = ctl('ComboBox', 'Same', '     ControlSource ="Couleurs"\n     RowSourceType ="Value List"\n     RowSource ="a;b;c"\n') + ctl('ComboBox', 'Own', '     ControlSource ="Couleurs"\n     RowSourceType ="Value List"\n     RowSource ="x;y"\n     InheritValueList =1\n')
      + ctl('TextBox', 'Tb', '     ControlSource ="Couleurs"\n');
    importDesigns(db, [withControls('F', 'Clients', controls)], known, undefined, { multi: [{ parent: 'Clients', field: 'Couleurs', table: 'Clients_Couleurs', keys: [{ parent: 'N°', child: 'N°' }], value: 'Couleurs' }] });
    expect(['Same', 'Own', 'Tb'].map(props)).toEqual([true, false, true]);
    expect(def(db, 'form', 'F').sections[0]!.controls[0]!.props.MultiValues).toEqual(M);
  });
});
