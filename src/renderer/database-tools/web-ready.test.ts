import { describe, expect, it } from 'vitest';
import { itemText, webReport, type ReadyWorld } from './web-ready';
import { parseWebApp } from '../../shared/web-app';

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
