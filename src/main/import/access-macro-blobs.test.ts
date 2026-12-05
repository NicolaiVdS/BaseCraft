import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import MDBReader from 'mdb-reader';
import { describe, expect, it } from 'vitest';
import { parseAccessMacro } from '../../shared/access-macro';
import type { ExportManifest } from '../../shared/access-export';
import { readDesignBlobs } from './access-design-blobs';
import { macroBlobLines, readMacroBlobs } from './access-macro-blobs';

// Builds a macro blob the way Access lays it out (docs/analyse-access/form-blobs-macros.md).
interface TestRow { n?: number; index?: number; fields?: (string | null)[]; args?: (string | null)[] }
const HEAD_TAIL = Buffer.from('ffffffffffffffff00000200ffffffffffffffffffffffffffffffff0400330033000000', 'hex');
function blob(columns: number, rows: TestRow[], order: 'asis' | 'reverse' = 'asis'): Buffer {
  const parts: Buffer[] = [Buffer.alloc(4), HEAD_TAIL];
  parts[0]!.writeUInt32LE(columns);
  rows.forEach((r, i) => {
    const refs = [...(r.fields ?? [null, null, null, null]), ...(r.args ?? [])];
    while (refs.length < 14) refs.push(null);
    const strings = refs.map((s) => (s === null ? null : Buffer.from(s + '\0', 'utf16le')));
    const idx = strings.map((_, k) => k);
    if (order === 'reverse') idx.reverse();
    const where: number[] = Array(14).fill(0xffff);
    let at = 0;
    const body: Buffer[] = [];
    for (const k of idx) { const s = strings[k]; if (s) { where[k] = at; at += s.length; body.push(s); } }
    const head = Buffer.alloc(4 + 28 + 2);
    head.writeUInt16LE(r.n ?? 0, 0);
    head.writeUInt16LE(r.index ?? i + 1, 2);
    where.forEach((w, k) => head.writeUInt16LE(w, 4 + 2 * k));
    head.writeUInt16LE(at, 32);
    parts.push(head, ...body, Buffer.alloc(2));
  });
  return Buffer.concat(parts);
}
const BEEP = 4, MSGBOX = 22, OPEN_FORM = 23, RUN_SQL = 35, STOP = 45;
const fields = (macroName: string | null, condition: string | null, comment: string | null): (string | null)[] => [null, comment, condition, macroName];

