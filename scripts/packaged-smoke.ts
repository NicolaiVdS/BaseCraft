// Starts the packaged application (electron-builder's unpacked folder) and checks what only packaging can break: it opens a base with no
// node_modules beside it, its resources are there, and it serves the base over HTTPS from its own web client.
//   node scripts/run-ts.mjs scripts/packaged-smoke.ts [path of the executable]     (Linux without a display: under xvfb-run)
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron, type ElectronApplication } from 'playwright-core';
import { createBaseFile, openBaseFile } from '../src/main/db/file-format';
import { createTable } from '../src/main/db/schema';
import { saveWebApp } from '../src/main/db/web-app';
import { f, t } from '../src/shared/test-fixtures';
import { emptyWebApp } from '../src/shared/web-app';
import type { BasecraftApi } from '../src/shared/api';

const PLACES = ['dist/win-unpacked/BaseCraft.exe', 'dist/linux-unpacked/basecraft', 'dist/mac-arm64/BaseCraft.app/Contents/MacOS/BaseCraft'];
const get = (url: string) => new Promise<{ status: number; body: string }>((ok, no) => {
  https.get(url, { rejectUnauthorized: false }, (r) => { let body = ''; r.on('data', (d) => { body += d; }); r.on('end', () => ok({ status: r.statusCode ?? 0, body })); }).on('error', no);
});

const MAC = process.platform === 'darwin';
/** macOS, while Playwright waits: what is on the screen (test-results/, kept by the CI). */
function look(): void {
  mkdirSync('test-results', { recursive: true });
  spawnSync('screencapture', ['-x', 'test-results/packaged-screen.png'], { timeout: 10_000 });
  console.log('still waiting; processes:', spawnSync('pgrep', ['-lf', 'BaseCraft'], { encoding: 'utf8', timeout: 10_000 }).stdout ?? '');
}

const LATE = 3;
/** Playwright holds back the start of an application it runs from its sources, not of a packaged one (executablePath: its loader is not given):
 *  one that starts faster than Playwright attaches is open on the screen, its base shown, while launch() never returns (macOS: 21 of 60 starts;
 *  the 20 tried again all right at the second try). That one failure is tried again, twice, from nothing; every other one counts at once. */
export default async function smoke(args: string[]): Promise<number> {
  for (let i = 0; i < 3; i++) {
    const r = await once(args);
    if (r !== LATE) return r;
  }
  return 1;
}

async function once([given]: string[]): Promise<number> {
  const exe = given ?? PLACES.find((p) => existsSync(p));
  if (!exe || !existsSync(exe)) { console.error('no packaged application found'); return 2; }
  const dir = mkdtempSync(join(tmpdir(), 'basecraft-packaged-'));
  const base = join(dir, 'smoke.basecraft');
  createBaseFile(base, '0.0.0');
  const db = openBaseFile(base, 'write', '0.0.0').db;
  createTable(db, t('Items', [f('Name', 'shortText')]));
  saveWebApp(db, { ...emptyWebApp(), title: 'Smoke', tables: [{ name: 'Items', read: ['*'], insert: [], update: [], delete: [] }] });
  db.close();
  const env: Record<string, string> = { ...(process.env as Record<string, string>), BASECRAFT_USER_DATA: join(dir, 'user') };
  delete env.ELECTRON_RUN_AS_NODE; // set by VS Code: the executable would start as plain Node
  let app: ElectronApplication | undefined;
  const watch = MAC ? setTimeout(look, 30_000) : undefined;
  try {
    app = await _electron.launch({ executablePath: resolve(exe), args: [...(process.platform === 'linux' ? ['--no-sandbox'] : []), ...(process.env.SMOKE_ARGS?.split(' ').filter(Boolean) ?? []), base], env, timeout: 45_000 });
    const page = await app.firstWindow();
    await page.waitForSelector('[data-testid="nav-item-Items"]', { timeout: 45_000 });
    const [packaged, version, resources] = await app.evaluate(({ app: a }) => [a.isPackaged, a.getVersion(), process.resourcesPath] as const);
    if (!packaged) throw new Error('this is not a packaged application');
    console.log(`ok   ${exe} ${version} opens a base`);
    const missing = ['web-client/index.html', 'python/pyodide.mjs', 'licenses.json', 'access-export.ps1', 'access-build.ps1', 'odbc.ps1', 'spellcheck.ps1'].filter((x) => !existsSync(join(resources, x)));
    if (missing.length) throw new Error(`missing from the package: ${missing.join(', ')}`);
    console.log('ok   its resources are there');
    const st = await page.evaluate(async () => {
      const b = (window as unknown as { basecraft: BasecraftApi }).basecraft;
      await b.serve.account('add', 'ana', 'ana long password', []);
      return b.serve.start(0, 'local');
    });
    const url = (st as { urls?: string[] }).urls?.[0];
    if (!url) throw new Error(`serving did not start: ${JSON.stringify(st)}`);
    const [health, login] = [await get(`${url}healthz`), await get(`${url}login`)];
    if (health.status !== 200 || login.status !== 200 || !/<form|<html/i.test(login.body)) throw new Error(`served page: healthz ${health.status}, login ${login.status}`);
    console.log(`ok   it serves the base at ${url}`);
    return 0;
  } catch (e) {
    console.error(`FAILED ${(e as Error).message}`);
    return /electron\.launch: Timeout/.test((e as Error).message) ? LATE : 1;
  } finally {
    clearTimeout(watch);
    await app?.close().catch(() => undefined);
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
}
