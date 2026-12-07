import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { CH } from '../shared/api';
import { parsePreloadShape } from './preload-shape';
import { buildApi, type BrowserEnv, type Transport } from './shim';
import { wsTransport } from './transport';

const shape = parsePreloadShape(readFileSync('src/preload/index.ts', 'utf8'));
const mem = new Map<string, string>();
const env = (language = 'fr-FR'): BrowserEnv & { opened: string[]; edits: string[] } => {
  const opened: string[] = [], edits: string[] = [];
  return { get: (k) => mem.get(k) ?? null, set: (k, v) => void mem.set(k, v), language, e2e: false, openUrl: (u) => void opened.push(u), clipboard: { readText: async () => 'clip', writeText: async () => undefined },
    edit: (c) => void edits.push(c), opened, edits };
};
const make = (call: Transport['call'] = async () => null, e = env()) => {
  const subs: Record<string, (v: unknown) => void> = {};
  const api = buildApi(shape, { call, on: (ch, cb) => { subs[ch] = cb; return () => { delete subs[ch]; }; } }, e);
  return { api, subs, e };
};

describe('the browser shim', () => {
  it('is a plain object with every method of the preload (the renderer enumerates it)', () => {
    const { api } = make();
    for (const [g, ms] of Object.entries(shape)) for (const m of Object.keys(ms)) expect(typeof (api as never as Record<string, Record<string, unknown>>)[g]![m], `${g}.${m}`).toBe('function');
    expect(Object.keys(api)).toContain('app');
    expect(Object.keys({ ...api.rows })).toContain('page');
  });
  it('sends a call as its channel key and gives the desktop rejection text for a server error', async () => {
    const call = vi.fn(async (_ch: string, _a: unknown[]) => { throw new Error('bc:linkUnavailable|needsLogin|postgresql://h/d'); });
    const { api } = make(call);
    await expect(api.rows.page('T', { offset: 0, limit: 5 })).rejects.toThrow(`Error invoking remote method '${CH.rowsPage}': Error: bc:linkUnavailable|needsLogin|postgresql://h/d`);
    expect(call).toHaveBeenCalledWith('rowsPage', ['T', { offset: 0, limit: 5 }]);
    await api.sources.describe({ kind: 'table', name: 'T' }, undefined).catch(() => undefined);
    expect(call).toHaveBeenLastCalledWith('sourcesDescribe', [{ kind: 'table', name: 'T' }]); // JSON has no undefined: a trailing one is dropped
  });
  it('subscribes pushes by their channel', () => {
    const { api, subs } = make();
    const cb = vi.fn();
    const off = api.base.onDataChanged(cb);
    subs[CH.baseDataChanged]!(null);
    expect(cb).toHaveBeenCalledOnce();
    off();
    expect(subs[CH.baseDataChanged]).toBeUndefined();
  });
  it('keeps settings in the browser: language and region from the browser, locale and theme chosen, nothing sent to the server', async () => {
    const call = vi.fn(async () => null);
    mem.clear();
    const { api } = make(call, env('fr-FR'));
    expect(await api.app.getSettings()).toMatchObject({ locale: 'system', theme: 'system', uiLanguage: 'fr', region: 'fr-FR' });
    const seen: string[] = [];
    api.app.onSettingsChanged((s) => seen.push(s.uiLanguage));
    await api.app.setLocale('de'); await api.app.setTheme('dark'); await api.app.setSetting('columnWidth', 2000);
    expect(await api.app.getSettings()).toMatchObject({ locale: 'de', uiLanguage: 'de', theme: 'dark', columnWidth: 2000 });
    expect(seen).toEqual(['de', 'de', 'de']);
    await expect(api.app.setLocale('klingon' as never)).rejects.toThrow('bc:invalidArgument');
    await expect(api.app.setSetting('trustedLocations' as never, [] as never)).rejects.toThrow('bc:invalidArgument');
    expect(call.mock.calls).toEqual([['appLanguages', []]]); // the server's language files, once; no setting
    // a second page of the same browser finds them again
    expect(await make(call, env('en-US')).api.app.getSettings()).toMatchObject({ locale: 'de', uiLanguage: 'de', region: 'en-US' });
  });
  it("shows a language of the server's files once they are there, without waiting for them; English while one is damaged or the server does not answer", async () => {
    const uz = { code: 'uz', name: 'O‘zbek', percent: 40, texts: { ribbon: { file: 'Fayl' } } };
    const page = (call: Transport['call'], language: string) => { const { api } = make(call, env(language)), seen: string[] = []; api.app.onSettingsChanged((s) => seen.push(s.uiLanguage)); return { api, seen }; };
    mem.clear();
    let answer = (_: unknown) => {};
    const a = page(() => new Promise((r) => { answer = r; }), 'uz-UZ');
    expect(await a.api.app.getSettings()).toMatchObject({ locale: 'system', uiLanguage: 'en' }); // the server has not answered yet
    answer([uz]);
    expect(await a.api.app.languages()).toEqual([uz]);
    expect(a.seen).toEqual(['uz']);
    expect(await a.api.app.getSettings()).toMatchObject({ uiLanguage: 'uz' });
    const b = page(async () => [uz], 'fr-FR');
    await b.api.app.languages();
    expect(b.seen).toEqual([]); // a built-in language: nothing changes
    await b.api.app.setLocale('uz');
    expect(b.seen).toEqual(['uz']);
    for (const call of [async () => [{ ...uz, texts: null }], async () => { throw new Error('bc:hostCrashed'); }]) {
      const c = page(call, 'fr-FR');
      await c.api.app.languages();
      expect(await c.api.app.getSettings()).toMatchObject({ locale: 'uz', uiLanguage: 'en' });
    }
    mem.clear();
  });
  it('does the window, clipboard and link work in the page', async () => {
    const call = vi.fn(async () => null);
    const { api, e } = make(call);
    await api.app.openHyperlink('https://example.com/a');
    await expect(api.app.openHyperlink('javascript:alert(1)')).rejects.toThrow('bc:invalidArgument');
    await expect(api.app.openHyperlink('file:///etc/passwd')).rejects.toThrow('bc:invalidArgument');
    expect(e.opened).toEqual(['https://example.com/a']);
    expect(await api.app.readClipboard()).toBe('clip');
    await api.app.edit('copy'); expect(e.edits).toEqual(['copy']);
    expect(await api.app.pickFolder()).toBeNull();
    expect(await api.links.canRemember()).toBe(false);
    expect(api.app.isMisspelled('xyz')).toBe(false);
    expect(typeof api.app.onCloseRequested(() => undefined)).toBe('function');
    await api.app.confirmClose(); await api.app.setWindowIcon(null);
    expect(call).not.toHaveBeenCalled();
  });
});