describe('macroBlobLines', () => {
  it('writes the header and one block per row, arguments in order', () => {
    const lines = macroBlobLines(blob(14, [{ n: OPEN_FORM, args: ['Clients', '0', null, null, '-1', '3'] }]));
    expect(lines).toEqual(['Version =196611', 'ColumnsShown =14', 'Begin', '    Action ="OpenForm"', '    Argument ="Clients"', '    Argument ="0"',
      '    Argument =""', '    Argument =""', '    Argument ="-1"', '    Argument ="3"', 'End']);
  });
  it('every field of a row: name, condition, action, comment, then the arguments', () => {
    const lines = macroBlobLines(blob(8, [{ n: MSGBOX, fields: fields('Sub1', '[x]=1', 'a comment'), args: ['hello', '-1'] }]));
    expect(lines).toEqual(['Version =196611', 'ColumnsShown =8', 'Begin', '    MacroName ="Sub1"', '    Condition ="[x]=1"', '    Action ="MsgBox"',
      '    Comment ="a comment"', '    Argument ="hello"', '    Argument ="-1"', 'End']);
  });
  it('rows with no action: a condition, a comment, a sub-macro name', () => {
    const lines = macroBlobLines(blob(0, [{ fields: fields(null, '[x]=1', null) }, { fields: fields(null, '[y]=2', 'cc') }, { fields: fields('S', null, null) },
      { n: BEEP, fields: fields(null, '...', null) }]))!;
    expect(parseAccessMacro(lines.join('\n'))).toEqual([
      { condition: '[x]=1', args: [] }, { condition: '[y]=2', args: [], comment: 'cc' }, { macroName: 'S', args: [] }, { condition: '...', action: 'Beep', args: [] }]
      .map((r) => ({ macroName: undefined, condition: undefined, action: undefined, comment: undefined, ...r })));
  });
  it('a gap in the row numbers is empty rows when the blob holds its XML (Access does not store them)', () => {
    const xml = { index: 6, fields: fields(null, null, '_AXL:<Action Name="Beep"/>') };
    const lines = macroBlobLines(blob(14, [{ n: BEEP, index: 2 }, { n: STOP, index: 5 }, xml]))!;
    expect(lines.slice(2, 14)).toEqual(['Begin', 'End', 'Begin', '    Action ="Beep"', 'End', 'Begin', 'End', 'Begin', 'End', 'Begin', '    Action ="StopMacro"', 'End']);
  });
  it('the strings may be stored in any order', () => {
    const rows = [{ n: RUN_SQL, fields: fields('N', 'c', 'k'), args: ['Delete * from T', '-1'] }];
    expect(macroBlobLines(blob(14, rows, 'reverse'))).toEqual(macroBlobLines(blob(14, rows, 'asis')));
  });
  it('escapes as SaveAsText does, and keeps non-ASCII text', () => {
    const lines = macroBlobLines(blob(14, [{ n: MSGBOX, args: ['é ü \t tab \n nl', '€ "q" \\'] }]))!;
    expect(lines).toContain('    Argument ="é ü \\011 tab \\012 nl"');
    expect(lines).toContain('    Argument ="€ \\"q\\" \\\\"');
  });
  it('a long comment (the XML of the macro) is one line', () => {
    const xml = '_AXL:' + '<Action Name="Beep"/>'.repeat(500);
    const lines = macroBlobLines(blob(14, [{ fields: fields(null, null, xml) }]))!;
    expect(parseAccessMacro(lines.join('\n'))![0]!.comment).toBe(xml);
  });
  it('a macro with no row is the header alone', () => {
    expect(macroBlobLines(blob(3, []))).toEqual(['Version =196611', 'ColumnsShown =3']);
  });
});

describe('macroBlobLines: not understood gives null', () => {
  const ok = blob(14, [{ n: OPEN_FORM, fields: fields('N', 'c', 'k'), args: ['a', 'b'] }, { n: BEEP }]);
  it('the valid blob is understood', () => { expect(macroBlobLines(ok)).not.toBeNull(); });
  it('an action number Access does not give (0, 2, 10, 16, 18, 36, 39, 42, 50, 74, 75 and beyond 98)', () => {
    for (const n of [2, 10, 16, 18, 36, 39, 42, 50, 74, 75, 99, 1000, 0xffff]) expect(macroBlobLines(blob(14, [{ n }])), `action ${n}`).toBeNull();
  });
  it('the unused field in use, an argument on a row with no action', () => {
    expect(macroBlobLines(blob(14, [{ n: BEEP, fields: ['x', null, null, null] }]))).toBeNull();
    expect(macroBlobLines(blob(14, [{ args: ['x'] }]))).toBeNull();
  });
  it('row numbers that do not increase, or are zero', () => {
    expect(macroBlobLines(blob(14, [{ n: BEEP, index: 2 }, { n: BEEP, index: 2 }]))).toBeNull();
    expect(macroBlobLines(blob(14, [{ n: BEEP, index: 3 }, { n: BEEP, index: 1 }]))).toBeNull();
    expect(macroBlobLines(blob(14, [{ n: BEEP, index: 0 }]))).toBeNull();
  });
  it('bad header, too short, cut anywhere', () => {
    const bad = Buffer.from(ok); bad[8] = 0;
    expect(macroBlobLines(bad)).toBeNull();
    expect(macroBlobLines(Buffer.alloc(0))).toBeNull();
    expect(macroBlobLines(ok.subarray(0, 0x20))).toBeNull();
    const firstRow = blob(14, [{ n: OPEN_FORM, fields: fields('N', 'c', 'k'), args: ['a', 'b'] }]).length;   // a cut at the end of a row is a shorter macro
    for (let n = 0x29; n < ok.length; n++) if (n !== firstRow) expect(macroBlobLines(ok.subarray(0, n)), `cut at ${n}`).toBeNull();
    expect(macroBlobLines(Buffer.concat([ok, Buffer.from([1])]))).toBeNull();
    const huge = Buffer.from(ok); huge.writeUInt32LE(0x80000000, 0);
    expect(macroBlobLines(huge)).toBeNull();
  });
  it('strings that do not match their references', () => {
    const at = 0x28 + 4 + 2 * 4;   // the first argument slot of row 1
    const shifted = Buffer.from(ok); shifted.writeUInt16LE(2, at);   // reference into the middle of a string
    expect(macroBlobLines(shifted)).toBeNull();
    const dup = Buffer.from(ok); dup.writeUInt16LE(dup.readUInt16LE(at - 2), at);   // two references to one string
    expect(macroBlobLines(dup)).toBeNull();
    const far = Buffer.from(ok); far.writeUInt16LE(0x7000, at);
    expect(macroBlobLines(far)).toBeNull();
    const odd = Buffer.from(ok); odd.writeUInt16LE(odd.readUInt16LE(0x28 + 4 + 28) + 1, 0x28 + 4 + 28);   // an odd size
    expect(macroBlobLines(odd)).toBeNull();
  });
  it('never throws on random bytes', () => {
    let seed = 7;
    const next = (): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8) & 0xff;
    for (let i = 0; i < 300; i++) {
      const b = Buffer.from(ok);
      for (let k = 0; k < 4; k++) b[next() % b.length] = next();
      expect(() => macroBlobLines(b)).not.toThrow();
    }
  });
});

