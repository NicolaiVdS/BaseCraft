// XML import (F1): a flat file, as Access writes it (<dataroot> > one element per record > one element per field), becomes records
// of canonical texts, which the Excel/text import engine types and writes. A hand reader for this shape only: no DTD, no entity
// declaration (a <!DOCTYPE> is refused, so nothing external is ever resolved), no dependency.
import { readFileSync, statSync } from 'node:fs';
import { MAX_EXCEL_BYTES } from '../../shared/exchange';
import { xmlUnname } from '../../shared/export-markup';
import { MAX_IMPORT_FIELDS } from '../../shared/import-text';
import { LIMITS } from './xlsx-read';

export interface FlatXml { row: string; columns: string[]; rows: string[][] }

/** One token of the text: [cdata, dtd, close, name, attributes, selfClose, chars]. A hand scanner, linear in the size of the text (the regular
 *  expression it replaces backtracked: a few kilobytes of `<` took minutes). Same tokens: a comment, `<?…?>`, CDATA, a DOCTYPE or ENTITY start,
 *  a tag (name = what follows `<` or `</` up to a space, `/`, `>`, `!` or `?`; attributes = up to the first `>`, which ends the tag even in a
 *  quoted value: attributes are ignored anyway), else text up to the next `<`. A `<` that starts nothing is skipped. */
type Token = [cdata: string | undefined, dtd: boolean, close: boolean, name: string | undefined, attributes: string, selfClose: boolean, chars: string | undefined];
export function* tokens(text: string): Generator<Token> {
  const n = text.length;
  // an end marker not found from one place is not found from any later one: asked once
  const absent = { comment: false, pi: false, cdata: false, gt: false };
  const NO_NAME = /[\s/>!?]/;
  const at = (i: number, lit: string) => text.substr(i, lit.length).toUpperCase() === lit;
  let i = 0, nextGt = -1;
  while (i < n) {
    if (text.charCodeAt(i) !== 60) { // text up to the next <
      let j = text.indexOf('<', i);
      if (j < 0) j = n;
      yield [undefined, false, false, undefined, '', false, text.slice(i, j)];
      i = j;
      continue;
    }
    if (text.startsWith('<!--', i) && !absent.comment) {
      const e = text.indexOf('-->', i + 4);
      if (e >= 0) { yield [undefined, false, false, undefined, '', false, undefined]; i = e + 3; continue; }
      absent.comment = true;
    }
    if (text.startsWith('<?', i) && !absent.pi) {
      const e = text.indexOf('?>', i + 2);
      if (e >= 0) { yield [undefined, false, false, undefined, '', false, undefined]; i = e + 2; continue; }
      absent.pi = true;
    }
    if (at(i, '<![CDATA[') && !absent.cdata) {
      const e = text.indexOf(']]>', i + 9);
      if (e >= 0) { yield [text.slice(i + 9, e), false, false, undefined, '', false, undefined]; i = e + 3; continue; }
      absent.cdata = true;
    }
    if (at(i + 1, '!DOCTYPE') || at(i + 1, '!ENTITY')) { yield [undefined, true, false, undefined, '', false, undefined]; return; }
    // a tag: needs a `>` after its name; the first one ends it
    const close = text.charCodeAt(i + 1) === 47;
    const start = i + (close ? 2 : 1);
    let end = start;
    while (!absent.gt && end < n && !NO_NAME.test(text[end]!)) end++;
    let gt = -1;
    if (!absent.gt && end > start) {
      if (nextGt < end) { nextGt = text.indexOf('>', end); if (nextGt < 0) absent.gt = true; } // the next `>` is looked for once for all the starts before it
      gt = nextGt;
    }
    if (gt >= 0) {
      const attrs = text.slice(end, gt);
      const selfClose = attrs.endsWith('/');
      yield [undefined, false, close, text.slice(start, end), selfClose ? attrs.slice(0, -1) : attrs, selfClose, undefined];
      i = gt + 1;
      continue;
    }
    i++; // starts nothing: skipped
  }
}
const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** The five predefined entities and numeric references; any other `&…;` stays as written (nothing is looked up anywhere). */
export const xmlDecode = (s: string): string => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi, (m, hex?: string, dec?: string, name?: string) => {
  if (name) return ENTITY[name.toLowerCase()]!;
  const n = hex ? parseInt(hex, 16) : parseInt(dec!, 10);
  return Number.isSafeInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
});

