import { chromium, expect, test, type Page } from '@playwright/test';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A page with a dozen pictures, in a real Chromium, three tabs of one login: every download is answered (those over the limit of four at once wait for their turn, none is refused).
let dir: string, proc: ChildProcess, url: string;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'bcweb-dl-')));
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  execFileSync(process.execPath, ['scripts/run-ts.mjs', 'tests/e2e-web/make-dl-base.ts', dir], { env, stdio: 'inherit' });
  execFileSync(process.execPath, ['out-web/server/main.mjs', 'user', 'add', '--name', 'ana', '--roles', 'staff', '--users', join(dir, 'users.json')], { env: { ...env, BASECRAFT_WEB_AUDIT: join(dir, 'admin.log'), BASECRAFT_WEB_NEW_PASSWORD: 'ana long password' } });
  const log: string[] = [];
  proc = spawn(process.execPath, ['out-web/server/main.mjs', '--base', join(dir, 'dl.basecraftr'), '--port', '0', '--python', 'build/python', '--audit', join(dir, 'audit.log'), '--refresh', '300', '--auth', 'app', '--users', join(dir, 'users.json')],
    { env: { ...env, BASECRAFT_WEB_DB_USER: 'x', BASECRAFT_WEB_DB_PASSWORD: 'x' } });
  url = await new Promise<string>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`the server did not start: ${log.join('')}`)), 30000);
    proc.stdout!.on('data', (d: Buffer) => { log.push(String(d)); const m = /http:\/\/[^\s/]+:\d+\//.exec(String(d)); if (m) { clearTimeout(t); resolve(m[0]); } });
    proc.stderr!.on('data', (d: Buffer) => log.push(String(d)));
    proc.on('exit', (code) => reject(new Error(`the server ended (${code}): ${log.join('')}`)));
  });
});
test.afterAll(async () => { proc?.kill(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

test('a page with 12 pictures in 3 tabs: all 36 downloads arrive, none is refused', async () => {
  test.setTimeout(120_000);
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext();
    const first = await ctx.newPage();
    await first.goto(`${url}login`);
    await first.evaluate(async () => { await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'ana', password: 'ana long password' }) }); });
    const tabs: Page[] = [first, await ctx.newPage(), await ctx.newPage()];
    await tabs[1]!.goto(`${url}login`); await tabs[2]!.goto(`${url}login`);
    // each tab opens its socket (the data session opens with the first one), then asks for the 12 files at once
    for (const p of tabs) await p.evaluate(() => new Promise<void>((res) => { const ws = new WebSocket(`ws://${location.host}/ws`); ws.onopen = () => { ws.send(JSON.stringify({ id: 1, ch: 'baseTheme', args: [] })); }; ws.onmessage = () => res(); }));
    const results = await Promise.all(tabs.map((p) => p.evaluate(async () => {
      const got = await Promise.all(Array.from({ length: 12 }, (_, i) => fetch(`/api/attachment/Docs/Pieces/1/${i + 1}`).then(async (r) => ({ status: r.status, bytes: (await r.arrayBuffer()).byteLength }))));
      return got;
    })));
    for (const r of results) expect(r.map((x) => `${x.status}:${x.bytes}`)).toEqual(Array(12).fill('200:300000'));
  } finally { await browser.close(); }
});
