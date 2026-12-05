// Access import without Microsoft Access (research): the forms and reports of a file, read from the blob Access keeps for each
// one (access-blob-tree.ts) and written as the text SaveAsText gives, which the import already reads.
// Format notes: docs/analyse-access/form-blobs.md. Anything not understood is left out or refused, never guessed.
import type MDBReader from 'mdb-reader';
import type { ExportDesign } from '../../shared/access-export';
import { MAX_ACCESS_TEXT, quoteAccessText } from '../../shared/access-text';
import { layoutCells, layoutProperties } from './access-blob-layouts';
import { BlobError, FLAG, BYTE, SHORT, LONG, SINGLE, TEXT, LONG_TEXT, MACRO, parseDesignBlob, propertyName, wholeNumber, type BlobObject, type BlobRecord, type DesignBlob } from './access-blob-tree';
import { MAX_ACCESS_TEXTS } from './access-export';
import { macroBlobLines } from './access-macro-blobs';
import { readStorage, storageObjects } from './access-storage';
import { readVbaStorage, type VbaStorage } from './access-vba-storage';

export { BlobError, LIBRARY_NUMBERING, OLD_NUMBERING, libraryId, parseDesignBlob, propertyName } from './access-blob-tree';
export type { BlobObject, BlobRecord, DesignBlob } from './access-blob-tree';

const CLASSES: Record<number, string> = {
  100: 'Label', 101: 'Rectangle', 102: 'Line', 103: 'Image', 104: 'CommandButton', 105: 'OptionButton', 106: 'CheckBox', 107: 'OptionGroup',
  108: 'BoundObjectFrame', 109: 'TextBox', 110: 'ListBox', 111: 'ComboBox', 112: 'Subform', 113: 'Chart', 114: 'UnboundObjectFrame', 118: 'PageBreak',
  119: 'CustomControl', 122: 'ToggleButton', 123: 'Tab', 124: 'Page', 126: 'Attachment', 127: 'EmptyCell', 128: 'WebBrowser', 129: 'NavigationControl',
  130: 'NavigationButton', 133: 'ModernChart', 134: 'Edge', 150: 'Form', 151: 'Report', 152: 'Section', 153: 'FormHeader', 154: 'FormFooter',
  155: 'PageHeader', 156: 'PageFooter', 157: 'BreakHeader', 158: 'BreakFooter', 159: 'BreakLevel',
};
const FORM = 150, REPORT = 151, EMPTY_CELL = 'EmptyCell';

// A fraction as the text has it (`95.0`, `12.5`); null for what has no such form (not a number, an exponent).
const FRACTION = /^-?\d+\.\d+$/;
const decimal = (f: number): string | null => { const s = Number.isInteger(f) ? f.toFixed(1) : String(f); return FRACTION.test(s) ? s : null; };

/** A property to write besides the records: its name and its value. */
export type AddedProperty = [name: string, value: number | string];

/** What the text of a design takes from elsewhere than the plain records. */
export interface BlobTextHooks {
  /** The lines of an embedded macro (the inside of its `Begin … End` block, not indented), or null when it is not understood. */
  macro?: (data: Buffer) => string[] | null
  /** Properties to write for an object besides its records (a name given here replaces the record of that name). */
  extra?: (blob: DesignBlob) => Map<BlobObject, AddedProperty[]>
  /** Empty cells of a layout to write as the last children of an object (a section): the properties of each. */
  cells?: (blob: DesignBlob) => Map<BlobObject, AddedProperty[][]>
  /** The source of the code-behind module, written after the design as SaveAsText does; null or '': none. */
  code?: string | null
}

// The lines of one property, as SaveAsText writes them (`pad`: the indent of the object's properties). SaveAsText cuts a text
// over 80 characters into several quoted lines, which a reader joins: one line is written here.
function propertyLines(name: string, r: BlobRecord, pad: string, hooks: BlobTextHooks): string[] {
  const d = r.data;
  switch (r.type) {
    case FLAG: case BYTE: case SHORT: case LONG: {
      if (r.type === FLAG && d.length === 0) return [`${pad}${name} = NotDefault`];
      const n = wholeNumber(r);
      if (n !== undefined) return [`${pad}${name} =${n}`];
      break; // a number of another size: its bytes, as for a type without a text form
    }
    case SINGLE: {
      if (d.length !== 4) break;
      const s = decimal(d.readFloatLE(0));
      return s === null ? [] : [`${pad}${name} =${s}`]; // a value the text has no form for is left out, as a property without a name is
    }
    case TEXT: case LONG_TEXT: return [`${pad}${name} =${quoteAccessText(d.toString('utf16le'))}`];
    case MACRO: {
      const inside = hooks.macro?.(d) ?? null;
      if (inside === null) return [];
      const lines = [`${pad}${name} = Begin`];
      for (const l of inside) lines.push(`${pad}    ${l}`);
      lines.push(`${pad}End`);
      return lines;
    }
    default:
  }
  const lines = [`${pad}${name} = Begin`];
  for (let p = 0; p < d.length; p += 32) lines.push(`${pad}    0x${d.subarray(p, p + 32).toString('hex')}${p + 32 < d.length ? ' ,' : ''}`);
  lines.push(`${pad}End`);
  return lines;
}

