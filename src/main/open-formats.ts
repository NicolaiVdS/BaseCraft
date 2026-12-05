// File > Open (Access's Open dialog): the foreign formats BaseCraft turns into a new base by importing them.
import { closeSync, existsSync, openSync, readSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { FILE_EXTENSION } from './db/file-format';

export type OpenSourceKind = 'access' | 'excel' | 'text' | 'sqlite';

/** Extensions (no dot) of each kind, in the order of the dialog's filters. */
export const OPEN_EXTENSIONS: Record<OpenSourceKind, string[]> = {
  access: ['accdb', 'mdb', 'accde', 'mde', 'accda', 'mda'],
  excel: ['xlsx', 'xlsm'],
  text: ['txt', 'csv', 'tab', 'asc'],
  sqlite: ['sqlite', 'sqlite3', 'db', 'db3'],
};

/** The kind a file is opened as, by its extension; null: a BaseCraft base (or anything the base opener decides on). */
export function openSourceKind(path: string): OpenSourceKind | null {
  const ext = extname(path).slice(1).toLowerCase();
  return (Object.keys(OPEN_EXTENSIONS) as OpenSourceKind[]).find((k) => OPEN_EXTENSIONS[k].includes(ext)) ?? null;
}

/** The file starts with `header` (checked before a base is created for it). */
function startsWith(path: string, header: Buffer): boolean {
  let fd: number | undefined;
  try {
    fd = openSync(path, 'r');
    const b = Buffer.alloc(header.length);
    return readSync(fd, b, 0, header.length, 0) === header.length && b.equals(header);
  } catch { return false; } finally { if (fd !== undefined) closeSync(fd); }
}
export const hasSqliteSignature = (path: string): boolean => startsWith(path, Buffer.from('SQLite format 3\0', 'latin1'));
/** A workbook is a zip archive. */
export const hasZipSignature = (path: string): boolean => startsWith(path, Buffer.from([0x50, 0x4b, 0x03, 0x04]));

/** The base made for `src`: beside it, under its name, numbered when taken (never overwriting). */
export function newBasePath(src: string): string {
  const stem = basename(src, extname(src));
  let target = join(dirname(src), stem + FILE_EXTENSION);
  for (let n = 1; existsSync(target); n++) target = join(dirname(src), `${stem}${n}${FILE_EXTENSION}`);
  return target;
}
