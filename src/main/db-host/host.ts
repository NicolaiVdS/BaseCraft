// The data process (Electron utilityProcess): the only process that opens SQLite. It holds the Session of the open base and
// runs its calls one at a time, in their order of arrival (a single queue), so no call starts while another one waits on
// an await: a read never sees a half-done write, and no write joins the savepoint of a running action query or import.
import fs from 'node:fs';
import nodePath from 'node:path';
import { checkBaseFile, createBaseFile, setTestSynchronous } from '../db/file-format';
import { lockPathFor, peekLock } from '../db/lock';
import { othersPresent } from '../db/presence';
import { isBusy, setBusyRetry } from '../db/tx';
import { localFrontEnd } from '../db/front-end-copy';
import { systemProbe } from '../db/location-risk';
import { bcError } from '../ipc-validate';
import { RUNTIME_EXTENSION, isRuntimeBase } from '../../shared/product';
import type { ExportSource, ExportTextSpec, MarkupFormat, ServerExportRequest } from '../../shared/exchange';
import type { ImportPlan, ImportProgress } from '../../shared/import-text';
import type { ServerKind } from '../../shared/api';
import type { AccessImportInfo, AccessStructureSource, BackEndPlan } from '../../shared/access-import';
import { accessStructureOf, backEndInfo, setBackEndPlan } from '../import/access-backend';
import { key as fileKey } from '../import/access-links';
import { hasAccess } from '../import/access-export';
import type { MigrateRequest } from '../../shared/migrate';
import type { OdbcRequest } from '../../shared/odbc';
import type { OdbcRunner } from '../import/odbc';
import type { ImportTexts } from '../import/text-import';
import { Session } from '../session';
import { testConnector } from '../connectors/test-connector';
import type { Connector, NativeResult, RemoteTable } from '../connectors/connector';
import { msKey, msLabel, msParams } from '../connectors/sqlserver/params';
import { odbcKey, odbcLabelOf, odbcParams, type OdbcParams } from '../connectors/odbc/params';
import { odbcConnector } from '../connectors/odbc';
import { CONNECTORS } from '../connectors/registry';
import { ptProps } from '../connectors/postgres/types';
import { defaultProps, type FieldDef, type FieldType } from '../../shared/field-types';
import { HOST_METHODS, PARALLEL_METHODS, READ_METHODS, type HostEvent, type HostOpen, type HostReply, type HostRequest } from './protocol';

type Target = Record<string, unknown>;
/** The e2e fake server's rows (server-link.spec.ts): its Clients link, by key order. */
const E2E_ROWS = { Clients: [[1, 'Dupont', 'Lyon'], [2, 'Martin', 'Brest']] };
const fd = (name: string, type: FieldType, more: object = {}): FieldDef => ({ name, props: { ...defaultProps(type), ...more } });
/** The e2e fake's pass-through: any text answers Texte (the text sent), Nom, Ville and a row per Clients row. */
const E2E_NATIVE = (sql: string): NativeResult => ({
  columns: ['Texte', 'Nom', 'Ville'].map((name) => ({ name, props: ptProps(25, -1) })),
  rows: E2E_ROWS.Clients.map((r) => [sql, r[1]!, r[2]!]), affected: 0,
});
/** Its tables (the link dialog lists them): Clients, keyed; Vue, without a key, a column BaseCraft does not link. */
const E2E_TABLES: RemoteTable[] = [
  { name: 'Clients', remote: 'Clients', schema: 'public', key: ['id'], skipped: [],
    design: { name: 'Clients', fields: [fd('id', 'number', { numberSize: 'longInteger', primaryKey: true }), fd('Nom', 'shortText'), fd('Ville', 'shortText')] } },
  { name: 'Vue', remote: 'Vue', schema: 'public', key: [], skipped: ['geo'], design: { name: 'Vue', fields: [fd('Ville', 'shortText')] } },
];
/** The fake as a SQL Server (C5 Task 7: the dialog's kind): the same tables in dbo, SQL Server's params, key and label. */
const e2eSqlServer = (): Connector => Object.assign(testConnector({ rows: E2E_ROWS, tables: E2E_TABLES.map((t) => ({ ...t, schema: 'dbo' })) }),
  { kind: 'sqlserver', params: msParams, key: msKey, label: msLabel }) as unknown as Connector;