/** The SaveAsText text of a design blob: what Access writes for the object in the database that holds it, but its
 *  `PublishOption` and `Checksum` header lines (not in the blob; no reader of the import uses them) and the record without a name
 *  (id 0). Throws BlobError when the blob is not understood, or when its text would be over the import's limit. */
export function designBlobText(b: Buffer, hooks: BlobTextHooks = {}): string {
  const blob = parseDesignBlob(b);
  const { version, root } = blob;
  if (root.cls !== FORM && root.cls !== REPORT) throw new BlobError('root');
  const extra = hooks.extra?.(blob), cells = hooks.cells?.(blob);
  // The text is counted as it grows: a blob can hold what writes far more text than it has bytes (an embedded macro per record,
  // each with thousands of empty rows), and a text over the limit is not read anyway.
  const lines: string[] = [];
  let size = hooks.code?.length ?? 0;
  const emit = (more: string[]): void => {
    for (const l of more) { size += l.length + 2; lines.push(l); }
    if (size > MAX_ACCESS_TEXT) throw new BlobError('size');
  };
  emit([`Version =${blob.header.version}`, `VersionRequired =${blob.header.required}`]);
  const written = (pad: string, [name, value]: AddedProperty): string => `${pad}${name} =${typeof value === 'number' ? value : quoteAccessText(value)}`;
  const write = (o: BlobObject, depth: number): void => {
    const cls = CLASSES[o.cls];
    if (cls === undefined) throw new BlobError(`class ${o.cls}`);
    const pad = '    '.repeat(depth), inner = `${pad}    `;
    emit([`${pad}Begin ${cls}`]);
    const added = extra?.get(o) ?? [];
    for (const r of o.recs) {
      const name = propertyName(r, version);
      if (name !== undefined && !added.some(([n]) => n === name)) emit(propertyLines(name, r, inner, hooks));
    }
    emit(added.map((a) => written(inner, a)));
    // SaveAsText ends every form and report with this property, which no blob holds
    if (o === root) emit([`${inner}NoSaveCTIWhenDisabled =1`]);
    const empty = cells?.get(o) ?? [];
    if (o.kids.length || empty.length) {
      emit([`${inner}Begin`]);
      for (const k of o.kids) write(k, depth + 2);
      for (const cell of empty) emit([`${inner}    Begin ${EMPTY_CELL}`, ...cell.map((a) => written(`${inner}        `, a)), `${inner}    End`]);
      emit([`${inner}End`]);
    }
    emit([`${pad}End`]);
  };
  write(root, 0);
  const text = lines.join('\r\n') + '\r\n';
  return hooks.code ? `${text}${root.cls === FORM ? 'CodeBehindForm' : 'CodeBehindReport'}\r\n${hooks.code}` : text;
}

/** The forms and reports of an Access file, each with its text (null: its blob is missing, not understood, or over the limit;
 *  once the texts kept reach `cap` UTF-16 units together, the following objects get none). Access's own temporary objects
 *  (`~…`) are left out, as the export leaves them out. `[]` when the file has no storage.
 *  `vba`: the file's VBA when the caller has read it already. */
export function readDesignBlobs(r: MDBReader, vba?: VbaStorage, cap = MAX_ACCESS_TEXTS): ExportDesign[] {
  const storage = readStorage(r);
  if (!storage) return [];
  const { codeBehind: code, codeNotRead } = vba ?? readVbaStorage(r);
  const out: ExportDesign[] = [];
  let kept = 0;
  for (const [folder, kind] of [['Forms', 'form'], ['Reports', 'report']] as const) {
    for (const { name, blob } of storageObjects(storage, folder)) {
      if (name.startsWith('~')) continue;
      let text: string | null = null;
      // Nothing an object's bytes hold may stop the import: what cannot be read gives a text of null (a line of the report).
      if (blob && kept < cap) {
        try { text = designBlobText(blob, { macro: macroBlobLines, extra: layoutProperties, cells: layoutCells, code: code(kind, name) }); }
        catch { text = null; }
      }
      kept += text?.length ?? 0;
      out.push({ kind, name, text, ...(text === null ? { reason: 'fileNotRead' as const } : codeNotRead(kind, name) ? { codeNotRead: true as const } : {}) });
    }
  }
  return out;
}
