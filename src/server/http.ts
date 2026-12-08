// The web server: static files of the web renderer and the Python runtime, a dev token that becomes a session cookie, and one WebSocket per
// tab carrying the calls of window.basecraft to the browser session's data process. Plain Node, no Electron. Accounts, roles and the published
// whitelist are G2: here the token is the whole login (a shared secret of the administrator).
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import nodeHttps from 'node:https';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { CH } from '../shared/api';
import { regionTag } from '../shared/locale-format';
import { BrowserSession, type BrowserSessionOptions } from './browser-session';
import type { Accounts } from './accounts';
import type { Audit, AuditEvent } from './audit';
import type { Principal } from './authorize';
import { Bucket, LoginThrottle, ipBucket } from './limits';
import { Budget, DEFAULT_BUDGET, Outbox, SLICE, Stall } from './send-budget';
import net from 'node:net';
import { accountKey } from './accounts';
import { LOGIN_JS, loginPage } from './login-page';
import type { PdfRenderer } from './pdf';
import { DEFAULT_LIMITS, contentDisposition, oversizedPicture, sanitizeReportHtml } from './output';
import { pdfFileName } from '../main/print-doc';

export type AuthMode = 'database' | 'app' | 'dev';
export interface WebServerOptions extends Omit<BrowserSessionOptions, 'refreshSeconds' | 'principal' | 'mustLogin' | 'onWrote' | 'onOutput'> {
  /** The built web renderer (out-web/client) and the Python runtime files (build/python). */
  clientDir: string;
  pythonDir: string;
  /** `database`: the web login is a database login (the database enforces its rights). `app`: users file + roles, one service account (`login`). `dev`: G1's shared token. */
  mode: AuthMode;
  accounts?: Accounts;
  /** The service account of the server sources (application accounts; `--dev`). A database account's own login is never kept here. */
  login?: { user: string; password: string };
  /** Host names this server answers to (421 otherwise): the Origin check compares with the Host header, so behind a proxy name the public host. Empty: any. */
  publicHost?: string[];
  /** Proxies in front whose X-Forwarded-For entries are believed (1): the client is the entry that many from the right. */
  trustProxyHops?: number;
  audit?: Audit;
  /** The headless Chromium of the PDF route (G4); none: the route answers 503 and the browser prints itself. */
  pdf?: PdfRenderer;
  /** PDF jobs at once in all (2), exports at once in all (4), downloads per minute per account (30), seconds a request waits for its place before 429 (10). */
  maxPdf?: number; maxExports?: number; outputsPerMinute?: number; outputWaitSeconds?: number;
  /** The administrator's dev token (mode `dev` only): `/?token=...` once, then the cookie. */
  token?: string;
  host: string;
  port: number;
  refreshSeconds?: number;
  /** Seconds the data process of an application account outlives its last tab (a database account is signed out then: its password is not kept). */
  idleSeconds?: number;
  /** Sliding expiry: seconds without a call or a request before the login ends (1800); absolute: seconds since the login whatever happens (43200). */
  sessionIdleSeconds?: number;
  sessionMaxSeconds?: number;
  /** Calls a second per account (50), burst (100). */
  callsPerSecond?: number;
  /** Logins of one account at once (3): a fourth ends the oldest. Live data processes in all (64): 429 beyond. */
  maxPerUser?: number;
  maxSessions?: number;
  /** Seconds between two sweeps of expired logins. */
  sweepSeconds?: number;
  /** A TLS terminator (reverse proxy) is in front: its X-Forwarded-Proto and X-Forwarded-For are believed. Never otherwise: a client could forge them. */
  trustProxy?: boolean;
  /** Serve HTTPS directly with this key and certificate (PEM): the desktop's own server (G8). The cookie is Secure, no proxy needed. */
  tls?: { key: string; cert: string };
  /** A browser write went through (G8: the desktop window is told, as the other browsers are). */
  onWrite?: () => void;
  /** What may wait in memory to be sent (send-budget.ts): bytes for the whole server (96 MB), for one account (32 MB), and what a call that has not been computed yet is counted for (16 MB). */
  budget?: Partial<typeof DEFAULT_BUDGET>;
  /** Seconds without one slice taken by a browser, while some wait for it, before its connection is closed (60). */
  stallSeconds?: number;
  /** Seconds a client has to send its request headers (15), the whole request (60), and an idle connection is kept (5). */
  headersTimeoutSeconds?: number;
  requestTimeoutSeconds?: number;
  keepAliveSeconds?: number;
  /** Test seam: the clock. */
  now?: () => number;
}

const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.css': 'text/css',
  '.wasm': 'application/wasm', '.zip': 'application/zip', '.whl': 'application/zip', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
/** The Python worker's network rule, as the desktop's (app-protocol.ts): nothing but its own origin, wasm compilation allowed. */
const WORKER_CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'";
export const MAX_MESSAGE_BYTES = 1024 * 1024; // G1 carries reads only; G3 raises it for uploads on their own route
export const MAX_PENDING_CALLS = 32; // per socket
export const MAX_SOCKETS = 10; // per login
export const MAX_QUEUED_CALLS = 64; // calls of one account waiting for room in the send budget
export const MAX_DOWNLOADS = 4; // HTTP downloads at once per login
/** The calls whose answers can be large: they wait for room in the budget before they are computed. */
/** What an answer of this call is counted for before it is computed: the rows it asks for (2 KB each, as a guide), or a size by kind. A small one does not wait behind large ones. */
const rowBytes = new Map<string, number>(); // what a row of a table weighed in its last answers (the largest, slowly forgotten): 64 KB until one was seen
const learning = new Map<string, Promise<void>>(); // the first page asked of a table nobody has weighed: the others wait for its answer, so a wrong guess is made once
const sourceOf = (args: unknown): string => { const s = Array.isArray(args) ? args[0] : undefined; return typeof s === 'string' ? s : s && typeof s === 'object' ? `${(s as { kind?: unknown }).kind}:${(s as { name?: unknown }).name}` : ''; };
const learn = (ch: string, args: unknown, value: unknown, bytes: number): void => {
  const rows = (value as { rows?: unknown[] } | null)?.rows;
  if ((ch !== 'rowsPage' && ch !== 'sourcesPage') || !Array.isArray(rows) || !rows.length) return;
  const k = sourceOf(args), was = rowBytes.get(k) ?? 0;
  if (rowBytes.size > 2000) rowBytes.clear();
  rowBytes.set(k, Math.max(bytes / rows.length, was * 0.8));
};
const expected = (ch: string, args: unknown, cap = DEFAULT_BUDGET.reserve): number => {
  const a = Array.isArray(args) ? args : [];
  if (ch === 'rowsPage' || ch === 'sourcesPage') { const r = a[1] as { limit?: unknown } | null | undefined; const n = r && typeof r === 'object' && typeof r.limit === 'number' && r.limit >= 0 ? Math.floor(r.limit) : 1000; return Math.min(cap, Math.max(64 * 1024, n * 1.6 * (rowBytes.get(sourceOf(args)) ?? 65536) /* the rows in memory weigh more than their text */)); }
  return ch === 'attFaces' || ch === 'attPreview' || ch === 'resourcesGet' ? 4 * 1024 ** 2 : 2 * 1024 ** 2;
};
const HEAVY = new Set(['rowsPage', 'sourcesPage', 'rowsLookup', 'chartsData', 'attPreview', 'attFaces', 'objectsGet', 'sourcesAutoLookup', 'resourcesGet']);
/** The page's policy, also set as a header (the meta tag cannot give frame-ancestors). `unsafe-inline` styles: the renderer sets style attributes. */
export const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

