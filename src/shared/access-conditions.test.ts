import { describe, expect, it } from 'vitest';
import { readConditions, readConditions14 } from './access-conditions';

const bytes = (hex: string) => Uint8Array.from(hex.match(/../g)!.map((x) => parseInt(x, 16)));
// Written by Access for rules made through FormatConditions.Add; the expected values are what Access reads back from them.
const THREE_14 = '01000300000000000000020000000100000002020300140506000100000031000000000000000000001405060000000000000000000100000000000000010000000302030024050600050000005b0041005d003c003000000000000000000000240506000000000000000000000000000000000001ff000004020300340506000100000035000100000036000000000000340506000000000000000000';
const THREE = '010000008000000003000000000000000200000000000000020000000100000002020300140506000100000000000000040000000a00000001000000030203002405060000000000000000000c0000000e00000001ff0000040203003405060031000000000000005b0041005d003c0030000000000000003500000036000000';
const FLAGS_14 = '010001000000000000000200000000ffffff0202030014050600010000003100000000000000000000140506000000000000000000';
const FOCUS = '0100000068000000010000000200000000000000000000000200000001000000020203001405060000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000';
const FIVE = '01000000780000000300000000000000020000000000000002000000010000000202030014050600000000000200000004000000060000000100000003020300240506000000000002000000080000000a000000010000000402030034050600310000000000000032000000000000003300000000000000';
const look = { enabled: true, bold: false, italic: false, underline: false };
const three = [
  { type: 0, operator: 2, a: '1', b: '', ...look, fore: 197122, back: 394516 },
  { type: 1, operator: 0, a: '[A]<0', b: '', ...look, fore: 197123, back: 394532 },
  { type: 0, operator: 0, a: '5', b: '6', ...look, bold: true, fore: 197124, back: 394548 },
];

describe('conditional formatting rules of an Access control', () => {
  it('ConditionalFormat14: every rule, its expressions, its look', () => {
    expect(readConditions14(bytes(THREE_14))).toEqual(three);
    expect(readConditions14(bytes(FLAGS_14))).toEqual([{ type: 0, operator: 2, a: '1', b: '', enabled: false, bold: true, italic: true, underline: true, fore: 197122, back: 394516 }]);
    expect(readConditions14(bytes('010000000000'))).toEqual([]);
  });
  it('ConditionalFormat: the same rules, three at most (the fourth and fifth of five are not in it)', () => {
    expect(readConditions(bytes(THREE))).toEqual(three);
    expect(readConditions(bytes(FOCUS))).toEqual([{ type: 2, operator: 0, a: '', b: '', ...look, fore: 197122, back: 394516 }]);
    expect(readConditions(bytes(FIVE))!.map((r) => r.a)).toEqual(['1', '2', '3']);
  });
  it('null, never an exception, for bytes that are not read to the last one', () => {
    for (const [hex, read] of [[THREE_14, readConditions14], [THREE, readConditions], [FOCUS, readConditions]] as const) {
      const b = bytes(hex);
      for (let n = 0; n < b.length; n++) expect(read(b.subarray(0, n))).toBeNull();
      for (let i = 0; i < b.length; i++) { const c = b.slice(); c[i] = 0xff; expect(() => read(c)).not.toThrow(); }
    }
    const dataBar = bytes(FLAGS_14); dataBar[6] = 3;   // a type this reader was not measured on
    const tooMany = bytes(FLAGS_14); tooMany[2] = 51;
    const longText = bytes(FLAGS_14); longText[26] = 0xff; longText[27] = 0xff; longText[28] = 0xff; longText[29] = 0x7f;
    expect([readConditions14(dataBar), readConditions14(tooMany), readConditions14(longText), readConditions14(bytes(THREE)), readConditions(bytes(THREE_14))]).toEqual([null, null, null, null, null]);
  });
});
