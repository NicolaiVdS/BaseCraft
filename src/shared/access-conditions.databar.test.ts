// Data bars as Access writes them (ConditionalFormat14, measured with hidden Access through FormatConditions.Add(acDatabar = 3)).
import { describe, expect, it } from 'vitest';
import { readConditions14 } from './access-conditions';
import { barFraction, dataBarsOf, readConditions, writeConditions, type FormatCondition } from './design/format-conditions';

const bytes = (hex: string) => Uint8Array.from(hex.match(/../g)!.map((h) => parseInt(h, 16)));
// shortest = number 20, longest = percent 90, Show Bar Only, colour red (255)
const BAR1 = '010001000000030000000000000001000000ff000000ffffff0002000000320030000200000039003000' + '01000000ff000000000100000002000000';
// shortest = percent 7, longest = number 8, not Show Bar Only, colour 0x563412
const BAR2 = '01000100000003000000000000000100000012345600ffffff00010000003700' + '0100000038000100000000000000000200000001000000';

describe('data bars in ConditionalFormat14', () => {
  it('reads the values, the limits, Show Bar Only and the colour', () => {
    const [a] = readConditions14(bytes(BAR1))!;
    expect(a).toMatchObject({ type: 3, a: '20', b: '90', fore: 255, bar: { showOnly: true, shortLimit: 1, longLimit: 2 } });
    const [b] = readConditions14(bytes(BAR2))!;
    expect(b).toMatchObject({ type: 3, a: '7', b: '8', fore: 0x563412, bar: { showOnly: false, shortLimit: 2, longLimit: 1 } });
  });
});

describe('data bars in the rules', () => {
  const bar: FormatCondition = { op: 'dataBar', a: '', b: '', fore: '#ff0000', bar: { only: true } };
  it('are stored and read back, and apply to no record as a rule', () => {
    expect(readConditions(writeConditions([bar]))).toEqual([bar]);
    expect(dataBarsOf(writeConditions([bar, { ...bar, enabled: false }]))).toHaveLength(1);
  });
  it('the bar is as long as the value stands between the lowest and the highest', () => {
    expect(barFraction(100, bar, null, null, 10, 100)).toBe(1);
    expect(barFraction(10, bar, null, null, 10, 100)).toBeCloseTo(0.05);
    expect(barFraction(55, bar, null, null, 10, 100)).toBeCloseTo(0.525);
    expect(barFraction(5, { ...bar, bar: { short: 'number' } }, 0, null, 0, 10)).toBeCloseTo(0.525);   // shortest 0, longest automatic (10)
    expect(barFraction(60, { ...bar, bar: { long: 'percent' } }, null, 50, 0, 100)).toBe(1);   // longest = 50 % of the way
  });
  it('edge cases: equal values give a full bar, negative values stay between the extremes, a limit beyond the data stays in range', () => {
    expect(barFraction(5, bar, null, null, 5, 5)).toBe(1);
    expect(barFraction(-5, bar, null, null, -10, 0)).toBeCloseTo(0.525);
    expect(barFraction(1000, { ...bar, bar: { long: 'number' } }, null, 50, 0, 100)).toBe(1);
    expect(barFraction(-1000, bar, null, null, 0, 100)).toBeCloseTo(0.05);
  });
});
