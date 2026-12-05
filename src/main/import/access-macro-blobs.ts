// Access import without Microsoft Access (research): macros read from their binary blob, written as the text SaveAsText gives.
// An embedded macro is a record of type 17 of a form or report blob; a standalone macro is MSysAccessStorage › Scripts › <n> › Blob.
// Both have the same layout (docs/analyse-access/form-blobs-macros.md): a header, then one fixed-size row per macro line, each
// followed by the strings it refers to. Anything not understood (an action number, a field, a byte left over) gives null for
// the whole macro, never a partial one.
import type MDBReader from 'mdb-reader';
import type { ExportMacro } from '../../shared/access-export';
import { MAX_ACCESS_TEXT, quoteAccessText } from '../../shared/access-text';
import { MAX_ACCESS_TEXTS } from './access-export';
import { readStorage, storageObjects } from './access-storage';

class MacroBlobError extends Error {}

// Header: the number of columns shown (u32), then 36 bytes that were the same in every macro (HEADER_TAIL; the u16 at 0x22 of the
// blob is 0x33, or 0x32 in the temporary clipboard macros, which are not read).
const HEADER = 0x28;
const HEADER_TAIL = Buffer.from('ffffffffffffffff00000200ffffffffffffffffffffffffffffffff0400330033000000', 'hex');
// Row: action (u16), row number (u16), 4 string fields, 10 argument slots (u16 each: the offset of the string in the row's strings,
// or NONE), the byte size of the strings (u16), the strings (UTF-16LE, each ended by a NUL), a NUL word.
const FIELDS = 4, SLOTS = 10, NONE = 0xffff;
const ROW_FIXED = 4 + 2 * (FIELDS + SLOTS) + 2;
// Fields: [0] is never used (a row that uses it is not understood).
const UNUSED = 0, COMMENT = 1, CONDITION = 2, MACRO_NAME = 3;
const MAX_BLOB = 4 * 1024 * 1024;
// Access allows 999 actions in a macro; the rows of its XML come after them. A row number over this is not a macro's: it would
// also make the text thousands of empty rows long (a row that is not stored is written `Begin`, `End`).
const MAX_ROW_NUMBER = 9999;
const VERSION = 196611, PUBLISH_OPTION = 1;
const CRLF = '\r\n';

/** Action numbers (0: no action, a row of a condition, a comment or a sub-macro name). Each was read by building a macro of that
 *  action with Access and reading its blob; 0, 2, 10, 16, 18, 36, 39, 42, 50, 74 and 75 are no action Access accepts today. */
const ACTIONS: Record<number, string> = {
  1: 'AddMenu', 3: 'ApplyFilter', 4: 'Beep', 5: 'CancelEvent', 6: 'Close', 7: 'CopyObject', 8: 'DoMenuItem', 9: 'Echo', 11: 'FindNext',
  12: 'FindRecord', 13: 'GoToControl', 14: 'GoToPage', 15: 'GoToRecord', 17: 'Hourglass', 19: 'Maximize', 20: 'Minimize', 21: 'MoveSize',
  22: 'MsgBox', 23: 'OpenForm', 24: 'OpenQuery', 25: 'OpenTable', 26: 'PrintOut', 27: 'Quit', 28: 'Requery', 29: 'RepaintObject',
  30: 'Rename', 31: 'Restore', 32: 'RunApp', 33: 'RunCode', 34: 'RunMacro', 35: 'RunSQL', 37: 'SelectObject', 38: 'SendKeys', 40: 'SetValue',
  41: 'SetWarnings', 43: 'ShowAllRecords', 44: 'StopAllMacros', 45: 'StopMacro', 46: 'OpenReport', 47: 'TransferDatabase',
  48: 'TransferSpreadsheet', 49: 'TransferText', 51: 'OutputTo', 52: 'DeleteObject', 53: 'OpenModule', 54: 'SendObject', 55: 'ShowToolbar',
  56: 'Save', 57: 'SetMenuItem', 58: 'RunCommand', 59: 'OpenDataAccessPage', 60: 'OpenView', 61: 'OpenDiagram', 62: 'OpenStoredProcedure',
  63: 'TransferSQLDatabase', 64: 'CopyDatabaseFile', 65: 'OpenFunction', 66: 'TransferSharePointList', 67: 'CloseDatabase', 68: 'NavigateTo',
  69: 'SearchForRecord', 70: 'SetProperty', 71: 'SingleStep', 72: 'ClearMacroError', 73: 'OnError', 76: 'SetTempVar', 77: 'RemoveAllTempVars',
  78: 'RemoveTempVar', 79: 'SetDisplayedCategories', 80: 'LockNavigationPane', 81: 'RunSavedImportExport', 82: 'SetLocalVar', 83: 'BrowseTo',
  84: 'SetParameter', 85: 'RunDataMacro', 86: 'SetOrderBy', 87: 'SetFilter', 88: 'RefreshRecord', 89: 'SetVariable', 90: 'ChangeView',
  91: 'RequeryRecords', 92: 'OpenPopup', 93: 'ClosePopup', 94: 'NewRecord', 95: 'DeleteRecord', 96: 'SaveRecord', 97: 'UndoRecord', 98: 'EditRecord',
};