describe('the order of the arguments', () => {
  const DO_MENU_ITEM = 8, FIND_RECORD = 12;
  const args = (b: Buffer): string[] => macroBlobLines(b)!.filter((l) => l.includes('Argument')).map((l) => l.trim());
  it('is the order of the slots, each argument given a value of its own', () => {
    expect(args(blob(14, [{ n: FIND_RECORD, args: ['v1', 'v2', 'v3', 'v4', 'v5', 'v6', 'v7'] }]))).toEqual(
      ['Argument ="v1"', 'Argument ="v2"', 'Argument ="v3"', 'Argument ="v4"', 'Argument ="v5"', 'Argument ="v6"', 'Argument ="v7"']);
  });
  it('but for DoMenuItem, whose first argument is in the seventh slot (the three macros are as Access stored them)', () => {
    expect(args(blob(14, [{ n: DO_MENU_ITEM, args: ['v2', 'v3', 'v4', 'v5', null, null, 'v1'] }]))).toEqual(
      ['Argument ="v1"', 'Argument ="v2"', 'Argument ="v3"', 'Argument ="v4"', 'Argument ="v5"']);
    expect(args(blob(14, [{ n: DO_MENU_ITEM, args: [null, null, null, 'L'] }]))).toEqual(['Argument =""', 'Argument =""', 'Argument =""', 'Argument =""', 'Argument ="L"']);
    expect(args(blob(14, [{ n: DO_MENU_ITEM, args: [null, 'Mid'] }]))).toEqual(['Argument =""', 'Argument =""', 'Argument ="Mid"']);
    expect(macroBlobLines(blob(14, [{ n: DO_MENU_ITEM, args: ['a', null, null, null, 'x'] }]))).toBeNull();   // a slot the action does not use
  });
});

