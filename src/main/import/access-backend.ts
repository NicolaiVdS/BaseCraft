// Access import of a split application: the back-end data files of a front-end's linked tables are found, opened and read to be
// migrated into the base (tables, rows, keys, indexes, field properties, relationships), instead of being linked read-only.
// The choice (BackEndPlan) reaches importAccess through a one-shot hand-off, set by the data process's host for the call that follows.
import fs from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type MDBReader from 'mdb-reader';
import type { AccessExport } from '../../shared/access-export';
import type { AccessBackEnd, BackEndPlan, ReportLine } from '../../shared/access-import';
import { sameName } from '../../shared/field-types';
import { uniqueName } from '../../shared/import-text';
import { inspectAccess, isJet3 } from '../links/access';
import { readFileStructure } from './access-file-structure';
import { readAccessExport, runAccessExport } from './access-export';
/** Beyond this a back-end is read whole into memory at the front-end's own warning size (1 GiB, session ACCESS_WARN_BYTES): the wizard warns. */
export const BACKEND_WARN_BYTES = 1024 * 1024 * 1024;
/** Beyond this (a Buffer's limit) it is not read: its tables are reported. */
export const BACKEND_MAX_BYTES = 2 * 1024 * 1024 * 1024 - 1;
const sizeOf = (f: string): number => { try { return fs.statSync(f).size; } catch { return 0; } };
import { accessLinkedTables, isAttachmentTable, key, onAnotherComputer, resolveBackEnd, type AccessLinkedTable } from './access-links';

type AccessLink = Extract<AccessLinkedTable, { kind: 'access' }>;
const baseName = (p: string) => p.split(/[\\/]/).pop()!;
const stateOf = (e: unknown): string => (e instanceof Error ? e.message.split('|')[1] ?? '' : '');

/** The plan with what only the data process knows: the passwords of this session, and the structure read by Microsoft Access. */
export interface PlanDeps extends BackEndPlan {
  passwordOf?: (file: string) => string | undefined;
  /** "Via Access": the export of a back-end (undefined: not available, the structure is read from the file). */
  structureOf?: (file: string) => Promise<AccessExport | undefined>;
}
let pending: PlanDeps | undefined;
/** ponytail: a module-level hand-off because session.ts is frozen for this batch; fold into importAccessTables's parameters when it is free. */
export const setBackEndPlan = (p: PlanDeps | undefined): void => { pending = p; };
/** Taken once by importAccess, so a plan never outlives the call it was made for. */
export const takeBackEndPlan = (): PlanDeps | undefined => { const p = pending; pending = undefined; return p; };

/** The linked tables pointing to a file the user located take the located path. */
export const withLocated = (linked: AccessLinkedTable[], located: Record<string, string> = {}): AccessLinkedTable[] =>
  linked.map((t) => (t.kind === 'access' && Object.hasOwn(located, t.database) ? { ...t, database: located[t.database]!, followed: true as const } : t));

/** The back-ends the front-end `importedFile` (its reader `front`) points to, for the wizard: found, or not. `probe` opens a found file
 *  (it throws bc:linkUnavailable|needsPassword|<path> when its password is not known, which sends the password prompt). */
export function backEndInfo(front: MDBReader, importedFile: string, probe: (file: string) => void, exists?: (p: string) => boolean): AccessBackEnd[] {
  const out = new Map<string, AccessBackEnd>();
  const self = key(importedFile);
  for (const t of accessLinkedTables0(front)) {
    let g = out.get(t.database);
    if (!g) {
      const file = resolveBackEnd(t.database, importedFile, exists);
      if (file !== null && key(file) === self) continue; // the file itself: reported as sameFile by the import
      g = { stored: t.database, name: baseName(t.database), tables: 0, ...(file !== null ? { path: file } : {}), ...(file === null && onAnotherComputer(t.database, importedFile) ? { remote: true as const } : {}), ...(file !== null && sizeOf(file) > BACKEND_WARN_BYTES ? { large: true as const } : {}) };
      out.set(t.database, g);
      if (file !== null) { try { probe(file); } catch (e) { if (stateOf(e) === 'needsPassword') throw e; } } // unreadable otherwise: said by the import
    }
    g.tables++;
  }
  return [...out.values()];
}
const accessLinkedTables0 = (r: MDBReader): AccessLink[] => accessLinkedTables(r).filter((t): t is AccessLink => t.kind === 'access');

export interface BackEndTable { remote: string; name: string; table: ReturnType<MDBReader['getTable']>; jet3: boolean; structure?: AccessExport; relations: Map<string, string> }
export interface LoadedBackEnd { file: string; r: MDBReader; tables: BackEndTable[] }

/** Opens the back-ends of `linked` and lists their tables with the local names they take: a linked table keeps the front-end's name (its
 *  forms and queries are bound to it), a table nobody links keeps its own; every name free in `taken`. What cannot be migrated is a line
 *  of the report. `known`: the front-end's link names, for the queries and forms (`remote`: its name in the front-end). */