/** The e2e fake ODBC source's links (odbc-link.spec.ts, odbc-pass-through.spec.ts), read through the connector as the runner's: a table
 *  Pays; a login other than the password `secret` is refused, unless the string says `nologin`. */
const e2eOdbc = (): Connector => {
  const c = testConnector({ rows: { Pays: [[1, 'France'], [2, 'Italie']] }, migrate: false, tables: [{ name: 'Pays', remote: 'Pays', key: ['Code'], skipped: [],
    design: { name: 'Pays', fields: [{ name: 'Code', props: defaultProps('number') }, { name: 'Nom', props: defaultProps('shortText') }] } }] });
  const open = c.open.bind(c);
  return Object.assign(c, { kind: 'odbc', params: odbcParams, key: odbcKey, label: odbcLabelOf,
    open: (p: OdbcParams, cred: { user: string; password: string }) => open(p as never, /nologin/.test(p.connection) ? { ...cred, password: 'secret' } : cred) }) as unknown as Connector;
};

/** The e2e fake ODBC source (odbc-link.spec.ts, BASECRAFT_E2E_FAKE_ODBC=1): a table Pays; it refuses a connection without PWD=secret, unless the string says `nologin` (a source with no login).
 *  exec: a SELECT gives the table's rows and the SQL text sent; anything else is an action affecting 3 rows (Stop and the timeout are the real runner's). */
const e2eOdbcRunner = (): OdbcRunner => {
  const check = (c: string) => { if (!/nologin/.test(c) && !/(^|;)PWD=secret(;|$)/.test(c)) throw new Error('bc:odbc|failed|login refused'); };
  return {
    dsns: async () => [],
    tables: async (c) => { check(c); return [{ name: 'Pays', schema: '' }]; },
    read: async (c) => { check(c); return { columns: [{ name: 'Code', kind: 'int', size: 10 }, { name: 'Nom', kind: 'text', size: 20 }], rows: [['1', 'France'], ['2', 'Italie']] }; },
    exec: async (c, sql) => {
      check(c);
      return /^\s*select/i.test(sql)
        ? { columns: [{ name: 'Code', kind: 'int', size: 10 }, { name: 'Nom', kind: 'text', size: 20 }, { name: 'Sql', kind: 'text', size: 200 }], rows: [['1', 'France', sql], ['2', 'Italie', sql]], affected: 0 }
        : { columns: [], rows: [], affected: 3 };
    },
  };
};

const isCorrupt = (e: unknown) => ((e as { errcode?: number }).errcode ?? 0) % 256 === 11; // SQLITE_CORRUPT

/** Runs each request after the previous one has finished ('interrupt' excepted). 'open' creates the target and replies with
 *  its `state`; any other method must be in `methods` (an allowlist) and take an array of arguments. R16: a READ_METHODS call that fails
 *  SQLITE_CORRUPT (a share's cache serving pages older than another workstation's commit) runs once more after `pause(250)`;
 *  a second such failure, or a write's (rolled back by its transaction, never retried), is `bc:fileDamaged`. */
