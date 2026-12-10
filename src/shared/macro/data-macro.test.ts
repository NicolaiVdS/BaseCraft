import { describe, expect, it } from 'vitest';
import { evaluate } from '../expr/evaluate';
import type { Expr, Value } from '../expr/ast';
import { num, str } from '../expr/library';
import { dataMacroIssue, dataMacroProblem, dataMacrosFaults, withoutFaults, dataMacrosIssue, ERR, MacroRunaway, parseDataMacros, parseValues, runDataMacro, type DataMacroDef, type DataMacroHost, type DataRecord } from './data-macro';
import { validateMacro, type MacroDef, type MacroItem } from './model';

const def = (...items: MacroItem[]): MacroDef => ({ formatVersion: '1.0', items });
const act = (action: string, args: Record<string, string> = {}, items?: MacroItem[]): MacroItem => ({ k: 'action', action, args, ...(items && { items }) });
const when = (cond: string, ...items: MacroItem[]): MacroItem => ({ k: 'if', branches: [{ cond, items }] });
const look = (table: string, where: string, ...items: MacroItem[]) => act('LookUpRecord', { TableName: table, WhereCondition: where }, items);
const edit = (...items: MacroItem[]) => act('EditRecord', {}, items);
const set = (name: string, value: string) => act('SetField', { Name: name, Value: value });
const create = (table: string, ...items: MacroItem[]) => act('CreateRecord', { TableName: table }, items);

/** A tiny store: tables of rows (by field name), the record being written, a log of what the macro did. */
const FIELDS: Record<string, string[]> = { Items: ['ID', 'Stock'], Hist: ['Msg'] };
function world(tables: Record<string, Record<string, Value>[]>, current: Record<string, Value> = {}, table = 'T', named: Record<string, DataMacroDef> = {}) {
  const logs: string[] = [], writes: string[] = [];
  const fieldsOf = (t: string) => FIELDS[t] ?? ['ID'];
  let next = 0;
  for (const t of Object.values(tables)) for (const r of t) Object.defineProperty(r, '#', { value: ++next, enumerable: false });
  const at = (rec: DataRecord): Record<string, Value> | undefined => tables[rec.table]!.find((r) => (r as { '#'?: number })['#'] === rec.id);
  const row = { ...current };
  const h: DataMacroHost = {
    current: { table, fields: Object.keys(current), row, ...(Object.keys(current).length ? { old: { ...current } } : {}), isInsert: false, updated: () => true },
    setCurrent: (n, v) => { row[n] = v; writes.push(`current.${n}`); },
    source: (n) => (tables[n] ? { name: n, fields: fieldsOf(n) } : undefined),
    find: async (src, alias, where, args, limit) => {
      const out: DataRecord[] = [];
      tables[src]!.forEach((r) => { out.push({ table: src, fields: fieldsOf(src), id: (r as { '#'?: number })['#']!, row: { ...r } }); });
      const keep: DataRecord[] = [];
      for (const rec of out) {
        const ok = where === undefined || ((await evaluate(where, { field: (n) => (/^bcp\d+$/.test(n) ? args[Number(n.slice(3))] ?? null : rec.row[n] ?? null), now: () => new Date(0), locale: 'en-US' })) as { v?: boolean } | null)?.v === true;
        if (ok) keep.push(rec);
      }
      return limit ? keep.slice(0, limit) : keep;
    },
    reread: async (rec) => (at(rec) ? { ...at(rec)! } : null),
    save: async (rec, sets) => { Object.assign(at(rec)!, sets); writes.push(`save ${rec.table}`); return { ...at(rec)! }; },
    insert: async (t, sets) => { const r = { ...sets }; Object.defineProperty(r, '#', { value: ++next, enumerable: false }); tables[t]!.push(r); writes.push(`insert ${t}`); return num(tables[t]!.length); },
    remove: async (rec) => { tables[rec.table]!.splice(tables[rec.table]!.indexOf(at(rec)!), 1); writes.push(`delete ${rec.table}`); },
    log: (d) => logs.push(d),
    named: (n) => named[n], now: () => new Date(0), locale: 'en-US',
  };
  return { h, tables, logs, writes, row };
}
const items = (): Record<string, Value>[] => [{ ID: num(1), Stock: num(10) }, { ID: num(2), Stock: num(3) }, { ID: num(3), Stock: num(0) }];