describe('attachments on an HTTP route (G3)', () => {
  const saved: [string, number][] = [], sent: { url: string; method?: string }[] = [];
  const e = (http?: BrowserEnv['http']): BrowserEnv => ({ ...env(), saveFile: (n, d) => void saved.push([n, d.length]),
    http: http ?? (async (url, init) => {
      sent.push({ url, method: init?.method });
      return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-disposition': "attachment; filename=\"r.txt\"; filename*=UTF-8''r%20%C3%A9.txt" } });
    }) });
  it('reads and saves are downloads; the socket carries none of it, and there is no upload (attAdd goes to the server, which refuses it)', async () => {
    const call = vi.fn(async (ch: string) => (ch === 'attList' ? [{ id: 7 }, { id: 8 }] : null));
    const { api } = make(call, e());
    expect(await api.attachments.read('T', 'F', 'ref', 3)).toEqual({ name: 'r é.txt', data: new Uint8Array([1, 2, 3]) });
    expect(sent[0]!.url).toBe('/api/attachment/T/F/ref/3');
    expect(await api.attachments.save('T', 'F', 1, 3)).toBe(true);
    await api.attachments.open('T', 'F', 1, 3, true);
    await expect(api.attachments.open('T', 'F', 1, 3, undefined as never)).rejects.toThrow('bc:invalidArgument');
    expect(await api.attachments.saveAll('T', 'F', 1)).toBe(true);
    expect(saved.length).toBe(4);
    expect(call).toHaveBeenCalledTimes(1);
    await api.attachments.add('T', 'F', 1).catch(() => undefined);
    expect(call).toHaveBeenLastCalledWith('attAdd', ['T', 'F', 1]);
    expect(sent.every((x) => x.method === undefined)).toBe(true);
  });
  it('a server refusal keeps its bc: code, a proxy page is a generic error', async () => {
    const odd = make(undefined, e(async () => new Response('<html>proxy error</html>', { status: 502 })));
    await expect(odd.api.attachments.read('T', 'F', 1, 1)).rejects.toThrow('bc:serverError|internal');
    const no = make(undefined, e(async () => new Response(JSON.stringify({ error: 'bc:notFound' }), { status: 404 })));
    await expect(no.api.attachments.read('T', 'F', 1, 1)).rejects.toThrow('bc:notFound');
  });
});

