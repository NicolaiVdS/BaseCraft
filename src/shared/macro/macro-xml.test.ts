// The XML Access itself wrote (tests/fixtures/macros/access-xml, made on 2026-12-08 with hidden Access 365: macros of rows loaded into a form, converted by
// TransferDatabase and a design-view open, read back by SaveAsText) against the reader and the writer.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { convertAccessMacro, type AccessMacroRow } from '../access-macro';
import { itemsFromXml, itemsToXml } from './macro-xml';
import { validateMacro, type MacroItem } from './model';

const dir = join(__dirname, '../../../tests/fixtures/macros/access-xml');
const xml = (n: string): string => readFileSync(join(dir, `${n}.xml`), 'utf8').replace(/\\015\\012/g, '\r\n');
const rows = JSON.parse(readFileSync(join(dir, 'rows.json'), 'utf8')) as Record<'full' | 'empty' | 'flow', { a?: string; c?: string; n?: string; g?: string[] }[]>;
const toRows = (r: { a?: string; c?: string; n?: string; g?: string[] }[]): AccessMacroRow[] => r.map((x) => ({ action: x.a, condition: x.c, macroName: x.n, args: x.g ?? [] }));

describe('the XML Access wrote', () => {
  it('flow: conditions, a continuation row, submacros as Sub elements after the main Statements', () => {
    expect(itemsFromXml(xml('flow'))).toEqual([
      { k: 'action', action: 'SetTempVar', args: { Name: 'a', Expression: '1' } },
      { k: 'if', branches: [{ cond: '[TempVars]![a] = 1', items: [{ k: 'action', action: 'MessageBox', args: { Message: 'x', Beep: 'no' } }, { k: 'action', action: 'Beep', args: {} }] }] },
      { k: 'if', branches: [{ cond: '[TempVars]![a] = 2', items: [{ k: 'action', action: 'Beep', args: {} }] }] },
      { k: 'action', action: 'StopMacro', args: {} },
      { k: 'submacro', name: 'Sub1', items: [{ k: 'action', action: 'SetTempVar', args: { Name: 'b', Expression: '2' } }, { k: 'action', action: 'Beep', args: {} }] },
      { k: 'submacro', name: 'Sub2', items: [{ k: 'action', action: 'Beep', args: {} }] },
    ]);
  });
  it('every action of the catalogue, arguments filled: Access\'s XML reads as what the import of the rows gives (names and arguments)', () => {
    const fromXml = itemsFromXml(xml('full'))!;
    const fromRows = convertAccessMacro(toRows(rows.full)).def.items.filter((i): i is Extract<MacroItem, { k: 'action' }> => i.k === 'action');
    const byName = (l: MacroItem[]) => l.filter((i): i is Extract<MacroItem, { k: 'action' }> => i.k === 'action');
    // the rows give their own picture where Access normalised a value (an invalid enumeration, a path): compare the actions both have, argument by argument they share
    const x = byName(fromXml);
    expect(x.length).toBeGreaterThan(50);
    const seen = new Set<string>();
    for (const a of fromRows) {
      const hit = x.find((y) => y.action === a.action && !seen.has(JSON.stringify(y)));
      if (!hit) continue;
      seen.add(JSON.stringify(hit));
      // (Access writes a Yes/No value as False, and an ordering as XML: those two are not compared)
      for (const [k, v] of Object.entries(hit.args)) if (Object.hasOwn(a.args, k) && k !== 'OrderBy' && !/^(FileName|OutputFile)$/.test(k) && !(a.action === 'SetProperty' && k === 'Value')) expect(`${a.action}.${k}=${v}`).toBe(`${a.action}.${k}=${a.args[k]}`);
    }
    expect(fromRows.length).toBeGreaterThan(40);
  });
  it('empty: every action with its arguments blank has none written, and reads as no argument', () => {
    const items = itemsFromXml(xml('empty'))!;
    for (const i of items) if (i.k === 'action' && !['PrintOut', 'SaveRecord', 'DeleteRecord', 'UndoRecord'].includes(i.action)) expect(i.args, i.action).toEqual(i.action === 'OpenReport' ? { View: 'print' } : {});   // no View written: Access's report opens to print
  });
  it('what Access wrote reads and, written back, reads the same (both ways)', () => {
    for (const n of ['flow', 'full', 'empty']) {
      const items = itemsFromXml(xml(n))!;
      expect(itemsFromXml(itemsToXml(items)), n).toEqual(items);
      expect(validateMacro({ formatVersion: '1.0', items }).filter((i) => i.code === 'shape'), n).toEqual([]);
    }
  });
  it('the writer is Access\'s: prolog, one root with the namespace, defaults left out, Sub after Statements, RunMenuCommand for the record commands, OpenVisualBasicModule', () => {
    const out = itemsToXml([
      { k: 'action', action: 'MessageBox', args: { Message: 'Hi', Beep: 'yes', Type: 'none', Title: '' } },
      { k: 'action', action: 'OnError', args: { GoTo: 'macroName', MacroName: 'H' } },
      { k: 'action', action: 'SaveRecord', args: {} }, { k: 'action', action: 'OpenModule', args: { ModuleName: 'M' } },
      { k: 'action', action: 'OpenReport', args: { ReportName: 'R', View: 'preview' } }, { k: 'action', action: 'SetOrderBy', args: { OrderBy: '[A], [B] DESC' } },
      { k: 'submacro', name: 'S', items: [{ k: 'action', action: 'Beep', args: {} }] },
    ], 'B1');
    expect(out.startsWith('<?xml version="1.0" encoding="UTF-16" standalone="no"?>\r\n<UserInterfaceMacro For="B1" xmlns="http://schemas.microsoft.com/office/accessservices/2009/11/application"><Statements>')).toBe(true);
    expect(out).toContain('<Action Name="MessageBox"><Argument Name="Message">Hi</Argument></Action>');
    expect(out).toContain('<Action Name="OnError"><Argument Name="Goto">Macro Name</Argument><Argument Name="MacroName">H</Argument></Action>');
    expect(out).toContain('<Action Name="RunMenuCommand"><Argument Name="Command">SaveRecord</Argument></Action>');
    expect(out).toContain('<Action Name="OpenVisualBasicModule"><Argument Name="ModuleName">M</Argument></Action>');
    expect(out).toContain('<Argument Name="View">Print Preview</Argument>');
    expect(out).toContain('&lt;Order Name=&quot;[A]&quot; Direction=&quot;Ascending&quot;/&gt;&lt;Order Name=&quot;[B]&quot; Direction=&quot;Descending&quot;/&gt;');
    expect(out.endsWith('</Statements><Sub Name="S"><Statements><Action Name="Beep"/></Statements></Sub></UserInterfaceMacro>')).toBe(true);
  });
});
