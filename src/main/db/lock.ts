import fs from 'node:fs';
import os from 'node:os';
import type { LockInfo } from '../../shared/api';
import { isNetworkPath } from '../trust';
import { sleepSync } from './tx';
export type { LockInfo };

export const HEARTBEAT_MS = 10_000, STALE_AFTER_MS = 30_000;
/** A heartbeat() of a lock beaten less than this ago (by itself or by the main process's keepAlive) only checks that the file is still ours and writes nothing: a save
 *  beats the lock first (session.ts writeDb), and the write to the file is most of what a save costs on a share. Far under STALE_AFTER_MS: nobody can take the lock over meanwhile. */
export const BEAT_MIN_MS = 2_000;
export interface LockDeps {
  now?: () => number;
  writeExclusive?: (path: string, data: string) => void;
  writeInPlace?: (path: string, data: string) => void; // default: r+ (no truncate)
  readText?: (path: string) => string;
  hostname?: () => string; // default os.hostname(): who counts as "this host" for stale judging, and the host we write
  user?: () => string; // default os.userInfo().username
  local?: (basePath: string) => boolean; // default: not a network path
  pidAlive?: (pid: number) => boolean; // default: signal 0 (db-tools-02: a lock of this PC whose process is gone is stale at once)
}
export type LockResult =
  | { status: 'acquired'; lock: HeldLock }
  | { status: 'heldByOther'; info: LockInfo; stale: boolean }
  | { status: 'cannotLock'; reason: string };
export interface HeldLock { info: LockInfo; heartbeat(): 'ok' | 'lost'; release(): void }

const CANNOT_LOCK = new Set(['EACCES', 'EPERM', 'EROFS']);
const defaultWriteInPlace = (p: string, data: string) => fs.writeFileSync(p, data, { flag: 'r+' });
/** Signal 0 only asks whether the process exists: EPERM means it does (another user's), ESRCH that it is gone. */
const defaultPidAlive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch (e) { return errCode(e) !== 'ESRCH'; } };
const defaultWriteExclusive = (p: string, data: string) => fs.writeFileSync(p, data, { flag: 'wx' });

// Raw file text behind each LockInfo we returned, so take-over compares bytes, not parsed fields
// (an empty or garbage lock file has no meaningful fields).
const rawOf = new WeakMap<LockInfo, string>();

export function lockPathFor(basePath: string): string { return `${basePath}.lock`; }

const errCode = (e: unknown) => (e as NodeJS.ErrnoException)?.code;

function readLock(lockPath: string, deps: LockDeps = {}): { raw: string; info: LockInfo; readable: boolean; readError: boolean } | null {
  let raw: string;
  let readError = false;
  try { raw = (deps.readText ?? ((p) => fs.readFileSync(p, 'utf8')))(lockPath); } catch (e) {
    if (errCode(e) === 'ENOENT') return null;
    raw = '';
    readError = true;
  }
  let readable = false;
  let info: LockInfo = { user: '?', host: '?', pid: 0, sessionId: '?', heartbeatAt: new Date(0).toISOString() };
  try {
    const j = JSON.parse(raw);
    if (j && typeof j.sessionId === 'string' && typeof j.heartbeatAt === 'string' && !Number.isNaN(Date.parse(j.heartbeatAt))) {
      info = { user: String(j.user ?? '?'), host: String(j.host ?? '?'), pid: Number(j.pid) || 0, sessionId: j.sessionId, heartbeatAt: j.heartbeatAt };
      readable = true;
    }
  } catch { /* unparsable: keep placeholder */ }
  rawOf.set(info, raw);
  return { raw, info, readable, readError };
}

function newInfo(sessionId: string, deps: LockDeps): LockInfo {
  return { user: os.userInfo().username, host: (deps.hostname ?? os.hostname)(), pid: process.pid, sessionId, heartbeatAt: new Date((deps.now ?? Date.now)()).toISOString() };
}

