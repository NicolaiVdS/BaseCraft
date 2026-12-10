// The properties of forms and controls that code can read and set while the form runs (a Python `me.list_rows = 5`, a macro's SetValue
// and SetProperty): one table, the macro engine and the Python host both read it. A name here must have a descriptor in the catalogue
// (properties.ts): its type, options and limits say what a value may be (checked by runtime-props.test.ts). What Access lets code change in
// every view is here; what it only lets the design change (Auto Resize, Fit To Screen, Pop Up, Modal…) is not.
import { descriptorFor, type PropertyDescriptor, type PropertyTarget } from './properties';

/** Form properties. */
export const RUNTIME_FORM_PROPS: readonly string[] = ['TimerInterval', 'KeyPreview', 'RecordsetType', 'FilterOnLoad', 'OrderByOnLoad'];
/** Control properties (per kind: the descriptor's `appliesTo`). */
export const RUNTIME_CONTROL_PROPS: readonly string[] = ['ListRows', 'ListWidth', 'AutoExpand', 'AutoTab', 'Style', 'MultiRow', 'TabFixedWidth', 'TabFixedHeight', 'MultiSelect'];

/** The key of the form's own properties in a form's run-time properties (control names are never empty). */
export const FORM_KEY = '';

const norm = (s: string): string => s.toLowerCase().replace(/[\s_]/g, '');
/** `list_rows`, `ListRows`, `List Rows` -> `ListRows`; undefined for a name that is not in the table. */
export function runtimeName(scope: 'form' | 'control', name: string): string | undefined {
  const n = norm(name);
  return (scope === 'form' ? RUNTIME_FORM_PROPS : RUNTIME_CONTROL_PROPS).find((x) => norm(x) === n);
}
export const runtimeDescriptor = (scope: 'form' | 'control', name: string, target: PropertyTarget): PropertyDescriptor | undefined =>
  descriptorFor(name, scope === 'form' ? 'form' : target);

const YES = new Set(['yes', 'true', 'vrai', 'oui', '-1', '1']), NO = new Set(['no', 'false', 'faux', 'non', '0']);
const bad = (v: unknown): never => { throw new Error(`bc:badValue||${String(v)}`); };

/** A value given by code as the property stores it (a bool, a whole number, an option of the list, a text); bc:badValue for the rest. */
export function runtimeValue(d: PropertyDescriptor, raw: unknown): unknown {
  const empty = raw === null || raw === undefined || raw === '';
  switch (d.editor) {
    case 'bool': {
      if (empty) return false;
      if (typeof raw === 'boolean') return raw;
      if (typeof raw === 'number') return raw !== 0;
      const k = String(raw).trim().toLowerCase();
      return YES.has(k) ? true : NO.has(k) ? false : bad(raw);
    }
    case 'number': case 'twips': {
      const n = empty ? 0 : typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
      if (!Number.isFinite(n) || (d.integer && !Number.isInteger(n))) return bad(raw);
      const v = d.editor === 'twips' ? Math.round(n) : n;
      if ((d.min !== undefined && v < d.min) || (d.max !== undefined && v > d.max) || (d.editor === 'twips' && v < 0)) return bad(raw);
      return v;
    }
    case 'enum': {
      const o = d.options ?? [];
      if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw < o.length) return o[raw];   // Access's integer: the option's position
      const k = String(raw ?? '').trim().toLowerCase();
      return o.find((x) => x.toLowerCase() === k) ?? (/^\d+$/.test(k) && Number(k) < o.length ? o[Number(k)] : bad(raw));
    }
    default: return empty ? '' : String(raw);
  }
}
