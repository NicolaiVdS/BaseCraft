// The clipboard of a datasheet, both ways (pure): what Excel, LibreOffice, Google Sheets and Access put there is read into rows
// of cells; a selection is written as text and as an HTML table (the types and the leading zeros an Excel paste needs).

/** Rows of cells from the clipboard's text: tab-separated, a cell that holds a tab, a line break or a quote is quoted (a quote
 *  doubled inside), rows end with CRLF, LF or CR; the line break that ends the last row makes no row. A cell is quoted only when
 *  its text begins with the quote (as the spreadsheets write it). */
export function parseClipboardText(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    let cell = '';
    if (text[i] === '"') {
      i++;
      for (;;) {
        const q = text.indexOf('"', i);
        if (q < 0) { cell += text.slice(i); i = n; break; }   // never closed: the rest is the cell
        cell += text.slice(i, q);
        if (text[q + 1] === '"') { cell += '"'; i = q + 2; continue; }
        i = q + 1;
        break;
      }
      // text after the closing quote (not a spreadsheet's own): kept as it comes, up to the separator
      while (i < n && text[i] !== '\t' && text[i] !== '\n' && text[i] !== '\r') cell += text[i++];
      cell = cell.replace(/\r\n?/g, '\n');
    } else {
      let j = i;
      while (j < n && text[j] !== '\t' && text[j] !== '\n' && text[j] !== '\r') j++;
      cell = text.slice(i, j);
      i = j;
    }
    row.push(cell);
    if (i >= n) break;
    const c = text[i++];
    if (c === '\t') { if (i >= n) row.push(''); continue; }   // a tab then the end: one empty cell last
    if (c === '\r' && text[i] === '\n') i++;
    rows.push(row);
    row = [];
  }
  if (row.length) rows.push(row);
  return rows;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
const decodeEntities = (s: string): string => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
  if (e[0] === '#') { const c = e[1]!.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(c) && c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : m; }
  return ENTITIES[e.toLowerCase()] ?? m;
});

/** Rows of cells from an HTML table (the clipboard's text/html when it has no plain text): `<tr>` rows of `<td>` / `<th>`, `<br>`
 *  a line break in the cell, a colspan as empty cells after; null when it holds no table row. */
export function parseClipboardHtml(html: string): string[][] | null {
  const body = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '');
  const rows: string[][] = [];
  for (const tr of body.matchAll(/<tr\b[^>]*>([\s\S]*?)(?=<tr\b|<\/table|$)/gi)) {
    const row: string[] = [];
    for (const td of tr[1]!.matchAll(/<(td|th)\b([^>]*)>([\s\S]*?)(?=<\/t[dh]>|<t[dh]\b|<\/tr|$)/gi)) {
      const text = decodeEntities(td[3]!.replace(/<br\b[^>]*>/gi, '\n').replace(/<\/p>\s*<p\b[^>]*>/gi, '\n').replace(/<[^>]*>/g, '')).replace(/\u00a0/g, ' ').replace(/\r\n?/g, '\n').replace(/^\n+|\n+$/g, '').replace(/[ \t]*\n[ \t]*/g, '\n').replace(/[ \t]+/g, ' ').trim();
      row.push(text);
      const span = /colspan\s*=\s*["']?(\d+)/i.exec(td[2]!);
      for (let k = 1; k < Math.min(Number(span?.[1] ?? 1), 1000); k++) row.push('');
    }
    if (row.length) rows.push(row);
  }
  return rows.length ? rows : null;
}

/** The clipboard's rows: its plain text, else its HTML table. */
export function clipboardRows(text: string, html: string): string[][] {
  if (text !== '') return parseClipboardText(text);
  return (html ? parseClipboardHtml(html) : null) ?? [];
}

/** One cell of a copy: its text as shown, and what Excel needs to type it: `kind` 'text' (kept as text: leading zeros, long
 *  digits), 'number' (`raw`: the value, with the decimal point), or plain. */
export interface CopyCell { text: string; kind?: 'text' | 'number'; raw?: string }

const quoted = (s: string): string => (/[\t\n\r"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
/** Tab-separated text, a cell with a tab, a line break or a quote quoted as the spreadsheets read it; rows end with a line feed. */
export function copyText(rows: readonly (readonly CopyCell[])[], header?: readonly string[]): string {
  return [...(header ? [header.map(quoted).join('\t')] : []), ...rows.map((r) => r.map((c) => quoted(c.text)).join('\t'))].join('\n');
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** An HTML table in Excel's own dialect: a text cell carries `mso-number-format:"\@"` (read as text: « 0012 » stays « 0012 »), a number
 *  cell `x:num` (its value, whatever the region shows), a line break in a cell is a `<br>`. */
export function copyHtml(rows: readonly (readonly CopyCell[])[], header?: readonly string[]): string {
  const td = (c: CopyCell) => {
    const inner = esc(c.text).replace(/\r?\n/g, '<br style="mso-data-placement:same-cell">');
    if (c.kind === 'text') return `<td style="mso-number-format:&quot;\\@&quot;">${inner}</td>`;
    if (c.kind === 'number' && c.raw !== undefined) return `<td x:num="${esc(c.raw)}">${inner}</td>`;
    return `<td>${inner}</td>`;
  };
  return '<html xmlns:x="urn:schemas-microsoft-com:office:excel"><body><table>'
    + (header ? `<tr>${header.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>` : '')
    + rows.map((r) => `<tr>${r.map(td).join('')}</tr>`).join('')
    + '</table></body></html>';
}