describe('limits of a macro blob', () => {
  it('a count of columns that is none, a row number over what a macro can hold', () => {
    const columns = blob(14, [{ n: BEEP }]);
    columns.writeUInt32LE(0x80000000, 0);
    expect(macroBlobLines(columns)).toBeNull();
    expect(macroBlobLines(blob(14, [{ n: BEEP, index: 9999 }]))).not.toBeNull();
    expect(macroBlobLines(blob(14, [{ n: BEEP, index: 10000 }]))).toBeNull();   // it would also be 20 000 lines of empty rows
    expect(macroBlobLines(blob(14, [{ n: BEEP, index: 65535 }]))).toBeNull();
  });
  it('an embedded OpenForm stored with fewer than six arguments gets its window mode, the ones between written empty', () => {
    expect(macroBlobLines(blob(14, [{ n: OPEN_FORM, args: ['F'] }]))!.slice(2)).toEqual(
      ['Begin', '    Action ="OpenForm"', '    Argument ="F"', '    Argument =""', '    Argument =""', '    Argument =""', '    Argument =""', '    Argument ="0"', 'End']);
  });
});

// Blobs as Access wrote them. The tracked Ventes-modifie.accdb holds no macro, so the bytes are here: the small fixture's macro (its text is
// in Ventes-complet.export), and two of Northwind's (Microsoft's sample database).
const VC_OPEN_REPORT = '00000000ffffffffffffffff00000200ffffffffffffffffffffffffffffffff04003300330000002e000100ffffffffffffffff00001600ffffffff1a00ffffffffffffffffffff1e00450043006f006d006d0061006e0064006500730000003200000030000000000000000200ffff0000fffffffffffffffffffffffffffffffffffffffffffffffffc015f00410058004c003a003c003f0078006d006c002000760065007200730069006f006e003d00220031002e0030002200200065006e0063006f00640069006e0067003d0022005500540046002d0031003600220020007300740061006e00640061006c006f006e0065003d0022006e006f0022003f003e000d000a003c00550073006500720049006e0074006500720066006100630065004d006100630072006f0020004d0069006e0069006d0075006d0043006c00690065006e007400440065007300690067006e00560065007200730069006f006e003d002200310034002e0030002e0030003000300030002e0030003000300030002200200078006d006c006e0073003d00220068007400740070003a002f002f0073006300680065006d00610073002e006d006900630072006f0073006f00660074002e0063006f006d002f006f00660066006900630065002f00610063006300650073007300730065007200760069006300650073002f0032003000300039002f00310031002f006100700070006c00690063006100740069006f006e0022003e003c00530074006100740065006d0065006e00740073003e003c0041006300740069006f006e0020004e0061006d0065003d0022004f00700065006e005200650070006f007200740022003e003c0041007200670075006d0065006e00740020000000000000000300ffff0000ffffffffffffffffffffffffffffffffffffffffffffffff0c015f00410058004c003a004e0061006d0065003d0022005200650070006f00720074004e0061006d00650022003e00450043006f006d006d0061006e006400650073003c002f0041007200670075006d0065006e0074003e003c0041007200670075006d0065006e00740020004e0061006d0065003d002200560069006500770022003e005000720069006e007400200050007200650076006900650077003c002f0041007200670075006d0065006e0074003e003c002f0041006300740069006f006e003e003c002f00530074006100740065006d0065006e00740073003e003c002f00550073006500720049006e0074006500720066006100630065004d006100630072006f003e0000000000';
const NW_DELETE_ALL_DATA = '0e000000ffffffffffffffff00000200ffffffffffffffffffffffffffffffff04003300330000002d000100ffffffff0000ffffffffffffffffffffffffffffffffffffffffffff8e0037003d004d007300670042006f0078002800220044006f00200079006f00750020007200650061006c006c0079002000770061006e007400200074006f002000640065006c00650074006500200061006c006c0020006400610074006100200069006e0020007400680065002000640061007400610062006100730065003f0022002c0032003600300029000000000023000300ffffffffffffffff00003200ffffffffffffffffffffffffffffffff3800440065006c0065007400650020002a002000660072006f006d0020005b0049006e0076006f0069006300650073005d0000002d0031000000000023000400ffffffffffffffff00003c00ffffffffffffffffffffffffffffffff4200440065006c0065007400650020002a002000660072006f006d0020005b004f0072006400650072002000440065007400610069006c0073005d0000002d0031000000000023000500ffffffffffffffff00002e00ffffffffffffffffffffffffffffffff3400440065006c0065007400650020002a002000660072006f006d0020005b004f00720064006500720073005d0000002d0031000000000023000600ffffffffffffffff00004e00ffffffffffffffffffffffffffffffff5400440065006c0065007400650020002a002000660072006f006d0020005b005000750072006300680061007300650020004f0072006400650072002000440065007400610069006c0073005d0000002d0031000000000023000700ffffffffffffffff00004000ffffffffffffffffffffffffffffffff4600440065006c0065007400650020002a002000660072006f006d0020005b005000750072006300680061007300650020004f00720064006500720073005d0000002d0031000000000023000800ffffffffffffffff00004e00ffffffffffffffffffffffffffffffff5400440065006c0065007400650020002a002000660072006f006d0020005b0049006e00760065006e0074006f007200790020005400720061006e00730061006300740069006f006e0073005d0000002d00310000000000';
const NW_CLOSE = '08000000ffffffffffffffff00000200ffffffffffffffffffffffffffffffff040033003300000006000100ffffffffffffffff0000ffff0600ffffffffffffffffffffffffffff0a002d0031000000300000000000';

