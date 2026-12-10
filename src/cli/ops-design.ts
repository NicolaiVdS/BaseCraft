import type { DatabaseSync } from 'node:sqlite';
import type { LocaleInfo } from '../shared/locale-format';
import { sameName } from '../shared/field-types';
import type { RecordSourceRef, SourceInfo } from '../shared/record-source';
import { flattenControls, validateDesignDoc, type ControlDef, type ControlKind, type DesignDoc, type SectionKind } from '../shared/design/model';
import { isColorValue } from '../shared/design/colors';
import { autoForm, LABELS } from '../shared/design/auto-form';
import { instantReport } from '../shared/report/instant';
import { bareName } from '../shared/report/model';
import { AGGS, CHART_TYPES, CHART_MAX_AXIS, CHART_MAX_SERIES, CHART_MAX_VALUES, DASHES, DATE_GROUPS, GAPS, isLineWidth, LINE_WIDTH, readChartSpec, SERIES_TYPES } from '../shared/chart/spec';
import { chartFormatIssue } from '../shared/chart/option';
import { TRENDLINES } from '../shared/chart/trend';
import { getObject, listObjects, saveObject, setObjectDescription } from '../main/db/objects';
import { isTableName, tableDesign } from '../main/db/schema';
import { describeQuerySource } from '../main/query/source';
import { listResources } from '../main/db/resources';
import { usedResourceNames } from '../shared/pictures';
import { checkDesign } from '../shared/design/error-check';
import { parseCanonical } from '../shared/expr/parser';
import { setUserFunctions, withUserFunctions } from '../shared/expr/user-functions';
import { ExprSyntaxError } from '../shared/expr/ast';
import { checkDocKeys } from './design-keys';
import { fail, refuse, type OpOutcome } from './errors';
import { unknownKey } from './keys';
import { bcCode, bcSentence, exprReason } from './messages';
import { checkEventBindings } from './ops-macro';
import type { OpContext } from './ops';
import { shown } from './properties';

type Kind = 'form' | 'report';
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export { LABELS };

const SECTIONS: Record<Kind, readonly SectionKind[]> = { form: ['formHeader', 'detail', 'formFooter'],
  report: ['reportHeader', 'pageHeader', 'groupHeader', 'detail', 'groupFooter', 'pageFooter', 'reportFooter'] };

/** Errors describeQuerySource throws by design: syntax, binding, an action query as a source, a missing table or query it names. */
const isSourceError = (e: unknown): e is Error => e instanceof Error && /^bc:(invalidQuery|queryBind|notSelectQuery|notFound)(\||$)/.test(e.message);

function readRef(v: unknown): RecordSourceRef | string {
  if (isObject(v) && (v.kind === 'table' || v.kind === 'query') && typeof v.name === 'string') return { kind: v.kind, name: v.name };
  if (isObject(v) && v.kind === 'sql' && typeof v.sql === 'string') return { kind: 'sql', sql: v.sql };
  return '"recordSource" must be { kind: "table"|"query", name } or { kind: "sql", sql }';
}

/** The fields of a record source, or the refusal message. A table is described from its design, as the application does (describeQuerySource takes queries and SQL only). */
function describe(db: DatabaseSync, ref: RecordSourceRef, info: LocaleInfo): { ref: RecordSourceRef; info: SourceInfo } | Extract<OpOutcome, { ok: false }> {
  const missing = (name: string) => fail('recordSourceNotFound', { name }) as Extract<OpOutcome, { ok: false }>;
  if (ref.kind === 'table') {
    if (!isTableName(db, ref.name)) return missing(ref.name);
    const d = tableDesign(db, ref.name);
    return { ref: { kind: 'table', name: d.name }, info: { fields: d.fields.map((x) => ({ name: x.name, type: x.props.type, props: x.props, origin: { table: d.name, field: x.name } })), updatable: true, keyTable: d.name, parameters: [] } };
  }
  if (ref.kind === 'query') {
    const o = getObject(db, 'query', ref.name);
    if (!o) return missing(ref.name);
    ref = { kind: 'query', name: o.name };
  }
  try {
    return { ref, info: describeQuerySource(db, ref, info) };
  } catch (e) {
    if (isSourceError(e)) return { ok: false, code: bcCode(e.message), message: bcSentence(e.message) };
    throw e;
  }
}

