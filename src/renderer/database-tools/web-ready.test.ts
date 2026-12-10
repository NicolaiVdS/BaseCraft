import { describe, expect, it } from 'vitest';
import { READY_TEXT, groupReport, itemText, openGroups, webReport, type ReadyItem, type ReadyWorld } from './web-ready';
import { parseWebApp } from '../../shared/web-app';
import en from '../../shared/i18n/en.json';

const design = (extra: object = {}, controls: object[] = []) => ({ formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: {},
  sections: [{ kind: 'detail', height: 100, props: {}, controls }], ...extra });
const world: ReadyWorld = {
  tables: ['Clients', 'Notes'], serverTables: ['Clients'], attachments: [{ table: 'Clients', field: 'Docs' }],
  objects: [
    { kind: 'query', name: 'QPurge', definition: { formatVersion: '1.0', sql: 'DELETE FROM Notes' } },
    { kind: 'macro', name: 'MPurge', definition: { formatVersion: '1.0', items: [
      { k: 'action', action: 'OpenForm', args: { FormName: 'FClients' } },
      { k: 'if', branches: [{ cond: 'True', items: [{ k: 'action', action: 'RunSQL', args: { SQLStatement: 'DELETE FROM Clients WHERE Id = 1' } }, { k: 'action', action: 'TransferText', args: {} }] }] },
      { k: 'action', action: 'RunSQL', args: { SQLStatement: '="DELETE FROM Clients WHERE Id = " & [x]' } },
      { k: 'action', action: 'EMailDatabaseObject', args: {} }] } },
    { kind: 'form', name: 'FSql', definition: design({ recordSource: { kind: 'sql', sql: 'SELECT * FROM Clients' } }, [{ kind: 'combo', name: 'Pick', props: { RowSource: 'SELECT Id FROM Clients', RowSourceType: 'tableQuery' } }]) },
    { kind: 'form', name: 'FEmb', definition: design({}, [{ kind: 'button', name: 'Go', props: { OnClick: { embedded: { formatVersion: '1.0', items: [{ k: 'action', action: 'RunSQL', args: { SQLStatement: 'UPDATE Clients SET a = 1' } }] } } } }]) },
  ],
  modules: [{ name: 'Bad', source: [
    'import os, sys', 'import smtplib', 'def g():', '    db.execute("DELETE FROM Clients WHERE Id = 1")', '    db.execute(f"DELETE FROM Clients WHERE Id = {n}")',
    '    db.execute("QPurge")', '    db.open_recordset("SELECT * FROM Clients")', '    db.open_recordset("Clients")', '    docmd.run_sql("UPDATE Clients SET a = 2")',
    '    docmd.open_report("RNope")', '    docmd.send_object()', '    os.system("ls")', '    return open("x.txt")', '    # open("no")'].join('\n') + '\n' }],
};
const app = parseWebApp({ version: 1, forms: [], reports: [], tables: [{ name: 'Notes', read: ['*'], insert: ['*'], update: [], delete: [] }, { name: 'Clients', read: ['*'], insert: [], update: [], delete: [] }],
  queries: [{ name: 'QPurge', roles: ['*'], kind: 'action' }] });
const lines = webReport(world, app).map((i) => `${i.object.kind}:${i.object.name}:${i.code}:${i.line ?? i.where ?? ''}`);

