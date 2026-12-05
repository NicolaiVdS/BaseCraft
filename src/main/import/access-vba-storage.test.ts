// Unit tests of the VBA reader: decompression, the `dir` walk, the lock detection and the whole read, on bytes built here.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import MDBReader from 'mdb-reader';
import { codePageDecoder, decompressVba, decryptVbaData, isVbaProjectLocked, parseVbaDir, parseVbaProject, readVbaStorage, sourceOfModule } from './access-vba-storage';

const text = (s: string) => Buffer.from(s, 'latin1');
const header = (size: number, compressed: boolean) => { const h = ((size - 3) & 0xfff) | 0x3000 | (compressed ? 0x8000 : 0); return [h & 0xff, h >> 8]; };

/** A container of literal tokens only (a full chunk goes raw): valid whatever the text. */
function container(data: Buffer): Buffer {
  const out: number[] = [1];
  if (!data.length) return Buffer.from(out);
  for (let p = 0; p < data.length || p === 0; p += 4096) {
    const slice = data.subarray(p, p + 4096);
    if (slice.length === 4096) { out.push(...header(4098, false), ...slice); continue; }
    const body: number[] = [];
    for (let i = 0; i < slice.length; i += 8) { body.push(0); body.push(...slice.subarray(i, i + 8)); }
    out.push(...header(body.length + 2, true), ...body);
  }
  return Buffer.from(out);
}

describe('decompressVba', () => {
  it('reads literals and a copy token (offset 1, length 6)', () => {
    // flags 0b10 (literal, copy); after 1 byte the offset takes 4 bits: token = (offset-1) << 12 | (length-3)
    expect(decompressVba(Buffer.from([1, 0x03, 0xb0, 0x02, 0x61, 0x03, 0x00]))?.toString()).toBe('aaaaaaa');
  });
  it('widens the offset field as the chunk grows', () => {
    // 17 literals, then a copy of 4 bytes from 17 back: 5 offset bits at this point (difference 17 -> ceil(log2) = 5)
    const lits = text('abcdefghijklmnopq');
    const body = [0, ...lits.subarray(0, 8), 0, ...lits.subarray(8, 16), 0b10, lits[16]!];
    const token = ((17 - 1) << 11) | (4 - 3); // 5 offset bits, 11 length bits
    body.push(token & 0xff, token >> 8);
    const out = decompressVba(Buffer.from([1, ...header(body.length + 2, true), ...body]));
    expect(out?.toString()).toBe('abcdefghijklmnopqabcd');
  });
  it('copies a raw chunk of 4096 bytes and follows with the next chunk', () => {
    const data = Buffer.alloc(4100, 0x41);
    data.write('tail', 4096);
    expect(decompressVba(container(data))?.equals(data)).toBe(true);
  });
  it('gives an empty text for a bare signature byte', () => {
    expect(decompressVba(Buffer.from([1]))?.length).toBe(0);
  });
  it('starts at the given offset', () => {
    expect(decompressVba(Buffer.concat([Buffer.from([9, 9]), container(text('hi'))]), 2)?.toString()).toBe('hi');
  });
  it('refuses what is not a container', () => {
    expect(decompressVba(Buffer.from([2, 0x03, 0xb0]))).toBeNull(); // signature
    expect(decompressVba(Buffer.from([1, 0x03, 0xa0, 0, 0x61]))).toBeNull(); // chunk signature 0b010
    expect(decompressVba(Buffer.alloc(0))).toBeNull();
    expect(decompressVba(Buffer.from([1, 0x03]))).toBeNull(); // header cut
    expect(decompressVba(Buffer.from([1, 0x0a, 0xb0, 0, 0x61]))).toBeNull(); // chunk longer than the input
    expect(decompressVba(Buffer.from([1, ...header(10, false), 1, 2, 3, 4, 5, 6, 7, 8]))).toBeNull(); // raw chunk of the wrong size
    expect(decompressVba(Buffer.from([1, 0x03, 0xb0, 0x01, 0x02, 0x00]), 0)).toBeNull(); // copy token first: nothing to copy
    expect(decompressVba(Buffer.from([1, 0x03, 0xb0, 0x02, 0x61, 0x00, 0x10]))).toBeNull(); // offset 2 with 1 byte written
    expect(decompressVba(Buffer.from([1, 0x02, 0xb0, 0x02, 0x61, 0x00]))).toBeNull(); // copy token cut by the chunk end
    expect(decompressVba(container(text('abc')).subarray(0, 5))).toBeNull(); // truncated
  });
  it('never loops on a chunk of the smallest size and stops at the cap', () => {
    expect(decompressVba(Buffer.from([1, ...header(3, true), 0]))?.length).toBe(0);
    expect(decompressVba(container(Buffer.alloc(9000, 1)), 0, 8999)).toBeNull();
    expect(decompressVba(container(Buffer.alloc(9000, 1)), 0, 9000)?.length).toBe(9000);
  });
  it('a stream of a great many chunks of one byte each comes out whole, in one buffer the size of the text', () => {
    // 200 000 chunks (header, flag byte, one literal): a buffer kept per chunk would take 800 MB for these 800 KB
    const n = 200_000;
    const stream = Buffer.alloc(1 + 4 * n);
    stream[0] = 1;
    const [h0, h1] = header(4, true);
    for (let i = 0; i < n; i++) { const p = 1 + 4 * i; stream[p] = h0!; stream[p + 1] = h1!; stream[p + 2] = 0; stream[p + 3] = 0x41 + (i % 26); }
    const before = process.memoryUsage().arrayBuffers;
    const out = decompressVba(stream)!;
    expect(out.length).toBe(n);
    expect(out.subarray(0, 28).toString()).toBe('ABCDEFGHIJKLMNOPQRSTUVWXYZAB');
    expect(out[n - 1]).toBe(0x41 + ((n - 1) % 26));
    expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(64 * 1024 * 1024);
  });
  it('refuses a copy that would run over the 4096 bytes of its chunk', () => {
    const body: number[] = [];
    for (let i = 0; i < 4088; i += 8) body.push(0, 0x62, 0x62, 0x62, 0x62, 0x62, 0x62, 0x62, 0x62);
    body.push(0b100, 0x62, 0x62, 0x62); // 4091 bytes so far, then a copy of 9 (12 offset bits: offset 1, length 9)
    body.push(9 - 3, 0);
    expect(decompressVba(Buffer.from([1, ...header(body.length + 2, true), ...body]))).toBeNull();
  });
});

