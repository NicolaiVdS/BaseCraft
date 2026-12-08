import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { RowCap, capped, readAll, sizeOf } from './read-cap';
import { inHalves } from '../../web/transport';

describe('the size of an answer, counted where the rows are read', () => {
  it('weighs strings, binary and nested values, and stops counting past the limit', () => {
    expect(sizeOf(['abc', new Uint8Array(10), { a: 'xy' }])).toBeGreaterThan(15);
    expect(sizeOf('x'.repeat(1000), 100)).toBeGreaterThan(100);
  });
  it('a page of tiny rows then rows of 40 KB is refused as soon as the cap is passed, a single row never is', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE T (id INTEGER PRIMARY KEY, txt TEXT)');
    const ins = db.prepare('INSERT INTO T (txt) VALUES (?)');
    for (let i = 0; i < 400; i++) ins.run('t');
    for (let i = 0; i < 400; i++) ins.run('y'.repeat(40_000));
    const read = (offset: number, limit: number, cap: number) => { const s = db.prepare('SELECT id, txt FROM T LIMIT ? OFFSET ?'); s.setReturnArrays(true); return readAll(s, [limit, offset], new RowCap(cap)); };
    expect(read(0, 400, 1e6)).toHaveLength(400); // the tiny ones
    expect(() => read(0, 800, 4e6)).toThrow('bc:tooLarge'); // 16 MB of memos against a cap of 4 MB
    expect(read(500, 1, 100)).toHaveLength(1); // one row alone, over the cap
    expect(() => read(500, 2, 100)).toThrow('bc:tooLarge');
  });
  it('a page of a query or a server is checked once it is made', () => {
    expect(() => capped(10, { rows: ['x'.repeat(20), 'y'.repeat(20)] })).toThrow('bc:tooLarge');
    expect(capped(10, { rows: ['x'.repeat(20)] }).rows).toHaveLength(1);
    expect(capped(undefined, { rows: ['x'.repeat(20), 'y'] }).rows).toHaveLength(2);
  });
});

describe('the browser asks a page again in halves', () => {
  it('joins the halves into the page it asked for, down to one row', async () => {
    const all = Array.from({ length: 37 }, (_, i) => ({ rowid: i + 1, values: [i] }));
    const calls: number[] = [];
    const send = async (_ch: string, args: unknown[]) => {
      const r = args[1] as { offset: number; limit: number };
      calls.push(r.limit);
      if (r.limit > 3) throw new Error('bc:tooLarge');
      return { rows: all.slice(r.offset, r.offset + r.limit), total: 37 };
    };
    const got = (await inHalves(send, 'rowsPage', ['T', { offset: 5, limit: 30 }])) as { rows: unknown[]; total: number };
    expect(got.rows).toEqual(all.slice(5, 35));
    expect(got.total).toBe(37);
    const one = async () => { throw new Error('bc:tooLarge'); };
    await expect(inHalves(one, 'rowsPage', ['T', { offset: 0, limit: 1 }])).rejects.toThrow('bc:tooLarge');
    await expect(inHalves(async () => { throw new Error('bc:notFound'); }, 'rowsPage', ['T', { offset: 0, limit: 8 }])).rejects.toThrow('bc:notFound');
  });
  it('pictures too: the first files of many records, the shared pictures of a form', async () => {
    const ids = Array.from({ length: 11 }, (_, i) => i + 1), names = ids.map((i) => `p${i}`);
    const few = (l: unknown[]) => { if (l.length > 3) throw new Error('bc:tooLarge'); };
    const faces = async (_ch: string, a: unknown[]) => { const l = a[2] as number[]; few(l); return l.map((i) => (i % 4 ? { name: `f${i}` } : null)); };
    expect(await inHalves(faces, 'attFaces', ['T', 'Photos', ids])).toEqual(ids.map((i) => (i % 4 ? { name: `f${i}` } : null)));
    const pictures = async (_ch: string, a: unknown[]) => { const l = a[0] as string[]; few(l); return Object.fromEntries(l.filter((n) => n !== 'p5').map((n) => [n, `data:${n}`])); };
    expect(await inHalves(pictures, 'resourcesGet', [names])).toEqual(Object.fromEntries(names.filter((n) => n !== 'p5').map((n) => [n, `data:${n}`])));
    await expect(inHalves(async () => { throw new Error('bc:tooLarge'); }, 'resourcesGet', [['p1']])).rejects.toThrow('bc:tooLarge');
  });
});
