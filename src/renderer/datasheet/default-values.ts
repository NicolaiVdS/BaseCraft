// The default value of each field of a table, as stored values (the datasheet's new record, the values of a multivalued field). No grid: the forms and the
// reports use it too.
import { coerce, type SqlValue } from '../../shared/coerce';
import { defaultInput } from '../../shared/expr/evaluate';
import type { TableDesign } from '../../shared/field-types';
import { localeInfo } from '../../shared/locale-format';

/** Stored value of each field's default (null without one, or when it cannot be computed: the save reports it),
 *  with the write layer's own evaluation and conversion. */
export async function defaultValues(design: TableDesign, locale: string, now: () => Date = () => new Date()): Promise<SqlValue[]> {
  const out: SqlValue[] = [];
  for (const fd of design.fields) {
    let v: SqlValue = null;
    if (fd.props.defaultValue && fd.props.type !== 'autoNumber') {
      try { const r = coerce(fd, await defaultInput(fd, localeInfo(locale), now), localeInfo(locale)); if (r.ok) v = r.value; } catch { /* shown empty */ }
    }
    out.push(v);
  }
  return out;
}