const same = (a: string, b: string) => crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(), crypto.createHash('sha256').update(b).digest());
const cookieOf = (req: http.IncomingMessage, name: string): string | undefined => req.headers.cookie?.split(/;\s*/).map((c) => c.split('=')).find(([k]) => k === name)?.[1];
const MAX_BODY = 4096;

interface Entry {
  principal: Principal; created: number; last: number; ip: string;
  /** The password hash the login was made with (application accounts): another one (the password changed) ends the login. */
  pw?: string;
  session?: Promise<BrowserSession>; idle?: ReturnType<typeof setTimeout>;
  sockets: Set<WebSocket>; bucket: Bucket; limitedAt: number;
  /** HTTP downloads under way for this login, and the ones waiting for their turn. */
  downloads: number; downloadWaiters: (() => void)[];
  /** A download (PDF, export) is being built for this login: one at a time. */
  output?: boolean;
}

export interface WebServer {
  listen(): Promise<number>; close(): Promise<void>; sweep(): Promise<void>;
  sessions(): { user: string; ip: string; since: number; last: number; tabs: number }[];
  announce(ch: string, value?: unknown): void; changed(): void; stateChanged(): void;
  /** Ends every login of an account now (its password or roles changed, or it was removed). */
  dropUser(name: string): Promise<void>;
}
export function createWebServer(o: WebServerOptions): WebServer {
  const now = o.now ?? Date.now;
  const entries = new Map<string, Entry>();
  const idleMs = (o.sessionIdleSeconds ?? 1800) * 1000, maxMs = (o.sessionMaxSeconds ?? 43200) * 1000;
  const maxPerUser = o.maxPerUser ?? 3, maxSessions = o.maxSessions ?? 64;
  const throttle = new LoginThrottle(now);
  const budget = new Budget({ ...DEFAULT_BUDGET, ...o.budget }, now), stall = new Stall(now, (o.stallSeconds ?? 60) * 1000);
  let pendingLogins = 0;
  const seenAudit = new Map<string, number>();
  /** Refused sign-ins: the first ten of each kind from one address in a minute, and the first sixty from all addresses together, are written one by one; every other one of that minute is counted
   *  (a line the ten-second rule drops counts too) in one `audit.summary` line per address (and one for the rest, `ip: '*'`): kind, address, how many. The name typed is the visitor's own, so
   *  it cannot tell two sources apart. What a signed-in account does, the sign-ins that worked and every change are never held back. */
  type Quota = { at: number; written: number; held: number; ev: string; ip: string };
  const quota = new Map<string, Quota>();
  const SUMMED = new Set(['login.failed', 'login.blocked']), PER_ADDRESS = 10, ALL_ADDRESSES = 60, EVERYONE = 'login.refused|*';
  const summarise = (k: string, q: Quota) => { quota.delete(k); if (q.held > 0) o.audit?.log({ ev: 'audit.summary', of: q.ev, n: q.held, seconds: 60, ip: q.ip }); };
  const flushQuota = () => { for (const [k, q] of [...quota]) if (now() - q.at >= 60_000) summarise(k, q); };
  const quotaOf = (k: string, ev: string, ip: string): Quota => {
    let q = quota.get(k);
    if (q && now() - q.at >= 60_000) { summarise(k, q); q = undefined; }
    if (!q) { if (quota.size > 5000) quota.clear(); quota.set(k, q = { at: now(), written: 0, held: 0, ev, ip }); }
    return q;
  };
  /** A refusal repeated by the same account within 10 s is written once (a loop in a hostile page cannot fill the disk). */
  const audit = (e: AuditEvent) => {
    let duplicate = false;
    if (e.ev === 'refused' || e.ev === 'login.blocked' || e.ev === 'rate.limited') {
      const k = `${e.ev}|${e.user}|${e.ip ?? ''}|${e.ch}|${e.what}`, t = now();
      duplicate = (seenAudit.get(k) ?? 0) > t - 10_000;
      if (!duplicate) { if (seenAudit.size > 5000) seenAudit.clear(); seenAudit.set(k, t); }
    }
    if (SUMMED.has(e.ev)) {
      const ip = ipBucket(e.ip ?? '?'), q = quotaOf(`${e.ev}|${ip}`, e.ev, ip), all = quotaOf(EVERYONE, 'login.refused', '*');
      if (duplicate || q.written >= PER_ADDRESS) { q.held++; return; }
      if (all.written >= ALL_ADDRESSES) { all.held++; return; }
      q.written++; all.written++;
    } else if (duplicate) return;
    o.audit?.log(e);
  };
  /** The client's address: the socket's, or behind trusted proxies the entry of X-Forwarded-For `trustProxyHops` from the right (the ones to its left are the client's own claim). */
  const ipOf = (req: http.IncomingMessage) => {
    const sock = req.socket.remoteAddress || '?';
    if (!o.trustProxy) return sock;
    const list = String(req.headers['x-forwarded-for'] ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    const hit = list[list.length - (o.trustProxyHops ?? 1)];
    return hit && net.isIP(hit) ? hit : sock;
  };
  const hostOk = (req: http.IncomingMessage) => !o.publicHost?.length || o.publicHost.includes(String(req.headers.host ?? '').toLowerCase());
  const https = (req: http.IncomingMessage) => !!o.tls || (o.trustProxy === true && req.headers['x-forwarded-proto'] === 'https');
  const cookieName = (req: http.IncomingMessage) => (https(req) ? '__Host-bc_session' : 'bc_session');
  /** The account behind a login, read again at each request and call: gone or disabled ends the login, new roles apply at once. */
  const revoked = (e: Entry): boolean => {
    if (o.mode === 'database' && o.accounts) { e.principal.roles = o.accounts.rolesOfLogin(e.principal.user); return false; } // the roles of a database login are the users file's: a change reaches a live login
    if (o.mode !== 'app' || !o.accounts) return false;
    const rec = o.accounts.find(e.principal.user);
    if (!rec || rec.disabled || rec.hash === undefined || (e.pw !== undefined && rec.hash !== e.pw)) return true;
    e.principal.roles = rec.roles;
    return false;
  };
  const expired = (e: Entry) => now() - e.last > idleMs || now() - e.created > maxMs;
  /** The login of a cookie, its idle time starting over (sliding), or nothing. */
  const valid = (id: string | undefined, touch = true): Entry | undefined => {
    const e = id ? entries.get(id) : undefined;
    if (!e) return undefined;
    if (expired(e)) { audit({ ev: 'session.expired', user: e.principal.user }); void drop(id!); return undefined; }
    if (revoked(e)) { audit({ ev: 'session.revoked', user: e.principal.user }); void drop(id!); return undefined; }
    if (touch) e.last = now();
    return e;
  };
  const drop = async (id: string) => {
    const e = entries.get(id); entries.delete(id);
    if (!e) return;
    clearTimeout(e.idle);
    for (const w of e.sockets) w.close(4401, 'signed out');
    await (await e.session?.catch(() => null))?.close();
  };
  /** Expired logins go, with their data process and sockets (a cookie nobody sends again would otherwise keep one for ever). */
  const sweep = async () => { for (const [id, e] of [...entries]) if (expired(e)) { audit({ ev: 'session.expired', user: e.principal.user }); await drop(id); } throttle.sweep(); flushQuota(); };
  const sweeper = setInterval(() => { void sweep(); }, (o.sweepSeconds ?? 60) * 1000);
  sweeper.unref();
  let pdfActive = 0;
  const live = () => [...entries.values()].filter((e) => e.session).length + pendingLogins;

  const headers = (extra: Record<string, string> = {}) => ({ 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp', 'cross-origin-resource-policy': 'same-origin',
    'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', 'content-security-policy': CSP, 'x-frame-options': 'DENY', ...extra });
  const send = (res: http.ServerResponse, code: number, body: string, extra: Record<string, string> = {}) => { res.writeHead(code, headers({ 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'private, no-store', ...extra })); res.end(body); };
  const json = (res: http.ServerResponse, code: number, body: object, extra: Record<string, string> = {}) => send(res, code, JSON.stringify(body), { 'content-type': 'application/json', ...extra });

  const file = (res: http.ServerResponse, root: string, rel: string, extra: Record<string, string> = {}) => {
    const full = path.resolve(root, rel);
    const type = MIME[path.extname(full).toLowerCase()];
    if (!type || rel.includes('\0') || path.relative(root, full).startsWith('..') || path.isAbsolute(path.relative(root, full))) return send(res, 404, 'Not found');
    // a link inside the folder must not lead out of it
    Promise.all([fs.promises.realpath(full), fs.promises.realpath(root)]).then(async ([real, base]) => {
      const back = path.relative(base, real);
      if (back.startsWith('..') || path.isAbsolute(back)) return send(res, 404, 'Not found');
      const data = await fs.promises.readFile(real);
      const cache = rel.startsWith('assets/') ? 'private, max-age=31536000, immutable' : 'private, no-cache';
      res.writeHead(200, headers({ 'content-type': type, 'cache-control': cache, ...extra }));
      res.end(data);
    }).catch(() => send(res, 404, 'Not found'));
  };

  /** A login: a cookie of its own for `user`; the oldest logins of the same user end beyond the limit. */
  const signIn = (req: http.IncomingMessage, res: http.ServerResponse, principal: Principal, session: Promise<BrowserSession> | undefined, location?: string, pw?: string) => {
    const old = cookieOf(req, cookieName(req)); // signing in again replaces the login of this browser
    if (old) void drop(old);
    const user = principal.user;
    const mine = [...entries].filter(([, e]) => accountKey(e.principal.user) === accountKey(user)).sort((a, b) => a[1].created - b[1].created);
    for (const [id] of mine.slice(0, Math.max(0, mine.length - maxPerUser + 1))) void drop(id);
    const id = crypto.randomBytes(32).toString('hex');
    entries.set(id, { principal, pw, ip: ipOf(req), created: now(), last: now(), session, sockets: new Set(), bucket: new Bucket(o.callsPerSecond ?? 50, (o.callsPerSecond ?? 50) * 2, now), limitedAt: 0, downloads: 0, downloadWaiters: [] });
    const cookie = `${cookieName(req)}=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(maxMs / 1000)}${https(req) ? '; Secure' : ''}`;
    if (location) res.writeHead(303, headers({ location, 'cache-control': 'private, no-store', 'set-cookie': cookie })), res.end();
    else json(res, 200, { ok: true, user }, { 'set-cookie': cookie });
  };
  /** A write that went through (G3): audited, and every other session is told the data changed, now, not at its next look. */
  const onWrote = (from: BrowserSession, ch: string, what: string, info: { n: number; ids: string }) => {
    audit({ ev: 'write', user: from.user, ip: from.ip, ch, what, n: info.n, ids: info.ids });
    for (const e of entries.values()) void e.session?.then((s) => { if (s !== from) s.changed(); }, () => undefined);
    o.onWrite?.();
  };
  const onOutput = (from: BrowserSession, ev: string, what: string, info: { n: number; bytes: number }) => audit({ ev, user: from.user, ip: from.ip, what, n: info.n, bytes: info.bytes });
  /** The principal is the login's own object: a change of roles (revoked() above) is seen by the next call. No password in the options. */
  const sessionOptions = (principal: Principal, onCrash: () => void, ip: string): BrowserSessionOptions => {
    const { login: _l, accounts: _a, audit: _u, pdf: _p, maxPdf: _m, maxExports: _x, outputsPerMinute: _r, outputWaitSeconds: _w, tls: _t, onWrite: _o, ...rest } = o;
    return { ...rest, ip, refreshSeconds: o.refreshSeconds ?? 30, mustLogin: o.mode === 'database', principal, onCrash, onRefuse: (ch, what) => audit({ ev: 'refused', user: principal.user, ch, what }), onWrote, onOutput };
  };

  const readJson = (req: http.IncomingMessage, max = MAX_BODY): Promise<Record<string, unknown> | null> => new Promise((resolve) => {
    const parts: Buffer[] = []; let n = 0;
    req.on('data', (d: Buffer) => { n += d.length; if (n > max) { resolve(null); req.destroy(); } else parts.push(d); });
    req.on('end', () => { try { const v = JSON.parse(Buffer.concat(parts).toString('utf8')); resolve(typeof v === 'object' && v !== null && !Array.isArray(v) ? v : null); } catch { resolve(null); } });
    req.on('error', () => resolve(null));
  });
  /** A page of another site must not make this browser post (SameSite=Strict already keeps the cookie from it): the Origin is this server's own, the body JSON. */
  const sameSite = (req: http.IncomingMessage) => { try { return !!req.headers.origin && new URL(req.headers.origin).host === req.headers.host; } catch { return false; } };

  /** Attachments (G3). GET `/api/attachment/<table>/<field>/<rowid>/<id>`: the file as a download, never shown in the page (a type that could run, or a page, stays inert: octet-stream,
   *  `attachment`, nosniff, a sandbox policy). There is no upload: files live on local tables, which are read-only on the web (attAdd is refused before any body is read). */
  const attachment = async (req: http.IncomingMessage, res: http.ServerResponse, url: URL, e: Entry): Promise<void> => {
    const parts = url.pathname.split('/').slice(3).map((x) => { try { return decodeURIComponent(x); } catch { return '\0'; } });
    if (parts.length !== 4) return send(res, 404, 'Not found');
    const rowid = /^\d{1,15}$/.test(parts[2]!) ? Number(parts[2]) : parts[2]!;
    const session = await e.session?.catch(() => undefined);
    if (!session) return json(res, 409, { error: 'bc:serverError|connection|No session' });
    if (!e.bucket.take()) return json(res, 429, { error: 'bc:serverError|rateLimited|Too many calls, slow down' });
    if (!(await outgoing(res, e))) return res.writableEnded || res.destroyed ? undefined : json(res, 429, { error: 'bc:serverError|busy|Too many downloads at once' });
    // room for the file (its size, as the row says it) before it is read
    let size = 0;
    try { size = await session.attachmentBytes(parts[0], parts[1], rowid, /^\d{1,15}$/.test(parts[3]!) ? Number(parts[3]) : -1); } catch (err) { return json(res, err instanceof Error && err.message === 'bc:notFound' ? 404 : 400, { error: failure(err) }); }
    const release = await budget.acquire(accountKey(e.principal.user), Math.max(64 * 1024, size), 600_000);
    if (!release) return res.writableEnded || res.destroyed ? undefined : json(res, 429, { error: 'bc:serverError|busy|Too many downloads at once' });
    try {
      {
        const f = await session.downloadAttachment(parts[0], parts[1], rowid, /^\d{1,15}$/.test(parts[3]!) ? Number(parts[3]) : -1);
        res.writeHead(200, headers({ 'content-type': 'application/octet-stream', 'content-length': String(f.data.byteLength), 'cache-control': 'private, no-store',
          'content-disposition': contentDisposition(f.name), 'content-security-policy': 'sandbox' }));
        const sending = sendBuffer(res, e, Buffer.from(f.data.buffer, f.data.byteOffset, f.data.byteLength));
        release(); // the bytes are counted as they wait to leave: the room kept for the file is given back
        await sending;
        return;
      }
    } catch (err) { json(res, err instanceof Error && err.message === 'bc:notFound' ? 404 : 400, { error: failure(err) }); } finally { release(); } // (release gives back once)
  };

  /** The status and body of a failed download: a refusal of the whitelist is the 404 of a name that does not exist (no probing), a `bc:webRefused` one 403, a busy one 429. */
  const outputFailure = (res: http.ServerResponse, err: unknown) => {
    const m = err instanceof Error ? err.message : '';
    const code = m === 'bc:notFound' ? 404 : m.startsWith('bc:webRefused|noPdf') ? 503 : m.startsWith('bc:webRefused|tooMany') || m.startsWith('bc:webRefused|tooLarge') ? 413 : m.startsWith('bc:webRefused') ? 403
      : m.startsWith('bc:invalidArgument') || err instanceof TypeError ? 400 : m.startsWith('bc:') ? 422 : 500;
    json(res, code, { error: failure(err) });
  };
  /** The downloads (G4). POST `/api/report/pdf` {report, html, landscape}: the PDF of the document the browser laid out, made by the server's headless Chromium. POST `/api/export`
   *  {format, source, spec?, name}: the rows of a published source as a file. Same rules as attachments: this site's own page only (Origin, JSON), the login's rate limit, one build at a time per
   *  login, a download that is never shown in the page (octet-stream, `attachment`, nosniff, sandbox); authorization is the Session's (guardOutput). */
  const busy = new Set<string>(), jobRates = new Map<string, Bucket>();
  let exportActive = 0;
  /** A place to build a download: one at a time per ACCOUNT (not per login: several browsers of one account do not multiply it), a few PDFs and exports at once in all. A request waits for
   *  its place (up to `outputWaitSeconds`, 10) before 429. */
  const place = async (key: string, pdf: boolean): Promise<boolean> => {
    const free = () => !busy.has(key) && (pdf ? pdfActive < (o.maxPdf ?? 2) : exportActive < (o.maxExports ?? 4));
    for (let waited = 0; !free(); waited += 50) { if (waited >= (o.outputWaitSeconds ?? 10) * 1000) return false; await new Promise((r) => setTimeout(r, 50)); }
    busy.add(key); if (pdf) pdfActive++; else exportActive++;
    return true;
  };
  const output = async (req: http.IncomingMessage, res: http.ServerResponse, url: URL, e: Entry): Promise<void> => {
    const isPdf = url.pathname === '/api/report/pdf';
    const lim = o.limits ?? DEFAULT_LIMITS;
    if (!sameSite(req) || !/^application\/json/i.test(String(req.headers['content-type']))) return json(res, 403, { error: 'forbidden' });
    const session = await e.session?.catch(() => undefined);
    if (!session) return json(res, 409, { error: 'bc:serverError|connection|No session' });
    if (!e.bucket.take()) return json(res, 429, { error: 'bc:serverError|rateLimited|Too many calls, slow down' });
    const key = accountKey(e.principal.user);
    const perMinute = o.outputsPerMinute ?? 30;
    let rate = jobRates.get(key);
    if (!rate) { if (jobRates.size > 5000) jobRates.clear(); jobRates.set(key, rate = new Bucket(perMinute / 60, Math.min(10, perMinute), now)); }
    if (!rate.take()) { audit({ ev: 'rate.limited', user: e.principal.user, what: 'downloads' }); return json(res, 429, { error: 'bc:serverError|rateLimited|Too many downloads, slow down' }); }
    const max = isPdf ? lim.maxHtmlBytes + 4096 : 65536;
    if (Number(req.headers['content-length'] ?? 0) > max) { audit({ ev: 'refused', user: e.principal.user, ch: isPdf ? 'report.pdf' : 'export', what: 'body too large' }); req.resume(); return json(res, 413, { error: 'bc:webRefused|tooLarge' }); } // the body is read and dropped (never kept) so the browser sees the answer, not a broken connection; the request timeout bounds it
    if (!(await outgoing(res, e))) { req.resume(); return res.destroyed ? undefined : json(res, 429, { error: 'bc:serverError|busy|Too many downloads at once' }); }
    const body = await readJson(req, max); // the body first: a slow upload holds no place
    if (!body) return json(res, 400, { error: 'bc:invalidArgument' });
    if (!(await place(key, isPdf))) return json(res, 429, { error: 'bc:serverError|busy|Too many downloads at once' });
    let cleanup: (() => Promise<void>) | undefined;
    try {
      if (isPdf) {
        const report = typeof body.report === 'string' ? body.report : '', html = body.html;
        if (typeof html !== 'string' || !report || report.length > 255 || typeof body.landscape !== 'boolean') return json(res, 400, { error: 'bc:invalidArgument' });
        session.authorizePdf(report); // before anything else about the document: a report the account may not print is notFound
        if (!o.pdf) return json(res, 503, { error: 'bc:webRefused|noPdf' }); // the browser prints itself (shim)
        if (html.length > lim.maxHtmlBytes || oversizedPicture(html, lim.maxImageBytes)) { audit({ ev: 'refused', user: e.principal.user, ch: 'report.pdf', what: `too large ${report}` }); return json(res, 413, { error: 'bc:webRefused|tooLarge' }); }
        const room = await budget.acquire(accountKey(e.principal.user), budget.max.reserve, 600_000); // the document is held while Chromium makes it
        if (!room) return json(res, 429, { error: 'bc:serverError|busy|Too many downloads at once' });
        let pdf: Buffer;
        try { pdf = await o.pdf.render({ html: sanitizeReportHtml(html), landscape: body.landscape }); } finally { room(); }
        session.pdfDone(report, pdf.length);
        res.writeHead(200, headers({ 'content-type': 'application/pdf', 'content-length': String(pdf.length), 'cache-control': 'private, no-store',
          'content-disposition': contentDisposition(pdfFileName(report)), 'content-security-policy': 'sandbox' }));
        await sendBuffer(res, e, pdf);
        return;
      }
      const f = await session.exportFile(body);
      cleanup = f.cleanup;
      res.writeHead(200, headers({ 'content-type': f.type, 'content-length': String(f.size), 'cache-control': 'private, no-store', 'x-bc-result': JSON.stringify({ rows: f.rows, warnings: f.warnings }),
        'content-disposition': contentDisposition(f.name), 'content-security-policy': 'sandbox' }));
      // streamed from the folder, never held in memory; the folder goes when the response ends, however it ends
      const done = f.cleanup;
      cleanup = undefined;
      const rs = fs.createReadStream(f.path);
      const w = { waiting: () => res.writableNeedDrain, progress: now(), cut: () => { audit({ ev: 'rate.limited', user: e.principal.user, what: 'unread download' }); res.destroy(); } }; // streamed: nothing held, a browser that reads nothing is cut
      const unwatch = stall.add(w);
      res.on('drain', () => { w.progress = now(); }); rs.on('data', () => { w.progress = now(); });
      res.once('close', unwatch);
      res.once('close', () => { rs.destroy(); void done(); });
      rs.on('error', () => res.destroy());
      rs.pipe(res);
    } catch (err) {
      if (isPdf && err instanceof Error && err.message.startsWith('bc:webRefused|too')) audit({ ev: 'refused', user: e.principal.user, ch: 'report.pdf', what: `too many pages or bytes` });
      if (!res.headersSent) outputFailure(res, err); else res.destroy();
    } finally { await cleanup?.(); busy.delete(key); if (isPdf) pdfActive--; else exportActive--; }
  };

  const login = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    const ip = ipOf(req);
    if (!sameSite(req) || !/^application\/json/i.test(String(req.headers['content-type']))) return json(res, 403, { error: 'forbidden' });
    const body = await readJson(req);
    const user = typeof body?.user === 'string' ? body.user.trim() : '', password = typeof body?.password === 'string' ? body.password : '';
    if (!user || user.length > 128 || !password || password.length > 512) return json(res, 400, { error: 'invalid' });
    // locks key on the account the name resolves to (one canonical key), the typed name for one that does not exist
    const rec = o.mode === 'app' ? o.accounts?.find(user) : undefined;
    const acct = accountKey(rec?.name ?? user);
    const why = throttle.begin(ip, acct); // the attempt counts from here, not from its failure
    if (why) { audit({ ev: 'login.blocked', user, ip, why }); return json(res, 429, { error: 'throttled' }, { 'retry-after': '60' }); }
    let outcome: 'ok' | 'fail' | 'void' = 'void';
    pendingLogins++;
    try {
      void sweep();
      if (live() > maxSessions) return json(res, 429, { error: 'busy' });
      const deny = () => { outcome = 'fail'; audit({ ev: 'login.failed', user, ip }); return json(res, 401, { error: 'denied' }); }; // one answer for every cause
      let principal: Principal;
      let creds: { user: string; password: string } | undefined;
      if (o.mode === 'app') {
        const ok = await o.accounts?.verify(user, password);
        if (!ok) return deny();
        principal = { user: ok.name, roles: ok.roles }; creds = o.login;
      } else { principal = { user, roles: o.accounts?.rolesOfLogin(user) ?? [] }; creds = { user, password }; } // roles by the exact database login, as the server knows it
      // the data process opens now: with a database account it is the check of the password (the database decides)
      const opening = BrowserSession.open({ ...sessionOptions(principal, () => undefined, ip), region: browserRegion(String(req.headers['accept-language'] ?? '') || undefined, o.region) }, crypto.randomBytes(8).toString('hex'), creds);
      try { await opening; } catch (e) {
        const m = e instanceof Error ? e.message : '';
        if (m === 'bc:badCredentials' && o.mode === 'database') return deny();
        audit({ ev: 'login.unavailable', user, ip, reason: m.startsWith('bc:') ? m : 'open failed' });
        console.error('login open', e);
        return json(res, 503, { error: 'unavailable' });
      }
      outcome = 'ok';
      audit({ ev: 'login.ok', user: principal.user, ip, mode: o.mode });
      signIn(req, res, principal, opening, undefined, o.mode === 'app' ? o.accounts?.find(principal.user)?.hash : undefined);
    } finally {
      pendingLogins--;
      if (outcome === 'void') throttle.cancel(ip, acct); else throttle.end(ip, acct, outcome === 'ok');
    }
  };

  // a slow client cannot hold a connection open: its headers, its whole request and an idle keep-alive each have a limit
  const timeouts = { headersTimeout: (o.headersTimeoutSeconds ?? 15) * 1000, requestTimeout: (o.requestTimeoutSeconds ?? 60) * 1000, keepAliveTimeout: (o.keepAliveSeconds ?? 5) * 1000 };
  const onRequest = (req: http.IncomingMessage, res: http.ServerResponse) => {
    let url: URL;
    try { url = new URL(req.url ?? '/', 'http://x'); } catch { return send(res, 400, 'Bad request'); } // a request target such as `//[` is no URL: never an exception before the checks
    if (url.pathname === '/healthz') return send(res, 200, 'ok'); // before the Host check: a container's health probe has no public host name
    if (!hostOk(req)) return send(res, 421, 'Misdirected request');
    const post = req.method === 'POST';
    if (!post && req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
    if (url.pathname === '/login' && !post) return send(res, 200, loginPage(o.mode), { 'content-type': 'text/html; charset=utf-8' });
    if (url.pathname === '/login.js' && !post) return send(res, 200, LOGIN_JS, { 'content-type': 'text/javascript' });
    if (url.pathname === '/api/login' && post) { if (o.mode === 'dev') return send(res, 404, 'Not found'); login(req, res).catch((e) => { console.error('login', e); if (!res.headersSent) json(res, 500, { error: 'unavailable' }); }); return; }
    const download = post && (url.pathname === '/api/report/pdf' || url.pathname === '/api/export');
    if (post && url.pathname !== '/api/logout' && !download) return send(res, 405, 'Method not allowed');
    const supplied = url.searchParams.get('token');
    if (supplied !== null && o.mode === 'dev') { // G1's login: the dev token, then a cookie of its own and the same address without it
      const ip = ipOf(req);
      const why = throttle.begin(ip, '-dev');
      if (why) return send(res, 429, 'Too many attempts', { 'retry-after': '60' });
      const good = !!o.token && same(supplied, o.token);
      throttle.end(ip, '-dev', good);
      if (!good) { audit({ ev: 'login.failed', user: 'dev', ip }); return send(res, 401, 'Invalid token'); }
      void sweep();
      url.searchParams.delete('token');
      // only a path on this server: no scheme, no host (a path of // or /\ would be read as another site)
      audit({ ev: 'login.ok', user: 'dev', ip, mode: 'dev' });
      return signIn(req, res, { user: 'dev', roles: ['*'] }, undefined, `/${url.pathname.replace(/^[/\\]+/, '')}${url.search}`);
    }
    const id = cookieOf(req, cookieName(req));
    if (post && url.pathname === '/api/logout') { // logout
      if (!sameSite(req)) return json(res, 403, { error: 'forbidden' });
      const e = valid(id, false);
      if (e) audit({ ev: 'logout', user: e.principal.user, ip: ipOf(req) });
      if (id) void drop(id);
      return json(res, 200, { ok: true }, { 'set-cookie': `${cookieName(req)}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${https(req) ? '; Secure' : ''}` });
    }
    const e = valid(id);
    if (!e) {
      if (o.mode !== 'dev' && /text\/html/.test(String(req.headers.accept)) && !url.pathname.startsWith('/api/')) return send(res, 303, '', { location: '/login' });
      return send(res, 401, o.mode === 'dev' ? 'Open this server with its token: /?token=...' : 'Sign in at /login');
    }
    if (url.pathname.startsWith('/api/attachment/')) { attachment(req, res, url, e).catch((err) => { console.error('attachment', err); if (!res.headersSent) json(res, 500, { error: 'bc:serverError|internal|Internal server error' }); }); return; }
    if (download) { output(req, res, url, e).catch((err) => { console.error('output', err); if (!res.headersSent) json(res, 500, { error: 'bc:serverError|internal|Internal server error' }); }); return; }
    if (url.pathname === '/api/me') return json(res, 200, { user: e.principal.user, roles: e.principal.roles, idleSeconds: idleMs / 1000 });
    let p: string;
    try { p = decodeURIComponent(url.pathname); } catch { return send(res, 400, 'Bad request'); }
    if (p.startsWith('/python/')) return file(res, o.pythonDir, p.slice('/python/'.length), { 'cache-control': 'private, max-age=86400' });
    const rel = p === '/' ? 'index.html' : p.slice(1);
    file(res, o.clientDir, rel, /^assets\/python-worker-[^/]*\.js$/.test(rel) ? { 'content-security-policy': WORKER_CSP } : {});
  };
  const server: http.Server = o.tls ? nodeHttps.createServer({ ...timeouts, key: o.tls.key, cert: o.tls.cert, minVersion: 'TLSv1.2' }, onRequest) as unknown as http.Server : http.createServer(timeouts, onRequest);

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
  const watcher = setInterval(() => stall.sweep(), 1000);
  watcher.unref();
  /** The one place where the server writes to a WebSocket (answers, pushes, announcements): its outbox (send-budget.ts) gives the socket one slice at a time and counts what waits. */
  const outboxes = new WeakMap<WebSocket, Outbox>();
  const sendTo = (ws: WebSocket, text: string) => { if (ws.readyState === ws.OPEN) outboxes.get(ws)?.send(text); };
  /** An HTTP answer that leaves the server: counted for the login (4 at once; a page with a dozen pictures asks for a dozen, the others wait for their turn, up to a minute), cut when the socket
   *  takes nothing. False: too many are waiting, or none came free in time. */
  const outgoing = (res: http.ServerResponse, e: Entry): Promise<boolean> => new Promise((resolve) => {
    const take = () => { e.downloads++; res.once('close', () => { e.downloads--; while (e.downloads < MAX_DOWNLOADS && e.downloadWaiters.length) e.downloadWaiters.shift()!(); }); resolve(true); };
    if (e.downloads < MAX_DOWNLOADS) return take();
    if (e.downloadWaiters.length >= 64) return resolve(false);
    const go = () => { clearTimeout(timer); res.off('close', leave); take(); };
    const leave = () => { clearTimeout(timer); const i = e.downloadWaiters.indexOf(go); if (i >= 0) e.downloadWaiters.splice(i, 1); resolve(false); };
    const timer = setTimeout(leave, 60_000);
    res.once('close', leave);
    e.downloadWaiters.push(go);
  });
  /** A buffer for a browser, given to the socket one slice at a time (a slice is written when the one before was taken); what is not given yet is counted in the budget of the account. A browser that
   *  takes no slice for a minute is cut. */
  const sendBuffer = (res: http.ServerResponse, e: Entry, buf: Buffer): Promise<void> => new Promise((resolve) => {
    const account = accountKey(e.principal.user);
    let left = buf.byteLength, at = 0, closed = false;
    budget.hold(account, left);
    const w = { waiting: () => true, progress: now(), cut: () => { audit({ ev: 'rate.limited', user: e.principal.user, what: 'unread download' }); res.destroy(); } };
    const unwatch = stall.add(w);
    res.once('close', () => { closed = true; unwatch(); budget.free(account, left); left = 0; resolve(); });
    const next = () => {
      if (closed) return;
      if (at >= buf.byteLength) return void res.end();
      const piece = buf.subarray(at, at + SLICE);
      at += piece.byteLength;
      res.write(piece, () => { w.progress = now(); if (!closed) { budget.free(account, piece.byteLength); left -= piece.byteLength; } next(); });
    };
    next();
  });
  server.on('upgrade', (req, socket, head) => {
    const refuse = (code: number) => { socket.write(`HTTP/1.1 ${code} Refused\r\nConnection: close\r\n\r\n`); socket.destroy(); };
    const id = cookieOf(req, cookieName(req));
    if (!hostOk(req)) return refuse(421); // before the login is looked at (and touched)
    const e = valid(id);
    let wsPath = '';
    try { wsPath = new URL(req.url ?? '/', 'http://x').pathname; } catch { return refuse(400); }
    if (wsPath !== '/ws' || !e) return refuse(401);
    // a page of another site must not drive this session (the cookie is SameSite=Strict too): the Origin is this server's own
    let origin: string | undefined;
    try { origin = req.headers.origin ? new URL(req.headers.origin).host : undefined; } catch { /* refused below */ }
    if (!origin || origin !== req.headers.host) return refuse(403);
    if (e.sockets.size >= MAX_SOCKETS) { audit({ ev: 'rate.limited', user: e.principal.user, what: 'sockets' }); return refuse(429); }
    if (!e.session && live() >= maxSessions) return refuse(429);
    wss.handleUpgrade(req, socket, head, (ws) => connection(ws, id!, e, req.headers['accept-language'], ipOf(req)));
  });

  function connection(ws: WebSocket, id: string, e: Entry, acceptLanguage: string | undefined, ip: string): void {
    clearTimeout(e.idle);
    e.sockets.add(ws);
    const push = (ch: string, value: unknown) => sendTo(ws, JSON.stringify({ push: ch, value }));
    let closed = false, attached: BrowserSession | undefined, inflight = 0;
    const detach = (s: BrowserSession) => {
      s.sockets.delete(push);
      if (!s.sockets.size) e.idle = setTimeout(() => {
        // a database account's password is not kept: its data process ending ends its login; an application account's opens again
        if (o.mode === 'database') void drop(id); else { if (e.session === opening) e.session = undefined; void s.close(); }
      }, (o.idleSeconds ?? 300) * 1000);
    };
    ws.on('error', () => undefined); // a message over the limit or a broken frame ends this socket (close follows), never the server
    // the close handler comes first: a socket that closes while the base opens must not be attached afterwards
    const account = accountKey(e.principal.user), stop = new AbortController(), out = new Outbox(ws, account, budget, now);
    outboxes.set(ws, out);
    const unwatch = stall.add({ waiting: () => out.waiting(), get progress() { return out.progress; }, cut: () => { audit({ ev: 'rate.limited', user: e.principal.user, what: 'unread data' }); ws.terminate(); } });
    ws.on('close', () => { closed = true; stop.abort(); unwatch(); out.close(); e.sockets.delete(ws); if (attached) detach(attached); });
    const crashed = () => { e.session = undefined; if (o.mode === 'database') void drop(id); else for (const w of e.sockets) w.close(1011, 'session ended'); };
    if (!e.session && o.mode === 'database') return void ws.close(4401, 'signed out'); // the data process is gone and its password with it
    e.session ??= BrowserSession.open({ ...sessionOptions(e.principal, crashed, ip), region: browserRegion(acceptLanguage, o.region) }, id, o.login);
    const opening = e.session;
    opening.then((session) => {
      if (closed) return detach(session);
      attached = session;
      session.sockets.add(push);
    }, (err) => {
      if (e.session === opening) e.session = undefined;
      console.error('open', err);
      push('openFailed', failure(err));
      ws.close();
    });
    ws.on('message', async (data) => {
      let m: { id?: unknown; ch?: unknown; args?: unknown };
      try { m = JSON.parse(String(data)); } catch { return void ws.close(1003); }
      if (typeof m !== 'object' || m === null || Array.isArray(m) || typeof m.id !== 'number' || typeof m.ch !== 'string') return void ws.close(1003);
      const reply = (r: object) => sendTo(ws, JSON.stringify({ id: m.id, ...r }));
      if (expired(e)) { audit({ ev: 'session.expired', user: e.principal.user }); void drop(id); return; }
      if (revoked(e)) { audit({ ev: 'session.revoked', user: e.principal.user }); void drop(id); return; }
      e.last = now();
      if (!e.bucket.take()) {
        if (now() - e.limitedAt > 10_000) { e.limitedAt = now(); audit({ ev: 'rate.limited', user: e.principal.user }); }
        return reply({ ok: false, message: 'bc:serverError|rateLimited|Too many calls, slow down' });
      }
      if (inflight >= MAX_PENDING_CALLS) return reply({ ok: false, message: 'bc:serverError|busy|Too many calls at once' });
      if (HEAVY.has(m.ch) && budget.queued(account) >= MAX_QUEUED_CALLS) return reply({ ok: false, message: 'bc:serverError|busy|Too many calls at once' });
      inflight++;
      let release: (() => void) | null = null, learned: (() => void) | undefined;
      try {
        if (m.ch === 'rowsPage' || m.ch === 'sourcesPage') {
          const k = sourceOf(m.args);
          for (let prior = learning.get(k); prior && !rowBytes.has(k); prior = learning.get(k)) await prior;
          if (!rowBytes.has(k)) { let done = () => undefined as void; learning.set(k, new Promise<void>((r) => { done = r; })); learned = () => { learning.delete(k); done(); }; }
        }
        if (HEAVY.has(m.ch)) { // room for its answer first: a call that would fill the budget waits before it is computed
          release = await budget.acquire(account, expected(m.ch, m.args), 600_000, stop.signal);
          if (!release) { if (!stop.signal.aborted) reply({ ok: false, message: 'bc:serverError|busy|Too many calls at once' }); return; }
        }
        const session = await opening;
        const value = (await session.call(m.ch as string, m.args as unknown[])) ?? null;
        const text = JSON.stringify({ id: m.id, ok: true, value });
        learn(m.ch as string, m.args, value, text.length);
        sendTo(ws, text);
      } catch (err) { reply({ ok: false, message: failure(err) }); } finally { learned?.(); release?.(); inflight--; }
    });
  }

  return {
    sweep,
    /** The signed-in accounts with a data session open or a tab connected (the desktop's panel). */
    sessions: () => [...entries.values()].map((e) => ({ user: e.principal.user, ip: e.ip, since: e.created, last: e.last, tabs: e.sockets.size })),
    /** A push to every connected tab (G8: `serverStopping`). */
    announce: (ch: string, value: unknown = null) => { for (const e of entries.values()) for (const w of e.sockets) sendTo(w, JSON.stringify({ push: ch, value })); },
    /** The data changed under every session (the desktop wrote): the browsers refresh. */
    changed: () => { for (const e of entries.values()) void e.session?.then((s) => s.changed(), () => undefined); },
    /** The desktop's state moved (read-only, content...): the tabs are told. */
    dropUser: async (name) => { const k = accountKey(name); await Promise.all([...entries].filter(([, e]) => accountKey(e.principal.user) === k).map(([id]) => drop(id))); },
    stateChanged: () => { for (const e of entries.values()) void e.session?.then((s) => s.stateChanged(), () => undefined); },
    listen: () => new Promise((resolve, reject) => { server.once('error', reject); server.listen(o.port, o.host, () => { server.off('error', reject); resolve((server.address() as AddressInfo).port); }); }),
    close: async () => {
      clearInterval(sweeper); clearInterval(watcher);
      for (const [k, q] of [...quota]) summarise(k, q);
      for (const c of wss.clients) c.terminate();
      await Promise.all([...entries.keys()].map(drop));
      await new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); });
    },
  };
}

