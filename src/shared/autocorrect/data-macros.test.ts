import { describe, expect, it } from 'vitest';
import type { DataMacros } from '../macro/data-macro';
import type { MacroItem } from '../macro/model';
import { toRenames } from './sql';
import { rewriteDataMacros } from './data-macros';

const act = (action: string, args: Record<string, string>, items?: MacroItem[]): MacroItem => ({ k: 'action', action, args, ...(items && { items }) });
const dm = (...items: MacroItem[]): DataMacros => ({ events: { afterInsert: { formatVersion: '1.0', items } }, named: { Dbl: { formatVersion: '1.0', items: [act('RunDataMacro', { MacroName: 'Lines.Dbl', Parameters: 'n = [Lines].[Qty]' })] } } });

describe('Name AutoCorrect in data macros', () => {
  const macros = dm(act('LookUpRecord', { TableName: 'Items', WhereCondition: '[ID] = [Lines].[ItemID]' }, [act('EditRecord', {}, [act('SetField', { Name: 'Stock', Value: '[Stock] - [Lines].[Qty] - [Old].[Qty]' })])]));
  it('a table renamed: the block, the qualifiers and RunDataMacro follow', () => {
    const r = toRenames([{ k: 'object', kind: 'table', from: 'Items', to: 'Products' }, { k: 'object', kind: 'table', from: 'Lines', to: 'OrderLines' }]);
    const x = rewriteDataMacros('Lines', macros, r)!;
    const look = x.macros.events!.afterInsert!.items[0] as Extract<MacroItem, { k: 'action' }>;
    expect(look.args).toEqual({ TableName: 'Products', WhereCondition: '[ID] = [OrderLines].[ItemID]' });
    expect((x.macros.named!.Dbl!.items[0] as Extract<MacroItem, { k: 'action' }>).args).toEqual({ MacroName: 'OrderLines.Dbl', Parameters: 'n = [OrderLines].[Qty]' });
    expect(x.entries.map((e) => e.control)).toEqual(['afterInsert', 'Dbl']);
  });
  it('fields renamed: SetField names, bare names of the block record, [Old] and qualified names', () => {
    const r = toRenames([{ k: 'fields', table: 'Items', renames: [{ from: 'Stock', to: 'OnHand' }, { from: 'ID', to: 'Code' }] }, { k: 'fields', table: 'Lines', renames: [{ from: 'Qty', to: 'Quantity' }] }]);
    const x = rewriteDataMacros('Lines', macros, r)!;
    const look = x.macros.events!.afterInsert!.items[0] as Extract<MacroItem, { k: 'action' }>;
    expect(look.args.WhereCondition).toBe('[Code] = [Lines].[ItemID]');
    const set = (look.items![0] as Extract<MacroItem, { k: 'action' }>).items![0] as Extract<MacroItem, { k: 'action' }>;
    expect(set.args).toEqual({ Name: 'OnHand', Value: '[OnHand] - [Lines].[Quantity] - [Old].[Quantity]' });
  });
  it('nothing renamed that it names: unchanged', () => {
    expect(rewriteDataMacros('Lines', macros, toRenames([{ k: 'object', kind: 'table', from: 'Zzz', to: 'Yyy' }]))).toBeNull();
  });
  it('Updated("Field") follows a field renamed', () => {
    const m = dm(act('LogEvent', { Description: 'x' }));
    m.events!.afterInsert!.items = [{ k: 'if', branches: [{ cond: 'Updated("Qty")', items: [] }] }];
    const x = rewriteDataMacros('Lines', m, toRenames([{ k: 'fields', table: 'Lines', renames: [{ from: 'Qty', to: 'Quantity' }] }]))!;
    expect((x.macros.events!.afterInsert!.items[0] as Extract<MacroItem, { k: 'if' }>).branches[0]!.cond).toBe('Updated("Quantity")');
  });
});
