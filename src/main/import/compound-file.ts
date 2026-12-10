// A stream of an OLE2 compound file (the format of .doc, .xls, .ppt and of the native data of an embedded Office object): header, FAT, mini FAT,
// directory. Every length and every sector chain is checked and followed at most once, so a file that lies gives `undefined`, never a loop.
const SIGNATURE = Buffer.from('d0cf11e0a1b11ae1', 'hex');
const END = 0xfffffffe, FREE = 0xffffffff;

/** The bytes of the stream `name` (root level), or undefined: no such stream, or not a sound compound file. */
export function compoundStream(b: Buffer, name: string): Buffer | undefined {
  try { return read(b, name); } catch { return undefined; }
}

/** True when `b` starts as a compound file. */
export const isCompound = (b: Buffer): boolean => b.length >= 512 && b.subarray(0, 8).equals(SIGNATURE);

function read(b: Buffer, name: string): Buffer | undefined {
  if (!isCompound(b)) return undefined;
  const shift = b.readUInt16LE(30), miniShift = b.readUInt16LE(32);
  if (shift < 7 || shift > 16 || miniShift > shift) return undefined;
  const size = 1 << shift, miniSize = 1 << miniShift, cutoff = b.readUInt32LE(56);
  const at = (id: number) => (id + 1) * size; // offset of a sector
  const total = Math.floor(b.length / size); // no chain can be longer than the file has sectors
  const sector = (id: number): Buffer => {
    if (id >= total || at(id) + size > b.length) throw new Error('sector');
    return b.subarray(at(id), at(id) + size);
  };
  // FAT: the sectors listed by the header (109 of them) and by the chain of DIFAT sectors
  const fatIds: number[] = [];
  for (let i = 0; i < 109; i++) { const id = b.readUInt32LE(76 + i * 4); if (id !== FREE) fatIds.push(id); }
  const difat = new Set<number>(), listed = new Set<number>(fatIds);
  if (listed.size !== fatIds.length) throw new Error('fat sector twice');
  for (let d = b.readUInt32LE(68), n = Math.min(b.readUInt32LE(72), total); d < END && n > 0; n--) {
    if (difat.has(d)) throw new Error('loop'); // a sector seen twice
    difat.add(d);
    const s = sector(d);
    for (let i = 0; i < size / 4 - 1; i++) { const id = s.readUInt32LE(i * 4); if (id === FREE) continue; if (listed.has(id)) throw new Error('fat sector twice'); listed.add(id); fatIds.push(id); }
    d = s.readUInt32LE(size - 4);
  }
  const fat: number[] = [];
  for (const id of fatIds) { const s = sector(id); for (let i = 0; i < size / 4; i++) fat.push(s.readUInt32LE(i * 4)); }
  const chain = (start: number, next: (id: number) => number, limit: number): number[] => {
    const out: number[] = [], seen = new Set<number>();
    for (let id = start; id < END; id = next(id)) {
      if (seen.has(id) || out.length >= limit) throw new Error('loop');
      seen.add(id); out.push(id);
    }
    return out;
  };
  const nextFat = (id: number) => { const n = fat[id]; if (n === undefined) throw new Error('fat'); return n; };
  const bigStream = (start: number, length: number): Buffer => {
    const ids = chain(start, nextFat, Math.min(fat.length, total));
    if (ids.length * size < length) throw new Error('short');
    return Buffer.concat(ids.map(sector)).subarray(0, length);
  };
  // directory
  const dir = Buffer.concat(chain(b.readUInt32LE(48), nextFat, Math.min(fat.length, total)).map(sector));
  let root: { start: number; length: number } | undefined, found: { start: number; length: number } | undefined;
  for (let o = 0; o + 128 <= dir.length; o += 128) {
    const type = dir[o + 66]!;
    if (type !== 5 && type !== 2) continue;
    const entry = { start: dir.readUInt32LE(o + 116), length: dir.readUInt32LE(o + 120) };
    if (type === 5) { root ??= entry; continue; }
    const len = dir.readUInt16LE(o + 64);
    if (len >= 2 && len <= 64 && dir.toString('utf16le', o, o + len - 2) === name) { found ??= entry; }
  }
  if (!found) return undefined;
  if (found.length >= cutoff) return Buffer.from(bigStream(found.start, found.length));
  // a small stream: in the mini stream, cut in mini sectors that the mini FAT chains
  if (!root) return undefined;
  const mini = bigStream(root.start, root.length);
  const miniFat: number[] = [];
  for (const id of chain(b.readUInt32LE(60), nextFat, Math.min(fat.length, total))) { const s = sector(id); for (let i = 0; i < size / 4; i++) miniFat.push(s.readUInt32LE(i * 4)); }
  const ids = chain(found.start, (id) => { const n = miniFat[id]; if (n === undefined) throw new Error('minifat'); return n; }, miniFat.length);
  if (ids.length * miniSize < found.length) return undefined;
  return Buffer.concat(ids.map((id) => { if ((id + 1) * miniSize > mini.length) throw new Error('mini'); return mini.subarray(id * miniSize, (id + 1) * miniSize); })).subarray(0, found.length);
}
