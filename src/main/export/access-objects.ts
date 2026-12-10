// Export to .accdb, P2 and P3: the forms, reports, macros and modules of a base as SaveAsText files for Application.LoadFromText.
// Reads the open base (a checked copy), writes `access/<kind>/<n>.txt` (UTF-16, as Access writes them) into the export folder.
import fs from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { designToAccessText } from '../../shared/access-write/design-text';
import { codeBehindVba, moduleVba, vbaFunctionIndex } from '../../shared/access-write/code-text';
import { macroRowsText } from '../../shared/access-write/macro-text';
import { designExpressions, macroExpressions, riskyFunctions } from '../../shared/access-write/risky';
import type { ExportReportLine, PlanCondition, PlanDocument } from '../../shared/access-write/model';
import { resolveColor } from '../../shared/design/colors';
import { validateDesignDoc, flattenControls, type DesignDoc } from '../../shared/design/model';
import type { Theme } from '../../shared/design/theme';
import { sameName } from '../../shared/field-types';
import { validateMacro, type MacroDef } from '../../shared/macro/model';
import { codeBehindModule, isCodeBehind } from '../../shared/python/code-behind';
import { parseModuleDef, type ModuleDef } from '../../shared/python/module-def';
import { printAccessSql } from '../../shared/query/print';
import { parseSql } from '../../shared/query/sql-parser';
import { getObject, listObjects } from '../db/objects';
import { getDataMacros, listTables } from '../db/schema';
import { dataFaultLine, dataMacrosFaults, withoutFaults } from '../../shared/macro/data-macro';
import { dataMacrosToXml } from '../../shared/macro/data-macro-xml';

export interface Documents { forms: PlanDocument[]; reports: PlanDocument[]; macros: PlanDocument[]; modules: PlanDocument[]; dataMacros: PlanDocument[] }

const bgr = (hex: string): number | undefined => {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  return m ? parseInt(m[1]!, 16) + parseInt(m[2]!, 16) * 256 + parseInt(m[3]!, 16) * 65536 : undefined;
};
/** UTF-16 with a byte order mark, as Access's own text files. */
const utf16 = (text: string): Buffer => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
const safe = <T>(f: () => T): T | null => { try { return f(); } catch { return null; } };

/** A report's group levels each have a key (the shared validation leaves `props` free: a template carries junk there). */
const groupingOk = (doc: DesignDoc): boolean => doc.props.grouping === undefined || (Array.isArray(doc.props.grouping) && doc.props.grouping.every((g: unknown) => typeof g === 'object' && g !== null && typeof (g as { expression?: unknown }).expression === 'string' && (g as { expression: string }).expression !== ''));

function sourceText(rs: DesignDoc['recordSource']): string | null {
  if (!rs) return null;
  if (rs.kind !== 'sql') return rs.name;
  try { return printAccessSql(parseSql(rs.sql)); } catch { return rs.sql; }
}

/** The names of the forms or reports a form holds as subforms (dependency order: those come first). */
const subSources = (doc: DesignDoc): string[] => doc.sections.flatMap((s) => flattenControls(s.controls)).flatMap((c) => (c.kind === 'subform' && typeof c.props.SourceObject === 'string' ? [c.props.SourceObject] : []));

