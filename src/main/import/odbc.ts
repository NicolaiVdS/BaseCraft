// External Data › Import › ODBC Database (C4). No native module: Windows reads through PowerShell and System.Data.Odbc
// (resources/odbc.ps1, as the Access export), Linux and macOS through unixODBC's `isql`. Both give the same thing: the tables of a
// source, and one table's columns (a coarse kind each) with every value as text, which the text-import pipeline (runImport) then
// converts, validates and writes. User text is never put on a shell command line: the login and connection string travel on the
// script's stdin (PowerShell). isql has no stdin form for it: there the connection string, password included, is an argv item,
// visible to the user's own other processes (`ps`) while isql runs (documented in docs/odbc.md).
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { isUtf8 } from 'node:buffer';
import type { DatabaseSync } from 'node:sqlite';
import type { SqlValue } from '../../shared/coerce';
import { defaultProps, type FieldProps } from '../../shared/field-types';
import type { NativeResult } from '../connectors/connector';
import { defaultSpec, plainNumber, sanitizeName, type ImportField, type ImportFieldType, type ImportPlan, type ImportResult } from '../../shared/import-text';
import type { LocaleInfo } from '../../shared/locale-format';
import type { OdbcRequest } from '../../shared/odbc';
import { powershellPath } from './access-export';
import { runImport, type ImportSource, type ImportTexts } from './text-import';
import type { Rec } from './text-parse';

export { plainNumber };
export type OdbcKind = 'int' | 'float' | 'decimal' | 'bool' | 'date' | 'text' | 'longText' | 'other';
export interface OdbcTable { name: string; schema: string }
export interface OdbcColumn { name: string; kind: OdbcKind; size: number }
export interface OdbcRunner {
  dsns(): Promise<string[]>;
  tables(connection: string, opts?: OdbcExecOptions): Promise<OdbcTable[]>;
  /** Every value as text (null: NULL, or a column of kind `other`, which BaseCraft cannot hold). */
  read(connection: string, t: OdbcTable): Promise<{ columns: OdbcColumn[]; rows: (string | null)[][] }>;
  /** Pass-through: `sql` as typed. The first result with columns (none: []), its values as `read` gives them, and the rows affected.
   *  `timeoutSec` (0: none): the child is killed, bc:timeout|<s>; `signal` (Stop): killed, bc:cancelled. */
  exec(connection: string, sql: string, opts?: OdbcExecOptions): Promise<OdbcExec>;
}
export interface OdbcExecOptions { timeoutSec?: number; signal?: AbortSignal }
export interface OdbcExec { columns: OdbcColumn[]; rows: (string | null)[][]; affected: number }

/** A value of an ODBC connection string: braced when it holds `;`, `{`, `}`, `=` or edge spaces (`}` doubled). */
const value = (v: string): string => (/[;{}=]|^\s|\s$/.test(v) ? `{${v.replace(/}/g, '}}')}}` : v);
/** The connection string of a request: its DSN or string, then the login when given. */
export function connectionString(r: OdbcRequest): string {
  const base = r.dsn !== '' ? `DSN=${value(r.dsn)}` : r.connection.replace(/[;\s]+$/, '');
  return [base, r.user && `UID=${value(r.user)}`, r.password && `PWD=${value(r.password)}`].filter(Boolean).join(';');
}
/** The connection a runner opens: a PostgreSQL driver gives a timestamptz in the session's zone (the server's by default), so the session is
 *  set to the workstation's zone, as the native link does and as Access shows the hour. Never stored: the stored string stays as typed. */
export function zoned(connection: string): string {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return /PostgreSQL/i.test(connection) && !/ConnSettings\s*=/i.test(connection) && /^[A-Za-z_+\-/0-9]+$/.test(zone)
    ? `${connection.replace(/[;\s]+$/, '')};ConnSettings={SET TIME ZONE '${zone}'}` : connection;
}
/** What a source is called in messages: its DSN, or its string without any login. */
export const odbcLabel = (r: OdbcRequest): string =>
  r.dsn !== '' ? r.dsn : r.connection.replace(/\b(PWD|UID|Password|User ?ID)\s*=\s*(\{(?:[^}]|}})*}|[^;]*)/gi, '$1=***');

