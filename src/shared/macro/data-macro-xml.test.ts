// Access's XML of data macros: every macro of the measured scenarios (tests/fixtures/data-macros/scenarios.json, made by Access itself) is read, written and read again:
// the same macros come back, and what is written is read by Access (checked with hidden Access: the written text loaded with LoadFromText acTableDataMacro and run by DAO
// gave the answers of the original, see DM_ROUNDTRIP_OUT below).
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { dataItemsFromXml, dataItemsToXml, dataMacrosFromXml, dataMacrosToXml } from './data-macro-xml';
import { dataMacrosIssue } from './data-macro';

const FIX = path.join(__dirname, '../../../tests/fixtures/data-macros');
const scenarios = JSON.parse(fs.readFileSync(path.join(FIX, 'scenarios.json'), 'utf8')) as { id: string; macros?: Record<string, string> }[];

describe('data macro XML', () => {
  it('every macro of the scenarios reads, writes and reads back the same', () => {
    let n = 0;
    const out: Record<string, Record<string, string>> = {};
    for (const s of scenarios) for (const [table, xml] of Object.entries(s.macros ?? {})) {
      const a = dataMacrosFromXml(xml);
      expect(a, `${s.id} ${table}`).not.toBeNull();
      const text = dataMacrosToXml(a!.macros);
      const b = dataMacrosFromXml(text);
      expect(b!.macros, `${s.id} ${table}`).toEqual(a!.macros);
      (out[s.id] ??= {})[table] = text;
      n++;
    }
    expect(n).toBeGreaterThan(100);
    if (process.env.DM_ROUNDTRIP_OUT) fs.writeFileSync(process.env.DM_ROUNDTRIP_OUT, JSON.stringify(out));   // for the check against Access (not part of the suite)
  });

  it('what Access wrote reads as the macros it holds (a sample)', () => {
    const xml = scenarios.find((s) => s.id === 'k12-named-stock')!.macros!.Lines!;
    const m = dataMacrosFromXml(xml)!.macros;
    expect(Object.keys(m.events!).sort()).toEqual(['afterDelete', 'afterInsert']);
    expect(m.named!.Move!.params).toEqual([{ name: 'item' }, { name: 'delta' }]);
    const call = m.events!.afterInsert!.items[0] as { action: string; args: Record<string, string> };
    expect(call).toMatchObject({ action: 'RunDataMacro', args: { MacroName: 'Lines.Move', Parameters: 'item = [Lines].[ItemID]\ndelta = -[Lines].[Qty]' } });
    expect(dataMacrosIssue(m)).toBeNull();
  });

  it('the designer\'s clipboard: blocks out and back, a fragment of Access\'s XML in', () => {
    const items = dataMacrosFromXml(scenarios.find((s) => s.id === 'e01-qualified')!.macros!.Lines!)!.macros.events!.afterInsert!.items;
    expect(dataItemsFromXml(dataItemsToXml(items))).toEqual(items);
    expect(dataItemsFromXml('<Statements><Action Name="LogEvent"><Argument Name="Description">hi</Argument></Action></Statements>')).toEqual([{ k: 'action', action: 'LogEvent', args: { Description: 'hi' } }]);
    expect(dataItemsFromXml('<Action Name="StopMacro"/>')).toEqual([{ k: 'action', action: 'StopMacro', args: {} }]);
    expect(dataItemsFromXml('not xml')).toBeNull();
  });

  it('an action Access has and BaseCraft has not becomes a comment that says so; a group is not written', () => {
    const r = dataMacrosFromXml('<DataMacros><DataMacro Event="AfterInsert"><Statements><Action Name="SendEmail"><Argument Name="To">a@b.c</Argument></Action></Statements></DataMacro></DataMacros>')!;
    expect(r.unknown).toEqual(['SendEmail']);
    expect(r.macros.events!.afterInsert!.items[0]).toMatchObject({ k: 'comment' });
    const text = dataMacrosToXml({ events: { afterInsert: { formatVersion: '1.0', items: [{ k: 'group', name: 'g', items: [{ k: 'action', action: 'StopMacro', args: {} }] }] } } });
    expect(text).not.toMatch(/Group/);
    expect(text).toContain('<Action Name="StopMacro"/>');
  });
  it('Updated("Field") in a condition is written and read back', () => {
    const dm = { events: { afterUpdate: { formatVersion: '1.0' as const, items: [{ k: 'if' as const, branches: [{ cond: 'Updated("Qty")', items: [{ k: 'action' as const, action: 'LogEvent', args: { Description: 'x' } }] }] }] } } };
    expect(dataMacrosIssue(dm)).toBeNull();
    const back = dataMacrosFromXml(dataMacrosToXml(dm));
    expect(back!.macros).toEqual(dm);
  });
});
