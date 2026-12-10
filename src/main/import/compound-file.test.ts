import { describe, expect, it } from 'vitest';
import { compoundStream } from './compound-file';
import { makeCompound } from './compound-kit';

const pattern = (n: number, seed: number) => Buffer.from(Array.from({ length: n }, (_, i) => (i * 7 + seed) & 255));

describe('compoundStream', () => {
  const small = pattern(300, 1), big = pattern(9000, 2), empty = Buffer.alloc(0);
  const file = makeCompound([{ name: 'Small', data: small }, { name: 'Package', data: big }, { name: 'Empty', data: empty }]);
  it('reads a small stream (mini FAT) and a big one (FAT), and an empty one', () => {
    expect(compoundStream(file, 'Small')).toEqual(small);
    expect(compoundStream(file, 'Package')).toEqual(big);
    expect(compoundStream(file, 'Empty')).toEqual(empty);
  });
  it('gives undefined for a missing stream and for what is not a compound file', () => {
    expect(compoundStream(file, 'Nope')).toBeUndefined();
    expect(compoundStream(Buffer.from('PK\u0003\u0004'.padEnd(2000)), 'Package')).toBeUndefined();
    expect(compoundStream(file.subarray(0, 700), 'Package')).toBeUndefined();
    expect(compoundStream(Buffer.alloc(0), 'Package')).toBeUndefined();
  });
  it('gives undefined, fast, when the FAT loops or lies', () => {
    const t0 = Date.now();
    const loop = Buffer.from(file);
    const first = loop.readUInt32LE(48); // the directory's sector, chained to itself
    loop.writeUInt32LE(first, 512 + first * 4);
    expect(compoundStream(loop, 'Package')).toBeUndefined();
    const lies = Buffer.from(file);
    for (let i = 0; i < 40; i++) lies.writeUInt32LE(0x7fffffff, 512 + i * 4); // chains that run off the table
    expect(compoundStream(lies, 'Package')).toBeUndefined();
    const size = Buffer.from(file);
    for (let o = 0; o + 128 <= 2048; o += 128) size.writeUInt32LE(0x7fffffff, 1024 + o + 120); // lengths far beyond the file (directory sector 1)
    expect(compoundStream(size, 'Package')).toBeUndefined();
    expect(Date.now() - t0).toBeLessThan(100);
  });
  it('ends at once on a DIFAT sector that points to itself, whatever the number of DIFAT sectors it claims', () => {
    for (const claimed of [200_000, 0xffffffff]) {
      const b = Buffer.from(file);
      b.writeUInt32LE(0, 68); b.writeUInt32LE(claimed, 72); // the DIFAT starts at sector 0, which holds the FAT
      for (let i = 0; i < 127; i++) b.writeUInt32LE(0, 512 + i * 4);
      b.writeUInt32LE(0, 512 + 508); // its next sector is itself
      const t0 = Date.now();
      expect(compoundStream(b, 'Package')).toBeUndefined();
      expect(Date.now() - t0).toBeLessThan(100);
    }
  });
});
