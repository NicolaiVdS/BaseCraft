// Access import (E1): the picked tables of an Access file, with their rows and relationships, copied into the open base. The copy
// is one transaction (all or nothing); relationships are applied after it, one by one, and what cannot be carried goes to the report.
import type { DatabaseSync } from 'node:sqlite';
import type MDBReader from 'mdb-reader';
import { FileDamaged, isFileFault, reading, takeUnread } from '../links/access-guard';
import type { AccessExport, ExportDesign, ExportMacro, ExportModule, ExportQuery, FileReadFailure } from '../../shared/access-export';
import type { AccessImportResult, ReportLine } from '../../shared/access-import';
import type { Relation } from '../../shared/api';
import { quoteIdent, sameName, validateDesign, type FieldDef, type LookupProps, type TableDesign } from '../../shared/field-types';
import type { ImportProgress } from '../../shared/import-text';
import type { LocaleInfo } from '../../shared/locale-format';
import { saveRelation } from '../db/relations';
import { applyTextKeys } from '../db/text-keys';
import { createTable, danglingNames, listTables, setDataMacros, tableDesign } from '../db/schema';
import { dataFaultLine, dataMacrosFaults, withoutFaults } from '../../shared/macro/data-macro';
import { readDataMacros } from './access-data-macros';
import { listObjects } from '../db/objects';
import { linkRows } from '../links/store';
import { inTransaction, inTransactionAsync, notifyRollback } from '../db/tx';
import { accessDesign, currencyChanged, hasFraction, stored, type MultiField } from '../links/access';
import { attachmentsOf, oleBytes, specialColumns, valueProps, valuesOf, type AccessFile } from '../links/access-columns';
import { ATTACHMENT_MAX_BYTES } from '../../shared/attachments';
import { oleFile } from './ole-object';
import { recordKey } from './record-key';
import { putAttachmentSet } from '../db/attachments';
import type { QueryCatalog } from '../../shared/query/bind';
import { accessLinkedTables, relinkTables } from './access-links';
import { loadBackEnds, takeBackEndPlan, withLocated } from './access-backend';
import { importDesigns } from './access-designs';
import { readAccessTheme } from './access-theme';
import { importMacros } from './access-macros';
import { brokenEnv, buildVbaEnv, importModules, settleCalls, settleVba, type VbaImportEnv } from './access-modules';
import { multiLookup, multiTable, withKey, type MultiTable } from './access-multivalue';
import { importQueries } from './access-queries';
import { withStructure } from './access-structure';

/** One row of MSysRelationships: one field pair of a relationship (szObject: the child table, szReferencedObject: the parent). */
export interface MSysRelRow { szRelationship: string; grbit: number; ccolumn: number; icolumn: number;
  szObject: string; szColumn: string; szReferencedObject: string; szReferencedColumn: string }

/** `local`: Access table name → local name of the tables imported. Relationships of system tables (a table whose name starts
 *  with "MSys") are left out silently; one whose table is not in `local` is `skipped` with reason 'tableNotImported'. */
export function accessRelations(rows: MSysRelRow[], local: ReadonlyMap<string, string>):
  { relations: { access: string; rel: Relation }[]; skipped: { access: string; reason: 'tableNotImported' }[] } {
  const groups = new Map<string, MSysRelRow[]>();
  for (const r of rows) groups.set(r.szRelationship, [...(groups.get(r.szRelationship) ?? []), r]);
  const relations: { access: string; rel: Relation }[] = [];
  const skipped: { access: string; reason: 'tableNotImported' }[] = [];
  for (const [access, g] of groups) {
    const { szObject: child, szReferencedObject: parent, grbit } = g[0];
    if (/^MSys/i.test(child) || /^MSys/i.test(parent)) continue;
    const parentTable = local.get(parent); const childTable = local.get(child);
    if (!parentTable || !childTable) { skipped.push({ access, reason: 'tableNotImported' }); continue; }
    const pairs = [...g].sort((a, b) => a.icolumn - b.icolumn);
    relations.push({ access, rel: {
      name: '', parentTable, parentFields: pairs.map((p) => p.szReferencedColumn), childTable, childFields: pairs.map((p) => p.szColumn),
      enforce: !(grbit & 0x2), cascadeUpdate: !!(grbit & 0x100), cascadeDelete: !!(grbit & 0x1000),
      joinType: grbit & 0x01000000 ? 2 : grbit & 0x02000000 ? 3 : 1 } });
  }
  return { relations, skipped };
}

