// Access import without Microsoft Access (research): the storage of an Access file. Access keeps every form, report and macro,
// and the VBA project, as streams in the system table MSysAccessStorage: a tree of folders and streams (columns Id, ParentId,
// Name, Lv = the bytes). Format notes: docs/analyse-access/form-blobs.md. The bytes come from a file of unknown origin: the
// table is indexed once, and the number of objects taken from a folder is capped.
import type MDBReader from 'mdb-reader';
import { noteUnread } from '../links/access-guard';

type Row = Record<string, unknown>; // columns Id, ParentId, Name, Lv

/** The storage tree of a file. `root`: the id of its root folder. */
export interface Storage {
  root: unknown
  /** The id of the folder or stream `name` under `parent`, or undefined. */
  child(parent: unknown, name: string): unknown
  /** The bytes of the stream `name` under `parent`, or null (no such stream, or a folder). */
  bytes(parent: unknown, name: string): Buffer | null
}

const ROOT = 'MSysAccessStorage_ROOT';
const INDEX = '\u0003DirData';
// Access holds at most 32 768 objects in a database: an index naming more is not read past that.
const MAX_OBJECTS = 32768;

/** The storage of an Access file, or null when it has none (no table, no root). */
export function readStorage(r: MDBReader): Storage | null {
  let rows: Row[];
  try { rows = r.getTable('MSysAccessStorage').getData({ columns: ['Id', 'ParentId', 'Name', 'Lv'] }); } catch (e) { noteUnread(e, 'MSysAccessStorage'); return null; }
  const root = rows.find((x) => x.Name === ROOT);
  if (!root) return null;
  // one lookup per (parent, name); the first row of a pair wins, a folder is never its own child
  const byPlace = new Map<string, Row>();
  for (const x of rows) {
    if (x.Id === x.ParentId || typeof x.Name !== 'string') continue;
    const key = `${String(x.ParentId)}\u0000${x.Name}`;
    if (!byPlace.has(key)) byPlace.set(key, x);
  }
  const at = (parent: unknown, name: string): Row | undefined => byPlace.get(`${String(parent)}\u0000${name}`);
  return {
    root: root.Id,
    child: (parent, name) => at(parent, name)?.Id,
    bytes: (parent, name) => { const lv = at(parent, name)?.Lv; return lv instanceof Uint8Array ? Buffer.from(lv.buffer, lv.byteOffset, lv.byteLength) : null; },
  };
}

/** One entry of a folder's index: an object's name and the number of its own folder. */
export interface StorageEntry { name: string; folder: number }
/** The entries of an index stream (`\x03DirData`): 4 bytes, then `04`, a length L, the name (UTF-16LE, L - 4 bytes), the folder's
 *  number (u32). At most MAX_OBJECTS entries. */
export function storageIndex(d: Buffer): StorageEntry[] {
  const out: StorageEntry[] = [];
  for (let p = 4; p + 2 <= d.length && out.length < MAX_OBJECTS;) {
    const len = d[p + 1]!;
    if (d[p] !== 4 || len < 4 || p + 2 + len > d.length) break;
    out.push({ name: d.subarray(p + 2, p + 2 + len - 4).toString('utf16le'), folder: d.readUInt32LE(p + 2 + len - 4) });
    p += 2 + len;
  }
  return out;
}

/** The objects of a folder of the root (`Forms`, `Reports`, `Scripts`), in the order of its index, each with the bytes of its
 *  `Blob` stream (null: none). An object's folder serves one name: a second entry naming the same folder gets no bytes. */
export function storageObjects(s: Storage, folder: string): { name: string; blob: Buffer | null }[] {
  const dir = s.child(s.root, folder);
  const index = dir === undefined ? null : s.bytes(dir, INDEX);
  if (dir === undefined || !index) return [];
  const used = new Set<number>();
  return storageIndex(index).map((entry) => {
    const store = used.has(entry.folder) ? undefined : s.child(dir, String(entry.folder));
    used.add(entry.folder);
    return { name: entry.name, blob: store === undefined ? null : s.bytes(store, 'Blob') };
  });
}
