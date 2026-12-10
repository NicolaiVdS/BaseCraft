// Aperçu et exécution d'un import de fichier texte. Toutes les écritures passent par la couche d'écriture, dans une seule
// transaction : un échec en cours de route (lecture, contrainte inattendue) ne laisse aucune table à moitié remplie.
import { closeSync, fstatSync, openSync, readSync, statSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import type { FieldErrorCode, SqlValue } from '../../shared/coerce';
import { defaultProps, type FieldDef, type TableDesign } from '../../shared/field-types';
import {
  checkFieldCount, defaultSpec, detectNumberFormat, importFieldProps, normalizeValue, specLocale, suffixedName, uniqueName,
  type ImportEncoding, type ImportPlan, type ImportResult, type ImportSpec, type ResolvedEncoding, type TextPreview,
} from '../../shared/import-text';
import type { LocaleInfo } from '../../shared/locale-format';
import { listObjects } from '../db/objects';
import {
  createTable, createTableStatements, DanglingKeyError, danglingNames, DesignValidationError, foreignKeys, listTables, NameExistsError, quoteIdent, sqliteSameName, tableDesign,
} from '../db/schema';
import { inTransactionAsync } from '../db/tx';
import { insertRow } from '../db/write-layer';
import { detectHeader, inferFields, SAMPLE } from './infer';
import { fastImport } from './text-import-fast';
import { detectFormat, proposeBreaks, readRecords, sniffEncoding, splitRecords, type Rec } from './text-parse';

const PREVIEW_ROWS = 50;
const NOT_A_NUMBER = '#'; // refused by coerce as invalidNumber
const FAST_ROWS = 200; // rows to one INSERT of the fast lane

/** Libellés écrits dans la base (langue de l'interface) : nom par défaut des champs, table et messages d'erreur. */
export interface ImportTexts {
  fieldPrefix: string;
  idName: string;
  errorSuffix: string;
  errorFields: { error: string; field: string; line: string };
  messages: Record<Exclude<FieldErrorCode, 'macroRunaway'>, string> & { macroRunaway?: string };
  log: { unclosed: string; truncated: string; emptied?: string; nullToNo?: string };
}

/** The errors of one cell: the row stays and the field is left empty, as Access's « Type Conversion Failure ». */
const CELL_ERRORS: readonly string[] = ['invalidNumber', 'outOfRange', 'invalidDate'];

const SAMPLE_BYTES = 4 << 20;
const fileKey = (path: string) => { const st = statSync(path); return `${path}|${st.size}|${st.mtimeMs}`; };
// ponytail: one file remembered (the wizard handles one file at a time).
let sniffed: { key: string; encoding: ResolvedEncoding } | null = null;
let sampled: { key: string; text: string; final: boolean } | null = null;

/** Encodage du fichier ; la détection automatique (lecture de tout le fichier) n'est faite qu'une fois par version du fichier. */
export function resolveEncoding(path: string, requested: ImportEncoding): ResolvedEncoding {
  if (requested !== 'auto') return requested;
  const key = fileKey(path);
  if (sniffed?.key !== key) sniffed = { key, encoding: sniffEncoding(path) };
  return sniffed.encoding;
}

/** Début du fichier décodé (4 Mo), relu seulement si le fichier ou l'encodage change : chaque option de l'assistant le réutilise. */
function sampleText(path: string, encoding: ResolvedEncoding): { text: string; final: boolean } {
  const key = `${fileKey(path)}|${encoding}`;
  if (sampled?.key === key) return sampled;
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(SAMPLE_BYTES);
    const n = readSync(fd, buf, 0, SAMPLE_BYTES, 0);
    const final = n < SAMPLE_BYTES || fstatSync(fd).size === n;
    const text = new TextDecoder(encoding).decode(buf.subarray(0, n), { stream: !final }); // stream: a cut character is dropped
    sampled = { key, text, final };
    return sampled;
  } finally {
    closeSync(fd);
  }
}

/** Où l'import lit ses enregistrements : un fichier texte, une feuille Excel. `progress` : avancement (done / total) ; `size` : total
 *  quand la source le connaît d'avance (sinon 0, la source le donne par `progress`). */
export interface ImportSource { records(progress?: (done: number, total: number) => void): Iterable<Rec>; size: number; /** Excel and XML: every space of a text cell is kept, as Access does */ exact?: true }

