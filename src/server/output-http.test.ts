import fs from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openBaseFile } from '../main/db/file-format';
import { Accounts } from './accounts';
import { memoryAudit } from './audit';
import { boundKey, type Exports } from './authorize';
import { publishedBase } from './fixture';
import { createWebServer } from './http';
import { DEFAULT_LIMITS, type OutputLimits } from './output';
import type { PdfRenderer } from './pdf';
import { inProcess } from './session-link';
import { emptyWebApp, type WebApp } from '../shared/web-app';

const dirs: string[] = [];
const servers: ReturnType<typeof createWebServer>[] = [];
afterEach(async () => { for (const s of servers.splice(0)) await s.close(); for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

// Docs is a local table (Nom, Pieces): one row. R_Docs (sales) is bound to it and lists pdf, csv and xlsx; R_Hr is for hr only; Clients is readable but no report lets it out.
const app: WebApp = { ...emptyWebApp(),
  tables: [{ name: 'Docs', read: ['*'], insert: [], update: [], delete: [] }, { name: 'Clients', read: ['*'], insert: [], update: [], delete: [] }],
  reports: [{ name: 'R_Docs', roles: ['sales'], export: ['pdf', 'csv', 'xlsx'] }, { name: 'R_Hr', roles: ['hr'], export: ['pdf', 'csv'] }, { name: 'R_NoPdf', roles: ['*'], export: ['csv'] }] };
const exports: Exports = new Map([[boundKey('table', 'Docs'), [{ report: 'R_Docs', formats: ['csv', 'xlsx', 'html'] }, { report: 'R_Hr', formats: ['csv'] }]]]);

async function boot(extra: { pdf?: PdfRenderer; limits?: Partial<OutputLimits>; maxPdf?: number; outputWaitSeconds?: number; outputsPerMinute?: number; texts?: string[]; exports?: Exports } = {}) {
  const { dir, base } = publishedBase();
  dirs.push(dir);
  if (extra.texts) { const db = openBaseFile(base, 'write', '0.0.0').db; db.exec('BEGIN'); for (const t of extra.texts) db.prepare('INSERT INTO Docs (Nom) VALUES (?)').run(t); db.exec('COMMIT'); db.close(); }
  fs.mkdirSync(join(dir, 'client')); fs.mkdirSync(join(dir, 'python')); fs.writeFileSync(join(dir, 'client/index.html'), '<html>app</html>');
  const accounts = new Accounts(join(dir, 'users.json'));
  await accounts.add('ana', 'ana long password', ['sales']);
  await accounts.add('hana', 'hana long password', ['hr']);
  const audit = memoryAudit();
  const s = createWebServer({ mode: 'app', app, exports: extra.exports ?? exports, accounts, audit, clientDir: join(dir, 'client'), pythonDir: join(dir, 'python'), host: '127.0.0.1', port: 0, base, appVersion: '0.0.0', region: 'en-US',
    factory: inProcess(), fakeServer: true, login: { user: 'svc', password: 'secret' }, refreshSeconds: 60, idleSeconds: 60, pdf: extra.pdf, maxPdf: extra.maxPdf, outputWaitSeconds: extra.outputWaitSeconds ?? 0, outputsPerMinute: extra.outputsPerMinute, limits: { ...DEFAULT_LIMITS, ...extra.limits } });
  servers.push(s);
  const url = `http://127.0.0.1:${await s.listen()}`;
  const post = (p: string, body: unknown, h: Record<string, string> = {}) => fetch(`${url}${p}`, { method: 'POST', redirect: 'manual', body: JSON.stringify(body), headers: { 'content-type': 'application/json', origin: url, ...h } });
  const as = async (user: string, password: string) => { const r = await post('/api/login', { user, password }); const cookie = r.headers.get('set-cookie')!.split(';')[0]!; return (p: string, body: unknown, h: Record<string, string> = {}) => post(p, body, { cookie, ...h }); };
  return { url, post, as, audit };
}
const fakePdf = (render: PdfRenderer['render'] = async (r) => Buffer.from(`%PDF-1.4 fake ${r.landscape}`)): PdfRenderer => ({ render, close: async () => undefined, blocked: [] });
const exp = (format: string, name = 'Docs', extra: object = {}) => ({ format, source: { ref: { kind: 'table', name } }, name: 'Docs', ...extra });

describe('PDF route (G4)', () => {
  it('makes the PDF of a published report the account may open, as a download that is never shown', async () => {
    const t = await boot({ pdf: fakePdf() }); const ana = await t.as('ana', 'ana long password');
    const r = await ana('/api/report/pdf', { report: 'R_Docs', html: '<p>x</p>', landscape: true });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('application/pdf');
    expect(r.headers.get('content-disposition')).toContain('attachment; filename="R_Docs.pdf"');
    expect(r.headers.get('content-security-policy')).toBe('sandbox');
    expect(await r.text()).toBe('%PDF-1.4 fake true');
    expect(t.audit.events.find((e) => e.ev === 'report.pdf')).toMatchObject({ user: 'ana', what: 'R_Docs' });
  });
  it('a report the account may not open is notFound, one that lists no pdf is a refusal, and the audit says so', async () => {
    const t = await boot({ pdf: fakePdf() }); const ana = await t.as('ana', 'ana long password');
    const body = { html: '<p>x</p>', landscape: false };
    expect((await ana('/api/report/pdf', { ...body, report: 'R_Hr' })).status).toBe(404);
    expect((await ana('/api/report/pdf', { ...body, report: 'Ghost' })).status).toBe(404);
    const no = await ana('/api/report/pdf', { ...body, report: 'R_NoPdf' });
    expect(no.status).toBe(403); expect(await no.json()).toEqual({ error: 'bc:webRefused|format|pdf' });
    expect(t.audit.events.filter((e) => e.ev === 'refused').length).toBeGreaterThanOrEqual(2);
  });
  it('without a Chromium the route says so (the browser prints itself); a bad request, a foreign page, no login and a missing type are refused', async () => {
    const t = await boot(); const ana = await t.as('ana', 'ana long password');
    const r = await ana('/api/report/pdf', { report: 'R_Docs', html: '<p>x</p>', landscape: false });
    expect(r.status).toBe(503); expect(await r.json()).toEqual({ error: 'bc:webRefused|noPdf' });
    const t2 = await boot({ pdf: fakePdf() }); const a2 = await t2.as('ana', 'ana long password');
    expect((await a2('/api/report/pdf', { report: 'R_Docs', html: 5, landscape: false })).status).toBe(400);
    expect((await a2('/api/report/pdf', { report: 'R_Docs', html: 'x' })).status).toBe(400);
    expect((await a2('/api/report/pdf', { report: 'R_Docs', html: 'x', landscape: false }, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await a2('/api/report/pdf', { report: 'R_Docs', html: 'x', landscape: false }, { 'content-type': 'text/plain' })).status).toBe(403);
    expect((await t2.post('/api/report/pdf', { report: 'R_Docs', html: 'x', landscape: false })).status).toBe(401);
    expect((await fetch(`${t2.url}/api/report/pdf`)).status).toBe(401);
  });
  it('caps: a document past the limit, a picture past the limit, one build at a time per login, a few at once in all', async () => {
    let release!: () => void; const gate = new Promise<void>((r) => { release = r; });
    const t = await boot({ pdf: fakePdf(async () => { await gate; return Buffer.from('%PDF'); }), limits: { maxHtmlBytes: 2000, maxImageBytes: 100 } });
    const ana = await t.as('ana', 'ana long password');
    expect((await ana('/api/report/pdf', { report: 'R_Docs', html: 'x'.repeat(3000), landscape: false })).status).toBe(413);
    expect((await ana('/api/report/pdf', { report: 'R_Docs', html: `<img src="data:image/png;base64,${'A'.repeat(300)}">`, landscape: false })).status).toBe(413);
    const first = ana('/api/report/pdf', { report: 'R_Docs', html: '<p>1</p>', landscape: false });
    await new Promise((r) => setTimeout(r, 300));
    expect((await ana('/api/report/pdf', { report: 'R_Docs', html: '<p>2</p>', landscape: false })).status).toBe(429);
    release();
    expect((await first).status).toBe(200);
    expect((await ana('/api/report/pdf', { report: 'R_Docs', html: '<p>3</p>', landscape: false })).status).toBe(200);
  });
});

describe('export route (G4)', () => {
  it('sends the rows of a published source in the formats a published report lists, as a download', async () => {
    const t = await boot(); const ana = await t.as('ana', 'ana long password');
    const csv = await ana('/api/export', exp('csv'));
    expect(csv.status).toBe(200);
    expect(csv.headers.get('content-disposition')).toContain('filename="Docs.csv"');
    expect(csv.headers.get('content-security-policy')).toBe('sandbox');
    expect(JSON.parse(csv.headers.get('x-bc-result')!)).toMatchObject({ rows: 1 });
    const text = new TextDecoder().decode(await csv.arrayBuffer());
    expect(text).toContain('Nom'); expect(text).toContain('A');
    const x = await ana('/api/export', exp('xlsx'));
    expect(x.status).toBe(200);
    expect(Buffer.from(await x.arrayBuffer()).subarray(0, 2).toString()).toBe('PK');
    expect(t.audit.events.filter((e) => String(e.ev).startsWith('export.')).map((e) => [e.ev, e.user, e.what, e.n])).toEqual([['export.csv', 'ana', 'Docs', 1], ['export.xlsx', 'ana', 'Docs', 1]]);
  });
  it('refuses what no published report lets out: a format not listed, a source no report names, an unpublished table, free SQL, a report of other roles', async () => {
    const t = await boot(); const ana = await t.as('ana', 'ana long password');
    const body = async (r: Response) => ({ status: r.status, error: ((await r.json()) as { error: string }).error });
    expect(await body(await ana('/api/export', exp('xml')))).toEqual({ status: 403, error: 'bc:webRefused|format|xml' }); // R_Docs lists csv and xlsx
    expect(await body(await ana('/api/export', exp('csv', 'Clients')))).toEqual({ status: 403, error: 'bc:webRefused|format|csv' }); // readable, but no report is bound to it
    expect(await body(await ana('/api/export', exp('csv', 'Secret')))).toEqual({ status: 404, error: 'bc:notFound' }); // not published at all
    expect((await ana('/api/export', { format: 'csv', source: { ref: { kind: 'sql', sql: 'SELECT 1' } }, name: 'x' })).status).toBe(400);
    expect((await ana('/api/export', exp('csv', 'Docs', { source: { ref: { kind: 'table', name: 'Docs' }, where: '(SELECT 1)' } }))).status).toBe(400); // a subquery in a where
    expect((await ana('/api/export', exp('pdf'))).status).toBe(400); // a PDF is the report route's
    const hana = await t.as('hana', 'hana long password');
    expect((await hana('/api/export', exp('csv'))).status).toBe(200); // R_Hr lists csv for hr
    expect((await hana('/api/export', exp('xlsx'))).status).toBe(403);
  });
  it('an export holds only the columns the report reads (M6): the others of the source are left out of CSV and XLSX', async () => {
    const limited: Exports = new Map([[boundKey('table', 'Docs'), [{ report: 'R_Docs', formats: ['csv', 'xlsx'], columns: ['nom'] }]]]);
    const t = await boot({ exports: limited }); const ana = await t.as('ana', 'ana long password');
    const csv = await (await ana('/api/export', exp('csv'))).text();
    expect(csv).toContain('Nom');
    expect(csv).not.toContain('Pieces');
    const all = await boot(); const a2 = await all.as('ana', 'ana long password');
    expect(await (await a2('/api/export', exp('csv'))).text()).toContain('Pieces');
    const xlsx = Buffer.from(await (await ana('/api/export', exp('xlsx'))).arrayBuffer());
    expect(xlsx.length).toBeGreaterThan(100);
  });
  it('caps rows and bytes, and a foreign page or no login gets nothing', async () => {
    const t = await boot({ limits: { maxExportRows: 0 } }); const ana = await t.as('ana', 'ana long password');
    const r = await ana('/api/export', exp('csv'));
    expect(r.status).toBe(413); expect(await r.json()).toEqual({ error: 'bc:webRefused|tooMany' });
    const t2 = await boot({ limits: { maxExportBytes: 3 } }); const a2 = await t2.as('ana', 'ana long password');
    expect((await a2('/api/export', exp('csv'))).status).toBe(413);
    expect((await a2('/api/export', exp('csv'), { origin: 'http://evil.example' })).status).toBe(403);
    expect((await t2.post('/api/export', exp('csv'))).status).toBe(401);
    expect(fs.readdirSync(require('node:os').tmpdir()).filter((n) => n.startsWith('bcweb-export-'))).toEqual([]); // nothing left behind
  });
});

describe('places, rates and formulas (G4 review)', () => {
  const body = { report: 'R_Docs', html: '<p>x</p>', landscape: false };
  it('a request waits for its place before 429, and the place belongs to the account: a second browser of the same account gets no other', async () => {
    let release!: () => void; const gate = new Promise<void>((r) => { release = r; });
    const t = await boot({ pdf: fakePdf(async () => { await gate; return Buffer.from('%PDF'); }), outputWaitSeconds: 5 });
    const one = await t.as('ana', 'ana long password'), two = await t.as('ana', 'ana long password');
    const first = one('/api/report/pdf', body);
    await new Promise((r) => setTimeout(r, 300));
    const second = two('/api/report/pdf', body); // another login of the same account: it waits
    await new Promise((r) => setTimeout(r, 300));
    release();
    expect([(await first).status, (await second).status]).toEqual([200, 200]);
  });
  it('and a request that waits too long is 429', async () => {
    let release!: () => void; const gate = new Promise<void>((r) => { release = r; });
    const t = await boot({ pdf: fakePdf(async () => { await gate; return Buffer.from('%PDF'); }), outputWaitSeconds: 0 });
    const one = await t.as('ana', 'ana long password'), two = await t.as('ana', 'ana long password');
    const first = one('/api/report/pdf', body);
    await new Promise((r) => setTimeout(r, 300));
    expect((await two('/api/report/pdf', body)).status).toBe(429);
    release(); expect((await first).status).toBe(200);
  });
  it('an account has a rate of downloads a minute', async () => {
    const t = await boot({ pdf: fakePdf(), outputsPerMinute: 2 }); const ana = await t.as('ana', 'ana long password');
    expect([(await ana('/api/report/pdf', body)).status, (await ana('/api/report/pdf', body)).status, (await ana('/api/report/pdf', body)).status]).toEqual([200, 200, 429]);
  });
  it('text cells a spreadsheet would read as a formula get an apostrophe in CSV and HTML (not in a number), unless the guard is off', async () => {
    const texts = ['=1+1', '+SUM(A1)', '-5 apples', '@x', 'plain'];
    const t = await boot({ texts }); const ana = await t.as('ana', 'ana long password');
    const csv = new TextDecoder().decode(await (await ana('/api/export', exp('csv'))).arrayBuffer());
    for (const v of ['=1+1', '+SUM(A1)', '-5 apples', '@x']) { expect(csv).toContain(`'${v}`); expect(csv.replace(`'${v}`, '')).not.toContain(v); }
    expect(csv).toContain('plain');
    expect(new TextDecoder().decode(await (await ana('/api/export', exp('html'))).arrayBuffer())).toMatch(/(&#0?39;|&apos;|')=1\+1/);
    const off = await boot({ texts, limits: { neutralise: false } }); const a2 = await off.as('ana', 'ana long password');
    expect(new TextDecoder().decode(await (await a2('/api/export', exp('csv'))).arrayBuffer())).not.toContain(`'=1+1`);
  });
  it('the byte cap stops the writer while it writes: nothing is left, and a download is streamed with its exact length', async () => {
    const many = Array.from({ length: 12000 }, (_, i) => `row ${i} ${'x'.repeat(40)}`); // more than one export page (5000 rows)
    const t = await boot({ texts: many, limits: { maxExportBytes: 100_000 } }); const ana = await t.as('ana', 'ana long password');
    const r = await ana('/api/export', exp('csv'));
    expect(r.status).toBe(413); expect(await r.json()).toEqual({ error: 'bc:webRefused|tooMany' });
    const ok = await boot({ texts: many.slice(0, 50) }); const a2 = await ok.as('ana', 'ana long password');
    const good = await a2('/api/export', exp('csv'));
    expect(Number(good.headers.get('content-length'))).toBe((await good.arrayBuffer()).byteLength);
    await new Promise((r) => setTimeout(r, 500)); // the folder goes when the response closes
    expect(fs.readdirSync(require('node:os').tmpdir()).filter((n) => n.startsWith('bcweb-export-'))).toEqual([]);
  });
});