/** Writes our beat in place. A lock silent for long (a frozen process, a PC that slept) may be under a take-over at this very moment, and the write would land
 *  on the taker's new lock: then only under the take-over's own guard, the lock read again; a guard already there means it is being taken: lost. */
function beat(lockPath: string, next: LockInfo, since: number, deps: LockDeps): boolean {
  const write = (): boolean => { try { (deps.writeInPlace ?? defaultWriteInPlace)(lockPath, JSON.stringify(next)); return true; } catch { return false; } };
  if (since < STALE_AFTER_MS / 2) return write();
  const guard = `${lockPath}.takeover`;
  try { fs.writeFileSync(guard, String(process.pid), { flag: 'wx' }); } catch { return false; }
  try { return readLock(lockPath, deps)?.info.sessionId === next.sessionId && write(); } finally { try { fs.rmSync(guard, { force: true }); } catch { /* left: stale after 10 s */ } }
}

function held(basePath: string, info: LockInfo, deps: LockDeps): HeldLock {
  const lockPath = lockPathFor(basePath);
  const now = deps.now ?? Date.now;
  const lock: HeldLock = {
    info,
    heartbeat() {
      const cur = readLock(lockPath, deps);
      if (!cur || cur.info.sessionId !== info.sessionId) return 'lost';
      const since = now() - Date.parse(cur.info.heartbeatAt);
      if (cur.readable && since >= 0 && since < BEAT_MIN_MS) return 'ok'; // beaten a moment ago, still ours: nothing to write
      const next = { ...lock.info, heartbeatAt: new Date(now()).toISOString() };
      if (!beat(lockPath, next, since, deps)) return 'lost';
      lock.info = next;
      return 'ok';
    },
    release() { releaseIfOurs(basePath, info.sessionId, deps); },
  };
  return lock;
}

function create(basePath: string, sessionId: string, deps: LockDeps): LockResult | 'exists' {
  const lockPath = lockPathFor(basePath);
  const info = newInfo(sessionId, deps);
  try { (deps.writeExclusive ?? defaultWriteExclusive)(lockPath, JSON.stringify(info)); } catch (e) {
    const code = errCode(e);
    if (code === 'EEXIST') return 'exists';
    if (code && CANNOT_LOCK.has(code)) return { status: 'cannotLock', reason: code };
    throw e;
  }
  return { status: 'acquired', lock: held(basePath, info, deps) };
}

// First sight, in this process, of the bytes of each lock another host wrote (see isStale).
// ponytail: one entry per lock path seen, never pruned (a few bytes each); prune on release if a long-running host ever sees thousands.
const seen = new Map<string, { raw: string; since: number }>();

/** R13. This host's lock: `now - heartbeatAt` (one clock). Another host's lock: its bytes unchanged for STALE_AFTER_MS of OUR clock,
 *  counted from the first time this process saw them (workstation clocks may disagree, so its heartbeatAt is never compared to ours).
 *  Unreadable: stale at once. */
function isStale(lockPath: string, cur: { raw: string; info: LockInfo; readable: boolean }, deps: LockDeps): boolean {
  if (!cur.readable) return true;
  const now = (deps.now ?? Date.now)();
  if (cur.info.host === (deps.hostname ?? os.hostname)()) {
    // this PC: a holder whose process no longer exists (a crash, then a restart at once) is taken over without the wait;
    // one that lives (this process included) never is, whatever its heartbeat says
    if (heldByDeadProcess(lockPath.replace(/\.lock$/, ''), cur.info, deps)) return true;
    return now - Date.parse(cur.info.heartbeatAt) > STALE_AFTER_MS;
  }
  const first = seen.get(lockPath);
  if (first?.raw === cur.raw) return now - first.since > STALE_AFTER_MS;
  seen.set(lockPath, { raw: cur.raw, since: now });
  return false;
}

