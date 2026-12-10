// A table's, query's or form's Order By as Access keeps it: `[T].[Name] DESC, [City]`. Pure. Reading never throws: a key that
// names no field of the source (deleted or renamed since) is left out, so the object still opens (Access would ask for a parameter).
import { sameName } from './field-types';
import type { SortSpec } from './record-source';

/** `[Table].[Field] DESC, [Other]` for the sort keys; `table`: Access's qualifier of a table's datasheet. */
export const orderByOf = (sort: readonly SortSpec[], table?: string): string =>
  sort.map((s) => `${table ? `[${table}].` : ''}[${s.field}]${s.dir === 'desc' ? ' DESC' : ''}`).join(', ');

/** The keys of an Order By text that name a field of `names` (qualifier dropped, ASC/DESC read, case free), in order. */
export function sortOfOrderBy(text: string, names: readonly string[]): SortSpec[] {
  const out: SortSpec[] = [];
  for (const part of text.split(/,(?![^[]*\])/)) {
    const m = /^\s*(?:(?:\[[^\]]+\]|[^\s.[\]]+)\.)*(\[[^\]]+\]|[^\s\]]+)(?:\s+(asc|desc))?\s*$/i.exec(part);
    if (!m) continue;
    const raw = m[1]!.replace(/^\[|\]$/g, '');
    const f = names.find((n) => sameName(n, raw));
    if (f !== undefined && !out.some((x) => x.field === f)) out.push({ field: f, dir: (m[2] ?? '').toLowerCase() === 'desc' ? 'desc' : 'asc' });
  }
  return out;
}
