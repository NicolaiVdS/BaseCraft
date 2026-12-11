// An ODBC connection: one helper process (helper.ts), plans from sql-query.ts, values decoded by types.ts. Pages read on: a page
// that continues the last one reads on from its cursor, another runs the statement again and skips to its offset (ODBC has no
// OFFSET). Stop kills the helper (the server rolls back what was open); the next call finds it lost and unsent, and RemoteSources
// opens a new connection.
// Writes (C4 R7-R11, conflict mode 'values') use ODBC's portable SQL only: a row is found by its key, locked by a no-op UPDATE of
// its key inside a transaction (Pervasive: other writers wait, then Btrieve 84), read, compared with the values as read in their
// stored form (never on the server: a DATE, TIME, padded CHAR or decimal compares as BaseCraft reads it), then written.
import type { FieldErrorCode, SqlValue } from '../../../shared/coerce';
import { sameName, type FieldDef } from '../../../shared/field-types';
import { linkConnection, zoned } from '../../import/odbc';
import { equalities, linkedAs, neverUnsent, type Connection, type Credentials, type FieldError, type ReadPlan, type RemoteConflict, type RemoteTable, type RemoteWrite } from '../connector';
import { isLost } from '../remote-sources';
import { parseRowToken, rowToken } from '../token';
import { readTable, readTables } from './catalog';
import { decodeText, encodable, encodeText, fromWire, toWire, type Charset } from './charset';
import { profileOf } from './dialects';
import { openHelper, type Helper } from './helper';
import { odbcKey, odbcLabelOf, type OdbcParams } from './params';
import { odbcCheck, odbcCondition, odbcIdent, paramTypeOf, type OdbcExprCtx, type OdbcFrag, type OdbcParam } from './sql-expr';
import { odbcPlan, type OdbcPlan } from './sql-query';
import { odbcDecode } from './types';

/** A parameter as the helper binds it: its ODBC SQL type, its text (a text's bytes in `cs`). A decimal that is no plain decimal
 *  text (a Currency's JS number in exponent form) goes as a double. */
export function bindParam(x: OdbcParam, cs: Charset): { type: number; size?: number; digits?: number; value: string | null } {
  const v = x.value;
  switch (x.type) {
    case 'text': return { type: 12, value: v === null ? null : toWire(encodeText(String(v), cs)) };
    case 'int': return { type: 4, value: v === null ? null : String(v) };
    case 'timestamp': return { type: 93, size: 19, digits: 0, value: v === null ? null : String(v) };
    case 'decimal': {
      const s = v === null ? '' : String(v);
      const m = /^-?(\d+)(?:\.(\d+))?$/.exec(s);
      if (v !== null && !m) return { type: 8, value: s };
      return { type: 3, size: m ? m[1]!.length + (m[2] ?? '').length : 1, digits: m?.[2]?.length ?? 0, value: v === null ? null : s };
    }
    default: return { type: 8, value: v === null ? null : String(v) };
  }
}

/** A refused open: the login (SQLSTATE 28xxx) as needsLogin, a missing helper by its path, anything else in the driver's words. */
export function connectError(e: unknown, p: OdbcParams): Error {
  const m = (e as Error).message ?? '';
  if (m.startsWith('bc:serverError|28')) return new Error(`bc:linkUnavailable|needsLogin|${odbcKey(p)}`, { cause: e });
  if (m.startsWith('bc:odbc|unavailable|')) return new Error(`bc:linkUnavailable|odbcHelper|${m.slice('bc:odbc|unavailable|'.length)}`, { cause: e });
  const detail = m.startsWith('bc:serverError|') ? m.split('|').slice(2).join('|') : m;
  return new Error(`bc:odbc|failed|${odbcLabelOf(p)}: ${detail}`.slice(0, 400), { cause: e });
}

const BY_STATE: Record<string, FieldErrorCode> = { 22001: 'tooLong', 22003: 'outOfRange', 22007: 'invalidDate', 22008: 'invalidDate', 22018: 'invalidNumber' };
/** Where a driver names the column: <Code> (Pervasive), "Code", 'Code', [Code], `Code`, `failed: T.Code` (SQLite), `column Code`. */
const NAMED = [/<([^<>]+)>/g, /"([^"]+)"/g, /'([^']+)'/g, /\[([^\]]+)\]/g, /`([^`]+)`/g, /failed: (?:[^.\s]+\.)?([^\s,]+)/g, /column (\S+)/gi];
/** A write's refusal (C4 R12) as a field error, from the driver's SQLSTATE and words; null when it is none (a lock, a lost
 *  connection: the error as it is). `cols`: the fields written; `deleting`: a foreign key then protects a related row. The field:
 *  one the message names, else the only field written, else none (Pervasive's duplicate, Btrieve 5, names no column). */
