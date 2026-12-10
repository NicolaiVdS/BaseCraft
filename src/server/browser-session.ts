// One browser session on the server: its data process (a Session over the published base, opened with `web`), the content decision, the state the
// browser sees, the data-changed watch, and the dispatch of a call to its class (channels.ts). Sockets (tabs) come and go; the Session stays.
import { CH, type AppInfo, type SessionState } from '../shared/api';
import type { HostEvent, HostOpen } from '../main/db-host/protocol';
import { BROWSER, DOWNLOAD, ENTRY, LATER, PUSH, REFUSED, SERVED, SERVER } from './channels';
import type { HostFactory, SessionHost } from './session-link';
import { ENTRY_HANDLERS, HANDLERS, attArgs, webExportSource, webExportSpec } from './served';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ExportResult, ExportTextSpec } from '../shared/exchange';
import { DATA_FORMATS, DEFAULT_LIMITS, FILE_EXTENSION, FILE_TYPE, fileStem, sheetName, type OutputLimits } from './output';
import { uint } from '../main/ipc-validate';
import { guard, guardColumns, guardLookup, guardOutput, guardSave, Refused, type Bound, type Entered, type Exports, type Output, type Principal } from './authorize';
import type { WebApp } from '../shared/web-app';
import type { LanguagePack } from '../shared/i18n';
import { foldName } from '../shared/field-types';
import { MAX_ANSWER_BYTES, sizeOf } from '../main/db/read-cap';
import { RUNTIME_EXTENSION, isRuntimeBase } from '../shared/product';

export interface BrowserSessionOptions {
  base: string;
  /** A base with no server link fails the open with `bc:noServer` when `mustLogin` (nothing would check a database account). */
  mustLogin?: boolean;
  /** The pictures published objects name (null: all). */
  resources?: ReadonlySet<string> | null;
  /** The published whitelist and who asks. `app: null` serves everything the channels allow (`--dev` only). */
  app: WebApp | null;
  principal: Principal;
  /** The published forms bound to each record source: their rights bound the writes (authorize.ts). */
  bound?: Bound | null;
  /** The published reports by record source: what the exports may take (authorize.ts). */
  exports?: Exports | null;
  /** The caps of one download (output.ts). */
  limits?: OutputLimits;
  /** A download that went through (G4): the audit log. */
  onOutput?: (from: BrowserSession, ev: string, what: string, info: { n: number; bytes: number }) => void;
  /** A refusal, for the audit log. */
  onRefuse?: (ch: string, what: string) => void;
  /** A write that went through (G3): the audit log, and the other sessions are told the data changed. */
  onWrote?: (from: BrowserSession, ch: string, what: string, info: { n: number; ids: string }) => void;
  /** The client address (the audit log). */
  ip?: string;
  /** The server decides to run the base's content (macros, Python): the administrator published it (study 3.5). */
  appVersion: string;
  region: string;
  /** The languages read from files, beside the client's built-in ones. */
  languages?: () => LanguagePack[];
  /** Seconds between two looks for another user's write (the desktop's refresh interval). */
  refreshSeconds: number;
  factory: HostFactory;
  /** G8, the desktop serving its open base: the factory's host IS the desktop's data process (already open, content decided by the desktop's user). The session does not open, log in, toggle
   *  the content or close it; it shows the desktop's own state (read-only when the desktop is), and a browser's Stop (`interrupt`) is the link's no-op. */
  shared?: { state(): SessionState };
  /** Test seam: the e2e fake server (HostOpen.fakeServer). */
  fakeServer?: true;
  /** The data process ended unasked (crash, memory limit, watchdog): the owner drops this session so the next socket opens a new one. */
  onCrash?: () => void;
}

export type Push = (ch: string, value: unknown) => void;

