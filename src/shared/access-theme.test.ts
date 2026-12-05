import fs from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { convertAccessDesign } from './access-design';
import { accessThemeColor, accessThemed, type AccessTheme } from './access-theme';
import { flattenControls } from './design/model';

// What Access 16 itself gave (object model) for every theme colour index with many tints and shades, on a label of a new form in a
// new blank database: rows [index, tint, shade, colour]. Made by docs/analyse-access/tools/form-blobs/theme-tint-oracle.ps1.
const oracle = JSON.parse(fs.readFileSync(join(__dirname, '../../tests/fixtures/access/theme-tint-oracle.json'), 'utf8')) as { rows: [number, number, number, number][]; extra: string[] };
const channels = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255];
const hexOf = (v: number) => channels(v).map((c) => c.toString(16).padStart(2, '0')).join('');
const base = new Map(oracle.rows.filter(([, t, s]) => t === 100 && s === 100).map(([i, , , v]) => [i, hexOf(v)]));
const apart = (a: number, b: number) => Math.max(...channels(a).map((c, k) => Math.abs(c - channels(b)[k]!)));

describe('accessThemeColor', () => {
  it("gives Access's own colour for every measured index, tint and shade, to 1 on a channel", () => {
    expect(oracle.rows).toHaveLength(696);
    expect(base.size).toBe(12);
    const gaps = oracle.rows.map(([i, t, s, v]) => apart(accessThemeColor(base.get(i)!, t, s)!, v));
    expect(Math.max(...gaps)).toBe(1);
    expect(gaps.filter((g) => g === 0).length).toBe(651);
  });
  it('the shade does not count when there is a tint', () => {
    const both = oracle.rows.filter(([, t, s]) => t !== 100 && s !== 100);
    expect(both).toHaveLength(96);
    for (const [i, t, s] of both) expect(accessThemeColor(base.get(i)!, t, s)).toBe(accessThemeColor(base.get(i)!, t, 100));
  });
  it('the back and border colours follow the same rule as the fore colour', () => {
    const lines = oracle.extra.map((e) => /^(Back|Border) (\d+) (\S+) (\S+) (\d+)$/.exec(e)).filter((m) => m !== null);
    expect(lines).toHaveLength(30);
    for (const m of lines) expect(apart(accessThemeColor(base.get(Number(m[2]))!, Number(m[3]), Number(m[4]))!, Number(m[5]))).toBeLessThanOrEqual(1);
  });
  it("the greys of Access's colour picker are Access's own values", () => {
    expect(accessThemeColor('000000', 50)).toBe(0x7f7f7f);        // text 1, lighter 50%
    expect(accessThemeColor('000000', 75)).toBe(0x404040);        // text 1, lighter 25%
    expect(accessThemeColor('ffffff', 100, 50)).toBe(0x7f7f7f);   // background 1, darker 50%
    expect(accessThemeColor('ffffff', 100, 95)).toBe(0xf2f2f2);   // background 1, darker 5%
  });
  it('no tint and no shade is the colour itself; white and black are the ends', () => {
    expect(accessThemeColor('4472c4')).toBe(0xc47244);
    expect(accessThemeColor('4472C4', 0, 100)).toBe(0xffffff);
    expect(accessThemeColor('4472c4', 100, 0)).toBe(0);
  });
  it('refuses what is not a colour, a tint or a shade', () => {
    for (const hex of ['', '#4472c4', '4472c', '4472c4ff', 'zzzzzz']) expect(accessThemeColor(hex)).toBeNull();
    for (const n of [-1, 100.5, NaN, Infinity]) { expect(accessThemeColor('4472c4', n, 100)).toBeNull(); expect(accessThemeColor('4472c4', 100, n)).toBeNull(); }
  });
});

const THEME: AccessTheme = { fonts: ['Georgia', 'Verdana'], colors: ['000000', 'ffffff', '0e2841', 'e8e8e8', '156082', 'e97132', '196b24', '0f9ed5', 'a02b93', '4ea72e', '467886', '96607d'] };
const from = (props: Record<string, number | string>) => (n: string) => props[n];

