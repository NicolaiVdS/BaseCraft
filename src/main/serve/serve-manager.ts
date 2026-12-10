// "Serve on the network" (G8): the desktop's web server. The same createWebServer as the standalone one (whitelist, authorize.ts, audit, throttles, CSP, sessions) running in the main process,
// over HTTPS with a certificate of its own, every browser session attached to the desktop's own data process (the single writer). Electron-free: ipc.ts gives it the open base.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import { domainToASCII } from 'node:url';
import path from 'node:path';
import type { SessionState } from '../../shared/api';
import type { LanguagePack } from '../../shared/i18n';
import { publishedServerTables, type ServeAccount, type ServeBind, type ServeError, type ServeStatus } from '../../shared/serve';
import type { WebApp } from '../../shared/web-app';
import { peekWebApp } from '../db/web-app';
import { Accounts } from '../../server/accounts';
import { line, type AuditEvent, fileAudit, type Audit } from '../../server/audit';
import { checkWhitelist, readyOfFile, serverLinkedNames } from '../../server/closure-check';
import { createWebServer, type WebServer } from '../../server/http';
import { DEFAULT_LIMITS } from '../../server/output';
import { sharedHost } from '../../server/session-link';
import { loadOrCreate, storedFingerprint } from './cert';

/** The open base as the manager sees it: its file, its state, and the desktop's data process (every call of a browser goes there). */
export interface ServeLink { path: string; state(): SessionState; call(method: string, args: unknown[]): Promise<unknown> }
export interface ServeDeps {
  /** userData/web-serve: users.json, audit.log, cert.pem, key.pem, serve.json. */
  dir: string;
  clientDir: string; pythonDir: string; appVersion: string; region: string;
  /** The desktop's language files: its browsers may use them too. */
  languages?: () => LanguagePack[];
  link(): ServeLink | null;
  /** A browser wrote: the desktop window refreshes its views. */
  onRemoteWrite(): void;
  /** Test seams. */
  addresses?: () => string[]; hostname?: () => string; domain?: () => string | undefined; stopWaitMs?: number;
}

const lanAddresses = (): string[] => Object.values(os.networkInterfaces()).flatMap((l) => l ?? []).filter((a) => !a.internal && !/^fe80:/i.test(a.address)).map((a) => a.address); // link-local IPv6 needs a zone id: not an address to give

/** One name or address as a browser sends it in Host: lower case, no zone id, an IPv4-mapped IPv6 address as IPv4, a DNS name as punycode; '' when it is none. */
export function hostName(raw: string): string {
  let n = raw.trim().toLowerCase().replace(/%.*$/, '');
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(n);
  if (mapped) n = mapped[1]!;
  return net.isIP(n) ? n : domainToASCII(n);
}
/** The names this PC answers to (the certificate's and the Host check's): its name, name.local, name.domain, localhost and the addresses, each once. */
export function hostNames(hostname: string, domain: string | undefined, addresses: string[]): string[] {
  const h = hostName(hostname);
  const raw = [h, h && !h.includes('.') ? `${h}.local` : '', h && domain && !h.includes('.') ? `${h}.${domain}` : '', 'localhost', '127.0.0.1', '::1', ...addresses];
  return [...new Set(raw.map(hostName).filter(Boolean))];
}
const bracket = (n: string) => (n.includes(':') ? `[${n}]` : n);

export class ServeManager {
  readonly accounts: Accounts;
  private server: WebServer | null = null;
  private audit: Audit | null = null;
  private running: { port: number; bind: ServeBind; urls: string[]; base: string; names: string[] } | null = null;
  private last: { port: number; bind: ServeBind } = { port: 8443, bind: 'local' };
  private busy: Promise<unknown> = Promise.resolve();

  constructor(private readonly d: ServeDeps) {
    this.accounts = new Accounts(path.join(d.dir, 'users.json'));
    try { const j = JSON.parse(fs.readFileSync(path.join(d.dir, 'serve.json'), 'utf8')) as { port?: unknown; bind?: unknown }; if (Number.isInteger(j.port) && (j.port as number) >= 0 && (j.port as number) <= 65535) this.last.port = j.port as number; if (j.bind === 'all') this.last.bind = 'all'; } catch { /* first use */ }
  }
  private get auditFile() { return path.join(this.d.dir, 'audit.log'); }
  private log(e: AuditEvent): void { try { fs.mkdirSync(this.d.dir, { recursive: true }); fs.appendFileSync(this.auditFile, line(e), { mode: 0o600 }); } catch (err) { console.error('audit log', (err as Error).message); } }
  /** One start or stop at a time. */
  private serial<T>(fn: () => Promise<T>): Promise<T> { const p = this.busy.then(fn, fn); this.busy = p.catch(() => undefined); return p; }

