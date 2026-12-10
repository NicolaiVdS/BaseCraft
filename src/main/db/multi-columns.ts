// The multivalued columns of a table's datasheet (imported Access fields): not stored columns. A table of values says where its column comes from
// (`extra.accessMultivalue`: the parent, the field's name, the field before it); the relationship to the parent gives the keys. A table without such
// a mark costs one indexed-free LIKE over the table properties, never a parse.
import type { DatabaseSync } from 'node:sqlite';
import type { FieldFilter } from '../../shared/api';
import { parseCanonical } from '../../shared/expr/parser';
import { sameName, type TableDesign } from '../../shared/field-types';
import type { SqlFragment } from '../../shared/expr/sql';
import type { MultiColumn, MultiValues } from '../../shared/multi-values';
import type { MultiField } from '../../shared/query/bind';
import { compileFilter } from './filter';
import { listRelations, quoteIdent, tableDesign } from './schema';

/** The columns the datasheet of `parent` draws, in the order of their tables' names. A table whose relationship to the parent is gone, or whose values field
 *  cannot be told, draws nothing: the datasheet never fails because of them. */
export function multiColumnsOf(db: DatabaseSync, parent: string): MultiColumn[] {
  const rows = db.prepare(`SELECT name, props FROM bc_tables WHERE props LIKE '%accessMultivalue%'`).all() as { name: string; props: string }[];
  if (!rows.length) return [];
  const out: MultiColumn[] = [];
  let relations: ReturnType<typeof listRelations> | undefined;
  for (const r of rows) {
    let mark: { table?: unknown; field?: unknown; after?: unknown } | undefined;
    try { mark = (JSON.parse(r.props) as { accessMultivalue?: typeof mark }).accessMultivalue; } catch { continue; }
    if (typeof mark?.table !== 'string' || typeof mark.field !== 'string' || !sameName(mark.table, parent)) continue;
    try {
      const values = tableDesign(db, r.name);
      const rel = (relations ??= listRelations(db)).find((x) => sameName(x.parentTable, parent) && sameName(x.childTable, values.name));
      if (!rel) continue;
      const value = [...values.fields].reverse().find((f) => !rel.childFields.some((c) => sameName(c, f.name)));
      if (!value) continue;
      out.push({ field: mark.field, after: typeof mark.after === 'string' ? mark.after : null,
        values: { table: values.name, keys: rel.parentFields.map((p, i) => ({ parent: p, child: rel.childFields[i]! })), value: value.name } });
    } catch { /* a table that cannot be read draws no column */ }
  }
  return out;
}

/** A criterion on a multivalued column: the rows that hold at least one value that meets it (Is Null: the rows that hold none). The values table is read
 *  through the keys of the parent; `design` is the parent's. Throws bc:notFound for a column the table does not draw. */
export function multiFilter(db: DatabaseSync, design: TableDesign, f: FieldFilter, locale: string): SqlFragment {
  const m = multiColumnsOf(db, design.name).find((c) => sameName(c.field, f.field));
  if (!m) throw new Error('bc:notFound');
  return multiFilterOn(db, m.values, m.values.keys.map((k) => `${quoteIdent(design.name)}.${quoteIdent(k.parent)}`), f.criteria, locale);
}

/** The same for any row that carries the parent's key: `parentKey[i]` is the SQL that gives the key field `values.keys[i]`. */
export function multiFilterOn(db: DatabaseSync, v: MultiValues, parentKey: readonly string[], criteria: string, locale: string): SqlFragment {
  const values = tableDesign(db, v.table);
  const link = v.keys.map((k, i) => `${quoteIdent(values.name)}.${quoteIdent(k.child)} = ${parentKey[i]}`).join(' AND ');
  const ast = parseCanonical(criteria, { criteria: true });
  if (ast.k === 'isnull') return { sql: `${ast.not ? '' : 'NOT '}EXISTS (SELECT 1 FROM ${quoteIdent(values.name)} WHERE ${link} AND ${quoteIdent(v.value)} IS NOT NULL)`, params: [] };
  const c = compileFilter(values, [{ field: v.value, criteria }], locale);
  return { sql: `EXISTS (SELECT 1 FROM ${quoteIdent(values.name)} WHERE ${link} AND ${c.sql})`, params: c.params };
}

/** The multivalued fields of the local table `parent` as a query names them: `multiColumnsOf` with the props of each value field (`Field.Value` is a column of them). */
export function multiFieldsOf(db: DatabaseSync, parent: string): MultiField[] {
  return multiColumnsOf(db, parent).flatMap((c) => {
    try {
      const f = tableDesign(db, c.values.table).fields.find((x) => sameName(x.name, c.values.value));
      return f ? [{ ...c, props: f.props }] : [];
    } catch { return []; }
  });
}
