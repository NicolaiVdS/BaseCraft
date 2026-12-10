// Where objects are copied from and to: another BaseCraft file. The source is only read (a read-only connection; an older format is read through
// a temporary upgraded copy, the file itself is never touched); the target is taken as any writer takes a base: its lock, written in one transaction.
// A runtime base (.basecraftr) is neither: its design is closed, as Access refuses an .accde.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { isRuntimeBase } from '../../shared/product';
import { bcError } from '../ipc-validate';
import { BaseFileError, openBaseFile, type OpenedBase } from './file-format';
import { typed } from './copy-file';
import { acquireLock } from './lock';
import { othersPresent } from './presence';

/** Runs `fn` on a read-only view of the base `file`. `upgraded`: it was read through an upgraded copy. */
export function withSource<T>(file: string, appVersion: string, fn: (db: DatabaseSync, upgraded: boolean) => T): T {
  if (isRuntimeBase(file)) throw new Error('bc:runtimeSource');
  let temp: string | undefined;
  let opened: OpenedBase;
  try {
    try {
      opened = openBaseFile(file, 'readOnly', appVersion);
    } catch (e) {
      if (!(e instanceof BaseFileError && e.code === 'needsMigration')) throw e;
      temp = fs.mkdtempSync(path.join(tmpdir(), 'bccopy-src-'));
      const copy = path.join(temp, 'source.basecraft');
      fs.copyFileSync(file, copy);
      opened = openBaseFile(copy, 'write', appVersion); // upgraded here, in the copy
    }
  } catch (e) {
    if (temp) fs.rmSync(temp, { recursive: true, force: true });
    throw bcError(e, file);
  }
  try {
    return fn(opened.db, temp !== undefined);
  } finally {
    try { opened.db.close(); } finally { if (temp) fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
  }
}

/** Runs `fn` on the base `file` opened for writing, under its lock; refused when another window, script or workstation has it. */
export function withTarget<T>(file: string, appVersion: string, fn: (db: DatabaseSync) => T): T {
  try { return withTargetRaw(file, appVersion, fn); } catch (e) { const x = e as { code?: unknown; errcode?: unknown }; throw typeof x?.code === 'string' || typeof x?.errcode === 'number' ? typed(e, file) : e; } // a missing folder, a read-only file: the messages of the copy, never the system's words
}
function withTargetRaw<T>(file: string, appVersion: string, fn: (db: DatabaseSync) => T): T {
  if (isRuntimeBase(file)) throw new Error('bc:runtimeSource');
  if (!fs.existsSync(path.dirname(file))) throw new Error('bc:copyFailed|ENOENT|no folder');
  const got = acquireLock(file, `copy-${randomUUID()}`);
  if (got.status === 'heldByOther') throw new Error('bc:targetInUse|copy');
  if (got.status === 'cannotLock') throw new Error('bc:copyFailed|EBUSY|cannotLock');
  try {
    if (othersPresent(file, '').length) throw new Error('bc:targetInUse|copy');
    let opened: OpenedBase;
    try { opened = openBaseFile(file, 'write', appVersion); } catch (e) { throw bcError(e, file); }
    try { return fn(opened.db); } finally { opened.db.close(); }
  } finally {
    got.lock.release();
  }
}
