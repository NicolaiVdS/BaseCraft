// Export to an RTF file Word opens (Access's « Word RTF File »): the source as a table, the header row bold and repeated on each page.
// Read page by page like the other exports, written to `<file>.bc-tmp`, renamed. Region formats as the text export writes them.
import { open, type FileHandle } from 'node:fs/promises';
import type { ExportResult } from '../../shared/exchange';
import { exportCell, guardText, type CellTexts } from '../../shared/export-format';
import type { SourceField, SourcePage } from '../../shared/record-source';
import { stoppedOf, viaTemp, writeFailed } from './atomic-file';
import { EXPORT_PAGE } from './export-text';

export interface RtfExport {
  name: string;
  fields: SourceField[];
  page(offset: number, limit: number): Promise<SourcePage>;
  path: string;
  texts: CellTexts;
  tick?(done: number, total: number): Promise<void>;
}

/** RTF text: \ { } escaped, line breaks \line, every character above ASCII as \uN? (a signed 16-bit number, a surrogate pair as two). */
export function rtfText(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 0x5c || c === 0x7b || c === 0x7d) out += `\\${s[i]}`;
    else if (c === 0x0d) { if (s.charCodeAt(i + 1) === 0x0a) i++; out += '\\line '; }
    else if (c === 0x0a) out += '\\line ';
    else if (c === 0x09) out += '\\tab ';
    else if (c < 0x20) out += ' ';
    else if (c > 0x7e) out += `\\u${c > 0x7fff ? c - 0x10000 : c}?`;
    else out += s[i];
  }
  return out;
}

export async function writeRtfExport(x: RtfExport): Promise<ExportResult> {
  const { fields } = x;
  const wide = fields.length > 6;
  const total = wide ? 13400 : 9360;
  const w = Math.max(700, Math.floor(total / Math.max(1, fields.length)));
  const edge = '\\brdrs\\brdrw10';
  const cellx = fields.map((_, i) => `\\clbrdrt${edge}\\clbrdrl${edge}\\clbrdrb${edge}\\clbrdrr${edge}\\cellx${(i + 1) * w}`).join('');
  const row = (cells: string[], header: boolean) => `\\trowd\\trgaph70${header ? '\\trhdr' : ''}${cellx}\r\n`
    + cells.map((c) => `\\pard\\intbl ${header ? '\\b ' : ''}${c}${header ? '\\b0 ' : ''}\\cell`).join('') + '\\row\r\n';
  let handle: FileHandle | undefined;
  const put = async (text: string) => { try { await handle!.write(text, null, 'ascii'); } catch (e) { throw writeFailed(e); } };
  return viaTemp(x.path, async (tmp) => {
    try {
      try { handle = await open(tmp, 'w'); } catch (e) { throw writeFailed(e); }
      await put(`{\\rtf1\\ansi\\ansicpg1252\\deff0{\\fonttbl{\\f0\\fswiss Calibri;}}\\viewkind4${wide ? '\\landscape\\paperw15840\\paperh12240\\margl1200\\margr1200' : ''}\\f0\\fs20\r\n`
        + `{\\pard\\b ${rtfText(x.name)}\\b0\\par}\r\n` + row(fields.map((f) => rtfText(guardText(f.name, x.texts))), true));
      let rows = 0, count = 0;
      for (;;) {
        const page = await x.page(rows, EXPORT_PAGE);
        if (rows === 0) count = page.total;
        let text = '';
        for (const r of page.rows) text += row(fields.map((f, i) => rtfText(exportCell(r[i] ?? null, f, x.texts) ?? '')), false);
        if (text) await put(text);
        rows += page.rows.length;
        if (page.rows.length) await x.tick?.(rows, Math.max(count, rows));
        if (page.rows.length < EXPORT_PAGE) break;
      }
      await put('}\r\n');
      try { await handle.close(); handle = undefined; } catch (e) { throw writeFailed(e); }
      return { ok: true, rows, warnings: { unmappable: 0, truncated: 0, ambiguous: 0 } };
    } catch (e) {
      await handle?.close().catch(() => {});
      throw e;
    }
  }, stoppedOf(x.tick));
}