describe('runDataMacro: blocks', () => {
  it('LookUpRecord + EditRecord: the outer record is read as [Table].[Field], the inner one unqualified', async () => {
    const w = world({ Items: items() }, { ItemID: num(1), Qty: num(4) }, 'Lines');
    const r = await runDataMacro(def(look('Items', '[ID]=[Lines].[ItemID]', edit(set('Stock', '[Stock]-[Lines].[Qty]')))), 'Lines: afterInsert', w.h, { event: 'afterInsert' });
    expect(r).toMatchObject({ ok: true });
    expect(w.tables.Items![0]!.Stock).toEqual(num(6));
  });
  it('a variable hides a field of the same name in the Where of a block, the field is then written [Table].[Field] (measured p7)', async () => {
    const w = world({ Items: items() }, { Qty: num(1) }, 'Lines');
    await runDataMacro(def(act('SetLocalVar', { Name: 'Stock', Expression: '3' }), look('Items', '[Items].[Stock]=[Stock]', edit(set('Stock', '77'))), look('Items', '[ID]=[Stock]', edit(set('Stock', '88')))), 'm', w.h, { event: 'afterInsert' });
    expect(w.tables.Items!.map((r) => r.Stock)).toEqual([num(10), num(77), num(88)]);
  });
  it('a variable set to Null exists and stays Null in an edit (measured r2216_0)', async () => {
    const w = world({ Items: items() }, { Qty: null }, 'Lines');
    const r = await runDataMacro(def(act('SetLocalVar', { Name: 'v1', Expression: '[Lines].[Qty]' }), look('Items', '[ID]=1', edit(set('Stock', '[v1]+1')))), 'm', w.h, { event: 'afterInsert' });
    expect(r).toMatchObject({ ok: true });
    expect(w.tables.Items![0]!.Stock).toBeNull();
  });
  it('a lookup that finds nothing skips its statements and the macro goes on', async () => {
    const w = world({ Items: items(), Hist: [] }, { Qty: num(4) }, 'Lines');
    await runDataMacro(def(look('Items', '[ID]=99', edit(set('Stock', '1'))), create('Hist', set('Msg', '"after"'))), 'm', w.h, { event: 'afterInsert' });
    expect(w.writes).toEqual(['insert Hist']);
  });
  it('an unqualified name of an outer record is not found in the Where of a block (error -8429)', async () => {
    const w = world({ Items: items() }, { ItemID: num(1) }, 'Lines');
    expect(await runDataMacro(def(look('Items', '[ID]=[ItemID]')), 'm', w.h, { event: 'afterInsert' })).toMatchObject({ ok: false, number: ERR.queryNotFound });
  });
  it('ForEachRecord edits every record, ExitForEachRecord ends the loop, DeleteRecord removes', async () => {
    const w = world({ Items: items() }, { Qty: num(1) }, 'Lines');
    await runDataMacro(def(act('ForEachRecord', { TableName: 'Items', WhereCondition: '[Stock]>0' }, [edit(set('Stock', '[Stock]+1')), act('ExitForEachRecord')])), 'm', w.h, { event: 'afterInsert' });
    expect(w.tables.Items!.map((r) => r.Stock)).toEqual([num(11), num(3), num(0)]);
    await runDataMacro(def(act('ForEachRecord', { TableName: 'Items', WhereCondition: '[Stock]<5' }, [act('DeleteRecord')])), 'm', w.h, { event: 'afterInsert' });
    expect(w.tables.Items!.map((r) => r.ID)).toEqual([num(1)]);
  });
  it('the rules of Access: no CreateRecord in a ForEachRecord, EditRecord needs a lookup, SetField only in Edit / Create', async () => {
    const w = world({ Items: items(), Hist: [] }, { Qty: num(1) }, 'Lines');
    const run = (m: MacroItem[], event: 'afterInsert' | 'beforeChange' = 'afterInsert') => runDataMacro(def(...m), 'm', w.h, { event });
    expect(await run([act('ForEachRecord', { TableName: 'Items' }, [create('Hist')])])).toMatchObject({ ok: false, number: ERR.createInForEach });
    expect(await run([edit(set('Stock', '1'))])).toMatchObject({ ok: false, number: ERR.editDefault });
    expect(await run([set('Qty', '1')])).toMatchObject({ ok: false, number: ERR.setFieldPlace });
    expect(await run([look('Items', '', set('Stock', '1'))])).toMatchObject({ ok: false, number: ERR.cannotModify });
    expect(await run([act('ForEachRecord', { TableName: 'Items' }, [look('Items', '[ID]=2', edit(set('Stock', '1')))])])).toMatchObject({ ok: false, number: ERR.editInForEach });
    // a DeleteRecord of an inner ForEachRecord is refused as an edit is (measured n2-n4: nothing deleted, -20339)
    expect(await run([act('ForEachRecord', { TableName: 'Items' }, [act('ForEachRecord', { TableName: 'Items', WhereCondition: '[ID]>1' }, [act('DeleteRecord')])])])).toMatchObject({ ok: false, number: ERR.editInForEach });
    expect(await run([set('Qty', '7')], 'beforeChange')).toMatchObject({ ok: true });
    expect(w.row.Qty).toEqual(num(7));
  });
  it('CancelRecordChange drops the record of a CreateRecord or the edit of an EditRecord', async () => {
    const w = world({ Items: items(), Hist: [] }, { Qty: num(1) }, 'Lines');
    await runDataMacro(def(create('Hist', set('Msg', '"x"'), act('CancelRecordChange')), look('Items', '[ID]=1', edit(set('Stock', '99'), act('CancelRecordChange')))), 'm', w.h, { event: 'afterInsert' });
    expect(w.writes).toEqual([]);
  });
  it('a block reads what it has set so far, and LastCreateRecordIdentity the number of the last record created', async () => {
    const w = world({ Items: items(), Hist: [] }, { Qty: num(1) }, 'Lines');
    await runDataMacro(def(look('Items', '[ID]=1', edit(set('Stock', '5'), set('ID', '[Stock]+1'))), create('Hist', set('Msg', '"a"')), create('Hist', set('Msg', 'CStr([LastCreateRecordIdentity])'))), 'm', w.h, { event: 'afterInsert' });
    expect({ ...w.tables.Items![0] }).toEqual({ ID: num(6), Stock: num(5) });
    expect(w.tables.Hist![1]!.Msg).toEqual(str('1'));
  });
});