/** Access writes `2026-01-15T00:00:00`; the import engine reads `2026-01-15 00:00:00`. A fraction or a zone is dropped. */
// ponytail: the zone designator is dropped, not applied: the clock time in the file is kept as it is.
const isoDate = (v: string): string => v.replace(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?$/, '$1 $2');

/** Throws bc:xmlUnsupported (not XML of this shape, a DTD, a field with children). Elements named xs:/xsd: at the record level (an
 *  embedded schema) are skipped; attributes are ignored. */
export function parseFlatXml(text: string): FlatXml {
  const bad = () => new Error('bc:xmlUnsupported');
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const columns: string[] = [];
  let row: string | null = null;
  const records: Map<string, string>[] = [];
  let cur: Map<string, string> | null = null;
  let field: string | null = null;
  let fieldText = '';
  let depth = 0, skip = 0, rootSeen = false;
  const finishRow = () => {
    records.push(cur!);
    cur = null;
    if (records.length * columns.length > LIMITS.tableCells) throw new Error('bc:fileTooLarge'); // the table built at the end: records x fields
  };
  const known = new Set<string>();
  for (const [cdata, dtd, close, name, , selfClose, chars] of tokens(body)) {
    if (dtd) throw bad();
    if (name === undefined) { // text, CDATA, comment, declaration
      if (depth === 3) fieldText += cdata ?? (chars !== undefined ? xmlDecode(chars) : '');
      else if (chars !== undefined && chars.trim() !== '' && skip === 0) throw bad(); // text between elements
      continue;
    }
    if (close) {
      if (skip > 0) { skip--; continue; }
      if (depth === 3) { if (!cur!.has(field!)) cur!.set(field!, isoDate(fieldText)); }
      else if (depth === 2) finishRow();
      depth--;
      continue;
    }
    if (skip > 0) { if (!selfClose) skip++; continue; }
    if (depth === 0) { if (rootSeen) throw bad(); rootSeen = true; depth = selfClose ? 0 : 1; continue; }
    if (depth === 1) { // a record, or an embedded schema
      const n = xmlUnname(name);
      if (/^(xs|xsd):/i.test(name) || (row !== null && n !== row)) { if (!selfClose) skip = 1; continue; } // not a record
      row ??= n;
      cur = new Map();
      if (selfClose) finishRow(); else depth = 2;
      continue;
    }
    if (depth === 2) { // a field
      field = xmlUnname(name);
      if (!known.has(field)) {
        known.add(field); columns.push(field);
        if (columns.length > MAX_IMPORT_FIELDS) throw new Error(`bc:tooManyColumns|${MAX_IMPORT_FIELDS}|${columns.length}`); // before any row is built
      }
      if (selfClose) { if (!cur!.has(field)) cur!.set(field, ''); } else { fieldText = ''; depth = 3; }
      continue;
    }
    throw bad(); // an element inside a field
  }
  if (row === null && depth === 0) { // no record: the embedded schema (what an empty table exports) names the record element and its fields
    const names: string[] = [];
    const open = /<(xs|xsd):schema\b/i.exec(body);
    const last = open ? new RegExp(`</${open[1]}:schema>`, 'gi') : null;
    if (open && last) {
      last.lastIndex = open.index;
      const end = last.exec(body);
      if (end) {
        for (const [, , close, tag, attrs] of tokens(body.slice(open.index, end.index))) {
          const nm = tag !== undefined && !close && /^(xs|xsd):element$/i.test(tag) ? /\bname="([^"]*)"/.exec(attrs) : null;
          if (nm) names.push(xmlUnname(xmlDecode(nm[1]!)));
        }
      }
    }
    if (names.length > 2) return { row: names[1]!, columns: names.slice(2), rows: [] };
  }
  if (row === null || columns.length === 0 || depth !== 0) throw bad();
  return { row, columns, rows: records.map((m) => columns.map((c) => m.get(c) ?? '')) }; // a column first seen in a later record is empty before
}

/** The file (a path chosen in the open dialog, checked by the caller), size-limited, read as UTF-8 text. */
export function readFlatXml(path: string): FlatXml {
  if (statSync(path).size > MAX_EXCEL_BYTES) throw new Error('bc:fileTooLarge');
  return parseFlatXml(readFileSync(path, 'utf8'));
}
