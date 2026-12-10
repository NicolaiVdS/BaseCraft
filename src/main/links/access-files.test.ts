// Attachment files as the Access database engine wrote them (study 1.6, 2026-12-07); the whole path on a real file: access-files.access.test.ts.
import { describe, expect, it } from 'vitest';
import { deflateSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import type { Column, Table } from 'mdb-reader';
import { ATTACHMENT_MAX_BYTES } from '../../shared/attachments';
import { SYSTEM_DDL } from '../db/file-format';
import { putAttachmentSet } from '../db/attachments';
import { calculatedTable, decodeAttachment, longValue, type PageReader } from './access-columns';
import { accessDesign } from './access';

const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
/** content: u32 headerLength, header (an extension in UTF-16), the file */
const content = (file: Buffer) => { const h = Buffer.concat([u32(0), Buffer.from('txt\0', 'utf16le')]); h.writeUInt32LE(h.length, 0); return Buffer.concat([h, file]); };
const wrap = (file: Buffer, flag: 0 | 1, declared?: number) => { const c = content(file); return Buffer.concat([u32(flag), u32(declared ?? c.length), flag ? deflateSync(c) : c]); };

describe('an attachment as FileData stores it', () => {
  const file = Buffer.from('hello attachment');
  it('reads a raw and a deflated one, an empty one too', () => {
    expect(decodeAttachment(wrap(file, 0))).toEqual(file);
    expect(decodeAttachment(wrap(file, 1))).toEqual(file);
    expect(decodeAttachment(wrap(Buffer.alloc(0), 0))).toEqual(Buffer.alloc(0));
    expect(decodeAttachment(wrap(Buffer.alloc(0), 1))).toEqual(Buffer.alloc(0));
  });
  it('is damaged, not guessed, when the wrapper is', () => {
    expect(decodeAttachment(Buffer.alloc(3))).toBeNull();
    expect(decodeAttachment(Buffer.concat([u32(7), u32(5), Buffer.alloc(9)]))).toBeNull(); // unknown flag
    expect(decodeAttachment(Buffer.concat([u32(1), u32(50), Buffer.from('not a deflate stream')]))).toBeNull();
    const c = content(file);
    expect(decodeAttachment(Buffer.concat([u32(0), u32(2), c]))).toBeNull(); // a length shorter than its own header
    expect(decodeAttachment(Buffer.concat([u32(0), u32(c.length), u32(500), Buffer.alloc(8)]))).toBeNull(); // a header longer than the content
    expect(decodeAttachment(wrap(file, 0, content(file).length + 1))).toBeNull(); // raw, shorter than its declared length: cut
    expect(decodeAttachment(wrap(file, 1, content(file).length + 1))).toBeNull(); // the same, deflated
  });
  it('is too large over 25 MB, by its length, and a stream that lies cannot fill the memory', () => {
    expect(decodeAttachment(Buffer.concat([u32(1), u32(26 * 1024 * 1024), Buffer.alloc(20)]))).toBe('tooLarge');
    const t0 = Date.now();
    const bomb = wrap(Buffer.alloc(100 * 1024 * 1024), 1, 100); // says 100 bytes, inflates to 100 MB
    expect(decodeAttachment(bomb)).toBeNull();
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(decodeAttachment(wrap(Buffer.alloc(ATTACHMENT_MAX_BYTES + 1), 0))).toBe('tooLarge');
  });
});

describe('a long value', () => {
  // findPageRow(n) gives the row n of this fake file
  const pages = (rows: Record<number, Buffer>): PageReader => ({ getPage: () => Buffer.alloc(0), findPageRow: (n: number) => { const r = rows[n]; if (!r) throw new Error('no row'); return r; } });
  const cell = (length: number, kind: number, at = 0) => { const b = Buffer.alloc(12); b.writeUInt32LE((length | (kind << 24)) >>> 0, 0); b.writeUInt32LE(at, 4); return b; };
  const chain = (data: Buffer, per = 4000, from = 100) => {
    const rows: Record<number, Buffer> = {};
    for (let i = 0, n = from; i < data.length; i += per, n++) rows[n] = Buffer.concat([u32(i + per < data.length ? n + 1 : 0), data.subarray(i, i + per)]);
    return rows;
  };
  it('is inline, in one page, or in many', () => {
    const data = Buffer.from('0123456789'.repeat(1000));
    expect(longValue(pages({}), Buffer.concat([cell(5, 0x80), Buffer.from('abcde')]), 100)).toEqual(Buffer.from('abcde'));
    expect(longValue(pages({ 9: data }), cell(10000, 0x40, 9), 1e6)).toEqual(data);
    expect(longValue(pages(chain(data)), cell(data.length, 0, 100), 1e6)).toEqual(data);
  });
  it('is read whole over 16 MiB (30 bits of length, not 24)', () => {
    const data = Buffer.alloc(17 * 1024 * 1024, 7);
    const t0 = Date.now();
    const got = longValue(pages(chain(data, 4092)), cell(data.length, 0, 100), 30e6);
    expect(Buffer.isBuffer(got) && got.equals(data)).toBe(true);
    expect(Date.now() - t0).toBeLessThan(3000);
  });
  it('is too large without being read, and damaged when its pages are', () => {
    expect(longValue(pages({}), cell(0x3fffffff, 0, 100), 26e6)).toBe('tooLarge'); // 1 GiB, nothing allocated
    const loop = { 100: Buffer.concat([u32(100), Buffer.alloc(10)]) };
    expect(longValue(pages(loop), cell(5000, 0, 100), 1e6)).toBeNull(); // a page that points at itself
    expect(longValue(pages({ 100: Buffer.concat([u32(0), Buffer.alloc(10)]) }), cell(5000, 0, 100), 1e6)).toBeNull(); // the chain ends short
    expect(longValue(pages({}), cell(5000, 0, 100), 1e6)).toBeNull(); // a missing page
    expect(longValue(pages({}), cell(5, 0xc0), 100)).toBeNull(); // not a kind
    expect(longValue(pages({}), Buffer.alloc(3), 100)).toBeNull();
  });
});

describe('the design of an Attachment column', () => {
  const col = (name: string, type: Column['type']) => ({ name, type, size: 4, fixedLength: true, nullable: true, autoLong: false, autoUUID: false }) as Column;
  const t = { name: 'T', rowCount: 0, columnCount: 2, getColumns: () => [col('Id', 'long'), col('Photo', 'complex')], getData: () => [] } as unknown as Table;
  const special = { calculated: new Map(), extended: new Set<string>(), hyperlink: new Set<string>(), ole: new Set<string>(), complex: new Map([['photo', { flatPage: 9, kind: 'attachment' as const }]]) };
  const table = calculatedTable(t, t, new Map(), { format: undefined }, special);
  it('is left out and named for a link, an Attachment field for an import', () => {
    expect(accessDesign(table).skipped).toEqual(['Photo']);
    const r = accessDesign(table, false, { files: true });
    expect(r.skipped).toEqual([]);
    expect(r.design.fields.map((f) => f.props.type)).toEqual(['number', 'attachment']);
  });
  it('an OLE Object column is left out for a link and an Attachment field for an import', () => {
    const o = { name: 'T', rowCount: 0, columnCount: 2, getColumns: () => [col('Id', 'long'), col('Pic', 'ole')], getData: () => [] } as unknown as Table;
    const withOle = calculatedTable(o, o, new Map(), { format: undefined }, { ...special, complex: new Map(), ole: new Set(['pic']) });
    expect(accessDesign(withOle).skipped).toEqual(['Pic']);
    expect(accessDesign(withOle, false, { files: true }).design.fields.map((f) => f.props.type)).toEqual(['number', 'attachment']);
  });
});

describe('the set of files of an imported cell', () => {
  it('keeps each file under a cleaned, distinct name, one after the other', () => {
    const db = new DatabaseSync(':memory:');
    for (const ddl of SYSTEM_DDL) db.exec(ddl);
    const f = (name: string) => ({ name, data: Buffer.from(name) });
    const set = putAttachmentSet(db, [f('a.txt'), f('a.txt'), f('..\\con.txt'), f('C:\\x\\y\\nul'), f('')]);
    expect(putAttachmentSet(db, [f('A.TXT')], set)).toBe(set);
    expect((db.prepare('SELECT name, type FROM bc_attachments WHERE set_id = ? ORDER BY id').all(set) as { name: string; type: string }[]).map((r) => r.name)).toEqual(['a.txt', 'a (2).txt', '_con.txt', '_nul', 'file', 'A (3).TXT']);
    expect(putAttachmentSet(db, [f('x')])).toBe(set + 1);
  });
});
