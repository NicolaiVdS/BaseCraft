// `node out-web/server/main.mjs --base published.basecraftr`: serves one published base to browsers (G1: dev token, read calls).
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { parseConfig } from './config';
import { createWebServer } from './http';
import { readLanguages } from '../main/languages';
import { inWorker } from './session-link';
import { Accounts } from './accounts';
import { fileAudit } from './audit';
import { peekWebApp } from '../main/db/web-app';
import { runUsers } from './users-cli';
import { checkWhitelist, readyOfFile } from './closure-check';
import type { Bound, Exports } from './authorize';
import { createPdfRenderer } from './pdf';
import { DEFAULT_LIMITS } from './output';
import { explainBase, explainListen, explainWrite } from './start-error';
import { READY_TEXT, itemText } from '../renderer/database-tools/web-ready';

const APP_VERSION = process.env.BASECRAFT_VERSION ?? '0.0.0';
const here = path.dirname(fileURLToPath(import.meta.url));

// A last resort, not a design: an error nobody caught leaves the process in a state nobody checked (a half-written audit line, a session that thinks it is open). The server logs it and EXITS (code 1):
// the supervisor (systemd, Docker restart policy) starts a clean one. Keeping on serving after it is never safe. The Chromium driver catches its own errors (src/server/pdf.ts).
process.on('uncaughtException', (e) => { console.error('fatal: uncaught exception, exiting', e); process.exit(1); });
process.on('unhandledRejection', (e) => { console.error('fatal: unhandled rejection, exiting', e); process.exit(1); });