describe('runDataMacro: errors', () => {
  it('a failing statement ends the macro with its Access number and context; OnError Next goes on, ClearMacroError forgets', async () => {
    const w = world({ Hist: [] }, { Qty: num(1) }, 'Lines');
    const r = await runDataMacro(def(act('SetLocalVar', { Name: 'x', Expression: '1/0' }), create('Hist')), 'm', w.h, { event: 'afterInsert' });
    expect(r).toMatchObject({ ok: false, number: ERR.divByZero, context: 'SetLocalVar x, 1/0' });
    const next = await runDataMacro(def(act('OnError', { GoTo: 'next' }), act('SetLocalVar', { Name: 'x', Expression: '1/0' }), create('Hist', set('Msg', 'CStr([MacroError].[Number])')), act('ClearMacroError'), create('Hist', set('Msg', 'CStr(Nz([MacroError].[Number],0))'))), 'm', w.h, { event: 'afterInsert' });
    expect(next).toMatchObject({ ok: true });
    expect(w.tables.Hist!.map((r) => r.Msg)).toEqual([str('-8084'), str('0')]);
  });
  it('RaiseError carries its number and text; Before events refuse everything but looking up, setting and refusing', async () => {
    const w = world({ Items: items() }, { Qty: num(1) }, 'Lines');
    expect(await runDataMacro(def(act('RaiseError', { ErrorNumber: '77', ErrorDescription: 'no' })), 'm', w.h, { event: 'beforeChange' })).toMatchObject({ ok: false, number: 77, message: 'no', raised: true });
    for (const a of [edit(), act('ForEachRecord', { TableName: 'Items' }, []), act('LogEvent', { Description: 'x' }), act('RunDataMacro', { MacroName: 'M' })]) {
      expect(await runDataMacro(def(a), 'm', w.h, { event: 'beforeDelete' }), a.k === 'action' ? a.action : '').toMatchObject({ ok: false, number: ERR.notInEvent });
    }
  });
  it('a data macro may not call a domain function, Environ, CurrentUser, Eval, TempVars or Python (-8988)', async () => {
    const w = world({}, { Qty: num(1) }, 'Lines');
    for (const f of ['DLookup("a","T")', 'DCount("*","T")', 'Environ("X")', 'CurrentUser()', 'Eval("1")', 'TempVars("x")', 'MyPython(1)']) {
      expect(await runDataMacro(def(act('SetLocalVar', { Name: 'a', Expression: f })), 'm', w.h, { event: 'afterInsert' }), f).toMatchObject({ ok: false, number: ERR.badFunction });
    }
  });
  it('a body of 10,001 steps runs to its end (no step limit: Access has none)', async () => {
    const w = world({}, {}, 'T');
    const many = def(...Array.from({ length: 10_001 }, () => act('SetLocalVar', { Name: 'a', Expression: '1' })));
    expect(await runDataMacro(many, 'm', w.h, { event: 'afterInsert' })).toMatchObject({ ok: true });
  });
});