export function createDispatcher(
  open: (o: HostOpen, emit: (e: HostEvent) => void) => object, post: (m: HostReply | HostEvent) => void, methods: ReadonlySet<string> = HOST_METHODS,
  pause: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): (r: HostRequest) => Promise<void> {
  let target: Target | null = null;
  let queue: Promise<void> = Promise.resolve();
  const fail = (id: number, e: unknown) =>
    post({ id, ok: false, name: e instanceof Error ? e.name : 'Error', message: e instanceof Error ? e.message : String(e) });
  const run = async (r: HostRequest) => {
    try {
      let value: unknown;
      if (typeof r.method !== 'string' || !Array.isArray(r.args) || (r.method !== 'open' && !methods.has(r.method))) throw new Error('bc:invalidArgument');
      if (r.method === 'open') {
        target = open(r.args[0] as HostOpen, post) as Target;
        value = target.state;
      } else {
        if (!target) throw new Error('bc:noBase');
        const fn = target[r.method];
        if (typeof fn !== 'function') throw new Error('bc:invalidArgument');
        // linked Excel copies are rebuilt when their file changed; a failure never fails the request; 'interrupt' skips the queue and must not wait, 'close' has nothing to refresh
        if (r.method !== 'interrupt' && r.method !== 'close' && typeof target.freshenFileLinks === 'function') await Promise.resolve((target.freshenFileLinks as () => unknown).call(target)).catch((e) => console.error(e));
        const call = async () => fn.apply(target, r.args);
        try {
          value = await call().catch(async (e) => {
            if (!isCorrupt(e) || !READ_METHODS.has(r.method)) throw e;
            await pause(250);
            return call();
          });
        } catch (e) {
          throw isCorrupt(e) ? new Error('bc:fileDamaged') : isBusy(e) ? new Error('bc:busy') : e; // a read of a locked linked file: the sentence of a busy write
        }
      }
      post({ id: r.id, ok: true, value });
    } catch (e) {
      try { fail(r.id, e); } catch (e2) { console.error(e2); }
    }
  };
  // R12: 'interrupt' skips the queue (it only asks the running remote statement to cancel, never touching the session's
  // data); it runs after the calls already handed over (a microtask later), so a call that arrived first has started.
  return (r) => (r.method === 'interrupt' || PARALLEL_METHODS.has(r.method) ? Promise.resolve().then(() => run(r)) : (queue = queue.then(() => run(r))));
}

/** New database over an existing file: the save dialog already asked to replace it (as Save As). Never under another BaseCraft
 *  that has it open (bc:targetInUse); its SQLite journals and a stale lock go with it (a hot journal would roll into the new file). */
function replaceExisting(path: string): void {
  if (!fs.existsSync(path)) return;
  const held = peekLock(path);
  if ((held && !held.stale) || othersPresent(path, '').length) throw new Error('bc:targetInUse');
  for (const p of [path, `${path}-journal`, `${path}-wal`, `${path}-shm`, lockPathFor(path)]) fs.rmSync(p, { force: true });
}

/** The base, checked (or created) first: a file error is a `bc:<code>` rejection. Import progress and state changes go out
 *  as events; an import yields between blocks of records (the queue keeps every other call waiting meanwhile). */