describe('webReport', () => {
  it('Python: imports, files, shell, mail, SQL text, dynamic SQL, unpublished objects, with lines', () => {
    expect(lines.filter((l) => l.startsWith('module:'))).toEqual([
      'module:Bad:files:1', 'module:Bad:mail:2', 'module:Bad:sqlText:4', 'module:Bad:sqlDynamic:5', 'module:Bad:sqlSource:7', 'module:Bad:sqlText:9',
      'module:Bad:notPublished:10', 'module:Bad:mail:11', 'module:Bad:shell:12', 'module:Bad:files:13']);
  });
  it('a saved query name and a table name are not SQL text; comments are ignored', () => {
    expect(lines).not.toContain('module:Bad:sqlText:6');
    expect(lines.some((l) => l.endsWith(':14'))).toBe(false);
  });
  it('macros: constant and dynamic RunSQL, file and mail actions, nested ones and embedded ones', () => {
    expect(lines.filter((l) => l.startsWith('macro:') || l.startsWith('form:FEmb'))).toEqual([
      'macro:MPurge:sqlText:#2 RunSQL', 'macro:MPurge:files:#3 TransferText', 'macro:MPurge:sqlDynamic:#4 RunSQL', 'macro:MPurge:mail:#5 EMailDatabaseObject',
      'form:FEmb:sqlText:OnClick #1 RunSQL']);
  });
  it('record and row sources typed as SQL', () => {
    expect(lines.filter((l) => l.startsWith('form:FSql'))).toEqual(['form:FSql:sqlSource:Record Source', 'form:FSql:sqlSource:Pick Row Source']);
  });
  it('local tables written, local tables behind an action query, attachments', () => {
    expect(lines).toContain('table:Notes:localWrite:');
    expect(lines).not.toContain('table:Clients:localWrite:');
    expect(lines).toContain('query:QPurge:localWrite:');
    expect(lines).toContain('table:Clients:attachUpload:');
  });
  it('only the convertible findings carry a fix, and itemText names object and place', () => {
    const items = webReport(world, app);
    expect(items.filter((i) => i.fix).map((i) => `${i.object.name}:${i.fix!.k}`)).toEqual(['Bad:pyCall', 'Bad:pyCall', 'Bad:pyCall', 'MPurge:macroSql', 'FEmb:macroSql', 'FSql:source', 'FSql:source']);
    expect(itemText(items[0]!)).toBe('module Bad line 1: files (import os)');
  });
  it('without a whitelist nothing depends on it', () => {
    expect(webReport(world).some((i) => i.code === 'notPublished' || i.code === 'localWrite')).toBe(false);
  });
});

describe('exportColumns', () => {
  const rep = (cols: string[]) => ({ tables: ['Staff'], columns: { Staff: ['Name', 'Dept', 'Salary'] }, modules: [], objects: [{ kind: 'report' as const, name: 'R', definition: { recordSource: { kind: 'table', name: 'Staff' }, sections: [{ controls: [{ props: { ControlSource: cols[0] } }] }] } }] });
  const app = parseWebApp({ version: 1, reports: [{ name: 'R', roles: ['*'], export: ['pdf', 'csv'] }] });
  it('names the columns of the source the report never reads, only when an export is listed', () => {
    expect(webReport(rep(['Name']), app).filter((i) => i.code === 'exportColumns').map((i) => i.snippet)).toEqual(['Dept, Salary']);
    expect(webReport(rep(['Name']), { ...app, reports: [{ name: 'R', roles: ['*'], export: ['pdf'] }] }).filter((i) => i.code === 'exportColumns')).toEqual([]);
  });
});

describe('groupReport', () => {
  const mkItem = (kind: ReadyItem['object']['kind'], name: string, code: ReadyItem['code'], line = 1): ReadyItem => ({ code, object: { kind, name }, line, snippet: '' });
  it('one group per object, in the Navigation Pane order of the kinds then by name, findings kept in order', () => {
    const g = groupReport([mkItem('module', 'Util', 'files', 1), mkItem('macro', 'MClose', 'mail', 1), mkItem('module', 'Util', 'shell', 2), mkItem('form', 'F1', 'sqlSource', 1), mkItem('table', 'T', 'localWrite', 1), mkItem('module', 'abc', 'files', 3)]);
    expect(g.map((x) => `${x.object.kind}:${x.object.name}:${x.items.length}`)).toEqual(['table:T:1', 'form:F1:1', 'macro:MClose:1', 'module:abc:1', 'module:Util:2']);
    expect(g[4]!.items.map((i) => i.line)).toEqual([1, 2]);
  });
  it('the advice is shared only when a group has several findings and all have the same code', () => {
    const g = groupReport([mkItem('module', 'A', 'files', 1), mkItem('module', 'A', 'files', 2), mkItem('module', 'B', 'files', 1), mkItem('module', 'C', 'files', 1), mkItem('module', 'C', 'mail', 2)]);
    expect(g.map((x) => x.shared)).toEqual(['files', null, null]);
  });
  it('the real report groups without losing a finding', () => {
    const items = webReport(world, app);
    const g = groupReport(items);
    expect(g.flatMap((x) => x.items).length).toBe(items.length);
    expect(g.find((x) => x.object.name === 'Bad')!.shared).toBeNull();
  });
  it('openGroups: all open up to the limit, else the first groups that fit (at least one)', () => {
    const mk = (n: number, name: string) => Array.from({ length: n }, (_, k) => mkItem('module', name, 'files', k + 1));
    expect([...openGroups(groupReport([...mk(3, 'A'), ...mk(5, 'B')]))]).toEqual([0, 1]);
    expect([...openGroups(groupReport([...mk(5, 'A'), ...mk(4, 'B'), ...mk(2, 'C')]))]).toEqual([0]);
    expect([...openGroups(groupReport(mk(20, 'Z')))]).toEqual([0]);
  });
});

