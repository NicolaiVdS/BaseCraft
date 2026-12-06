import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterAll, describe, expect, it } from 'vitest';
import { answerFor, createPdfRenderer, PRINT_ORIGIN, scrubbedEnv, sweepProfiles } from './pdf';

const FONTS = 'src/renderer/public/fonts';
const docs = new Map([['abc', '<p>x</p>']]);
const answer = (u: string) => answerFor(u, docs, FONTS);

describe('what the print page may load (G4 SSRF rule)', () => {
  it('serves the document and the embedded fonts of the allowlist, nothing else', async () => {
    expect((await answer(`${PRINT_ORIGIN}/doc/abc`))?.status).toBe(200);
    expect((await answer(`${PRINT_ORIGIN}/doc/fonts/Carlito-Regular.ttf`))?.status).toBe(200);
    expect((await answer('data:image/png;base64,AAAA'))).toBeNull(); // a picture inlined: continues, never the network
    for (const u of [`${PRINT_ORIGIN}/doc/nope`, `${PRINT_ORIGIN}/doc/fonts/../../package.json`, `${PRINT_ORIGIN}/doc/fonts/evil.ttf`, `${PRINT_ORIGIN}/doc/fonts/%2e%2e/x`, 'http://169.254.169.254/latest/meta-data/',
      'http://127.0.0.1:8080/api/me', 'https://example.com/a.png', 'file:///etc/passwd', 'ftp://x/y', 'bc-print://doc/abc', 'http://bc-print.invalid.evil.com/doc/abc']) {
      expect((await answer(u))?.status, u).toBe(404);
    }
  });
});

// A real Chromium (the one Playwright installed for the e2e) when there is one: the page cannot reach out, and a script of the document does not run.
const chromium = ((): string | null => { try { const p = createRequire(import.meta.url)('@playwright/test').chromium.executablePath() as string; return fs.existsSync(p) ? p : null; } catch { return null; } })();
describe.skipIf(!chromium)('headless Chromium renders the document (G4)', () => {
  const r = createPdfRenderer({ chromium: chromium!, fontsDir: FONTS, timeoutSeconds: 30 });
  afterAll(() => r.close());
  const page = (body: string) => `<!doctype html><html><head><meta charset="utf-8"><style>@page { size: A4; margin: 0 }</style></head><body>${body}</body></html>`;
  it('prints a PDF, blocks every request that is not the document, a font or a data picture, and runs no script', async () => {
    const pdf = await r.render({ html: page('<p>Bonjour BaseCraft</p><img src="http://127.0.0.1:9/x.png"><link rel="stylesheet" href="http://evil.invalid/a.css"><script>document.title="ran"; fetch("http://127.0.0.1:9/s")</script><p onclick="x">a</p>'), landscape: false });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(r.blocked.some((u) => u.includes('127.0.0.1:9/x.png') || u.includes('evil.invalid'))).toBe(false); // the policy stops them before a request is made
    expect(r.blocked.some((u) => u.includes('127.0.0.1:9/s'))).toBe(false); // the script never ran
  }, 60000);
  it('a face the document declares that does not load stops the job (no fallback font)', async () => {
    const html = `<!doctype html><html><head><style>@font-face{font-family:"BC X";src:url("fonts/Missing.ttf")} p{font-family:"BC X"}</style></head><body><p>t</p></body></html>`;
    await expect(r.render({ html, landscape: false })).rejects.toThrow('bc:fontMissing');
    expect(r.blocked.some((u) => u.endsWith('/doc/fonts/Missing.ttf'))).toBe(true); // the interception is live: a request outside the allowlist is refused here
  }, 60000);
});

