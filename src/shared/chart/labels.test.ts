import { describe, expect, it } from 'vitest';
import { clipText, fitCategoryLabels, numberText, percentText, textWidth, tickText, valueText, wrapText } from './labels';

const en = { locale: 'en-US', lang: 'en' as const };
const fr = { locale: 'fr-FR', lang: 'fr' as const };
const sp = (s: string) => s.replace(/[  ]/g, ' ');   // the region's narrow no-break spaces, as plain ones

describe('values as the field or the property formats them (charts-03)', () => {
  it('a number nobody formatted: grouped, two decimals at most, in the region', () => {
    expect(numberText(2077480.3267, '', undefined, en)).toBe('2,077,480.33');
    expect(sp(numberText(2077480.3267, '', undefined, fr))).toBe('2 077 480,33');
    expect(numberText(100.5, '', undefined, en)).toBe('100.5');
  });
  it('the property format wins over the field format; a currency field has its currency', () => {
    expect(numberText(1234.5, '$#,##0', { type: 'currency' }, en)).toBe('$1,235');
    expect(numberText(1234.5, '', { type: 'number', format: '0.000' }, en)).toBe('1234.500');
    expect(numberText(3, '', { type: 'number', decimalPlaces: 2 }, en)).toBe('3.00');
    expect(sp(numberText(1234.5, '', { type: 'currency' }, fr))).toMatch(/^1 234,50\s?€$/);
  });
  it('a format that writes no digit is no format', () => {
    expect(numberText(1500, 'texte', undefined, en)).toBe('1,500');
    expect(tickText(1500, 1, 'abc', en)).toBe('1,500');
  });
  it('ticks: units divide, the region writes them', () => {
    expect(tickText(2500, 1000, '', en)).toBe('2.5');
    expect(tickText(1500, 1, '', en)).toBe('1,500');
    expect(tickText(0.30000000000000004, 1, '', en)).toBe('0.3');
  });
  it('dates (charts-05): a short date in the region, the time only when there is one', () => {
    const d = { type: 'dateTime' as const };
    expect(valueText('2026-01-15 00:00:00', d, en)).toBe('01/15/2026');
    expect(valueText('2026-01-15 00:00:00', d, fr)).toBe('15/01/2026');
    expect(sp(valueText('2026-02-20 14:30:00', d, fr))).toBe('20/02/2026 14:30:00');
    expect(valueText('2026-01-15 00:00:00', { type: 'dateTime', format: 'yyyy-mm-dd' }, en)).toBe('2026-01-15');
  });
});

describe('percent of a slice (charts-09)', () => {
  it('whole when it reads as such, decimals for a small slice, 0 only for a true zero', () => {
    expect(percentText(52.3, en)).toBe('52%');
    expect(percentText(0.3, en)).toBe('0.3%');
    expect(percentText(0.04, en)).toBe('0.04%');
    expect(percentText(0, en)).toBe('0%');
    expect(percentText(0.001, en)).toBe('<0.01%');
    expect(percentText(0.3, fr)).toBe('0,3%');
  });
});

describe('text fitting', () => {
  it('measures widths with narrow and wide letters', () => {
    expect(textWidth('iii', 10)).toBeLessThan(textWidth('MMM', 10));
    expect(textWidth('日本', 10)).toBeGreaterThan(textWidth('ab', 10));
  });
  it('wraps at spaces, cuts a long word, ends an overlong text with an ellipsis', () => {
    expect(wrapText('Produit numero 12', 60, 10)).toEqual(['Produit', 'numero 12']);
    expect(wrapText('Supercalifragilisticexpialidocious', 60, 10, 5).length).toBeGreaterThan(1);
    const l = wrapText('un deux trois quatre cinq six sept huit neuf dix', 40, 10, 2);
    expect(l).toHaveLength(2);
    expect(l[1]).toMatch(/…$/);
    expect(clipText('abcdefghijklmnop', 30, 10)).toMatch(/…$/);
  });
});

describe('category names under an axis (charts-02): none is hidden without a word', () => {
  const names = Array.from({ length: 12 }, (_, i) => `Produit numero ${i + 1}`);
  const base = { size: 10, across: 220, vertical: false };
  it('all of them, level, when they fit', () => {
    expect(fitCategoryLabels(['A', 'B', 'C'], { ...base, room: 300 })).toMatchObject({ rotate: 0, interval: 0 });
  });
  it('wrapped at spaces when the width is short but the room under the axis allows', () => {
    const f = fitCategoryLabels(names, { ...base, room: 640 });
    expect(f.interval).toBe(0);
    expect(f.texts.every((t, i) => t.replace(/\n/g, ' ') === names[i])).toBe(true);
  });
  it('turned when wrapping is not enough, still all of them', () => {
    const f = fitCategoryLabels(names, { ...base, room: 330 });
    expect(f.interval).toBe(0);
    expect([45, 90]).toContain(f.rotate);
  });
  it('one in k, regularly, when even turned they overlap (the others stay in the tooltip)', () => {
    const many = Array.from({ length: 80 }, (_, i) => `Client ${i + 1}`);
    const f = fitCategoryLabels(many, { ...base, room: 400 });
    expect(f.interval).toBeGreaterThan(0);
    expect(Math.ceil(80 / (f.interval + 1))).toBeGreaterThan(5);   // a regular choice, not three names
  });
  it('beside a vertical axis (bars): never turned; one in k only when the height is short', () => {
    expect(fitCategoryLabels(names, { size: 10, room: 400, across: 400, vertical: true })).toMatchObject({ rotate: 0, interval: 0 });
    expect(fitCategoryLabels(names, { size: 10, room: 80, across: 400, vertical: true }).interval).toBeGreaterThan(0);
  });
  it('never throws on nothing, tiny rooms or empty names', () => {
    for (const room of [0, 1, 20]) { fitCategoryLabels([], { ...base, room }); fitCategoryLabels(['', ''], { ...base, room, across: 0 }); }
  });
});