describe('faults event by event', () => {
  it('names each event or macro the checks refuse, and the rest stays', () => {
    const bad = def(act('SetField', { Name: 'a', Value: '1' }));
    const dm = { events: { beforeChange: def(act('StopMacro')), afterInsert: bad }, named: { Good: def(act('StopMacro')), Bad: def(edit()) } };
    const faults = dataMacrosFaults(dm);
    expect(faults.map((x) => [x.part, x.named, x.problem.code])).toEqual([['AfterInsert', false, 'setFieldPlace'], ['Bad', true, 'needsRecord']]);
    expect(withoutFaults(dm, faults)).toEqual({ events: { beforeChange: def(act('StopMacro')) }, named: { Good: def(act('StopMacro')) } });
    expect(withoutFaults({}, [])).toEqual({});
  });
});

describe('runDataMacro: what Access refuses at run time (review 17, minor points)', () => {
  // Updated("f") inside a LookUp or ForEach block, every line measured on Access 365 (stored scenarios y1-y7, probes p5 and p6; event table T has A and B, the block table U has A and X):
  //   event          block   f known to the block table   Access                                      scenario
  //   After Update  lookup  no (f is T's only)            -20338 logged                               y1
  //   After Update  each    no                            -20338 logged                               y3
  //   Before Change lookup  no                            the write fails (3983)                      y5
  //   After Update  lookup  yes, in T too (A)             False (changed or not)                      p5 s04
  //   After Update  lookup  yes, not in T (X)             False                                       y7, p6 t09
  //   After Update  each    yes, in T too                 False                                       p6 t06
  //   Before Change update  yes (A, B or X)               False                                       p5 s02, s07, p6 t10
  //   Before Change insert  yes (A, B or X), supplied or not   True (the write is refused, 3939)      p5 s01, s05, s06, p6 t02; c0 r2094, c2 r2226
  //   After Insert  lookup / each  yes                    True                                        p5 s03, p6 t01, t05
  //   After Delete  lookup  yes                           True                                        p6 t03
  //   Before Delete lookup  yes                           True (the delete is refused, 3939)          p6 t04
  // ForEach in a Before event is refused (3873: p6 t07, t08). Not measured: named macros.
  type Row = { name: string; event: 'afterUpdate' | 'afterInsert' | 'afterDelete' | 'beforeChange' | 'beforeDelete'; kind: 'look' | 'each'; field: string; insert?: boolean; expect: { ok: boolean; number?: number; created: number } };
  const UPD: Row[] = [
    { name: 'y1', event: 'afterUpdate', kind: 'look', field: 'A', expect: { ok: false, number: -20338, created: 0 } },
    { name: 'y3', event: 'afterUpdate', kind: 'each', field: 'A', expect: { ok: false, number: -20338, created: 0 } },
    { name: 'y5', event: 'beforeChange', kind: 'look', field: 'A', expect: { ok: false, number: -20338, created: 0 } },
    { name: 'p5 s04, both tables, After Update', event: 'afterUpdate', kind: 'look', field: 'Stock', expect: { ok: true, created: 0 } },
    { name: 'y7, block table only', event: 'afterUpdate', kind: 'look', field: 'Stock', expect: { ok: true, created: 0 } },
    { name: 'p6 t06, each', event: 'afterUpdate', kind: 'each', field: 'Stock', expect: { ok: true, created: 0 } },
    { name: 'p5 s02, Before Change update', event: 'beforeChange', kind: 'look', field: 'Stock', expect: { ok: true, created: 0 } },
    { name: 'p5 s01, Before Change insert', event: 'beforeChange', kind: 'look', field: 'Stock', insert: true, expect: { ok: false, number: 1003, created: 0 } },
    { name: 'p5 s03, After Insert', event: 'afterInsert', kind: 'look', field: 'Stock', insert: true, expect: { ok: true, created: 1 } },
    { name: 'p6 t05, After Insert each', event: 'afterInsert', kind: 'each', field: 'Stock', insert: true, expect: { ok: true, created: 3 } },
    { name: 'p6 t03, After Delete', event: 'afterDelete', kind: 'look', field: 'Stock', expect: { ok: true, created: 1 } },
    { name: 'p6 t04, Before Delete', event: 'beforeDelete', kind: 'look', field: 'Stock', expect: { ok: false, number: 1003, created: 0 } },
  ];
  for (const u of UPD) it(`Updated("${u.field}") in a ${u.kind} block of ${u.event}: ${u.name}`, async () => {
    const body = when(`Updated("${u.field}")`, (u.event === 'beforeChange' || u.event === 'beforeDelete') ? act('RaiseError', { ErrorNumber: '1003', ErrorDescription: 'boom' }) : act('LogEvent', { Description: 'x' }));
    const d = def(u.kind === 'look' ? look('Items', '[ID]=1', body) : act('ForEachRecord', { TableName: 'Items' }, [body]));
    const w = world({ Items: items(), Hist: [] }, { A: num(1), Stock: num(7) }, 'T');
    w.h.current.isInsert = u.insert ?? false;
    w.h.current.updated = () => true;
    const r = await runDataMacro(d, 'm', w.h, { event: u.event });
    expect(r.ok).toBe(u.expect.ok);
    if (u.expect.number !== undefined) expect(r).toMatchObject({ number: u.expect.number });
    expect(w.logs).toHaveLength(u.expect.created);
  });
  it('Nz() in a Where condition is -8090, as the engine has no such function', async () => {
    const w = world({ Items: items() }, { Qty: num(1) }, 'T');
    expect(await runDataMacro(def(look('Items', '[ID]=Nz([T].[Qty],0)', edit(set('Stock', '1')))), 'm', w.h, { event: 'afterInsert' })).toMatchObject({ ok: false, number: -8090 });
    expect(await runDataMacro(def(look('Items', '[ID]=[T].[Qty]', edit(set('Stock', '1')))), 'm', w.h, { event: 'afterInsert' })).toMatchObject({ ok: true });
  });
  it('LogEvent is accepted in a Before event at save and import, and fails there at run time (3873, measured)', async () => {
    const w = world({}, { Qty: num(1) }, 'T');
    expect(dataMacroIssue(def(act('LogEvent', { Description: '"x"' })), 'beforeChange')).toBeNull();
    expect(await runDataMacro(def(act('LogEvent', { Description: 'x' })), 'm', w.h, { event: 'beforeChange' })).toMatchObject({ ok: false, number: ERR.notInEvent });
    expect(w.logs).toEqual([]);
  });
});

