// Reports and exports in the browser (G4). The bytes travel on HTTP routes (a PDF by the server's headless Chromium, an export built from a published source), never on the socket; each
// is handed to the user as a download. Without a Chromium on the server (503 `bc:webRefused|noPdf`), the PDF is the browser's own print of the same document (window.print: "Save as PDF").
// Printing a report or a form is always the browser's print.

import type { ExportJob } from '../shared/exchange';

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

/** The browser's own job list: an export is a download the page waits for; the box (JobBox) shows it as on the desktop, Cancel aborts the request. */
export function createJobs() {
  const cbs = new Set<(jobs: ExportJob[]) => void>();
  const running = new Map<string, { job: ExportJob; ac: AbortController }>();
  let n = 0;
  const tell = () => { const l = [...running.values()].map((x) => ({ ...x.job })); for (const f of cbs) f(l); };
  return {
    onJobs: (cb: (jobs: ExportJob[]) => void) => { cbs.add(cb); return () => { cbs.delete(cb); }; },
    list: (): ExportJob[] => [...running.values()].map((x) => ({ ...x.job })),
    begin(object: string, file: string): { id: string; signal: AbortSignal } {
      const id = `w${++n}`, ac = new AbortController();
      running.set(id, { job: { id, object, file, done: 0, total: null, cancelling: false, started: Date.now() }, ac });
      tell();
      return { id, signal: ac.signal };
    },
    end(id: string): void { if (running.delete(id)) tell(); },
    cancel(id: string): void { const x = running.get(id); if (!x) return; x.job.cancelling = true; tell(); x.ac.abort(); },
  };
}

export function outputCalls(env: OutputEnv, jobs: ReturnType<typeof createJobs> = createJobs()): Record<string, (...a: any[]) => Promise<unknown>> {
  const exportCall = async (format: string, source: unknown, name: unknown, spec?: unknown) => {
    if (!isObj(source) || typeof name !== 'string') bad();
    const job = jobs.begin(name as string, `${name as string}.${format}`);
    try {
      const res = await env.http('/api/export', { ...JSON_POST({ format, source, name, ...(spec === undefined ? {} : { spec }) }), signal: job.signal });
      if (!res.ok) throw new Error(await codeOf(res));
      return await received(res, name as string);
    } catch (e) {
      if (job.signal.aborted) return { ok: false, reason: 'stopped' };
      throw e;
    } finally { jobs.end(job.id); }
  };
  const received = async (res: Response, name: string) => {
    env.saveFile(nameOf(res, name), new Uint8Array(await res.arrayBuffer()));
    // the rows and warnings of the export, as the desktop's ExportResult
    const r = JSON.parse(res.headers.get('x-bc-result') ?? '{}') as { rows?: number; warnings?: { unmappable: number; truncated: number; ambiguous: number } };
    return { ok: true, rows: r.rows ?? 0, warnings: r.warnings ?? { unmappable: 0, truncated: 0, ambiguous: 0 } };
  };
  return {
    exchangeJobsBoot: async () => jobs.list(),
    exchangeExportCancel: async (id: unknown) => { if (typeof id === 'string') jobs.cancel(id); },
    reportsExportPdf: async (r) => {
      if (!isObj(r) || typeof r.html !== 'string' || typeof r.name !== 'string' || typeof r.landscape !== 'boolean') bad();
      const q = r as { html: string; name: string; landscape: boolean };
      const job = jobs.begin(q.name, `${q.name}.pdf`);
      try {
        const res = await env.http('/api/report/pdf', { ...JSON_POST({ report: q.name, html: q.html, landscape: q.landscape }), signal: job.signal });
        if (res.status === 503 && (await codeOf(res.clone())) === 'bc:webRefused|noPdf') { jobs.end(job.id); await env.printHtml(q.html); return 'canceled'; } // the print dialog's "Save as PDF": nothing to confirm here
        if (!res.ok) throw new Error(await codeOf(res));
        env.saveFile(nameOf(res, `${q.name}.pdf`), new Uint8Array(await res.arrayBuffer()));
        return 'saved';
      } catch (e) {
        if (job.signal.aborted) return 'canceled';
        throw e;
      } finally { jobs.end(job.id); }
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