/** The region of the browser's first language (numbers and dates typed in its forms are read in it); the server's own when it says none (study Q12: per browser user). */
export function browserRegion(acceptLanguage: string | undefined, fallback: string): string {
  const tag = acceptLanguage?.split(',')[0]?.split(';')[0]?.trim();
  return tag && tag !== '*' ? regionTag(tag) : fallback;
}

/** What the browser reads of an error: a `bc:` code as it is (the renderer parses it), the desktop's read-only message, and for anything else a code with no detail
 *  (SQL, paths and driver messages stay in the server's log). */
const SAFE_DETAIL = new Set(['rateLimited', 'busy', 'internal']);
export function failure(e: unknown): string {
  const m = e instanceof Error ? e.message : '';
  if (m.startsWith('bc:serverError|')) { // driver messages carry hosts, tables and constraint names: the code goes to the browser, the rest stays in the log
    const [, code = '', ...rest] = m.split('|');
    if (SAFE_DETAIL.has(code)) return m;
    console.error(m);
    return `bc:serverError|${code}|${rest.length ? 'see the server log' : ''}`;
  }
  if (m.startsWith('bc:') || (e instanceof Error && e.name === 'ReadOnlyError')) return m.split('|').map((p, i) => (i > 0 && /[\\/]/.test(p) ? '' : p)).join('|'); // a path of the server never reaches a browser
  console.error(e);
  return 'bc:serverError|internal|Internal server error';
}