export function textSource(path: string, spec: ImportSpec): ImportSource {
  const encoding = resolveEncoding(path, spec.encoding);
  return { size: 0, records: (progress) => readRecords(path, { spec, encoding }, progress) };
}

/** Aperçu : sans spécification, tout est détecté (encodage, format, séparateur, en-tête, coupures, types). */
export function previewText(path: string, given: ImportSpec | null, region: LocaleInfo, prefix: string): TextPreview {
  let spec = given ?? defaultSpec(region);
  const encoding = resolveEncoding(path, spec.encoding);
  const { text, final } = sampleText(path, encoding);
  const raw = splitRecords(text, { spec, raw: true }, final).map((r) => r[0]);
  if (raw.length === 0) throw new Error('bc:emptyFile');
  const lines = raw.slice(0, PREVIEW_ROWS);
  if (!given) spec = { ...spec, ...detectFormat(raw.slice(0, 200)) };
  else if (spec.format === 'fixed' && spec.breaks.length === 0) spec = { ...spec, breaks: proposeBreaks(lines) }; // passage à la largeur fixe
  const info = specLocale(spec, region);
  const records = splitRecords(text, { spec }, final).slice(0, SAMPLE + 1);
  const nf = detectNumberFormat(records.flat(), region.decimalSep);
  if (!given) spec = { ...spec, decimalSep: nf.decimalSep, thousandsSep: nf.thousandsSep };
  const assumedDecimal = nf.assumed && spec.decimalSep === nf.decimalSep;
  if (!given) spec = { ...spec, hasHeader: detectHeader(records, spec, info) };
  const header = spec.hasHeader ? records[0] ?? [] : null;
  const rows = spec.hasHeader ? records.slice(1) : records;
  const columns = spec.format === 'fixed' ? spec.breaks.length + 1 : Math.max(1, header?.length ?? 0, ...rows.map((r) => r.length));
  checkFieldCount(columns); // before the names are made
  const inferred = inferFields(header, rows, columns, spec, info, prefix);
  if (!given) spec = { ...spec, fields: inferred };
  return { encoding, spec, inferred, lines, header, rows: rows.slice(0, PREVIEW_ROWS), columns, bytes: statSync(path).size, assumedDecimal };
}

/** The error's own text when the write layer gives one (validation text, relation), else the message of its code, with the
 *  field's rule filled in ({{rule}}, as stored). */
function messageOf(e: { field: string; code: string; message?: unknown; table?: string }, texts: ImportTexts, design: TableDesign): string {
  if (typeof e.message === 'string' && e.message !== '') return e.message;
  // a Yes/No cell that is not a Yes/No value: « not a valid number » would name the wrong thing
  if (e.code === 'invalidNumber' && design.fields.find((x) => x.name === e.field)?.props.type === 'yesNo' && (texts.messages as Record<string, string>).invalidYesNo) return (texts.messages as Record<string, string>).invalidYesNo!;
  const record = e.field === '' && (e.code === 'validation' || e.code === 'expressionError'); // the table's rule (fieldError.tableRule…)
  const rule = (record ? design.validationRule : design.fields.find((x) => x.name === e.field)?.props.validationRule) ?? '';
  const key = record ? (e.code === 'validation' ? 'tableRule' : 'tableRuleError') : e.code;
  return ((texts.messages as Record<string, string>)[key] ?? e.code).replace('{{rule}}', rule).replace('{{table}}', e.table ?? '');
}

class ImportFailure extends Error {
  constructor(public result: ImportResult) { super('import refused'); }
}

/** Conception de la nouvelle table : champs importés, et clé primaire NuméroAuto, choisie ou absente. */
function newDesign(plan: ImportPlan & { target: { kind: 'new' } }, idName: string): { design: TableDesign; columns: (string | null)[] } {
  const { spec, target } = plan;
  const fields: FieldDef[] = [];
  const columns = spec.fields.map((f) => (f.skip ? null : f.name));
  for (const f of spec.fields) if (!f.skip) fields.push({ name: f.name, props: importFieldProps(f) });
  const pk = target.primaryKey;
  if (pk.kind === 'auto') {
    fields.unshift({ name: uniqueName(idName, fields.map((x) => x.name)), props: defaultProps('autoNumber') });
  } else if (pk.kind === 'field') {
    const fd = fields.find((x) => x.name === pk.field);
    if (!fd) throw new TypeError('bc:invalidArgument');
    fd.props = { ...fd.props, primaryKey: true, required: true, indexed: 'yesNoDuplicates' };
  }
  return { design: { name: target.table, fields }, columns };
}