// The arguments of an action are its slots, in order; but DoMenuItem keeps its first argument in the seventh slot and the four
// others in the first four. Read on a macro of each action built with Access, every argument given a value of its own (74
// actions that Access stores as rows: this one alone differs). A DoMenuItem with another slot in use is not understood.
const ARGUMENT_SLOTS = new Map<string, number[]>([['DoMenuItem', [6, 0, 1, 2, 3]]]);

/** A row of a macro. `args`: its arguments in the order of the text. */
interface Row { index: number; action: string | null; fields: (string | null)[]; args: (string | null)[] }
interface Macro { columns: number; rows: Row[] }

/** The rows of a macro blob. Throws MacroBlobError on anything it does not understand. */
function parseMacro(b: Buffer): Macro {
  if (b.length < HEADER || b.length > MAX_BLOB) throw new MacroBlobError('size');
  const columns = b.readUInt32LE(0);
  if (columns > 0x7fffffff || !b.subarray(4, HEADER).equals(HEADER_TAIL)) throw new MacroBlobError('header');
  const rows: Row[] = [];
  let p = HEADER, last = 0;
  while (p < b.length) {
    if (p + ROW_FIXED > b.length) throw new MacroBlobError('cut');
    const number = b.readUInt16LE(p), index = b.readUInt16LE(p + 2);
    const action = number === 0 ? null : ACTIONS[number];
    if (action === undefined) throw new MacroBlobError('action');
    if (index <= last || index > MAX_ROW_NUMBER) throw new MacroBlobError('order');
    last = index;
    const refs: number[] = [];
    for (let i = 0; i < FIELDS + SLOTS; i++) refs.push(b.readUInt16LE(p + 4 + 2 * i));
    const size = b.readUInt16LE(p + 4 + 2 * (FIELDS + SLOTS));
    p += ROW_FIXED;
    if (size % 2 || p + size + 2 > b.length || b.readUInt16LE(p + size) !== 0) throw new MacroBlobError('strings');
    const block = b.subarray(p, p + size);
    p += size + 2;
    // The references, in order of offset, must cut the strings exactly: no string left over, none shared.
    const texts = new Map<number, string>();
    let at = 0;
    for (const o of refs.filter((r) => r !== NONE).sort((x, y) => x - y)) {
      let end = o;
      if (o !== at) throw new MacroBlobError('offset');
      while (end + 1 < size && (block[end] !== 0 || block[end + 1] !== 0)) end += 2;
      if (end + 1 >= size) throw new MacroBlobError('unended');
      texts.set(o, block.toString('utf16le', o, end));
      at = end + 2;
    }
    if (at !== size) throw new MacroBlobError('left over');
    const text = (r: number): string | null => (r === NONE ? null : texts.get(r)!);
    const fields = refs.slice(0, FIELDS).map(text), slots = refs.slice(FIELDS).map(text);
    if (fields[UNUSED] !== null || (action === null && slots.some((a) => a !== null))) throw new MacroBlobError('shape');
    const order = action === null ? undefined : ARGUMENT_SLOTS.get(action);
    if (order && slots.some((a, slot) => a !== null && !order.includes(slot))) throw new MacroBlobError('shape');
    rows.push({ index, action, fields, args: order ? order.map((slot) => slots[slot]!) : slots });
  }
  return { columns, rows };
}

