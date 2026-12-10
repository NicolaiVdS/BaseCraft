import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { LocaleInfo } from '../shared/locale-format';
import type { RelationResult } from '../shared/api';
import { defaultProps, sameName, FIELD_PROP_KEYS, INDEX_FIELD_KEYS, INDEX_KEYS, LOOKUP_PROP_KEYS, type DesignError, type FieldDef, type FieldProps, type FieldType, type IndexDef, type TableDesign } from '../shared/field-types';
import { createTable, DanglingKeyError, DesignValidationError, isTableName, NameExistsError, tableDesign, usableProps } from '../main/db/schema';
import { saveRelation } from '../main/db/relations';
import { saveObject, setObjectDescription } from '../main/db/objects';
import { checkQueryDefinition } from '../main/query/source';
import { isActionDefinition } from '../shared/query/definition';
import { parseSql } from '../shared/query/sql-parser';
import { formCreate, reportCreate } from './ops-design';
import { addResource } from '../main/db/resources';
import { resourceNameFromFile, sniffPicture, pictureDataUrl, PICTURE_MAX_BYTES } from '../shared/pictures';
import { MACRO_HANDLERS } from './ops-macro';
import { MODULE_HANDLERS } from './ops-module';
import { rowsInsert } from './ops-data';
import { fail, refuse, type OpOutcome } from './errors';
import { unknownKey } from './keys';
import { bcCode, bcSentence, t } from './messages';
import { FIELD_PROP_DOC, FIELD_TYPES, LOOKUP_PROP_DOC, shown, valueProblem } from './properties';

export type { OpOutcome };

/** What the script runner gives a long operation: a progress line, and a check that no other program has taken the base's lock. */
export interface OpContext { progress(message: string): void; /** a warning: the operation went through, the user should know */ warn(message: string): void; alive(): boolean; /** a long operation reports at most this often */ everyMs: number }
export type OpHandler = (db: DatabaseSync, args: Record<string, unknown>, info: LocaleInfo, ctx: OpContext) => OpOutcome | Promise<OpOutcome>;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const wrong = (key: string, expected: string, v: unknown): OpOutcome => fail('wrongType', { where: 'operation', key, expected, value: shown(v) });
const FIELD_KEYS = ['name', ...Object.keys(FIELD_PROP_KEYS)];
const LOOKUP_KEYS = Object.keys(LOOKUP_PROP_KEYS);
const INDEX_KEY_LIST = Object.keys(INDEX_KEYS);
const INDEX_FIELD_KEY_LIST = Object.keys(INDEX_FIELD_KEYS);

/** The sentences for the errors validateDesign finds, with the table, field and property they are about. */
function designRefusal(design: TableDesign, errors: DesignError[]): OpOutcome {
  const first = errors[0]!;
  const key = (e: DesignError): string => `design.${e.field !== undefined && (e.code === 'nameEmpty' || e.code === 'nameInvalid') ? `field${e.code[0]!.toUpperCase()}${e.code.slice(1)}` : e.code}`;
  const sentences = errors.map((e) => t(key(e), { table: design.name, field: e.field ?? '', prop: e.prop ?? '', fn: e.fn ?? '' }));
  return { ok: false, code: key(first), message: sentences.join(' '), details: { table: design.name, ...(first.field === undefined ? {} : { field: first.field }) } };
}

