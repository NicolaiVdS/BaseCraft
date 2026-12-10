// Access import without Microsoft Access: the saved queries, rebuilt from the file's own system tables (MSysObjects, MSysQueries).
// Access keeps a query as rows, one per part (a source, a column, a join...), not as text: the text is put back together here, as
// Access writes it. A query whose rows are not understood gives `sql: null` (a report line), never a guess.
import type MDBReader from 'mdb-reader';
import type { ExportQuery } from '../../shared/access-export';
import { foldName } from '../../shared/field-types';
import { MAX_QUERY } from './access-export';
import { noteUnread } from '../links/access-guard';

/** One MSysQueries row. `Attribute` says what the row is (below); the other columns mean what that kind of row needs. */
export interface QueryRow {
  Attribute: number; Flag: number | null; Name1: string | null; Name2: string | null; Expression: string | null
  /** A text parameter's size. */
  LvExtra?: unknown
}

// Attribute: what a row describes.
const TYPE = 1, PARAMETER = 2, OPTIONS = 3, REMOTE = 4, SOURCE = 5, COLUMN = 6, JOIN = 7, WHERE = 8, GROUP = 9, HAVING = 10, ORDER = 11;
// Flag of the TYPE row. No TYPE row: a select query.
const SELECT = 1, MAKE_TABLE = 2, APPEND = 3, UPDATE = 4, DELETE = 5, CROSSTAB = 6, DDL = 7, PASS_THROUGH = 8, UNION = 9, PASS_THROUGH_NO_RECORDS = 10;
// Flag bits of the OPTIONS row.
const STAR = 1, DISTINCT = 2, OWNER_ACCESS = 4, DISTINCTROW = 8, TOP = 16, PERCENT = 32;
const UNION_DISTINCT = 2;
// Flag of a COLUMN or GROUP row in a crosstab; APPEND_VALUE: a column of INSERT ... VALUES.
const PIVOT = 1, ROW_HEADING = 2, APPEND_VALUE = 0x8000;
const JOINS: Record<number, string> = { 1: 'INNER', 2: 'LEFT', 3: 'RIGHT' };
const PARAMETER_TYPES: Record<number, string> = {
  0: 'Value', 1: 'Bit', 2: 'Byte', 3: 'Short', 4: 'Long', 5: 'Currency', 6: 'IEEESingle', 7: 'IEEEDouble', 8: 'DateTime', 9: 'Binary',
  10: 'Text', 11: 'LongBinary', 12: 'LongText', 15: 'Guid',
};

class Unread extends Error {}
const need = <T>(v: T | null | undefined): T => { if (v === null || v === undefined || v === '') throw new Unread(); return v; };
/** A name between brackets. Access stores some names with their brackets already (`BT.[AO nb]`, as its query designer wrote them) and some without (DAO's `BT.AO nb`): a name holds no bracket, so one is always a delimiter. */
const bracket = (n: string): string => `[${n.replace(/^\[(.*)\]$/, '$1')}]`;
/** `U.my col` or `U.[my col]` (as an update's target is stored) → `[U].[my col]`: an Access name holds no dot. */
const dotted = (n: string): string => n.split('.').map(bracket).join('.');
const remote = (path: string | null, connect: string | null): string =>
  path === null && connect === null ? '' : ` IN '${path ?? ''}'${connect === null ? '' : ` [${connect}]`}`;

/** The FROM list: every source, the joined ones nested as Access nests them. */
function sources(rows: QueryRow[]): string {
  interface Part { keys: string[]; text: string; joined: boolean }
  const parts: Part[] = rows.filter((r) => r.Attribute === SOURCE).map((t) => {
    const text = t.Expression !== null ? `(${t.Expression.trim().replace(/;$/, '')})` : bracket(need(t.Name1));
    return { keys: [foldName(need(t.Name2 ?? t.Name1))], text: t.Name2 === null ? text : `${text} AS ${bracket(t.Name2)}`, joined: false };
  });
  // the rows of one join (one per pair of fields) follow each other; Access writes their conditions last row first
  const joins: QueryRow[][] = [];
  for (const j of rows.filter((r) => r.Attribute === JOIN)) {
    const last = joins[joins.length - 1];
    if (last && foldName(need(last[0]!.Name1)) === foldName(need(j.Name1)) && foldName(need(last[0]!.Name2)) === foldName(need(j.Name2)) && last[0]!.Flag === j.Flag) last.unshift(j);
    else joins.push([j]);
  }
  for (const group of joins) {
    const j = group[0]!;
    const a = parts.find((p) => p.keys.includes(foldName(need(j.Name1))));
    const b = parts.find((p) => p.keys.includes(foldName(need(j.Name2))));
    if (!a || !b || a === b) throw new Unread();
    const side = (p: Part): string => (p.joined ? `(${p.text})` : p.text);
    const on = group.length === 1 ? need(j.Expression) : group.map((g) => `(${need(g.Expression)})`).join(' AND ');
    a.text = `${side(a)} ${need(JOINS[j.Flag ?? 0])} JOIN ${side(b)} ON ${on}`;
    a.keys.push(...b.keys);
    a.joined = true;
    parts.splice(parts.indexOf(b), 1);
  }
  return parts.map((p) => p.text).join(', ');
}