describe('runDataMacro: named macros', () => {
  const dbl: DataMacroDef = { ...def(act('SetReturnVar', { Name: 'r', Expression: '[n]*2' }), act('SetReturnVar', { Name: 's', Expression: '"t"' })), params: [{ name: 'n', description: 'a number' }] };
  it('parameters, return vars and a missing parameter', async () => {
    const w = world({ Hist: [] }, { Qty: num(4) }, 'Lines', { Dbl: dbl });
    const ok = await runDataMacro(def(act('RunDataMacro', { MacroName: 'Lines.Dbl', Parameters: 'n = [Lines].[Qty]' }), create('Hist', set('Msg', 'CStr([ReturnVars]![r]) & [ReturnVars]![s]'))), 'm', w.h, { event: 'afterInsert' });
    expect(ok).toMatchObject({ ok: true });
    expect(w.tables.Hist![0]!.Msg).toEqual(str('8t'));
    expect(await runDataMacro(def(act('RunDataMacro', { MacroName: 'Lines.Dbl' })), 'm', w.h, { event: 'afterInsert' })).toMatchObject({ ok: false, number: ERR.missingParam });
  });
  it('OnError Next of the caller holds in the macro it calls; StopMacro stops only the called macro', async () => {
    const w = world({ Hist: [] }, {}, 'T', { Bad: def(act('SetLocalVar', { Name: 'x', Expression: '1/0' }), create('Hist', set('Msg', '"in"')), act('StopMacro'), create('Hist', set('Msg', '"never"'))) });
    const r = await runDataMacro(def(act('OnError', { GoTo: 'next' }), act('RunDataMacro', { MacroName: 'Bad' }), create('Hist', set('Msg', '"after"'))), 'm', w.h, { event: 'afterInsert' });
    expect(r).toMatchObject({ ok: true });
    expect(w.tables.Hist!.map((x) => x.Msg)).toEqual([str('in'), str('after')]);
  });
});

