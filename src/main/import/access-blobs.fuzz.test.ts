// Research harness (docs/analyse-access/form-blobs.md), skipped unless BLOB_CORPUS names a folder of corpora (see
// access-design-blobs.corpus.test.ts) and BLOB_FUZZ gives a number of damaged copies to try per stream.
// The readers take bytes from files of unknown origin: whatever the bytes, a reader must answer (a text, or "not understood")
// quickly and must never let anything else than its own typed error out. Each stream of each corpus (design blobs, macro blobs,
// the streams of the VBA project) is damaged BLOB_FUZZ times in a repeatable way and read again.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import MDBReader from 'mdb-reader';
import { describe, expect, it } from 'vitest';
import { layoutCells, layoutProperties } from './access-blob-layouts';
import { BlobError, designBlobText, parseDesignBlob, readDesignBlobs, type BlobObject } from './access-design-blobs';
import { macroBlobLines, readMacroBlobs } from './access-macro-blobs';
import { decompressVba, parseVbaDir, readVbaStorage } from './access-vba-storage';

const ROOT = process.env.BLOB_CORPUS ?? '';
const ROUNDS = Number(process.env.BLOB_FUZZ ?? 0);
const ONLY = (process.env.BLOB_CORPUS_ONLY ?? '').split(',').filter(Boolean);
const SLOW_MS = 2000;

/** A small repeatable generator (mulberry32). */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** A damaged copy of `b`: flipped bytes, a cut, a window overwritten, a slice repeated, or a 32-bit field made huge. */
function damage(b: Buffer, rnd: () => number): Buffer {
  const at = (n: number): number => Math.floor(rnd() * n);
  if (b.length === 0) return Buffer.from([at(256)]);
  const out = Buffer.from(b);
  switch (at(6)) {
    case 0: for (let i = 0, n = 1 + at(8); i < n; i++) out[at(out.length)] = at(256); return out;
    case 1: return out.subarray(0, at(out.length));
    case 2: { const p = at(out.length); out.fill([0x00, 0xff, at(256)][at(3)]!, p, Math.min(out.length, p + 1 + at(8))); return out; }
    case 3: { const p = at(out.length), n = 1 + at(Math.min(4096, out.length - p)); return Buffer.concat([out.subarray(0, p + n), out.subarray(p, p + n), out.subarray(p + n)]); }
    case 4: { if (out.length >= 4) out.writeUInt32LE([0xffffffff, 0x7fffffff, 0x80000000, 0x00ffffff][at(4)]!, at(out.length - 3)); return out; }
    default: { const p = at(out.length); out[p] = out[p]! ^ (1 << at(8)); return out; }
  }
}

interface Streams { designs: Buffer[]; macros: Buffer[]; vba: Map<string, Buffer> }

function streamsOf(file: string): Streams {
  const r = new MDBReader(readFileSync(file));
  const rows = r.getTable('MSysAccessStorage').getData({ columns: ['Id', 'ParentId', 'Name', 'Lv'] }) as { Id: number; ParentId: number; Name: string; Lv: Uint8Array | null }[];
  const kids = (parent: number) => rows.filter((x) => x.ParentId === parent && x.Id !== parent);
  const root = rows.find((x) => x.Name === 'MSysAccessStorage_ROOT');
  const out: Streams = { designs: [], macros: [], vba: new Map() };
  if (!root) return out;
  const blobsOf = (folder: string): Buffer[] => kids(root.Id).filter((x) => x.Name === folder).flatMap((d) => kids(d.Id)).flatMap((s) => kids(s.Id))
    .filter((x) => x.Name === 'Blob' && x.Lv instanceof Uint8Array).map((x) => Buffer.from(x.Lv!));
  out.designs = [...blobsOf('Forms'), ...blobsOf('Reports')];
  out.macros = blobsOf('Scripts');
  // the embedded macros are streams of their own kind inside the designs
  for (const b of out.designs) {
    try {
      const walk = (o: BlobObject): void => { for (const rec of o.recs) if (rec.type === 17) out.macros.push(Buffer.from(rec.data)); o.kids.forEach(walk); };
      walk(parseDesignBlob(b).root);
    } catch { /* not a blob this code reads */ }
  }
  const walkVba = (parent: number, path: string): void => { for (const x of kids(parent)) { if (x.Lv instanceof Uint8Array) out.vba.set(path + x.Name, Buffer.from(x.Lv)); walkVba(x.Id, `${path}${x.Name}/`); } };
  for (const v of kids(root.Id).filter((x) => x.Name === 'VBA')) walkVba(v.Id, '');
  return out;
}

