// A combo or list box that inherits its list (Inherit Value List): the field it follows, read when the lists are, gives the items it shows and the table and
// field « Edit List Items » changes. Never throws: a source that cannot be described leaves the control its own list.
import { isMultiValues } from '../../shared/multi-values';
import type { ControlDef } from '../../shared/design/model';
import { inheritedRowSource } from '../../shared/design/inherit-list';
import { lookupOf, type FieldDef } from '../../shared/field-types';
import type { RecordSourceRef, SourceInfo } from '../../shared/record-source';
import { boundField } from './control-values';

export interface InheritedList {
  /** The Row Source to show instead of the control's own. */
  rowSource: string;
  /** The field whose list it is, and whether it allows « Edit List Items »; null: no field of a table of this base to change (a query's computed column). */
  edit: { table: string; field: string; allowed: boolean } | null;
}

export async function inheritedList(c: ControlDef, info: SourceInfo | null, source: RecordSourceRef | null, describe: (ref: RecordSourceRef) => Promise<SourceInfo>): Promise<InheritedList | null> {
  if (c.props.InheritValueList !== true) return null;
  try {
    let field: FieldDef | undefined, origin: { table: string; field: string } | undefined;
    const mv = c.props.MultiValues;
    if (isMultiValues(mv)) {   // the field of the table of values
      const f = (await describe({ kind: 'table', name: mv.table })).fields.find((x) => x.name === mv.value);
      if (f) { field = f; origin = { table: mv.table, field: f.name }; }
    } else {
      const f = info ? boundField(c, info) : null;
      if (f) { field = f; origin = f.origin ?? (source?.kind === 'table' ? { table: source.name, field: f.name } : undefined); }
    }
    const lookup = field && lookupOf(field);
    const rowSource = inheritedRowSource(c.props, lookup);
    return rowSource === null ? null : { rowSource, edit: origin ? { ...origin, allowed: lookup?.allowValueListEdits === true } : null };
  } catch { return null; }
}
