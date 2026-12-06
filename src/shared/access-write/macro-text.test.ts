import { describe, expect, it } from 'vitest';
import { parseAccessMacro } from '../access-macro';
import type { MacroDef, MacroItem } from '../macro/model';
import { macroRows, macroRowsText } from './macro-text';

const beep: MacroItem = { k: 'action', action: 'Beep', args: {} };
const set = (n: string): MacroItem => ({ k: 'action', action: 'SetTempVar', args: { Name: n, Expression: '1' } });
const def = (items: MacroItem[]): MacroDef => ({ formatVersion: '1.0', items });
const plain = (s: string): string => s.replace(/bcIf_\w+?_(\d)/g, 'bcIf$1').replace(/Nz\(\((.*?)\), False\)/g, '$1');   // the per-macro tag and the Null guard, tested apart
const brief = (d: MacroDef, name = ''): string[] => macroRows(d, undefined, name).rows.map((r) => plain(`${r.macro ?? ''}|${r.cond ?? ''}|${r.action ?? r.comment ?? ''}${r.args ? `(${r.args.join(',')})` : ''}`));

describe('macro to SaveAsText rows', () => {
  it('nested If: the action after the inner block keeps only the outer condition, and every row has its whole condition', () => {
    const rows = brief(def([{ k: 'if', branches: [{ cond: '[a]', items: [beep, { k: 'if', branches: [{ cond: '[b]', items: [beep] }] }, beep] }] }]));
    expect(rows).toEqual([
      '||SetTempVar(bcIf1,[a])',
      '|([TempVars]![bcIf1])|Beep()',
      '|([TempVars]![bcIf1])|SetTempVar(bcIf2,[b])',
      '|([TempVars]![bcIf1]) And ([TempVars]![bcIf2])|Beep()',
      '|([TempVars]![bcIf1])|Beep()',
      '|([TempVars]![bcIf1])|RemoveTempVar(bcIf2)',
      '||RemoveTempVar(bcIf1)',
    ]);
    expect(rows.some((r) => r.includes('...'))).toBe(false);
  });
  it('Else If / Else test the value evaluated once', () => {
    const rows = brief(def([{ k: 'if', branches: [{ cond: '[a]', items: [beep] }, { cond: '[b]', items: [beep] }], else: [beep] }]));
    expect(rows).toEqual([
      '||SetTempVar(bcIf1,[a])', '|([TempVars]![bcIf1])|Beep()',
      '|(Not [TempVars]![bcIf1])|SetTempVar(bcIf2,[b])', '|(Not [TempVars]![bcIf1]) And ([TempVars]![bcIf2])|Beep()',
      '|(Not [TempVars]![bcIf1]) And (Not [TempVars]![bcIf2])|Beep()',
      '||RemoveTempVar(bcIf1)', '||RemoveTempVar(bcIf2)',
    ]);
  });
  it('an If in a group and in a submacro, and a condition with quotes', () => {
    const rows = brief(def([{ k: 'group', name: 'G', items: [{ k: 'if', branches: [{ cond: '[x] = "a""b"', items: [beep] }] }] }, { k: 'submacro', name: 'S', items: [beep, { k: 'if', branches: [{ cond: '[y]', items: [beep] }] }] }]));
    expect(rows[0]).toBe('||Group: G');
    expect(rows[1]).toBe('||SetTempVar(bcIf1,[x] = "a""b")');
    expect(rows.slice(-5)).toEqual(['S||', '||Beep()', '||SetTempVar(bcIf2,[y])', '|([TempVars]![bcIf2])|Beep()', '||RemoveTempVar(bcIf2)']);
  });
  it('is text the macro reader reads back, quotes included', () => {
    const t = macroRowsText(def([{ k: 'if', branches: [{ cond: '[x] = "a""b"', items: [beep] }] }])).text;
    const back = parseAccessMacro(t)!;
    expect(back.map((r) => plain(r.condition ?? ''))).toEqual(['', '([TempVars]![bcIf1])', '']);
    expect(back[0]!.args.map(plain)).toEqual(["bcIf1", "[x] = \"a\"\"b\""]);
  });
});

describe('temporary variables', () => {
  const one = (): MacroDef => def([{ k: 'if', branches: [{ cond: '[a]', items: [beep] }] }]);
  it('are named per macro, so a macro run from another cannot remove its caller\'s', () => {
    const names = (n: string): string[] => macroRows(one(), undefined, n).rows.filter((r) => r.action === 'SetTempVar').map((r) => r.args![0]!);
    expect(names('Outer')[0]).toMatch(/^bcIf_[a-z0-9]+_1$/);
    expect(names('Outer')).toEqual(names('Outer'));
    expect(names('Outer')).not.toEqual(names('Inner'));
  });
  it('a Null condition counts as false (the macro runner takes a branch only when the condition is true)', () => {
    const set = macroRows(one(), undefined, 'M').rows.find((r) => r.action === 'SetTempVar')!;
    expect(set.args![1]).toBe('Nz(([a]), False)');
  });
});