/** The closing line(s) of the report: what was not read, or nothing when everything was. */
export function finalCodes(r: { macrosRead: boolean; designsRead: boolean; queriesRead: boolean }): string[] {
  const { macrosRead, designsRead, queriesRead } = r;
  return macrosRead ? (designsRead ? (queriesRead ? [] : ['noQueries']) : queriesRead ? ['noDesigns'] : ['noQueriesDesigns'])
    : [designsRead ? (queriesRead ? 'macrosOnly' : 'designsOnly') : queriesRead ? 'formsOnly' : 'tablesOnly'];
}

export const PAGE = 1000;
/** The page size: BASECRAFT_E2E_IMPORT_PAGE only under BASECRAFT_E2E=1 (so the e2e suite can reach Stop on a small file). */
export const pageSize = () => (process.env.BASECRAFT_E2E === '1' ? Number(process.env.BASECRAFT_E2E_IMPORT_PAGE) || PAGE : PAGE);

/** A record the table's carried structure refused: which record (1 = the first of the file), which field and which of its properties. */
class RowRefused extends Error {
  constructor(readonly row: number, readonly field: string, readonly prop: 'required' | 'allowZeroLength' | 'unique') { super('bc:rowRefused'); }
}
/** Which property of which field the record `values` (the row as written, in the design's field order) contradicts: its NOT NULL, its « no empty text » or a unique index.
 *  Read from the record and from SQLite's message, not from its wording alone. */
function refusal(e: unknown, design: TableDesign, values: (string | number | null)[], row: number): RowRefused | null {
  const message = e instanceof Error ? e.message : '';
  if (/UNIQUE constraint failed: (.+)$/.test(message)) {
    const columns = /UNIQUE constraint failed: (.+)$/.exec(message)![1]!.split(', ').map((c) => c.slice(design.name.length + 1));
    const field = design.fields.find((f) => columns.some((c) => sameName(c, f.name)));
    return field ? new RowRefused(row, columns.map((c) => design.fields.find((f) => sameName(c, f.name))?.name ?? c).join(', '), 'unique') : null;
  }
  if (!/constraint failed/.test(message)) return null;
  const at = design.fields.findIndex((f, i) => f.props.type !== 'autoNumber' && !f.props.primaryKey && f.props.required && values[i] === null);
  if (at >= 0) return new RowRefused(row, design.fields[at]!.name, 'required');
  const empty = design.fields.findIndex((f, i) => f.props.allowZeroLength === false && values[i] === '');
  return empty >= 0 ? new RowRefused(row, design.fields[empty]!.name, 'allowZeroLength') : null;
}
/** The design without the property a record contradicts (the table keeps everything else), or null when that property cannot be let go (a primary key). */
function relaxed(design: TableDesign, r: RowRefused): TableDesign | null {
  const names = r.prop === 'unique' ? r.field.split(', ') : [r.field];
  const fields = design.fields.map((f) => {
    if (!names.some((n) => sameName(n, f.name))) return f;
    if (r.prop === 'required') return { ...f, props: { ...f.props, required: false } };
    if (r.prop === 'allowZeroLength') return { ...f, props: { ...f.props, allowZeroLength: true } };
    return f.props.indexed === 'yesNoDuplicates' ? { ...f, props: { ...f.props, indexed: 'yesDuplicates' as const } } : f;
  });
  let indexes = design.indexes;
  if (r.prop === 'unique' && indexes) {
    // the unique index over exactly these fields (a several-field one) stops being unique
    const open = indexes.map((ix) => ix.unique && ix.fields.length === names.length && ix.fields.every((x) => names.some((n) => sameName(n, x.name))) ? { ...ix, unique: false } : ix);
    indexes = open;
  }
  const out: TableDesign = { ...design, fields, ...(indexes ? { indexes } : {}) };
  return JSON.stringify(out) === JSON.stringify(design) ? null : out;
}