export function writeDocuments(db: DatabaseSync, dir: string, theme: Theme, accessName: (n: string) => boolean, report: ExportReportLine[]): Documents {
  const out: Documents = { forms: [], reports: [], macros: [], modules: [], dataMacros: [] };
  const dirs = { forms: 'access/forms', reports: 'access/reports', macros: 'access/macros', modules: 'access/modules', datamacros: 'access/datamacros' };
  for (const d of Object.values(dirs)) fs.mkdirSync(join(dir, d), { recursive: true });
  const names = (kind: 'form' | 'report' | 'query'): string[] => listObjects(db, kind).map((o) => o.name);
  const forms = names('form'), reports = names('report'), queries = names('query'), tables = listTables(db).map((t) => t.name);
  const kindOf = (n: string): 'Form' | 'Report' | 'Query' | 'Table' | undefined => {
    const has = (l: string[]): boolean => l.some((x) => sameName(x, n));
    return has(forms) ? 'Form' : has(reports) ? 'Report' : has(queries) ? 'Query' : has(tables) ? 'Table' : undefined;
  };
  const moduleDefs = new Map<string, ModuleDef>();
  for (const o of listObjects(db, 'module')) { const m = safe(() => parseModuleDef(getObject(db, 'module', o.name)?.definition)); if (m) moduleDefs.set(o.name, m); }
  const vbaFunction = vbaFunctionIndex([...moduleDefs.values()]);
  let n = 0;
  const risky = (object: string, texts: string[]): void => { const f = riskyFunctions(texts); if (f.length) report.push({ code: 'expressionRisky', object, part: f.join(', ') }); };
  const put = (sub: keyof typeof dirs, text: string, ext = 'txt'): string => { const file = `${dirs[sub]}/${++n}.${ext}`; fs.writeFileSync(join(dir, file), utf16(text)); return file; };

  // modules (standard modules; the code of a form or report goes with it)
  const owners = new Set([...forms.map((f) => codeBehindModule('form', f)), ...reports.map((r) => codeBehindModule('report', r))]);
  for (const [name, def] of moduleDefs) {
    if (isCodeBehind(name)) { if (!owners.has(name)) report.push({ code: 'moduleNotExported', object: name, reason: 'orphan' }); continue; }
    if (!accessName(name)) { report.push({ code: 'moduleNotExported', object: name, reason: 'name' }); continue; }
    try {
      const v = moduleVba(name, def);
      out.modules.push({ name, file: put('modules', v.text) });
      report.push({ code: 'moduleExported', object: name });
      if (!v.original) report.push({ code: 'codeFromPython', object: name });
    } catch { report.push({ code: 'moduleNotExported', object: name, reason: 'unreadable' }); }
  }

  // macros
  for (const o of listObjects(db, 'macro')) {
    const def = safe(() => getObject(db, 'macro', o.name)?.definition as MacroDef);
    if (!accessName(o.name)) { report.push({ code: 'macroNotExported', object: o.name, reason: 'name' }); continue; }
    if (!def || validateMacro(def).length) { report.push({ code: 'macroNotExported', object: o.name, reason: 'unreadable' }); continue; }
    try {
      const r = macroRowsText(def, vbaFunction, o.name);
      out.macros.push({ name: o.name, file: put('macros', r.text) });
      report.push({ code: 'macroExported', object: o.name });
      for (const l of r.lines) report.push({ ...l, object: o.name });
      risky(o.name, macroExpressions(def));
    } catch { report.push({ code: 'macroNotExported', object: o.name, reason: 'unreadable' }); }
  }
  // the data macros of the tables (XML, as Access's SaveAsText writes them: LoadFromText acTableDataMacro reads them back)
  for (const t of tables) {
    const dm = safe(() => getDataMacros(db, t));
    if (!dm || (!Object.keys(dm.events ?? {}).length && !Object.keys(dm.named ?? {}).length)) continue;
    if (!accessName(t)) { report.push({ code: 'dataMacrosNotExported', object: t, part: '*', reason: 'name' }); continue; }
    // event by event: one the checks refuse is named in the report, the others of the table go
    const faults = dataMacrosFaults(dm), kept = withoutFaults(dm, faults);
    for (const x of faults) report.push({ code: 'dataMacrosNotExported', object: t, ...dataFaultLine(x) });
    if (!Object.keys(kept.events ?? {}).length && !Object.keys(kept.named ?? {}).length) continue;
    out.dataMacros.push({ name: t, file: put('datamacros', dataMacrosToXml(kept), 'xml') });
    report.push({ code: 'dataMacrosExported', object: t });
  }
  const exportedMacros = new Set(out.macros.map((m) => m.name.toLowerCase()));

  // forms and reports, a subform before the form that holds it
  for (const kind of ['form', 'report'] as const) {
    const docs = new Map<string, DesignDoc>();
    for (const name of kind === 'form' ? forms : reports) {
      if (!accessName(name)) { report.push({ code: kind === 'form' ? 'formNotExported' : 'reportNotExported', object: name, reason: 'name' }); continue; }
      const doc = safe(() => getObject(db, kind, name)?.definition as DesignDoc);
      if (!doc || validateDesignDoc(doc).length || !groupingOk(doc)) { report.push({ code: kind === 'form' ? 'formNotExported' : 'reportNotExported', object: name, reason: 'unreadable' }); continue; }
      docs.set(name, doc);
    }
    const order: string[] = [];
    const visit = (name: string, stack: Set<string>): void => {
      const key = [...docs.keys()].find((k) => sameName(k, name));
      if (!key || order.includes(key) || stack.has(key)) return;
      stack.add(key);
      for (const s of subSources(docs.get(key)!)) visit(s, stack);
      stack.delete(key); order.push(key);
    };
    for (const k of docs.keys()) visit(k, new Set());
    for (const name of order) {
      try {
      const doc = docs.get(name)!;
      const code = moduleDefs.get(codeBehindModule(kind, name));
      const ctx = { kind, name, theme, objectKind: (x: string) => kindOf(x), vbaFunction, macroExists: (x: string) => exportedMacros.has(x.toLowerCase()), codeIsVba: code?.vba !== undefined, hasCode: code !== undefined };
      const first = designToAccessText(doc, ctx, null, null);
      // the code-behind needs the procedures the events name: a second pass with the code, now known
      const withCode = code ? designToAccessText(doc, ctx, sourceText(doc.recordSource), codeBehindVba(name, code, first.procedures).text) : designToAccessText(doc, ctx, sourceText(doc.recordSource), null);
      const conditions = withCode.conditions.map((c) => ({
        control: c.control,
        rules: c.rules.filter((r) => kind === 'form' || r.op !== 'hasFocus').map((r): PlanCondition => ({ op: r.op, a: r.a, ...(r.b !== undefined ? { b: r.b } : {}), ...(r.enabled === false ? { disabled: true } : {}), ...(r.op === 'dataBar' ? { barShort: r.bar?.short === 'number' ? 1 : r.bar?.short === 'percent' ? 2 : 0, barLong: r.bar?.long === 'number' ? 1 : r.bar?.long === 'percent' ? 2 : 0, ...(r.bar?.only ? { barOnly: true } : {}) } : {}), ...(r.bold ? { bold: true } : {}), ...(r.italic ? { italic: true } : {}), ...(r.underline ? { underline: true } : {}),
          ...(r.fore ? { fore: bgr(resolveColor(r.fore, 'light', 'transparent', theme)) } : {}), ...(r.back ? { back: bgr(resolveColor(r.back, 'light', 'transparent', theme)) } : {}) })),
      }));
      const list = kind === 'form' ? out.forms : out.reports;
      const plain = code ? designToAccessText(doc, { ...ctx, hasCode: false }, sourceText(doc.recordSource), null).text : null;
      list.push({ name, file: put(kind === 'form' ? 'forms' : 'reports', withCode.text), ...(plain ? { fileNoCode: put(kind === 'form' ? 'forms' : 'reports', plain) } : {}), ...(conditions.length ? { conditions } : {}), ...(code ? { code: true } : {}) });
      report.push({ code: kind === 'form' ? 'formExported' : 'reportExported', object: name });
      for (const l of withCode.lines) report.push(l);
      if (code && !code.vba) report.push({ code: 'codeFromPython', object: name });
      risky(name, designExpressions(doc, sourceText(doc.recordSource)));
      } catch { report.push({ code: kind === 'form' ? 'formNotExported' : 'reportNotExported', object: name, reason: 'unreadable' }); }
    }
  }
  return out;
}
