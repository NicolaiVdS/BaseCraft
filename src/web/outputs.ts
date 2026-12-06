// Reports and exports in the browser (G4). The bytes travel on HTTP routes (a PDF by the server's headless Chromium, an export built from a published source), never on the socket; each
// is handed to the user as a download. Without a Chromium on the server (503 `bc:webRefused|noPdf`), the PDF is the browser's own print of the same document (window.print: "Save as PDF").
// Printing a report or a form is always the browser's print.

export interface OutputEnv {
  http: (url: string, init?: RequestInit) => Promise<Response>;
  saveFile: (name: string, data: Uint8Array) => void;
  /** Prints an HTML document (a hidden frame of this page, then window.print of it). */
  printHtml: (html: string) => Promise<void>;
  /** Prints the page itself (a form marked for print by the renderer). */
  printPage: () => void;
}
const JSON_POST = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const codeOf = async (res: Response): Promise<string> => {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return body?.error?.startsWith('bc:') ? body.error : 'bc:serverError|internal|Internal server error';
};
const nameOf = (res: Response, fallback: string): string => {
  const m = /filename\*=UTF-8''([^;]+)/i.exec(res.headers.get('content-disposition') ?? '');
  try { return m ? decodeURIComponent(m[1]!) : fallback; } catch { return fallback; }
};
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const bad = (): never => { throw new TypeError('bc:invalidArgument'); };

export function outputCalls(env: OutputEnv): Record<string, (...a: any[]) => Promise<unknown>> {
  const exportCall = async (format: string, source: unknown, name: unknown, spec?: unknown) => {
    if (!isObj(source) || typeof name !== 'string') bad();
    const res = await env.http('/api/export', JSON_POST({ format, source, name, ...(spec === undefined ? {} : { spec }) }));
    if (!res.ok) throw new Error(await codeOf(res));
    env.saveFile(nameOf(res, name as string), new Uint8Array(await res.arrayBuffer()));
    // the rows and warnings of the export, as the desktop's ExportResult
    const r = JSON.parse(res.headers.get('x-bc-result') ?? '{}') as { rows?: number; warnings?: { unmappable: number; truncated: number; ambiguous: number } };
    return { ok: true, rows: r.rows ?? 0, warnings: r.warnings ?? { unmappable: 0, truncated: 0, ambiguous: 0 } };
  };
  return {
    reportsExportPdf: async (r) => {
      if (!isObj(r) || typeof r.html !== 'string' || typeof r.name !== 'string' || typeof r.landscape !== 'boolean') bad();
      const q = r as { html: string; name: string; landscape: boolean };
      const res = await env.http('/api/report/pdf', JSON_POST({ report: q.name, html: q.html, landscape: q.landscape }));
      if (res.status === 503 && (await codeOf(res.clone())) === 'bc:webRefused|noPdf') { await env.printHtml(q.html); return 'canceled'; } // the print dialog's "Save as PDF": nothing to confirm here
      if (!res.ok) throw new Error(await codeOf(res));
      env.saveFile(nameOf(res, `${q.name}.pdf`), new Uint8Array(await res.arrayBuffer()));
      return 'saved';
    },
    reportsPrint: async (r) => { if (!isObj(r) || typeof r.html !== 'string') bad(); await env.printHtml((r as { html: string }).html); return 'printed'; },
    formsPrintRecord: async () => { env.printPage(); return 'printed'; },
    exchangeExportText: (s, spec, name) => exportCall('csv', s, name, spec),
    exchangeExportExcel: (s, name) => exportCall('xlsx', s, name),
    exchangeExportMarkup: (s, format, name) => { if (format !== 'xml' && format !== 'html') bad(); return exportCall(format as string, s, name); },
  };
}

/** A document printed by the browser: a hidden frame of this page holds it (the page's own policy applies: its fonts under fonts/, pictures as data:), window.print of the frame, then it goes. */
export function printHtmlIn(doc: Document, html: string): Promise<void> {
  return new Promise((resolve) => {
    const frame = doc.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    frame.onload = () => {
      const w = frame.contentWindow!;
      const done = () => { frame.remove(); resolve(); };
      w.addEventListener('afterprint', done, { once: true });
      // the document's fonts first: the print must not draw its first page with a fallback
      void (w.document.fonts?.ready ?? Promise.resolve()).then(() => { w.focus(); w.print(); });
      setTimeout(done, 120_000); // a browser that never says afterprint
    };
    frame.srcdoc = html;
    doc.body.append(frame);
  });
}