/** Table cible et champ de chaque colonne du fichier (null : colonne sautée). */
function prepare(db: DatabaseSync, plan: ImportPlan, idName: string): { design: TableDesign; columns: (string | null)[] } {
  if (plan.target.kind === 'new') {
    const r = newDesign(plan as ImportPlan & { target: { kind: 'new' } }, idName);
    try {
      createTable(db, r.design);
    } catch (e) {
      if (e instanceof DesignValidationError) throw new ImportFailure({ ok: false, reason: 'design', errors: e.errors });
      if (e instanceof NameExistsError) throw new ImportFailure({ ok: false, reason: 'nameExists' });
      if (e instanceof DanglingKeyError) throw new ImportFailure({ ok: false, reason: 'danglingKey', table: e.table });
      throw e;
    }
    return { design: tableDesign(db, r.design.name), columns: r.columns };
  }
  const design = tableDesign(db, plan.target.table);
  const used = plan.target.mapping.filter((m): m is string => m !== null);
  for (const m of used) {
    const fd = design.fields.find((x) => x.name === m);
    if (!fd || fd.props.type === 'autoNumber') throw new TypeError('bc:invalidArgument');
  }
  if (new Set(used).size !== used.length) throw new TypeError('bc:invalidArgument');
  return { design, columns: plan.target.mapping };
}

/** The errors table of an import (`<table><suffix>`, created at the first line): row, field, reason. Tables and queries share one
 *  namespace; a name a dangling key targets is taken too: the error table would become that key's parent. */
export function errorLog(db: DatabaseSync, baseName: string, texts: ImportTexts, region: LocaleInfo) {
  let design: TableDesign | null = null;
  return {
    name: (): string | null => design?.name ?? null,
    async log(field: string, line: number, message: string): Promise<void> {
      if (!design) {
        const taken = [...[...listTables(db), ...listObjects(db, 'query')].map((x) => x.name), ...danglingNames(db)];
        const name = suffixedName(baseName, texts.errorSuffix, taken);
        const { error, field: champ, line: ligne } = texts.errorFields;
        design = { name, fields: [
          { name: error, props: { ...defaultProps('shortText'), size: 255 } },
          { name: champ, props: { ...defaultProps('shortText'), size: 64 } },
          { name: ligne, props: defaultProps('number') },
        ] };
        createTable(db, design);
      }
      const [e, c, l] = design.fields.map((x) => x.name);
      // Cut to the column's 255 characters: a long rule quoted in the message must not abort the import.
      const r = await insertRow(db, design, { [e!]: [...message].slice(0, 255).join(''), [c!]: field, [l!]: line }, region, undefined, { keepSpaces: 'trim', bulk: true });
      if (!r.ok) throw new Error('error log refused');
    },
  };
}

/**
 * Importe le fichier. Les enregistrements refusés (conversion, validation, doublon) sont consignés dans
 * `<Table>_ErreursImportation`, créée seulement s'il y en a. `tick` : rend la main entre deux blocs (progression).
 */
/** An engine refusal that a row can cause (a key, a NOT NULL, a CHECK): the row goes to the write layer, which says why. Anything else (SQLITE_FULL, IO) is the import's failure. */
const refusedByRules = (e: unknown): boolean => {
  const code = (e as { errcode?: unknown }).errcode;
  return typeof code === 'number' ? (code & 0xff) === 19 : /constraint/i.test(e instanceof Error ? e.message : '');
};