/** Main process heartbeat while the data process is busy: rewrites the heartbeat of the lock only if it is still ours. */
export function keepAlive(basePath: string, sessionId: string, deps: LockDeps = {}): 'ok' | 'lost' {
  const lockPath = lockPathFor(basePath);
  const cur = readLock(lockPath, deps);
  if (!cur || !cur.readable || cur.info.sessionId !== sessionId) return 'lost';
  // same fields, same length (fixed-length ISO date): an in-place write leaves no tail
  const now = (deps.now ?? Date.now)();
  return beat(lockPath, { ...cur.info, heartbeatAt: new Date(now).toISOString() }, now - Date.parse(cur.info.heartbeatAt), deps) ? 'ok' : 'lost';
}

/** Removes the lock if it carries our session id (after a close, a crash or a kill of the data process). */
export function releaseIfOurs(basePath: string, sessionId: string, deps: LockDeps = {}): void {
  const lockPath = lockPathFor(basePath);
  try {
    const cur = readLock(lockPath, deps);
    if (cur && cur.info.sessionId === sessionId) fs.unlinkSync(lockPath);
  } catch { /* already gone or inaccessible: nothing to release */ }
}

/** Current holder as seen from outside (null when there is no lock file); the info object is valid for takeOverStaleLock. */
export function peekLock(basePath: string, deps: LockDeps = {}): Extract<LockResult, { status: 'heldByOther' }> | null {
  const lockPath = lockPathFor(basePath);
  const cur = readLock(lockPath, deps);
  if (!cur) return null;
  return { status: 'heldByOther', info: cur.info, stale: isStale(lockPath, cur, deps) };
}

/** db-tools-02: the lock of a process of THIS PC, of the same user, on a LOCAL disk, whose process no longer exists (a crash, a restart at once) is taken
 *  over without the wait. Never a living process's, never another computer's: on a share the machine name and the process number prove nothing (cloned
 *  PCs), the heartbeat rule stays. */
function heldByDeadProcess(basePath: string, info: LockInfo, deps: LockDeps): boolean {
  return info.host === (deps.hostname ?? os.hostname)() && info.user === (deps.user ?? (() => os.userInfo().username))() && info.pid > 0
    && (deps.local ?? ((p) => !isNetworkPath(p, process.platform)))(basePath) && !(deps.pidAlive ?? defaultPidAlive)(info.pid);
}

export function acquireLock(basePath: string, sessionId: string, deps: LockDeps = {}): LockResult {
  const r = acquireOnce(basePath, sessionId, deps);
  return r.status === 'heldByOther' && heldByDeadProcess(basePath, r.info, deps) ? takeOverStaleLock(basePath, r.info, sessionId, deps) : r;
}

function acquireOnce(basePath: string, sessionId: string, deps: LockDeps): LockResult {
  for (let i = 0; i < 3; i++) {
    const r = create(basePath, sessionId, deps);
    if (r !== 'exists') return r;
    const other = peekLock(basePath, deps);
    // our own session id: the data process restarted (Stop) under the same opening. Adopted, with a fresh heartbeat,
    // rewritten in place like a heartbeat (never emptied, even for an instant); a shorter pid is padded with spaces.
    if (other && other.info.sessionId === sessionId) {
      const info = newInfo(sessionId, deps);
      const text = JSON.stringify(info);
      const pad = Math.max(0, Buffer.byteLength(rawOf.get(other.info) ?? '') - Buffer.byteLength(text));
      try { (deps.writeInPlace ?? defaultWriteInPlace)(lockPathFor(basePath), text + ' '.repeat(pad)); } catch (e) {
        const code = errCode(e);
        if (code && CANNOT_LOCK.has(code)) return { status: 'cannotLock', reason: code };
        throw e;
      }
      return { status: 'acquired', lock: held(basePath, info, deps) };
    }
    if (other) return other;
    // lock vanished between EEXIST and read: retry
  }
  return { status: 'cannotLock', reason: 'EEXIST' };
}