export async function loadBackEnds(linked: AccessLinkedTable[], importedFile: string, plan: PlanDeps, open: (p: string) => MDBReader, taken: string[], exists?: (p: string) => boolean):
  Promise<{ backEnds: LoadedBackEnd[]; known: { remote: string; name: string }[]; lines: ReportLine[] }> {
  const lines: ReportLine[] = [];
  const skip = (object: string, reason: string) => lines.push({ code: 'tableLinked', object, reason });
  const groups = new Map<string, { file: string; links: AccessLink[] }>();
  const where = new Map<string, string | null>();
  const self = key(importedFile);
  for (const t of linked) {
    if (t.kind === 'other') { skip(t.name, 'otherSource'); continue; }
    if (!where.has(t.database)) where.set(t.database, resolveBackEnd(t.database, importedFile, exists, t.followed === true));
    const file = where.get(t.database)!;
    if (file === null) { skip(t.name, 'fileMissing'); continue; }
    if (key(file) === self) { skip(t.name, 'sameFile'); continue; }
    const g = groups.get(key(file)) ?? { file, links: [] };
    g.links.push(t);
    groups.set(key(file), g);
  }
  const backEnds: LoadedBackEnd[] = [];
  const known: { remote: string; name: string }[] = [];
  for (const { file, links } of groups.values()) {
    if (sizeOf(file) > BACKEND_MAX_BYTES) { for (const t of links) skip(t.name, 'tooLarge'); continue; }
    let r: MDBReader;
    try { r = open(file); } catch { for (const t of links) skip(t.name, 'cannotOpen'); continue; }
    const jet3 = isJet3(r);
    let structure: AccessExport | undefined;
    try { structure = await plan.structureOf?.(file); } catch { structure = undefined; }
    if (!structure) {
      let tables: ReturnType<typeof readFileStructure>;
      try { tables = readFileStructure(r, fs.readFileSync(file), plan.passwordOf?.(file)); } catch { tables = undefined; } // as a file without structure
      if (tables) structure = { manifest: { format: 1, accessVersion: '', source: baseName(file), objects: [], errors: [] }, tables };
    }
    const offered = inspectAccess(r, { files: true }).filter((t) => !isAttachmentTable(t.name));
    const out: BackEndTable[] = [];
    const relations = new Map<string, string>();
    const bound = new Set<string>();
    for (const l of links) {
      const t = offered.find((o) => sameName(o.name, l.foreign));
      if (!t) { skip(l.name, 'notInFile'); continue; }
      if (bound.has(t.name)) { const local = relations.get(t.name); if (local !== undefined) known.push({ remote: l.name, name: local }); continue; } // two links to one table: the first gives the name, the second name reads the same table
      bound.add(t.name);
      if (t.unsupported) { lines.push({ code: 'tableUnsupported', object: t.name, reason: t.unsupported }); continue; }
      const name = uniqueName(l.name.normalize('NFC'), taken);
      taken.push(name);
      out.push({ remote: t.name, name, table: r.getTable(t.name), jet3, ...(structure ? { structure } : {}), relations });
      relations.set(t.name, name);
      known.push({ remote: l.name, name });
    }
    for (const t of offered) {
      if (bound.has(t.name)) continue;
      if (t.unsupported) { lines.push({ code: 'tableUnsupported', object: t.name, reason: t.unsupported }); continue; }
      const name = uniqueName(t.name.normalize('NFC'), taken);
      taken.push(name);
      out.push({ remote: t.name, name, table: r.getTable(t.name), jet3, ...(structure ? { structure } : {}), relations });
      relations.set(t.name, name);
    }
    backEnds.push({ file, r, tables: out });
    lines.push({ code: 'backEndMigrated', object: baseName(file), n: out.length });
  }
  return { backEnds, known, lines };
}

/** "Via Access": the export of the back-end `file` by Microsoft Access (hidden), read back; undefined when it fails or is stopped. */
export function accessStructureOf(d: { script: string; password?: (file: string) => string | undefined; stopped: () => boolean; tick?: (done: number, total: number) => void }): (file: string) => Promise<AccessExport | undefined> {
  return async (file) => {
    const temp = fs.mkdtempSync(path.join(tmpdir(), 'basecraft-export-'));
    const out = path.join(temp, 'out');
    fs.mkdirSync(out);
    const abort = new AbortController();
    const watch = setInterval(() => { if (d.stopped()) abort.abort(); }, 500);
    try {
      const run = await runAccessExport({ script: d.script, source: file, out, ...(d.password?.(file) !== undefined ? { password: d.password(file)! } : {}), signal: abort.signal, ...(d.tick ? { tick: d.tick } : {}) });
      if (!run.ok) return undefined;
      const read = readAccessExport(out, baseName(file));
      return read.ok ? read.export : undefined;
    } finally {
      clearInterval(watch);
      await rm(temp, { recursive: true, force: true, maxRetries: 20, retryDelay: 300 }).catch(() => undefined);
    }
  };
}