describe('storage and checks at save', () => {
  it('parseDataMacros keeps readable macros only', () => {
    expect(parseDataMacros(null)).toEqual({});
    const ok = def(act('StopMacro'));
    expect(parseDataMacros({ events: { beforeChange: ok, afterInsert: 'x', bogus: ok }, named: { Good: ok, '': ok, Worse: 3 } })).toEqual({ events: { beforeChange: ok }, named: { Good: ok } });
  });
  it('the designer and Save refuse what Access refuses, and say where', () => {
    expect(dataMacrosIssue({ events: { beforeChange: def(act('SetField', { Name: 'a', Value: '1' })) } })).toBeNull();
    expect(dataMacrosIssue({ events: { afterInsert: def(act('SetField', { Name: 'a', Value: '1' })) } })).toBe('AfterInsert: items[0]: setFieldPlace');
    expect(dataMacrosIssue({ events: { beforeChange: def(create('X')) } })).toBe('BeforeChange: items[0]: unknownAction');
    expect(dataMacrosIssue({ named: { N: def(act('Quit')) } })).toBe('N: items[0]: unknownAction');
    expect(dataMacroIssue(def(act('ForEachRecord', { TableName: 'T' }, [create('X')])), 'afterInsert')).toBe('items[0].items[0]: createInForEach: CreateRecord');
    expect(dataMacroIssue(def(edit()), 'afterInsert')).toBe('items[0]: needsRecord: EditRecord');
    expect(dataMacroProblem(def(edit()), 'afterInsert')).toEqual({ code: 'needsRecord', path: 'items[0]', place: [1], action: 'EditRecord' });
    expect(dataMacroProblem(def(act('StopMacro'), look('T', '', act('LogEvent', { Description: 'x' }), act('StopMacro', {}, [act('StopMacro')]))), 'afterInsert')).toMatchObject({ code: 'noStatements', place: [2, 2] });
    expect(dataMacroIssue(def(look('T', '', edit(set('a', '1')))), 'afterInsert')).toBeNull();
    expect(dataMacroIssue(def(when('1 +', act('StopMacro'))))).not.toBeNull();
    expect(dataMacroIssue(def(act('SetLocalVar', { Name: 'a', Expression: 'DLookup("a","T")' })), 'afterInsert')).toMatch(/badExpression/);
    expect(dataMacroIssue(def(act('CreateRecord', { TableName: 'J', Values: 'noequals' })), 'afterInsert')).toMatch(/CreateRecord/);
    expect(parseValues('A = 1\n\n[B]=2')).toEqual([{ field: 'A', expr: ' 1' }, { field: 'B', expr: '2' }]);
    void (null as unknown as Expr);
  });
});

describe('named macros: parameters kept as designed', () => {
  it('parseDataMacros keeps the name and description of each parameter and nothing else; the same name twice is refused at save', () => {
    const d = { ...def(act('StopMacro')), params: [{ name: 'n', description: 'a number', junk: 1 }, { name: 'bad name!' }, { name: 'm', description: '' }, 5] };
    expect(parseDataMacros({ named: { N: d } }).named!.N!.params).toEqual([{ name: 'n', description: 'a number' }, { name: 'm' }]);
    expect(dataMacrosIssue({ named: { N: { ...def(act('StopMacro')), params: [{ name: 'a' }, { name: 'A' }] } } })).toBe('N: N: sameParam');
  });
});

