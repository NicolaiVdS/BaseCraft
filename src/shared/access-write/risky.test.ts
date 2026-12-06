import { describe, expect, it } from 'vitest';
import { riskyFunctions } from './risky';

describe('riskyFunctions', () => {
  it('finds calls outside strings and brackets, each once', () => {
    expect(riskyFunctions(['=Shell("a") & shell("b")', 'CreateObject ("x.y")', '="Kill(1)"', '[Environ(x)]', 'Environ("A")'])).toEqual(['CreateObject', 'Environ', 'Shell']);
    expect(riskyFunctions(['Sum([a])', 'Left([Shellfish], 2)'])).toEqual([]);
  });
});

describe('macroExpressions', () => {
  it('reads conditions and arguments at any depth', async () => {
    const { macroExpressions } = await import('./risky');
    expect(riskyFunctions(macroExpressions({ formatVersion: '1.0', items: [{ k: 'if', branches: [{ cond: 'Environ("A") = 1', items: [{ k: 'action', action: 'RunSQL', args: { SQLStatement: 'x' } }, { k: 'group', name: 'g', items: [{ k: 'action', action: 'X', args: { A: 'Kill("f")' } }] }] }] }] }))).toEqual(['Environ', 'Kill']);
  });
});

describe('RunApp and RunCode', () => {
  it('are flagged as macro actions', async () => {
    const { macroExpressions } = await import('./risky');
    const m = (action: string) => ({ formatVersion: '1.0' as const, items: [{ k: 'action' as const, action, args: { FunctionName: 'f()' } }] });
    expect(riskyFunctions(macroExpressions(m('RunCode')))).toEqual(['RunCode']);
    expect(riskyFunctions(macroExpressions(m('RunApp')))).toEqual(['RunApp']);
    expect(riskyFunctions(macroExpressions(m('Beep')))).toEqual([]);
  });
});