  status(error?: ServeError): ServeStatus {
    const link = this.d.link();
    let published = false, fixedList = false, serverTables: string[] = [];
    if (link) { try { const app = peekWebApp(link.path); published = app !== null; if (app) serverTables = publishedServerTables(app.tables, serverLinkedNames(link.path)); } catch { /* unreadable: not served */ } fixedList = /\.basecraftr$/i.test(link.path); }
    const nowNames = hostNames((this.d.hostname ?? os.hostname)(), (this.d.domain ?? (() => process.env.USERDNSDOMAIN))(), (this.d.addresses ?? lanAddresses)());
    const networkChanged = !!this.running && nowNames.some((n) => !this.running!.names.includes(n));
    return { running: !!this.running, networkChanged, port: this.running?.port ?? this.last.port, bind: this.running?.bind ?? this.last.bind, urls: this.running?.urls ?? [], fingerprint: storedFingerprint(this.d.dir),
      hasBase: !!link, published, serverTables, fixedList, users: this.server?.sessions() ?? [], folder: this.d.dir, ...(error ? { error } : {}) };
  }

  start(o: { port: number; bind: ServeBind }): Promise<ServeStatus> {
    return this.serial(async () => {
      if (this.running) return this.status();
      const fail = (code: ServeError['code'], detail = ''): ServeStatus => this.status({ code, detail });
      const link = this.d.link();
      if (!link) return fail('noBase');
      if (!Number.isInteger(o.port) || o.port < 0 || o.port > 65535 || (o.bind !== 'local' && o.bind !== 'all')) return fail('failed', 'port or address');
      let app: WebApp | null, check: ReturnType<typeof checkWhitelist>;
      try {
        app = peekWebApp(link.path);
        if (!app) return fail('noWhitelist');
        check = checkWhitelist(link.path, app, true);
      } catch (e) { return fail('failed', (e as Error).message); }
      if (check.errors.length) return fail('whitelist', check.errors.join('\n'));
      // the browsers run the content of the base: not while the desktop's user has not enabled it (Enable Content), and never past a later disabling (the session follows the desktop's state)
      if (link.state().content === 'disabled') return fail('contentDisabled');
      const hostname = hostName((this.d.hostname ?? os.hostname)());
      const lan = (this.d.addresses ?? lanAddresses)();
      const names = hostNames(hostname, (this.d.domain ?? (() => process.env.USERDNSDOMAIN))(), lan);
      let cert;
      try { cert = loadOrCreate(this.d.dir, names); } catch (e) { return fail('failed', (e as Error).message); }
      const audit = fileAudit(this.auditFile);
      // the names this PC answers to, with the port (a rebinding page names another host). Never empty (an empty list would answer to any host): a port chosen by the system is known only after listening, and until then nothing matches.
      const hostsFor = (port: number) => names.flatMap((n) => [`${bracket(n)}:${port}`, ...(port === 443 ? [bracket(n)] : [])]);
      const hosts: string[] = o.port > 0 ? hostsFor(o.port) : ['pending.invalid'];
      const server = createWebServer({
        mode: 'app', app, resources: check.resources, bound: check.bound, exports: check.exports, limits: DEFAULT_LIMITS, accounts: this.accounts, audit, tls: { key: cert.key, cert: cert.cert },
        shared: { state: () => link.state() }, factory: sharedHost((m, a) => link.call(m, a)), clientDir: this.d.clientDir, pythonDir: this.d.pythonDir, languages: this.d.languages,
        host: o.bind === 'all' ? '0.0.0.0' : '127.0.0.1', port: o.port, base: link.path, appVersion: this.d.appVersion, region: this.d.region, refreshSeconds: 30, idleSeconds: 300,
        publicHost: hosts, onWrite: () => this.d.onRemoteWrite(),
      });
      let port: number;
      try { port = await server.listen(); } catch (e) {
        audit.close();
        const code = (e as NodeJS.ErrnoException).code;
        return fail(code === 'EADDRINUSE' || code === 'EACCES' ? 'portInUse' : 'failed', (e as Error).message);
      }
      if (o.port === 0) hosts.splice(0, hosts.length, ...hostsFor(port));
      this.server = server; this.audit = audit;
      const given = names.filter((n) => n !== 'localhost' && n !== '127.0.0.1' && n !== '::1' && !n.endsWith('.local'));
      const urls = o.bind === 'all' ? given.map((n) => `https://${bracket(n)}:${port}/`) : [`https://127.0.0.1:${port}/`];
      this.running = { port, bind: o.bind, urls, base: link.path, names };
      this.last = { port: o.port === 0 ? this.last.port : o.port, bind: o.bind };
      try { fs.writeFileSync(path.join(this.d.dir, 'serve.json'), JSON.stringify(this.last)); } catch { /* not remembered */ }
      audit.log({ ev: 'server.start', by: 'desktop', bind: o.bind, port, fingerprint: cert.fingerprint });
      return this.status();
    });
  }