describe('parseVbaDir', () => {
  const rec = (id: number, data: Buffer | number[], size?: number) => {
    const d = Buffer.from(data);
    const h = Buffer.alloc(6);
    h.writeUInt16LE(id, 0);
    h.writeUInt32LE(size ?? d.length, 2);
    return Buffer.concat([h, d]);
  };
  const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const mod = (name: string, stream: string, offset: number, type: number) => [
    rec(0x19, text(name)), rec(0x47, Buffer.from(name, 'utf16le')), rec(0x1a, text(stream)), rec(0x32, Buffer.from(stream, 'utf16le')),
    rec(0x31, u32(offset)), rec(type, u32(0)), rec(0x2b, []),
  ];
  const dir = (...modules: Buffer[][]) => Buffer.concat([
    rec(0x01, u32(1)), rec(0x03, [0xe4, 0x04]), rec(0x04, text('P')),
    rec(0x09, u32(1), 4), Buffer.from([0x05, 0x00]), // PROJECTVERSION: size 4, 6 bytes of data
    rec(0x0c, text('c=1')), rec(0x3c, Buffer.from('c=1', 'utf16le')),
    rec(0x16, text('stdole')), rec(0x3e, Buffer.from('stdole', 'utf16le')), rec(0x33, text('*\\G{x}')),
    rec(0x2f, Buffer.alloc(12), 12), rec(0x30, Buffer.alloc(8), 8), // REFERENCECONTROL halves
    rec(0x0f, [modules.length, 0]), rec(0x13, [0xff, 0xff]),
    ...modules.flat(), rec(0x10, []),
  ]);
  it('walks the records, including the odd PROJECTVERSION, and lists the modules', () => {
    const d = parseVbaDir(dir(mod('Utilities', 'ABC', 1022, 0x21), mod('Form_X', 'DEF', 7, 0x22)));
    expect(d?.codePage).toBe(1252);
    expect(d?.modules).toEqual([
      { name: 'Utilities', stream: 'ABC', offset: 1022, type: 'procedural' },
      { name: 'Form_X', stream: 'DEF', offset: 7, type: 'class' },
    ]);
  });
  it('refuses records that do not fit or a module without offset', () => {
    expect(parseVbaDir(dir(mod('A', 'B', 1, 0x21)).subarray(0, 30))).toBeNull();
    expect(parseVbaDir(Buffer.concat([rec(0x19, text('A')), rec(0x2b, [])]))).toBeNull();
    expect(parseVbaDir(Buffer.from([1, 0, 255, 255, 255, 255]))).toBeNull(); // size over the end
  });
});

