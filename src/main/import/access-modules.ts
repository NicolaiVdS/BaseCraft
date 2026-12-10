// Access import (E5, VBA to Python): the VBA modules of an export folder, and the code of forms and reports, converted to BaseCraft Python
// modules (src/shared/vba); the original VBA stays in `ModuleDef.vba`. Nothing is ever run. A module the converter cannot handle is saved
// as comments (E5); a module that cannot be carried gives a line, never an error.
import type { DatabaseSync } from 'node:sqlite';
import type { ExportDesign, ExportModule } from '../../shared/access-export';
import type { ReportLine } from '../../shared/access-import';
import { convertAccessDesign } from '../../shared/access-design';
import { validateDesignDoc } from '../../shared/design/model';
import { sameName } from '../../shared/field-types';
import { uniqueName } from '../../shared/import-text';
import { codeBehindModule } from '../../shared/python/code-behind';
import type { ModuleDef } from '../../shared/python/module-def';
import { isModuleName, parseModuleDef } from '../../shared/python/module-def';
import { EVENTS, readEvent } from '../../shared/design/events';
import { parsePythonCall } from '../../shared/python/call-text';
import { codeEntry, codeKey, controlNames, standardEntry, type FormInfo } from '../../shared/vba/env';
import { convertVba, type VbaConverted, type VbaEnv } from '../../shared/vba/convert';
import { hasClassHeader } from '../../shared/vba/lexer';
import { commentName } from '../../shared/vba/safe-name';
import { codeBehindRefusal } from '../db/code-behind';
import { deleteObject, getObject, listObjects, saveObject } from '../db/objects';

type Named = { remote: string; name: string };
type Kind = 'module' | 'class' | 'form' | 'report';
export const vbaLines = (vba: string): string[] => vba.replace(/\0/g, '').replace(/\r\n|[\r\n\u2028\u2029\v\f\u0085]/g, '\n').replace(/\n$/, '').split('\n');

/** The VBA as a Python module: a header, then every VBA line as a comment (an empty line gives `#`); line ends are `\n`. */
export const vbaAsPython = (name: string, vba: string): string =>
  [`# VBA module "${commentName(name)}" imported from Access. Not converted: rewrite it in Python.`, ...vbaLines(vba).map((l) => (l === '' ? '#' : `# ${l}`))].join('\n');

/** A name BaseCraft's modules accept: what `isModuleName` refuses becomes `_`, a leading digit gets a leading `_`, a Python keyword a trailing `_`; then numbered when taken. */
export function pythonModuleName(name: string, taken: string[]): string {
  let n = name.replace(/[^\p{L}\p{N}_]/gu, '_');
  if (!/^[\p{L}_]/u.test(n)) n = `_${n}`;
  if (!isModuleName(n)) n += '_';
  return uniqueName([...n].slice(0, 64).join(''), taken);
}

/** Saves `def` as the module `name`; never throws, false when it cannot be saved or read back (a half-saved module is deleted). */
export function saveModuleDef(db: DatabaseSync, name: string, def: ModuleDef): boolean {
  try {
    if (saveObject(db, 'module', name, def, null).ok && getObject(db, 'module', name)) return true;
  } catch { /* undone below */ }
  try { deleteObject(db, 'module', name); } catch { /* nothing more to undo */ }
  return false;
}

/** The env of a whole import (pass 1, built before anything is saved). `forms`: per code-behind key, the controls and fields its code may name. */
export type VbaImportEnv = VbaEnv & { forms: Map<string, FormInfo>; broken?: boolean; lost?: boolean };
/** `lost`: an entry was forgotten after a module was converted (its save failed): settleVba converts the others again. */
/** No env could be built: the code of modules, forms and reports is still saved, as commented VBA (`moduleNotConverted`), the VBA kept. */
export const brokenEnv = (): VbaImportEnv => ({ modules: new Map(), forms: new Map(), objects: { tables: [], queries: [] }, broken: true });
/** The key of the code of a form or report in `VbaEnv.modules`: its module's name in Access. */
export { codeKey };