/** A field object of table.create: its keys, its values, its lookup; the FieldDef, or the refusal. */
function readField(f: unknown, i: number): FieldDef | OpOutcome {
  const at = `fields[${i}]`;
  if (!isObject(f)) return fail('notObject', { where: at });
  if (typeof f.name !== 'string') return fail('wrongType', { where: at, key: 'name', expected: 'string', value: String(f.name) });
  const where = `${at} "${f.name}"`;
  const bad = unknownKey(f, FIELD_KEYS, where);
  if (bad) return bad;
  const { name, type, ...rest } = f;
  if (typeof type !== 'string' || !FIELD_TYPES.includes(type)) return fail('notOneOf', { where, key: 'type', value: String(type), list: FIELD_TYPES.join(', ') });
  for (const [k, v] of Object.entries(rest)) { const p = valueProblem(v, k, FIELD_PROP_DOC[k as keyof typeof FIELD_PROP_DOC], where); if (p) return p; }
  if (isObject(rest.lookup)) {
    const lw = `${where}.lookup`;
    const l = unknownKey(rest.lookup, LOOKUP_KEYS, lw) ?? (['kind', 'limitToList'] as const).map((k) => rest.lookup && !Object.hasOwn(rest.lookup, k) ? fail('missingKey', { where: lw, key: k }) : null).find((x) => x)
      ?? Object.entries(rest.lookup).map(([k, v]) => valueProblem(v, k, LOOKUP_PROP_DOC[k as keyof typeof LOOKUP_PROP_DOC], lw)).find((x) => x);
    if (l) return l;
  }
  return { name, props: { ...defaultProps(type as FieldType), ...rest } as FieldProps };
}

/** The indexes of table.create: { name, fields: [name | { name, desc }], unique }. */
function readIndexes(v: unknown): IndexDef[] | OpOutcome {
  if (!Array.isArray(v)) return wrong('indexes', 'array', v);
  const out: IndexDef[] = [];
  for (const [i, ix] of v.entries()) {
    const at = `indexes[${i}]`;
    if (!isObject(ix)) return fail('notObject', { where: at });
    const bad = unknownKey(ix, INDEX_KEY_LIST, at);
    if (bad) return bad;
    if (typeof ix.name !== 'string') return fail('wrongType', { where: at, key: 'name', expected: 'string', value: String(ix.name) });
    const where = `${at} "${ix.name}"`;
    if (!Array.isArray(ix.fields)) return fail('wrongType', { where, key: 'fields', expected: 'array', value: String(ix.fields) });
    if (ix.unique !== undefined && typeof ix.unique !== 'boolean') return fail('wrongType', { where, key: 'unique', expected: 'boolean', value: String(ix.unique) });
    const fields: IndexDef['fields'] = [];
    for (const [j, x] of ix.fields.entries()) {
      const fw = `${where}.fields[${j}]`;
      if (typeof x === 'string') { fields.push({ name: x, desc: false }); continue; }
      if (!isObject(x)) return fail('wrongType', { where: fw, key: 'name', expected: 'string', value: String(x) });
      const b = unknownKey(x, INDEX_FIELD_KEY_LIST, fw);
      if (b) return b;
      if (typeof x.name !== 'string') return fail('wrongType', { where: fw, key: 'name', expected: 'string', value: String(x.name) });
      if (x.desc !== undefined && typeof x.desc !== 'boolean') return fail('wrongType', { where: fw, key: 'desc', expected: 'boolean', value: String(x.desc) });
      fields.push({ name: x.name, desc: x.desc === true });
    }
    out.push({ name: ix.name, fields, unique: ix.unique === true });
  }
  return out;
}