const bytes = (hex: string): Buffer => Buffer.from(hex, 'hex');

// A storage table as Access keeps it: a root, a folder Scripts, its index (DirData) and one folder per macro holding a Blob.
function storage(macros: [name: string, folder: number, blob: Buffer | null][]): MDBReader {
  const dirData = Buffer.concat([Buffer.alloc(4), ...macros.map(([name, folder]) => {
    const n = Buffer.from(name, 'utf16le'), e = Buffer.alloc(2 + n.length + 4);
    e[0] = 4; e[1] = n.length + 4; n.copy(e, 2); e.writeUInt32LE(folder, 2 + n.length);
    return e;
  })]);
  const rows: Record<string, unknown>[] = [{ Id: 1, ParentId: 1, Name: 'MSysAccessStorage_ROOT', Lv: null }, { Id: 2, ParentId: 1, Name: 'Scripts', Lv: null },
    { Id: 3, ParentId: 2, Name: 'DirData', Lv: dirData }];
  macros.forEach(([, folder, data], i) => { rows.push({ Id: 10 + i, ParentId: 2, Name: String(folder), Lv: null }); if (data) rows.push({ Id: 100 + i, ParentId: 10 + i, Name: 'Blob', Lv: data }); });
  return { getTable: () => ({ getData: () => rows }) } as unknown as MDBReader;
}

describe('readMacroBlobs', () => {
  it('reads each macro: header with PublishOption, rows, the empty row kept; skips clipboard macros; null for a blob not understood', () => {
    const got = readMacroBlobs(storage([['Delete All Data', 1, bytes(NW_DELETE_ALL_DATA)], ['~TMPCLPMacro', 2, bytes(NW_CLOSE)], ['Broken', 3, Buffer.alloc(50)], ['Lost', 4, null]]));
    expect(got.map((m) => m.name)).toEqual(['Delete All Data', 'Broken', 'Lost']);
    expect(got[0]!.text!.split('\r\n').slice(0, 4)).toEqual(['Version =196611', 'PublishOption =1', 'ColumnsShown =14', 'Begin']);
    expect(got[0]!.text!.endsWith('End\r\n')).toBe(true);
    expect(got[1]!.text).toBeNull();
    expect(got[2]!.text).toBeNull();
    expect(got.map((m) => m.reason)).toEqual([undefined, 'fileNotRead', 'fileNotRead']); // the report then says the file did not give it, not that an export folder lacks it
  });
  it('a name is not a reason to leave a macro out, but Access\'s own temporary ones; a folder serves one name; the texts kept are capped', () => {
    const got = readMacroBlobs(storage([['MSysCheck', 1, bytes(NW_CLOSE)], ['A', 2, bytes(NW_CLOSE)], ['B', 2, bytes(NW_CLOSE)]]));
    expect(got.map((m) => [m.name, m.text === null])).toEqual([['MSysCheck', false], ['A', false], ['B', true]]);
    const capped = readMacroBlobs(storage([['A', 1, bytes(NW_CLOSE)], ['B', 2, bytes(NW_CLOSE)], ['C', 3, bytes(NW_CLOSE)]]), 100);
    expect(capped.map((m) => m.text === null)).toEqual([false, true, true]);   // the first text is over 100 units: the next ones are not read
  });
  it('a file with no storage table, or no macro, gives none', () => {
    expect(readMacroBlobs({ getTable: () => { throw new Error('no table'); } } as unknown as MDBReader)).toEqual([]);
    expect(readMacroBlobs(new MDBReader(readFileSync(join(__dirname, '../../../tests/fixtures/access/Ventes-modifie.accdb'))))).toEqual([]);
  });
});

