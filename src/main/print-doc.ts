// The pure parts of report printing, shared by the desktop (report-print.ts, Electron) and the web server (src/server/pdf.ts, headless Chromium): what the
// print page may load, and the name of the PDF. No Electron import.
import { FONT_FILES } from '../shared/fonts';

export const PRINT_SCHEME = 'bc-print';
export const PREFIX = `${PRINT_SCHEME}://doc/`;
export const FONTS = new Set(Object.values(FONT_FILES).flatMap((f) => Object.values(f)));

/** What a bc-print URL serves: a job's document, or an embedded font file (exact allowlist). Anything else: null (404). */
export function resolvePrintRequest(url: string, docs: ReadonlyMap<string, string>, prefix = PREFIX): { kind: 'doc'; html: string } | { kind: 'font'; file: string } | null {
  if (!url.startsWith(prefix)) return null;
  let rest: string;
  try { rest = decodeURIComponent(url.slice(prefix.length)); } catch { return null; } // decoded once
  if (rest.includes('..') || rest.includes('\\')) return null;
  if (rest.startsWith('fonts/')) {
    const file = rest.slice('fonts/'.length);
    return FONTS.has(file) ? { kind: 'font', file } : null; // exact names: no subfolder, no other file
  }
  const html = docs.get(rest);
  return html === undefined ? null : { kind: 'doc', html };
}

/** File name proposed for the PDF: the report's name, characters Windows refuses replaced by '_', cut to 200 characters
 *  (file systems refuse a name past 255 bytes or UTF-16 units; an external tool may name a report at length, C8), without
 *  trailing dots and spaces; a Windows device name (CON, NUL, COM1…, extension or not) gets a leading '_'. */
export function pdfFileName(name: string): string {
  const stem = Array.from(name.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_')).slice(0, 200).join('').replace(/[. ]+$/, '');
  return `${stem === '' || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(stem) ? `_${stem}` : stem}.pdf`;
}