function tableCreate(db: DatabaseSync, args: Record<string, unknown>): OpOutcome {
  const { name, description, fields, validationRule, validationText, indexes } = args;
  if (typeof name !== 'string') return wrong('name', 'string', name);
  if (description !== undefined && typeof description !== 'string') return wrong('description', 'string', description);
  if (validationRule !== undefined && typeof validationRule !== 'string') return wrong('validationRule', 'string', validationRule);
  if (validationText !== undefined && typeof validationText !== 'string') return wrong('validationText', 'string', validationText);
  if (!Array.isArray(fields)) return wrong('fields', 'array', fields);
  const defs: FieldDef[] = [];
  for (const [i, f] of fields.entries()) {
    const d = readField(f, i);
    if ('ok' in d) return d;
    defs.push(d);
  }
  const ix = indexes === undefined ? undefined : readIndexes(indexes);
  if (ix !== undefined && !Array.isArray(ix)) return ix;
  const design: TableDesign = { name, ...(description === undefined ? {} : { description }), ...(validationRule === undefined ? {} : { validationRule }),
    ...(validationText === undefined ? {} : { validationText }), ...(ix === undefined ? {} : { indexes: ix }), fields: defs };
  const bad = defs.find((d) => !usableProps(d.props as unknown as Record<string, unknown>));
  if (bad) return fail('fieldInvalid', { field: bad.name });
  try {
    createTable(db, design);
    return { ok: true };
  } catch (e) {
    if (e instanceof DesignValidationError) return designRefusal(design, e.errors);
    if (e instanceof NameExistsError) return fail('objectExists', { kind: 'table', name });
    if (e instanceof DanglingKeyError) return refuse(e.message, 'danglingKey');
    throw e;
  }
}

const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
type RelationFailure = Extract<RelationResult, { ok: false }>;
const REASONS: Record<Exclude<RelationFailure['reason'], 'external' | 'duplicate' | 'violations' | 'rewrite'>, string> = { // a new reason fails to compile here
  fieldsMismatch: 'relation.fieldsMismatch',
  typesMismatch: 'relation.typesMismatch',
  parentNotUnique: 'relation.parentNotUnique',
  readOnly: 'relation.readOnly',
  nameExists: 'relation.nameExists',
  nameInvalid: 'relation.nameInvalid',
};


function relationCreate(db: DatabaseSync, args: Record<string, unknown>, info: LocaleInfo): OpOutcome {
  const { parentTable, parentFields, childTable, childFields, name = '', enforce = true, cascadeUpdate = false, cascadeDelete = false, joinType = 1 } = args;
  if (typeof parentTable !== 'string') return wrong('parentTable', 'string', parentTable);
  if (typeof childTable !== 'string') return wrong('childTable', 'string', childTable);
  if (!strings(parentFields)) return wrong('parentFields', 'stringArray', parentFields);
  if (!strings(childFields)) return wrong('childFields', 'stringArray', childFields);
  if (typeof name !== 'string') return wrong('name', 'string', name);
  if (typeof enforce !== 'boolean') return wrong('enforce', 'boolean', enforce);
  if (typeof cascadeUpdate !== 'boolean') return wrong('cascadeUpdate', 'boolean', cascadeUpdate);
  if (typeof cascadeDelete !== 'boolean') return wrong('cascadeDelete', 'boolean', cascadeDelete);
  if (joinType !== 1 && joinType !== 2 && joinType !== 3) return fail('notOneOf', { where: 'operation', key: 'joinType', value: shown(joinType), list: '1, 2, 3' });
  for (const tb of [parentTable, childTable]) if (!isTableName(db, tb)) return fail('tableNotFound', { name: tb });
  for (const [tb, list, key] of [[parentTable, parentFields, 'parentFields'], [childTable, childFields, 'childFields']] as const) {
    const names = tableDesign(db, tb).fields.map((f) => f.name);
    const missing = list.find((f) => !names.some((n) => sameName(n, f)));
    if (missing !== undefined) return fail('fieldNotFound', { table: tb, field: missing, key });
  }
  if (parentFields.length !== childFields.length) return fail('relationFieldCount', { parent: parentFields.length, child: childFields.length });
  const r = saveRelation(db, { name, parentTable, parentFields, childTable, childFields, enforce, cascadeUpdate, cascadeDelete, joinType }, null, info, { rewrite: true }); // a script rewrites the children's texts as in the parent
  if (r.ok) return { ok: true };
  if (r.reason === 'external') return fail('tableExternal', { name: r.table });
  if (r.reason === 'duplicate') return fail('relation.duplicate', { name: r.relation });
  if (r.reason === 'violations') return fail('relation.violations', { rows: r.rows, child: childTable, parent: parentTable });
  if (r.reason === 'rewrite') return fail('relation.violations', { rows: r.rows, child: childTable, parent: parentTable }); // not reached: a script always rewrites
  return fail(REASONS[r.reason], { name });
}

