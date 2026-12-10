// Access import (research): the theme of an Access file, read from the file itself. Access keeps it as a .thmx attached to a row of
// the system table MSysResources (Type `thmx`); the attachment's bytes sit in a hidden table next to it (one row per attachment:
// FileType, FileData). That hidden table is read directly: the reader's own decoding of attachments inflates every one of them,
// with no limit on the size. The bytes come from a file of unknown origin: every size is capped, any defect gives "no theme".
import { inflateSync } from 'node:zlib';
import type MDBReader from 'mdb-reader';
import { noteUnread } from '../links/access-guard';
import type { AccessTheme } from '../../shared/access-theme';
import type { ThemeSlot } from '../../shared/design/theme';
import { thmxTheme } from '../thmx';

type Row = Record<string, unknown>;
const FLAT = /^f_[0-9A-Fa-f]{32}_Data$/;   // the hidden table of an attachment column named Data
const OWNER = 'MSysResources_Data';        // its column that points back at MSysResources
const MAX_TABLES = 64;                     // tables looked at for that column
const MAX_ROWS = 10000;                    // resources (themes and shared pictures) looked at
const MAX_CANDIDATES = 8;                  // rows whose bytes are read to see whether they are the theme
const MAX_THMX = 10 * 1024 * 1024;         // the theme file once inflated
// Access's colour index, in the theme's own slots.
const INDEX: readonly ThemeSlot[] = ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'];

/** The file an attachment holds: `0|1` (stored or deflated) and a length, then a header whose first number is its own length,
 *  then the file. null: not that. */
export function attachmentFile(data: Uint8Array): Buffer | null {
  try {
    const b = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    if (b.length < 12) return null;
    const flag = b.readUInt32LE(0), length = b.readUInt32LE(4);
    if (flag > 1 || (flag === 0 && b.length - 8 > MAX_THMX)) return null;
    const content = flag === 1 ? inflateSync(b.subarray(8), { maxOutputLength: MAX_THMX }) : b.subarray(8);
    const header = content.length < 4 ? 0 : content.readUInt32LE(0);
    const end = Math.min(length, content.length);
    return header < 4 || header >= end ? null : content.subarray(header, end);
  } catch { return null; }
}

/** The theme of the file, or null: none, several (the one in use is named by a database property this does not read), or not
 *  understood. Never throws. */
export async function readAccessTheme(r: MDBReader): Promise<AccessTheme | null> {
  try {
    const kinds = r.getTable('MSysResources').getData({ columns: ['Type'], rowLimit: MAX_ROWS }) as Row[];
    if (kinds.filter((x) => typeof x.Type === 'string' && x.Type.toLowerCase() === 'thmx').length !== 1) return null;
    const names = (r.getTable('MSysObjects').getData({ columns: ['Name'] }) as Row[])
      .map((x) => x.Name).filter((n): n is string => typeof n === 'string' && FLAT.test(n)).slice(0, MAX_TABLES);
    for (const name of names) {
      let t;
      try { t = r.getTable(name); } catch (e) { noteUnread(e, name); continue; }
      if (!t.getColumns().some((c) => c.name === OWNER)) continue;
      // The types first (short), then the bytes of the rows that can be the theme: a file can hold many large shared pictures.
      // The theme's row is typed `thmx`, or not typed at all (seen in files of two real applications): the one that reads as a theme.
      const at = (t.getData({ columns: ['FileType'], rowLimit: MAX_ROWS }) as Row[])
        .flatMap((x, i) => (x.FileType === null || x.FileType === '' || (typeof x.FileType === 'string' && x.FileType.toLowerCase() === 'thmx') ? [i] : []));
      const found: AccessTheme[] = [];
      for (const i of at.slice(0, MAX_CANDIDATES)) {
        const row = (t.getData({ columns: ['FileData'], rowOffset: i, rowLimit: 1 }) as Row[])[0];
        const file = row?.FileData instanceof Uint8Array ? attachmentFile(row.FileData) : null;
        if (!file) continue;
        try {
          const theme = await thmxTheme(file);
          found.push({ fonts: [theme.fonts.major, theme.fonts.minor], colors: INDEX.map((s) => theme.colors.light[s].slice(1)) });
        } catch { /* not a theme */ }
      }
      return found.length === 1 ? found[0]! : null;
    }
  } catch (e) { noteUnread(e, 'MSysResources'); /* no theme */ }
  return null;
}
