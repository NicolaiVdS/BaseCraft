// Starts the packaged application (electron-builder's unpacked folder) and checks what only packaging can break: it opens a base with no
// node_modules beside it, its resources are there, and it serves the base over HTTPS from its own web client.
//   node scripts/run-ts.mjs scripts/packaged-smoke.ts [path of the executable]     (Linux without a display: under xvfb-run)
// It also runs Python (the Immediate window), prints a report to a PDF (Windows: the save dialog is answered with the keyboard) and checks that
// ELECTRON_RUN_AS_NODE no longer turns the executable into Node (the Electron fuses, package.json « electronFuses »).
// The application is started as a user starts it and its window is read through Chromium's debugging port, once it is there. Not with Playwright's
// electron.launch: it holds back an application run from its sources, not a packaged one, and attaching while the window is being made it can
// wait for ever beside an application that is open and ready (21 of 60 starts on macOS, seen on the screen; 3 of 3 on GitHub's Windows).
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import WebSocket from 'ws';
import { createBaseFile, openBaseFile } from '../src/main/db/file-format';
import { createTable } from '../src/main/db/schema';
import { saveStartupOptions } from '../src/main/db/startup';
import { DEFAULT_STARTUP } from '../src/shared/startup';
import { saveWebApp } from '../src/main/db/web-app';
import { f, t } from '../src/shared/test-fixtures';
import { emptyWebApp } from '../src/shared/web-app';

const PLACES = ['dist/win-unpacked/BaseCraft.exe', 'dist/linux-unpacked/basecraft', 'dist/mac-arm64/BaseCraft.app/Contents/MacOS/BaseCraft'];
const HELPER = process.platform === 'win32' ? 'odbc-helper/bc-odbc.exe' : 'odbc-helper/bc-odbc';
const RESOURCES = ['app.asar', 'web-client/index.html', 'python/pyodide.mjs', 'licenses.json', 'access-export.ps1', 'access-build.ps1', 'odbc.ps1', 'spellcheck.ps1', HELPER];
const WINDOW_MS = 90_000;
const get = (url: string) => new Promise<{ status: number; body: string }>((ok, no) => {
  https.get(url, { rejectUnauthorized: false }, (r) => { let body = ''; r.on('data', (d) => { body += d; }); r.on('end', () => ok({ status: r.statusCode ?? 0, body })); }).on('error', no);
});

/** The answer of the page at `ws` to a debugging command. */
function command(ws: string, method: string, params: object, label = method): Promise<{ result: { value?: unknown }; exceptionDetails?: { exception?: { description?: string }; text: string } }> {
  return new Promise((ok, no) => {
    const s = new WebSocket(ws);
    const end = setTimeout(() => { s.terminate(); no(new Error(`the window does not answer: ${label.slice(0, 60)}`)); }, 30_000);
    s.on('error', (e) => { clearTimeout(end); no(e); });
    s.on('open', () => s.send(JSON.stringify({ id: 1, method, params })));
    s.on('message', (m) => {
      const r = JSON.parse(String(m)) as { id?: number; result?: never };
      if (r.id !== 1) return;
      clearTimeout(end);
      s.close();
      ok(r.result ?? ({ result: {} } as never));
    });
  });
}

