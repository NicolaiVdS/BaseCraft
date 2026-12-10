// Attachment fields (C5, format 1.5): bc_attachments. An Attachment cell holds the id of its set of files (NULL: none), so the
// files follow the row through a table rebuild, a Compact (VACUUM renumbers rowids) and a table copy. Everything here runs on
// the file that owns the table. The files of a row a CASCADE removes, of a dropped table or of a dropped field are removed by
// purgeOrphanSets (called by those operations, in their transaction, and by Compact as the safety net).
import type { DatabaseSync } from 'node:sqlite';
import { ATTACHMENT_MAX_BYTES, ATTACHMENT_PREVIEW_MAX_BYTES, attachmentName, attachmentType, type AttachmentFace, type AttachmentInfo } from '../../shared/attachments';
import { sameName, type FieldDef, type TableDesign } from '../../shared/field-types';
import { pictureDataUrl, sniffPicture } from '../../shared/pictures';
import { RowCap } from './read-cap';
import { quoteIdent, tableDesign } from './schema';
import { inTransaction } from './tx';

export type { AttachmentInfo };

const hasTable = (db: DatabaseSync): boolean => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='bc_attachments'").get();
/** The name of a stored file as every reader gets it: a plain file name (a base made elsewhere may hold anything). */
const plain = (raw: string): string => attachmentName(raw) ?? 'attachment';
export const attachmentFields = (design: TableDesign): FieldDef[] => design.fields.filter((f) => f.props.type === 'attachment');

/** SQL of what a datasheet shows for an Attachment column: the number of files (the stored value is the set id). */
export const attachmentCountSql = (db: DatabaseSync, fd: FieldDef): string =>
  hasTable(db) ? `(SELECT count(*) FROM bc_attachments WHERE set_id = ${quoteIdent(fd.name)})` : quoteIdent(fd.name);

function fieldOf(design: TableDesign, field: string): FieldDef {
  const fd = design.fields.find((f) => sameName(f.name, field));
  if (!fd || fd.props.type !== 'attachment') throw new Error('bc:invalidArgument');
  return fd;
}
const setOf = (db: DatabaseSync, design: TableDesign, fd: FieldDef, rowid: number): number | null => {
  const r = db.prepare(`SELECT ${quoteIdent(fd.name)} AS s FROM ${quoteIdent(design.name)} WHERE rowid = ?`).get(rowid) as { s: number | bigint | null } | undefined;
  if (!r) throw new Error('bc:notFound');
  return r.s === null ? null : Number(r.s);
};

export function listAttachments(db: DatabaseSync, table: string, field: string, rowid: number): AttachmentInfo[] {
  const design = tableDesign(db, table);
  const set = setOf(db, design, fieldOf(design, field), rowid);
  if (set === null || !hasTable(db)) return [];
  return db.prepare('SELECT id, name, type, length(data) AS bytes FROM bc_attachments WHERE set_id = ? ORDER BY id').all(set).map((r) => ({ ...r, id: Number(r.id), name: plain(String(r.name)), type: attachmentType(plain(String(r.name))), bytes: Number(r.bytes) })) as unknown as AttachmentInfo[];
}

