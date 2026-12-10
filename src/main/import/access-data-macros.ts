// The data macros of an Access file (batch 17): each table keeps them in the LvExtra blob of its MSysObjects row, as the UTF-16 text of one
// `<DataMacro>` element per event or named macro (measured on files made with hidden Access 365). Read from the file alone; the XML is read by
// shared/macro/data-macro-xml.ts, the same code as the designer's clipboard.
import type MDBReader from 'mdb-reader';
import { noteUnread } from '../links/access-guard';
import { dataMacrosFromXml } from '../../shared/macro/data-macro-xml';
import type { DataMacros } from '../../shared/macro/data-macro';

export interface FileDataMacros { macros: DataMacros; /** actions that exist in Access and not here (SendEmail): kept as comments */ left: string[] }
/** The data macros of the tables of the file, by lower-case table name. A table whose macros cannot be read is left out. */
export function readDataMacros(r: MDBReader): Map<string, FileDataMacros> {
  const out = new Map<string, FileDataMacros>();
  let rows: { Name: string; Type: number; LvExtra: Buffer | null }[];
  try { rows = r.getTable('MSysObjects').getData({ columns: ['Name', 'Type', 'LvExtra'] }) as typeof rows; } catch (e) { noteUnread(e, 'MSysObjects'); return out; }
  for (const o of rows) {
    if (o.Type !== 1 || !o.LvExtra || o.LvExtra.length < 64 || /^(MSys|~)/i.test(o.Name)) continue;
    const blocks = [...o.LvExtra.toString('utf16le').matchAll(/<DataMacro\b[\s\S]*?<\/DataMacro>/g)].map((m) => m[0]);
    if (blocks.length === 0) continue;
    const read = dataMacrosFromXml(`<?xml version="1.0"?><DataMacros>${blocks.join('')}</DataMacros>`);
    if (read && (read.macros.events || read.macros.named)) out.set(o.Name.toLowerCase(), { macros: read.macros, left: read.unknown });
  }
  return out;
}
