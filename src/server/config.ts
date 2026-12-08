// Server settings: command line, then environment, then a JSON file (`--config file.json`); the first one that names a setting wins.
// The service account's password never goes on the command line (it shows in the process list): environment or file.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface ServerConfig {
  base: string; host: string; port: number; token: string; tokenGenerated: boolean;
  /** `database` (default): the web login is a database login. `app`: users file + roles + one service account. `dev`: `--dev true`, G1's shared token. */
  mode: 'database' | 'app' | 'dev';
  usersFile: string; auditFile: string;
  /** The audit log is rotated at this size (MB, 10) and this many files are kept, the current one included (5). */
  auditMaxMb: number; auditFiles: number;
  sessionIdleSeconds: number; sessionMaxSeconds: number; callsPerSecond: number; maxPerUser: number;
  login?: { user: string; password: string };
  clientDir: string; pythonDir: string; worker: string;
  /** A folder of language files (`--languages dir`, docs/translating.md), read when the server starts. */
  languagesDir?: string;
  refreshSeconds: number; idleSeconds: number; region: string;
  maxSessions: number; workerMemoryMb: number; callTimeoutSeconds: number;
  headersTimeoutSeconds: number; requestTimeoutSeconds: number; keepAliveSeconds: number;
  /** A reverse proxy terminates TLS in front: X-Forwarded-* are believed (and the cookie is Secure). */
  trustProxy: boolean;
  /** Proxies in front (1): the client address is the X-Forwarded-For entry that many from the right. */
  trustProxyHops: number;
  /** The host names this server answers to (`--publicHost shop.example.com,www.example.com`): the Origin check trusts the Host header, a proxy must pass it on unchanged. */
  publicHost: string[];
  /** A Chromium or chrome-headless-shell executable for the PDF of a report (`--chromium`); none: the PDF falls back to the browser's own print. `--chromiumNoSandbox true` for a root user in a container. */
  chromium?: string; chromiumNoSandbox: boolean; pdfTimeoutSeconds: number; maxPdf: number;
  /** A Chromium running elsewhere (a sidecar container with no secrets and no network): `ws://host:port`. Wins over `chromium`. Linux: `chromiumUid`/`chromiumGid` run the local Chromium unprivileged. */
  chromiumUrl?: string; chromiumUid?: number; chromiumGid?: number;
  maxPdfPages: number; maxPdfMb: number; maxExports: number; outputsPerMinute: number; outputWaitSeconds: number;
  /** Text cells a spreadsheet would read as a formula get an apostrophe in CSV, XML and HTML exports (`--exportFormulaGuard false` to turn it off). */
  exportFormulaGuard: boolean;
  /** Caps of one download: document (MB), inlined picture (MB), export rows, export file (MB). */
  maxPrintMb: number; maxImageMb: number; maxExportRows: number; maxExportMb: number;
  /** Where a generated token's login address is written (mode 0600): it is never printed. */
  tokenFile: string;
}

const USAGE = 'usage: basecraft-web --base <published.basecraftr> [--port 8080] [--host 127.0.0.1] [--config file.json] [--client dir] [--python dir] [--languages dir] [--refresh seconds] [--idle seconds] [--region en-US] [--auth database|app] [--users users.json] [--audit audit.log] [--dev true]\n'
  + 'accounts: `basecraft-web user list|add|passwd|roles|disable|enable|remove --users users.json --name <name> [--roles a,b]` (password in BASECRAFT_WEB_NEW_PASSWORD or on stdin)\n'
  + 'environment: BASECRAFT_WEB_TOKEN, BASECRAFT_WEB_DB_USER, BASECRAFT_WEB_DB_PASSWORD (also keys token, dbUser, dbPassword of the config file)';