const secretOf = (connection: string): string => {
  const v = /(?:^|;)\s*(?:PWD|Password)\s*=\s*(\{(?:[^}]|}})*}|[^;]*)/i.exec(connection)?.[1] ?? '';
  return v.startsWith('{') ? v.slice(1, -1).replace(/}}/g, '}') : v;
};
const PWD = /(^|;)\s*(?:PWD|Password)\s*=\s*(\{(?:[^}]|}})*}|[^;]*)/gi;
/** D1: a connection string with its PWD value taken out (a link stores the string, never a password), and that value. */
export function splitPassword(connection: string): { base: string; password: string } {
  return { base: connection.replace(PWD, '').replace(/^;+|;+$/g, ''), password: secretOf(connection) };
}
/** D1: the connection string of a stored link source (`base`, its user) and the login typed for this session. */
export const linkConnection = (base: string, user: string, password: string): string => connectionString({ dsn: '', connection: base, user, password });
/** The value of UID (a user name is masked from error texts too). */
const uidOf = (connection: string): string => {
  const v = /(?:^|;)\s*(?:UID|User ?ID)\s*=\s*(\{(?:[^}]|}})*}|[^;]*)/i.exec(connection)?.[1] ?? '';
  return v.startsWith('{') ? v.slice(1, -1).replace(/}}/g, '}') : v;
};
const failed = (detail: string, ...secrets: string[]): Error =>
  new Error(`bc:odbc|failed|${secrets.filter(Boolean).reduce((d, x) => d.split(x).join('***'), detail).slice(0, 400)}`);
/** The credential key of an ODBC source: bound to its connection string without any password and to its user, as a server's key is
 *  to host, database and user. A file that keeps a source's id but changes its string gets another key, so no saved login follows it.
 *  Links and pass-throughs with the same string and user share one key (one prompt, one remembered login). */
export const odbcCredKey = (connection: string, user: string): string =>
  `odbc://${createHash('sha256').update(JSON.stringify([splitPassword(connection).base.trim(), user])).digest('hex').slice(0, 32)}`;
const MAX_OUT = 200_000_000; // characters a child may write (a result is held in memory); isql: bytes of its values, not of its HTML
const TOO_LARGE = failed('result too large').message;

/** isql exits 0 on a SQL error: it writes `[ISQL]ERROR: Could not SQLPrepare` on stderr (checked on unixODBC 2.3.12, DuckDB). */
export const isqlFailed = (err: string): boolean => /^\[ISQL]ERROR/m.test(err);
/** A failure text: for isql (`-v`), the driver's diagnostic on stdout (`[37000]ODBC_DuckDB... Catalog Error: ...`, two lines), else the first line of stderr. */
export const failureText = (code: number | null, out: string, err: string): string => {
  const lines = (isqlFailed(err) ? out || err : err || out).trim().split(/\r?\n/).filter((l) => l !== '');
  return (isqlFailed(err) ? lines.slice(0, 2).join(' ') : lines[0]) || `exit ${code}`;
};

/** A child run to its end, `input` on stdin. A missing program is `bc:odbc|unavailable|<program>`; a failure carries the first line the
 *  child wrote, the password masked. `sink` (isql -w): stdout's bytes go to it as they come, an error it throws stops the child and is
 *  the result; what resolves is then only stdout's first 100,000 characters (where a diagnostic is). */