async function main(): Promise<void> {
  if (process.argv[2] === 'user') {
    try { await runUsers(process.argv.slice(3), process.env, () => new Promise((r) => { let d = ''; process.stdin.on('data', (x) => { d += x; }).on('end', () => r(d)); }), (l) => console.log(l), fileAudit(process.env.BASECRAFT_WEB_AUDIT ?? 'basecraft-web-audit.log')); } catch (e) { console.error((e as Error).message); process.exit(2); }
    return;
  }
  if (process.argv[2] === 'ready') { // `ready --base file [--json]`: what the web refuses in the base's code and objects (the published whitelist, when there is one, adds what depends on it)
    const i = process.argv.indexOf('--base');
    const base = i > 0 ? process.argv[i + 1] : undefined;
    if (!base) { console.error('usage: ready --base <file> [--json]'); process.exit(2); }
    try {
      const r = readyOfFile(base, peekWebApp(base) ?? undefined);
      if (process.argv.includes('--json')) console.log(JSON.stringify(r.items.map((i) => ({ ...i, message: READY_TEXT[i.code].short, hint: READY_TEXT[i.code].hint })), null, 2));
      else { for (const i of r.items) console.log(`${itemText(i)}
    ${READY_TEXT[i.code].short}. ${READY_TEXT[i.code].hint}`); console.log(`${r.items.length} finding(s)`); }
      process.exit(r.items.length ? 1 : 0);
    } catch (e) { console.error(explainBase(e, base)); process.exit(2); }
  }
  let c;
  try { c = parseConfig(process.argv.slice(2), process.env, here); } catch (e) { console.error((e as Error).message); process.exit(2); }
  // Deny by default: a base with no published whitelist serves nothing (--dev only).
  let app = null;
  try { app = peekWebApp(c.base); } catch (e) { console.error(explainBase(e, c.base)); process.exit(2); }
  if (!app && c.mode !== 'dev') { console.error('this base has no web whitelist: publish it with File > Save As > Publish for web'); process.exit(2); }
  // The whitelist is checked against the base's objects (what a published form needs must be published too): errors stop the start, warnings are printed.
  let resources: Set<string> | null = null;
  let bound: Bound | null = null;
  let exports: Exports | null = null;
  if (app) {
    try {
      const r = checkWhitelist(c.base, app);
      for (const w of r.warnings) console.warn(`WARNING: ${w}`);
      if (r.errors.length) { for (const e of r.errors) console.error(`ERROR: ${e}`); process.exit(2); }
      resources = r.resources;
      bound = r.bound;
      exports = r.exports;
    } catch (e) { console.error(explainBase(e, c.base)); process.exit(2); }
  }
  const loopback = /^(127\.|localhost$|::1$|\[::1\]$)/.test(c.host);
  if (!loopback && !c.trustProxy) console.warn(`WARNING: listening on ${c.host} with no TLS terminator declared (--trustProxy true behind a reverse proxy): the token and the cookie would cross the network in clear, and Python (cross-origin isolation) needs HTTPS off localhost.`);
  if (!loopback && !c.publicHost.length) console.warn('WARNING: --publicHost is not set: the server answers to any Host name, so the Origin check trusts what the client says. Name the host names it is reached by (--publicHost shop.example.com).');
  const audit = fileAudit(c.auditFile, { maxBytes: c.auditMaxMb * 1024 ** 2, files: c.auditFiles });
  const pdf = c.chromium || c.chromiumUrl ? createPdfRenderer({ ...(c.chromiumUrl ? { chromiumUrl: c.chromiumUrl } : { chromium: c.chromium! }), fontsDir: path.join(c.clientDir, 'fonts'), timeoutSeconds: c.pdfTimeoutSeconds, noSandbox: c.chromiumNoSandbox,
    ...(c.chromiumUid !== undefined ? { uid: c.chromiumUid, gid: c.chromiumGid ?? c.chromiumUid } : {}), maxPages: c.maxPdfPages, maxBytes: c.maxPdfMb * 1024 ** 2 }) : undefined;
  if (!pdf) console.warn('WARNING: no --chromium and no --chromiumUrl: the PDF of a report is made by the browser\'s own print (window.print), not by the server');
  else if (c.chromium && !c.chromiumUrl && !fs.existsSync(c.chromium)) console.warn(`WARNING: --chromium ${c.chromium} does not exist: the PDF of a report will fail`);
  if (c.chromiumNoSandbox) console.warn('WARNING: --chromiumNoSandbox: Chromium runs without its own sandbox; acceptable only in a container of its own (cap-drop ALL, read-only root, no egress, no secrets)');
  const limits = { ...DEFAULT_LIMITS, maxHtmlBytes: c.maxPrintMb * 1024 ** 2, maxImageBytes: c.maxImageMb * 1024 ** 2, maxExportRows: c.maxExportRows, maxExportBytes: c.maxExportMb * 1024 ** 2, neutralise: c.exportFormulaGuard };
  const languages = c.languagesDir ? readLanguages([c.languagesDir]) : [];
  for (const p of languages) console.log(p.texts ? `language ${p.code}: ${p.percent} % translated` : `WARNING: language file ${p.code}.json is damaged or holds no translation`);
  const server = createWebServer({ ...c, languages: () => languages, app, resources, bound, exports, limits, pdf, maxPdf: c.maxPdf, maxExports: c.maxExports, outputsPerMinute: c.outputsPerMinute, outputWaitSeconds: c.outputWaitSeconds, audit, accounts: new Accounts(c.usersFile), idleSeconds: c.idleSeconds, appVersion: APP_VERSION, factory: inWorker(c.worker, { maxOldGenerationSizeMb: c.workerMemoryMb, callTimeoutMs: c.callTimeoutSeconds * 1000 }) });
  let port: number;
  try { port = await server.listen(); } catch (e) { console.error(explainListen(e, c.host, c.port)); process.exit(2); }
  // The token is never printed (logs and terminals are kept): a generated one goes to a file only the owner reads, a given one is where it came from.
  console.log(`mode ${c.mode}, audit log ${c.auditFile}`);
  console.log(`BaseCraft web: http://${c.host}:${port}/`);
  if (c.tokenGenerated) {
    try { fs.writeFileSync(c.tokenFile, `http://${c.host}:${port}/?token=${c.token}
`, { mode: 0o600 }); } catch (e) { console.error(explainWrite(e, c.tokenFile)); process.exit(2); }
    console.log(`token generated for this run: open the address in ${c.tokenFile}`);
  } else if (c.mode === 'dev') console.log('open it with ?token=<your token> once (it becomes a cookie)');
  else console.log('sign in at /login');
  console.log(`base ${c.base}${c.login ? ', server sources as ' + c.login.user : ', no service account'}`);
  const stop = () => { void pdf?.close(); audit.close(); void server.close().finally(() => process.exit(0)); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}
void main();
