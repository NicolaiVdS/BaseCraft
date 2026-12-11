// A source's tables and one table's design through the helper (SQLTables, SQLColumns, SQLPrimaryKeys, SQLStatistics). The
// driver takes a table name as a search pattern (`_`, `%`): only rows of exactly that table are kept.
import type { RemoteTable } from '../connector';
import { decodeText, fromWire } from './charset';
import type { Helper } from './helper';
import { odbcRemoteTable, type OdbcColumnInfo } from './types';

type Row = (string | null)[];
const text = (v: string | null | undefined): string => (v == null ? '' : decodeText(fromWire(v)));

/** Tables and views (TABLE, VIEW, BASE TABLE), in the driver's order; system tables left out. */
export async function readTables(h: Helper): Promise<{ schema: string; name: string }[]> {
  const r = await h.call<{ rows: Row[] }>('tables');
  return r.rows.filter((x) => ['TABLE', 'VIEW', 'BASE TABLE'].includes(text(x[2]).toUpperCase())).map((x) => ({ schema: text(x[0]), name: text(x[1]) }));
}
/** One table as a RemoteTable (named as the source names it); null when the source has no such table. */
export async function readTable(h: Helper, t: { schema: string; remote: string }): Promise<RemoteTable | null> {
  const r = await h.call<{ columns: Row[]; primaryKey: Row[]; statistics: Row[] }>('columns', { schema: t.schema, table: t.remote });
  const mine = (x: Row) => text(x[0]) === t.remote;
  const cols: OdbcColumnInfo[] = r.columns.filter(mine).map((x) => ({ name: text(x[1]), type: Number(text(x[2])), typeName: text(x[3]), size: Number(text(x[4])) || 0, digits: Number(text(x[5])) || 0, nullable: text(x[6]) !== '0' }));
  if (!cols.length) return null;
  const pk = r.primaryKey.filter(mine).sort((a, b) => Number(text(a[2])) - Number(text(b[2]))).map((x) => text(x[1]));
  const unique = new Map<string, { pos: number; col: string }[]>();
  for (const x of r.statistics.filter(mine)) {
    if (text(x[1]) !== '0' || text(x[3]) === '0') continue; // NON_UNIQUE = 0 only; TYPE 0 is the table's statistics row
    const name = text(x[2]);
    unique.set(name, [...(unique.get(name) ?? []), { pos: Number(text(x[4])), col: text(x[5]) }]);
  }
  const indexes = [...unique.values()].map((parts) => parts.sort((a, b) => a.pos - b.pos).map((p) => p.col));
  return odbcRemoteTable(t.schema, t.remote, cols, pk, indexes);
}
