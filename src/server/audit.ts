// The audit log (G2): one JSON object per line, appended. Logins and their failures, logouts, expiries, refused calls, limits. Never a password or a token.
// The file is rotated: when it would pass `maxBytes` it becomes `<file>.1`, the older ones move up (`.2`...) and the oldest of `files` in all goes.
import fs from 'node:fs';

export interface AuditEvent { ev: string; user?: string; ip?: string; [k: string]: string | number | boolean | undefined }
export interface Audit { log(e: AuditEvent): void; close(): void }
export interface AuditFiles {
  /** The size at which the file is rotated (10 MB). */
  maxBytes?: number;
  /** How many files are kept, the current one included (5). */
  files?: number;
}
export const DEFAULT_AUDIT_FILES: Required<AuditFiles> = { maxBytes: 10 * 1024 ** 2, files: 5 };

const cut = (v: unknown) => (typeof v === 'string' && v.length > 200 ? `${v.slice(0, 200)}...` : v);
/** JSON.stringify escapes newlines and control characters: a hostile user name cannot forge a line. */
export const line = (e: AuditEvent, now = new Date()): string => `${JSON.stringify({ t: now.toISOString(), ...Object.fromEntries(Object.entries(e).map(([k, v]) => [k, cut(v)])) })}\n`;

export function fileAudit(path: string, o: AuditFiles = {}): Audit {
  const maxBytes = o.maxBytes ?? DEFAULT_AUDIT_FILES.maxBytes, files = Math.max(1, o.files ?? DEFAULT_AUDIT_FILES.files);
  let fd: number | undefined, size = 0, failedAt = 0;
  const open = () => { fd = fs.openSync(path, 'a', 0o600); size = fs.fstatSync(fd).size; };
  const rotate = () => {
    if (fd !== undefined) fs.closeSync(fd);
    fd = undefined;
    for (let i = files - 1; i >= 1; i--) { // `.1` takes the current file, each older one moves up, the last one is replaced
      const from = i === 1 ? path : `${path}.${i - 1}`;
      if (fs.existsSync(from)) fs.renameSync(from, `${path}.${i}`);
    }
    if (files === 1) fs.rmSync(path, { force: true });
    open();
  };
  return {
    log: (e) => {
      const text = line(e);
      try {
        if (fd === undefined) open();
        { // the file was moved, deleted or replaced under us (logrotate, an operator): every line goes to the one at the path
          let same = false;
          try { const a = fs.statSync(path), b = fs.fstatSync(fd!); same = a.ino === b.ino && a.dev === b.dev; } catch { /* gone */ }
          if (!same) { try { fs.closeSync(fd!); } catch { /* gone */ } fd = undefined; open(); }
        }
        if (size > 0 && size + Buffer.byteLength(text) > maxBytes) { size = fs.fstatSync(fd!).size; if (size > 0 && size + Buffer.byteLength(text) > maxBytes) rotate(); } // the size is read again: a copytruncate of logrotate may have emptied the file
        size += fs.writeSync(fd!, text);
      } catch (err) { // a full or unwritable disk never stops the server: the line is lost, said once a minute
        if (Date.now() - failedAt > 60_000) { failedAt = Date.now(); console.error('audit log', (err as Error).message); }
        if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* gone */ } fd = undefined; }
      }
    },
    close: () => { if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* gone */ } fd = undefined; } },
  };
}
export const memoryAudit = (): Audit & { events: AuditEvent[] } => { const events: AuditEvent[] = []; return { events, log: (e) => { events.push(e); }, close: () => undefined }; };
