import { describe, expect, it } from 'vitest';
import type { ModuleDef } from '../python/module-def';
import { codeBehindVba, moduleVba, vbaFunctionIndex } from './code-text';

const py = (source: string): ModuleDef => ({ formatVersion: '1.0', source, exports: [] });

describe('VBA text of a module', () => {
  it('a name or a Python line with a line break or control character stays inside its comment', () => {
    const name = 'Evil\r\nPrivate Sub Pwn()\u0085Sub Two()';
    const live = (t: string): string[] => t.split('\r\n').filter((l) => /^\s*(Private|Public|Sub|Function)\b/i.test(l));
    expect(live(moduleVba(name, py('a = 1\u0001\nPrivate Sub Three()')).text)).toEqual([]);
    expect(live(codeBehindVba(name, py('x'), []).text)).toEqual([]);
    expect(moduleVba(name, py('x')).text.split('\r\n')[3]).toMatch(/^' BaseCraft module "Evil +Private Sub Pwn\(\) +Sub Two\(\)"/);
  });
  it('keeps the original VBA verbatim and indexes its procedures', () => {
    const def: ModuleDef = { ...py('def f(): pass'), vba: { text: 'Option Explicit\nPublic Function CalcDouble(x)\nEnd Function\n', source: 'M' } };
    expect(moduleVba('M', def)).toEqual({ text: 'Option Explicit\r\nPublic Function CalcDouble(x)\r\nEnd Function\r\n', original: true });
    expect(vbaFunctionIndex([def])('CalcDouble')).toBe('CalcDouble');
  });
});