export function parseConfig(argv: string[], env: NodeJS.ProcessEnv, here: string, read: (p: string) => string = (p) => fs.readFileSync(p, 'utf8')): ServerConfig {
  const cli: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i], v = argv[i + 1];
    if (!k?.startsWith('--') || v === undefined || v.startsWith('--')) throw new Error(USAGE);
    cli[k.slice(2)] = v;
  }
  let file: Record<string, unknown> = {};
  if (cli.config) {
    try { file = JSON.parse(read(cli.config)) as Record<string, unknown>; } catch (e) { throw new Error(`config file ${cli.config}: ${(e as Error).message}`); }
    if (typeof file !== 'object' || file === null || Array.isArray(file)) throw new Error(`config file ${cli.config}: an object is expected`);
  }
  const pick = (cliKey: string, envKey?: string): string | undefined => cli[cliKey] ?? (envKey ? env[envKey] : undefined) ?? (typeof file[cliKey] === 'string' || typeof file[cliKey] === 'number' || typeof file[cliKey] === 'boolean' ? String(file[cliKey]) : Array.isArray(file[cliKey]) && (file[cliKey] as unknown[]).every((x) => typeof x === 'string') ? (file[cliKey] as string[]).join(',') : undefined);
  const base = pick('base');
  if (!base) throw new Error(`no published base\n${USAGE}`);
  if (!/\.basecraftr$/i.test(base)) throw new Error('the server opens a published base only: a .basecraftr file');
  const num = (k: string, d: number, min: number, max: number): number => {
    const v = pick(k); if (v === undefined) return d;
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max) throw new Error(`${k}: a number from ${min} to ${max} is expected`);
    return n;
  };
  const dev = pick('dev') === 'true';
  const auth = pick('auth') ?? 'database';
  if (auth !== 'database' && auth !== 'app') throw new Error('auth: database or app');
  const token = pick('token', 'BASECRAFT_WEB_TOKEN');
  if (token !== undefined && !dev) throw new Error('the shared token is for --dev true only: sign in with accounts (--auth database or app)');
  const user = pick('dbUser', 'BASECRAFT_WEB_DB_USER'), password = pick('dbPassword', 'BASECRAFT_WEB_DB_PASSWORD');
  if (cli.dbPassword || cli.password) throw new Error('the database password goes in BASECRAFT_WEB_DB_PASSWORD or the config file, not on the command line');
  if (auth === 'app' && !dev && (!pick('users') || user === undefined || password === undefined)) throw new Error('--auth app needs --users <file> and the server account (BASECRAFT_WEB_DB_USER, BASECRAFT_WEB_DB_PASSWORD)');
  if (token !== undefined && token.length < 16) throw new Error('the token must be at least 16 characters');
  return {
    base: path.resolve(base), host: pick('host') ?? '127.0.0.1', port: num('port', 8080, 0, 65535),
    token: token ?? (dev ? crypto.randomBytes(24).toString('base64url') : ''), tokenGenerated: dev && token === undefined,
    mode: dev ? 'dev' : auth, usersFile: path.resolve(pick('users') ?? 'basecraft-web-users.json'), auditFile: path.resolve(pick('audit') ?? 'basecraft-web-audit.log'), auditMaxMb: num('auditMaxMb', 10, 1, 10240), auditFiles: num('auditFiles', 5, 1, 100),
    sessionIdleSeconds: num('sessionIdle', 1800, 10, 86400), sessionMaxSeconds: num('sessionMax', 43200, 60, 604800), callsPerSecond: num('callsPerSecond', 50, 1, 10000), maxPerUser: num('maxPerUser', 3, 1, 100),
    ...(user !== undefined && password !== undefined ? { login: { user, password } } : {}),
    clientDir: path.resolve(pick('client') ?? path.join(here, '../client')), pythonDir: path.resolve(pick('python') ?? 'build/python'), worker: path.resolve(pick('worker') ?? path.join(here, 'worker.mjs')),
    ...(pick('languages') ? { languagesDir: path.resolve(pick('languages')!) } : {}),
    refreshSeconds: num('refresh', 30, 1, 3600), idleSeconds: num('idle', 300, 1, 86400), region: pick('region') ?? 'en-US',
    maxSessions: num('maxSessions', 64, 1, 10000), workerMemoryMb: num('workerMemoryMb', 512, 64, 65536), callTimeoutSeconds: num('callTimeout', 60, 1, 3600),
    headersTimeoutSeconds: num('headersTimeout', 15, 1, 600), requestTimeoutSeconds: num('requestTimeout', 60, 1, 3600), keepAliveSeconds: num('keepAlive', 5, 1, 600),
    ...(pick('chromium', 'BASECRAFT_WEB_CHROMIUM') ? { chromium: path.resolve(pick('chromium', 'BASECRAFT_WEB_CHROMIUM')!) } : {}), chromiumNoSandbox: pick('chromiumNoSandbox') === 'true',
    ...(pick('chromiumUrl', 'BASECRAFT_WEB_CHROMIUM_URL') ? { chromiumUrl: pick('chromiumUrl', 'BASECRAFT_WEB_CHROMIUM_URL')! } : {}),
    ...(pick('chromiumUid') !== undefined ? { chromiumUid: num('chromiumUid', 0, 0, 4294967294) } : {}), ...(pick('chromiumGid') !== undefined ? { chromiumGid: num('chromiumGid', 0, 0, 4294967294) } : {}),
    maxPdfPages: num('maxPdfPages', 500, 1, 100000), maxPdfMb: num('maxPdfMb', 100, 1, 2048), maxExports: num('maxExports', 4, 1, 64), outputsPerMinute: num('outputsPerMinute', 30, 1, 6000), outputWaitSeconds: num('outputWait', 10, 0, 120),
    exportFormulaGuard: pick('exportFormulaGuard') !== 'false',
    pdfTimeoutSeconds: num('pdfTimeout', 60, 5, 600), maxPdf: num('maxPdf', 2, 1, 32), maxPrintMb: num('maxPrintMb', 16, 1, 64), maxImageMb: num('maxImageMb', 8, 1, 64),
    maxExportRows: num('maxExportRows', 100_000, 1, 1_048_575), maxExportMb: num('maxExportMb', 100, 1, 2048),
    trustProxy: pick('trustProxy') === 'true', trustProxyHops: num('trustProxyHops', 1, 1, 10), publicHost: (pick('publicHost') ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean), tokenFile: path.resolve(pick('tokenFile') ?? 'basecraft-web.token'),
  };
}