/** Pass 1 of the converter over the whole import: every module and code-behind parsed once, the Python name of each decided here (the rules
 *  the saves apply: pythonModuleName, codeBehindModule). `tables`: the import's tables (`fields`: from the export, `[]` when unread),
 *  `queries`: its queries, both by Access name (`remote`) and name here. */
export function buildVbaEnv(db: DatabaseSync, exp: { modules: ExportModule[]; designs: ExportDesign[]; tables: { remote: string; name: string; fields: string[] }[];
  queries: Named[] }): VbaImportEnv {
  // a table or query renamed by the import is left out: the VBA text names it as Access did
  const same = (x: Named): string[] => (sameName(x.remote, x.name) ? [x.name] : []);
  const env: VbaImportEnv = { modules: new Map(), forms: new Map(), objects: { tables: exp.tables.flatMap(same), queries: exp.queries.flatMap(same) } };
  const formTaken = { form: listObjects(db, 'form').map((o) => o.name), report: listObjects(db, 'report').map((o) => o.name) };
  const taken = listObjects(db, 'module').map((o) => o.name);
  const seen: ExportDesign[] = [];
  // the forms and reports first, as in the import: their modules are saved before the standard ones
  for (const d of exp.designs) {
    if (d.text === null || seen.some((x) => x.kind === d.kind && sameName(x.name, d.name))) continue;
    seen.push(d);
    try {
      const conv = convertAccessDesign(d.text, d.kind);
      if (validateDesignDoc(conv.doc).length) continue;
      const name = uniqueName(d.name, formTaken[d.kind]).normalize('NFC');
      formTaken[d.kind].push(name);
      if (conv.code === null) continue;
      const python = codeBehindModule(d.kind, name);
      if ([...python].length > 64 || codeBehindRefusal(db, d.kind, name) !== null || taken.some((x) => sameName(x, python))) continue;
      taken.push(python);
      const src = conv.recordSource.trim();
      const e = codeEntry(d.kind, python, conv.code, controlNames(conv.doc), exp.tables.find((t) => sameName(t.remote, src))?.fields ?? []);
      if (!e) continue;
      env.modules.set(codeKey(d.kind, d.name), e.entry);
      env.forms.set(codeKey(d.kind, d.name), e.form);
    } catch { /* this object has no code-behind entry */ }
  }
  const done: string[] = [];
  for (const m of exp.modules) {
    if (m.text === null || done.some((x) => sameName(x, m.name))) continue;
    done.push(m.name);
    const python = pythonModuleName(m.name, taken);
    taken.push(python);
    const entry = standardEntry(m.text, python); // one module that no pass reads leaves the others alone: no entry, converted without one
    if (entry) env.modules.set(m.name, entry);
  }
  return env;
}

/** The module to save for `text`: converted, or (the converter failed) E5's commented VBA, `converted` null. The original VBA is kept either way,
 *  with `\n` line ends; `source` is its name in Access. */
export function moduleDef(text: string, o: { kind: Kind; name: string; python: string; env: VbaEnv & { broken?: boolean } }): { def: ModuleDef; converted: VbaConverted | null } {
  let converted: VbaConverted | null = null;
  try { if (!o.env.broken) converted = convertVba(text, o); } catch { /* kept as comments */ }
  const vba = { text: text.replace(/\r\n|\r/g, '\n'), source: o.name };
  return { converted, def: { formatVersion: '1.0', source: converted ? converted.source : vbaAsPython(o.python, text), exports: converted ? converted.exports : [], vba } };
}