describe('parseVbaProject', () => {
  it('tells standalone modules from document modules', () => {
    const p = parseVbaProject('ID="{X}"\r\nModule=Utilities\r\nClass=Wrapper\r\nDocClass=Form_Sales Reports/&H00000000\r\nCMG="AA"\r\n\r\n[Workspace]\r\nModule=Hidden\r\n');
    expect([...p.standalone]).toEqual(['Utilities', 'Wrapper']);
    expect([...p.documents]).toEqual(['Form_Sales Reports']);
    expect(p.fields.get('CMG')).toBe('"AA"');
  });
});

/** The encryption of MS-OVBA 2.4.3.2, written from the specification (the inverse of what the reader does). */
function encrypt(data: number[], seed: number, projKey = 0x5a): string {
  const out = [seed, seed ^ 2, seed ^ projKey];
  let unenc1 = projKey;
  let enc1 = out[2]!;
  let enc2 = out[1]!;
  const put = (p: number) => { const e = p ^ ((enc2 + unenc1) & 0xff); out.push(e); enc2 = enc1; enc1 = e; unenc1 = p; };
  for (let i = 0; i < (seed & 6) >> 1; i++) put(0x77);
  for (const b of [data.length, 0, 0, 0, ...data]) put(b);
  return Buffer.from(out).toString('hex').toUpperCase();
}

const VISIBLE = encrypt([0xff], 0x11); // GC: project visible

describe('lock detection', () => {
  it('decrypts values written by Access (real bytes of two public databases: state 0)', () => {
    expect(decryptVbaData('B8BA166C1A6C1A6C1A6C1A')?.toString('hex')).toBe('00000000');
    expect(decryptVbaData('12104BA010A410A410A410A4')?.toString('hex')).toBe('00000000');
  });
  it('round-trips the specification algorithm for every seed', () => {
    for (let seed = 0; seed < 256; seed++) expect(decryptVbaData(encrypt([4, 0, 0, 0], seed))?.toString('hex')).toBe('04000000');
  });
  it('is locked for viewing only when the visibility state (GC) is not 0xFF (real files: password alone = CMG 4 + GC 0xFF)', () => {
    const cmg = `"${encrypt([4, 0, 0, 0], 0xb8)}"`;
    const field = (gc: number) => new Map([['CMG', cmg], ['DPB', '"00"'], ['GC', `"${encrypt([gc], 0x11)}"`]]);
    expect(isVbaProjectLocked(field(0xff))).toBe(false); // password, « Lock project for viewing » unchecked
    expect(isVbaProjectLocked(field(0))).toBe(true); // locked
    expect(isVbaProjectLocked(new Map([['CMG', cmg], ['GC', '"B8BA166C"']]))).toBe(true); // GC cannot be decrypted: not read
    expect(isVbaProjectLocked(new Map([['CMG', cmg], ['DPB', '"00"']]))).toBe(true); // password marker without a visibility field: fail safe
    expect(isVbaProjectLocked(new Map([['ID', '"{X}"']]))).toBe(false); // no protection field at all
    expect(isVbaProjectLocked(new Map())).toBe(false);
  });
});