/** Why a chart control is refused (raw props, stricter than readChartSpec's tolerant read), or null. `docFields`: the document's own record source. */
function chartIssue(db: DatabaseSync, c: ControlDef, docFields: SourceInfo['fields'], info: LocaleInfo): OpOutcome | null {
  const p = c.props;
  const where = `control ${c.name}`;
  const oneOf = (key: string, v: unknown, list: readonly unknown[]): OpOutcome => fail('notOneOf', { where, key, value: shown(v), list: list.join(', ') });
  const type = (key: string, expected: string, v: unknown): OpOutcome => fail('wrongType', { where, key, expected, value: shown(v) });
  const many = (key: string, count: number, max: number): OpOutcome => fail('chartTooMany', { where, key, count, max });
  if (p.ChartType !== undefined && !(CHART_TYPES as readonly unknown[]).includes(p.ChartType)) return oneOf('ChartType', p.ChartType, CHART_TYPES);
  if (p.ChartValues !== undefined && !Array.isArray(p.ChartValues)) return type('ChartValues', 'array', p.ChartValues);
  const raw = (p.ChartValues ?? []) as unknown[];
  if (raw.length > CHART_MAX_VALUES) return many('ChartValues', raw.length, CHART_MAX_VALUES);
  for (const [i, v] of raw.entries()) {
    if (!isObject(v) || typeof v.field !== 'string' || v.field.trim() === '') return fail('chartNeedsField', { where, path: `ChartValues[${i}]` });
    if (v.agg !== undefined && !(AGGS as readonly unknown[]).includes(v.agg)) return oneOf(`ChartValues[${i}].agg`, v.agg, AGGS);
  }
  if (p.ChartSeries !== undefined) {
    if (!Array.isArray(p.ChartSeries)) return type('ChartSeries', 'array', p.ChartSeries);
    if (p.ChartSeries.length > CHART_MAX_SERIES) return many('ChartSeries', p.ChartSeries.length, CHART_MAX_SERIES);
    for (const [i, s] of (p.ChartSeries as unknown[]).entries()) {
      const at = (k: string) => `ChartSeries[${i}].${k}`;
      if (!isObject(s) || typeof s.field !== 'string' || !raw.some((v) => isObject(v) && typeof v.field === 'string' && sameName(v.field, s.field as string))) return fail('chartSeriesField', { where, path: `ChartSeries[${i}]` });
      if (s.type !== undefined && !(SERIES_TYPES as readonly unknown[]).includes(s.type)) return oneOf(at('type'), s.type, SERIES_TYPES);
      for (const k of ['secondary', 'dataLabels', 'marker'] as const) if (s[k] !== undefined && typeof s[k] !== 'boolean') return type(at(k), 'boolean', s[k]);
      for (const k of ['name', 'trendlineName'] as const) if (s[k] !== undefined && typeof s[k] !== 'string') return type(at(k), 'string', s[k]);
      for (const k of ['color', 'borderColor'] as const) if (s[k] !== undefined && !isColorValue(s[k])) return type(at(k), 'color', s[k]);
      if (s.lineWidth !== undefined && !isLineWidth(s.lineWidth)) return type(at('lineWidth'), 'lineWidth', s.lineWidth);
      for (const [k, list] of [['trendline', TRENDLINES], ['dash', DASHES], ['gap', GAPS]] as const) {
        if (s[k] !== undefined && !(list as readonly unknown[]).includes(s[k])) return oneOf(at(k), s[k], list);
      }
    }
  }
  const fmtIssue = chartFormatIssue(p); // the application's own text (English): shared with the property sheet
  if (fmtIssue) return fail('chartFormat', { where, reason: fmtIssue });
  if (p.ChartAxis !== undefined && (!Array.isArray(p.ChartAxis) || p.ChartAxis.some((a) => typeof a !== 'string'))) return type('ChartAxis', 'stringArray', p.ChartAxis);
  if (Array.isArray(p.ChartAxis)) {
    if (p.ChartAxis.length > CHART_MAX_AXIS) return many('ChartAxis', p.ChartAxis.length, CHART_MAX_AXIS);
    if (p.ChartAxis.some((a) => (a as string).trim() === '')) return fail('chartEmptyName', { where, key: 'ChartAxis' });
  }
  if (p.ChartDateGroup !== undefined && !(DATE_GROUPS as readonly unknown[]).includes(p.ChartDateGroup)) return oneOf('ChartDateGroup', p.ChartDateGroup, DATE_GROUPS);
  if (p.ChartLegend !== undefined && typeof p.ChartLegend !== 'string') return type('ChartLegend', 'string', p.ChartLegend);
  let fields = docFields;
  if (p.ChartSource !== undefined) {
    const ref = readRef(p.ChartSource);
    if (typeof ref === 'string') return type('ChartSource', 'recordSource', p.ChartSource);
    const d = describe(db, ref, info);
    if ('ok' in d) return d;
    fields = d.info.fields;
  }
  const s = readChartSpec(p);
  const missing = [...s.axis, ...(s.legend ? [s.legend] : []), ...s.values.map((v) => v.field)].find((f) => !fields.some((x) => sameName(x.name, f)));
  return missing === undefined ? null : fail('chartFieldNotInSource', { where, field: missing });
}