export function refusalOf(e: unknown, t: RemoteTable, cols: FieldDef[], deleting = false): FieldError | null {
  const m = /^bc:serverError\|([^|]*)\|([\s\S]*)$/.exec((e as Error | null)?.message ?? '');
  if (!m) return null;
  const state = m[1]!, msg = m[2]!.replace(/^(?:\[[^\]]*\])+/, '').trim(); // without the driver's [vendor][component] prefixes
  const integrity = state.startsWith('23') || state === 'HY000' || state === 'S1000';
  const code: FieldErrorCode | undefined = BY_STATE[state] ?? (!integrity ? undefined
    : /duplicate|unique|Btrieve Error 5\)/i.test(msg) ? 'duplicate'
      : /null|no default value/i.test(msg) ? 'required'
        : /foreign|reference|parent/i.test(msg) ? (deleting ? 'related' : 'noParent')
          : state.startsWith('23') ? 'validation' : undefined);
  if (!code) return null;
  const named = NAMED.flatMap((re) => [...msg.matchAll(re)].map((x) => x[1]!)).map((n) => t.design.fields.find((fd) => sameName(fd.name, n))?.name).find((n) => n !== undefined);
  const field = named ?? (cols.length === 1 ? cols[0]!.name : '');
  return code === 'validation' ? { field, code, message: msg } : { field, code };
}

interface Plan { q: OdbcPlan; cols: FieldDef[] }
type Exec = { cursor?: number; affected?: number };
type Fetch = { rows: (string | null)[][]; done: boolean };
const text = (raw: string | null): string => (raw === null ? '' : decodeText(fromWire(raw)));
const invalid = (): never => { throw new Error('bc:invalidArgument'); };
const stale = (): never => { throw new Error('bc:notFound'); }; // a token read under another key (Refresh Link changed it)
/** An insert the server took without an error but did not make (a trigger writing nothing: 0 rows affected). */
const notWritten = (t: RemoteTable) => new Error(`bc:serverError|notWritten|${t.remote}`);
const DELETE_ROWS = 100; // per DELETE: a driver's statement and parameter limits stay far
/** Stored form equality, as two reads of the same value compare (a decimal may come as text from one, a number from the other). */
const same = (a: SqlValue | undefined, b: SqlValue | undefined): boolean => (a ?? null) === (b ?? null) || (a != null && b != null && String(a) === String(b));