function run(file: string, args: string[], input: string, connection: string, opts: OdbcExecOptions = {}, sink?: (b: Buffer) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { windowsHide: true });
    let out = ''; let err = '';
    let ending: Error | null = null; // a timeout or a Stop: the child is killed, that is the error
    const end = (e: Error) => { ending = e; child.kill(); };
    const timer = opts.timeoutSec ? setTimeout(() => end(new Error(`bc:timeout|${opts.timeoutSec}`)), opts.timeoutSec * 1000) : undefined;
    const stop = () => end(new Error('bc:cancelled'));
    if (opts.signal?.aborted) stop(); else opts.signal?.addEventListener('abort', stop, { once: true });
    if (sink) {
      child.stdout.on('data', (d: Buffer) => {
        if (out.length < 100_000) out += d.toString();
        if (ending) return;
        try { sink(d); } catch (e) { end(e as Error); }
      });
    } else {
      child.stdout.setEncoding('utf8').on('data', (d: string) => {
        out += d;
        if (out.length > MAX_OUT && !ending) { out = ''; end(new Error(TOO_LARGE)); }
      });
    }
    child.stderr.setEncoding('utf8').on('data', (d: string) => { if (err.length < 100_000) err += d; });
    child.on('error', (e) => reject((e as NodeJS.ErrnoException).code === 'ENOENT' ? new Error(`bc:odbc|unavailable|${file}`) : e));
    child.on('close', (code) => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', stop);
      if (ending) reject(ending);
      else if (code === 0 && !isqlFailed(err)) resolve(out);
      else reject(failed(failureText(code, out, err), secretOf(connection), uidOf(connection)));
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(input);
  });
}

/** Windows: resources/odbc.ps1 (`script`: its path). One JSON value per output line. */
export function powershellRunner(script: string): OdbcRunner {
  const call = async (req: object, connection: string, opts?: OdbcExecOptions): Promise<unknown[]> =>
    (await run(powershellPath(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], `${JSON.stringify(connection ? { ...req, connection: zoned(connection) } : req)}\n`, connection, opts))
      .split(/\r?\n/).filter((l) => l !== '').map((l) => JSON.parse(l) as unknown);
  return {
    dsns: async () => (await call({ op: 'dsns' }, ''))[0] as string[],
    tables: async (connection, opts) => (await call({ op: 'tables', connection }, connection, opts))[0] as OdbcTable[],
    read: async (connection, t) => {
      const [head, ...rows] = await call({ op: 'read', connection, schema: t.schema, table: t.name }, connection);
      return { columns: (head as { columns: OdbcColumn[] }).columns, rows: rows as (string | null)[][] };
    },
    exec: async (connection, sql, opts = {}) => {
      const out = (await run(powershellPath(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], `${JSON.stringify({ op: 'exec', connection: zoned(connection), sql })}\n`, connection, opts))
        .split(/\r?\n/).filter((l) => l !== '').map((l) => JSON.parse(l) as unknown);
      const tail = out.pop() as { affected: number };
      const [head, ...rows] = out;
      return { columns: (head as { columns: OdbcColumn[] }).columns, rows: rows as (string | null)[][], affected: tail.affected };
    },
  };
}

// --- unixODBC's isql (Linux, macOS) ---
/** An ODBC SQL data type (sql.h, sqlext.h) as a kind. */
export function kindOfSqlType(type: number, size: number): OdbcKind {
  if ([-6, 4, 5].includes(type)) return 'int';
  if ([2, 3].includes(type)) return 'decimal';
  if ([-5, 6, 7, 8].includes(type)) return 'float';
  if (type === -7) return 'bool';
  if ([9, 10, 11, 91, 92, 93].includes(type)) return 'date';
  if ([1, 12, -8, -9, -11].includes(type)) return size > 0 && size <= 255 ? 'text' : 'longText';
  if ([-1, -10].includes(type)) return 'longText';
  return 'other';
}
// isql -w writes an HTML table: each value between fixed tags, as the driver gave it (nothing escaped), so a line feed or a 0x1F
// inside a value is kept. Tags as unixODBC 2.3.14 writes them; NULL is the value `\n`, an empty text no byte at all.
const HEAD = Buffer.from('<td>\n<font face=Arial,Helvetica><font color=#FFFFFF>\n'); const HEAD_END = Buffer.from('\n</font></font>\n</td>\n');
const CELL = Buffer.from('<td>\n<font face=Arial,Helvetica>\n'); const CELL_END = Buffer.from('</font>\n</td>\n');
const ROW_END = Buffer.from('</tr>\n');
const ansi = new TextDecoder('windows-1252');
/** A value's bytes as text: UTF-8 when they are, else Windows-1252, one character per byte as an ANSI client gets them (a Btrieve
 *  date kept in a CHAR column keeps each byte for Asc()). ponytail: per value, so a Windows-1252 text that is also valid UTF-8 (`Ã©`)
 *  reads as UTF-8; a per-source code page setting if that ever matters. */
