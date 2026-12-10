import { findPythonFunction } from './ops-module';
import type { DatabaseSync } from 'node:sqlite';
import { sameName } from '../shared/field-types';
import { EVENTS, checkEventValue, readEvent } from '../shared/design/events';
import { flattenControls, type DesignDoc } from '../shared/design/model';
import { PROPERTY_CATALOG, type PropertyTarget } from '../shared/design/properties';
import { actionDef } from '../shared/macro/catalog';
import { parseMacroDef, submacroNames, validateMacro, type MacroItem } from '../shared/macro/model';
import { getObject, saveObject, setObjectDescription } from '../main/db/objects';
import { fail, refuse, type OpOutcome } from './errors';
import { nearest } from './keys';
import { shown } from './properties';
import { appText, t } from './messages';

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Paths of the actions outside the closed catalogue (validateMacro tolerates them: a newer BaseCraft may write them; the CLI does not). */
function unknownActions(items: unknown[], path: string, out: string[]): void {
  items.forEach((it, i) => {
    if (!isObject(it)) return;
    const p = `${path}[${i}]`;
    if (it.k === 'action' && typeof it.action === 'string' && !actionDef(it.action)) out.push(`${p}.action: ${appText('macro.unknownAction', { name: it.action })}`);
    if (Array.isArray(it.items)) unknownActions(it.items, `${p}.items`, out);
    if (Array.isArray(it.else)) unknownActions(it.else, `${p}.else`, out);
    if (Array.isArray(it.branches)) it.branches.forEach((b, j) => { if (isObject(b) && Array.isArray(b.items)) unknownActions(b.items, `${p}.branches[${j}].items`, out); });
  });
}

/** The keys of each kind of item, typed by the stored MacroItem: a key added to it does not compile until listed here. */
const ITEM_KEYS: { [K in MacroItem['k']]: readonly (keyof Extract<MacroItem, { k: K }>)[] } = {
  action: ['k', 'action', 'args'], comment: ['k', 'text'], group: ['k', 'name', 'items'], if: ['k', 'branches', 'else'], submacro: ['k', 'name', 'items'],
};
const BRANCH_KEYS = ['cond', 'items'];

/** The sentences for the unknown keys of the items (and of the arguments of a known action), with the nearest known one. */
function unknownItemKeys(items: unknown[], path: string, out: string[]): void {
  const bad = (key: string, known: readonly string[], where: string): void => {
    const suggestion = nearest(key, known);
    out.push(t(suggestion === undefined ? 'unknownKey' : 'unknownKeyNear', { key, where, ...(suggestion === undefined ? {} : { suggestion }) }));
  };
  items.forEach((it, i) => {
    if (!isObject(it)) return;
    const p = `${path}[${i}]`;
    const known = ITEM_KEYS[it.k as MacroItem['k']] as readonly string[] | undefined;
    if (!known) return;
    for (const k of Object.keys(it)) if (!known.includes(k)) bad(k, known, p);
    if (it.k === 'action' && isObject(it.args) && typeof it.action === 'string') {
      const def = actionDef(it.action);
      if (def) for (const k of Object.keys(it.args)) if (!def.args.some((a) => a.name === k)) bad(k, def.args.map((a) => a.name), `${p}.args (${it.action})`);
    }
    if (Array.isArray(it.items)) unknownItemKeys(it.items, `${p}.items`, out);
    if (Array.isArray(it.else)) unknownItemKeys(it.else, `${p}.else`, out);
    if (Array.isArray(it.branches)) it.branches.forEach((b, j) => {
      if (!isObject(b)) return;
      for (const k of Object.keys(b)) if (!BRANCH_KEYS.includes(k)) bad(k, BRANCH_KEYS, `${p}.branches[${j}]`);
      if (Array.isArray(b.items)) unknownItemKeys(b.items, `${p}.branches[${j}].items`, out);
    });
  });
}

/** The refusals for a macro definition, each prefixed with `prefix`; [] when valid. */
function macroProblems(def: unknown, prefix = ''): string[] {
  const issues = validateMacro(def);
  if (issues.length) return issues.map((i) => appText(`macro.issue.${i.code}`, { path: `${prefix}${i.path}` }));
  const out: string[] = [];
  unknownItemKeys((def as { items: unknown[] }).items, `${prefix}items`, out);
  unknownActions((def as { items: unknown[] }).items, `${prefix}items`, out);
  return out;
}