/** `tables`: picked tables, `remote` in the file, `name` free in `front`. Stop: `stopped()` read after every tick. */
export async function importAccess(d: { front: DatabaseSync; r: MDBReader; jet3: boolean; source: string;
  tables: { remote: string; name: string }[]; linked: string[]; info: LocaleInfo;
  tick: (p: ImportProgress) => Promise<void>; stopped: () => boolean;
  /** The export folder of the file (E2): its tables, matched to `tables[].remote` by sameName, give exact keys, indexes and properties. */
  structure?: AccessExport;
  /** The queries of the export folder (E3), saved after the tables in the same transaction. */
  queries?: ExportQuery[];
  /** The forms and reports of the export folder (E4), saved after the queries in the same transaction. */
  designs?: ExportDesign[];
  /** The macros of the export folder (E5), saved after the forms and reports in the same transaction. */
  macros?: ExportMacro[];
  /** The VBA modules of the export folder (E5), saved as commented Python after the macros; the code of the forms and reports comes with them. */
  modules?: ExportModule[];
  /** Read from the file alone, its VBA project gave no code at all (protected, or not understood): one line of the report says so. */
  vbaRefused?: FileReadFailure;
  /** The linked tables of the file become links to their Access files (after the tables, before the queries). `frontEndPath`: this base's
   *  file, `importedFile`: the Access file, `open`: its reader as links/access openAccess does, `catalog`: the session's, which resolves the links. */
  relink?: { frontEndPath: string; importedFile: string; open: (path: string) => MDBReader; catalog?: QueryCatalog } }): Promise<AccessImportResult> {
  // The plan of the front-end's linked tables (taken at once, so it never outlives this call). Migrated: the back-ends' tables are read with the
  // front-end's own and copied by the same loop; their relationships come after, from each back-end's own system table.
  const plan = takeBackEndPlan();
  const linked = d.relink ? withLocated(accessLinkedTables(d.r), plan?.located) : [];
  const mig = d.relink && plan?.mode === 'migrate'
    ? await loadBackEnds(linked, d.relink.importedFile, plan, d.relink.open,
      [...listTables(d.front).map((t) => t.name), ...listObjects(d.front, 'query').map((o) => o.name), ...linkRows(d.front).map((l) => l.name), ...danglingNames(d.front), ...d.tables.map((t) => t.name)])
    : undefined;
  const read: { remote: string; name: string; table: ReturnType<MDBReader['getTable']>; jet3: boolean; structure?: AccessExport }[] = [
    ...d.tables.map((t) => ({ ...t, table: reading(t.remote, () => d.r.getTable(t.remote)), jet3: d.jet3, ...(d.structure ? { structure: d.structure } : {}) })),
    ...(mig?.backEnds.flatMap((b) => b.tables) ?? [])];
  const total = read.reduce((n, t) => n + t.table.rowCount, 0);
  const lines: ReportLine[] = [];
  // the names no new table may take: what the base holds, and the tables of this import
  const takenNames = () => [...listTables(d.front).map((t) => t.name), ...listObjects(d.front, 'query').map((o) => o.name), ...linkRows(d.front).map((l) => l.name), ...danglingNames(d.front), ...read.map((t) => t.name)];
  let done = 0;
  const rowsOf = new Map<string, number>(); // the rows each table really received
  const queryLines: ReportLine[] = [];
  let missing = false; // a picked table the export does not hold
  let queries: { name: string; remote: string }[] = [];
  let queriesRead = false;
  const designLines: ReportLine[] = [];
  let forms: { name: string; remote: string }[] = [];
  let reports: { name: string; remote: string }[] = [];
  let designsRead = false;
  const macroLinesOut: ReportLine[] = [];
  let macros: { name: string; remote: string }[] = [];
  let macrosOk = false;
  let modulesOk = false;
  let modules: { name: string; remote: string }[] = [];
  let links: { name: string; remote: string }[] = [];
  const linkLines: ReportLine[] = [];
  const multi: MultiTable[] = []; // the tables made of multivalued fields (those of the tables whose savepoint was released)
  const multiRelations: { access: string; rel: Relation }[] = [];
  const multiLeft: string[] = []; // multivalued fields that became no table: left out, named
  try {
    await inTransactionAsync(d.front, async () => {
      for (const { name, remote, table, jet3, structure } of read) {
        const { design: d0, skipped, multi: multiFields } = reading(name, () => accessDesign(table, jet3, { files: true }));
        const plain = { ...d0, name };
        const ext = structure?.tables.find((x) => sameName(x.name, remote));
        if (!ext) missing = true;
        const first = ext ? withStructure(plain, ext) : undefined;
        const start = done;
        // Copies the table's rows into a table made from `design`; the values lost per field are counted in `lost`.
        const copy = async (given: TableDesign) => {
          done = start;
          // Multivalued fields: the values of each are read once (a hidden table that cannot be read leaves that field out, named), the parent gets a key if it has none
          const usable: { field: MultiField; values: Awaited<ReturnType<typeof valuesOf>> }[] = [], unread: string[] = [], damagedFields = new Set<string>(), shorts: ReportLine[] = [];
          // the hidden table is read in slices: progress shows and Stop is looked at between them
          const between = async () => { await d.tick({ done, total, label: name }); if (d.stopped()) throw new Error('bc:cancelled'); };
          for (const field of multiFields) {
            try { const values = await valuesOf(table, field.name, between); usable.push({ field, values }); } catch (e) { if (e instanceof Error && e.message === 'bc:cancelled') throw e; unread.push(field.name); if (isFileFault(e)) damagedFields.add(field.name); }
          }
          const { design, added } = usable.length ? withKey(given, multiFields.map((m) => m.name)) : { design: given, added: undefined };
          createTable(d.front, design);
          const made = [] as { map: MultiTable; relation: Relation; field: MultiField; values: Awaited<ReturnType<typeof valuesOf>>; claimed: Set<number>; shared: number; at: number[]; insert: ReturnType<DatabaseSync['prepare']>; valueField: FieldDef }[];
          const multiLines: ReportLine[] = [];
          const taken = takenNames();
          for (const { field, values } of usable) {
            // its list of choices: from the export when it has one (Access gives the field's own), else as the file keeps it, on the hidden table
            const exported = ext?.fields.find((x) => sameName(x.name, field.name))?.props;
            const props = exported && [110, 111].includes(Number(exported.DisplayControl)) ? exported : valueProps(table, field.name);
            let lookup: LookupProps | undefined;
            if (props) {
              const l = multiLookup(props, 'shortText'); // every type a multivalued field has takes a list of choices
              if (l === 'dropped') multiLines.push({ code: 'propertyDropped', object: name, part: field.name, reason: 'lookup' }); else lookup = l;
            }
            try {
              const m = multiTable(design, field, lookup, taken);
              if (validateDesign(m.design)[0]) throw new Error('refused');
              createTable(d.front, m.design);
              taken.push(m.design.name);
              if (m.lookupDropped) multiLines.push({ code: 'propertyDropped', object: name, part: field.name, reason: 'lookup' });
              const vf = m.design.fields.find((f) => sameName(f.name, m.map.value))!;
              made.push({ map: m.map, relation: m.relation, field, values, claimed: new Set(), shared: 0, valueField: vf,
                at: m.map.keys.map((k) => design.fields.findIndex((f) => f.name === k.parent)),
                insert: d.front.prepare(`INSERT OR IGNORE INTO ${quoteIdent(m.design.name)} (${m.design.fields.map((f) => quoteIdent(f.name)).join(', ')}) VALUES (${m.design.fields.map(() => '?').join(', ')})`) });
            } catch { unread.push(field.name); } // no table could be made for it: left out, named
          }
          const ins = d.front.prepare(`INSERT INTO ${quoteIdent(name)} (${design.fields.map((f) => quoteIdent(f.name)).join(', ')}) VALUES (${design.fields.map(() => '?').join(', ')})`);
          const columns = design.fields.filter((f) => f.name !== added).map((f) => f.name);
          const multiColumns = made.map((m) => m.field.name);
          const withoutKey = new Map<string, number>(), leftOut = new Map<string, number>();
          let sinceLook = 0; // values written since Stop was last looked at
          const extended = new Set(reading(name, () => table.getColumns()).filter((c) => c.type === 'datetimextended').map((c) => c.name)); // only those lose a fraction
          const lost = new Map<string, number>(), fractions = new Map<string, number>(), rounded = new Map<string, number>();
          const files = new Map<string, number>(), damaged = new Map<string, number>(), large: { field: string; file: string; mb: number }[] = [];
          const oleFields = specialColumns(table).ole; // OLE Object fields, which became Attachment fields
          const fromOle = new Map<string, number>(), oleKept = new Map<string, number>();
          // the record's key: the primary key the structure carries (one or several fields; it may sit in a unique index beside an AutoNumber), else the fields marked
          const carried = ext?.indexes.find((ix) => ix.primary)?.fields.map((x) => design.fields.find((f) => sameName(f.name, x.name))?.name);
          const keys = carried?.length && carried.every((n) => n !== undefined) ? carried as string[] : design.fields.filter((f) => f.props.primaryKey).map((f) => f.name);
          // Attachment fields: the files of each cell, read once per column (their bytes one file at a time, below)
          const attached = new Map<string, Map<number, AccessFile[]>>(), broken = new Set<string>();
          for (const f of design.fields.filter((x) => x.props.type === 'attachment' && !oleFields.has(x.name.toLowerCase()))) {
            try { attached.set(f.name, attachmentsOf(table, f.name)); } catch { broken.add(f.name); } // the hidden table itself is unreadable: each cell counts as damaged
          }
          const size = pageSize();
          let sinceTick = 0; // bytes of files read since Stop was last looked at
          const spent = async (bytes: number) => { // Stop and progress: after each 8 MB of files, or a file over 1 MB
            sinceTick += bytes;
            if (sinceTick > 8388608 || bytes > 1048576) { sinceTick = 0; await d.tick({ done, total, label: name }); if (d.stopped()) throw new Error('bc:cancelled'); }
          };
          // The rows are read a slice at a time. A slice the file cannot give (a page that is not a data page, a value whose pages are gone) is read again row by row,
          // up to the damage: the rows before it are kept, and the report says how many of the table's rows could be read.
          const wanted = [...columns, ...multiColumns];
          const readRows = (from: number, limit: number) => reading(name, () => table.getData({ columns: wanted, rowOffset: from, rowLimit: limit }));
          // the header's row count is not a proof of anything (a healthy file can state more or fewer rows than it holds): slices are read to the end of the table
          let rowsRead = 0, unreachable = false, exhausted = false, partial = false;
          for (let offset = 0; !unreachable && !exhausted; offset += size) {
            let page: ReturnType<typeof readRows>;
            try { page = readRows(offset, size); if (page.length < size) exhausted = true; } catch (e) {
              if (!(e instanceof FileDamaged)) throw e;
              page = [];
              for (let i = 0, misses = 0; i < size; i++) {
                try { const one = readRows(offset + i, 1); if (!one.length) { exhausted = true; break; } page.push(...one); misses = 0; } catch (x) { if (!(x instanceof FileDamaged)) throw x; partial = true; if (++misses >= 3) { unreachable = true; break; } }
              }
            }
            rowsRead += page.length;
            for (const [at, row] of page.entries()) {
              const values: (string | number | null)[] = [];
              for (const f of design.fields) {
                if (f.name === added) { values.push(offset + at + 1); continue; } // the key made for the table: its rows numbered
                if (oleFields.has(f.name.toLowerCase())) {
                  fromOle.set(f.name, fromOle.get(f.name) ?? 0); // the field is reported even when it holds nothing
                  const cell = row[f.name];
                  if (!Buffer.isBuffer(cell)) { values.push(null); continue; }
                  const content = oleBytes(table, cell);
                  // the name of its file: the field and the record's key (or its row number)
                  const label = () => `${f.name} ${recordKey(row, keys, offset + at + 1)}`;
                  if (content === 'tooLarge') { large.push({ field: f.name, file: label(), mb: Math.round((cell.readUInt32LE(0) & 0x3fffffff) / 1048576) }); values.push(null); continue; }
                  if (!content) { damaged.set(f.name, (damaged.get(f.name) ?? 0) + 1); values.push(null); continue; }
                  if (!content.length) { values.push(null); continue; } // an empty object
                  const made = oleFile(content);
                  const fileName = made.name ?? `${label()}.${made.ext}`;
                  if (made.data.length > ATTACHMENT_MAX_BYTES) { large.push({ field: f.name, file: fileName, mb: Math.round(made.data.length / 1048576) }); values.push(null); continue; }
                  values.push(putAttachmentSet(d.front, [{ name: fileName, data: made.data }]));
                  fromOle.set(f.name, fromOle.get(f.name)! + 1);
                  if (made.ext === 'ole') oleKept.set(f.name, (oleKept.get(f.name) ?? 0) + 1);
                  await spent(made.data.length);
                  continue;
                }
                if (f.props.type !== 'attachment') {
                  const v = stored(f, row[f.name]);
                  if (v === null && row[f.name] !== null && row[f.name] !== undefined) lost.set(f.name, (lost.get(f.name) ?? 0) + 1);
                  else if (extended.has(f.name) && hasFraction(row[f.name])) fractions.set(f.name, (fractions.get(f.name) ?? 0) + 1);
                  else if (f.props.type === 'currency' && currencyChanged(row[f.name])) rounded.set(f.name, (rounded.get(f.name) ?? 0) + 1);
                  values.push(v);
                  continue;
                }
                const cell = row[f.name];
                const list = typeof cell === 'number' ? attached.get(f.name)?.get(cell) : undefined;
                if (typeof cell === 'number' && broken.has(f.name)) { damaged.set(f.name, (damaged.get(f.name) ?? 0) + 1); values.push(null); continue; }
                let set: number | undefined;
                for (const file of list ?? []) {
                  const data = file.read();   // one file in memory at a time
                  if (data === 'tooLarge') { large.push({ field: f.name, file: file.name, mb: Math.round((file.size ?? 0) / 1048576) }); continue; }
                  if (!data) { damaged.set(f.name, (damaged.get(f.name) ?? 0) + 1); continue; }
                  set = putAttachmentSet(d.front, [{ name: file.name, data }], set);
                  files.set(f.name, (files.get(f.name) ?? 0) + 1);
                  await spent(data.length);
                }
                values.push(set ?? null);
              }
              try { ins.run(...values); } catch (e) { throw refusal(e, design, values, offset + at + 1) ?? e; }
              for (const m of made) {
                const id = row[m.field.name], list = typeof id === 'number' ? m.values.get(id) : undefined;
                if (!list?.length) continue;
                if (m.claimed.has(id as number)) { m.shared += list.length; continue; } // a damaged file: another record already holds these
                m.claimed.add(id as number);
                const key = m.at.map((i) => values[i]);
                if (key.some((k) => k === null || k === '')) { withoutKey.set(m.field.name, (withoutKey.get(m.field.name) ?? 0) + list.length); continue; } // no key: no way to tell whose they are
                for (const v of list) {
                  const x = stored(m.valueField, v);
                  // a value that does not fit, or that the key already holds (a cell never holds one twice)
                  if (x === null || m.insert.run(...key, x).changes === 0) leftOut.set(m.field.name, (leftOut.get(m.field.name) ?? 0) + 1);
                  if (++sinceLook >= 1000) { sinceLook = 0; await d.tick({ done: done + at, total, label: name }); if (d.stopped()) throw new Error('bc:cancelled'); }
                }
              }
            }
            done += page.length;
            await d.tick({ done, total, label: name });
            if (d.stopped()) throw new Error('bc:cancelled');
          }
          // values of the hidden table that no record took
          const unattached = new Map<string, number>();
          for (const m of made) {
            let n = m.shared;
            for (const [id, list] of m.values) if (!m.claimed.has(id)) n += list.length;
            if (n) unattached.set(m.field.name, n);
          }
          return { rowsRead, partial, shorts, damagedFields, lost, fractions, rounded, files, damaged, large, fromOle, oleKept, made, unread, added, withoutKey, leftOut, unattached, multiLines };
        };
        // One savepoint per table: a row refused by the carried structure redoes the table from the plain design.
        d.front.exec('SAVEPOINT bcx_import_table');
        let counted: Awaited<ReturnType<typeof copy>>; let design = plain; let structured = !!first?.applied;
        // A record that contradicts a property of its field (an empty cell under « Required », a text under « no empty string », a repeated value under a unique index)
        // costs the table that property only, not its key, indexes, rules, defaults and captions: the property is let go, the copy starts again, the report says which record and which property.
        const letGo: ReportLine[] = [];
        try {
          design = first?.applied ? first.design : plain;
          for (;;) {
            try { counted = await copy(design); break; } catch (e) {
              const next = e instanceof RowRefused ? relaxed(design, e) : null;
              if (!next) throw e;
              d.front.exec('ROLLBACK TO bcx_import_table'); notifyRollback(d.front);   // the designs kept for what was undone
              design = next;
              letGo.push({ code: 'propertyRelaxed', object: name, part: (e as RowRefused).field, reason: (e as RowRefused).prop, n: (e as RowRefused).row });
            }
          }
        } catch (e) {
          // Any failure of the first attempt other than Stop is retried once with the plain design; a second failure propagates.
          // a record that contradicts a key (or any property that cannot be let go) is not what a healthy Access file holds: the file is damaged
          const damagedRow = (x: unknown) => x instanceof RowRefused ? new FileDamaged('a record contradicts the key', name) : x;
          if (!structured || (e instanceof Error && e.message === 'bc:cancelled')) throw damagedRow(e);
          d.front.exec('ROLLBACK TO bcx_import_table'); notifyRollback(d.front);   // the designs kept for what was undone
          structured = false; design = plain;
          try { counted = await copy(design); } catch (e2) { throw damagedRow(e2); }
        }
        d.front.exec('RELEASE bcx_import_table');
        rowsOf.set(name, counted.rowsRead);
        lines.push({ code: 'tableImported', object: name, n: counted.rowsRead });
        // The header of a healthy table counts exactly the rows it holds (checked on files with deletions and on files not compacted): fewer rows read is a damaged file
        if (counted.partial) lines.push({ code: 'rowsUnread', object: name, n: counted.rowsRead });
        if (structured) lines.push({ code: 'structureExact', object: name }, ...first!.lines, ...letGo);
        else {
          const key = design.fields.find((f) => f.props.type === 'autoNumber');
          lines.push(key ? { code: 'keyAssumed', object: name, part: key.name } : { code: 'keyNotRead', object: name });
          if (first) lines.push(...first.lines, { code: 'structureNotRead', object: name });
        }
        for (const c of skipped) lines.push({ code: 'fieldSkipped', object: name, part: c });
        for (const f of plain.fields) if (f.props.accessHyperlink === true) lines.push({ code: 'hyperlinkKept', object: name, part: f.name });
        lines.push(...counted.shorts);
        for (const c of counted.unread) lines.push({ code: counted.damagedFields.has(c) ? 'fieldUnread' : 'fieldSkipped', object: name, part: c });
        multiLeft.push(...counted.unread);
        if (counted.added) lines.push({ code: 'keyAdded', object: name, part: counted.added });
        for (const m of counted.made) {
          multi.push(m.map); multiRelations.push({ access: m.map.table, rel: m.relation });
          lines.push({ code: 'fieldToTable', object: name, part: m.field.name, reason: m.map.table });
        }
        lines.push(...counted.multiLines);
        for (const [part, n] of counted.withoutKey) lines.push({ code: 'valuesWithoutKey', object: name, part, n });
        for (const [part, n] of counted.leftOut) lines.push({ code: 'valuesLeftOut', object: name, part, n });
        for (const [part, n] of counted.unattached) lines.push({ code: 'valuesUnattached', object: name, part, n });
        for (const [part, n] of counted.lost) lines.push({ code: 'valuesLost', object: name, part, n });
        for (const [part, n] of counted.fractions) lines.push({ code: 'fractionsDropped', object: name, part, n });
        for (const [part, n] of counted.rounded) lines.push({ code: 'currencyRounded', object: name, part, n });
        for (const [part, n] of counted.files) lines.push({ code: 'filesImported', object: name, part, n });
        for (const [part, n] of counted.fromOle) lines.push({ code: 'fieldToAttachment', object: name, part, n });
        for (const [part, n] of counted.oleKept) lines.push({ code: 'oleKept', object: name, part, n });
        for (const x of counted.large) lines.push({ code: 'fileTooLarge', object: name, part: `${x.field}: ${x.file}`, n: x.mb });
        for (const [part, n] of counted.damaged) lines.push({ code: 'fileDamaged', object: name, part, n });
      }
      // the data macros of the tables (after all of them: a macro names other tables), each set checked as the designer's save checks it
      {
        const found = readDataMacros(d.r);
        for (const t of d.tables) {
          const f = found.get(t.remote.toLowerCase());
          if (!f) continue;
          // event by event: one the checks refuse is named in the report, the others of the table are kept
          const faults = dataMacrosFaults(f.macros), kept = withoutFaults(f.macros, faults);
          for (const x of faults) lines.push({ code: 'dataMacrosNotImported', object: t.name, ...dataFaultLine(x) });
          const n = Object.keys(kept.events ?? {}).length + Object.keys(kept.named ?? {}).length;
          if (n > 0 && setDataMacros(d.front, t.name, kept)) lines.push({ code: 'dataMacrosImported', object: t.name, n });
          else if (faults.length === 0) lines.push({ code: 'dataMacrosNotImported', object: t.name });
          for (const part of new Set(f.left)) lines.push({ code: 'dataMacroActionLeft', object: t.name, part });
        }
      }
      if (mig) linkLines.push(...mig.lines);
      else if (d.relink) {
        // a savepoint of its own: a failure no table explains undoes the links only
        try {
          const l = inTransaction(d.front, () => relinkTables(d.front, d.relink!.frontEndPath, d.relink!.importedFile, linked, d.relink!.open));
          links = l.links; linkLines.push(...l.lines);
        } catch { // no link, and the tables stay: each linked table says so
          for (const t of linked) linkLines.push({ code: 'tableLinked', object: t.name, reason: t.kind === 'access' ? 'cannotOpen' : 'otherSource' });
        }
      }
      const known = [...d.tables, ...links.map((l) => ({ remote: l.remote, name: l.name })), ...(mig?.known ?? [])];
      const catalog = d.relink?.catalog;
      if (d.queries) {
        // a savepoint: a failure no query explains undoes the queries only, never the tables
        try {
          const q = inTransaction(d.front, () => importQueries(d.front, d.queries!, known, catalog, multi));
          queries = q.queries;
          queryLines.push(...q.lines);
          queriesRead = true;
        } catch (e) {
          if (e instanceof Error && e.message === 'bc:cancelled') throw e;
        }
      }
      // pass 1 of the VBA converter, before any form, report or module is saved. A failure of the whole pass gives the broken env: the code of the
      // modules, forms and reports is still saved, as commented VBA (moduleNotConverted), the VBA kept
      let vba: VbaImportEnv | undefined;
      if (d.modules) {
        try {
          vba = buildVbaEnv(d.front, { modules: d.modules, designs: d.designs ?? [], queries,
            tables: known.map((t) => ({ ...t, fields: d.structure?.tables.find((x) => sameName(x.name, t.remote))?.fields.map((f) => f.name) ?? [] })) });
        } catch { vba = brokenEnv(); }
      }
      if (d.designs) {
        const theme = await readAccessTheme(d.r);   // fonts and colours linked to the theme are the file's theme's (null: the stored ones)
        // a savepoint of its own: a failure no object explains undoes the forms and reports only
        try {
          const f = inTransaction(d.front, () => importDesigns(d.front, d.designs!, { tables: known, queries }, catalog, { vba, theme, multi, multiLeft }));
          forms = f.forms; reports = f.reports;
          designLines.push(...f.lines);
          designsRead = true;
        } catch (e) {
          if (e instanceof Error && e.message === 'bc:cancelled') throw e;
        }
      }
      if (d.macros || d.designs) {   // without the macros box the forms and reports still follow the names this import gave
        // a savepoint of its own: a failure no macro explains undoes the macros (and the names they renamed) only
        try {
          const m = inTransaction(d.front, () => importMacros(d.front, d.macros ?? [], { tables: known, queries, forms, reports }));
          macros = m.macros;
          macroLinesOut.push(...m.lines);
          macrosOk = true;
        } catch (e) {
          if (e instanceof Error && e.message === 'bc:cancelled') throw e;
        }
      }
      if (d.modules) {
        // a savepoint of its own: a failure no module explains undoes the modules only
        try {
          const m = inTransaction(d.front, () => {
            const r = importModules(d.front, d.modules!, vba!);
            // every save is done: nothing may name a module that is not saved, nor keep an `=Fn()` event that no saved module has
            settleVba(d.front, vba!, [designLines, r.lines]);
            designLines.push(...settleCalls(d.front, vba!, [...forms.map((f) => ({ kind: 'form' as const, name: f.name })), ...reports.map((f) => ({ kind: 'report' as const, name: f.name }))]));
            return r;
          });
          modules = m.modules;
          macroLinesOut.push(...m.lines);
          modulesOk = true;
        } catch (e) {
          if (e instanceof Error && e.message === 'bc:cancelled') throw e;
        }
      }
    });
  } catch (e) {
    if (e instanceof Error && e.message === 'bc:cancelled') return { ok: false, reason: 'cancelled' };
    throw e;
  }
  lines.push(...linkLines);
  for (const object of d.linked) if (!linked.some((l) => sameName(l.name, object))) lines.push({ code: 'tableLinked', object });

  await d.tick({ done: total, total, finishing: true });
  let rows: MSysRelRow[] = [];
  try { rows = reading('MSysRelationships', () => d.r.getTable('MSysRelationships').getData() as unknown as MSysRelRow[]); } catch (e) {
    // a file without the table has no relationship; one whose table cannot be read is damaged, and the report says so
    if (e instanceof FileDamaged && d.r.getTableNames({ normalTables: false, systemTables: true }).includes('MSysRelationships')) lines.push({ code: 'relationsUnread' });
  }
  const { relations, skipped } = accessRelations(rows, new Map(d.tables.map((t) => [t.remote, t.name])));
  relations.push(...multiRelations); // the tables of the multivalued fields, joined to their parents
  for (const b of mig?.backEnds ?? []) { // each back-end's own relationships, over its own tables
    let back: MSysRelRow[] = [];
    try { back = b.r.getTable('MSysRelationships').getData() as unknown as MSysRelRow[]; } catch { /* none */ }
    const x = accessRelations(back, new Map(b.tables.map((t) => [t.remote, t.name])));
    relations.push(...x.relations); skipped.push(...x.skipped);
  }
  // Access compares a child « ABC » with its parent « abc » as equal: the tables with a text key come under the rule first, so the
  // relations over them keep their integrity (a collision leaves the table as it is and the relation as before).
  inTransaction(d.front, () => { for (const t of listTables(d.front)) { try { applyTextKeys(d.front, tableDesign(d.front, t.name)); } catch { /* a table of another tool */ } } });
  for (const { access, rel } of relations) {
    let res = saveRelation(d.front, rel, null, d.info, { rewrite: true });
    if (!res.ok && rel.enforce && (res.reason === 'parentNotUnique' || res.reason === 'violations')) {
      const reason = res.reason;
      res = saveRelation(d.front, { ...rel, enforce: false, cascadeUpdate: false, cascadeDelete: false }, null, d.info);
      if (res.ok) { lines.push({ code: 'relationNotEnforced', object: res.relation.name, reason }); continue; }
    }
    if (res.ok && res.rewritten) lines.push({ code: 'valuesRewritten', object: res.relation.name, n: res.rewritten });
    lines.push(res.ok ? { code: 'relationCreated', object: res.relation.name } : { code: 'relationIgnored', object: access, reason: res.reason });
  }
  for (const s of skipped) lines.push({ code: 'relationIgnored', object: s.access, reason: s.reason });
  if (missing) lines.push({ code: 'structureNotRead' });
  const macrosRead = (d.macros !== undefined || !!d.modules) && (d.macros === undefined || macrosOk) && (!d.modules || modulesOk);
  const last = finalCodes({ macrosRead, designsRead, queriesRead });
  const vbaLine: ReportLine[] = d.vbaRefused ? [{ code: 'vbaSkipped', reason: d.vbaRefused }] : [];
  lines.push(...queryLines, ...designLines, ...vbaLine, ...macroLinesOut, ...last.map((code) => ({ code }) as ReportLine));
  for (const object of takeUnread()) lines.push({ code: 'systemUnread', object }); // what the readers of queries, forms, themes and links gave up on a damaged page
  return { ok: true, multi, tables: read.map((t) => ({ name: t.name, remote: t.remote, rows: rowsOf.get(t.name) ?? t.table.rowCount })), queries, forms, reports, macros, modules, links, report: { source: d.source, lines } };
}
