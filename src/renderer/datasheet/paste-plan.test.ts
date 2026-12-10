import { describe, expect, it } from 'vitest';
import { clipboardRows, copyHtml, copyText, parseClipboardHtml, parseClipboardText } from './clipboard-text';
import { changedByPaste, headerColumns, pasteInput, planPaste, plainNumber, type PasteField } from './paste-plan';

const NBSP = String.fromCharCode(0xa0), NNBSP = String.fromCharCode(0x202f), EURO = String.fromCharCode(0x20ac), MINUS = String.fromCharCode(0x2212);

describe('parseClipboardText (Excel, LibreOffice, Google Sheets)', () => {
  it('one row with its final line break is one row, not two', () => {
    expect(parseClipboardText('a\tb\tc\r\n')).toEqual([['a', 'b', 'c']]);
    expect(parseClipboardText('a\tb\tc\n')).toEqual([['a', 'b', 'c']]);
    expect(parseClipboardText('Renamed\r\n')).toEqual([['Renamed']]);
  });
  it('rows, columns, empty cells and empty lines', () => {
    expect(parseClipboardText('a\tb\r\nc\td')).toEqual([['a', 'b'], ['c', 'd']]);
    expect(parseClipboardText('a\t\tc\r\n\t\r\n')).toEqual([['a', '', 'c'], ['', '']]);
    expect(parseClipboardText('a\t')).toEqual([['a', '']]);
    expect(parseClipboardText('a\r\n\r\nb')).toEqual([['a'], [''], ['b']]);
    expect(parseClipboardText('')).toEqual([]);
    expect(parseClipboardText('a\rb\r')).toEqual([['a'], ['b']]);
  });
  it('quoted cells: line breaks, tabs and quotes inside', () => {
    expect(parseClipboardText('"l1\nl2"\tx\r\n')).toEqual([['l1\nl2', 'x']]);
    expect(parseClipboardText('"l1\r\nl2"\tx')).toEqual([['l1\nl2', 'x']]);
    expect(parseClipboardText('"say ""hi"""\t"a\tb"\r\n')).toEqual([['say "hi"', 'a\tb']]);
    expect(parseClipboardText('5" pipe\tx')).toEqual([['5" pipe', 'x']]);
    expect(parseClipboardText('"never closed')).toEqual([['never closed']]);
  });
});

describe('parseClipboardHtml (the clipboard has no plain text)', () => {
  it('a table from Excel or Sheets', () => {
    const html = '<html><body><table><tr><td>a</td><td x:num="5">5,0</td></tr><tr><td colspan=2>b &amp; c<br>d</td></tr></table></body></html>';
    expect(parseClipboardHtml(html)).toEqual([['a', '5,0'], ['b & c\nd', '']]);
    expect(parseClipboardHtml('<p>no table</p>')).toBeNull();
    expect(clipboardRows('', html)).toHaveLength(2);
    expect(clipboardRows('x\ty', html)).toEqual([['x', 'y']]);
  });
});

describe('copy', () => {
  const rows = [[{ text: '0012', kind: 'text' as const }, { text: '1' + NNBSP + '234,50 ' + EURO, kind: 'number' as const, raw: '1234.5' }, { text: 'a\nb"c' }]];
  it('text: quoted as the spreadsheets read it, with the names of the columns when asked', () => {
    expect(copyText(rows, ['A', 'B', 'C'])).toBe('A\tB\tC\n0012\t1' + NNBSP + '234,50 ' + EURO + '\t"a\nb""c"');
    expect(copyText(rows)).not.toContain('A\t');
  });
  it('html: text kept as text for Excel, numbers carry their value, breaks in the cell', () => {
    const h = copyHtml(rows, ['A', 'B', 'C']);
    expect(h).toContain('<th>A</th>');
    expect(h).toContain('mso-number-format:&quot;\\@&quot;">0012</td>');
    expect(h).toContain('x:num="1234.5"');
    expect(h).toContain('a<br style="mso-data-placement:same-cell">b&quot;c');
    expect(parseClipboardHtml(h)).toEqual([['A', 'B', 'C'], ['0012', '1' + NNBSP + '234,50 ' + EURO, 'a\nb"c']]);
  });
});

const fields: PasteField[] = [{ name: 'Id', caption: '' }, { name: 'Name', caption: 'Nom' }, { name: 'Code', caption: '' }, { name: 'Age', caption: '' }];
describe('headerColumns', () => {
  it('the first row holds the names (or captions): the fields by name', () => {
    expect(headerColumns([['code', 'Nom'], ['a', 'b']], fields)).toEqual([2, 1]);
    expect(headerColumns([['Name', '', 'Age'], ['a', 'b', 'c']], fields)).toEqual([1, -1, 3]);
  });
  it('not a header: a heading that is no field, a single row, a name twice', () => {
    expect(headerColumns([['Name', 'Zzz'], ['a', 'b']], fields)).toBeNull();
    expect(headerColumns([['Name', 'Code']], fields)).toBeNull();
    expect(headerColumns([['Name', 'Name'], ['a', 'b']], fields)).toBeNull();
    expect(headerColumns([['x', 'y'], ['a', 'b']], fields)).toBeNull();
  });
});