function macroCreate(db: DatabaseSync, args: Record<string, unknown>): OpOutcome {
  const { name: rawName, items, description } = args;
  if (typeof rawName !== 'string') return fail('wrongType', { where: 'operation', key: 'name', expected: 'string', value: shown(rawName) });
  if (description !== undefined && typeof description !== 'string') return fail('wrongType', { where: 'operation', key: 'description', expected: 'string', value: shown(description) });
  if (!Array.isArray(items)) return fail('wrongType', { where: 'operation', key: 'items', expected: 'array', value: shown(items) });
  const name = rawName.normalize('NFC');
  const def = { formatVersion: '1.0', items };
  const keyIssues: string[] = [];
  unknownItemKeys(items, 'items', keyIssues);
  if (keyIssues.length) return { ok: false, code: 'unknownKey', message: keyIssues.join('; ') };
  const problems = macroProblems(def);
  if (problems.length) return refuse(problems.join('; '), 'macro');
  const r = saveObject(db, 'macro', name, def, null);
  if (!r.ok) return r.reason === 'nameExists' ? fail('objectExists', { kind: 'macro', name }) : r.reason === 'nameInvalid' ? fail('objectNameInvalid', { kind: 'macro', name }) : refuse(r.reason);
  if (description !== undefined) setObjectDescription(db, 'macro', name, description);
  return { ok: true };
}

const KNOWN_PROPS = new Set(PROPERTY_CATALOG.map((d) => d.name));
const EVENT_LIKE = /^(On|Before|After)[A-Z]/;
const EVENT_DESCRIPTORS = PROPERTY_CATALOG.filter((d) => d.tab === 'event');

/** Refusals for the event properties of a props bag on `target` (a form, report, section kind or control kind) of an object of `kind`. */
function checkProps(db: DatabaseSync, kind: 'form' | 'report', target: PropertyTarget, props: Record<string, unknown>, path: string): string[] {
  const out: string[] = [];
  for (const [key, value] of Object.entries(props)) {
    const at = `${path}.${key}`;
    const d = EVENT_DESCRIPTORS.find((x) => x.name === key && (EVENTS as readonly string[]).includes(key));
    if (!d) { if (EVENT_LIKE.test(key) && !KNOWN_PROPS.has(key)) out.push(t('eventUnknown', { at, key })); continue; }
    if (!d.appliesTo.includes(target) || (d.objects && !d.objects.includes(kind))) { out.push(t('eventNotFor', { at, key, target, kind })); continue; }
    const b = readEvent(value);
    if (b.kind === 'none' || b.kind === 'procedure') continue;   // B6: [Event Procedure] runs the code-behind module's function, whenever it exists
    if (b.kind === 'python') { const f = findPythonFunction(db, b.name); if (!f.ok) out.push(`${at}: ${f.message}`); continue; }
    // readEvent reads an invalid embedded macro as 'other': give the validator's paths instead of a bare badEmbedded
    if (b.kind === 'other' && value !== null && typeof value === 'object' && 'embedded' in value) { out.push(...macroProblems((value as { embedded: unknown }).embedded, `${at}.embedded.`)); continue; }
    if (b.kind === 'other') { out.push(t('eventValue', { at, reason: checkEventValue(value) ?? 'badMacroName' })); continue; }
    if (b.kind === 'embedded') { out.push(...macroProblems(b.def, `${at}.embedded.`)); continue; }
    const [first, sub] = b.name.split('.');
    const m = getObject(db, 'macro', first);
    if (!m) { out.push(t('macroNotFound', { at, name: first! })); continue; }
    if (sub !== undefined && !submacroNames(parseMacroDef(m.definition)).some((n) => sameName(n, sub))) out.push(t('submacroNotFound', { at, name: b.name }));
  }
  return out;
}

/** Refusals for every event property of a design document (form or report), [] when valid. A macro, or the module of a Python function, must already exist: create it earlier in the script. */
export function checkEventBindings(db: DatabaseSync, kind: 'form' | 'report', doc: DesignDoc): string[] {
  const out = checkProps(db, kind, kind, doc.props, 'design.props');
  doc.sections.forEach((s, i) => {
    out.push(...checkProps(db, kind, s.kind, s.props, `design.sections[${i}].props`));
    for (const c of flattenControls(s.controls)) out.push(...checkProps(db, kind, c.kind, c.props, `control ${c.name}`));
  });
  return out;
}

export const MACRO_HANDLERS = { 'macro.create': macroCreate };