const served = new Set<string>(SERVED), entry = new Set<string>(ENTRY), server = new Set<string>(SERVER), later = new Set<string>(LATER), refused = new Set<string>(REFUSED), local = new Set<string>([...BROWSER, ...DOWNLOAD, ...PUSH]);
/** Rows one call may delete (and attachment faces it may ask): a bound on one request's work. */
export const MAX_ROWS_PER_CALL = 1000;
/** What a write touched, for the audit log: how many rows and which (their references, never values). */
function written(ch: Entered, args: unknown[], v: unknown): { n: number; ids: string } {
  const r = isObj(v) ? v : {};
  const ids = ch === 'rowsDelete' ? args[1] : ch === 'rowsUpdate' ? [args[1]] : ch === 'rowsUpdateMany' ? (isObj(v) && Array.isArray(v.results) ? v.results.flatMap((x) => (isObj(x) && x.ok === true ? [x.rowid] : [])) : []) : ch === 'rowsInsert' || ch === 'sourcesSave' ? [r.rowid ?? null] : ch === 'attRemove' ? [args[2]] : [];
  const n = ch === 'rowsDelete' && typeof r.count === 'number' ? r.count : ch === 'queriesRunAction' && typeof r.count === 'number' ? r.count : Array.isArray(ids) ? ids.length : 0;
  return { n, ids: JSON.stringify(ids).slice(0, 190) };
}
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export class BrowserSession {
  readonly sockets = new Set<Push>();
  private state!: SessionState;
  private host!: SessionHost;
  private timer: ReturnType<typeof setInterval> | undefined;
  private stamp: string | null = null;
  private stamping = false;
  private closed = false;

  private constructor(private readonly o: BrowserSessionOptions, readonly id: string) {}
  /** The account this session works for (the audit log). */
  get user(): string { return this.o.principal.user; }

  /** `login`: the account's own (database accounts) or the service account (application accounts), given to the server sources and NOT kept here; a server that refuses
   *  it fails the open with `bc:badCredentials`. (The data process keeps it for its reconnections: ending the session ends it.) */
  static async open(o: BrowserSessionOptions, id: string, login?: { user: string; password: string }): Promise<BrowserSession> {
    const s = new BrowserSession(o, id);
    s.host = o.factory((e) => s.onEvent(e), (code) => { if (s.closed) return; s.push(CH.baseHostCrashed, code); o.onCrash?.(); void s.close(); });
    try {
      if (o.shared) { // the desktop's host: nothing to open or log in; only the content the browsers run (the whitelist is the owner's decision to serve)
        s.state = o.shared.state();
        const a = (await s.host.call('activeContent', [])) as { present: boolean };
        s.state = { ...s.state, content: a.present ? 'enabled' : 'none' };
        await s.look();
        s.timer = setInterval(() => { void s.look(); }, Math.max(0.05, o.refreshSeconds) * 1000);
        s.timer.unref();
        return s;
      }
      const open: HostOpen = { path: o.base, create: false, appVersion: o.appVersion, region: o.region, sessionId: id, web: true,
        shared: { openMode: 'shared', updateRetries: 2, updateRetryMs: 250 }, ...(o.fakeServer ? { fakeServer: true as const } : {}) };
      s.state = (await s.host.call('open', [open])) as SessionState;
      const keys = (await s.host.call('serverKeys', [])) as string[];
      if (o.mustLogin && !keys.length) throw new Error('bc:noServer');
      if (login) for (const key of keys) if ((await s.host.call('login', [key, login.user, login.password])) !== true) throw new Error('bc:badCredentials');
      const a = (await s.host.call('activeContent', [])) as { present: boolean; fingerprint: string };
      await s.host.call('setContentEnabled', [a.fingerprint, true]);
      s.state = { ...s.state, content: a.present ? 'enabled' : 'none' };
      await s.look(); // the baseline
      s.timer = setInterval(() => { void s.look(); }, Math.max(0.05, o.refreshSeconds) * 1000);
      s.timer.unref();
    } catch (e) { await s.close(); throw e; }
    return s;
  }

  /** What the browser sees of the state: no server path, no lock details. */
  view(): SessionState {
    if (this.o.shared) { const d = this.o.shared.state(); this.state = { ...d, content: d.content ?? this.state.content }; } // follows the desktop's state, its content decision too (disabled there: disabled here)
    const { path, origin: _o, lockHolder: _h, lockStale: _l, linkedLocks: _k, users: _u, migratedBackupPath: _m, ...rest } = this.state;
    // readOnly false: the file is read-only by design (readOnlyReason 'web') but the server sources are written (G3), so the page must not treat the whole base as read-only; a local table
    // refuses its writes (bc:readOnly), as in the desktop Runtime front-end.
    // A browser uses the base, it never designs it: its name is a runtime base's (no design tab, no design command), also when the desktop serves the base it designs.
    const name = this.state.fileName || path.replace(/^.*[\\/]/, '');
    return { ...rest, readOnly: this.o.shared ? this.state.readOnly : false, path: isRuntimeBase(name) ? name : `${name.replace(/\.basecraft$/i, '')}${RUNTIME_EXTENSION}` };
  }

  push(ch: string, value: unknown): void { for (const s of this.sockets) s(ch, value); }

  private onEvent(e: HostEvent): void {
    if (e.event !== 'stateChanged') return;
    this.state = { ...e.state, content: this.state.content! };
    this.push(CH.baseStateChanged, this.view());
  }

  /** One dataStamp at most at a time; a different one after the baseline tells the browsers another user wrote. */
  private async look(): Promise<void> {
    if (this.closed || this.stamping) return;
    this.stamping = true;
    try {
      const next = (await this.host.call('dataStamp', [])) as string;
      const changed = this.stamp !== null && this.stamp !== next;
      this.stamp = next;
      if (changed) this.changed();
    } catch (e) { if (!this.closed) console.error('dataStamp', e); } finally { this.stamping = false; }
  }

  /** The call of one channel (its CH key). A class decides: served reads go to the Session, the server's own answers here, anything else is refused. */
  async call(ch: string, args: unknown[]): Promise<unknown> {
    if (!Array.isArray(args) || args.length > 8) throw new TypeError('bc:invalidArgument');
    if (served.has(ch)) {
      let post;
      try {
        post = guard(this.o.app, this.o.principal, ch as (typeof SERVED)[number], args, this.o.resources ?? null, this.o.bound ?? null);
        if (ch === 'rowsLookup') await guardLookup(this.o.app, this.o.principal, this.host, args);
        await guardColumns(this.o.app, this.o.principal, this.host, ch, args);   // a drawn multivalued column the account may not read is an unknown field
      } catch (e) {
        if (e instanceof Refused) { this.o.onRefuse?.(ch, e.what); throw new Error(e.message); }
        throw e;
      }
      const v = await HANDLERS[ch as (typeof SERVED)[number]](this.host, args);
      if (sizeOf(v, MAX_ANSWER_BYTES) > MAX_ANSWER_BYTES && !(Array.isArray((v as { rows?: unknown[] } | null)?.rows) && (v as { rows: unknown[] }).rows.length === 1)) throw new Error('bc:tooLarge'); // whatever else could be large: a lookup, a design, pictures
      return post ? post(v) : v;
    }
    if (entry.has(ch)) return this.enter(ch as Entered, args);
    if (server.has(ch)) return this.own(ch);
    if (later.has(ch)) throw new Error('bc:webRefused|later'); // wanted on the web, not there yet 
    if (refused.has(ch) || local.has(ch)) throw new Error('bc:runtimeBase'); // design, and what the browser does itself
    throw new TypeError('bc:invalidArgument'); // not a channel at all
  }

  /** Data entry (G3): authorized for the account's roles and the forms' rights, then written through the Session to the server source; a write that went through is told to the others. */
  private async enter(ch: Entered, args: unknown[]): Promise<unknown> {
    const what = typeof args[0] === 'string' ? args[0] : isObj(args[0]) && typeof args[0].name === 'string' ? args[0].name : '';
    try {
      guard(this.o.app, this.o.principal, ch, args, this.o.resources ?? null, this.o.bound ?? null);
      if (ch === 'sourcesSave') await guardSave(this.o.app, this.o.principal, this.host, args, this.o.bound ?? null);
    } catch (e) {
      if (e instanceof Refused) { this.o.onRefuse?.(ch, e.what); throw new Error(e.message); }
      throw e;
    }
    if (ch === 'rowsDelete' && Array.isArray(args[1]) && args[1].length > MAX_ROWS_PER_CALL) { // before anything is sent to the database; the count is logged
      this.o.onRefuse?.(ch, `too many rows (${args[1].length})`);
      throw new Error('bc:webRefused|tooMany');
    }
    if (ch === 'rowsUpdate') await this.refuseKeyChange(args);
    if (ch === 'rowsUpdateMany') {   // a bound on one request's work, then the key check of each record
      const items = Array.isArray(args[1]) ? args[1] : [];
      if (items.length > MAX_ROWS_PER_CALL) { this.o.onRefuse?.(ch, `too many rows (${items.length})`); throw new Error('bc:webRefused|tooMany'); }
      for (const it of items) if (isObj(it)) await this.refuseKeyChange([args[0], it.rowid, it.changes]);
    }
    let v: unknown;
    try { v = await ENTRY_HANDLERS[ch](this.host, args); } catch (e) { throw e instanceof Error && e.name === 'ReadOnlyError' ? new Error('bc:readOnly') : e; } // a local table: read-only on the web
    if (!(isObj(v) && v.ok === false)) this.o.onWrote?.(this, ch, what, written(ch, args, v));
    return v;
  }

  private keys = new Map<string, string[]>();
  /** A row's key is not changed from the web (a reference to a row follows its key: a change would write another row or none). Everything else about the columns is the database's (grants, policies). */
  private async refuseKeyChange(args: unknown[]): Promise<void> {
    if (this.o.app === null || typeof args[0] !== 'string' || !isObj(args[2])) return;
    const t = foldName(args[0]);
    let keys = this.keys.get(t);
    if (!keys) {
      const d = (await this.host.call('tableDesign', [args[0]])) as { fields?: { name: string; props?: { primaryKey?: boolean } }[] };
      keys = (d.fields ?? []).filter((f) => f.props?.primaryKey === true).map((f) => foldName(f.name));
      this.keys.set(t, keys);
    }
    const hit = Object.keys(args[2]).find((k) => keys!.includes(foldName(k)));
    if (hit) { this.o.onRefuse?.('rowsUpdate', `key ${args[0]}.${hit}`); throw new Error(`bc:webRefused|rights|${args[0]}.${hit}`); }
  }

  private lastChanged = 0;
  private changedTimer: ReturnType<typeof setTimeout> | undefined;
  /** The data changed (another user's write, or a poll): the browsers are told, at most once a second (a burst of writes is one refresh). */
  changed(): void {
    const wait = this.lastChanged + 1000 - Date.now();
    if (wait <= 0) { this.lastChanged = Date.now(); this.push(CH.baseDataChanged, null); return; }
    if (this.changedTimer) return;
    this.changedTimer = setTimeout(() => { this.changedTimer = undefined; this.lastChanged = Date.now(); if (!this.closed) this.push(CH.baseDataChanged, null); }, wait);
    this.changedTimer.unref();
  }
  /** The address the session was opened from (the audit log). */
  get ip(): string { return this.o.ip ?? ''; }

  /** An attachment to download (G3): the table's read right, as `attList`; the bytes leave on the HTTP route, never on the socket. */
  async downloadAttachment(table: unknown, field: unknown, rowid: unknown, id: unknown): Promise<{ name: string; data: Uint8Array }> {
    try { guard(this.o.app, this.o.principal, 'attList', [table, field, rowid], this.o.resources ?? null, this.o.bound ?? null); } catch (e) { this.refuse(e); }
    return (await this.host.call('attachmentGet', [...attArgs(table, field, rowid), uint(id)])) as { name: string; data: Uint8Array };
  }

  /** The size of the attachment a download asks for (0 when the row says nothing): known before the file is read, so the budget is told the truth. */
  async attachmentBytes(table: unknown, field: unknown, rowid: unknown, id: unknown): Promise<number> {
    try { guard(this.o.app, this.o.principal, 'attList', [table, field, rowid], this.o.resources ?? null, this.o.bound ?? null); } catch (e) { this.refuse(e); }
    const list = (await this.host.call('attachmentList', attArgs(table, field, rowid))) as { id: number; bytes: number }[];
    return list.find((x) => x.id === id)?.bytes ?? 0;
  }

  /** The account may take the PDF of this report (G4): published, its roles, `pdf` listed. Throws the refusal (audited). */
  authorizePdf(report: unknown): void {
    this.check({ kind: 'pdf', report: typeof report === 'string' ? report : '' }, 'pdf');
  }
  private check(o: Output, ch: string): string[] | undefined {
    try { return guardOutput(this.o.app, this.o.principal, o, this.o.exports ?? null); } catch (e) { return this.refuse(e, ch); }
  }
  /** A PDF was made: audited. */
  pdfDone(report: string, bytes: number): void { this.o.onOutput?.(this, 'report.pdf', report, { n: 1, bytes }); }

  /** The rows of a table or saved query as a file to download (G4): CSV or other text, Excel, XML or an HTML table. Authorized (guardOutput), capped in rows and in bytes (the writer
   *  stops when its folder passes the cap), written by the account's own data process (its database login: row-level security applies) into a folder only this process reads. The
   *  caller streams `path` and calls `cleanup` when done (also on failure of the stream). The export holds only the columns the report that lets it out reads (M6), never the whole source. */
  async exportFile(b: Record<string, unknown>): Promise<{ name: string; type: string; path: string; size: number; rows: number; warnings: unknown; cleanup(): Promise<void> }> {
    const format = b.format;
    if (typeof format !== 'string' || !(DATA_FORMATS as readonly string[]).includes(format)) throw new TypeError('bc:invalidArgument');
    const src = webExportSource(b.source);
    const spec: ExportTextSpec = b.spec === undefined || b.spec === null ? { delimiter: ',', qualifier: '"', hasHeader: true, encoding: 'utf-8-bom' } : webExportSpec(b.spec);
    const label = src.ref.kind === 'table' || src.ref.kind === 'query' ? src.ref.name : '';
    const columns = this.check({ kind: 'export', format: format as 'csv', source: src.ref, where: src.where, filter: src.filter }, `export ${format}`);
    try { await guardColumns(this.o.app, this.o.principal, this.host, 'export', [src]); } catch (e) { this.refuse(e, `export ${format}`); }
    if (columns) src.columns = columns;
    const lim = this.o.limits ?? DEFAULT_LIMITS;
    const count = (await this.host.call('exportRowCount', [src])) as number;
    if (count > lim.maxExportRows) { this.o.onRefuse?.('export', `too many rows (${count}) in ${label}`); throw new Error('bc:webRefused|tooMany'); }
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bcweb-export-'));
    const cleanup = () => fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    try {
      const file = path.join(dir, 'out');
      const texts = { yes: 'Yes', no: 'No', neutralise: lim.neutralise };
      let r: ExportResult;
      try {
        r = (format === 'xlsx' ? await this.host.call('exportExcel', [src, file, sheetName(label), lim.maxExportBytes])
          : format === 'csv' ? await this.host.call('exportText', [src, spec, file, texts, lim.maxExportBytes])
            : await this.host.call('exportMarkup', [src, format, label, file, texts, lim.maxExportBytes])) as ExportResult;
      } catch (e) { if (e instanceof Error && e.message === 'bc:webRefused|tooMany') this.o.onRefuse?.('export', `too many bytes in ${label}`); throw e; }
      if (!r.ok) { this.o.onRefuse?.('export', `${r.reason} ${label}`); throw new Error('bc:webRefused|tooMany'); }
      const size = (await fs.stat(file)).size;
      if (size > lim.maxExportBytes) { this.o.onRefuse?.('export', `too many bytes in ${label}`); throw new Error('bc:webRefused|tooMany'); }
      this.o.onOutput?.(this, `export.${format}`, label, { n: r.rows, bytes: size });
      return { name: `${fileStem(typeof b.name === 'string' && b.name ? b.name : label)}.${FILE_EXTENSION[format]}`, type: FILE_TYPE[format]!, path: file, size, rows: r.rows, warnings: r.warnings, cleanup };
    } catch (e) { await cleanup(); throw e; }
  }

  private refuse(e: unknown, ch = 'attachment'): never {
    if (e instanceof Refused) { this.o.onRefuse?.(ch, e.what); throw new Error(e.message); }
    throw e;
  }

  private own(ch: string): unknown {
    switch (ch) {
      case 'baseState': return this.view();
      case 'baseOpenFailure': return null;
      case 'appInfo': return { version: this.o.appVersion, electron: '', chromium: '', node: process.versions.node, sqlite: process.versions.sqlite ?? '', platform: 'web', arch: process.arch,
        copyright: '© 2026 GD Solutions', licence: 'GNU AGPL v3', links: { homepage: '', issues: '', licence: '', site: '', releases: '' } } satisfies AppInfo;
      case 'appLanguages': return this.o.languages?.() ?? [];
      case 'appTrust': return { folders: [], approvals: 0 };
      default: return []; // appLicenses, themesList
    }
  }

  /** The desktop's state changed (G8): the tabs are told. */
  stateChanged(): void { this.push(CH.baseStateChanged, this.view()); }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.timer);
    this.sockets.clear();
    await this.host?.close();
  }
}
