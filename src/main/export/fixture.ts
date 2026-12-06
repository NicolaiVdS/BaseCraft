// A base with one of everything the .accdb export carries in P1, built with BaseCraft's own write functions (tests only).
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { localeInfo } from '../../shared/locale-format';
import { f, t } from '../../shared/test-fixtures';
import { createBaseFile, openBaseFile } from '../db/file-format';
import { saveObject } from '../db/objects';
import { saveRelation } from '../db/relations';
import { createTable } from '../db/schema';
import { saveStartupOptions, startupOptions } from '../db/startup';
import type { ControlDef, DesignDoc } from '../../shared/design/model';

export const customers = t('Customers', [
  f('Id', 'autoNumber'),
  f('Name', 'shortText', { size: 30, required: true, caption: 'Customer name', description: 'The name', indexed: 'yesDuplicates' }),
  f('Notes', 'longText', { allowZeroLength: true }),
  f('Story', 'longText', { textFormat: 'rich' }),
  f('Age', 'number', { numberSize: 'byte' }),
  f('Qty', 'number', { numberSize: 'integer' }),
  f('Big', 'number', { numberSize: 'longInteger' }),
  f('Ratio', 'number', { numberSize: 'single' }),
  f('Weight', 'number', { numberSize: 'double', decimalPlaces: 2, format: 'Fixed' }),
  f('Price', 'number', { numberSize: 'decimal', precision: 10, scale: 2 }),
  f('Money', 'currency'),
  f('Born', 'dateTime', { format: 'Short Date' }),
  f('Active', 'yesNo'),
  f('Site', 'hyperlink'),
  f('Photo', 'attachment'),
  f('Double', 'number', { numberSize: 'longInteger', calculated: '[Qty]*2' }),
  f('Status', 'shortText', { size: 10, lookup: { kind: 'values', values: ['new', 'old', 'vip'], limitToList: true } }),
  f('Code', 'shortText', { size: 8, indexed: 'yesNoDuplicates', validationRule: 'Len([Code])>2', validationText: 'Too short' }),
]);
export const orders = t('Orders', [
  f('OrderId', 'autoNumber'),
  f('Customer', 'number', { numberSize: 'longInteger' }),
  f('Total', 'currency'),
]);