export const odbcText = (b: Buffer): string => (isUtf8(b) ? b.toString() : ansi.decode(b));
/** isql -w's output, fed as it comes: the names, then the rows (null: NULL). Past `max` bytes of values the read is too large; a row
 *  without as many values as the names (a value holding a tag), or a row cut short, refuses it. */
export function isqlTable(max = MAX_OUT): { push: (b: Buffer) => void; end: () => { header: string[]; rows: (string | null)[][] } } {
  let buf: Buffer = Buffer.alloc(0); let size = 0; let header: string[] | undefined; let row: (string | null)[] = [];
  const rows: (string | null)[][] = [];
  const scan = (last: boolean) => {
    let p = 0;
    const at = (t: Buffer) => buf.length - p >= t.length && buf.compare(t, 0, t.length, p, p + t.length) === 0;
    for (;;) {
      const head = at(HEAD);
      if (head || at(CELL)) {
        const from = p + (head ? HEAD : CELL).length;
        const to = buf.indexOf(head ? HEAD_END : CELL_END, from);
        if (to < 0) break; // the value goes on in the next chunk
        const v = buf.subarray(from, to);
        if (!head && (size += v.length) > max) throw new Error(TOO_LARGE);
        row.push(!head && v.length === 1 && v[0] === 0x0a ? null : odbcText(v));
        p = to + (head ? HEAD_END : CELL_END).length;
      } else if (at(ROW_END)) {
        if (!header) header = row as string[];
        else if (row.length !== header.length) throw failed('malformed isql output');
        else rows.push(row);
        row = []; p += ROW_END.length;
      } else {
        if (!last && buf.length - p < HEAD.length) break; // perhaps the beginning of a tag
        const nl = buf.indexOf(0x0a, p);
        if (nl < 0) { if (last) p = buf.length; break; }
        p = nl + 1; // a line between cells: <table BORDER>, <tr…>, </table>
      }
    }
    buf = buf.subarray(p);
  };
  return {
    push: (b) => { buf = buf.length ? Buffer.concat([buf, b]) : b; scan(false); },
    end: () => { scan(true); if (row.length) throw failed('malformed isql output'); return { header: header ?? [], rows }; },
  };
}
/** Linux and macOS: `isql -k <connection string>` and `odbcinst`; the tables and columns from isql's `help`, the rows from SELECT *, all
 *  read from isql's HTML table (`-w`, isqlTable). ponytail: no ODBC driver on this repo's CI runners; isqlTable, the SQL types and a
 *  stand-in isql are unit tested; the runner was tried by hand on Debian 13 / unixODBC 2.3.12 / DuckDB ODBC 2.0.1 and on Arch Linux /
 *  unixODBC 2.3.14 / Pervasive PSQL v11 (isql needs `-v` for the driver's message; `odbcinst` is its own Debian package). */