  /** Browsers are warned (a banner), given a moment, then disconnected; the base stays open on the desktop. */
  stop(reason = 'user'): Promise<ServeStatus> {
    return this.serial(async () => {
      const server = this.server, audit = this.audit;
      if (!server || !this.running) return this.status();
      this.server = null; this.audit = null; this.running = null; // no new status says "running" while it closes
      audit?.log({ ev: 'server.stop', by: 'desktop', reason });
      if (server.sessions().some((s) => s.tabs > 0)) { // somebody to warn: a moment to read it
        server.announce('serverStopping', { reason });
        await new Promise((r) => setTimeout(r, this.d.stopWaitMs ?? 1500));
      }
      await server.close();
      audit?.close();
      return this.status();
    });
  }

  /** The desktop wrote (or a design changed): the browsers refresh. */
  notifyWrite(): void { this.server?.changed(); }
  /** The desktop's base state changed (null: the base closed, which ends the serving). */
  stateChanged(): void { this.server?.stateChanged(); }
  /** Always asked to stop, even while a start is pending: the stop waits for it (serial) and then ends what it started. */
  baseClosed(): Promise<ServeStatus> { return this.stop('base closed'); }

  /** The web-readiness report of the open base (what the web refuses in its code and objects): the lines, as `basecraft-web ready` prints them. */
  readiness(): string[] {
    const link = this.d.link();
    if (!link) return [];
    try { return readyOfFile(link.path, peekWebApp(link.path) ?? undefined, true).text; } catch (e) { return [(e as Error).message]; }
  }

  /** The last `n` lines of the audit log, newest last (a tail of at most 256 KB is read). */
  auditTail(n = 100): string[] {
    try {
      const fd = fs.openSync(this.auditFile, 'r');
      try {
        const size = fs.fstatSync(fd).size, len = Math.min(size, 256 * 1024), buf = Buffer.alloc(len);
        fs.readSync(fd, buf, 0, len, size - len);
        const lines = buf.toString('utf8').split('\n').filter(Boolean);
        if (len < size) lines.shift(); // the first line may be cut
        return lines.slice(-Math.max(1, Math.min(n, 500)));
      } finally { fs.closeSync(fd); }
    } catch { return []; }
  }

  // ---- accounts (the users file the server re-reads at every request: a change reaches a live login at once) ----
  listAccounts(): ServeAccount[] { return this.accounts.list().map((u) => ({ name: u.name, roles: u.roles, hasPassword: !!u.hash, disabled: !!u.disabled })); }
  private admin(action: string, name: string, extra: Record<string, string> = {}): void { this.log({ ev: 'admin.user', action, name, by: 'desktop', ...extra }); }
  async addAccount(name: string, password: string, roles: string[]): Promise<void> { fs.mkdirSync(this.d.dir, { recursive: true }); await this.accounts.add(name, password, roles); this.admin('add', name, { roles: roles.join(',') }); }
  async setPassword(name: string, password: string): Promise<void> { await this.accounts.setPassword(name, password); this.admin('passwd', name); await this.server?.dropUser(name); }
  setRoles(name: string, roles: string[]): void { this.accounts.setRoles(name, roles); this.admin('roles', name, { roles: roles.join(',') }); void this.server?.dropUser(name); }
  setDisabled(name: string, disabled: boolean): void { this.accounts.setDisabled(name, disabled); this.admin(disabled ? 'disable' : 'enable', name); void this.server?.dropUser(name); }
  removeAccount(name: string): void { this.accounts.remove(name); this.admin('remove', name); void this.server?.dropUser(name); }
}