describe('what stored macros already did', () => {
  it('[LocalVars]![x] still reads a local variable (Access writes it [x])', async () => {
    const w = world({ Hist: [] }, {}, 'T');
    expect(await runDataMacro(def(act('SetLocalVar', { Name: 'v', Expression: '5' }), create('Hist', set('Msg', 'CStr([LocalVars]![v] + [v])'))), 'm', w.h, { event: 'afterInsert' })).toMatchObject({ ok: true });
    expect(w.tables.Hist![0]!.Msg).toEqual(str('10'));
  });
});

describe('Updated("Field") is a valid condition (review 17, point 1)', () => {
  it('saves in a data macro and a wrong condition is still refused', () => {
    const ok = def(when('Updated("Qty")', act('LogEvent', { Description: 'x' })));
    expect(validateMacro(ok, { data: true })).toEqual([]);
    expect(dataMacroIssue(ok, 'afterUpdate')).toBeNull();
    expect(dataMacroIssue(def(when('Updated(', act('LogEvent', { Description: 'x' }))), 'afterUpdate')).not.toBeNull();
    expect(validateMacro(def(when('Updated(', act('LogEvent', { Description: 'x' }))), { data: true })[0]?.code).toBe('badExpression');
  });
});

describe('a block with an Alias on the macro own table (review 17, point 2)', () => {
  it('[Table].[Field] is the written record, as in Access (measured m1)', async () => {
    const w = world({ Items: items(), Hist: [] }, { ID: num(2), Stock: num(50) }, 'Items');
    const aliased = (...i: MacroItem[]) => act('LookUpRecord', { TableName: 'Items', Alias: 'L', WhereCondition: '[ID]=1' }, i);
    await runDataMacro(def(aliased(edit(set('Stock', '[Items].[Stock]')))), 'm', w.h, { event: 'afterInsert' });
    expect(w.tables.Items![0]!.Stock).toEqual(num(50));
    await runDataMacro(def(aliased(edit(set('Stock', '[L].[Stock]+1')))), 'm', w.h, { event: 'afterInsert' });   // the alias reads the block's own record
    expect(w.tables.Items![0]!.Stock).toEqual(num(51));
  });
});

describe('no silent truncation (review 17, point 3)', () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ ID: num(i + 1), Stock: num(0) }));
  it('a ForEachRecord over 20,000 rows edits them all', async () => {
    const w = world({ Items: many(20_000) }, { Qty: num(1) }, 'Lines');
    const r = await runDataMacro(def(act('ForEachRecord', { TableName: 'Items' }, [edit(set('Stock', '[Stock]+1'))])), 'm', w.h, { event: 'afterInsert' });
    expect(r).toMatchObject({ ok: true });
    expect(w.tables.Items!.every((x) => (x.Stock as { v: number }).v === 1)).toBe(true);
    expect(w.logs).toEqual([]);
  });
  it('a loop that writes numbers its records first; one that only reads takes them as they come', async () => {
    const seen: (string | undefined)[] = [];
    const w = world({ Items: items() }, { Qty: num(1) }, 'Lines');
    const find = w.h.find;
    w.h.find = (s, a, wh, ar, l, walk) => { if (l === undefined) seen.push(walk); return find(s, a, wh, ar, l, walk); };
    await runDataMacro(def(act('ForEachRecord', { TableName: 'Items' }, [act('SetLocalVar', { Name: 'x', Expression: '[Stock]' })])), 'm', w.h, { event: 'afterInsert' });
    await runDataMacro(def(act('ForEachRecord', { TableName: 'Items' }, [act('LogEvent', { Description: 'a' })])), 'm', w.h, { event: 'afterInsert' });
    await runDataMacro(def(act('ForEachRecord', { TableName: 'Items' }, [edit(set('Stock', '1'))])), 'm', w.h, { event: 'afterInsert' });
    expect(seen).toEqual(['rows', 'ids', 'ids']);
  });
  it('the last guard: a macro past its time is stopped by MacroRunaway, not truncated', async () => {
    const w = world({ Items: many(2_000) }, { Qty: num(1) }, 'Lines');
    await expect(runDataMacro(def(act('ForEachRecord', { TableName: 'Items' }, [edit(set('Stock', '1'))])), 'm', w.h, { event: 'afterInsert', deadline: Date.now() - 1 })).rejects.toBeInstanceOf(MacroRunaway);
  });
});
