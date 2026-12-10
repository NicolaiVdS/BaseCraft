import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import MDBReader from 'mdb-reader';
import { readFieldValue } from 'mdb-reader-lib/data/index.js';
// @ts-expect-error the library's inner modules are declared (mdb-reader-database.d.ts) only as far as the code uses them
import { addArray, multiplyArray, toArray } from 'mdb-reader-lib/array.js';
// @ts-expect-error as above
import { buildValue } from 'mdb-reader-lib/data/util.js';
import { ACCESS_PASSWORD } from '../../../tests/fixtures/access/expected';

const fixture = (name: string) => join(__dirname, '../../../tests/fixtures/access', name);

// C2: the dependency reads the owner's files in Node.
describe('mdb-reader on the owner\'s files', () => {
  it('reads the owner\'s file in Node', () => {
    const r = new MDBReader(readFileSync(fixture('Ventes.accdb')));
    expect(r.getTableNames()).toEqual(['Clients', 'Commandes', 'Divers']);
  });

  it('refuses a protected .accdb without the password, opens it with it', () => {
    const buf = readFileSync(fixture('Ventes-mdp.accdb'));
    expect(() => new MDBReader(buf)).toThrow('Wrong password');
    expect(() => new MDBReader(buf, { password: 'nope' })).toThrow('Wrong password');
    expect(new MDBReader(buf, { password: ACCESS_PASSWORD }).getTableNames()).toEqual(['Clients', 'Commandes', 'Divers']);
  });

  // Jet 4 (.mdb): the password is stored in the header, not enforced by the reader (the data is not encrypted).
  it('reads a protected .mdb without checking its password; getPassword() holds it', () => {
    const r = new MDBReader(readFileSync(fixture('Ventes-mdp.mdb')));
    expect(r.getTableNames()).toEqual(['Clients', 'Commandes', 'Divers']);
    expect(r.getPassword()).toBe(ACCESS_PASSWORD);
  });

  // scripts/mdb-reader.mjs; the null mask of a row older than a column: access-late-columns.access.test.ts, on the engine's own files
  it('does not change the page when it reads a negative Currency or a Replication ID', () => {
    const amount = Buffer.alloc(8);
    amount.writeBigInt64LE(-125000n);
    for (let i = 0; i < 2; i++) expect(Number(readFieldValue(amount, { type: 'currency' }, {} as never))).toBe(-12.5);
    const page = Buffer.from('f2a6d7094c1e6e499732d88ca6a72a45', 'hex');
    for (let i = 0; i < 2; i++) expect(readFieldValue(page, { type: 'repid' }, {} as never)).toBe('09d7a6f2-1e4c-496e-9732-d88ca6a72a45');
  });

  // scripts/mdb-reader.mjs: a Date/Time's whole part is the day, its fraction the time forward (-1.25 is 1899-12-29 06:00). tests/fixtures/access/dates-dao.txt:
  // date|stored double, from the engine (DAO) on 2,000 generated dates of years 100 to 9999 (every 6th, and all those near 1899-12-30), read back by DAO itself
  it('reads a Date/Time as DAO does, before 1899-12-30 included', () => {
    const lines = readFileSync(fixture('dates-dao.txt'), 'utf8').trim().split(/\r?\n/);
    expect(lines.length).toBeGreaterThan(400);
    const read = (x: number): string => { const b = Buffer.alloc(8); b.writeDoubleLE(x); return (readFieldValue(b, { type: 'datetime' }, {} as never) as Date).toISOString(); };
    for (const line of lines) {
      const [date, x] = line.split('|');
      expect(read(Number(x)).replace('T', ' ').slice(0, 19).padStart(19, '0'), line).toBe(date);
    }
    expect(read(-1.25)).toBe('1899-12-29T06:00:00.000Z');
  });

  // Access shows a time to the nearest second (what DAO's Format() gives), negative dates included. tests/fixtures/access/dates-rounding-dao.txt: formatted|stored double, from DAO
  // on values around the half second and just before midnight (those within 100 microseconds of a tie left out: a tie is decided by the last bit of the double)
  it('rounds a Date/Time to the nearest second as Access does', () => {
    const lines = readFileSync(fixture('dates-rounding-dao.txt'), 'utf8').trim().split(/\r?\n/);
    expect(lines.length).toBeGreaterThan(250);
    const read = (x: number): string => { const b = Buffer.alloc(8); b.writeDoubleLE(x); return (readFieldValue(b, { type: 'datetime' }, {} as never) as Date).toISOString(); };
    for (const line of lines) {
      const [date, x] = line.split('|');
      expect(read(Number(x)).replace('T', ' ').slice(0, 19).padStart(19, '0'), line).toBe(date);
    }
    expect(read(44000.999999)).toBe('2020-06-19T00:00:00.000Z');
    expect(read(-1.999999)).toBe('1899-12-30T00:00:00.000Z');
  });

  // scripts/mdb-reader.mjs reads a Currency from a BigInt; the library's own algorithm (digit arrays, as it was written) is the reference
  it('reads a Currency as the library did, the extremes and the negatives included', () => {
    const original = (b: Buffer): string => {
      let product: unknown = toArray(0, 20), multiplier: unknown = toArray(1, 20);
      const bytes = Buffer.from(b.subarray(0, 8));
      const negative = (bytes[7]! & 0x80) !== 0;
      if (negative) {
        for (let i = 0; i < 8; ++i) bytes[i] = ~bytes[i]!;
        for (let i = 0; i < 8; ++i) { ++bytes[i]!; if (bytes[i] !== 0) break; }
      }
      for (const byte of bytes) { product = addArray(product, multiplyArray(multiplier, toArray(byte, 20))); multiplier = multiplyArray(multiplier, toArray(256, 20)); }
      return buildValue(product, 4, negative);
    };
    const values = [0n, 1n, -1n, 9n, 9999n, 10000n, 10001n, -9999n, -10000n, -10001n, 123456789n, -123456789n, 255n, 256n, -255n, -256n, 2n ** 31n, -(2n ** 31n), 2n ** 32n, 2n ** 53n,
      -(2n ** 53n), 2n ** 63n - 1n, -(2n ** 63n), -(2n ** 63n) + 1n, 922337203685477n, -922337203685477n, 2n ** 56n, 2n ** 56n - 1n, -(2n ** 56n)];
    let seed = 12345n;
    for (let i = 0; i < 20000; i++) { seed = BigInt.asIntN(64, seed * 6364136223846793005n + 1442695040888963407n); values.push(seed >> BigInt(i % 60)); }
    for (const v of values) {
      const b = Buffer.alloc(8);
      b.writeBigInt64LE(v);
      const read = readFieldValue(b, { type: 'currency' }, {} as never);
      expect(read, String(v)).toBe(original(b));
      expect(readFieldValue(b, { type: 'currency' }, {} as never)).toBe(read); // the page is not changed by a read
    }
    const inPage = Buffer.concat([Buffer.alloc(3), (() => { const x = Buffer.alloc(8); x.writeBigInt64LE(-125000n); return x; })(), Buffer.alloc(3)]);
    expect(readFieldValue(inPage.subarray(3, 11), { type: 'currency' }, {} as never)).toBe('-12.5000'); // a slice of a bigger buffer
  });
});