/** `files` added to the set `set`: a name already in it becomes "name (2).ext"; an unusable name becomes "file". Returns the names as stored. */
function insertFiles(db: DatabaseSync, set: number, files: Iterable<{ name: string; data: Uint8Array }>): string[] {
  const taken = new Set((db.prepare('SELECT name FROM bc_attachments WHERE set_id = ?').all(set) as { name: string }[]).map((r) => r.name.toLowerCase()));
  const now = new Date().toISOString();
  const names: string[] = [];
  for (const f of files) {
    const base = attachmentName(f.name) ?? 'file';
    let name = base;
    const dot = base.lastIndexOf('.');
    const [stem, ext] = dot > 0 ? [base.slice(0, dot), base.slice(dot)] : [base, ''];
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${stem} (${i})${ext}`;
    taken.add(name.toLowerCase());
    db.prepare('INSERT INTO bc_attachments (set_id, name, type, data, created) VALUES (?, ?, ?, ?, ?)').run(set, name, attachmentType(name), f.data, now);
    names.push(name);
  }
  return names;
}

/** An imported cell's files as a new set (or added to `into`): names cleaned (path, Windows device name, forbidden characters) and made
 *  distinct as addAttachments does. Returns the set's id: the value of the Attachment cell. The caller checks the 25 MB limit. */
export function putAttachmentSet(db: DatabaseSync, files: Iterable<{ name: string; data: Uint8Array }>, into?: number): number {
  const set = into ?? Number((db.prepare('SELECT coalesce(max(set_id), 0) + 1 AS n FROM bc_attachments').get() as { n: number | bigint }).n);
  insertFiles(db, set, files);
  return set;
}

/** The files `files` (name + bytes) added to the row's cell. A name already in the set becomes "name (2).ext". Over 25 MB or an
 *  unusable name: bc:attachmentTooLarge / bc:invalidArgument, nothing added. Returns the names as stored. */
export function addAttachments(db: DatabaseSync, table: string, field: string, rowid: number, files: { name: string; data: Uint8Array }[]): string[] {
  const design = tableDesign(db, table);
  const fd = fieldOf(design, field);
  for (const f of files) {
    if (f.data.length > ATTACHMENT_MAX_BYTES) throw new Error('bc:attachmentTooLarge');
    if (attachmentName(f.name) === null) throw new Error('bc:invalidArgument');
  }
  return inTransaction(db, () => {
    let set = setOf(db, design, fd, rowid);
    if (set === null) {
      set = Number((db.prepare('SELECT coalesce(max(set_id), 0) + 1 AS n FROM bc_attachments').get() as { n: number | bigint }).n);
      db.prepare(`UPDATE ${quoteIdent(design.name)} SET ${quoteIdent(fd.name)} = ? WHERE rowid = ?`).run(set, rowid);
    }
    return insertFiles(db, set!, files);
  });
}

/** One file of the row's cell (its id must belong to that cell's set), or bc:notFound. */
function member(db: DatabaseSync, table: string, field: string, rowid: number, id: number) {
  const design = tableDesign(db, table);
  const fd = fieldOf(design, field);
  const set = setOf(db, design, fd, rowid);
  const row = set === null ? undefined : db.prepare('SELECT id, name, type, data FROM bc_attachments WHERE id = ? AND set_id = ?').get(id, set) as { id: number; name: string; type: string; data: Uint8Array } | undefined;
  if (!row) throw new Error('bc:notFound');
  return { design, fd, set: set!, row };
}

/** The first file of each row's cell: a picture as a data URL (PNG, JPEG, GIF, WebP of at most 8 MB, by signature), else its name and type.
 *  maxBytes (the web): more than one record that weigh more together is bc:tooLarge, counted as they are read. */
export function facesOf(db: DatabaseSync, table: string, field: string, rowids: number[], maxBytes?: number): (AttachmentFace | null)[] {
  const design = tableDesign(db, table);
  const fd = fieldOf(design, field);
  if (!hasTable(db)) return rowids.map(() => null);
  const q = db.prepare(`SELECT name, type, data FROM bc_attachments WHERE set_id = (SELECT ${quoteIdent(fd.name)} FROM ${quoteIdent(design.name)} WHERE rowid = ?) ORDER BY id LIMIT 1`);
  const cap = maxBytes === undefined ? undefined : new RowCap(maxBytes);
  return rowids.map((id) => {
    const r = q.get(id) as { name: string; type: string; data: Uint8Array } | undefined;
    if (!r) { cap?.add(null); return null; }
    const kind = r.data.length <= ATTACHMENT_PREVIEW_MAX_BYTES ? sniffPicture(r.data) : null;
    const face = { name: plain(r.name), type: attachmentType(plain(r.name)), src: kind ? pictureDataUrl(kind, r.data) : null };
    cap?.add(face);
    return face;
  });
}

export function getAttachment(db: DatabaseSync, table: string, field: string, rowid: number, id: number): { name: string; data: Uint8Array } {
  const { row } = member(db, table, field, rowid, id);
  return { name: plain(row.name), data: row.data };
}

/** A data URL of the file when it is a PNG, JPEG, GIF or WebP of at most 8 MB (by signature, not name), else null. */
export function previewAttachment(db: DatabaseSync, table: string, field: string, rowid: number, id: number): string | null {
  const { row } = member(db, table, field, rowid, id);
  const kind = row.data.length <= ATTACHMENT_PREVIEW_MAX_BYTES ? sniffPicture(row.data) : null;
  return kind ? pictureDataUrl(kind, row.data) : null;
}

/** Removes the file; the cell goes back to Null with its last file. */
export function removeAttachment(db: DatabaseSync, table: string, field: string, rowid: number, id: number): void {
  inTransaction(db, () => {
    const { design, fd, set } = member(db, table, field, rowid, id);
    db.prepare('DELETE FROM bc_attachments WHERE id = ?').run(id);
    if (!db.prepare('SELECT 1 FROM bc_attachments WHERE set_id = ?').get(set)) db.prepare(`UPDATE ${quoteIdent(design.name)} SET ${quoteIdent(fd.name)} = NULL WHERE rowid = ?`).run(rowid);
  });
}

/** Removes every set no Attachment cell references (CASCADE, dropped table or field, a delete by SQL). Skipped when a table
 *  cannot be read: never delete on a doubt. */
export function purgeOrphanSets(db: DatabaseSync): void {
  if (!hasTable(db) || !db.prepare('SELECT 1 FROM bc_attachments').get()) return;
  const refs: string[] = [];
  try {
    for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND substr(name, 1, 7) <> 'sqlite_' AND substr(name, 1, 3) <> 'bc_'").all() as { name: string }[]) {
      for (const fd of attachmentFields(tableDesign(db, name))) refs.push(`SELECT ${quoteIdent(fd.name)} FROM ${quoteIdent(name)} WHERE ${quoteIdent(fd.name)} IS NOT NULL`);
    }
  } catch { return; }
  db.exec(`DELETE FROM bc_attachments WHERE set_id NOT IN (${refs.length ? refs.join(' UNION ') : 'SELECT -1'})`);
}

/** After a table copy (`to` filled from `from`): every set of `to` is a copy of its own, so editing one table never changes the other. */
export function copySets(db: DatabaseSync, from: TableDesign, to: string): void {
  if (!hasTable(db)) return;
  for (const fd of attachmentFields(from)) {
    const off = Number((db.prepare('SELECT coalesce(max(set_id), 0) AS n FROM bc_attachments').get() as { n: number | bigint }).n);
    db.prepare(`INSERT INTO bc_attachments (set_id, name, type, data, created)
      SELECT set_id + ?, name, type, data, created FROM bc_attachments WHERE set_id IN (SELECT ${quoteIdent(fd.name)} FROM ${quoteIdent(to)}) ORDER BY id`).run(off);
    db.prepare(`UPDATE ${quoteIdent(to)} SET ${quoteIdent(fd.name)} = ${quoteIdent(fd.name)} + ? WHERE ${quoteIdent(fd.name)} IS NOT NULL`).run(off);
  }
}

/** What an export writes for an Attachment cell: the names of the row's files, « ; » between them (Null without any). */
export function attachmentNames(db: DatabaseSync, design: TableDesign, fd: FieldDef, rowid: number): string | null {
  if (!hasTable(db)) return null;
  const r = db.prepare(`SELECT name FROM bc_attachments WHERE set_id = (SELECT ${quoteIdent(fd.name)} FROM ${quoteIdent(design.name)} WHERE rowid = ?) ORDER BY id`).all(rowid) as { name: string }[];
  return r.length ? r.map((x) => plain(x.name)).join('; ') : null;
}
