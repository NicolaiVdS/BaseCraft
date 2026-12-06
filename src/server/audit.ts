// The audit log (G2): one JSON object per line, appended. Logins and their failures, logouts, expiries, refused calls, limits. Never a password or a token.
import fs from 'node:fs';

export interface AuditEvent { ev: string; user?: string; ip?: string; [k: string]: string | number | boolean | undefined }
export interface Audit { log(e: AuditEvent): void; close(): void }

const cut = (v: unknown) => (typeof v === 'string' && v.length > 200 ? `${v.slice(0, 200)}...` : v);
/** JSON.stringify escapes newlines and control characters: a hostile user name cannot forge a line. */
export const line = (e: AuditEvent, now = new Date()): string => `${JSON.stringify({ t: now.toISOString(), ...Object.fromEntries(Object.entries(e).map(([k, v]) => [k, cut(v)])) })}\n`;

export function fileAudit(path: string): Audit {
  const out = fs.createWriteStream(path, { flags: 'a', mode: 0o600 });
  out.on('error', (e) => console.error('audit log', e.message));
  return { log: (e) => { out.write(line(e)); }, close: () => { out.end(); } };
}
export const memoryAudit = (): Audit & { events: AuditEvent[] } => { const events: AuditEvent[] = []; return { events, log: (e) => { events.push(e); }, close: () => undefined }; };
