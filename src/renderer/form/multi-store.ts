// The values of multivalued fields, read from and written to the table that holds them (access-multivalue.ts), through the
// ordinary data calls: the rights, the rules and the web authorisation of that table are those of any table.
import type { DeleteResult, RowRef, RowWriteResult } from '../../shared/api';
import type { SqlValue } from '../../shared/coerce';
import { sameName } from '../../shared/field-types';
import type { MultiValues } from '../../shared/multi-values';
import { defaultValues } from '../datasheet/default-values';
import type { RecordSourceRef, SourceInfo, SourcePage, SourcePageRequest } from '../../shared/record-source';

export interface MultiReadApi {
  describe(ref: RecordSourceRef): Promise<SourceInfo>;
  page(ref: RecordSourceRef, req: SourcePageRequest): Promise<SourcePage>;
}
export interface MultiApi extends MultiReadApi {
  insert(table: string, values: Record<string, SqlValue>): Promise<RowWriteResult>;
  delete(table: string, rowids: RowRef[]): Promise<DeleteResult>;
}
export type MultiWrite = { ok: true; values: SqlValue[] } | { ok: false; errors: Extract<RowWriteResult, { errors: unknown }>['errors'] };

const KEYS_PER_CALL = 500;   // a page of a datasheet (200) or a continuous form is one call; a server source binds at most ~2,000 values a call
const ROWS_PER_PAGE = 5000;
const MAX_VALUES = 100_000;  // ponytail: the values of one record stop here (a list of 2,000 values is the usual ceiling)

/** Two key parts are the same: numbers and their text, a text whatever its case. */
const part = (v: SqlValue): string => String(v ?? '').toLocaleLowerCase();

export class MultiStore {
  private readonly infos = new Map<string, Promise<SourceInfo>>();
  /** `api` without insert and delete reads only (a report); a write then fails as a read-only base does. */
  constructor(private readonly api: MultiReadApi | MultiApi) {}

  /** A record's key as the store files its values under. */
  static key(values: readonly SqlValue[]): string { return JSON.stringify(values.map(part)); }

  private info(table: string): Promise<SourceInfo> {
    let p = this.infos.get(table);
    if (!p) { p = this.api.describe({ kind: 'table', name: table }); this.infos.set(table, p); p.catch(() => this.infos.delete(table)); }
    return p;
  }

  /** The rows (key, value, rowid) of the table for these keys, in the table's own order. */
  private async rows(spec: MultiValues, keys: readonly (readonly SqlValue[])[]): Promise<{ key: string; value: SqlValue; rowid: RowRef }[]> {
    const info = await this.info(spec.table);
    const at = (n: string): number => { const i = info.fields.findIndex((x) => sameName(x.name, n)); if (i < 0) throw new Error(`bc:notFound||${n}`); return i; };
    const keyAt = spec.keys.map((k) => at(k.child)), valueAt = at(spec.value);
    const out: { key: string; value: SqlValue; rowid: RowRef }[] = [];
    const wanted = new Set(keys.map((k) => MultiStore.key(k)));
    const perCall = Math.max(1, Math.min(KEYS_PER_CALL, Math.floor(1500 / spec.keys.length)));
    for (let from = 0; from < keys.length; from += perCall) {
      const chunk = [...new Map(keys.slice(from, from + perCall).map((k) => [MultiStore.key(k), k])).values()];
      for (let offset = 0; ; offset += ROWS_PER_PAGE) {
        // one read by key, in the data process: exact and indexed there (a source that cannot search by key answers a superset, the rows kept here are the exact ones)
        const p = await this.api.page({ kind: 'table', name: spec.table }, { offset, limit: ROWS_PER_PAGE, byKey: { fields: spec.keys.map((k) => k.child), keys: chunk.map((k) => [...k]) }, count: false });
        for (const [i, r] of p.rows.entries()) {
          const key = MultiStore.key(keyAt.map((k) => r[k] ?? null));
          if (wanted.has(key)) out.push({ key, value: r[valueAt] ?? null, rowid: p.rowids[i] ?? NaN });
        }
        if (p.rows.length < ROWS_PER_PAGE || out.length > MAX_VALUES) break;
      }
    }
    return out;
  }

  /** The value a new record starts with: the default of the value field, as a list of one (none: []). */
  async defaults(spec: MultiValues, locale: string): Promise<SqlValue[]> {
    try {
      const f = (await this.info(spec.table)).fields.find((x) => sameName(x.name, spec.value));
      const v = f ? (await defaultValues({ name: spec.table, fields: [{ name: f.name, props: f.props }] }, locale))[0] ?? null : null;
      return v === null ? [] : [v];
    } catch { return []; }
  }

  /** The values of each record, by MultiStore.key of its key (a record with none: []). A key with an empty part is not read. */
  async read(spec: MultiValues, keys: readonly (readonly SqlValue[])[]): Promise<Map<string, SqlValue[]>> {
    const out = new Map<string, SqlValue[]>(keys.map((k) => [MultiStore.key(k), []]));
    for (const r of await this.rows(spec, keys)) if (r.value !== null) out.get(r.key)!.push(r.value);
    return out;
  }

  /** The record's values changed: the rows added, then the rows removed. The values now held come back. A row the table refuses does not stop the others: they are written, and
   *  every reason is given (the values held are then read again by the caller). */
  async write(spec: MultiValues, key: readonly SqlValue[], change: { add: readonly SqlValue[]; remove: readonly SqlValue[] }): Promise<MultiWrite> {
    const api = this.api as MultiApi;
    if (!api.insert || !api.delete) throw new Error('bc:readOnly');
    const has = await this.rows(spec, [key]);
    const held = (v: SqlValue) => has.some((r) => part(r.value) === part(v));
    const errors: Extract<MultiWrite, { ok: false }>['errors'] = [];
    for (const v of change.add) {
      if (held(v)) continue;
      const r = await api.insert(spec.table, { ...Object.fromEntries(spec.keys.map((k, i) => [k.child, key[i] ?? null])), [spec.value]: v });
      if (!r.ok) errors.push(...('errors' in r ? r.errors : [{ field: spec.value, code: 'conflict' as never }]));
    }
    const gone = has.filter((r) => change.remove.some((v) => part(v) === part(r.value))).map((r) => r.rowid);
    if (gone.length) {
      const r = await api.delete(spec.table, gone);
      if (!r.ok) errors.push({ field: spec.value, code: 'conflict' as never, table: r.table });
    }
    if (errors.length) return { ok: false, errors };
    return { ok: true, values: (await this.read(spec, [key])).get(MultiStore.key(key)) ?? [] };
  }
}