describe('reports and exports on HTTP routes (G4)', () => {
  const saved: [string, number][] = [], sent: { url: string; body: Record<string, unknown> }[] = [], printed: string[] = [];
  const pdfReq = { html: '<p>x</p>', name: 'R_Docs', landscape: false };
  const e = (reply: (url: string) => Response): BrowserEnv => ({ ...env(), saveFile: (n, d) => void saved.push([n, d.length]), printHtml: async (h) => void printed.push(h), printPage: () => void printed.push('page'),
    http: async (url, init) => { sent.push({ url, body: JSON.parse(String(init?.body)) }); return reply(url); } });
  const download = (name: string, extra: Record<string, string> = {}) => new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { 'content-disposition': `attachment; filename="x"; filename*=UTF-8''${encodeURIComponent(name)}`, ...extra } });
  it('a PDF is a download of the server rendering; the socket carries nothing', async () => {
    const call = vi.fn(async () => null);
    const { api } = make(call, e(() => download('R é.pdf')));
    expect(await api.reports.exportPdf(pdfReq)).toBe('saved');
    expect(saved).toEqual([['R é.pdf', 4]]);
    expect(sent[0]).toEqual({ url: '/api/report/pdf', body: { report: 'R_Docs', html: '<p>x</p>', landscape: false } });
    expect(call).not.toHaveBeenCalled();
  });
  it('without a Chromium on the server the PDF is the browser print of the same document; print and form print are always the browser print', async () => {
    printed.length = 0;
    const { api } = make(undefined, e(() => new Response(JSON.stringify({ error: 'bc:webRefused|noPdf' }), { status: 503 })));
    expect(await api.reports.exportPdf(pdfReq)).toBe('canceled');
    expect(await api.reports.print(pdfReq)).toBe('printed');
    expect(await api.forms.printRecord()).toBe('printed');
    expect(printed).toEqual(['<p>x</p>', '<p>x</p>', 'page']);
  });
  it('a refusal keeps its bc: code, a bad argument is refused before any request', async () => {
    sent.length = 0;
    const { api } = make(undefined, e(() => new Response(JSON.stringify({ error: 'bc:notFound' }), { status: 404 })));
    await expect(api.reports.exportPdf(pdfReq)).rejects.toThrow('bc:notFound');
    await expect(api.reports.exportPdf({ ...pdfReq, html: 5 } as never)).rejects.toThrow('bc:invalidArgument');
    expect(sent).toHaveLength(1);
  });
  it('exports are downloads of what the server builds, with its row count and warnings', async () => {
    saved.length = 0; sent.length = 0;
    const { api } = make(undefined, e(() => download('Docs.csv', { 'x-bc-result': JSON.stringify({ rows: 7, warnings: { unmappable: 1, truncated: 0, ambiguous: 0 } }) })));
    const src = { ref: { kind: 'table', name: 'Docs' } } as never;
    const spec = { delimiter: ';', qualifier: '"', hasHeader: true, encoding: 'utf-8' } as never;
    expect(await api.exchange.exportText(src, spec, 'Docs')).toEqual({ ok: true, rows: 7, warnings: { unmappable: 1, truncated: 0, ambiguous: 0 } });
    await api.exchange.exportExcel(src, 'Docs'); await api.exchange.exportMarkup(src, 'xml', 'Docs'); await api.exchange.exportMarkup(src, 'html', 'Docs');
    await expect(api.exchange.exportMarkup(src, 'pdf' as never, 'Docs')).rejects.toThrow('bc:invalidArgument');
    expect(sent.map((x) => [x.url, x.body.format])).toEqual([['/api/export', 'csv'], ['/api/export', 'xlsx'], ['/api/export', 'xml'], ['/api/export', 'html']]);
    expect(sent[0]!.body.spec).toEqual(spec);
    expect(saved).toHaveLength(4);
  });
  it('mail and an export to a path of the server go to the server, which refuses them', async () => {
    const call = vi.fn(async () => null);
    const { api } = make(call, e(() => download('x')));
    await api.reports.mailPdf(pdfReq, { to: '', cc: '', bcc: '', subject: '', body: '' }).catch(() => undefined);
    await api.exchange.exportExcelTo({ ref: { kind: 'table', name: 'T' } } as never, '/x.xlsx').catch(() => undefined);
    expect(call.mock.calls.map((c) => (c as unknown[])[0])).toEqual(['reportsMailPdf', 'exchangeExportExcelTo']);
  });
});

describe('the websocket transport', () => {
  class FakeSocket { readyState = 0; sent: string[] = []; onopen?: () => void; onmessage?: (e: { data: string }) => void; onclose?: () => void; send(m: string) { this.sent.push(m); } open() { this.readyState = 1; this.onopen?.(); } }
  it('queues calls until open, matches answers by id, fails what a lost socket had in flight, delivers pushes', async () => {
    const sockets: FakeSocket[] = [];
    vi.useFakeTimers();
    const t = wsTransport('ws://x/ws', () => { const s = new FakeSocket(); sockets.push(s); return s as never; });
    const a = t.call('rowsCount', ['T']);
    expect(sockets[0]!.sent).toEqual([]);
    sockets[0]!.open();
    expect(JSON.parse(sockets[0]!.sent[0]!)).toEqual({ id: 1, ch: 'rowsCount', args: ['T'] });
    sockets[0]!.onmessage!({ data: JSON.stringify({ id: 1, ok: true, value: 3 }) });
    expect(await a).toBe(3);
    const got: unknown[] = [];
    t.on('p', (v) => got.push(v));
    sockets[0]!.onmessage!({ data: JSON.stringify({ push: 'p', value: 7 }) });
    expect(got).toEqual([7]);
    const lost = t.call('rowsCount', ['T']);
    sockets[0]!.onclose!();
    await expect(lost).rejects.toThrow('bc:serverError|connection');
    const refresh: unknown[] = [];
    t.on(CH.baseDataChanged, (v) => refresh.push(v));
    vi.advanceTimersByTime(600);
    expect(sockets).toHaveLength(2);
    sockets[1]!.open();
    expect(refresh).toEqual([null]); // the page refreshes after a reconnect
    vi.useRealTimers();
  });
});