describe('what SaveAsText leaves of a module', () => {
  it('drops the hidden attributes of the header and the final line ends', () => {
    const src = 'Attribute VB_Name = "Form_A"\r\nAttribute VB_Base = "0{X}"\r\nAttribute VB_GlobalNameSpace = False\r\nAttribute VB_TemplateDerived = False\r\nAttribute VB_Customizable = False\r\nOption Explicit\r\nAttribute Foo.VB_UserMemId = 0\r\nSub A()\r\nEnd Sub\r\n\r\n';
    expect(sourceOfModule(src)).toBe('Attribute VB_GlobalNameSpace = False\r\nOption Explicit\r\nAttribute Foo.VB_UserMemId = 0\r\nSub A()\r\nEnd Sub');
    expect(sourceOfModule(null)).toBeNull();
  });
  it('drops every final line end, and only those', () => {
    expect(sourceOfModule('A\r\n\r\n\r\n\r\n')).toBe('A');
    expect(sourceOfModule('A\r\n\r\nB')).toBe('A\r\n\r\nB');
    expect(sourceOfModule('A\r\n \r\n')).toBe('A\r\n ');   // a line of one space is not a line end
    expect(sourceOfModule('\r\n\r\n')).toBe('');
  });
  it('a source of line ends followed by one character costs no more than its length', () => {
    // 400 000 line ends then a letter: a pattern anchored at the end tries every run of them (minutes); counted from the end, nothing
    const src = '\r\n'.repeat(400_000) + 'x';
    const t = performance.now();
    expect(sourceOfModule(src)).toBe(src);
    expect(performance.now() - t).toBeLessThan(2000);
  });
});

describe('code pages', () => {
  it('decodes windows-1252 and refuses an unknown page', () => {
    expect(codePageDecoder(1252)?.(Buffer.from([0xe9]))).toBe('é');
    expect(codePageDecoder(99999)).toBeNull();
  });
});