describe('planPaste', () => {
  const shown = [0, 1, 2, 3];
  const base = { mode: 'cells' as const, shown, count: 5 };
  it('rows over the records from the current cell, by position', () => {
    const p = planPaste([['a', 'b'], ['c', 'd']], fields, { ...base, col: 1, row: 1 });
    expect(p.ops).toEqual([{ row: 1, values: [[1, 'a'], [2, 'b']] }, { row: 2, values: [[1, 'c'], [2, 'd']] }]);
  });
  it('more rows than records: the rest are new records; the new record\'s row: all of them', () => {
    expect(planPaste([['a'], ['b'], ['c']], fields, { ...base, col: 1, row: 3 }).ops.map((o) => o.row)).toEqual([3, 4, null]);
    expect(planPaste([['a'], ['b']], fields, { ...base, col: 1, row: 5 }).ops.map((o) => o.row)).toEqual([null, null]);
  });
  it('columns past the last field are dropped; a hidden field is no column', () => {
    expect(planPaste([['a', 'b', 'c', 'd']], fields, { ...base, col: 2, row: 0 }).ops[0]!.values).toEqual([[2, 'a'], [3, 'b']]);
    expect(planPaste([['a', 'b']], fields, { ...base, shown: [0, 2, 3], col: 0, row: 0 }).ops[0]!.values).toEqual([[0, 'a'], [2, 'b']]);
  });
  it('Paste Append: every row a new record, from the first field', () => {
    const p = planPaste([['9', 'a'], ['8', 'b']], fields, { ...base, mode: 'append', col: 2, row: 1 });
    expect(p.ops).toEqual([{ row: null, values: [[0, '9'], [1, 'a']] }, { row: null, values: [[0, '8'], [1, 'b']] }]);
  });
  it('records copied with their names: matched by name, whatever the position', () => {
    const p = planPaste([['Code', 'Name'], ['x', 'Ann'], ['y', 'Bob']], fields, { ...base, col: 3, row: 5 });
    expect(p.byName).toBe(true);
    expect(p.ops).toEqual([{ row: null, values: [[2, 'x'], [1, 'Ann']] }, { row: null, values: [[2, 'y'], [1, 'Bob']] }]);
  });
  it('one value over several selected cells fills them (the saved records only)', () => {
    const p = planPaste([['z']], fields, { ...base, col: 1, row: 3, range: { cols: [1, 2], row: 3, rows: 4 } });
    expect(p.ops).toEqual([{ row: 3, values: [[1, 'z'], [2, 'z']] }, { row: 4, values: [[1, 'z'], [2, 'z']] }]);
  });
  it('a column of values over several records', () => {
    expect(planPaste([['1'], ['2'], ['3']], fields, { ...base, col: 3, row: 0 }).ops.map((o) => [o.row, o.values])).toEqual([[0, [[3, '1']]], [1, [[3, '2']]], [2, [[3, '3']]]]);
  });
});

describe('pasteInput', () => {
  it('Yes/No', () => {
    expect(pasteInput({ type: 'yesNo' }, 'TRUE')).toBe(true);
    expect(pasteInput({ type: 'yesNo' }, 'Oui')).toBe(true);
    expect(pasteInput({ type: 'yesNo' }, '-1')).toBe(true);
    expect(pasteInput({ type: 'yesNo' }, 'faux')).toBe(false);
    expect(pasteInput({ type: 'yesNo' }, '')).toBe(false);
    expect(pasteInput({ type: 'yesNo' }, 'maybe')).toBe('maybe');
  });
  it('a Lookup field: the text shown, else the stored value', () => {
    const lookup = new Map<string | number | null, string>([[1, 'Paris'], [2, 'Lyon'], [3, 'Nice']]);
    expect(pasteInput({ type: 'number', lookup }, 'lyon')).toBe(2);
    expect(pasteInput({ type: 'number', lookup }, '3')).toBe(3);
    expect(pasteInput({ type: 'number', lookup }, 'Rome')).toBe('Rome');
    expect(pasteInput({ type: 'number', lookup }, '')).toBeNull();
  });
  it('currency and numbers: the symbol, the grouping spaces, the minus sign and the parentheses', () => {
    expect(plainNumber('1' + NNBSP + '234,50' + NBSP + EURO)).toBe('1 234,50');
    expect(plainNumber('$1,234.50')).toBe('1,234.50');
    expect(plainNumber('(12,00 ' + EURO + ')')).toBe('-12,00');
    expect(plainNumber(MINUS + '5')).toBe('-5');
    expect(plainNumber('EUR 7')).toBe('7');
    expect(plainNumber('abc')).toBe('abc');
    expect(plainNumber(EURO)).toBe(EURO);
    expect(pasteInput({ type: 'currency' }, '10,50' + NBSP + EURO)).toBe('10,50');
    expect(pasteInput({ type: 'shortText' }, '0012 ' + EURO)).toBe('0012 ' + EURO);
  });
});

describe('changedByPaste: a row of a join, found changed by the paste itself', () => {
  const was = [1, 'Dupont', 'Lyon'];
  it('the parent field an earlier row of the paste wrote is not another user changing it', () => {
    expect(changedByPaste([1, 'Mart', 'Lyon'], was, new Map([[1, 'Mart']]))).toBe(true);
  });
  it('a change by another user is one in a field the paste did not write, or to another value', () => {
    expect(changedByPaste([1, 'Dupont', 'Paris'], was, new Map([[1, 'Mart']]))).toBe(false);
    expect(changedByPaste([1, 'Autre', 'Lyon'], was, new Map([[1, 'Mart']]))).toBe(false);
    expect(changedByPaste([1, 'Mart', 'Paris'], was, new Map([[1, 'Mart']]))).toBe(false);
    expect(changedByPaste([1, 'Mart', 'Lyon'], was, new Map())).toBe(false);
  });
});