describe('webReport: the actions of batch 16', () => {
  it('the design operations, the spreadsheet export and NavigateTo are listed; windows, filters, hourglass, printing are not (the browser does them)', () => {
    const acts = ['CopyObject', 'DeleteObject', 'RenameObject', 'SaveObject', 'OpenModule', 'NavigateTo', 'SetDisplayedCategories', 'ImportExportSpreadsheet', 'ImportExportText', 'RunSavedImportExport', 'MaximizeWindow', 'SetFilter', 'DisplayHourglassPointer', 'PrintOut'];
    const w: ReadyWorld = { ...world, objects: [{ kind: 'macro', name: 'MB16', definition: { formatVersion: '1.0', items: acts.map((a) => ({ k: 'action', action: a, args: {} })) } }], modules: [] };
    expect(webReport(w, app).filter((i) => i.object.kind === 'macro').map((i) => `${i.code}:${i.snippet}`)).toEqual(['menu:CopyObject', 'menu:DeleteObject', 'menu:RenameObject', 'menu:SaveObject', 'menu:OpenModule', 'menu:NavigateTo', 'menu:SetDisplayedCategories', 'files:ImportExportSpreadsheet', 'files:ImportExportText', 'files:RunSavedImportExport']);
  });
});

describe('webReport: RunDataMacro (review 17)', () => {
  it('is listed: a data macro runs only in the desktop data engine, a browser cannot start it', () => {
    const w: ReadyWorld = { ...world, objects: [{ kind: 'macro', name: 'MDm', definition: { formatVersion: '1.0', items: [{ k: 'action', action: 'RunDataMacro', args: { MacroName: 'T.M' } }] } }], modules: [] };
    expect(webReport(w, app).filter((i) => i.object.kind === 'macro').map((i) => `${i.code}:${i.snippet}`)).toEqual(['dataMacro:RunDataMacro']);
  });
});

describe('the server console says what the dialog says (web-04)', () => {
  it('READY_TEXT is the catalogue short and hint of each code', () => {
    for (const [code, t] of Object.entries(READY_TEXT)) {
      expect(t.hint, code).toBe((en.webready.hint as Record<string, string>)[code]);
      expect(`${t.short}`.replace(/:$/, ''), code).toBe(String((en.webready.short as Record<string, string>)[code]).replace(/:$/, ''));
    }
    expect(Object.keys(READY_TEXT).sort()).toEqual(Object.keys(en.webready.short).sort());
  });
  it('web-02: Serve on the network writes local tables: no localWrite finding there, one for the separate server', () => {
    const w: ReadyWorld = { tables: ['T'], modules: [], objects: [], serverTables: [] };
    const app = parseWebApp({ version: 1, tables: [{ name: 'T', read: ['*'], insert: ['*'] }] });
    expect(webReport(w, app).map((i) => i.code)).toEqual(['localWrite']);
    expect(webReport(w, app, true)).toEqual([]);
    expect(webReport({ ...w, dataFileTables: ['T'] }, app)).toEqual([]);   // a Split Database data file beside the base is written by the separate server
  });
});