// The lines of the rows. A row with nothing in it is not stored: its place is a gap in the row numbers, written `Begin`, `End`.
function rowLines(m: Macro): string[] {
  const lines: string[] = [];
  const named = (name: string, v: string | null): void => { if (v !== null) lines.push(`    ${name} =${quoteAccessText(v)}`); };
  let next = 1;
  for (const row of m.rows) {
    for (; next < row.index; next++) lines.push('Begin', 'End');
    next = row.index + 1;
    lines.push('Begin');
    named('MacroName', row.fields[MACRO_NAME]!);
    named('Condition', row.fields[CONDITION]!);
    named('Action', row.action);
    named('Comment', row.fields[COMMENT]!);
    // the arguments up to the last one set; one left empty between two others is written empty
    const count = row.args.reduce((n, a, i) => (a === null ? n : i + 1), 0);
    for (let i = 0; i < count; i++) named('Argument', row.args[i] ?? '');
    lines.push('End');
  }
  return lines;
}

const isAxl = (r: Row): boolean => r.action === null && r.fields[COMMENT]?.startsWith('_AXL:') === true;
// A macro stored before Access 2010 holds rows only. When Access copies or upgrades the object it converts the macro: it writes
// the macro's XML (`_AXL:` comment rows), drops the empty rows, and gives an enumerated argument that holds no valid value the
// first value of its list. SaveAsText in the database itself writes the rows as stored, and so does this code, with one
// exception that changes what the import makes of the macro: an OpenForm whose window mode is no mode is given mode 0, as
// the conversion does (measured on the corpora, then with a macro of every action built with Access; see the notes). The other
// arguments of that kind (Close's save mode, MsgBox's type, FindRecord's match...) are written as stored.
const OPEN_FORM_WINDOW_MODE = 5, WINDOW_MODES = ['0', '1', '2', '3'];
function converted(m: Macro): void {
  for (const row of m.rows) {
    if (row.action === 'OpenForm' && !WINDOW_MODES.includes(row.args[OPEN_FORM_WINDOW_MODE] ?? '')) row.args[OPEN_FORM_WINDOW_MODE] = '0';
  }
}

function macroLines(data: Buffer, standalone: boolean): string[] | null {
  try {
    const m = parseMacro(data);
    const stored = m.rows.some(isAxl);
    if (!standalone && !stored) converted(m);
    return [`Version =${VERSION}`, `ColumnsShown =${m.columns}`, ...rowLines(m)];
  } catch {
    return null; // MacroBlobError, and anything else bad bytes could raise: never out of here
  }
}

/** The lines SaveAsText writes inside the `Begin … End` block of an embedded macro (`Version =…`, `ColumnsShown =…`, then one
 *  `Begin … End` block per row), not indented; null when the blob is not understood. A blob without the macro's XML (`_AXL:` comment
 *  rows) gives no XML either: Access only makes it when it converts the macro, and the import does not read it. */
export function macroBlobLines(data: Buffer): string[] | null {
  return macroLines(data, false);
}

/** The standalone macros of an Access file, each with the text SaveAsText gives for it (null: not understood, or the texts
 *  kept before it reach `cap` UTF-16 units together). `[]` when the file has no storage. */
export function readMacroBlobs(r: MDBReader, cap = MAX_ACCESS_TEXTS): ExportMacro[] {
  const storage = readStorage(r);
  if (!storage) return [];
  const out: ExportMacro[] = [];
  let kept = 0;
  for (const { name, blob } of storageObjects(storage, 'Scripts')) {
    if (name.startsWith('~')) continue;   // Access's own temporary macros (the clipboard's): left out, as the export leaves them out
    let text: string | null = null;
    const lines = blob && kept < cap ? macroLines(blob, true) : null;
    if (lines) {
      const columns = lines[1]!;   // `ColumnsShown =…`
      text = ['Version =' + VERSION, `PublishOption =${PUBLISH_OPTION}`, columns, ...lines.slice(2)].join(CRLF) + CRLF;
      if (text.length > MAX_ACCESS_TEXT) text = null;
    }
    kept += text?.length ?? 0;
    out.push({ name, text, ...(text === null ? { reason: 'fileNotRead' as const } : {}) });
  }
  return out;
}