/** The expressions of a control, checked as the designers' error checking does (unknown field, expression that does not read), with the Python functions of the base's modules known. */
function expressionProblem(db: DatabaseSync, design: DesignDoc, kind: Kind, fields: SourceInfo['fields']): OpOutcome | null {
  const functions: string[] = [];
  for (const { name } of listObjects(db, 'module')) {
    const exports = (getObject(db, 'module', name)?.definition as { exports?: { name?: unknown }[] } | null)?.exports;
    if (Array.isArray(exports)) for (const e of exports) if (typeof e?.name === 'string') functions.push(e.name);
  }
  setUserFunctions(functions);
  try {
    const issue = checkDesign(design, kind, fields.map((f) => f.name), { property: true, report: false, unassociated: false, newLabel: false, shortcut: false })
      .find((i) => i.check === 'property' && i.control !== null);
    if (!issue) return null;
    const control = issue.control!;
    if (issue.code === 'unknownField') return fail('controlFieldUnknown', { control, field: issue.detail ?? '' });
    if (issue.code === 'invalidExpression') {
      const text = flattenControls(design.sections.flatMap((s) => s.controls)).find((c) => c.name === control)?.props.ControlSource;
      let reason = '';
      if (typeof text === 'string') try { parseCanonical(text.slice(1), { functions: withUserFunctions() }); } catch (e) { if (e instanceof ExprSyntaxError) reason = exprReason(e.code, e.fn); }
      return fail('controlExpressionInvalid', { control, expression: issue.detail ?? '', reason });
    }
    return fail('controlIssue', { control, code: issue.code, detail: issue.detail ?? '' });
  } finally { setUserFunctions([]); }
}