export async function runImport(
  db: DatabaseSync, from: string | ImportSource, plan: ImportPlan, region: LocaleInfo, texts: ImportTexts,
  tick: (done: number, total: number) => Promise<void> = async () => {},
): Promise<ImportResult> {
  if (db.isTransaction) throw new Error('bc:invalidArgument'); // never inside another write
  const { spec } = plan;
  checkFieldCount(spec.fields.length); // before the design is validated
  if (plan.target.kind === 'new') checkFieldCount(spec.fields.filter((f) => !f.skip).length + (plan.target.primaryKey.kind === 'auto' ? 1 : 0)); // what the table will hold: the key counts
  const source = typeof from === 'string' ? textSource(from, spec) : from; // a path: a text file read with the plan's spec
  const info = specLocale(spec, region);
  try {
    return await inTransactionAsync(db, async () => {
      const { design, columns } = prepare(db, plan, texts.idName);
      // The indexes that allow duplicates of a table made here are built after its rows (one sorted pass, not one B-tree insert per row);
      // a failure or a Cancel rolls the whole transaction back, the DDL with it.
      const laterIndexes = plan.target.kind === 'new' ? createTableStatements(design).filter((x) => x.startsWith('CREATE INDEX ')) : [];
      for (const x of laterIndexes) db.exec(`DROP INDEX ${/^CREATE INDEX ("(?:[^"]|"")+")/.exec(x)![1]}`);
      const targets = columns.map((name) => (name === null ? null : design.fields.find((x) => x.name === name)!));
      let imported = 0;
      let errors = 0;
      let read = 0;
      const nullYesNo = new Map<string, number>(); // empty cells of Yes/No fields: stored as No, said once per field
      let changed = 0; // values left empty (cannot be converted) or cut (longer than the field)
      // Lines of the rows written into a table with foreign keys: a DEFERRABLE key is only checked at the end (below).
      const keyed = foreignKeys(db).some((k) => k.child === design.name);
      const lines = new Map<number, number>();
      const elog = errorLog(db, design.name, texts, region);
      const logError = async (field: string, line: number, message: string) => { await elog.log(field, line, message); errors++; };
      let pending = { done: 0, total: source.size };
      let first = true;
      let last = Date.now();
      /** The write layer's way, for a row the fast lane did not take (or could not write): it says what is wrong with it. */
      const slowRow = async (rec: Rec, line: number, counted: boolean): Promise<void> => {
        const values: Record<string, string> = {};
        const truncated: string[] = [];
        const keep = new Map<string, 'leading' | 'all'>(); // as Access: a quoted text keeps its leading spaces, Excel and XML cells all of them
        targets.forEach((fd, i) => {
          if (!fd) return;
          const t = fd.props.type;
          // a number that does not follow the spec gets a value the write layer refuses: all the row's errors are reported
          let v = normalizeValue(rec[i] ?? '', t === 'number' || t === 'currency' ? 'number' : t === 'dateTime' ? 'dateTime' : 'text', spec) ?? NOT_A_NUMBER;
          const size = t === 'shortText' ? fd.props.size ?? 255 : Infinity;
          if (!counted && t === 'yesNo' && (rec[i] ?? '').trim() === '') nullYesNo.set(fd.name, (nullYesNo.get(fd.name) ?? 0) + 1);
          const mode = t !== 'shortText' && t !== 'longText' ? undefined : source.exact ? 'all' : rec.quoted?.[i] === true ? 'leading' : undefined;
          if (mode) keep.set(fd.name, mode);
          const cut = mode === 'all' ? v : mode === 'leading' ? v.trimEnd() : v.trim();
          if ([...cut].length > size) { v = [...cut].slice(0, size).join(''); truncated.push(fd.name); } // as Access
          values[fd.name] = v;
        });
        let r = await insertRow(db, design, values, info, undefined, { bulk: true, keepLeading: keep });
        // One value that cannot be converted never costs the row: the field stays empty and a line says which (as Access).
        const cells = r.ok ? [] : r.errors.filter((e) => CELL_ERRORS.includes(e.code) && e.field in values);
        if (cells.length) {
          for (const e of cells) (values as Record<string, string | null>)[e.field] = null;
          r = await insertRow(db, design, values, info, undefined, { bulk: true, keepLeading: keep });
          if (r.ok) {
            for (const e of cells) { await logError(e.field, line, `${messageOf(e, texts, design)} ${texts.log.emptied ?? ''}`.trim()); changed++; }
          } else {
            for (const e of cells) await logError(e.field, line, messageOf(e, texts, design)); // the row is refused: its other errors follow
          }
        }
        if (r.ok) {
          imported++;
          if (keyed) lines.set(r.rowid, line);
          for (const f of truncated) { await logError(f, line, texts.log.truncated); changed++; }
        }
        else for (const e of r.errors) await logError(e.field, line, messageOf(e, texts, design));
      };
      // The fast lane: rows that need nothing from the write layer are written many to a statement (one by one when a key refers to
      // them: their line is looked up by rowid); a statement the engine refuses is played again row by row, a refused row goes the slow way.
      const fast = fastImport(db, design, columns, spec, source.exact === true, info);
      const batchRows = keyed ? 1 : Math.max(1, Math.min(FAST_ROWS, Math.floor(30000 / (fast?.columns ?? 1))));
      let flat: SqlValue[] = [];
      let queued: Rec[] = [];
      const flush = async (): Promise<void> => {
        const n = queued.length;
        if (n === 0) return;
        const rows = queued, values = flat;
        queued = []; flat = [];
        try {
          const r = fast!.statement(n).run(...values);
          if (keyed) lines.set(Number(r.lastInsertRowid), rows[0]!.line);
          imported += n;
        } catch (e) {
          if (!refusedByRules(e)) throw e; // a full disk, a lost connection: the import ends (and rolls back), the rows are not played again
          const w = fast!.columns;
          for (let k = 0; k < n; k++) {
            try {
              const r = fast!.statement(1).run(...values.slice(k * w, (k + 1) * w));
              if (keyed) lines.set(Number(r.lastInsertRowid), rows[k]!.line);
              imported++;
            } catch (e) {
              if (!refusedByRules(e)) throw e;
              await slowRow(rows[k]!, rows[k]!.line, true);
            }
          }
        }
      };
      let sinceTick = 0;
      for (const rec of source.records((done, total) => { pending = { done, total }; })) {
        const { line } = rec;
        if (first && (first = false, spec.hasHeader)) continue;
        read++;
        if (rec.unclosed) { await flush(); await logError('', line, texts.log.unclosed); } // read with the qualifier as text, imported if it converts (the rows before it have said theirs)
        if (fast && fast.add(rec, flat)) {
          for (const f of fast.emptyYesNo(rec)) nullYesNo.set(f, (nullYesNo.get(f) ?? 0) + 1);
          queued.push(rec);
          if (queued.length >= batchRows) await flush();
        } else {
          await flush(); // the rows before it are written first: numbering and duplicates are judged in file order
          await slowRow(rec, line, false);
        }
        if ((++sinceTick & 127) === 0 && Date.now() - last > 50) { await flush(); await tick(pending.done, pending.total); last = Date.now(); }
      }
      await flush();
      for (const x of laterIndexes) db.exec(x);
      // A row whose DEFERRABLE INITIALLY DEFERRED key has no parent passed its insert: logged like any noParent, then taken out
      // (older orphans of the table are not this import's business).
      const check = keyed ? db.prepare(`PRAGMA foreign_key_check(${quoteIdent(design.name)})`).all() as { rowid: number; parent: string; fkid: number }[] : [];
      for (const v of check) {
        const line = lines.get(v.rowid);
        if (line === undefined) continue;
        lines.delete(v.rowid);
        const col = (db.prepare('SELECT "from" AS c FROM pragma_foreign_key_list(?) WHERE id = ? ORDER BY seq').get(design.name, v.fkid) as { c: string }).c;
        const field = design.fields.find((fd) => sqliteSameName(fd.name, col))?.name ?? col;
        db.prepare(`DELETE FROM ${quoteIdent(design.name)} WHERE rowid = ?`).run(v.rowid);
        imported--;
        await logError(field, line, messageOf({ field, code: 'noParent', table: v.parent }, texts, design));
      }
      for (const [field, n] of nullYesNo) { await logError(field, 0, (texts.log.nullToNo ?? '{{count}}').replace('{{count}}', String(n))); changed += n; }
      await tick(pending.total, pending.total);
      const done: ImportResult = { ok: true, table: design.name, imported, errors, read, refused: read - imported, changed };
      if (elog.name()) done.errorTable = elog.name()!;
      return done;
    });
  } catch (e) {
    if (e instanceof ImportFailure) return e.result;
    // the session closed the connection (lock lost, base or window closed): SQLite rolled the whole import back
    if (!db.isOpen) throw new Error('bc:importInterrupted');
    throw e;
  }
}
