// Access import: a multivalued field becomes a table of its own, keyed by the parent's key and the value, joined to the parent by an enforced
// relationship that cascades (Access never stores the same value twice in a cell, and deleting a record deletes its values).
import type { Column } from 'mdb-reader';
import type { ExportField } from '../../shared/access-export';
import type { MultiTable } from '../../shared/access-import';
import type { Relation } from '../../shared/api';
import type { FieldDef, FieldProps, LookupProps, TableDesign } from '../../shared/field-types';
import { sanitizeTableName, uniqueName } from '../../shared/import-text';
import { usableProps } from '../db/schema';
import { fieldOf, type MultiField } from '../links/access';
import { lookupOf } from './access-structure';

export type { MultiTable };

/** The list of choices of a multivalued field from its properties (those of the export, or of the file's hidden table: `valueProps`), read as a field of
 *  `type` would have it; 'dropped' when BaseCraft cannot carry it, undefined when the field has none. */
export const multiLookup = (props: ExportField['props'], type: FieldProps['type']): LookupProps | 'dropped' | undefined => lookupOf({ props } as ExportField, type);

/** `design` with a key: a table that has neither a primary key nor an AutoNumber gets an AutoNumber `ID` first (`added`, numbered when a field or a
 *  multivalued field of the table, `avoid`, already has that name), as Access itself offers. */
export function withKey(design: TableDesign, avoid: readonly string[]): { design: TableDesign; added?: string } {
  if (design.fields.some((f) => f.props.primaryKey)) return { design };
  const name = uniqueName('ID', [...design.fields.map((f) => f.name), ...avoid]);
  const id: FieldDef = { name, props: { type: 'autoNumber', required: false, indexed: 'no', primaryKey: true } };
  return { design: { ...design, fields: [id, ...design.fields] }, added: name };
}

/** The table of the values of `f`, a field of `parent` (which has a primary key), and the relationship that joins it to the parent. `taken`: the names a
 *  table cannot have. `lookup`: the field's list of choices, which stays on the value field (`lookupDropped`: BaseCraft refused it). */
export function multiTable(parent: TableDesign, f: MultiField, lookup: LookupProps | undefined, taken: readonly string[]):
  { design: TableDesign; relation: Relation; map: MultiTable; lookupDropped?: true } {
  const keys = parent.fields.filter((x) => x.props.primaryKey);
  if (!keys.length) throw new Error('the parent has no key');
  const value = fieldOf({ name: f.name, type: f.type, size: f.size, ...(f.precision !== undefined ? { precision: f.precision } : {}), ...(f.scale !== undefined ? { scale: f.scale } : {}) } as Column, false, false);
  if (!value) throw new Error('a type with no field');
  const table = uniqueName(sanitizeTableName(`${parent.name}_${f.name}`, 'Values'), [...taken, parent.name]);
  const used = [f.name];
  const copies = keys.map((k): FieldDef => {
    const name = uniqueName(k.name, used);
    used.push(name);
    const auto = k.props.type === 'autoNumber';
    const p = k.props;
    return { name, props: { type: auto ? 'number' : p.type, ...(auto ? { numberSize: 'longInteger' } : p.numberSize ? { numberSize: p.numberSize } : {}),
      ...(p.size !== undefined ? { size: p.size } : {}), ...(p.precision !== undefined ? { precision: p.precision } : {}), ...(p.scale !== undefined ? { scale: p.scale } : {}),
      required: true, indexed: 'no', primaryKey: true } };
  });
  value.props = { ...value.props, required: true, primaryKey: true };
  let lookupDropped: true | undefined;
  if (lookup) {
    if (usableProps({ ...value.props, lookup })) value.props.lookup = lookup; else lookupDropped = true;
  }
  const design: TableDesign = { name: table, fields: [...copies, value], extra: { accessMultivalue: { table: parent.name, field: f.name, after: f.after } } };
  const pairs = keys.map((k, i) => ({ parent: k.name, child: copies[i]!.name }));
  const relation: Relation = { name: '', parentTable: parent.name, parentFields: pairs.map((x) => x.parent), childTable: table, childFields: pairs.map((x) => x.child),
    enforce: true, cascadeUpdate: true, cascadeDelete: true, joinType: 1 };
  return { design, relation, map: { parent: parent.name, field: f.name, table, keys: pairs, value: value.name }, ...(lookupDropped ? { lookupDropped } : {}) };
}
