// Export › ODBC Database (a table or query to a server): one new table on the server, made as "Move data to a server" makes its tables
// (same column types, the key of a table kept), filled by pages inside one server transaction. An existing name is dropped, in that
// same transaction, only when the caller says so (it asked the user); a failure or a Cancel rolls everything back.
import type { SqlValue } from '../../shared/coerce';
import type { ServerExportResult } from '../../shared/exchange';
import { sameName, type FieldProps } from '../../shared/field-types';
import type { SourceField, SourcePage } from '../../shared/record-source';
import type { Capabilities, Connection } from '../connectors/connector';
import { isLost } from '../connectors/remote-sources';
import { EXPORT_PAGE } from '../exchange/export-text';
import type { ServerTable } from './plan';

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The server column's props: a query result has no key, no identity (an AutoNumber becomes a Long Integer) and no rule the server could hold. */
function columnProps(f: SourceField, table: boolean): FieldProps {
  const p = { ...f.props };
  if (!table) {
    if (p.type === 'autoNumber') { p.type = 'number'; p.numberSize = 'longInteger'; }
    p.primaryKey = false;
  }
  p.indexed = 'no'; delete p.calculated; delete p.defaultValue; delete p.validationRule; delete p.allowZeroLength;
  return p;
}

export interface ServerExportRun {
  c: Connection; caps: Capabilities; label: string; schema: string; table: string; replace: boolean;
  fields: SourceField[]; /** a table keeps its primary key and AutoNumber */ isTable: boolean;
  page(offset: number, limit: number): Promise<SourcePage>;
  tick(done: number, total: number): Promise<void>;
}

export async function runServerExport(d: ServerExportRun): Promise<ServerExportResult> {
  const w = d.caps.migrate ? d.c.schema : undefined;
  if (!w) throw new Error('bc:invalidArgument');
  const skipped = d.fields.filter((f) => f.props.type === 'attachment' || f.multi).map((f) => f.name); // no server column holds them
  const kept = d.fields.map((f, i) => ({ f, i })).filter(({ f }) => !skipped.includes(f.name));
  if (!kept.length) return { ok: false, reason: 'noColumns' };
  const long = (n: string) => (w.limits.unit === 'utf8' ? Buffer.byteLength(n) : n.length) > w.limits.nameMax;
  const tooLong = [d.table, ...kept.map(({ f }) => f.name)].filter(long);
  if (tooLong.length) return { ok: false, reason: 'nameTooLong', names: tooLong };
  const taken = await w.names(d.schema);
  if (taken === null) return { ok: false, reason: 'noSchema', schema: d.schema };
  const exists = taken.find((n) => sameName(n, d.table));
  if (exists && !d.replace) return { ok: false, reason: 'nameExists', name: exists };

  const key = d.isTable ? kept.filter(({ f }) => f.props.primaryKey).map(({ f }) => f.name) : [];
  const t: ServerTable = { name: d.table, schema: d.schema, key, indexes: [], rows: 0,
    fields: kept.map(({ f }) => ({ name: f.name, props: columnProps(f, d.isTable) })) };
  // primaryKey must survive for the key columns of a table (columnProps keeps it there); the key list drives the DDL
  const autoAt = t.fields.findIndex((x) => x.props.type === 'autoNumber');
  let maxId = 0;
  let done = 0, total = 0;
  try {
    await d.c.transaction(async () => {
      if (exists) {
        const left = await w.dropTables([{ ...t, name: exists }]);
        if (left.length) throw new Error(`bc:serverError|drop|${exists}`);
      }
      await w.createTable(t);
      const n = Math.max(1, Math.min(1000, Math.floor(w.limits.params / t.fields.length)));
      for (let offset = 0; ; offset += EXPORT_PAGE) {
        const p = await d.page(offset, EXPORT_PAGE);
        if (offset === 0) total = Math.max(0, p.total);
        for (let k = 0; k < p.rows.length; k += n) {
          const rows = p.rows.slice(k, k + n).map((r) => kept.map(({ i }) => (r[i] ?? null) as SqlValue));
          if (autoAt >= 0) for (const r of rows) maxId = Math.max(maxId, Number(r[autoAt] ?? 0) || 0);
          await w.insertRows(t, rows);
        }
        done += p.rows.length;
        if (p.rows.length) await d.tick(done, Math.max(total, done));
        if (p.rows.length < EXPORT_PAGE) break;
      }
      t.rows = done;
      if (autoAt >= 0) t.nextId = maxId + 1;
      const count = await w.countRows(t);
      if (count !== done) throw new Error(`bc:migrateCount|${t.name}|${done}|${count}`);
      await w.finishTable(t);
    });
  } catch (e) {
    const msg = messageOf(e);
    if (msg === 'bc:exportCancelled') throw e; // the caller's Cancel: rolled back
    const cause = (e as { cause?: unknown }).cause;
    const refused = isLost(e) && cause instanceof Error && !isLost(cause) && cause.message.startsWith('bc:') ? cause : undefined;
    const error = refused ? refused.message : isLost(e) ? `bc:linkUnavailable|cannotConnect|${d.label}` : msg.startsWith('bc:') ? msg : `bc:unknown|${msg}`;
    const { field } = (refused ?? e) as { field?: unknown };
    return { ok: false, reason: 'failed', error, ...(typeof field === 'string' && { field }) };
  }
  return { ok: true, rows: done, table: d.table, schema: d.schema, server: d.label, skipped };
}