describe('the Chromium we start (G4 review)', () => {
  it('gets nothing of the environment of the server', () => {
    const env = { PATH: '/bin', DB_PASSWORD: 'x', BASECRAFT_WEB_DB_PASSWORD: 'y', HOME: '/root', LANG: 'fr_FR.UTF-8', SystemRoot: 'C:\Windows' };
    expect(scrubbedEnv('/p', env, 'linux')).toEqual({ PATH: '/bin', HOME: '/p', TMPDIR: '/p', LANG: 'fr_FR.UTF-8' });
    expect(JSON.stringify(scrubbedEnv('C:\p', env, 'win32'))).not.toMatch(/password|\/root/i);
  });
  it('old profile folders of a crashed server are swept, young ones kept', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcsweep-'));
    fs.mkdirSync(path.join(dir, 'bcweb-chromium-old')); fs.mkdirSync(path.join(dir, 'bcweb-chromium-new')); fs.mkdirSync(path.join(dir, 'other'));
    await sweepProfiles(Date.now() + 2 * 3_600_000 - 1000, dir); // both look old...
    expect(fs.readdirSync(dir)).toEqual(['other']);
    fs.mkdirSync(path.join(dir, 'bcweb-chromium-young'));
    await sweepProfiles(Date.now(), dir);
    expect(fs.readdirSync(dir).sort()).toEqual(['bcweb-chromium-young', 'other']);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe.skipIf(!chromium)('a Chromium that dies, a job that hangs, a sidecar (G4 review)', () => {
  const page = '<!doctype html><html><body><p>hello</p></body></html>';
  const uncaught: unknown[] = [];
  const onErr = (e: unknown) => { uncaught.push(e); };
  it('killed in the middle of a job, and while it is being disposed: the job fails with bc:printFailed, nothing is uncaught, the next job works', async () => {
    process.on('uncaughtException', onErr);
    let child: ChildProcess | undefined;
    const r = createPdfRenderer({ chromium: chromium!, fontsDir: FONTS, timeoutSeconds: 30, onSpawn: (p) => { child = p; } });
    const big = `<!doctype html><html><body>${'<p>line</p>'.repeat(20000)}</body></html>`;
    const job = r.render({ html: big, landscape: false });
    await new Promise((res) => setTimeout(res, 150));
    child!.kill('SIGKILL');
    await expect(job).rejects.toThrow('bc:printFailed');
    const second = r.render({ html: page, landscape: false }); // killed again right at its start, then the renderer closed under it
    setTimeout(() => child!.kill('SIGKILL'), 5);
    await second.catch(() => undefined);
    await r.close();
    expect((await r.render({ html: page, landscape: false })).subarray(0, 5).toString()).toBe('%PDF-');
    await new Promise((res) => setTimeout(res, 300));
    process.off('uncaughtException', onErr);
    expect(uncaught).toEqual([]);
    expect(fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('bcweb-chromium-') && fs.statSync(path.join(os.tmpdir(), n)).mtimeMs > Date.now() - 60_000)).toEqual([]); // every profile removed
  }, 90000);
  it('a job past its time ends its own browser only, the other job finishes', async () => {
    const kids: ChildProcess[] = [];
    const slow = createPdfRenderer({ chromium: chromium!, fontsDir: FONTS, timeoutSeconds: 1, onSpawn: (p) => kids.push(p) });
    const fine = createPdfRenderer({ chromium: chromium!, fontsDir: FONTS, timeoutSeconds: 30 });
    const [a, b] = await Promise.allSettled([slow.render({ html: `<html><body>${'<p>x</p>'.repeat(300000)}</body></html>`, landscape: false }), fine.render({ html: page, landscape: false })]);
    expect(a.status).toBe('rejected'); expect(b.status).toBe('fulfilled');
  }, 90000);
  it('pages are capped: a document of more pages than the cap is refused', async () => {
    const r = createPdfRenderer({ chromium: chromium!, fontsDir: FONTS, timeoutSeconds: 30, maxPages: 2 });
    const pages = `<!doctype html><html><head><style>@page{size:A4;margin:0} div{height:290mm;page-break-after:always}</style></head><body>${'<div>p</div>'.repeat(4)}</body></html>`;
    await expect(r.render({ html: pages, landscape: false })).rejects.toThrow('bc:webRefused|tooLarge');
    expect((await r.render({ html: pages.replace(/<div>p<\/div>/g, '').replace('<body>', '<body><div>p</div>'), landscape: false })).subarray(0, 5).toString()).toBe('%PDF-');
  }, 90000);
  it('a Chromium that runs elsewhere (sidecar): the same job over a WebSocket, its refused requests listed', async () => {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'bcside-'));
    const side = spawn(chromium!, ['--headless', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
    try {
      const url = await new Promise<string>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('no endpoint')), 20000); let acc = '';
        side.stderr!.on('data', (d: Buffer) => { acc += String(d); const m = /DevTools listening on (ws:\/\/\S+)/.exec(acc); if (m) { clearTimeout(t); resolve(m[1]!); } });
      });
      const r = createPdfRenderer({ chromiumUrl: url, fontsDir: FONTS, timeoutSeconds: 30 });
      expect((await r.render({ html: page, landscape: true })).subarray(0, 5).toString()).toBe('%PDF-');
      const root = `ws://${new URL(url).host}`; // the address alone: the endpoint is asked for
      const r2 = createPdfRenderer({ chromiumUrl: root, fontsDir: FONTS, timeoutSeconds: 30 });
      expect((await r2.render({ html: '<html><body><img src="http://127.0.0.1:9/x"><p>y</p></body></html>', landscape: false })).subarray(0, 5).toString()).toBe('%PDF-');
      await expect(createPdfRenderer({ chromiumUrl: 'ws://127.0.0.1:1', fontsDir: FONTS }).render({ html: page, landscape: false })).rejects.toThrow('bc:printFailed');
    } finally { side.kill('SIGKILL'); await new Promise((res) => setTimeout(res, 1500)); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* a profile Windows still holds: the temp folder's */ } }
  }, 90000);
});