export function openSession(o: HostOpen, emit: (e: HostEvent) => void): object {
  let s: Session;
  setBusyRetry(o.shared.updateRetries, o.shared.updateRetryMs);
  if (o.fastSync) setTestSynchronous('OFF');
  try {
    if (o.create) { replaceExisting(o.path); createBaseFile(o.path, o.appVersion, o.sortOrder); }
    else checkBaseFile(o.path);
    const probe = systemProbe();
    const runtime = isRuntimeBase(o.path);
    const path = o.frontEndCache && !o.create
      ? localFrontEnd(o.path, o.frontEndCache, probe, o.frontEndNetworkDirs ? { networkDirs: o.frontEndNetworkDirs } : {}) : o.path;
    s = Session.open(path, {
      appVersion: o.appVersion, region: o.region, probe, sessionId: o.sessionId, migrate: !runtime, openMode: o.shared.openMode, runtime,
      ...(path !== o.path ? { origin: o.path } : {}),
      ...(o.web ? { web: true } : {}),
      ...(o.fakeServer || o.fakeOdbc ? { connectors: { ...CONNECTORS, odbc: odbcConnector(o.odbcHelper ?? ''),
        ...(o.fakeServer ? { postgresql: testConnector({ rows: E2E_ROWS, tables: E2E_TABLES, native: E2E_NATIVE }), sqlserver: e2eSqlServer() } : {}), ...(o.fakeOdbc ? { odbc: e2eOdbc() } : {}) } } : {}),
      ...(o.odbcScript ? { odbcScript: o.odbcScript } : {}), ...(o.odbcHelper ? { odbcHelper: o.odbcHelper } : {}), ...(o.fakeOdbc ? { odbcRunner: e2eOdbcRunner() } : {}),
      ...(o.shared.settleMs !== undefined ? { presence: { settleMs: o.shared.settleMs } } : {}),
      onStateChanged: (state) => emit({ event: 'stateChanged', state }),
    });
  } catch (e) {
    // a base saved for runtime that needs an upgrade: the way back is the original .basecraft, not "open it with BaseCraft"
    const err = bcError(e, o.path);
    if (err.message === 'bc:needsDesigner' && o.path.toLowerCase().endsWith(RUNTIME_EXTENSION)) throw new Error('bc:needsDesignerRuntime');
    throw err;
  }
  // Split Access application: the back-ends of the front-end's linked tables (listed with the inspect, migrated with the import). The data process
  // keeps the passwords the prompt unlocked, as its session does, to read the front-end and to give Access the back-end's password.
  const passwords = new Map<string, string>();
  const passwordOf = (p: string) => passwords.get(fileKey(p));
  let stopped = false;
  const progress = async (p: ImportProgress) => {
    emit({ event: 'importProgress', ...p });
    await new Promise((r) => setImmediate(r));
  };
  const tick = (done: number, total: number) => progress({ done, total });
  // an export that Cancel (interrupt with its id) stopped: its next tick throws, the writer removes its temporary file and keeps the old one
  const cancelled = new Set<string>();
  const jobTick = (job: string | undefined, path: string, maxBytes?: number): typeof tick => {
    if (job === undefined) return capped(tick, path, maxBytes);
    const stop = () => { if (cancelled.has(job)) throw new Error('bc:exportCancelled'); };
    return Object.assign(async (done: number, total: number) => {
      stop();
      emit({ event: 'exportProgress', job, done, total });
      await new Promise((r) => setImmediate(r));
      stop();
    }, { stopped: stop }); // `stopped`: the writers look at Cancel again before they replace the file
  };
  const asJob = async <T>(job: string | undefined, run: () => Promise<T>): Promise<T> => {
    try { if (job !== undefined && cancelled.has(job)) throw new Error('bc:exportCancelled'); return await run(); } finally { if (job !== undefined) cancelled.delete(job); }
  };
  const capped = (t: typeof tick, path: string, maxBytes?: number): typeof tick => maxBytes === undefined ? t : async (done, total) => {
    await t(done, total);
    const dir = nodePath.dirname(path);
    let n = 0;
    for (const f of fs.readdirSync(dir)) n += fs.statSync(nodePath.join(dir, f)).size;
    if (n > maxBytes) throw new Error('bc:webRefused|tooMany');
  };
  const own: Target = {
    // the copy of objects reports where it is (its loops do not yield, the event is sent at once)
    objectsCopyFrom: (file: string, sel: Parameters<Session['objectsCopyFrom']>[1], opts: Parameters<Session['objectsCopyFrom']>[2]) => s.objectsCopyFrom(file, sel, opts, (done, total, label) => emit({ event: 'importProgress', done, total, ...(label ? { label } : {}) })),
    // an action query reports its rows to the status bar (its Cancel is Stop)
    runAction: (ref: Parameters<Session['runAction']>[0], params: Parameters<Session['runAction']>[1], opts: Parameters<Session['runAction']>[2], job?: string) => asJob(job, () => s.runAction(ref, params, opts, job === undefined ? undefined : jobTick(job, ''))),
    // `job`: Cancel (interrupt with its id) stops the import at its next progress tick: the transaction rolls back, the base stays as it was
    importRun: (path: string, plan: ImportPlan, texts: ImportTexts, job?: string) => asJob(job, () => s.importRun(path, plan, texts, jobTick(job, path))),
    importExcelRun: (path: string, sheet: string, hasHeader: boolean, plan: ImportPlan, texts: ImportTexts, job?: string) => asJob(job, () => s.importExcelRun(path, sheet, hasHeader, plan, texts, jobTick(job, path))),
    // `maxBytes` (the web): the folder of the file holds more than that after a page: the writer stops (its temporary file goes) with bc:webRefused|tooMany
    exportText: (src: ExportSource, spec: ExportTextSpec, path: string, texts: { yes: string; no: string; neutralise?: boolean; keepNumbers?: boolean }, maxBytes?: number, job?: string) => asJob(job, () => s.exportText(src, spec, path, texts, jobTick(job, path, maxBytes))),
    exportExcel: (src: ExportSource, path: string, sheet: string, maxBytes?: number, job?: string) => asJob(job, () => s.exportExcel(src, path, sheet, jobTick(job, path, maxBytes))),
    exportMarkup: (src: ExportSource, format: 'xml' | 'html' | 'rtf' | 'dbf', name: string, path: string, texts: { yes: string; no: string; neutralise?: boolean }, maxBytes?: number, job?: string) => asJob(job, () => s.exportMarkup(src, format, name, path, texts, jobTick(job, path, maxBytes))),
    exportToServer: (src: ExportSource, req: ServerExportRequest, job?: string) => asJob(job, () => s.exportToServer(src, req, jobTick(job, '', undefined))),
    migrateToServer: (req: MigrateRequest) => s.migrateToServer(req, progress),
    importServerTables: (kind: ServerKind, params: unknown, names: string[], _tick: undefined, texts: ImportTexts) => s.importServerTables(kind, params, names, progress, texts),
    inspectAccessImport: (path: string): AccessImportInfo => {
      const info = s.inspectAccessImport(path);
      if (info.relinkable === 0) return info;
      // read again here for the back-ends' paths, with the session's password for the front-end (it just read it); a password still missing for
      // the front-end itself is asked (the prompt), never left as "no back-end listed". A back-end's own password is asked by the probe.
      let backEnds: AccessImportInfo['backEnds'] = [];
      try { backEnds = backEndInfo(s.accessReaderOf(path), path, (f) => { s.inspectAccessImport(f); }); } catch (e) { if (e instanceof Error && /needsPassword/.test(e.message)) throw e; }
      return { ...info, backEnds };
    },
    unlockAccess: (path: string, password: string, picked: boolean) => { const ok = s.unlockAccess(path, password, picked); if (ok) passwords.set(fileKey(path), password); return ok; },
    interrupt: (...a: unknown[]) => { if (typeof a[0] === 'string') { cancelled.add(a[0]); return true; } stopped = true; return (s.interrupt as (...x: unknown[]) => unknown)(...a); },
    // Same positions as the session's method: the third one (the tick) is the host's own. `relink`: true (link them) or a plan (BackEndPlan).
    importAccessTables: async (path: string, remotes: string[], _tick: undefined, structure?: AccessStructureSource, keepDir?: string, script?: string, queries?: boolean, designs?: boolean, relink?: boolean | BackEndPlan, macros?: boolean) => {
      const plan = typeof relink === 'object' ? relink : undefined;
      stopped = false;
      setBackEndPlan(plan && plan.mode !== 'none' ? { ...plan, passwordOf,
        ...(structure?.kind === 'access' && script && hasAccess() ? { structureOf: accessStructureOf({ script, password: passwordOf, stopped: () => stopped }) } : {}) } : undefined);
      try { return await s.importAccessTables(path, remotes, progress, structure, keepDir, script, queries, designs, relink === true || (plan !== undefined && plan.mode !== 'none'), macros); } finally { setBackEndPlan(undefined); passwords.clear(); /* the passwords the wizard unlocked live for one import */ }
    },
    // Same positions as the session's method: the tick (5th) is the host's own.
    importOdbcTables: (req: OdbcRequest, names: string[], texts: ImportTexts, script: string) => s.importOdbcTables(req, names, texts, script, progress),
    // The runner (4th) is the session's own default, the tick (5th) the host's.
    linkOdbcTables: (req: OdbcRequest, names: string[], script: string) => s.linkOdbcTables(req, names, script, undefined, progress),
    takeOverLock: () => { try { return s.takeOverLock(); } catch (e) { throw bcError(e); } }, // reopening in write mode
  };
  return new Proxy(s, { get: (t, k) => (typeof k === 'string' && k in own ? own[k] : Reflect.get(t, k)) });
}

const port = process.parentPort;
if (port) {
  const dispatch = createDispatcher(openSession, (m) => port.postMessage(m));
  port.on('message', (e) => { void dispatch(e.data as HostRequest); });
}