/** The stored definition of a local SQL query. Only 1.x is built: a pass-through (2.x) needs a connector. */
export function buildQueryDefinition(sql: string, formatVersion = '1.0'): { formatVersion: '1.0'; sql: string } {
  if (formatVersion !== '1.0') throw new Error('pass-through queries are not supported by basecraft-cli yet');
  return { formatVersion: '1.0', sql };
}

const isCrosstab = (sql: string): boolean => { try { return parseSql(sql).body.k === 'crosstab'; } catch { return false; } };
/** Errors checkQueryDefinition throws by design: bc:invalidQuery (shape, syntax), bc:queryBind (binding, cycle), bc:notSelectQuery (an action query used as a source). */
const isQueryCheckError = (e: unknown): e is Error => e instanceof Error && /^bc:(invalidQuery|queryBind|notSelectQuery)(\||$)/.test(e.message);

function queryCreate(db: DatabaseSync, args: Record<string, unknown>): OpOutcome {
  const { name: rawName, sql, description } = args;
  if (typeof rawName !== 'string') return wrong('name', 'string', rawName);
  if (typeof sql !== 'string') return wrong('sql', 'string', sql);
  if (description !== undefined && typeof description !== 'string') return wrong('description', 'string', description);
  const name = rawName.normalize('NFC');
  const def = buildQueryDefinition(sql);
  if (isCrosstab(sql) || isActionDefinition(def)) return fail('queryNotSupported');
  try {
    checkQueryDefinition(db, name, def);
  } catch (e) {
    if (isQueryCheckError(e)) return { ok: false, code: bcCode(e.message), message: bcSentence(e.message), details: { query: name } };
    throw e;
  }
  const r = saveObject(db, 'query', name, def, null);
  if (!r.ok) return r.reason === 'nameExists' ? fail('objectExists', { kind: 'query', name }) : r.reason === 'nameInvalid' ? fail('objectNameInvalid', { kind: 'query', name }) : refuse(r.reason);
  if (description !== undefined) setObjectDescription(db, 'query', name, description);
  return { ok: true };
}

/** Adds an image of the shared gallery from a path: same checks as the application (signature, 1 MB), unique naming "name (2)". */
function resourceAdd(db: DatabaseSync, args: Record<string, unknown>): OpOutcome {
  const { file, name } = args;
  if (typeof file !== 'string') return wrong('file', 'string', file);
  if (name !== undefined && typeof name !== 'string') return wrong('name', 'string', name);
  let bytes: Uint8Array;
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return fail('notAFile', { file });
    if (st.size > PICTURE_MAX_BYTES) return fail('imageTooLarge', { file, max: PICTURE_MAX_BYTES });
    bytes = fs.readFileSync(file);
  } catch { return fail('cannotRead', { file }); }
  if (bytes.length > PICTURE_MAX_BYTES) return fail('imageTooLarge', { file, max: PICTURE_MAX_BYTES });
  const kind = sniffPicture(bytes);
  if (!kind) return fail('notAnImage', { file });
  try { addResource(db, name ?? resourceNameFromFile(path.basename(file)), pictureDataUrl(kind, bytes)); } catch (e) {
    if (e instanceof Error && e.message === 'bc:invalidName') return fail('objectNameInvalid', { kind: 'image', name: name ?? file });
    throw e;
  }
  return { ok: true };
}

export const OP_HANDLERS: Record<string, OpHandler> = { 'resource.add': resourceAdd, 'table.create': tableCreate, 'relation.create': relationCreate, 'query.create': queryCreate, 'form.create': formCreate, 'report.create': reportCreate, 'rows.insert': rowsInsert, ...MACRO_HANDLERS, ...MODULE_HANDLERS };
