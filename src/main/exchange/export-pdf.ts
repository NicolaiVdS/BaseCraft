// The PDF of a table or query: the HTML table the HTML export writes (values in the base's region formats), given a print style.
// Nothing is dropped to make it fit: a wide table gets a landscape page and a smaller type, and every cell wraps inside its column.

/** Landscape from this many columns; the type shrinks by a quarter point per column past 6 and never goes under 5 pt. */
export const PDF_LANDSCAPE_FROM = 7;
export const PDF_MIN_PT = 5;

export const pdfFontPt = (cols: number): number => Math.max(PDF_MIN_PT, Math.min(9, 9 - (cols - 6) * 0.25));

/** The columns of an HTML export (its header cells). */
export const pdfColumns = (html: string): number => (html.match(/<th>/g) ?? []).length;

/** The HTML with its print style: header row repeated on each page, rows kept whole, long words and texts wrapped (overflow-wrap:anywhere), the
 *  table at the page's width (never wider, never clipped). The margins and page numbers are the print job's (`PDF_MARGINS_IN`, `PDF_FOOTER`). */
export function pdfDocument(html: string): { html: string; landscape: boolean; columns: number } {
  const columns = pdfColumns(html);
  const landscape = columns >= PDF_LANDSCAPE_FROM;
  const style = `<style>body{font:${pdfFontPt(columns)}pt sans-serif;margin:0}table{border-collapse:collapse;width:100%;table-layout:auto}`
    + 'th,td{border:1px solid #888;padding:2px 4px;text-align:left;vertical-align:top;overflow-wrap:anywhere;word-break:break-word}'
    + 'th{background:#e8e8e8}thead{display:table-header-group}tr{break-inside:avoid;page-break-inside:avoid}</style>';
  return { html: html.replace('</head>', () => style + '</head>'), landscape, columns };
}

/** The page margins of the print job, in inches (about 12 mm; the bottom one holds the page number). */
export const PDF_MARGINS_IN = { top: 0.47, bottom: 0.65, left: 0.47, right: 0.47 };
/** Chromium's footer: "page / pages" centred, in digits (no word, so no language to pick). */
export const PDF_FOOTER = '<div style="width:100%;font:8px sans-serif;text-align:center"><span class="pageNumber"></span> / <span class="totalPages"></span></div>';
