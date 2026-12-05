// Sous-formulaires (module pur) : champs pères/fils (Link Master/Child Fields), valeurs du père qui filtrent le fils, liens proposés
// en mode Création d'après les relations, puis la clé primaire du père.
import type { Relation } from '../../shared/api';
import type { SqlValue } from '../../shared/coerce';
import type { Value } from '../../shared/expr/ast';
import { fromSerial } from '../../shared/expr/library';
import { sameName } from '../../shared/field-types';
import type { RecordSourceRef, SourceInfo } from '../../shared/record-source';
import type { RecordSnapshot } from './record-controller';

/** Nested subforms at most (the form itself counted), as Access. */
export const MAX_SUBFORM_DEPTH = 7;

/** 'N°;Pays' -> ['N°', 'Pays'] (spaces removed, empty names dropped). */
export function splitFields(text: string | undefined): string[] {
  return (text ?? '').split(';').map((s) => s.trim()).filter(Boolean);
}

/** An unbound control's value as a link value: a date as a date field stores it; an empty text is Null, as in Access (no child record). */
export function controlLinkValue(v: Value | undefined): SqlValue {
  if (!v || v.t === 'empty') return null;
  if (v.t === 'bool') return v.v ? -1 : 0;
  if (v.t === 'date') return fromSerial(v.v);
  return v.v === '' ? null : v.v;
}

/** The master's values of its link fields: a field's stored value, else a control of the master form (`control`: its value, undefined
 *  when the name is no control; Access takes both in Link Master Fields). Null when one is Null or unknown, or when a field is
 *  wanted and the record is new and not saved (or there is none): the subform then shows no record and allows no addition. */
export function masterValues(masterFields: string[], snap: RecordSnapshot, control?: (name: string) => SqlValue | undefined): SqlValue[] | null {
  const info = snap.info;
  const out: SqlValue[] = [];
  for (const n of masterFields) {
    // measured in Access 2026-12-05 (hidden, throwaway copy): an unbound control X (default 2) beats the field X (1) of the same form
    const c = control?.(n);
    const i = c === undefined && info ? info.fields.findIndex((f) => sameName(f.name, n)) : -1;
    const v = c !== undefined ? c : i >= 0 && !snap.isNew && snap.index < snap.total ? snap.values[i] ?? null : null;
    if (v === null) return null;
    out.push(v);
  }
  return out;
}

const tableOf = (info: SourceInfo, ref: RecordSourceRef): string | undefined => (ref.kind === 'table' ? ref.name : info.keyTable);
/** The source's field showing table.field (its origin, else its own name). */
const shown = (info: SourceInfo, table: string, field: string): string | undefined =>
  info.fields.find((f) => (f.origin ? sameName(f.origin.table, table) && sameName(f.origin.field, field) : sameName(f.name, field)))?.name;

/** Link fields for a subform: a relation from the master source's table to the child source's table, else the master's primary
 *  key when the child has fields of the same names; null when neither gives one. */
export function proposeLinks(master: SourceInfo, masterRef: RecordSourceRef, child: SourceInfo, childRef: RecordSourceRef,
  relations: Relation[]): { master: string[]; child: string[] } | null {
  const mt = tableOf(master, masterRef), ct = tableOf(child, childRef);
  if (mt && ct) {
    for (const r of relations) {
      if (!sameName(r.parentTable, mt) || !sameName(r.childTable, ct)) continue;
      const m = r.parentFields.map((f) => shown(master, mt, f));
      const c = r.childFields.map((f) => shown(child, ct, f));
      if (m.length && m.every(Boolean) && c.every(Boolean)) return { master: m as string[], child: c as string[] };
    }
  }
  const keys = master.fields.filter((f) => f.props.primaryKey);
  const c = keys.map((k) => child.fields.find((f) => sameName(f.name, k.name))?.name);
  return keys.length && c.every(Boolean) ? { master: keys.map((k) => k.name), child: c as string[] } : null;
}