export async function openOdbc(command: string[], p: OdbcParams, c: Credentials): Promise<Connection> {
  const connection = zoned(linkConnection(p.connection, c.user, c.password));
  let h: Helper;
  try {
    h = await openHelper(command, encodeText(connection, p.charset ?? 'utf-8'), [c.password, c.user]);
  } catch (e) {
    throw connectError(e, p);
  }
  const profile = profileOf(h.info, p), cs = profile.charset;
  const id = (n: string) => odbcIdent(n, profile);
  const tableSql = (t: RemoteTable) => `${t.schema ? `${id(t.schema)}.` : ''}${id(t.remote)}`;
  let busy = 0; // calls waiting for the helper: Stop has something to stop
  const call = async <T>(op: string, args?: Record<string, unknown>): Promise<T> => {
    busy++;
    try { return await h.call<T>(op, args); } finally { busy--; }
  };
  const tracked: Helper = { info: h.info, call, kill: (e) => h.kill(e) };
  const exec = (f: OdbcFrag) => call<Exec>('exec', { sql: toWire(encodeText(f.sql, cs)), params: f.params.map((x) => bindParam(x, cs)) });
  /** The first `max` rows of a statement (a count, a lookup); its cursor closed. */
  const first = async (f: OdbcFrag, max: number) => {
    const e = await exec(f);
    if (e.cursor === undefined) return [];
    const r = await call<Fetch>('fetch', { cursor: e.cursor, n: max });
    if (!r.done) await call('close', { cursor: e.cursor });
    return r.rows;
  };

  // The cursor of the last page and the rows read from it. rows() runs one at a time (a page's exec and fetch belong together).
  let page: { text: string; cursor: number; at: number } | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const r = queue.then(fn, fn);
    queue = r.catch(() => undefined);
    return r;
  };
  const read = async (q: OdbcPlan, offset: number, limit: number) => {
    const key = JSON.stringify([q.rows, q.params]);
    let skip = offset;
    if (page && page.text === key && page.at <= offset) skip = offset - page.at;
    else {
      if (page) { const old = page.cursor; page = null; await call('close', { cursor: old }); }
      const e = await exec({ sql: q.rows, params: q.params });
      page = { text: key, cursor: e.cursor!, at: 0 };
    }
    const cur = page!;
    page = null; // a failed fetch closes the cursor
    const f = await call<Fetch>('fetch', { cursor: cur.cursor, n: limit, skip });
    if (!f.done) page = { ...cur, at: offset + f.rows.length };
    return f.rows;
  };
  /** Before a write: the last page's cursor closed (a commit may close or lose it, SQL_CURSOR_COMMIT_BEHAVIOR); the next page runs again. */
  const dropPage = () => serial(async () => {
    if (!page) return;
    const old = page.cursor; page = null;
    await call('close', { cursor: old });
  });

  let inTransaction = false;
  const fieldOf = (t: RemoteTable, name: string): FieldDef => t.design.fields.find((fd) => fd.name === name) ?? invalid();
  /** `v` (stored form) as field `fd`'s parameter: Yes/No 1/0; a text with a character the source's charset lacks is refused,
   *  never sent as `?` (encodeText's stand-in). */
  const valueOf = (fd: FieldDef, v: SqlValue): OdbcParam => {
    const type = paramTypeOf(fd.props.type, fd.props);
    if (type === 'text' && typeof v === 'string' && !encodable(v, cs)) throw new Error(`bc:odbc|charset|${[...v].find((c) => !encodable(c, cs))}`);
    return { value: v === null ? null : fd.props.type === 'yesNo' ? (Number(v) ? 1 : 0) : v, type };
  };
  /** A token's key text (the driver's text, as read) as its field's parameter: a date without its fraction. */
  const keyOf = (fd: FieldDef, s: string): OdbcParam => ({ value: fd.props.type === 'dateTime' ? s.replace(/\.\d*$/, '') : s, type: paramTypeOf(fd.props.type, fd.props) });
  const byKey = (t: RemoteTable, keys: OdbcParam[]): OdbcFrag => ({ sql: t.key.map((k) => `${id(k)} = ?`).join(' AND '), params: keys });
  /** The fields in design order, then the key: what a write reads back. One table, no alias (an UPDATE takes none). */
  const select = (t: RemoteTable, where: OdbcFrag): OdbcFrag => odbcCheck({
    sql: `SELECT ${[...t.design.fields.map((fd) => id(fd.name)), ...t.key.map(id)].join(', ')} FROM ${tableSql(t)} WHERE ${where.sql}`, params: where.params });
  const decoded = (t: RemoteTable, r: (string | null)[]) => {
    const n = t.design.fields.length;
    return { values: t.design.fields.map((fd, j) => odbcDecode(fd, r[j] ?? null)), ref: t.key.length ? rowToken(t.key, r.slice(n).map(text), '') : null };
  };
  /** The rows of `where` locked until the transaction ends: a no-op UPDATE of the first key column (portable; Pervasive takes a
   *  row lock, SQLite the file's). Its count is not used: MySQL counts changed rows only. */
  const lock = async (t: RemoteTable, where: OdbcFrag) => {
    const k = id(t.key[0] ?? invalid());
    await exec(odbcCheck({ sql: `UPDATE ${tableSql(t)} SET ${k} = ${k} WHERE ${where.sql}`, params: where.params }));
  };
  /** A write's refusal as a field error (refusalOf); anything else thrown as it is. */
  const write = async <T>(t: RemoteTable, cols: FieldDef[], fn: () => Promise<T>): Promise<T | { ok: false; errors: FieldError[] }> => {
    try {
      return await fn();
    } catch (e) {
      const f = refusalOf(e, t, cols);
      if (f) return { ok: false, errors: [f] };
      throw e;
    }
  };
  const transaction = async <T>(fn: () => Promise<T>): Promise<T> => {
    await dropPage();
    await call('begin');
    inTransaction = true;
    try {
      const r = await fn();
      await call('commit');
      return r;
    } catch (e) {
      if (!isLost(e)) await call('rollback').catch(() => h.kill()); // a rollback that fails: the helper ends, the server rolls back
      throw neverUnsent(e);
    } finally {
      inTransaction = false;
    }
  };
  /** `fn` in the caller's transaction, else in one of its own. */
  const atomically = <T>(fn: () => Promise<T>): Promise<T> => (inTransaction ? fn() : transaction(fn));
  /** The key of the row just inserted: as given, else the one the server generated for a lone AutoNumber key (the profile's
   *  identity query); null when it cannot be known. */
  const insertedKey = async (t: RemoteTable, values: Record<string, SqlValue>): Promise<OdbcParam[] | null> => {
    const fds = t.key.map((k) => fieldOf(t, k));
    if (!fds.length) return null;
    if (fds.every((fd) => values[fd.name] != null)) return fds.map((fd) => valueOf(fd, values[fd.name]!));
    if (fds.length > 1 || fds[0]!.props.type !== 'autoNumber' || !profile.identity) return null;
    const v = text((await first({ sql: profile.identity, params: [] }, 1))[0]?.[0] ?? null);
    return v ? [{ value: v, type: 'int' }] : null;
  };

  return {
    async tables() {
      const out: RemoteTable[] = [];
      // ponytail: one catalog round trip per table (Pervasive v11 on a LAN: ~50 ms, 643 tables); a names-only list for the link dialog if that drags
      for (const x of await readTables(tracked)) {
        const t = await readTable(tracked, { schema: x.schema, remote: x.name });
        if (t) out.push(t);
      }
      return out;
    },
    async table(t) {
      const found = await readTable(tracked, { schema: t.schema ?? '', remote: t.remote });
      return found ? linkedAs(found, t.name) : null;
    },
    plan: (r) => ({ q: odbcPlan(r, profile), cols: r.query.columns as unknown as FieldDef[] } satisfies Plan as unknown as ReadPlan),
    async count(pl) {
      const { q } = pl as unknown as Plan;
      return Number(text((await first({ sql: q.count, params: q.params }, 1))[0]?.[0] ?? '0'));
    },
    rows(pl, offset, limit) {
      const { q, cols } = pl as unknown as Plan;
      if (limit <= 0) return Promise.resolve({ rows: [], refs: [] });
      return serial(async () => {
        const rs = await read(q, offset, limit);
        const n = q.columns, k = q.keys.length;
        return {
          rows: rs.map((r) => cols.map((col, j) => odbcDecode(col, r[j] ?? null))),
          refs: rs.map((r) => (k && r.slice(n, n + k).every((x) => x !== null) ? rowToken(q.keys, r.slice(n, n + k).map(text), '') : null)),
        };
      });
    },
    /** An AutoNumber is written only when given (an Append's value); the server numbers it otherwise. Nothing given: DEFAULT VALUES. */
    async insert(t, values): Promise<RemoteWrite> {
      const given = t.design.fields.filter((fd) => Object.hasOwn(values, fd.name) && (fd.props.type !== 'autoNumber' || values[fd.name] !== null));
      const params = given.map((fd) => valueOf(fd, values[fd.name]!));
      const sql = given.length ? `INSERT INTO ${tableSql(t)} (${given.map((fd) => id(fd.name)).join(', ')}) VALUES (${given.map(() => '?').join(', ')})`
        : `INSERT INTO ${tableSql(t)} DEFAULT VALUES`;
      await dropPage();
      return write(t, given, async () => {
        if ((await exec(odbcCheck({ sql, params }))).affected === 0) throw notWritten(t);
        const at = await insertedKey(t, values);
        const [row] = at ? await first(select(t, byKey(t, at)), 1) : [];
        // ponytail: a row whose key the server made and cannot be asked for (an unknown product) reads as sent, without a
        // reference (not updatable until the next requery); ask the product's identity query in dialects.ts if one shows up
        return row ? { ok: true as const, ...decoded(t, row) } : { ok: true as const, ref: null, values: t.design.fields.map((fd) => values[fd.name] ?? null) };
      });
    },
    /** C4 R11: locked, read, compared with `expected` as read (a change: `changed` with the row as it is), then written and read
     *  back under its key (the new one when this update changes it). No values: the row checked only. */
    async update(t, ref, values, expected): Promise<RemoteWrite | RemoteConflict> {
      if (!t.key.length) invalid();
      const at = parseRowToken(ref, t.key);
      if (!at) return { ok: false, conflict: 'deleted' }; // read under another key: the row as it was read is gone
      const given = t.design.fields.filter((fd) => Object.hasOwn(values, fd.name));
      const keys = t.key.map((k, j) => keyOf(fieldOf(t, k), at.keys[j]!)), where = byKey(t, keys);
      const set = given.map((fd) => valueOf(fd, values[fd.name]!));
      await dropPage();
      return write(t, given, () => atomically(async (): Promise<RemoteWrite | RemoteConflict> => {
        await lock(t, where);
        const [row] = await first(select(t, where), 1);
        if (!row) return { ok: false, conflict: 'deleted' };
        const now = decoded(t, row);
        if (expected && t.design.fields.some((fd, j) => Object.hasOwn(expected, fd.name) && !same(expected[fd.name], now.values[j]))) {
          return { ok: false, conflict: 'changed', current: now.values, ref: now.ref! };
        }
        if (!given.length) return { ok: true, ...now };
        await exec(odbcCheck({ sql: `UPDATE ${tableSql(t)} SET ${given.map((fd) => `${id(fd.name)} = ?`).join(', ')} WHERE ${where.sql}`, params: [...set, ...where.params] }));
        const moved = t.key.map((k, j) => (Object.hasOwn(values, k) ? set[given.findIndex((fd) => fd.name === k)]! : keys[j]!));
        const [after] = await first(select(t, byKey(t, moved)), 1);
        return after ? { ok: true, ...decoded(t, after) } : { ok: true, ref: null, values: t.design.fields.map((fd, j) => (Object.hasOwn(values, fd.name) ? values[fd.name]! : now.values[j]!)) };
      }));
    },
    /** By key only (deletes are not checked, C4 R8), DELETE_ROWS rows a statement; several statements in one transaction. */
    async delete(t, refs) {
      if (!t.key.length) invalid();
      const fds = t.key.map((k) => fieldOf(t, k));
      const keys = refs.map((r) => parseRowToken(r, t.key)?.keys ?? stale());
      const chunks = Array.from({ length: Math.ceil(keys.length / DELETE_ROWS) }, (_, i) => keys.slice(i * DELETE_ROWS, (i + 1) * DELETE_ROWS));
      const run = async () => {
        let count = 0;
        for (const ks of chunks) {
          const cond = fds.length === 1 ? `${id(fds[0]!.name)} IN (${ks.map(() => '?').join(', ')})` : ks.map(() => `(${byKey(t, []).sql})`).join(' OR ');
          const r = await exec(odbcCheck({ sql: `DELETE FROM ${tableSql(t)} WHERE ${cond}`, params: ks.flatMap((k) => k.map((v, j) => keyOf(fds[j]!, v))) }));
          count += r.affected ?? 0;
        }
        return count;
      };
      await dropPage();
      try {
        return { ok: true, count: await (chunks.length > 1 ? atomically(run) : run()) };
      } catch (e) {
        if (refusalOf(e, t, [], true)?.code === 'related') return { ok: false, reason: 'related' };
        throw e;
      }
    },
    /** `lock` (inside transaction()): the rows found are locked first (lock()). `exact`: each key compared as the server
     *  compares, never through UCASE. */
    async find(t, where, limit, lockRows, exact) {
      let cond: OdbcFrag;
      if (exact) {
        const parts = Object.entries(where).map(([name, value]) => {
          const fd = fieldOf(t, name);
          return { sql: `${id(name)} = ?`, params: [{ value, type: paramTypeOf(fd.props.type, fd.props) }] };
        });
        cond = { sql: parts.map((x) => x.sql).join(' AND '), params: parts.flatMap((x) => x.params) };
      } else {
        const { cond: e, leaf } = equalities(t, where);
        const ctx: OdbcExprCtx = {
          resolve: (x) => {
            const l = leaf.get(x)!;
            return 'value' in l
              ? { sql: '?', type: l.fd.props.type, params: [{ value: l.value!, type: paramTypeOf(l.fd.props.type, l.fd.props) }], param: true }
              : { sql: id(l.fd.name), type: l.fd.props.type, props: l.fd.props };
          },
          typeOf: (x) => (leaf.get(x)?.fd.props.type ?? null), now: new Date(), profile,
        };
        cond = odbcCondition(e, ctx);
      }
      if (lockRows && inTransaction && t.key.length) await lock(t, cond);
      return (await first(select(t, cond), limit)).map((r) => decoded(t, r));
    },
    transaction,
    async cancel() {
      if (!busy) return false;
      h.kill(new Error('bc:cancelled'));
      return true;
    },
    close: async () => h.kill(),
  };
}
