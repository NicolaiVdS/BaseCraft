// Measure of the VBA converter on an Access export folder (resources/access-export.ps1): `npm run vba:measure -- <export folder>`.
// Prints totals only (counts, TODO reason codes): never a module, procedure, field or line of the folder. Local tool, not part of the app.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadPyodide } from 'pyodide';
import { convertAccessDesign } from '../src/shared/access-design';
import { registerFunctions, SYSTEM_DDL } from '../src/main/db/file-format';
import { readAccessExport, readExportDesigns, readExportModules, readExportQueries } from '../src/main/import/access-export';
import { buildVbaEnv, codeKey } from '../src/main/import/access-modules';
import { convertVba } from '../src/shared/vba/convert';
import { lexVba } from '../src/shared/vba/lexer';
import { parseVba } from '../src/shared/vba/parser';

/** VBA lines that carry code: not blank, not a comment, not the header Access writes. */
const codeLines = (vba: string): number => vba.split(/\r\n|\r|\n/).filter((l) => { const t = l.trim(); return t !== '' && !t.startsWith("'") && !/^(Rem\b|Attribute\b|VERSION\b|Option\b)/i.test(t); }).length;

export default async function main([arg]: string[]): Promise<number> {
  const folder = arg ? resolve(arg) : '';
  if (!folder) { console.error('usage: npm run vba:measure -- <export folder>'); return 2; }
  const db = new DatabaseSync(':memory:');
  registerFunctions(db);
  for (const ddl of SYSTEM_DDL) db.exec(ddl);
  const r = readAccessExport(folder, String(JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8').replace(/^﻿/, '')).source));
  if (!r.ok) { console.error('the folder is not a readable export'); return 1; }
  const modules = readExportModules(folder, r.export);
  const designs = readExportDesigns(folder, r.export);
  const queries = readExportQueries(folder, r.export).map((q) => ({ remote: q.name, name: q.name }));
  const tables = r.export.tables.map((t) => ({ remote: t.name, name: t.name, fields: t.fields.map((f) => f.name) }));
  const env = buildVbaEnv(db, { modules, designs, tables, queries });

  const inputs: { kind: 'module' | 'class' | 'form' | 'report'; name: string; text: string; form?: ReturnType<typeof env.forms.get> }[] = [];
  let withoutEntry = 0;
  for (const m of modules) {
    const e = env.modules.get(m.name);
    if (m.text !== null && e) inputs.push({ kind: e.kind, name: m.name, text: m.text });
    else if (m.text !== null) withoutEntry++;
  }
  for (const d of designs) {
    if (d.text === null) continue;
    let code: string | null = null;
    try { code = convertAccessDesign(d.text, d.kind).code; } catch { /* no code */ }
    const key = codeKey(d.kind, d.name);
    if (code !== null && env.modules.has(key)) inputs.push({ kind: d.kind, name: key, text: code, form: env.forms.get(key) });
    else if (code !== null) withoutEntry++;
  }

  const reasons = new Map<string, number>();
  const sources: string[] = [];
  let procedures = 0, commented = 0, vbaLines = 0, pyLines = 0, todo = 0;
  for (const i of inputs) {
    const c = convertVba(i.text, { kind: i.kind, name: i.name, env: { ...env, form: i.form } });
    sources.push(c.source);
    vbaLines += codeLines(i.text);
    pyLines += c.lines;
    todo += c.notes.length;
    for (const n of c.notes) reasons.set(n.reason, (reasons.get(n.reason) ?? 0) + 1);
    const procs = parseVba(lexVba(i.text), i.kind === 'module' ? 'module' : 'class').procs.filter((p) => !/^class_(initialize|terminate)$/i.test(p.name));
    procedures += procs.length;
    // approximate: a procedure with no `def` of its name (or get_/set_ of it) in the output is commented
    commented += procs.filter((p) => !new RegExp(`def\\s+(?:(?:get|set)_)?${p.name.replace(/\W/g, '.')}_?\\(`, 'i').test(c.source)).length;
  }

  const py = await loadPyodide();
  py.globals.set('sources', py.toPy(sources));
  const bad = py.runPython('import ast\nbad = []\nfor i, s in enumerate(sources):\n    try:\n        ast.parse(s)\n    except SyntaxError:\n        bad.append(i)\nbad').toJs() as number[];

  const sorted = [...reasons].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  console.log(`modules and code-behind converted: ${inputs.length} (${inputs.filter((i) => i.kind === 'form' || i.kind === 'report').length} code-behind, ${inputs.filter((i) => i.kind === 'class').length} class); without an env entry: ${withoutEntry}`);
  console.log(`procedures: ${procedures}; fully commented: ${commented}`);
  console.log(`VBA code lines: ${vbaLines}; Python lines: ${pyLines}`);
  console.log(`TODO: ${todo} (${vbaLines ? ((100 * todo) / vbaLines).toFixed(1) : '0'}% of the VBA code lines)`);
  for (const [reason, n] of sorted) console.log(`  ${reason}: ${n}`);
  console.log(`modules failing ast.parse: ${bad.length}${bad.length ? ` (positions ${bad.join(', ')})` : ''}`);
  return bad.length ? 1 : 0;
}
