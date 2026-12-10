// Access import (E4): the forms and reports of an export folder, saved as BaseCraft forms and reports with report lines.
// The import never runs a form or a report. An object that cannot be imported gives a line, never an error.
import type { DatabaseSync } from 'node:sqlite';
import type { ExportDesign } from '../../shared/access-export';
import type { MultiTable, ReportLine } from '../../shared/access-import';
import { convertAccessDesign, type ConvertedDesign } from '../../shared/access-design';
import type { AccessTheme } from '../../shared/access-theme';
import { rewriteSql } from '../../shared/autocorrect/sql';
import { flattenControls, validateDesignDoc } from '../../shared/design/model';
import { lookupProps } from '../../shared/design/field-controls';
import { listMatchesField } from '../../shared/design/inherit-list';
import { foldName, isValidObjectName, lookupOf, sameName, type LookupProps } from '../../shared/field-types';
import { uniqueName } from '../../shared/import-text';
import { bindQuery, QueryBindError } from '../../shared/query/bind';
import { parseSql } from '../../shared/query/sql-parser';
import type { RecordSourceRef } from '../../shared/record-source';
import { deleteObject, getObject, listObjects, saveObject } from '../db/objects';
import { codeBehindRefusal } from '../db/code-behind';
import { isTableName, tableDesign } from '../db/schema';
import { describeQuerySource } from '../query/source';
import { localeInfo } from '../../shared/locale-format';
import { LABELS } from '../../shared/design/auto-form';
import { wizardForm } from '../../shared/design/wizard-form';
import type { SourceInfo } from '../../shared/record-source';
import { codeBehindModule } from '../../shared/python/code-behind';
import type { QueryCatalog } from '../../shared/query/bind';
import { macroLines } from './access-macros';
import { renameContext } from './access-queries';
import { pyIdent } from '../../shared/vba/symbols';
import { codeKey, moduleDef, saveModuleDef, type VbaImportEnv } from './access-modules';

type Kind = 'form' | 'report';
type Named = { remote: string; name: string };
const IMPORTED = { form: 'formImported', report: 'reportImported' } as const;
const NOTE_CODE = { controlReplaced: 'designControlReplaced', eventDropped: 'designEventDropped', expressionKept: 'designExpressionKept',
  sectionDropped: 'designSectionDropped', controlRenamed: 'designControlRenamed', pageDefault: 'designPageDefault', eventProcedure: 'designEventProcedure', pivotChart: 'designPivotChart', modernChart: 'designModernChart', pivotChartNotRead: 'designPivotChartNotRead', pivotTable: 'designPivotTable', pivotHidden: 'designPivotHidden' } as const;   // macroNote: macroLines

/** Saves the forms and reports of an Access export in `db` and says what became of each. Never throws for an object; never runs one.
 *  `tables`, `queries`: what this import brought ({ remote: name in Access, name: name in BaseCraft }).
 *  `vba`: the env of the import (buildVbaEnv): the code of a form or report is converted and saved as the Python module `Form_<Name>` / `Report_<Name>`,
 *  its `[Event Procedure]` events stay, and an `=Fn()` event stays when Fn is a public of a standard module of the import. */
