import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { join } from 'node:path';
import { buildExportPlan } from './access-plan';
import { setDataMacros } from '../db/schema';
import { addDocuments, makeFixture } from './fixture';

describe('export plan: forms, reports, macros and modules', () => {
  it('writes the SaveAsText files in an order that satisfies the subforms, and says what it did', () => {
    const f = makeFixture();
    try {
      addDocuments(f.db);
      const dir = fs.mkdtempSync(join(f.dir, 'docs-'));
      const { plan, report } = buildExportPlan(f.db, dir, 'x.basecraft');
      expect(plan.forms.map((x) => x.name)).toEqual(['OrderSub', 'CustomerForm']);
      expect(plan.forms[1]).toMatchObject({ code: true, conditions: [{ control: 'FullName', rules: [{ op: 'equal', a: '"Ann"', fore: 255, bold: true }] }] });
      expect(plan.reports.map((x) => x.name)).toEqual(['CustomerReport', 'GroupedReport']);
      expect(plan.macros.map((x) => x.name)).toEqual(['MacroA']);
      expect(plan.modules.map((x) => x.name)).toEqual(['Calc', 'PyOnly']);   // Form_CustomerForm goes with its form
      expect(plan.properties).toContainEqual({ name: 'StartupForm', type: 'text', value: 'CustomerForm' });
      const text = (file: string): string => fs.readFileSync(join(dir, file)).subarray(2).toString('utf16le');
      expect(text(plan.forms[1]!.file)).toMatch(/CodeBehindForm\r\nOption Compare Database[\s\S]*Private Sub Form_Load\(\)[\s\S]*Private Sub Hello_Click\(\)/);
      expect(text(plan.modules[0]!.file)).toMatch(/^Option Compare Database\r\nOption Explicit\r\n\r\nFunction CalcDouble/);
      expect(text(plan.modules[1]!.file)).toMatch(/^Option Compare Database[\s\S]*' def hello\(\):/);
      expect(text(plan.macros[0]!.file)).toMatch(/Action ="MsgBox"[\s\S]*Action ="SetTempVar"[\s\S]*Action ="RemoveTempVar"[\s\S]*MacroName ="Sub1"/);
      expect(report.map((l) => l.code)).not.toContain('formsNotExported');
      expect(report).toContainEqual({ code: 'formExported', object: 'CustomerForm' });
      expect(report).toContainEqual({ code: 'moduleExported', object: 'Calc' });
      expect(report.filter((l) => l.code === 'codeFromPython').map((l) => l.object).sort()).toEqual(['CustomerForm', 'PyOnly']);
    } finally { f.close(); }
  });
});

describe('export plan: hostile names, risky expressions, unreadable objects', () => {
  const insert = (db: import('node:sqlite').DatabaseSync, kind: string, name: string, def: unknown): void => {
    db.prepare(`INSERT INTO bc_objects (kind, name, definition, created, modified) VALUES (?, ?, ?, '2026-01-01', '2026-01-01')`).run(kind, name, JSON.stringify(def));
  };
  it('refuses a name with a line break, and no comment header can start a live VBA line', () => {
    const f = makeFixture();
    try {
      const evil = 'Evil\nPrivate Sub Pwn()';
      insert(f.db, 'module', evil, { formatVersion: '1.0', source: 'x = 1', exports: [] });
      insert(f.db, 'macro', evil, { formatVersion: '1.0', items: [] });
      insert(f.db, 'form', evil, { formatVersion: '1.0', recordSource: null, props: {}, sections: [{ kind: 'detail', height: 1, props: {}, controls: [] }] });
      const dir = fs.mkdtempSync(join(f.dir, 'evil-'));
      const { plan, report } = buildExportPlan(f.db, dir, 'x.basecraft');
      expect(plan.modules.concat(plan.macros, plan.forms)).toEqual([]);
      expect(report.filter((l) => l.reason === 'name').map((l) => l.code).sort()).toEqual(['formNotExported', 'macroNotExported', 'moduleNotExported']);
    } finally { f.close(); }
  });
  it('names the functions an expression calls outside the database, and drops an object it cannot read', () => {
    const f = makeFixture();
    try {
      const ctl = { kind: 'textBox', name: 'T', left: 0, top: 0, width: 1, height: 1, props: { ControlSource: '=Shell("calc.exe")' } };
      insert(f.db, 'form', 'Risky', { formatVersion: '1.0', recordSource: null, props: {}, sections: [{ kind: 'detail', height: 1, props: {}, controls: [ctl] }] });
      insert(f.db, 'report', 'NoKey', { formatVersion: '1.0', recordSource: null, props: { grouping: [{ header: true }] }, sections: [{ kind: 'detail', height: 1, props: {}, controls: [] }] });
      insert(f.db, 'report', 'Quoted', { formatVersion: '1.0', recordSource: null, props: {}, sections: [{ kind: 'detail', height: 1, props: {}, controls: [{ ...ctl, name: 'Q', props: { ControlSource: '="Shell(x)"' } }] }] });
      const { report } = buildExportPlan(f.db, fs.mkdtempSync(join(f.dir, 'risky-')), 'x.basecraft');
      expect(report).toContainEqual({ code: 'expressionRisky', object: 'Risky', part: 'Shell' });
      expect(report).toContainEqual({ code: 'reportNotExported', object: 'NoKey', reason: 'unreadable' });
      expect(report.filter((l) => l.code === 'expressionRisky' && l.object === 'Quoted')).toEqual([]);
    } finally { f.close(); }
  });
});

describe('export plan: data macros, event by event', () => {
  it('one refused event is named in the report, the good events of the same table go out', () => {
    const f = makeFixture();
    try {
      const act = (action: string, args: Record<string, string> = {}, items?: unknown[]) => ({ k: 'action' as const, action, args, ...(items && { items }) });
      const def = (...items: unknown[]) => ({ formatVersion: '1.0', items }) as never;
      setDataMacros(f.db, 'Orders', { events: {
        beforeChange: def(act('RaiseError', { ErrorNumber: '7', ErrorDescription: 'no' })),
        afterInsert: def(act('SetField', { Name: 'Qty', Value: '1' })),   // SetField outside Edit / Create: Access refuses it
        afterDelete: def(act('LogEvent', { Description: 'gone' })),
      } });
      const dir = fs.mkdtempSync(join(f.dir, 'dm-'));
      const { plan, report } = buildExportPlan(f.db, dir, 'x.basecraft');
      expect(report).toContainEqual({ code: 'dataMacrosExported', object: 'Orders' });
      const refused = report.filter((l) => l.code === 'dataMacrosNotExported');
      expect(refused).toHaveLength(1);
      expect(refused[0]).toMatchObject({ object: 'Orders', reason: 'dm_setFieldPlace' });
      expect(refused[0]!.part).toContain('AfterInsert');
      const file = plan.dataMacros!.find((d) => d.name === 'Orders')!.file;
      const xml = fs.readFileSync(join(dir, file)).subarray(2).toString('utf16le');
      expect(xml).toContain('Event="BeforeChange"');
      expect(xml).toContain('Event="AfterDelete"');
      expect(xml).not.toContain('Event="AfterInsert"');
    } finally { f.close(); }
  });
});