/** The value of `expression` (a promise is awaited) in the page at `ws`. */
async function evaluate(ws: string, expression: string): Promise<unknown> {
  const r = await command(ws, 'Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, expression);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
}
const key = (ws: string, type: 'keyDown' | 'keyUp', k: string, code: string, vk: number, modifiers = 0) =>
  command(ws, 'Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk, modifiers });

export default async function smoke([given]: string[]): Promise<number> {
  const exe = given ?? PLACES.find((p) => existsSync(p));
  if (!exe || !existsSync(exe)) { console.error('no packaged application found'); return 2; }
  const dir = mkdtempSync(join(tmpdir(), 'basecraft-packaged-'));
  const base = join(dir, 'smoke.basecraft');
  createBaseFile(base, '0.0.0');
  const db = openBaseFile(base, 'write', '0.0.0').db;
  createTable(db, t('Items', [f('Name', 'shortText')]));
  saveStartupOptions(db, { ...DEFAULT_STARTUP, specialKeys: true }); // Ctrl+G opens the Immediate window
  saveWebApp(db, { ...emptyWebApp(), title: 'Smoke', tables: [{ name: 'Items', read: ['*'], insert: [], update: [], delete: [] }] });
  db.close();
  const env: NodeJS.ProcessEnv = { ...process.env, BASECRAFT_USER_DATA: join(dir, 'user') };
  delete env.ELECTRON_RUN_AS_NODE; // set by VS Code: the executable would start as plain Node
  const app = spawn(resolve(exe), [...(process.platform === 'linux' ? ['--no-sandbox'] : []), '--remote-debugging-port=0', base], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', ended: string | undefined;
  for (const s of [app.stdout, app.stderr]) s.on('data', (d) => { out += d; });
  app.on('error', (e) => { ended = e.message; });
  app.on('exit', (code, signal) => { ended ??= `it ended (${code ?? signal})`; });
  try {
    let page: string | undefined, seen = 'no window';
    for (const until = Date.now() + WINDOW_MS; !page;) {
      if (ended) throw new Error(ended);
      if (Date.now() > until) throw new Error(`the base is not shown after ${WINDOW_MS / 1000} s: ${seen}`);
      await sleep(300);
      const port = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(out)?.[1];
      if (!port) continue;
      const list = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json() as Promise<{ type: string; url: string; title: string; webSocketDebuggerUrl: string }[]>).catch(() => []);
      for (const p of list.filter((x) => x.type === 'page')) {
        seen = `${p.title} ${p.url}`;
        if (await evaluate(p.webSocketDebuggerUrl, `!!document.querySelector('[data-testid="nav-item-Items"]')`).catch(() => false)) page = p.webSocketDebuggerUrl;
      }
    }
    const version = /BaseCraft\/(\S+)/i.exec(String(await evaluate(page, 'navigator.userAgent')))?.[1];
    console.log(`ok   ${exe} ${version} opens a base`);
    const resources = process.platform === 'darwin' ? join(dirname(exe), '../Resources') : join(dirname(exe), 'resources');
    const missing = RESOURCES.filter((x) => !existsSync(join(resources, x)));
    if (missing.length) throw new Error(`missing from the package: ${missing.join(', ')}`);
    console.log('ok   its resources are there');
    // The ODBC helper runs on this system (its C library, its signature on macOS) and answers, with or without a driver manager.
    const odbc = spawnSync(join(resources, HELPER), { input: '{"id":1,"op":"x"}\n', encoding: 'utf8', timeout: 30_000 });
    if (!/^\{"id":1,"error":\{"state":"BC00[12]"/.test(odbc.stdout ?? '')) throw new Error(`the ODBC helper does not answer: ${odbc.error?.message ?? (odbc.stderr || odbc.stdout || `exit ${odbc.status}`)}`);
    console.log('ok   its ODBC helper answers');
    const st = await evaluate(page, `basecraft.serve.account('add', 'ana', 'ana long password', []).then(() => basecraft.serve.start(0, 'local'))`) as { urls?: string[] };
    const url = st.urls?.[0];
    if (!url) throw new Error(`serving did not start: ${JSON.stringify(st)}`);
    const [health, login] = [await get(`${url}healthz`), await get(`${url}login`)];
    if (health.status !== 200 || login.status !== 200 || !/<form|<html/i.test(login.body)) throw new Error(`served page: healthz ${health.status}, login ${login.status}`);
    console.log(`ok   it serves the base at ${url}`);
    // Python: the Immediate window (Ctrl+G) runs 6 * 7 in Pyodide, loaded from the package's resources
    await key(page, 'keyDown', 'g', 'KeyG', 71, 2);
    await key(page, 'keyUp', 'g', 'KeyG', 71, 2);
    await evaluate(page, `new Promise((ok) => { const w = () => { const i = document.querySelector('[data-testid="immediate-input"]'); if (i && !i.disabled) { i.focus(); ok(true); } else setTimeout(w, 200); }; w(); })`);
    await command(page, 'Input.insertText', { text: '?6*7' });
    await key(page, 'keyDown', 'Enter', 'Enter', 13);
    await key(page, 'keyUp', 'Enter', 'Enter', 13);
    for (let i = 0; ; i++) {
      if (await evaluate(page, `[...document.querySelectorAll('[data-testid="immediate-log"] .immediate-line')].some((l) => l.textContent.trim() === '42')`) === true) break;
      if (i > 400) throw new Error('Python did not answer 6*7 within 2 minutes');
      await sleep(300);
    }
    console.log('ok   it runs Python');
    // PDF: the report is rendered by the application and written where the save dialog is told to (Windows: the dialog is answered by the keyboard)
    if (process.platform === 'win32') {
      const pdf = join(dir, 'report.pdf');
      await evaluate(page, `window.__pdf = basecraft.reports.exportPdf({ html: '<!doctype html><html><body><p>smoke</p></body></html>', name: 'smoke', landscape: false }), true`);
      const typed = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -AssemblyName System.Windows.Forms; Start-Sleep -Seconds 4; [System.Windows.Forms.SendKeys]::SendWait('${pdf.replace(/[{}+^%~()]/g, '{$&}').replace(/'/g, "''")}{ENTER}')`], { timeout: 60_000, encoding: 'utf8' });
      if (typed.status !== 0) throw new Error(`the save dialog was not answered: ${typed.stderr}`);
      const saved = await evaluate(page, 'window.__pdf');
      if (saved !== 'saved' || !existsSync(pdf) || readFileSync(pdf).subarray(0, 4).toString() !== '%PDF') throw new Error(`no PDF written (${String(saved)})`);
      console.log('ok   it prints a report to a PDF');
    }
    // the Electron fuses: ELECTRON_RUN_AS_NODE does not make the executable a Node (it would run the script and print)
    const asNode = spawn(resolve(exe), ['-e', 'console.log("RAN-AS-NODE")'], { env: { ...env, BASECRAFT_USER_DATA: join(dir, 'user-node'), ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let nodeOut = '';
    for (const s of [asNode.stdout, asNode.stderr]) s.on('data', (d) => { nodeOut += d; });
    await sleep(8000);
    asNode.kill();
    if (nodeOut.includes('RAN-AS-NODE')) throw new Error('ELECTRON_RUN_AS_NODE still gives Node');
    console.log('ok   ELECTRON_RUN_AS_NODE does not give Node');
    return 0;
  } catch (e) {
    console.error(`FAILED ${(e as Error).message}\n${out.slice(-4000)}`);
    if (process.platform === 'darwin') { // what is on the screen (kept by the CI)
      mkdirSync('test-results', { recursive: true });
      spawnSync('screencapture', ['-x', 'test-results/packaged-screen.png'], { timeout: 10_000 });
    }
    return 1;
  } finally {
    if (!ended) { app.kill(); await Promise.race([new Promise((ok) => app.once('exit', ok)), sleep(10_000, undefined, { ref: false })]); }
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 300 });
  }
}