/** One take-over at a time per lock: a guard file made exclusively (`<lock>.takeover`). Under it the lock is read again, compared with what the caller
 *  observed, and removed only if it is still that one: while it exists nobody can create another, so the removal never hits a live lock, and the
 *  exclusive creation that follows has one winner. A guard older than GUARD_STALE_MS (its maker died) is moved away by a rename, which one process wins. */
const GUARD_STALE_MS = 10_000;
const BUSY = new Set(['EEXIST', 'EPERM', 'EBUSY', 'EACCES']);

export function takeOverStaleLock(basePath: string, observed: LockInfo, sessionId: string, deps: LockDeps = {}): LockResult {
  const lockPath = lockPathFor(basePath);
  const guard = `${lockPath}.takeover`;
  for (let i = 0; i < 80; i++) {
    try { fs.writeFileSync(guard, String(process.pid), { flag: 'wx' }); } catch (e) {
      const code = errCode(e);
      if (code === 'ENOENT' || (code && !BUSY.has(code))) { if (code && CANNOT_LOCK.has(code)) return { status: 'cannotLock', reason: code }; throw e; }
      // someone else is taking it over: wait, and look again (they may be done, the lock replaced)
      try {
        if (Date.now() - fs.statSync(guard).mtimeMs > GUARD_STALE_MS) {
          const own = `${guard}.old-${process.pid}`;
          fs.renameSync(guard, own);   // one process wins this rename
          if (Date.now() - fs.statSync(own).mtimeMs > GUARD_STALE_MS) fs.rmSync(own, { force: true });
          else { try { fs.linkSync(own, guard); } catch { /* a newer guard is there */ } fs.rmSync(own, { force: true }); }   // ponytail: a live guard moved by mistake is put back
        }
      } catch { /* gone or moved meanwhile */ }
      sleepSync(25);
      const now = readLock(lockPath, deps);
      if (!now) return acquireOnce(basePath, sessionId, deps);
      if (!now.readError && now.raw !== (rawOf.get(observed) ?? now.raw) && rawOf.has(observed)) return peekLock(basePath, deps) ?? acquireOnce(basePath, sessionId, deps);
      continue;
    }
    try { return takeOverGuarded(basePath, observed, sessionId, deps); } finally { try { fs.rmSync(guard, { force: true }); } catch { /* left: stale after 10 s */ } }
  }
  return peekLock(basePath, deps) ?? { status: 'heldByOther', info: observed, stale: true };
}

function takeOverGuarded(basePath: string, observed: LockInfo, sessionId: string, deps: LockDeps): LockResult {
  const lockPath = lockPathFor(basePath);
  const cur = readLock(lockPath, deps);
  if (cur) {
    // Could not read it: it may be live, never remove what we cannot see.
    if (cur.readError) return { status: 'heldByOther', info: observed, stale: isStale(lockPath, cur, deps) };
    const same = rawOf.has(observed)
      ? cur.raw === rawOf.get(observed)
      : cur.info.sessionId === observed.sessionId && cur.info.heartbeatAt === observed.heartbeatAt;
    if (!same) return peekLock(basePath, deps) ?? acquireOnce(basePath, sessionId, deps);
    // The holder may have heartbeated since we observed it (or its process lives).
    const dead = heldByDeadProcess(basePath, cur.info, deps);
    if (cur.readable && !dead && !isStale(lockPath, cur, deps)) return { status: 'heldByOther', info: cur.info, stale: false };
    try { fs.unlinkSync(lockPath); } catch (e) { if (errCode(e) !== 'ENOENT') { if (BUSY.has(errCode(e) ?? '')) return peekLock(basePath, deps) ?? acquireOnce(basePath, sessionId, deps); throw e; } }
  }
  return acquireOnce(basePath, sessionId, deps);
}