export function importDesigns(db: DatabaseSync, designs: ExportDesign[], known: { tables: Named[]; queries: Named[] }, catalog?: QueryCatalog, opts?: { vba?: VbaImportEnv; theme?: AccessTheme | null; /** the tables this import made of multivalued fields */ multi?: MultiTable[]; /** the multivalued fields that became no table (left out, named in the report) */ multiLeft?: string[] }):
  { forms: Named[]; reports: Named[]; lines: ReportLine[] } {
  const vba = opts?.vba;
  const keepCall = vba ? (fn: string) => [...vba.modules.values()].some((m) => m.kind === 'module' && m.publics.some((p) => pyIdent(p) === fn)) : undefined;
  const taken: Record<Kind, string[]> = { form: listObjects(db, 'form').map((o) => o.name), report: listObjects(db, 'report').map((o) => o.name) };
  const seen: Record<Kind, string[]> = { form: [], report: [] };
  /** The code of this object is not carried (skipped object, refused name, failed save): nothing may name its module. */
  const forget = (kind: Kind, remote: string): void => { vba?.modules.delete(codeKey(kind, remote)); vba?.forms.delete(codeKey(kind, remote)); };
  const lines: ReportLine[][] = designs.map(() => []);
  const saved: { i: number; kind: Kind; remote: string; name: string; conv: ConvertedDesign; module?: string; refused?: boolean; tooLong?: boolean }[] = [];
  // 1 and 2: names, then every object saved before any source is resolved (a subform may point at a later form)
  designs.forEach((d, i) => {
    const skip = (reason: string): void => { forget(d.kind, d.name); lines[i] = [{ code: 'designSkipped', object: d.name, reason }]; };
    const duplicate = seen[d.kind].some((x) => sameName(x, d.name));
    seen[d.kind].push(d.name);
    if (duplicate) { lines[i] = [{ code: 'designSkipped', object: d.name, reason: 'duplicate' }]; return; } // the first one's code is not its
    if (d.text === null) return skip(d.reason ?? 'unreadable');
    let name: string | null = null;
    try {
      let conv = convertAccessDesign(d.text, d.kind, { keepCall, theme: opts?.theme });
      if (validateDesignDoc(conv.doc).length) return skip('notRead');
      name = uniqueName(d.name, taken[d.kind]).normalize('NFC');
      let module: string | undefined;
      let refused = false;
      let tooLong = false;
      if (vba && conv.code !== null) { // the module of the code: refused when another form or report, or another module, has that name
        const m = codeBehindModule(d.kind, name);
        tooLong = [...m].length > 64;
        refused = tooLong || codeBehindRefusal(db, d.kind, name) !== null || listObjects(db, 'module').some((x) => sameName(x.name, m));
        if (!refused) { module = m; conv = convertAccessDesign(d.text, d.kind, { keepProcedures: true, keepCall, theme: opts?.theme }); }
      }
      if (vba && conv.code !== null) { // the one place that decides the module's name: the env follows it
        const e = vba.modules.get(codeKey(d.kind, d.name));
        if (refused) forget(d.kind, d.name); else if (e) e.python = module!;
      }
      if (!saveObject(db, d.kind, name, conv.doc, null).ok) { name = null; return skip('nameInvalid'); }
      if (!getObject(db, d.kind, name)) throw new Error('unreadable'); // saved but not readable back (over the size limit)
      taken[d.kind].push(name);
      saved.push({ i, kind: d.kind, remote: d.name, name, conv, ...(module !== undefined ? { module } : {}), ...(refused ? { refused } : {}), ...(tooLong ? { tooLong } : {}) });
    } catch {
      if (name !== null) try { deleteObject(db, d.kind, name); } catch { /* nothing more to undo */ }
      skip('notRead');
    }
  });

  // 3 to 5: what the sources of each object mean here
  const { changes, renames, old, lenient } = renameContext(db, known.tables, known.queries, catalog);
  const access: typeof lenient = { // the objects of this import, by their Access names
    table: (n) => (known.tables.some((t) => sameName(t.remote, n)) ? old.table(n) : null),
    query: (n) => (known.queries.some((q) => sameName(q.remote, n)) ? old.query(n) : null),
  };
  /** A source as Access wrote it: `ref` and `out` (the text as it stands here), `missing`: sources this import did not bring; `bad`: not understood. */
  const resolve = (text: string): { ref: RecordSourceRef | null; out: string; missing: string[]; bad: boolean } => {
    const t = text.trim();
    if (!t) return { ref: null, out: text, missing: [], bad: false };
    const table = known.tables.find((x) => sameName(x.remote, t));
    if (table) return { ref: { kind: 'table', name: table.name }, out: table.name, missing: [], bad: false };
    const query = known.queries.find((x) => sameName(x.remote, t));
    if (query) return { ref: { kind: 'query', name: query.name }, out: query.name, missing: [], bad: false };
    let parsed;
    try { parsed = parseSql(t); } catch { /* a name, or text BaseCraft's SQL does not read */ }
    if (parsed && !['insert', 'update', 'delete'].includes(parsed.body.k)) { // an action query gives no records
      let sql = t;
      try { sql = (changes.length ? rewriteSql(t, lenient, renames) : null) ?? t; } catch { /* kept as written */ }
      let missing: string[] = [];
      try { bindQuery(parsed, access); } catch (e) { if (e instanceof QueryBindError && e.code === 'unknownSource') missing = [e.detail]; }
      return { ref: { kind: 'sql', sql: sql.trim() }, out: sql, missing, bad: false };
    }
    // a name: one name BaseCraft could hold (one pair of brackets removed). A table or query of the target of that name is that name, whatever
    // its words; otherwise (ponytail: heuristic) text with an SQL word in it is not a name
    const bare = /^\[[^\]]*\]$/.test(t) ? t.slice(1, -1) : t;
    if (!isValidObjectName(bare)) return { ref: null, out: text, missing: [], bad: true };
    const here = getObject(db, 'query', bare) ? 'query' : isTableName(db, bare) ? 'table' : null;
    if (!here && /\b(SELECT|TRANSFORM|PARAMETERS|DELETE|UPDATE|INSERT|FROM|WHERE|UNION)\b/i.test(bare)) return { ref: null, out: text, missing: [], bad: true };
    return { ref: { kind: here ?? 'table', name: bare }, out: text, missing: [bare], bad: false };
  };
  /** A subform that shows a table or query directly (`Table.X`) is a datasheet in Access: its own datasheet form here, one per source. Null: not made. */
  const sheets = new Map<string, string>();
  const holders = new Map<string, Set<number>>(); // made form -> the objects (indexes) pointing at it: one that fails leaves no orphan
  const datasheetFor = (source: string, holder: number): string | null => {
    const r = resolve(source);
    if (!r.ref || r.ref.kind === 'sql' || r.missing.length || r.bad) return null;
    const ref = r.ref, key = `${ref.kind}:${foldName(ref.name)}`;
    if (sheets.has(key)) { holders.get(sheets.get(key)!)!.add(holder); return sheets.get(key)!; }
    try {
      const info: SourceInfo = ref.kind === 'table'
        ? (() => { const d = tableDesign(db, ref.name); return { fields: d.fields.map((f) => ({ name: f.name, type: f.props.type, props: f.props, origin: { table: d.name, field: f.name } })), updatable: true, keyTable: d.name, parameters: [] }; })()
        : describeQuerySource(db, ref, localeInfo('en-US'));
      if (info.parameters.length) return null; // a parameter query would ask for its values at opening
      const name = uniqueName(`${ref.name} subform`, taken.form).normalize('NFC');
      const doc = wizardForm(ref, ref.name, info, LABELS, 'datasheet');
      if (!isValidObjectName(name) || validateDesignDoc(doc).length || !saveObject(db, 'form', name, doc, null).ok) return null;
      taken.form.push(name);
      sheets.set(key, name);
      holders.set(name, new Set([holder]));
      return name;
    } catch { return null; }
  };
  /** The field names a chart can read in a source of this import; null when it cannot be described or asks for parameters. */
  const pivotSourceFields = (ref: RecordSourceRef): string[] | null => {
    try {
      if (ref.kind === 'table') return tableDesign(db, ref.name).fields.map((f) => f.name);
      const info = describeQuerySource(db, ref, localeInfo('en-US'));
      return info.parameters.length ? null : info.fields.map((f) => f.name);
    } catch { return null; }
  };
  /** A column of the query `ref` that is a multivalued field (the query shows it as Access does): the control reads its values by the record's key, as for a table. */
  const multiColumn = (ref: RecordSourceRef, field: string): boolean => {
    try { return ref.kind === 'query' && describeQuerySource(db, ref, localeInfo('en-US')).fields.some((f) => sameName(f.name, field) && f.multi !== undefined); } catch { return false; }
  };
  /** The names of the Attachment fields a source gives here (empty when it cannot be described). */
  const attachmentFields = (ref: RecordSourceRef): string[] => {
    try {
      if (ref.kind === 'table') return tableDesign(db, ref.name).fields.filter((f) => f.props.type === 'attachment').map((f) => f.name);
      return describeQuerySource(db, ref, localeInfo('en-US')).fields.filter((f) => f.type === 'attachment').map((f) => f.name);
    } catch { return []; }
  };
  /** The list of choices of a field of a source (null: no such field, or a source that cannot be described). */
  const listOfField = (ref: RecordSourceRef, field: string): LookupProps | undefined => {
    try {
      const fields = ref.kind === 'table' ? tableDesign(db, ref.name).fields : ref.kind === 'query' ? describeQuerySource(db, ref, localeInfo('en-US')).fields.map((f) => ({ name: f.name, props: f.props })) : [];
      const f = fields.find((x) => sameName(x.name, field));
      return f && lookupOf(f);
    } catch { return undefined; }
  };
  /** Inherit Value List, as Access says it (Yes when it says nothing): Yes only for a value list that is the field's own, so that no form changes by surprise;
   *  a control with no field list of values to follow has none. */
  const inheritFrom = (c: { props: Record<string, unknown> }, list: LookupProps | undefined) => {
    if (list?.kind !== 'values') delete c.props.InheritValueList;
    else c.props.InheritValueList = c.props.InheritValueList !== false && listMatchesField(c.props, list);
  };
  const missingLine = (object: string, part: string): ReportLine => ({ code: 'designSourceMissing', object, part });
  const failed = new Set<number>(); // objects skipped in the second pass
  const nameHere = (kind: Kind, remote: string) => saved.find((s) => !failed.has(s.i) && s.kind === kind && sameName(s.remote, remote))?.name;

  for (const { i, kind, remote, name, conv, module, refused, tooLong } of saved) try {
    const { doc } = conv;
    const object = name;
    const out: ReportLine[] = [{ code: IMPORTED[kind], object, ...(name.normalize('NFC') !== remote.normalize('NFC') ? { part: remote } : {}) }];
    for (const n of conv.notes) if (n.code !== 'macroNote') out.push({ code: NOTE_CODE[n.code], object, ...(n.part !== undefined ? { part: n.part } : {}), ...(n.reason !== undefined ? { reason: n.reason } : {}), ...(n.n !== undefined ? { n: n.n } : {}), ...(n.lost ? { lost: n.lost } : {}) });
    out.push(...macroLines(object, conv.notes.flatMap((n) => (n.code === 'macroNote' ? [{ code: n.reason!, part: n.part }] : [])), true));
    const reported = new Set<string>();
    const missing = (part: string) => { if (!reported.has(foldName(part))) { reported.add(foldName(part)); out.push(missingLine(object, part)); } };
    const rs = resolve(conv.recordSource);
    doc.recordSource = rs.ref;
    if (rs.bad) out.push({ code: 'designSourceMissing', object });
    rs.missing.forEach(missing);
    const files = rs.ref && !rs.missing.length ? attachmentFields(rs.ref) : [];
    const multi = opts?.multi ?? [], left = opts?.multiLeft ?? [];
    for (const c of doc.sections.flatMap((s) => flattenControls(s.controls))) {
      if ((c.kind === 'textBox' || c.kind === 'comboBox' || c.kind === 'listBox') && typeof c.props.ControlSource === 'string' && !c.props.ControlSource.startsWith('=') && (multi.length || left.length)) {
        const field = /^\[?(.+?)\]?(?:\s*\.\s*\[?Value\]?)?$/i.exec(c.props.ControlSource.trim())?.[1] ?? '';
        const named = multi.some((x) => sameName(x.field, field)) || left.some((x) => sameName(x, field));
        const own = rs.ref ? pivotSourceFields(rs.ref) : [];
        let m: MultiTable | undefined;
        const ref = rs.ref;
        if (ref?.kind === 'table') m = multi.find((x) => sameName(x.parent, ref.name) && sameName(x.field, field));
        else if (rs.ref && own !== null && (!own.some((f) => sameName(f, field)) || multiColumn(rs.ref, field))) {   // a query that gives the parent's key under its own name: the values of its records are read by that key
          const fits = multi.filter((x) => sameName(x.field, field) && x.keys.every((k) => own.some((f) => f === k.parent)));
          if (fits.length === 1) m = fits[0];
        }
        if (m) {   // the values are in a table of their own now: the control reads and writes them through the record's key (a combo box with check boxes)
          let lookup: Record<string, unknown> = {}, valueList: LookupProps | undefined;
          try {
            const v = tableDesign(db, m.table).fields.find((f) => sameName(f.name, m!.value));
            if (v && (c.kind === 'textBox' || c.props.RowSource === undefined)) lookup = lookupProps({ name: v.name, type: v.props.type, props: v.props }, 'comboBox');
            valueList = v && lookupOf({ name: v.name, props: v.props });
          } catch { /* a table that cannot be read: no list of choices */ }
          c.props = { ...lookup, ...c.props, MultiValues: { table: m.table, keys: m.keys, value: m.value } };
          inheritFrom(c, valueList);
          delete c.props.ControlSource;
          c.kind = c.kind === 'listBox' ? 'listBox' : 'comboBox';
          out.push({ code: 'designMultiValues', object, part: c.name, reason: m.table });
          continue;
        }
        // its source has no such field of its own (a query that names the field cannot be read here, a field left out at import): no key to find its values by, the control stays as it is
        if (named && (own === null || !own.some((f) => sameName(f, field)) || (rs.ref && multiColumn(rs.ref, field)))) out.push({ code: 'designMultiNoKey', object, part: c.name });
      }
      if (c.kind === 'attachment' && !files.some((f) => sameName(f, String(c.props.ControlSource ?? '')))) {   // Access's frame on a field that did not become an Attachment field: a label, as for any control without an equivalent
        c.props = { Caption: c.name, BorderStyle: 'solid' };
        c.kind = 'label';
        out.push({ code: 'designControlReplaced', object, part: c.name, reason: 'Attachment' });
        continue;
      }
      if (c.kind === 'attachment') c.props.ControlSource = files.find((f) => sameName(f, String(c.props.ControlSource)));   // the field as it is spelled here
      const p = c.props;
      if ((c.kind === 'comboBox' || c.kind === 'listBox') && rs.ref) {
        const own = typeof p.ControlSource === 'string' && !p.ControlSource.startsWith('=') ? /^\[?(.+?)\]?(?:\s*\.\s*\[?Value\]?)?$/i.exec(p.ControlSource.trim())?.[1] : undefined;
        inheritFrom(c, own === undefined ? undefined : listOfField(rs.ref, own));
      } else delete p.InheritValueList;
      if (c.kind === 'chart' && typeof p.ChartRowSource === 'string') {   // a modern chart's own Row Source: a table, a query or a SELECT it brought
        const r = resolve(p.ChartRowSource);
        delete p.ChartRowSource;
        r.missing.forEach(missing);
        if (r.ref) {
          p.ChartSource = r.ref;
          const fields = pivotSourceFields(r.ref);
          if (fields) {   // the fields as this source spells them; one it lacks is reported (the chart then says its field is not found)
            const actual = (n: string) => fields.find((f) => sameName(f, n));
            const note = conv.notes.find((x) => x.code === 'modernChart' && x.fields);
            note?.fields?.forEach((f) => { if (actual(f) === undefined) missing(f); });
            if (Array.isArray(p.ChartAxis)) p.ChartAxis = (p.ChartAxis as string[]).map((f) => actual(f) ?? f);
            if (Array.isArray(p.ChartValues)) p.ChartValues = (p.ChartValues as { field: string; agg: string }[]).map((v) => ({ ...v, field: actual(v.field) ?? v.field }));
            if (typeof p.ChartLegend === 'string') p.ChartLegend = actual(p.ChartLegend) ?? p.ChartLegend;
          }
        }
      }
      if (c.kind === 'chart' && p.ChartSource === undefined) {   // a PivotChart's chart plots the form's own source
        const note = conv.notes.find((x) => x.code === 'pivotChart');
        if (note) {
          const fields = rs.ref && !rs.missing.length ? pivotSourceFields(rs.ref) : null;
          if (!rs.ref) { if (!rs.bad) out.push({ code: 'designSourceMissing', object }); }
          else if (fields === null) { if (!rs.missing.length) missing(conv.recordSource.trim().slice(0, 80)); }   // a parameter query asks its values, or the source cannot be described
          else {
            const actual = (n: string) => fields.find((f) => sameName(f, n));   // the field as the source names it here
            const unknown = note.fields?.filter((f) => actual(f) === undefined) ?? [];
            unknown.forEach(missing);
            if (!unknown.length) {
              p.ChartAxis = (p.ChartAxis as string[]).map((f) => actual(f) ?? f);
              p.ChartValues = (p.ChartValues as { field: string; agg: string }[]).map((v) => ({ ...v, field: actual(v.field) ?? v.field }));
              if (typeof p.ChartLegend === 'string') p.ChartLegend = actual(p.ChartLegend) ?? p.ChartLegend;
            }
          }
          if (rs.ref) p.ChartSource = rs.ref;
        }
      }
      if ((c.kind === 'comboBox' || c.kind === 'listBox') && typeof p.RowSource === 'string' && (p.RowSourceType === undefined || p.RowSourceType === 'tableQuery')) {
        const r = resolve(p.RowSource);
        p.RowSource = r.out;
        r.missing.forEach(missing);
      } else if (c.kind === 'subform' && typeof p.SourceObject === 'string' && p.SourceObject.trim()) {
        const text = p.SourceObject;
        const m = /^(Form|Report|Table|Query)\.(.*)$/i.exec(text.trim());
        const prefix = m?.[1]!.toLowerCase();
        if (prefix === 'table' || prefix === 'query') {
          const made = kind === 'form' ? datasheetFor(m![2]!, i) : null; // a report's subreport shows no form
          p.SourceObject = made ?? '';
          out.push(made ? { code: 'designSubformMade', object, part: text, reason: made } : { code: 'designSubformTable', object, part: text });
          continue;
        }
        const here = prefix === undefined || prefix === kind ? nameHere(kind, m ? m[2]! : text.trim()) : undefined;
        p.SourceObject = here ?? '';
        if (here === undefined) missing(text);
      }
    }
    if (conv.ignored.size) {
      const sorted = [...conv.ignored].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
      out.push({ code: 'designPropertiesIgnored', object, n: sorted.reduce((s, e) => s + e[1], 0), part: sorted.map(([k, n]) => `${k} (${n})`).join(', ') });
    }
    if (!saveObject(db, kind, name, doc, name).ok || !getObject(db, kind, name)) throw new Error('not saved');
    if (refused) out.push({ code: 'codeBehindSkipped', object, reason: tooLong ? 'nameTooLong' : 'nameTaken' });
    if (vba && designs[i]!.codeNotRead) out.push({ code: 'codeBehindSkipped', object, reason: 'fileNotRead' }); // read from the file itself, its module was not
    lines[i] = out;
  } catch {
    failed.add(i);
    for (const [key, made] of [...sheets]) { // the datasheet forms made for this object alone
      const h = holders.get(made)!;
      if (h.delete(i) && !h.size) { try { deleteObject(db, 'form', made); } catch { /* nothing more to undo */ } sheets.delete(key); holders.delete(made); taken.form.splice(taken.form.indexOf(made), 1); }
    }
    forget(kind, remote);
    try { deleteObject(db, kind, name); } catch { /* nothing more to undo */ }
    lines[i] = [{ code: 'designSkipped', object: remote, reason: 'notRead' }];
  }
  // 6: the code, after every object is decided: the env then holds only the modules that will be saved (a failed save forgets its entry)
  for (const { i, kind, remote, name, conv, module } of saved) {
    if (module === undefined || failed.has(i)) continue;
    try {
      const key = codeKey(kind, remote);
      const { def, converted } = moduleDef(conv.code!, { kind, name: key, python: module, env: { ...vba!, form: vba!.forms.get(key) } });
      const ok = saveModuleDef(db, module, def);
      if (!ok) { forget(kind, remote); if (vba) vba.lost = true; }
      lines[i]!.push(!ok ? { code: 'codeBehindSkipped', object: name, reason: 'notSaved' }
        : converted ? { code: 'codeBehindConverted', object: name, part: module, n: converted.lines, todo: converted.notes.length } : { code: 'moduleNotConverted', object: name });
    } catch { forget(kind, remote); if (vba) vba.lost = true; lines[i]!.push({ code: 'codeBehindSkipped', object: name, reason: 'notSaved' }); }
  }
  const list = (kind: Kind) => saved.filter((s) => s.kind === kind && !failed.has(s.i)).flatMap((s) => {
    try { const o = getObject(db, kind, s.name); return o ? [{ name: o.name, remote: s.remote }] : []; } catch { return []; }
  });
  return { forms: list('form'), reports: list('report'), lines: lines.flat() };
}
