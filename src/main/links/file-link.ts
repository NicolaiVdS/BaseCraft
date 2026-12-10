// Linked text files and Excel sheets: read-only, read into an in-memory SQLite copy (like the Access link). Nothing is written
// to the file or beside it. A value that does not convert is Null; a short text longer than its size is cut, as the import does.
import { statSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { openMemory } from '../db/memory-db';
import { coerce } from '../../shared/coerce';
import { MAX_EXCEL_BYTES, EXCEL_SPEC } from '../../shared/exchange';
import { quoteIdent, sameName, type FieldDef, type TableDesign } from '../../shared/field-types';
import { checkFieldCount, IMPORT_TYPES, importFieldProps, normalizeValue, specLocale, type ImportField, type ImportSpec } from '../../shared/import-text';
import type { LocaleInfo } from '../../shared/locale-format';
import { registerFunctions, SYSTEM_DDL } from '../db/file-format';
import { createTable } from '../db/schema';
import { inTransaction } from '../db/tx';
import { readSheet } from '../exchange/excel-read';
import { resolveEncoding } from '../import/text-import';
import { readRecords } from '../import/text-parse';
import type { ExcelLinkProps, TextLinkProps } from './store';

const cannotOpen = (path: string) => new Error(`bc:linkUnavailable|cannotOpen|${path}`);

/** The table of a link: the non-skipped fields, no primary key, no index. */
export function fileLinkDesign(name: string, fields: ImportField[]): TableDesign {
  return { name, fields: fields.filter((f) => !f.skip).map((f) => ({ name: f.name, props: { ...importFieldProps(f), indexed: 'no' } })) };
}

const validFields = (fields: unknown): fields is ImportField[] =>
  Array.isArray(fields) && fields.every((f) => f && typeof f.name === 'string' && (IMPORT_TYPES as readonly string[]).includes(f.type));

/** Creates the link's table in `db` and fills it from `records` (first one the header when `hasHeader`). */
function fill(db: DatabaseSync, path: string, name: string, spec: ImportSpec, columns: string[] | undefined, records: Iterable<string[]>, region: LocaleInfo): void {
  if (!validFields(spec.fields)) throw cannotOpen(path);
  checkFieldCount(spec.fields.length); // a stored link may list any number: refused before the table is made
  const design = fileLinkDesign(name.normalize('NFC'), spec.fields);
  createTable(db, design);
  const info = specLocale(spec, region);
  const kept = spec.fields.map((f, i) => ({ f, i })).filter((x) => !x.f.skip);
  const defs: FieldDef[] = design.fields;
  const insert = db.prepare(`INSERT INTO ${quoteIdent(design.name)} (${defs.map((d) => quoteIdent(d.name)).join(', ')}) VALUES (${defs.map(() => '?').join(', ')})`);
  let src: number[] | undefined; // file column of each kept field (-1: not found)
  let first = true;
  for (const rec of records) {
    if (first) {
      first = false;
      if (spec.hasHeader) {
        const header = rec.map((c, i) => (i === 0 ? c.replace(/^﻿/, '') : c));
        if (columns) { const taken = new Set<number>(); src = columns.map((c) => { const j = header.findIndex((h, n) => !taken.has(n) && sameName(h, c)); if (j >= 0) taken.add(j); return j; }); } // by occurrence: two same-named columns take two distinct cells
        continue;
      }
    }
    insert.run(...kept.map(({ f, i }, k) => {
      const col = src ? src[i] ?? -1 : i;
      let raw = col < 0 ? undefined : rec[col];
      if (raw === undefined) return null;
      const t = f.type;
      const v = normalizeValue(raw, t === 'longInteger' || t === 'double' || t === 'currency' ? 'number' : t === 'dateTime' ? 'dateTime' : 'text', spec);
      if (v === null) return null;
      raw = v;
      const size = defs[k].props.type === 'shortText' ? defs[k].props.size ?? 255 : Infinity;
      if ([...raw.trim()].length > size) raw = [...raw.trim()].slice(0, size).join('');
      const c = coerce(defs[k], raw, info);
      return c.ok ? (c.value as string | number | null) : null;
    }));
  }
}

function newCache(): DatabaseSync {
  const db = openMemory();
  registerFunctions(db);
  for (const ddl of SYSTEM_DDL) db.exec(ddl);
  return db;
}

/** An in-memory, query_only copy of a text file, one table per link. bc:fileTooLarge over MAX_EXCEL_BYTES. */
export function buildTextCache(path: string, links: { name: string; props: TextLinkProps }[], region: LocaleInfo): DatabaseSync {
  if (statSync(path).size > MAX_EXCEL_BYTES) throw new Error('bc:fileTooLarge');
  const db = newCache();
  try {
    inTransaction(db, () => {
      for (const { name, props } of links) {
        const encoding = resolveEncoding(path, props.spec.encoding);
        fill(db, path, name, props.spec, props.columns, readRecords(path, { spec: props.spec, encoding }), region);
      }
    });
    db.exec('PRAGMA query_only=ON');
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}

/** The same for the sheets of a workbook; `missing`: the links whose sheet is gone (their table is not created). */
export async function buildExcelCache(path: string, links: { name: string; remote: string; props: ExcelLinkProps }[], region: LocaleInfo): Promise<{ db: DatabaseSync; missing: string[] }> {
  if (statSync(path).size > MAX_EXCEL_BYTES) throw new Error('bc:fileTooLarge');
  const { sheets } = await readSheet(path, null);
  const db = newCache();
  try {
    const missing: string[] = [];
    const loaded: { l: (typeof links)[number]; records: string[][] }[] = [];
    for (const l of links) {
      if (!sheets.includes(l.remote)) missing.push(l.name);
      else loaded.push({ l, records: (await readSheet(path, l.remote)).records });
    }
    inTransaction(db, () => {
      for (const { l, records } of loaded) fill(db, path, l.name, { ...EXCEL_SPEC, hasHeader: l.props.hasHeader, fields: l.props.fields }, l.props.columns, records, region);
    });
    db.exec('PRAGMA query_only=ON');
    return { db, missing };
  } catch (e) {
    db.close();
    throw e;
  }
}
