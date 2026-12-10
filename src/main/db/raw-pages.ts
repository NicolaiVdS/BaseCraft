// A small reader of the pages of a SQLite file, for Repair only: the schema of a file whose sqlite_master SQLite itself can no longer
// load, and the roots of table b-trees nobody names any more. Everything else is read through SQLite (repair.ts). Every function
// tolerates garbage: a page that does not hold together is `null`, never an exception.
import fs from 'node:fs';

export type Value = null | number | bigint | string | Buffer;

/** The varint at `off`: [value, length] or null past the end. */
export function varint(b: Buffer, off: number): [number, number] | null {
  let v = 0n;
  for (let i = 0; i < 9; i++) {
    if (off + i >= b.length) return null;
    const c = b[off + i]!;
    if (i === 8) return [Number((v << 8n) | BigInt(c)), 9];
    v = (v << 7n) | BigInt(c & 0x7f);
    if (!(c & 0x80)) return [Number(v), i + 1];
  }
  return null;
}

/** A record's values (header of serial types, then the bodies); null when it does not add up. */
export function decodeRecord(p: Buffer): Value[] | null {
  const h = varint(p, 0);
  if (!h || h[0] < 1 || h[0] > p.length) return null;
  const types: number[] = [];
  for (let o = h[1]; o < h[0];) {
    const t = varint(p, o);
    if (!t) return null;
    types.push(t[0]);
    o += t[1];
  }
  const out: Value[] = [];
  let o = h[0];
  for (const t of types) {
    let n = 0;
    if (t >= 12) n = t % 2 === 0 ? (t - 12) / 2 : (t - 13) / 2;
    else n = [0, 1, 2, 3, 4, 6, 8, 8, 0, 0][t] ?? 0;
    if (t === 10 || t === 11 || o + n > p.length) return null;
    const s = p.subarray(o, o + n);
    o += n;
    if (t === 0) out.push(null);
    else if (t === 8) out.push(0);
    else if (t === 9) out.push(1);
    else if (t === 7) out.push(s.readDoubleBE(0));
    else if (t >= 1 && t <= 6) {
      let v = BigInt(s[0]! & 0x80 ? -1 : 0);
      for (const c of s) v = (v << 8n) | BigInt(c);
      out.push(v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v);
    } else out.push(t % 2 === 0 ? Buffer.from(s) : s.toString('utf8'));
  }
  return o === p.length ? out : null;
}

export class RawFile {
  readonly pageSize: number;
  readonly pageCount: number;
  private fd: number;
  constructor(readonly path: string, pageSize: number) {
    this.fd = fs.openSync(path, 'r');
    this.pageSize = pageSize;
    this.pageCount = Math.floor(fs.fstatSync(this.fd).size / pageSize);
  }
  close(): void { fs.closeSync(this.fd); }
  /** Page `n` (1-based) or null when the file does not reach it. */
  page(n: number): Buffer | null {
    if (!Number.isInteger(n) || n < 1 || n > this.pageCount) return null;
    const b = Buffer.alloc(this.pageSize);
    return fs.readSync(this.fd, b, 0, this.pageSize, (n - 1) * this.pageSize) === this.pageSize ? b : null;
  }

  /** The type byte (0x0d leaf, 0x05 interior of a table; 0x0a, 0x02 of an index) of a page that holds together, else 0. */
  kind(n: number, pg = this.page(n)): number {
    if (!pg) return 0;
    const o = n === 1 ? 100 : 0, t = pg[o]!;
    if (t !== 0x0d && t !== 0x05 && t !== 0x0a && t !== 0x02) return 0;
    const cells = pg.readUInt16BE(o + 3), start = pg.readUInt16BE(o + 5) || 65536, ptrs = o + (t === 0x05 || t === 0x02 ? 12 : 8);
    if (cells === 0 && t !== 0x0d) return 0;
    if (ptrs + cells * 2 > this.pageSize || (cells > 0 && start < ptrs + cells * 2) || start > this.pageSize) return 0;
    for (let i = 0; i < cells; i++) {
      const c = pg.readUInt16BE(ptrs + i * 2);
      if (c < start || c >= this.pageSize) return 0;
    }
    return t;
  }

  /** The cells of a table leaf: rowid and record, the overflow chain followed; a cell that does not hold together is skipped (and counted in `bad`). */
  leaf(n: number): { rows: { rowid: number; values: Value[] }[]; bad: number } | null {
    const pg = this.page(n);
    if (!pg || this.kind(n, pg) !== 0x0d) return null;
    const o = n === 1 ? 100 : 0, cells = pg.readUInt16BE(o + 3), U = this.pageSize;
    const rows: { rowid: number; values: Value[] }[] = [];
    let bad = 0;
    for (let i = 0; i < cells; i++) {
      let c = pg.readUInt16BE(o + 8 + i * 2);
      const size = varint(pg, c);
      const id = size && varint(pg, c + size[1]);
      if (!size || !id) { bad++; continue; }
      c += size[1] + id[1];
      const P = size[0], X = U - 35, M = Math.floor(((U - 12) * 32) / 255) - 23, K = M + ((P - M) % (U - 4));
      const local = P <= X ? P : K <= X ? K : M;
      if (c + local > U || P > 1 << 30) { bad++; continue; }
      let payload = pg.subarray(c, c + local);
      if (local < P) {
        let next = c + local + 4 <= U ? pg.readUInt32BE(c + local) : 0;
        const parts = [payload];
        let left = P - local;
        for (let hops = 0; left > 0 && hops < 100000; hops++) {
          const ov = this.page(next);
          if (!ov) break;
          const take = Math.min(left, U - 4);
          parts.push(ov.subarray(4, 4 + take));
          left -= take;
          next = ov.readUInt32BE(0);
        }
        if (left > 0) { bad++; continue; }
        payload = Buffer.concat(parts);
      }
      const values = decodeRecord(payload);
      if (values) rows.push({ rowid: id[0], values }); else bad++;
    }
    return { rows, bad };
  }

  /** The child pages of a table interior page, or null. */
  children(n: number): number[] | null {
    const pg = this.page(n);
    if (!pg || this.kind(n, pg) !== 0x05) return null;
    const o = n === 1 ? 100 : 0, cells = pg.readUInt16BE(o + 3), out: number[] = [];
    for (let i = 0; i < cells; i++) out.push(pg.readUInt32BE(pg.readUInt16BE(o + 12 + i * 2)));
    out.push(pg.readUInt32BE(o + 8));
    return out;
  }

  /** The pages the free list names (its trunk pages and their leaves), as far as the list is readable. */
  freePages(): Set<number> {
    const free = new Set<number>(), head = this.page(1);
    let trunk = head ? head.readUInt32BE(32) : 0;
    for (let hops = 0; trunk && hops < 100000 && !free.has(trunk); hops++) {
      free.add(trunk);
      const pg = this.page(trunk);
      if (!pg) break;
      const n = pg.readUInt32BE(4);
      for (let i = 0; i < n && 8 + i * 4 + 4 <= this.pageSize; i++) free.add(pg.readUInt32BE(8 + i * 4));
      trunk = pg.readUInt32BE(0);
    }
    return free;
  }

  /** Every page, in order: its number and what it is. Used once, to find what nobody points to. */
  *pages(): Generator<[number, number]> {
    for (let n = 1; n <= this.pageCount; n++) yield [n, this.kind(n)];
  }
}
