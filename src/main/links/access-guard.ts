// A damaged Access file must be told as damaged, and must never make the reader loop. mdb-reader 3.2.0 follows the pointers of a file without
// ever asking whether it came back to a page it has already seen (a table definition whose next page is itself, a memo whose next row is
// itself): such a file kept the process busy for ever, growing its memory. Its page reader is wrapped here (its prototype, at run time: the
// library's files are not touched): a chain that comes back to one of its own pages is a damaged file. Every other pointer-following loop
// of the library is bounded by what it reads (a count of 16 bits, a length, the size of the file); the loops of this folder's own readers
// (longValue, the compound file of the VBA project, the design blobs) have their own visited sets or bounds.
import { Database } from 'mdb-reader-database';

/** A read of the file failed because the file is damaged: a page that is not what it should be, a pointer that loops or leaves the file, a value cut short.
 *  `table`: the table being read (when known). `detail`: the reader's own words, for the log; never shown. */
export class FileDamaged extends Error {
  constructor(readonly detail: string, readonly table?: string) { super(`bc:fileDamaged|${table ?? ''}|${detail}`); }
}

interface Chain { next: number; seen: Set<number> }
/** One step of a chain of pointers: `at` is the page (or page row) asked for, `next` the pointer it holds. The chain goes on when `at` is what the
 *  last page pointed to; coming to a page the chain has already been through is a loop. */
function step(chains: WeakMap<object, Chain>, db: object, at: number, next: number): void {
  let c = chains.get(db);
  if (c && c.next === at && at !== 0) {
    if (c.seen.has(at)) throw new FileDamaged(`pointer loop at ${at}`);
    c.seen.add(at);
  } else { c = { next: 0, seen: new Set([at]) }; chains.set(db, c); }
  c.next = next;
}

const PATCHED = Symbol.for('basecraft.accessGuard');
const proto = Database.prototype as unknown as { getPage(p: number): Buffer; findPageRow(pr: number): Buffer; [PATCHED]?: true };
let hits = 0;
if (typeof proto.getPage !== 'function' || typeof proto.findPageRow !== 'function') throw new Error('bc:guardInactive'); // another version of the reader: nothing is read unguarded
if (!proto[PATCHED]) {
  proto[PATCHED] = true;
  const tdef = new WeakMap<object, Chain>(), lval = new WeakMap<object, Chain>();
  const getPage = proto.getPage, findPageRow = proto.findPageRow;
  // table definition pages (type 2) chain through their bytes 4..7; a long value's rows (memo, OLE) through the first four bytes of each row
  // The number of pages the file has: a usage map (scripts/mdb-reader.mjs) lists no page beyond it. Found by asking the reader (a page is there when the file reaches its start).
  const limits = new WeakMap<object, number>();
  Object.defineProperty(proto, 'pageLimit', { configurable: true, get(this: object): number {
    let n = limits.get(this);
    if (n === undefined) {
      const has = (p: number): boolean => { try { getPage.call(this, p); return true; } catch { return false; } };
      let hi = 1; while (has(hi)) { hi *= 2; if (hi > 2 ** 32) break; }
      let lo = hi / 2; // lo exists (or is 0/0.5 when hi is 1: page 0 always exists)
      lo = Math.floor(lo);
      while (lo + 1 < hi) { const mid = Math.floor((lo + hi) / 2); if (has(mid)) lo = mid; else hi = mid; }
      n = lo + 1; limits.set(this, n);
    }
    return n;
  } });
  proto.getPage = function (this: object, page: number): Buffer {
    hits++;
    const b = getPage.call(this, page);
    if (page > 0 && b.length >= 8 && b[0] === 2) step(tdef, this, page, b.readUInt32LE(4));
    return b;
  };
  proto.findPageRow = function (this: object, pageRow: number): Buffer {
    // a row lives on a data page (type 1): a zeroed or foreign page there would read as an empty usage map, i.e. a table without records and no error
    const holder = (this as unknown as { getPage(p: number): Buffer }).getPage(pageRow >> 8);
    if (holder[0] !== 1) throw new Error(`Wrong page type: page ${pageRow >> 8} holds rows and is not a data page`);
    const row = findPageRow.call(this, pageRow);
    step(lval, this, pageRow, row.length >= 4 ? row.readUInt32LE(0) : 0);
    return row;
  };
}

/** What the reader says when the bytes it reads are not what they should be (these are the messages of mdb-reader and of the Buffer reads under it). */
const READ_FAULT = /Wrong page type|does not belong|does not exist|Unknown (memo|OLE|usage map|data|column|type|version)|Could not find table definition|Cannot read rows|out of range|outside buffer|Cannot read properties of undefined|Invalid (string|array|typed array|count)|unexpected end|incorrect header|invalid (stored|block|distance|code)|Not a valid|Unsupported (version|column)|Buffer is not large|Array buffer allocation|Offset is outside|RangeError/i;

/** True when `e` is what reading a damaged file gives (not a mistake of ours: those have other messages and are not hidden). */
export const isFileFault = (e: unknown): boolean =>
  e instanceof FileDamaged || (e instanceof Error && (e instanceof RangeError || READ_FAULT.test(e.message) || /^ERR_(BUFFER|OUT_OF_RANGE)/.test((e as NodeJS.ErrnoException).code ?? '')));

/** Runs a read of the file: a damaged file's fault becomes a FileDamaged naming `table`; anything else is thrown as it came. */
export function reading<T>(table: string | undefined, f: () => T): T {
  try { return f(); } catch (e) {
    if (e instanceof FileDamaged) throw e.table || !table ? e : new FileDamaged(e.detail, table);
    if (isFileFault(e)) throw new FileDamaged((e as Error).message, table);
    throw e;
  }
}

/** The system tables whose read failed because the file is damaged (the readers of queries, forms, themes... answer "nothing" on any fault: this is how the report still says why). */
const unread = new Set<string>();
/** Called where a read of the file is given up: a damaged file notes `table`, any other cause nothing. */
export function noteUnread(e: unknown, table: string): void { if (isFileFault(e)) unread.add(table); }
/** The tables noted since the last call, and forget them. */
export function takeUnread(): string[] { const out = [...unread]; unread.clear(); return out; }

/** The number of pages read through the guard so far: taken before a reader is built. */
export const guardMark = (): number => hits;
/** A reader whose reads do not pass through the guard (a second copy of the library, a changed version) must not be used: building it reads pages (the
 *  header at least), so a count that did not move since `mark` means the guard is not in force: refuses to start the import instead of running unguarded. */
export function assertGuard(mark: number): void {
  if (hits === mark) throw new Error('bc:guardInactive');
}