/** The Access SQL of one query's rows (in MSysQueries order), or null when they are not understood. */
export function savedQuerySql(all: QueryRow[]): string | null {
  try {
    const of = (a: number): QueryRow[] => all.filter((r) => r.Attribute === a);
    const type = of(TYPE)[0];
    const kind = type?.Flag ?? SELECT;
    if (kind === DDL || kind === PASS_THROUGH || kind === PASS_THROUGH_NO_RECORDS) return need(type!.Expression);
    const options = of(OPTIONS)[0];
    const flags = options?.Flag ?? 0;
    const lines: string[] = [];
    const parameters = of(PARAMETER).map((p) => `${need(p.Name1)} ${need(PARAMETER_TYPES[p.Flag ?? -1])}${p.Flag === 10 ? ` ( ${Number(p.LvExtra) || 255} )` : ''}`);
    if (parameters.length) lines.push(`PARAMETERS ${parameters.join(', ')};`);

    const orderBy = of(ORDER).map((o) => `${need(o.Expression)}${/^d/i.test(o.Name1 ?? '') ? ' DESC' : ''}`);
    if (kind === UNION) {
      const selects = of(SOURCE);
      if (selects.length !== 2) throw new Unread();
      lines.push(need(selects[0]!.Expression).trim(), `UNION ${flags & UNION_DISTINCT ? '' : 'ALL '}${need(selects[1]!.Expression).trim()}`);
      if (orderBy.length) lines.push(`ORDER BY ${orderBy.join(', ')}`);
      return `${lines.join('\r\n')};\r\n`;
    }

    const columns = of(COLUMN);
    const listed = (cs: QueryRow[]): string[] => cs.map((c) => `${need(c.Expression)}${c.Name1 === null ? '' : ` AS ${bracket(c.Name1)}`}`);
    const list = (cs: QueryRow[]): string => { const l = [...listed(cs), ...(flags & STAR ? ['*'] : [])]; if (!l.length) throw new Unread(); return l.join(', '); };
    const predicate = `${flags & DISTINCT ? 'DISTINCT ' : ''}${flags & DISTINCTROW ? 'DISTINCTROW ' : ''}${flags & TOP ? `TOP ${need(options!.Name1)} ${flags & PERCENT ? 'PERCENT ' : ''}` : ''}`;
    const from = sources(all);
    const rem = of(REMOTE)[0];
    const tail = (): void => {
      if (from) lines.push(`FROM ${from}${rem ? remote(rem.Name1, rem.Expression) : ''}`);
      if (of(WHERE)[0]) lines.push(`WHERE ${need(of(WHERE)[0]!.Expression)}`);
      const groups = of(GROUP).filter((g) => kind !== CROSSTAB || g.Flag !== PIVOT);
      if (groups.length) lines.push(`GROUP BY ${groups.map((g) => need(g.Expression)).join(', ')}`);
      if (of(HAVING)[0]) lines.push(`HAVING ${need(of(HAVING)[0]!.Expression)}`);
      if (orderBy.length) lines.push(`ORDER BY ${orderBy.join(', ')}`);
      if (flags & OWNER_ACCESS) lines.push('WITH OWNERACCESS OPTION');
    };

    if (kind === SELECT) {
      lines.push(`SELECT ${predicate}${list(columns)}`);
      tail();
    } else if (kind === MAKE_TABLE) {
      if (type!.Expression !== null) throw new Unread(); // a target in another kind of database: Access's own text for it is not SQL it reads back
      lines.push(`SELECT ${predicate}${list(columns)} INTO ${bracket(need(type!.Name1))}${remote(type!.Name2, null)}`);
      tail();
    } else if (kind === APPEND) {
      if (type!.Expression !== null) throw new Unread();
      const targets = columns.filter((c) => c.Name2 !== null).map((c) => dotted(c.Name2!));
      if (targets.length && targets.length !== columns.length) throw new Unread();
      lines.push(`INSERT INTO ${bracket(need(type!.Name1))}${targets.length ? ` ( ${targets.join(', ')} )` : ''}${remote(type!.Name2, null)}`);
      // a row of values: the Flag says it, or there is nothing to read from (the query grid saves `SELECT 99 AS Expr1` without a source, which is the same row)
      if (columns.length && (columns.every((c) => (c.Flag ?? 0) & APPEND_VALUE) || (!from && targets.length && !of(WHERE)[0] && !of(GROUP)[0] && !(flags & STAR)))) lines.push(`VALUES (${columns.map((c) => need(c.Expression)).join(', ')})`);
      else { lines.push(`SELECT ${predicate}${list(columns)}`); tail(); }
    } else if (kind === UPDATE) {
      if (!columns.length) throw new Unread();
      lines.push(`UPDATE ${need(from)} SET ${columns.map((c) => `${dotted(need(c.Name2))} = ${need(c.Expression)}`).join(', ')}`);
      if (of(WHERE)[0]) lines.push(`WHERE ${need(of(WHERE)[0]!.Expression)}`);
    } else if (kind === DELETE) {
      lines.push(`DELETE ${predicate}${columns.length || flags & STAR ? list(columns) : '*'}`); // no column at all (`DELETE FROM T`, as DAO and the Query Builder store it): Access's own text is `DELETE *`
      tail();
    } else if (kind === CROSSTAB) {
      const value = columns.filter((c) => c.Flag !== PIVOT && c.Flag !== ROW_HEADING);
      const pivot = columns.filter((c) => c.Flag === PIVOT);
      if (value.length !== 1 || pivot.length !== 1) throw new Unread();
      lines.push(`TRANSFORM ${listed(value)[0]!}`, `SELECT ${predicate}${list(columns.filter((c) => c.Flag === ROW_HEADING))}`);
      tail();
      lines.push(`PIVOT ${need(pivot[0]!.Expression)}`);
    } else throw new Unread();
    return `${lines.join('\r\n')};\r\n`;
  } catch (e) {
    if (e instanceof Unread) return null;
    throw e;
  }
}

