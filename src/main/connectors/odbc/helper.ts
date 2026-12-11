// The native ODBC helper (native/odbc-helper/bc-odbc.c): one process per connection, JSON lines both ways, plain ASCII. A text
// travels as its bytes, one character per byte (charset.ts decodes and encodes). The helper ending rejects every waiting request
// as a lost connection (`lost: true`, as the server connectors mark it; so does a SQLSTATE 08xxx), and a Stop or a timeout kills
// it (the server rolls back an open transaction).
import { spawn } from 'node:child_process';
import { decodeText, fromWire, toWire } from './charset';

/** The driver's SQLGetInfo masks (sqlext.h SQL_FN_*, SQL_FN_TSI_*, SQL_OJ_*). */
export interface OdbcFunctions { string?: number; numeric?: number; timedate?: number; system?: number; convert?: number; add?: number; diff?: number; oj?: number }
export interface HelperInfo { dbms: string; version: string; quote: string; txn: boolean; absolute: boolean;
  /** Null sorts as the lowest value (first ascending, last descending: as Access). */
  nullsLow: boolean; functions: OdbcFunctions; likeEscape: boolean }
export interface Helper {
  readonly info: HelperInfo;
  /** One request: its answer, or bc:serverError|<state>|<driver message> (secrets masked). */
  call<T = Record<string, unknown>>(op: string, args?: Record<string, unknown>): Promise<T>;
  /** Ends the helper; what waits rejects with `e` (default: a lost connection), a later call as lost and never sent. */
  kill(e?: Error): void;
}
interface Answer { id: number; error?: { state: string; message: string } }

/** JSON with every character past ASCII escaped: the helper reads one character per byte. */
export const wire = (o: unknown): string => JSON.stringify(o).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
const lostError = (why: string): Error => Object.assign(new Error(why), { lost: true });

/** Starts `command` and opens `connection` (bytes in the source's character set); `secrets` are masked out of every error text. */
export async function openHelper(command: string[], connection: Buffer, secrets: string[] = []): Promise<Helper> {
  const mask = (s: string) => secrets.filter(Boolean).reduce((t, x) => t.split(x).join('***'), s);
  const text = (s: string) => decodeText(fromWire(s));
  const child = spawn(command[0]!, command.slice(1), { windowsHide: true });
  const waiting = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
  let next = 1; let ended: Error | null = null; let rest = ''; let err = '';
  const end = (e: Error) => {
    if (ended) return;
    ended = Object.assign(new Error(e.message), { lost: true, unsent: true });
    for (const w of waiting.values()) w.reject(e);
    waiting.clear();
  };
  child.stdout.setEncoding('latin1').on('data', (d: string) => {
    rest += d;
    for (let i = rest.indexOf('\n'); i >= 0; i = rest.indexOf('\n')) {
      const line = rest.slice(0, i);
      rest = rest.slice(i + 1);
      let a: Answer;
      try { a = JSON.parse(line) as Answer; } catch { kill(lostError(`the ODBC helper answered: ${line.slice(0, 200)}`)); return; }
      const w = waiting.get(a.id);
      if (!w) continue;
      waiting.delete(a.id);
      if (!a.error) { w.resolve(a); continue; }
      const e = new Error(`bc:serverError|${a.error.state}|${mask(text(a.error.message))}`);
      w.reject(a.error.state.startsWith('08') ? Object.assign(e, { lost: true }) : e);
    }
  });
  child.stderr.setEncoding('utf8').on('data', (d: string) => { if (err.length < 10_000) err += d; });
  child.on('error', (e) => end((e as NodeJS.ErrnoException).code === 'ENOENT' ? new Error(`bc:odbc|unavailable|${command[0]}`) : lostError(e.message)));
  child.on('close', (code) => end(lostError(err.trim() || `the ODBC helper ended (${code})`)));
  child.stdin.on('error', () => undefined);
  const call = <T>(op: string, args: Record<string, unknown> = {}): Promise<T> => {
    if (ended) return Promise.reject(ended);
    const id = next++;
    return new Promise<T>((resolve, reject) => {
      waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
      child.stdin.write(`${wire({ id, op, ...args })}\n`);
    });
  };
  const kill = (e: Error = lostError('the ODBC helper was stopped')) => { end(e); child.kill(); };
  const { id: _id, ok: _ok, ...got } = await call<HelperInfo & { id: number; ok: true }>('open', { connection: toWire(connection) }).catch((e: unknown) => { kill(); throw e; });
  return { info: { ...got, dbms: text(got.dbms), version: text(got.version), quote: text(got.quote) }, call, kill };
}
