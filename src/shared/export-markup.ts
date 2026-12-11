// XML and HTML export (F1, F5): names, escaping and value texts. Pure module, used by the data process and the tests.
import type { SqlValue } from './coerce';
import { plainNumber } from './import-text';
import type { SourceField } from './record-source';

/** An XML element name from a field or table name, as Access writes it: a character a name cannot hold becomes `_xHHHH_`
 *  (a space is `_x0020_`), UTF-16 unit by unit (a surrogate pair is two escapes, which the reader joins again). */
export function xmlName(name: string): string {
  let out = '';
  for (let i = 0; i < name.length; i++) {
    const c = name[i]!;
    const ok = i === 0 ? /[\p{L}_]/u.test(c) : /[\p{L}\p{N}_.\-]/u.test(c);
    out += ok ? c : `_x${name.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0')}_`;
  }
  return out || '_x0020_';
}

/** The name an `xmlName` escape stands for (the import reads Access's files back). */
export const xmlUnname = (s: string): string => s.replace(/_x([0-9A-Fa-f]{4})_/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));

/** What XML 1.0 cannot carry: most control characters, U+FFFE and U+FFFF. They are left out of an XML file (and counted by `xmlText`). */
// eslint-disable-next-line no-control-regex
const XML_UNSAFE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\uFFFE\uFFFF]/g;

/** Text for element content: & < > escaped, a carriage return written `&#13;` (a reader turns a raw one into a line feed), the characters XML 1.0
 *  cannot carry left out: `lost.count` is how many. */
export function xmlText(s: string, lost?: { count: number }): string {
  return s.replace(XML_UNSAFE, () => { if (lost) lost.count++; return ''; }).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#13;');
}

/** Access's data format: dates `YYYY-MM-DDTHH:MM:SS`, Yes/No 1 or 0, numbers and text as stored; null: no element (undefined). */
export function xmlValue(v: SqlValue, f: SourceField): string | undefined {
  if (v === null) return undefined;
  if (f.type === 'yesNo') return v === 0 || v === '0' ? '0' : '1';
  if (f.type === 'dateTime') {
    const m = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}:\d{2}))?/.exec(String(v));
    return m ? `${m[1]}T${m[2] ?? '00:00:00'}` : String(v);
  }
  if (f.type === 'number' || f.type === 'currency') return plainNumber(String(v)); // digits, not -2.5e-7: the importer reads numbers without an exponent
  return String(v);
}

/** The embedded schema written when a table has no row: Access's shape (dataroot, the record element, its fields in order), so the
 *  file still says what the table holds and reads back as an empty table. */
export function xmlSchema(row: string, fields: SourceField[]): string {
  const xsd: Partial<Record<SourceField['type'], string>> = { number: 'xsd:double', currency: 'xsd:decimal', autoNumber: 'xsd:int', dateTime: 'xsd:dateTime', yesNo: 'xsd:boolean' };
  const typeOf = (f: SourceField) => (f.type === 'number' && f.props.numberSize !== 'double' && f.props.numberSize !== 'single' ? 'xsd:int' : xsd[f.type]) ?? 'xsd:string';
  return [
    '<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema">',
    '<xsd:element name="dataroot"><xsd:complexType><xsd:sequence>',
    `<xsd:element ref="${row}" minOccurs="0" maxOccurs="unbounded"/>`,
    '</xsd:sequence></xsd:complexType></xsd:element>',
    `<xsd:element name="${row}"><xsd:complexType><xsd:sequence>`,
    ...fields.map((f) => `<xsd:element name="${xmlName(f.name)}" minOccurs="0" type="${typeOf(f)}"/>`),
    '</xsd:sequence></xsd:complexType></xsd:element>',
    '</xsd:schema>',
    '',
  ].join('\r\n');
}

/** One row as an element named `row`: one child element per field that has a value. */
export function xmlRow(row: string, fields: SourceField[], values: SqlValue[], lost?: { count: number }, guard?: (text: string) => string): string {
  let out = `<${row}>\r\n`;
  fields.forEach((f, i) => {
    const t = xmlValue(values[i] ?? null, f);
    if (t !== undefined) { const n = xmlName(f.name); out += `<${n}>${xmlText(guard ? guard(t) : t, lost)}</${n}>\r\n`; }
  });
  return out + `</${row}>\r\n`;
}

/** Text for HTML content and double-quoted attributes. */
export const htmlText = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