function create(kind: Kind, db: DatabaseSync, args: Record<string, unknown>, info: LocaleInfo, ctx?: OpContext): OpOutcome {
  const { name: rawName, layout, doc, recordSource, description, lang = 'en', readBack = false } = args;
  if (typeof readBack !== 'boolean') return fail('wrongType', { where: 'operation', key: 'readBack', expected: 'boolean', value: shown(readBack) });
  if (typeof rawName !== 'string') return fail('wrongType', { where: 'operation', key: 'name', expected: 'string', value: shown(rawName) });
  if (description !== undefined && typeof description !== 'string') return fail('wrongType', { where: 'operation', key: 'description', expected: 'string', value: shown(description) });
  if (layout !== 'auto' && layout !== 'doc') return fail('notOneOf', { where: 'operation', key: 'layout', value: shown(layout), list: 'auto, doc' });
  if (kind === 'report' && lang !== 'fr' && lang !== 'en') return fail('notOneOf', { where: 'operation', key: 'lang', value: shown(lang), list: 'fr, en' });
  const name = rawName.normalize('NFC');
  let design: DesignDoc;
  if (layout === 'auto') {
    if (doc !== undefined) return fail('docOnlyWithDoc');
    if (recordSource === undefined) return fail('recordSourceRequired');
    const ref = readRef(recordSource);
    if (typeof ref === 'string') return fail('recordSourceShape');
    if (isObject(recordSource)) { const b = unknownKey(recordSource, ref.kind === 'sql' ? ['kind', 'sql'] : ['kind', 'name'], 'recordSource'); if (b) return b; }
    const d = describe(db, ref, info);
    if ('ok' in d) return d;
    const title = d.ref.kind === 'sql' ? name : d.ref.name;
    design = kind === 'form' ? autoForm(d.ref, title, d.info, LABELS) : instantReport({ ...d.ref, name: title }, d.info, { lang: lang as 'fr' | 'en' });
  } else {
    if (recordSource !== undefined) return fail('recordSourceInDoc');
    if (doc === undefined) return fail('docRequired');
    const errors = validateDesignDoc(doc);
    if (errors.length) return fail('designShape', { paths: errors.join(', ') });
    design = doc as DesignDoc;
    const wrong = design.sections.findIndex((s) => !SECTIONS[kind].includes(s.kind));
    if (wrong >= 0) return fail('sectionNotFor', { path: `doc.sections[${wrong}].kind`, section: design.sections[wrong].kind, kind });
    const keyRefusal = checkDocKeys(design, kind, (m) => ctx?.warn(m), readBack);
    if (keyRefusal) return keyRefusal;
    let fields: SourceInfo['fields'] = [];
    if (design.recordSource) {
      const d = describe(db, design.recordSource, info);
      if ('ok' in d) return d;
      fields = d.info.fields;
    }
    const gallery = listResources(db).map((r) => r.name);
    const absent = usedResourceNames(design).find((n) => !gallery.includes(n));
    if (absent !== undefined) return fail('pictureNotInGallery', { name: absent });
    for (const c of design.sections.flatMap((s) => flattenControls(s.controls))) {
      if (c.kind === 'chart') {
        const issue = chartIssue(db, c, fields, info);
        if (issue !== null) return issue;
        continue;
      }
      const src = c.props.ControlSource;
      if (src === undefined || src === '') continue;
      if (typeof src !== 'string') return fail('wrongType', { where: `control "${c.name}"`, key: 'ControlSource', expected: 'string', value: shown(src) });
      if (src.startsWith('=')) continue; // an expression, not checked here
      const field = kind === 'report' ? bareName(src) : src; // a report also takes [Field]
      if (!fields.some((f) => sameName(f.name, field))) return fail('controlSourceUnknown', { control: c.name, source: src });
    }
    const problem = expressionProblem(db, design, kind, fields);
    if (problem) return problem;
    const events = checkEventBindings(db, kind, design);
    if (events.length) return refuse(events.join('; '), 'event');
  }
  const r = saveObject(db, kind, name, design, null);
  if (!r.ok) return r.reason === 'nameExists' ? fail('objectExists', { kind, name }) : r.reason === 'nameInvalid' ? fail('objectNameInvalid', { kind, name }) : refuse(r.reason);
  if (description !== undefined) setObjectDescription(db, kind, name, description);
  return { ok: true };
}

export const formCreate = (db: DatabaseSync, args: Record<string, unknown>, info: LocaleInfo, ctx?: OpContext): OpOutcome => create('form', db, args, info, ctx);
export const reportCreate = (db: DatabaseSync, args: Record<string, unknown>, info: LocaleInfo, ctx?: OpContext): OpOutcome => create('report', db, args, info, ctx);

/** Every chart control of every form and report, nested ones included (for `basecraft-cli charts FILE`). */
export function listCharts(db: DatabaseSync): { object: { kind: Kind; name: string }; control: string; type: string; source: RecordSourceRef | null }[] {
  return (['form', 'report'] as const).flatMap((kind) => listObjects(db, kind).flatMap((o) => {
    try {
      const doc = getObject(db, kind, o.name)?.definition;
      if (!isObject(doc) || !Array.isArray(doc.sections)) return [];
      return (doc.sections as { controls?: ControlDef[] }[]).flatMap((s) => flattenControls(s.controls ?? [])).filter((c) => isObject(c) && c.kind === 'chart').map((c) => {
        const spec = readChartSpec(c.props);
        return { object: { kind, name: o.name }, control: c.name, type: spec.type, source: spec.source };
      });
    } catch { return []; } // objet abîmé à la main : ignoré, la liste continue
  }));
}