describe('macroBlobLines and readMacroBlobs on blobs Access wrote', () => {
  it('a standalone macro with its XML: the rows are those of the export of the small fixture', () => {
    const exported = readFileSync(join(__dirname, '../../../tests/fixtures/access/Ventes-complet.export/macros/1.txt'), 'utf8');
    const lines = macroBlobLines(bytes(VC_OPEN_REPORT))!;
    expect(lines.slice(0, 2)).toEqual(['Version =196611', 'ColumnsShown =0']);
    expect(parseAccessMacro(lines.join('\n'))).toEqual(parseAccessMacro(exported));
  });
  it('a standalone macro keeps its empty row (Northwind, Delete All Data)', () => {
    const text = readMacroBlobs(storage([['Delete All Data', 1, bytes(NW_DELETE_ALL_DATA)]]))[0]!.text!;
    expect(text.split('\r\n').slice(3, 16)).toEqual(['Begin', '    Condition ="7=MsgBox(\\"Do you really want to delete all data in the database?\\",260)"',
      '    Action ="StopMacro"', 'End', 'Begin', 'End', 'Begin', '    Action ="RunSQL"', '    Argument ="Delete * from [Invoices]"', '    Argument ="-1"', 'End', 'Begin', '    Action ="RunSQL"']);
  });
  it('an embedded macro stored before Access 2010 has rows only', () => {
    expect(macroBlobLines(bytes(NW_CLOSE))).toEqual(['Version =196611', 'ColumnsShown =8', 'Begin', '    Action ="Close"', '    Argument ="-1"', '    Argument =""',
      '    Argument ="0"', 'End']);
  });
  it('an embedded macro with no XML is converted by Access: an OpenForm window mode that is no mode becomes 0', () => {
    const open = (mode: string | null): string[] => macroBlobLines(blob(14, [{ n: OPEN_FORM, args: ['F', '0', null, null, '-1', mode] }]))!;
    for (const mode of ['-1', '4', '10', null]) expect(open(mode).slice(-2)).toEqual(['    Argument ="0"', 'End']);
    for (const mode of ['0', '1', '2', '3']) expect(open(mode).slice(-2)).toEqual([`    Argument ="${mode}"`, 'End']);
    // not converted when the blob holds its XML
    const xml = { index: 2, fields: fields(null, null, '_AXL:<Action Name="OpenForm"/>') };
    expect(macroBlobLines(blob(14, [{ n: OPEN_FORM, args: ['F', '0', null, null, '-1', '-1'] }, xml]))!.slice(-5, -3)).toEqual(['    Argument ="-1"', 'End']);
  });
  it('an embedded macro keeps its empty rows, with or without XML, as SaveAsText writes them in the database itself', () => {
    const rows = [{ n: BEEP, index: 2 }, { n: STOP, index: 4 }];
    expect(macroBlobLines(blob(14, rows))!.filter((l) => l === 'Begin').length).toBe(4);
    const xml = { fields: fields(null, null, '_AXL:<Action Name="Beep"/>'), index: 5 };
    expect(macroBlobLines(blob(14, [...rows, xml]))!.filter((l) => l === 'Begin').length).toBe(5);
  });
});

