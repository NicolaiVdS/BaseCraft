// Tests only: builds an OLE2 compound file (512-byte sectors, 64-byte mini sectors, 4096 cutoff) holding root-level streams.
const FREE = 0xffffffff, END = 0xfffffffe, FATSECT = 0xfffffffd;

export function makeCompound(streams: { name: string; data: Buffer }[]): Buffer {
  const small = streams.filter((s) => s.data.length < 4096), big = streams.filter((s) => s.data.length >= 4096);
  const sectors = (n: number, size: number) => Math.ceil(n / size);
  // mini stream and mini FAT
  const miniFat: number[] = [], miniParts: Buffer[] = [], start = new Map<string, number>();
  for (const s of small) {
    const n = Math.max(1, sectors(s.data.length, 64));
    start.set(s.name, s.data.length ? miniFat.length : END);
    for (let i = 0; i < n; i++) miniFat.push(i === n - 1 ? END : miniFat.length + 1);
    miniParts.push(Buffer.concat([s.data, Buffer.alloc(n * 64 - s.data.length)]));
  }
  const mini = Buffer.concat(miniParts);
  const dirSectors = sectors(streams.length + 1, 4), miniFatSectors = sectors(miniFat.length, 128), miniSectors = sectors(mini.length, 512);
  const bigSectors = big.map((s) => sectors(s.data.length, 512));
  const body = dirSectors + miniFatSectors + miniSectors + bigSectors.reduce((a, b) => a + b, 0);
  let fatSectors = 1;
  while (sectors(body + fatSectors, 128) > fatSectors) fatSectors++;
  const total = fatSectors + body;
  const fat = new Array<number>(fatSectors * 128).fill(FREE);
  for (let i = 0; i < fatSectors; i++) fat[i] = FATSECT;
  const chain = (first: number, n: number) => { for (let i = 0; i < n; i++) fat[first + i] = i === n - 1 ? END : first + i + 1; return first; };
  let next = fatSectors;
  const dirStart = chain(next, dirSectors); next += dirSectors;
  const miniFatStart = miniFatSectors ? chain(next, miniFatSectors) : END; next += miniFatSectors;
  const miniStart = miniSectors ? chain(next, miniSectors) : END; next += miniSectors;
  const bigStart = big.map((_, i) => { const s = chain(next, bigSectors[i]!); next += bigSectors[i]!; return s; });
  // directory
  const dir = Buffer.alloc(dirSectors * 512);
  const entry = (i: number, name: string, type: number, first: number, size: number) => {
    dir.write(name, i * 128, 'utf16le'); dir.writeUInt16LE(name.length * 2 + 2, i * 128 + 64);
    dir[i * 128 + 66] = type; dir.writeUInt32LE(first, i * 128 + 116); dir.writeUInt32LE(size, i * 128 + 120);
  };
  entry(0, 'Root Entry', 5, miniStart, mini.length);
  streams.forEach((s, i) => entry(i + 1, s.name, 2, small.includes(s) ? start.get(s.name)! : bigStart[big.indexOf(s)]!, s.data.length));
  // header and sectors
  const out = Buffer.alloc((total + 1) * 512);
  Buffer.from('d0cf11e0a1b11ae1', 'hex').copy(out, 0);
  out.writeUInt16LE(0x3e, 24); out.writeUInt16LE(3, 26); out.writeUInt16LE(0xfffe, 28);
  out.writeUInt16LE(9, 30); out.writeUInt16LE(6, 32);
  out.writeUInt32LE(fatSectors, 44); out.writeUInt32LE(dirStart, 48); out.writeUInt32LE(4096, 56);
  out.writeUInt32LE(miniFatStart, 60); out.writeUInt32LE(miniFatSectors, 64); out.writeUInt32LE(END, 68); out.writeUInt32LE(0, 72);
  for (let i = 0; i < 109; i++) out.writeUInt32LE(i < fatSectors ? i : FREE, 76 + i * 4);
  const put = (sector: number, data: Buffer) => data.copy(out, (sector + 1) * 512);
  fat.forEach((v, i) => out.writeUInt32LE(v, 512 + i * 4));
  put(dirStart, dir);
  const mf = Buffer.alloc(miniFatSectors * 512, 0xff);
  miniFat.forEach((v, i) => mf.writeUInt32LE(v, i * 4));
  if (miniFatSectors) put(miniFatStart, mf);
  if (miniSectors) put(miniStart, mini);
  big.forEach((s, i) => put(bigStart[i]!, s.data));
  return out;
}