/** Saves the modules of an Access export in `db` as converted Python (`env`: from buildVbaEnv). Never throws for a module; never runs one. */
export function importModules(db: DatabaseSync, modules: ExportModule[], env: VbaImportEnv): { modules: Named[]; lines: ReportLine[] } {
  const seen: string[] = [];
  const out: Named[] = [];
  const report: ReportLine[] = [];
  for (const m of modules) {
    const skip = (reason: string): void => { report.push({ code: 'moduleSkipped', object: m.name, reason }); };
    const duplicate = seen.some((x) => sameName(x, m.name));
    seen.push(m.name);
    if (duplicate) { skip('duplicate'); continue; }
    if (m.text === null) { skip(m.reason ?? 'unreadable'); continue; }
    try {
      const e = env.modules.get(m.name); // no entry: the VBA did not parse, the converter keeps it as TODO comments
      const name = e?.python ?? pythonModuleName(m.name, listObjects(db, 'module').map((o) => o.name));
      const { def, converted } = moduleDef(m.text, { kind: e?.kind ?? (hasClassHeader(m.text) ? 'class' : 'module'), name: m.name, python: name, env });
      if (!saveModuleDef(db, name, def)) { env.modules.delete(m.name); env.lost = true; skip('notSaved'); continue; }
      out.push({ remote: m.name, name });
      const part = name.normalize('NFC') !== m.name.normalize('NFC') ? { part: m.name } : {};
      report.push(converted ? { code: 'moduleConverted', object: name, ...part, n: converted.lines, todo: converted.notes.length } : { code: 'moduleNotConverted', object: name });
    } catch { env.modules.delete(m.name); env.lost = true; skip('notSaved'); }
  }
  return { modules: out, lines: report };
}

const savedDef = (db: DatabaseSync, python: string): ModuleDef | null => {
  try { const o = getObject(db, 'module', python); return o ? parseModuleDef(o.definition) : null; } catch { return null; }
};

/** After every save: an env entry whose Python module is not in `db` is forgotten, and the saved modules (which may name it by `import`) are converted
 *  again without it (the call becomes a TODO). The count and TODO count of a report line of a module converted again are updated in `sinks`. */
export function settleVba(db: DatabaseSync, env: VbaImportEnv, sinks: ReportLine[][]): void {
  const gone = [...env.modules].filter(([, e]) => savedDef(db, e.python) === null).map(([key]) => key);
  if (!gone.length && !env.lost) return;
  for (const key of gone) { env.modules.delete(key); env.forms.delete(key); }
  for (const [key, e] of env.modules) {
    const def = savedDef(db, e.python);
    if (!def?.vba) continue;
    try {
      const again = moduleDef(def.vba.text, { kind: e.kind, name: key, python: e.python, env: { ...env, form: env.forms.get(key) } });
      if (!again.converted || again.def.source === def.source) continue;
      if (!saveObject(db, 'module', e.python, again.def, e.python).ok) continue;
      for (const l of sinks.flat()) if ((l.code === 'moduleConverted' && l.object === e.python) || (l.code === 'codeBehindConverted' && l.part === e.python)) Object.assign(l, { n: again.converted.lines, todo: again.converted.notes.length });
    } catch { /* the first conversion stays */ }
  }
}

/** The `=Fn()` events kept by the designs that name a function no saved standard module exports are dropped, with the line E4 gives. */
export function settleCalls(db: DatabaseSync, env: VbaImportEnv, designs: { kind: 'form' | 'report'; name: string }[]): ReportLine[] {
  const exported = new Set<string>();
  for (const e of env.modules.values()) if (e.kind === 'module') for (const x of savedDef(db, e.python)?.exports ?? []) exported.add(x.name);
  const lines: ReportLine[] = [];
  const walk = (o: unknown, drop: (k: string, v: string) => void): void => {
    if (Array.isArray(o)) { o.forEach((x) => walk(x, drop)); return; }
    if (o === null || typeof o !== 'object') return;
    const r = o as Record<string, unknown>;
    for (const [k, v] of Object.entries(r)) {
      if ((EVENTS as readonly string[]).includes(k) && typeof v === 'string' && v.startsWith('=') && readEvent(v).kind === 'python' && !exported.has(parsePythonCall(v)!.name)) {
        delete r[k]; drop(k, v);
      } else walk(v, drop);
    }
  };
  for (const { kind, name } of designs) {
    try {
      const o = getObject(db, kind, name);
      if (!o) continue;
      const doc = structuredClone(o.definition) as unknown;
      const mine: ReportLine[] = [];
      walk(doc, (_k, v) => mine.push({ code: 'designEventDropped', object: name, part: v.slice(0, 80), reason: 'expression' }));
      if (mine.length && saveObject(db, kind, name, doc, name).ok) lines.push(...mine);
    } catch { /* the object stays as saved */ }
  }
  return lines;
}