export interface Fixture { dir: string; path: string; db: DatabaseSync; close(): void }
const ins = (db: DatabaseSync, table: string, row: Record<string, string | number | null>): void => {
  const cols = Object.keys(row);
  db.prepare(`INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...Object.values(row));
};

export function makeFixture(): Fixture {
  const dir = fs.mkdtempSync(join(os.tmpdir(), 'bcexpfx-'));
  const path = join(dir, 'fixture.basecraft');
  createBaseFile(path, '0.0.0');
  const db = openBaseFile(path, 'write', '0.0.0').db;
  createTable(db, customers);
  createTable(db, orders);
  saveRelation(db, { name: '', parentTable: 'Customers', parentFields: ['Id'], childTable: 'Orders', childFields: ['Customer'], enforce: true, cascadeUpdate: true, cascadeDelete: true, joinType: 1 }, null, localeInfo('en-US'));
  db.prepare(`INSERT INTO bc_attachments (set_id, name, type, data, created) VALUES (1, 'hello.txt', 'txt', ?, '2026-01-01')`).run(Buffer.from('hello attachment'));
  ins(db, 'Customers', { Name: 'Ann', Notes: 'line one\r\nline "two"; with ; separators', Age: 40, Qty: 3, Big: 2000000000, Ratio: 1.5, Weight: 70.255, Price: '19.60', Money: 12.3456, Born: '2001-02-03 04:05:06', Active: 1, Site: 'https://example.com/a', Photo: 1, Double: 6, Status: 'vip', Code: 'A-001' });
  ins(db, 'Customers', { Name: 'Zoé "Z"', Notes: '', Age: null, Qty: 0, Big: null, Ratio: null, Weight: null, Price: null, Money: null, Born: '1999-12-31', Active: 0, Site: null, Photo: null, Double: 0, Status: null, Code: 'B-002' });
  ins(db, 'Customers', { Name: 'Éric', Notes: null, Age: 255, Qty: -5, Big: -1, Ratio: 0.25, Weight: 0, Price: '0.00', Money: 0, Born: null, Active: 1, Site: '', Photo: null, Double: -10, Status: 'new', Code: 'C-003' });
  ins(db, 'Orders', { Customer: 1, Total: 10.5 });
  ins(db, 'Orders', { Customer: 1, Total: 20 });
  ins(db, 'Orders', { Customer: 3, Total: 5 });
  const q = (name: string, sql: string, extra: Record<string, unknown> = {}): void => { saveObject(db, 'query', name, { formatVersion: '1.0', sql, ...extra }, null); };
  q('ActiveCustomers', 'SELECT [Name], [Qty] * 2 AS [Twice] FROM [Customers] WHERE [Active] = True ORDER BY [Name];');
  q('TopOrders', 'SELECT [c].[Name], Sum([o].[Total]) AS [S] FROM [ActiveCustomers] AS [a] INNER JOIN ([Customers] AS [c] INNER JOIN [Orders] AS [o] ON [c].[Id] = [o].[Customer]) ON [a].[Name] = [c].[Name] GROUP BY [c].[Name];');
  q('ById', 'PARAMETERS [P] Long;\nSELECT * FROM [Customers] WHERE [Id] = [P];');
  q('Cross', 'TRANSFORM Sum([Total]) AS [S]\nSELECT [Customer] FROM [Orders] GROUP BY [Customer]\nPIVOT [OrderId];');
  q('BumpQty', 'UPDATE [Customers] SET [Qty] = [Qty] + 1 WHERE [Id] = 999;');
  q('Names', 'SELECT [Name] FROM [Customers]\nUNION ALL\nSELECT [Status] FROM [Customers];');
  q('Remote', 'select 1', { passThrough: { kind: 'postgresql', params: { host: 'localhost', port: 5432, database: 'x', user: 'u', tls: 'disable' }, returnsRecords: true } });
  return { dir, path, db, close: () => { try { db.close(); } catch { /* closed */ } fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } };
}

const ctl = (kind: ControlDef['kind'], name: string, left: number, top: number, props: Record<string, unknown> = {}, extra: Partial<ControlDef> = {}): ControlDef => ({ kind, name, left, top, width: 2000, height: 300, props, ...extra });

/** Forms, subform, report, macros and modules on top of the fixture (documents of the export): the Python-only and the Access-origin code both. */
export function addDocuments(db: DatabaseSync): void {
  createTable(db, t('Clients', [f('Id', 'autoNumber'), f('FullName', 'shortText', { size: 30 }), f('Qty', 'number', { numberSize: 'longInteger' }), f('Active', 'yesNo'), f('Status', 'shortText', { size: 10 })]));
  for (const [n, q, a, s] of [['Ann', 3, 1, 'vip'], ['Zoe', 0, 0, 'new'], ['Eric', -5, 1, 'old']] as const) ins(db, 'Clients', { FullName: n, Qty: q, Active: a, Status: s });
  const form = (name: string, doc: DesignDoc): void => { saveObject(db, 'form', name, doc, null); };
  form('OrderSub', { formatVersion: '1.0', recordSource: { kind: 'table', name: 'Orders' }, props: { DefaultView: 'continuous', Width: 5000 }, sections: [
    { kind: 'detail', height: 400, props: {}, controls: [ctl('textBox', 'Customer', 100, 50, { ControlSource: 'Customer' }), ctl('textBox', 'Total', 2300, 50, { ControlSource: 'Total', Format: 'Currency' })] }] });
  form('CustomerForm', { formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: { Caption: 'Clients', Width: 9000, OnLoad: '[Event Procedure]' }, sections: [
    { kind: 'formHeader', height: 600, props: { BackColor: '#dde6f5' }, controls: [ctl('label', 'Title', 100, 100, { Caption: 'Clients', FontSize: 18, FontWeight: 'bold' })] },
    { kind: 'detail', height: 4200, props: {}, controls: [
      ctl('label', 'NameLabel', 100, 100, { Caption: 'Name' }),
      ctl('textBox', 'FullName', 1300, 100, { ControlSource: 'FullName', FormatConditions: JSON.stringify([{ op: 'equal', a: '"Ann"', fore: '#ff0000', bold: true }]) }),
      ctl('textBox', 'Twice', 1300, 500, { ControlSource: '=[Qty] * 2' }),
      ctl('checkBox', 'Active', 1300, 900, { ControlSource: 'Active' }),
      ctl('comboBox', 'Status', 1300, 1300, { ControlSource: 'Status', RowSourceType: 'valueList', RowSource: '"new";"old";"vip"' }),
      ctl('commandButton', 'Hello', 100, 1800, { Caption: 'Hello', OnClick: '[Event Procedure]' }),
      ctl('commandButton', 'RunMacro', 2300, 1800, { Caption: 'Run', OnClick: 'MacroA' }),
      ctl('subform', 'Orders', 100, 2300, { SourceObject: 'OrderSub', LinkMasterFields: 'Id', LinkChildFields: 'Customer' }, { width: 5000, height: 1500 }),
      ctl('tabControl', 'Tabs', 5400, 100, { Pages: ['One', 'Two'] }, { width: 3000, height: 1500, children: [ctl('textBox', 'OnTwo', 5500, 600, { PageIndex: 1, ControlSource: 'Id' })] }),
    ] },
    { kind: 'formFooter', height: 300, props: {}, controls: [] }] });
  saveObject(db, 'report', 'CustomerReport', { formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: { grouping: [{ expression: 'Active', order: 'asc', header: true, footer: false, keepTogether: 'no' }], Width: 9000 }, sections: [
    { kind: 'reportHeader', height: 500, props: {}, controls: [ctl('label', 'RTitle', 0, 100, { Caption: 'Customers report', FontSize: 16 })] },
    { kind: 'pageHeader', height: 300, props: {}, controls: [] },
    { kind: 'groupHeader', height: 300, groupLevel: 0, props: {}, controls: [ctl('textBox', 'ActiveHead', 0, 0, { ControlSource: 'Active' })] },
    { kind: 'detail', height: 300, props: {}, controls: [ctl('textBox', 'RName', 0, 0, { ControlSource: 'FullName' }), ctl('textBox', 'RQty', 2200, 0, { ControlSource: 'Qty', TextAlign: 'right' })] },
    { kind: 'pageFooter', height: 300, props: {}, controls: [ctl('textBox', 'PageNo', 0, 0, { ControlSource: '="Page " & [Page]' })] },
    { kind: 'reportFooter', height: 300, props: {}, controls: [] }] }, null);
  saveObject(db, 'report', 'GroupedReport', { formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: { Width: 9000, grouping: [
    { expression: 'Active', order: 'asc', header: true, footer: true, keepTogether: 'no' }, { expression: 'Status', order: 'desc', header: true, footer: true, keepTogether: 'no' }] }, sections: [
    { kind: 'groupHeader', height: 300, groupLevel: 0, props: {}, controls: [ctl('textBox', 'ActiveHead2', 0, 0, { ControlSource: 'Active' })] },
    { kind: 'groupHeader', height: 300, groupLevel: 1, props: {}, controls: [ctl('textBox', 'StatusHead', 0, 0, { ControlSource: 'Status' })] },
    { kind: 'detail', height: 300, props: {}, controls: [ctl('textBox', 'DName', 0, 0, { ControlSource: 'FullName' })] },
    { kind: 'groupFooter', height: 200, groupLevel: 1, props: {}, controls: [] },
    { kind: 'groupFooter', height: 250, groupLevel: 0, props: {}, controls: [] }] }, null);
  saveObject(db, 'macro', 'MacroA', { formatVersion: '1.0', items: [
    { k: 'action', action: 'MessageBox', args: { Message: 'Hi', Beep: 'yes', Type: 'none', Title: 'T' } },
    { k: 'if', branches: [{ cond: '[Qty] > 1', items: [{ k: 'action', action: 'Beep', args: {} }] }], else: [{ k: 'comment', text: 'else part' }] },
    { k: 'submacro', name: 'Sub1', items: [{ k: 'action', action: 'OpenForm', args: { FormName: 'CustomerForm', View: 'form' } }] }] }, null);
  saveObject(db, 'module', 'Calc', { formatVersion: '1.0', source: 'def CalcDouble(x):\n    return x * 2\n', exports: [{ name: 'CalcDouble', params: ['x'] }], vba: { text: 'Option Compare Database\nOption Explicit\n\nFunction CalcDouble(x As Long) As Long\n    CalcDouble = x * 2\nEnd Function\n', source: 'Calc' } }, null);
  saveObject(db, 'module', 'PyOnly', { formatVersion: '1.0', source: 'def hello():\n    return "hi"\n', exports: [{ name: 'hello', params: [] }] }, null);
  saveObject(db, 'module', 'Form_CustomerForm', { formatVersion: '1.0', source: 'def Form_Load():\n    pass\n\ndef Hello_Click():\n    pass\n', exports: [{ name: 'Form_Load', params: [] }, { name: 'Hello_Click', params: [] }] }, null);
  saveStartupOptions(db, { ...startupOptions(db), startupForm: 'CustomerForm' });
}