describe('accessThemed', () => {
  it('a font linked to the theme is the headings or the body font', () => {
    expect(accessThemed(THEME, 'FontName', from({ ThemeFontIndex: 0, FontName: 'Arial' }))).toBe('Georgia');
    expect(accessThemed(THEME, 'FontName', from({ ThemeFontIndex: 1 }))).toBe('Verdana');
    for (const i of [-1, 2, 0.5, '1']) expect(accessThemed(THEME, 'FontName', from({ ThemeFontIndex: i, FontName: 'Arial' }))).toBeUndefined();
    expect(accessThemed(THEME, 'FontName', from({ FontName: 'Arial' }))).toBeUndefined();
  });
  it('a colour linked to the theme is the theme colour with its own tint and shade', () => {
    expect(accessThemed(THEME, 'ForeColor', from({ ForeThemeColorIndex: 4, ForeColor: 255 }))).toBe(0x826015);
    expect(accessThemed(THEME, 'BackColor', from({ BackThemeColorIndex: 0, BackTint: 75, ForeTint: 10 }))).toBe(0x404040);
    expect(accessThemed(THEME, 'BorderColor', from({ BorderThemeColorIndex: 1, BorderShade: 50 }))).toBe(0x7f7f7f);
    expect(accessThemed(THEME, 'GridlineColor', from({ GridlineThemeColorIndex: 11 }))).toBe(0x7d6096);
  });
  it('not linked, or a link this does not read: nothing, the stored value stays', () => {
    for (const i of [-1, 12, 1.5, '4']) expect(accessThemed(THEME, 'ForeColor', from({ ForeThemeColorIndex: i }))).toBeUndefined();
    expect(accessThemed(THEME, 'ForeColor', from({ ForeColor: 255 }))).toBeUndefined();
    expect(accessThemed(THEME, 'ForeColor', from({ ForeThemeColorIndex: 4, ForeTint: 'x' }))).toBeUndefined();
    expect(accessThemed(THEME, 'ForeColor', from({ ForeThemeColorIndex: 4, ForeShade: 150 }))).toBeUndefined();
    expect(accessThemed(THEME, 'Caption', from({ ThemeFontIndex: 1, ForeThemeColorIndex: 4 }))).toBeUndefined();
    expect(accessThemed({ fonts: ['a', 'b'], colors: ['zz'] }, 'ForeColor', from({ ForeThemeColorIndex: 0 }))).toBeUndefined();
  });
});

describe('convertAccessDesign with the theme of the database', () => {
  const block = (lines: string[]) => `    Begin TextBox\n${lines.map((l) => `     ${l}\n`).join('')}    End`;
  // the form's default text box is linked to the body font and to text 1 lightened; T1 inherits both, T2 says its own, T3 keeps a link with a stale stored font
  const text = `Begin Form\n Begin\n  Begin TextBox\n   FontName ="Aptos"\n   ThemeFontIndex =1\n   ForeColor =4210752\n   ForeThemeColorIndex =0\n   ForeTint =75.0\n  End\n  Begin Section\n   Height =2000\n   BackColor =15921906\n   BackThemeColorIndex =1\n   BackShade =95.0\n   Begin\n`
    + [block(['Name ="T1"', 'Left =100', 'Top =100', 'Width =1000', 'Height =300']),
      block(['Name ="T2"', 'Left =100', 'Top =500', 'Width =1000', 'Height =300', 'FontName ="Courier New"', 'ThemeFontIndex =-1', 'ForeColor =255', 'ForeThemeColorIndex =-1']),
      block(['Name ="T3"', 'Left =100', 'Top =900', 'Width =1000', 'Height =300', 'FontName ="Tahoma"', 'ThemeFontIndex =0', 'BorderColor =255', 'BorderThemeColorIndex =4'])].join('\n')
    + '\n   End\n  End\n End\nEnd\n';
  const props = (theme?: AccessTheme | null) => {
    const { doc, ignored } = convertAccessDesign(text, 'form', { theme });
    const of = (n: string) => doc.sections.flatMap((s) => flattenControls(s.controls)).find((c) => c.name === n)!.props;
    return { T1: of('T1'), T2: of('T2'), T3: of('T3'), section: doc.sections.find((s) => s.kind === 'detail')!.props, ignored };
  };
  it("a linked font or colour is the theme's, an unlinked one is the stored one", () => {
    const p = props(THEME);
    expect(p.T1).toMatchObject({ FontName: 'Verdana', ForeColor: '#404040' });
    expect(p.T2).toMatchObject({ FontName: 'Courier New', ForeColor: '#ff0000' });
    expect(p.T3).toMatchObject({ FontName: 'Georgia', ForeColor: '#404040', BorderColor: '#156082' });
    expect(p.section).toMatchObject({ BackColor: '#f2f2f2' });
    expect([...p.ignored.keys()]).toEqual([]);
  });
  it('without a theme the stored values are carried, as before', () => {
    for (const p of [props(), props(null)]) {
      expect(p.T1).toMatchObject({ FontName: 'Aptos', ForeColor: '#404040' });
      expect(p.T3).toMatchObject({ FontName: 'Tahoma', BorderColor: '#ff0000' });
      expect(p.section).toMatchObject({ BackColor: '#f2f2f2' });
    }
  });
});