export function isqlRunner(): OdbcRunner {
  /** One statement: its table, and the beginning of isql's stdout (a diagnostic). */
  const isql = async (connection: string, sql: string, opts?: OdbcExecOptions) => {
    const t = isqlTable();
    const out = await run('isql', ['-b', '-v', '-c', '-w', '-k', connection], `${sql}\n`, connection, opts, t.push);
    return { ...t.end(), out };
  };
  return {
    dsns: async () => (await run('odbcinst', ['-q', '-s'], '', '')).split(/\r?\n/).map((l) => /^\[(.+)]$/.exec(l)?.[1]).filter((n): n is string => !!n).sort(),
    tables: async (connection, opts) => {
      const p = await isql(connection, 'help', opts);
      const [n, s, t] = ['TABLE_NAME', 'TABLE_SCHEM', 'TABLE_TYPE'].map((k) => p.header.indexOf(k));
      return p.rows.filter((r) => ['TABLE', 'VIEW', 'BASE TABLE'].includes(r[t!] ?? '')).map((r) => ({ name: r[n!] ?? '', schema: r[s!] ?? '' }));
    },
    read: async (connection, t) => {
      // the name is one `tables` listed (checked by importOdbcTables): quoted unless a plain identifier, a `"` refused
      // isql runs one statement per input line: a name holding a line break or any control character would be a second statement
      if (/["\p{Cc}\p{Zl}\p{Zp}]/u.test(t.name + t.schema)) throw failed('table name', '');
      const q = (x: string) => (/^[A-Za-z_]\w*$/.test(x) ? x : `"${x}"`);
      const meta = await isql(connection, `help ${t.name}`);
      // ODBC 2 drivers (SQLite's) name the size PRECISION.
      const [n, ty, sz] = ['COLUMN_NAME', 'DATA_TYPE', meta.header.includes('COLUMN_SIZE') ? 'COLUMN_SIZE' : 'PRECISION'].map((k) => meta.header.indexOf(k));
      const columns = meta.rows.map((r): OdbcColumn => ({ name: r[n!] ?? '', kind: kindOfSqlType(Number(r[ty!]), Number(r[sz!])), size: Number(r[sz!]) }));
      const data = await isql(connection, `SELECT * FROM ${t.schema ? `${q(t.schema)}.` : ''}${q(t.name)}`);
      return { columns, rows: data.rows.map((r) => r.map((v, i) => {
        const kind = columns[i]?.kind;
        return kind === 'other' || v === null ? null : kind === 'bool' ? (/^(true|1)$/i.test(v) ? '1' : '0') : v;
      })) };
    },
    // isql runs one statement per input line: line breaks become spaces (a `--` comment or a string holding a line break changes);
    // every column comes back as text and the affected count is not reported (0).
    exec: async (connection, sql, opts = {}) => {
      const p = await isql(connection, sql.replace(/\s*[\r\n]+\s*/g, ' '), opts);
      const first = p.out.split(/\r?\n/)[0] ?? '';
      if (/^\[ISQL\]ERROR/m.test(p.out) || /^\[\d+\]/.test(first)) throw failed(first || 'error', secretOf(connection), uidOf(connection));
      return { columns: p.header.map((name) => ({ name, kind: 'longText' as const, size: 0 })), rows: p.rows, affected: 0 };
    },
  };
}
export const defaultRunner = (script: string): OdbcRunner => (process.platform === 'win32' ? powershellRunner(script) : isqlRunner());

// --- import ---
const FIELD: Record<Exclude<OdbcKind, 'other'>, ImportFieldType> = { int: 'longInteger', float: 'double', decimal: 'double', bool: 'yesNo', date: 'dateTime', text: 'shortText', longText: 'longText' };
/** A table's columns as import fields (BaseCraft names; a column of a kind BaseCraft cannot hold is skipped and named). With the
 *  `rows` read, the type is the one that keeps every value: an integer beyond 32 bits is a Double, one beyond 15 digits (a double
 *  would round it) and a text longer than its declared size are kept whole, never clipped. */
export function odbcFields(columns: OdbcColumn[], rows: (string | null)[][] = []): { fields: ImportField[]; skipped: string[] } {
  const used: string[] = [];
  const fields = columns.map((c, i): ImportField => {
    const base = sanitizeName(c.name, `Field${i + 1}`);
    let name = base;
    for (let k = 2; used.some((u) => u.toLowerCase() === name.toLowerCase()); k++) name = `${base}_${k}`;
    used.push(name);
    if (c.kind === 'other') return { name, type: 'shortText', indexed: 'no', skip: true };
    const f: ImportField = { name, type: FIELD[c.kind], indexed: 'no', skip: false, ...(c.kind === 'text' ? { size: Math.min(255, Math.max(1, c.size)) } : {}) };
    let widest = 0; let big = false; let digits = 0;
    for (const r of rows) {
      const v = r[i];
      if (v == null) continue;
      widest = Math.max(widest, [...v].length);
      if (c.kind === 'decimal' && v.replace(/^[-+]/, '').replace('.', '').replace(/^0+/, '').length > 15) digits = Math.max(digits, v.length); // a double keeps 15 digits: more is kept whole as text
      if (c.kind === 'int' || c.kind === 'float') {
        if (c.kind === 'int' && Math.abs(Number(v)) > 2147483647) big = true;
        if (/^-?\d{16,}$/.test(v)) digits = Math.max(digits, v.length);
      }
    }
    if (digits) return { ...f, type: 'shortText', size: Math.min(255, digits) };
    if (big) return { ...f, type: 'double' };
    if (c.kind === 'text' && widest > (f.size ?? 255)) return widest > 255 ? { name, type: 'longText', indexed: 'no', skip: false } : { ...f, size: widest };
    return f;
  });
  return { fields, skipped: columns.filter((c) => c.kind === 'other').map((c) => c.name) };
}
const source = (rows: (string | null)[][], floats: boolean[]): ImportSource => ({
  size: rows.length,
  exact: true, // the source is exact: its texts keep every space
  records: function* (progress) { for (let i = 0; i < rows.length; i++) { progress?.(i + 1, rows.length); yield Object.assign(rows[i]!.map((v, k) => (v === null ? '' : floats[k] ? plainNumber(v) : v)), { line: i + 1 }) as Rec; } },
});
/** D1: texts of the in-memory copy of a link's tables: its error table is never shown. */
export const CACHE_TEXTS: ImportTexts = { fieldPrefix: 'Field', idName: 'ID', errorSuffix: '_ImportErrors', errorFields: { error: 'Error', field: 'Field', line: 'Line' },
  messages: {} as ImportTexts['messages'], log: { unclosed: 'unclosed', truncated: 'truncated' } };
/** Copies `t` as a new local table `name` (no primary key): the sources give ISO dates and `.` numbers. A tick of 0 of 0 before the
 *  read (the dialog says which table it waits for); a failed read names its table (an import or a link of several tables says which one). */
export async function importOdbcTable(db: DatabaseSync, runner: OdbcRunner, connection: string, t: OdbcTable, name: string, info: LocaleInfo, texts: ImportTexts,
  tick: (done: number, total: number) => Promise<void>): Promise<{ result: ImportResult; rows: number; skipped: string[] }> {
  await tick(0, 0);
  const { columns, rows } = await runner.read(connection, t).catch((e: unknown) => {
    throw e instanceof Error && e.message.startsWith('bc:odbc|failed|') ? new Error(`${e.message} (table ${t.name})`) : e;
  });
  const { fields, skipped } = odbcFields(columns, rows);
  const spec = { ...defaultSpec(info), hasHeader: false, dateOrder: 'YMD' as const, dateSep: '-', thousandsSep: '', fields };
  const plan: ImportPlan = { spec, target: { kind: 'new', table: name, primaryKey: { kind: 'none' } } };
  return { result: await runImport(db, source(rows, columns.map((c) => c.kind === 'float' || c.kind === 'decimal')), plan, info, texts, tick), rows: rows.length, skipped };
}

// --- pass-through (an ODBC source's own SQL) ---
const propsOf = (c: OdbcColumn): FieldProps => {
  switch (c.kind) {
    case 'int': return defaultProps('number');
    case 'float': case 'decimal': return { ...defaultProps('number'), numberSize: 'double' };
    case 'bool': return defaultProps('yesNo');
    case 'date': return defaultProps('dateTime');
    case 'text': return { ...defaultProps('shortText'), size: Math.min(255, Math.max(1, c.size)) };
    default: return defaultProps('longText'); // `other` is never sent as a value (the runner gives null)
  }
};
const valueOf = (c: OdbcColumn, v: string | null): SqlValue => {
  if (v === null || c.kind === 'other') return null;
  if (c.kind === 'int' || c.kind === 'float' || c.kind === 'decimal') { const n = Number(v); return Number.isFinite(n) ? n : null; }
  return c.kind === 'bool' ? (v === '1' ? 1 : 0) : v;
};
/** A pass-through's result as the server connectors give it (stored form), column types mapped as the ODBC import maps them. */
export const odbcNativeResult = (r: OdbcExec): NativeResult => ({
  columns: r.columns.map((c) => ({ name: c.name, props: propsOf(c) })),
  rows: r.rows.map((row) => r.columns.map((c, i) => valueOf(c, row[i] ?? null))),
  affected: r.affected,
});