/** A reader over rows made of the VBA streams only (what readVbaStorage asks for). */
function vbaReader(vba: Map<string, Buffer>): MDBReader {
  const rows: { Id: number; ParentId: number; Name: string; Lv: Buffer | null }[] = [{ Id: 1, ParentId: 1, Name: 'MSysAccessStorage_ROOT', Lv: null }, { Id: 2, ParentId: 1, Name: 'VBA', Lv: null }];
  const folders = new Map<string, number>([['', 2]]);
  let next = 3;
  for (const [path, lv] of vba) {
    const parts = path.split('/');
    let parent = 2, at = '';
    for (const p of parts.slice(0, -1)) { at += `${p}/`; if (!folders.has(at)) { folders.set(at, next); rows.push({ Id: next++, ParentId: parent, Name: p, Lv: null }); } parent = folders.get(at)!; }
    rows.push({ Id: next++, ParentId: parent, Name: parts[parts.length - 1]!, Lv: lv });
  }
  return { getTable: () => ({ getData: () => rows }) } as unknown as MDBReader;
}

const hooks = { macro: macroBlobLines, extra: layoutProperties, cells: layoutCells };

describe.skipIf(!ROOT || !ROUNDS)('damaged streams never break a reader (research corpora)', () => {
  const ids = ROOT ? readdirSync(ROOT, { withFileTypes: true }).filter((e) => e.isDirectory() && (!ONLY.length || ONLY.includes(e.name))).map((e) => e.name) : [];
  it.each(ids)('%s', (id) => {
    const base = ['base.accdb', 'base.mdb'].map((f) => join(ROOT, id, f)).find(existsSync);
    if (!base) return;
    const s = streamsOf(base);
    const escaped = new Map<string, number>();
    let calls = 0, slow = 0, understood = 0;
    const run = (kind: string, f: () => unknown): void => {
      calls++;
      const t = performance.now();
      try { if (f() !== null) understood++; } catch (e) {
        if (!(e instanceof BlobError)) { const k = `${kind}: ${e instanceof Error ? `${e.name}: ${e.message}`.slice(0, 80) : 'thrown value'}`; escaped.set(k, (escaped.get(k) ?? 0) + 1); }
      }
      if (performance.now() - t > SLOW_MS) slow++;
    };
    s.designs.forEach((b, i) => { const rnd = random(i * 7919 + 1); for (let n = 0; n < ROUNDS; n++) { const d = damage(b, rnd); run('design', () => designBlobText(d, hooks)); } });
    s.macros.forEach((b, i) => { const rnd = random(i * 104729 + 2); for (let n = 0; n < ROUNDS; n++) { const d = damage(b, rnd); run('macro', () => macroBlobLines(d)); } });
    let i = 0;
    for (const [name, b] of s.vba) {
      const rnd = random(++i * 15485863 + 3);
      for (let n = 0; n < ROUNDS; n++) {
        const d = damage(b, rnd);
        run('vba container', () => { const raw = decompressVba(d); return raw && name.endsWith('dir') ? parseVbaDir(raw) : raw; });
        if (n < 8) run('vba project', () => { const v = readVbaStorage(vbaReader(new Map([...s.vba].map(([k, x]) => [k, k === name ? d : x])))); v.modules.forEach((m) => m.text); return v; });
      }
    }
    // The whole file read through the three entry points of the import, with one stream damaged each time: every stream of the
    // table takes its turn first (the indexes of the folders among them), then streams at random. A whole read may be slow on a
    // large file: it only must not fail.
    const rows = new MDBReader(readFileSync(base)).getTable('MSysAccessStorage').getData({ columns: ['Id', 'ParentId', 'Name', 'Lv'] });
    const streams = rows.map((x, k) => (x.Lv instanceof Uint8Array ? k : -1)).filter((k) => k >= 0);
    const indexes = streams.filter((k) => rows[k]!.Name === '\u0003DirData');
    const rnd = random(424243);
    let whole = 0;
    for (let n = 0; n < Math.min(ROUNDS, 30) + indexes.length * 5; n++) {
      const k = n < indexes.length * 5 ? indexes[n % indexes.length]! : streams[Math.floor(rnd() * streams.length)]!;
      const damaged = rows.map((x, j) => (j === k ? { ...x, Lv: damage(Buffer.from(x.Lv as Uint8Array), rnd) } : x));
      const reader = { getTable: () => ({ getData: () => damaged }) } as unknown as MDBReader;
      whole++;
      try { readDesignBlobs(reader); readMacroBlobs(reader); readVbaStorage(reader).modules.forEach((m) => m.text); }
      catch (e) { const key = `whole file: ${e instanceof Error ? `${e.name}: ${e.message}`.slice(0, 80) : 'thrown value'}`; escaped.set(key, (escaped.get(key) ?? 0) + 1); }
    }
    const line = `[${id}] streams: ${s.designs.length} designs, ${s.macros.length} macros, ${s.vba.size} of VBA; ${calls} damaged reads, ${understood} still gave a result, ${slow} over ${SLOW_MS} ms; ${whole} whole-file reads with a damaged stream (${indexes.length} indexes); escaped: ${escaped.size ? JSON.stringify([...escaped]) : 'none'}`;
    console.log(line);
    if (process.env.BLOB_CORPUS_OUT) writeFileSync(join(process.env.BLOB_CORPUS_OUT, `${id}.fuzz.txt`), line + '\n');
    expect([...escaped]).toEqual([]);
    expect(slow).toBe(0);
  }, 3_600_000);
});