/** The saved queries of an Access file, as an export folder gives them (`queryType`: DAO's QueryDef.Type; `connect`: its kind only,
 *  the rest can hold credentials). Access's own hidden queries (`~...`: the record sources of forms and reports) are left out.
 *  `[]` when the file's system tables cannot be read. */
export function readSavedQueries(r: MDBReader, max = MAX_QUERY): ExportQuery[] {
  let objects: Record<string, unknown>[];
  let rows: Record<string, unknown>[];
  try {
    objects = r.getTable('MSysObjects').getData({ columns: ['Id', 'Name', 'Type', 'Flags'] });
    rows = r.getTable('MSysQueries').getData();
  } catch (e) { noteUnread(e, 'MSysQueries'); return []; }
  const byQuery = new Map<unknown, (QueryRow & { Order?: unknown })[]>();
  for (const row of rows) {
    const list = byQuery.get(row.ObjectId) ?? [];
    list.push(row as unknown as QueryRow);
    byQuery.set(row.ObjectId, list);
  }
  const order = (x: unknown): string => (x instanceof Uint8Array ? Buffer.from(x).toString('hex') : '');
  return objects.filter((o) => o.Type === 5 && typeof o.Name === 'string' && !o.Name.startsWith('~')).map((o) => {
    // the rows of one kind in their `Order` (a stable sort: the file's own order where there is none)
    const mine = (byQuery.get(o.Id) ?? []).sort((a, b) => a.Attribute - b.Attribute || order(a.Order).localeCompare(order(b.Order)));
    const type = mine.find((x) => x.Attribute === TYPE);
    const passThrough = type?.Flag === PASS_THROUGH || type?.Flag === PASS_THROUGH_NO_RECORDS;
    const sql = savedQuerySql(mine);
    return { name: o.Name as string, sql: sql !== null && sql.trim() !== '' && sql.length <= max ? sql : null,
      queryType: Number(o.Flags) & 0xF0, connect: passThrough ? (type.Name1 ?? '').split(';')[0]! : '' };
  });
}