// Research corpora (see the brief): skipped unless BLOB_CORPUS names the folder. For every `…EmMacro` block of Access's text and every
// standalone macro, the rows the import reads from the blob's text must be those it reads from Access's. `_AXL:` rows Access makes
// itself (a macro stored before Access 2010 has no XML in its blob) are counted apart.
const ROOT = process.env.BLOB_CORPUS ?? '';
const blocks = (text: string): string[][] => {
  const out: string[][] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)\w+EmMacro = Begin$/.exec(lines[i]!);
    if (!m) continue;
    const end = lines.findIndex((l, k) => k > i && l === `${m[1]}End`);
    out.push(lines.slice(i + 1, end));
    i = end;
  }
  return out;
};
// the export converts a macro stored before Access 2010: it adds the XML rows and drops the empty ones; neither is compared
const noAxl = (rows: ReturnType<typeof parseAccessMacro>) => rows?.filter((r) => !r.comment?.startsWith('_AXL:') &&
  !(r.macroName === undefined && r.condition === undefined && r.action === undefined && r.comment === undefined && r.args.length === 0));
describe.skipIf(!ROOT)('macros against the Access export (research corpora)', () => {
  const ids = ROOT ? readdirSync(ROOT, { withFileTypes: true }).filter((e) => e.isDirectory() && existsSync(join(ROOT, e.name, 'export', 'manifest.json'))).map((e) => e.name) : [];
  it.each(ids)('%s', (id) => {
    const dir = join(ROOT, id);
    const base = ['base.accdb', 'base.mdb'].map((f) => join(dir, f)).find(existsSync)!;
    const manifest = JSON.parse(readFileSync(join(dir, 'export', 'manifest.json'), 'utf8').replace(/^﻿/, '')) as ExportManifest;
    const r = new MDBReader(readFileSync(base));
    const designs = readDesignBlobs(r);
    let shown = 0, total = 0, identical = 0, identicalWithoutAxl = 0, missing = 0;
    for (const o of manifest.objects) {
      if (o.type !== 'form' && o.type !== 'report') continue;
      const mine = designs.find((d) => d.kind === o.type && d.name === o.name)?.text;
      const theirs = readFileSync(join(dir, 'export', o.file), 'utf8');
      const b = blocks(theirs), a = mine ? blocks(mine) : [];
      total += b.length;
      if (a.length !== b.length) { missing += b.length - Math.min(a.length, b.length); }
      b.forEach((block, i) => {
        if (!a[i]) return;
        const x = parseAccessMacro(a[i]!.join('\n')), y = parseAccessMacro(block.join('\n'));
        if (JSON.stringify(x) === JSON.stringify(y)) identical++;
        if (JSON.stringify(noAxl(x)) === JSON.stringify(noAxl(y))) identicalWithoutAxl++; else if (!existsSync(join(dir, 'PRIVATE')) && shown++ < 3) console.log(JSON.stringify(noAxl(x)) + '\n' + JSON.stringify(noAxl(y)));
      });
    }
    const standalone = readMacroBlobs(r);
    let sTotal = 0, sSame = 0;
    for (const o of manifest.objects) {
      if (o.type !== 'macro') continue;
      sTotal++;
      const mine = standalone.find((m) => m.name === o.name)?.text;
      if (mine && JSON.stringify(parseAccessMacro(mine)) === JSON.stringify(parseAccessMacro(readFileSync(join(dir, 'export', o.file), 'utf8')))) sSame++;
    }
    console.log(`${id}: embedded ${identical} of ${total} identical, ${identicalWithoutAxl} of ${total} identical apart from the _AXL rows Access makes itself, ${missing} not written; standalone ${sSame} of ${sTotal}`);
    expect(missing).toBe(0);
    expect(identicalWithoutAxl).toBe(total);
    expect(sSame).toBe(sTotal);
  });
});
