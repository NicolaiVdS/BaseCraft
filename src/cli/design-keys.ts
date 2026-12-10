// The keys of a form or report document that the command line accepts, from what the designers use: the closed property catalogue
// (src/shared/design/properties) for the props of the document, a section and a control, the typed key Records of the model.
// An unknown key, or a property that does not apply to the target, is refused with the nearest known name.
import { CHART_SERIES_KEYS, CHART_VALUE_KEYS } from '../shared/chart/spec';
import { CONTROL_KEYS, DESIGN_DOC_KEYS, SECTION_KEYS, SECTION_KINDS, type ControlDef, type DesignDoc } from '../shared/design/model';
import { PROPERTY_CATALOG, type PropertyDescriptor, type PropertyTarget } from '../shared/design/properties';
import { fail, type OpOutcome } from './errors';
import { t } from './messages';
import { nearest, unknownKey } from './keys';
import { shown } from './properties';

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
type Kind = 'form' | 'report';

/** Stored keys the designers write that are not rows of the property sheet (the closed catalogue lists only those): a document's theme,
 *  layouts, report grouping and page setup, a control's conditional formats, its page in a tab control and its layout, the errors an
 *  author chose to ignore. A test scans the sources for any other `props.Name` of the application. */
export const EXTRA_PROPS: { doc: readonly string[]; section: readonly string[]; control: readonly string[] } = {
  doc: ['Theme', 'Layouts', 'IgnoreErrors', 'grouping', 'pageSetup', 'columns'], section: ['IgnoreErrors'], control: ['FormatConditions', 'PageIndex', 'PageProps', 'LayoutID', 'IgnoreErrors'],
};
const EVENT_LIKE = /^(On|Before|After)[A-Z]/;
const appliesTo = (d: PropertyDescriptor, target: PropertyTarget, kind: Kind): boolean => d.appliesTo.includes(target) && (!d.objects || d.objects.includes(kind));

/** The properties a target takes (form, report, a section kind, a control kind) in a form or a report. */
export const propertiesOf = (target: PropertyTarget, kind: Kind): PropertyDescriptor[] => PROPERTY_CATALOG.filter((d) => appliesTo(d, target, kind));

/** A value of the wrong stored type for what the property sheet edits: a yes/no, a number, one of a list. */
function valueProblem(d: PropertyDescriptor, v: unknown, where: string): OpOutcome | null {
  const wrong = (expected: string): OpOutcome => fail('wrongType', { where, key: d.name, expected, value: shown(v) });
  if (d.editor === 'bool') return typeof v === 'boolean' ? null : wrong('boolean');
  if (d.editor === 'number' || d.editor === 'twips') return typeof v === 'number' && Number.isFinite(v) ? null : wrong('number');
  if (d.editor === 'enum' && d.options) return d.options.includes(String(v)) && (typeof v === 'string' || typeof v === 'number') ? null : fail('notOneOf', { where, key: d.name, value: shown(v), list: d.options.join(', ') });
  return null;
}

/** The props of a document, a section or a control: every key a property of the catalogue that applies to `target`, with a value of its stored type. */
function checkProps(props: Record<string, unknown>, target: PropertyTarget, kind: Kind, where: string, warn: Warn, readBack: boolean): OpOutcome | null {
  for (const [key, value] of Object.entries(props)) {
    if (EVENT_LIKE.test(key)) continue; // the events have their own check (checkEventBindings), which also reads their values
    const named = PROPERTY_CATALOG.filter((d) => d.name === key);
    const level = target === kind ? 'doc' : (SECTION_KINDS as readonly string[]).includes(target) ? 'section' : 'control';
    if (EXTRA_PROPS[level].includes(key)) continue;
    if (named.length === 0) {
      const s = nearest(key, [...propertiesOf(target, kind).map((d) => d.name), ...EXTRA_PROPS[level]]);
      const unknown = fail(s === undefined ? 'unknownKey' : 'unknownKeyNear', { key, where, ...(s === undefined ? {} : { suggestion: s }) });
      if (readBack && !unknown.ok) { warn(unknown.message); continue; } // a stored definition: the application keeps the keys it does not know
      return unknown;
    }
    const d = named.find((x) => appliesTo(x, target, kind));
    // a property the catalogue has but not for this target: the application never writes it, an older script may have stored it, and it has no effect: accepted, with a warning
    if (!d) { warn(t('propNotForTarget', { key, where, target: target === kind ? kind : `${target} of a ${kind}` })); continue; }
    const p = target === 'chart' ? null : valueProblem(d, value, where); // a chart's props are read by chartIssue, which names the control
    if (p) return p;
  }
  return null;
}

type Warn = (message: string) => void;

function checkChart(c: ControlDef, where: string): OpOutcome | null {
  const p = c.props;
  const at = `${where}.props`;
  for (const [key, keys] of [['ChartValues', CHART_VALUE_KEYS], ['ChartSeries', CHART_SERIES_KEYS]] as const) {
    if (!Array.isArray(p[key])) continue;
    for (const [i, e] of (p[key] as unknown[]).entries()) {
      if (isObject(e)) { const b = unknownKey(e, Object.keys(keys), `${at}.${key}[${i}]`); if (b) return b; }
    }
  }
  if (isObject(p.ChartSource)) { const b = unknownKey(p.ChartSource, p.ChartSource.kind === 'sql' ? ['kind', 'sql'] : ['kind', 'name'], `${at}.ChartSource`); if (b) return b; }
  return null;
}

/** The refusal for the first unknown key or misplaced property of a document already read by validateDesignDoc, or null. */
export function checkDocKeys(doc: DesignDoc, kind: Kind, warn: Warn = () => {}, readBack = false): OpOutcome | null {
  const top = unknownKey(doc as unknown as Record<string, unknown>, Object.keys(DESIGN_DOC_KEYS), 'doc');
  if (top) return top;
  if (doc.recordSource) {
    const r = unknownKey(doc.recordSource as unknown as Record<string, unknown>, doc.recordSource.kind === 'sql' ? ['kind', 'sql'] : ['kind', 'name'], 'doc.recordSource');
    if (r) return r;
  }
  const dp = checkProps(doc.props, kind, kind, 'doc.props', warn, readBack);
  if (dp) return dp;
  for (const [i, s] of doc.sections.entries()) {
    const at = `doc.sections[${i}]`;
    const k = unknownKey(s as unknown as Record<string, unknown>, Object.keys(SECTION_KEYS), at) ?? checkProps(s.props, s.kind, kind, `${at}.props`, warn, readBack);
    if (k) return k;
    const control = (c: ControlDef, path: string): OpOutcome | null => {
      const w = `${path} "${c.name}"`;
      const e = unknownKey(c as unknown as Record<string, unknown>, Object.keys(CONTROL_KEYS), w) ?? checkProps(c.props, c.kind, kind, `${w}.props`, warn, readBack) ?? (c.kind === 'chart' ? checkChart(c, w) : null);
      if (e) return e;
      for (const [j, ch] of (c.children ?? []).entries()) { const x = control(ch, `${path}.children[${j}]`); if (x) return x; }
      return null;
    };
    for (const [j, c] of s.controls.entries()) { const x = control(c, `${at}.controls[${j}]`); if (x) return x; }
  }
  return null;
}
