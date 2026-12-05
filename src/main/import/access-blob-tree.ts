// Access import without Microsoft Access (research): the blob Access keeps for a form or a report, read as a tree of objects
// (the form, its sections, their controls) each holding property records. Format notes: docs/analyse-access/form-blobs.md.
// Anything not understood is refused (BlobError), never guessed.
import { MAX_ACCESS_TEXT } from '../../shared/access-text';
import { BLOB_PROPERTY_NAMES, BLOB_PROPERTY_PLACES } from './access-blob-names';

// Markers found where a record's first field (its slot) would be. No property sits at these three slots.
const CHILDREN = 0xff, SIBLING = 0xfd, ONE_CHILD = 0xfe;
/** Record types: the ones seen (on 319 525 records). A record of another type is not understood. */
export const FLAG = 1, BYTE = 2, SHORT = 3, LONG = 4, SINGLE = 6, DATE = 8, GUID = 9, TEXT = 10, BINARY = 11, LONG_TEXT = 12, MACRO = 17;
const TYPES = new Set([FLAG, BYTE, SHORT, LONG, SINGLE, DATE, GUID, TEXT, BINARY, LONG_TEXT, MACRO]);
// Versions this code was checked against (the first u16 of the blob). 22: a blob holding a size over about 28000 twips (a control
// 32000 wide), written by Access 16; nothing else differs from 21.
const VERSIONS = [20, 21, 22];
const MAX_DEPTH = 40;
// A blob over this size is not read: its text would be over the import's limit anyway.
const MAX_BLOB = MAX_ACCESS_TEXT;

export class BlobError extends Error {}

/** One property of an object. `id`: as the blob stores it (see libraryId). */
export interface BlobRecord { id: number; type: number; data: Buffer }
/** A form, a report, a section, a control or a block of default properties. `cls`: its class number. */
export interface BlobObject { cls: number; recs: BlobRecord[]; kids: BlobObject[] }
export interface DesignBlob {
  /** The numbering of the property ids, which libraryId and propertyName take: OLD_NUMBERING or LIBRARY_NUMBERING. It is not the
   *  header's version: a header of 21 often holds the old numbering. */
  version: number
  /** The two version numbers of the blob's header, which SaveAsText writes as `Version` and `VersionRequired`. */
  header: { version: number; required: number }
  root: BlobObject
}

// Property ids. A property was added to Access's type library at 454 at some point: a blob saved before holds, from 454 up, ids
// one less than the library's (the old numbering); a blob saved after holds the library's own. The header's version does not
// tell which: most blobs whose header says 21 hold the old numbering. What tells is where a property sits: the first field of a
// record (its slot, the property's place in the structure of its class) is the same in both numberings. BLOB_PROPERTY_PLACES
// lists, for a class, the slot of each property from 454 up with its id in the old numbering; a record at such a place says which
// numbering its blob uses. Measured on 433 blobs (docs/analyse-access/form-blobs-coverage.md): no place contradicts another,
// every blob holding an id of 454 or more has such a record, and all the records of a blob agree.
export const OLD_NUMBERING = 20, LIBRARY_NUMBERING = 21;
const FIRST_SHIFTED = 454;
const PLACES = new Map<number, number>();
for (const [cls, flat] of Object.entries(BLOB_PROPERTY_PLACES)) for (let i = 0; i + 1 < flat.length; i += 2) PLACES.set(Number(cls) * 0x10000 + flat[i]!, flat[i + 1]!);

/** The tree of a design blob. Throws BlobError on anything it does not understand (a version or a record type never seen, a
 *  record that does not fit), and on a blob whose numbering cannot be told for sure: one holding an id of 454 or more and no
 *  record at a known place, records that disagree, or a known place holding an id of neither numbering. A wrong numbering would
 *  give every such property the name of its neighbour. */
export function parseDesignBlob(b: Buffer): DesignBlob {
  if (b.length < 14) throw new BlobError('short');
  if (b.length > MAX_BLOB) throw new BlobError('size');
  const header = { version: b.readUInt16LE(0), required: b.readUInt16LE(2) };
  if (!VERSIONS.includes(header.version)) throw new BlobError(`version ${header.version}`);
  let old = 0, library = 0, shifted = false;
  let p = 10;
  const object = (cls: number, depth: number): BlobObject => {
    if (depth > MAX_DEPTH) throw new BlobError('deep');
    const o: BlobObject = { cls, recs: [], kids: [] };
    for (;;) {
      if (p + 6 > b.length) return o; // the 4 last bytes are a trailer
      const first = b.readUInt32LE(p);
      if (first === SIBLING) return o;
      if (first === CHILDREN) {
        if (p + 8 > b.length) throw new BlobError('cut');
        const count = b.readUInt16LE(p + 4);
        let kid = b.readUInt16LE(p + 6);
        p += 8;
        for (let i = 0; i < count; i++) {
          if (i > 0) {
            if (p + 6 > b.length || b.readUInt32LE(p) !== SIBLING) throw new BlobError('sibling');
            kid = b.readUInt16LE(p + 4);
            p += 6;
          }
          o.kids.push(object(kid, depth + 1));
        }
        continue;
      }
      if (first === ONE_CHILD) { const kid = b.readUInt16LE(p + 4); p += 6; o.kids.push(object(kid, depth + 1)); continue; }
      if (p + 18 > b.length) throw new BlobError('cut');
      const id = b.readUInt16LE(p + 4), type = b.readUInt32LE(p + 6), size = b.readUInt32LE(p + 14);
      if (!TYPES.has(type) || p + 18 + size > b.length) throw new BlobError('record');
      o.recs.push({ id, type, data: b.subarray(p + 18, p + 18 + size) });
      if (id >= FIRST_SHIFTED) {
        shifted = true;
        const place = first < 0x10000 ? PLACES.get(cls * 0x10000 + first) : undefined;
        if (place !== undefined) { if (id === place) old++; else if (id === place + 1) library++; else throw new BlobError('numbering'); }
      }
      p += 18 + size;
    }
  };
  const root = object(b.readUInt16LE(8), 0);
  if ((old > 0 && library > 0) || (shifted && old + library === 0)) throw new BlobError('numbering');
  // (with no id of 454 or more, both numberings read the blob the same)
  return { version: library > 0 ? LIBRARY_NUMBERING : OLD_NUMBERING, header, root };
}

/** The id the current type library gives a property of a blob of numbering `version` (DesignBlob.version). */
export const libraryId = (id: number, version: number): number => (version === OLD_NUMBERING && id >= FIRST_SHIFTED ? id + 1 : id);
/** The name SaveAsText gives the property of a record, or undefined when it is not known. An embedded macro is `…EmMacro` in the text. */
export function propertyName(r: BlobRecord, version: number): string | undefined {
  const name = BLOB_PROPERTY_NAMES[libraryId(r.id, version)];
  return name !== undefined && r.type === MACRO && !name.endsWith('EmMacro') ? name.replace(/Macro$/, 'EmMacro') : name;
}
/** The value of a record that holds a whole number, or undefined: 1 byte unsigned, 2 or 4 bytes signed. The size is the
 *  data's, not always the type's (some shorts are kept on 4 bytes, some flags too). */
export function wholeNumber(r: BlobRecord): number | undefined {
  const d = r.data;
  return d.length === 1 ? d[0] : d.length === 2 ? d.readInt16LE(0) : d.length === 4 ? d.readInt32LE(0) : undefined;
}