describe('readVbaStorage', () => {
  type Row = { Id: number; ParentId: number; Name: string; Lv: Buffer | null };
  function reader(rows: Row[]): MDBReader { return { getTable: () => ({ getData: () => rows }) } as unknown as MDBReader; }
  const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const rec = (id: number, d: Buffer | number[]) => { const b = Buffer.from(d); const h = Buffer.alloc(6); h.writeUInt16LE(id); h.writeUInt32LE(b.length, 2); return Buffer.concat([h, b]); };
  const mod = (name: string, stream: string, type: number) => [rec(0x19, text(name)), rec(0x1a, text(stream)), rec(0x31, u32(0)), rec(type, u32(0)), rec(0x2b, [])];
  function project(cmg: string, sources: Record<string, string>, gc?: string) {
    const dir = Buffer.concat([rec(0x03, [0xe4, 0x04]), ...mod('Std', 'S1', 0x21), ...mod('Form_Nom Du Form', 'S2', 0x22), ...mod('Report_Etat', 'S3', 0x22), rec(0x10, [])]);
    const proj = `ID="{X}"\r\nModule=Std\r\nDocClass=Form_Nom Du Form/&H00000000\r\nDocClass=Report_Etat/&H00000000\r\nCMG="${cmg}"\r\nDPB="00"\r\nGC="${gc ?? VISIBLE}"\r\n\r\n[Workspace]\r\n`;
    const rows: Row[] = [
      { Id: 1, ParentId: 1, Name: 'MSysAccessStorage_ROOT', Lv: null },
      { Id: 2, ParentId: 1, Name: 'VBA', Lv: null }, { Id: 3, ParentId: 2, Name: 'VBAProject', Lv: null }, { Id: 4, ParentId: 3, Name: 'VBA', Lv: null },
      { Id: 5, ParentId: 3, Name: 'PROJECT', Lv: Buffer.from(proj, 'latin1') }, { Id: 6, ParentId: 4, Name: 'dir', Lv: container(dir) },
      ...Object.entries(sources).map(([n, s], i) => ({ Id: 10 + i, ParentId: 4, Name: n, Lv: container(text(s)) })),
    ];
    return reader(rows);
  }
  const sources = { S1: 'Attribute VB_Name = "Std"\r\nOption Explicit\r\n', S2: 'Attribute VB_Name = "Form_Nom Du Form"\r\nSub A()\r\nEnd Sub\r\n', S3: 'Option Explicit\r\n' };
  it('gives the modules and the code-behind of each design (case-insensitive link)', () => {
    const v = readVbaStorage(project('B8BA166C1A6C1A6C1A6C1A', sources));
    expect(v).toMatchObject({ locked: false, refused: null });
    expect(v.modules).toEqual([{ name: 'Std', text: 'Option Explicit' }]);
    expect(v.codeBehind('form', 'Nom Du Form')).toBe('Sub A()\r\nEnd Sub');
    expect(v.codeBehind('report', 'Etat')).toBe('Option Explicit');
    expect(v.codeBehind('form', 'Etat')).toBeNull();
    expect(v.codeBehind('form', 'Standard')).toBeNull();
  });
  it('matches a document module whose name holds a character Latin-1 and Windows-1252 code differently', () => {
    // « œ » is 0x9C and « ’ » is 0x92 in Windows-1252: the PROJECT stream and the `dir` stream both hold those bytes
    const cp1252 = (s: string) => Buffer.from([...s].map((c) => ({ 'œ': 0x9c, '’': 0x92 } as Record<string, number>)[c] ?? c.charCodeAt(0)));
    const name = 'Form_Fiche d’œuvre';
    const dir = Buffer.concat([rec(0x03, [0xe4, 0x04]), rec(0x19, cp1252(name)), rec(0x1a, text('S1')), rec(0x31, u32(0)), rec(0x22, u32(0)), rec(0x2b, []), rec(0x10, [])]);
    const proj = Buffer.concat([text('ID="{X}"\r\nDocClass='), cp1252(name), text('/&H00000000\r\nCMG="B8BA166C1A6C1A6C1A6C1A"\r\nGC="' + VISIBLE + '"\r\n')]);
    const v = readVbaStorage(reader([
      { Id: 1, ParentId: 1, Name: 'MSysAccessStorage_ROOT', Lv: null },
      { Id: 2, ParentId: 1, Name: 'VBA', Lv: null }, { Id: 3, ParentId: 2, Name: 'VBAProject', Lv: null }, { Id: 4, ParentId: 3, Name: 'VBA', Lv: null },
      { Id: 5, ParentId: 3, Name: 'PROJECT', Lv: proj }, { Id: 6, ParentId: 4, Name: 'dir', Lv: container(dir) },
      { Id: 7, ParentId: 4, Name: 'S1', Lv: container(text('Option Explicit\r\n')) },
    ]));
    expect(v.modules).toEqual([]); // not taken for a standalone module
    expect(v.codeBehind('form', 'Fiche d’œuvre')).toBe('Option Explicit');
  });
  it('reads no source from a protected project, and names its standalone modules without text', () => {
    for (const gc of [encrypt([0], 0x11), 'B8BA166C1A6C1A6C1A6C1B' /* damaged: counts as protected */]) {
      const v = readVbaStorage(project(encrypt([4, 0, 0, 0], 0xb8), sources, gc));
      expect(v).toMatchObject({ locked: true, refused: 'vbaProtected' });
      expect(v.modules).toEqual([{ name: 'Std', text: null, reason: 'vbaProtected' }]); // the import then says why the module was not read
      expect(v.codeNotRead('form', 'Nom Du Form')).toBe(false); // nothing is known of a form's code: one line of the report says it for the whole project
      expect(v.codeBehind('report', 'Etat')).toBeNull();
      expect(v.codeBehind('form', 'Nom Du Form')).toBeNull();
    }
  });
  it('a `dir` stream that is not understood: the standalone modules are named without text', () => {
    const v = readVbaStorage(reader([
      { Id: 1, ParentId: 1, Name: 'MSysAccessStorage_ROOT', Lv: null },
      { Id: 2, ParentId: 1, Name: 'VBA', Lv: null }, { Id: 3, ParentId: 2, Name: 'VBAProject', Lv: null }, { Id: 4, ParentId: 3, Name: 'VBA', Lv: null },
      { Id: 5, ParentId: 3, Name: 'PROJECT', Lv: text('Module=Std\r\nCMG="B8BA166C1A6C1A6C1A6C1A"\r\nGC="' + VISIBLE + '"\r\n') }, { Id: 6, ParentId: 4, Name: 'dir', Lv: Buffer.from([9, 9, 9]) },
    ]));
    expect(v).toMatchObject({ locked: false, refused: 'fileNotRead', modules: [{ name: 'Std', text: null, reason: 'fileNotRead' }] });
  });
  it('a document module whose stream is damaged gives no code, and is told from a form without code', () => {
    const v = readVbaStorage(project('B8BA166C1A6C1A6C1A6C1A', { S1: sources.S1, S3: sources.S3 }));
    expect(v.codeBehind('form', 'Nom Du Form')).toBeNull();     // its stream S2 is missing
    expect(v.codeNotRead('form', 'nom du form')).toBe(true);
    expect(v.codeBehind('report', 'Etat')).toBe('Option Explicit');
    expect(v.codeNotRead('report', 'Etat')).toBe(false);        // read
    expect(v.codeNotRead('form', 'Sans Code')).toBe(false);     // no module of that name
    expect(v.refused).toBeNull();
  });
  it('two document modules that differ by case alone give no code: the link is not sure', () => {
    const dir = Buffer.concat([rec(0x03, [0xe4, 0x04]), ...mod('Form_A', 'S1', 0x22), ...mod('Form_a', 'S2', 0x22), rec(0x10, [])]);
    const v = readVbaStorage(reader([
      { Id: 1, ParentId: 1, Name: 'MSysAccessStorage_ROOT', Lv: null },
      { Id: 2, ParentId: 1, Name: 'VBA', Lv: null }, { Id: 3, ParentId: 2, Name: 'VBAProject', Lv: null }, { Id: 4, ParentId: 3, Name: 'VBA', Lv: null },
      { Id: 5, ParentId: 3, Name: 'PROJECT', Lv: text('DocClass=Form_A/&H00000000\r\nDocClass=Form_a/&H00000000\r\nCMG="B8BA166C1A6C1A6C1A6C1A"\r\nGC="' + VISIBLE + '"\r\n') },
      { Id: 6, ParentId: 4, Name: 'dir', Lv: container(dir) },
      { Id: 7, ParentId: 4, Name: 'S1', Lv: container(text('Sub A()\r\n')) }, { Id: 8, ParentId: 4, Name: 'S2', Lv: container(text('Sub B()\r\n')) },
    ]));
    expect(v.codeBehind('form', 'A')).toBeNull();
    expect(v.codeNotRead('form', 'A')).toBe(true);
    expect(v.modules).toEqual([]);
  });
  it('each module is decompressed once, however often it is asked for', () => {
    const v = readVbaStorage(project('B8BA166C1A6C1A6C1A6C1A', sources));
    const first = v.codeBehind('form', 'Nom Du Form');
    for (let i = 0; i < 1000; i++) expect(v.codeBehind('form', 'nom du form')).toBe(first);
  });
  it('answers "not read" for a module without source (compiled only)', () => {
    const v = readVbaStorage(project('B8BA166C1A6C1A6C1A6C1A', { S1: '' }));
    expect(v.modules).toEqual([{ name: 'Std', text: '' }]); // an empty container is an empty text
    const noStream = readVbaStorage(project('B8BA166C1A6C1A6C1A6C1A', {}));
    expect(noStream.modules).toEqual([{ name: 'Std', text: null, reason: 'fileNotRead' }]);
    expect(noStream.codeBehind('form', 'Nom Du Form')).toBeNull();
  });
  describe('compiled files (ACCDE, MDE)', () => {
    // the real ACCDE: no `dir`, `__SRP_n` streams, a locked project (the module streams are still there)
    const files = (extra: Record<string, Buffer>, withDir: boolean) => {
      const dir = Buffer.concat([rec(0x03, [0xe4, 0x04]), rec(0x19, text('Std')), rec(0x1a, text('S1')), rec(0x31, u32(0)), rec(0x21, u32(0)), rec(0x2b, []), rec(0x10, [])]);
      const proj = 'ID="{X}"\r\nModule=Std\r\nCMG="B8BA166C1A6C1A6C1A6C1A"\r\nGC="' + VISIBLE + '"\r\n';
      return readVbaStorage(reader([
        { Id: 1, ParentId: 1, Name: 'MSysAccessStorage_ROOT', Lv: null },
        { Id: 2, ParentId: 1, Name: 'VBA', Lv: null }, { Id: 3, ParentId: 2, Name: 'VBAProject', Lv: null }, { Id: 4, ParentId: 3, Name: 'VBA', Lv: null },
        { Id: 5, ParentId: 3, Name: 'PROJECT', Lv: Buffer.from(proj, 'latin1') },
        ...(withDir ? [{ Id: 6, ParentId: 4, Name: 'dir', Lv: container(dir) }] : []),
        ...Object.entries(extra).map(([n, b], i) => ({ Id: 10 + i, ParentId: 4, Name: n, Lv: b })),
      ]));
    };
    it('says compiled for a project without dir that holds compiled __SRP streams', () => {
      const v = files({ S1: Buffer.from([1, 2, 3]), __SRP_0: Buffer.from([1, 2, 3]) }, false);
      expect(v.refused).toBe('compiled');
      expect(v.modules).toEqual([{ name: 'Std', text: null, reason: 'compiled' }]);
    });
    it('an empty source is not a compiled file', () => {
      const v = files({ S1: container(text('')) }, true);
      expect(v.refused).toBeNull();
      expect(v.modules).toEqual([{ name: 'Std', text: '' }]);
    });
    it('a damaged file stays "not read": a damaged source, a missing dir without compiled streams', () => {
      const damaged = files({ S1: Buffer.from([0x01, 0xff, 0xff, 0x00]) }, true);
      expect(damaged.refused).toBeNull();
      expect(damaged.modules).toEqual([{ name: 'Std', text: null, reason: 'fileNotRead' }]);
      const noDir = files({ S1: container(text('x')) }, false);
      expect(noDir.refused).toBe('fileNotRead');
    });
  });
  it('gives nothing for a file without VBA storage', () => {
    expect(readVbaStorage(reader([]))).toMatchObject({ modules: [], locked: false, refused: null });
    const fixture = path.join(__dirname, '../../../tests/fixtures/access/Ventes.accdb');
    const v = readVbaStorage(new MDBReader(fs.readFileSync(fixture)));
    expect(v.modules).toEqual([]);
    expect(v.codeBehind('form', 'Anything')).toBeNull();
  });
  const dirFixtures = path.join(__dirname, '../../../tests/fixtures/access');
  const oracle = JSON.parse(fs.readFileSync(path.join(dirFixtures, 'vba-protect-oracle.json'), 'utf8')) as Record<string, { lockedForViewing: boolean; modulesReadableInAccess: { name: string; lines: number }[] }>;
  for (const [file, want] of Object.entries(oracle).filter(([k]) => k.endsWith('.accdb'))) {
    it.skipIf(!fs.existsSync(path.join(dirFixtures, file)))(`real file ${file}: lock state and modules as Access shows them`, () => {
      const v = readVbaStorage(new MDBReader(fs.readFileSync(path.join(dirFixtures, file))));
      expect(v.locked).toBe(want.lockedForViewing);
      expect(v.modules.map((m) => ({ name: m.name, lines: m.text === null ? null : m.text.split(/\r?\n/).length }))).toEqual(
        want.lockedForViewing ? [{ name: 'Module1', lines: null }] : want.modulesReadableInAccess.map((m) => ({ name: m.name, lines: m.lines })));
    });
  }
});
