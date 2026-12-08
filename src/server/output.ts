// Downloads built by the server (G4): the limits that bound one request's work, and the small pure checks of what a browser sends.
import type { ExportFormat } from '../shared/web-app';

export interface OutputLimits {
  /** The longest document a PDF is made from (16 MB of text). */
  maxHtmlBytes: number;
  /** The longest picture inlined in a document (8 MB of bytes). */
  maxImageBytes: number;
  /** Rows of one export (100 000) and bytes of its file (100 MB). */
  maxExportRows: number;
  maxExportBytes: number;
  /** Text cells a spreadsheet would read as a formula get a leading apostrophe in CSV, XML and HTML exports (true). */
  neutralise: boolean;
}
export const DEFAULT_LIMITS: OutputLimits = { maxHtmlBytes: 16 * 1024 ** 2, maxImageBytes: 8 * 1024 ** 2, maxExportRows: 100_000, maxExportBytes: 100 * 1024 ** 2, neutralise: true };

/** The export formats a browser may name (pdf is the report route's). */
export const DATA_FORMATS: readonly ExportFormat[] = ['csv', 'xlsx', 'xml', 'html'];
export const FILE_EXTENSION: Record<string, string> = { csv: 'csv', xlsx: 'xlsx', xml: 'xml', html: 'html' };
export const FILE_TYPE: Record<string, string> = { csv: 'text/csv; charset=utf-8', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xml: 'application/xml', html: 'text/html; charset=utf-8' };

/** Whether a picture inlined in the document (`data:image/...;base64,`) is longer than `maxBytes`: the document is refused before Chromium sees it. */
export function oversizedPicture(html: string, maxBytes: number): boolean {
  const limit = Math.ceil((maxBytes * 4) / 3);
  for (const m of html.matchAll(/data:[a-z0-9.+/-]*;base64,[A-Za-z0-9+/=]*/gi)) if (m[0].length > limit) return true;
  return false;
}

/** An Excel sheet name: no \ / ? * [ ] :, at most 31 characters, never empty. */
export const sheetName = (n: string): string => Array.from(n.replace(/[\/?*[\]:]/g, '_')).slice(0, 31).join('') || 'Sheet1';

/** A file name made of the object's name: the characters file systems and headers refuse replaced, at most 200 characters. */
export const fileStem = (n: string): string => Array.from(n.replace(/[\/:*?"<>|\u0000-\u001f\u007f]/g, '_')).slice(0, 200).join('').replace(/[. ]+$/, '') || '_';

/** The Content-Disposition of a download: an ASCII fallback, and the real name as RFC 5987 (every character outside attr-char percent-encoded, `'()*` too). */
export const contentDisposition = (name: string): string => {
  const ascii = name.replace(/[^\x20-\x7e]|["\;%]/g, '_');
  const star = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${star}`;
};

/** Every `url( ... )` of the document whose address leaves it becomes `url()`. Found one by one, the end of a stretch with no `)` or quote is looked for once for all the
 *  `url(` inside it (a regular expression would read to the end for each, and the time would grow with the square of the length). */
function cssUrls(h: string, external: (u: string) => boolean): string {
  const open = /url\(\s*(["']?)/gi, run = /[^)"']*/y, close = /\s*\)/y;
  let out = '', from = 0, runFrom = 0, runTo = -1;
  for (let m = open.exec(h); m; m = open.exec(h)) {
    const k = open.lastIndex;
    if (k < runFrom || k > runTo) { run.lastIndex = k; run.exec(h); runFrom = k; runTo = run.lastIndex; }
    const q = m[1]!;
    let end = -1;
    if (q === '') { if (h[runTo] === ')') end = runTo + 1; } else if (h[runTo] === q) { close.lastIndex = runTo + 1; if (close.test(h)) end = close.lastIndex; }
    if (end < 0) continue;
    if (external(h.slice(k, runTo))) { out += `${h.slice(from, m.index)}url()`; from = end; }
    open.lastIndex = end;
  }
  return out + h.slice(from);
}

/** The document a browser sent for a PDF, cleaned before Chromium sees it (defense in depth: the page already has a virtual origin, no script, `default-src 'none'`):
 *  no script, frame, object, embed, link, base or meta refresh; no `on*` attribute; no URL that leaves the document (`http:`, `//`, `file:`, `javascript:`, in an attribute or in
 *  CSS `url()` / `@import`). `data:` pictures and fragments stay; so does the print origin's own font. ponytail: regular expressions, not an HTML parser: a markup trick that
 *  slips through still meets the CSP; swap for a parser (parse5) if the policy ever relaxes. */
export function sanitizeReportHtml(html: string, keepOrigin = 'http://bc-print.invalid'): string {
  const external = (u: string) => { const v = u.replace(/[\s\u0000-\u001f]+/g, '').toLowerCase(); return /^(?:[a-z][a-z0-9+.-]*:|\/\/)/.test(v) && !v.startsWith('data:') && !v.startsWith(keepOrigin.toLowerCase() + '/'); };
  let h = html;
  for (let i = 0; i < 3; i++) { // a removal can join the pieces of another tag: repeat until stable (three rounds)
    const before = h;
    h = h.replace(/<!--[\s\S]*?(?:-->|$)/g, '')
      .replace(/<(script|iframe|frameset|object|applet|noscript|template|math|foreignObject)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
      .replace(/<\/?(?:script|iframe|frame|frameset|object|embed|applet|link|base|use|set|animate|animateTransform|form|input|button|textarea|select|portal)\b[^>]*>?/gi, '')
      .replace(/<meta\b[^>]*>?/gi, (m) => (/\bhttp-equiv\b/i.test(m) ? '' : m))
      .replace(/(?<!\s)\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]*)/gi, '')
      .replace(/(?<!\s)\s+(?:src|href|xlink:href|srcset|action|formaction|poster|background|data|ping|codebase)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]*))/gi, (m, a, b, c) => (external(String(a ?? b ?? c ?? '')) ? '' : m))
      .replace(/@import\b[^;{]*;?/gi, '');
    h = cssUrls(h, external)
      .replace(/expression\s*\(|javascript\s*:|vbscript\s*:|-moz-binding|behavior\s*:/gi, '');
    if (h === before) break;
  }
  return h;
}
