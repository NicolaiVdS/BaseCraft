// An ODBC connection: one helper process (helper.ts), plans from sql-query.ts, values decoded by types.ts. Pages read on: a page
// that continues the last one reads on from its cursor, another runs the statement again and skips to its offset (ODBC has no
// OFFSET). Stop kills the helper (the server rolls back what was open); the next call finds it lost and unsent, and RemoteSources
// opens a new connection.
import type { FieldDef } from '../../../shared/field-types';
import { linkConnection, zoned } from '../../import/odbc';
import { equalities, linkedAs, neverUnsent, type Connection, type Credentials, type ReadPlan, type RemoteTable } from '../connector';
import { isLost } from '../remote-sources';
import { rowToken } from '../token';
import { readTable, readTables } from './catalog';
import { decodeText, encodeText, fromWire, toWire, type Charset } from './charset';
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

interface Plan { q: OdbcPlan; cols: FieldDef[] }
type Exec = { cursor?: number; affected?: number };
type Fetch = { rows: (string | null)[][]; done: boolean };
const text = (raw: string | null): string => (raw === null ? '' : decodeText(fromWire(raw)));
const readOnly = (): never => { throw new Error('bc:invalidArgument'); }; // ODBC sources are read-only for now: the session never writes to them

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
    insert: async () => readOnly(),
    update: async () => readOnly(),
    delete: async () => readOnly(),
    /** `lock` is not honoured yet (no writes); `exact`: each key compared as the server compares, never through UCASE. */
    async find(t, where, limit, _lock, exact) {
      let cond: OdbcFrag;
      if (exact) {
        const parts = Object.entries(where).map(([name, value]) => {
          const fd = t.design.fields.find((x) => x.name === name) ?? readOnly();
          return { sql: `a0.${id(name)} = ?`, params: [{ value, type: paramTypeOf(fd.props.type, fd.props) }] };
        });
        cond = { sql: parts.map((x) => x.sql).join(' AND '), params: parts.flatMap((x) => x.params) };
      } else {
        const { cond: e, leaf } = equalities(t, where);
        const ctx: OdbcExprCtx = {
          resolve: (x) => {
            const l = leaf.get(x)!;
            return 'value' in l
              ? { sql: '?', type: l.fd.props.type, params: [{ value: l.value!, type: paramTypeOf(l.fd.props.type, l.fd.props) }], param: true }
              : { sql: `a0.${id(l.fd.name)}`, type: l.fd.props.type, props: l.fd.props };
          },
          typeOf: (x) => (leaf.get(x)?.fd.props.type ?? null), now: new Date(), profile,
        };
        cond = odbcCondition(e, ctx);
      }
      const cols = [...t.design.fields.map((fd) => `a0.${id(fd.name)}`), ...t.key.map((k) => `a0.${id(k)}`)];
      const rs = await first(odbcCheck({ sql: `SELECT ${cols.join(', ')} FROM ${tableSql(t)} AS a0 WHERE ${cond.sql}`, params: cond.params }), limit);
      const n = t.design.fields.length;
      return rs.map((r) => ({ values: t.design.fields.map((fd, j) => odbcDecode(fd, r[j] ?? null)), ref: t.key.length ? rowToken(t.key, r.slice(n).map(text), '') : null }));
    },
    async transaction(fn) {
      await call('begin');
      try {
        const r = await fn();
        await call('commit');
        return r;
      } catch (e) {
        if (!isLost(e)) await call('rollback').catch(() => h.kill()); // a rollback that fails: the helper ends, the server rolls back
        throw neverUnsent(e);
      }
    },
    async cancel() {
      if (!busy) return false;
      h.kill(new Error('bc:cancelled'));
      return true;
    },
    close: async () => h.kill(),
  };
}
